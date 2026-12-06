/**
 * Analysis worker: owns the ONNX session and the whole @autovj/core pipeline.
 * No ML runs on any render thread; show timing never depends on rAF.
 */

import * as ort from 'onnxruntime-web/wasm';
import {
  BandEnvelopes,
  BeatClock,
  BeatModelStep,
  ContextWallClock,
  MelFrontend,
  PipelineIntake,
  ShiftedCausalLocalMax,
  ShowDirector,
  ShowPipeline,
  SpectralFeatures,
  StructureFeatures,
  Timeline,
} from '@autovj/core';
import type { ModelManifest, OrtBackend, PipelineSink } from '@autovj/core';
import type { ControlToWorker, WorkerToControl } from './protocol';

ort.env.wasm.wasmPaths = '/ort/';
ort.env.wasm.numThreads = 1;

const MAX_BACKLOG = 86;
const scope = self as unknown as { postMessage(msg: unknown): void; onmessage: ((e: MessageEvent) => void) | null };

function post(msg: WorkerToControl): void {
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

async function init(msg: Extract<ControlToWorker, { type: 'init' }>): Promise<void> {
  if (initialized) {
    msg.port.close();
    return;
  }
  initialized = true;
  if (typeof msg.timeOrigin === 'number') clockSkewMs = performance.timeOrigin - msg.timeOrigin;
  audioPort = msg.port;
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
    const [manifestBuffer, fbankBuffer, modelBuffer] = await Promise.all([
      fetchWithProgress(msg.manifestUrl, false),
      fetchWithProgress(msg.melUrl, false),
      fetchWithProgress(msg.modelUrl, true),
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(manifestBuffer)) as ModelManifest;
    const fbanks = new Float32Array(fbankBuffer);
    const session = await ort.InferenceSession.create(modelBuffer, { executionProviders: ['wasm'] });
    const backend: OrtBackend = {
      run: async (feeds) =>
        (await session.run(feeds as Record<string, ort.Tensor>)) as unknown as Record<
          string,
          { data: Float32Array; dims: readonly number[] }
        >,
      tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    };
    const director = new ShowDirector(undefined, null, Date.now() & 0xffff);
    const sink: PipelineSink = {
      grid: (m) => post(m),
      env: (m) => post(m),
      mod: (m) => post(m),
      cue: (m) => post(m),
      midi: (m) => post(m),
      stat: (m) => post(m),
    };
    pipeline = new ShowPipeline(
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
        wall: new ContextWallClock(),
        clock: new BeatClock(),
        director,
        timeline: new Timeline(),
      },
      sink,
      () => nowMs() / 1000,
    );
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
    setInterval(() => pipeline?.poll(), 4);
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
    case 'demo':
      if (msg.on) pipeline?.startDemo();
      else pipeline?.stopDemo();
      break;
    default:
      break;
  }
};

export type { ControlToWorker, WorkerToControl };
