/** The LED bar card against a real bridge whose network lookups are faked: type an address, scan, pick, turn off. */
/// <reference path="../../bridge/src/osc.d.ts" />
import { expect, test } from '@playwright/test';
import { startBridge, type Bridge } from '../../bridge/src/server';

let bridge: Bridge;
const asked: string[] = [];

test.beforeAll(async () => {
  bridge = await startBridge({
    port: 0,
    staticDir: null,
    wledControl: {
      resolve: async () => [],
      probe: async (address) => {
        asked.push(address);
        return address.startsWith('192.168.1.') && address !== '192.168.1.9'
          ? { host: address, name: `Bar ${address.split('.')[3]}`, leds: 144, version: '0.15.0', mac: address, rgbw: false }
          : null;
      },
      scan: async () => [
        { host: '192.168.1.77', name: 'Bar 77', leds: 144, version: '0.15.0', mac: 'a', rgbw: false },
        { host: '192.168.1.78', name: 'Bar 78', leds: 30, version: '0.15.0', mac: 'b', rgbw: true },
      ],
    },
  });
});
test.afterAll(async () => bridge?.close());

test('picks, checks and remembers the WLED bar', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('section.wled-card');
  const statusLine = page.getByTestId('wled-status');
  await expect(statusLine).toContainText('Connect the bridge');

  const bridgeCard = page.locator('section.card', { has: page.getByRole('heading', { name: 'Bridge' }) });
  await bridgeCard.locator('input').fill(`ws://127.0.0.1:${bridge.port}/ws`);
  await bridgeCard.getByRole('button', { name: 'Connect' }).click();
  await expect(statusLine).toHaveText('No bar set.');

  const address = card.getByPlaceholder('192.168.1.50 or wled-bar.local');
  await address.fill('8.8.8.8');
  await card.getByRole('button', { name: 'Use' }).click();
  await expect(card.getByRole('alert')).toContainText('not on the local network');
  await address.fill('192.168.1.9');
  await address.press('Enter');
  await expect(card.getByRole('alert')).toContainText('no WLED answers at 192.168.1.9');

  await address.fill('192.168.1.50');
  await card.getByRole('button', { name: 'Use' }).click();
  await expect(statusLine).toContainText('Bar 50 at 192.168.1.50, 144 LEDs');
  await expect(card.getByRole('alert')).toHaveCount(0);

  await card.getByRole('button', { name: 'Scan network' }).click();
  await card.getByRole('button', { name: /Bar 78/ }).click();
  await expect(statusLine).toContainText('Bar 78 at 192.168.1.78, 144 LEDs');
  await card.locator('input[type=number]').fill('30');
  await card.locator('input[type=number]').press('Enter');
  await expect(statusLine).toContainText('30 LEDs');
  expect(asked).toEqual(['192.168.1.9', '192.168.1.50', '192.168.1.78']);

  // A fresh bridge session gets the saved bar back.
  await page.reload();
  await bridgeCard.getByRole('button', { name: 'Connect' }).click();
  await expect(statusLine).toContainText('Bar 78 at 192.168.1.78, 30 LEDs');

  await card.getByRole('button', { name: 'Off' }).click();
  await expect(statusLine).toHaveText('No bar set.');
});
