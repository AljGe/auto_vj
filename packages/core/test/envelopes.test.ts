import { describe, expect, it } from 'vitest';
import { BandEnvelopes } from '../src/features/envelopes';

const SR = 22050;
const QUANTUM = 128;

function tone(freq: number, seconds: number, amp = 0.8, fadeIn = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) {
    const gain = fadeIn > 0 ? Math.min(1, i / (fadeIn * SR)) : 1;
    out[i] = amp * gain * Math.sin((2 * Math.PI * freq * i) / SR);
  }
  return out;
}

function silence(seconds: number): Float32Array {
  return new Float32Array(Math.round(seconds * SR));
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  };
}

/** Sine sweep 150 -> 45 Hz with a 90 ms decay, like a synthesised kick drum. */
function addKick(out: Float32Array, at: number, amp: number): void {
  let phase = 0;
  const start = Math.round(at * SR);
  for (let i = 0; i < 0.4 * SR && start + i < out.length; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (45 + 105 * Math.exp(-t / 0.03))) / SR;
    out[start + i] += amp * Math.sin(phase) * Math.exp(-t / 0.09);
  }
}

/** Burst of noise: first-difference filtered (hat) or raw white (snare-ish). */
function addNoiseBurst(out: Float32Array, at: number, amp: number, decay: number, bright: boolean, rand: () => number): void {
  const start = Math.round(at * SR);
  let prev = 0;
  for (let i = 0; i < 6 * decay * SR && start + i < out.length; i++) {
    const n = rand();
    out[start + i] += amp * (bright ? n - prev : n) * Math.exp(-i / (decay * SR));
    prev = n;
  }
}

interface Trace {
  kickHits: number[];
  time: number[];
  kick: number[];
  snare: number[];
  air: number[];
}

function run(env: BandEnvelopes, signal: Float32Array, offset = 0): Trace {
  const trace: Trace = { kickHits: [], time: [], kick: [], snare: [], air: [] };
  for (let pos = 0; pos < signal.length; pos += QUANTUM) {
    const end = Math.min(pos + QUANTUM, signal.length);
    env.push(signal.subarray(pos, end));
    const t = offset + end / SR;
    if (env.takeKickHit()) trace.kickHits.push(t);
    trace.time.push(t);
    trace.kick.push(env.value.kick);
    trace.snare.push(env.value.snare);
    trace.air.push(env.value.air);
  }
  return trace;
}

function maxIn(trace: Trace, values: number[], from: number, to: number): number {
  let m = 0;
  for (let i = 0; i < values.length; i++) if (trace.time[i] >= from && trace.time[i] < to) m = Math.max(m, values[i]);
  return m;
}

