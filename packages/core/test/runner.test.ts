import { describe, expect, it } from 'vitest';
import {
  BeatModelStep,
  CONV_INPUTS,
  KV_INPUTS,
  type ModelManifest,
  type OrtBackend,
  type OrtTensorLike,
} from '../src/model/runner';

const CONV_DIMS: Record<string, number[]> = {
  conv_stem: [1, 1, 128, 2],
  conv_0: [1, 32, 32, 2],
  conv_1: [1, 64, 16, 2],
  conv_2: [1, 128, 8, 2],
};

const CACHE_FRAMES = 5;

function manifest(): ModelManifest {
  return {
    name: 'fake',
    file: 'fake.onnx',
    sha256: '0'.repeat(64),
    bytes: 1,
    fps: 50,
    sampleRate: 22050,
    nFft: 1024,
    hop: 441,
    nMels: 128,
    labelShift: 3,
    lookahead: 1,
    cacheFrames: CACHE_FRAMES,
    beatThreshold: 0.5,
    downbeatThreshold: 0.5,
    beatCooldownFrames: 5,
    downbeatCooldownFrames: 5,
    inputs: [
      { name: 'spect', dtype: 'float32', dims: [1, 1, 128] },
      { name: 'frame_idx', dtype: 'int64', dims: [1] },
      { name: 'cache_len', dtype: 'int64', dims: [1] },
      { name: 'slot', dtype: 'int64', dims: [1] },
      ...CONV_INPUTS.map((name) => ({ name, dtype: 'float32', dims: CONV_DIMS[name]! })),
      ...KV_INPUTS.map((name) => ({ name, dtype: 'float32', dims: [1, 1, CACHE_FRAMES, 32] })),
    ],
    outputs: [
      { name: 'logits', dtype: 'float32', dims: [1, 2] },
      ...CONV_INPUTS.map((name) => ({ name: `cache_${name}`, dtype: 'float32', dims: CONV_DIMS[name]! })),
      ...KV_INPUTS.map((name) => ({ name: `new_${name}`, dtype: 'float32', dims: [1, 1, CACHE_FRAMES, 32] })),
    ],
  };
}

/** A backend whose runs stay pending until the test settles them. */
function fakeBackend() {
  const pending: { resolve: (out: Record<string, OrtTensorLike>) => void; reject: (err: unknown) => void }[] = [];
  let released = 0;
  const backend: OrtBackend = {
    tensor: (_type, data, dims) => ({ data: data as Float32Array, dims }),
    run: () => {
      const { promise, resolve, reject } = Promise.withResolvers<Record<string, OrtTensorLike>>();
      pending.push({ resolve, reject });
      return promise;
    },
    release: () => {
      released += 1;
    },
  };
  return { backend, pending, released: () => released };
}

const LOGITS: Record<string, OrtTensorLike> = { logits: { data: new Float32Array([0.7, 0.2]), dims: [1, 2] } };

describe('BeatModelStep reset', () => {
  it('releases the intermediate state when reset twice during a run', async () => {
    const { backend, pending, released } = fakeBackend();
    const model = new BeatModelStep(backend, manifest());
    const frame = new Float32Array(128);

    const step = model.step(frame, 0);
    expect(pending).toHaveLength(1);
    model.reset();
    model.reset();
    // The second reset owns a state the run never saw, so it frees it now.
    expect(released()).toBe(CONV_INPUTS.length);

    pending[0]!.resolve(LOGITS);
    const [beat, downbeat] = await step;
    expect(beat).toBeCloseTo(0.7, 6);
    expect(downbeat).toBeCloseTo(0.2, 6);
    // The run's own state is freed when it ends stale.
    expect(released()).toBe(CONV_INPUTS.length * 2);
  });

  it('releases the run state when the run rejects after a reset', async () => {
    const { backend, pending, released } = fakeBackend();
    const model = new BeatModelStep(backend, manifest());

    const step = model.step(new Float32Array(128), 0);
    model.reset();
    expect(released()).toBe(0);
    pending[0]!.reject(new Error('device lost'));
    await expect(step).rejects.toThrow(/device lost/);
    expect(released()).toBe(CONV_INPUTS.length);
  });
});
