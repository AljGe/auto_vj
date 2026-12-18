/**
 * The worker's brain: drives the mel front end and model step, the SCLM, the
 * feature lanes, the beat clock and the Show Director, and owns every wall-time
 * schedule (missed-beat alarm, MIDI clock bytes, demo source).
 *
 * All emitted times are control-wall seconds (the `now` passed in, which the
 * host keeps on the control page's clock); the page converts them for the
 * output window.
 *
 * Audio positions: the capture worklet counts samples from its own start and
 * reports the context time of sample 0 as the origin. The pipeline does not
 * rely on that count restarting with it: after a reset, a backwards jump or a
 * large hole it rebases on the next quantum, so frames always count from 0
 * while context time stays origin + worklet position.
 */

import type { BeatAdvance, BeatClock } from './clock/beatClock';
import type { Timeline } from './clock/timeline';
import type { ContextWallClock } from './clock/wall';
import { ShowDirector, type CatalogScene } from './director/director';
import type {
  CueMsg,
  DirectorCommand,
  EnvMsg,
  GridMsg,
  MidiMsg,
  ModMsg,
  ShowSettings,
  StatMsg,
} from './director/types';
import { DEFAULT_SHOW_SETTINGS } from './director/types';
import type { BandEnvelopes } from './features/envelopes';
import type { ChromaKey } from './features/chroma';
import type { GrooveFeatures } from './features/groove';
import type { LoudnessMeter } from './features/loudness';
import type { MoodFeatures } from './features/mood';
import type { BarNovelty } from './features/novelty';
import type { SpectralFeatures } from './features/spectral';
import type { BeatFeatures, StructureFeatures } from './features/structure';
import { HOP, MAX_GAP, SAMPLE_RATE, type MelFrontend } from './mel/frontend';
import type { BeatStepper } from './model/runner';
import type { SclmEvent, ShiftedCausalLocalMax } from './model/sclm';

export interface PipelineSink {
  grid(m: GridMsg): void;
  env(m: EnvMsg): void;
  mod(m: ModMsg): void;
  cue(m: CueMsg): void;
  midi(m: MidiMsg): void;
  stat(m: StatMsg): void;
}

export interface PipelineParts {
  mel: MelFrontend;
  model: BeatStepper;
  sclm: ShiftedCausalLocalMax;
  envelopes: BandEnvelopes;
  spectral: SpectralFeatures;
  structure: StructureFeatures;
  loudness: LoudnessMeter;
  chroma: ChromaKey;
  groove: GrooveFeatures;
  novelty: BarNovelty;
  mood: MoodFeatures;
  wall: ContextWallClock;
  clock: BeatClock;
  director: ShowDirector;
  timeline: Timeline;
}

const MISSED_BEAT_GRACE = 0.025;
const MIDI_CLOCK_RECENT = 0.5;
const MIDI_PPQN = 24;
/** MIDI bytes are handed over this long before they are due, stamped with `at`. */
const MIDI_LOOKAHEAD = 0.012;
const MIDI_NOTE_LENGTH = 0.06;
const STAT_INTERVAL = 0.5;
const ENERGY_TAU = 0.2;
/**
 * Model input trim: a quiet input (laptop microphone) is raised towards this
 * loud block level before the log compression, never cut, by at most
 * TRIM_MAX_DB and at TRIM_SLEW_DB_PER_S. Mastered music is already above it.
 */
const TRIM_TARGET = 10 ** (-20 / 20);
const TRIM_MAX_DB = 40;
const TRIM_SLEW_DB_PER_S = 3;
const DEMO_PERIOD = 60 / 128;
const DEMO_METER = 4;
const DEMO_BARS = 48;
const DEMO_LEAD = 0.014;
const DEMO_ENV_PERIOD = 0.0058;
/** The demo reports its kicks the way the onset detector would: a little late, then a few quanta. */
const DEMO_KICK_LATENCY = 0.007;
const DEMO_KICK_QUANTA = 4;

function defaultNow(): number {
  const perf = (globalThis as { performance?: { now(): number } }).performance;
  return perf ? perf.now() / 1000 : Date.now() / 1000;
}

interface DemoBeat {
  features: BeatFeatures;
  kick: boolean;
}

interface BeatInfo {
  detected: boolean;
  downbeat: boolean;
  confidence: number;
  features: BeatFeatures | null;
}

