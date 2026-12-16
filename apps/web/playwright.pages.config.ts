import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** GitHub Pages serves a project site under /<repo>/ with no COOP/COEP headers; e2e/pages-server.mjs does the same. */
const BASE = '/auto_vj/';

export default defineConfig({
  ...base,
  testMatch: /pages-host\.spec\.ts/,
  // The main config ignores this spec, and a spread copy would inherit that.
  testIgnore: [],
  use: { ...base.use, baseURL: `http://localhost:4174${BASE}` },
  webServer: {
    command: 'node e2e/pages-server.mjs',
    url: `http://localhost:4174${BASE}`,
    reuseExistingServer: false,
    timeout: 600_000,
    // Playwright kills with SIGKILL by default; the server removes its temporary build on SIGTERM.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});
