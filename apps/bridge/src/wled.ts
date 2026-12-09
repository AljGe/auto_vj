/**
 * WLED LED bar: renders the show's beats, envelopes, state and cues into one
 * strip of RGB pixels and streams it to a WLED controller as DDP (UDP 4048).
 * `WledShow` is pure (no sockets, no clock of its own) so it can be tested;
 * `startWled` drives it from a timer and sends the frames.
 */

import dgram from 'node:dgram';
import net from 'node:net';

export interface WledOptions {
  host: string;
  /** DDP port; WLED listens on 4048. */
  port?: number;
  /** Pixels on the bar. */
  leds?: number;
  /** Frames per second sent while the show is live. */
  fps?: number;
  /** Master brightness 0..1. */
  brightness?: number;
  /** Gamma applied before sending; 1 sends the values as rendered. */
  gamma?: number;
}

type Rgb = [number, number, number];

/** Strobe cap when a cue carries none: the flash-safety default. */
const SAFE_HZ = 3;
const FLASH_DECAY_S = 0.12;
const BLACKOUT_RAMP_S = 0.15;
/** Nothing from the show for this long: stop sending, so WLED goes back to its own effect. */
export const IDLE_MS = 5000;
const MAX_LEAD_MS = 2000;
const MAX_QUEUE = 256;
/** DDP: RGB data a packet may carry (480 pixels). */
const DDP_MAX_DATA = 1440;
export const MAX_LEDS = 2048;

const WHITE: Rgb = [1, 1, 1];
const AERO: Rgb = [0.35, 0.95, 1];
const LIME: Rgb = [0.6, 1, 0.25];

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const frac = (v: number): number => v - Math.floor(v);
const mixInto = (out: Rgb, a: Rgb, b: Rgb, t: number): void => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
};
const scaleInto = (out: Rgb, a: Rgb, k: number): void => {
  out[0] = a[0] * k;
  out[1] = a[1] * k;
  out[2] = a[2] * k;
};
/** A palette colour at full brightness, hue kept. */
const vividInto = (out: Rgb, c: Rgb): void => {
  const peak = Math.max(c[0], c[1], c[2], 0.05);
  out[0] = c[0] / peak;
  out[1] = c[1] / peak;
  out[2] = c[2] / peak;
};

/** Deterministic 0..1 from an integer. */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

interface Timed {
  due: number;
  apply: () => void;
}

/**
 * Show state and pattern. Feed it the bridge's JSON messages with `onMessage`
 * and ask for frames with `render`; both take milliseconds on one clock.
 */
export class WledShow {
  leds = 0;
  private brightness = 1;
  private frame = new Uint8Array(0);
  private readonly gammaLut = new Uint8Array(256);
  private queue: Timed[] = [];
  private lastSeen = Number.NEGATIVE_INFINITY;

  private beatAt = Number.NEGATIVE_INFINITY;
  private beatIndex = 0;
  private period = 0.5;
  private meter = 4;
  private kick = 0;
  private snare = 0;
  private air = 0;
  private state = 'AMBIENT';
  private world = '';
  private tension = 0;
  private dropAt: number | null = null;
  private dropConf = 0;
  private palette: Rgb[] = [
    [0.1, 0.3, 1],
    [0.2, 0.9, 0.9],
    [0.6, 1, 0.3],
    [1, 0.6, 1],
  ];
  private flashAmp = 0;
  private flashAt = Number.NEGATIVE_INFINITY;
  private strobe: { on: boolean; subdivision: number; maxHz: number } | null = null;
  private strobeOn = false;
  private strobeEdgeMs = Number.NEGATIVE_INFINITY;
  private blackoutTarget = 0;
  private blackout = 0;
  private cross: { to: string; at: number } | null = null;
  private lastRender: number | null = null;
  private readonly palVivid: [Rgb, Rgb, Rgb, Rgb] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  private readonly col: Rgb = [0, 0, 0];
  private readonly tmp: Rgb = [0, 0, 0];
  private readonly tmp2: Rgb = [0, 0, 0];

  constructor(leds = 60, brightness = 1, gamma = 2.2) {
    this.configure(leds, brightness, gamma);
  }

  /** Changes the bar's size and output curve; the show's state carries on. */
  configure(leds: number, brightness: number, gamma: number): void {
    const n = Math.max(1, Math.min(MAX_LEDS, Math.round(Number.isFinite(leds) ? leds : 60)));
    if (n !== this.leds) {
      this.leds = n;
      this.frame = new Uint8Array(n * 3);
    }
    this.brightness = clamp01(Number.isFinite(brightness) ? brightness : 1);
    const g = Number.isFinite(gamma) && gamma > 0 ? gamma : 1;
    for (let i = 0; i < 256; i++) this.gammaLut[i] = Math.round(255 * Math.pow(i / 255, g));
  }

