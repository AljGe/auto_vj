/**
 * Maps audio-context time to wall time from AudioWorklet arrival times.
 *
 * Each quantum reports the context time at its end and the performance.now() at
 * which it was received; capture buffering makes receive time later than the
 * sample's nominal context time, so the smallest observed difference over the
 * last 100 quanta is the tightest estimate of the true offset.
 */
export class ContextWallClock {
  private readonly deltas: number[] = [];
  private readonly capacity = 100;
  /** Smallest delta in `deltas`; recomputed only when that one is evicted. */
  private min = Infinity;

  onQuantum(contextTimeEnd: number, recvPerfMs: number): void {
    const delta = recvPerfMs / 1000 - contextTimeEnd;
    this.deltas.push(delta);
    if (delta < this.min) this.min = delta;
    if (this.deltas.length > this.capacity) {
      const gone = this.deltas.shift()!;
      if (gone === this.min) {
        let min = Infinity;
        for (const d of this.deltas) if (d < min) min = d;
        this.min = min;
      }
    }
  }

  wall(contextTime: number): number {
    return contextTime + (Number.isFinite(this.min) ? this.min : 0);
  }

  reset(): void {
    this.deltas.length = 0;
    this.min = Infinity;
  }
}
