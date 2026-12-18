/**
 * Analysis worker: owns the ONNX session and the whole @autovj/core pipeline.
 * No ML runs on any render thread; show timing never depends on rAF. The model
 * runs on wasm, or on WebGPU (high-performance adapter, KV rings left on the GPU)
 * when asked and available.
 */

import type * as OrtWeb from 'onnxruntime-web';
import {
  BandEnvelopes,
  BarNovelty,
  BeatClock,
  BeatModelStep,
  ChromaKey,
  ContextWallClock,
  GrooveFeatures,
  LoudnessMeter,
  MelFrontend,
  MoodFeatures,
  PipelineIntake,
  ShiftedCausalLocalMax,
  ShowDirector,
  ShowPipeline,
  SpectralFeatures,
  StructureFeatures,
  Timeline,
} from '@autovj/core';
import type { ModelManifest, OrtBackend, PipelineSink } from '@autovj/core';
import { gpuRings } from './gpuRings';
import type { ControlToWorker, WorkerToControl } from './protocol';

const MAX_BACKLOG = 86;
const scope = self as unknown as { postMessage(msg: unknown): void; onmessage: ((e: MessageEvent) => void) | null };
/** Direct low-latency channel to the output window: bypasses the control main thread. */
const liveChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('autovj-live') : null;
/** Syncs beat-level smoothed energy to the dedicated fast-path envelope worker. */
const envSyncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('autovj-env-sync') : null;
let fastEnv = false;
let demoActive = false;
let lastSyncEnergy = -1;

function post(msg: WorkerToControl): void {
  scope.postMessage(msg);
}

function postLive(msg: WorkerToControl): void {
  liveChannel?.postMessage({ ...msg, t: msg.type });
  scope.postMessage(msg);
}

function postError(err: unknown): void {
  post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
}

let pipeline: ShowPipeline | null = null;
let intake: PipelineIntake | null = null;
let initialized = false;
let audioPort: MessagePort | null = null;
/** Latest worklet origin, settings and catalog seen before the pipeline existed. */
let earlyOrigin: number | null = null;
let earlySettings: Extract<ControlToWorker, { type: 'settings' }> | null = null;
let earlyCatalog: Extract<ControlToWorker, { type: 'catalog' }> | null = null;
/**
 * performance.now() counts from this worker's own start, not the page's. With
 * the page's performance.timeOrigin from `init`, this is the offset that puts
 * every time the worker emits on the control page's clock.
 */
let clockSkewMs = 0;

function nowMs(): number {
  return performance.now() + clockSkewMs;
}