  /** True while the show has spoken within `IDLE_MS`. */
  live(nowMs: number): boolean {
    return nowMs - this.lastSeen < IDLE_MS;
  }

  /** One JSON message from the browser, as the OSC map gets it. Malformed text is ignored. */
  onMessage(text: string, nowMs: number): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    const due = nowMs + Math.min(MAX_LEAD_MS, Math.max(-MAX_LEAD_MS, num(msg.leadMs)));
    switch (msg.t) {
      case 'beat': {
        const bpm = num(msg.bpm);
        const index = num(msg.beatIndex);
        const meter = num(msg.meter, 4);
        this.at(due, () => {
          this.beatAt = due;
          this.beatIndex = index;
          if (bpm > 20 && bpm < 400) this.period = 60 / bpm;
          if (meter >= 2 && meter <= 12) this.meter = meter;
        });
        break;
      }
      case 'env':
        this.kick = clamp01(num(msg.kick));
        this.snare = clamp01(num(msg.snare));
        this.air = clamp01(num(msg.air));
        break;
      case 'mod': {
        if (typeof msg.state === 'string') this.state = msg.state;
        this.world = msg.world === 'light' || msg.world === 'dark' ? msg.world : '';
        this.tension = clamp01(num(msg.tension));
        this.dropConf = clamp01(num(msg.dropConf));
        const dropIn = num(msg.dropIn, 64);
        this.dropAt = this.dropConf > 0 && dropIn < 64 ? nowMs + dropIn * this.period * 1000 : null;
        if (Array.isArray(msg.palette) && msg.palette.length >= 4) {
          const next = msg.palette.slice(0, 4).map((c) => (Array.isArray(c) && c.length >= 3 ? ([clamp01(num(c[0])), clamp01(num(c[1])), clamp01(num(c[2]))] as Rgb) : null));
          if (next.every((c) => c !== null)) this.palette = next as Rgb[];
        }
        break;
      }
      case 'cue':
        this.onCue(msg, due);
        break;
      default:
        return;
    }
    this.lastSeen = nowMs;
  }

  private onCue(msg: Record<string, unknown>, due: number): void {
    const detail = typeof msg.detail === 'string' ? msg.detail : '';
    switch (msg.name) {
      case 'flash': {
        const amp = clamp01(num(Number(detail)));
        this.at(due, () => {
          this.flashAmp = amp;
          this.flashAt = due;
        });
        break;
      }
      case 'strobe': {
        // `on|off:subdivision:maxHz`
        const [state, sub, hz] = detail.split(':');
        const subdivision = num(Number(sub), 1);
        const maxHz = num(Number(hz), SAFE_HZ);
        this.at(due, () => {
          this.strobe = state === 'on' ? { on: true, subdivision, maxHz: maxHz > 0 ? maxHz : SAFE_HZ } : null;
        });
        break;
      }
      case 'blackout':
        this.at(due, () => {
          this.blackoutTarget = detail === 'on' ? 1 : 0;
        });
        break;
      case 'cut':
        if (msg.cross === 'light' || msg.cross === 'dark') {
          const to = msg.cross;
          this.at(due, () => {
            this.cross = { to, at: due };
          });
        }
        break;
    }
  }

  private at(due: number, apply: () => void): void {
    if (this.queue.length >= MAX_QUEUE) this.queue.shift();
    this.queue.push({ due, apply });
  }

  /** The frame for `nowMs`, gamma and brightness applied: `leds * 3` bytes of RGB. */
  render(nowMs: number): Uint8Array {
    const dt = this.lastRender === null ? 0 : Math.min(0.25, Math.max(0, (nowMs - this.lastRender) / 1000));
    this.lastRender = nowMs;
    if (this.queue.length > 0) {
      this.queue.sort((a, b) => a.due - b.due);
      let n = 0;
      while (n < this.queue.length && this.queue[n].due <= nowMs) this.queue[n++].apply();
      if (n > 0) this.queue.splice(0, n);
    }
    const ramp = dt / BLACKOUT_RAMP_S;
    this.blackout += Math.min(ramp, Math.max(-ramp, this.blackoutTarget - this.blackout));

    const period = this.period;
    const beats = this.beatAt > Number.NEGATIVE_INFINITY ? Math.max(0, (nowMs - this.beatAt) / 1000 / period) : 0;
    const beatTime = this.beatIndex + beats;
    const phase = frac(beats);
    const dropIn = this.dropAt === null ? 64 : (this.dropAt - nowMs) / 1000 / period;
    const near = this.dropAt === null || dropIn < 0 ? 0 : clamp01(1 - dropIn / (4 * this.meter));
    const anticipation = this.dropConf * near * near;
    const dark = this.world === 'dark' || (this.world === '' && (this.state === 'AMBIENT' || this.state === 'COOLDOWN'));

    const flash = this.flashAmp * Math.exp(-Math.max(0, nowMs - this.flashAt) / 1000 / FLASH_DECAY_S);
    const gate = this.strobeGate(nowMs, phase, period, Math.floor(beatTime));
    const n = this.leds;
    const t = nowMs / 1000;
    const countIn = this.dropConf >= 0.5 && dropIn > 0 && dropIn <= 2 * this.meter;
    for (let k = 0; k < 4; k++) vividInto(this.palVivid[k], this.palette[k]);
    const col = this.col;
    for (let i = 0; i < n; i++) {
      const x = n > 1 ? i / (n - 1) : 0.5;
      // 0 at the centre, 1 at either end.
      const r = Math.abs(x - 0.5) * 2;
      // The beam: about three pixels wide whatever the length of the bar.
      const beam = Math.exp(-Math.pow(Math.abs(i - (n - 1) / 2) / 1.3, 2));
      if (dark) this.darkSide(col, x, r, t, beatTime, beam);
      else if (this.state === 'DROP' || this.state === 'PEAK') this.peak(col, x, r, beatTime, phase);
      else if (this.state === 'BUILDUP') this.build(col, x, r, beatTime, phase, countIn ? 1 : anticipation);
      else this.groove(col, x, r, beatTime, phase);

      // Count-in: the lit part of the bar closes in on the centre beat by beat over the last two bars.
      if (countIn) {
        const left = dropIn / (2 * this.meter);
        const hot = dropIn <= this.meter;
        if (r > left) scaleInto(col, col, 0.12);
        else if (hot) mixInto(col, col, WHITE, 0.35 * (1 - phase));
      }
      // Dark side towards a drop: light grows to white from the centre.
      if (dark && anticipation > 0) {
        const w = Math.pow(anticipation, 1.5);
        mixInto(col, col, WHITE, clamp01(w * (1.4 - r * (1 - w))));
      }
      this.crossing(col, r, beam, nowMs, period);
      mixInto(col, col, WHITE, clamp01(flash));
      scaleInto(col, col, gate * (1 - this.blackout));
      const k = i * 3;
      for (let ch = 0; ch < 3; ch++) {
        const v = Math.round(255 * clamp01(col[ch] * this.brightness));
        this.frame[k + ch] = this.gammaLut[v];
      }
    }
    return this.frame;
  }

  /** Deep, slow, dim: palette dusk drifting along the bar, breathing over two bars, a white beam in the middle. */
  private darkSide(out: Rgb, x: number, r: number, t: number, beatTime: number, beamAt: number): void {
    const drift = 0.5 + 0.5 * Math.sin(x * 7 - t * 0.35) * Math.sin(x * 3.1 + t * 0.21);
    const base = this.tmp;
    scaleInto(base, this.palette[0], 0.6);
    scaleInto(this.tmp2, this.palette[1], 0.6);
    mixInto(base, base, this.tmp2, drift);
    const breath = 0.1 + 0.07 * (0.5 - 0.5 * Math.cos((beatTime / (2 * this.meter)) * Math.PI * 2));
    const beam = beamAt * 0.75 + Math.exp(-r * 18) * 0.06;
    scaleInto(out, base, breath);
    mixInto(out, out, WHITE, clamp01(beam));
  }

  /** Light side groove: the palette rolls along the bar once a bar; the kick pushes light out from the centre. */
  private groove(out: Rgb, x: number, r: number, beatTime: number, phase: number): void {
    const roll = frac(x * 0.75 + beatTime / this.meter);
    this.paletteInto(out, roll);
    const wave = Math.exp(-Math.pow((r - phase * 1.2) * 4, 2)) * (1 - phase);
    const level = 0.4 + 0.25 * this.kick + 0.35 * wave;
    scaleInto(out, out, level);
    mixInto(out, out, WHITE, 0.15 * wave);
  }

  /** Drop and peak: four palette blocks that move on by one each beat, hit by the kick, sparkled by the snare. */
  private peak(out: Rgb, x: number, r: number, beatTime: number, phase: number): void {
    const beat = Math.floor(beatTime);
    const slot = (Math.floor(x * 4) + beat) % 4;
    const hit = 0.55 + 0.45 * Math.max(this.kick, Math.exp(-phase * 5));
    scaleInto(out, this.palVivid[(slot + 4) % 4], hit);
    const sparkle = hash(Math.floor(x * 97) * 131 + beat) > 0.85 ? this.snare : 0;
    mixInto(out, out, WHITE, clamp01(sparkle * 0.8 + 0.2 * this.air * (1 - r)));
  }

  /** Build: the bar fills from both ends towards the centre with the tension and the forecast. */
  private build(out: Rgb, x: number, r: number, beatTime: number, phase: number, anticipation: number): void {
    const fill = clamp01(Math.max(this.tension * 0.6, anticipation));
    this.paletteInto(out, frac(x * 0.5 + beatTime / (2 * this.meter)));
    vividInto(out, out);
    const lit = r >= 1 - fill ? 1 : 0.15;
    const pulse = 0.6 + 0.4 * (1 - phase);
    scaleInto(out, out, lit * pulse * (0.5 + 0.5 * fill));
  }

  /** The cut that changes side: into the dark the bar goes black and the beam comes first; into the light it blows out white and resolves into Aero cyan and lime. */
  private crossing(out: Rgb, r: number, beam: number, nowMs: number, period: number): void {
    const x = this.cross;
    if (!x) return;
    const beats = (nowMs - x.at) / 1000 / period;
    if (beats < 0) return;
    if (x.to === 'light') {
      if (beats >= 2) return;
      const white = clamp01(1 - beats);
      const aero = this.tmp;
      mixInto(aero, AERO, LIME, r);
      mixInto(out, out, aero, clamp01(1 - beats / 2) * 0.6);
      mixInto(out, out, WHITE, white);
      return;
    }
    if (beats >= 3) return;
    if (beats < 1) {
      scaleInto(out, WHITE, beam);
      return;
    }
    const white = this.tmp;
    scaleInto(white, WHITE, beam);
    mixInto(out, white, out, clamp01((beats - 1) / 2));
  }

  private paletteInto(out: Rgb, v: number): void {
    const s = frac(v) * 4;
    const i = Math.floor(s);
    mixInto(out, this.palVivid[i % 4], this.palVivid[(i + 1) % 4], s - i);
  }

  /** 1 lit, 0.1 dark half of a strobe cycle, never faster than the cue's cap; 1 without a strobe. */
  private strobeGate(nowMs: number, phase: number, period: number, beatIndex: number): number {
    const s = this.strobe;
    if (!s || !s.on) {
      this.strobeOn = false;
      return 1;
    }
    let cycles = Math.max(0.125, s.subdivision);
    while (cycles > 0.125 && cycles / period > s.maxHz) cycles /= 2;
    if (cycles / period > s.maxHz) {
      this.strobeOn = false;
      return 1;
    }
    let wantOn: boolean;
    if (cycles >= 1) wantOn = frac(phase * cycles) < 0.5;
    else {
      const every = Math.round(1 / cycles);
      wantOn = ((beatIndex % every) + every) % every === 0 && phase < 0.5;
    }
    // A backwards clock jump must not lock the gate shut.
    if (nowMs < this.strobeEdgeMs) this.strobeEdgeMs = nowMs;
    const minCycleMs = 1000 / s.maxHz;
    if (!this.strobeOn && wantOn) {
      if (nowMs - this.strobeEdgeMs >= minCycleMs - 1e-6) {
        this.strobeOn = true;
        this.strobeEdgeMs = nowMs;
      }
    } else if (this.strobeOn && !wantOn) {
      this.strobeOn = false;
    }
    return this.strobeOn ? 1 : 0.1;
  }
}