interface TimedMidi {
  bytes: number[];
  at: number;
}

export class ShowPipeline {
  private readonly settings: ShowSettings = { ...DEFAULT_SHOW_SETTINGS };
  private origin = 0;
  /** Worklet sample position that is sample 0 of the current stream. */
  private basePos = 0;
  /** Worklet sample position expected next; meaningless until streamOpen. */
  private nextPos = 0;
  private streamOpen = false;
  /** Bumped whenever the stream state is thrown away; an awaiting push checks it. */
  private epoch = 0;
  private backlog = 0;
  private ready = false;
  private lastFeatures: BeatFeatures | null = null;
  private lastLoud = 0;
  private energy = 0;
  private trimDb = 0;
  private readonly stepTimes: number[] = [];
  private readonly leads: number[] = [];
  private lastStat = 0;
  private lastTickWall = Number.NEGATIVE_INFINITY;
  private tickCount = 0;
  private midiRunning = false;
  /** Beats since MIDI Start at midiBeatWall; tick 24 * midiBeat is due there. */
  private midiBeat = 0;
  private midiBeatWall = 0;
  private midiPeriod = 0;
  private midiNextTick = 0;
  private midiLastAt = Number.NEGATIVE_INFINITY;
  private midiNoteHeld = false;
  private demoOn = false;
  private demoBeat = 0;
  private demoT0 = 0;
  private demoLastBeatWall = 0;
  private demoLastKick = false;
  private demoLastEnv = 0;

  constructor(
    private readonly parts: PipelineParts,
    private readonly sink: PipelineSink,
    private readonly now: () => number = defaultNow,
  ) {}

  markReady(): void {
    this.ready = true;
  }

  /**
   * Context time of worklet sample 0. A new origin while a stream is running
   * means the worklet restarted its count, so the stream restarts with it.
   */
  setOrigin(contextTime: number): void {
    if (this.streamOpen) this.restartStream(true);
    this.origin = contextTime;
  }

  setBacklog(n: number): void {
    this.backlog = n;
  }

  /**
   * Serial by contract: the host awaits each quantum before the next. reset(),
   * setOrigin() and startDemo()/stopDemo() may be called while one is awaiting
   * the model; it then drops the rest of its work.
   */
  async pushQuantum(samples: Float32Array, samplePos: number, recvMs?: number): Promise<void> {
    // The demo owns the clock, the director and the envelopes while it runs.
    if (this.demoOn) return;
    const { wall, envelopes, mel, spectral, structure, model, sclm } = this.parts;
    if (this.streamOpen && (samplePos < this.nextPos || samplePos - this.nextPos > MAX_GAP)) {
      this.restartStream(samplePos < this.nextPos);
    }
    if (!this.streamOpen) {
      this.streamOpen = true;
      this.basePos = samplePos;
    }
    this.nextPos = samplePos + samples.length;
    const epoch = this.epoch;
    const local = samplePos - this.basePos;

    const endContext = this.contextTime(local + samples.length);
    wall.onQuantum(endContext, recvMs ?? this.now() * 1000);
    envelopes.push(samples);
    this.parts.loudness.push(samples);
    const kickHit = envelopes.takeKickHit();
    if (kickHit) structure.noteKick();
    const v = envelopes.value;
    // Fast path: the director confirms a drop on the kick onset itself, long
    // before the beat's features exist.
    this.forward(this.parts.director.onAudio(wall.wall(endContext), kickHit, v.rms));
    this.energy += (this.lastLoud - this.energy) * (1 - Math.exp(-samples.length / SAMPLE_RATE / ENERGY_TAU));
    this.sink.env({
      type: 'env',
      wallTime: wall.wall(endContext),
      kick: v.kick,
      snare: v.snare,
      mid: v.mid,
      air: v.air,
      energy: this.energy,
    });

    this.updateTrim(samples.length);
    const frames = mel.push(samples, local);
    if (mel.takeSkip()) {
      // Unreachable while the checks above hold; keeps the model and the
      // postprocessor from seeing a hole in the frame sequence regardless.
      model.reset();
      sclm.reset();
      spectral.reset();
    }
    const first = mel.frameIndex - frames.length;
    for (let i = 0; i < frames.length; i++) {
      const k = first + i;
      const frame = frames[i];
      const frameWall = wall.wall(this.contextTime(k * HOP));
      const spec = spectral.push(mel.magnitudes[i], frame);
      this.parts.chroma.push(mel.magnitudes[i]);
      this.parts.groove.onFrame(frameWall, spec.onset);
      structure.onFrame(frameWall, { rms: v.rms }, spec);
      const t0 = this.now();
      const [beat, downbeat] = await model.step(frame, k);
      if (epoch !== this.epoch) return;
      this.stepTimes.push((this.now() - t0) * 1000);
      if (this.stepTimes.length > 200) this.stepTimes.shift();
      const evt = sclm.push(k, beat, downbeat);
      if (evt) this.onSclmBeat(evt, beat);
    }
    this.poll();
  }

