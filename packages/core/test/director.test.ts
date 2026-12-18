import { describe, expect, it } from 'vitest';
import { ShowDirector, sceneLevel, type CatalogScene } from '../src/director/director';
import { DEFAULT_DIRECTOR_CONFIG } from '../src/director/defaults';
import { modFor, paletteFor } from '../src/director/palettes';
import { BLOOM_PALETTES, DEFAULT_BLOOM_PALETTES, STYLE_IMPORTED, STYLE_SETS, bloomStops, styleBars, styleOrder, tintPalette, worldOf } from '../src/director/styles';
import { TRANSITIONS, transitionById, transitionPool, type TransitionDef } from '../src/director/transitions';
import { DEFAULT_SHOW_SETTINGS, DIRECTOR_STATES, type BeatFeatures, type Cue, type CueMsg } from '../src/director/types';
import type { DirectorState, Palette, ShowSettings } from '../src/director/types';

const PERIOD = 60 / 128;
const METER = 4;

const BASE: BeatFeatures = {
  loud: 0.5,
  levelDb: -10,
  kickPresent: true,
  centroid: 0.4,
  flatness: 0.3,
  onsetRate: 1,
  tension: 0.1,
};

const TENSE: Partial<BeatFeatures> = { tension: 0.9, rollRate: 4 };
const GAP: Partial<BeatFeatures> = { tension: 0.9, kickPresent: false, levelDb: -18 };
const QUIET: Partial<BeatFeatures> = { kickPresent: false, levelDb: -24 };
const IMPACT: Partial<BeatFeatures> = { tension: 0.5, levelDb: -6, lowReturn: true };

const SCENES: CatalogScene[] = [
  { id: 'amb', tags: ['AMBIENT'] },
  { id: 'gro', tags: ['GROOVE'] },
  { id: 'bld', tags: ['BUILDUP'] },
  { id: 'drp', tags: ['DROP'] },
];

type CueOf<K extends Cue['kind']> = Extract<Cue, { kind: K }>;

function ofKind<K extends Cue['kind']>(cues: CueMsg[], kind: K): (CueOf<K> & { at: number })[] {
  return cues.filter((c) => c.cue.kind === kind).map((c) => ({ ...(c.cue as CueOf<K>), at: c.at }));
}

/**
 * Drives a director the way the pipeline does: `beat(f)` announces the next
 * beat with the features of the beat BEFORE it; `kick()` is the onset detector
 * firing for the beat announced last.
 */
class Rig {
  readonly director: ShowDirector;
  readonly cues: CueMsg[] = [];
  readonly states: DirectorState[] = [];
  wall = 0;
  lastWall = 0;
  beatInBar = 0;
  meter = METER;

  constructor(opts: { settings?: Partial<ShowSettings>; seed?: number; scenes?: CatalogScene[]; meter?: number } = {}) {
    this.director = new ShowDirector(DEFAULT_DIRECTOR_CONFIG, null, opts.seed ?? 7);
    this.director.setCatalog(opts.scenes ?? SCENES);
    this.director.applySettings({ ...DEFAULT_SHOW_SETTINGS, ...opts.settings });
    this.meter = opts.meter ?? METER;
  }

  private seen(cues: CueMsg[]): void {
    this.cues.push(...cues);
    const s = this.director.state;
    if (this.states[this.states.length - 1] !== s) this.states.push(s);
  }

  beat(overrides: Partial<BeatFeatures> = {}, opts: { barStart?: boolean; detected?: boolean } = {}) {
    const barStart = opts.barStart ?? this.beatInBar === 0;
    const detected = opts.detected ?? true;
    const features = detected ? { ...BASE, ...overrides } : null;
    const res = this.director.onBeat({
      wallTime: this.wall,
      period: PERIOD,
      meter: this.meter,
      barStart,
      features,
      detected,
    });
    this.seen(res.cues);
    this.lastWall = this.wall;
    this.wall += PERIOD;
    this.beatInBar += 1;
    if (this.beatInBar >= this.meter) {
      this.beatInBar = 0;
    }
    return res;
  }

  /** Onset detector output for a kick on the beat announced last: `db` is its short-window level. */
  kick(db = -4, offsetMs = 0): CueMsg[] {
    const rms = 10 ** (db / 20);
    const t = this.lastWall + DEFAULT_DIRECTOR_CONFIG.kickLatencyMs / 1000 + offsetMs / 1000;
    const cues: CueMsg[] = [];
    for (let q = 0; q < 5; q++) {
      const out = this.director.onAudio(t + q * 0.0058, q === 0, rms);
      if (out) cues.push(...out.cues);
    }
    this.seen(cues);
    return cues;
  }

  beats(n: number, overrides: Partial<BeatFeatures> = {}) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(this.beat(overrides));
    return out;
  }

  bars(n: number, overrides: Partial<BeatFeatures> = {}, opts: { barStart?: boolean } = {}) {
    const out = [];
    for (let i = 0; i < n * this.meter; i++) out.push(this.beat(overrides, opts));
    return out;
  }

  /** A groove whose kicks the onset detector hears (sets the kick reference). */
  groove(bars: number, db = -4, overrides: Partial<BeatFeatures> = {}): void {
    for (let i = 0; i < bars * this.meter; i++) {
      this.beat(overrides);
      this.kick(db);
    }
  }

  /**
   * `bars` of build with kicks whose last two beats are silent; returns with
   * the downbeat after the gap announced (and armed).
   */
  buildWithGap(bars = 4) {
    this.bars(bars - 1, TENSE);
    this.beats(3, TENSE);
    this.beat(GAP);
    return this.beat(GAP);
  }

  /** Announce the rest of a drop bar that really happened; the next beat is the following downbeat. */
  dropBar(): void {
    this.beat({ ...IMPACT });
    this.beats(this.meter - 2, { levelDb: -6 });
  }

  /** A breakdown of `bars` from the next beat (a bar line); returns with the bar line after it announced. */
  breakdown(bars: number) {
    this.beat();
    return this.beats(bars * this.meter, QUIET).pop()!;
  }
}

describe('ShowDirector sections', () => {
  it('goes to AMBIENT after a 12 dB fall without kicks, with a breakdown sting', () => {
    const rig = new Rig();
    rig.bars(8);
    expect(rig.director.state).toBe('GROOVE');
    const first = rig.beat({ kickPresent: false, levelDb: -22 });
    expect(rig.director.state).toBe('GROOVE');
    const second = rig.beat({ kickPresent: false, levelDb: -22 });
    expect(rig.director.state).toBe('AMBIENT');
    expect(first.mod.state).toBe('GROOVE');
    expect(ofKind(second.cues, 'sting').map((s) => s.trigger)).toEqual(['breakdown']);
  });

  it('returns to GROOVE after two kicks; a short breakdown never ends in a DROP', () => {
    const rig = new Rig();
    rig.groove(8);
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    rig.bars(1, QUIET);
    rig.beats(2, QUIET);
    // The kick is back on a bar line, harder than before, after 2 bars.
    rig.kick(0);
    rig.beat({ levelDb: -6, lowReturn: false });
    expect(rig.director.state).toBe('AMBIENT');
    rig.beat({ levelDb: -6 });
    expect(rig.director.state).toBe('GROOVE');
    expect(rig.states).toEqual(['GROOVE', 'AMBIENT', 'GROOVE']);
    expect(ofKind(rig.cues, 'flash')).toEqual([]);
    expect(ofKind(rig.cues, 'sting').map((s) => s.trigger)).toEqual(['phrase', 'breakdown', 'groove']);
  });

  it('enters BUILDUP after two beats of high tension', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.beat(TENSE);
    expect(rig.director.state).toBe('GROOVE');
    const res = rig.beat(TENSE);
    expect(rig.director.state).toBe('BUILDUP');
    expect(ofKind(res.cues, 'sting').map((s) => s.trigger)).toEqual(['buildup']);
  });

  it('keeps a kickless build a build: no flapping, no extra cuts', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    rig.bars(2, QUIET);
    const before = rig.cues.length;
    rig.bars(16, { ...GAP, levelDb: -20 });
    expect(rig.states).toEqual(['GROOVE', 'AMBIENT', 'BUILDUP']);
    const cuts = ofKind(rig.cues.slice(before), 'cut');
    expect(cuts.map((c) => c.sceneId)).toEqual(['bld']);
    // Tension gone for two bars: back to the breakdown, strobe off.
    rig.bars(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    const strobes = ofKind(rig.cues, 'strobe');
    expect(strobes.length).toBeGreaterThan(1);
    expect(strobes[strobes.length - 1].on).toBe(false);
  });

  it('follows DROP with PEAK, then COOLDOWN and GROOVE once the energy falls', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    rig.dropBar();
    const entry = rig.beat({ levelDb: -6 });
    expect(rig.director.state).toBe('PEAK');
    expect(ofKind(entry.cues, 'sting').map((s) => s.trigger)).toEqual(['peak']);
    expect(ofKind(entry.cues, 'strobe').map((s) => s.on)).toEqual([false]);
    rig.beats(3, { levelDb: -6 });
    rig.bars(10, { levelDb: -6 });
    expect(rig.director.state).toBe('PEAK');
    // The energy falls by 6 dB: two bars later the peak is over.
    rig.bars(2, { levelDb: -12 });
    rig.beat({ levelDb: -12 });
    expect(rig.director.state).toBe('COOLDOWN');
    rig.bars(DEFAULT_DIRECTOR_CONFIG.cooldownMinBars, { levelDb: -12 });
    expect(rig.director.state).toBe('GROOVE');
    expect(rig.states).toEqual(['GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN', 'GROOVE']);
  });

  it('leaves a long PEAK for GROOVE on a phrase boundary', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    rig.kick();
    rig.dropBar();
    rig.bars(DEFAULT_DIRECTOR_CONFIG.peakMaxBars - 2, { levelDb: -6 });
    expect(rig.director.state).toBe('PEAK');
    rig.bars(1, { levelDb: -6 });
    rig.beat({ levelDb: -6 });
    expect(rig.director.state).toBe('GROOVE');
  });

  it('goes from PEAK straight to AMBIENT on a breakdown', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    rig.kick();
    rig.dropBar();
    rig.bars(4, { levelDb: -6 });
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
  });

  it('advances on synthetic beats without transitions or cues', () => {
    const rig = new Rig();
    rig.bars(8);
    const res = rig.beat({}, { detected: false, barStart: true });
    expect(res.cues).toEqual([]);
    expect(rig.director.state).toBe('GROOVE');
  });
});