/** DDP packets for one frame: version 1, RGB 8-bit, push flag on the last packet. */
export function ddpPackets(frame: Uint8Array, sequence: number): Buffer[] {
  const count = Math.max(1, Math.ceil(frame.length / DDP_MAX_DATA));
  const packets: Buffer[] = [];
  for (let k = 0; k < count; k++) {
    const offset = k * DDP_MAX_DATA;
    const data = frame.subarray(offset, Math.min(frame.length, offset + DDP_MAX_DATA));
    const header = Buffer.alloc(10);
    header[0] = 0x40 | (k === count - 1 ? 0x01 : 0);
    header[1] = (sequence % 15) + 1;
    header[2] = 0x0b;
    header[3] = 0x01;
    header.writeUInt32BE(offset, 4);
    header.writeUInt16BE(data.length, 8);
    packets.push(Buffer.concat([header, data]));
  }
  return packets;
}

export interface WledTarget {
  host: string;
  port: number;
}

export interface Wled {
  show: WledShow;
  /** Where frames go; null sends nothing. */
  target: WledTarget | null;
  /** True when a frame went out within the last second. */
  sending(): boolean;
  close(): Promise<void>;
}

/** Stream the show to a WLED controller. Sends only while the show is live and a target is set. */
export async function startWled(options: WledOptions | null, now: () => number, log: (message: string) => void): Promise<Wled> {
  const show = new WledShow(options?.leds ?? 60, options?.brightness ?? 1, options?.gamma ?? 2.2);
  const sockets = new Map<'udp4' | 'udp6', dgram.Socket>();
  const socketFor = async (family: 'udp4' | 'udp6'): Promise<dgram.Socket> => {
    const existing = sockets.get(family);
    if (existing) return existing;
    const socket = dgram.createSocket(family);
    // A machine without IPv6 (or a sandbox that refuses the family) emits
    // 'error' and never calls the bind callback: settle on either, so the
    // bridge does not hang waiting for a socket it will never get.
    const bound = Promise.withResolvers<void>();
    const onError = (err: Error): void => {
      socket.removeListener('error', onError);
      sockets.delete(family);
      try {
        socket.close();
      } catch {
        // never bound
      }
      bound.reject(err);
    };
    socket.once('error', onError);
    socket.bind(0, () => {
      socket.removeListener('error', onError);
      socket.on('error', (err) => log(`bridge: WLED socket error: ${err.message}`));
      bound.resolve();
    });
    await bound.promise;
    sockets.set(family, socket);
    return socket;
  };
  await Promise.all([socketFor('udp4'), socketFor('udp6').catch(() => undefined)]);
  const fps = Math.min(60, Math.max(10, options?.fps ?? 40));
  let sequence = 0;
  let lastSent = Number.NEGATIVE_INFINITY;
  // Packet buffers and a view of the show's frame are reused across ticks.
  // Two generations alternate so a buffer still in flight is never rewritten.
  let pools: [Buffer[], Buffer[]] = [[], []];
  let poolFrameLength = -1;
  let generation = 0;
  let frameRef: Uint8Array | null = null;
  let frameView: Buffer | null = null;
  const packetsFor = (frame: Uint8Array, seq: number): Buffer[] => {
    if (frame.length !== poolFrameLength) {
      poolFrameLength = frame.length;
      const build = (): Buffer[] => {
        const packets: Buffer[] = [];
        for (let offset = 0; offset < Math.max(1, frame.length); offset += DDP_MAX_DATA) {
          packets.push(Buffer.alloc(10 + Math.min(frame.length, offset + DDP_MAX_DATA) - offset));
        }
        return packets;
      };
      pools = [build(), build()];
    }
    if (frame !== frameRef) {
      frameRef = frame;
      frameView = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength);
    }
    const pool = pools[generation];
    generation ^= 1;
    const count = pool.length;
    for (let k = 0; k < count; k++) {
      const offset = k * DDP_MAX_DATA;
      const length = Math.min(frame.length, offset + DDP_MAX_DATA) - offset;
      const packet = pool[k];
      packet[0] = 0x40 | (k === count - 1 ? 0x01 : 0);
      packet[1] = (seq % 15) + 1;
      packet[2] = 0x0b;
      packet[3] = 0x01;
      packet.writeUInt32BE(offset, 4);
      packet.writeUInt16BE(length, 8);
      frameView!.copy(packet, 10, offset, offset + length);
    }
    return pool;
  };
  const wled: Wled = {
    show,
    target: options ? { host: options.host, port: options.port ?? 4048 } : null,
    sending: () => now() - lastSent < 1000,
    async close() {
      clearInterval(timer);
      await Promise.all([...sockets.values()].map((socket) => {
        const closed = Promise.withResolvers<void>();
        socket.close(closed.resolve);
        return closed.promise;
      }));
    },
  };
  const timer = setInterval(() => {
    const t = now();
    const target = wled.target;
    if (!target || !show.live(t)) return;
    const socket =
      sockets.get(net.isIP(target.host) === 6 ? 'udp6' : 'udp4') ??
      sockets.get('udp4') ??
      sockets.get('udp6');
    if (!socket) return;
    for (const packet of packetsFor(show.render(t), sequence)) {
      socket.send(packet, target.port, target.host, (err) => {
        if (err) log(`bridge: WLED send failed: ${err.message}`);
      });
    }
    lastSent = t;
    sequence = (sequence + 1) % 15;
  }, 1000 / fps);
  timer.unref?.();
  return wled;
}
