/**
 * Sting timing and selection maths. Pure (no DOM, no clock of its own) so the
 * same code drives the output window and the control preview and can be tested
 * in Node.
 */

import type { StingTrigger } from '@autovj/core';
import type { StingDef } from './types';

/** Beat length used while no tempo is known: a sting then runs in seconds. */
export const FALLBACK_PERIOD = 0.5;

function validPeriod(period: number): number {
  return Number.isFinite(period) && period > 0.05 && period < 5 ? period : FALLBACK_PERIOD;
}

/**
 * Beats since a sting's `at`. With a grid it follows the show's continuous
 * beat count (so a tempo change stretches the sting with the music and a beat
 * of the animation always lands on a beat of the track); without one it runs
 * on the show clock at the period the event carried.
 */
export class StingClock {
  private beats = 0;
  private lastNow = 0;
  private lastBeatTime = 0;
  private readonly period: number;

  /**
   * @param now show-clock seconds of the frame the sting starts on
   * @param at show-clock seconds the sting belongs to (may be a little in the past)
   * @param period beat period the event carried (seconds)
   * @param beatTime the frame's continuous beat count
   */
  constructor(now: number, at: number, period: number, beatTime: number) {
    this.period = validPeriod(period);
    // A sting delivered late starts with its age already on the clock; one
    // that is absurdly late (a stalled tab) is clamped by the caller's length.
    this.beats = Math.max(0, (now - at) / this.period);
    this.lastNow = now;
    this.lastBeatTime = beatTime;
  }

  /** Advance to a frame and return beats since `at`. Never runs backwards. */
  advance(now: number, beatTime: number, hasGrid: boolean): number {
    const seconds = Math.max(0, now - this.lastNow);
    const counted = beatTime - this.lastBeatTime;
    // The beat count only moves while a grid exists; a jump (renumbered grid,
    // a stall) is not musical time, so fall back to the clock for that frame.
    const plausible = hasGrid && counted >= 0 && counted <= seconds / 0.05 + 0.5;
    this.beats += plausible ? counted : seconds / this.period;
    this.lastNow = now;
    this.lastBeatTime = beatTime;
    return this.beats;
  }

  /**
   * Pull the count towards `target` after an `advance` that moved it from
   * `from`: it may hold still (the drop moved later) or run at most twice as
   * fast (earlier), so the animation never runs backwards and never jumps.
   * A target more than `reach` beats away is another drop and is ignored.
   */
  steer(target: number, from: number, reach = 2): number {
    if (!Number.isFinite(target) || Math.abs(target - this.beats) > reach) return this.beats;
    const step = Math.max(0, this.beats - from);
    this.beats = Math.min(from + 2 * step, Math.max(from, target));
    return this.beats;
  }

  get value(): number {
    return this.beats;
  }
}

export interface BeatGrid {
  /** Control-wall seconds of a beat. */
  beatWall: number;
  period: number;
  meter: number;
}

/**
 * Show-clock time of the next beat for a manual sting: the first grid beat at
 * least `margin` seconds away (so the message reaches the output window before
 * it is due), plus the visual offset every cue carries. Without a usable grid
 * it is simply now.
 */
export function nextBeatTime(
  now: number,
  grid: BeatGrid | null,
  visualOffsetMs: number,
  margin = 0.03,
): { at: number; period: number; meter: number } {
  if (!grid || !(grid.period > 0.05) || !Number.isFinite(grid.beatWall) || now - grid.beatWall > 30) {
    return { at: now, period: FALLBACK_PERIOD, meter: 4 };
  }
  const offset = visualOffsetMs / 1000;
  // Beats as the audience sees them sit at beatWall + offset + n * period.
  const n = Math.ceil((now + margin - offset - grid.beatWall) / grid.period - 1e-9);
  return {
    at: grid.beatWall + n * grid.period + offset,
    period: grid.period,
    meter: grid.meter > 0 ? grid.meter : 4,
  };
}

