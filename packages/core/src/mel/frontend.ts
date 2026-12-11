/**
 * Log-mel front end, matching torchaudio's MelSpectrogram used by Beat This!:
 * sample rate 22050, n_fft 1024, hop 441, 128 slaney mel bins, f_min 30, f_max 11000,
 * hann window (periodic), center=True with reflect padding, power=1 with
 * normalized="frame_length" (magnitude divided by sqrt(n_fft)), then log1p(1000 * mel).
 *
 * Frame k is centred on stream sample k * 441 and needs samples up to k * 441 + 511;
 * the first frame also needs sample 512 because the left reflect padding reaches it.
 *
 * Sample positions are expected to be contiguous. A hole of up to MAX_GAP samples
 * is filled with silence; past that, or when the position goes backwards, the
 * front end skips to the new position instead of computing catch-up frames and
 * reports it through takeSkip() so the caller can reset whatever consumes frames.
 */

export const SAMPLE_RATE = 22050;
export const N_FFT = 1024;
export const HOP = 441;
export const N_MELS = 128;
export const N_BINS = N_FFT / 2 + 1;
/** Largest forward hole (samples) that is bridged with silence. */
export const MAX_GAP = Math.round(SAMPLE_RATE / 4);
const HALF = N_FFT / 2;
const PREFIX = HALF + 1;

export class MelFrontend {
  /** Sparse CSR index over non-zero filterbank entries per mel band (same bin order). */
  private readonly fbStart = new Uint32Array(N_MELS + 1);
  private readonly fbBins: Uint16Array;
  private readonly fbWeights: Float32Array;
  private readonly window = new Float32Array(N_FFT);
  private readonly rev = new Uint32Array(N_FFT);
  private readonly cosT = new Float32Array(HALF);
  private readonly sinT = new Float32Array(HALF);
  private readonly re = new Float32Array(N_FFT);
  private readonly im = new Float32Array(N_FFT);
  private readonly prefix = new Float32Array(PREFIX);
  private buf = new Float32Array(16384);
  private bufStart = 0;
  private bufLen = 0;
  private nextFrame = 0;
  private streamEnd = 0;
  private skipped = false;
  /**
   * Linear gain applied inside the log compression only, so the model sees a
   * quiet input near its training level; `magnitude` stays unscaled.
   */
  gain = 1;
  /** Magnitude spectrum of the most recent frame (513 bins). */
  readonly magnitude = new Float32Array(N_BINS);
  /** Per-frame magnitude spectra aligned with the frames returned by the latest push(). */
  readonly magnitudes: Float32Array[] = [];
  private readonly magPool: Float32Array[] = [];
  constructor(fbanks: Float32Array) {
    if (fbanks.length !== N_BINS * N_MELS) {
      throw new Error(`MelFrontend: expected ${N_BINS * N_MELS} filterbank values, got ${fbanks.length}`);
    }
    let nnz = 0;
    for (let i = 0; i < fbanks.length; i++) if (fbanks[i] !== 0) nnz++;
    this.fbBins = new Uint16Array(nnz);
    this.fbWeights = new Float32Array(nnz);
    let cursor = 0;
    for (let m = 0; m < N_MELS; m++) {
      this.fbStart[m] = cursor;
      for (let f = 0; f < N_BINS; f++) {
        const w = fbanks[f * N_MELS + m];
        if (w !== 0) {
          this.fbBins[cursor] = f;
          this.fbWeights[cursor] = w;
          cursor++;
        }
      }
    }
    this.fbStart[N_MELS] = cursor;
    for (let n = 0; n < N_FFT; n++) {
      this.window[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT);
      let r = 0;
      let v = n;
      for (let b = 0; b < 10; b++) {
        r = (r << 1) | (v & 1);
        v >>>= 1;
      }
      this.rev[n] = r;
    }
    for (let i = 0; i < HALF; i++) {
      const ang = (-2 * Math.PI * i) / N_FFT;
      this.cosT[i] = Math.cos(ang);
      this.sinT[i] = Math.sin(ang);
    }
  }

  /** Frames that became computable with this block, in order. */
  push(samples: Float32Array, samplePos: number): Float32Array[] {
    if (samplePos < this.streamEnd || samplePos - this.streamEnd > MAX_GAP) this.skipTo(samplePos);
    this.streamEnd = samplePos + samples.length;
    this.append(samples, samplePos);
    const frames: Float32Array[] = [];
    this.magnitudes.length = 0;
    const available = samplePos + samples.length;
    for (;;) {
      const needed = this.nextFrame === 0 ? Math.max(HALF, PREFIX) : this.nextFrame * HOP + HALF;
      if (needed > available) break;
      const prev = frames.length - 1;
      if (prev >= 0) {
        let copy = this.magPool[prev];
        if (!copy) {
          copy = new Float32Array(N_BINS);
          this.magPool[prev] = copy;
        }
        copy.set(this.magnitude);
        this.magnitudes[prev] = copy;
      }
      frames.push(this.computeFrame(this.nextFrame));
      this.magnitudes.push(this.magnitude);
      this.nextFrame++;
    }
    return frames;
  }

