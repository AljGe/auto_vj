/** Guided Sync wizard: step flow, soundcheck click, plain-English nudges, and persisted venue presets. */
import { expect, test } from '@playwright/test';

test('guided sync steps through check, projector nudges, click, WLED, and persists venue presets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  const card = page.getByTestId('sync-card');
  await card.scrollIntoViewIfNeeded();

  // Open guided sync wizard on Step 1 (Check).
  await page.getByTestId('sync-guided-toggle').click();
  await expect(page.getByTestId('sync-step-preflight')).toBeVisible();
  await card.screenshot({ path: 'e2e-artifacts/sync-step1-preflight.png' });

  // Step 2 is tap sync (its own spec); step 3: projector alignment with plain-English nudges and soundcheck click.
  await page.getByRole('button', { name: 'Next: Tap sync' }).click();
  await expect(page.getByTestId('sync-step-tap')).toBeVisible();
  await page.getByRole('button', { name: 'Skip to fine-tune' }).click();
  await expect(page.getByTestId('sync-step-projector')).toBeVisible();

  await page.getByRole('button', { name: '-20 ms' }).click();
  await page.getByRole('button', { name: '-20 ms' }).click();
  await page.getByRole('button', { name: '-20 ms' }).click();
  await expect(page.getByTestId('sync-visual-value')).toHaveText('-60 ms');
  // Below -50 ms shows the honest Game Mode / envelope lead warning, beside the slider.
  await expect(card).toContainText('Game Mode');

  // Start and stop the 120 BPM soundcheck click; border flash enables during click and restores on stop.
  await page.getByTestId('sync-click-toggle').click();
  await expect(page.getByTestId('sync-click-toggle')).toHaveText('Stop click');
  await expect(card).toContainText('Click mode (120 BPM)');
  await card.screenshot({ path: 'e2e-artifacts/sync-step2-projector.png' });
  await page.getByTestId('sync-click-toggle').click();
  await expect(page.getByTestId('sync-click-toggle')).toHaveText('Start click');

  // Save a venue preset and verify it survives a page reload.
  await card.getByPlaceholder(/Preset name/).fill('Club Projector');
  await page.getByRole('button', { name: 'Save preset' }).click();
  await expect(page.getByTestId('sync-presets')).toContainText('Club Projector (-60/0)');

  // Step 4: WLED step opens cleanly even without a WLED device and Done closes the wizard.
  await page.getByRole('tab', { name: '4. WLED' }).click();
  await expect(page.getByTestId('sync-step-wled')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('sync-wizard')).toBeHidden();

  // Wait for debounced settings persistence, then reload and apply preset.
  await expect
    .poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem('autovj.settings.v2'))) ?? '{}').syncPresets?.length ?? 0)
    .toBe(1);

  await page.reload();
  const reloadedCard = page.getByTestId('sync-card');
  await expect(reloadedCard.getByTestId('sync-presets')).toContainText('Club Projector (-60/0)');
});

test('presets save without the wizard and the latency block stays collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const card = page.getByTestId('sync-card');
  await card.scrollIntoViewIfNeeded();

  // Saving a venue preset no longer requires opening Guided sync.
  await expect(card.getByPlaceholder(/Preset name/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Save preset' })).toBeVisible();

  const latency = card.locator('details.sync-latency');
  await expect(latency).toBeVisible();
  expect(await latency.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);

  // A large negative offset warns beside the slider, not only inside the wizard.
  await card.getByLabel('Visual offset').fill('-100');
  await expect(card.getByText(/Game Mode/)).toBeVisible();
});
