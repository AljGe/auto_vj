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
 * Zero and Live stay on wasm in Dedicated GPU mode: on WebGPU they are
 * dispatch-bound and fall behind even on a dedicated GPU. Correctness of the
 * GPU path is covered by gpu-parity.spec.ts and the Large request below.
 */
test('dedicated GPU mode keeps the Zero model on wasm', async ({ page }) => {
  await page.addInitScript(seed('zero'), 'zero');
  await page.goto('/');
  await page.getByRole('button', { name: 'Microphone' }).click();
  await expect(page.getByTestId('analysis-backend')).toHaveText('beat_this_live_zero on wasm', { timeout: 30_000 });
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
  await expect(page.getByTestId('gpu-card')).toContainText(
    'The requested model is not available; using the default model',
  );
});
