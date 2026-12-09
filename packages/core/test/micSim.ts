/**
 * Deterministic laptop-microphone simulation for the 22.05 kHz fixtures: a
 * band-limited capsule, room reverb (parallel feedback combs), a crowd of
 * talkers with smooth syllable-rate envelopes plus room hiss at a given SNR,
 * a peak level and optional tanh clipping.
 */

const SR = 22050;

export interface MicCondition {
  /** Peak level of the clean track after the capsule, dBFS. */
  peakDb: number;
  /** Capsule high-pass (4th order) and low-pass (2nd order) corners, Hz; 0 leaves the band open. */
  highPassHz: number;
  lowPassHz: number;
  /** Reverb mix, 0..1. */
  reverb: number;
  /** Music-to-crowd ratio over the whole track, dB; Infinity for none. */
  snrDb: number;
  /** Drive into a tanh clipper; 1 for none. */
  drive: number;
}

function biquad(x: Float32Array, type: 'hp' | 'lp', f: number): Float32Array {
  const w = (2 * Math.PI * f) / SR;
  const c = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const b0 = type === 'lp' ? (1 - c) / 2 : (1 + c) / 2;
  const b1 = type === 'lp' ? 1 - c : -(1 + c);
  const a0 = 1 + alpha;
  const a1 = -2 * c;
  const a2 = 1 - alpha;
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

function rms(x: Float32Array): number {
  let s = 0;
  for (const v of x) s += v * v;
  return Math.sqrt(s / Math.max(1, x.length));
}

function noise(n: number, next: () => number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = next();
  return out;
}

function reverb(x: Float32Array, mix: number): Float32Array {
  const combs: [number, number][] = [
    [558, 0.84],
    [594, 0.83],
    [638, 0.82],
    [678, 0.81],
    [711, 0.8],
    [745, 0.79],
  ];
  const wet = new Float32Array(x.length);
  const line = new Float32Array(x.length);
  for (const [delay, gain] of combs) {
    for (let i = 0; i < x.length; i++) {
      line[i] = x[i] + (i >= delay ? gain * line[i - delay] : 0);
      wet[i] += line[i] * (0.3 / combs.length);
    }
  }
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = (1 - mix) * x[i] + mix * wet[i];
  return out;
}

function crowd(n: number, next: () => number): Float32Array {
  const out = new Float32Array(n);
  for (let talker = 0; talker < 4; talker++) {
    const voice = biquad(biquad(biquad(noise(n, next), 'hp', 250), 'lp', 3500), 'lp', 3500);
    const env = biquad(biquad(noise(n, next), 'lp', 4), 'lp', 4);
    const envRms = rms(env) || 1;
    for (let i = 0; i < n; i++) out[i] += voice[i] * Math.max(0, env[i] / envRms + 0.3);
  }
  const hiss = biquad(noise(n, next), 'lp', 6000);
  const crowdRms = rms(out) || 1;
  const hissRms = rms(hiss) || 1;
  for (let i = 0; i < n; i++) out[i] = out[i] / crowdRms + (0.3 * hiss[i]) / hissRms;
  return out;
}

export function simulateMic(input: Float32Array, c: MicCondition, seed = 12345): Float32Array {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
  let x = input;
  if (c.highPassHz > 0) x = biquad(biquad(x, 'hp', c.highPassHz), 'hp', c.highPassHz);
  if (c.lowPassHz > 0) x = biquad(x, 'lp', c.lowPassHz);
  if (c.reverb > 0) x = reverb(x, c.reverb);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const gain = 10 ** (c.peakDb / 20) / Math.max(1e-9, peak);
  const noiseGain = Number.isFinite(c.snrDb) ? rms(x) * 10 ** (-c.snrDb / 20) : 0;
  const room = noiseGain > 0 ? crowd(x.length, next) : null;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = (x[i] + (room ? noiseGain * room[i] : 0)) * gain * c.drive;
    out[i] = c.drive > 1 ? Math.tanh(v) : v;
  }
  return out;
}
