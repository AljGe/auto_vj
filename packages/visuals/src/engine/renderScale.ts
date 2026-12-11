/**
 * Picks the scene render scale (a fraction of the output's native resolution)
 * that keeps frames inside the display's refresh. With GPU timings it fits a
 * cost model (scene and bloom work grows with scale squared, the composite does
 * not) and jumps straight to the scale that fits; without them it backs off on
 * missed frames and probes upwards, waiting longer after each failed probe.
 * Scales only grow between transitions, and never past the operator's ceiling.
 * A frame interval above `maxRefreshMs` is taken for the display's own refresh
 * (a 24 or 30 Hz projector) once it is shown not to come from the scene work:
 * GPU time too short to miss a 60 Hz vsync down to that interval (while the
 * cause is open the GPU-timed path fits a 60 Hz frame to find out), or no gain
 * from shrinking to the floor. A frame-rate cap sets the shortest frame
 * interval and so the budget.
 */

export interface ScaleSample {
  /** Time since the previous frame (rAF), ms. */
  dtMs: number;
  /** GPU time of the scaled passes of a recent frame, and the scale it ran at. */
  gpu?: { scaledMs: number; fixedMs: number; scale: number } | null;
  /** A crossfade is running: do not grow now. */
  busy: boolean;
  /** Active single-slot scene id, for per-scene GPU cost memory across cuts. */
  scene?: string;
}

export interface RenderScaleOptions {
  /** Lowest scale the controller goes to (the ceiling wins when it is lower). */
  floor: number;
  /** Scales are multiples of this. */
  step: number;
  /** Fraction of the refresh interval the GPU work may take. */
  target: number;
  /** Slowest refresh interval assumed without evidence of a slower display, ms. */
  maxRefreshMs: number;
  /** Slowest display refresh interval that can be learned, ms. */
  slowestRefreshMs: number;
}

