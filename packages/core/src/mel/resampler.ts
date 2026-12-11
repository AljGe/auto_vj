/**
 * Streaming downsampler (Kaiser-windowed sinc, polyphase table with linear
 * interpolation between phases) that the capture worklet runs, so the analysis
 * AudioContext can stay at the device rate instead of going through the
 * browser's cross-rate MediaStream resampler. The class must stay
 * self-contained (no imports, no module constants): the worklet is built from
 * its source text.
 *
 * Output sample n is the band-limited input at position n * inRate / outRate
 * counted from the first input sample of the stream, so output timestamps need
 * no group-delay correction; the latency is half the kernel (~0.75 ms).
 */
export class StreamResampler {
  readonly inRate: number;
  readonly outRate: number;
  private readonly step: number;
  private readonly half: number;
  private readonly width: number;
  private readonly phases: number;
  private readonly table: Float32Array;
  private buf: Float32Array;
  private len = 0;
  /** Input index (from the stream start) of buf[0]. */
  private base = 0;
  /** Next output index. */
  private next = 0;
  private readonly block: Float32Array;
  private filled = 0;
  private blockStart = 0;

  constructor(inRate: number, outRate: number, blockSize = 128, zeros = 16, phases = 256) {
    this.inRate = inRate;
    this.outRate = outRate;
    this.step = inRate / outRate;
    this.phases = phases;
    this.block = new Float32Array(blockSize);
    // Cutoff in cycles per input sample: 95 % of the output Nyquist.
    const fc = (0.5 * 0.95 * Math.min(outRate, inRate)) / inRate;
    this.half = Math.ceil(zeros / (2 * fc));
    this.width = 2 * this.half;
    const beta = 8.6;
    const i0 = (x: number): number => {
      let sum = 1;
      let term = 1;
      for (let k = 1; k < 40; k++) {
        term *= (x / (2 * k)) * (x / (2 * k));
        sum += term;
      }
      return sum;
    };
    const norm = i0(beta);
    // Row p holds the taps for a fractional position p / phases: tap j sits at
    // input offset j - half + 1 from floor(position).
    this.table = new Float32Array((phases + 1) * this.width);
    for (let p = 0; p <= phases; p++) {
      const frac = p / phases;
      let sum = 0;
      for (let j = 0; j < this.width; j++) {
        const t = j - this.half + 1 - frac;
        const x = 2 * fc * t;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        const r = t / (this.half + 1);
        const w = Math.abs(r) >= 1 ? 0 : i0(beta * Math.sqrt(1 - r * r)) / norm;
        const v = sinc * w;
        this.table[p * this.width + j] = v;
        sum += v;
      }
      for (let j = 0; j < this.width; j++) this.table[p * this.width + j] /= sum;
    }
    this.buf = new Float32Array(4096);
  }

  /** Start a new stream whose first input sample has index `inputIndex` (gaps leave a hole, not a shift). */
  reset(inputIndex = 0): void {
    this.len = 0;
    this.base = inputIndex;
    this.next = Math.ceil(inputIndex / this.step);
    this.filled = 0;
  }

  /** Append input; `emit(block, outIndex)` gets each full block (reused: copy it) and its first output index. */
  push(x: Float32Array, emit: (block: Float32Array, outIndex: number) => void): void {
    if (this.len + x.length > this.buf.length) {
      const grown = new Float32Array(Math.max(this.buf.length * 2, this.len + x.length));
      grown.set(this.buf.subarray(0, this.len));
      this.buf = grown;
    }
    this.buf.set(x, this.len);
    this.len += x.length;
    const { table, width, half, phases, step, block, buf } = this;
    for (;;) {
      const pos = this.next * step;
      const ip = Math.floor(pos);
      // Taps reach from ip - half + 1 to ip + half.
      if (ip + half >= this.base + this.len) break;
      const frac = (pos - ip) * phases;
      const p = Math.floor(frac);
      const a = frac - p;
      const r0 = p * width;
      const r1 = r0 + width;
      const start = ip - half + 1 - this.base;
      let acc0 = 0;
      let acc1 = 0;
      for (let j = 0; j < width; j++) {
        const k = start + j;
        const s = k >= 0 ? buf[k] : 0;
        acc0 += s * table[r0 + j];
        acc1 += s * table[r1 + j];
      }
      if (this.filled === 0) this.blockStart = this.next;
      block[this.filled++] = acc0 + (acc1 - acc0) * a;
      this.next++;
      if (this.filled === block.length) {
        emit(block, this.blockStart);
        this.filled = 0;
      }
    }
    // Keep only the history the next output still reaches.
    const keepFrom = Math.floor(this.next * step) - half + 1 - this.base;
    if (keepFrom > 0) {
      const drop = Math.min(keepFrom, this.len);
      buf.copyWithin(0, drop, this.len);
      this.len -= drop;
      this.base += drop;
    }
  }
}
