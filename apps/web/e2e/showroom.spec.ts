/** Dog Showroom: all five shots compile, load their studio photography and HUD, and render cleanly in WebGL2. */
import { expect, test } from '@playwright/test';
import { normalizeVideoManifest } from '../src/control/showroomVideos';
import { decodePng, luminanceStats } from './png';

const SHOTS = ['dog-reveal', 'dog-stance', 'dog-headlights', 'dog-cold-start', 'dog-profile'] as const;

test('normalizeVideoManifest handles empty, string, and object entries', () => {
  expect(normalizeVideoManifest({})).toEqual({});
  expect(normalizeVideoManifest({ 'dog-reveal': 'showroom/dog-reveal.mp4', bad: '' })).toEqual({
    'dog-reveal': [{ url: 'showroom/dog-reveal.mp4' }],
  });
  expect(normalizeVideoManifest({ 'dog-stance': [{ url: 'showroom/dog-stance.mp4', slowRate: 0.4, burstRate: 1.8 }] })).toEqual({
    'dog-stance': [{ url: 'showroom/dog-stance.mp4', slowRate: 0.4, burstRate: 1.8 }],
  });
});

test('all five dog showroom scenes compile and render with HUD in the output window', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000 }).toBe('demo');

  const manifestRes = await page.request.get('/showroom/videos.json');
  expect(manifestRes.ok()).toBe(true);

  // Filter by Dog Showroom chip in the Scenes browser.
  await page.locator('.card.scenes-card .chips.filter button', { hasText: 'Dog Showroom' }).click();
  for (const id of SHOTS) {
    await expect(page.locator(`.tile[data-scene="${id}"]`)).toBeVisible();
  }

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  output.on('pageerror', (e) => errors.push(String(e)));
  await expect.poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000 }).toBe('connected');
  await page.getByRole('button', { name: /Auto director/ }).click();

  for (const id of SHOTS) {
    await page.locator(`.tile[data-scene="${id}"] .thumb`).click();
    await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', id, { timeout: 5000 });
    await output.waitForTimeout(1200);
    const shot = await output.screenshot({ path: `e2e-artifacts/showroom-${id}.png` });
    const stats = luminanceStats(decodePng(shot));
    expect(stats.mean, `${id} rendered black`).toBeGreaterThan(4);
    expect(stats.std, `${id} rendered flat`).toBeGreaterThan(3);
    const hasWarn = await page.locator(`.tile[data-scene="${id}"] .badge.warn`).count();
    expect(hasWarn, `${id} failed shader compile`).toBe(0);
  }

  // Exercise beat-ramped reverse play on the 16s dog-reveal hero loop.
  await page.locator('.tile[data-scene="dog-reveal"] .thumb').click();
  await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', 'dog-reveal', { timeout: 5000 });
  await output.waitForTimeout(800);
  await page.evaluate(() => window.autovj!.setSceneParam('dog-reveal', 2, 1));
  await output.waitForTimeout(900);
  const reverse = await output.screenshot({ path: 'e2e-artifacts/showroom-dog-reveal-reverse.png' });
  const reverseStats = luminanceStats(decodePng(reverse));
  expect(reverseStats.mean, 'dog-reveal reverse rendered black').toBeGreaterThan(4);
  expect(reverseStats.std, 'dog-reveal reverse rendered flat').toBeGreaterThan(3);
  expect(errors).toEqual([]);
});
