/**
 * Tempo/bar clock. Locks on two detected beats, follows tempo with a small EMA,
 * ignores isolated off-grid beats and coasts on synthetic beats for a few bars
 * before unlocking. It also unlocks when most recent detected beats miss the
 * grid: a lock at a wrong tempo near a simple ratio of the true one (2:1, 5:3,
 * often taken on noise in a breakdown) keeps hitting the grid every few beats.
 *
 * Meter and bar phase: beats that carry the model's downbeat activation go
 * through a `MeterFilter` (a forward HMM over meter and position in the bar);
 * the clock follows its posterior with hysteresis. Beats with only a downbeat
 * flag (the demo, a downbeat seen under MIDI clock in) fall back to voting:
 * the first downbeat after a lock anchors the bar, a downbeat on another phase
 * re-anchors only when two of the last three agree, and the meter is the
 * most frequent downbeat spacing.
 */

import { MeterFilter, type MeterFilterOptions } from './meterFilter';

export interface BeatEvent {
  wallTime: number;
  downbeat: boolean;
  detected: boolean;
  /** The model's downbeat logit for this beat; enables the meter filter. */
  downbeatLogit?: number;
}

export interface BeatAdvance {
  advanced: number;
  barStart: boolean;
  locked: boolean;
}

export interface ClockOptions {
  minPeriod?: number;
  maxPeriod?: number;
  maxSlew?: number;
  tempoEma?: number;
  freeRunBars?: number;
  /** Options of the meter filter; false keeps the voting path for every beat. */
  meterFilter?: MeterFilterOptions | false;
}

export interface ClockSnapshot {
  bpm: number;
  period: number;
  beatPhase: number;
  barPhase: number;
  beatInBar: number;
  meter: number;
  beatIndex: number;
  barIndex: number;
  locked: boolean;
  freeRunning: boolean;
}

const VOTES = 16;
/** Detected beats remembered for the fit check, and how many of them must fit the grid. */
const FIT_WINDOW = 8;
const FIT_MIN = 5;
const DOWNBEAT_MEMORY = 3;
const AGREE_MAX_BARS = 8;
/** Posterior a meter needs before the clock switches to it. */
const METER_SWITCH = 0.9;
/** Share of its meter's mass a bar position needs before the clock re-anchors on it. */
const PHASE_SWITCH = 0.8;

export class BeatClock {
  private readonly minPeriod: number;
  private readonly maxPeriod: number;
  private readonly maxSlew: number;
  private readonly tempoEma: number;
  private readonly freeRunBars: number;

  private locked = false;
  private periodSec = 0.5;
  private lastBeatAt = 0;
  private prevDetectedWall = 0;
  private pendingFirst: number | null = null;
  private beatIndex = 0;
  private barIndex = 0;
  private beatInBar = 0;
  private meterBeats = 4;
  private barAnchorAt = 0;
  private pendingDownbeat = false;
  private phaseSet = false;
  private offGrid = 0;
  private readonly fits: boolean[] = [];
  private syntheticBeats = 0;
  private readonly votes: number[] = [];
  /** Beat indices of the most recent flagged downbeats. */
  private readonly downs: number[] = [];
  private readonly history: { wall: number; index: number }[] = [];
  private readonly filter: MeterFilter | null;
  private pendingFirstLogit: number | null = null;

  constructor(opts: ClockOptions = {}) {
    this.filter = opts.meterFilter === false ? null : new MeterFilter(opts.meterFilter ?? {});
    this.minPeriod = opts.minPeriod ?? 60 / 215;
    this.maxPeriod = opts.maxPeriod ?? 60 / 55;
    this.maxSlew = opts.maxSlew ?? 0.1;
    this.tempoEma = opts.tempoEma ?? 0.25;
    this.freeRunBars = opts.freeRunBars ?? 4;
  }

  get lastBeatWall(): number {
    return this.lastBeatAt;
  }

  get period(): number {
    return this.periodSec;
  }

  get meter(): number {
    return this.meterBeats;
  }

  get barAnchorWall(): number {
    return this.barAnchorAt;
  }

  onBeat(evt: BeatEvent): BeatAdvance {
    if (!evt.detected) return this.synthetic(evt.wallTime);
    if (!this.locked) return this.lock(evt);
    return this.follow(evt);
  }

