/**
 * EBU R128 loudness: K-weighted momentary (400 ms), short-term (3 s), gated
 * integrated loudness, loudness range and peak-to-loudness ratio.
 *
 * `energy` is the short-term loudness normalised against the track's own
 * recent range, so a quiet acoustic recording and a loud master read the same.
 * Absolute LUFS values are kept for displays and OSC.
 */

const BLOCK_S = 0.1;
const MOMENTARY_BLOCKS = 4;
const SHORT_TERM_BLOCKS = 30;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;
const LRA_LOW = 0.1;
const LRA_HIGH = 0.95;
const HISTORY = 36000; // one hour at 10 Hz
const ENERGY_HISTORY = 1200; // two minutes
const ENERGY_FLOOR_LU = 6;
const LRA_INTERVAL = 10;
const ENERGY_INTERVAL = 10;

class Biquad {
  b0 = 0;
  b1 = 0;
  b2 = 0;
  a1 = 0;
  a2 = 0;
  x1 = 0;
  x2 = 0;
  y1 = 0;
  y2 = 0;

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
}

export interface LoudnessValues {
  /** 400 ms loudness, LUFS. */
  momentary: number;
  /** 3 s loudness, LUFS. */
  shortTerm: number;
  /** Gated integrated loudness since the stream started, LUFS. */
  integrated: number;
  /** Loudness range (10th-95th percentile of short-term loudness), LU. */
  lra: number;
  /** Sample peak over the short-term window minus short-term loudness, LU. */
  plr: number;
  /** Sample peak over the short-term window, dBFS. */
  peakDb: number;
  /** Short-term loudness normalised to the track's own range, 0..1. */
  energy: number;
}

function loudness(meanSquare: number): number {
  return -0.691 + 10 * Math.log10(meanSquare + 1e-12);
}

export class LoudnessMeter {
  private readonly shelf = new Biquad();
  private readonly highpass = new Biquad();
  private readonly blockSamples: number;
  private sumSq = 0;
  private peak = 0;
  private blockCount = 0;
  /** 100 ms mean squares, at most the short-term window. */
  private readonly blocks: number[] = [];
  /** 100 ms sample peaks, at most the short-term window. */
  private readonly blockPeaks: number[] = [];
  /** 400 ms mean squares, for the gated integrated loudness. */
  private readonly blockHistory: number[] = [];
  /** Short-term loudness values above the absolute gate, for LRA. */
  private readonly shortHistory: number[] = [];
  /** Short-term loudness values for the relative energy range. */
  private readonly energyHistory: number[] = [];
  private sinceLra = 0;
  private sinceEnergy = 0;
  private values: LoudnessValues = {
    momentary: -70,
    shortTerm: -70,
    integrated: -70,
    lra: 0,
    plr: 0,
    peakDb: -100,
    energy: 0,
  };

  constructor(sampleRate: number) {
    this.blockSamples = Math.max(1, Math.round(BLOCK_S * sampleRate));
    this.setKWeighting(sampleRate);
  }

