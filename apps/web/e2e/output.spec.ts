import { expect, test } from '@playwright/test';
import { changedRatio, decodePng, luminanceStats } from './png';

test('output window renders non-black, moving frames', async ({ page, context }) => {
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');

  await expect
    .poll(
      () => output.evaluate(() => document.getElementById('idle')?.classList.contains('visible') ?? true),
      { timeout: 30_000, intervals: [250] },
    )
    .toBe(false);
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 20_000, intervals: [250] })
    .toBe('connected');

  // the renderer only paints on rAF, so let it settle for a beat
  await output.waitForTimeout(2000);

  const first = await output.screenshot({ path: 'e2e-artifacts/output-1.png' });
  const image1 = decodePng(first);
  const stats = luminanceStats(image1);
  expect(stats.mean).toBeGreaterThan(10);
  expect(stats.std).toBeGreaterThan(5);

  await output.waitForTimeout(1000);
  const second = await output.screenshot({ path: 'e2e-artifacts/output-2.png' });
  const image2 = decodePng(second);
  expect(changedRatio(image1, image2)).toBeGreaterThan(0.02);
});
