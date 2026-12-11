/**
 * Cached-step model runner over a structural ONNX Runtime backend. The nine KV
 * caches are rings the graph only reads: each step returns this frame's rows
 * and the runner writes them into one slot, in place (host arrays) or through
 * the backend's `device` hooks (rings left on the GPU). The small convolution
 * caches are fed back whole.
 */

export interface OrtTensorLike {
  data: Float32Array;
  dims: readonly number[];
}

/** KV rings kept on a device (WebGPU): the backend allocates them and writes rows into them. */
export interface DeviceRings {
  /** A zeroed float32 tensor of `dims` on the device. */
  create(dims: number[]): unknown;
  /** Optional: start batching multiple `writeRows` copies into one command buffer. */
  beginBatch?(): void;
  /**
   * Copy `rows` ([groups, rowFloats] contiguous) into slot `slot` of `ring`
   * ([groups, frames, rowFloats]), ordered after the run that produced them.
   */
  writeRows(ring: unknown, rows: unknown, slot: number, groups: number, frames: number, rowFloats: number): void;
  /** Optional: submit the batched copies opened by `beginBatch()`. */
  endBatch?(): void;
}

export interface OrtBackend {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
  tensor(type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]): unknown;
  /** Keep the caches on the device; returned caches are fed back as they are. */
  device?: DeviceRings;
  /** Free a tensor this runner no longer needs (device memory). */
  release?(tensor: unknown): void;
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

