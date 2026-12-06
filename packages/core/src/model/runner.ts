/** Cached-step model runner over a structural ONNX Runtime backend. */

export interface OrtTensorLike {
  data: Float32Array;
  dims: readonly number[];
}

export interface OrtBackend {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
  tensor(type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]): unknown;
}

export interface ModelManifest {
  name: string;
  file: string;
  sha256: string;
  bytes: number;
  fps: number;
  sampleRate: number;
  nFft: number;
  hop: number;
  nMels: number;
  labelShift: number;
  lookahead: number;
  cacheFrames: number;
  beatThreshold: number;
  downbeatThreshold: number;
  beatCooldownFrames: number;
  downbeatCooldownFrames: number;
  inputs: { name: string; dtype: string; dims: number[] }[];
  outputs: { name: string; dtype: string; dims: number[] }[];
}

export const CACHE_INPUTS = [
  'conv_stem',
  'conv_0',
  'conv_1',
  'conv_2',
  'k0',
  'v0',
  'k1',
  'v1',
  'k2',
  'v2',
  'k3',
  'v3',
  'k4',
  'v4',
  'k5',
  'v5',
  'k6',
  'v6',
  'k7',
  'v7',
  'k8',
  'v8',
] as const;

/** What the pipeline needs from a streaming beat model. */
export interface BeatStepper {
  /** Feed one log-mel frame; returns [beat sum logit, downbeat logit]. */
  step(frame: Float32Array, frameIdx: number): Promise<[number, number]>;
  reset(): void;
}

export class BeatModelStep implements BeatStepper {
  private readonly caches = new Map<string, Float32Array>();
  private readonly dims = new Map<string, number[]>();
  private cacheLen = 0;
  private generation = 0;

  constructor(
    private readonly backend: OrtBackend,
    private readonly manifest: ModelManifest,
  ) {
    const inputs = new Map(manifest.inputs.map((i) => [i.name, i]));
    for (const name of CACHE_INPUTS) {
      const spec = inputs.get(name);
      if (!spec) throw new Error(`BeatModelStep: manifest has no input "${name}"`);
      const count = spec.dims.reduce((a, b) => a * b, 1);
      this.caches.set(name, new Float32Array(count));
      this.dims.set(name, spec.dims.slice());
    }
  }

  /** Feed one log-mel frame; returns [beat sum logit, downbeat logit]. */
  async step(frame: Float32Array, frameIdx: number): Promise<[number, number]> {
    const feeds: Record<string, unknown> = {
      spect: this.backend.tensor('float32', frame, [1, 1, this.manifest.nMels]),
      frame_idx: this.backend.tensor('int64', BigInt64Array.from([BigInt(frameIdx)]), [1]),
      cache_len: this.backend.tensor('int64', BigInt64Array.from([BigInt(this.cacheLen)]), [1]),
    };
    for (const name of CACHE_INPUTS) {
      feeds[name] = this.backend.tensor('float32', this.caches.get(name)!, this.dims.get(name)!);
    }
    const generation = this.generation;
    const out = await this.backend.run(feeds);
    const logits = out['logits'].data;
    // A reset during the run owns the caches now; this result is stale.
    if (generation !== this.generation) return [logits[0], logits[1]];
    for (const name of CACHE_INPUTS) {
      const next = out[`cache_${name}`];
      if (!next) throw new Error(`BeatModelStep: model returned no "cache_${name}"`);
      this.caches.set(name, next.data);
    }
    this.cacheLen = Math.min(this.cacheLen + 1, this.manifest.cacheFrames);
    return [logits[0], logits[1]];
  }

  /** Safe while a step is in flight: that step no longer touches the caches. */
  reset(): void {
    this.generation++;
    // Fresh arrays rather than fill(0): a run in flight may still read the old ones.
    for (const [name, data] of this.caches) this.caches.set(name, new Float32Array(data.length));
    this.cacheLen = 0;
  }
}