async function fetchWithProgress(url: string, track: boolean): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`fetch ${url}: HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length') ?? 0);
  if (!response.body || total === 0) return response.arrayBuffer();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (track) post({ type: 'progress', value: received / total });
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out.buffer;
}

type Ort = typeof OrtWeb;
type Init = Extract<ControlToWorker, { type: 'init' }>;

async function loadOrt(webgpu: boolean): Promise<Ort> {
  const ort = (webgpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')) as unknown as Ort;
  ort.env.wasm.wasmPaths = `${import.meta.env.BASE_URL}ort/`;
  ort.env.wasm.numThreads = 1;
  return ort;
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: object): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter({ powerPreference: 'high-performance' })) !== null;
  } catch {
    return false;
  }
}

/** A session and the backend the model runner drives it through. */
async function openSession(
  msg: Init,
  manifest: ModelManifest,
  modelBuffer: ArrayBuffer,
): Promise<{ backend: OrtBackend; kind: 'wasm' | 'webgpu'; note?: string }> {
  let note: string | undefined;
  if (msg.webgpu) {
    if (await hasWebGpu()) {
      try {
        const ort = await loadOrt(true);
        ort.env.webgpu.powerPreference = 'high-performance';
        const location = Object.fromEntries(
          manifest.outputs.map((o) => [o.name, o.name === 'logits' ? 'cpu' : 'gpu-buffer'] as const),
        );
        const session = await ort.InferenceSession.create(modelBuffer, {
          executionProviders: ['webgpu'],
          preferredOutputLocation: location,
        });
        const device = (await ort.env.webgpu.device) as unknown as Parameters<typeof gpuRings>[1];
        return {
          kind: 'webgpu',
          backend: {
            run: async (feeds) =>
              (await session.run(feeds as Record<string, OrtWeb.Tensor>)) as unknown as Record<
                string,
                { data: Float32Array; dims: readonly number[] }
              >,
            tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
            device: gpuRings(ort as unknown as Parameters<typeof gpuRings>[0], device),
            release: (t) => (t as OrtWeb.Tensor).dispose(),
          },
        };
      } catch (err) {
        note = `WebGPU session failed (${err instanceof Error ? err.message : String(err)}); running on wasm`;
      }
    } else {
      note = 'no WebGPU adapter in this browser; running on wasm';
    }
  }
  const ort = await loadOrt(false);
  const session = await ort.InferenceSession.create(modelBuffer, { executionProviders: ['wasm'] });
  return {
    kind: 'wasm',
    note,
    backend: {
      run: async (feeds) =>
        (await session.run(feeds as Record<string, OrtWeb.Tensor>)) as unknown as Record<
          string,
          { data: Float32Array; dims: readonly number[] }
        >,
      tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    },
  };
}

/** The requested model, or the shipped one when the requested one was never exported. */
async function fetchModel(msg: Init): Promise<{ manifest: ModelManifest; model: ArrayBuffer; note?: string }> {
  const load = async (manifestUrl: string, modelUrl: string) => {
    const manifest = JSON.parse(new TextDecoder().decode(await fetchWithProgress(manifestUrl, false))) as ModelManifest;
    const model = await fetchWithProgress(modelUrl, true);
    // A dev server answers a missing file with its index page.
    if (model.byteLength !== manifest.bytes) throw new Error(`${modelUrl}: ${model.byteLength} bytes, expected ${manifest.bytes}`);
    return { manifest, model };
  };
  try {
    return await load(msg.manifestUrl, msg.modelUrl);
  } catch (err) {
    if (!msg.fallbackManifestUrl || !msg.fallbackModelUrl) throw err;
    const note = 'The requested model is not available; using the default model';
    return { ...(await load(msg.fallbackManifestUrl, msg.fallbackModelUrl)), note };
  }
}

/** The pipeline over one backend; throws when the backend's buffers cannot be made. */
function makePipeline(backend: OrtBackend, manifest: ModelManifest, fbanks: Float32Array): ShowPipeline {
  const director = new ShowDirector(undefined, null, Date.now() & 0xffff);
  const sink: PipelineSink = {
    grid: (m) => postLive(m),
    env: (m) => {
      if (fastEnv && !demoActive) {
        post(m);
        if (Math.abs(m.energy - lastSyncEnergy) > 0.005) {
          lastSyncEnergy = m.energy;
          envSyncChannel?.postMessage({ type: 'energy', value: m.energy });
        }
        return;
      }
      postLive(m);
    },
    mod: (m) => postLive(m),
    cue: (m) => postLive(m),
    midi: (m) => post(m),
    stat: (m) => post(m),
  };
  return new ShowPipeline(
    {
      mel: new MelFrontend(fbanks),
      model: new BeatModelStep(backend, manifest),
      sclm: new ShiftedCausalLocalMax({
        fps: manifest.fps,
        shift: manifest.labelShift,
        lookahead: manifest.lookahead,
        beatThreshold: manifest.beatThreshold,
        downbeatThreshold: manifest.downbeatThreshold,
        beatCooldown: manifest.beatCooldownFrames,
        downbeatCooldown: manifest.downbeatCooldownFrames,
      }),
      envelopes: new BandEnvelopes(manifest.sampleRate),
      spectral: new SpectralFeatures(),
      structure: new StructureFeatures(),
      loudness: new LoudnessMeter(manifest.sampleRate),
      chroma: new ChromaKey(manifest.sampleRate, manifest.nFft, manifest.fps),
      groove: new GrooveFeatures(),
      novelty: new BarNovelty(),
      mood: new MoodFeatures(),
      wall: new ContextWallClock(),
      clock: new BeatClock(),
      director,
      timeline: new Timeline(),
    },
    sink,
    () => nowMs() / 1000,
  );
}

async function init(msg: Init): Promise<void> {
  if (initialized) {
    msg.port.close();
    return;
  }
  initialized = true;
  if (typeof msg.timeOrigin === 'number') clockSkewMs = performance.timeOrigin - msg.timeOrigin;
  audioPort = msg.port;
  if (msg.envPort) {
    fastEnv = true;
    audioPort.postMessage({ type: 'envPort', port: msg.envPort }, [msg.envPort]);
  }
  audioPort.onmessage = (event: MessageEvent) => {
    const data = event.data as { type: string; samples?: Float32Array; pos?: number; contextTime?: number };
    if (data.type === 'origin' && typeof data.contextTime === 'number') {
      if (intake) intake.origin(data.contextTime);
      else earlyOrigin = data.contextTime;
      return;
    }
    // Audio that arrives while the model is still loading is dropped; the
    // pipeline rebases on whatever quantum it sees first.
    if (data.type === 'q' && data.samples && typeof data.pos === 'number') {
      intake?.quantum(data.samples, data.pos, nowMs());
    }
  };
  audioPort.start();

  try {
    const [loaded, fbankBuffer] = await Promise.all([fetchModel(msg), fetchWithProgress(msg.melUrl, false)]);
    const { manifest } = loaded;
    const fbanks = new Float32Array(fbankBuffer);
    let opened = await openSession(msg, manifest, loaded.model);
    let built: ShowPipeline;
    try {
      built = makePipeline(opened.backend, manifest, fbanks);
    } catch (err) {
      // The session opened but its device buffers did not: the rings are made
      // by the pipeline, so the fallback has to happen here, not in openSession.
      if (opened.kind !== 'webgpu') throw err;
      const reason = err instanceof Error ? err.message : String(err);
      opened = await openSession({ ...msg, webgpu: false }, manifest, loaded.model);
      opened.note = [opened.note, `WebGPU buffers failed (${reason}); running on wasm`]
        .filter(Boolean)
        .join('; ');
      built = makePipeline(opened.backend, manifest, fbanks);
    }
    const note = [loaded.note, opened.note].filter(Boolean).join('; ');
    post({ type: 'analysis', backend: opened.kind, model: manifest.name, ...(note ? { note } : {}) });
    pipeline = built;
    if (earlyOrigin !== null) pipeline.setOrigin(earlyOrigin);
    if (earlySettings) pipeline.applySettings(earlySettings);
    if (earlyCatalog) pipeline.setCatalog(earlyCatalog.scenes);
    intake = new PipelineIntake(pipeline, MAX_BACKLOG, postError);
    pipeline.markReady();
    post({
      type: 'stat',
      ready: true,
      stepMsP50: 0,
      stepMsP95: 0,
      leadMsP50: 0,
      backlog: 0,
    });
    // Alarms are scheduled ahead of their due time (MIDI ticks by 12 ms, the
    // missed-beat alarm by 25 ms), so a 10 ms poll still hands every one over
    // early; pushQuantum polls after each quantum as well.
    setInterval(() => pipeline?.poll(), 10);
  } catch (err) {
    postError(err);
  }
}

scope.onmessage = (event: MessageEvent) => {
  const msg = event.data as ControlToWorker;
  if (!pipeline && msg.type !== 'init') {
    // The page sends these once, right after init, while the model still loads.
    if (msg.type === 'settings') earlySettings = msg;
    else if (msg.type === 'catalog') earlyCatalog = msg;
    return;
  }
  switch (msg.type) {
    case 'init':
      void init(msg);
      break;
    case 'reset':
      // Through the audio queue: after the quantum in flight, dropping the
      // quanta queued before it.
      intake?.reset();
      break;
    case 'settings':
      pipeline?.applySettings(msg);
      break;
    case 'catalog':
      pipeline?.setCatalog(msg.scenes);
      break;
    case 'midi':
      pipeline?.onMidi(msg.status, msg.data);
      break;
    case 'command':
      pipeline?.command(msg.cmd);
      break;
    case 'cutTo':
      if (typeof msg.sceneId === 'string') pipeline?.cutTo(msg.sceneId);
      break;
    case 'transition':
      if (typeof msg.fx === 'string' && Number.isFinite(msg.beats)) pipeline?.transitionNow(msg.fx, msg.beats);
      break;
    case 'showpieceStart':
      if (typeof msg.id === 'string') pipeline?.startShowpiece(msg.id, msg.autoAdvance ?? true, msg.initialAct ?? 0);
      break;
    case 'showpieceStep':
      pipeline?.stepShowpiece(msg.target, msg.quantize ?? false, msg.id ?? 'rex-extinction');
      break;
    case 'showpieceStop':
      pipeline?.stopShowpiece(msg.smooth ?? false);
      break;
    case 'showpieceAuto':
      pipeline?.setShowpieceAutoAdvance(msg.on);
      break;
    case 'demo':
      demoActive = msg.on;
      if (msg.on) pipeline?.startDemo();
      else pipeline?.stopDemo();
      break;
    default:
      break;
  }
};

export type { ControlToWorker, WorkerToControl };