  private updateTrim(n: number): void {
    const loud = this.parts.envelopes.loudLevel;
    const want = loud > 0 ? Math.min(TRIM_MAX_DB, Math.max(0, 20 * Math.log10(TRIM_TARGET / loud))) : 0;
    const step = (TRIM_SLEW_DB_PER_S * n) / SAMPLE_RATE;
    this.trimDb += Math.max(-step, Math.min(step, want - this.trimDb));
    this.parts.mel.gain = 10 ** (this.trimDb / 20);
  }

  /** Fire due alarms, hand over due MIDI clock bytes and report stats. */
  poll(): void {
    const t = this.now();
    this.parts.timeline.poll(t, (tag, payload) => this.onAlarm(tag, payload));
    this.pumpMidiClock(t);
    if (t - this.lastStat >= STAT_INTERVAL) {
      this.lastStat = t;
      this.emitStat();
    }
  }

  /** Back to the state before any audio; settings, catalog and origin are kept. */
  async reset(): Promise<void> {
    this.resetAll();
  }

  applySettings(s: ShowSettings): void {
    Object.assign(this.settings, s);
    this.parts.director.applySettings(this.settings);
    if (!this.settings.midiClockOut) this.stopMidiClock();
  }

  setCatalog(scenes: CatalogScene[]): void {
    this.parts.director.setCatalog(scenes);
  }

  /** Report a scene the operator put on screen without the director (a manual pick). */
  setActiveScene(sceneId: string): void {
    this.parts.director.setActiveScene(sceneId);
  }

  command(cmd: DirectorCommand): void {
    this.forward({ cues: this.parts.director.command(cmd, this.now()) });
  }

  /** Cut to the next scene through one transition, over `beats` beats from now. */
  transitionNow(fx: string, beats: number): void {
    this.forward({ cues: this.parts.director.transitionNow(fx, beats, this.now()) });
  }

  cutTo(sceneId: string): void {
    this.forward({ cues: this.parts.director.cutTo(sceneId, this.now()) });
  }

  startShowpiece(id: string, autoAdvance = true, initialAct = 0): void {
    this.forward(this.parts.director.startShowpiece(id, this.now(), autoAdvance, initialAct));
  }

  stepShowpiece(target: number | 'next' | 'prev', quantize = false, id = 'rex-extinction'): void {
    this.forward(this.parts.director.stepShowpiece(target, this.now(), quantize, id));
  }

  stopShowpiece(smooth = false): void {
    this.forward(this.parts.director.stopShowpiece(this.now(), smooth));
  }

  setShowpieceAutoAdvance(on: boolean): void {
    this.sink.mod(this.parts.director.setShowpieceAutoAdvance(on));
  }

  onMidi(status: number, _data: number[]): void {
    if (this.demoOn) return;
    const t = this.now();
    if (status === 0xf8) {
      this.lastTickWall = t;
      // The first tick after Start is a beat, then every 24th.
      const onBeat = this.tickCount % MIDI_PPQN === 0;
      this.tickCount += 1;
      if (onBeat) this.onMidiBeat(t);
      return;
    }
    if ((status === 0xfa || status === 0xfb) && t - this.lastTickWall >= 0.4) {
      this.parts.clock.reset();
      this.tickCount = 0;
    }
  }

