/** Rex Extinction 4-act 3D T-Rex set: WebGL2 compilation, 4th-wall letterbox verification, HUD cue deck, and visual captures. */
import { expect, test } from '@playwright/test';
import { decodePng } from './png';

function regionMeanLuma(pngBuf: Buffer, y0Frac: number, y1Frac: number, x0Frac = 0.1, x1Frac = 0.9): number {
  const { width, height, data } = decodePng(pngBuf);
  const y0 = Math.max(0, Math.floor(height * y0Frac));
  const y1 = Math.min(height, Math.floor(height * y1Frac));
  const x0 = Math.max(0, Math.floor(width * x0Frac));
  const x1 = Math.min(width, Math.floor(width * x1Frac));
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

test('Rex Extinction 4-act showpiece compiles cleanly, breaks the 4th wall, and exits cleanly', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  // Keep previews off so software WebGL dedicates all frames to the output window.
  await page.getByLabel('Previews').uncheck();

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');
  await output.setViewportSize({ width: 960, height: 540 });

  await expect
    .poll(
      () => output.evaluate(() => document.getElementById('idle')?.classList.contains('visible') ?? true),
      { timeout: 45_000, intervals: [250] },
    )
    .toBe(false);
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] })
    .toBe('connected');

  // Lock full render scale for sharp screenshots and predictable pixel bounds.
  await page.getByLabel('Adaptive resolution').uncheck();
  await page.getByRole('button').filter({ hasText: /^1$/ }).click();

  // Launch Act I (Virtual Meadow) via HUD Rex Deck.
  const launch = page.getByTestId('rex-launch');
  await launch.click();
  await expect(page.getByTestId('rex-act-0')).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
  await expect(page.getByTestId('style-now')).toContainText('Rex Extinction', { timeout: 10_000 });
  // Turn off auto-advance so our e2e test steps each act deterministically.
  await page.getByTestId('rex-auto').click();
  await expect(page.getByTestId('rex-auto')).toHaveAttribute('aria-pressed', 'false');

  // Capture HUD Show card with active Rex Deck.
  await page.getByTestId('rex-deck').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e-artifacts/rex-hud.png' });

  // Wait for rex-head.png volume to load and Act I to settle.
  await output.waitForTimeout(2500);
  const act1Buf = await output.screenshot({ path: 'e2e-artifacts/rex-1-meadow.png' });
  const act1Screen = regionMeanLuma(act1Buf, 0.12, 0.56);
  const act1Void = regionMeanLuma(act1Buf, 0.72, 0.96);
  const fps1 = await page.getByTestId('output-fps').innerText();
  console.log(`Act I luma: screen=${act1Screen.toFixed(1)}, void=${act1Void.toFixed(2)}, fps=${fps1}`);
  expect(act1Screen).toBeGreaterThan(20);
  expect(act1Void).toBeLessThan(3);

  // Step -> Act II (4th-Wall Breakout: big rocking T-Rex + pressurized metaball torrent, no floor).
  await launch.click();
  await expect(page.getByTestId('rex-act-1')).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
  await output.waitForTimeout(1400);
  const act2Buf = await output.screenshot({ path: 'e2e-artifacts/rex-2-breakout.png' });
  await output.waitForTimeout(240);
  await output.screenshot({ path: 'e2e-artifacts/rex-2b-breakout-rock.png' });
  const act2Void = regionMeanLuma(act2Buf, 0.65, 0.96, 0.20, 0.80);
  const fps2 = await page.getByTestId('output-fps').innerText();
  console.log(`Act II luma: breakout-void=${act2Void.toFixed(1)}, fps=${fps2}`);
  expect(act2Void).toBeGreaterThan(6);

  // Step -> Act III (Apex Chomp: true 3D envelopment -> physical jaw crush -> feral roar).
  await launch.click();
  await expect(page.getByTestId('rex-act-2')).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
  await output.waitForTimeout(1850);
  await output.screenshot({ path: 'e2e-artifacts/rex-3a-apex-approach.png' });
  await output.waitForTimeout(820);
  await output.screenshot({ path: 'e2e-artifacts/rex-3b-apex-chomp.png' });
  await output.waitForTimeout(1650);
  const act3Buf = await output.screenshot({ path: 'e2e-artifacts/rex-3c-apex-roar.png' });
  const act3Luma = regionMeanLuma(act3Buf, 0.15, 0.85);
  const fps3 = await page.getByTestId('output-fps').innerText();
  console.log(`Act III luma: full=${act3Luma.toFixed(1)}, fps=${fps3}`);
  expect(act3Luma).toBeGreaterThan(10);

  // Step -> Act IV (Extinction Comet approach -> impact -> aftermath).
  await launch.click();
  await expect(page.getByTestId('rex-act-3')).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
  await output.waitForTimeout(1300);
  await output.screenshot({ path: 'e2e-artifacts/rex-4a-comet-approach.png' });
  await output.waitForTimeout(1600);
  await output.screenshot({ path: 'e2e-artifacts/rex-4b-comet-impact.png' });
  await output.waitForTimeout(1800);
  const act4Buf = await output.screenshot({ path: 'e2e-artifacts/rex-4c-comet-aftermath.png' });
  const act4Luma = regionMeanLuma(act4Buf, 0.15, 0.90);
  const fps4 = await page.getByTestId('output-fps').innerText();
  console.log(`Act IV luma: aftermath=${act4Luma.toFixed(1)}, fps=${fps4}`);
  expect(act4Luma).toBeGreaterThan(8);

  // Confirm zero shader compile failures across all four scenes.
  const failed = await page.locator('.badge.warn').count();
  expect(failed).toBe(0);

  // Exit showpiece cleanly -> restores prior style.
  await page.getByTestId('rex-exit').click();
  await expect(page.getByTestId('rex-exit')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId('style-now')).not.toContainText('Rex Extinction', { timeout: 10_000 });
});
