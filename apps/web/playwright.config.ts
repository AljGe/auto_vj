import { defineConfig } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const audioFixture = fileURLToPath(new URL('../../tools/fixtures/edm128_48000.wav', import.meta.url));

/**
 * WSL exports VK_DRIVER_FILES pointing at its NVIDIA user driver, which breaks
 * every software Vulkan path Chromium can fall back to. Mesa's lavapipe (a Nix
 * store path here) is the one software ICD that initializes; use it when the
 * run opts into the system Chromium.
 */
function lavapipeIcd(): string | null {
  const store = '/nix/store';
  if (!existsSync(store)) return null;
  for (const name of readdirSync(store)) {
    if (!name.includes('-mesa-')) continue;
    const icd = `${store}/${name}/share/vulkan/icd.d/lvp_icd.x86_64.json`;
    if (existsSync(icd)) return icd;
  }
  return null;
}

const systemChromium = process.env.AUTOVJ_CHROMIUM;
const icd = systemChromium ? lavapipeIcd() : null;
const browserEnv = icd
  ? Object.fromEntries([
      ...Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ['VK_DRIVER_FILES', icd],
    ])
  : undefined;

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['**/pages-host.spec.ts', '**/mac-smoke.spec.ts'],
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    permissions: ['microphone'],
    launchOptions: {
      executablePath: systemChromium || undefined,
      env: browserEnv,
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${audioFixture}`,
        '--autoplay-policy=no-user-gesture-required',
        // Dedicated GPU mode: a (software) WebGPU adapter for the analysis worker.
        '--enable-unsafe-webgpu',
        ...(icd
          ? ['--use-angle=vulkan', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
          : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
      ],
    },
  },
  webServer: {
    command: 'pnpm preview',
    port: 4173,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
