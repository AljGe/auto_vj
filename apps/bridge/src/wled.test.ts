/** WLED LED bar: DDP framing, the show pattern rules and flash safety, and a real UDP send. */
import dgram from 'node:dgram';
import { describe, expect, it } from 'vitest';
import { IDLE_MS, WledShow, ddpPackets, startWled } from './wled';

const BPM = 120;
const BEAT_MS = 60_000 / BPM;
const msg = (m: Record<string, unknown>) => JSON.stringify(m);

/** A show at 120 BPM with beats from t = 0 and the given director state. */
function show(state: string, world = '', extra: Record<string, unknown> = {}, leds = 60): WledShow {
  const s = new WledShow(leds, 1, 1);
  s.onMessage(msg({ t: 'beat', leadMs: 0, beatIndex: 0, bpm: BPM, meter: 4 }), 0);
  s.onMessage(msg({ t: 'mod', state, tension: 0.5, world, dropConf: 0, dropIn: 64, ...extra }), 0);
  return s;
}

const mean = (f: Uint8Array) => f.reduce((a, b) => a + b, 0) / f.length;
const pixel = (f: Uint8Array, i: number) => [f[i * 3], f[i * 3 + 1], f[i * 3 + 2]];

describe('DDP', () => {
  it('splits a frame into packets of 480 pixels, push flag on the last', () => {
    const frame = new Uint8Array(600 * 3).map((_, i) => i % 251);
    const packets = ddpPackets(frame, 3);
    expect(packets).toHaveLength(2);
    expect(packets.map((p) => [p[0], p[1], p[2], p[3], p.readUInt32BE(4), p.readUInt16BE(8), p.length])).toEqual([
      [0x40, 4, 0x0b, 1, 0, 1440, 1450],
      [0x41, 4, 0x0b, 1, 1440, 360, 370],
    ]);
    expect(Buffer.concat(packets.map((p) => p.subarray(10)))).toEqual(Buffer.from(frame));
    // sequence numbers run 1..15, never 0 (0 means "unused")
    expect(new Set(Array.from({ length: 30 }, (_, k) => ddpPackets(frame, k)[0][1]))).toEqual(new Set(Array.from({ length: 15 }, (_, k) => k + 1)));
  });
});

