/** Performance warnings, run in Node by the Playwright runner: what is flagged, after how long, and when it clears. */
import { expect, test } from '@playwright/test';
import { PerfWatch } from '../src/control/perfWatch';
import type { PerfInput } from '../src/control/perfWatch';
import { previewBudget } from '../src/control/previewBudget';

const base = (over: Partial<PerfInput> = {}): PerfInput => ({
  output: { connected: true, fps: 60, refreshHz: 60, scale: 1 },
  stat: { stepMsP95: 6, leadMsP50: 14, backlog: 0 },
  analysing: true,
  fpsCap: 0,
  renderAuto: true,
  beatModel: 'zero',
  gpuMode: 'off',
  ...over,
});

test('a slow output is flagged only after it persists, and clears at once', () => {
  const w = new PerfWatch();
  const slow = base({ output: { connected: true, fps: 38, refreshHz: 60, scale: 0.5 } });
  expect(w.update(slow, 0)).toEqual([]);
  expect(w.update(slow, 3)).toEqual([]);
  const shown = w.update(slow, 4.5);
  expect(shown.map((x) => x.id)).toEqual(['output']);
  expect(shown[0].text).toContain('38 of 60 fps');
  expect(shown[0].text).toContain('cap the frame rate at 30');
  expect(w.update(base(), 5)).toEqual([]);
  // A new episode waits again.
  expect(w.update(slow, 6)).toEqual([]);
});

test('the frame-rate cap and a slow display set the target, not 60', () => {
  const w = new PerfWatch();
  const capped = base({ fpsCap: 30, output: { connected: true, fps: 30, refreshHz: 60, scale: 1 } });
  const projector = base({ output: { connected: true, fps: 24, refreshHz: 24, scale: 1 } });
  for (const t of [0, 5, 10]) {
    expect(w.update(capped, t)).toEqual([]);
    expect(w.update(projector, t)).toEqual([]);
  }
});

test('a high-refresh screen is held to 60 fps, not its refresh', () => {
  const w = new PerfWatch();
  const fast = base({ output: { connected: true, fps: 185, refreshHz: 240, scale: 0.65 } });
  const slow = base({ output: { connected: true, fps: 45, refreshHz: 240, scale: 0.5 } });
  for (const t of [0, 5, 10]) expect(w.update(fast, t)).toEqual([]);
  w.update(slow, 11);
  const shown = w.update(slow, 16);
  expect(shown.map((x) => x.id)).toEqual(['output']);
  expect(shown[0].text).toContain('45 of 60 fps');
});

test('a model over budget and late beats are explained per model', () => {
  const w = new PerfWatch();
  const large = base({ beatModel: 'large', stat: { stepMsP95: 24.3, leadMsP50: -61, backlog: 0 } });
  w.update(large, 0);
  const shown = w.update(large, 5);
  expect(shown.map((x) => x.id)).toEqual(['model', 'lead']);
  expect(shown[0].text).toContain('24.3 ms a step of a 20 ms budget');
  expect(shown[0].text).toContain('Dedicated GPU mode');
  expect(shown[1].text).toContain('61 ms after they sound');
  expect(shown[1].text).toContain('one frame ahead instead of three');
});

test('no analysis warnings for the demo source or before the model is ready', () => {
  const w = new PerfWatch();
  const late = { stepMsP95: 40, leadMsP50: -200, backlog: 3 };
  for (const t of [0, 10]) {
    expect(w.update(base({ analysing: false, stat: late }), t)).toEqual([]);
    expect(w.update(base({ stat: null }), t)).toEqual([]);
  }
});

test('the control preview yields to a live output, more when the output is short of GPU time', () => {
  const output = { connected: true, fps: 60, refreshHz: 60, scale: 1 };
  expect(previewBudget({ ...output, connected: false }, 1)).toEqual({ every: 1, scale: 1 });
  expect(previewBudget(output, 1)).toEqual({ every: 2, scale: 0.75 });
  // Adaptive resolution below the operator's ceiling, or frames missed.
  expect(previewBudget({ ...output, scale: 0.7 }, 1)).toEqual({ every: 3, scale: 0.5 });
  expect(previewBudget({ ...output, fps: 45 }, 1)).toEqual({ every: 3, scale: 0.5 });
  // At its ceiling and on target (a 30 fps cap) the output is healthy.
  expect(previewBudget({ ...output, fps: 30, scale: 0.8 }, 0.8, 30)).toEqual({ every: 2, scale: 0.75 });
  // Integrated GPUs throttle the control preview further while output is connected.
  expect(previewBudget(output, 1, 0, true)).toEqual({ every: 4, scale: 0.5 });
  expect(previewBudget({ ...output, scale: 0.7 }, 1, 0, true)).toEqual({ every: 6, scale: 0.4 });
});
