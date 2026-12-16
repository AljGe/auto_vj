import { expect, test, type Page } from '@playwright/test';

/** The project path e2e/pages-server.mjs serves the build under. */
const BASE = '/auto_vj';
const ORIGIN = 'http://localhost:4174';
const SAFARI_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

/** Requests a page made, those the host did not answer, and what the page said. */
function watch(p: Page, name: string, urls: string[], failed: string[], notes: string[]): void {
  p.on('request', (r) => urls.push(r.url()));
  p.on('requestfailed', (r) => {
    const reason = r.failure()?.errorText ?? 'unknown';
    // A page cancels a download it no longer wants (a cut away from a 3D scene stops its splat): the host did not fail that one.
    if (reason !== 'net::ERR_ABORTED') failed.push(`failed ${reason} ${r.url()}`);
  });
  p.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  p.on('console', (m) => {
    if (m.type() === 'error') notes.push(`${name}: ${m.text().slice(0, 160)}`);
  });
  p.on('crash', () => failed.push(`${name} page crashed`));
}

function countNavigations(page: Page): () => number {
  let navigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations++;
  });
  return () => navigations;
}

test('the build runs from a project path without isolation headers', async ({ page, context }) => {
  // A slow, software-rendered runner needs minutes for the demo's first frames.
  test.setTimeout(240_000);
  const urls: string[] = [];
  const failed: string[] = [];
  const notes: string[] = [];
  const navigations = countNavigations(page);
  watch(page, 'control', urls, failed, notes);
  let popups = 0;
  context.on('page', (p) => watch(p, `popup ${++popups}`, urls, failed, notes));
  const response = await page.goto(`${BASE}/?demo=1`);
  expect(response?.headers()['cross-origin-opener-policy']).toBeUndefined();
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.source), { timeout: 90_000 })
    .toBe('demo');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);

  // The director's first pick can be a scene that a software renderer needs minutes for (bloom-vortex on the
  // GitHub runner), and the control page's previews draw on the same GPU: hold a steady one with the previews off.
  await page.getByLabel('Previews').uncheck();
  await page.getByRole('button', { name: /Auto director/ }).click();
  await page.locator('.tile[data-scene="horizon"] .thumb').click();
  await expect(page.locator('.tile.live')).toHaveAttribute('data-scene', 'horizon');

  const popup = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open output window' }).first().click();
  const output = await popup;
  expect(new URL(output.url()).pathname).toBe(`${BASE}/output.html`);
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.output), { timeout: 20_000 })
    .toBe('connected');
  try {
    await expect
      .poll(() => output.evaluate(() => document.body.dataset.colors ?? ''), { timeout: 90_000 })
      .not.toBe('');
  } catch (error) {
    // Say what the output and the network reported, so that a slow or blank output can be told apart.
    const state = await page.evaluate(() => {
      const s = window.autovj!.store.get();
      return { output: s.output, error: s.error, scene: s.liveScene };
    });
    console.log(
      `no colours from the output: ${JSON.stringify(state)}; failed requests: ${failed.slice(0, 10).join(' | ')}; ` +
        `pages said: ${notes.slice(0, 10).join(' | ')}`,
    );
    throw error;
  }

  // What the pages said goes into the message, so that a red run on a runner explains itself.
  const heard = `pages said: ${notes.slice(0, 12).join(' | ') || 'nothing'}; the control page loaded ${navigations()} time(s)`;
  expect(failed, heard).toEqual([]);
  expect(urls.filter((u) => !u.startsWith(`${ORIGIN}${BASE}/`) && !u.startsWith('blob:')), heard).toEqual([]);
  expect(urls, heard).toContain(`${ORIGIN}${BASE}/ort/ort-wasm-simd-threaded.mjs`);
  expect(urls, heard).toContain(`${ORIGIN}${BASE}/models/beat_this_live_zero.onnx`);
});

test('a page whose script a deploy replaced reloads onto the new build', async ({ page }) => {
  const navigations = countNavigations(page);
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) =>
    navigations() < 2 ? route.fulfill({ status: 404, body: '' }) : route.continue(),
  );
  await page.goto(`${BASE}/`);
  await expect
    .poll(() => page.evaluate(() => document.getElementById('root')?.childElementCount ?? 0), { timeout: 30_000 })
    .toBeGreaterThan(0);
  expect(navigations()).toBe(2);
});

test('a gone analysis worker reloads the control page once', async ({ page }) => {
  const navigations = countNavigations(page);
  // After a deploy the old worker script is gone from the server, and so is the old control code.
  await page.route(/\/assets\/(?:engine|worker)-[^/]+\.js$/, (route) => {
    const first = navigations() < 2;
    const stale = first && (route.request().method() === 'HEAD' || /\/assets\/worker-/.test(route.request().url()));
    return stale ? route.fulfill({ status: 404, body: '' }) : route.continue();
  });
  await page.goto(`${BASE}/`);
  // The reload this test waits for destroys the page's context while it is being polled.
  await expect
    .poll(
      async () => {
        try {
          return await page.evaluate(() => window.autovj?.store.get().ready ?? false);
        } catch {
          return false;
        }
      },
      { timeout: 90_000 },
    )
    .toBe(true);
});

test.describe('Safari on a Mac', () => {
  test.use({ userAgent: SAFARI_MAC });

  test('is told what it cannot do, and System audio says why', async ({ page }) => {
    await page.goto(`${BASE}/`);
    const notes = page.getByTestId('browser-notes');
    await expect(notes).toHaveCount(3);
    await expect(notes.filter({ hasText: 'Web MIDI' })).toHaveCount(1);
    await expect(notes.filter({ hasText: 'pop-ups' })).toHaveCount(1);
    await expect(notes.filter({ hasText: 'seven days' })).toHaveCount(1);
    await expect(page.getByTestId('browser-problem')).toHaveCount(0);
    const button = page.getByRole('button', { name: 'System audio' });
    await expect(button).toBeEnabled({ timeout: 90_000 });
    await button.click();
    await expect(page.getByRole('alert').filter({ hasText: 'Safari cannot capture audio' })).toBeVisible();
  });
});

test.describe('Chrome on a Mac', () => {
  test.use({ userAgent: CHROME_MAC });

  test('gets the Mac system-audio hint and no Safari notes', async ({ page }) => {
    await page.goto(`${BASE}/`);
    await expect(page.locator('.card.start .hint').filter({ hasText: 'System audio on a Mac' })).toContainText('Chrome 141');
    await expect(page.getByTestId('browser-notes')).toHaveCount(0);
  });

  test('Connect reaches the bridge without a local-network denial', async ({ page }) => {
    const sockets: string[] = [];
    page.on('websocket', (socket) => sockets.push(socket.url()));
    await page.goto(`${BASE}/`);
    const card = page.locator('section.card', { has: page.getByRole('heading', { name: 'Bridge', exact: true }) });
    await card.getByLabel('URL', { exact: true }).fill('ws://127.0.0.1:8787/ws');
    await card.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(card.getByText('offline', { exact: true })).toBeVisible({ timeout: 10_000 });
    // No bridge runs here: the point is that the socket was tried, not withheld.
    await expect.poll(() => sockets).toContain('ws://127.0.0.1:8787/ws');
  });
});
