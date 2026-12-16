import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// The Chromium flags of the main config (fake microphone, software WebGL, WebGPU) do not apply to a real Mac.
const { launchOptions, ...use } = { ...base.use };

// The output window is 1280x720 CSS pixels (`engine.openOutput`); at a device scale of 2 a dedicated-GPU
// tier composites 2560x1440, a Retina-class frame, in both browsers. Both run headed: on the GPU, at the display's cadence.
const RETINA = { deviceScaleFactor: 2 };
const HEADED = { headless: false };

/** Chrome and WebKit on a macOS runner: the build as `pnpm bridge` serves it. */
export default defineConfig({
  ...base,
  testMatch: /mac-smoke\.spec\.ts/,
  testIgnore: [],
  timeout: 240_000,
  use: { ...use, ...RETINA, baseURL: 'http://localhost:4176/', launchOptions: {} },
  projects: [
    { name: 'chrome', use: { channel: 'chrome', launchOptions: HEADED } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], launchOptions: HEADED } },
  ],
  webServer: {
    command: 'pnpm build && pnpm exec vite preview --port 4176 --strictPort',
    url: 'http://localhost:4176/',
    reuseExistingServer: false,
    timeout: 600_000,
  },
});