  /** Start the built-in demo from a clean state; live audio is ignored until it stops. */
  startDemo(): void {
    this.resetAll();
    this.demoOn = true;
    this.demoBeat = 0;
    this.demoT0 = this.now();
    this.demoLastBeatWall = this.demoT0;
    this.demoLastKick = false;
    this.demoLastEnv = this.demoT0;
    this.parts.timeline.schedule(this.demoT0 - DEMO_LEAD, 'demo', 0);
    this.parts.timeline.schedule(this.demoT0 + DEMO_ENV_PERIOD, 'demo-env');
  }

  /** Stop the demo and leave a clean state for whatever source comes next. */
  stopDemo(): void {
    if (this.demoOn) this.resetAll();
  }

  private get clockInActive(): boolean {
    return !this.demoOn && this.now() - this.lastTickWall < MIDI_CLOCK_RECENT;
  }

  private contextTime(localSamples: number): number {
    return this.origin + (this.basePos + localSamples) / SAMPLE_RATE;
  }

  /**
   * Drop the audio stream state after a discontinuity; the next quantum starts
   * a new stream at frame 0. The clock and the director keep running (the
   * clock coasts on synthetic beats until the model has caught up again).
   */
  private restartStream(rewound: boolean): void {
    this.epoch++;
    this.streamOpen = false;
    this.parts.mel.reset();
    this.parts.model.reset();
    this.parts.sclm.reset();
    this.parts.spectral.reset();
    this.parts.loudness.reset();
    this.parts.chroma.reset();
    this.parts.groove.reset();
    this.parts.novelty.reset();
    this.parts.mood.reset();
    this.parts.envelopes.reset();
    this.parts.structure.reset();
    // A forward hole keeps the position-to-context-time line; a restarted
    // sample count does not, so the wall mapping has to be measured again.
    if (rewound) this.parts.wall.reset();
  }

  private resetAll(): void {
    this.restartStream(true);
    this.stopMidiClock();
    this.parts.clock.reset();
    this.parts.director.reset();
    this.parts.timeline.cancelTag('grid');
    this.parts.timeline.cancelTag('demo');
    this.parts.timeline.cancelTag('demo-env');
    this.lastFeatures = null;
    this.lastLoud = 0;
    this.energy = 0;
    this.trimDb = 0;
    this.parts.mel.gain = 1;
    this.stepTimes.length = 0;
    this.leads.length = 0;
    this.tickCount = 0;
    this.lastTickWall = Number.NEGATIVE_INFINITY;
    this.demoOn = false;
    this.demoBeat = 0;
  }

  /** Every director output goes through here so the visual offset is applied once. */
  private forward(out: { cues?: CueMsg[]; mod?: ModMsg } | null): void {
    if (!out) return;
    const offset = this.settings.visualOffsetMs / 1000;
    // `dropAt` stays in audio time: ShowState applies the visual offset once.
    if (out.mod) this.sink.mod(out.mod);
    if (!out.cues) return;
    for (const cue of out.cues) this.sink.cue({ ...cue, at: cue.at + offset });
  }

  /**
   * Common tail of every beat source (model, missed-beat alarm, MIDI clock in,
   * demo): run the director for a beat the clock counted and emit the grid.
   */
  private announceBeat(wallTime: number, hit: BeatAdvance, info: BeatInfo): void {
    const { clock, director } = this.parts;
    if (hit.advanced > 0) {
      const snap = clock.snapshot(wallTime);
      this.forward(
        director.onBeat({
          wallTime,
          period: clock.period,
          meter: clock.meter,
          barStart: hit.barStart,
          features: info.features,
          detected: info.detected,
          beatIndex: snap.beatIndex,
        }),
      );
      if (info.detected) {
        this.leads.push((wallTime - this.now()) * 1000);
        if (this.leads.length > 100) this.leads.shift();
      }
    } else if (hit.barStart) {
      // A late detection moved the bar line onto the beat already counted.
      director.onBarReanchor(clock.meter);
    }
    this.sink.grid(this.gridMsg(wallTime, info.detected, info.downbeat, hit, info.confidence));
  }

