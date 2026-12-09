/**
 * Bar-level novelty: a causal self-similarity check over the last bars.
 *
 * Each bar becomes a vector of chroma, band balance, brightness, noisiness,
 * level, onset density and loudness. The novelty of a bar is how unlike the
 * previous four bars it is compared with the four before them; a repeat of an
 * older section is discounted. The value is normalised against the track's
 * own novelty history, so the threshold does not depend on genre or level.
 */

import type { LoudnessValues } from './loudness';
import type { BeatFeatures } from './structure';

const DIM = 20;
const HISTORY = 64;
const MIN_BARS = 8;
const RECENT = 4;
const BOUNDARY = 0.6;
const BOUNDARY_GAP = 4;

export interface NoveltyValues {
  /** 0..1, normalised against the track's own novelty history. */
  novelty: number;
  /** True on a bar that looks like a section change. */
  boundary: boolean;
}

function meanVector(vectors: Float32Array[]): Float32Array {
  const out = new Float32Array(DIM);
  if (vectors.length === 0) return out;
  for (const v of vectors) for (let i = 0; i < DIM; i++) out[i] += v[i];
  for (let i = 0; i < DIM; i++) out[i] /= vectors.length;
  return out;
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < DIM; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) + 1e-9);
}

export class BarNovelty {
  private bars: Float32Array[] = [];
  private noveltyHistory: number[] = [];
  private lastBoundary = -Infinity;
  private barIndex = 0;
  private value: NoveltyValues = { novelty: 0, boundary: false };

  onBeat(features: BeatFeatures, chroma: Float32Array, loudness: LoudnessValues, barStart: boolean): NoveltyValues {
    if (!barStart) return this.value;
    const v = new Float32Array(DIM);
    for (let i = 0; i < 12; i++) v[i] = chroma[i];
    v[12] = (features.lowRatio ?? 0) * 0.5;
    v[13] = (features.centroid ?? 0) * 0.5;
    v[14] = (features.flatness ?? 0) * 0.5;
    v[15] = ((features.levelDb ?? -60) / 60) * 0.5;
    v[16] = ((features.onsetRate ?? 0) / 8) * 0.5;
    v[17] = ((features.rollRate ?? 0) / 8) * 0.5;
    v[18] = ((loudness.shortTerm ?? -60) / 60) * 0.5;
    v[19] = ((loudness.plr ?? 0) / 20) * 0.5;

    this.bars.push(v);
    if (this.bars.length > HISTORY) this.bars.shift();
    this.barIndex++;
    if (this.bars.length < MIN_BARS) {
      this.value = { novelty: 0, boundary: false };
      return this.value;
    }

    const n = this.bars.length;
    const recent = meanVector(this.bars.slice(n - RECENT));
    const before = meanVector(this.bars.slice(n - 2 * RECENT, n - RECENT));
    let raw = 1 - cosine(recent, before);

    let repeat = 0;
    for (let i = 0; i < n - 2 * RECENT; i++) repeat = Math.max(repeat, cosine(this.bars[n - 1], this.bars[i]));
    if (repeat > 0.9) raw *= 0.5;

    this.noveltyHistory.push(raw);
    if (this.noveltyHistory.length > HISTORY) this.noveltyHistory.shift();
    const sorted = [...this.noveltyHistory].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(0.5 * (sorted.length - 1))];
    const p90 = sorted[Math.floor(0.9 * (sorted.length - 1))];
    const novelty = Math.min(1, Math.max(0, (raw - p50) / Math.max(0.1, p90 - p50)));
    const boundary = novelty > BOUNDARY && this.barIndex - this.lastBoundary >= BOUNDARY_GAP;
    if (boundary) this.lastBoundary = this.barIndex;
    this.value = { novelty, boundary };
    return this.value;
  }

  reset(): void {
    this.bars = [];
    this.noveltyHistory = [];
    this.lastBoundary = -Infinity;
    this.barIndex = 0;
    this.value = { novelty: 0, boundary: false };
  }
}
