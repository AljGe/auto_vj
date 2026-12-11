/**
 * ShowPipeline behaviour with a scripted model step: stream rebasing, resets
 * racing the model, MIDI clock out/in, demo isolation and envelope timing.
 */
import { describe, expect, it } from 'vitest';
import { BeatClock } from '../src/clock/beatClock';
import { Timeline } from '../src/clock/timeline';
import { ContextWallClock } from '../src/clock/wall';
import { DEFAULT_DIRECTOR_CONFIG } from '../src/director/defaults';
import { ShowDirector } from '../src/director/director';
import {
  DEFAULT_SHOW_SETTINGS,
  type BeatFeatures,
  type CueMsg,
  type EnvMsg,
  type GridMsg,
  type MidiMsg,
  type ModMsg,
  type ShowSettings,
} from '../src/director/types';
import { BandEnvelopes } from '../src/features/envelopes';
import { BarNovelty } from '../src/features/novelty';
import { ChromaKey } from '../src/features/chroma';
import { GrooveFeatures } from '../src/features/groove';
import { LoudnessMeter } from '../src/features/loudness';
import { MoodFeatures } from '../src/features/mood';
import { SpectralFeatures } from '../src/features/spectral';
import { StructureFeatures } from '../src/features/structure';
import { HOP, MAX_GAP, MelFrontend, N_BINS, N_MELS, SAMPLE_RATE } from '../src/mel/frontend';
import type { BeatStepper } from '../src/model/runner';
import { ShiftedCausalLocalMax } from '../src/model/sclm';
import { PipelineIntake, ShowPipeline } from '../src/pipeline';

const QUANTUM = 128;
const FRAME = HOP / SAMPLE_RATE;
/** A logit peak at frame p is reported as a beat at (p + SHIFT) frames. */
const SHIFT = 3;

interface Deferred {
  k: number;
  resolve: (v: [number, number]) => void;
}

interface Rig {
  pipeline: ShowPipeline;
  clock: BeatClock;
  grids: GridMsg[];
  envs: EnvMsg[];
  cues: { msg: CueMsg; now: number }[];
  mods: { msg: ModMsg; now: number }[];
  midi: { msg: MidiMsg; now: number }[];
  steps: number[];
  /** Features of every announced beat, in order. */
  features: BeatFeatures[];
  modelResets: () => number;
  /** Stream-frame peaks: beat logit high at these frames, downbeat at the flagged ones. */
  beats: Map<number, boolean>;
  held: Deferred[];
  hold: boolean;
  now: number;
}

function makeRig(settings: Partial<ShowSettings> = {}): Rig {
  let resets = 0;
  const rig = {
    grids: [],
    envs: [],
    cues: [],
    mods: [],
    midi: [],
    steps: [],
    features: [],
    beats: new Map<number, boolean>(),
    held: [],
    hold: false,
    now: 0,
    modelResets: () => resets,
  } as unknown as Rig;
  const model: BeatStepper = {
    step: (_frame, k) => {
      rig.steps.push(k);
      const flag = rig.beats.get(k);
      const out: [number, number] = [flag === undefined ? -5 : 5, flag ? 5 : -5];
      if (!rig.hold) return Promise.resolve(out);
      return new Promise((resolve) => rig.held.push({ k, resolve }));
    },
    reset: () => {
      resets++;
    },
  };
  rig.clock = new BeatClock();
  const structure = new StructureFeatures();
  const structureOnBeat = structure.onBeat.bind(structure);
  structure.onBeat = (t, period) => {
    const f = structureOnBeat(t, period);
    rig.features.push(f);
    return f;
  };
  rig.pipeline = new ShowPipeline(
    {
      mel: new MelFrontend(new Float32Array(N_BINS * N_MELS).fill(0.01)),
      model,
      sclm: new ShiftedCausalLocalMax({
        fps: 50,
        shift: 3,
        lookahead: 1,
        beatThreshold: 1,
        downbeatThreshold: 1,
        beatCooldown: 5,
        downbeatCooldown: 10,
      }),
      envelopes: new BandEnvelopes(SAMPLE_RATE),
      spectral: new SpectralFeatures(),
      structure,
      loudness: new LoudnessMeter(SAMPLE_RATE),
      chroma: new ChromaKey(SAMPLE_RATE, 1024, 50),
      groove: new GrooveFeatures(),
      novelty: new BarNovelty(),
      mood: new MoodFeatures(),
      wall: new ContextWallClock(),
      clock: rig.clock,
      director: new ShowDirector(DEFAULT_DIRECTOR_CONFIG, null, 7),
      timeline: new Timeline(),
    },
    {
      grid: (m) => rig.grids.push(m),
      env: (m) => rig.envs.push(m),
      mod: (m) => rig.mods.push({ msg: m, now: rig.now }),
      cue: (m) => rig.cues.push({ msg: m, now: rig.now }),
      midi: (m) => rig.midi.push({ msg: m, now: rig.now }),
      stat: () => undefined,
    },
    () => rig.now,
  );
  rig.pipeline.applySettings({ ...DEFAULT_SHOW_SETTINGS, midiClockOut: false, ...settings });
  rig.pipeline.setCatalog([
    { id: 'a', tags: ['GROOVE'] },
    { id: 'amb', tags: ['AMBIENT'] },
    { id: 'bld', tags: ['BUILDUP'] },
    { id: 'drp', tags: ['DROP'] },
    { id: 'pk1', tags: ['PEAK'] },
    { id: 'pk2', tags: ['PEAK'] },
    { id: 'cool', tags: ['COOLDOWN'] },
  ]);
  rig.pipeline.markReady();
  return rig;
}