export const CONV_INPUTS = ['conv_stem', 'conv_0', 'conv_1', 'conv_2'] as const;
export const KV_INPUTS = [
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
export const CACHE_INPUTS = [...CONV_INPUTS, ...KV_INPUTS] as const;

/** What the pipeline needs from a streaming beat model. */
export interface BeatStepper {
  /** Feed one log-mel frame; returns [beat sum logit, downbeat logit]. */
  step(frame: Float32Array, frameIdx: number): Promise<[number, number]>;
  reset(): void;
}

interface Ring {
  /** Host copy (null when the ring lives on the device). */
  data: Float32Array | null;
  tensor: unknown;
  /** dims[0] * dims[1]: rows written per step. */
  groups: number;
  rowFloats: number;
}

interface State {
  conv: Map<string, unknown>;
  rings: Map<string, Ring>;
}

export class BeatModelStep implements BeatStepper {
  private state: State;
  private readonly dims = new Map<string, number[]>();
  private readonly frames: number;
  /** Steps since the last reset. */
  private steps = 0;
  private generation = 0;
  private inFlight = false;
  /** The state a run in flight is reading, so a reset can tell it from a fresh one. */
  private inFlightState: State | null = null;
  /** The three int64 scalars fed every step, rewritten in place. */
  private readonly scalars = new BigInt64Array(3);

  constructor(
    private readonly backend: OrtBackend,
    private readonly manifest: ModelManifest,
  ) {
    const inputs = new Map(manifest.inputs.map((i) => [i.name, i]));
    const outputs = new Set(manifest.outputs?.map((o) => o.name) ?? KV_INPUTS.map((n) => `new_${n}`));
    if (!inputs.has('slot') || !outputs.has('new_k0')) {
      throw new Error(`BeatModelStep: ${manifest.name ?? 'model'} has sliding-window caches; re-export it with pnpm model:export`);
    }
    for (const name of CACHE_INPUTS) {
      const spec = inputs.get(name);
      if (!spec) throw new Error(`BeatModelStep: manifest has no input "${name}"`);
      this.dims.set(name, spec.dims.slice());
    }
    this.frames = manifest.cacheFrames;
    this.state = this.freshState();
  }

  /** Feed one log-mel frame; returns [beat sum logit, downbeat logit]. */
  async step(frame: Float32Array, frameIdx: number): Promise<[number, number]> {
    const slot = this.steps % this.frames;
    const scalars = this.scalars;
    scalars[0] = BigInt(frameIdx);
    scalars[1] = BigInt(Math.min(this.steps, this.frames));
    scalars[2] = BigInt(slot);
    const feeds: Record<string, unknown> = {
      spect: this.backend.tensor('float32', frame, [1, 1, this.manifest.nMels]),
      frame_idx: this.backend.tensor('int64', scalars.subarray(0, 1), [1]),
      cache_len: this.backend.tensor('int64', scalars.subarray(1, 2), [1]),
      slot: this.backend.tensor('int64', scalars.subarray(2, 3), [1]),
    };
    const used = this.state;
    for (const name of CONV_INPUTS) feeds[name] = used.conv.get(name);
    for (const name of KV_INPUTS) feeds[name] = used.rings.get(name)!.tensor;
    const generation = this.generation;
    this.inFlight = true;
    this.inFlightState = used;
    let out: Record<string, OrtTensorLike>;
    try {
      out = await this.backend.run(feeds);
    } catch (err) {
      // A reset during the failed run owns fresh caches now; the old ones are ours.
      if (generation !== this.generation) this.releaseState(used);
      throw err;
    } finally {
      this.inFlight = false;
      this.inFlightState = null;
    }
    const logits = out['logits'].data;
    const result: [number, number] = [logits[0], logits[1]];
    // A reset during the run owns fresh caches now; this result is stale.
    if (generation !== this.generation) {
      this.releaseState(used);
      for (const name of CACHE_INPUTS) this.release(out[name.startsWith('conv') ? `cache_${name}` : `new_${name}`]);
      return result;
    }
    const device = this.backend.device;
    const toRelease: unknown[] = [];
    device?.beginBatch?.();
    try {
      for (const name of KV_INPUTS) {
        const rows = out[`new_${name}`];
        if (!rows) throw new Error(`BeatModelStep: model returned no "new_${name}"`);
        const ring = used.rings.get(name)!;
        if (device) {
          device.writeRows(ring.tensor, rows, slot, ring.groups, this.frames, ring.rowFloats);
          toRelease.push(rows);
        } else {
          writeRows(ring.data!, rows.data, slot, ring.groups, this.frames, ring.rowFloats);
        }
      }
    } finally {
      device?.endBatch?.();
      for (const t of toRelease) this.release(t);
    }
    for (const name of CONV_INPUTS) {
      const t = out[`cache_${name}`];
      if (!t) throw new Error(`BeatModelStep: model returned no "cache_${name}"`);
      const old = used.conv.get(name);
      used.conv.set(name, device ? t : this.backend.tensor('float32', t.data, this.dims.get(name)!));
      this.release(old);
    }
    this.steps++;
    return result;
  }

  /** Safe while a step is in flight: that step no longer touches the caches. */
  reset(): void {
    this.generation++;
    // Fresh state: a run in flight may still read the old one (and frees it when it ends).
    if (!this.inFlight) this.releaseState(this.state);
    else if (this.state !== this.inFlightState) this.releaseState(this.state);
    this.state = this.freshState();
    this.steps = 0;
  }

  private freshState(): State {
    const conv = new Map<string, unknown>();
    for (const name of CONV_INPUTS) {
      const dims = this.dims.get(name)!;
      conv.set(name, this.backend.tensor('float32', new Float32Array(size(dims)), dims));
    }
    const rings = new Map<string, Ring>();
    for (const name of KV_INPUTS) {
      const dims = this.dims.get(name)!;
      if (dims.length !== 4 || dims[2] !== this.frames) {
        throw new Error(`BeatModelStep: cache "${name}" has dims [${dims}], expected [groups, heads, ${this.frames}, d]`);
      }
      const ring: Ring = { data: null, tensor: null, groups: dims[0] * dims[1], rowFloats: dims[3] };
      if (this.backend.device) {
        ring.tensor = this.backend.device.create(dims);
      } else {
        ring.data = new Float32Array(size(dims));
        ring.tensor = this.backend.tensor('float32', ring.data, dims);
      }
      rings.set(name, ring);
    }
    return { conv, rings };
  }

  private release(t: unknown): void {
    if (t !== undefined && t !== null && this.backend.release) this.backend.release(t);
  }

  private releaseState(state: State): void {
    for (const t of state.conv.values()) this.release(t);
    if (this.backend.device) for (const ring of state.rings.values()) this.release(ring.tensor);
  }
}

/** Write `rows` ([groups, rowFloats]) into slot `slot` of a [groups, frames, rowFloats] ring. */
export function writeRows(
  ring: Float32Array,
  rows: Float32Array,
  slot: number,
  groups: number,
  frames: number,
  rowFloats: number,
): void {
  for (let g = 0; g < groups; g++) {
    ring.set(rows.subarray(g * rowFloats, (g + 1) * rowFloats), (g * frames + slot) * rowFloats);
  }
}

function size(dims: readonly number[]): number {
  return dims.reduce((a, b) => a * b, 1);
}