/** Deterministic 0..1 from an event time and a sting id (FNV-1a over both). */
export function hashUnit(at: number, id: string): number {
  let h = 0x811c9dc5;
  const text = `${Math.round(at * 1000)}|${id}`;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 0x100000000;
}

export type StingCounts = Partial<Record<StingTrigger, number>>;

/** Triggers that share the section budget; drops, their countdowns and manual stings do not. */
const BUDGETED: ReadonlySet<StingTrigger> = new Set(['groove', 'phrase', 'peak', 'buildup', 'breakdown']);
/** Bars a budgeted sting keeps the next one away. */
export const STING_BUDGET_BARS = 8;

/** Whether a sting may play in the style set on screen (`undefined`: no set, every sting may). */
export function fitsStyle(sting: Pick<StingDef, 'styles'>, style: string | undefined): boolean {
  if (style === undefined || sting.styles.length === 0) return true;
  return sting.styles.includes(style);
}

/**
 * Maps a section event to one sting. Every enabled sting bound to the trigger
 * is a candidate; `every` thins it to each Nth event, `probability` rolls a
 * dice seeded by the event time (so the preview and the output agree), and
 * several survivors take turns.
 */
export class StingPicker {
  counts: StingCounts = {};
  /** Optional bounded crowd weights (1.0 .. 2.5) per sting id; empty keeps plain round-robin. */
  weights: Record<string, number> = {};

  /** Show-clock time of the last budgeted sting that played. */
  private lastBudgeted = Number.NEGATIVE_INFINITY;

  /**
   * `world`: the Duality side of the event; stings of the other side are skipped.
   * `style`: the set on screen; stings scoped to other sets are skipped.
   * Section stings (groove, phrase, peak, buildup, breakdown) play at most once
   * every `STING_BUDGET_BARS` bars; `period`/`meter` size that window.
   */
  pick(
    stings: readonly StingDef[],
    trigger: StingTrigger,
    at: number,
    world?: 'light' | 'dark',
    style?: string,
    period = FALLBACK_PERIOD,
    meter = 4,
  ): StingDef | null {
    const n = this.counts[trigger] ?? 0;
    this.counts[trigger] = n + 1;
    const budgeted = BUDGETED.has(trigger);
    if (budgeted) {
      const window = STING_BUDGET_BARS * (meter > 0 ? meter : 4) * validPeriod(period);
      // A small tolerance so phrase boundaries exactly one window apart both play.
      if (at - this.lastBudgeted < window - 0.5 * validPeriod(period) && at >= this.lastBudgeted) return null;
    }
    const hasWeights = Object.keys(this.weights).length > 0;
    const weightOf = (id: string): number => {
      const w = this.weights[id];
      return typeof w === 'number' && Number.isFinite(w) ? Math.min(2.5, Math.max(1, w)) : 1;
    };
    const eligible = stings.filter((s) => {
      if (!s.enabled || !s.triggers.includes(trigger)) return false;
      if (world && s.world !== 'any' && s.world !== world) return false;
      if (!fitsStyle(s, style)) return false;
      if (n % Math.max(1, s.every) !== 0) return false;
      const effProb = hasWeights ? Math.min(1, s.probability * (1 + 0.5 * (weightOf(s.id) - 1))) : s.probability;
      return effProb >= 1 || hashUnit(at, s.id) < effProb;
    });
    if (eligible.length === 0) return null;
    const chosen = hasWeights ? this.weighted(eligible, weightOf, hashUnit(at + n * 0.001, trigger)) : eligible[n % eligible.length];
    if (budgeted) this.lastBudgeted = at;
    return chosen;
  }

  private weighted(eligible: readonly StingDef[], weightOf: (id: string) => number, roll: number): StingDef {
    let total = 0;
    for (const s of eligible) total += weightOf(s.id);
    let r = roll * total;
    for (const s of eligible) {
      r -= weightOf(s.id);
      if (r <= 0) return s;
    }
    return eligible[eligible.length - 1];
  }
}
