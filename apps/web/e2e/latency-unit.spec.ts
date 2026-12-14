/** Latency summary and track latency readout, run in Node by the Playwright runner. */
import { expect, test } from '@playwright/test';
import { median, summarizeLatency } from '../src/control/latency';
import { trackInputLatency } from '../src/audio/inputs';

const base = { inputMs: 10, envAgeMs: 3, frameMs: 16, doneMs: 4, visualOffsetMs: 0 };

test('a reaction costs input, delivery, the wait for a frame and one refresh when the GPU keeps up', () => {
  const s = summarizeLatency(base);
  expect(s.reactionMs).toBeCloseTo(10 + 3 + 8 + 16, 6);
  expect(s.reactionHeld).toBe(false);
  expect(s.beatMs).toBe(10);
});

test('a frame that finishes late reaches the screen half a refresh after completion', () => {
  expect(summarizeLatency({ ...base, doneMs: 20 }).reactionMs).toBeCloseTo(10 + 3 + 8 + 28, 6);
});

test('without a completion probe the frame counts as one refresh', () => {
  expect(summarizeLatency({ ...base, doneMs: null }).reactionMs).toBeCloseTo(10 + 3 + 8 + 16, 6);
});

test('a frame-rate cap below the refresh lengthens the wait for a frame, a cap above it does not', () => {
  const fast = { ...base, frameMs: 1000 / 240, doneMs: 2 };
  expect(summarizeLatency({ ...fast, fpsCap: 120 }).reactionMs).toBeCloseTo(10 + 3 + 0.5 * (1000 / 120) + 1000 / 240, 6);
  expect(summarizeLatency({ ...base, fpsCap: 120 }).reactionMs).toBeCloseTo(10 + 3 + 8 + 16, 6);
  expect(summarizeLatency({ ...base, fpsCap: 0 }).reactionMs).toBeCloseTo(10 + 3 + 8 + 16, 6);
});

test('a visual offset longer than the pipeline holds reactions to it', () => {
  const s = summarizeLatency({ ...base, visualOffsetMs: 80 });
  expect(s.reactionMs).toBe(90);
  expect(s.reactionHeld).toBe(true);
  expect(s.beatMs).toBe(90);
});

test('no output report: no reaction total, beats still counted', () => {
  const s = summarizeLatency({ ...base, envAgeMs: null, frameMs: null, doneMs: null });
  expect(s.reactionMs).toBeNull();
  expect(s.beatMs).toBe(10);
});

test('median', () => {
  expect(median([])).toBeNull();
  expect(median([5, 1, 3])).toBe(3);
  expect(median([4, 1, 3, 2])).toBe(2.5);
});

test('track latency reads stats in ms (measured), settings in seconds (nominal), ignores junk', () => {
  expect(trackInputLatency(null)).toBeNull();
  let resets = 0;
  const stats = { averageLatency: 10.4, latency: 12, resetLatency: () => resets++ };
  expect(trackInputLatency({ stats })).toEqual({ ms: 10.4, measured: true });
  expect(resets).toBe(1);
  expect(trackInputLatency({ stats: { latency: 20 } })).toEqual({ ms: 20, measured: true });
  expect(trackInputLatency({ stats: { latency: 0 }, getSettings: () => ({ latency: 0.01 }) })).toEqual({ ms: 10, measured: false });
  expect(trackInputLatency({ getSettings: () => ({ latency: 'x' }) })).toBeNull();
  expect(trackInputLatency({ stats: { latency: 5000 } })).toBeNull();
});
