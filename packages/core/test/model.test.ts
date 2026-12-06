import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-node';
import { BeatModelStep, CACHE_INPUTS, type ModelManifest, type OrtBackend, type OrtTensorLike } from '../src/model/runner';
import { N_MELS } from '../src/mel/frontend';
import { fixturePath, modelPath, readF32, readJson } from './helpers';

interface ReferenceLogits {
  n: number;
  logits: number[][];
}

describe('BeatModelStep', () => {
  it('reproduces the reference logits on edm128 mel frames', async () => {
    const manifest = readJson<ModelManifest>(modelPath('beat_this_live_zero.json'));
    const mel = readF32(fixturePath('reference', 'edm128_22050_mel.f32'));
    const reference = readJson<ReferenceLogits>(fixturePath('reference', 'edm128_22050_logits.json'));
    const frames = mel.length / N_MELS;
    expect(frames).toBe(reference.n);

    const session = await ort.InferenceSession.create(modelPath('beat_this_live_zero.onnx'), {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
    });
    const backend: OrtBackend = {
      run: async (feeds) => (await session.run(feeds as Record<string, ort.Tensor>)) as unknown as Record<string, { data: Float32Array; dims: readonly number[] }>,
      tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    };
    const step = new BeatModelStep(backend, manifest);

    const count = Math.min(400, frames);
    let worst = 0;
    for (let k = 0; k < count; k++) {
      const frame = mel.subarray(k * N_MELS, (k + 1) * N_MELS);
      const [beat, downbeat] = await step.step(frame, k);
      worst = Math.max(worst, Math.abs(beat - reference.logits[k][0]), Math.abs(downbeat - reference.logits[k][1]));
    }
    await session.release();
    expect(count).toBe(400);
    expect(worst).toBeLessThan(2e-3);
  }, 120_000);

  it('resets its caches to zero', async () => {
    const manifest = readJson<ModelManifest>(modelPath('beat_this_live_zero.json'));
    const mel = readF32(fixturePath('reference', 'edm128_22050_mel.f32'));
    const session = await ort.InferenceSession.create(modelPath('beat_this_live_zero.onnx'), {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
    });
    const backend: OrtBackend = {
      run: async (feeds) => (await session.run(feeds as Record<string, ort.Tensor>)) as unknown as Record<string, { data: Float32Array; dims: readonly number[] }>,
      tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    };
    const step = new BeatModelStep(backend, manifest);
    const frame = mel.subarray(0, N_MELS);
    const fresh = await step.step(frame, 0);
    await step.step(mel.subarray(N_MELS, 2 * N_MELS), 1);
    step.reset();
    const again = await step.step(frame, 0);
    await session.release();
    expect(again[0]).toBeCloseTo(fresh[0], 4);
    expect(again[1]).toBeCloseTo(fresh[1], 4);
  }, 120_000);

  it('ignores the caches of a step that was in flight during a reset', async () => {
    const manifest = {
      nMels: 4,
      cacheFrames: 8,
      inputs: CACHE_INPUTS.map((name) => ({ name, dtype: 'float32', dims: [1, 2] })),
    } as unknown as ModelManifest;
    const seen: { caches: number[]; cacheLen: number }[] = [];
    const pending: (() => void)[] = [];
    const backend: OrtBackend = {
      tensor: (_type, data) => data,
      run: (feeds) => {
        seen.push({
          caches: Array.from(feeds['conv_stem'] as Float32Array),
          cacheLen: Number((feeds['cache_len'] as BigInt64Array)[0]),
        });
        const out: Record<string, OrtTensorLike> = { logits: { data: Float32Array.from([1, 2]), dims: [2] } };
        for (const name of CACHE_INPUTS) out[`cache_${name}`] = { data: Float32Array.from([7, 7]), dims: [1, 2] };
        return new Promise((resolve) => pending.push(() => resolve(out)));
      },
    };
    const step = new BeatModelStep(backend, manifest);
    const frame = new Float32Array(4);
    const first = step.step(frame, 0);
    pending.shift()!();
    await first;
    const stale = step.step(frame, 1);
    step.reset();
    pending.shift()!();
    await stale;
    const fresh = step.step(frame, 0);
    pending.shift()!();
    await fresh;
    expect(seen[1]).toEqual({ caches: [7, 7], cacheLen: 1 });
    expect(seen[2]).toEqual({ caches: [0, 0], cacheLen: 0 });
  });
});
