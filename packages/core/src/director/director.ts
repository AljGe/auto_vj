/**
 * Show Director: turns beat-synchronous features into state, modulators and cues.
 *
 * Two inputs drive it. `onBeat` runs once per counted beat; beats are announced
 * a few milliseconds before they sound, so the features it receives describe
 * the beat BEFORE the one being announced. `onAudio` runs once per audio
 * quantum with the kick onset detector's result, which is the fast path a drop
 * is confirmed on.
 *
 * Drops. While a build or a breakdown is running, each announced beat is
 * checked for "this may be the drop" (a kick gap after a build with kicks, a
 * bar line in a kickless build, a bar line in a long breakdown). Such a beat is
 * armed. Nothing an audience would read as a drop is sent on the prediction
 * alone: the state change, the hard cut, the flash and the strobe wait for a
 * kick onset inside a small window around the armed beat and are then stamped
 * with that beat's time, so they land on the downbeat. Only harmless cues go
 * out ahead: the `predrop` sting one bar before a predicted phrase boundary and
 * the strobe going dark in the gap. A prediction no kick answers simply
 * expires. A drop that was confirmed by an onset but whose beat then shows no
 * kick or no level in the features is retracted on the next beat. Without the
 * fast path (no audio hook, onset outside the window, a build that keeps its
 * kick up to the drop) the features decide one beat late.
 *
 * Bars are counted in beats: the clock may report a 4/4 track as 2/4 for a
 * while, so every bar-based setting uses a unit of 4 beats when the meter is 2.
 * Phrases are anchored at section changes (drop, breakdown start, kick return,
 * build start); automatic cuts and `phrase` stings fall on phrase boundaries.
 *
 * With the auto director off the musical state is still tracked (state, mod,
 * stings, grid phrase), but no automatic cut, flash or strobe is produced and
 * the director's idea of the active scene is not touched. Manual commands
 * (next scene, blackout) and the calibration flash always pass.
 *
 * Styles. Scenes belong to style sets; the director picks only from the
 * current set and tints the palette towards it. In auto mode it moves to the
 * next set at a breakdown once the set has run `styleMinBars`, or at a groove,
 * cooldown or ambient phrase cut after `styleMaxBars`; never inside a build,
 * drop or peak, so a build and its drop share one look.
 *
 * Duality. With the `duality` choice and a catalog that has sets on both
 * sides, the side follows the music instead of a timer: breakdowns and the
 * wind-down are the dark side, grooves, drops and peaks the light side, and a
 * build stays on the side it began on (a build out of a breakdown rises in the
 * dark and its drop snaps to the light). Each change of side moves to the
 * next set of that side; within a side, sets still rotate after
 * `styleMaxBars`. Transitions and stings are drawn from the side on screen.
 *
 * Forecast. Every mod carries the director's guess of the next drop (`dropAt`,
 * `dropConf`) so the visuals can build towards it: an armed beat, otherwise the
 * phrase boundary a running build points at, otherwise the next boundary of a
 * long breakdown. The confidence grows with the build's tension and stage.
 *
 * All cue times are beat wall times; the pipeline adds the user's visual offset.
 */

import type { BeatFeatures } from '../features/structure';
import { DEFAULT_DIRECTOR_CONFIG, type DirectorConfig } from './defaults';
import { modFor, mulberry32, paletteFor } from './palettes';
import { SHOWPIECES, STYLE_ALL, STYLE_AUTO, STYLE_DUALITY, bloomStops, isManualOnlyStyle, styleBars, styleOrder, tintPalette, worldFor, worldOf } from './styles';
import { TRANSITION_DEFAULT, crossingFx, transitionById, transitionPool } from './transitions';
import type {
  Cue,
  CueMsg,
  DirectorBeatInput,
  DirectorCommand,
  DirectorOutput,
  DirectorState,
  FeelMsg,
  ModMsg,
  Palette,
  ShowSettings,
  StingTrigger,
  StrobeSubdivision,
  World,
} from './types';
import { DEFAULT_SHOW_SETTINGS } from './types';

export interface CatalogScene {
  id: string;
  tags: DirectorState[];
  /** Style set ids the scene belongs to; none: only played when sets are ignored. */
  styles?: string[];
  /** Intensity 0 (calm) .. 3 (peak); absent: derived from the tags. */
  level?: SceneLevel;
}

export type SceneLevel = 0 | 1 | 2 | 3;

/** Level each state reads as; a scene without its own level takes the rounded mean of its tags. */
const TAG_LEVEL: Record<DirectorState, number> = { AMBIENT: 0, COOLDOWN: 1, GROOVE: 1, BUILDUP: 2, DROP: 3, PEAK: 3 };
/** Level the director looks for in each state. */
const TARGET_LEVEL: Record<DirectorState, number> = { AMBIENT: 0, COOLDOWN: 1, GROOVE: 1, BUILDUP: 2, DROP: 3, PEAK: 2.5 };
/** Chance that a later drop in the same set returns to the scene of its first drop. */
const CALLBACK_CHANCE = 0.4;

/** A scene's level: its own, or the rounded mean of its tags' levels. */
export function sceneLevel(scene: Pick<CatalogScene, 'tags' | 'level'>): SceneLevel {
  if (scene.level !== undefined && Number.isInteger(scene.level) && scene.level >= 0 && scene.level <= 3) return scene.level;
  if (scene.tags.length === 0) return 1;
  const mean = scene.tags.reduce((sum, t) => sum + TAG_LEVEL[t], 0) / scene.tags.length;
  return Math.min(3, Math.max(0, Math.round(mean))) as SceneLevel;
}

export type ScenePicker = (state: DirectorState, exclude: string[]) => string;

interface StrobeState {
  on: boolean;
  subdivision: StrobeSubdivision;
  maxHz: number;
}

/** A beat that may be a drop, waiting for a kick onset. */
interface Armed {
  beat: number;
  at: number;
  from: 'build' | 'breakdown';
  /** Onset level needed relative to the groove's kicks (dB); null: any kick. */
  minDb: number | null;
}

/** A drop taken on the fast path until the features of its beat arrive. */
interface Provisional {
  beat: number;
  floorDb: number;
  state: DirectorState;
  stateSince: number;
  lastDropBeat: number;
  leftBuildBeat: number;
  anchor: number;
  anchorSet: boolean;
  phraseLen: number;
  peakSum: number;
  peakCount: number;
  hue: number;
  strobeTop: number;
  activeSceneId: string;
  world: World;
  styleId: string;
  styleSince: number;
  worldSet: Record<World, string>;
  recent: string[];
  lastCutBeat: number;
  firstDrop: FirstDrop | null;
}

/** The scene the first drop of a set landed on, for a later drop to call back to. */
interface FirstDrop {
  style: string;
  sceneId: string;
}

/** Short level measurement that starts on a kick onset. */
interface Probe {
  until: number;
  sum: number;
  n: number;
  armed: Armed | null;
  kickAt: number;
  /** Director state when the probe started; a change makes the probe stale. */
  state: DirectorState;
}

/** Scenes remembered as recent; the last two are always avoided, all three when the pool is large. */
const RECENT = 3;
const RECENT_SMALL = 2;
const LARGE_POOL = 5;
const NEVER = Number.NEGATIVE_INFINITY;
const STROBE_OFF: StrobeState = { on: false, subdivision: 1, maxHz: 0 };
const STROBE_RATES: readonly StrobeSubdivision[] = [8, 4, 2, 1, 0.5, 0.25];
/** A kick may be detected this long before the armed beat's announced time (s). */
const ARM_EARLY = 0.05;
/** Cues of a confirmed drop keep the grid time when the kick is this close to it (s). */
const GRID_SNAP = 0.025;
/** Intensity at which flashes reach full amplitude. */
const FULL_FLASH_INTENSITY = 0.8;

/** Tags tried in order when a catalog has no scene for the state itself. */
const SCENE_TAGS: Record<DirectorState, DirectorState[]> = {
  AMBIENT: ['AMBIENT', 'COOLDOWN'],
  GROOVE: ['GROOVE', 'COOLDOWN'],
  BUILDUP: ['BUILDUP', 'GROOVE'],
  DROP: ['DROP', 'PEAK', 'GROOVE'],
  PEAK: ['PEAK', 'DROP', 'GROOVE'],
  COOLDOWN: ['COOLDOWN', 'GROOVE', 'AMBIENT'],
};

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function mean(values: number[], count: number): number {
  const from = Math.max(0, values.length - count);
  if (values.length === from) return 0;
  let sum = 0;
  for (let i = from; i < values.length; i++) sum += values[i];
  return sum / (values.length - from);
}

