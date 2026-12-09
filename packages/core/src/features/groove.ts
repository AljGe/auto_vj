/**
 * Groove: pulse clarity, syncopation, swing, microtiming and tempo drift.
 *
 * Pulse clarity combines the beat model's confidence with how regular the
 * beat intervals are. Syncopation weights each onset by its metric position
 * on a 16-step grid (a practical stand-in for the LHL index). Swing reads the
 * mean phase of offbeat onsets; microtiming is the spread of beat periods.
 * All values are smoothed and stay meaningful on sparse, dense, straight or
 * swung material.
 */

const MAX_ONSETS = 128;
const MAX_PERIODS = 8;
// Metric weight of each 16th within a beat: the beat itself, then the half
// beat, then the quarter offbeats, then the 16ths.
const WEIGHT = [1, 0.1, 0.3, 0.1, 0.5, 0.1, 0.3, 0.1, 0.6, 0.1, 0.3, 0.1, 0.5, 0.1, 0.3, 0.1];

export interface GrooveValues {
  /** 0..1; how unambiguous the pulse is. */
  pulseClarity: number;
  /** 0..1; how much onset activity sits off the strong metric positions. */
  syncopation: number;
  /** -1..1; positive means offbeats land late (swing). */
  swing: number;
  /** 0..1; spread of beat periods relative to the period. */
  microtiming: number;
  /** BPM change over the last few beats, per bar (4 beats). */
  bpmDrift: number;
}

export class GrooveFeatures {
  private onsets: number[] = [];
  private periods: number[] = [];
  private pulse = 0.5;
  private sync = 0.5;
  private swingValue = 0;
  private micro = 0;
  private drift = 0;

  onFrame(t: number, onset: boolean): void {
    if (!onset) return;
    this.onsets.push(t);
    if (this.onsets.length > MAX_ONSETS) this.onsets.shift();
  }

  onBeat(t: number, period: number, confidence: number): GrooveValues {
    if (period <= 0) return this.values();
    const cutoff = t - 8 * period;
    while (this.onsets.length > 0 && this.onsets[0] < cutoff) this.onsets.shift();

    this.pulse += 0.2 * (Math.min(1, Math.max(0, confidence)) - this.pulse);

    let syncSum = 0;
    let syncN = 0;
    let swingSum = 0;
    let swingN = 0;
    for (const onset of this.onsets) {
      if (onset <= t - period) continue;
      const phase = (((onset - (t - period)) / period) % 1 + 1) % 1;
      const step = Math.min(15, Math.max(0, Math.floor(phase * 16)));
      syncSum += 1 - WEIGHT[step];
      syncN++;
      if (phase >= 0.35 && phase <= 0.65) {
        swingSum += phase;
        swingN++;
      }
    }
    if (syncN > 0) this.sync += 0.2 * (syncSum / syncN - this.sync);
    const swingRaw = swingN > 0 ? Math.min(1, Math.max(-1, (swingSum / swingN - 0.5) * 4)) : 0;
    this.swingValue += 0.1 * (swingRaw - this.swingValue);

    this.periods.push(period);
    if (this.periods.length > MAX_PERIODS) this.periods.shift();
    if (this.periods.length >= 4) {
      let mean = 0;
      for (const p of this.periods) mean += p;
      mean /= this.periods.length;
      let variance = 0;
      for (const p of this.periods) variance += (p - mean) ** 2;
      const std = Math.sqrt(variance / this.periods.length);
      this.micro += 0.2 * (Math.min(1, Math.max(0, (std / mean) * 4)) - this.micro);
      const bpmNow = 60 / period;
      const bpmOld = 60 / this.periods[0];
      const bars = this.periods.length / 4;
      this.drift += 0.2 * ((bpmNow - bpmOld) / Math.max(0.5, bars) - this.drift);
    }

    return this.values();
  }

  reset(): void {
    this.onsets = [];
    this.periods = [];
    this.pulse = 0.5;
    this.sync = 0.5;
    this.swingValue = 0;
    this.micro = 0;
    this.drift = 0;
  }

  private values(): GrooveValues {
    return {
      pulseClarity: Math.min(1, Math.max(0, 0.75 * this.pulse + 0.25 * (1 - this.micro))),
      syncopation: Math.min(1, Math.max(0, this.sync)),
      swing: Math.min(1, Math.max(-1, this.swingValue)),
      microtiming: Math.min(1, Math.max(0, this.micro)),
      bpmDrift: this.drift,
    };
  }
}
