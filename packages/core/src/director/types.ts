/** Protocol v1 message types and director-owned settings. */

import type { BeatFeatures } from '../features/structure';

export type { BeatFeatures } from '../features/structure';

/**
 * DROP is the one-bar impact; PEAK is the sustained high-energy section after
 * it; COOLDOWN is the wind-down once the energy falls. PEAK is appended so the
 * numeric uState of the older states is unchanged (PEAK = 5).
 */
export type DirectorState = 'AMBIENT' | 'GROOVE' | 'BUILDUP' | 'DROP' | 'COOLDOWN' | 'PEAK';

export const DIRECTOR_STATES: readonly DirectorState[] = ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'COOLDOWN', 'PEAK'];

export type Palette = [number, number, number];

/**
 * The two sides of the Duality show: `light` (Aero gloss, brainrot, drops) and
 * `dark` (the inner landscape: breakdowns and aftermath).
 */
export type World = 'light' | 'dark';

export interface GridMsg {
  type: 'grid';
  beat: boolean;
  detected: boolean;
  downbeat: boolean;
  beatWall: number;
  period: number;
  meter: number;
  barAnchorWall: number;
  beatIndex: number;
  barIndex: number;
  bpm: number;
  locked: boolean;
  freeRunning: boolean;
  confidence: number;
  /**
   * Bars from the current phrase anchor (a section change) to the bar that
   * starts at `barAnchorWall`, wrapped to the phrase, when tracked.
   */
  phraseBar?: number;
  /**
   * Phrase length in bars of the clock's meter, when tracked: 8 or 16, and
   * twice that while the clock reports 2/4 (phrases are counted in four-beat bars).
   */
  phraseLen?: number;
}

export interface EnvMsg {
  type: 'env';
  wallTime: number;
  kick: number;
  snare: number;
  mid: number;
  air: number;
  energy: number;
}

/** Slow feel signals the director uses for palette and scene choice. */
export interface FeelMsg {
  /** 0..1, negative to positive mood. */
  valence: number;
  /** 0..1, calm to intense. */
  arousal: number;
  /** 0..1 confidence in valence/arousal. */
  confidence: number;
  /** 0..1 short-term loudness normalised to the track's own range. */
  energy: number;
  /** 0..1; how unambiguous the pulse is. */
  pulseClarity: number;
  /** 0..1; off-grid onset activity. */
  syncopation: number;
  /** Pitch class 0..11 (C = 0), or -1 when unknown. */
  key: number;
  mode: 'major' | 'minor' | 'unknown';
  keyConfidence: number;
  /** 0..1 bar-level novelty. */
  novelty: number;
}

export interface ShowpieceState {
  id: string;
  /** 0-based index of the active act. */
  act: number;
  /** Total acts in this showpiece. */
  acts: number;
  /** Scene id of the active act. */
  sceneId: string;
  /** Whether musical structure (drops/phrases) advances through the acts automatically. */
  autoAdvance: boolean;
}

export interface ModMsg {
  type: 'mod';
  state: DirectorState;
  tension: number;
  zoom: number;
  contrast: number;
  saturation: number;
  bloom: number;
  palette: Palette[];
  /** Wall time of the beat the director expects the next drop on; absent when it expects none. */
  dropAt?: number;
  /** 0..1 confidence in `dropAt`; 0 when there is no forecast. */
  dropConf?: number;
  /** Style set the director picks scenes from; absent when it uses the whole catalog. */
  style?: string;
  /** Side of the show in Duality mode; absent in every other style mode. */
  world?: World;
  /** Slow feel signals; absent until the pipeline has produced them. */
  feel?: FeelMsg;
  /** Active manually-triggered multi-act showpiece, when one is running. */
  showpiece?: ShowpieceState;
}

/**
 * Section events an overlay ("sting") can be bound to. `predrop` fires one bar
 * before a predicted drop (countdowns); `countin` two bars before a confident
 * drop forecast (raised by the visuals from `dropAt`, never sent by the
 * director); `phrase` on every phrase boundary.
 */
export type StingTrigger = 'drop' | 'predrop' | 'countin' | 'buildup' | 'breakdown' | 'peak' | 'groove' | 'phrase' | 'manual';

