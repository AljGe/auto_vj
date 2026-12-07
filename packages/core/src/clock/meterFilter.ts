/**
 * Causal bar-position filter at beat rate: a forward HMM over (meter, position
 * in the bar) whose evidence is the model's downbeat activation on each beat.
 * Position advances by one per beat; a phase jump and, much less likely, a
 * meter change are the only other transitions. Unlike voting on downbeat
 * spacings it uses every beat, including the confident "not a downbeat" ones,
 * so a model that briefly flags beat 3 cannot talk it into 2/4.
 */

export interface MeterFilterOptions {
  /** Meters the filter can report. */
  meters?: readonly number[];
  /** Prior weight of 4/4 against the other meters, 0..1. */
  prior4?: number;
  /** Per-beat probability of a phase jump within the meter. */
  phaseJump?: number;
  /** Per-beat probability of a meter change. */
  meterJump?: number;
  /** Logit temperature applied before the sigmoid. */
  gain?: number;
  /** Floor and ceiling of the per-beat downbeat probability. */
  clip?: number;
}

export interface MeterPosterior {
  /** Posterior of each meter. */
  meter: Map<number, number>;
  /** Most likely position of the current beat for meter `m`, with its share of that meter's mass. */
  position(m: number): { pos: number; p: number };
}

export class MeterFilter {
  private readonly meters: readonly number[];
  private readonly prior4: number;
  private readonly phaseJump: number;
  private readonly meterJump: number;
  private readonly gain: number;
  private readonly clip: number;
  private readonly offsets: number[] = [];
  private readonly size: number;
  private w: Float64Array;
  private tmp: Float64Array;

  constructor(opts: MeterFilterOptions = {}) {
    this.meters = opts.meters ?? [3, 4];
    this.prior4 = opts.prior4 ?? 0.6;
    this.phaseJump = opts.phaseJump ?? 1e-3;
    this.meterJump = opts.meterJump ?? 1e-5;
    this.gain = opts.gain ?? 0.7;
    this.clip = opts.clip ?? 0.03;
    let size = 0;
    for (const m of this.meters) {
      this.offsets.push(size);
      size += m;
    }
    this.size = size;
    this.w = new Float64Array(size);
    this.tmp = new Float64Array(size);
    this.reset();
  }

  reset(): void {
    const others = this.meters.filter((m) => m !== 4).length;
    this.meters.forEach((m, i) => {
      const mass = this.meters.includes(4) && others > 0 ? (m === 4 ? this.prior4 : (1 - this.prior4) / others) : 1 / this.meters.length;
      for (let p = 0; p < m; p++) this.w[this.offsets[i] + p] = mass / m;
    });
  }

  /** Move one beat on. `downbeatLogit` is the evidence for the new beat; null for a beat nobody saw. */
  step(downbeatLogit: number | null): void {
    this.predict();
    if (downbeatLogit !== null) this.observe(downbeatLogit);
  }

  /** More evidence for the current beat without moving on (a late detection of a counted beat). */
  observe(downbeatLogit: number): void {
    const pd = Math.min(1 - this.clip, Math.max(this.clip, 1 / (1 + Math.exp(-this.gain * downbeatLogit))));
    let z = 0;
    this.meters.forEach((m, i) => {
      const o = this.offsets[i];
      for (let p = 0; p < m; p++) {
        this.w[o + p] *= p === 0 ? pd : 1 - pd;
        z += this.w[o + p];
      }
    });
    if (z > 0) for (let s = 0; s < this.size; s++) this.w[s] /= z;
  }

  posterior(): MeterPosterior {
    const meter = new Map<number, number>();
    this.meters.forEach((m, i) => {
      let sum = 0;
      for (let p = 0; p < m; p++) sum += this.w[this.offsets[i] + p];
      meter.set(m, sum);
    });
    const w = this.w;
    const offsets = this.offsets;
    const meters = this.meters;
    return {
      meter,
      position(m: number) {
        const i = meters.indexOf(m);
        if (i < 0) return { pos: 0, p: 0 };
        let best = 0;
        let sum = 0;
        for (let p = 0; p < m; p++) {
          sum += w[offsets[i] + p];
          if (w[offsets[i] + p] > w[offsets[i] + best]) best = p;
        }
        return { pos: best, p: sum > 0 ? w[offsets[i] + best] / sum : 0 };
      },
    };
  }

  private predict(): void {
    const t = this.tmp;
    t.fill(0);
    const stay = 1 - this.phaseJump - this.meterJump;
    const total = this.size;
    this.meters.forEach((m, i) => {
      const o = this.offsets[i];
      let mass = 0;
      for (let p = 0; p < m; p++) {
        const v = this.w[o + p];
        mass += v;
        t[o + ((p + 1) % m)] += v * stay;
      }
      for (let p = 0; p < m; p++) t[o + p] += (mass * this.phaseJump) / m;
      const rest = total - m;
      if (rest > 0) {
        this.meters.forEach((m2, j) => {
          if (j === i) return;
          for (let p = 0; p < m2; p++) t[this.offsets[j] + p] += (mass * this.meterJump) / rest;
        });
      }
    });
    let z = 0;
    for (let s = 0; s < total; s++) z += t[s];
    if (z > 0) for (let s = 0; s < total; s++) t[s] /= z;
    const swap = this.w;
    this.w = t;
    this.tmp = swap;
  }
}