export class ShowDirector {
  private stateValue: DirectorState = 'GROOVE';
  private settings: ShowSettings = { ...DEFAULT_SHOW_SETTINGS };
  private catalog: (CatalogScene & { level: SceneLevel })[] = [];
  private readonly rand: () => number;
  /** Own stream for scene picks and callbacks, so they never shift the hue draws. */
  private readonly pickRand: () => number;
  private firstDrop: FirstDrop | null = null;
  /** Own stream for transition picks, so they never shift scene choices. */
  private readonly fxRand: () => number;
  private recentFx: string[] = [];
  private readonly picker: ScenePicker | null;
  private hue: number;
  /** Phrase cuts so far; picks which operator Bloom gradient is on. */
  private paletteStep = 0;

  private activeSceneId = '';
  private activeTags: DirectorState[] = [];
  private recent: string[] = [];
  /** Style set ids the catalog uses (auto-cyclable vs all pinnable); the auto-mode set and its first beat. */
  private styles: string[] = [];
  private catalogStyles: string[] = [];
  private styleId = '';
  private styleSince = 0;
  /** Manually-triggered multi-act showpiece, when active. */
  private showpiece: {
    id: string;
    acts: string[];
    act: number;
    actSinceBeat: number;
    autoAdvance: boolean;
    prevStyleSet: string | undefined;
    queuedAct: number | null;
  } | null = null;
  /** Duality side on screen, and the set each side last used. */
  private worldValue: World = 'light';
  private worldSet: Record<World, string> = { light: '', dark: '' };
  private tension = 0;
  private lastLevel = -60;
  private feel: FeelMsg | null = null;

  /** Own count of announced beats; every "since" below is in these beats. */
  private beat = 0;
  private lastClockBeat: number | null = null;
  private beatWall = 0;
  private period = 0.5;
  private meter = 4;
  private lastBarStartBeat = NEVER;
  private stateSince = 0;
  private lastDropBeat = NEVER;
  private leftBuildBeat = NEVER;

  private kickAbsent = 0;
  private kickStreak = 0;
  private streakBeforeGap = 0;
  /** The first beat of the current (or last) run of beats without a kick. */
  private gapStart = NEVER;
  private buildSince = NEVER;
  private tenseBeats = 0;
  private calmBeats = 0;
  private levels: number[] = [];
  private grooveLevel: number | null = null;
  private grooveCount = 0;
  private breakdownLevel: number | null = null;
  private buildPeak = NEVER;
  private peakSum = 0;
  private peakCount = 0;
  private kickRef: number | null = null;

  private anchor = 0;
  private anchorSet = false;
  private phraseLen: number;
  private lastCutBeat = NEVER;
  private pendingCut: { sceneId: string; xfadeMs: number; cross?: World } | null = null;
  private strobe: StrobeState = STROBE_OFF;
  /** Index into STROBE_RATES of the fastest rate under the cap at the current tempo. */
  private strobeTop = -1;
  private buildStage = 0;
  private buildStrobing = false;
  private predropFor = NEVER;

  private armed: Armed | null = null;
  private provisional: Provisional | null = null;
  private probe: Probe | null = null;
  private lastKickAt = NEVER;
  /** Director beat of the forecast drop, or NEVER; and its confidence. */
  private forecastBeat = NEVER;
  private forecastConf = 0;

  constructor(
    private readonly cfg: DirectorConfig = DEFAULT_DIRECTOR_CONFIG,
    pickScene: ScenePicker | null = null,
    seed = 1,
  ) {
    this.picker = pickScene;
    this.rand = mulberry32(seed);
    this.fxRand = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    this.pickRand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    this.hue = this.rand();
    this.phraseLen = cfg.phraseLen;
  }

  get state(): DirectorState {
    return this.stateValue;
  }

  get activeScene(): string {
    return this.activeSceneId;
  }

  /**
   * Position in the current phrase, in beats since its anchor, and the phrase
   * length in beats. Both are for the beat announced last.
   */
  get phrase(): { beat: number; beats: number } {
    const beats = this.phraseBeats;
    return { beat: this.anchorSet ? this.mod(this.beat - this.anchor, beats) : 0, beats };
  }

  /** Clear show history, keeping settings, catalog, hue and RNG. */
  reset(): void {
    this.stateValue = 'GROOVE';
    this.tension = 0;
    this.lastLevel = -60;
    this.feel = null;
    this.beat = 0;
    this.lastClockBeat = null;
    this.beatWall = 0;
    this.period = 0.5;
    this.meter = 4;
    this.lastBarStartBeat = NEVER;
    this.stateSince = 0;
    this.lastDropBeat = NEVER;
    this.leftBuildBeat = NEVER;
    this.kickAbsent = 0;
    this.kickStreak = 0;
    this.streakBeforeGap = 0;
    this.gapStart = NEVER;
    this.buildSince = NEVER;
    this.tenseBeats = 0;
    this.calmBeats = 0;
    this.levels = [];
    this.grooveLevel = null;
    this.grooveCount = 0;
    this.breakdownLevel = null;
    this.buildPeak = NEVER;
    this.peakSum = 0;
    this.peakCount = 0;
    this.kickRef = null;
    this.anchor = 0;
    this.anchorSet = false;
    this.phraseLen = this.cfg.phraseLen;
    this.lastCutBeat = NEVER;
    this.pendingCut = null;
    this.strobe = STROBE_OFF;
    this.strobeTop = -1;
    this.buildStage = 0;
    this.buildStrobing = false;
    this.predropFor = NEVER;
    this.armed = null;
    this.provisional = null;
    this.probe = null;
    this.lastKickAt = NEVER;
    this.forecastBeat = NEVER;
    this.forecastConf = 0;
    this.activeSceneId = '';
    this.activeTags = [];
    this.recent = [];
    this.firstDrop = null;
    this.recentFx = [];
    this.styleSince = 0;
    this.showpiece = null;
    this.worldSet = { light: '', dark: '' };
    if (this.duality) this.enterWorld(worldFor(this.stateValue, this.worldValue));
  }

  setCatalog(scenes: CatalogScene[]): void {
    const before = this.style;
    this.catalog = scenes.map((s) => ({ id: s.id, tags: s.tags.slice(), styles: s.styles?.slice() ?? [], level: sceneLevel(s) }));
    const active = this.catalog.find((s) => s.id === this.activeSceneId);
    this.activeTags = active ? active.tags.slice() : [];
    this.catalogStyles = styleOrder(this.catalog.flatMap((s) => s.styles ?? []));
    this.styles = this.catalogStyles.filter((id) => !isManualOnlyStyle(id));
    if (!this.styles.includes(this.styleId)) {
      this.styleId = this.styles[0] ?? '';
      this.styleSince = this.beat;
    }
    if (this.showpiece) {
      const def = SHOWPIECES[this.showpiece.id];
      const available = def ? def.acts.map((a) => a.sceneId).filter((id) => this.catalog.some((s) => s.id === id)) : [];
      if (available.length === 0) {
        this.showpiece = null;
      } else {
        const curScene = this.showpiece.acts[this.showpiece.act];
        const idx = available.indexOf(curScene);
        this.showpiece.acts = available;
        this.showpiece.act = idx >= 0 ? idx : Math.min(this.showpiece.act, available.length - 1);
      }
    }
    if (this.duality && worldOf(this.styleId) !== this.worldValue) this.enterWorld(this.worldValue);
    // A queued cut to a scene that just left the catalog would land on nothing.
    const pending = this.pendingCut;
    if (pending && !this.catalog.some((s) => s.id === pending.sceneId)) this.pendingCut = null;
    if (this.style !== before) this.restyle();
  }

  applySettings(s: ShowSettings): void {
    const before = this.style;
    const beforeChoice = this.settings.styleSet ?? STYLE_AUTO;
    this.settings = { ...s };
    // A cut queued by the auto director must not fire after it was switched off.
    if (!s.autoDirector) this.pendingCut = null;
    const afterChoice = this.settings.styleSet ?? STYLE_AUTO;
    // Explicitly changing style mode exits any running showpiece so operator choice wins.
    if (this.showpiece && afterChoice !== beforeChoice) {
      this.showpiece = null;
    }
    const pinned = this.settings.styleSet ?? STYLE_AUTO;
    if (pinned !== STYLE_AUTO && pinned !== STYLE_ALL && this.catalogStyles.includes(pinned)) {
      // Unpinning later carries on from the pinned set (when it can cycle).
      if (this.styles.includes(pinned)) {
        if (this.styleId !== pinned) this.styleSince = this.beat;
        this.styleId = pinned;
      }
    }
    if (this.duality && worldOf(this.styleId) !== worldFor(this.stateValue, this.worldValue)) {
      this.enterWorld(worldFor(this.stateValue, this.worldValue));
    }
    // All and a pin do not run the set timer; start a fresh run when stepping resumes.
    const wasStepping = beforeChoice === STYLE_AUTO || beforeChoice === STYLE_DUALITY;
    const isStepping = afterChoice === STYLE_AUTO || afterChoice === STYLE_DUALITY;
    if (!wasStepping && isStepping) this.styleSince = this.beat;
    if (this.style !== before) this.restyle();
  }