  private onSclmBeat(evt: SclmEvent, beatLogit: number): void {
    const { wall, clock } = this.parts;
    const wallTime = wall.wall(this.contextTime(0) + evt.time);
    const features = this.parts.structure.onBeat(wallTime, clock.period);
    this.lastFeatures = features;
    this.lastLoud = features.loud;

    if (this.clockInActive) {
      // The MIDI tick grid defines the beats; the model only says where bars start.
      this.applyFeel(features, wallTime, evt.downbeat, 1);
      if (evt.downbeat) clock.markDownbeat(wallTime);
      return;
    }

    const hit = clock.onBeat({ wallTime, downbeat: evt.downbeat, detected: true, downbeatLogit: evt.downbeatLogit });
    const confidence = 1 / (1 + Math.exp(-(beatLogit - 1)));
    this.applyFeel(features, wallTime, hit.barStart, confidence);
    this.announceBeat(wallTime, hit, { detected: true, downbeat: evt.downbeat, confidence, features });
    if (hit.advanced > 0) {
      this.parts.timeline.cancelTag('grid');
      this.scheduleMissedBeat(wallTime + clock.period + MISSED_BEAT_GRACE);
    }
    this.syncMidiClock(hit, true);
  }

  /**
   * Fill the slow feel fields on the beat's features. Key, groove, loudness,
   * novelty and mood all run here, once per beat, so the fast path stays
   * untouched.
   */
  private applyFeel(features: BeatFeatures, wallTime: number, barStart: boolean, confidence: number): void {
    const { chroma, groove, loudness, novelty, mood, clock } = this.parts;
    const key = chroma.onBeat(clock.period);
    const g = groove.onBeat(wallTime, clock.period, confidence);
    const l = loudness.value;
    const n = novelty.onBeat(features, key.chroma, l, barStart);
    const m = mood.onBeat({
      loud: features.loud,
      levelDb: features.levelDb,
      centroid: features.centroid,
      flatness: features.flatness,
      onsetRate: features.onsetRate,
      lowRatio: features.lowRatio ?? 0,
      mode: key.mode,
      keyConfidence: key.confidence,
      pulseClarity: g.pulseClarity,
      syncopation: g.syncopation,
      bpm: clock.period > 0 ? 60 / clock.period : 0,
    });
    features.key = key.key;
    features.mode = key.mode;
    features.keyConfidence = key.confidence;
    features.pulseClarity = g.pulseClarity;
    features.syncopation = g.syncopation;
    features.swing = g.swing;
    features.microtiming = g.microtiming;
    features.bpmDrift = g.bpmDrift;
    features.lufsMomentary = l.momentary;
    features.lufsShort = l.shortTerm;
    features.lufsIntegrated = l.integrated;
    features.lra = l.lra;
    features.plr = l.plr;
    features.energy = l.energy;
    features.novelty = n.novelty;
    features.boundary = n.boundary;
    features.valence = m.valence;
    features.arousal = m.arousal;
    features.moodConfidence = m.confidence;
  }

  private gridMsg(
    wallTime: number,
    detected: boolean,
    downbeat: boolean,
    hit: { barStart: boolean },
    confidence: number,
  ): GridMsg {
    const { clock, director } = this.parts;
    const snap = clock.snapshot(wallTime);
    // The director counts phrases in beats; the grid carries them in the
    // clock's bars, relative to the start of the current bar.
    const phrase = director.phrase;
    const meter = clock.meter > 0 ? clock.meter : 4;
    const phraseBeat = (((phrase.beat - snap.beatInBar) % phrase.beats) + phrase.beats) % phrase.beats;
    const grid: GridMsg = {
      type: 'grid',
      beat: true,
      detected,
      downbeat,
      beatWall: wallTime,
      period: clock.period,
      meter: clock.meter,
      barAnchorWall: clock.barAnchorWall,
      beatIndex: snap.beatIndex,
      barIndex: snap.barIndex,
      bpm: snap.bpm,
      locked: snap.locked,
      freeRunning: snap.freeRunning,
      confidence,
      phraseBar: phraseBeat / meter,
      phraseLen: phrase.beats / meter,
    };
    return grid;
  }

  private scheduleMissedBeat(at: number): void {
    this.parts.timeline.schedule(at, 'grid');
  }

  private onMissedBeat(): void {
    const { clock } = this.parts;
    const expected = clock.lastBeatWall + clock.period;
    if (clock.snapshot(expected).locked === false) {
      this.sink.grid({
        ...this.gridMsg(expected, false, false, { barStart: false }, 0),
        locked: false,
      });
      this.stopMidiClock();
      return;
    }
    if (this.clockInActive) {
      this.scheduleMissedBeat(expected + clock.period + MISSED_BEAT_GRACE);
      return;
    }
    const hit = clock.onBeat({ wallTime: expected, downbeat: false, detected: false });
    this.announceBeat(expected, hit, { detected: false, downbeat: false, confidence: 0, features: this.lastFeatures });
    if (hit.locked) this.scheduleMissedBeat(expected + clock.period + MISSED_BEAT_GRACE);
    this.syncMidiClock(hit, false);
  }

