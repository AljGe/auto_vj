import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const bridgeCli = fileURLToPath(new URL('../../bridge/dist/cli.js', import.meta.url));

async function spawnBridge(vjPin: string): Promise<{ port: number; close: () => Promise<void> }> {
  const sessionFile = `/tmp/autovj-e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}.json`;
  const proc = spawn(
    process.execPath,
    [
      bridgeCli,
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--static',
      distDir,
      '--vj-pin',
      vjPin,
      '--session-file',
      sessionFile,
      '--no-qr',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const port = await new Promise<number>((resolve, reject) => {
    let out = '';
    const onData = (chunk: Buffer): void => {
      out += chunk.toString();
      const match = /http:\/\/localhost:(\d+)\/stage/.exec(out);
      if (match) resolve(Number(match[1]));
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => reject(new Error(`bridge exited (${code}): ${out}`)));
  });
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        if (proc.exitCode !== null) return resolve();
        proc.once('exit', () => resolve());
        proc.kill('SIGTERM');
      }),
  };
}

test('Stage Mode host + output window controlled remotely by /vj phone app', async ({ browser }) => {
  const bridge = await spawnBridge('246810');
  const origin = `http://localhost:${bridge.port}`;

  const hostContext = await browser.newContext({ permissions: ['microphone'] });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });

  try {
    const stagePage = await hostContext.newPage();
    const outputPromise = hostContext.waitForEvent('page');
    await stagePage.goto(`${origin}/stage?source=demo`);
    const outputPage = await outputPromise;
    await outputPage.waitForLoadState('domcontentloaded');

    await expect(stagePage.locator('#s-ready')).toHaveText('ready', { timeout: 60_000 });
    await expect(stagePage.locator('#s-audio')).toContainText('demo', { timeout: 15_000 });
    await expect(stagePage.locator('#s-bridge')).toContainText('connected', { timeout: 15_000 });
    await expect(stagePage.locator('#s-output')).toContainText('fps', { timeout: 30_000 });

    // Open mobile VJ app without token -> PIN gate appears and rejects wrong PIN.
    // Open mobile VJ app without token -> PIN gate appears and rejects wrong PIN.
    const vjPage = await phoneContext.newPage();
    await vjPage.goto(`${origin}/vj`);
    await vjPage.getByPlaceholder('PIN').fill('000000');
    await vjPage.getByRole('button', { name: 'Connect' }).click();
    await expect(vjPage.getByText('Invalid PIN')).toBeVisible({ timeout: 10_000 });

    // Enter real PIN -> connects and receives live telemetry.
    await vjPage.getByPlaceholder('PIN').fill('246810');
    await vjPage.getByRole('button', { name: 'Connect' }).click();
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /Next scene/ })).toBeVisible({ timeout: 15_000 });
    await expect(vjPage.locator('.vj-bpm')).not.toHaveText('-- BPM', { timeout: 15_000 });

    // Toggle Projector QR overlay from VJ phone -> appears with SVG path on output window.
    await vjPage.getByRole('button', { name: /Projector QR/ }).click();
    await expect(outputPage.locator('#qr-overlay')).toHaveClass(/visible/, { timeout: 10_000 });
    const qrPathLen = await outputPage.locator('#qr-box svg path').getAttribute('d');
    expect((qrPathLen ?? '').length).toBeGreaterThan(200);

    // Screenshot both mobile VJ deck and projector output with QR overlay for visual review.
    await vjPage.screenshot({ path: path.join(distDir, '..', 'e2e-artifacts', 'vj-mobile-live.png') });
    await outputPage.screenshot({ path: path.join(distDir, '..', 'e2e-artifacts', 'output-qr-overlay.png') });

    // Hide QR overlay again.
    await vjPage.getByRole('button', { name: /^Projector QR/, pressed: true }).click();
    await expect(outputPage.locator('#qr-overlay')).not.toHaveClass(/visible/, { timeout: 10_000 });

    // Toggle blackout from VJ phone -> reflected in stage host & VJ UI.
    await vjPage.locator('.vj-pads').getByRole('button', { name: /^Blackout/ }).click();
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /^Blackout/, pressed: true })).toBeVisible({
      timeout: 10_000,
    });
    await vjPage.locator('.vj-pads').getByRole('button', { name: /^Blackout/, pressed: true }).click();
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /^Blackout/, pressed: false })).toBeVisible({
      timeout: 10_000,
    });

    // Scenes tab: cut to a specific scene from VJ phone.
    await vjPage.getByRole('button', { name: 'Scenes', exact: true }).click();
    await vjPage.getByPlaceholder('Filter scenes...').fill('plasma');
    await vjPage.locator('.vj-item-title', { hasText: /Liquid Chrome/i }).first().click();
    await expect(stagePage.locator('#s-scene')).toContainText('plasma', { timeout: 10_000 });

    // Stings tab: create a text sting from VJ phone and verify it appears in the list.
    await vjPage.getByRole('button', { name: 'Stings', exact: true }).click();
    await vjPage.getByPlaceholder('Phrase (use / for line break)').fill('HELLO PARTY');
    await vjPage.getByRole('button', { name: 'Fire', exact: true }).click();
    await expect(vjPage.locator('.vj-item-title', { hasText: 'HELLO PARTY' })).toBeVisible({ timeout: 10_000 });

    // Setup tab renders Audio / Output / Sync / WLED / Session QR cleanly.
    await vjPage.getByRole('button', { name: 'Setup', exact: true }).click();
    await expect(vjPage.getByRole('heading', { name: 'Audio source' })).toBeVisible();
    await expect(vjPage.locator('.vj-qr-frame svg path')).toBeVisible();
    await vjPage.screenshot({ path: path.join(distDir, '..', 'e2e-artifacts', 'vj-mobile-setup.png') });
  } finally {
    await phoneContext.close();
    await hostContext.close();
    await bridge.close();
  }
});

