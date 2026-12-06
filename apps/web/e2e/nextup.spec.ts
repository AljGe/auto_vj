import { expect, test } from '@playwright/test';

test('the HUD counts down to the next phrase and to a predicted drop', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  const nextup = page.getByTestId('nextup');
  await expect(nextup).toHaveAttribute('data-kind', 'phrase', { timeout: 15_000 });
  const bars = async () => Number((await page.getByTestId('nextup-bars').innerText()).split(' ')[0]);
  const first = await bars();
  expect(first).toBeGreaterThanOrEqual(1);
  expect(first).toBeLessThanOrEqual(16);
  // it counts down: within three bars the figure has fallen (or wrapped to a new phrase)
  await expect.poll(bars, { timeout: 8_000, intervals: [250] }).not.toBe(first);
  await page.screenshot({ path: 'e2e-artifacts/nextup-1-phrase.png' });

  // the demo predicts its drop one bar ahead (bar 23 of the loop)
  await expect(nextup).toHaveAttribute('data-kind', 'drop', { timeout: 60_000 });
  const beats = Number(await page.getByTestId('nextup-beats').innerText());
  expect(beats).toBeGreaterThanOrEqual(1);
  expect(beats).toBeLessThanOrEqual(4);
  await page.screenshot({ path: 'e2e-artifacts/nextup-2-drop.png' });
  await expect.poll(() => page.evaluate(() => document.body.dataset.state), { timeout: 10_000 }).toBe('DROP');
  await expect(nextup).toHaveAttribute('data-kind', 'phrase', { timeout: 5_000 });
});