  private onMidiBeat(wall: number): void {
    const { clock, timeline } = this.parts;
    const hit = clock.onBeat({ wallTime: wall, downbeat: false, detected: true });
    timeline.cancelTag('grid');
    this.scheduleMissedBeat(wall + clock.period + MISSED_BEAT_GRACE);
    this.announceBeat(wall, hit, { detected: true, downbeat: false, confidence: 1, features: this.lastFeatures });
    this.syncMidiClock(hit, true);
  }

  /**
   * MIDI clock out is a continuous tick counter phase-locked to the beat grid:
   * tick 24 * b is due on beat b and the ticks between are spread over the
   * current period. Each beat only moves the grid the next ticks are placed
   * on, so no tick is ever cancelled or repeated: exactly 24 per counted beat,
   * through tempo changes and beat-time corrections.
   */
  private syncMidiClock(hit: BeatAdvance, mayNote: boolean): void {
    if (!this.settings.midiClockOut || this.clockInActive || !hit.locked) {
      this.stopMidiClock();
      return;
    }
    const { clock, timeline } = this.parts;
    if (!this.midiRunning) {
      if (hit.advanced === 0) return;
      this.emitMidi([0xfa]);
      this.midiRunning = true;
      this.midiBeat = 0;
      this.midiNextTick = 0;
      // The first tick follows Start by at least a millisecond.
      this.midiLastAt = this.now() + 0.001 - clock.period / (MIDI_PPQN * 4);
    } else {
      this.midiBeat += hit.advanced;
    }
    this.midiBeatWall = clock.lastBeatWall;
    this.midiPeriod = clock.period;
    if (mayNote && hit.advanced > 0 && this.settings.downbeatNote && clock.snapshot(this.midiBeatWall).beatInBar === 0) {
      const on: TimedMidi = { bytes: [0x90, 36, 100], at: this.midiBeatWall };
      const off: TimedMidi = { bytes: [0x80, 36, 0], at: this.midiBeatWall + MIDI_NOTE_LENGTH };
      timeline.schedule(on.at - MIDI_LOOKAHEAD, 'midi-note-on', on);
      timeline.schedule(off.at - MIDI_LOOKAHEAD, 'midi-note-off', off);
    }
    this.pumpMidiClock(this.now());
  }

  /** Hand over every tick due within the look-ahead, stamped with its due time. */
  private pumpMidiClock(now: number): void {
    if (!this.midiRunning) return;
    if (!this.settings.midiClockOut || this.clockInActive) {
      this.stopMidiClock();
      return;
    }
    const tickLen = this.midiPeriod / MIDI_PPQN;
    // After a correction, late ticks catch up no faster than four times tempo.
    const minGap = tickLen / 4;
    // Without a new beat (the missed-beat alarm normally supplies one) the
    // counter stops one beat past the grid rather than running away.
    const limit = MIDI_PPQN * (this.midiBeat + 2);
    while (this.midiNextTick < limit) {
      const due = this.midiBeatWall + (this.midiNextTick - MIDI_PPQN * this.midiBeat) * tickLen;
      const at = Math.max(due, this.midiLastAt + minGap);
      if (at > now + MIDI_LOOKAHEAD) break;
      this.emitMidi([0xf8], at);
      this.midiLastAt = at;
      this.midiNextTick += 1;
    }
  }

  private stopMidiClock(): void {
    const { timeline } = this.parts;
    timeline.cancelTag('midi-note-on');
    timeline.cancelTag('midi-note-off');
    if (this.midiNoteHeld) {
      this.midiNoteHeld = false;
      this.emitMidi([0x80, 36, 0]);
    }
    if (!this.midiRunning) return;
    this.midiRunning = false;
    // Stop goes out after the ticks already handed over.
    this.emitMidi([0xfc], Math.max(this.now(), this.midiLastAt + 0.001));
  }

