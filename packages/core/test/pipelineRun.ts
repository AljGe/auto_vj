/** Runs a fixture through the real ShowPipeline (ONNX model on CPU) and records what it sends. */
import { expect } from 'vitest';
import * as ort from 'onnxruntime-node';
import { BeatClock } from '../src/clock/beatClock';
import { Timeline } from '../src/clock/timeline';
import { ContextWallClock } from '../src/clock/wall';
import { DEFAULT_DIRECTOR_CONFIG } from '../src/director/defaults';
import { ShowDirector, type CatalogScene } from '../src/director/director';
import { DEFAULT_SHOW_SETTINGS, type Cue, type CueMsg, type GridMsg } from '../src/director/types';
import { BandEnvelopes } from '../src/features/envelopes';
import { BarNovelty } from '../src/features/novelty';
import { ChromaKey } from '../src/features/chroma';
import { GrooveFeatures } from '../src/features/groove';
import { LoudnessMeter } from '../src/features/loudness';
import { MoodFeatures } from '../src/features/mood';
import { SpectralFeatures } from '../src/features/spectral';
import { StructureFeatures } from '../src/features/structure';
import { MelFrontend } from '../src/mel/frontend';
import { BeatModelStep, type ModelManifest, type OrtBackend } from '../src/model/runner';
import { ShiftedCausalLocalMax } from '../src/model/sclm';
import { ShowPipeline } from '../src/pipeline';
import { fixturePath, modelPath, readF32, readJson, readWav } from './helpers';

export interface Truth {
  bpm: number;
  meter: number;
  beats: number[];
  downbeats: number[];
}

const SCENES = [
  { id: 'amb', tags: ['AMBIENT' as const] },
  { id: 'gro', tags: ['GROOVE' as const] },
  { id: 'bld', tags: ['BUILDUP' as const] },
  { id: 'drp', tags: ['DROP' as const] },
];

let sessionPromise: Promise<ort.InferenceSession> | null = null;
function session(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(modelPath('beat_this_live_zero.onnx'), {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
    });
  }
  return sessionPromise;
}

export interface BeatRecord {
  beatWall: number;
  bpm: number;
  meter: number;
  period: number;
  locked: boolean;
  downbeat: boolean;
  detected: boolean;
  state: string;
}

/** The director's drop forecast as each mod carried it. */
export interface ForecastEntry {
  now: number;
  dropAt?: number;
  conf: number;
}

/** A state the director entered: `now` is when the pipeline said so (processing time = audio time here). */
export interface StateEntry {
  now: number;
  state: string;
}

type CueOf<K extends Cue['kind']> = Extract<Cue, { kind: K }>;

export function ofKind<K extends Cue['kind']>(cues: CueMsg[], kind: K): (CueOf<K> & { at: number })[] {
  return cues.filter((c) => c.cue.kind === kind).map((c) => ({ ...(c.cue as CueOf<K>), at: c.at }));
}

export async function runTrack(
  name: string,
  opts: { offsetMs?: number; collect?: boolean; degrade?: (samples: Float32Array) => Float32Array; scenes?: CatalogScene[] } = {},
): Promise<{
  beats: BeatRecord[];
  cues: CueMsg[];
  clock: BeatClock;
  grids: GridMsg[];
  states: StateEntry[];
  forecasts: ForecastEntry[];
}> {
  const fbanks = readF32(modelPath('mel_fbanks.f32'));
  const manifest = readJson<ModelManifest>(modelPath('beat_this_live_zero.json'));
  const wav = readWav(fixturePath(`${name}.wav`));
  expect(wav.sampleRate).toBe(22050);
  const samples = opts.degrade ? opts.degrade(wav.samples) : wav.samples;
  const ort_session = await session();
  const backend: OrtBackend = {
    run: async (feeds) =>
      (await ort_session.run(feeds as Record<string, ort.Tensor>)) as unknown as Record<
        string,
        { data: Float32Array; dims: readonly number[] }
      >,
    tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
  };

  const clock = new BeatClock();
  let nowSec = 0;
  const beats: BeatRecord[] = [];
  const cues: CueMsg[] = [];
  const grids: GridMsg[] = [];
  const states: StateEntry[] = [];
  const forecasts: ForecastEntry[] = [];
  let pendingState = 'GROOVE';
  const collect = opts.collect ?? true;
  const pipeline = new ShowPipeline(
    {
      mel: new MelFrontend(fbanks),
      model: new BeatModelStep(backend, manifest),
      sclm: new ShiftedCausalLocalMax({
        fps: 50,
        shift: 3,
        lookahead: 1,
        beatThreshold: 1,
        downbeatThreshold: 1,
        beatCooldown: 5,
        downbeatCooldown: 10,
      }),
      envelopes: new BandEnvelopes(22050),
      spectral: new SpectralFeatures(),
      structure: new StructureFeatures(),
      loudness: new LoudnessMeter(22050),
      chroma: new ChromaKey(22050, 1024, 50),
      groove: new GrooveFeatures(),
      novelty: new BarNovelty(),
      mood: new MoodFeatures(),
      wall: new ContextWallClock(),
      clock,
      director: new ShowDirector(DEFAULT_DIRECTOR_CONFIG, null, 11),
      timeline: new Timeline(),
    },
    {
      grid: (m) => {
        if (!collect) return;
        grids.push(m);
        if (m.beat) {
          beats.push({
            beatWall: m.beatWall,
            bpm: m.bpm,
            meter: m.meter,
            period: m.period,
            locked: m.locked,
            downbeat: m.downbeat,
            detected: m.detected,
            state: pendingState,
          });
        }
      },
      env: () => undefined,
      mod: (m) => {
        if (collect) forecasts.push({ now: nowSec, dropAt: m.dropAt, conf: m.dropConf ?? 0 });
        if (m.state !== pendingState) states.push({ now: nowSec, state: m.state });
        pendingState = m.state;
      },
      cue: (m) => {
        if (collect) cues.push(m);
      },
      midi: () => undefined,
      stat: () => undefined,
    },
    () => nowSec,
  );
  pipeline.setOrigin(0);
  pipeline.markReady();
  pipeline.applySettings({ ...DEFAULT_SHOW_SETTINGS, visualOffsetMs: opts.offsetMs ?? 0, midiClockOut: false });
  pipeline.setCatalog(opts.scenes ?? SCENES);

  for (let pos = 0; pos < samples.length; pos += 128) {
    const end = Math.min(pos + 128, samples.length);
    nowSec = end / 22050;
    await pipeline.pushQuantum(samples.subarray(pos, end), pos);
  }
  await pipeline.reset();
  return { beats, cues, clock, grids, states, forecasts };
}

export function fMeasure(truth: number[], detected: number[], tol = 0.07): { f: number; matched: number[] } {
  const used = new Set<number>();
  const matched: number[] = [];
  for (const t of truth) {
    let best = -1;
    let bestDist = Infinity;
    for (let j = 0; j < detected.length; j++) {
      if (used.has(j)) continue;
      const d = Math.abs(detected[j] - t);
      if (d < bestDist) {
        bestDist = d;
        best = j;
      }
    }
    if (best >= 0 && bestDist <= tol) {
      used.add(best);
      matched.push(t);
    }
  }
  const precision = detected.length > 0 ? matched.length / detected.length : 0;
  const recall = truth.length > 0 ? matched.length / truth.length : 0;
  const f = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { f, matched };
}

