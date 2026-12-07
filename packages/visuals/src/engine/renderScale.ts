/**
 * Picks the scene render scale (a fraction of the output's native resolution)
 * that keeps frames inside the display's refresh. With GPU timings it fits a
 * cost model (scene and bloom work grows with scale squared, the composite does
 * not) and jumps straight to the scale that fits; without them it backs off on
 * missed frames and probes upwards, waiting longer after each failed probe.
 * Scales only grow between transitions, and never past the operator's ceiling.
 */

export interface ScaleSample {
  /** Time since the previous frame (rAF), ms. */
  dtMs: number;
  /** GPU time of the scaled passes of a recent frame, and the scale it ran at. */
  gpu?: { scaledMs: number; fixedMs: number; scale: number } | null;
  /** A crossfade is running: do not grow now. */
  busy: boolean;
}

export interface RenderScaleOptions {
  /** Lowest scale the controller goes to (the ceiling wins when it is lower). */
  floor: number;
  /** Scales are multiples of this. */
  step: number;
  /** Fraction of the refresh interval the GPU work may take. */
  target: number;
  /** Slowest refresh interval assumed, ms: below 50 fps counts as a missed frame. */
  maxRefreshMs: number;
}

const DEFAULTS: RenderScaleOptions = { floor: 0.5, step: 0.05, target: 0.8, maxRefreshMs: 20 };
/** A gap this long is a pause (hidden window, debugger), not a slow frame. */
const PAUSE_MS = 250;
const WINDOW_MS = 500;
/** Sustained over-budget time before shrinking (GPU-timed path). */
const SHRINK_AFTER_MS = 300;
/** Sustained headroom before growing (GPU-timed path). */
const GROW_AFTER_MS = 2000;
/** Largest single increase. */
const GROW_MAX = 0.25;
/** Missed-frame share of a window that counts as overloaded (frame-time path). */
const SLOW_SHARE = 0.2;
const CLEAN_SHARE = 0.02;
const PROBE_STEP = 0.1;
const PROBE_WAIT_MS = 4000;
const PROBE_WAIT_MAX_MS = 60000;
/** A probe that overloads within this time is undone. */
const PROBE_GRACE_MS = 1500;
/** Shrinking to the floor gained nothing: the frame is bound elsewhere (CPU); hold this long, doubling. */
const CPU_HOLD_MS = 10000;
const CPU_HOLD_MAX_MS = 120000;

interface Frame {
  at: number;
  dt: number;
  slow: boolean;
}

export class RenderScaleController {
  private readonly o: RenderScaleOptions;
  private ceiling = 1;
  private auto = true;
  private current = 1;
  private readonly dts: number[] = [];
  private frames: Frame[] = [];
  private now = 0;
  // GPU-timed path
  private costPerArea = -1;
  private fixedMs = 0;
  private overSince = -1;
  private underSince = -1;
  // frame-time path
  private quietSince = 0;
  private settleUntil = 0;
  private probeWait = PROBE_WAIT_MS;
  private probe: { from: number; at: number } | null = null;
  /** A run of shrinks: where it started and the mean frame time then. */
  private shrink: { from: number; meanDt: number } | null = null;
  private holdUntil = 0;
  private holdFor = CPU_HOLD_MS;

  constructor(options: Partial<RenderScaleOptions> = {}) {
    this.o = { ...DEFAULTS, ...options };
  }

  get scale(): number {
    return this.current;
  }

  /** Whether the last timings came from the GPU (false: frame times only). */
  get timed(): boolean {
    return this.costPerArea > 0;
  }

  /** Operator ceiling and whether to adapt at all; off means the ceiling, always. */
  configure(ceiling: number, auto: boolean): void {
    const changed = ceiling !== this.ceiling || auto !== this.auto;
    this.ceiling = ceiling;
    this.auto = auto;
    if (!changed) return;
    this.current = auto ? Math.min(Math.max(this.current, this.floor), ceiling) : ceiling;
    this.resetWindows();
  }

  update(s: ScaleSample, now: number): number {
    this.now = now;
    if (!this.auto) return (this.current = this.ceiling);
    if (!(s.dtMs > 0) || s.dtMs > PAUSE_MS) {
      this.resetWindows();
      return this.current;
    }
    this.dts.push(s.dtMs);
    if (this.dts.length > 120) this.dts.shift();
    const slow = s.dtMs > this.refreshMs() * 1.5;
    this.frames.push({ at: now, dt: s.dtMs, slow });
    while (this.frames.length > 0 && this.frames[0].at < now - WINDOW_MS) this.frames.shift();

    if (s.gpu && s.gpu.scale > 0 && s.gpu.scaledMs >= 0) this.timedUpdate(s.gpu, s.busy);
    else if (this.costPerArea <= 0) this.untimedUpdate(s.busy);
    return this.current;
  }

