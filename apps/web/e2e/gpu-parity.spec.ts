import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const ortWebGpu = path.join(path.dirname(require.resolve('onnxruntime-web')), 'ort.webgpu.bundle.min.mjs');
const FRAMES = 48;

/**
 * The model runner with its KV rings and caches left on the GPU between steps (dedicated GPU
 * mode) must reproduce the exported reference logits. Runs the real
 * `BeatModelStep` against ORT's WebGPU build in the browser; speed is not
 * checked (the test machine's WebGPU adapter is software).
 */
test('WebGPU model steps with device-resident caches match the reference logits', async ({ page }) => {
  const runner = stripTypeScriptTypes(readFileSync(path.join(root, 'packages/core/src/model/runner.ts'), 'utf8'), {
    mode: 'transform',
  });
  const rings = stripTypeScriptTypes(readFileSync(path.join(root, 'apps/web/src/analysis/gpuRings.ts'), 'utf8'), {
    mode: 'transform',
  });
  const reference = JSON.parse(readFileSync(path.join(root, 'tools/fixtures/reference/edm128_22050_logits.json'), 'utf8')) as {
    logits: number[][];
  };
  await page.route('**/__test/runner.mjs', (r) => r.fulfill({ body: runner, contentType: 'text/javascript' }));
  await page.route('**/__test/rings.mjs', (r) => r.fulfill({ body: rings, contentType: 'text/javascript' }));
  await page.route('**/__test/ort.mjs', (r) => r.fulfill({ body: readFileSync(ortWebGpu), contentType: 'text/javascript' }));
  await page.route('**/__test/mel.f32', (r) =>
    r.fulfill({ body: readFileSync(path.join(root, 'tools/fixtures/reference/edm128_22050_mel.f32')) }),
  );
  await page.goto('/');

  const logits = await page.evaluate(async ({ frames, ortUrl, runnerUrl, ringsUrl }) => {
    const ort = await import(ortUrl);
    const { BeatModelStep } = await import(runnerUrl);
    const { gpuRings } = await import(ringsUrl);
    ort.env.wasm.wasmPaths = '/ort/';
    ort.env.wasm.numThreads = 1;
    const manifest = await (await fetch('/models/beat_this_live_zero.json')).json();
    const model = await (await fetch('/models/beat_this_live_zero.onnx')).arrayBuffer();
    const mel = new Float32Array(await (await fetch('/__test/mel.f32')).arrayBuffer());
    const location = Object.fromEntries(
      manifest.outputs.map((o: { name: string }) => [o.name, o.name === 'logits' ? 'cpu' : 'gpu-buffer']),
    );
    const session = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'], preferredOutputLocation: location });
    const device = await ort.env.webgpu.device;
    let released = 0;
    const step = new BeatModelStep(
      {
        run: (feeds: Record<string, unknown>) => session.run(feeds),
        tensor: (type: string, data: unknown, dims: number[]) => new ort.Tensor(type, data, dims),
        device: gpuRings(ort, device),
        release: (t: { dispose(): void }) => {
          released++;
          t.dispose();
        },
      },
      manifest,
    );
    const out: number[][] = [];
    for (let k = 0; k < frames; k++) out.push(await step.step(mel.subarray(k * 128, (k + 1) * 128), k));
    return { out, released };
  }, { frames: FRAMES, ortUrl: '/__test/ort.mjs', runnerUrl: '/__test/runner.mjs', ringsUrl: '/__test/rings.mjs' });

  let worst = 0;
  for (let k = 0; k < FRAMES; k++) {
    worst = Math.max(worst, Math.abs(logits.out[k][0] - reference.logits[k][0]), Math.abs(logits.out[k][1] - reference.logits[k][1]));
  }
  test.info().annotations.push({ type: 'max |logit diff|', description: worst.toExponential(2) });
  // GPU float reductions differ from the CPU reference: 1e-5..1.1e-3 per frame,
  // without drift. A cache that is not carried over is off by whole logits.
  expect(worst).toBeLessThan(5e-3);
  // Every step frees the four convolution caches it replaced and its 18 KV rows.
  expect(logits.released).toBe(22 * FRAMES);
});

test('GPU rings take each step into the next slot and wrap', async ({ page }) => {
  const rings = stripTypeScriptTypes(readFileSync(path.join(root, 'apps/web/src/analysis/gpuRings.ts'), 'utf8'), {
    mode: 'transform',
  });
  await page.route('**/__test/rings.mjs', (r) => r.fulfill({ body: rings, contentType: 'text/javascript' }));
  await page.route('**/__test/ort.mjs', (r) => r.fulfill({ body: readFileSync(ortWebGpu), contentType: 'text/javascript' }));
  await page.goto('/');
  const ring = await page.evaluate(async ({ ortUrl, ringsUrl }) => {
    const ort = await import(ortUrl);
    const { gpuRings } = await import(ringsUrl);
    const gpu = (navigator as unknown as { gpu: { requestAdapter(): Promise<{ requestDevice(): Promise<any> }> } }).gpu;
    const device = await (await gpu.requestAdapter()).requestDevice();
    const r = gpuRings(ort, device);
    const target = r.create([2, 1, 3, 2]);
    for (let t = 0; t < 4; t++) {
      const rows = r.create([2, 1, 1, 2]);
      device.queue.writeBuffer(rows.gpuBuffer, 0, Float32Array.from([t, t, 10 + t, 10 + t]));
      r.writeRows(target, rows, t % 3, 2, 3, 2);
    }
    // MAP_READ | COPY_DST
    const read = device.createBuffer({ size: 48, usage: 0x0001 | 0x0008 });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(target.gpuBuffer, 0, read, 0, 48);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(1);
    return Array.from(new Float32Array(read.getMappedRange().slice(0)));
  }, { ortUrl: '/__test/ort.mjs', ringsUrl: '/__test/rings.mjs' });
  expect(ring).toEqual([3, 3, 1, 1, 2, 2, 13, 13, 11, 11, 12, 12]);
});
