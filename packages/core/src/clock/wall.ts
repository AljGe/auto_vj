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

  onQuantum(contextTimeEnd: number, recvPerfMs: number): void {
    this.deltas.push(recvPerfMs / 1000 - contextTimeEnd);
    if (this.deltas.length > this.capacity) this.deltas.shift();
  }

  wall(contextTime: number): number {
    let min = Infinity;
    for (const d of this.deltas) if (d < min) min = d;
    return contextTime + (Number.isFinite(min) ? min : 0);
  }

  reset(): void {
    this.deltas.length = 0;
  }
}