test('Crowd /play app + VJ Crowd moderation tab flow end-to-end', async ({ browser }) => {
  const bridge = await spawnBridge('987654');
  const origin = `http://localhost:${bridge.port}`;

  const hostContext = await browser.newContext({ permissions: ['microphone'] });
  const vjContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });

  try {
    const stagePage = await hostContext.newPage();
    const outputPromise = hostContext.waitForEvent('page');
    await stagePage.goto(`${origin}/stage?source=demo`);
    const outputPage = await outputPromise;
    await outputPage.waitForLoadState('domcontentloaded');
    await expect(stagePage.locator('#s-bridge')).toContainText('connected', { timeout: 20_000 });
    await expect(stagePage.locator('#s-audio')).toContainText('demo', { timeout: 60_000 });

    const vjPage = await vjContext.newPage();
    await vjPage.goto(`${origin}/vj/?token=987654`);
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /Next scene/ })).toBeVisible({ timeout: 15_000 });

    const guestPage = await guestContext.newPage();
    await guestPage.goto(`${origin}/play`);
    await expect(guestPage.locator('.play-bpm')).toContainText('BPM', { timeout: 15_000 });

    // Guest boosts a sting on the soundboard.
    const boostBtn = guestPage.getByRole('button', { name: /^Boost/ }).first();
    await expect(boostBtn).toBeVisible({ timeout: 10_000 });
    await boostBtn.click();
    await expect(guestPage.getByRole('button', { name: /Boost \(1\)/ }).first()).toBeVisible({ timeout: 5_000 });

    // Guest switches to Doodles, draws a stroke on the canvas, and submits for approval.
    await guestPage.getByRole('button', { name: 'Doodles', exact: true }).click();
    const canvas = guestPage.locator('.play-canvas');
    const box = (await canvas.boundingBox())!;
    await guestPage.mouse.move(box.x + 40, box.y + 40);
    await guestPage.mouse.down();
    await guestPage.mouse.move(box.x + 180, box.y + 120, { steps: 6 });
    await guestPage.mouse.move(box.x + 100, box.y + 220, { steps: 6 });
    await guestPage.mouse.up();
    await guestPage.getByRole('button', { name: /Send for approval/ }).click();

    // Guest submits a text shoutout.
    await guestPage.getByRole('button', { name: 'Shout', exact: true }).click();
    await guestPage.getByPlaceholder('Short message for the screen...').fill('PARTY TIME');
    await guestPage.getByRole('button', { name: 'Send', exact: true }).click();

    // Guest casts a light-touch phrase vote.
    await guestPage.getByRole('button', { name: 'Vote', exact: true }).click();
    const styleVoteBtn = guestPage.locator('.play-chip').first();
    await expect(styleVoteBtn).toBeVisible({ timeout: 10_000 });
    await styleVoteBtn.click();

    // VJ sees Crowd (2) badge and opens Crowd tab to approve both.
    const crowdTabBtn = vjPage.getByRole('button', { name: /Crowd \(2\)/ });
    await expect(crowdTabBtn).toBeVisible({ timeout: 10_000 });
    await crowdTabBtn.click();
    await expect(vjPage.getByText('PARTY TIME')).toBeVisible({ timeout: 5_000 });
    await vjPage.screenshot({ path: path.join(distDir, '..', 'e2e-artifacts', 'vj-mobile-crowd.png') });

    // Approve both pending items (doodle + shoutout).
    await vjPage.getByRole('button', { name: 'Approve & Fire' }).first().click();
    await expect(vjPage.getByRole('heading', { name: /Pending approval \(1\)/ })).toBeVisible({ timeout: 5_000 });
    await vjPage.getByRole('button', { name: 'Approve & Fire' }).first().click();
    await expect(vjPage.getByRole('heading', { name: /Pending approval \(0\)/ })).toBeVisible({ timeout: 5_000 });
    await expect(vjPage.getByRole('heading', { name: /Active doodles \(1\)/ })).toBeVisible({ timeout: 5_000 });

    // Guest sees approved doodle in the gallery with sanitized SVG.
    await guestPage.getByRole('button', { name: 'Doodles', exact: true }).click();
    await expect(guestPage.getByRole('heading', { name: /Crowd doodles \(1\)/ })).toBeVisible({ timeout: 10_000 });
    await expect(guestPage.locator('.play-doodle-preview svg path')).toBeVisible();
    await guestPage.screenshot({ path: path.join(distDir, '..', 'e2e-artifacts', 'play-mobile-doodles.png') });

    // VJ deletes the doodle -> disappears from guest gallery.
    await vjPage.getByRole('button', { name: 'Del', exact: true }).first().click();
    await expect(guestPage.getByRole('heading', { name: /Crowd doodles \(0\)/ })).toBeVisible({ timeout: 10_000 });

    // VJ mutes crowd -> guest sees paused banner.
    await vjPage.getByRole('button', { name: /Crowd live/ }).click();
    await expect(guestPage.getByText('Crowd interaction is paused by the VJ.')).toBeVisible({ timeout: 10_000 });
  } finally {
    await guestContext.close();
    await vjContext.close();
    await hostContext.close();
    await bridge.close();
  }
});

