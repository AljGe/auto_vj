/** Scene browser: thumbnails render, the hovered one runs live, a click cuts to it; the preview stays in view. */
import { expect, test, type Locator } from '@playwright/test';

const brightness = (canvas: Locator) =>
  canvas.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    return sum / (d.length / 4);
  });

const signature = (canvas: Locator) =>
  canvas.evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  });

test('scene thumbnails render, run live on hover and cut on click', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000 }).toBe('demo');

  const tiles = page.locator('.tile:not(.off)');
  expect(await tiles.count()).toBeGreaterThan(10);
  // Every enabled still is drawn once its assets load; the 3D splat scenes fetch
  // ~15 MB each, so the whole set takes longer than the shader-only scenes.
  await expect
    .poll(
      async () => {
        const canvases = await tiles.locator('canvas').all();
        const values = await Promise.all(canvases.map(brightness));
        return values.filter((v) => v > 3).length;
      },
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe(await tiles.count());

  await page.getByRole('button', { name: /Auto director/ }).click();
  const target = tiles.nth(5);
  const id = await target.getAttribute('data-scene');
  const canvas = target.locator('canvas');
  await target.locator('.thumb').hover();
  const before = await signature(canvas);
  await page.waitForTimeout(400);
  expect(await signature(canvas)).not.toBe(before);

  await target.locator('.thumb').click();
  await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', id!, { timeout: 5000 });
  await expect(page.locator('.preview-label')).toContainText((await target.locator('strong').innerText()).trim());

  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
  const box = await page.locator('.preview').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(900);
});

test('previews off stops the live preview and hover, and come back on', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo=1');
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000 }).toBe('demo');
  const tile = page.locator('.tile:not(.off)').nth(3);
  const canvas = tile.locator('canvas');

  await page.getByLabel('Previews').uncheck();
  await expect(page.getByTestId('preview-off')).toBeVisible();
  await tile.locator('.thumb').hover();
  const frozen = await signature(canvas);
  await page.waitForTimeout(400);
  expect(await signature(canvas)).toBe(frozen);

  await page.mouse.move(0, 0);
  await page.getByLabel('Previews').check();
  await expect(page.getByTestId('preview-off')).toHaveCount(0);
  await tile.locator('.thumb').hover();
  await expect.poll(async () => (await signature(canvas)) !== frozen, { timeout: 15_000 }).toBe(true);
});

test('a shader that does not compile is refused', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const tiles = page.locator('.tile');
  const before = await tiles.count();

  await page.getByRole('button', { name: 'Import shader' }).click();
  await page.getByLabel('Shader source').fill('void mainImage(out vec4 c, in vec2 p) { c = ; }');
  await page.getByRole('button', { name: 'Compile check' }).click();
  await expect(page.getByText(/Compile error/)).toBeVisible();

  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByText(/Compile error/)).toBeVisible();
  expect(await tiles.count()).toBe(before);
});