  /** Index of the next frame push() will return; frame k is centred on sample k * HOP. */
  get frameIndex(): number {
    return this.nextFrame;
  }

  /** True once after push() had to skip over a discontinuity. */
  takeSkip(): boolean {
    const skipped = this.skipped;
    this.skipped = false;
    return skipped;
  }

  reset(): void {
    this.prefix.fill(0);
    this.bufStart = 0;
    this.bufLen = 0;
    this.nextFrame = 0;
    this.streamEnd = 0;
    this.skipped = false;
    this.magnitude.fill(0);
    this.magnitudes.length = 0;
  }

  /** Restart at `samplePos`: the next frame is the first whose window starts there. */
  private skipTo(samplePos: number): void {
    this.reset();
    this.skipped = true;
    if (samplePos <= 0) return;
    this.nextFrame = Math.ceil((samplePos + HALF) / HOP);
    this.bufStart = this.nextFrame * HOP - HALF;
  }

  private append(samples: Float32Array, samplePos: number): void {
    for (let i = 0; i < samples.length; i++) {
      const abs = samplePos + i;
      if (abs >= 0 && abs < PREFIX) this.prefix[abs] = samples[i];
    }
    // Keep every sample the next uncomputed frame still needs; nothing else.
    const keepFrom = Math.max(0, this.nextFrame * HOP - HALF);
    if (this.bufStart + this.bufLen < keepFrom) {
      this.bufStart = keepFrom;
      this.bufLen = 0;
    }
    this.compact(keepFrom);
    let writeAt = samplePos - this.bufStart;
    if (writeAt < 0) {
      // The block starts before the first sample still needed: keep its tail.
      if (-writeAt >= samples.length) return;
      samples = samples.subarray(-writeAt);
      writeAt = 0;
    }
    const need = writeAt + samples.length;
    if (need > this.buf.length) {
      const grown = new Float32Array(Math.max(need, this.buf.length * 2));
      grown.set(this.buf.subarray(0, this.bufLen));
      this.buf = grown;
    }
    if (writeAt > this.bufLen) this.buf.fill(0, this.bufLen, writeAt);
    this.buf.set(samples, writeAt);
    this.bufLen = Math.max(this.bufLen, need);
  }

  private compact(keepFrom: number): void {
    const drop = Math.min(this.bufLen, Math.max(0, keepFrom - this.bufStart));
    if (drop <= 0) return;
    this.buf.copyWithin(0, drop, this.bufLen);
    this.bufLen -= drop;
    this.bufStart += drop;
  }

  private computeFrame(k: number): Float32Array {
    const start = k * HOP - HALF;
    const { re, im, window, buf, bufStart, bufLen, prefix } = this;
    for (let n = 0; n < N_FFT; n++) {
      const s = start + n;
      let v: number;
      if (s < 0) {
        v = prefix[-s];
      } else {
        const idx = s - bufStart;
        v = idx >= 0 && idx < bufLen ? buf[idx] : 0;
      }
      re[n] = v * window[n];
      im[n] = 0;
    }
    this.fft();
    const scale = 1 / Math.sqrt(N_FFT);
    for (let f = 0; f < N_BINS; f++) {
      this.magnitude[f] = Math.sqrt(re[f] * re[f] + im[f] * im[f]) * scale;
    }
    const { magnitude, fbStart, fbBins, fbWeights } = this;
    const out = new Float32Array(N_MELS);
    const scaleMel = 1000 * this.gain;
    for (let m = 0; m < N_MELS; m++) {
      let sum = 0;
      const startIdx = fbStart[m];
      const endIdx = fbStart[m + 1];
      for (let p = startIdx; p < endIdx; p++) sum += magnitude[fbBins[p]] * fbWeights[p];
      out[m] = Math.log1p(scaleMel * sum);
    }
    return out;
  }

  private fft(): void {
    const { re, im, rev, cosT, sinT } = this;
    for (let i = 0; i < N_FFT; i++) {
      const j = rev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }
    for (let len = 2; len <= N_FFT; len <<= 1) {
      const half = len >> 1;
      const step = N_FFT / len;
      for (let i = 0; i < N_FFT; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cosT[k * step];
          const wi = sinT[k * step];
          const a = i + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}
