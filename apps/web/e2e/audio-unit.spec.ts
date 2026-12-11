/**
 * AudioCapture.create() memoisation, run in the browser: the module imports the
 * worklet source with Vite's `?raw`, so it cannot load under the Node runner.
 */
import { expect, test } from '@playwright/test';

test('concurrent create() calls share one AudioContext', async ({ page }) => {
  await page.addInitScript(() => {
    const flags = window as unknown as { __contexts?: number };
    flags.__contexts = 0;
    class FakeGain {
      gain = { value: 0 };
      connect(): void {}
    }
    class FakeContext {
      destination = {};
      audioWorklet = { addModule: () => Promise.resolve() };
      constructor() {
        flags.__contexts = (flags.__contexts ?? 0) + 1;
      }
      createGain(): FakeGain {
        return new FakeGain();
      }
      suspend(): Promise<void> {
        return Promise.resolve();
      }
      close(): Promise<void> {
        return Promise.resolve();
      }
    }
    class FakeNode {
      port = {};
      connect(): void {}
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeContext;
    (window as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeNode;
  });

  await page.goto('/');
  const result = await page.evaluate(async () => {
    const flags = window as unknown as { __contexts: number };
    const engine = window.autovj as unknown as {
      capture: { constructor: new () => { create(): Promise<unknown> } };
    };
    const Capture = engine.capture.constructor;
    flags.__contexts = 0;
    const capture = new Capture();
    const [a, b] = await Promise.all([capture.create(), capture.create()]);
    return { same: a === b, contexts: flags.__contexts };
  });
  expect(result.contexts).toBe(1);
  expect(result.same).toBe(true);
});
