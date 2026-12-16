/** Bridge reachability, run in Node by the Playwright runner: when a page cannot reach a bridge at all. */
import { expect, test } from '@playwright/test';
import { bridgeBlockReason, localNetworkDenied } from '../src/shared/bridgeAccess';

test('only Safari on an HTTPS page is kept from a ws:// or http:// bridge', () => {
  const loopback = 'ws://127.0.0.1:8787/ws?token=x';
  expect(bridgeBlockReason(loopback, { kind: 'safari', secure: true })).toContain('Safari');
  expect(bridgeBlockReason('wss://host/ws', { kind: 'safari', secure: true })).toBeNull();
  expect(bridgeBlockReason(loopback, { kind: 'chromium', secure: true })).toBeNull();
  expect(bridgeBlockReason(loopback, { kind: 'safari', secure: false })).toBeNull();
  expect(bridgeBlockReason('not a url', { kind: 'safari', secure: true })).toBeNull();
});

/** What `localNetworkDenied` says on a page at `pageHost`, where `query` answers the permission read. */
async function deniedOn(pageHost: string, permissions?: { query(): Promise<{ state: string }> }): Promise<boolean> {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: { location: { hostname: pageHost } }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { permissions }, configurable: true });
  try {
    return await localNetworkDenied();
  } finally {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else delete (globalThis as { window?: unknown }).window;
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
}

test('a denied local-network permission only holds a page that is not on loopback', async () => {
  const denied = { query: async () => ({ state: 'denied' }) };
  // The bridge's own copy of the app needs no permission to reach the bridge.
  expect(await deniedOn('localhost', denied)).toBe(false);
  expect(await deniedOn('127.0.0.1', denied)).toBe(false);
  expect(await deniedOn('user.github.io', denied)).toBe(true);
  // Asked, not yet answered: the connection is tried and the browser puts its prompt up.
  expect(await deniedOn('user.github.io', { query: async () => ({ state: 'prompt' }) })).toBe(false);
  // A browser without a permission of that name, or without the Permissions API.
  expect(
    await deniedOn('user.github.io', {
      query: async () => {
        throw new TypeError('Unknown permission name');
      },
    }),
  ).toBe(false);
  expect(await deniedOn('user.github.io')).toBe(false);
});
