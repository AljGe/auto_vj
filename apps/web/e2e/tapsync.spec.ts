/** Tap sync in the Sync wizard: taps on the click grid, a projector step 60 ms later, and the offset it applies. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

type GridWindow = { __grid: number[] };

/**
 * Press T `lagMs` after each beat of the click grid, as last posted on the
 * output channel, until the tap step moves on. Following the posted grid keeps
 * the headless audio clock's drift out of the measurement.
 */
async function tapUntilNext(page: Page, lagMs: number): Promise<number> {
  return page.evaluate(async (lagMs) => {
    const grid = (window as unknown as GridWindow).__grid;
    const start = document.body.dataset.tapPhase;
    let sent = 0;
    while (document.body.dataset.tapPhase === start && sent < 60) {
      const g = grid[grid.length - 1];
      const target = g + Math.ceil((performance.now() + 30 - g - lagMs) / 500) * 500 + lagMs;
      const wait = target - performance.now() - 3;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      while (performance.now() < target) {
        /* spin the last few ms so the event's timeStamp lands on target */
      }
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
      sent++;
      await new Promise((r) => setTimeout(r, 200));
    }
    return sent;
  }, lagMs);
}

test('tap sync measures a 60 ms later projector step and applies it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const card = page.getByTestId('sync-card');
  await card.scrollIntoViewIfNeeded();

  await page.getByTestId('sync-guided-toggle').click();
  await page.getByRole('button', { name: 'Next: Tap sync' }).click();
  await page.evaluate(() => {
    const w = window as unknown as GridWindow;
    w.__grid = [];
    new BroadcastChannel('autovj').onmessage = (e) => {
      if (e.data?.t === 'grid') w.__grid.push(e.data.beatWall * 1000);
    };
  });
  await page.getByTestId('tapsync-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-tap-phase', 'audio');
  await expect(page.getByTestId('tapsync-pad')).toBeVisible();

  // Headless audio output takes a few seconds before its beat times stop wandering.
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const g = (window as unknown as GridWindow).__grid.slice(-5);
          if (g.length < 5) return Infinity;
          const phase = g.map((x) => ((x - g[0]) % 500 + 750) % 500 - 250);
          return Math.max(...phase) - Math.min(...phase);
        }),
      { timeout: 45_000 },
    )
    .toBeLessThan(10);

  const audioTaps = await tapUntilNext(page, 0);
  expect(audioTaps).toBeLessThan(60);
  await expect(page.locator('body')).toHaveAttribute('data-tap-phase', 'projector');
  await card.screenshot({ path: 'e2e-artifacts/tapsync-projector.png' });

  const projectorTaps = await tapUntilNext(page, 60);
  expect(projectorTaps).toBeLessThan(60);
  await expect(page.locator('body')).toHaveAttribute('data-tap-phase', 'result');

  const result = page.getByTestId('tapsync-result');
  await expect(result).toBeVisible();
  await card.screenshot({ path: 'e2e-artifacts/tapsync-result.png' });
  const visual = Number((await page.getByTestId('tapsync-visual').textContent())?.replace(' ms', ''));
  expect(Math.abs(visual - -60)).toBeLessThanOrEqual(15);

  await page.getByTestId('tapsync-apply').click();
  await expect(page.getByTestId('tapsync-apply')).toHaveText('Applied');
  await expect
    .poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem('autovj.settings.v2'))) ?? '{}').settings?.visualOffsetMs)
    .toBe(visual);

  // Leaving the step ends the session and stops the click.
  await page.getByRole('tab', { name: '3. Projector' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-tap-phase', '');
  await expect(page.getByTestId('sync-visual-value')).toHaveText(`${visual} ms`);
});