  /**
   * Report a downbeat seen by something other than the beat source (the model
   * while MIDI clock in drives the beats). It only votes on the bar phase and
   * the meter of the grid beat nearest to `wallTime`; it never counts a beat.
   */
  markDownbeat(wallTime: number): void {
    if (!this.locked || this.periodSec <= 0) return;
    const offset = Math.round((wallTime - this.lastBeatAt) / this.periodSec);
    if (Math.abs(offset) > 2) return;
    // A re-anchor onto a beat that was already counted starts a bar there.
    if (this.observeDownbeat(offset) && offset <= 0) this.barIndex += 1;
  }

  snapshot(now: number): ClockSnapshot {
    const beatPhase = this.periodSec > 0 ? frac((now - this.lastBeatAt) / this.periodSec) : 0;
    const barPhase = this.periodSec > 0 ? frac((now - this.barAnchorAt) / (this.periodSec * this.meterBeats)) : 0;
    return {
      bpm: this.periodSec > 0 ? 60 / this.periodSec : 0,
      period: this.periodSec,
      beatPhase,
      barPhase,
      beatInBar: this.beatInBar,
      meter: this.meterBeats,
      beatIndex: this.beatIndex,
      barIndex: this.barIndex,
      locked: this.locked,
      freeRunning: this.locked && this.syntheticBeats > 0,
    };
  }

  reset(): void {
    this.locked = false;
    this.periodSec = 0.5;
    this.lastBeatAt = 0;
    this.prevDetectedWall = 0;
    this.pendingFirst = null;
    this.beatIndex = 0;
    this.barIndex = 0;
    this.beatInBar = 0;
    this.meterBeats = 4;
    this.barAnchorAt = 0;
    this.pendingDownbeat = false;
    this.phaseSet = false;
    this.offGrid = 0;
    this.fits.length = 0;
    this.syntheticBeats = 0;
    this.votes.length = 0;
    this.downs.length = 0;
    this.history.length = 0;
    this.pendingFirstLogit = null;
    this.filter?.reset();
  }

  private lock(evt: BeatEvent): BeatAdvance {
    if (this.pendingFirst === null) {
      this.pendingFirst = evt.wallTime;
      this.lastBeatAt = evt.wallTime;
      this.prevDetectedWall = evt.wallTime;
      this.beatIndex = 0;
      this.barAnchorAt = evt.wallTime;
      this.pendingDownbeat = evt.downbeat;
      this.pendingFirstLogit = evt.downbeatLogit ?? null;
      return { advanced: 0, barStart: false, locked: false };
    }
    const interval = evt.wallTime - this.pendingFirst;
    if (interval < this.minPeriod * 0.98 || interval > this.maxPeriod * 1.02) {
      // Implausible first spacing: keep waiting instead of latching a tempo
      // that the later, correct beats would have to fight.
      this.pendingFirst = evt.wallTime;
      this.lastBeatAt = evt.wallTime;
      this.prevDetectedWall = evt.wallTime;
      this.pendingDownbeat = evt.downbeat;
      this.pendingFirstLogit = evt.downbeatLogit ?? null;
      return { advanced: 0, barStart: false, locked: false };
    }
    this.periodSec = interval;
    this.lastBeatAt = evt.wallTime;
    this.prevDetectedWall = evt.wallTime;
    this.beatIndex = 1;
    this.history.length = 0;
    this.history.push({ wall: this.pendingFirst, index: 0 }, { wall: evt.wallTime, index: 1 });
    this.beatInBar = 1;
    this.barAnchorAt = this.pendingFirst;
    this.meterBeats = 4;
    this.barIndex = 0;
    this.offGrid = 0;
    this.fits.length = 0;
    this.syntheticBeats = 0;
    this.pendingFirst = null;
    this.locked = true;
    this.votes.length = 0;
    this.downs.length = 0;
    // The first beat is assumed to start a bar; a downbeat flag on it makes
    // that an established phase rather than a guess.
    this.phaseSet = this.pendingDownbeat;
    if (this.pendingDownbeat) this.downs.push(0);
    this.pendingDownbeat = false;
    let barStart = false;
    this.filter?.reset();
    if (this.filter && evt.downbeatLogit !== undefined) {
      if (this.pendingFirstLogit !== null) this.filter.observe(this.pendingFirstLogit);
      this.filter.step(evt.downbeatLogit);
      barStart = this.applyFilter();
    } else if (evt.downbeat) {
      barStart = this.observeDownbeat(0);
    }
    this.pendingFirstLogit = null;
    if (barStart) this.barIndex += 1;
    return { advanced: 1, barStart, locked: true };
  }