test('VJ remote uses the host offset ranges', async ({ browser }) => {
  const bridge = await spawnBridge('135790');
  const origin = `http://localhost:${bridge.port}`;
  const hostContext = await browser.newContext({ permissions: ['microphone'] });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  type HostEngine = {
    applySettings(patch: { visualOffsetMs: number }): void;
    store: { get(): { settings: { visualOffsetMs: number } } };
  };
  try {
    const stagePage = await hostContext.newPage();
    await stagePage.goto(`${origin}/stage?source=demo`);
    await expect(stagePage.locator('#s-ready')).toHaveText('ready', { timeout: 60_000 });
    await stagePage.evaluate(() =>
      (window as unknown as { __autovj: HostEngine }).__autovj.applySettings({ visualOffsetMs: 300 }),
    );

    const vjPage = await phoneContext.newPage();
    await vjPage.goto(`${origin}/vj/?token=135790`);
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /Next scene/ })).toBeVisible({ timeout: 15_000 });
    await vjPage.getByRole('button', { name: 'Setup', exact: true }).click();
    const slider = vjPage.locator('input[type=range]').first();
    await expect(slider).toHaveValue('300', { timeout: 10_000 });

    await vjPage.getByRole('button', { name: '+1 ms' }).click();
    await expect
      .poll(
        () =>
          stagePage.evaluate(
            () => (window as unknown as { __autovj: HostEngine }).__autovj.store.get().settings.visualOffsetMs,
          ),
        { timeout: 10_000, intervals: [200] },
      )
      .toBe(301);
  } finally {
    await phoneContext.close();
    await hostContext.close();
    await bridge.close();
  }
});

