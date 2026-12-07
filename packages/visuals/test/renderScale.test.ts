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
}

/** Run a vsynced display for `seconds`; returns the scale and whether each frame missed vsync. */
function simulate(c: RenderScaleController, sim: Sim, seconds: number, start = 1000) {
  const log: { t: number; scale: number; slow: boolean }[] = [];
  const pending: { scaledMs: number; fixedMs: number; scale: number }[] = [];
  let t = start;
  let dt = VSYNC;
  while (t < start + seconds * 1000) {
    const s = c.scale;
    const work = Math.max(sim.scaled(s) + (sim.fixed ?? 0), sim.cpu ?? 0);
    pending.push({ scaledMs: sim.scaled(s), fixedMs: sim.fixed ?? 0, scale: s });
    const gpu = sim.timed && pending.length > (sim.lag ?? 3) ? pending.shift()! : null;
    c.update({ dtMs: dt, gpu, busy: sim.busy?.(t) ?? false }, t);
    dt = Math.max(1, Math.ceil(work / VSYNC - 1e-9)) * VSYNC;
    log.push({ t, scale: s, slow: dt > VSYNC * 1.5 });
    t += dt;
  }
  return log;
}

const slowShare = (log: { slow: boolean }[]) => log.filter((f) => f.slow).length / log.length;

describe('RenderScaleController', () => {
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
    expect(c.scale).toBe(0.5);
    c.configure(0.75, false);
    simulate(c, { scaled: (s) => 200 * s * s, timed: true }, 1, 9000);
    expect(c.scale).toBe(0.75);
    c.configure(0.4, true);
    simulate(c, { scaled: (s) => 200 * s * s, timed: true }, 1, 12000);
    expect(c.scale).toBe(0.4);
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
});
