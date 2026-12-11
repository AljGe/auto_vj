/**
 * Soundcheck catch-up maths, run in Node by the Playwright runner (no browser):
 * the root vitest config does not include apps/web.
 */
import { expect, test } from '@playwright/test';
import { catchUp } from '../src/control/soundcheck';

test('catchUp skips the beats a stalled pump missed', () => {
  expect(catchUp(0, 10, 0.5)).toEqual({ next: 10, skipped: 20 });
});

test('catchUp leaves a beat inside the lookahead alone', () => {
  expect(catchUp(9.8, 10, 0.5)).toEqual({ next: 9.8, skipped: 0 });
});
