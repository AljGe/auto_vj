/** WLED picker logic, run in Node by the Playwright runner: reading the bridge's replies and restoring the saved bar. */
import { expect, test } from '@playwright/test';
import { DEFAULT_WLED, loadWledChoice, parseWledReply, restoreRequest } from '../src/control/wled';
import type { WledStatus } from '../src/control/wled';

const status = (over: Partial<WledStatus> = {}): WledStatus => ({
  host: null, name: '', leds: 60, brightness: 1, gamma: 2.2, source: null, sending: false, scanning: false, error: '', ...over,
});

test('reads status and device replies and ignores show data and junk', () => {
  expect(parseWledReply(JSON.stringify({ t: 'beat', beatIndex: 3 }))).toBeNull();
  expect(parseWledReply('{"t":"wled-status"')).toBeNull();
  expect(parseWledReply('"wled-status"')).toBeNull();
  const s = parseWledReply(JSON.stringify({ t: 'wled-status', host: '192.168.1.7', name: 'Bar', leds: 9999, brightness: 2, gamma: 'x', source: 'evil', sending: true }));
  expect(s).toEqual({ t: 'wled-status', status: status({ host: '192.168.1.7', name: 'Bar', leds: 2048, brightness: 1, sending: true }) });
  const d = parseWledReply(JSON.stringify({ t: 'wled-devices', devices: [{ host: '10.0.0.2', name: 'A', leds: 30, rgbw: true }, { name: 'no host' }, 7] }));
  expect(d).toEqual({ t: 'wled-devices', devices: [{ host: '10.0.0.2', name: 'A', leds: 30, version: '', mac: '', rgbw: true }] });
});

test('restores the saved bar only when the bridge has none', () => {
  const saved = { host: 'bar.local', leds: 144, brightness: 0.5, gamma: 1 };
  expect(restoreRequest(status(), saved)).toEqual({ t: 'wled', op: 'set', ...saved });
  expect(restoreRequest(status({ host: '10.0.0.9', source: 'cli' }), saved)).toBeNull();
  expect(restoreRequest(status(), DEFAULT_WLED)).toBeNull();
});

test('repairs a stored choice', () => {
  expect(loadWledChoice(null)).toEqual(DEFAULT_WLED);
  expect(loadWledChoice({ host: ' 10.0.0.2 ', leds: 0, brightness: -1, gamma: 9 })).toEqual({ host: '10.0.0.2', leds: 1, brightness: 0, gamma: 3 });
});
