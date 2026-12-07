import { expect, test } from '@playwright/test';

/** Saved settings that ask for dedicated GPU mode with the given beat model. */
function seed(beatModel: string) {
  return (model: string) => {
    localStorage.setItem(
      'autovj.settings.v2',
      JSON.stringify({ v: 2, settings: { gpuMode: 'dedicated', beatModel: model } }),
    );
  };
}

/**
 * Real-time tracking on WebGPU is not checked: the test machine's adapter is
 * SwiftShader (software), about 690 ms a step. Correctness of the GPU path is
 * covered by gpu-parity.spec.ts.
 */
test('dedicated GPU mode runs the beat model on WebGPU', async ({ page }) => {
  await page.addInitScript(seed('zero'), 'zero');
  await page.goto('/');
  await page.getByRole('button', { name: 'Microphone' }).click();
  await expect(page.getByTestId('analysis-backend')).toHaveText('beat_this_live_zero on webgpu', { timeout: 30_000 });
  // Steps are running on it.
  await expect
    .poll(async () => Number(await page.locator('body').getAttribute('data-step-p95')), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await expect(page.getByTestId('gpu-card')).not.toContainText('Reload to apply');
});

test('a model that was never exported falls back to the default and says so', async ({ page }) => {
  await page.route('**/models/beat_this_live_large.*', (route) => route.fulfill({ status: 404, body: '' }));
  await page.addInitScript(seed('large'), 'large');
  await page.goto('/');
  const running = page.getByTestId('analysis-backend');
  await expect(running).toHaveText(/^beat_this_live_zero on (webgpu|wasm)$/, { timeout: 30_000 });
  await expect(page.getByTestId('gpu-card')).toContainText('model:export');
});
