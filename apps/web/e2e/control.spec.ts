import { readFile } from 'node:fs/promises';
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

test('a sync click cancels a microphone start still in flight', async ({ page }) => {
  await page.addInitScript(() => {
    const ctx = new AudioContext();
    const stream = ctx.createMediaStreamDestination().stream;
    const flags = window as unknown as { __micResolved?: boolean };
    navigator.mediaDevices.getUserMedia = () =>
      new Promise<MediaStream>((resolve) => {
        setTimeout(() => {
          resolve(stream);
          // After the caller's continuation has run.
          setTimeout(() => {
            flags.__micResolved = true;
          }, 0);
        }, 500);
      });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Microphone' }).click();
  await page.evaluate(() => window.autovj!.startSyncClick());
  await page.waitForFunction(() => (window as unknown as { __micResolved?: boolean }).__micResolved === true);
  expect(await page.evaluate(() => document.body.dataset.source)).toBe('none');
  expect(await page.evaluate(() => window.autovj!.store.get().syncClick)).toBe(true);
});

test('a malformed cross-window message does not break the HUD', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');
  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  await output.waitForLoadState('domcontentloaded');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 20_000, intervals: [250] })
    .toBe('connected');
  await expect
    .poll(() => page.evaluate(() => window.autovj!.store.get().output.fps), { timeout: 20_000, intervals: [250] })
    .toBeGreaterThan(0);

  await page.evaluate(() => {
    const bc = new BroadcastChannel('autovj');
    bc.postMessage({ t: 'fps', value: '60' });
    bc.postMessage({ t: 'ping' });
    bc.close();
  });
  // The string fps is coerced to 0 instead of being stored as-is.
  await expect
    .poll(() => page.evaluate(() => window.autovj!.store.get().output.fps), { timeout: 10_000, intervals: [100] })
    .toBe(0);
  expect(await page.evaluate(() => document.body.dataset.output)).toBe('connected');
  expect(errors).toEqual([]);
});

test('dispose clears the queued-state timer', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  // A paused clock keeps the 100 ms queue timer pending until the test runs it.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await page.goto('/');
  // The worker's analysis message is not queued, so it lands under the paused clock.
  await expect
    .poll(() => page.evaluate(() => window.autovj!.store.get().analysis?.backend ?? null), {
      timeout: 120_000,
      intervals: [500],
    })
    .not.toBeNull();
  // Let the queued stat land so the demo can start.
  await page.clock.runFor(500);
  await expect
    .poll(() => page.evaluate(() => window.autovj!.store.get().ready), { timeout: 10_000, intervals: [100] })
    .toBe(true);
  await page.evaluate(() => window.autovj!.startDemo());
  // The demo's grid messages arrive on the worker's clock; give it time to queue one.
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const flags = window as unknown as { __gridBefore?: unknown };
    flags.__gridBefore = window.autovj!.store.get().grid;
    window.autovj!.dispose();
  });
  await page.clock.runFor(500);
  const same = await page.evaluate(
    () => window.autovj!.store.get().grid === (window as unknown as { __gridBefore?: unknown }).__gridBefore,
  );
  expect(same).toBe(true);
  expect(errors).toEqual([]);
});

test('button-group labels do not change the setting', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // A <label> wrapping buttons forwards its click to the first one; the groups
  // are plain divs now, so clicking the caption must leave the choice alone.
  const styleGroup = page.getByRole('group', { name: 'Style' });
  const activeStyle = () => page.locator('button[data-style][aria-pressed="true"]').getAttribute('data-style');
  const before = await activeStyle();
  expect(before).not.toBeNull();
  await styleGroup.locator('span').first().click();
  expect(await activeStyle()).toBe(before);

  const cutGroup = page.getByRole('group', { name: 'Cut rate' });
  const oneX = cutGroup.getByRole('button', { name: '1x' });
  await expect(oneX).toHaveAttribute('aria-pressed', 'true');
  await cutGroup.locator('span').first().click();
  await expect(oneX).toHaveAttribute('aria-pressed', 'true');
});

test('H keeps the transport and the way back on screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  // The hotkey listener is attached in an effect; wait for the HUD to be live.
  await expect.poll(() => page.evaluate(() => document.body.dataset.source)).not.toBeUndefined();
  await page.keyboard.press('h');
  await expect(page.locator('.panels')).toBeHidden();

  const transport = await page.locator('.transport').boundingBox();
  expect(transport).not.toBeNull();
  expect(transport!.y).toBeGreaterThanOrEqual(0);
  expect(transport!.y + transport!.height).toBeLessThanOrEqual(900);
  const monitor = await page.locator('.monitor').boundingBox();
  expect(monitor!.width).toBeLessThanOrEqual(480);

  await page.getByRole('button', { name: 'Show panels (H)' }).click();
  await expect(page.locator('.panels')).toBeVisible();
});

test('the audio file picker is keyboard focusable', async ({ page }) => {
  await page.goto('/');
  const input = page.locator('input[type="file"][accept="audio/*"]');
  // The picker is disabled until the model is ready.
  await expect(input).toBeEnabled({ timeout: 60_000 });
  await input.focus();
  await expect(input).toBeFocused();
});

test('the transport exposes blackout state', async ({ page }) => {
  await page.goto('/');
  const blackout = page.locator('.transport').getByRole('button', { name: /Blackout/ });
  await expect(blackout).toHaveAttribute('aria-pressed', 'false');
  await blackout.click();
  await expect(blackout).toHaveAttribute('aria-pressed', 'true');
});

test('settings export and import round-trip through a file', async ({ page }, testInfo) => {
  await page.goto('/');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export settings' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('autovj-settings.json');
  const file = testInfo.outputPath('autovj-settings.json');
  await download.saveAs(file);
  expect(JSON.parse(await readFile(file, 'utf8')).bridgeUrl).toBe('ws://127.0.0.1:8787/ws');

  // A different bridge URL is saved, then the file puts the exported one back.
  const url = page.getByLabel('URL', { exact: true });
  await url.fill('ws://10.0.0.9:8787/ws');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('autovj.settings.v2') ?? ''), { timeout: 5000 })
    .toContain('ws://10.0.0.9:8787/ws');
  page.on('dialog', (dialog) => void dialog.accept());
  await page.locator('input[type="file"][accept*="json"]').setInputFiles(file);
  await page.waitForLoadState('load');
  await expect(url).toHaveValue('ws://127.0.0.1:8787/ws', { timeout: 10_000 });
});
