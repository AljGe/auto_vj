/**
 * GPU time of the scaled passes (scenes, bloom) and the fixed ones (composite)
 * per frame, from EXT_disjoint_timer_query_webgl2 when the browser exposes it.
 * Results arrive a few frames late; a disjoint period voids what is in flight.
 */

export interface GpuTiming {
  scaledMs: number;
  fixedMs: number;
  /** Scene scale the measured frame ran at. */
  scale: number;
}

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface Pending {
  scaled: WebGLQuery;
  fixed: WebGLQuery;
  scale: number;
}

const MAX_PENDING = 8;

export class GpuTimer {
  private readonly ext: TimerExt | null;
  private readonly free: WebGLQuery[] = [];
  private readonly pending: Pending[] = [];
  private frame: Pending | null = null;
  private phase: 0 | 1 | 2 = 0;
  private latest: GpuTiming | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
  }

  get available(): boolean {
    return this.ext !== null;
  }

  /** Start timing the scaled passes of a frame. */
  begin(scale: number): void {
    this.collect();
    if (!this.ext || this.pending.length >= MAX_PENDING) return;
    this.frame = { scaled: this.query(), fixed: this.query(), scale };
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.frame.scaled);
    this.phase = 1;
  }

  /** Scaled passes done; the fixed ones start. */
  split(): void {
    if (!this.ext || !this.frame || this.phase !== 1) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.frame.fixed);
    this.phase = 2;
  }

  /** Frame done; `complete` false drops it (nothing was drawn). */
  end(complete = true): void {
    if (!this.ext || !this.frame) return;
    if (this.phase !== 0) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    if (complete && this.phase === 2) this.pending.push(this.frame);
    else this.free.push(this.frame.scaled, this.frame.fixed);
    this.frame = null;
    this.phase = 0;
  }

  /** The newest finished measurement, once. */
  take(): GpuTiming | null {
    const t = this.latest;
    this.latest = null;
    return t;
  }

  private collect(): void {
    const gl = this.gl;
    if (!this.ext) return;
    while (this.pending.length > 0) {
      const p = this.pending[0];
      if (!gl.getQueryParameter(p.fixed, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const scaled = gl.getQueryParameter(p.scaled, gl.QUERY_RESULT) as number;
      const fixed = gl.getQueryParameter(p.fixed, gl.QUERY_RESULT) as number;
      this.latest = { scaledMs: scaled / 1e6, fixedMs: fixed / 1e6, scale: p.scale };
      this.free.push(p.scaled, p.fixed);
    }
    // A disjoint period voids every result read above and everything still in
    // flight; check it only after the reads so a stale result cannot slip out.
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      this.latest = null;
      for (const p of this.pending.splice(0)) this.free.push(p.scaled, p.fixed);
    }
  }

  /** Delete every query and drop the measurements; the timer stays usable. */
  dispose(): void {
    const gl = this.gl;
    for (const q of this.free) gl.deleteQuery(q);
    this.free.length = 0;
    for (const p of this.pending.splice(0)) {
      gl.deleteQuery(p.scaled);
      gl.deleteQuery(p.fixed);
    }
    if (this.frame) {
      gl.deleteQuery(this.frame.scaled);
      gl.deleteQuery(this.frame.fixed);
      this.frame = null;
    }
    this.phase = 0;
    this.latest = null;
  }

  private query(): WebGLQuery {
    return this.free.pop() ?? this.gl.createQuery()!;
  }
}
