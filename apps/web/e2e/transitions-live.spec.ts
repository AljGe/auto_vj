/** A transition fired from the HUD runs on air in the output window, then the next scene stands alone. */
import { expect, test } from '@playwright/test';

test('firing a transition from the HUD plays it in the output window', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] }).toBe('demo');

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await expect.poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] }).toBe('connected');
  await page.getByRole('button', { name: /Auto director/ }).click();
  await output.waitForTimeout(2500);

  const card = page.locator('.card.transitions');
  await card.locator('button.chip', { hasText: /^2 bars$/ }).click();
  await card.locator('[data-fx="cube"] .fx-fire').click();
  await expect(page.getByTestId('fx-now')).toContainText('Cube', { timeout: 3000 });
  await output.waitForTimeout(1200);
  await output.screenshot({ path: 'e2e-artifacts/transition-live-cube.png' });
  await page.screenshot({ path: 'e2e-artifacts/transition-live-hud.png' });

  // Two bars at the demo tempo is under 5 s; afterwards nothing is on air.
  await expect(page.getByTestId('fx-now')).not.toContainText('On air', { timeout: 8000 });

  await card.locator('button.chip', { hasText: /^1 beat$/ }).click();
  await card.locator('[data-fx="crinkle"] input').uncheck();
  await expect(card.locator('[data-fx="crinkle"]')).toHaveClass(/off/);
  // Settings are written on a short debounce.
  await expect
    .poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem('autovj.settings.v2'))) ?? '{}').settings?.transitionsOff ?? [])
    .toContain('crinkle');
});
