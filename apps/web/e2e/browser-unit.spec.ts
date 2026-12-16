/** Browser and Mac facts, run in Node by the Playwright runner: what a user-agent string decides. */
import { expect, test } from '@playwright/test';
import { browserKind, hasWasmSimd, isMacUserAgent, noAudioTrackMessage, systemAudioHint } from '../src/shared/browser';

const SAFARI_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const EDGE_WIN =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0';
const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15) Gecko/20100101 Firefox/154.0';

test('the user-agent string names the browser and the platform', () => {
  expect(browserKind(CHROME_MAC)).toBe('chromium');
  expect(browserKind(EDGE_WIN)).toBe('chromium');
  expect(browserKind(SAFARI_MAC)).toBe('safari');
  expect(browserKind(FIREFOX_MAC)).toBe('firefox');
  expect(browserKind('')).toBe('other');
  expect(isMacUserAgent(SAFARI_MAC)).toBe(true);
  expect(isMacUserAgent(EDGE_WIN)).toBe(false);
});

test('the SIMD probe is a wasm module that needs v128', () => {
  expect(hasWasmSimd()).toBe(true);
  expect(hasWasmSimd({ validate: () => false })).toBe(false);
  expect(
    hasWasmSimd({
      validate: () => {
        throw new Error('no WebAssembly');
      },
    }),
  ).toBe(false);
});

test('the system audio texts name what works on a Mac and elsewhere', () => {
  expect(systemAudioHint(true)).toContain('Chrome 141');
  expect(systemAudioHint(true)).toContain('Safari and Firefox cannot');
  expect(systemAudioHint(false)).toContain('(Windows only)');
  expect(noAudioTrackMessage(true)).toContain('macOS 14.2');
  expect(noAudioTrackMessage(false)).toContain('(Windows only)');
});