describe('ShowDirector drops', () => {
  it('lands a predicted drop on its downbeat once the kick confirms it', () => {
    const rig = new Rig();
    rig.bars(8);
    const armed = rig.buildWithGap();
    const downbeat = rig.lastWall;
    // Nothing a viewer reads as a drop goes out on the prediction alone.
    expect(rig.director.state).toBe('BUILDUP');
    expect(ofKind(armed.cues, 'cut')).toEqual([]);
    expect(ofKind(armed.cues, 'flash')).toEqual([]);
    expect(ofKind(rig.cues, 'strobe').pop()?.on).toBe(false);

    const cues = rig.kick();
    expect(rig.director.state).toBe('DROP');
    const cut = ofKind(cues, 'cut')[0];
    expect(cut.sceneId).toBe('drp');
    expect(cut.transition).toBe('hard');
    expect(cut.at).toBe(downbeat);
    expect(ofKind(cues, 'flash')[0].at).toBe(downbeat);
    expect(ofKind(cues, 'flash')[0].amp).toBe(1);
    expect(ofKind(cues, 'sting').map((s) => [s.trigger, s.at])).toEqual([['drop', downbeat]]);
    const strobe = ofKind(cues, 'strobe')[0];
    expect(strobe.on).toBe(true);
    expect(strobe.maxHz).toBe(3);
    expect(strobe.subdivision / PERIOD).toBeLessThanOrEqual(3);
  });

  it('sends a predrop sting one bar before the expected drop', () => {
    const rig = new Rig();
    rig.bars(8);
    // The build starts on a phrase boundary and runs 8 bars; the roll peaks at the end.
    rig.bars(7, TENSE);
    const lastBar = rig.beat({ ...TENSE, rollRate: 8 });
    const at = rig.lastWall;
    expect(ofKind(lastBar.cues, 'sting').map((s) => [s.trigger, s.at])).toEqual([['predrop', at]]);
    rig.beat({ ...TENSE, rollRate: 8 });
    rig.beat({ ...TENSE, rollRate: 8 });
    rig.beat(GAP);
    rig.beat(GAP);
    expect(rig.lastWall).toBeCloseTo(at + 4 * PERIOD, 9);
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(rig.cues, 'sting').filter((s) => s.trigger === 'predrop').length).toBe(1);
  });

  it('lets a false prediction expire: no DROP, no cut, no flash', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    const before = rig.cues.length;
    // No kick comes: the silence simply goes on.
    rig.bars(3, GAP);
    expect(rig.states).toEqual(['GROOVE', 'BUILDUP']);
    const after = rig.cues.slice(before);
    expect(ofKind(after, 'cut')).toEqual([]);
    expect(ofKind(after, 'flash')).toEqual([]);
    expect(ofKind(after, 'sting').filter((s) => s.trigger === 'drop')).toEqual([]);
  });

  it('ignores a kick outside the window of the armed beat', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    rig.kick(-4, 180);
    expect(rig.director.state).toBe('BUILDUP');
    expect(ofKind(rig.cues, 'flash')).toEqual([]);
  });

  it('retracts a fast-path drop whose beat shows no kick, and can still drop afterwards', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    const internals = rig.director as unknown as { lastCutBeat: number; recent: string[] };
    const before = { lastCutBeat: internals.lastCutBeat, recent: internals.recent.slice() };
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    // The features of that beat: nothing happened (a stray onset).
    const res = rig.beat(GAP);
    expect(rig.director.state).toBe('BUILDUP');
    expect(res.mod.state).toBe('BUILDUP');
    expect(ofKind(res.cues, 'strobe').map((s) => s.on)).toEqual([false]);
    expect(ofKind(res.cues, 'sting')).toEqual([]);
    // The retracted drop left no trace in the cut history.
    expect(internals.lastCutBeat).toBe(before.lastCutBeat);
    expect(internals.recent).toEqual(before.recent);
    // The real drop, two beats later, is not locked out by the retracted one.
    rig.beat(GAP);
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    rig.dropBar();
    rig.beat({ levelDb: -6 });
    expect(rig.director.state).toBe('PEAK');
  });

  it('retracts a provisional drop on a synthetic beat', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    const internals = rig.director as unknown as { activeSceneId: string };
    const preDrop = internals.activeSceneId;
    expect(preDrop).not.toBe('');
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    const res = rig.beat({}, { detected: false });
    expect(rig.director.state).toBe('BUILDUP');
    expect(res.mod.state).toBe('BUILDUP');
    // The cut back to the pre-drop scene lands on the next bar line.
    rig.beat({}, { barStart: true });
    expect(ofKind(rig.cues, 'cut').some((c) => c.sceneId === preDrop)).toBe(true);
  });

  it('catches an unpredicted drop off the bar line on the fast path', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.bars(3, TENSE);
    rig.beat(TENSE);
    rig.beat(GAP);
    const armed = rig.beat(GAP, { barStart: false });
    expect(rig.beatInBar).not.toBe(1);
    const at = rig.lastWall;
    expect(ofKind(armed.cues, 'flash')).toEqual([]);
    const cues = rig.kick(-4, 6);
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(cues, 'cut')[0].at).toBe(at);
    expect(ofKind(cues, 'flash')[0].at).toBe(at);
  });

  it('stamps the cues with the kick when it is far from the announced beat', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    const at = rig.lastWall;
    const cues = rig.kick(-4, 60);
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(cues, 'cut')[0].at).toBeCloseTo(at + 0.06, 6);
  });

  it('takes a kick that was detected just before its beat was announced', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.bars(3, TENSE);
    rig.beats(3, TENSE);
    rig.beat(GAP);
    // The onset of the downbeat arrives 10 ms before the announcement of that beat.
    const kickAt = rig.wall - 0.01;
    rig.director.onAudio(kickAt + DEFAULT_DIRECTOR_CONFIG.kickLatencyMs / 1000, true, 0.5);
    expect(rig.director.state).toBe('BUILDUP');
    const res = rig.beat(GAP);
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(res.cues, 'cut')[0].at).toBe(rig.lastWall);
  });

  it('falls back to the features one beat late when no onset was reported', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    const downbeat = rig.lastWall;
    const res = rig.beat(IMPACT);
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(res.cues, 'cut')[0].at).toBeCloseTo(downbeat + PERIOD, 9);
    // The section still counts from the real downbeat: PEAK starts one bar after it.
    rig.beats(2, { levelDb: -6 });
    expect(rig.director.state).toBe('DROP');
    rig.beat({ levelDb: -6 });
    expect(rig.director.state).toBe('PEAK');
    expect(rig.lastWall).toBeCloseTo(downbeat + METER * PERIOD, 9);
  });

  it('sees a drop without a gap in the features (low end back on a bar line)', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.bars(4, TENSE);
    rig.beat(TENSE);
    expect(rig.director.state).toBe('BUILDUP');
    rig.beat(IMPACT);
    expect(rig.director.state).toBe('DROP');
  });

  it('blocks a second drop until the lockout has passed', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap();
    rig.kick();
    rig.dropBar();
    expect(rig.director.state).toBe('DROP');
    // A second build right away: its gap ends 5 bars after the drop.
    rig.buildWithGap(4);
    expect(rig.director.state).toBe('BUILDUP');
    rig.kick();
    expect(rig.director.state).toBe('BUILDUP');
    // Another gap 9 bars after the drop is taken.
    rig.beat({ ...TENSE, levelDb: -6 });
    rig.beats(3, TENSE);
    rig.buildWithGap(3);
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    expect(rig.states.filter((s) => s === 'DROP').length).toBe(2);
  });

  it('treats a hard kick return after a long breakdown as a DROP on the downbeat', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    const armed = rig.breakdown(8);
    const downbeat = rig.lastWall;
    expect(rig.director.state).toBe('AMBIENT');
    expect(ofKind(armed.cues, 'flash')).toEqual([]);
    const cues = rig.kick(-3);
    expect(rig.director.state).toBe('DROP');
    expect(ofKind(cues, 'cut')[0].at).toBe(downbeat);
    expect(ofKind(cues, 'flash')[0].at).toBe(downbeat);
    rig.dropBar();
    rig.beat({ levelDb: -6 });
    expect(rig.states).toEqual(['GROOVE', 'AMBIENT', 'DROP', 'PEAK']);
  });

  it('makes a soft re-entry after a breakdown a plain GROOVE transition', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    rig.breakdown(8);
    // The kick comes back 2 dB softer than the groove's, the beat 3 dB lower.
    rig.kick(-8);
    const res = rig.beat({ levelDb: -13, lowReturn: true });
    expect(rig.director.state).toBe('GROOVE');
    expect(ofKind(res.cues, 'sting').map((s) => s.trigger)).toEqual(['groove']);
    rig.bars(2, { levelDb: -13 });
    expect(rig.states).toEqual(['GROOVE', 'AMBIENT', 'GROOVE']);
    expect(ofKind(rig.cues, 'flash')).toEqual([]);
    // It crossfades to a groove scene on the next bar line instead of cutting.
    const cut = ofKind(rig.cues, 'cut').pop();
    expect(cut?.sceneId).toBe('gro');
    expect(cut?.transition).toBe('xfade');
  });

  it('decides a return at groove level from the features, one beat late', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    rig.breakdown(8);
    // As hard as the groove's kicks, not harder: the onset alone is not enough.
    rig.kick(-6);
    expect(rig.director.state).toBe('AMBIENT');
    rig.beat({ levelDb: -10, lowReturn: true });
    expect(rig.director.state).toBe('DROP');
  });

  it('drops a kickless build on a bar-line kick, not on a bass note', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    rig.beats(2, QUIET);
    rig.bars(3, { ...GAP, levelDb: -20 });
    rig.beats(2, { ...GAP, levelDb: -20 });
    expect(rig.director.state).toBe('BUILDUP');
    // A low transient 9 dB under the groove's kicks on a downbeat.
    rig.kick(-15);
    expect(rig.director.state).toBe('BUILDUP');
    rig.beat({ ...GAP, levelDb: -20, kickPresent: true });
    expect(rig.director.state).toBe('BUILDUP');
    // A kick off the bar line does nothing either.
    rig.beats(2, { ...GAP, levelDb: -20 });
    rig.kick(-5);
    expect(rig.director.state).toBe('BUILDUP');
    rig.beat({ ...GAP, levelDb: -20 });
    rig.beats(METER + 2, { ...GAP, levelDb: -20 });
    while (rig.beatInBar !== 1) rig.beat({ ...GAP, levelDb: -20 });
    rig.kick(-5);
    expect(rig.director.state).toBe('DROP');
  });

  it('measures the armed beat from its first onset, not a softer second one', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    rig.beats(2, QUIET);
    rig.bars(3, { ...GAP, levelDb: -20 });
    rig.beats(2, { ...GAP, levelDb: -20 });
    rig.beats(METER + 2, { ...GAP, levelDb: -20 });
    while (rig.beatInBar !== 1) rig.beat({ ...GAP, levelDb: -20 });
    // The bar-line kick is hard enough; a bass note 14 ms later is not, and it
    // lands just before the probe window closes.
    const t = rig.lastWall + DEFAULT_DIRECTOR_CONFIG.kickLatencyMs / 1000;
    const hard = 10 ** (-5 / 20);
    const soft = 10 ** (-20 / 20);
    rig.director.onAudio(t, true, hard);
    rig.director.onAudio(t + 0.0058, false, hard);
    rig.director.onAudio(t + 0.0116, false, hard);
    rig.director.onAudio(t + 0.0145, true, soft);
    rig.director.onAudio(t + 0.0174, false, soft);
    expect(rig.director.state).toBe('DROP');
  });

  it('retracts a kickless build drop whose beat is far under the groove', () => {
    const rig = new Rig();
    rig.groove(8, -6);
    rig.beats(2, QUIET);
    rig.bars(3, { ...GAP, levelDb: -20 });
    rig.beats(2, { ...GAP, levelDb: -20 });
    rig.beats(METER + 2, { ...GAP, levelDb: -20 });
    while (rig.beatInBar !== 1) rig.beat({ ...GAP, levelDb: -20 });
    rig.kick(-5);
    expect(rig.director.state).toBe('DROP');
    // The beat's features: a kick, but 14 dB under the groove's kicks.
    rig.beat({ ...GAP, kickPresent: true, levelDb: -20 });
    expect(rig.director.state).toBe('BUILDUP');
  });

  for (const pattern of [
    { name: 'one kick per bar in 3/4', meter: 3, every: 3 },
    { name: 'one kick per bar in 4/4', meter: 4, every: 4 },
    { name: 'half-time kicks', meter: 4, every: 2 },
  ]) {
    it(`never drops, builds or breaks down on a sparse groove: ${pattern.name}`, () => {
      const rig = new Rig({ meter: pattern.meter });
      for (let i = 0; i < 40 * pattern.meter; i++) {
        // Features of the previous beat; the kick sounds on beat 0 of the pattern.
        const prevKick = (i + pattern.every - 1) % pattern.every === 0;
        rig.beat({ kickPresent: prevKick, levelDb: prevKick ? -14 : -22, lowReturn: false });
        if (i % pattern.every === 0) rig.kick(-6);
      }
      expect(rig.states).toEqual(['GROOVE']);
      expect(ofKind(rig.cues, 'flash')).toEqual([]);
      expect(ofKind(rig.cues, 'strobe')).toEqual([]);
    });
  }

  it('does not take the bar-line kicks of a sparse pattern inside a build for drops', () => {
    const rig = new Rig();
    rig.bars(8);
    for (let i = 0; i < 12 * METER; i++) {
      const prevKick = (i + 3) % 4 === 0;
      rig.beat({ ...TENSE, kickPresent: prevKick, levelDb: prevKick ? -12 : -16, lowReturn: false });
      if (i % 4 === 0) rig.kick(-5);
    }
    expect(rig.states).toEqual(['GROOVE', 'BUILDUP']);
    expect(ofKind(rig.cues, 'flash')).toEqual([]);
  });
});

