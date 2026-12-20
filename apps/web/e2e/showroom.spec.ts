/** Dog Showroom: Velocity Zoom / Speed-Ramp Orbit scene compiles, loads its orbit loop, and renders cleanly in WebGL2. */
import { expect, test } from '@playwright/test';
import { normalizeVideoManifest } from '../src/control/showroomVideos';
import { decodePng, luminanceStats } from './png';

const SHOTS = ['orbit-dog', 'orbit-cow', 'orbit-trex'] as const;

test('normalizeVideoManifest handles empty, string, and bounce/object entries', () => {
  expect(normalizeVideoManifest({})).toEqual({});
  expect(normalizeVideoManifest({ 'orbit-dog': 'showroom/orbit-dog.mp4', bad: '' })).toEqual({
    'orbit-dog': [{ url: 'showroom/orbit-dog.mp4' }],
  });
  expect(
    normalizeVideoManifest({
      'orbit-dog': [{ url: 'showroom/orbit-dog.mp4', loopMode: 'bounce', slowRate: 0.2, burstRate: 2.2 }],
    }),
  ).toEqual({
    'orbit-dog': [{ url: 'showroom/orbit-dog.mp4', loopMode: 'bounce', slowRate: 0.2, burstRate: 2.2 }],
  });
});

test('dog showroom velocity orbit scene compiles and renders cleanly without HUD in the output window', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000 }).toBe('demo');

  const manifestRes = await page.request.get('/showroom/videos.json');
  expect(manifestRes.ok()).toBe(true);
  const manifest = await manifestRes.json();
  for (const id of SHOTS) expect(manifest[id]).toBeTruthy();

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

  for (const id of ['orbit-cow', 'orbit-trex'] as const) {
    await page.locator(`.tile[data-scene="${id}"] .thumb`).click();
    await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', id, { timeout: 5000 });
    await output.waitForTimeout(2500);
    const shot = await output.screenshot({ path: `e2e-artifacts/showroom-${id}.png` });
    const stats = luminanceStats(decodePng(shot));
    expect(stats.mean, `${id} rendered black`).toBeGreaterThan(8);
    expect(stats.std, `${id} rendered flat`).toBeGreaterThan(6);
    const hasWarn = await page.locator(`.tile[data-scene="${id}"] .badge.warn`).count();
    expect(hasWarn, `${id} failed shader compile`).toBe(0);
  }

  await page.locator('.tile[data-scene="orbit-dog"] .thumb').click();
  await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', 'orbit-dog', { timeout: 5000 });
  await output.waitForTimeout(2500);
  const shotA = await output.screenshot({ path: 'e2e-artifacts/showroom-orbit-dog.png' });
  const statsA = luminanceStats(decodePng(shotA));
  expect(statsA.mean, 'orbit-dog rendered black').toBeGreaterThan(8);
  expect(statsA.std, 'orbit-dog rendered flat').toBeGreaterThan(6);
  const hasWarn = await page.locator('.tile[data-scene="orbit-dog"] .badge.warn').count();
  expect(hasWarn, 'orbit-dog failed shader compile').toBe(0);

  // Exercise maximum Velocity + Zoom + Roll + Rewind sliders and capture a second motion frame.
  await page.evaluate(() => {
    window.autovj!.setSceneParam('orbit-dog', 0, 1);
    window.autovj!.setSceneParam('orbit-dog', 1, 1);
    window.autovj!.setSceneParam('orbit-dog', 2, 1);
    window.autovj!.setSceneParam('orbit-dog', 3, 1);
  });
  await output.waitForTimeout(1600);
  const shotB = await output.screenshot({ path: 'e2e-artifacts/showroom-orbit-dog-velocity.png' });
  const statsB = luminanceStats(decodePng(shotB));
  expect(statsB.mean, 'orbit-dog velocity rendered black').toBeGreaterThan(8);
  expect(statsB.std, 'orbit-dog velocity rendered flat').toBeGreaterThan(6);
  expect(errors).toEqual([]);
});