/**
 * Feed `seconds` of silence as worklet quanta starting at worklet position
 * `pos`, with the wall clock equal to context time (`origin` + position).
 */
async function run(rig: Rig, pos: number, seconds: number, origin = 0, each?: (now: number) => void): Promise<number> {
  const end = pos + Math.round(seconds * SAMPLE_RATE);
  const block = new Float32Array(QUANTUM);
  for (; pos < end; pos += QUANTUM) {
    rig.now = origin + (pos + QUANTUM) / SAMPLE_RATE;
    each?.(rig.now);
    await rig.pipeline.pushQuantum(block, pos);
  }
  return pos;
}

/** Schedule beats every `period` seconds from `from` (stream seconds); returns their reported times. */
function script(rig: Rig, from: number, period: number | ((i: number) => number), count: number, meter = 4): number[] {
  const times: number[] = [];
  let t = from;
  for (let i = 0; i < count; i++) {
    const label = Math.round(t / FRAME);
    rig.beats.set(label - SHIFT, i % meter === 0);
    times.push(label * FRAME);
    t += typeof period === 'number' ? period : period(i);
  }
  return times;
}

function countedBeats(grids: GridMsg[]): Map<number, GridMsg> {
  const byIndex = new Map<number, GridMsg>();
  for (const g of grids) if (g.locked) byIndex.set(g.beatIndex, g);
  return byIndex;
}