describe('BandEnvelopes', () => {
  it('pulses the kick band on a 50 Hz burst, fades while it sustains and releases to zero', () => {
    const env = new BandEnvelopes(SR);
    const held = run(env, tone(50, 1.5));
    expect(maxIn(held, held.kick, 0, 0.03)).toBeGreaterThan(0.8);
    expect(maxIn(held, held.kick, 1.2, 1.5)).toBeLessThan(0.2);
    const tail = run(env, silence(0.4), 1.5);
    expect(maxIn(tail, tail.kick, 1.75, 1.9)).toBe(0);
  });

  it('leaves the kick band quiet for a 3 kHz burst', () => {
    const env = new BandEnvelopes(SR);
    const trace = run(env, tone(3000, 0.2));
    expect(maxIn(trace, trace.kick, 0, 0.2)).toBeLessThan(0.15);
    expect(maxIn(trace, trace.snare, 0, 0.2)).toBeGreaterThan(0.5);
  });

  it('reports one kick hit per burst', () => {
    const env = new BandEnvelopes(SR);
    expect(run(env, tone(50, 0.05, 0.9)).kickHits.length).toBe(1);
  });

  it('does not fire kick hits on a sustained or slowly swelling sub', () => {
    const env = new BandEnvelopes(SR);
    // The very first cycle out of silence has nothing to compare against.
    const swell = run(env, tone(50, 3, 0.8, 0.4));
    expect(swell.kickHits.filter((t) => t > 0.1)).toEqual([]);
    expect(maxIn(swell, swell.kick, 2, 3)).toBeLessThan(0.15);

    const wobble = new Float32Array(3 * SR);
    for (let i = 0; i < wobble.length; i++) {
      const lfo = 0.6 + 0.4 * Math.sin((2 * Math.PI * 2 * i) / SR);
      wobble[i] = 0.7 * lfo * Math.min(1, i / (0.4 * SR)) * Math.sin((2 * Math.PI * 60 * i) / SR);
    }
    env.reset();
    expect(run(env, wobble).kickHits.filter((t) => t > 0.1)).toEqual([]);
  });

  it('detects every kick over a sustained sub within 15 ms and keeps pulsing', () => {
    const env = new BandEnvelopes(SR);
    const signal = tone(50, 6, 0.3, 0.4);
    const kicks: number[] = [];
    for (let t = 1; t < 5.8; t += 0.46875) {
      kicks.push(t);
      addKick(signal, t, 0.6);
    }
    const trace = run(env, signal);
    const hits = trace.kickHits.filter((t) => t > 0.5);
    expect(hits.length).toBe(kicks.length);
    for (let i = 0; i < kicks.length; i++) {
      const latency = hits[i] - kicks[i];
      expect(latency).toBeGreaterThan(0);
      expect(latency).toBeLessThan(0.015);
    }
    for (const t of kicks.slice(2)) {
      expect(maxIn(trace, trace.kick, t, t + 0.08)).toBeGreaterThan(0.7);
      expect(maxIn(trace, trace.kick, t + 0.38, t + 0.46)).toBeLessThan(0.25);
    }
  });

  it('normalises each band on its own: quiet hats under a loud kick still open the air band', () => {
    const rand = rng(7);
    const hatsOnly = new Float32Array(4 * SR);
    for (let t = 0.25; t < 3.9; t += 0.25) addNoiseBurst(hatsOnly, t, 0.05, 0.012, true, rand);
    const env = new BandEnvelopes(SR);
    const alone = run(env, hatsOnly);
    expect(maxIn(alone, alone.air, 2, 4)).toBeGreaterThan(0.7);
    expect(alone.kickHits).toEqual([]);

    const mix = new Float32Array(4 * SR);
    for (let t = 0.25; t < 3.9; t += 0.5) addKick(mix, t, 0.8);
    for (let t = 0.5; t < 3.9; t += 0.5) addNoiseBurst(mix, t, 0.05, 0.012, true, rand);
    env.reset();
    const mixed = run(env, mix);
    expect(maxIn(mixed, mixed.air, 2, 4)).toBeGreaterThan(0.6);
    expect(mixed.kickHits.length).toBe(8);
  });

  it('keeps a band that only holds leakage near zero', () => {
    const env = new BandEnvelopes(SR);
    const trace = run(env, tone(50, 1));
    expect(maxIn(trace, trace.air, 0.5, 1)).toBeLessThan(0.05);
    expect(maxIn(trace, trace.snare, 0.5, 1)).toBeLessThan(0.1);
  });

  it('opens the snare band on noise bursts but not on steady noise', () => {
    const rand = rng(11);
    const bursts = new Float32Array(3 * SR);
    const at: number[] = [];
    for (let t = 0.5; t < 2.9; t += 0.25) {
      at.push(t);
      addNoiseBurst(bursts, t, 0.5, 0.03, false, rand);
    }
    const env = new BandEnvelopes(SR);
    const trace = run(env, bursts);
    for (const t of at) expect(maxIn(trace, trace.snare, t, t + 0.1)).toBeGreaterThan(0.8);

    const steady = new Float32Array(3 * SR);
    for (let i = 0; i < steady.length; i++) steady[i] = 0.3 * Math.min(1, i / (0.5 * SR)) * rand();
    env.reset();
    const flat = run(env, steady);
    expect(maxIn(flat, flat.snare, 0.6, 3)).toBeLessThan(0.2);
  });

  it('reads zero in silence', () => {
    const env = new BandEnvelopes(SR);
    run(env, tone(50, 0.3));
    run(env, silence(0.5));
    expect(env.value).toEqual({ kick: 0, snare: 0, mid: 0, air: 0, rms: 0 });
  });
});