  /** The display's frame interval: the short frames of recent history, capped at maxRefreshMs. */
  refreshMs(): number {
    if (this.dts.length < 10) return this.o.maxRefreshMs;
    const sorted = [...this.dts].sort((a, b) => a - b);
    return Math.min(this.o.maxRefreshMs, Math.max(4, sorted[Math.floor(sorted.length * 0.1)]));
  }

  private get floor(): number {
    return Math.min(this.o.floor, this.ceiling);
  }

  private timedUpdate(gpu: { scaledMs: number; fixedMs: number; scale: number }, busy: boolean): void {
    const k = gpu.scaledMs / (gpu.scale * gpu.scale);
    if (this.costPerArea <= 0) {
      this.costPerArea = Math.max(k, 1e-6);
      this.fixedMs = gpu.fixedMs;
    } else {
      this.costPerArea += (Math.max(k, 1e-6) - this.costPerArea) * 0.15;
      this.fixedMs += (gpu.fixedMs - this.fixedMs) * 0.15;
    }
    const budget = this.refreshMs() * this.o.target - this.fixedMs;
    const fit = budget > 0 && this.costPerArea > 0 ? Math.sqrt(budget / this.costPerArea) : this.floor;
    const ideal = this.clamp(this.quantize(fit));
    const now = this.now;
    if (ideal < this.current) {
      this.underSince = -1;
      if (this.overSince < 0) this.overSince = now;
      // Far over budget: no need to wait for it to persist.
      if (now - this.overSince >= SHRINK_AFTER_MS || ideal < this.current * 0.75) {
        this.current = ideal;
        this.overSince = -1;
      }
    } else if (ideal > this.current) {
      this.overSince = -1;
      if (this.underSince < 0) this.underSince = now;
      if (!busy && now - this.underSince >= GROW_AFTER_MS) {
        this.current = Math.min(ideal, this.clamp(this.quantize(this.current + GROW_MAX)));
        this.underSince = -1;
      }
    } else {
      this.overSince = -1;
      this.underSince = -1;
    }
  }

  private untimedUpdate(busy: boolean): void {
    const now = this.now;
    if (now < this.settleUntil || this.frames.length < 10) return;
    const share = this.frames.filter((f) => f.slow).length / this.frames.length;
    if (share > SLOW_SHARE) {
      if (this.probe && now - this.probe.at < PROBE_GRACE_MS) {
        // The probe did not fit: back to where it came from, and wait longer next time.
        this.current = this.probe.from;
        this.probeWait = Math.min(PROBE_WAIT_MAX_MS, this.probeWait * 2);
        this.probe = null;
        this.settle();
        return;
      }
      const meanDt = this.frames.reduce((a, f) => a + f.dt, 0) / this.frames.length;
      if (this.current <= this.floor) {
        if (this.shrink && meanDt >= this.shrink.meanDt * 0.9) {
          // All the way down and no faster: not the GPU. Undo the run and hold.
          this.current = this.shrink.from;
          this.shrink = null;
          this.holdUntil = now + this.holdFor;
          this.holdFor = Math.min(CPU_HOLD_MAX_MS, this.holdFor * 2);
          this.settle();
        }
        return;
      }
      if (now < this.holdUntil) return;
      if (!this.shrink) this.shrink = { from: this.current, meanDt };
      this.current = this.clamp(this.quantize(Math.min(this.current * 0.85, this.current - this.o.step)));
      this.probe = null;
      this.settle();
      return;
    }
    if (share <= CLEAN_SHARE) {
      this.shrink = null;
      if (this.probe && now - this.probe.at >= PROBE_GRACE_MS) {
        this.probe = null;
        this.probeWait = Math.max(PROBE_WAIT_MS, this.probeWait / 2);
      }
      if (!busy && this.current < this.ceiling && now - this.quietSince >= this.probeWait) {
        this.probe = { from: this.current, at: now };
        this.current = this.clamp(this.quantize(this.current + PROBE_STEP));
        this.settle();
      }
    } else {
      this.quietSince = now;
    }
  }

  private settle(): void {
    this.settleUntil = this.now + WINDOW_MS;
    this.quietSince = this.now;
    this.frames = [];
  }

  private resetWindows(): void {
    this.frames = [];
    this.quietSince = this.now;
    this.overSince = -1;
    this.underSince = -1;
    this.probe = null;
    this.shrink = null;
  }

  private quantize(x: number): number {
    return Math.floor(x / this.o.step + 1e-6) * this.o.step;
  }

  private clamp(x: number): number {
    return Math.round(Math.min(this.ceiling, Math.max(this.floor, x)) * 1000) / 1000;
  }
}
