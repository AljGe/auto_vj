import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// The Chromium flags of the main config (fake microphone, software WebGL, WebGPU) do not apply to a real Mac.
const { launchOptions, ...use } = { ...base.use };

// Both browsers render the same Retina-class output (a 1440x900 window at 2x), so their numbers compare.
const MACBOOK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

/** Chrome and WebKit on a macOS runner: the build as `pnpm bridge` serves it. */
export default defineConfig({
  ...base,
  testMatch: /mac-smoke\.spec\.ts/,
  testIgnore: [],
  timeout: 240_000,
  use: { ...use, ...MACBOOK, baseURL: 'http://localhost:4176/', launchOptions: {} },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], ...MACBOOK, launchOptions: { headless: false } } },
  ],
  webServer: {
    command: 'pnpm build && pnpm exec vite preview --port 4176 --strictPort',
    url: 'http://localhost:4176/',
    reuseExistingServer: false,
    timeout: 600_000,
  },
});
