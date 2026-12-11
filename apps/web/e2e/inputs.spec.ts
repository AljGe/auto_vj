import { expect, test } from '@playwright/test';

test('a chosen audio input is captured and remembered', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Demo' })).toBeEnabled({ timeout: 90_000 });
  const select = page.getByTestId('audio-input');
  // Fake devices are listed even before permission (Chromium's fake media).
  await expect.poll(async () => (await select.locator('option').count()) > 1, { timeout: 10_000 }).toBe(true);
  const id = await select.locator('option').nth(1).getAttribute('value');
  await select.selectOption(id!);
  await page.getByRole('button', { name: 'Microphone' }).click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 20_000 }).toBe('mic');
  const track = await page.evaluate(() => {
    const capture = (window.autovj as unknown as { capture: { mediaStream: MediaStream } }).capture;
    return capture.mediaStream.getAudioTracks()[0].getSettings().deviceId;
  });
  expect(track).toBe(id);
  await page.reload();
  await expect(page.getByTestId('audio-input')).toHaveValue(id!, { timeout: 30_000 });
});

test('a saved input that is gone is an error, not a switch to another microphone', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('autovj.settings.v2', JSON.stringify({ v: 2, settings: {}, audioInputId: 'unplugged-interface' }));
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Demo' })).toBeEnabled({ timeout: 90_000 });
  await expect(page.getByTestId('audio-input')).toHaveValue('unplugged-interface');
  await page.getByRole('button', { name: 'Microphone' }).click();
  await expect(page.locator('.error')).toContainText('is not connected', { timeout: 20_000 });
  expect(await page.evaluate(() => document.body.dataset.source)).not.toBe('mic');
});

test('the Sync card shows the measured latency once audio reaches the output', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Demo' })).toBeEnabled({ timeout: 90_000 });
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  await popup;
  await page.getByRole('button', { name: 'Microphone' }).click();
  await expect.poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 20_000 }).toBe('mic');
  await expect.poll(() => page.evaluate(() => Number(document.body.dataset.latencyEnvAge || NaN)), { timeout: 20_000 }).toBeGreaterThan(0);
  const envAge = Number(await page.evaluate(() => document.body.dataset.latencyEnvAge));
  const reaction = Number(await page.evaluate(() => document.body.dataset.latencyReaction));
  expect(envAge).toBeLessThan(100);
  expect(reaction).toBeGreaterThan(envAge);
  await expect(page.getByTestId('latency-reaction')).toContainText('ms');
  console.log(`latency: env age ${envAge} ms, reaction ${reaction} ms`);
});
