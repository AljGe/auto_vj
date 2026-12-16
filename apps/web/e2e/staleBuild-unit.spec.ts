/** Stale-build recovery, run in Node by the Playwright runner: which worker errors count and how often a page may reload. */
import { expect, test } from '@playwright/test';
import { isStaleBuildError, reloadForStaleBuild, STALE_RELOAD_MS } from '../src/shared/staleBuild';

test('recognises what a browser says when a script of this build is gone', () => {
  expect(isStaleBuildError('Failed to fetch dynamically imported module: /x/y.js')).toBe(true);
  expect(isStaleBuildError('Importing a module script failed.')).toBe(true);
  expect(isStaleBuildError('GET /assets/a.js 404 (Not Found)')).toBe(true);
  expect(isStaleBuildError('WebGL: could not allocate a render target')).toBe(false);
  expect(isStaleBuildError('')).toBe(false);
});

test('reloads for a stale build once per interval', () => {
  const now = 1_000_000;
  let reloads = 0;
  const reload = (): void => void reloads++;
  const entries = new Map<string, string>();
  const storage = {
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => void entries.set(k, v),
  };
  expect(reloadForStaleBuild(storage, now, reload)).toBe(true);
  expect(reloads).toBe(1);
  expect(reloadForStaleBuild(storage, now + 1000, reload)).toBe(false);
  expect(reloads).toBe(1);
  expect(reloadForStaleBuild(storage, now + STALE_RELOAD_MS + 1, reload)).toBe(true);
  expect(reloads).toBe(2);
});

test('never reloads when the storage cannot be read', () => {
  let reloads = 0;
  const storage = {
    getItem: (): string => {
      throw new Error('denied');
    },
    setItem: (): void => void reloads++,
  };
  expect(reloadForStaleBuild(storage, 1000, () => void reloads++)).toBe(false);
  expect(reloads).toBe(0);
});