describe('WledShow', () => {
  it('is live only while the show talks, and ignores junk', () => {
    const s = new WledShow(10);
    expect(s.live(0)).toBe(false);
    s.onMessage('not json', 0);
    s.onMessage(JSON.stringify([1, 2]), 0);
    expect(s.live(0)).toBe(false);
    s.onMessage(msg({ t: 'env', kick: 0.5 }), 1000);
    expect(s.live(1000 + IDLE_MS - 1)).toBe(true);
    expect(s.live(1000 + IDLE_MS)).toBe(false);
    expect(s.render(0)).toHaveLength(30);
  });

  it('the dark side is dim with a white beam in the middle; the light side groove is bright', () => {
    const dark = show('AMBIENT', 'dark').render(1000);
    const light = show('GROOVE', 'light').render(1000);
    expect(mean(dark)).toBeLessThan(mean(light) / 2);
    const centre = pixel(dark, 30);
    expect(Math.min(...centre)).toBeGreaterThan(150);
    expect(Math.max(...pixel(dark, 5))).toBeLessThan(80);
  });

  it('blackout takes the bar dark; a flash whites it out and decays', () => {
    const s = show('GROOVE', 'light');
    s.render(0);
    s.onMessage(msg({ t: 'cue', leadMs: 0, name: 'blackout', detail: 'on' }), 0);
    for (let t = 0; t <= 300; t += 20) s.render(t);
    expect(mean(s.render(320))).toBe(0);

    const f = show('DROP', 'light');
    f.onMessage(msg({ t: 'cue', leadMs: 100, name: 'flash', detail: '1.00' }), 0);
    expect(mean(f.render(99))).toBeLessThan(240); // not before its time
    expect(Math.min(...f.render(100))).toBeGreaterThan(250);
    expect(mean(f.render(600))).toBeLessThan(200);
  });

  it('a cut into the light blows out white over a beat; into the dark it goes black but for the beam', () => {
    const light = show('DROP', 'light');
    light.onMessage(msg({ t: 'cue', leadMs: 0, name: 'cut', detail: 'aero', cross: 'light' }), 1000);
    expect(Math.min(...light.render(1000))).toBeGreaterThan(250);
    expect(mean(light.render(1000 + 2.5 * BEAT_MS))).toBeLessThan(250);

    const dark = show('AMBIENT', 'dark');
    dark.onMessage(msg({ t: 'cue', leadMs: 0, name: 'cut', detail: 'portal', cross: 'dark' }), 1000);
    const f = dark.render(1000 + 0.5 * BEAT_MS);
    expect(Math.max(...pixel(f, 2), ...pixel(f, 57))).toBe(0);
    expect(Math.min(...pixel(f, 30))).toBeGreaterThan(200);
  });

  it('counts in: over the last two bars the lit part closes in on the centre', () => {
    const at = (dropIn: number) => {
      const s = show('BUILDUP', 'light', { tension: 1, dropConf: 0.9, dropIn });
      return s.render(0);
    };
    const lit = (f: Uint8Array) => Array.from({ length: 60 }, (_, i) => Math.max(...pixel(f, i)) > 128);
    const early = lit(at(7.5));
    const late = lit(at(2.5));
    // 7.5 of 8 beats to go: nearly the whole bar; 2.5: under a third, round the centre
    expect(early.filter(Boolean).length).toBeGreaterThan(50);
    expect(late.filter(Boolean).length).toBeLessThan(20);
    expect(late[29] && late[30]).toBe(true);
    expect(late[0] || late[59]).toBe(false);
  });

  it('a strobe never flashes faster than its cap, whatever the subdivision', () => {
    const s = show('PEAK', 'light');
    s.onMessage(msg({ t: 'cue', leadMs: 0, name: 'strobe', detail: 'on:16:3.00' }), 0);
    let flashes = 0;
    let lit = true;
    for (let t = 0; t < 4000; t += 5) {
      const now = mean(s.render(t)) > 20;
      if (now && !lit) flashes += 1;
      lit = now;
    }
    expect(flashes).toBeGreaterThan(4);
    expect(flashes).toBeLessThanOrEqual(3 * 4);
  });

  it('caps rising edges at maxHz even when the phase jumps back and forth', () => {
    const s = show('PEAK', 'light');
    s.onMessage(msg({ t: 'cue', leadMs: 0, name: 'strobe', detail: 'on:1:3.00' }), 0);
    let flashes = 0;
    let lit = true;
    let lastEdge = Number.NEGATIVE_INFINITY;
    let minGap = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 4000; t += 50) {
      // Alternate the beat between now and half a beat ago: the phase flips
      // between 0 (lit) and 0.5 (dark) every 50 ms, a 10 Hz flash unguarded.
      const leadMs = (t / 50) % 2 === 0 ? 0 : -250;
      s.onMessage(msg({ t: 'beat', leadMs, beatIndex: Math.floor(t / 50), bpm: 120, meter: 4 }), t);
      const now = mean(s.render(t)) > 20;
      if (now && !lit) {
        flashes += 1;
        minGap = Math.min(minGap, t - lastEdge);
        lastEdge = t;
      }
      lit = now;
    }
    expect(flashes).toBeGreaterThan(0);
    expect(flashes).toBeLessThanOrEqual(3 * 4);
    expect(minGap).toBeGreaterThanOrEqual(1000 / 3 - 50);
  });
});

describe('startWled', () => {
  it('streams DDP to the controller once the show talks, and not before', async () => {
    const receiver = dgram.createSocket('udp4');
    const got: Buffer[] = [];
    receiver.on('message', (m) => got.push(m));
    await new Promise<void>((resolve) => receiver.bind(0, '127.0.0.1', resolve));
    const port = receiver.address().port;
    const wled = await startWled({ host: '127.0.0.1', port, leds: 8, fps: 50, gamma: 1 }, () => performance.now(), () => {});
    try {
      await new Promise((r) => setTimeout(r, 150));
      expect(got).toHaveLength(0);
      wled.show.onMessage(msg({ t: 'mod', state: 'GROOVE', world: 'light', tension: 0.5 }), performance.now());
      await new Promise((r) => setTimeout(r, 200));
      expect(got.length).toBeGreaterThan(3);
      expect(got[0].length).toBe(10 + 8 * 3);
      expect(got[0][0]).toBe(0x41);
    } finally {
      await wled.close();
      receiver.close();
    }
  });
});