  private onAlarm(tag: string, payload: unknown): void {
    switch (tag) {
      case 'grid':
        this.onMissedBeat();
        break;
      case 'midi-note-on':
      case 'midi-note-off': {
        const msg = payload as TimedMidi;
        this.midiNoteHeld = tag === 'midi-note-on';
        this.emitMidi(msg.bytes, msg.at);
        break;
      }
      case 'demo':
        this.onDemoBeat(payload as number);
        break;
      case 'demo-env':
        this.onDemoEnv();
        break;
      default:
        break;
    }
  }

  private emitMidi(bytes: number[], at?: number): void {
    this.sink.midi(at === undefined ? { type: 'midi', bytes } : { type: 'midi', bytes, at });
  }

  /**
   * The demo track, 48 bars at 128 BPM, looped: groove (0-8), breakdown (8-16),
   * a build whose kick comes back softly and stops two beats before the drop
   * (16-24), drop and peak (24-40), wind-down (40-48). It is fed to the
   * director the way live audio is, so the whole show vocabulary plays:
   * breakdown and build stings, the escalating strobe, a pre-drop countdown,
   * the drop on its downbeat, peak phrase cuts, cooldown and groove.
   */
  private demoFeatures(beatIndex: number): DemoBeat {
    const beatInBar = beatIndex % DEMO_METER;
    const bar = Math.floor(beatIndex / DEMO_METER) % DEMO_BARS;
    let levelDb = -12;
    let tension = 0.05;
    let kick = true;
    let rollRate = 2;
    let lowReturn = false;
    if (bar >= 8 && bar < 16) {
      levelDb = -24;
      tension = 0;
      kick = false;
      rollRate = 0;
    } else if (bar >= 16 && bar < 24) {
      const beats = (bar - 16) * DEMO_METER + beatInBar;
      levelDb = -15 + (4 * beats) / (8 * DEMO_METER);
      tension = Math.min(1, Math.max(0, (beats - 2) / 4));
      rollRate = bar < 18 ? 2 : bar < 22 ? 4 : 8;
      lowReturn = beats === 0;
      if (bar === 23 && beatInBar >= 2) {
        kick = false;
        levelDb = -20;
        rollRate = 0;
      }
    } else if (bar >= 24 && bar < 40) {
      const beats = (bar - 24) * DEMO_METER + beatInBar;
      levelDb = -8;
      tension = beats < 3 ? 0.5 / (1 << beats) : 0;
      rollRate = 4;
      lowReturn = beats === 0;
    } else if (bar >= 40) {
      levelDb = -13;
      tension = 0;
    }
    const loud = Math.min(1, Math.max(0, (levelDb + 40) / 40));
    return {
      features: {
        loud,
        levelDb,
        kickPresent: kick,
        centroid: 0.3 + 0.4 * tension,
        flatness: 0.3 + 0.3 * tension,
        onsetRate: 1 + rollRate,
        tension,
        lowRatio: kick ? 0.85 : 0.05,
        rollRate,
        rise: tension > 0.05 && tension < 1 ? 0.8 : 0,
        lift: tension,
        lowReturn,
      },
      kick,
    };
  }

  private onDemoBeat(index: number): void {
    if (!this.demoOn) return;
    const { clock, timeline, director } = this.parts;
    const wall = this.demoT0 + index * DEMO_PERIOD;
    const { features, kick } = this.demoFeatures(index);
    this.lastLoud = features.loud;
    this.demoLastBeatWall = wall;
    this.demoLastKick = kick;
    // As with live audio, a beat is announced with the features of the beat before it.
    const previous = index > 0 ? this.demoFeatures(index - 1).features : null;
    this.lastFeatures = previous;
    const hit = clock.onBeat({ wallTime: wall, downbeat: index % DEMO_METER === 0, detected: true });
    if (hit.advanced > 0) {
      this.announceBeat(wall, hit, { detected: true, downbeat: index % DEMO_METER === 0, confidence: 1, features: previous });
    }
    if (kick) {
      const rms = 10 ** ((features.levelDb + 6) / 20);
      for (let q = 0; q < DEMO_KICK_QUANTA; q++) {
        this.forward(director.onAudio(wall + DEMO_KICK_LATENCY + q * DEMO_ENV_PERIOD, q === 0, rms));
      }
    }
    this.demoBeat = index + 1;
    timeline.schedule(this.demoT0 + this.demoBeat * DEMO_PERIOD - DEMO_LEAD, 'demo', this.demoBeat);
  }

