import { expect, test } from '@playwright/test';

declare global {
  interface Window {
    __states: string[];
  }
}

test('microphone input tracks the synthetic EDM track', async ({ page }) => {
  await page.addInitScript(() => {
    window.__states = [];
    window.setInterval(() => {
      const state = document.body?.dataset.state;
      if (!state) return;
      const states = window.__states;
      if (states[states.length - 1] !== state) states.push(state);
    }, 200);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Microphone' }).click();

  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-locked', 'true', { timeout: 25_000 });

  // The first beats of a cold model are noisy; the reported tempo converges
  // over a few seconds of live audio, so poll until it is within tolerance.
  await expect
    .poll(
      async () => Math.abs(Number(await body.getAttribute('data-bpm')) - 128),
      { timeout: 45_000, intervals: [500] },
    )
    .toBeLessThanOrEqual(0.8);

  // Sample the reported inference time for 15 s of live audio. One quantum is
  // 512 samples at 22050 Hz = 23.2 ms. The typical step must leave headroom
  // (the reference WSL2 machine measures ~12-13 ms p95, with machine-load
  // spikes); the backlog is the real-time invariant: if steps fell behind,
  // queued quanta would pile up.
  const deadline = Date.now() + 15_000;
  const steps: number[] = [];
  let maxBacklog = 0;
  while (Date.now() < deadline) {
    const value = Number(await body.getAttribute('data-step-p95'));
    if (Number.isFinite(value) && value > 0) steps.push(value);
    const backlog = Number(await body.getAttribute('data-backlog'));
    if (Number.isFinite(backlog)) maxBacklog = Math.max(maxBacklog, backlog);
    // real time is the signal here: the worker reports one stat every 500 ms
    await page.waitForTimeout(500);
  }
  expect(steps.length).toBeGreaterThan(5);
  const medianStep = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)];
  // one quantum of audio is 23.2 ms; the typical step must stay below that so
  // the worker keeps real time. The p95 itself swings with host load, so the
  // median of the sampled p95 values is the assertion.
  expect(medianStep).toBeLessThan(23.2);
  expect(maxBacklog).toBeLessThan(10);

  // Detected beats must land close to the beat they describe: the two-frame
  // decision lag is offset by the capture buffer, so the median lead sits near
  // zero (measured ~-5 ms); a frame-size slip would show up as +-20 ms.
  const lead = Number(await body.getAttribute('data-lead-p50'));
  expect(Math.abs(lead)).toBeLessThanOrEqual(20);

  await expect
    .poll(
      async () => {
        const states = await page.evaluate(() => window.__states);
        const groove = states.indexOf('GROOVE');
        const ambient = states.indexOf('AMBIENT');
        return groove >= 0 && ambient > groove;
      },
      { timeout: 45_000, intervals: [500] },
    )
    .toBe(true);
});