const DEFAULTS: RenderScaleOptions = { floor: 0.4, step: 0.05, target: 0.8, maxRefreshMs: 20, slowestRefreshMs: 50 };
const VSYNC_60 = 1000 / 60;
/** Margin on the GPU time that proves a slow cadence is not GPU-bound. */
const GPU_MARGIN = 0.9;
/** Frame intervals this steady (p90 / p10) are a display cadence, not load. */
const STEADY_RATIO = 1.2;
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
  /** Frame interval the output's frame-rate cap holds frames to, ms (0: none). */
  private capMs = 0;
  private current = 1;
  private readonly dts: number[] = [];
  /** Scratch for the percentile sort, reused so a frame does not allocate. */
  private readonly sortedDts: number[] = [];
  /** 10th and 90th percentile of `dts`, refreshed each update (0 until ten frames). */
  private p10 = 0;
  private p90 = 0;
  /** A display refresh slower than maxRefreshMs, once evidence shows it (0: none). */
  private learnedMs = 0;
  private frames: Frame[] = [];
  private now = 0;
  // GPU-timed path
  private costPerArea = -1;
  private fixedMs = 0;
  private overSince = -1;
  private underSince = -1;
  private readonly sceneCost = new Map<string, number>();
  private lastScene = '';
  // frame-time path
  private quietSince = 0;
  private settleUntil = 0;
  private probeWait = PROBE_WAIT_MS;
  private probe: { from: number; at: number } | null = null;
  /** A run of shrinks: where it started and the mean frame time then. */
  private shrink: { from: number; meanDt: number } | null = null;
  private holdUntil = 0;
  private holdFor = CPU_HOLD_MS;
  /** Consecutive frames without a GPU timing, so a stopped timer falls back to frame times. */
  private gpuMisses = 0;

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

  /**
   * Operator ceiling, whether to adapt at all (off means the ceiling, always)
   * and the frame-rate cap's interval in ms (0: none).
   */
  configure(ceiling: number, auto: boolean, capMs = 0): void {
    const cap = capMs > 0 && Number.isFinite(capMs) ? capMs : 0;
    const changed = ceiling !== this.ceiling || auto !== this.auto || cap !== this.capMs;
    this.ceiling = ceiling;
    this.auto = auto;
    if (cap !== this.capMs) {
      this.capMs = cap;
      this.dts.length = 0;
      this.p10 = this.p90 = 0;
    }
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
    this.measureDts();
    const slow = s.dtMs > this.refreshMs() * 1.5;
    this.frames.push({ at: now, dt: s.dtMs, slow });
    while (this.frames.length > 0 && this.frames[0].at < now - WINDOW_MS) this.frames.shift();

    if (s.scene && !s.busy && s.scene !== this.lastScene) {
      this.lastScene = s.scene;
      const known = this.sceneCost.get(s.scene);
      if (known !== undefined && this.costPerArea > 0) {
        this.costPerArea = known;
        const budget = this.refreshMs() * this.o.target - this.fixedMs;
        const fit = budget > 0 ? Math.sqrt(budget / known) : this.floor;
        const ideal = this.clamp(this.quantize(fit));
        if (ideal < this.current) {
          this.current = ideal;
          this.overSince = -1;
          this.underSince = -1;
        }
      }
    }

    if (s.gpu && s.gpu.scale > 0 && s.gpu.scaledMs >= 0) {
      this.gpuMisses = 0;
      this.timedUpdate(s.gpu, s.busy, s.scene);
    } else {
      this.gpuMisses += 1;
      if (this.costPerArea <= 0 || this.gpuMisses > 30) this.untimedUpdate(s.busy);
    }
    return this.current;
  }

  /**
   * The display's frame interval: the short frames of recent history, capped at
   * maxRefreshMs unless a slower display was learned.
   */
  refreshMs(): number {
    return Math.max(this.capMs, this.displayMs());
  }

  private displayMs(): number {
    const assumed = this.assumedMaxMs();
    if (this.p10 <= 0) return this.learnedMs > 0 ? this.learnedMs : assumed;
    if (this.p10 <= assumed) return this.p10;
    return this.learnedMs > 0 ? Math.min(this.p10, this.learnedMs) : assumed;
  }

  /** Longest frame interval taken as normal without evidence: the cap's, with jitter, or maxRefreshMs. */
  private assumedMaxMs(): number {
    return Math.max(this.o.maxRefreshMs, this.capMs * 1.15);
  }

  /** The learned slow display refresh in ms, or 0 when the display is assumed at least 50 Hz. */
  get slowDisplayMs(): number {
    return this.learnedMs;
  }

  private measureDts(): void {
    if (this.dts.length < 10) {
      this.p10 = this.p90 = 0;
      return;
    }
    const sorted = this.sortedDts;
    sorted.length = 0;
    for (const d of this.dts) sorted.push(d);
    sorted.sort((a, b) => a - b);
    this.p10 = Math.max(4, sorted[Math.floor(sorted.length * 0.1)]);
    this.p90 = sorted[Math.floor(sorted.length * 0.9)];
    // The window moved to a faster display.
    if (this.learnedMs > 0 && this.p10 < this.learnedMs * 0.9) this.learnedMs = 0;
  }

  /** Whether recent frames run at a steady interval slower than maxRefreshMs that could be the display's. */
  private steadySlowCadence(): boolean {
    return (
      this.dts.length >= 30 &&
      this.p10 > this.assumedMaxMs() &&
      this.p10 <= this.o.slowestRefreshMs &&
      this.p90 <= this.p10 * STEADY_RATIO
    );
  }

  private get floor(): number {
    return Math.min(this.o.floor, this.ceiling);
  }

  private timedUpdate(gpu: { scaledMs: number; fixedMs: number; scale: number }, busy: boolean, scene?: string): void {
    const k = Math.max(gpu.scaledMs / (gpu.scale * gpu.scale), 1e-6);
    if (this.costPerArea <= 0) {
      this.costPerArea = k;
      this.fixedMs = gpu.fixedMs;
    } else if (!busy) {
      const alpha = k > this.costPerArea * 1.5 ? 0.45 : 0.15;
      this.costPerArea += (k - this.costPerArea) * alpha;
      this.fixedMs += (gpu.fixedMs - this.fixedMs) * 0.15;
    } else {
      this.fixedMs += (gpu.fixedMs - this.fixedMs) * 0.15;
    }
    if (!busy && scene) this.sceneCost.set(scene, this.costPerArea);
    const activeCost = busy ? Math.max(this.costPerArea, k) : this.costPerArea;
    const steadySlow = this.steadySlowCadence();
    const gpuMs = activeCost * gpu.scale * gpu.scale + this.fixedMs;
    // A 60 Hz display only runs at p10 when the GPU takes more than p10 - 16.7 ms.
    if (steadySlow && gpuMs < (this.p10 - VSYNC_60) * GPU_MARGIN) this.learnedMs = this.p10;
    // Steady slow frames, cause unknown: fit a 60 Hz frame; if they stay slow, it is the display.
    const refresh = steadySlow && this.learnedMs === 0 ? Math.min(this.refreshMs(), VSYNC_60) : this.refreshMs();
    const budget = refresh * this.o.target - this.fixedMs;
    const fit = budget > 0 && activeCost > 0 ? Math.sqrt(budget / activeCost) : this.floor;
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
          // All the way down and no faster: not the GPU. Undo the run; a steady
          // cadence is the display's refresh, anything else a CPU-bound frame to hold off.
          this.current = this.shrink.from;
          this.shrink = null;
          if (this.steadySlowCadence()) {
            this.learnedMs = this.p10;
          } else {
            this.holdUntil = now + this.holdFor;
            this.holdFor = Math.min(CPU_HOLD_MAX_MS, this.holdFor * 2);
          }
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
