import { describe, expect, it } from 'vitest';
import { SpectralFeatures } from '../src/features/spectral';

const BINS = 513;

function spectrum(freqs: number[]): Float32Array {
  const mag = new Float32Array(BINS);
  for (const f of freqs) {
    const bin = Math.round(f / (22050 / 1024));
    if (bin >= 0 && bin < BINS) mag[bin] = 1;
  }
  return mag;
}

function flat(value: number): Float32Array {
  const mag = new Float32Array(BINS);
  for (let b = 2; b <= 511; b++) mag[b] = value;
  return mag;
}

describe('SpectralFeatures', () => {
  it('reports a low centroid for bass and a high one for hats', () => {
    const s = new SpectralFeatures();
    const low = s.push(spectrum([60]));
    expect(low.centroid).toBeLessThan(0.09);
    const high = s.push(spectrum([8000]));
    expect(high.centroid).toBeGreaterThan(0.7);
  });

  it('reports high flatness for a flat spectrum and low for a single peak', () => {
    const s = new SpectralFeatures();
    s.push(flat(1));
    const noisy = s.push(flat(1));
    expect(noisy.flatness).toBeGreaterThan(0.8);
    const tonal = s.push(spectrum([440]));
    expect(tonal.flatness).toBeLessThan(0.3);
  });

  it('fires on spectral flux and respects the refractory window', () => {
    const s = new SpectralFeatures();
    for (let i = 0; i < 10; i++) s.push(flat(0.01));
    const onset = s.push(flat(0.5));
    expect(onset.onset).toBe(true);
    let immediate = false;
    for (let i = 0; i < 3; i++) immediate = immediate || s.push(flat(0.5)).onset;
    expect(immediate).toBe(false);
  });

  it('accepts the 128-bin log-mel frame for flux', () => {
    const s = new SpectralFeatures();
    const mel = new Float32Array(128);
    s.push(new Float32Array(BINS), mel);
    mel.fill(2);
    expect(s.push(new Float32Array(BINS), mel).onset).toBe(true);
  });

  it('derives the frame RMS from the spectrum', () => {
    // Hann-windowed sine of amplitude A on bin k: |X[k]| = A*N/4, neighbours A*N/8, scaled by 1/sqrt(N).
    const amp = 0.5;
    const mag = new Float32Array(BINS);
    mag[100] = (amp * 1024) / 4 / 32;
    mag[99] = mag[101] = (amp * 1024) / 8 / 32;
    const s = new SpectralFeatures();
    expect(s.push(mag).level).toBeCloseTo(amp / Math.SQRT2, 3);
    expect(s.push(new Float32Array(BINS)).level).toBe(0);
  });

  it('reports the low-band energy share', () => {
    const s = new SpectralFeatures();
    expect(s.push(spectrum([60])).lowRatio).toBeGreaterThan(0.99);
    expect(s.push(spectrum([8000])).lowRatio).toBe(0);
    expect(s.push(spectrum([60, 3000])).lowRatio).toBeCloseTo(0.5, 2);
    expect(s.push(new Float32Array(BINS)).lowRatio).toBe(0);
  });

  it('counts snare-band onsets up to one every third frame and ignores bass hits', () => {
    const band = (level: number, kick = 0): Float32Array => {
      const mag = new Float32Array(BINS);
      for (let b = 70; b <= 325; b++) mag[b] = level;
      mag[3] = kick;
      return mag;
    };
    const s = new SpectralFeatures();
    let onsets = 0;
    for (let i = 0; i < 60; i++) {
      const hit = i >= 20 && i % 3 === 0;
      if (s.push(band(hit ? 0.2 : 0.05, i % 5 === 0 ? 1 : 0)).rollOnset) onsets++;
    }
    // 13 hits from frame 21 on; the last one is reported a frame late.
    expect(onsets).toBeGreaterThanOrEqual(12);
    expect(onsets).toBeLessThanOrEqual(14);

    s.reset();
    onsets = 0;
    for (let i = 0; i < 60; i++) if (s.push(band(0.1, i % 5 === 0 ? 1 : 0)).rollOnset) onsets++;
    expect(onsets).toBe(0);
  });
});