test('the offline remote offers Change PIN', async ({ browser }) => {
  const bridge = await spawnBridge('112233');
  const origin = `http://localhost:${bridge.port}`;
  const hostContext = await browser.newContext({ permissions: ['microphone'] });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const stagePage = await hostContext.newPage();
    const outputPromise = hostContext.waitForEvent('page');
    await stagePage.goto(`${origin}/stage?source=demo`);
    const outputPage = await outputPromise;
    await outputPage.waitForLoadState('domcontentloaded');
    await expect(stagePage.locator('#s-ready')).toHaveText('ready', { timeout: 60_000 });

    const vjPage = await phoneContext.newPage();
    await vjPage.goto(`${origin}/vj/?token=112233`);
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /Next scene/ })).toBeVisible({
      timeout: 15_000,
    });

    // Losing the bridge must not strand the phone on dead controls.
    await bridge.close();
    const offline = vjPage.locator('.vj-offline');
    await expect(offline).toBeVisible({ timeout: 15_000 });
    await expect(offline).toContainText('Connection lost.');
    await offline.getByRole('button', { name: 'Change PIN' }).click();
    await expect(vjPage.getByPlaceholder('PIN')).toBeVisible({ timeout: 10_000 });
  } finally {
    await phoneContext.close();
    await hostContext.close();
    await bridge.close();
  }
});

test('a rate-limited PIN probe says so instead of retrying', async ({ browser }) => {
  const bridge = await spawnBridge('778899');
  const origin = `http://localhost:${bridge.port}`;
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const vjPage = await phoneContext.newPage();
    await vjPage.route('**/api/vj/auth*', (route) => route.fulfill({ status: 429, body: '' }));
    await vjPage.goto(`${origin}/vj`);
    await vjPage.getByPlaceholder('PIN').fill('000000');
    await vjPage.getByRole('button', { name: 'Connect' }).click();
    await expect(vjPage.getByText('Too many attempts. Wait a minute, then try again.')).toBeVisible({
      timeout: 15_000,
    });
  } finally {
    await phoneContext.close();
    await bridge.close();
  }
});

test('the mobile transport strip survives a tab change and every control meets the touch minimum', async ({
  browser,
}) => {
  const bridge = await spawnBridge('445566');
  const origin = `http://localhost:${bridge.port}`;
  const hostContext = await browser.newContext({ permissions: ['microphone'] });
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const stagePage = await hostContext.newPage();
    const outputPromise = hostContext.waitForEvent('page');
    await stagePage.goto(`${origin}/stage?source=demo`);
    const outputPage = await outputPromise;
    await outputPage.waitForLoadState('domcontentloaded');
    await expect(stagePage.locator('#s-ready')).toHaveText('ready', { timeout: 60_000 });

    const vjPage = await phoneContext.newPage();
    await vjPage.goto(`${origin}/vj/?token=445566`);
    await expect(vjPage.locator('.vj-pads').getByRole('button', { name: /Next scene/ })).toBeVisible({
      timeout: 15_000,
    });

    // The strip is the persistent shortcut: it stays put when the tab changes.
    await vjPage.getByRole('button', { name: 'Scenes', exact: true }).click();
    const strip = vjPage.locator('.vj-transport');
    await expect(strip).toBeVisible();
    const stripBlackout = strip.getByRole('button', { name: /Blackout/ });
    await expect(stripBlackout).toHaveAttribute('aria-pressed', 'false');
    await stripBlackout.click();
    await expect(stripBlackout).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    await stripBlackout.click();
    await expect(stripBlackout).toHaveAttribute('aria-pressed', 'false', { timeout: 10_000 });

    // Every rendered touch control clears the 44 px minimum.
    for (const selector of ['.vj-chip', '.vj-btn', '.vj-mini', '.vj-transport-btn']) {
      const heights = await vjPage
        .locator(selector)
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height).filter((h) => h > 0));
      expect(heights.length, selector).toBeGreaterThan(0);
      for (const height of heights) expect(height, selector).toBeGreaterThanOrEqual(44);
    }
  } finally {
    await phoneContext.close();
    await hostContext.close();
    await bridge.close();
  }
});

test('the crowd pad waits for the show instead of showing dead controls', async ({ browser }) => {
  const bridge = await spawnBridge('998877');
  const origin = `http://localhost:${bridge.port}`;
  const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const guestPage = await guestContext.newPage();
    // Hold the crowd socket closed so the pad stays in its pre-show state.
    await guestPage.routeWebSocket(/\/ws\/crowd/, () => {});
    await guestPage.goto(`${origin}/play`);
    await expect(guestPage.getByText('Waiting for the show to start. Keep this page open.')).toBeVisible({
      timeout: 15_000,
    });
  } finally {
    await guestContext.close();
    await bridge.close();
  }
});