  push(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y = this.highpass.process(this.shelf.process(x));
      this.sumSq += y * y;
      const a = Math.abs(x);
      if (a > this.peak) this.peak = a;
      if (++this.blockCount >= this.blockSamples) this.finishBlock();
    }
  }

  get value(): LoudnessValues {
    return this.values;
  }

  reset(): void {
    this.shelf.reset();
    this.highpass.reset();
    this.sumSq = 0;
    this.peak = 0;
    this.blockCount = 0;
    this.blocks.length = 0;
    this.blockPeaks.length = 0;
    this.blockHistory.length = 0;
    this.shortHistory.length = 0;
    this.energyHistory.length = 0;
    this.sinceLra = 0;
    this.sinceEnergy = 0;
    this.values = {
      momentary: -70,
      shortTerm: -70,
      integrated: -70,
      lra: 0,
      plr: 0,
      peakDb: -100,
      energy: 0,
    };
  }

  private finishBlock(): void {
    const meanSquare = this.sumSq / this.blockCount;
    const peak = this.peak;
    this.sumSq = 0;
    this.peak = 0;
    this.blockCount = 0;

    this.blocks.push(meanSquare);
    if (this.blocks.length > SHORT_TERM_BLOCKS) this.blocks.shift();
    this.blockPeaks.push(peak);
    if (this.blockPeaks.length > SHORT_TERM_BLOCKS) this.blockPeaks.shift();

    if (this.blocks.length >= MOMENTARY_BLOCKS) {
      let sum = 0;
      for (let i = this.blocks.length - MOMENTARY_BLOCKS; i < this.blocks.length; i++) sum += this.blocks[i];
      this.blockHistory.push(sum / MOMENTARY_BLOCKS);
      if (this.blockHistory.length > HISTORY) this.blockHistory.shift();
    }

    const momentary = this.blocks.length >= MOMENTARY_BLOCKS ? this.meanLast(MOMENTARY_BLOCKS) : meanSquare;
    const shortTerm = this.blocks.length >= SHORT_TERM_BLOCKS ? this.meanLast(SHORT_TERM_BLOCKS) : this.meanAll(this.blocks);
    const momentaryLufs = loudness(momentary);
    const shortTermLufs = loudness(shortTerm);

    if (shortTermLufs > ABSOLUTE_GATE) {
      this.shortHistory.push(shortTermLufs);
      if (this.shortHistory.length > HISTORY) this.shortHistory.shift();
      this.energyHistory.push(shortTermLufs);
      if (this.energyHistory.length > ENERGY_HISTORY) this.energyHistory.shift();
    }

    let peakDb = -100;
    for (const p of this.blockPeaks) peakDb = Math.max(peakDb, 20 * Math.log10(p + 1e-12));

    this.sinceLra++;
    if (this.sinceLra >= LRA_INTERVAL) {
      this.sinceLra = 0;
      this.values.lra = this.loudnessRange();
    }
    this.sinceEnergy++;
    if (this.sinceEnergy >= ENERGY_INTERVAL) {
      this.sinceEnergy = 0;
      this.values.energy = this.relativeEnergy(shortTermLufs);
    }

    this.values = {
      momentary: momentaryLufs,
      shortTerm: shortTermLufs,
      integrated: this.integratedLoudness(),
      lra: this.values.lra,
      plr: peakDb <= -99 ? 0 : peakDb - shortTermLufs,
      peakDb,
      energy: this.values.energy,
    };
  }

  private meanLast(count: number): number {
    let sum = 0;
    for (let i = this.blocks.length - count; i < this.blocks.length; i++) sum += this.blocks[i];
    return sum / count;
  }

  private meanAll(values: number[]): number {
    if (values.length === 0) return 0;
    let sum = 0;
    for (const v of values) sum += v;
    return sum / values.length;
  }

  private integratedLoudness(): number {
    const blocks = this.blockHistory;
    if (blocks.length === 0) return -70;
    let sum = 0;
    let n = 0;
    for (const ms of blocks) {
      if (loudness(ms) > ABSOLUTE_GATE) {
        sum += ms;
        n++;
      }
    }
    if (n === 0) return -70;
    const ungated = loudness(sum / n);
    const relative = ungated + RELATIVE_GATE;
    let sum2 = 0;
    let n2 = 0;
    for (const ms of blocks) {
      const l = loudness(ms);
      if (l > ABSOLUTE_GATE && l > relative) {
        sum2 += ms;
        n2++;
      }
    }
    return n2 > 0 ? loudness(sum2 / n2) : ungated;
  }

  private loudnessRange(): number {
    const values = this.shortHistory;
    if (values.length < 10) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const lo = sorted[Math.floor(LRA_LOW * (sorted.length - 1))];
    const hi = sorted[Math.floor(LRA_HIGH * (sorted.length - 1))];
    return Math.max(0, hi - lo);
  }

  private relativeEnergy(shortTerm: number): number {
    const values = this.energyHistory;
    if (values.length < 100) return Math.min(1, Math.max(0, (shortTerm + 40) / 35));
    const sorted = [...values].sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.1 * (sorted.length - 1))];
    const hi = sorted[Math.floor(0.9 * (sorted.length - 1))];
    return Math.min(1, Math.max(0, (shortTerm - lo) / Math.max(ENERGY_FLOOR_LU, hi - lo)));
  }

  /** ITU-R BS.1770-4 K-weighting: high shelf then RLB high-pass. */
  private setKWeighting(sampleRate: number): void {
    const shelfF0 = 1681.974450955533;
    const shelfGain = 3.999843853973347;
    const shelfQ = 0.7071752369554196;
    const k = Math.tan((Math.PI * shelfF0) / sampleRate);
    const vh = 10 ** (shelfGain / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / shelfQ + k * k;
    this.shelf.b0 = (vh + (vb * k) / shelfQ + k * k) / a0;
    this.shelf.b1 = (2 * (k * k - vh)) / a0;
    this.shelf.b2 = (vh - (vb * k) / shelfQ + k * k) / a0;
    this.shelf.a1 = (2 * (k * k - 1)) / a0;
    this.shelf.a2 = (1 - k / shelfQ + k * k) / a0;

    const hpF0 = 38.13547087602444;
    const hpQ = 0.5003270373238773;
    const hk = Math.tan((Math.PI * hpF0) / sampleRate);
    const ha0 = 1 + hk / hpQ + hk * hk;
    this.highpass.b0 = 1 / ha0;
    this.highpass.b1 = -2 / ha0;
    this.highpass.b2 = 1 / ha0;
    this.highpass.a1 = (2 * (hk * hk - 1)) / ha0;
    this.highpass.a2 = (1 - hk / hpQ + hk * hk) / ha0;
  }
}
