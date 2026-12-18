/** Real-WebGL2 Chromium E2E tests for Stadia controller live FX, mode switcher, guardrails, and mini-games. */

import { expect, test } from '@playwright/test';
import { changedRatio, decodePng, luminanceStats } from './png';

test('Stadia controller drives live composite FX, projector mode switcher, all 4 mini-games, and host guardrails', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await page.goto('/?demo=1');
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000, intervals: [500] })
    .toBe('demo');

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  const outputErrors: string[] = [];
  output.on('pageerror', (err) => outputErrors.push(err.message));
  await output.waitForLoadState('domcontentloaded');

  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 30_000, intervals: [250] })
    .toBe('connected');
  await output.waitForTimeout(1800);

  // Install a mutable synthetic Google Stadia Controller on output.html's navigator.getGamepads().
  await output.evaluate(() => {
    const padState = {
      connected: true,
      axes: [0, 0, 0, 0] as number[],
      pressed: [] as number[],
      l2: 0,
      r2: 0,
    };
    (window as unknown as { __stadia: typeof padState }).__stadia = padState;
    navigator.getGamepads = () => {
      if (!padState.connected) return [null, null, null, null];
      const buttons = Array.from({ length: 19 }, (_, i) => {
        if (i === 6) return { pressed: padState.l2 > 0.5, touched: padState.l2 > 0.1, value: padState.l2 };
        if (i === 7) return { pressed: padState.r2 > 0.5, touched: padState.r2 > 0.1, value: padState.r2 };
        const p = padState.pressed.includes(i);
        return { pressed: p, touched: p, value: p ? 1 : 0 };
      });
      return [
        {
          id: 'Google Stadia Controller (STANDARD GAMEPAD Vendor: 18d1 Product: 9400)',
          index: 0,
          connected: true,
          timestamp: performance.now(),
          mapping: 'standard',
          axes: padState.axes.slice(),
          buttons,
          hapticActuators: [],
          vibrationActuator: null,
        } as unknown as Gamepad,
        null,
        null,
        null,
      ];
    };
  });

  // HUD should detect the Stadia controller via controllerStatus.
  await expect(page.getByText('Google Stadia Controller · Slot 1')).toBeVisible({ timeout: 10_000 });

  // Capture neutral output frame, then apply Live VJ FX (kaleidoscope + hue spin + glitch + bloom).
  const neutralBuf = await output.screenshot({ path: 'e2e-artifacts/controller-neutral.png' });
  const neutralImg = decodePng(neutralBuf);
  expect(luminanceStats(neutralImg).mean).toBeGreaterThan(8);

  await output.evaluate(() => {
    const s = (window as unknown as { __stadia: { axes: number[]; pressed: number[]; l2: number; r2: number } }).__stadia;
    s.axes = [0.6, -0.3, 0.85, 0.95]; // pan + hue spin + kaleidoscope
    s.l2 = 0.85; // glitch + chroma
    s.r2 = 0.8; // hyper-bloom
  });
  await output.waitForTimeout(550);
  const fxBuf = await output.screenshot({ path: 'e2e-artifacts/controller-vj-fx.png' });
  const fxImg = decodePng(fxBuf);
  expect(luminanceStats(fxImg).mean).toBeGreaterThan(8);
  expect(changedRatio(neutralImg, fxImg)).toBeGreaterThan(0.15);

  // Release sticks/triggers back to neutral.
  await output.evaluate(() => {
    const s = (window as unknown as { __stadia: { axes: number[]; pressed: number[]; l2: number; r2: number } }).__stadia;
    s.axes = [0, 0, 0, 0];
    s.l2 = 0;
    s.r2 = 0;
  });

  // Press Menu (button 9) to open the projector Mode Switcher, capture screenshot.
  const tapBtn = async (btnIndex: number) => {
    await output.evaluate((idx) => {
      (window as unknown as { __stadia: { pressed: number[] } }).__stadia.pressed = [idx];
    }, btnIndex);
    // Software WebGL frames can take 50-100 ms; hold the edge long enough to be sampled.
    await output.waitForTimeout(260);
    await output.evaluate(() => {
      (window as unknown as { __stadia: { pressed: number[] } }).__stadia.pressed = [];
    },);
    await output.waitForTimeout(180);
  };

  // Toggle Button Map overlay from the controller (Options = button 8), verify live highlight & HUD sync.
  const controllerCard = page.locator('section.card', { has: page.getByRole('heading', { name: 'Controller' }) });
  await tapBtn(8);
  await expect.poll(() => output.evaluate(() => document.body.dataset.helpOverlay)).toBe('true');
  await expect(controllerCard.getByLabel('Button map overlay')).toBeChecked({ timeout: 5000 });
  await output.evaluate(() => {
    const s = (window as unknown as { __stadia: { pressed: number[]; l2: number } }).__stadia;
    s.pressed = [0]; // A lit
    s.l2 = 0.8; // L2 lit
  });
  await output.waitForTimeout(250);
  await output.screenshot({ path: 'e2e-artifacts/controller-help-vj.png' });
  await output.evaluate(() => {
    const s = (window as unknown as { __stadia: { pressed: number[]; l2: number } }).__stadia;
    s.pressed = [];
    s.l2 = 0;
  });
  // Toggle off from HUD checkbox and verify sync back to output.
  await controllerCard.getByLabel('Button map overlay').uncheck();
  await expect.poll(() => output.evaluate(() => document.body.dataset.helpOverlay)).toBe('false');

  await tapBtn(9); // Menu opens switcher
  await output.screenshot({ path: 'e2e-artifacts/controller-switcher.png' });

  // Navigate Right (15) to Rhythm, press A (0) to enter Rhythm Hit!
  await tapBtn(15);
  await tapBtn(0);
  await expect.poll(() => output.evaluate(() => document.body.dataset.gameMode)).toBe('rhythm');
  await output.waitForTimeout(900);
  await output.screenshot({ path: 'e2e-artifacts/controller-rhythm.png' });

  // Switch via HUD Controller card to Neon Pong, drive 2P shared controller sticks.
  await controllerCard.getByRole('button', { name: 'Pong', exact: true }).click();
  await expect.poll(() => output.evaluate(() => document.body.dataset.gameMode)).toBe('pong');
  await output.evaluate(() => {
    (window as unknown as { __stadia: { axes: number[] } }).__stadia.axes = [0, -0.7, 0, 0.7];
  });
  await output.waitForTimeout(900);
  await output.screenshot({ path: 'e2e-artifacts/controller-pong.png' });

  // Switch to Beat Blaster, fly & twin-stick shoot!
  await controllerCard.getByRole('button', { name: 'Blaster', exact: true }).click();
  await expect.poll(() => output.evaluate(() => document.body.dataset.gameMode)).toBe('blaster');
  await output.evaluate(() => {
    (window as unknown as { __stadia: { axes: number[]; l2: number } }).__stadia.axes = [0.5, -0.3, 0.9, 0.2];
  });
  await output.waitForTimeout(900);
  await output.screenshot({ path: 'e2e-artifacts/controller-blaster.png' });

  // Switch to Toybox, paint mandala ribbons & spawn kick orbs!
  await controllerCard.getByRole('button', { name: 'Toybox', exact: true }).click();
  await expect.poll(() => output.evaluate(() => document.body.dataset.gameMode)).toBe('toybox');
  await output.evaluate(() => {
    const s = (window as unknown as { __stadia: { axes: number[]; r2: number } }).__stadia;
    s.axes = [0.7, -0.4, -0.6, 0.5];
    s.r2 = 0.8;
  });
  await tapBtn(0);
  await tapBtn(1);
  await output.waitForTimeout(800);
  await output.screenshot({ path: 'e2e-artifacts/controller-toybox.png' });

  // Host guardrail: unchecking "Allow mini-games" immediately exits Toybox back to VJ FX.
  await controllerCard.getByLabel('Allow mini-games').uncheck();
  await expect.poll(() => output.evaluate(() => document.body.dataset.gameMode)).toBe('vj');

  // Verify zero runtime errors and WebGL2 renderer stayed healthy.
  expect(outputErrors).toEqual([]);
  await expect(controllerCard).toBeVisible();
});