  /** The set scenes are picked from now; '' for the whole catalog. */
  get style(): string {
    if (this.showpiece) return this.showpiece.id;
    const choice = this.settings.styleSet ?? STYLE_AUTO;
    if (choice === STYLE_ALL || this.catalogStyles.length === 0) return '';
    if (choice !== STYLE_AUTO && this.catalogStyles.includes(choice)) return choice;
    return this.styleId;
  }

  /** Duality mode is chosen and the catalog has sets on both sides. */
  get duality(): boolean {
    if (this.showpiece) return false;
    if ((this.settings.styleSet ?? STYLE_AUTO) !== STYLE_DUALITY) return false;
    return this.worldSets('light').length > 0 && this.worldSets('dark').length > 0;
  }

  /** Sets rotate on their own: auto mode, Duality without sets on both sides, or a pin to a set with no scene left. */
  private get cycling(): boolean {
    if (this.showpiece) return false;
    const choice = this.settings.styleSet ?? STYLE_AUTO;
    if (choice !== STYLE_AUTO && choice !== STYLE_ALL && choice !== STYLE_DUALITY && !this.catalogStyles.includes(choice)) return true;
    return choice === STYLE_AUTO || (choice === STYLE_DUALITY && !this.duality);
  }

  /** The Duality side on screen; null outside Duality mode. */
  get world(): World | null {
    return this.duality ? this.worldValue : null;
  }

  /** Style set ids the catalog uses, in cycling order. */
  get styleSets(): string[] {
    return this.styles.slice();
  }

  /** Tell the director which scene is on screen after a cut it did not make. */
  setActiveScene(sceneId: string): void {
    this.activeSceneId = sceneId;
    this.activeTags = this.catalog.find((s) => s.id === sceneId)?.tags.slice() ?? [];
    this.pendingCut = null;
    this.lastCutBeat = this.beat;
  }

  onBeat(input: DirectorBeatInput): DirectorOutput {
    const cues: CueMsg[] = [];
    const at = input.wallTime;
    let step = 1;
    if (input.beatIndex !== undefined) {
      if (this.lastClockBeat !== null) {
        const d = input.beatIndex - this.lastClockBeat;
        if (d >= 1 && d <= 8) step = d;
      }
      this.lastClockBeat = input.beatIndex;
    }
    this.beat += step;
    this.beatWall = at;
    if (input.period > 0) this.period = input.period;
    if (input.meter > 0) this.meter = input.meter;
    const prevWasBarStart = this.lastBarStartBeat === this.beat - step;
    if (!this.anchorSet) {
      this.anchor = this.beat;
      this.anchorSet = true;
    }
    if (input.barStart) {
      this.lastBarStartBeat = this.beat;
      // The clock moved its bar phase: keep the phrase grid on bar lines.
      const off = this.mod(this.beat - this.anchor, this.meter);
      if (off !== 0) this.anchor += off <= this.meter / 2 ? off : off - this.meter;
    }

    if (!input.detected) {
      // A synthetic beat carries no new evidence: only the counters move. A
      // provisional drop whose beat has passed is not borne out, so undo it.
      if (this.provisional && this.beat > this.provisional.beat) {
        const p = this.provisional;
        this.provisional = null;
        this.retract(p);
      }
      return { cues, mod: this.modMsg() };
    }

    const f: BeatFeatures | null = input.features;
    if (f && (f.valence !== undefined || f.arousal !== undefined)) {
      this.feel = {
        valence: f.valence ?? 0.5,
        arousal: f.arousal ?? 0.5,
        confidence: f.moodConfidence ?? 0,
        energy: f.energy ?? 0.5,
        pulseClarity: f.pulseClarity ?? 0.5,
        syncopation: f.syncopation ?? 0.5,
        key: f.key ?? -1,
        mode: f.mode ?? 'unknown',
        keyConfidence: f.keyConfidence ?? 0,
        novelty: f.novelty ?? 0,
      };
    }
    // A bar-level novelty peak is a section change the tension heuristic may
    // miss; move the phrase anchor there, but never inside a build or drop.
    if (
      input.barStart &&
      f?.boundary === true &&
      this.stateValue !== 'BUILDUP' &&
      this.stateValue !== 'DROP' &&
      this.beat - this.anchor >= 4 * this.unit
    ) {
      this.setAnchor(this.beat);
    }
    const kick = f?.kickPresent ?? false;
    const level = f?.levelDb ?? this.lastLevel;
    this.lastLevel = level;
    this.tension = f?.tension ?? this.tension;
    const unit = this.unit;

    if (kick) {
      this.kickStreak += 1;
      this.kickAbsent = 0;
    } else {
      if (this.kickAbsent === 0) {
        this.streakBeforeGap = this.kickStreak;
        this.gapStart = this.beat - step;
      }
      this.kickStreak = 0;
      this.kickAbsent += 1;
    }
    this.tenseBeats = this.tension >= this.cfg.buildEnterTension ? this.tenseBeats + 1 : 0;
    this.calmBeats = this.tension < this.cfg.buildExitTension ? this.calmBeats + 1 : 0;
    this.levels.push(level);
    if (this.levels.length > 16) this.levels.shift();

    // A fast-path drop is checked against the features of its own beat.
    if (this.provisional && this.beat > this.provisional.beat) {
      const p = this.provisional;
      this.provisional = null;
      if (f && (!kick || level < p.floorDb)) this.retract(p);
    }

    const before = this.stateValue;
    const candidate = this.armed;
    this.armed = null;
    if (f && kick && this.stateValue !== 'DROP' && this.dropAllowed()) {
      const lateConfirmed =
        candidate !== null && candidate.beat === this.beat - step && this.featuresConfirm(candidate, level);
      // A build that keeps its kick up to the drop: only the features show it.
      // A build that never had a kick has no peak to compare against, so it
      // goes through the armed path (with its own margin) instead.
      const gapless =
        this.stateValue === 'BUILDUP' &&
        this.buildPeak > NEVER &&
        this.beat - this.stateSince >= 2 * unit &&
        prevWasBarStart &&
        (f.lowReturn === true || level - this.buildPeak >= this.cfg.dropStepDb);
      // One beat late: the cues go out now, the section still starts on its downbeat.
      if (lateConfirmed || gapless) this.enterState('DROP', at, cues, this.beat - step);
    }
    if (this.stateValue === before) {
      const next = this.evaluate(f, kick, level);
      if (next !== this.stateValue) this.enterState(next, at, cues, this.beat);
    }
    const changed = this.stateValue !== before;
    this.trackLevels(kick, level);

    this.armed = this.arm(input.barStart, at);
    if (this.armed && this.armed.minDb === null && this.lastKickAt >= at - ARM_EARLY) {
      // The kick was detected before its beat was announced.
      this.takeDrop(this.armed, this.lastKickAt, cues);
    }

    this.updateBuild(f, at, cues);
    this.updateForecast(f);

    if (this.showpiece && this.showpiece.queuedAct !== null && input.barStart) {
      const target = this.showpiece.queuedAct;
      this.showpiece.queuedAct = null;
      this.enterShowpieceAct(target, at, cues);
    } else if (this.showpiece && this.showpiece.autoAdvance && input.barStart) {
      const sp = this.showpiece;
      const inAct = this.beat - sp.actSinceBeat;
      if ((sp.act === 1 || sp.act === 2) && inAct >= 16 * unit && sp.act + 1 < sp.acts.length) {
        this.enterShowpieceAct(sp.act + 1, at, cues, true);
      } else if (sp.act === sp.acts.length - 1 && inAct >= 12 * unit) {
        cues.push(...this.stopShowpiece(at, true).cues);
      }
    }

    if (this.pendingCut && input.barStart && this.settings.autoDirector) {
      const { sceneId, xfadeMs, cross } = this.pendingCut;
      this.pendingCut = null;
      const fx = (cross && crossingFx(cross, this.settings.transitionsOff ?? [])) || this.pickFx(this.stateValue, false);
      cues.push(fx ? this.cutMsg(sceneId, 'xfade', xfadeMs, at, fx, cross) : this.cutMsg(sceneId, 'hard', 0, at, null, cross));
    }
    if (!changed && this.stateValue === before) this.onPhrase(input.barStart, at, cues);

    this.updateStrobe(at, cues);

    if (this.settings.calibrationFlash) {
      cues.push({ type: 'cue', at, cue: { kind: 'flash', amp: 0.5, border: true } });
    }
    return { cues, mod: this.modMsg() };
  }