  private follow(evt: BeatEvent): BeatAdvance {
    const w = evt.wallTime;
    const n = Math.round((w - this.lastBeatAt) / this.periodSec);
    if (n === 0) {
      const err = w - this.lastBeatAt;
      const bound = this.maxSlew * this.periodSec;
      if (Math.abs(err) <= bound) {
        this.lastBeatAt += err;
        this.prevDetectedWall = this.lastBeatAt;
        this.noteFit(true);
        // The beat was already counted (usually by a synthetic beat that the
        // late detection now corrects), so a downbeat flag may move the bar
        // phase but must not count the bar a second time.
        if (this.phaseEvidence(evt, 0)) {
          this.barIndex += 1;
          return { advanced: 0, barStart: true, locked: true };
        }
        this.barAnchorAt = this.lastBeatAt - this.beatInBar * this.periodSec;
        return { advanced: 0, barStart: false, locked: true };
      }
      // A beat this far from the grid (but closer than half a period) cannot be
      // absorbed as jitter; count it towards the off-grid unlock.
      return this.missGrid();
    }
    const predicted = this.lastBeatAt + n * this.periodSec;
    if (n >= 1 && Math.abs(w - predicted) <= 0.125 * this.periodSec) {
      const previous = this.prevDetectedWall;
      this.lastBeatAt = w;
      this.prevDetectedWall = w;
      this.beatIndex += n;
      this.history.push({ wall: w, index: this.beatIndex });
      if (this.history.length > 33) this.history.shift();
      const longSpan = this.history.length > 0 ? this.history[this.history.length - 1].index - this.history[0].index : 0;
      const measured =
        longSpan >= 8
          ? (w - this.history[0].wall) / longSpan
          : (w - previous) / n;
      this.periodSec = clamp(
        this.periodSec + this.tempoEma * (measured - this.periodSec),
        this.minPeriod,
        this.maxPeriod,
      );
      this.offGrid = 0;
      this.syntheticBeats = 0;
      this.noteFit(true);
      const total = this.beatInBar + n;
      const crossed = Math.floor(total / this.meterBeats);
      this.beatInBar = total % this.meterBeats;
      let barStart = crossed > 0;
      if (crossed > 0) this.barIndex += crossed;
      this.barAnchorAt = this.lastBeatAt - this.beatInBar * this.periodSec;
      if (this.phaseEvidence(evt, n)) {
        // Re-anchored onto this beat: it starts a bar the grid had not counted
        // (unless a skipped beat already crossed one on the way here).
        if (crossed === 0) this.barIndex += 1;
        barStart = true;
      } else if (barStart && this.beatInBar !== 0) {
        // The filter moved the bar line off the beat that had just crossed it.
        this.barIndex -= 1;
        barStart = false;
      }
      return { advanced: n, barStart, locked: true };
    }
    return this.missGrid();
  }

  private noteFit(fit: boolean): void {
    this.fits.push(fit);
    if (this.fits.length > FIT_WINDOW) this.fits.shift();
  }

  /** A detected beat off the grid: unlock after three in a row or when too few recent beats fit. */
  private missGrid(): BeatAdvance {
    this.offGrid += 1;
    this.noteFit(false);
    const fitting = this.fits.filter(Boolean).length;
    if (this.offGrid >= 3 || (this.fits.length >= FIT_WINDOW && fitting < FIT_MIN)) {
      this.locked = false;
      this.pendingFirst = null;
      this.offGrid = 0;
      this.fits.length = 0;
      this.filter?.reset();
    }
    return { advanced: 0, barStart: false, locked: this.locked };
  }

  private synthetic(wallTime: number): BeatAdvance {
    if (!this.locked) return { advanced: 0, barStart: false, locked: false };
    this.syntheticBeats += 1;
    this.filter?.step(null);
    this.lastBeatAt = wallTime;
    // A synthetic beat is the new reference for the next detected beat, so a
    // later detection measures tempo from here rather than across the gap.
    this.prevDetectedWall = wallTime;
    this.beatIndex += 1;
    const total = this.beatInBar + 1;
    const crossed = Math.floor(total / this.meterBeats);
    this.beatInBar = total % this.meterBeats;
    if (crossed > 0) {
      this.barIndex += crossed;
      this.barAnchorAt = this.lastBeatAt - this.beatInBar * this.periodSec;
    }
    if (this.syntheticBeats >= this.freeRunBars * this.meterBeats) {
      this.locked = false;
      this.pendingFirst = null;
      this.syntheticBeats = 0;
      this.filter?.reset();
      return { advanced: 0, barStart: crossed > 0, locked: false };
    }
    return { advanced: 1, barStart: crossed > 0, locked: true };
  }

