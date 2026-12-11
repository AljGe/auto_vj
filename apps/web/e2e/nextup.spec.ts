import { expect, test } from '@playwright/test';

test('the HUD counts down to the next phrase and to a predicted drop', async ({ page }) => {
  test.setTimeout(180_000);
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

  // The phrase countdown uses the singular at one beat left.
  await expect
    .poll(async () => (await page.getByTestId('nextup-beats').innerText()).trim(), {
      timeout: 45_000,
      intervals: [50],
    })
    .toBe('1 beat');

  // The director's forecast reaches 50 % a few bars into the demo's build (bar 24
  // drop): the countdown starts several bars ahead, with the confidence beside it,
  // and runs down to the drop's last bar.
  await expect(nextup).toHaveAttribute('data-kind', 'drop', { timeout: 60_000 });
  const beats = async () => Number(await page.getByTestId('nextup-beats').innerText());
  const start = await beats();
  expect(start).toBeGreaterThan(4);
  expect(start).toBeLessThanOrEqual(32);
  await expect(page.getByTestId('nextup-conf')).toHaveText(/^\d+%$/);
  await expect.poll(beats, { timeout: 20_000, intervals: [100] }).toBeLessThanOrEqual(4);
  await page.screenshot({ path: 'e2e-artifacts/nextup-2-drop.png' });
  await expect.poll(() => page.evaluate(() => document.body.dataset.state), { timeout: 10_000 }).toBe('DROP');
  await expect(nextup).toHaveAttribute('data-kind', 'phrase', { timeout: 5_000 });
});