describe('ShowDirector strobe', () => {
  function buildStrobes(settings: Partial<ShowSettings>) {
    const rig = new Rig({ settings });
    rig.bars(8);
    rig.buildWithGap(8);
    return { rig, strobes: ofKind(rig.cues, 'strobe') };
  }

  it('escalates with the build, with clean values and never above the cap', () => {
    const { strobes } = buildStrobes({});
    // One cue per step, not one per beat: three steps and the dark gap.
    expect(strobes.map((s) => [s.on, s.subdivision, s.maxHz])).toEqual([
      [true, 0.25, 3],
      [true, 0.5, 3],
      [true, 1, 3],
      [false, 1, 0],
    ]);
    for (const s of strobes.filter((c) => c.on)) expect(s.subdivision / PERIOD).toBeLessThanOrEqual(s.maxHz);
    // The fastest step starts two bars before the expected drop.
    const top = strobes[2];
    const gapOff = strobes[3];
    expect(gapOff.at - top.at).toBeCloseTo((2 * METER - 1) * PERIOD, 6);
  });

  it('uses the 8 Hz cap without flash safety', () => {
    const { rig, strobes } = buildStrobes({ flashSafety: false });
    expect(strobes.filter((s) => s.on).map((s) => [s.subdivision, s.maxHz])).toEqual([
      [0.5, 8],
      [1, 8],
      [2, 8],
    ]);
    const cues = rig.kick();
    const drop = ofKind(cues, 'strobe')[0];
    expect([drop.on, drop.subdivision, drop.maxHz]).toEqual([true, 2, 8]);
  });

  it('is off after every way out of a build', () => {
    const lastStrobe = (rig: Rig) => ofKind(rig.cues, 'strobe').pop();
    // The build fizzles out into the groove.
    const fizzle = new Rig();
    fizzle.bars(8);
    fizzle.bars(4, TENSE);
    expect(lastStrobe(fizzle)?.on).toBe(true);
    fizzle.bars(3);
    expect(fizzle.director.state).toBe('GROOVE');
    expect(lastStrobe(fizzle)?.on).toBe(false);
    // The build ends in a breakdown.
    const broke = new Rig();
    broke.bars(8);
    broke.bars(4, TENSE);
    broke.bars(3, QUIET);
    expect(broke.director.state).toBe('AMBIENT');
    expect(lastStrobe(broke)?.on).toBe(false);
    // The build drops: on for the impact bar, off with PEAK.
    const dropped = new Rig();
    dropped.bars(8);
    dropped.buildWithGap();
    dropped.kick();
    expect(lastStrobe(dropped)?.on).toBe(true);
    dropped.dropBar();
    dropped.beat({ levelDb: -6 });
    expect(dropped.director.state).toBe('PEAK');
    expect(lastStrobe(dropped)?.on).toBe(false);
    dropped.bars(8, { levelDb: -6 });
    expect(lastStrobe(dropped)?.on).toBe(false);
  });

  it('resumes after the gap when no drop came, without stepping back', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.buildWithGap(8);
    rig.bars(2, GAP);
    expect(rig.director.state).toBe('BUILDUP');
    const strobes = ofKind(rig.cues, 'strobe');
    expect(strobes.pop()).toMatchObject({ on: true, subdivision: 1, maxHz: 3 });
  });
});