  /**
   * Bar-phase evidence of a detected beat that moved the grid `steps` beats on
   * (0: a counted beat detected late). Returns true when the beat became a bar
   * start it was not before; the caller owns the bar count.
   */
  private phaseEvidence(evt: BeatEvent, steps: number): boolean {
    if (this.filter && evt.downbeatLogit !== undefined) {
      for (let i = 1; i < steps; i++) this.filter.step(null);
      if (steps > 0) this.filter.step(evt.downbeatLogit);
      else this.filter.observe(evt.downbeatLogit);
      return this.applyFilter();
    }
    for (let i = 0; i < steps; i++) this.filter?.step(null);
    return evt.downbeat && this.observeDownbeat(0);
  }

  /** Follow the filter's posterior with hysteresis; true when this beat became a bar start. */
  private applyFilter(): boolean {
    const post = this.filter!.posterior();
    let meter = this.meterBeats;
    let best = meter;
    let bestP = post.meter.get(meter) ?? 0;
    for (const [m, p] of post.meter) {
      if (p > bestP) {
        best = m;
        bestP = p;
      }
    }
    const switching = best !== meter && bestP >= METER_SWITCH;
    if (switching) meter = best;
    const { pos, p } = post.position(meter);
    if (!switching && (pos === this.beatInBar || p < PHASE_SWITCH)) return false;
    const before = this.beatInBar;
    this.meterBeats = meter;
    this.beatInBar = pos;
    this.barAnchorAt = this.lastBeatAt - pos * this.periodSec;
    return pos === 0 && before !== 0;
  }

  /**
   * Take a flagged downbeat on the grid beat `offset` beats from the last one.
   * Returns true when the bar phase moved, i.e. that beat became a bar start it
   * was not before; the caller owns the bar count.
   */
  private observeDownbeat(offset: number): boolean {
    const d = this.beatIndex + offset;
    const last = this.downs.length > 0 ? this.downs[this.downs.length - 1] : null;
    if (last !== null) {
      if (d <= last) return false;
      const spacing = d - last;
      if (spacing >= 2 && spacing <= 12) {
        this.votes.push(spacing);
        if (this.votes.length > VOTES) this.votes.shift();
        // A new meter makes the old phase meaningless: anchor afresh.
        if (this.voteMeter()) this.phaseSet = false;
      }
    }
    const meter = this.meterBeats;
    let agree = false;
    for (const prev of this.downs.slice(1 - DOWNBEAT_MEMORY)) {
      const gap = d - prev;
      if (gap % meter === 0 && gap <= AGREE_MAX_BARS * meter) agree = true;
    }
    this.downs.push(d);
    if (this.downs.length > DOWNBEAT_MEMORY) this.downs.shift();

    const onPhase = mod(this.beatInBar + offset, meter) === 0;
    if (!onPhase && this.phaseSet && !agree) return false;
    this.phaseSet = true;
    this.beatInBar = mod(-offset, meter);
    this.barAnchorAt = this.lastBeatAt + offset * this.periodSec;
    return !onPhase;
  }

  /** Returns true when the vote changed the meter. */
  private voteMeter(): boolean {
    const counts = new Map<number, number>();
    for (const v of this.votes) counts.set(v, (counts.get(v) ?? 0) + 1);
    let best = this.meterBeats;
    let bestCount = counts.get(this.meterBeats) ?? 0;
    for (const [spacing, count] of counts) {
      if (count > bestCount || (count === bestCount && spacing !== this.meterBeats)) {
        best = spacing;
        bestCount = count;
      }
    }
    if (best !== this.meterBeats && bestCount >= (counts.get(this.meterBeats) ?? 0) + 2) {
      this.meterBeats = best;
      return true;
    }
    return false;
  }
}

function frac(x: number): number {
  return x - Math.floor(x);
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}
