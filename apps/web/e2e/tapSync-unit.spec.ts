/** Tap-sync maths on synthetic taps, run in Node by Playwright. */
import { expect, test } from '@playwright/test';
import {
  TAP_SETTLE,
  TAP_TARGET,
  acceptTap,
  flashEvery,
  solveTapSync,
  summarizePhase,
  tapAsynchrony,
} from '../src/control/tapSync';
import type { TapSample } from '../src/control/tapSync';

/** Deterministic normal noise (Box-Muller on a small LCG). */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) + 0.5) / 2 ** 32;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

/** Taps on a `period` grid landing `lagSec` after each beat, with jitter, outliers and bounces. */
function tapPhase(lagSec: number, opts: { period?: number; sd?: number; seed?: number; every?: number; outliers?: boolean } = {}): TapSample[] {
  const period = opts.period ?? 0.5;
  const rnd = noise(opts.seed ?? 1);
  const grid = { beatWall: 100, period };
  const out: TapSample[] = [];
  let prev: number | null = null;
  for (let i = 0; i < 30; i++) {
    const beat = grid.beatWall + i * (opts.every ?? 1) * period;
    let t = beat + lagSec + rnd() * (opts.sd ?? 0.015);
    if (opts.outliers && i % 10 === 7) t += 0.12;
    for (const tap of [t, t + 0.03]) {
      if (!acceptTap(prev, tap, period)) continue;
      prev = tap;
      const a = tapAsynchrony(tap, grid);
      if (a !== null) out.push({ async: a, period });
    }
  }
  return out;
}

test('asynchrony wraps to the nearest beat and bounces are dropped', () => {
  const grid = { beatWall: 10, period: 0.5 };
  expect(tapAsynchrony(10.02, grid)).toBeCloseTo(0.02, 9);
  expect(tapAsynchrony(10.48, grid)).toBeCloseTo(-0.02, 9);
  expect(tapAsynchrony(12.26, grid, 0.25)).toBeCloseTo(0.01, 9);
  expect(tapAsynchrony(1, { beatWall: 0, period: 0 })).toBeNull();
  expect(acceptTap(null, 1, 0.5)).toBe(true);
  expect(acceptTap(1, 1.1, 0.5)).toBe(false);
  expect(acceptTap(1, 1.2, 0.5)).toBe(true);
});

test('a phase settles, rejects outliers and reports spread', () => {
  const taps = tapPhase(-0.03, { outliers: true });
  expect(taps.length).toBe(30);
  const s = summarizePhase(taps);
  expect(s.meanMs).toBeGreaterThan(-33);
  expect(s.meanMs).toBeLessThan(-27);
  expect(s.kept).toBeLessThan(taps.length - TAP_SETTLE);
  expect(s.kept).toBeGreaterThanOrEqual(TAP_TARGET);
  expect(s.ready).toBe(true);
  expect(s.quality).toBe('good');

  expect(summarizePhase(taps.slice(0, TAP_SETTLE + 2)).ready).toBe(false);
  expect(summarizePhase(tapPhase(0, { sd: 0.06 })).quality).toBe('poor');
});

test('taps either side of a beat average to the beat, not half a beat away', () => {
  const s = summarizePhase(tapPhase(0.249, { sd: 0.01, period: 0.5 }));
  expect(Math.abs(Math.abs(s.meanMs) - 249)).toBeLessThan(4);
});

test('tapping every other beat still measures the lag', () => {
  const s = summarizePhase(tapPhase(0.04, { every: 2 }));
  expect(s.meanMs).toBeGreaterThan(36);
  expect(s.meanMs).toBeLessThan(44);
});

function solveCase(sd: number) {
  const d = -0.035;
  const sound = 0.012;
  const visualNow = 20;
  const projector = 0.085;
  const wledNow = 0;
  const wledLatency = 0.03;
  const audio = summarizePhase(tapPhase(sound + d, { seed: 2, sd }));
  const proj = summarizePhase(tapPhase(visualNow / 1000 + projector + d, { seed: 3, sd, outliers: true }));
  const wled = summarizePhase(tapPhase(wledNow / 1000 + wledLatency + d, { seed: 4, sd }));
  const r = solveTapSync({
    audio,
    projector: proj,
    wled,
    visualAtMeasure: visualNow,
    wledAtMeasure: wledNow,
    projectorShiftMs: 0,
    periodMs: 500,
  });
  // The flash should land with the sound: visual + projector = sound.
  return {
    r,
    visualErr: Math.abs(r.visualOffsetMs - (sound - projector) * 1000),
    wledErr: Math.abs((r.wledOffsetMs ?? NaN) - (sound - wledLatency) * 1000),
  };
}

test('the operator delay cancels exactly on steady taps', () => {
  const { r, visualErr, wledErr } = solveCase(0);
  expect(visualErr).toBeLessThanOrEqual(1);
  expect(wledErr).toBeLessThanOrEqual(1);
  expect(r.warnings).toEqual([]);
});

test('with 15 ms tap jitter the offsets land within about two standard errors', () => {
  // About 26 kept taps a step: each mean has an SE near 3 ms, a difference of two near 4 ms.
  const { r, visualErr, wledErr } = solveCase(0.015);
  expect(visualErr).toBeLessThanOrEqual(8);
  expect(wledErr).toBeLessThanOrEqual(8);
  expect(r.warnings).toEqual([]);
});

test('live mode: tapping the music instead of the offbeat flash is caught', () => {
  const audio = summarizePhase(tapPhase(-0.02, { seed: 5 }));
  // Measured against the flash half a beat later, music taps sit half a beat off.
  const proj = summarizePhase(tapPhase(-0.02 - 0.25, { seed: 6 }));
  const r = solveTapSync({ audio, projector: proj, visualAtMeasure: 0, wledAtMeasure: 0, projectorShiftMs: 250, periodMs: 500 });
  expect(r.warnings.join(' ')).toContain('tapped the music');
});

test('out-of-range results are clamped with a warning', () => {
  const audio = summarizePhase(tapPhase(0, { seed: 7 }));
  const proj = summarizePhase(tapPhase(0.2, { seed: 8 }));
  const r = solveTapSync({ audio, projector: proj, visualAtMeasure: 0, wledAtMeasure: 0, projectorShiftMs: 0, periodMs: 500 });
  expect(r.visualOffsetMs).toBe(-150);
  expect(r.warnings.join(' ')).toContain('clamped');
  expect(r.wledOffsetMs).toBeNull();
});

test('live tap flashes stay under the flash-safety rate', () => {
  expect(flashEvery(0.5, 3)).toBe(1);
  expect(flashEvery(60 / 174, 3)).toBe(1);
  expect(flashEvery(60 / 190, 3)).toBe(2);
  expect(flashEvery(60 / 190, 8)).toBe(1);
});