  /** A late detection moved the clock's bar line onto the beat just counted. */
  onBarReanchor(meter: number): void {
    if (meter > 0) this.meter = meter;
    this.lastBarStartBeat = this.beat;
    const off = this.mod(this.beat - this.anchor, this.meter);
    if (off !== 0) this.anchor += off <= this.meter / 2 ? off : off - this.meter;
  }

  /**
   * Per-quantum hook: `wallTime` is the wall time of the quantum's end,
   * `kickHit` the onset detector's result for it and `rms` its linear level.
   * Returns cues and a mod only when a drop was taken (or nothing to send).
   */
  onAudio(wallTime: number, kickHit: boolean, rms: number): DirectorOutput | null {
    let out: DirectorOutput | null = null;
    const probe = this.probe;
    if (probe) {
      probe.sum += rms * rms;
      probe.n += 1;
      if (wallTime >= probe.until) {
        this.probe = null;
        out = this.finishProbe(probe);
      }
    }
    if (!kickHit) return out;
    const kickAt = wallTime - this.cfg.kickLatencyMs / 1000;
    this.lastKickAt = kickAt;
    const a = this.armed;
    const inWindow =
      a !== null && kickAt >= a.at - ARM_EARLY && kickAt <= a.at + this.cfg.dropConfirmMs / 1000;
    if (a && inWindow && this.stateValue !== 'DROP') {
      if (a.minDb === null || (a.from === 'build' && this.kickRef === null)) {
        const cues: CueMsg[] = [];
        this.takeDrop(a, kickAt, cues);
        return { cues, mod: this.modMsg() };
      }
      // A second onset inside the window must not replace the first probe: the
      // armed beat gets one measurement, and the earliest onset is the kick.
      // A reference probe (armed null) yields to the armed one: the drop matters more.
      if (!this.probe || this.probe.armed === null) {
        this.probe = {
          until: wallTime + this.cfg.probeMs / 1000,
          sum: rms * rms,
          n: 1,
          armed: a,
          kickAt,
          state: this.stateValue,
        };
      }
    } else if (!this.probe && this.inKickSection()) {
      this.probe = {
        until: wallTime + this.cfg.probeMs / 1000,
        sum: rms * rms,
        n: 1,
        armed: null,
        kickAt,
        state: this.stateValue,
      };
    }
    return out;
  }

  command(cmd: DirectorCommand, now: number): CueMsg[] {
    if (cmd === 'blackoutOn') return [{ type: 'cue', at: now, cue: { kind: 'blackout', on: true } }];
    if (cmd === 'blackoutOff') return [{ type: 'cue', at: now, cue: { kind: 'blackout', on: false } }];
    // A manual cut replaces whatever the director had queued.
    this.pendingCut = null;
    if (cmd === 'nextStyle') {
      if (this.showpiece) return [];
      // A pinned or ignored set is the operator's own choice; there is nothing to step.
      if (this.duality) {
        if (this.worldSets(this.worldValue).length < 2) return [];
      } else if (!this.cycling || this.styles.length < 2) return [];
      this.advanceStyle();
    }
    if (cmd === 'nextScene' && this.showpiece) {
      return this.stepShowpiece('next', now).cues;
    }
    const sceneId = this.choose(this.stateValue);
    return sceneId === '' ? [] : [this.cutMsg(sceneId, 'hard', 0, now)];
  }

  /** Launch a manually-triggered multi-act showpiece at `initialAct` (default 0). */
  startShowpiece(id: string, now: number, autoAdvance = true, initialAct = 0): DirectorOutput {
    const def = SHOWPIECES[id];
    const acts = def ? def.acts.map((a) => a.sceneId).filter((sceneId) => this.catalog.some((s) => s.id === sceneId)) : [];
    if (acts.length === 0) return { cues: [], mod: this.modMsg() };
    const prevStyleSet = this.showpiece ? this.showpiece.prevStyleSet : this.settings.styleSet;
    const act = Math.min(acts.length - 1, Math.max(0, Math.floor(initialAct)));
    this.showpiece = {
      id,
      acts,
      act,
      actSinceBeat: this.beat,
      autoAdvance,
      prevStyleSet,
      queuedAct: null,
    };
    this.pendingCut = null;
    const cues: CueMsg[] = [];
    this.enterShowpieceAct(act, now, cues, act > 0);
    return { cues, mod: this.modMsg() };
  }

  /** Step a running showpiece (or launch `id` directly at a numbered act). */
  stepShowpiece(target: number | 'next' | 'prev', now: number, quantize = false, id = 'rex-extinction'): DirectorOutput {
    const sp = this.showpiece;
    if (!sp) {
      if (typeof target === 'number') return this.startShowpiece(id, now, true, target);
      if (target === 'next') return this.startShowpiece(id, now, true, 0);
      return { cues: [], mod: this.modMsg() };
    }
    let nextAct: number;
    if (target === 'next') {
      if (sp.act + 1 >= sp.acts.length) return this.stopShowpiece(now, true);
      nextAct = sp.act + 1;
    } else if (target === 'prev') {
      nextAct = Math.max(0, sp.act - 1);
    } else {
      nextAct = Math.min(sp.acts.length - 1, Math.max(0, Math.floor(target)));
    }
    if (quantize) {
      sp.queuedAct = nextAct;
      return { cues: [], mod: this.modMsg() };
    }
    const cues: CueMsg[] = [];
    this.enterShowpieceAct(nextAct, now, cues, true);
    return { cues, mod: this.modMsg() };
  }

  /** Exit the active showpiece and return to the prior style mode. */
  stopShowpiece(now: number, smooth = false): DirectorOutput {
    const sp = this.showpiece;
    if (!sp) return { cues: [], mod: this.modMsg() };
    this.showpiece = null;
    this.pendingCut = null;
    this.settings.styleSet = sp.prevStyleSet;
    if (this.duality && worldOf(this.styleId) !== worldFor(this.stateValue, this.worldValue)) {
      this.enterWorld(worldFor(this.stateValue, this.worldValue));
    }
    const cues: CueMsg[] = [];
    const sceneId = this.choose(this.stateValue);
    if (sceneId !== '') {
      if (smooth) {
        const off = this.settings.transitionsOff ?? [];
        const fx = !off.includes('meteor') ? 'meteor' : !off.includes(TRANSITION_DEFAULT) ? TRANSITION_DEFAULT : null;
        const ms = this.period * this.unit * 1000;
        cues.push(fx ? this.cutMsg(sceneId, 'xfade', this.fxMs(fx, ms), now, fx) : this.cutMsg(sceneId, 'hard', 0, now));
      } else {
        cues.push(this.cutMsg(sceneId, 'hard', 0, now));
      }
    }
    return { cues, mod: this.modMsg() };
  }

  /** Toggle musical auto-advance for the active showpiece. */
  setShowpieceAutoAdvance(on: boolean): ModMsg {
    if (this.showpiece) this.showpiece.autoAdvance = on;
    return this.modMsg();
  }

  private enterShowpieceAct(act: number, at: number, cues: CueMsg[], withFlash = true): void {
    const sp = this.showpiece;
    if (!sp) return;
    const clamped = Math.min(sp.acts.length - 1, Math.max(0, act));
    const sceneId = sp.acts[clamped];
    sp.act = clamped;
    sp.actSinceBeat = this.beat;
    sp.queuedAct = null;
    this.pendingCut = null;
    this.remember(sceneId);
    const off = this.settings.transitionsOff ?? [];
    const wantFx = clamped === 0 ? 'iris' : clamped === 2 ? 'whip' : 'zoom';
    const fx = !off.includes(wantFx) ? wantFx : !off.includes('zoom') ? 'zoom' : null;
    const beats = clamped === 0 ? 1 : 0.5;
    if (fx) {
      cues.push(this.cutMsg(sceneId, 'xfade', this.fxMs(fx, beats * this.period * 1000), at, fx));
    } else {
      cues.push(this.cutMsg(sceneId, 'hard', 0, at));
    }
    if (withFlash) {
      if (clamped === 1 || clamped === 3) this.flash(0.85, at, cues);
      else if (clamped === 2) this.flash(0.45, at, cues);
    }
  }

  /**
   * A manual cut to the next scene through one transition, over `beats` beats
   * from now; it replaces any queued cut.
   */
  transitionNow(fx: string, beats: number, now: number): CueMsg[] {
    this.pendingCut = null;
    const ms = this.fxMs(fx, Math.max(0.25, beats) * this.period * 1000);
    const sceneId = this.choose(this.stateValue);
    return sceneId === '' ? [] : [this.cutMsg(sceneId, 'xfade', ms, now, fx)];
  }