/**
 * Strobe cycles per beat. Values below 1 are one flash every 2 or 4 beats
 * (slow tempo-locked strobes under the flash-safety cap).
 */
export type StrobeSubdivision = 0.25 | 0.5 | 1 | 2 | 4 | 8 | 16;

export type Cue =
  /**
   * `fx` names the transition effect of an `xfade` (`TRANSITIONS`); absent or
   * unknown means a plain dissolve. `cross` is set in Duality mode on the cut
   * that changes side, naming the side it enters. A hard cut carries no `fx`
   * except on a crossing: it still lands on its beat, and the visuals play the
   * effect over the beat that follows.
   */
  | { kind: 'cut'; sceneId: string; transition: 'hard' | 'xfade'; xfadeMs: number; fx?: string; cross?: World }
  | { kind: 'flash'; amp: number; border?: boolean }
  /**
   * `subdivision` is the musical rate the director chose and already keeps at
   * or below `maxHz`; `maxHz` is only the safety cap (3 Hz with flash safety,
   * 8 Hz without; 0 on an off cue).
   */
  | { kind: 'strobe'; on: boolean; subdivision: StrobeSubdivision; maxHz: number }
  | { kind: 'blackout'; on: boolean }
  /** A section event at `CueMsg.at`; period/meter let consumers animate in beats. */
  /**
   * `world` is set in Duality mode: only stings of that side (or of both) may play.
   * `style` is the set on screen; stings scoped to other sets are skipped.
   */
  | { kind: 'sting'; trigger: StingTrigger; period: number; meter: number; world?: World; style?: string };

export interface CueMsg {
  type: 'cue';
  at: number;
  cue: Cue;
}

export interface MidiMsg {
  type: 'midi';
  bytes: number[];
  /** Control-wall seconds the bytes should go out at; absent means now. */
  at?: number;
}

export interface StatMsg {
  type: 'stat';
  ready: boolean;
  stepMsP50: number;
  stepMsP95: number;
  leadMsP50: number;
  backlog: number;
}

export interface ErrorMsg {
  type: 'error';
  message: string;
}

export interface ShowSettings {
  visualOffsetMs: number;
  intensity: number;
  cutRate: 0.5 | 1 | 2;
  autoDirector: boolean;
  flashSafety: boolean;
  calibrationFlash: boolean;
  midiClockOut: boolean;
  downbeatNote: boolean;
  /**
   * `duality` swings between the light and dark sets with the music, `auto`
   * cycles the sets, `all` ignores them, any other value pins that set.
   */
  styleSet?: string;
  /** Transition ids the director must not pick. */
  transitionsOff?: string[];
  /** Phrase cuts in GROOVE and PEAK become one-beat transitions instead of hard cuts. */
  phraseFx?: boolean;
  /** Bloom gradient ids (`BLOOM_PALETTES` or `custom`), taken in turn phrase by phrase. */
  bloomPalettes?: string[];
  /** Four 0-1 RGB stops for the `custom` Bloom gradient. */
  bloomCustom?: Palette[];
}

export const DEFAULT_SHOW_SETTINGS: ShowSettings = {
  visualOffsetMs: 0,
  intensity: 0.8,
  cutRate: 1,
  autoDirector: true,
  flashSafety: true,
  calibrationFlash: false,
  midiClockOut: true,
  downbeatNote: true,
  styleSet: 'duality',
  transitionsOff: [],
  phraseFx: true,
  bloomPalettes: ['chains', 'meadow'],
  bloomCustom: [
    [0.02, 0.02, 0.03],
    [0.25, 0.12, 0.2],
    [0.7, 0.5, 0.45],
    [0.95, 0.92, 0.88],
  ],
};

export interface DirectorBeatInput {
  wallTime: number;
  period: number;
  meter: number;
  barStart: boolean;
  features: BeatFeatures | null;
  detected: boolean;
  /** Clock beat counter; lets the director see a skipped beat. Optional. */
  beatIndex?: number;
}

export interface DirectorOutput {
  cues: CueMsg[];
  mod: ModMsg;
}

export type DirectorCommand = 'nextScene' | 'nextStyle' | 'blackoutOn' | 'blackoutOff';
