import { describe, expect, it } from 'vitest';
import { ChromaKey } from '../src/features/chroma';
import { GrooveFeatures } from '../src/features/groove';
import { LoudnessMeter } from '../src/features/loudness';
import { MoodFeatures } from '../src/features/mood';
import { BarNovelty } from '../src/features/novelty';
import type { BeatFeatures } from '../src/features/structure';
import type { LoudnessValues } from '../src/features/loudness';

const SR = 22050;
const N_FFT = 1024;
const BINS = N_FFT / 2 + 1;

function sine(freq: number, amp: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

function spectrum(freqs: number[]): Float32Array {
  const mag = new Float32Array(BINS);
  for (const f of freqs) {
    const bin = Math.round((f * N_FFT) / SR);
    if (bin > 0 && bin < BINS) mag[bin] = 1;
  }
  return mag;
}

function loudness(shortTerm: number): LoudnessValues {
  return { momentary: shortTerm, shortTerm, integrated: shortTerm, lra: 0, plr: 0, peakDb: -20, energy: 0.5 };
}

function features(overrides: Partial<BeatFeatures> = {}): BeatFeatures {
  return {
    loud: 0.5,
    levelDb: -20,
    kickPresent: true,
    centroid: 0.4,
    flatness: 0.3,
    onsetRate: 2,
    tension: 0,
    lowRatio: 0.5,
    rollRate: 2,
    ...overrides,
  };
}

describe('LoudnessMeter', () => {
  it('measures a 1 kHz sine near its theoretical LUFS', () => {
    const meter = new LoudnessMeter(SR);
    const samples = sine(1000, 0.1, 2);
    for (let i = 0; i < samples.length; i += 128) meter.push(samples.subarray(i, Math.min(samples.length, i + 128)));
    const v = meter.value;
    // RMS 0.0707 -> -23.7 LUFS before the K-weighting shelf's small 1 kHz lift.
    expect(v.shortTerm).toBeGreaterThan(-26);
    expect(v.shortTerm).toBeLessThan(-21);
    expect(v.integrated).toBeGreaterThan(-26);
    expect(v.integrated).toBeLessThan(-21);
    expect(v.lra).toBeGreaterThanOrEqual(0);
    expect(v.plr).toBeGreaterThan(0);
    expect(v.energy).toBeGreaterThanOrEqual(0);
    expect(v.energy).toBeLessThanOrEqual(1);
  });

  it('reads silence as very quiet', () => {
    const meter = new LoudnessMeter(SR);
    const silence = new Float32Array(2 * SR);
    for (let i = 0; i < silence.length; i += 128) meter.push(silence.subarray(i, Math.min(silence.length, i + 128)));
    expect(meter.value.shortTerm).toBeLessThan(-60);
    expect(meter.value.energy).toBe(0);
    // No peak to measure: the peak-to-loudness ratio is not a huge positive number.
    expect(meter.value.plr).toBe(0);
  });
});

describe('ChromaKey', () => {
  it('finds C major from a C major triad', () => {
    const key = new ChromaKey(SR, N_FFT, 50);
    const mag = spectrum([261.63, 329.63, 392.0]);
    for (let i = 0; i < 200; i++) key.push(mag);
    key.onBeat(0.5);
    const out = key.onBeat(0.5);
    expect(out.key).toBe(0);
    expect(out.mode).toBe('major');
    expect(out.confidence).toBeGreaterThan(0.1);
  });

  it('finds A minor from an A minor triad', () => {
    const key = new ChromaKey(SR, N_FFT, 50);
    const mag = spectrum([220.0, 261.63, 329.63]);
    for (let i = 0; i < 200; i++) key.push(mag);
    key.onBeat(0.5);
    const out = key.onBeat(0.5);
    expect(out.key).toBe(9);
    expect(out.mode).toBe('minor');
  });

  it('reports unknown for a flat spectrum', () => {
    const key = new ChromaKey(SR, N_FFT, 50);
    const mag = new Float32Array(BINS).fill(1);
    for (let i = 0; i < 200; i++) key.push(mag);
    key.onBeat(0.5);
    const out = key.onBeat(0.5);
    expect(out.key).toBe(-1);
    expect(out.mode).toBe('unknown');
  });
});

describe('GrooveFeatures', () => {
  it('separates on-beat from offbeat onsets', () => {
    const on = new GrooveFeatures();
    const off = new GrooveFeatures();
    const period = 0.5;
    for (let i = 0; i < 8; i++) {
      on.onFrame(i * period + 0.01, true);
      on.onBeat((i + 1) * period, period, 1);
      off.onFrame(i * period + period / 2, true);
      off.onBeat((i + 1) * period, period, 1);
    }
    const onBeat = on.onBeat(8 * period, period, 1);
    const offBeat = off.onBeat(8 * period, period, 1);
    expect(onBeat.syncopation).toBeLessThan(0.2);
    expect(offBeat.syncopation).toBeGreaterThan(onBeat.syncopation);
    expect(onBeat.pulseClarity).toBeGreaterThan(0.6);
  });

  it('reads a late offbeat as swing', () => {
    const groove = new GrooveFeatures();
    const period = 0.5;
    for (let i = 0; i < 8; i++) {
      groove.onFrame(i * period + 0.6 * period, true);
      groove.onBeat((i + 1) * period, period, 1);
    }
    const out = groove.onBeat(8 * period, period, 1);
    expect(out.swing).toBeGreaterThan(0.1);
  });

  it('keeps microtiming low for a steady period', () => {
    const groove = new GrooveFeatures();
    for (let i = 0; i < 8; i++) groove.onBeat(i * 0.5, 0.5, 1);
    const out = groove.onBeat(4, 0.5, 1);
    expect(out.microtiming).toBeLessThan(0.1);
    expect(Math.abs(out.bpmDrift)).toBeLessThan(0.5);
  });
});

describe('BarNovelty', () => {
  it('stays low through repeated bars and rises on a change', () => {
    const novelty = new BarNovelty();
    const a = new Float32Array(12);
    a[0] = 1;
    const b = new Float32Array(12);
    b[6] = 1;
    let last = { novelty: 0, boundary: false };
    for (let i = 0; i < 8; i++) last = novelty.onBeat(features(), a, loudness(-20), true);
    expect(last.novelty).toBeLessThan(0.2);
    expect(last.boundary).toBe(false);
    let sawBoundary = false;
    for (let i = 0; i < 4; i++) {
      last = novelty.onBeat(features({ centroid: 0.8, levelDb: -10 }), b, loudness(-10), true);
      sawBoundary ||= last.boundary;
    }
    expect(last.novelty).toBeGreaterThan(0.4);
    expect(sawBoundary).toBe(true);
  });
});

describe('MoodFeatures', () => {
  it('reads major and bright as more positive than minor and dark', () => {
    const bright = new MoodFeatures();
    const dark = new MoodFeatures();
    const base = {
      loud: 0.8,
      levelDb: -12,
      centroid: 0.7,
      flatness: 0.2,
      onsetRate: 4,
      lowRatio: 0.6,
      key: 0,
      keyConfidence: 0.8,
      pulseClarity: 0.8,
      syncopation: 0.4,
      bpm: 128,
    };
    let b = { valence: 0.5, arousal: 0.5, confidence: 0 };
    let d = { valence: 0.5, arousal: 0.5, confidence: 0 };
    for (let i = 0; i < 60; i++) {
      b = bright.onBeat({ ...base, mode: 'major' });
      d = dark.onBeat({ ...base, mode: 'minor', centroid: 0.2, flatness: 0.7, loud: 0.2, onsetRate: 1, bpm: 70 });
    }
    expect(b.valence).toBeGreaterThan(d.valence);
    expect(b.arousal).toBeGreaterThan(d.arousal);
    expect(b.confidence).toBeGreaterThan(0);
  });
});