describe('ShowDirector phrases and scenes', () => {
  it('clears the transition history on reset', () => {
    const rig = new Rig();
    const internals = rig.director as unknown as {
      recentFx: string[];
      pickFx: (state: DirectorState, punch: boolean) => string | null;
    };
    for (let i = 0; i < 4; i++) internals.pickFx('GROOVE', false);
    expect(internals.recentFx.length).toBe(3);
    rig.director.reset();
    expect(internals.recentFx).toEqual([]);
  });

  it('re-anchors the phrase when a late detection moves the bar line', () => {
    const rig = new Rig();
    rig.beats(3);
    const director = rig.director;
    // The bar line is still on beat 1, so the phrase sits two beats in.
    expect(director.phrase.beat).toBe(2);
    director.onBarReanchor(METER);
    expect(director.phrase.beat).toBe(0);
    // The next bar start continues the phrase from the new anchor.
    rig.beat({}, { barStart: true });
    expect(director.phrase.beat).toBe(0);
  });

  it('cuts on phrase boundaries: every 8 bars in GROOVE, every 4 at cutRate 2', () => {
    const run = (cutRate: 1 | 2) => {
      const rig = new Rig({ settings: { cutRate } });
      rig.bars(17);
      return rig;
    };
    const one = run(1);
    expect(ofKind(one.cues, 'cut').map((c) => c.at / (METER * PERIOD))).toEqual([0, 8, 16]);
    expect(ofKind(one.cues, 'sting').map((s) => [s.trigger, s.at / (METER * PERIOD)])).toEqual([
      ['phrase', 8],
      ['phrase', 16],
    ]);
    expect(ofKind(run(2).cues, 'cut').length).toBe(5);
  });

  it('phrase cuts stay hard with phraseFx off, and never use a switched-off transition', () => {
    const hard = new Rig({ settings: { phraseFx: false } });
    hard.bars(17);
    expect(ofKind(hard.cues, 'cut').map((c) => c.transition)).toEqual(['hard', 'hard', 'hard']);

    const punch = TRANSITIONS.filter((t) => t.punch).map((t) => t.id);
    const keep = 'whip';
    const rig = new Rig({ settings: { cutRate: 2, transitionsOff: punch.filter((id) => id !== keep) } });
    rig.bars(33);
    const later = ofKind(rig.cues, 'cut').slice(1);
    expect(later.length).toBeGreaterThan(3);
    for (const c of later) expect(c.fx).toBe(keep);

    // Every punch transition off: a plain hard cut.
    const none = new Rig({ settings: { transitionsOff: punch } });
    none.bars(17);
    expect(ofKind(none.cues, 'cut').map((c) => c.transition)).toEqual(['hard', 'hard', 'hard']);
  });

  it('varies phrase transitions and takes a manual one on demand', () => {
    const rig = new Rig({ settings: { cutRate: 2 } });
    rig.bars(65);
    const fx = ofKind(rig.cues, 'cut').slice(1).map((c) => c.fx);
    expect(new Set(fx).size).toBeGreaterThan(4);
    for (let i = 1; i < fx.length; i++) expect(fx[i]).not.toBe(fx[i - 1]);

    const [msg] = rig.director.transitionNow('cube', 2, 100);
    expect(msg.at).toBe(100);
    expect(msg.cue).toMatchObject({ kind: 'cut', transition: 'xfade', fx: 'cube', xfadeMs: 2 * PERIOD * 1000 });
  });

  it('stretches a transition to its minBeats, fired by hand or on a phrase cut', () => {
    const rig = new Rig({
      scenes: SCENES.map((s) => ({ ...s, styles: ['fossil-record'] })),
      settings: { styleSet: 'fossil-record', cutRate: 2, transitionsOff: TRANSITIONS.filter((t) => t.id !== 'chomp').map((t) => t.id) },
    });
    rig.bars(40);
    const chomps = ofKind(rig.cues, 'cut').filter((c) => c.fx === 'chomp');
    expect(chomps.length).toBeGreaterThan(0);
    for (const c of chomps) expect(c.xfadeMs).toBeCloseTo(4 * PERIOD * 1000, 3);
    const [msg] = rig.director.transitionNow('chomp', 1, 100);
    expect(msg.cue).toMatchObject({ fx: 'chomp' });
    expect((msg.cue as { xfadeMs: number }).xfadeMs).toBeCloseTo(4 * PERIOD * 1000, 3);
    expect((rig.director.transitionNow('chomp', 8, 100)[0].cue as { xfadeMs: number }).xfadeMs).toBeCloseTo(8 * PERIOD * 1000, 3);
  });

  it('re-anchors the phrase at the drop and cuts PEAK every 4 bars from it', () => {
    const rig = new Rig({
      scenes: [...SCENES, { id: 'pk1', tags: ['PEAK'] }, { id: 'pk2', tags: ['PEAK'] }, { id: 'pk3', tags: ['PEAK'] }],
    });
    rig.bars(8);
    rig.bars(1);
    // The build is not aligned to the first phrase; the drop is 5.5 bars after it.
    rig.buildWithGap(4);
    const drop = rig.lastWall;
    rig.kick();
    expect(rig.director.phrase).toEqual({ beat: 0, beats: 8 * METER });
    const before = rig.cues.length;
    rig.dropBar();
    rig.bars(16, { levelDb: -6 });
    const bar = METER * PERIOD;
    const cuts = ofKind(rig.cues.slice(before), 'cut');
    expect(cuts.map((c) => Math.round((c.at - drop) / bar))).toEqual([4, 8, 12, 16]);
    for (const c of cuts) {
      // Phrase cuts are one-beat punch transitions starting on the boundary.
      expect(c.transition).toBe('xfade');
      expect(c.xfadeMs).toBeCloseTo(PERIOD * 1000, 6);
      expect(transitionById(c.fx ?? '')?.punch).toBe(true);
      expect(c.sceneId.startsWith('pk')).toBe(true);
    }
    const stings = ofKind(rig.cues.slice(before), 'sting');
    expect(stings.map((s) => [s.trigger, Math.round((s.at - drop) / bar)])).toEqual([
      ['peak', 1],
      ['phrase', 8],
      ['phrase', 16],
    ]);
    expect(rig.director.phrase.beat).toBe(METER - 1);
  });

  it('falls back from PEAK to DROP to GROOVE tags, and to the whole catalog', () => {
    const peakCut = (scenes: CatalogScene[]) => {
      const rig = new Rig({ scenes });
      rig.bars(8);
      rig.buildWithGap();
      rig.kick();
      rig.dropBar();
      const before = rig.cues.length;
      rig.bars(4, { levelDb: -6 });
      return ofKind(rig.cues.slice(before), 'cut').map((c) => c.sceneId);
    };
    expect(peakCut(SCENES)).toEqual(['drp']);
    expect(peakCut([{ id: 'a', tags: ['AMBIENT'] }, { id: 'g', tags: ['GROOVE'] }])).toEqual(['g']);
    expect(peakCut([{ id: 'only', tags: ['AMBIENT'] }])).toEqual(['only']);
    expect(
      peakCut([...SCENES, { id: 'pk', tags: ['PEAK'] }]),
    ).toEqual(['pk']);
  });

  it('counts a clock that reports 2/4 in four-beat bars', () => {
    const rig = new Rig({ meter: 2 });
    rig.bars(34);
    // 8 musical bars are 16 of the clock's bars.
    expect(ofKind(rig.cues, 'cut').map((c) => c.at / (2 * PERIOD))).toEqual([0, 16, 32]);
    expect(rig.director.phrase.beats).toBe(32);
  });

  it('uses 16-bar phrases after a section of 16 bars', () => {
    const rig = new Rig();
    rig.bars(16);
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    expect(rig.director.phrase.beats).toBe(16 * METER);
  });

  it('lets a manual next scene replace a queued crossfade', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.beat();
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    const manual = rig.director.command('nextScene', rig.wall);
    expect(manual[0].cue.kind).toBe('cut');
    const chosen = rig.director.activeScene;
    const before = rig.cues.length;
    rig.bars(3, QUIET);
    expect(ofKind(rig.cues.slice(before), 'cut')).toEqual([]);
    expect(rig.director.activeScene).toBe(chosen);
  });
});

describe('ShowDirector settings', () => {
  function dropWith(settings: Partial<ShowSettings>) {
    const rig = new Rig({ settings });
    rig.bars(8);
    rig.buildWithGap(8);
    const cues = rig.kick();
    return { rig, cues };
  }

  it('scales the show with intensity: flashes, strobe, mods and the peak cut rate', () => {
    const full = dropWith({ intensity: 1 });
    const mid = dropWith({ intensity: 0.4 });
    const off = dropWith({ intensity: 0 });
    expect(ofKind(full.cues, 'flash')[0].amp).toBe(1);
    expect(ofKind(mid.cues, 'flash')[0].amp).toBeCloseTo(0.5, 6);
    expect(ofKind(off.cues, 'flash')).toEqual([]);
    // Low intensity: the build strobe stops one step early and the drop does not strobe.
    expect(Math.max(...ofKind(full.rig.cues, 'strobe').map((s) => (s.on ? s.subdivision : 0)))).toBe(1);
    expect(Math.max(...ofKind(mid.rig.cues, 'strobe').map((s) => (s.on ? s.subdivision : 0)))).toBe(0.5);
    expect(ofKind(mid.cues, 'strobe')).toEqual([]);
    expect(ofKind(off.rig.cues, 'strobe')).toEqual([]);
    // The cut still happens: intensity is not the auto director switch.
    expect(ofKind(off.cues, 'cut').length).toBe(1);

    const modOf = (r: Rig) => r.beat(IMPACT).mod;
    const a = modOf(full.rig);
    const b = modOf(mid.rig);
    const c = modOf(off.rig);
    expect(a.bloom).toBeGreaterThan(b.bloom);
    expect(b.bloom).toBeGreaterThan(c.bloom);
    expect(a.contrast).toBeGreaterThan(b.contrast);
    expect(c.contrast).toBeCloseTo(1, 6);
    expect(c.zoom).toBeCloseTo(1, 6);

    const peakCuts = (r: Rig) => {
      r.beats(METER - 1, { levelDb: -6 });
      const before = r.cues.length;
      r.bars(8, { levelDb: -6 });
      return ofKind(r.cues.slice(before), 'cut').length;
    };
    expect(peakCuts(full.rig)).toBe(2);
    expect(peakCuts(mid.rig)).toBe(1);
  });

  it('tracks the music but touches nothing on screen while the auto director is off', () => {
    const rig = new Rig({ settings: { autoDirector: false } });
    rig.bars(8);
    rig.buildWithGap(8);
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    rig.dropBar();
    const res = rig.beat({ levelDb: -6 });
    expect(res.mod.state).toBe('PEAK');
    rig.bars(8, { levelDb: -6 });
    expect(rig.cues.filter((c) => c.cue.kind !== 'sting')).toEqual([]);
    expect(ofKind(rig.cues, 'sting').map((s) => s.trigger)).toEqual(['phrase', 'buildup', 'predrop', 'drop', 'peak', 'phrase']);
    // Its idea of the scene on screen did not move.
    expect(rig.director.activeScene).toBe('');
    // Manual commands still work and are what it then believes is showing.
    const cut = rig.director.command('nextScene', 1);
    expect(cut[0].cue.kind).toBe('cut');
    expect(rig.director.activeScene).toBe(cut[0].cue.kind === 'cut' ? cut[0].cue.sceneId : '');
    expect(rig.director.command('blackoutOn', 1)[0].cue).toEqual({ kind: 'blackout', on: true });
    rig.director.setActiveScene('amb');
    expect(rig.director.activeScene).toBe('amb');
    const picked = rig.director.cutTo('drp', 2);
    expect(picked).toEqual([{ type: 'cue', at: 2, cue: { kind: 'cut', sceneId: 'drp', transition: 'hard', xfadeMs: 0 } }]);
    expect(rig.director.activeScene).toBe('drp');
  });

  it('turns a running strobe off and drops a queued cut when the auto director is switched off', () => {
    const rig = new Rig();
    rig.bars(8);
    rig.bars(2, TENSE);
    expect(ofKind(rig.cues, 'strobe').pop()?.on).toBe(true);
    const scene = rig.director.activeScene;
    rig.director.applySettings({ ...DEFAULT_SHOW_SETTINGS, autoDirector: false });
    const res = rig.beat(TENSE);
    expect(ofKind(res.cues, 'strobe').map((s) => s.on)).toEqual([false]);
    rig.bars(4, TENSE);
    rig.bars(4, QUIET);
    expect(ofKind(rig.cues, 'strobe').pop()?.on).toBe(false);
    expect(rig.director.activeScene).toBe(scene);
    // Switched back on, it picks up at the next phrase boundary without a burst of cues.
    rig.director.applySettings({ ...DEFAULT_SHOW_SETTINGS });
    const back = rig.beat(QUIET);
    expect(ofKind(back.cues, 'cut')).toEqual([]);
  });

  it('emits calibration flashes on every detected beat, also with the auto director off', () => {
    for (const autoDirector of [true, false]) {
      const rig = new Rig({ settings: { calibrationFlash: true, autoDirector } });
      rig.beat();
      const res = rig.beat();
      const flash = ofKind(res.cues, 'flash');
      expect(flash.length).toBe(1);
      expect(flash[0].amp).toBe(0.5);
      expect(flash[0].border).toBe(true);
    }
  });
});