  /** A transition's length, stretched to its `minBeats`. */
  private fxMs(fx: string, ms: number): number {
    return Math.max(ms, (transitionById(fx)?.minBeats ?? 0) * this.period * 1000);
  }

  /** A manual hard cut to one scene; it replaces any queued cut. */
  cutTo(sceneId: string, now: number): CueMsg[] {
    this.pendingCut = null;
    this.remember(sceneId);
    return [this.cutMsg(sceneId, 'hard', 0, now)];
  }

  /** Beats per musical bar; a clock that reports 2/4 is counted in pairs of bars. */
  private get unit(): number {
    return this.meter === 2 ? 4 : this.meter;
  }

  private get phraseBeats(): number {
    return this.phraseLen * this.unit;
  }

  private mod(x: number, m: number): number {
    return ((x % m) + m) % m;
  }

  /** Operator-chosen stops for the set on screen, if it takes them. */
  private styleStops(): Palette[] | undefined {
    if (this.style !== 'bloom') return undefined;
    return bloomStops(this.settings.bloomPalettes, this.settings.bloomCustom, this.paletteStep);
  }

  private modMsg(): ModMsg {
    // The build's look follows the tension, pushed further as the build escalates.
    const drive = this.stateValue === 'BUILDUP' ? this.tension * (0.5 + 0.25 * this.buildStage) : this.tension;
    const m = modFor(this.stateValue, drive, this.settings.intensity);
    const feel = this.feel;
    if (feel) {
      // Arousal opens the image; energy adds contrast. Both are gentle so the
      // state tables still define the look.
      m.saturation *= 0.9 + 0.2 * feel.arousal;
      m.bloom *= 0.9 + 0.2 * feel.arousal;
      m.contrast *= 0.95 + 0.1 * feel.energy;
      m.zoom *= 0.98 + 0.04 * feel.energy;
    }
    // Key tints the palette hue on the circle of fifths, weighted by confidence.
    const keyHue = feel && feel.key >= 0 ? ((feel.key * 7) % 12) / 12 : null;
    const keyWeight = feel ? 0.3 * feel.keyConfidence : 0;
    const hue = keyHue !== null && keyWeight > 0 ? (this.hue * (1 - keyWeight) + keyHue * keyWeight) % 1 : this.hue;
    const msg: ModMsg = {
      type: 'mod',
      state: this.stateValue,
      tension: this.tension,
      ...m,
      palette: tintPalette(paletteFor(this.stateValue, hue, this.tension), this.style, this.styleStops()),
      dropConf: 0,
    };
    if (this.style !== '') msg.style = this.style;
    if (this.duality) msg.world = this.worldValue;
    if (feel) msg.feel = feel;
    if (this.showpiece) {
      msg.showpiece = {
        id: this.showpiece.id,
        act: this.showpiece.act,
        acts: this.showpiece.acts.length,
        sceneId: this.showpiece.acts[this.showpiece.act],
        autoAdvance: this.showpiece.autoAdvance,
      };
    }
    if (this.forecastBeat >= this.beat && this.stateValue !== 'DROP') {
      msg.dropAt = this.beatWall + (this.forecastBeat - this.beat) * this.period;
      msg.dropConf = this.forecastConf;
    }
    return msg;
  }

  private inKickSection(): boolean {
    const s = this.stateValue;
    return s === 'GROOVE' || s === 'COOLDOWN' || s === 'PEAK' || s === 'DROP';
  }

  private dropAllowed(): boolean {
    return this.beat - this.lastDropBeat >= this.cfg.dropLockoutBars * this.unit;
  }

  /** Everything except the drop; first match wins. */
  private evaluate(f: BeatFeatures | null, kick: boolean, level: number): DirectorState {
    const s = this.stateValue;
    const unit = this.unit;
    const inState = this.beat - this.stateSince;
    if (s === 'DROP') return inState >= unit && !this.provisional ? 'PEAK' : s;
    if (s === 'BUILDUP') {
      // A build without a kick is still a build while the tension holds.
      if (this.calmBeats >= 2 * unit) return this.kickAbsent < unit ? 'GROOVE' : 'AMBIENT';
      return s;
    }
    const building = this.tenseBeats >= 2 && (s !== 'PEAK' || this.beat - this.lastDropBeat >= 2 * unit);
    if (building) return 'BUILDUP';
    if (s === 'AMBIENT') {
      return this.kickStreak >= 2 || (kick && f?.lowReturn === true) ? 'GROOVE' : s;
    }
    const fell = this.grooveLevel !== null && this.grooveLevel - level >= this.cfg.clearBreakDb;
    // A groove that just came out of a breakdown gets a bar before the quick rule applies.
    const quick = this.kickAbsent >= 2 && fell && (s !== 'GROOVE' || inState >= unit);
    if (quick || this.kickAbsent >= 2 * unit) return 'AMBIENT';
    if (s === 'PEAK') {
      const settled = this.peakCount >= 2 * unit && inState >= 4 * unit;
      if (settled && mean(this.levels, 2 * unit) <= this.peakSum / this.peakCount - this.cfg.peakExitDb) {
        return 'COOLDOWN';
      }
      const onPhrase = this.mod(this.beat - this.anchor, this.phraseBeats) === 0;
      if (onPhrase && this.beat - this.lastDropBeat >= this.cfg.peakMaxBars * unit) return 'GROOVE';
    }
    if (s === 'COOLDOWN' && inState >= this.cfg.cooldownMinBars * unit) return 'GROOVE';
    return s;
  }

  private enterState(next: DirectorState, at: number, cues: CueMsg[], entryBeat: number): void {
    const prev = this.stateValue;
    const unit = this.unit;
    const barMs = this.period * unit * 1000;
    if (prev === 'BUILDUP') this.leftBuildBeat = entryBeat;
    this.stateValue = next;
    this.stateSince = entryBeat;
    this.armed = null;
    let cross: World | undefined;
    if (this.duality) {
      const side = worldFor(next, this.worldValue);
      if (side !== this.worldValue) {
        this.enterWorld(side);
        cross = side;
      }
    }

    switch (next) {
      case 'DROP': {
        this.lastDropBeat = entryBeat;
        this.setAnchor(entryBeat);
        this.peakSum = 0;
        this.peakCount = 0;
        this.pendingCut = null;
        this.hue = (this.hue + 0.382) % 1;
        this.sting('drop', at, cues);
        if (this.showpiece) {
          const sp = this.showpiece;
          const inAct = this.beat - sp.actSinceBeat;
          if (sp.autoAdvance && sp.act === 0 && sp.acts.length > 1) {
            this.enterShowpieceAct(1, at, cues, true);
          } else if (sp.autoAdvance && sp.act === 1 && inAct >= 4 * unit && sp.acts.length > 2) {
            this.enterShowpieceAct(2, at, cues, true);
          } else if (sp.autoAdvance && sp.act === 2 && inAct >= 4 * unit && sp.acts.length > 3) {
            this.enterShowpieceAct(3, at, cues, true);
          } else {
            this.flash(1, at, cues);
          }
          break;
        }
        if (this.settings.autoDirector) {
          const fx = cross ? crossingFx(cross, this.settings.transitionsOff ?? []) : null;
          const sceneId = this.callback() ?? this.choose('DROP');
          if (sceneId !== '') {
            cues.push(this.cutMsg(sceneId, 'hard', 0, at, fx, cross));
            if (this.firstDrop?.style !== this.style) this.firstDrop = { style: this.style, sceneId };
          }
          this.flash(1, at, cues);
        }
        break;
      }
      case 'PEAK':
        this.sting('peak', at, cues);
        break;
      case 'COOLDOWN':
        if (this.showpiece) {
          this.onShowpieceSection('COOLDOWN', at, cues);
          break;
        }
        this.sectionCut('COOLDOWN', ['COOLDOWN', 'GROOVE'], 2 * barMs, cross, at, cues);
        break;
      case 'AMBIENT':
        // The breakdown began where the kick stopped.
        if (prev !== 'BUILDUP') this.setAnchor(this.nearestBarStart(entryBeat - this.kickAbsent));
        this.breakdownLevel = null;
        this.sting('breakdown', at, cues);
        if (this.showpiece) {
          this.onShowpieceSection('AMBIENT', at, cues);
          break;
        }
        if (!this.duality && this.styleDue(this.cfg.styleMinBars)) this.advanceStyle();
        this.sectionCut('AMBIENT', ['AMBIENT'], 2 * barMs, cross, at, cues);
        break;
      case 'GROOVE':
        if (prev === 'AMBIENT') {
          this.setAnchor(this.nearestBarStart(entryBeat - Math.max(1, this.kickStreak)));
          // The level reference follows the new section, not the one before the breakdown.
          this.grooveCount = 0;
        }
        this.sting('groove', at, cues);
        if (this.showpiece) break;
        this.sectionCut('GROOVE', ['GROOVE', 'COOLDOWN'], barMs, cross, at, cues);
        break;
      case 'BUILDUP':
        // A build detected soon after a section change belongs to that phrase.
        if (entryBeat - this.anchor >= this.phraseBeats / 2) {
          this.setAnchor(this.nearestBarStart(entryBeat));
        }
        this.buildSince = entryBeat;
        this.buildPeak = NEVER;
        this.buildStage = 0;
        this.buildStrobing = false;
        this.sting('buildup', at, cues);
        if (this.showpiece) {
          this.onShowpieceSection('BUILDUP', at, cues);
          break;
        }
        this.queueCut('BUILDUP', ['BUILDUP'], barMs);
        break;
    }
  }

