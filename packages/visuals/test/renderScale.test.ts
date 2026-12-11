import { describe, expect, it } from 'vitest';
import { RenderScaleController } from '../src/engine/renderScale';

const VSYNC = 1000 / 60;

interface Sim {
  /** GPU ms of the scaled passes at scale s. */
  scaled: (s: number) => number;
  fixed?: number;
  /** CPU ms per frame (frame-time floor that no scale changes). */
  cpu?: number;
  timed: boolean;
  busy?: (t: number) => boolean;
  /** Timer results arrive this many frames late. */
  lag?: number;
  /** Display refresh interval, ms (default 60 Hz). */
  vsync?: number;
}

/** Run a vsynced display for `seconds`; returns the scale and whether each frame missed vsync. */
function simulate(c: RenderScaleController, sim: Sim, seconds: number, start = 1000) {
  const log: { t: number; scale: number; slow: boolean }[] = [];
  const pending: { scaledMs: number; fixedMs: number; scale: number }[] = [];
  const vsync = sim.vsync ?? VSYNC;
  let t = start;
  let dt = vsync;
  while (t < start + seconds * 1000) {
    const s = c.scale;
    const work = Math.max(sim.scaled(s) + (sim.fixed ?? 0), sim.cpu ?? 0);
    pending.push({ scaledMs: sim.scaled(s), fixedMs: sim.fixed ?? 0, scale: s });
    const gpu = sim.timed && pending.length > (sim.lag ?? 3) ? pending.shift()! : null;
    c.update({ dtMs: dt, gpu, busy: sim.busy?.(t) ?? false }, t);
    dt = Math.max(1, Math.ceil(work / vsync - 1e-9)) * vsync;
    log.push({ t, scale: s, slow: dt > vsync * 1.5 });
    t += dt;
  }
  return log;
}

const slowShare = (log: { slow: boolean }[]) => log.filter((f) => f.slow).length / log.length;