describe('palettes and mods', () => {
  it('covers every state, PEAK included', () => {
    for (const state of DIRECTOR_STATES) {
      const p = paletteFor(state, 0.3, 0.5);
      expect(p.length).toBe(4);
      for (const c of p) for (const v of c) expect(v >= 0 && v <= 1).toBe(true);
      const m = modFor(state, 0.5);
      expect(Number.isFinite(m.zoom + m.contrast + m.saturation + m.bloom)).toBe(true);
    }
  });

  it('makes PEAK stronger than GROOVE and COOLDOWN, DROP strongest', () => {
    const groove = modFor('GROOVE', 0);
    const peak = modFor('PEAK', 0);
    const drop = modFor('DROP', 0);
    const cool = modFor('COOLDOWN', 0);
    for (const key of ['contrast', 'saturation', 'bloom'] as const) {
      expect(peak[key]).toBeGreaterThan(groove[key]);
      expect(peak[key]).toBeGreaterThan(cool[key]);
      expect(drop[key]).toBeGreaterThan(peak[key]);
    }
  });

  it('gives AMBIENT a coloured palette that follows the hue', () => {
    const chroma = (c: number[]) => Math.max(...c) - Math.min(...c);
    const a = paletteFor('AMBIENT', 0.1, 0);
    const b = paletteFor('AMBIENT', 0.6, 0);
    expect(Math.max(...a.map(chroma))).toBeGreaterThan(0.25);
    expect(a).not.toEqual(b);
    // Calmer than the groove: a narrower spread of colours.
    const g = paletteFor('GROOVE', 0.1, 0);
    expect(Math.max(...a.map(chroma))).toBeLessThan(Math.max(...g.map(chroma)));
  });
});

describe('style sets', () => {
  const STYLED: CatalogScene[] = [
    { id: 'a-amb', tags: ['AMBIENT'], styles: ['a'] },
    { id: 'a-gro', tags: ['GROOVE'], styles: ['a'] },
    { id: 'a-gro2', tags: ['GROOVE'], styles: ['a'] },
    { id: 'a-drp', tags: ['DROP'], styles: ['a'] },
    { id: 'b-amb', tags: ['AMBIENT'], styles: ['b'] },
    { id: 'b-gro', tags: ['GROOVE'], styles: ['b'] },
    { id: 'b-gro2', tags: ['GROOVE'], styles: ['b'] },
    { id: 'loose', tags: ['GROOVE'] },
  ];
  const bar = METER * PERIOD;
  const setOf = (id: string) => id.split('-')[0];

  it('stays in one set through a long groove and moves on at a phrase cut after styleMaxBars', () => {
    const rig = new Rig({ scenes: STYLED });
    rig.bars(DEFAULT_DIRECTOR_CONFIG.styleMaxBars + 1);
    const cuts = ofKind(rig.cues, 'cut');
    const before = cuts.filter((c) => c.at < DEFAULT_DIRECTOR_CONFIG.styleMaxBars * bar - 1e-6);
    const after = cuts.filter((c) => c.at >= DEFAULT_DIRECTOR_CONFIG.styleMaxBars * bar - 1e-6);
    expect(before.length).toBeGreaterThan(4);
    for (const c of before) expect(setOf(c.sceneId)).toBe('a');
    expect(after.map((c) => setOf(c.sceneId))).toEqual(['b']);
    expect(after[0].transition).toBe('xfade');
    expect(rig.director.style).toBe('b');
    expect(rig.beat().mod.style).toBe('b');
  });

  it('moves on at a breakdown only once the set has run styleMinBars', () => {
    const early = new Rig({ scenes: STYLED });
    early.groove(16);
    early.beats(2, QUIET);
    early.bars(3, QUIET);
    expect(early.director.state).toBe('AMBIENT');
    expect(early.director.style).toBe('a');

    const late = new Rig({ scenes: STYLED });
    late.groove(DEFAULT_DIRECTOR_CONFIG.styleMinBars);
    const from = late.cues.length;
    late.beats(2, QUIET);
    late.bars(3, QUIET);
    expect(late.director.state).toBe('AMBIENT');
    expect(late.director.style).toBe('b');
    // The groove's own phrase cut on bar 32 comes first; the breakdown's crossfade follows.
    const cuts = ofKind(late.cues.slice(from), 'cut');
    expect(cuts.map((c) => setOf(c.sceneId))).toEqual(['a', 'b']);
    expect(cuts[1].sceneId).toBe('b-amb');
    expect(cuts[1].transition).toBe('xfade');
  });

  it('keeps the set from the build through its drop', () => {
    const rig = new Rig({ scenes: STYLED });
    rig.groove(DEFAULT_DIRECTOR_CONFIG.styleMaxBars - 6);
    rig.buildWithGap(8);
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    expect(setOf(rig.director.activeScene)).toBe('a');
    expect(rig.director.style).toBe('a');
  });

  it('honours a pinned set and the whole-catalog choice', () => {
    const pinned = new Rig({ scenes: STYLED, settings: { styleSet: 'b' } });
    pinned.bars(80);
    for (const c of ofKind(pinned.cues, 'cut')) expect(setOf(c.sceneId)).toBe('b');
    expect(pinned.director.command('nextStyle', pinned.wall)).toEqual([]);

    const all = new Rig({ scenes: STYLED, settings: { styleSet: 'all' } });
    expect(all.director.style).toBe('');
    expect(all.beat().mod.style).toBeUndefined();
    all.bars(80);
    const ids = new Set(ofKind(all.cues, 'cut').map((c) => c.sceneId));
    expect(ids.has('loose') || [...ids].some((id) => setOf(id) === 'b')).toBe(true);
  });

  it('cycles like auto under a pin to a set that has no scene', () => {
    const rig = new Rig({ scenes: STYLED, settings: { styleSet: 'zz' } });
    rig.bars(DEFAULT_DIRECTOR_CONFIG.styleMaxBars + 1);
    expect(rig.director.style).toBe('b');
  });

  it('cuts to the next set at once on nextStyle, and on a pin at the next bar line', () => {
    const rig = new Rig({ scenes: STYLED });
    rig.bars(2);
    const cut = rig.director.command('nextStyle', rig.wall);
    expect(cut.length).toBe(1);
    expect(setOf((cut[0].cue as CueOf<'cut'>).sceneId)).toBe('b');

    rig.director.applySettings({ ...DEFAULT_SHOW_SETTINGS, styleSet: 'a' });
    const from = rig.cues.length;
    rig.bars(1);
    const cuts = ofKind(rig.cues.slice(from), 'cut');
    expect(cuts.length).toBe(1);
    expect(setOf(cuts[0].sceneId)).toBe('a');
    expect(cuts[0].transition).toBe('xfade');
  });

  it('cycles built-in sets first and tints the palette towards the set', () => {
    expect(styleOrder(['zz', 'warehouse', 'extinct', 'inner-landscape'])).toEqual(['inner-landscape', 'extinct', 'warehouse', 'zz']);
    expect(styleOrder(['auto', 'all', 'duality', 'extinct'])).toEqual(['extinct']);
    expect(worldOf(STYLE_IMPORTED)).toBe('light');
    expect(styleBars('fossil-record')).toBe(1.5);
    expect(styleBars('bloom')).toBe(1.2);
    expect(styleBars('extinct')).toBe(1);
    expect(styleBars('zz')).toBe(1);
    const base = paletteFor('GROOVE', 0.2, 0);
    expect(tintPalette(base, 'zz')).toEqual(base);
    expect(tintPalette(base, 'light-lab')).toEqual(base);
    const inner = STYLE_SETS.find((s) => s.id === 'inner-landscape')!;
    const innerPalette = inner.palette!;
    const tinted = tintPalette(base, inner.id);
    for (let i = 0; i < 4; i++) {
      for (let k = 0; k < 3; k++) {
        expect(Math.abs(tinted[i][k] - innerPalette[i][k])).toBeLessThanOrEqual(Math.abs(base[i][k] - innerPalette[i][k]) + 1e-9);
      }
    }
    const rig = new Rig({ scenes: [{ id: 'p', tags: ['GROOVE'], styles: ['inner-landscape'] }] });
    const mod = rig.beat().mod;
    expect(mod.style).toBe('inner-landscape');
  });

  it('cuts away from a scene whose set disappears from the catalog', () => {
    const rig = new Rig({
      scenes: [
        { id: 'a-gro', tags: ['GROOVE'], styles: ['a'] },
        { id: 'b-gro', tags: ['GROOVE'], styles: ['b'] },
      ],
    });
    rig.bars(2);
    expect(rig.director.style).toBe('a');
    expect(rig.director.activeScene).toBe('a-gro');
    rig.director.setCatalog([{ id: 'b-gro', tags: ['GROOVE'], styles: ['b'] }]);
    expect(rig.director.style).toBe('b');
    const from = rig.cues.length;
    rig.bars(1);
    expect(ofKind(rig.cues.slice(from), 'cut').some((c) => c.sceneId === 'b-gro')).toBe(true);
  });

  it('emits no cut when the catalog is empty', () => {
    const rig = new Rig({ scenes: [] });
    rig.bars(1);
    expect(ofKind(rig.cues, 'cut')).toEqual([]);
  });

  it('gives the set a fresh run after All mode', () => {
    const rig = new Rig({ scenes: STYLED });
    rig.bars(DEFAULT_DIRECTOR_CONFIG.styleMaxBars - 1);
    rig.director.applySettings({ ...DEFAULT_SHOW_SETTINGS, styleSet: 'all' });
    rig.bars(10);
    rig.director.applySettings({ ...DEFAULT_SHOW_SETTINGS, styleSet: 'auto' });
    const from = rig.cues.length;
    rig.bars(8);
    expect(rig.director.style).toBe('a');
    expect(ofKind(rig.cues.slice(from), 'cut').some((c) => c.sceneId.startsWith('b-'))).toBe(false);
  });
});