  /** Advance or finish a running showpiece on musical section transitions. */
  private onShowpieceSection(state: DirectorState, at: number, cues: CueMsg[]): void {
    const sp = this.showpiece;
    if (!sp || !sp.autoAdvance) return;
    const inAct = this.beat - sp.actSinceBeat;
    const unit = this.unit;
    if (sp.act === 1 && inAct >= 8 * unit && (state === 'AMBIENT' || state === 'COOLDOWN' || state === 'BUILDUP') && sp.acts.length > 2) {
      this.enterShowpieceAct(2, at, cues, false);
    } else if (sp.act === sp.acts.length - 1 && inAct >= 4 * unit && (state === 'AMBIENT' || state === 'COOLDOWN')) {
      cues.push(...this.stopShowpiece(at, true).cues);
    }
  }

  /**
   * Queue a crossfade for the next bar line unless the scene on screen already
   * fits. `cross`: the Duality side this section change entered.
   */
  private queueCut(state: DirectorState, fitting: DirectorState[], xfadeMs: number, cross?: World): void {
    if (!this.settings.autoDirector) return;
    if (this.activeSceneId !== '' && this.inStyle(this.activeSceneId) && fitting.some((t) => this.activeTags.includes(t))) {
      this.pendingCut = null;
      return;
    }
    // A cut that replaces one still queued for a change of side carries the crossing on.
    const side = cross ?? this.pendingCut?.cross;
    const sceneId = this.choose(state);
    if (sceneId === '') return;
    this.pendingCut = side ? { sceneId, xfadeMs, cross: side } : { sceneId, xfadeMs };
  }

  /**
   * A section cut. A change of Duality side cuts at once with its crossing, so
   * the sting, the palette and the scene change together; every other cut
   * waits for the next bar line.
   */
  private sectionCut(
    state: DirectorState,
    fitting: DirectorState[],
    xfadeMs: number,
    cross: World | undefined,
    at: number,
    cues: CueMsg[],
  ): void {
    if (!cross) {
      this.queueCut(state, fitting, xfadeMs, cross);
      return;
    }
    if (!this.settings.autoDirector) return;
    this.pendingCut = null;
    const sceneId = this.choose(state);
    if (sceneId === '') return;
    const fx = crossingFx(cross, this.settings.transitionsOff ?? []) ?? this.pickFx(state, false);
    cues.push(
      fx
        ? this.cutMsg(sceneId, 'xfade', xfadeMs, at, fx, cross)
        : this.cutMsg(sceneId, 'hard', 0, at, null, cross),
    );
  }

  private setAnchor(beat: number): void {
    const section = beat - this.anchor;
    const long = 16 * this.unit;
    this.phraseLen = this.anchorSet && section >= long && section % long === 0 ? 16 : this.cfg.phraseLen;
    this.anchor = beat;
    this.anchorSet = true;
  }

  private nearestBarStart(beat: number): number {
    if (this.lastBarStartBeat === NEVER) return beat;
    return this.lastBarStartBeat + Math.round((beat - this.lastBarStartBeat) / this.meter) * this.meter;
  }

  private trackLevels(kick: boolean, level: number): void {
    const s = this.stateValue;
    if (this.inKickSection()) {
      const near = this.grooveLevel === null || level >= this.grooveLevel - this.cfg.clearBreakDb;
      if (kick || (near && this.kickAbsent < this.unit)) {
        this.grooveCount += 1;
        const alpha = Math.max(0.1, 1 / this.grooveCount);
        this.grooveLevel = this.grooveLevel === null ? level : this.grooveLevel + alpha * (level - this.grooveLevel);
      }
      if ((s === 'DROP' || s === 'PEAK') && this.peakCount < 2 * this.unit) {
        this.peakSum += level;
        this.peakCount += 1;
      }
    } else if (s === 'AMBIENT') {
      this.breakdownLevel =
        this.breakdownLevel === null ? level : this.breakdownLevel + 0.15 * (level - this.breakdownLevel);
    } else if (s === 'BUILDUP' && kick) {
      this.buildPeak = Math.max(this.buildPeak, level);
    }
  }

  /** Decide whether the beat being announced may be a drop. */
  private arm(barStart: boolean, at: number): Armed | null {
    const s = this.stateValue;
    if (s === 'DROP' || s === 'PEAK' || !this.dropAllowed()) return null;
    const unit = this.unit;
    const inBuild =
      s === 'BUILDUP'
        ? this.beat - this.stateSince >= unit
        : this.beat - this.leftBuildBeat <= this.cfg.buildMemoryBars * unit;
    if (inBuild) {
      // The build's kick ran and then stopped: the classic gap before the
      // drop. A sparse pattern (one kick per bar) never has a run of three.
      if (this.kickAbsent >= 2 && this.inKickGap()) {
        return { beat: this.beat, at, from: 'build', minDb: null };
      }
      // A kickless build drops on a bar line, with a kick that is not just a bass note.
      if (this.kickAbsent >= unit + 2 && barStart) {
        return { beat: this.beat, at, from: 'build', minDb: -this.cfg.buildKickMarginDb };
      }
      return null;
    }
    const longBreak = this.beat - this.stateSince >= this.cfg.breakdownMinBars * unit - 2;
    if (s === 'AMBIENT' && barStart && longBreak && this.kickAbsent >= 2 && this.kickRef !== null) {
      return { beat: this.beat, at, from: 'breakdown', minDb: this.cfg.returnFastStepDb };
    }
    return null;
  }

  /** The kick of this build stopped a moment ago (not: the build never had one). */
  private inKickGap(): boolean {
    return (
      this.kickAbsent >= 1 &&
      this.kickAbsent <= 2 * this.unit &&
      this.streakBeforeGap >= 3 &&
      this.gapStart > this.buildSince
    );
  }

  /** The slow path: the features of an armed beat, one beat later. */
  private featuresConfirm(a: Armed, level: number): boolean {
    if (a.minDb === null) return true;
    if (a.from === 'build') return this.grooveLevel === null || level >= this.grooveLevel - this.cfg.buildConfirmDb;
    if (this.grooveLevel === null || level < this.grooveLevel - this.cfg.returnMarginDb) return false;
    return this.breakdownLevel === null || level - this.breakdownLevel >= this.cfg.returnStepDb;
  }

  private finishProbe(probe: Probe): DirectorOutput | null {
    const db = 10 * Math.log10(probe.sum / probe.n + 1e-12);
    const a = probe.armed;
    if (a === null) {
      // Reference for "as hard as the groove's kicks": follows the loud onsets,
      // forgets slowly, so bass notes between the kicks do not pull it down.
      if (this.inKickSection()) {
        this.kickRef = this.kickRef === null ? db : this.kickRef + (db > this.kickRef ? 0.5 : 0.05) * (db - this.kickRef);
      }
      return null;
    }
    // The beat announcement clears `armed`; that must not orphan a probe it
    // started. Only a section change makes the measurement stale: the drop is
    // still taken for the probe's own beat, one beat late at worst.
    if (this.stateValue !== probe.state || this.kickRef === null || a.minDb === null) return null;
    if (db < this.kickRef + a.minDb) return null;
    const cues: CueMsg[] = [];
    this.takeDrop(a, probe.kickAt, cues);
    return { cues, mod: this.modMsg() };
  }

