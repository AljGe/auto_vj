/**
 * Chroma and key: a 12-bin pitch-class profile from the existing magnitude
 * spectrum, correlated against the Krumhansl-Schmuckler major and minor
 * profiles. The estimate is smoothed over several seconds and only switches
 * after two consecutive beats agree, so a percussive or atonal passage reads
 * as unknown instead of flickering between relative keys.
 */

const MIN_HZ = 65;
const MAX_HZ = 4000;
const KEY_TAU_S = 8;
const SWITCH_BEATS = 2;

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export type KeyMode = 'major' | 'minor' | 'unknown';

export interface KeyValues {
  /** Pitch class 0..11 (C = 0), or -1 when the estimate is not usable. */
  key: number;
  mode: KeyMode;
  /** 0..1; low for atonal, percussive or very quiet material. */
  confidence: number;
  /** Normalised 12-bin chroma, a copy. */
  chroma: Float32Array;
}

function pearson(chroma: Float32Array, profile: readonly number[], key: number): number {
  let meanC = 0;
  let meanP = 0;
  for (let i = 0; i < 12; i++) {
    meanC += chroma[i];
    meanP += profile[i];
  }
  meanC /= 12;
  meanP /= 12;
  let cov = 0;
  let varC = 0;
  let varP = 0;
  for (let i = 0; i < 12; i++) {
    const c = chroma[(key + i) % 12] - meanC;
    const p = profile[i] - meanP;
    cov += c * p;
    varC += c * c;
    varP += p * p;
  }
  return cov / (Math.sqrt(varC * varP) + 1e-9);
}

export class ChromaKey {
  private readonly binPc: Int8Array;
  private readonly binWeight: Float32Array;
  private readonly frame = new Float32Array(12);
  private readonly chroma = new Float32Array(12);
  private readonly alpha: number;
  private key = -1;
  private mode: KeyMode = 'unknown';
  private confidence = 0;
  private candidate = -1;
  private candidateMode: KeyMode = 'unknown';
  private candidateCount = 0;

  constructor(sampleRate: number, nFft: number, fps = 50) {
    const bins = nFft / 2 + 1;
    this.binPc = new Int8Array(bins).fill(-1);
    this.binWeight = new Float32Array(bins);
    const binHz = sampleRate / nFft;
    for (let b = 1; b < bins; b++) {
      const hz = b * binHz;
      if (hz < MIN_HZ || hz > MAX_HZ) continue;
      const midi = 69 + 12 * Math.log2(hz / 440);
      const nearest = Math.round(midi);
      this.binPc[b] = ((nearest % 12) + 12) % 12;
      const cents = Math.abs(midi - nearest) * 100;
      this.binWeight[b] = Math.max(0, 1 - cents / 50);
    }
    this.alpha = 1 - Math.exp(-1 / (KEY_TAU_S * fps));
  }

  push(magnitude: Float32Array): void {
    this.frame.fill(0);
    let sum = 0;
    const bins = Math.min(magnitude.length, this.binPc.length);
    for (let b = 1; b < bins; b++) {
      const pc = this.binPc[b];
      if (pc < 0) continue;
      const v = magnitude[b] * magnitude[b] * this.binWeight[b];
      this.frame[pc] += v;
      sum += v;
    }
    if (sum <= 1e-12) return;
    for (let i = 0; i < 12; i++) this.frame[i] /= sum;
    for (let i = 0; i < 12; i++) this.chroma[i] += this.alpha * (this.frame[i] - this.chroma[i]);
  }

  onBeat(_period: number): KeyValues {
    const estimate = this.estimate();
    if (estimate.key !== this.key || estimate.mode !== this.mode) {
      if (estimate.key === this.candidate && estimate.mode === this.candidateMode) {
        this.candidateCount++;
      } else {
        this.candidate = estimate.key;
        this.candidateMode = estimate.mode;
        this.candidateCount = 1;
      }
      if (this.candidateCount >= SWITCH_BEATS) {
        this.key = estimate.key;
        this.mode = estimate.mode;
        this.confidence = estimate.confidence;
        this.candidateCount = 0;
      }
    } else {
      this.confidence = estimate.confidence;
      this.candidateCount = 0;
    }
    return { key: this.key, mode: this.mode, confidence: this.confidence, chroma: this.chroma.slice() };
  }

  reset(): void {
    this.frame.fill(0);
    this.chroma.fill(0);
    this.key = -1;
    this.mode = 'unknown';
    this.confidence = 0;
    this.candidate = -1;
    this.candidateMode = 'unknown';
    this.candidateCount = 0;
  }

  private estimate(): { key: number; mode: KeyMode; confidence: number } {
    let sum = 0;
    let max = 0;
    for (let i = 0; i < 12; i++) {
      sum += this.chroma[i];
      if (this.chroma[i] > max) max = this.chroma[i];
    }
    if (sum <= 1e-9) return { key: -1, mode: 'unknown', confidence: 0 };
    const clarity = max > 0 ? (max - sum / 12) / max : 0;
    let entropy = 0;
    for (let i = 0; i < 12; i++) {
      const p = this.chroma[i] / sum;
      if (p > 0) entropy -= p * Math.log(p);
    }
    entropy /= Math.log(12);

    let best = -Infinity;
    let second = -Infinity;
    let bestKey = -1;
    let bestMode: KeyMode = 'unknown';
    for (let k = 0; k < 12; k++) {
      const major = pearson(this.chroma, MAJOR, k);
      if (major > best) {
        second = best;
        best = major;
        bestKey = k;
        bestMode = 'major';
      } else if (major > second) {
        second = major;
      }
      const minor = pearson(this.chroma, MINOR, k);
      if (minor > best) {
        second = best;
        best = minor;
        bestKey = k;
        bestMode = 'minor';
      } else if (minor > second) {
        second = minor;
      }
    }

    const margin = best - second;
    const confidence = Math.min(
      1,
      Math.max(0, 0.6 * Math.min(1, Math.max(0, margin * 4)) + 0.4 * Math.min(1, Math.max(0, clarity * 3))),
    );
    if (best < 0.3 || clarity < 0.1 || entropy > 0.9) return { key: -1, mode: 'unknown', confidence: 0 };
    return { key: bestKey, mode: bestMode, confidence };
  }
}