describe('RenderScaleController', () => {
  it('falls back to frame times when GPU timings stop', () => {
    const c = new RenderScaleController();
    let t = 1000;
    c.update({ dtMs: VSYNC, gpu: { scaledMs: 4, fixedMs: 1, scale: 1 }, busy: false }, t);
    expect(c.timed).toBe(true);
    // The timer stops reporting: every frame now misses a 60 Hz vsync.
    let lowest = c.scale;
    for (let i = 0; i < 120; i++) {
      t += 40;
      c.update({ dtMs: 40, gpu: null, busy: false }, t);
      lowest = Math.min(lowest, c.scale);
    }
    // The frame-time path backs off; at the floor it learns the frame is CPU-bound
    // and restores the scale, so the drop is what proves it engaged.
    expect(lowest).toBeLessThan(1);
  });

  it('with GPU timings, drops straight to the scale that fits and stays there', () => {
    const c = new RenderScaleController();
    // 30 ms at full scale: 0.6 fits 80 % of a 60 Hz frame with 1 ms of composite.
    const log = simulate(c, { scaled: (s) => 30 * s * s, fixed: 1, timed: true }, 12);
    expect(c.scale).toBeCloseTo(0.6, 5);
    const settled = log.filter((f) => f.t > 2000);
    expect(new Set(settled.map((f) => f.scale)).size).toBe(1);
    expect(slowShare(settled)).toBe(0);
    // Reached within a second (the refresh estimate needs some on-time frames first).
    expect(log.find((f) => f.scale === 0.6)!.t - 1000).toBeLessThan(1000);
  });

  it('with GPU timings, grows into headroom up to the ceiling, only between transitions', () => {
    const c = new RenderScaleController();
    c.configure(2, true);
    simulate(c, { scaled: (s) => 4 * s * s, fixed: 1, timed: true }, 0.2);
    const start = c.scale;
    const busy = simulate(c, { scaled: (s) => 4 * s * s, fixed: 1, timed: true, busy: () => true }, 5, 2000);
    expect(busy.at(-1)!.scale).toBe(start);
    simulate(c, { scaled: (s) => 4 * s * s, fixed: 1, timed: true }, 15, 8000);
    // sqrt((13.33 - 1) / 4) = 1.76: the largest step below it.
    expect(c.scale).toBeCloseTo(1.75, 5);
  });

  it('without timings, backs off a GPU-bound load and probes up rarely', () => {
    const c = new RenderScaleController();
    // Fits up to about 0.72.
    const log = simulate(c, { scaled: (s) => 30 * s * s, fixed: 1, timed: false }, 90);
    const late = log.filter((f) => f.t > 11000);
    expect(slowShare(late)).toBeLessThan(0.03);
    const mean = late.reduce((a, f) => a + f.scale, 0) / late.length;
    expect(mean).toBeGreaterThan(0.6);
    expect(mean).toBeLessThanOrEqual(0.72);
  });

  it('without timings, gives up on a CPU-bound frame and tries ever more rarely', () => {
    const c = new RenderScaleController();
    const log = simulate(c, { scaled: (s) => 4 * s * s, cpu: 30, timed: false }, 120);
    const reduced = log.filter((f) => f.scale < 1).length / log.length;
    expect(reduced).toBeLessThan(0.15);
    expect(c.scale).toBe(1);
  });

  it('never leaves [floor, ceiling], and follows the ceiling with auto off', () => {
    const c = new RenderScaleController();
    simulate(c, { scaled: (s) => 200 * s * s, timed: true }, 3);
    expect(c.scale).toBe(0.4);
    c.configure(0.75, false);
    simulate(c, { scaled: (s) => 200 * s * s, timed: true }, 1, 9000);
    expect(c.scale).toBe(0.75);
    c.configure(0.4, true);
    simulate(c, { scaled: (s) => 200 * s * s, timed: true }, 1, 12000);
    expect(c.scale).toBe(0.4);
  });

  it('with GPU timings, uses the whole frame of a 30 Hz display', () => {
    const c = new RenderScaleController();
    // sqrt((26.67 - 1) / 40) = 0.80 fits a 30 Hz frame; the 50 Hz budget gave 0.6.
    const log = simulate(c, { scaled: (s) => 40 * s * s, fixed: 1, timed: true, vsync: 1000 / 30 }, 20);
    expect(c.slowDisplayMs).toBeCloseTo(1000 / 30, 3);
    expect(c.refreshMs()).toBeCloseTo(1000 / 30, 3);
    expect(c.scale).toBeCloseTo(0.8, 5);
    expect(slowShare(log.filter((f) => f.t > 8000))).toBe(0);
  });

  it('with GPU timings, a light scene on a 24 Hz display stays at full scale', () => {
    const c = new RenderScaleController();
    const log = simulate(c, { scaled: (s) => 12 * s * s, fixed: 1, timed: true, vsync: 1000 / 24 }, 10);
    expect(c.slowDisplayMs).toBeCloseTo(1000 / 24, 3);
    expect(log.every((f) => f.scale === 1)).toBe(true);
  });

  it('with GPU timings, does not take a GPU-bound 60 Hz display for a 30 Hz one', () => {
    const c = new RenderScaleController();
    // 20 ms at full scale misses every 60 Hz vsync: a steady 33 ms cadence caused by the GPU.
    simulate(c, { scaled: (s) => 19 * s * s, fixed: 1, timed: true }, 8);
    expect(c.slowDisplayMs).toBe(0);
    expect(c.scale).toBeLessThan(1);
  });

  it('without timings, learns a 30 Hz display once and then holds full scale', () => {
    const c = new RenderScaleController();
    const log = simulate(c, { scaled: (s) => 10 * s * s, fixed: 1, timed: false, vsync: 1000 / 30 }, 60);
    expect(c.slowDisplayMs).toBeCloseTo(1000 / 30, 3);
    // One descent to the floor at start, then full scale with no further probing.
    const settled = log.filter((f) => f.t > 6000);
    expect(settled.every((f) => f.scale === 1)).toBe(true);
  });

  it('forgets a learned slow display when the window moves to a 60 Hz one', () => {
    const c = new RenderScaleController();
    simulate(c, { scaled: (s) => 12 * s * s, fixed: 1, timed: true, vsync: 1000 / 24 }, 6);
    expect(c.slowDisplayMs).toBeGreaterThan(0);
    simulate(c, { scaled: (s) => 30 * s * s, fixed: 1, timed: true }, 6, 9000);
    expect(c.slowDisplayMs).toBe(0);
    expect(c.refreshMs()).toBeCloseTo(VSYNC, 3);
    expect(c.scale).toBeCloseTo(0.6, 5);
  });

  it('with a 30 fps cap on a 60 Hz display, budgets the capped frame and never counts it as slow', () => {
    const c = new RenderScaleController();
    c.configure(1, true, 1000 / 30);
    // The loop draws every second refresh; 22 ms of GPU fits 80 % of 33 ms.
    const log = simulate(c, { scaled: (s) => 22 * s * s, fixed: 1, timed: true, vsync: 1000 / 30 }, 10);
    expect(log.every((f) => f.scale === 1)).toBe(true);
    expect(c.slowDisplayMs).toBe(0);
    const untimed = new RenderScaleController();
    untimed.configure(1, true, 1000 / 30);
    const log2 = simulate(untimed, { scaled: (s) => 22 * s * s, fixed: 1, timed: false, vsync: 1000 / 30 }, 20);
    expect(log2.every((f) => f.scale === 1)).toBe(true);
  });

  it('treats a long gap as a pause, not a slow frame', () => {
    const c = new RenderScaleController();
    let t = 1000;
    for (let i = 0; i < 200; i++) {
      t += i % 20 === 0 ? 1000 : VSYNC;
      c.update({ dtMs: i % 20 === 0 ? 1000 : VSYNC, busy: false }, t);
    }
    expect(c.scale).toBe(1);
  });

  it('remembers per-scene GPU cost and shrinks immediately when cutting back to a heavy scene', () => {
    const c = new RenderScaleController();
    let t = 1000;
    // Learn heavy scene cost (~40 ms at full scale -> ~0.55 scale).
    for (let i = 0; i < 90; i++) {
      const s = c.scale;
      c.update({ dtMs: VSYNC, gpu: { scaledMs: 40 * s * s, fixedMs: 1.5, scale: s }, busy: false, scene: 'heavy' }, t);
      t += VSYNC;
    }
    const heavyScale = c.scale;
    expect(heavyScale).toBeLessThanOrEqual(0.6);

    // Cut to a light scene (~4 ms) and let scale recover to 1.0.
    for (let i = 0; i < 300; i++) {
      const s = c.scale;
      c.update({ dtMs: VSYNC, gpu: { scaledMs: 4 * s * s, fixedMs: 1.5, scale: s }, busy: false, scene: 'light' }, t);
      t += VSYNC;
    }
    expect(c.scale).toBe(1);

    // Cut back to 'heavy': scale jumps down on the very first frame before any slow GPU query arrives.
    const next = c.update({ dtMs: VSYNC, gpu: null, busy: false, scene: 'heavy' }, t);
    expect(next).toBeLessThanOrEqual(0.6);
  });
});