  /** Enter DROP for an armed beat a kick onset confirmed. */
  private takeDrop(a: Armed, kickAt: number, cues: CueMsg[]): void {
    const at = Math.abs(kickAt - a.at) <= GRID_SNAP ? a.at : kickAt;
    const floorDb =
      a.from === 'breakdown'
        ? (this.breakdownLevel ?? -100) + this.cfg.returnStepDb / 2
        : this.grooveLevel !== null
          ? this.grooveLevel - this.cfg.buildConfirmDb
          : this.buildPeak > NEVER
            ? this.buildPeak - 6
            : -100;
    this.provisional = {
      beat: a.beat,
      floorDb,
      state: this.stateValue,
      stateSince: this.stateSince,
      lastDropBeat: this.lastDropBeat,
      leftBuildBeat: this.leftBuildBeat,
      anchor: this.anchor,
      anchorSet: this.anchorSet,
      phraseLen: this.phraseLen,
      peakSum: this.peakSum,
      peakCount: this.peakCount,
      hue: this.hue,
      strobeTop: this.strobeTop,
      activeSceneId: this.activeSceneId,
      world: this.worldValue,
      styleId: this.styleId,
      styleSince: this.styleSince,
      worldSet: { ...this.worldSet },
      recent: this.recent.slice(),
      lastCutBeat: this.lastCutBeat,
      firstDrop: this.firstDrop,
    };
    this.enterState('DROP', at, cues, a.beat);
    this.updateStrobe(at, cues);
  }

  /** Undo a fast-path drop its own beat did not bear out; the strobe follows on this beat. */
  private retract(p: Provisional): void {
    this.stateValue = p.state;
    this.stateSince = p.stateSince;
    this.lastDropBeat = p.lastDropBeat;
    this.leftBuildBeat = p.leftBuildBeat;
    this.anchor = p.anchor;
    this.anchorSet = p.anchorSet;
    this.phraseLen = p.phraseLen;
    this.peakSum = p.peakSum;
    this.peakCount = p.peakCount;
    this.hue = p.hue;
    this.strobeTop = p.strobeTop;
    this.recent = p.recent.slice();
    this.lastCutBeat = p.lastCutBeat;
    this.firstDrop = p.firstDrop;
    let cross: World | undefined;
    if (this.duality && this.worldValue !== p.world) {
      this.worldValue = p.world;
      this.styleId = p.styleId;
      this.styleSince = p.styleSince;
      this.worldSet = { ...p.worldSet };
      cross = p.world;
    }
    if (this.showpiece) return;
    const xfadeMs = this.period * this.unit * 1000;
    if (this.settings.autoDirector && p.activeSceneId !== '' && p.activeSceneId !== this.activeSceneId && this.inStyle(p.activeSceneId)) {
      this.pendingCut = cross ? { sceneId: p.activeSceneId, xfadeMs, cross } : { sceneId: p.activeSceneId, xfadeMs };
    } else {
      this.queueCut(p.state, [p.state], xfadeMs, cross);
    }
  }

  /** Build escalation and the `predrop` sting. */
  private updateBuild(f: BeatFeatures | null, at: number, cues: CueMsg[]): void {
    if (this.stateValue !== 'BUILDUP') return;
    const unit = this.unit;
    const roll = f?.rollRate ?? 0;
    const inBuild = this.beat - this.stateSince;
    const toBoundary = this.phraseBeats - this.mod(this.beat - this.anchor, this.phraseBeats);
    const toHalf = toBoundary > this.phraseBeats / 2 ? toBoundary - this.phraseBeats / 2 : toBoundary;
    let stage = toBoundary <= 2 * unit ? 2 : toBoundary <= 4 * unit ? 1 : 0;
    if (roll >= this.cfg.predropRoll || inBuild >= this.cfg.buildStrobeBars * unit) stage = 2;
    // Never steps back while the same build runs, even past a boundary that did not drop.
    this.buildStage = Math.max(this.buildStage, stage);

    const rolling = roll >= this.cfg.predropRoll;
    const expected = toBoundary === unit ? rolling || inBuild >= 4 * unit : toHalf === unit && rolling;
    const target = this.beat + unit;
    if (expected && this.tension >= this.cfg.predropTension && inBuild >= unit && this.predropFor !== target) {
      this.predropFor = target;
      this.sting('predrop', at, cues);
    }
  }

  /** Where the next drop is expected and how sure the director is. */
  private updateForecast(f: BeatFeatures | null): void {
    this.forecastBeat = NEVER;
    this.forecastConf = 0;
    const s = this.stateValue;
    if (s === 'DROP' || s === 'PEAK' || !this.dropAllowed()) return;
    const unit = this.unit;
    const beats = this.phraseBeats;
    const toBoundary = beats - this.mod(this.beat - this.anchor, beats);
    // A breakdown arms every late bar line; only a build's armed beat is a real forecast.
    if (this.armed?.from === 'build') {
      this.forecastBeat = this.armed.beat;
      this.forecastConf = 0.9;
      return;
    }
    if (s === 'BUILDUP') {
      const inBuild = this.beat - this.stateSince;
      const rolling = (f?.rollRate ?? 0) >= this.cfg.predropRoll;
      // A build that escalated early is heading for the half-phrase line.
      const half = beats / 2;
      const to = toBoundary > half && (rolling || this.buildStage >= 2) ? toBoundary - half : toBoundary;
      this.forecastBeat = this.beat + to;
      const grown = Math.min(1, inBuild / (2 * unit));
      const stage = 0.45 + 0.2 * this.buildStage + (rolling ? 0.1 : 0);
      this.forecastConf = clamp01(this.tension * stage * (0.5 + 0.5 * grown));
      return;
    }
    const longBreak = this.beat - this.stateSince >= this.cfg.breakdownMinBars * unit - 2;
    if (s === 'AMBIENT' && longBreak && this.kickRef !== null) {
      this.forecastBeat = this.beat + toBoundary;
      this.forecastConf = 0.25;
    }
  }

  /** Phrase boundaries: `phrase` sting and the automatic cut of the state. */
  private onPhrase(barStart: boolean, at: number, cues: CueMsg[]): void {
    const unit = this.unit;
    const since = this.beat - this.anchor;
    // Not on an armed beat: if it drops, the drop is the event of this boundary.
    if (since > 0 && since % this.phraseBeats === 0 && !this.armed) this.sting('phrase', at, cues);
    if (this.showpiece) return;
    if (!this.settings.autoDirector || this.pendingCut) return;
    const s = this.stateValue;
    if (this.activeSceneId === '') {
      // Nothing chosen yet (start, or the auto director was just switched on).
      if (barStart) {
        const sceneId = this.choose(s);
        if (sceneId !== '') cues.push(this.cutMsg(sceneId, 'hard', 0, at));
      }
      return;
    }
    let bars = this.cfg.phraseBars[s];
    // Intensity is the master for how busy the peak is.
    if (s === 'PEAK' && this.settings.intensity < 0.5) bars *= 2;
    if (bars <= 0) return;
    const every = Math.max(1, Math.round(bars / this.settings.cutRate)) * unit;
    if (since <= 0 || since % every !== 0 || this.beat - this.lastCutBeat < 2 * unit) return;
    const barMs = this.period * unit * 1000;
    const restyle = s !== 'PEAK' && this.styleDue(this.cfg.styleMaxBars);
    if (restyle) this.advanceStyle();
    const sceneId = this.choose(s);
    if (sceneId === '') return;
    const punch = this.settings.phraseFx !== false && (s === 'GROOVE' || s === 'PEAK') ? this.pickFx(s, true) : null;
    if (s === 'AMBIENT') {
      const fx = this.pickFx(s, false);
      cues.push(fx ? this.cutMsg(sceneId, 'xfade', 2 * barMs, at, fx) : this.cutMsg(sceneId, 'hard', 0, at));
    } else if (s === 'COOLDOWN' || restyle) {
      const fx = this.pickFx(s, false);
      cues.push(fx ? this.cutMsg(sceneId, 'xfade', barMs, at, fx) : this.cutMsg(sceneId, 'hard', 0, at));
    } else if (punch) cues.push(this.cutMsg(sceneId, 'xfade', this.fxMs(punch, this.period * 1000), at, punch));
    else cues.push(this.cutMsg(sceneId, 'hard', 0, at));
    if (s === 'PEAK' && this.settings.intensity >= 0.5) this.flash(0.5, at, cues);
    this.hue = (this.hue + 0.137 + 0.1 * this.rand()) % 1;
    this.paletteStep++;
  }

