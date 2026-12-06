/**
 * Per-frame spectral descriptors: brightness (centroid), noisiness (flatness),
 * a full-band spectral-flux onset detector, the frame level and low-band
 * energy share, and an onset detector restricted to the snare/noise band
 * (used to measure roll density). Magnitude input is the 513-bin spectrum
 * from the mel front end; when the 128 log-mel frame is supplied the
 * full-band flux runs on it.
 */

const N_FFT = 1024;
const BIN_HZ = 22050 / N_FFT;
const MIN_BIN = Math.ceil(30 / BIN_HZ);
const MAX_BIN = Math.min(512, Math.floor(11000 / BIN_HZ));
const CENTROID_HZ = 5000;
const FLUX_LOOKBACK = 25;
const FLUX_THRESHOLD = 1.5;
const FLUX_REFRACTORY = 3;
const HANN_POWER = 0.375; // mean of the squared Hann window
const LOW_MAX_BIN = Math.floor(150 / BIN_HZ);
const ROLL_MIN_BIN = Math.round(1500 / BIN_HZ);
const ROLL_MAX_BIN = Math.round(7000 / BIN_HZ);
const ROLL_BANDS = 8;
const ROLL_LOOKBACK = 12;
const ROLL_THRESHOLD = 0.35;
const ROLL_MIN_FLUX = 0.2; // mean log-energy rise per sub-band (~0.9 dB), above the jitter of steady noise

export interface SpectralResult {
  centroid: number;
  flatness: number;
  onset: boolean;
  /** Linear RMS of the analysis frame, derived from the spectrum. */
  level: number;
  /** Share of the frame energy below 150 Hz, 0..1. */
  lowRatio: number;
  /** Onset in the 1.5-7 kHz band (snare, clap, noise hits); reported one frame late. */
  rollOnset: boolean;
}

export class SpectralFeatures {
  private previous: Float32Array | null = null;
  private fluxHistory: number[] = [];
  private refractory = 0;
  private readonly rollPrev = new Float32Array(ROLL_BANDS);
  private rollPrimed = false;
  private rollFlux1 = 0;
  private rollFlux2 = 0;
  private rollHistory: number[] = [];

  push(magnitude: Float32Array, mel?: Float32Array): SpectralResult {
    let num = 0;
    let den = 0;
    let logSum = 0;
    let count = 0;
    for (let b = MIN_BIN; b <= MAX_BIN; b++) {
      const mag = magnitude[b];
      den += mag;
      num += mag * b * BIN_HZ;
      logSum += Math.log10(mag + 1e-12);
      count++;
    }
    const centroid = den > 0 ? Math.min(1, Math.max(0, num / den / CENTROID_HZ)) : 0;
    const flatness = count > 0 ? Math.min(1, Math.max(0, (logSum / count - Math.log10(den / count + 1e-12) + 2.5) / 2)) : 0;

    let energy = 0;
    let low = 0;
    const top = Math.min(magnitude.length, N_FFT / 2);
    for (let b = 1; b < top; b++) {
      const p = magnitude[b] * magnitude[b];
      energy += p;
      if (b >= MIN_BIN && b <= LOW_MAX_BIN) low += p;
    }
    const level = Math.sqrt((2 * energy) / (N_FFT * HANN_POWER));
    const lowRatio = energy > 1e-12 ? low / energy : 0;

    let onset = false;
    const bands = mel ?? magnitude;
    const useMel = mel !== undefined;
    if (!this.previous || this.previous.length !== bands.length) {
      this.previous = new Float32Array(bands.length);
    }
    let flux = 0;
    for (let i = 0; i < bands.length; i++) {
      const v = useMel ? bands[i] : Math.log1p(1000 * bands[i]);
      const d = v - this.previous[i];
      if (d > 0) flux += d;
      this.previous[i] = v;
    }
    let mean = 0;
    for (const f of this.fluxHistory) mean += f;
    mean = this.fluxHistory.length > 0 ? mean / this.fluxHistory.length : 0;
    if (flux > 0 && flux > FLUX_THRESHOLD * mean && this.refractory <= 0) {
      onset = true;
      this.refractory = FLUX_REFRACTORY;
    }
    if (this.refractory > 0) this.refractory--;
    this.fluxHistory.push(flux);
    if (this.fluxHistory.length > FLUX_LOOKBACK) this.fluxHistory.shift();

    return { centroid, flatness, onset, level, lowRatio, rollOnset: this.rollOnset(magnitude) };
  }

  reset(): void {
    this.previous = null;
    this.fluxHistory = [];
    this.refractory = 0;
    this.rollPrev.fill(0);
    this.rollPrimed = false;
    this.rollFlux1 = 0;
    this.rollFlux2 = 0;
    this.rollHistory = [];
  }

  /**
   * Log-energy flux over eight sub-bands of 1.5-7 kHz, peak picked: the
   * previous frame is an onset when it is a local maximum that stands out
   * from the recent mean. 20 ms frames resolve rolls up to 32nd notes.
   */
  private rollOnset(magnitude: Float32Array): boolean {
    const width = (ROLL_MAX_BIN - ROLL_MIN_BIN) / ROLL_BANDS;
    let flux = 0;
    for (let i = 0; i < ROLL_BANDS; i++) {
      const from = Math.round(ROLL_MIN_BIN + i * width);
      const to = Math.min(magnitude.length, Math.round(ROLL_MIN_BIN + (i + 1) * width));
      let e = 0;
      for (let b = from; b < to; b++) e += magnitude[b] * magnitude[b];
      const v = Math.log(e + 1e-7);
      const d = v - this.rollPrev[i];
      if (this.rollPrimed && d > 0) flux += d;
      this.rollPrev[i] = v;
    }
    flux /= ROLL_BANDS;
    this.rollPrimed = true;

    let mean = 0;
    for (const f of this.rollHistory) mean += f;
    mean = this.rollHistory.length > 0 ? mean / this.rollHistory.length : 0;
    const candidate = this.rollFlux1;
    const hit =
      candidate > this.rollFlux2 &&
      candidate >= flux &&
      candidate >= ROLL_MIN_FLUX &&
      candidate >= ROLL_THRESHOLD * mean + ROLL_MIN_FLUX;
    this.rollHistory.push(flux);
    if (this.rollHistory.length > ROLL_LOOKBACK) this.rollHistory.shift();
    this.rollFlux2 = this.rollFlux1;
    this.rollFlux1 = flux;
    return hit;
  }
}