describe('duality', () => {
  const DUAL: CatalogScene[] = [
    { id: 'aero-gro', tags: ['GROOVE', 'BUILDUP'], styles: ['extinct'] },
    { id: 'aero-drp', tags: ['DROP', 'PEAK'], styles: ['extinct'] },
    { id: 'fossil-gro', tags: ['GROOVE', 'BUILDUP'], styles: ['fossil-record'] },
    { id: 'fossil-drp', tags: ['DROP', 'PEAK'], styles: ['fossil-record'] },
    { id: 'inner-amb', tags: ['AMBIENT', 'COOLDOWN'], styles: ['inner-landscape'] },
    { id: 'inner-bld', tags: ['BUILDUP', 'AMBIENT'], styles: ['inner-landscape'] },
    { id: 'lab', tags: ['GROOVE', 'AMBIENT', 'DROP'], styles: ['light-lab'] },
  ];
  const sideOf = (id: string) => (id.startsWith('inner') ? 'dark' : id.startsWith('lab') ? 'none' : 'light');
  const darkFx = new Set(TRANSITIONS.filter((t) => t.worlds.includes('dark')).map((t) => t.id));

  it('is the default and swings with the music: groove light, breakdown and its build dark, drop light', () => {
    expect(DEFAULT_SHOW_SETTINGS.styleSet).toBe('duality');
    const rig = new Rig({ scenes: DUAL });
    rig.groove(8, -6);
    expect(rig.director.world).toBe('light');
    expect(rig.beat().mod.world).toBe('light');
    const grooveEnd = rig.cues.length;
    rig.beats(2, QUIET);
    expect(rig.director.state).toBe('AMBIENT');
    expect(rig.director.world).toBe('dark');
    expect(rig.director.style).toBe('inner-landscape');
    const breakdown = ofKind(rig.cues.slice(grooveEnd), 'sting');
    expect(breakdown.map((s) => [s.trigger, s.world])).toEqual([['breakdown', 'dark']]);
    // The sting names the set on screen, so overlays scoped to other sets stay off.
    expect(breakdown[0].style).toBe('inner-landscape');
    // The side change cuts at once, so the sting and the new scene share a time.
    const darkCut = ofKind(rig.cues.slice(grooveEnd), 'cut').find((c) => c.cross === 'dark');
    expect(darkCut?.at).toBe(breakdown[0].at);

    rig.bars(3, { ...GAP, levelDb: -20 });
    rig.beats(2, { ...GAP, levelDb: -20 });
    expect(rig.director.state).toBe('BUILDUP');
    expect(rig.director.world).toBe('dark');
    rig.beats(METER + 2, { ...GAP, levelDb: -20 });
    while (rig.beatInBar !== 1) rig.beat({ ...GAP, levelDb: -20 });
    const beforeDrop = rig.cues.length;
    rig.kick(-5);
    expect(rig.director.state).toBe('DROP');
    expect(rig.director.world).toBe('light');
    const dropCut = ofKind(rig.cues.slice(beforeDrop), 'cut');
    expect(dropCut.length).toBe(1);
    expect(sideOf(dropCut[0].sceneId)).toBe('light');
    expect(dropCut[0].sceneId.endsWith('-drp')).toBe(true);
    expect(ofKind(rig.cues.slice(beforeDrop), 'sting')[0].world).toBe('light');
    expect(ofKind(rig.cues.slice(beforeDrop), 'sting')[0].style).toBe(rig.director.style);

    // Dark-side crossfades only use transitions made for the dark side.
    const cuts = ofKind(rig.cues, 'cut');
    for (const c of cuts) expect(sideOf(c.sceneId)).not.toBe('none');
    for (const c of cuts.filter((c) => sideOf(c.sceneId) === 'dark' && c.fx)) expect(darkFx.has(c.fx!)).toBe(true);
    expect(cuts.some((c) => sideOf(c.sceneId) === 'dark')).toBe(true);

    // The cuts that change side say so: the glass breaks into the dark; the drop stays a hard cut, blown out into the light.
    const crossing = cuts.filter((c) => c.cross);
    expect(crossing.map((c) => [c.cross, c.transition, c.fx ?? null])).toEqual([
      ['dark', 'xfade', 'glass-drain'],
      ['light', 'hard', 'blowout'],
    ]);
    expect(crossing[1]).toEqual(dropCut[0]);
    // Kept for crossings: never drawn for an ordinary cut.
    for (const c of cuts.filter((c) => !c.cross)) expect(['glass-drain', 'blowout']).not.toContain(c.fx);
  });

  it('a crossing transition switched off falls back to the side\'s own pool', () => {
    const rig = new Rig({ scenes: DUAL, settings: { transitionsOff: ['glass-drain'] } });
    rig.groove(8, -6);
    rig.beats(2, QUIET);
    rig.bars(3, QUIET);
    const into = ofKind(rig.cues, 'cut').find((c) => c.cross === 'dark')!;
    expect(into.transition).toBe('xfade');
    expect(into.fx).not.toBe('glass-drain');
    expect(darkFx.has(into.fx!)).toBe(true);
  });

  it('moves to the other light set on the next return to the light side', () => {
    const rig = new Rig({ scenes: DUAL });
    rig.groove(8, -6);
    const first = rig.director.style;
    rig.beats(2, QUIET);
    rig.bars(3, QUIET);
    expect(rig.director.world).toBe('dark');
    rig.groove(2, 0);
    rig.groove(2, -6);
    expect(rig.director.state).toBe('GROOVE');
    expect(rig.director.world).toBe('light');
    expect(['extinct', 'fossil-record']).toContain(rig.director.style);
    expect(rig.director.style).not.toBe(first);
    const last = ofKind(rig.cues, 'cut').pop()!;
    expect(sideOf(last.sceneId)).toBe('light');
  });

  it('falls back to auto cycling without sets on both sides, and leaves mods and stings unmarked', () => {
    const rig = new Rig({ scenes: DUAL.filter((s) => sideOf(s.id) !== 'dark') });
    expect(rig.director.duality).toBe(false);
    expect(rig.director.world).toBeNull();
    const res = rig.beat();
    expect(res.mod.world).toBeUndefined();
    rig.bars(DEFAULT_DIRECTOR_CONFIG.styleMaxBars + 1);
    expect(rig.director.style).not.toBe('extinct');
    for (const s of ofKind(rig.cues, 'sting')) expect(s.world).toBeUndefined();

    const auto = new Rig({ scenes: DUAL, settings: { styleSet: 'auto' } });
    expect(auto.director.world).toBeNull();
    expect(auto.beat().mod.world).toBeUndefined();
  });

  it('nextStyle steps within the side on screen', () => {
    const rig = new Rig({ scenes: DUAL });
    rig.bars(2);
    const from = rig.director.style;
    const cut = rig.director.command('nextStyle', rig.wall);
    expect(cut.length).toBe(1);
    expect(rig.director.world).toBe('light');
    expect(rig.director.style).not.toBe(from);
    expect(sideOf((cut[0].cue as CueOf<'cut'>).sceneId)).toBe('light');
  });

  it('plays imported scenes on the light side', () => {
    const rig = new Rig({
      scenes: [
        { id: 'inner-amb', tags: ['AMBIENT', 'COOLDOWN'], styles: ['inner-landscape'] },
        { id: 'custom-gro', tags: ['GROOVE', 'DROP', 'PEAK'], styles: [STYLE_IMPORTED] },
      ],
    });
    expect(rig.director.duality).toBe(true);
    rig.groove(8, -6);
    expect(rig.director.world).toBe('light');
    expect(rig.director.style).toBe(STYLE_IMPORTED);
    expect(ofKind(rig.cues, 'cut').some((c) => c.sceneId === 'custom-gro')).toBe(true);
  });
});