describe('ShowPipeline stream handling', () => {
  it('rebases on the first quantum after a reset instead of catching up', async () => {
    const rig = makeRig();
    script(rig, 1, 0.5, 6);
    let pos = await run(rig, 0, 4);
    const before = rig.steps.length;
    expect(before).toBeGreaterThan(190);

    // The worklet never hears about the reset: its position keeps counting.
    await rig.pipeline.reset();
    pos += 5 * 60 * SAMPLE_RATE;
    rig.steps.length = 0;
    rig.grids.length = 0;
    rig.beats.clear();
    const times = script(rig, 1, 0.5, 6);
    const base = pos;
    await run(rig, pos, 4);

    expect(rig.steps.length).toBeLessThanOrEqual(200);
    expect(rig.steps[0]).toBe(0);
    expect(rig.steps).toEqual(rig.steps.map((_, i) => i));
    const walls = rig.grids.filter((g) => g.detected).map((g) => g.beatWall);
    expect(walls.length).toBe(6);
    walls.forEach((w, i) => expect(w).toBeCloseTo(base / SAMPLE_RATE + times[i], 6));
    // Beats are still announced ahead of time.
    expect(rig.grids.every((g) => g.locked === false || g.beatWall > 0)).toBe(true);
  });

  it('restarts the stream on a large forward hole without a reset', async () => {
    const rig = makeRig();
    script(rig, 1, 0.5, 4);
    const pos = await run(rig, 0, 3);
    const resets = rig.modelResets();
    rig.steps.length = 0;
    rig.grids.length = 0;
    rig.beats.clear();
    const base = pos + 90 * SAMPLE_RATE;
    const times = script(rig, 0.5, 0.5, 4);
    await run(rig, base, 3);
    expect(rig.modelResets()).toBe(resets + 1);
    expect(rig.steps[0]).toBe(0);
    expect(rig.steps.length).toBeLessThanOrEqual(150);
    const walls = rig.grids.filter((g) => g.detected).map((g) => g.beatWall);
    expect(walls.length).toBe(4);
    walls.forEach((w, i) => expect(w).toBeCloseTo(base / SAMPLE_RATE + times[i], 6));
  });

  it('drops the level history on a forward hole', async () => {
    const firstBeatLevel = async (loudPrefix: boolean): Promise<number> => {
      const rig = makeRig();
      const loud = new Float32Array(QUANTUM).fill(0.5);
      const quiet = new Float32Array(QUANTUM).fill(0.001);
      let pos = 0;
      if (loudPrefix) {
        for (let i = 0; i < 200; i++) {
          rig.now = (pos + QUANTUM) / SAMPLE_RATE;
          await rig.pipeline.pushQuantum(loud, pos);
          pos += QUANTUM;
        }
        // A hole larger than MAX_GAP restarts the stream.
        pos += MAX_GAP + QUANTUM;
      }
      // Frame indices restart at 0 after a hole, so the beat is stream-relative.
      rig.beats.set(Math.round(1 / FRAME) - SHIFT, false);
      const end = pos + 2 * SAMPLE_RATE;
      for (; pos < end; pos += QUANTUM) {
        rig.now = (pos + QUANTUM) / SAMPLE_RATE;
        await rig.pipeline.pushQuantum(quiet, pos);
      }
      expect(rig.features.length).toBeGreaterThan(0);
      return rig.features[0].levelDb;
    };
    const quietOnly = await firstBeatLevel(false);
    const afterHole = await firstBeatLevel(true);
    // The loud block before the hole must not lift the quiet block's level.
    expect(Math.abs(afterHole - quietOnly)).toBeLessThan(1);
  });

  it('follows a worklet restart: position back to 0 with a new origin', async () => {
    const rig = makeRig();
    script(rig, 1, 0.5, 4);
    await run(rig, 0, 3);
    rig.steps.length = 0;
    rig.grids.length = 0;
    rig.beats.clear();
    const origin = 40;
    rig.pipeline.setOrigin(origin);
    const times = script(rig, 0.5, 0.5, 4);
    await run(rig, 0, 3, origin);
    expect(rig.steps[0]).toBe(0);
    const walls = rig.grids.filter((g) => g.detected).map((g) => g.beatWall);
    expect(walls.length).toBe(4);
    walls.forEach((w, i) => expect(w).toBeCloseTo(origin + times[i], 6));
  });

  it('keeps wall times right when the position restarts without a new origin', async () => {
    const rig = makeRig();
    const pos = await run(rig, 0, 3);
    rig.grids.length = 0;
    rig.steps.length = 0;
    // Same context, sample count restarted: context time of sample 0 is now pos / SR.
    const times = script(rig, 0.5, 0.5, 4);
    await run(rig, 0, 3, pos / SAMPLE_RATE);
    expect(rig.steps[0]).toBe(0);
    const walls = rig.grids.filter((g) => g.detected).map((g) => g.beatWall);
    expect(walls.length).toBe(4);
    walls.forEach((w, i) => expect(w).toBeCloseTo(pos / SAMPLE_RATE + times[i], 6));
  });

  it('drops the step in flight when a reset races it', async () => {
    const rig = makeRig();
    await run(rig, 0, 1);
    rig.hold = true;
    rig.steps.length = 0;
    rig.beats.clear();
    // Push until a frame is waiting on the model.
    let pos = Math.round(1 * SAMPLE_RATE);
    pos += QUANTUM - (pos % QUANTUM || QUANTUM);
    const block = new Float32Array(QUANTUM);
    let inflight: Promise<void> | null = null;
    while (rig.held.length === 0) {
      rig.now = (pos + QUANTUM) / SAMPLE_RATE;
      inflight = rig.pipeline.pushQuantum(block, pos);
      pos += QUANTUM;
      if (rig.held.length === 0) await inflight;
    }
    const stale = rig.held.shift()!;
    await rig.pipeline.reset();
    const gridsBefore = rig.grids.length;
    // The stale step answers with a beat-sized logit after the reset.
    stale.resolve([9, 9]);
    await inflight;
    rig.hold = false;
    rig.steps.length = 0;
    const times = script(rig, 0.5, 0.5, 3);
    const base = pos;
    await run(rig, pos, 2.5);
    expect(rig.steps).toEqual(rig.steps.map((_, i) => i));
    const detected = rig.grids.slice(gridsBefore).filter((g) => g.detected);
    expect(detected.map((g) => g.beatWall)).toEqual(times.map((t) => expect.closeTo(base / SAMPLE_RATE + t, 6)));
  });

  it('serializes resets with audio and drops the quanta queued before one', async () => {
    const rig = makeRig();
    const intake = new PipelineIntake(rig.pipeline, 8);
    rig.hold = true;
    const block = () => new Float32Array(QUANTUM);
    // Six quanta: the fifth completes frame 0, which then waits on the model.
    for (let i = 0; i < 6; i++) intake.quantum(block(), i * QUANTUM, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rig.held.length).toBe(1);
    const envsBefore = rig.envs.length;
    const resetsBefore = rig.modelResets();
    intake.reset();
    // The reset waits for the quantum in flight.
    expect(rig.modelResets()).toBe(resetsBefore);
    intake.quantum(block(), 1_000_000, 0);
    rig.hold = false;
    rig.held.shift()!.resolve([-5, -5]);
    await intake.idle();
    expect(rig.modelResets()).toBe(resetsBefore + 1);
    // Quantum 6 predates the reset and is gone; only the one after it ran.
    expect(rig.envs.length).toBe(envsBefore + 1);
    expect(rig.steps).toEqual([0]);
  });

  it('drops a backlog instead of working through it', async () => {
    const rig = makeRig();
    const intake = new PipelineIntake(rig.pipeline, 8);
    rig.hold = true;
    for (let i = 0; i < 40; i++) intake.quantum(new Float32Array(QUANTUM), i * QUANTUM, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    rig.hold = false;
    rig.held.shift()!.resolve([-5, -5]);
    await intake.idle();
    // 5 quanta up to the held frame, then at most the 8 newest.
    expect(rig.envs.length).toBeLessThanOrEqual(13);
  });

  it('drops the quanta queued before a new origin', async () => {
    const rig = makeRig();
    const intake = new PipelineIntake(rig.pipeline, 8);
    rig.hold = true;
    const block = () => new Float32Array(QUANTUM);
    // Six quanta: the fifth completes frame 0, which then waits on the model.
    for (let i = 0; i < 6; i++) intake.quantum(block(), i * QUANTUM, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rig.held.length).toBe(1);
    const envsBefore = rig.envs.length;
    intake.origin(10);
    intake.quantum(block(), 1_000_000, 0);
    rig.hold = false;
    rig.held.shift()!.resolve([-5, -5]);
    await intake.idle();
    // Quantum 6 belongs to the old timeline; only the one after the origin ran.
    expect(rig.envs.length).toBe(envsBefore + 1);
  });

  it('fills the slow feel fields on the beat features', async () => {
    const rig = makeRig();
    script(rig, 1, 0.5, 8);
    await run(rig, 0, 5);
    const withFeel = rig.mods.filter((m) => m.msg.feel !== undefined);
    expect(withFeel.length).toBeGreaterThan(0);
    const feel = withFeel[withFeel.length - 1].msg.feel!;
    for (const value of [feel.valence, feel.arousal, feel.energy, feel.pulseClarity, feel.syncopation]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(Number.isFinite(feel.key)).toBe(true);
    expect(Number.isFinite(feel.novelty)).toBe(true);
  });
});

describe('ShowPipeline MIDI clock out', () => {
  function checkTicks(rig: Rig, tolerance: number, late = 0.008): { ticks: number; beats: number } {
    const bytes = rig.midi.map((m) => m.msg.bytes[0]);
    expect(bytes[0]).toBe(0xfa);
    expect(bytes.filter((b) => b === 0xfa).length).toBe(1);
    expect(bytes.includes(0xfc)).toBe(false);
    const ticks = rig.midi.filter((m) => m.msg.bytes[0] === 0xf8);
    const beats = countedBeats(rig.grids);
    const lastIndex = Math.max(...beats.keys());
    // Start is sent on the beat that locks the clock (beat index 1): tick 24 * j
    // belongs on beat 1 + j, so every beat gets exactly 24 ticks.
    for (let j = 0; 1 + j <= lastIndex; j++) {
      const beat = beats.get(1 + j);
      expect(beat, `beat ${1 + j}`).toBeDefined();
      const tick = ticks[24 * j];
      expect(tick, `tick for beat ${1 + j}`).toBeDefined();
      expect(Math.abs(tick.msg.at! - beat!.beatWall)).toBeLessThan(tolerance);
    }
    expect(ticks.length).toBeGreaterThanOrEqual(24 * (lastIndex - 1) + 1);
    expect(ticks.length).toBeLessThanOrEqual(24 * (lastIndex + 1));
    for (let i = 1; i < ticks.length; i++) {
      const gap = ticks[i].msg.at! - ticks[i - 1].msg.at!;
      const tickLen = beats.get(lastIndex)!.period / 24;
      expect(gap).toBeGreaterThan(tickLen * 0.2);
      expect(gap).toBeLessThan(tickLen * 2.5);
    }
    // Handed over ahead of time, never more than the look-ahead plus one poll.
    for (const t of ticks) {
      expect(t.msg.at! - t.now).toBeLessThanOrEqual(0.0121);
      expect(t.msg.at! - t.now).toBeGreaterThan(-late);
    }
    return { ticks: ticks.length, beats: lastIndex };
  }

  for (const bpm of [128, 174]) {
    it(`sends exactly 24 ticks per beat at ${bpm} BPM with frame-quantized beat times`, async () => {
      const rig = makeRig({ midiClockOut: true, downbeatNote: false });
      // Beat times snap to 20 ms frames, so they jitter by up to +-10 ms around
      // the grid and are announced 11-17 ms ahead. A beat that lands a frame
      // later than predicted finds its tick already sent at the predicted time.
      script(rig, 0.5, 60 / bpm, 120);
      await run(rig, 0, 0.5 + (119.5 * 60) / bpm);
      const { beats } = checkTicks(rig, 0.0201);
      expect(beats).toBe(119);
    });
  }

  it('puts every 24th tick exactly on the beat when the beats are steady', async () => {
    const rig = makeRig({ midiClockOut: true, downbeatNote: false });
    script(rig, 0.5, 0.5, 60);
    await run(rig, 0, 0.5 + 59.5 * 0.5);
    const { beats } = checkTicks(rig, 1e-6);
    expect(beats).toBe(59);
    const ticks = rig.midi.filter((m) => m.msg.bytes[0] === 0xf8);
    for (let i = 1; i < 24 * 58; i++) {
      expect(ticks[i].msg.at! - ticks[i - 1].msg.at!).toBeCloseTo(0.5 / 24, 6);
    }
  });

  it('keeps 24 ticks per beat through a tempo ramp and missed beats', async () => {
    const rig = makeRig({ midiClockOut: true, downbeatNote: false });
    // 120 -> 140 BPM over 100 beats.
    const times = script(rig, 0.5, (i) => 60 / (120 + Math.min(20, i * 0.2)), 140);
    // Remove some beats: the missed-beat alarm has to fill them in.
    for (const i of [30, 31, 60, 95]) rig.beats.delete(Math.round(times[i] / FRAME) - SHIFT);
    await run(rig, 0, times[139] + 0.2);
    const { beats } = checkTicks(rig, 0.03, 0.02);
    expect(beats).toBe(139);
    expect(rig.grids.filter((g) => !g.detected && g.locked).length).toBe(4);
  });

  it('sends Stop when the clock unlocks and Start again on the next lock', async () => {
    const rig = makeRig({ midiClockOut: true });
    script(rig, 0.5, 0.5, 8);
    const resume = 0.5 + 8 * 0.5 + 12;
    script(rig, resume, 0.5, 8);
    await run(rig, 0, resume + 4.2);
    const kinds = rig.midi.map((m) => m.msg.bytes[0]).filter((b) => b === 0xfa || b === 0xfc);
    expect(kinds).toEqual([0xfa, 0xfc, 0xfa]);
    // No tick between Stop and the second Start.
    const stop = rig.midi.findIndex((m) => m.msg.bytes[0] === 0xfc);
    const restart = rig.midi.findIndex((m, i) => i > stop && m.msg.bytes[0] === 0xfa);
    expect(rig.midi.slice(stop + 1, restart).some((m) => m.msg.bytes[0] === 0xf8)).toBe(false);
    // Every note on has its note off, due 60 ms later.
    const on = rig.midi.filter((m) => m.msg.bytes[0] === 0x90);
    const off = rig.midi.filter((m) => m.msg.bytes[0] === 0x80);
    expect(on.length).toBeGreaterThan(1);
    expect(off.length).toBe(on.length);
  });

  it('stops when clock out is switched off', async () => {
    const rig = makeRig({ midiClockOut: true });
    script(rig, 0.5, 0.5, 20);
    const pos = await run(rig, 0, 4);
    rig.pipeline.applySettings({ ...DEFAULT_SHOW_SETTINGS, midiClockOut: false });
    const n = rig.midi.length;
    expect(rig.midi[n - 1].msg.bytes[0]).toBe(0xfc);
    await run(rig, pos, 4);
    expect(rig.midi.slice(n).filter((m) => m.msg.bytes[0] === 0xf8).length).toBe(0);
  });
});

describe('ShowPipeline MIDI clock in', () => {
  it('counts each bar once: ticks define beats, the model only the bar phase', async () => {
    const rig = makeRig();
    // 120 BPM: MIDI beats at 1.0, 1.5, ...; the audio's downbeat is every 4th
    // beat starting at 2.0 (model beats line up with the MIDI beats).
    script(rig, 2, 0.5, 40);
    let tick = 0;
    const tickAt = (n: number): number => 1 + (n * 0.5) / 24;
    rig.pipeline.onMidi(0xfa, []);
    await run(rig, 0, 20, 0, (now) => {
      while (tickAt(tick) <= now) {
        rig.now = tickAt(tick++);
        rig.pipeline.onMidi(0xf8, []);
      }
      rig.now = now;
    });
    const beats = [...countedBeats(rig.grids).values()].filter((g) => g.beatWall > 6);
    expect(beats.length).toBeGreaterThan(24);
    for (let i = 1; i < beats.length; i++) {
      const onDownbeat = Math.round((beats[i].beatWall - 2) / 0.5) % 4 === 0;
      expect(beats[i].barIndex - beats[i - 1].barIndex, `beat at ${beats[i].beatWall}`).toBe(onDownbeat ? 1 : 0);
      if (onDownbeat) expect(beats[i].barAnchorWall).toBeCloseTo(beats[i].beatWall, 6);
    }
    // First tick after Start is a beat.
    expect(rig.grids[0].beatWall).toBeCloseTo(1, 6);
  });
});

describe('ShowPipeline demo and envelopes', () => {
  it('keeps live audio away from the clock while the demo runs', async () => {
    const rig = makeRig();
    script(rig, 0.5, 0.4, 200);
    let pos = await run(rig, 0, 3);
    expect(rig.grids.length).toBeGreaterThan(3);
    rig.pipeline.startDemo();
    const t0 = rig.now;
    rig.grids.length = 0;
    rig.envs.length = 0;
    const stepsBefore = rig.steps.length;
    pos = await run(rig, pos, 6, 0, () => rig.pipeline.poll());
    // 128 BPM demo beats only, on the demo's own grid.
    const period = 60 / 128;
    expect(rig.steps.length).toBe(stepsBefore);
    expect(rig.grids.length).toBeGreaterThanOrEqual(11);
    for (const g of rig.grids) {
      const n = (g.beatWall - t0) / period;
      expect(Math.abs(n - Math.round(n))).toBeLessThan(1e-6);
      expect(g.period).toBeCloseTo(period, 6);
    }
    // One envelope stream: strictly increasing times, continuous energy.
    for (let i = 1; i < rig.envs.length; i++) {
      expect(rig.envs[i].wallTime).toBeGreaterThan(rig.envs[i - 1].wallTime);
      expect(Math.abs(rig.envs[i].energy - rig.envs[i - 1].energy)).toBeLessThan(0.05);
    }
    expect(rig.envs[rig.envs.length - 1].energy).toBeGreaterThan(0.6);
    expect(Math.max(...rig.envs.map((e) => e.energy))).toBeLessThanOrEqual(1);

    rig.pipeline.stopDemo();
    expect(rig.clock.snapshot(rig.now).locked).toBe(false);
    rig.grids.length = 0;
    rig.envs.length = 0;
    await run(rig, pos, 3, 0, () => rig.pipeline.poll());
    // Live again, from a fresh stream; no demo beats left over.
    expect(rig.steps[stepsBefore]).toBe(0);
    const live = rig.grids.filter((g) => g.locked);
    expect(live.length).toBeGreaterThan(3);
    for (const g of live) expect(g.period).toBeCloseTo(0.4, 2);
    expect(rig.envs.every((e) => e.energy >= 0 && e.energy <= 1)).toBe(true);
  });

  it('plays the whole show vocabulary in the demo, with the drop on its downbeat', () => {
    const rig = makeRig({ visualOffsetMs: 40 });
    rig.now = 3;
    rig.pipeline.startDemo();
    const t0 = rig.now;
    const beat = 60 / 128;
    const bar = 4 * beat;
    // One loop of the demo track (48 bars) and the first bars of the next.
    while (rig.now < t0 + 58 * bar) {
      rig.now += 0.004;
      rig.pipeline.poll();
    }
    const barOf = (wall: number): number => (wall - t0) / bar;
    const states: { state: string; bar: number }[] = [];
    let state = 'GROOVE';
    for (const m of rig.mods) {
      if (m.msg.state !== state) states.push({ state: m.msg.state, bar: barOf(m.now) });
      state = m.msg.state;
    }
    const firstLoop = states.filter((e) => e.bar < 48);
    expect(firstLoop.map((e) => e.state)).toEqual(['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN', 'GROOVE']);
    const entered = (name: string): number => firstLoop.find((e) => e.state === name)!.bar;
    expect(entered('AMBIENT')).toBeLessThan(9);
    expect(entered('GROOVE')).toBeLessThan(16.5);
    expect(entered('BUILDUP')).toBeLessThan(19);
    // Entered on the kick of bar 24, announced ahead like every demo beat.
    expect(Math.abs(entered('DROP') - 24)).toBeLessThan(0.02);
    expect(Math.abs(entered('PEAK') - 25)).toBeLessThan(0.02);
    expect(entered('COOLDOWN')).toBeGreaterThan(40);
    expect(entered('COOLDOWN')).toBeLessThan(43);
    // The second loop runs the same show again.
    expect(states.filter((e) => e.bar >= 48).map((e) => e.state)).toEqual(['AMBIENT']);

    const offset = 0.04;
    const cueBar = (c: { msg: CueMsg }): number => barOf(c.msg.at - offset);
    const first = rig.cues.filter((c) => cueBar(c) < 47.9);
    const kind = <K extends CueMsg['cue']['kind']>(k: K) =>
      first.filter((c) => c.msg.cue.kind === k).map((c) => ({ bar: cueBar(c), cue: c.msg.cue as Extract<CueMsg['cue'], { kind: K }>, now: c.now }));

    // The drop: hard cut and full flash exactly on bar 24, sent before it is due.
    const flash = kind('flash').find((f) => f.cue.amp === 1)!;
    expect(flash.bar).toBeCloseTo(24, 6);
    expect(flash.now).toBeLessThan(t0 + 24 * bar);
    const dropCut = kind('cut').find((c) => c.cue.sceneId === 'drp')!;
    expect(dropCut.bar).toBeCloseTo(24, 6);
    expect(dropCut.cue.transition).toBe('hard');
    expect(kind('flash').filter((f) => f.bar < 23.99)).toEqual([]);

    const stings = kind('sting').map((s) => [s.cue.trigger, Math.round(s.bar * 4) / 4]);
    expect(stings).toEqual([
      ['phrase', 8],
      ['breakdown', 8.5],
      ['groove', 16.25],
      ['buildup', 17.75],
      ['predrop', 23],
      ['drop', 24],
      ['peak', 25],
      ['phrase', 32],
      ['phrase', 40],
      ['groove', 45.75],
    ]);

    // Build strobe climbs, goes dark in the gap, returns for the impact bar only.
    const strobes = kind('strobe').map((s) => [s.cue.on ? s.cue.subdivision : 0, s.cue.maxHz, Math.round(s.bar * 4) / 4]);
    expect(strobes).toEqual([
      [0.25, 3, expect.any(Number)],
      [0.5, 3, 20],
      [1, 3, 22],
      [0, 0, 23.75],
      [1, 3, 24],
      [0, 0, 25],
    ]);

    // PEAK cuts every 4 bars between peak scenes, each with an accent flash.
    const peakCuts = kind('cut').filter((c) => c.bar > 24.5 && c.bar < 40.5);
    expect(peakCuts.map((c) => Math.round(c.bar))).toEqual([28, 32, 36, 40]);
    for (const c of peakCuts) expect(c.cue.sceneId.startsWith('pk')).toBe(true);
    expect(kind('flash').filter((f) => f.cue.amp < 1).map((f) => Math.round(f.bar))).toEqual([28, 32, 36, 40]);

    // Grid phrase position restarts at the drop.
    const grids = rig.grids.filter((g) => barOf(g.beatWall) > 24.9 && barOf(g.beatWall) < 39.9);
    for (const g of grids) {
      expect(g.phraseLen).toBe(8);
      expect(g.phraseBar).toBe(Math.floor(barOf(g.beatWall) - 24 + 0.01) % 8);
    }
  });

  it('stamps envelopes with the wall time of their audio, not of processing', async () => {
    const rig = makeRig();
    const block = new Float32Array(QUANTUM);
    for (let pos = 0; pos < SAMPLE_RATE; pos += QUANTUM) {
      const contextEnd = (pos + QUANTUM) / SAMPLE_RATE;
      // Received 50 ms after capture, processed another 30 ms later.
      rig.now = contextEnd + 0.08;
      await rig.pipeline.pushQuantum(block, pos, (contextEnd + 0.05) * 1000);
      expect(rig.envs[rig.envs.length - 1].wallTime).toBeCloseTo(contextEnd + 0.05, 9);
    }
  });

  it('leaves mod.dropAt in audio time so ShowState applies the visual offset once', () => {
    const offsetMs = 120;
    const rig = makeRig({ visualOffsetMs: offsetMs });
    rig.now = 3;
    rig.pipeline.startDemo();
    const beat = 60 / 128;
    const bar = 4 * beat;
    while (rig.now < 3 + 25 * bar) {
      rig.now += 0.004;
      rig.pipeline.poll();
    }
    const predrop = rig.cues.find((c) => c.msg.cue.kind === 'sting' && c.msg.cue.trigger === 'predrop')!;
    const dropCut = rig.cues.find((c) => c.msg.cue.kind === 'cut' && c.msg.cue.sceneId === 'drp')!;
    const forecast = rig.mods.find((m) => m.msg.dropAt !== undefined && (m.msg.dropConf ?? 0) >= 0.5)!;
    expect(predrop).toBeDefined();
    expect(dropCut).toBeDefined();
    expect(forecast).toBeDefined();
    expect(forecast.msg.dropAt!).toBeCloseTo(dropCut.msg.at - offsetMs / 1000, 6);
    expect(forecast.msg.dropAt!).toBeCloseTo(predrop.msg.at + bar - offsetMs / 1000, 6);
  });

  it('feeds each frame of a multi-frame block its own magnitude spectrum', async () => {
    const rig = makeRig();
    const seen: Float32Array[] = [];
    const origPush = rig.pipeline['parts'].spectral.push.bind(rig.pipeline['parts'].spectral);
    rig.pipeline['parts'].spectral.push = (mag, mel) => {
      seen.push(mag.slice());
      return origPush(mag, mel);
    };
    const block = new Float32Array(2600);
    for (let i = 600; i < block.length; i++) block[i] = Math.sin((2 * Math.PI * 4000 * i) / SAMPLE_RATE);
    await rig.pipeline.pushQuantum(block, 0, 120);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    const firstEnergy = seen[0].reduce((s, v) => s + v * v, 0);
    const lastEnergy = seen[seen.length - 1].reduce((s, v) => s + v * v, 0);
    expect(firstEnergy).toBeLessThan(1e-6);
    expect(lastEnergy).toBeGreaterThan(1e-2);
  });
});
