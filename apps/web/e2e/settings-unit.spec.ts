/** Settings persistence, run in Node by the Playwright runner: the v1 fallback behind a corrupt v2 blob. */
import { expect, test } from '@playwright/test';
import { loadPersisted, parsePersisted } from '../src/control/settings';

const KEY = 'autovj.settings.v2';
const KEY_V1 = 'autovj.settings.v1';

function withStorage(entries: Record<string, string>): void {
  const store = new Map(Object.entries(entries));
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
}

test('falls back to the v1 settings when the v2 blob is corrupt', () => {
  withStorage({
    [KEY]: '{"v":2,"settings":',
    [KEY_V1]: JSON.stringify({ settings: { intensity: 0.25 }, bridgeUrl: 'ws://10.0.0.2:8787/ws' }),
  });
  const loaded = loadPersisted();
  expect(loaded.settings.intensity).toBe(0.25);
  expect(loaded.bridgeUrl).toBe('ws://10.0.0.2:8787/ws');
});

test('prefers a readable v2 blob over v1', () => {
  withStorage({
    [KEY]: JSON.stringify({ v: 2, settings: { intensity: 0.75 } }),
    [KEY_V1]: JSON.stringify({ settings: { intensity: 0.25 } }),
  });
  expect(loadPersisted().settings.intensity).toBe(0.75);
});

test('returns the defaults when neither blob parses', () => {
  withStorage({ [KEY]: 'nope', [KEY_V1]: '[' });
  const loaded = loadPersisted();
  expect(loaded.settings.intensity).toBe(0.8);
  expect(loaded.bridgeUrl).toBe('ws://127.0.0.1:8787/ws');
});

test('previews default on, keep a saved off, and drop a value of the wrong type', () => {
  withStorage({});
  expect(loadPersisted().settings.previews).toBe(true);
  withStorage({ [KEY]: JSON.stringify({ v: 2, settings: { previews: false } }) });
  expect(loadPersisted().settings.previews).toBe(false);
  withStorage({ [KEY]: JSON.stringify({ v: 2, settings: { previews: 'no' } }) });
  expect(loadPersisted().settings.previews).toBe(true);
});

test('an exported file parses like the saved blob, and only a settings file does', () => {
  const file = parsePersisted({ v: 2, settings: { intensity: 0.3 }, bridgeUrl: 'ws://10.0.0.5:8787/ws' });
  expect(file?.settings.intensity).toBe(0.3);
  expect(file?.bridgeUrl).toBe('ws://10.0.0.5:8787/ws');
  // A v1 blob still parses, with defaults for the fields it lacks.
  expect(parsePersisted({ settings: { intensity: 0.25 } })!.settings.intensity).toBe(0.25);
  expect(parsePersisted('nope')).toBeNull();
  expect(parsePersisted(null)).toBeNull();
});
