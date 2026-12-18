/**
 * Tap sync: the operator taps along to the sound, the projector flash and the
 * WLED pulse; the difference between tap sets cancels their own reaction and
 * keyboard delay and leaves each output's latency, turned into offsets.
 */

import { clampVisualOffset, clampWledOffset } from './syncCalibration';

export type TapPhase = 'audio' | 'projector' | 'wled';
export type TapQuality = 'good' | 'ok' | 'poor';

/** Taps ignored at the start of a phase while the operator settles in. */
export const TAP_SETTLE = 4;
/** Kept taps a phase needs. */
export const TAP_TARGET = 16;
/** Taps closer than this fraction of a beat to the previous one are bounces or key repeats. */
export const TAP_MIN_GAP = 0.35;
/** Spread (SD of kept taps) below which a phase counts as good / ok, in seconds. */
const GOOD_SD = 0.02;
const OK_SD = 0.035;
const MAD_K = 3 * 1.4826;
const MIN_REJECT = 0.012;

export interface TapGrid {
  beatWall: number;
  period: number;
}

export interface TapSample {
  /** Signed distance to the nearest reference beat, seconds, within ±period/2. */
  async: number;
  period: number;
}

export interface PhaseSummary {
  /** Mean distance of the kept taps after the reference beat (negative: ahead of it). */
  meanMs: number;
  sdMs: number;
  kept: number;
  total: number;
  quality: TapQuality;
  ready: boolean;
}

export interface TapSyncInput {
  audio: PhaseSummary;
  projector: PhaseSummary;
  wled?: PhaseSummary | null;
  /** Offsets in force while the projector and WLED phases were measured. */
  visualAtMeasure: number;
  wledAtMeasure: number;
  /** Half a beat when the projector flash was moved onto the offbeat (live music), else 0. */
  projectorShiftMs: number;
  periodMs: number;
}

export interface TapSyncResult {
  visualOffsetMs: number;
  wledOffsetMs: number | null;
  /** How much later the projector / WLED landed than the sound, as measured (ms). */
  projectorLagMs: number;
  wledLagMs: number | null;
  warnings: string[];
}

function wrap(x: number, period: number): number {
  return x - Math.round(x / period) * period;
}

/** Signed distance from a tap to the nearest reference beat (`beatWall + shift + k·period`). */
export function tapAsynchrony(tapSec: number, grid: TapGrid, shiftSec = 0): number | null {
  if (!(grid.period > 0) || !Number.isFinite(tapSec) || !Number.isFinite(grid.beatWall)) return null;
  return wrap(tapSec - (grid.beatWall + shiftSec), grid.period);
}

/** False for a bounce or key repeat: a tap too soon after the previous one. */
export function acceptTap(prevTapSec: number | null, tapSec: number, period: number): boolean {
  if (prevTapSec === null) return true;
  return tapSec - prevTapSec >= TAP_MIN_GAP * period;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Circular mean over the beat (so taps just before and after a beat do not
 * cancel), then outliers beyond 3 MAD of the residuals are dropped.
 */
export function summarizePhase(samples: readonly TapSample[]): PhaseSummary {
  const use = samples.slice(TAP_SETTLE).filter((s) => s.period > 0 && Number.isFinite(s.async));
  const total = samples.length;
  if (use.length < 3) return { meanMs: 0, sdMs: 0, kept: 0, total, quality: 'poor', ready: false };

  let sx = 0;
  let sy = 0;
  for (const s of use) {
    const a = (2 * Math.PI * s.async) / s.period;
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  const frac = Math.atan2(sy, sx) / (2 * Math.PI);
  const residuals = use.map((s) => wrap(s.async - frac * s.period, s.period));
  const med = median(residuals);
  const mad = median(residuals.map((r) => Math.abs(r - med)));
  const limit = Math.max(MAD_K * mad, MIN_REJECT);
  const kept: number[] = [];
  const keptCenter: number[] = [];
  use.forEach((s, i) => {
    if (Math.abs(residuals[i] - med) <= limit) {
      kept.push(residuals[i]);
      keptCenter.push(frac * s.period);
    }
  });
  const n = kept.length;
  const mean = kept.reduce((a, b) => a + b, 0) / n + keptCenter.reduce((a, b) => a + b, 0) / n;
  const rMean = kept.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(kept.reduce((a, r) => a + (r - rMean) ** 2, 0) / (n - 1)) : 0;
  const quality: TapQuality = sd < GOOD_SD ? 'good' : sd < OK_SD ? 'ok' : 'poor';
  return {
    meanMs: mean * 1000,
    sdMs: sd * 1000,
    kept: n,
    total,
    quality,
    ready: n >= TAP_TARGET,
  };
}

/**
 * New offsets from the measured phases. With A the sound taps, P the projector
 * taps and L the WLED taps (each relative to the same beat grid):
 * visual = visualAtMeasure − (P − A), wled = wledAtMeasure − (L − A).
 */
export function solveTapSync(input: TapSyncInput): TapSyncResult {
  const { audio, projector, wled, periodMs } = input;
  const warnings: string[] = [];
  const lag = (m: PhaseSummary) => (periodMs > 0 ? wrap(m.meanMs - audio.meanMs, periodMs) : m.meanMs - audio.meanMs);

  const projectorLagMs = lag(projector);
  if (input.projectorShiftMs > 0 && Math.abs(projectorLagMs) > 0.35 * periodMs) {
    warnings.push('The flash taps sit half a beat from the flash: it looks like you tapped the music. Retry the projector step.');
  } else if (periodMs > 0 && Math.abs(projectorLagMs) > 0.4 * periodMs) {
    warnings.push('The projector lag is close to half a beat, so it could be off by a whole beat. Check by eye.');
  }
  const rawVisual = input.visualAtMeasure - projectorLagMs;
  const visualOffsetMs = clampVisualOffset(rawVisual);
  if (visualOffsetMs !== Math.round(rawVisual)) {
    warnings.push(`The visual offset needed (${Math.round(rawVisual)} ms) is outside the range; it was clamped to ${visualOffsetMs} ms.`);
  }

  let wledOffsetMs: number | null = null;
  let wledLagMs: number | null = null;
  if (wled) {
    wledLagMs = lag(wled);
    const rawWled = input.wledAtMeasure - wledLagMs;
    wledOffsetMs = clampWledOffset(rawWled);
    if (wledOffsetMs !== Math.round(rawWled)) {
      warnings.push(`The WLED offset needed (${Math.round(rawWled)} ms) is outside the range; it was clamped to ${wledOffsetMs} ms.`);
    }
  }

  const phases: [string, PhaseSummary | null | undefined][] = [
    ['sound', audio],
    ['projector', projector],
    ['WLED', wled],
  ];
  const poor = phases.filter(([, s]) => s && s.quality === 'poor').map(([name]) => name);
  if (poor.length > 0) warnings.push(`Taps were uneven in the ${poor.join(' and ')} step; the result may be off. Retry for a steadier figure.`);

  return { visualOffsetMs, wledOffsetMs, projectorLagMs, wledLagMs, warnings };
}

/** Beats between live-mode tap flashes so they stay at or under `maxHz`. */
export function flashEvery(periodSec: number, maxHz: number): number {
  if (!(periodSec > 0) || !(maxHz > 0)) return 1;
  return Math.max(1, Math.ceil(1 / (periodSec * maxHz) - 1e-9));
}
