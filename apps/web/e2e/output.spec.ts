import { expect, test } from '@playwright/test';
import { changedRatio, decodePng, luminanceStats } from './png';

test('output window renders non-black, moving frames', async ({ page, context }) => {
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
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

  await expect
    .poll(() => output.evaluate(() => document.body.dataset.colors ?? ''), { timeout: 10_000, intervals: [250] })
    .not.toBe('');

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

test('the scene renders at the chosen or adapted scale, the output at its tier\'s size', async ({ page, context }) => {
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');
  const sceneScale = page.getByTestId('scene-scale');
  await expect(sceneScale).toBeVisible({ timeout: 30_000 });

  // Adaptive on (the default): software WebGL is slow, so give it time to settle.
  await output.waitForTimeout(6000);
  const adapted = (await sceneScale.textContent()) ?? '';
  test.info().annotations.push({ type: 'adapted scene scale', description: adapted });
  console.log(`adapted scene scale: ${adapted}`);

  const canvas = () =>
    output.evaluate(() => {
      const c = document.getElementById('show') as HTMLCanvasElement;
      // Software rendering composites at most 640x360; every other tier at native size.
      const cap = document.body.dataset.gpuTier === 'software' ? Math.sqrt((640 * 360) / (innerWidth * innerHeight)) : Infinity;
      const dpr = Math.min(window.devicePixelRatio || 1, cap);
      return { w: c.width, h: c.height, native: Math.round(window.innerWidth * dpr) };
    });
  const size = await canvas();
  expect(Math.abs(size.w - size.native)).toBeLessThanOrEqual(1);

  await page.getByLabel('Adaptive resolution').uncheck();
  await page.getByRole('button').filter({ hasText: /^0\.5$/ }).click();
  await expect(sceneScale).toHaveText('0.50', { timeout: 5000 });
  expect((await canvas()).w).toBe(size.w);
  await output.waitForTimeout(500);
  const half = luminanceStats(decodePng(await output.screenshot({ path: 'e2e-artifacts/output-scale-0.5.png' })));
  expect(half.mean).toBeGreaterThan(10);
  expect(half.std).toBeGreaterThan(5);

  await page.getByRole('button').filter({ hasText: /^1$/ }).click();
  await expect(sceneScale).toHaveText('1.00', { timeout: 5000 });
  // Right after the change: the resampled history, not a cleared (black) frame.
  const full = luminanceStats(decodePng(await output.screenshot({ path: 'e2e-artifacts/output-scale-1.png' })));
  expect(full.mean).toBeGreaterThan(10);
  expect(full.std).toBeGreaterThan(5);
});

test('a bfcache pagehide leaves the output renderer alive', async ({ page, context }) => {
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  const errors: string[] = [];
  output.on('pageerror', (err) => errors.push(err.message));
  await output.waitForLoadState('domcontentloaded');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 20_000, intervals: [250] })
    .toBe('connected');
  await output.waitForTimeout(2000);

  // A page entering the back/forward cache must keep its renderer.
  await output.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  const first = await output.screenshot();
  await output.waitForTimeout(500);
  const second = await output.screenshot();
  expect(changedRatio(decodePng(first), decodePng(second))).toBeGreaterThan(0.01);
  expect(errors).toEqual([]);
});
