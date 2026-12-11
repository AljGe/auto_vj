/** 3D Gaussian Splat (.spz) Inner Landscape scenes: load, render non-black HDR frames and move in 6-DoF. */
import { expect, test } from '@playwright/test';
import { changedRatio, decodePng, luminanceStats } from './png';

const SCENES = [
  'forest-moon-3d',
  'rainbow-stag-3d',
  'barren-3d',
  'megalodon-3d',
  'fallen-rex-3d',
  'suburb-portal-3d',
  'ridge-omen-3d',
  'lake-portal-3d',
  'meadow-veil-3d',
  'ashen-grove-3d',
  'road-apparition-3d',
] as const;

test('3D Gaussian Splat scenes load, render non-black frames and animate in 6-DoF', async ({ page, context }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('404 (Not Found)')) errors.push(`control: ${m.text()}`);
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  // Pin Inner Landscape, hold scenes manually, and turn off control previews for clean software-WebGL captures.
  await page.getByLabel('Previews').uncheck();
  await page.locator('button[data-style="inner-landscape"]').click();
  await page.getByRole('button', { name: /Auto director/ }).click();

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  output.on('console', (m) => {
    if (m.type() === 'error') errors.push(`output: ${m.text()}`);
  });
  await output.setViewportSize({ width: 960, height: 540 });
  await output.waitForLoadState('domcontentloaded');

  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] })
    .toBe('connected');

  for (const id of SCENES) {
    const tile = page.locator(`.tile[data-scene="${id}"]`);
    await expect(tile).toHaveCount(1);
    await tile.locator('.thumb').click();

    // Wait for async .spz fetch + gzip decode + GPU upload + first rendered frame
    // (threshold above brief sting flashes on black).
    await expect
      .poll(
        async () => {
          const stats = luminanceStats(decodePng(await output.screenshot()));
          return stats.mean > 14 && stats.std > 20;
        },
        { timeout: 45_000, intervals: [500] },
      )
      .toBe(true);

    const shot1 = await output.screenshot({ path: `e2e-artifacts/splat-${id}-1.png` });
    const s1 = luminanceStats(decodePng(shot1));

    await output.waitForTimeout(1600);
    const shot2 = await output.screenshot({ path: `e2e-artifacts/splat-${id}-2.png` });
    const imgA = decodePng(shot1);
    const imgB = decodePng(shot2);
    const s2 = luminanceStats(imgB);
    const delta = changedRatio(imgA, imgB);

    console.log(`${id}: mean=${s1.mean.toFixed(1)}->${s2.mean.toFixed(1)}, std=${s1.std.toFixed(1)}->${s2.std.toFixed(1)}, changed=${(delta * 100).toFixed(1)}%`);
    expect(s1.mean).toBeGreaterThan(4);
    expect(s1.std).toBeGreaterThan(8);
    expect(delta).toBeGreaterThan(0.01);
  }

  expect(errors).toEqual([]);
});
