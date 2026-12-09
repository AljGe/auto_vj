/** Waves-to-OSC translation for the auto-vj bridge. */

import { MAX_LEAD_MS, parseBridgeMessage, type BridgeMessage } from './messages.js';

export { MAX_LEAD_MS } from './messages.js';

export interface OscArg {
  type: string;
  value: number | string;
}

export interface OscSink {
  send(address: string, args: OscArg[]): void;
}
/** Scheduled sends kept at once; anything beyond is dropped. */
export const MAX_PENDING = 1024;
/** Silence after which `/autovj/phase` stops broadcasting, in milliseconds. */
export const PHASE_IDLE_MS = 5000;
const MAX_NAME_LENGTH = 64;
const MAX_DETAIL_LENGTH = 256;
const MAX_BPM = 1000;

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const f = (value: unknown): OscArg => ({ type: 'f', value: num(value) });
// OSC strings are NUL-terminated, so an embedded NUL would cut the packet short.
const s = (value: unknown, maxLength: number): OscArg => ({
  type: 's',
  value: typeof value === 'string' ? value.replaceAll('\0', '').slice(0, maxLength) : '',
});
const lead = (value: unknown): number =>
  Math.min(MAX_LEAD_MS, Math.max(-MAX_LEAD_MS, num(value)));

/** Twelve floats for four RGB stops, or null when the palette is malformed. */
function paletteArgs(value: unknown): OscArg[] | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const args: OscArg[] = [];
  for (let i = 0; i < 4; i++) {
    const stop = value[i];
    if (!Array.isArray(stop) || stop.length < 3) return null;
    args.push(f(stop[0]), f(stop[1]), f(stop[2]));
  }
  return args;
}

export class OscMap {
  private lastBpm = 0;
  private lastStyle: string | null = null;
  private lastWorld: string | null = null;
  private lastBeatMs = 0;
  private period = 0.5;
  private beatSeen = false;
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(private readonly sink: OscSink) {}

  /**
   * Handles one JSON text message. `nowMs` is the receive time on any
   * millisecond clock, as long as `phase` is asked on the same one.
   * Throws when the text is not a JSON object with a string `t`.
   */
  onMessage(text: string, nowMs: number): void {
    this.handle(parseBridgeMessage(text), nowMs);
  }

  /** Handles an already parsed message; the bridge parses once for every sink. */
  handle(msg: BridgeMessage, nowMs: number): void {
    switch (msg.t) {
      case 'beat': {
        // A negative lead means the beat already happened; it is sent at once
        // but the phase still counts from the moment it was due.
        const leadMs = lead(msg.leadMs);
        const beatMs = nowMs + leadMs;
        const bpm = num(msg.bpm);
        const beatIndex = f(msg.beatIndex);
        const barIndex = msg.downbeat === true ? f(msg.barIndex) : null;
        this.later(() => {
          this.sink.send('/autovj/beat', [beatIndex]);
          if (barIndex) this.sink.send('/autovj/downbeat', [barIndex]);
          const validBpm = bpm > 0 && bpm <= MAX_BPM;
          if (validBpm && Math.abs(bpm - this.lastBpm) > 0.005) {
            this.lastBpm = bpm;
            this.sink.send('/autovj/bpm', [f(bpm)]);
          }
          // A delayed timer for an older beat must not rewind the clock.
          if (!this.beatSeen || beatMs >= this.lastBeatMs) {
            this.lastBeatMs = beatMs;
            this.beatSeen = true;
            if (validBpm) this.period = 60 / bpm;
          }
        }, leadMs);
        break;
      }
      case 'env':
        this.sink.send('/autovj/env', [f(msg.kick), f(msg.snare), f(msg.mid), f(msg.air)]);
        break;
      case 'mod': {
        this.sink.send('/autovj/state', [s(msg.state, MAX_NAME_LENGTH)]);
        this.sink.send('/autovj/tension', [f(msg.tension)]);
        // Four RGB stops (0..1) the scenes are tinted with.
        const palette = paletteArgs(msg.palette);
        if (palette) this.sink.send('/autovj/palette', palette);
        // Visual modulators: zoom, contrast, saturation, bloom.
        if (
          typeof msg.zoom === 'number' ||
          typeof msg.contrast === 'number' ||
          typeof msg.saturation === 'number' ||
          typeof msg.bloom === 'number'
        ) {
          this.sink.send('/autovj/mod', [f(msg.zoom), f(msg.contrast), f(msg.saturation), f(msg.bloom)]);
        }
        // Only on a change: the style set lasts for minutes.
        if (typeof msg.style === 'string' && msg.style !== this.lastStyle) {
          this.lastStyle = msg.style;
          this.sink.send('/autovj/style', [s(msg.style, MAX_NAME_LENGTH)]);
        }
        // Duality side, on a change; empty outside Duality mode.
        if (typeof msg.world === 'string' && msg.world !== this.lastWorld) {
          this.lastWorld = msg.world;
          this.sink.send('/autovj/world', [s(msg.world, MAX_NAME_LENGTH)]);
        }
        // Beats to the forecast drop (as of sending) and its confidence; 0 confidence: none.
        if (typeof msg.dropConf === 'number') {
          this.sink.send('/autovj/forecast', [f(Math.max(0, num(msg.dropIn, 64))), f(msg.dropConf)]);
        }
        if (typeof msg.feel === 'object' && msg.feel !== null) {
          const feel = msg.feel as Record<string, unknown>;
          this.sink.send('/autovj/feel', [f(feel.valence), f(feel.arousal), f(feel.energy), f(feel.confidence)]);
          this.sink.send('/autovj/key', [f(feel.key), s(feel.mode, 8), f(feel.keyConfidence)]);
          this.sink.send('/autovj/groove', [f(feel.pulseClarity), f(feel.syncopation)]);
          this.sink.send('/autovj/section', [f(feel.novelty)]);
        }
        break;
      }
      case 'cue': {
        // Any cue kind passes through: the name and detail are opaque here.
        const args = [s(msg.name, MAX_NAME_LENGTH), s(msg.detail, MAX_DETAIL_LENGTH)];
        // A crossfading cut also names its transition effect and length.
        const fx = typeof msg.fx === 'string' && msg.fx !== '' ? [s(msg.fx, MAX_NAME_LENGTH), f(msg.ms)] : null;
        // The cut that changes Duality side names the side it enters, on the cut's beat (stage blackout, haze, beams...).
        const cross = msg.cross === 'light' || msg.cross === 'dark' ? [s(msg.cross, MAX_NAME_LENGTH)] : null;
        this.later(() => {
          this.sink.send('/autovj/cue', args);
          if (fx) this.sink.send('/autovj/transition', fx);
          if (cross) this.sink.send('/autovj/cross', cross);
        }, lead(msg.leadMs));
        break;
      }
      default:
        break;
    }
  }

  /** Beat phase 0..1 from the last beat and the current tempo, or null. */
  phase(nowMs: number): number | null {
    if (!this.beatSeen) return null;
    if (nowMs - this.lastBeatMs > PHASE_IDLE_MS) {
      this.beatSeen = false;
      return null;
    }
    const beats = (nowMs - this.lastBeatMs) / 1000 / this.period;
    const phase = beats - Math.floor(beats);
    return Number.isFinite(phase) ? phase : null;
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  private later(fn: () => void, delayMs: number): void {
    if (!(delayMs > 0)) {
      fn();
      return;
    }
    if (this.timers.size >= MAX_PENDING) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, delayMs);
    this.timers.add(timer);
  }
}