describe('retraction, dissolve opt-out, and Donk scoping', () => {
  it('restores hue, leftBuildBeat, peak stats and strobe state on retract', () => {
    const rig = new Rig({
      scenes: [
        { id: 'amb', tags: ['AMBIENT'] },
        { id: 'gro', tags: ['GROOVE'] },
        { id: 'bld', tags: ['BUILDUP'] },
        // DROP scene also carries BUILDUP so queueCut alone would have cancelled the cut back.
        { id: 'drp', tags: ['DROP', 'BUILDUP'] },
      ],
    });
    rig.bars(8);
    const preMod = rig.buildWithGap().mod;
    const preHuePalette = preMod.palette;
    rig.director.setActiveScene('bld');
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    expect(rig.director.activeScene).toBe('drp');
    // Retract on the next beat (still in GAP, no kick).
    const retracted = rig.beat(GAP);
    expect(rig.director.state).toBe('BUILDUP');
    expect(retracted.mod.palette).toEqual(preHuePalette);
    expect(ofKind(retracted.cues, 'strobe').map((s) => s.on)).toEqual([false]);
    // On the next bar line, the director cuts back away from the DROP scene.
    const beforeBar = rig.cues.length;
    rig.bars(1, GAP);
    expect(ofKind(rig.cues.slice(beforeBar), 'cut').some((c) => c.sceneId === 'bld')).toBe(true);
  });

  it('respects transitionsOff when dissolve and all smooth transitions are disabled', () => {
    const allSmooth = TRANSITIONS.filter((t) => !t.crossing && t.smooth).map((t) => t.id);
    expect(allSmooth).toContain('dissolve');
    const rig = new Rig({ settings: { transitionsOff: allSmooth } });
    rig.bars(8);
    rig.beat();
    const from = rig.cues.length;
    rig.beats(2, QUIET);
    rig.bars(2, QUIET);
    const ambCuts = ofKind(rig.cues.slice(from), 'cut').filter((c) => c.sceneId === 'amb');
    expect(ambCuts.length).toBeGreaterThan(0);
    for (const c of ambCuts) {
      expect(c.transition).toBe('hard');
      expect(c.fx).toBeUndefined();
    }
  });

  it('scopes Donk transitions to Fossil Record, while allowing explicit opt-in', () => {
    const donk = new Set(TRANSITIONS.filter((t) => t.family === 'donk').map((t) => t.id));
    const nonDonkPunch = TRANSITIONS.filter((t) => !t.crossing && t.punch && t.family !== 'donk').map((t) => t.id);

    const extinct = new Rig({
      scenes: [
        { id: 'e1', tags: ['GROOVE'], styles: ['extinct'] },
        { id: 'e2', tags: ['GROOVE'], styles: ['extinct'] },
      ],
      settings: { styleSet: 'extinct', cutRate: 2 },
    });
    extinct.bars(80);
    const extinctFx = ofKind(extinct.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(extinctFx.length).toBeGreaterThan(4);
    for (const fx of extinctFx) expect(donk.has(fx)).toBe(false);

    const fossil = new Rig({
      scenes: [
        { id: 'f1', tags: ['GROOVE'], styles: ['fossil-record'] },
        { id: 'f2', tags: ['GROOVE'], styles: ['fossil-record'] },
      ],
      settings: { styleSet: 'fossil-record', cutRate: 2 },
    });
    fossil.bars(120);
    const fossilFx = ofKind(fossil.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(fossilFx.some((fx) => donk.has(fx))).toBe(true);

    // Explicit opt-in: disabling all non-Donk punch transitions lets Donk run outside Fossil Record.
    const optIn = new Rig({
      scenes: [
        { id: 'e1', tags: ['GROOVE'], styles: ['extinct'] },
        { id: 'e2', tags: ['GROOVE'], styles: ['extinct'] },
      ],
      settings: { styleSet: 'extinct', cutRate: 2, transitionsOff: nonDonkPunch },
    });
    optIn.bars(25);
    const optInFx = ofKind(optIn.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(optInFx.length).toBeGreaterThan(2);
    for (const fx of optInFx) expect(donk.has(fx)).toBe(true);
  });

  it('scopes Extinct Futures transitions to the extinct set, not Fossil Record or dark side', () => {
    const extinctFxSet = new Set(TRANSITIONS.filter((t) => t.family === 'extinct').map((t) => t.id));
    expect(extinctFxSet).toEqual(new Set(['aero-wipe', 'ink-bloom', 'alegria-wipe']));

    const extinct = new Rig({
      scenes: [
        { id: 'e1', tags: ['GROOVE'], styles: ['extinct'] },
        { id: 'e2', tags: ['GROOVE'], styles: ['extinct'] },
      ],
      settings: { styleSet: 'extinct', cutRate: 2 },
    });
    extinct.bars(120);
    const extinctFx = ofKind(extinct.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(extinctFx.some((fx) => extinctFxSet.has(fx))).toBe(true);

    const fossil = new Rig({
      scenes: [
        { id: 'f1', tags: ['GROOVE'], styles: ['fossil-record'] },
        { id: 'f2', tags: ['GROOVE'], styles: ['fossil-record'] },
      ],
      settings: { styleSet: 'fossil-record', cutRate: 2 },
    });
    fossil.bars(80);
    const fossilFx = ofKind(fossil.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    for (const fx of fossilFx) expect(extinctFxSet.has(fx)).toBe(false);

    const inner = new Rig({
      scenes: [
        { id: 'i1', tags: ['AMBIENT'], styles: ['inner-landscape'] },
        { id: 'i2', tags: ['AMBIENT'], styles: ['inner-landscape'] },
      ],
      settings: { styleSet: 'inner-landscape', cutRate: 2 },
    });
    inner.bars(80, QUIET);
    const innerFx = ofKind(inner.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    for (const fx of innerFx) expect(extinctFxSet.has(fx)).toBe(false);
  });

  it('scopes Bloom transitions to the bloom set, not Extinct Futures, Fossil Record or dark side', () => {
    const bloomFxSet = new Set(TRANSITIONS.filter((t) => t.family === 'bloom').map((t) => t.id));
    expect(bloomFxSet).toEqual(new Set(['petal-unfurl', 'corolla-iris', 'petal-cascade', 'kaleido-bloom', 'pollen-pulse', 'lotus-fold']));

    const bloom = new Rig({
      scenes: [
        { id: 'b1', tags: ['GROOVE'], styles: ['bloom'] },
        { id: 'b2', tags: ['GROOVE'], styles: ['bloom'] },
      ],
      settings: { styleSet: 'bloom', cutRate: 2 },
    });
    bloom.bars(120);
    const bloomFx = ofKind(bloom.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(bloomFx.some((fx) => bloomFxSet.has(fx))).toBe(true);

    for (const styleSet of ['extinct', 'fossil-record', 'inner-landscape'] as const) {
      const other = new Rig({
        scenes: [
          { id: 'o1', tags: ['GROOVE', 'AMBIENT'], styles: [styleSet] },
          { id: 'o2', tags: ['GROOVE', 'AMBIENT'], styles: [styleSet] },
        ],
        settings: { styleSet, cutRate: 2 },
      });
      other.bars(80, styleSet === 'inner-landscape' ? QUIET : undefined);
      const otherFx = ofKind(other.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
      for (const fx of otherFx) expect(bloomFxSet.has(fx)).toBe(false);
    }
  });

  it('scopes Inner Landscape transitions to inner-landscape, not light-side sets', () => {
    const innerFxSet = new Set(TRANSITIONS.filter((t) => t.family === 'inner').map((t) => t.id));
    expect(innerFxSet).toEqual(new Set(['pentimento', 'portal-veil', 'light-veil', 'mist-part', 'solarize', 'ash-drift']));

    const inner = new Rig({
      scenes: [
        { id: 'i1', tags: ['AMBIENT', 'GROOVE'], styles: ['inner-landscape'] },
        { id: 'i2', tags: ['AMBIENT', 'GROOVE'], styles: ['inner-landscape'] },
      ],
      settings: { styleSet: 'inner-landscape', cutRate: 2 },
    });
    inner.bars(120, QUIET);
    const innerFx = ofKind(inner.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
    expect(innerFx.some((fx) => innerFxSet.has(fx))).toBe(true);

    for (const styleSet of ['extinct', 'bloom', 'fossil-record', 'warehouse'] as const) {
      const other = new Rig({
        scenes: [
          { id: 'o1', tags: ['GROOVE'], styles: [styleSet] },
          { id: 'o2', tags: ['GROOVE'], styles: [styleSet] },
        ],
        settings: { styleSet, cutRate: 2 },
      });
      other.bars(80);
      const otherFx = ofKind(other.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
      for (const fx of otherFx) expect(innerFxSet.has(fx)).toBe(false);
    }
  });
});

describe('transition kits', () => {
  const ids = (list: TransitionDef[]) => list.map((t) => t.id).sort();
  const pool = (state: DirectorState, punch: boolean, style?: string, world?: 'light' | 'dark') =>
    ids(transitionPool(state, punch, [], world, style));

  it('gives each built-in set only its kit', () => {
    expect(pool('GROOVE', false, 'inner-landscape')).toEqual([
      'ash-drift', 'burn', 'dissolve', 'iris', 'light-veil', 'luma', 'mist-part', 'pentimento', 'portal-veil', 'solarize', 'swirl', 'wipe',
    ]);
    expect(pool('GROOVE', true, 'inner-landscape')).toEqual(['iris', 'light-veil', 'portal-veil', 'solarize', 'wipe']);
    expect(pool('GROOVE', true, 'extinct')).toEqual([
      'aero-wipe', 'alegria-wipe', 'blinds', 'cube', 'flip', 'glitch', 'ink-bloom', 'iris', 'pixelate', 'shatter', 'slices', 'whip', 'wipe', 'zoom',
    ]);
    expect(pool('GROOVE', true, 'bloom')).toEqual([
      'corolla-iris', 'iris', 'kaleido-bloom', 'petal-cascade', 'petal-unfurl', 'pollen-pulse', 'wipe', 'zoom',
    ]);
    expect(pool('GROOVE', true, 'fossil-record')).toEqual(['checker', 'chomp', 'claw-tear', 'crt-off', 'egg-hatch', 'heart-wipe', 'iris', 'jelly', 'meteor', 'newspaper', 'star-wipe', 'wipe']);
    expect(pool('GROOVE', true, 'warehouse')).toEqual(['glitch', 'iris', 'pixelate', 'shatter', 'slices', 'whip', 'wipe', 'zoom']);
    expect(pool('AMBIENT', false, 'light-lab')).toEqual(['dissolve', 'kaleido', 'ripple', 'swirl']);
    expect(pool('GROOVE', false, 'bloom', 'light')).toEqual([
      'corolla-iris', 'dissolve', 'iris', 'kaleido-bloom', 'lotus-fold', 'petal-cascade', 'petal-unfurl', 'pollen-pulse', 'swirl', 'wipe',
    ]);
  });

  it('gives All, and a set no transition names, the modern and classic families', () => {
    const general = (state: DirectorState, punch: boolean) =>
      ids(TRANSITIONS.filter((t) => !t.crossing && (punch ? t.punch : t.smooth) && t.states.includes(state) && (t.family === 'modern' || t.family === 'classic')));
    expect(pool('GROOVE', true)).toEqual(general('GROOVE', true));
    expect(pool('GROOVE', false)).toEqual(general('GROOVE', false));
    expect(pool('GROOVE', true, 'a')).toEqual(general('GROOVE', true));
    expect(pool('AMBIENT', false, 'imported')).toEqual(general('AMBIENT', false));
  });

  it('falls back to everything of that pace once a set has nothing left', () => {
    const nonDonkPunch = TRANSITIONS.filter((t) => !t.crossing && t.punch && t.family !== 'donk').map((t) => t.id);
    expect(ids(transitionPool('GROOVE', true, nonDonkPunch, undefined, 'extinct'))).toEqual(
      ids(TRANSITIONS.filter((t) => t.family === 'donk' && t.punch)),
    );
    expect(ids(transitionPool('GROOVE', true, ['iris', 'wipe', 'portal-veil', 'light-veil', 'solarize'], undefined, 'inner-landscape'))).not.toContain('iris');
  });

  it('never draws an effect outside its kit through a long run of a pinned set', () => {
    for (const set of ['inner-landscape', 'extinct', 'bloom', 'fossil-record', 'warehouse', 'light-lab', 'dog-showroom']) {
      const rig = new Rig({
        scenes: [1, 2, 3].map((n): CatalogScene => ({
          id: `${set}-${n}`,
          tags: ['GROOVE', 'PEAK', 'BUILDUP', 'COOLDOWN', 'AMBIENT', 'DROP'],
          styles: [set],
        })),
        settings: { styleSet: set, cutRate: 2 },
      });
      rig.bars(160);
      const kit = new Set(TRANSITIONS.filter((t) => !t.styles || t.styles.includes(set)).map((t) => t.id));
      const fx = ofKind(rig.cues, 'cut').map((c) => c.fx).filter((x): x is string => Boolean(x));
      expect(fx.length).toBeGreaterThan(10);
      for (const x of fx) expect(kit.has(x), `${set}: ${x}`).toBe(true);
    }
  });

  it('puts Bloom on the light side with its own deep default gradient', () => {
    const bloom = STYLE_SETS.find((s) => s.id === 'bloom')!;
    expect(worldOf('bloom')).toBe('light');
    expect(bloom.weight).toBe(1);
    expect(bloom.palette).toEqual(BLOOM_PALETTES.find((p) => p.id === DEFAULT_BLOOM_PALETTES[0])!.stops);
    expect(bloom.palette).not.toEqual(STYLE_SETS.find((s) => s.id === 'extinct')!.palette);
  });

  it('takes the operator Bloom gradients in turn and ignores unusable picks', () => {
    const stops = (id: string) => BLOOM_PALETTES.find((p) => p.id === id)!.stops;
    const [abyss, ember] = [stops('abyss'), stops('ember')];
    const custom: Palette[] = [[0, 0, 0], [0.2, 0.1, 0], [0.5, 0.3, 0.1], [1, 1, 1]];
    expect(bloomStops(undefined, undefined, 3)).toEqual(stops(DEFAULT_BLOOM_PALETTES[3 % DEFAULT_BLOOM_PALETTES.length]));
    expect(bloomStops(['abyss', 'ember'], undefined, 0)).toEqual(abyss);
    expect(bloomStops(['abyss', 'ember'], undefined, 1)).toEqual(ember);
    expect(bloomStops(['abyss', 'ember'], undefined, 2)).toEqual(abyss);
    expect(bloomStops(['custom'], custom, 5)).toEqual(custom);
    expect(bloomStops(['custom'], [[2, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], 0)).toBeUndefined();
    expect(bloomStops(['nope', 'custom'], undefined, 0)).toBeUndefined();
    expect(bloomStops([], undefined, 0)).toBeUndefined();
    const tinted = tintPalette([[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]], 'bloom', custom);
    expect(tinted[0][0]).toBeCloseTo(0);
  });

  it('rotates the chosen Bloom gradients phrase by phrase while Bloom is on', () => {
    const bloomScenes = [1, 2, 3].map((n): CatalogScene => ({ id: `bloom-${n}`, tags: ['GROOVE', 'AMBIENT'], styles: ['bloom'] }));
    // Stop 1 red is 0.55 for Ember and 0.04 for Abyss.
    const seen = (picks: string[]) => {
      const rig = new Rig({ scenes: bloomScenes, settings: { styleSet: 'bloom', bloomPalettes: picks } });
      const names = new Set<string>();
      for (let i = 0; i < 64 * METER; i++) {
        const res = rig.beat();
        rig.kick();
        if (res.mod) names.add(res.mod.palette[1][0] > 0.3 ? 'ember' : 'abyss');
      }
      return names;
    };
    expect([...seen(['ember'])]).toEqual(['ember']);
    expect([...seen(['abyss'])]).toEqual(['abyss']);
    expect(seen(['ember', 'abyss']).size).toBe(2);
  });
});

describe('scene levels', () => {
  const LEVELED: CatalogScene[] = [
    { id: 'calm-a', tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'], styles: ['x'], level: 0 },
    { id: 'calm-b', tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'], styles: ['x'], level: 0 },
    { id: 'steady-a', tags: ['GROOVE', 'COOLDOWN', 'BUILDUP'], styles: ['x'], level: 1 },
    { id: 'steady-b', tags: ['GROOVE', 'COOLDOWN', 'PEAK'], styles: ['x'], level: 1 },
    { id: 'drive-a', tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], styles: ['x'], level: 2 },
    { id: 'drive-b', tags: ['BUILDUP', 'DROP', 'PEAK', 'COOLDOWN'], styles: ['x'], level: 2 },
    { id: 'peak-a', tags: ['DROP', 'PEAK'], styles: ['x'], level: 3 },
    { id: 'peak-b', tags: ['DROP', 'PEAK', 'GROOVE'], styles: ['x'], level: 3 },
    { id: 'peak-c', tags: ['DROP', 'PEAK'], styles: ['x'], level: 3 },
  ];
  const levelOf = (id: string) => LEVELED.find((s) => s.id === id)!.level!;

  /** Groove, build, drop, peak and cooldown back to groove; the scene on screen before and after the drop and the cooldown. */
  function cycle(rig: Rig) {
    rig.bars(8);
    rig.buildWithGap();
    const beforeDrop = rig.director.activeScene;
    rig.kick();
    expect(rig.director.state).toBe('DROP');
    const drop = rig.director.activeScene;
    rig.dropBar();
    rig.beats(4, { levelDb: -6 });
    rig.bars(10, { levelDb: -6 });
    rig.bars(2, { levelDb: -12 });
    const beforeCool = rig.director.activeScene;
    rig.beat({ levelDb: -12 });
    expect(rig.director.state).toBe('COOLDOWN');
    rig.bars(DEFAULT_DIRECTOR_CONFIG.cooldownMinBars, { levelDb: -12 });
    return { beforeDrop, drop, beforeCool, cool: rig.director.activeScene };
  }

  function run(seed: number, cycles = 6) {
    const rig = new Rig({ scenes: LEVELED, seed, settings: { styleSet: 'x' } });
    return Array.from({ length: cycles }, () => cycle(rig));
  }

  it('derives a level from the tags when a scene has none', () => {
    expect(sceneLevel({ tags: ['AMBIENT'] })).toBe(0);
    expect(sceneLevel({ tags: ['DROP', 'PEAK'] })).toBe(3);
    expect(sceneLevel({ tags: ['GROOVE', 'BUILDUP'] })).toBe(2);
    expect(sceneLevel({ tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'] })).toBe(1);
    expect(sceneLevel({ tags: ['DROP'], level: 1 })).toBe(1);
    expect(sceneLevel({ tags: [] })).toBe(1);
  });

  it('never drops to a calmer scene and never cools down to a hotter one', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const c of run(seed)) {
        expect(levelOf(c.drop), `seed ${seed}`).toBeGreaterThanOrEqual(levelOf(c.beforeDrop));
        if (c.cool !== c.beforeCool) expect(levelOf(c.cool), `seed ${seed}`).toBeLessThanOrEqual(levelOf(c.beforeCool));
      }
    }
  });

  it('favours the level of the state: drops land mostly on peak scenes', () => {
    const drops = [1, 2, 3, 4, 5].flatMap((seed) => run(seed).map((c) => levelOf(c.drop)));
    expect(drops.filter((l) => l === 3).length / drops.length).toBeGreaterThan(0.6);
  });

  it('is deterministic for a seed', () => {
    expect(run(11)).toEqual(run(11));
  });

  it('calls back to the first drop of the set, never to the scene on screen', () => {
    let callbacks = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const cycles = run(seed);
      const first = cycles[0].drop;
      for (const c of cycles.slice(1)) {
        expect(c.drop).not.toBe(c.beforeDrop);
        if (c.drop === first) callbacks++;
      }
    }
    expect(callbacks).toBeGreaterThan(0);
  });
});

describe('rex-extinction showpiece', () => {
  const CATALOG: CatalogScene[] = [
    { id: 'inner-1', tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP'], styles: ['inner-landscape'], level: 1 },
    { id: 'extinct-1', tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], styles: ['extinct'], level: 2 },
    { id: 'rex-meadow', tags: ['AMBIENT', 'GROOVE', 'BUILDUP'], styles: ['rex-extinction'], level: 1 },
    { id: 'rex-breakout', tags: ['BUILDUP', 'DROP', 'PEAK'], styles: ['rex-extinction'], level: 2 },
    { id: 'rex-apex', tags: ['DROP', 'PEAK', 'GROOVE'], styles: ['rex-extinction'], level: 3 },
    { id: 'rex-comet', tags: ['DROP', 'PEAK', 'COOLDOWN'], styles: ['rex-extinction'], level: 3 },
  ];

  it('keeps manualOnly sets out of automatic Auto and Duality cycling', () => {
    for (const styleSet of ['auto', 'duality'] as const) {
      const rig = new Rig({ scenes: CATALOG, settings: { styleSet } });
      expect(rig.director.styleSets).not.toContain('rex-extinction');
      rig.bars(120);
      const scenes = ofKind(rig.cues, 'cut').map((c) => c.sceneId);
      for (const id of ['rex-meadow', 'rex-breakout', 'rex-apex', 'rex-comet']) {
        expect(scenes).not.toContain(id);
      }
    }
  });

  it('launches at Act I, advances strictly in order on drops/phrases, and returns to the prior style after the Comet', () => {
    const rig = new Rig({ scenes: CATALOG, settings: { styleSet: 'duality' } });
    rig.bars(4);
    const launch = rig.director.startShowpiece('rex-extinction', rig.wall);
    expect(launch.mod.style).toBe('rex-extinction');
    expect(launch.mod.showpiece).toEqual({
      id: 'rex-extinction',
      act: 0,
      acts: 4,
      sceneId: 'rex-meadow',
      autoAdvance: true,
    });
    expect(ofKind(launch.cues, 'cut')[0]?.sceneId).toBe('rex-meadow');

    // Build and drop -> Act II (Breakout) with impact flash.
    rig.cues.length = 0;
    rig.buildWithGap();
    rig.kick();
    expect(rig.director.activeScene).toBe('rex-breakout');
    expect(ofKind(rig.cues, 'flash').length).toBeGreaterThan(0);

    // 16 bars of peak -> Act III (Apex Chomp).
    rig.dropBar();
    rig.bars(16, { levelDb: -6 });
    expect(rig.director.activeScene).toBe('rex-apex');

    // 16 more bars -> Act IV (Comet).
    rig.bars(16, { levelDb: -6 });
    expect(rig.director.activeScene).toBe('rex-comet');

    // 12 bars of comet -> auto-exits back to prior duality mode.
    rig.bars(12, { levelDb: -6 });
    expect(rig.director.style).not.toBe('rex-extinction');
    expect(['inner-1', 'extinct-1']).toContain(rig.director.activeScene);
  });

  it('steps acts manually (next, prev, direct index, exit) even with autoDirector off', () => {
    const rig = new Rig({ scenes: CATALOG, settings: { styleSet: 'duality', autoDirector: false } });
    rig.bars(2);
    const start = rig.director.startShowpiece('rex-extinction', rig.wall, false);
    expect(start.mod.showpiece?.act).toBe(0);
    expect(rig.director.activeScene).toBe('rex-meadow');

    // Next -> Act 1 (Breakout) + flash.
    const s1 = rig.director.stepShowpiece('next', rig.wall + 1);
    expect(s1.mod.showpiece?.act).toBe(1);
    expect(rig.director.activeScene).toBe('rex-breakout');
    expect(ofKind(s1.cues, 'flash').length).toBe(1);

    // Direct jump -> Act 3 (Comet) + flash.
    const s3 = rig.director.stepShowpiece(3, rig.wall + 2);
    expect(s3.mod.showpiece?.act).toBe(3);
    expect(rig.director.activeScene).toBe('rex-comet');
    expect(ofKind(s3.cues, 'flash').length).toBe(1);

    // Prev -> Act 2 (Apex).
    const s2 = rig.director.stepShowpiece('prev', rig.wall + 3);
    expect(s2.mod.showpiece?.act).toBe(2);
    expect(rig.director.activeScene).toBe('rex-apex');

    // Stop restores prior style.
    const stop = rig.director.stopShowpiece(rig.wall + 4);
    expect(stop.mod.showpiece).toBeUndefined();
    expect(rig.director.style).not.toBe('rex-extinction');
  });
});