  /**
   * The strobe a state wants right now. Rates are musical (cycles per beat)
   * and chosen at or below the safety cap. The build climbs a three-step
   * ladder ending at the fastest safe rate, goes dark in the gap before a
   * drop, and the drop's impact bar runs at the fastest safe rate. PEAK does
   * not strobe: its accents are the flashes on its phrase cuts.
   */
  private wantedStrobe(): StrobeState {
    const { intensity, flashSafety, autoDirector } = this.settings;
    if (!autoDirector) return STROBE_OFF;
    // A pulse the model cannot find is not a pulse to strobe on.
    if (this.feel && this.feel.pulseClarity < 0.12) return STROBE_OFF;
    const maxHz = flashSafety ? 3 : 8;
    let top = STROBE_RATES.findIndex((r) => r / this.period <= maxHz);
    if (top < 0) return STROBE_OFF;
    // A tempo sitting right at the cap must not flip the rate every beat: a
    // running strobe only moves up to a faster rate with a little headroom.
    const running = this.strobe.on && this.strobe.maxHz === maxHz ? this.strobeTop : -1;
    if (running > top && STROBE_RATES[top] / this.period > 0.97 * maxHz) top = running;
    this.strobeTop = top;
    const s = this.stateValue;
    if (s === 'DROP') {
      return intensity >= 0.5 ? { on: true, subdivision: STROBE_RATES[top], maxHz } : STROBE_OFF;
    }
    if (s !== 'BUILDUP' || intensity < 0.3) return STROBE_OFF;
    if (this.tension >= this.cfg.buildStrobeTension) this.buildStrobing = true;
    else if (this.tension < this.cfg.buildExitTension) this.buildStrobing = false;
    if (!this.buildStrobing) return STROBE_OFF;
    // The kick just stopped: hold dark for the impact (not through a kickless build).
    if (this.inKickGap() && this.kickAbsent <= this.unit) return STROBE_OFF;
    const stage = intensity < 0.6 ? Math.min(1, this.buildStage) : this.buildStage;
    const index = Math.min(STROBE_RATES.length - 1, top + (2 - stage));
    return { on: true, subdivision: STROBE_RATES[index], maxHz };
  }

  private updateStrobe(at: number, cues: CueMsg[]): void {
    const next = this.wantedStrobe();
    const prev = this.strobe;
    if (prev.on === next.on && prev.subdivision === next.subdivision && prev.maxHz === next.maxHz) return;
    this.strobe = next;
    cues.push({
      type: 'cue',
      at,
      cue: { kind: 'strobe', on: next.on, subdivision: next.subdivision, maxHz: next.maxHz },
    });
  }

  private flash(amp: number, at: number, cues: CueMsg[]): void {
    const scaled = amp * Math.min(1, Math.max(0, this.settings.intensity) / FULL_FLASH_INTENSITY);
    if (scaled > 0.02) cues.push({ type: 'cue', at, cue: { kind: 'flash', amp: scaled } });
  }

  private sting(trigger: StingTrigger, at: number, cues: CueMsg[]): void {
    const cue: Cue = { kind: 'sting', trigger, period: this.period, meter: this.meter };
    if (this.duality) cue.world = this.worldValue;
    if (this.style !== '') cue.style = this.style;
    cues.push({ type: 'cue', at, cue });
  }

  /** Auto or Duality mode only: the current set has run at least this many bars. */
  private styleDue(bars: number): boolean {
    if (this.duality) {
      if (this.worldSets(this.worldValue).length < 2) return false;
    } else if (!this.cycling || this.styles.length < 2) return false;
    return this.beat - this.styleSince >= bars * styleBars(this.styleId) * this.unit;
  }

  /** The next set: of the side on screen in Duality mode, of all sets otherwise. */
  private advanceStyle(): void {
    const pool = this.duality ? this.worldSets(this.worldValue) : this.styles;
    const i = pool.indexOf(this.styleId);
    this.styleId = pool[(i + 1) % pool.length];
    this.styleSince = this.beat;
    if (this.duality) this.worldSet[this.worldValue] = this.styleId;
  }

  /** Set ids of one Duality side the catalog uses, in cycling order. */
  private worldSets(world: World): string[] {
    return this.styles.filter((id) => worldOf(id) === world);
  }

  /** Change side: the set after the one this side used last. */
  private enterWorld(world: World): void {
    const pool = this.worldSets(world);
    this.worldValue = world;
    if (pool.length === 0) return;
    const last = pool.indexOf(this.worldSet[world]);
    this.styleId = last < 0 ? pool[0] : pool[(last + 1) % pool.length];
    this.worldSet[world] = this.styleId;
    this.styleSince = this.beat;
  }

  /**
   * The set changed outside the musical flow (operator pin, next style): cut
   * to it on the next bar line, crossfading over a bar.
   */
  private restyle(): void {
    if (!this.settings.autoDirector || this.activeSceneId === '' || this.inStyle(this.activeSceneId)) return;
    const sceneId = this.choose(this.stateValue);
    if (sceneId === '') return;
    this.pendingCut = { sceneId, xfadeMs: this.period * this.unit * 1000 };
  }

  private inStyle(sceneId: string): boolean {
    const style = this.style;
    if (style === '') return true;
    return this.catalog.find((s) => s.id === sceneId)?.styles?.includes(style) ?? false;
  }

  /**
   * A scene for the state: tags narrow the set's scenes, recent ones are
   * avoided, then the scenes nearest the state's level are likeliest. A drop
   * never goes below the level on screen and a cooldown never above it.
   */
  private choose(state: DirectorState): string {
    let id: string;
    if (this.picker) {
      id = this.picker(state, this.recent.slice());
    } else {
      const style = this.style;
      const inSet = style === '' ? [] : this.catalog.filter((s) => s.styles?.includes(style));
      const base = inSet.length > 0 ? inSet : this.catalog;
      let pool: typeof base = [];
      for (const tag of SCENE_TAGS[state]) {
        pool = base.filter((s) => s.tags.includes(tag));
        if (pool.length > 0) break;
      }
      if (pool.length === 0) pool = base;
      const exclude = pool.length >= LARGE_POOL ? this.recent : this.recent.slice(-RECENT_SMALL);
      const candidates = pool.filter((s) => !exclude.includes(s.id));
      let list = candidates.length > 0 ? candidates : pool;
      if (list.length === 0) return '';
      const onScreen = this.catalog.find((s) => s.id === this.activeSceneId)?.level;
      if (onScreen !== undefined && (state === 'DROP' || state === 'COOLDOWN')) {
        const ruled = list.filter((s) => (state === 'DROP' ? s.level >= onScreen : s.level <= onScreen));
        if (ruled.length > 0) list = ruled;
      }
      const target = TARGET_LEVEL[state];
      const weights = list.map((s) => 1 / (1 + 2 * (s.level - target) ** 2));
      let r = this.pickRand() * weights.reduce((a, b) => a + b, 0);
      let pick = list[list.length - 1];
      for (let i = 0; i < list.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          pick = list[i];
          break;
        }
      }
      id = pick.id;
    }
    if (id === '') return '';
    this.remember(id);
    return id;
  }

  private remember(id: string): void {
    this.recent.push(id);
    if (this.recent.length > RECENT) this.recent.shift();
  }

  /**
   * A later drop in the same set sometimes returns to the scene its first drop
   * landed on, so the music's return reads as a return. Not while it is on
   * screen or recent, and only while it is still in the set.
   */
  private callback(): string | null {
    const first = this.firstDrop;
    if (this.picker || !first || first.style !== this.style) return null;
    if (first.sceneId === this.activeSceneId || this.recent.includes(first.sceneId) || !this.inStyle(first.sceneId)) return null;
    if (!this.catalog.some((s) => s.id === first.sceneId)) return null;
    if (this.pickRand() >= CALLBACK_CHANCE) return null;
    this.remember(first.sceneId);
    return first.sceneId;
  }

  /**
   * A transition for a cut in this state, avoiding the last few. A smooth cut
   * falls back to the dissolve; a punch cut returns null (a hard cut) when
   * every punch transition is switched off.
   */
  private pickFx(state: DirectorState, punch: boolean): string | null {
    const off = this.settings.transitionsOff ?? [];
    const pool = transitionPool(state, punch, off, this.world ?? undefined, this.style || undefined);
    if (pool.length === 0) return punch || off.includes(TRANSITION_DEFAULT) ? null : TRANSITION_DEFAULT;
    const fresh = pool.filter((t) => !this.recentFx.includes(t.id));
    const list = fresh.length > 0 ? fresh : pool;
    const id = list[Math.floor(this.fxRand() * list.length)].id;
    this.recentFx.push(id);
    if (this.recentFx.length > 3) this.recentFx.shift();
    return id;
  }

  private cutMsg(sceneId: string, transition: 'hard' | 'xfade', xfadeMs: number, at: number, fx?: string | null, cross?: World): CueMsg {
    this.activeSceneId = sceneId;
    this.activeTags = this.catalog.find((s) => s.id === sceneId)?.tags.slice() ?? [];
    this.lastCutBeat = this.beat;
    const cue: Cue = { kind: 'cut', sceneId, transition, xfadeMs };
    if ((transition === 'xfade' || cross) && fx) cue.fx = fx;
    if (cross) cue.cross = cross;
    return { type: 'cue', at, cue };
  }
}