  private onDemoEnv(): void {
    if (!this.demoOn) return;
    const t = this.now();
    const dt = t - this.demoLastBeatWall;
    const phase = Math.max(0, (t - this.demoT0) / DEMO_PERIOD);
    const beatInBar = Math.floor(phase) % DEMO_METER;
    const sixteenth = (phase % 0.25) * DEMO_PERIOD;
    const kick = this.demoLastKick ? Math.exp(-Math.max(0, dt) / 0.12) : 0;
    const snare = beatInBar === 1 || beatInBar === 3 ? Math.exp(-Math.max(0, dt) / 0.1) : 0;
    const air = 0.5 * Math.exp(-sixteenth / 0.08);
    this.energy += (this.lastLoud - this.energy) * (1 - Math.exp(-Math.max(0, t - this.demoLastEnv) / ENERGY_TAU));
    this.demoLastEnv = t;
    this.sink.env({
      type: 'env',
      wallTime: t,
      kick: Math.min(1, kick),
      snare: Math.min(1, snare),
      mid: 0.2,
      air: Math.min(1, air),
      energy: this.energy,
    });
    this.parts.timeline.schedule(t + DEMO_ENV_PERIOD, 'demo-env');
  }

  private emitStat(): void {
    const steps = [...this.stepTimes].sort((a, b) => a - b);
    const leads = [...this.leads].sort((a, b) => a - b);
    const p = (values: number[], q: number): number =>
      values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.max(0, Math.floor(q * (values.length - 1))))];
    const stat: StatMsg = {
      type: 'stat',
      ready: this.ready,
      stepMsP50: p(steps, 0.5),
      stepMsP95: p(steps, 0.95),
      leadMsP50: p(leads, 0.5),
      backlog: this.backlog,
    };
    this.sink.stat(stat);
  }
}

type IntakeItem =
  | { kind: 'q'; samples: Float32Array; pos: number; recv: number }
  | { kind: 'origin'; contextTime: number }
  | { kind: 'reset' };

/**
 * Serializes everything that arrives for a pipeline's audio path. Quanta,
 * worklet origins and resets are handled strictly in arrival order, one at a
 * time, so a reset never overlaps a quantum that is awaiting the model. A
 * reset drops the quanta queued before it; so does a backlog longer than
 * `maxBacklog` (the pipeline then sees the hole and restarts its stream).
 */
export class PipelineIntake {
  private queue: IntakeItem[] = [];
  private quanta = 0;
  private draining = false;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly pipeline: ShowPipeline,
    private readonly maxBacklog = 86,
    private readonly onError: (err: unknown) => void = () => undefined,
  ) {}

  quantum(samples: Float32Array, pos: number, recvMs: number): void {
    if (this.quanta >= this.maxBacklog) this.dropQuanta();
    this.queue.push({ kind: 'q', samples, pos, recv: recvMs });
    this.quanta++;
    this.kick();
  }

  origin(contextTime: number): void {
    // A new origin means the queued audio belongs to the old timeline.
    this.dropQuanta();
    this.queue.push({ kind: 'origin', contextTime });
    this.kick();
  }

  reset(): void {
    this.dropQuanta();
    this.queue.push({ kind: 'reset' });
    this.kick();
  }

  /** Resolves once everything queued so far has been handled. */
  async idle(): Promise<void> {
    while (this.draining) await this.running;
  }

  private dropQuanta(): void {
    this.queue = this.queue.filter((item) => item.kind !== 'q');
    this.quanta = 0;
  }

  private kick(): void {
    if (this.draining) return;
    this.draining = true;
    this.running = this.drain();
  }

  private async drain(): Promise<void> {
    for (;;) {
      const item = this.queue.shift();
      if (!item) {
        this.draining = false;
        return;
      }
      try {
        if (item.kind === 'q') {
          this.quanta--;
          await this.pipeline.pushQuantum(item.samples, item.pos, item.recv);
          this.pipeline.setBacklog(this.quanta);
        } else if (item.kind === 'origin') {
          this.pipeline.setOrigin(item.contextTime);
        } else {
          await this.pipeline.reset();
        }
      } catch (err) {
        this.onError(err);
      }
    }
  }
}
