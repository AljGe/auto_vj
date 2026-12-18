/**
 * Output-side show state: consumes the worker's grid/env/mod/cue messages,
 * applies cues and envelopes on time, and produces the per-frame uniform values
 * a Renderer draws. Pure: no DOM, no GL, driven by an injected clock.
 */

import type { Cue, CueMsg, DirectorState, EnvMsg, GridMsg, ModMsg, Palette, SceneLevel, StingTrigger, World } from '@autovj/core';
import { DIRECTOR_STATES } from '@autovj/core';

export interface SceneParam {
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** `uParams` element this slider drives; defaults to its position in `params`. */
  index?: number;
}

export interface ScenePrepass {
  /** Shadertoy-style fragment body rendered into an RGBA16F target bound to `uPrepass`. */
  source: string;
  width: number;
  height: number;
  /** Optional `uParams` index; when that slider is <= 0.01 the prepass draw is skipped. */
  activeParam?: number;
}

export interface SceneVideo {
  url: string;
  /** Base slow-mo playback rate (default 0.4). */
  slowRate?: number;
  /** Peak burst playback rate on drops/kicks (default 1.8). */
  burstRate?: number;
  /**
   * 'wrap' for seamless 360° loops (default),
   * 'bounce' for 0°->180° boomerang arcs,
   * 'snout' for -90° Side -> 0° 0.5x Snout (0.5*dur) -> +90° Side viral zooms.
   */
  loopMode?: 'wrap' | 'bounce' | 'snout';
}

export interface SceneSplat {
  /** Same-origin URL to a compressed Niantic SPZ v2 Gaussian splat scene. */
  url: string;
  /** Metric focus distance (meters) the 6-DoF camera pivots around. */
  focusDepth?: number;
  /** Vertical field of view of the reference camera in degrees. */
  fovYDeg?: number;
  /** Multiplier on orbital / dolly camera amplitude (default 1). */
  orbit?: number;
  /** Linear RGB twilight light tint for metric fog, halation and sanctuary glow. */
  tint?: [number, number, number];
  /** World-space unit direction from origin toward the scene's light source / sky portal (RUB). */
  lightDir?: [number, number, number];
  /** Volumetric laser beam colour (x < 0: rainbow per beam). */
  laser?: [number, number, number];
  /** Optional Female Pentimento 3D world actor overlay. */
  actor?:
    | 'forest-moon'
    | 'ashen-grove'
    | 'fallen-rex'
    | 'megalodon'
    | 'rainbow-stag'
    | 'road-apparition'
    | 'lake-portal'
    | 'meadow-veil'
    | 'barren'
    | 'suburb'
    | 'ridge';
}

export interface SceneSpec {
  id: string;
  name: string;
  tags: DirectorState[];
  /** Style set ids (`STYLE_SETS` in core) the director may pick this scene in. */
  styles?: string[];
  /** Intensity 0 (calm) .. 3 (peak) the director picks by; derived from the tags when absent. */
  level?: SceneLevel;
  feedback: boolean;
  enabled: boolean;
  /** Retired: hidden from the HUD and never picked unless the operator restores it; `enabled` is the state a restore brings back. */
  archived?: boolean;
  /** Post bloom multiplier for this scene; 1 when absent, 0 skips the bloom pass. */
  bloom?: number;
  /** Linear brightness trim applied before tonemapping, so scenes of a set sit at one level; 1 when absent. */
  exposure?: number;
  params: SceneParam[];
  source?: string;
  /** Optional 3D Gaussian Splat (.spz) scene rendered via the WebGL2 SplatPass. */
  splat?: SceneSplat;
  /** Optional tiny GPU pre-pass executed right before the main shader and bound to `uPrepass`. */
  prepass?: ScenePrepass;
  /**
   * Images (same-origin URLs) bound to iChannel1..3, in order, and a fourth to
   * iChannel0 when the scene has no feedback; flipped so v = 0 is the bottom
   * row. Black until loaded; iChannelResolution[n] is the image size once it is.
   */
  images?: SceneImage[];
  /**
   * Optional looping video clips bound to iChannel1..3 ahead of `images`,
   * speed-ramped with drops and kicks (`0.4x` slow-mo to `1.8x` burst).
   */
  videos?: SceneVideo[];
  /** Enables GPU timeline frame caching & beat-locked Velocity Zoom orbit scrubbing. */
  orbitVideo?: boolean;
}

/**
 * A plain URL is a picture, with mipmaps. `depth16` is 16-bit depth packed into
 * red (high byte) and green (low byte), plate depth in blue and optional soft
 * sky matte in alpha: uploaded without mipmaps or colour conversion, plus a
 * conservative 8x8 min/max Hi-Z pyramid bound to `uDepthHiZ`.
 */
export type SceneImage = string | { url: string; encoding: 'depth16' | 'linear' };

export function sceneImageUrl(image: SceneImage): string {
  return typeof image === 'string' ? image : image.url;
}

export interface VisualSettings {
  renderScale: number;
  calibrationFlash: boolean;
  visualOffsetMs: number;
  /** Cap strobe and glitch flash rates strictly below 3 Hz (default true). */
  flashSafety?: boolean;
}

export interface VisualRestore {
  sceneId: string;
  blackout: boolean;
  strobe: { on: boolean; subdivision: number; maxHz: number } | null;
  /** Per-cut random seed of the active scene so output matches preview on mid-scene opens. */
  cam?: [number, number, number];
  /** Seconds since the last DROP so post-drop visuals match on mid-scene opens. */
  sinceDrop?: number;
}

export interface SlotState {
  id: string;
  /** Seconds since the scene started in this slot (uSceneTime). */
  time: number;
  params: number[];
  /**
   * The params frozen when the scene started. Shaders that derive a rate from a
   * slider read these, so a slider change applies on the next cut, not mid-scene.
   */
  rateParams: number[];
  /** Integral of energy dt since the scene started (uFlow). */
  flow: number;
  /** Integral of tension dt since the scene started (uRise). */
  rise: number;
  /** Per-cut random seed (uCam). */
  cam: [number, number, number];
  /**
   * Unique per scene start. It stays with the scene when a finished crossfade
   * moves it from slot B to slot A, so a renderer can keep its targets.
   */
  serial: number;
}

/** A section event for overlay layers, delivered when it is due. */
export interface StingEvent {
  trigger: StingTrigger;
  /** Show-clock seconds the event belongs to (visual offset included). */
  at: number;
  /** Beat period in seconds and beats per bar at the event. */
  period: number;
  meter: number;
  /** Duality side at the event; absent outside Duality mode. */
  world?: World;
  /** Style set on screen at the event; absent when the director uses the whole catalog. */
  style?: string;
}

export interface LiveFxInput {
  /** -1..1 horizontal camera steer / pan. */
  panX: number;
  /** -1..1 vertical camera steer / pan. */
  panY: number;
  /** 0..1 extra zoom dive. */
  zoom: number;
  /** -1..1 global hue rotation (-PI..PI radians). */
  hueShift: number;
  /** 0..1 kaleidoscope mandala blend. */
  kaleido: number;
  /** Kaleidoscope symmetry count (4, 6 or 8). */
  kaleidoSides: number;
  /** 0..1 extra chromatic aberration split. */
  chroma: number;
  /** 0..1 beat-locked horizontal glitch slice tear. */
  glitch: number;
  /** 0..1 extra bloom and saturation surge. */
  bloomBoost: number;
  /** 0..1 subtle backdrop dimming & vignette while a mini-game overlay is active. */
  gameDim: number;
}

export interface LiveFxState extends LiveFxInput {
  /** True while any continuous FX channel or burst is non-zero. */
  active: boolean;
  /** Decaying 0..1 impulse from button hits or mini-game combos. */
  burst: number;
}

export function neutralLiveFx(): LiveFxState {
  return {
    panX: 0,
    panY: 0,
    zoom: 0,
    hueShift: 0,
    kaleido: 0,
    kaleidoSides: 6,
    chroma: 0,
    glitch: 0,
    bloomBoost: 0,
    gameDim: 0,
    active: false,
    burst: 0,
  };
}

export interface FrameState {
  now: number;
  dt: number;
  frame: number;
  slotA: SlotState;
  slotB: SlotState | null;
  /** Linear 0..1 progress of the transition from slot A to slot B; 1 without one. */
  mix: number;
  /** Transition effect id while slot B runs (`TRANSITIONS` in core); '' otherwise. */
  fx: string;
  /** Length of the running transition in beats (0 without one or without a grid). */
  xfadeBeats: number;
  beatPhase: number;
  barPhase: number;
  beat: number;
  downbeat: number;
  kick: number;
  snare: number;
  mid: number;
  air: number;
  energy: number;
  tension: number;
  state: number;
  bpm: number;
  bar: number;
  palette: Palette[];
  /** Seed of slot A; each slot carries its own in `SlotState.cam`. */
  cam: [number, number, number];
  flash: number;
  flashBorder: boolean;
  blackout: number;
  /** 1 lit, 0 dark half of a strobe cycle; 1 when no strobe runs. */
  strobe: number;
  zoom: number;
  contrast: number;
  saturation: number;
  bloom: number;
  /** Scene brightness trim, blended across a crossfade. */
  exposure: number;
  /** Continuous beat count (index + phase); never decreases. */
  beatTime: number;
  /** Continuous bar count (index + phase); never decreases. */
  barTime: number;
  /** 0..1 over the current phrase. */
  phrasePhase: number;
  /** Seconds since the director last entered DROP; 1e4 when it has not. */
  sinceDrop: number;
  /** Seconds since the director state last changed. */
  section: number;
  /** Peak-held kick envelope: instant attack, ~0.2 s release. */
  kickPulse: number;
  /** Beat period in seconds and beats per bar (0.5 / 4 without a grid). */
  period: number;
  meter: number;
  /** Strobe cycles per second actually running (0 when off); never above maxHz. */
  strobeHz: number;
  /** The most recent sting that came due, or null. */
  lastSting: StingEvent | null;
  /** Beats until the forecast drop, counting down continuously; `NO_DROP_BEATS` without a forecast. */
  dropIn: number;
  /** Smoothed 0..1 confidence in the forecast drop. */
  dropConf: number;
  /**
   * 0..1 ramp towards a forecast drop: confidence times closeness over the last
   * `ANTICIPATION_BARS` bars, 1 on the drop's downbeat, 0 once it has passed.
   */
  anticipation: number;
  /**
   * 0..1 pre-drop whiteout: on the dark side of a Duality show the forecast
   * drop is approached by light growing to white (the composite draws it).
   * Rises with the anticipation, falls over about half a second.
   */
  whiteout: number;
  /** Active style set id from the director ('' when unset / All). */
  style: string;
  /** Active Duality side ('light' | 'dark'), or undefined outside Duality mode. */
  world?: World;
  /** Whether flash safety (< 3 Hz) is active for strobe and glitch effects. */
  flashSafety: boolean;
  /** Transient guest/controller visual FX layered onto the composite and 3D camera. */
  liveFx: LiveFxState;
}

/** `dropIn` when no drop is forecast. */
export const NO_DROP_BEATS = 64;
const ANTICIPATION_BARS = 4;
/** A `countin` sting starts this many bars before a forecast drop... */
export const COUNTIN_BARS = 2;
/** ...once the smoothed forecast confidence reaches this. */
export const COUNTIN_CONF = 0.5;

const ENV_EASE = 0.008;
const ENERGY_EASE = 0.2;
const KICK_PULSE_RELEASE = 0.2;
const MOD_EASE = 0.15;
const FLASH_DECAY = 0.12;
const FLASH_FLOOR = 0.02;
const BLACKOUT_RAMP = 0.15;
const BEAT_DECAY = 0.12;
const DOWNBEAT_DECAY = 0.2;
const ENV_QUEUE_MAX = 256;
/** Cues kept while the output window is paused (a hidden tab): the oldest go first. */
const CUE_QUEUE_MAX = 512;
const ENV_MAX_LEAD = 1.5;
const COUNT_SLEW = 0.08;
/** Whiteout rise and fall time constants (s): it never snaps from white to dark. */
const WHITEOUT_RISE = 0.15;
const WHITEOUT_FALL = 0.35;
/** Live FX attack/release smoothing and heartbeat timeout (s). */
const LIVE_FX_ATTACK = 0.045;
const LIVE_FX_RELEASE = 0.18;
const LIVE_FX_BURST_DECAY = 0.16;
const LIVE_FX_TIMEOUT = 1.0;
const LIVE_FX_EPS = 1e-3;
/** A hard cut that carries an effect plays it over this many beats. */
const HARD_FX_BEATS = 1;
const NEVER = 1e4;
const DROP_STATE = DIRECTOR_STATES.indexOf('DROP');

function neutral(): Palette[] {
  return [
    [0.5, 0.5, 0.5],
    [0.5, 0.5, 0.5],
    [0.5, 0.5, 0.5],
    [0.5, 0.5, 0.5],
  ];
}

function frac(x: number): number {
  return x - Math.floor(x);
}

function ease(current: number, target: number, dt: number, tau: number): number {
  if (dt <= 0) return current;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

function copyPalette(from: Palette[], into: Palette[]): void {
  for (let i = 0; i < 4; i++) {
    const c = from[i];
    const o = into[i];
    o[0] = c ? c[0] : 0.5;
    o[1] = c ? c[1] : 0.5;
    o[2] = c ? c[2] : 0.5;
  }
}

/**
 * A count (beats, bars) that follows `index + phase` from the grid but never
 * runs backwards: small corrections (a grid message that lands a little early,
 * a tempo nudge) are slewed in, a renumbered index is absorbed as an offset.
 */
class MonotonicCount {
  value = 0;
  private offset = 0;
  private started = false;

  reset(): void {
    this.value = 0;
    this.offset = 0;
    this.started = false;
  }

  update(raw: number, advance: number, dt: number): number {
    if (!this.started) {
      this.started = true;
      this.value = raw;
      return this.value;
    }
    const predicted = this.value + advance;
    let target = raw + this.offset;
    if (Math.abs(target - predicted) > 2) {
      this.offset += Math.round(predicted - target);
      target = raw + this.offset;
    }
    const next = predicted + (target - predicted) * (1 - Math.exp(-dt / COUNT_SLEW));
    if (next > this.value) this.value = next;
    return this.value;
  }
}

interface Flash {
  amp: number;
  at: number;
}

function flashValue(flash: Flash, now: number): number {
  const age = now - flash.at;
  return age >= 0 && age < 1 ? flash.amp * Math.exp(-age / FLASH_DECAY) : 0;
}

export class ShowState {
  private grid: GridMsg | null = null;
  private envQueue: EnvMsg[] = [];
  private envTarget = { kick: 0, snare: 0, mid: 0, air: 0, energy: 0 };
  /** Peak transients seen on the immediate (lead <= 0) path since the previous frame. */
  private envImmediatePeak = { kick: 0, snare: 0, air: 0 };
  private envImmediateDirty = false;
  private env = { kick: 0, snare: 0, mid: 0, air: 0, energy: 0 };
  private kickPulse = 0;
  private modTarget = { state: 1, tension: 0, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7 };
  private mod = { state: 1, tension: 0, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7 };
  private paletteFrom: Palette[] = neutral();
  private paletteTo: Palette[] = neutral();
  private paletteStart = 0;
  private paletteDur = 1;
  private readonly palette: Palette[] = neutral();
  private cues: CueMsg[] = [];
  private cuesSorted = true;
  private scenes: SceneSpec[] = [];
  private sceneMap = new Map<string, SceneSpec>();
  private settings: VisualSettings = { renderScale: 1, calibrationFlash: false, visualOffsetMs: 0 };
  private serial = 0;
  /** Serials of slots started by this frame's cues; they already hold their age. */
  private readonly fresh = new Set<number>();
  private slotA: SlotState = this.makeSlot('nebula');
  private slotB: SlotState | null = null;
  private xfadeStart = 0;
  private xfadeDur = 0;
  private xfadeFx = '';
  private readonly fullFlash: Flash = { amp: 0, at: Number.NEGATIVE_INFINITY };
  private readonly borderFlash: Flash = { amp: 0, at: Number.NEGATIVE_INFINITY };
  private strobe: { on: boolean; subdivision: number; maxHz: number } | null = null;
  private strobeLit = false;
  private strobeLitAt = Number.NEGATIVE_INFINITY;
  private blackoutTarget = 0;
  private blackoutValue = 0;
  private readonly beatCount = new MonotonicCount();
  private readonly barCount = new MonotonicCount();
  private sectionTime = 0;
  private sinceDrop = NEVER;
  private lastSting: StingEvent | null = null;
  private dropAt: number | null = null;
  private dropConfTarget = 0;
  private dropConf = 0;
  /** Forecast drop the last `countin` was raised for (control-wall seconds). */
  private countinFor: number | null = null;
  private whiteout = 0;
  private world: World | undefined = undefined;
  private style: string | undefined = undefined;
  private readonly stingListeners = new Set<(event: StingEvent) => void>();
  private lastFrameAt: number | null = null;
  private frameCount = 0;
  private readonly liveFxTarget: LiveFxInput = {
    panX: 0,
    panY: 0,
    zoom: 0,
    hueShift: 0,
    kaleido: 0,
    kaleidoSides: 6,
    chroma: 0,
    glitch: 0,
    bloomBoost: 0,
    gameDim: 0,
  };
  private readonly liveFx: LiveFxState = neutralLiveFx();
  private liveFxUpdatedAt = Number.NEGATIVE_INFINITY;
  private readonly out: FrameState;

  constructor(private readonly getNow: () => number) {
    this.out = {
      now: 0,
      dt: 0,
      frame: 0,
      slotA: this.slotA,
      slotB: null,
      mix: 1,
      fx: '',
      xfadeBeats: 0,
      beatPhase: 0,
      barPhase: 0,
      beat: 0,
      downbeat: 0,
      kick: 0,
      snare: 0,
      mid: 0,
      air: 0,
      energy: 0,
      tension: 0,
      state: 1,
      bpm: 0,
      bar: 0,
      palette: this.palette,
      cam: this.slotA.cam,
      flash: 0,
      flashBorder: false,
      blackout: 0,
      strobe: 1,
      zoom: 1,
      contrast: 1,
      saturation: 1,
      bloom: 0.7,
      exposure: 1,
      beatTime: 0,
      barTime: 0,
      phrasePhase: 0,
      sinceDrop: NEVER,
      section: 0,
      kickPulse: 0,
      period: 0.5,
      meter: 4,
      strobeHz: 0,
      lastSting: null,
      dropIn: NO_DROP_BEATS,
      dropConf: 0,
      anticipation: 0,
      whiteout: 0,
      style: '',
      world: undefined,
      flashSafety: true,
      liveFx: this.liveFx,
    };
  }

  onGrid(m: GridMsg): void {
    this.grid = m;
  }

  /**
   * Envelopes describe the audio at `wallTime` (the clock of `GridMsg.beatWall`
   * and `CueMsg.at`), so they are held until `wallTime + visualOffsetMs`, like
   * beats and cues. A missing or implausible time applies immediately.
   */
  onEnv(m: EnvMsg): void {
    const lead = m.wallTime + this.settings.visualOffsetMs / 1000 - this.getNow();
    if (!Number.isFinite(lead) || lead <= 0 || lead > ENV_MAX_LEAD) {
      this.envQueue.length = 0;
      this.setEnvTarget(m);
      if (m.kick > this.envImmediatePeak.kick) this.envImmediatePeak.kick = m.kick;
      if (m.snare > this.envImmediatePeak.snare) this.envImmediatePeak.snare = m.snare;
      if (m.air > this.envImmediatePeak.air) this.envImmediatePeak.air = m.air;
      this.envImmediateDirty = true;
      return;
    }
    if (this.envQueue.length >= ENV_QUEUE_MAX) this.envQueue.shift();
    this.envQueue.push(m);
  }

  onMod(m: ModMsg): void {
    const index = DIRECTOR_STATES.indexOf(m.state);
    const state = index >= 0 ? index : 1;
    if (state !== this.modTarget.state) {
      this.sectionTime = 0;
      if (state === DROP_STATE) this.sinceDrop = 0;
    }
    this.modTarget.state = state;
    this.modTarget.tension = m.tension;
    this.modTarget.zoom = m.zoom;
    this.modTarget.contrast = m.contrast;
    this.modTarget.saturation = m.saturation;
    this.modTarget.bloom = m.bloom;
    const conf = typeof m.dropConf === 'number' && Number.isFinite(m.dropConf) ? Math.min(1, Math.max(0, m.dropConf)) : 0;
    this.dropAt = typeof m.dropAt === 'number' && Number.isFinite(m.dropAt) && conf > 0 ? m.dropAt : null;
    this.dropConfTarget = this.dropAt === null ? 0 : conf;
    this.world = m.world === 'light' || m.world === 'dark' ? m.world : undefined;
    this.style = typeof m.style === 'string' && m.style !== '' ? m.style : undefined;
    const paletteChanged =
      Array.isArray(m.palette) &&
      m.palette.length >= 4 &&
      this.paletteTo.some((to, i) => to.some((v, k) => Math.abs(v - m.palette[i][k]) > 1e-3));
    if (paletteChanged) {
      copyPalette(this.palette, this.paletteFrom);
      copyPalette(m.palette, this.paletteTo);
      this.paletteStart = this.getNow();
      this.paletteDur = this.grid ? this.grid.period * this.grid.meter : 0.5;
    }
  }

  onCue(m: CueMsg): void {
    const last = this.cues[this.cues.length - 1];
    if (last && m.at < last.at) this.cuesSorted = false;
    // A hidden output window does not render, so nothing drains the queue; a
    // cue that old would apply at once anyway, so the oldest go first.
    if (this.cues.length >= CUE_QUEUE_MAX) this.cues.shift();
    this.cues.push(m);
  }

  /**
   * Subscribe to sting cues. The listener runs inside `frame()` on the frame
   * the sting comes due (late ones are still delivered; compare `at` with the
   * show clock). Returns an unsubscribe function.
   */
  onSting(listener: (event: StingEvent) => void): () => void {
    this.stingListeners.add(listener);
    return () => {
      this.stingListeners.delete(listener);
    };
  }

  /**
   * Replace the scene list. A slider default that differs from the previous
   * list is applied to the slots showing that scene, so the output follows the
   * control window's sliders; untouched sliders keep their live value.
   */
  onScenes(scenes: SceneSpec[]): void {
    const previous = this.sceneMap;
    this.scenes = scenes;
    this.sceneMap = new Map(scenes.map((s) => [s.id, s]));
    this.syncParams(this.slotA, previous);
    if (this.slotB) this.syncParams(this.slotB, previous);
  }

  onSettings(s: VisualSettings): void {
    this.settings = { ...s };
  }

  restore(visual: VisualRestore): void {
    const validCam =
      Array.isArray(visual.cam) &&
      visual.cam.length >= 3 &&
      visual.cam.every((v) => typeof v === 'number' && Number.isFinite(v))
        ? ([visual.cam[0], visual.cam[1], visual.cam[2]] as [number, number, number])
        : camSeed(visual.sceneId, 0);
    this.slotA = this.makeSlot(visual.sceneId, validCam);
    this.slotB = null;
    this.xfadeDur = 0;
    this.blackoutTarget = visual.blackout ? 1 : 0;
    this.blackoutValue = this.blackoutTarget;
    this.strobe = visual.strobe ? { ...visual.strobe } : null;
    // Transient state from the previous show must not leak into the restored one.
    this.cues.length = 0;
    this.cuesSorted = true;
    this.envQueue.length = 0;
    this.envTarget = { kick: 0, snare: 0, mid: 0, air: 0, energy: 0 };
    this.env = { ...this.envTarget };
    this.envImmediatePeak = { kick: 0, snare: 0, air: 0 };
    this.envImmediateDirty = false;
    this.kickPulse = 0;
    this.beatCount.reset();
    this.barCount.reset();
    this.dropAt = null;
    this.dropConfTarget = 0;
    this.dropConf = 0;
    this.countinFor = null;
    this.lastSting = null;
    this.strobeLit = false;
    this.strobeLitAt = Number.NEGATIVE_INFINITY;
    this.world = undefined;
    this.style = undefined;
    this.sectionTime = 0;
    this.lastFrameAt = null;
    this.sinceDrop = NEVER;
    this.fullFlash.amp = 0;
    this.fullFlash.at = Number.NEGATIVE_INFINITY;
    this.borderFlash.amp = 0;
    this.borderFlash.at = Number.NEGATIVE_INFINITY;
    this.clearLiveFx(true);
    if (typeof visual.sinceDrop === 'number' && Number.isFinite(visual.sinceDrop) && visual.sinceDrop >= 0) {
      this.sinceDrop = Math.min(NEVER, visual.sinceDrop);
    }
  }

  /** The visual state the output window restores from a snapshot. */
  get visual(): VisualRestore {
    const active = this.slotB ?? this.slotA;
    return {
      sceneId: active.id,
      blackout: this.blackoutTarget > 0.5,
      strobe: this.strobe ? { ...this.strobe } : null,
      cam: [active.cam[0], active.cam[1], active.cam[2]],
      sinceDrop: this.sinceDrop,
    };
  }

  /** Set slider `index` (position in the scene's `params`) on the live slots. */
  setSceneParam(id: string, index: number, value: number): void {
    const target = this.sceneMap.get(id)?.params[index]?.index ?? index;
    if (target < 0 || target >= 8 || !Number.isFinite(value)) return;
    if (this.slotA.id === id) this.slotA.params[target] = value;
    if (this.slotB?.id === id) this.slotB.params[target] = value;
  }

  /** Set transient guest/controller FX targets; they ease smoothly back to zero on release or timeout. */
  setLiveFx(input: Partial<LiveFxInput>): void {
    const clampSigned = (v: number | undefined, fallback: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : fallback;
    const clampUnit = (v: number | undefined, fallback: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
    const t = this.liveFxTarget;
    t.panX = clampSigned(input.panX, t.panX);
    t.panY = clampSigned(input.panY, t.panY);
    t.zoom = clampUnit(input.zoom, t.zoom);
    t.hueShift = clampSigned(input.hueShift, t.hueShift);
    t.kaleido = clampUnit(input.kaleido, t.kaleido);
    if (input.kaleidoSides === 4 || input.kaleidoSides === 6 || input.kaleidoSides === 8) {
      t.kaleidoSides = input.kaleidoSides;
    }
    t.chroma = clampUnit(input.chroma, t.chroma);
    t.glitch = clampUnit(input.glitch, t.glitch);
    t.bloomBoost = clampUnit(input.bloomBoost, t.bloomBoost);
    t.gameDim = clampUnit(input.gameDim, t.gameDim);
    this.liveFxUpdatedAt = this.getNow();
  }

  /** Trigger a short decaying impact burst (from controller buttons or game events). */
  triggerLiveBurst(amp = 0.7): void {
    if (!Number.isFinite(amp) || amp <= 0) return;
    this.liveFx.burst = Math.min(1, Math.max(this.liveFx.burst, Math.min(1, amp)));
  }

  /** Immediately release all continuous guest FX targets back toward neutral. */
  clearLiveFx(immediate = false): void {
    const t = this.liveFxTarget;
    t.panX = 0;
    t.panY = 0;
    t.zoom = 0;
    t.hueShift = 0;
    t.kaleido = 0;
    t.chroma = 0;
    t.glitch = 0;
    t.bloomBoost = 0;
    t.gameDim = 0;
    if (immediate) {
      const fx = this.liveFx;
      fx.panX = 0;
      fx.panY = 0;
      fx.zoom = 0;
      fx.hueShift = 0;
      fx.kaleido = 0;
      fx.chroma = 0;
      fx.glitch = 0;
      fx.bloomBoost = 0;
      fx.gameDim = 0;
      fx.burst = 0;
      fx.active = false;
    }
  }

  frame(): FrameState {
    const now = this.getNow();
    // `dt` drives animation and is capped so a stalled tab does not lurch;
    // `elapsed` is the true time for clocks that must stay in step.
    const elapsed = this.lastFrameAt === null ? 0 : Math.max(0, now - this.lastFrameAt);
    const dt = Math.min(0.25, elapsed);
    this.lastFrameAt = now;
    this.frameCount++;
    this.applyCues(now);
    this.applyEnvelopes(now);

    const env = this.env;
    env.kick = ease(env.kick, this.envTarget.kick, dt, ENV_EASE);
    env.snare = ease(env.snare, this.envTarget.snare, dt, ENV_EASE);
    env.mid = ease(env.mid, this.envTarget.mid, dt, ENV_EASE);
    env.air = ease(env.air, this.envTarget.air, dt, ENV_EASE);
    env.energy = ease(env.energy, this.envTarget.energy, dt, ENERGY_EASE);
    this.kickPulse = Math.max(env.kick, this.kickPulse * Math.exp(-dt / KICK_PULSE_RELEASE));

    const mod = this.mod;
    mod.tension = ease(mod.tension, this.modTarget.tension, dt, MOD_EASE);
    mod.zoom = ease(mod.zoom, this.modTarget.zoom, dt, MOD_EASE);
    mod.contrast = ease(mod.contrast, this.modTarget.contrast, dt, MOD_EASE);
    mod.saturation = ease(mod.saturation, this.modTarget.saturation, dt, MOD_EASE);
    mod.bloom = ease(mod.bloom, this.modTarget.bloom, dt, MOD_EASE);
    mod.state = this.modTarget.state;
    this.sectionTime += elapsed;
    this.sinceDrop = Math.min(NEVER, this.sinceDrop + elapsed);

    const grid = this.grid;
    const t = now - this.settings.visualOffsetMs / 1000;
    let beatPhase = 0;
    let barPhase = 0;
    let period = 0.5;
    let meter = 4;
    let rawBeat = 0;
    let rawBar = 0;
    if (grid) {
      period = grid.period > 0 ? grid.period : 0.5;
      meter = grid.meter > 0 ? grid.meter : 4;
      const beats = (t - grid.beatWall) / period;
      const bars = (t - grid.barAnchorWall) / (period * meter);
      beatPhase = frac(beats);
      barPhase = frac(bars);
      rawBeat = grid.beatIndex + beats;
      rawBar = grid.barIndex + bars;
      this.beatCount.update(rawBeat, elapsed / period, elapsed);
      this.barCount.update(rawBar, elapsed / (period * meter), elapsed);
    }
    const beat = grid ? Math.exp(-((beatPhase * period) / BEAT_DECAY)) : 0;
    const downbeat = grid ? Math.exp(-((barPhase * period * meter) / DOWNBEAT_DECAY)) : 0;

    let phrasePhase = frac(this.barCount.value / 8);
    if (grid && grid.phraseLen !== undefined && grid.phraseLen > 0 && Number.isFinite(grid.phraseBar)) {
      const bars = (t - grid.barAnchorWall) / (period * meter);
      phrasePhase = frac(((grid.phraseBar ?? 0) + bars) / grid.phraseLen);
    }

    let dropIn = NO_DROP_BEATS;
    let conf = this.dropConfTarget;
    if (this.dropAt !== null) {
      const ahead = (this.dropAt - t) / period;
      if (ahead >= 0) dropIn = Math.min(NO_DROP_BEATS, ahead);
      else conf = 0;
    }
    // Rises smoothly, but lets go at once when the drop passes or the forecast is withdrawn.
    this.dropConf = conf < this.dropConf ? conf : ease(this.dropConf, conf, dt, MOD_EASE);
    const near = Math.min(1, Math.max(0, 1 - dropIn / (ANTICIPATION_BARS * meter)));
    const anticipation = this.dropConf * near * near;
    if (grid) this.countIn(dropIn, now - t, period, meter);

    const strobeHz = this.updateStrobe(now, period, beatPhase, Math.floor(rawBeat));

    const full = flashValue(this.fullFlash, now);
    const border = this.settings.calibrationFlash ? flashValue(this.borderFlash, now) : 0;
    const flashBorder = full <= 0.001 && border > 0;

    const ramp = dt / BLACKOUT_RAMP;
    this.blackoutValue += Math.min(ramp, Math.max(-ramp, this.blackoutTarget - this.blackoutValue));

    this.advanceSlot(this.slotA, dt);
    if (this.slotB) {
      this.advanceSlot(this.slotB, dt);
      const kn = this.xfadeDur > 0 ? (now - this.xfadeStart) / this.xfadeDur : 1;
      if (kn >= 1) this.finishTransition();
    }

    const mix =
      this.slotB !== null && this.xfadeDur > 0
        ? Math.min(1, Math.max(0, (now - this.xfadeStart) / this.xfadeDur))
        : 1;

    const paletteT =
      this.paletteDur > 0 ? Math.min(1, Math.max(0, (now - this.paletteStart) / this.paletteDur)) : 1;
    for (let i = 0; i < 4; i++) {
      const a = this.paletteFrom[i];
      const b = this.paletteTo[i];
      const c = this.palette[i];
      c[0] = a[0] + (b[0] - a[0]) * paletteT;
      c[1] = a[1] + (b[1] - a[1]) * paletteT;
      c[2] = a[2] + (b[2] - a[2]) * paletteT;
    }

    const o = this.out;
    o.now = now;
    o.dt = dt;
    o.frame = this.frameCount;
    o.slotA = this.slotA;
    o.slotB = this.slotB;
    o.mix = mix;
    o.fx = this.slotB ? this.xfadeFx : '';
    o.beatPhase = beatPhase;
    o.barPhase = barPhase;
    o.beat = beat;
    o.downbeat = downbeat;
    o.kick = env.kick;
    o.snare = env.snare;
    o.mid = env.mid;
    o.air = env.air;
    o.energy = env.energy;
    o.tension = mod.tension;
    o.state = mod.state;
    o.bpm = grid ? grid.bpm : 0;
    o.bar = Math.floor(rawBar);
    o.palette = this.palette;
    o.cam = this.slotA.cam;
    o.flash = flashBorder ? border : full;
    o.flashBorder = flashBorder;
    o.blackout = Math.min(1, Math.max(0, this.blackoutValue));
    o.strobe = this.strobeLit || strobeHz === 0 ? 1 : 0;
    o.zoom = mod.zoom;
    o.contrast = mod.contrast;
    o.saturation = mod.saturation;
    const bloomA = this.sceneMap.get(this.slotA.id)?.bloom ?? 1;
    const bloomB = this.slotB ? (this.sceneMap.get(this.slotB.id)?.bloom ?? 1) : bloomA;
    o.bloom = mod.bloom * (bloomA + (bloomB - bloomA) * mix);
    const expA = this.sceneMap.get(this.slotA.id)?.exposure ?? 1;
    const expB = this.slotB ? (this.sceneMap.get(this.slotB.id)?.exposure ?? 1) : expA;
    o.exposure = expA + (expB - expA) * mix;
    o.beatTime = this.beatCount.value;
    o.barTime = this.barCount.value;
    o.phrasePhase = phrasePhase;
    o.sinceDrop = this.sinceDrop;
    o.section = this.sectionTime;
    o.kickPulse = this.kickPulse;
    o.period = period;
    o.xfadeBeats = this.slotB && period > 0 ? this.xfadeDur / period : 0;
    o.meter = meter;
    o.strobeHz = strobeHz;
    o.lastSting = this.lastSting;
    o.dropIn = dropIn;
    o.dropConf = this.dropConf;
    o.anticipation = anticipation;
    const white = this.world === 'dark' ? Math.pow(anticipation, 1.5) : 0;
    this.whiteout = ease(this.whiteout, white, dt, white > this.whiteout ? WHITEOUT_RISE : WHITEOUT_FALL);
    o.whiteout = this.whiteout < 1e-4 ? 0 : this.whiteout;
    o.style = this.style ?? '';
    o.world = this.world;
    o.flashSafety = this.settings.flashSafety !== false;
    this.updateLiveFx(now, dt);
    o.liveFx = this.liveFx;
    return o;
  }

  private updateLiveFx(now: number, dt: number): void {
    if (now - this.liveFxUpdatedAt > LIVE_FX_TIMEOUT) {
      this.clearLiveFx(false);
    }
    const t = this.liveFxTarget;
    const fx = this.liveFx;
    const step = (cur: number, target: number) => {
      const tau = Math.abs(target) > Math.abs(cur) ? LIVE_FX_ATTACK : LIVE_FX_RELEASE;
      const next = ease(cur, target, dt, tau);
      return Math.abs(next) < LIVE_FX_EPS && Math.abs(target) < LIVE_FX_EPS ? 0 : next;
    };
    fx.panX = step(fx.panX, t.panX);
    fx.panY = step(fx.panY, t.panY);
    fx.zoom = step(fx.zoom, t.zoom);
    fx.hueShift = step(fx.hueShift, t.hueShift);
    fx.kaleido = step(fx.kaleido, t.kaleido);
    fx.kaleidoSides = t.kaleidoSides;
    fx.chroma = step(fx.chroma, t.chroma);
    fx.glitch = step(fx.glitch, t.glitch);
    fx.bloomBoost = step(fx.bloomBoost, t.bloomBoost);
    fx.gameDim = step(fx.gameDim, t.gameDim);
    fx.burst = dt > 0 ? fx.burst * Math.exp(-dt / LIVE_FX_BURST_DECAY) : fx.burst;
    if (fx.burst < LIVE_FX_EPS) fx.burst = 0;
    fx.active =
      fx.panX !== 0 ||
      fx.panY !== 0 ||
      fx.zoom !== 0 ||
      fx.hueShift !== 0 ||
      fx.kaleido !== 0 ||
      fx.chroma !== 0 ||
      fx.glitch !== 0 ||
      fx.bloomBoost !== 0 ||
      fx.gameDim !== 0 ||
      fx.burst !== 0;
  }

  /**
   * Beat-locked strobe at the largest power-of-two subdivision of the beat
   * (down to one flash every eight beats) whose rate stays at or below maxHz,
   * so the pattern is continuous across beat wraps. Returns that rate, 0 when
   * no strobe runs.
   */
  private updateStrobe(now: number, period: number, beatPhase: number, beatIndex: number): number {
    const s = this.strobe;
    if (!s || !s.on || !this.grid || !(s.maxHz > 0)) {
      this.strobeLit = false;
      return 0;
    }
    const raw = Number.isFinite(s.subdivision) ? s.subdivision : 1;
    let cycles = Math.max(0.125, Math.min(8, raw));
    while (cycles > 0.125 && cycles / period > s.maxHz) cycles /= 2;
    const hz = cycles / period;
    if (hz > s.maxHz) {
      this.strobeLit = false;
      return 0;
    }
    let lit: boolean;
    if (cycles >= 1) {
      lit = frac(beatPhase * cycles) < 0.5;
    } else {
      const every = Math.round(1 / cycles);
      lit = ((beatIndex % every) + every) % every === 0 && beatPhase < 0.5;
    }
    if (lit && !this.strobeLit) {
      // A tempo or grid correction must not squeeze two flashes together.
      if (now - this.strobeLitAt < 0.9 / s.maxHz) return hz;
      this.strobeLitAt = now;
    }
    this.strobeLit = lit;
    return hz;
  }

  private advanceSlot(slot: SlotState, dt: number): void {
    if (this.fresh.delete(slot.serial)) return;
    slot.time += dt;
    slot.flow += dt * this.env.energy;
    slot.rise += dt * this.mod.tension;
  }

  private setEnvTarget(m: EnvMsg): void {
    this.envTarget.kick = m.kick;
    this.envTarget.snare = m.snare;
    this.envTarget.mid = m.mid;
    this.envTarget.air = m.air;
    this.envTarget.energy = m.energy;
  }

  private applyEnvelopes(now: number): void {
    if (this.envImmediateDirty) {
      if (this.envImmediatePeak.kick > this.envTarget.kick) this.envTarget.kick = this.envImmediatePeak.kick;
      if (this.envImmediatePeak.snare > this.envTarget.snare) this.envTarget.snare = this.envImmediatePeak.snare;
      if (this.envImmediatePeak.air > this.envTarget.air) this.envTarget.air = this.envImmediatePeak.air;
      this.envImmediatePeak.kick = 0;
      this.envImmediatePeak.snare = 0;
      this.envImmediatePeak.air = 0;
      this.envImmediateDirty = false;
    }
    const queue = this.envQueue;
    if (queue.length === 0) return;
    const horizon = now - this.settings.visualOffsetMs / 1000;
    let due = 0;
    while (due < queue.length && queue[due].wallTime <= horizon) due++;
    if (due === 0) return;
    this.setEnvTarget(queue[due - 1]);
    // Transients peak between frames (env runs at ~172 Hz, seven samples a 24 fps frame): keep the peak.
    for (let i = 0; i < due - 1; i++) {
      const m = queue[i];
      if (m.kick > this.envTarget.kick) this.envTarget.kick = m.kick;
      if (m.snare > this.envTarget.snare) this.envTarget.snare = m.snare;
      if (m.air > this.envTarget.air) this.envTarget.air = m.air;
    }
    queue.splice(0, due);
  }

  private applyCues(now: number): void {
    if (this.cues.length === 0) return;
    if (!this.cuesSorted) {
      this.cues.sort((a, b) => a.at - b.at);
      this.cuesSorted = true;
    }
    let due = 0;
    while (due < this.cues.length && this.cues[due].at <= now) due++;
    if (due === 0) return;
    const ready = this.cues.splice(0, due);
    for (const msg of ready) this.applyCue(msg.cue, msg.at, now);
  }

  private applyCue(cue: Cue, at: number, now: number): void {
    switch (cue.kind) {
      case 'cut':
        if (cue.transition === 'hard' && cue.fx) {
          // A dressed hard cut (a crossing): still on its beat, the effect plays over the beat after it.
          if (this.slotB) this.finishTransition();
          const period = this.grid && this.grid.period > 0 ? this.grid.period : 0.5;
          this.startScene(cue.sceneId, 'xfade', HARD_FX_BEATS * period * 1000, at, now, cue.fx);
        } else {
          this.startScene(cue.sceneId, cue.transition, cue.xfadeMs, at, now, cue.fx);
        }
        break;
      case 'flash': {
        // A late flash starts with its decay already advanced; it is dropped
        // only once nothing would be left of it, or a brighter one is showing.
        const flash = cue.border === true ? this.borderFlash : this.fullFlash;
        const value = cue.amp * Math.exp(-Math.max(0, now - at) / FLASH_DECAY);
        if (value < FLASH_FLOOR || value < flashValue(flash, now)) break;
        flash.amp = cue.amp;
        flash.at = at;
        break;
      }
      case 'strobe':
        this.strobe = { on: cue.on, subdivision: cue.subdivision, maxHz: cue.maxHz };
        break;
      case 'blackout':
        this.blackoutTarget = cue.on ? 1 : 0;
        break;
      case 'sting': {
        this.emitSting({ trigger: cue.trigger, at, period: cue.period, meter: cue.meter, world: cue.world, style: cue.style });
        break;
      }
    }
  }

  /**
   * Raise `countin` once per forecast drop, `COUNTIN_BARS` ahead of it, when
   * the forecast is confident enough. A forecast that moves by most of a beat
   * or more counts as a new drop. A late start carries its age in `at`.
   */
  private countIn(dropIn: number, offset: number, period: number, meter: number): void {
    const dropAt = this.dropAt;
    if (dropAt === null || this.dropConf < COUNTIN_CONF) return;
    const span = COUNTIN_BARS * meter;
    if (dropIn > span || dropIn < 1) return;
    if (this.countinFor !== null && Math.abs(dropAt - this.countinFor) < 0.75 * period) return;
    this.countinFor = dropAt;
    this.emitSting({ trigger: 'countin', at: dropAt + offset - span * period, period, meter, world: this.world, style: this.style });
  }

  private emitSting(event: StingEvent): void {
    if (event.world === undefined) delete event.world;
    if (typeof event.style !== 'string' || event.style === '') delete event.style;
    this.lastSting = event;
    for (const listener of this.stingListeners) listener(event);
  }

  private finishTransition(): void {
    if (this.slotB) this.slotA = this.slotB;
    this.slotB = null;
    this.xfadeDur = 0;
  }

  private startScene(id: string, transition: 'hard' | 'xfade', xfadeMs: number, at: number, now: number, fx = ''): void {
    const slot = this.makeSlot(id, camSeed(id, at));
    slot.time = Math.min(0.25, Math.max(0, now - at));
    this.fresh.clear();
    this.fresh.add(slot.serial);
    if (transition === 'hard' || xfadeMs <= 0 || this.slotB) {
      this.slotA = slot;
      this.slotB = null;
      this.xfadeDur = 0;
    } else {
      this.slotB = slot;
      this.xfadeStart = at;
      this.xfadeDur = xfadeMs / 1000;
      this.xfadeFx = typeof fx === 'string' ? fx : '';
    }
  }

  private makeSlot(id: string, cam: [number, number, number] = camSeed(id, 0)): SlotState {
    const params = this.defaultParams(this.sceneMap.get(id));
    return {
      id,
      time: 0,
      params,
      rateParams: params.slice(),
      flow: 0,
      rise: 0,
      cam,
      serial: ++this.serial,
    };
  }

  private defaultParams(spec: SceneSpec | undefined): number[] {
    const out = new Array<number>(8).fill(0.5);
    if (spec) {
      spec.params.forEach((p, i) => {
        const target = p.index ?? i;
        if (target >= 0 && target < 8 && Number.isFinite(p.default)) out[target] = p.default;
      });
    }
    return out;
  }

  private syncParams(slot: SlotState, previous: Map<string, SceneSpec>): void {
    const spec = this.sceneMap.get(slot.id);
    if (!spec) return;
    const next = this.defaultParams(spec);
    const before = previous.get(slot.id);
    if (!before) {
      // First sight of the spec: the slot was built from defaults, so both copies move.
      slot.params = next;
      slot.rateParams = next.slice();
      return;
    }
    const old = this.defaultParams(before);
    for (let i = 0; i < 8; i++) if (next[i] !== old[i]) slot.params[i] = next[i];
  }
}

/** Deterministic 3-channel [0, 1) seed from scene id and cut time so preview and output match. */
function camSeed(id: string, at: number): [number, number, number] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  const ms = Number.isFinite(at) ? Math.round(at * 1000) : 0;
  h = Math.imul(h ^ (ms | 0), 16777619);
  h = Math.imul(h ^ Math.floor(ms / 4294967296), 16777619);
  const next = (): number => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return [next(), next(), next()];
}

/** State name for a numeric uState, for HUD/debug use. */
export function stateName(state: number): DirectorState {
  return DIRECTOR_STATES[state] ?? 'GROOVE';
}

export interface ShowroomPlayback {
  /** Signed playback rate: positive = forward, negative = reverse via GPU frame ring. */
  rate: number;
  /** Target direction before ring-buffer bounds clamping. */
  reverse: boolean;
}

/**
 * Beat-reactive fast-to-slow / slow-to-fast speed ramps and musical reverse play:
 * - Oscillates smoothly (`fast -> slow -> fast -> slow`) locked to `beatTime`
 *   (fast on even beats / downbeats / drops, ultra-slow-mo on odd beats /
 *   pockets / breakdowns).
 * - Surges to `burstRate` (`1.8x..2.2x`) for ~200 ms on bass drops and sharp
 *   kick/snare transients.
 * - Reverses musically (`rate < 0`) based on `reverseAmt` (`0` = forward only,
 *   `0.55` = phrase turnarounds / backbeat pulls / cooldowns, `1.0` = reverse-dominant).
 */
export function showroomPlayback(
  f: Pick<FrameState, 'sinceDrop' | 'kickPulse' | 'energy' | 'tension'> &
    Partial<Pick<FrameState, 'snare' | 'state' | 'beatPhase' | 'barPhase' | 'bar' | 'beatTime'>>,
  rampAmt = 0.75,
  reverseAmt = 0,
  slowRate = 0.4,
  burstRate = 1.8,
): ShowroomPlayback {
  const energy = Math.max(0, Math.min(1, f.energy));
  const tension = Math.max(0, Math.min(1, f.tension));
  const snare = Math.max(0, f.snare ?? 0);
  const rampScale = Math.max(0, Math.min(1, rampAmt));

  const dropSurge =
    f.sinceDrop >= 0 && f.sinceDrop < 4
      ? f.sinceDrop < 0.2
        ? 1
        : Math.exp(-(f.sinceDrop - 0.2) * 10)
      : 0;

  // Smooth fast -> slow -> fast -> slow wave over each 2-beat half-bar when beatTime is present.
  let speedWave = 0;
  if (f.beatTime !== undefined) {
    const raw = 0.5 + 0.5 * Math.cos(f.beatTime * Math.PI);
    const smooth = raw * raw * (3 - 2 * raw);
    // Sharper peak & wider ultra-slow trough so fast bursts pop harder against deep slow-mo.
    speedWave = Math.pow(smooth, 2.2);
  } else if (f.beatPhase !== undefined) {
    speedWave = Math.exp(-f.beatPhase * 5.5);
  }
  const beatHit = speedWave * (0.55 + 0.45 * energy);
  const kickRamp = Math.pow(Math.max(0, f.kickPulse), 2.2) * (0.35 + 0.65 * energy);
  const snareRamp = Math.pow(snare, 2.0) * 0.45 * energy;
  const waveBoost = Math.min(1, Math.max(kickRamp, snareRamp, beatHit));
  const boost = Math.min(1, Math.max(dropSurge, waveBoost * (0.35 + 0.65 * rampScale)));

  const hasBeatClock = f.beatTime !== undefined;
  const calmSlow =
    (f.state === 0 || f.state === 4) && energy < 0.35
      ? hasBeatClock
        ? Math.max(0.08, slowRate * 0.25)
        : Math.max(0.25, slowRate * (0.625 + 0.375 * (energy / 0.35)))
      : hasBeatClock
        ? Math.max(0.08, slowRate * (1 - 0.8 * rampScale))
        : slowRate;
  const base = hasBeatClock
    ? calmSlow + 0.08 * tension
    : calmSlow + 0.25 * tension + (f.state !== undefined ? 0.2 * energy : 0);
  const beatBurst = hasBeatClock ? Math.max(burstRate, 2.8 + 0.8 * rampScale) : burstRate;
  const peakBoost = f.state === 3 || f.state === 5 ? beatBurst + (hasBeatClock ? 0.5 : 0.25) * energy : beatBurst;
  const mag = Math.min(4.2, Math.max(0.08, base + (peakBoost - base) * boost));

  // Musical reverse triggers: never reverse on the drop impact itself.
  const onDrop = f.sinceDrop >= 0 && f.sinceDrop < 0.35;
  let reverse = false;
  if (!onDrop && reverseAmt > 0.05) {
    if (reverseAmt >= 0.85) {
      reverse = true;
    } else {
      const bar = f.bar ?? 0;
      const barPhase = f.barPhase ?? 0;
      const beatPhase = f.beatPhase ?? 0;
      const inCooldown = f.state === 4 && reverseAmt >= 0.25;
      const phraseTurn = (bar & 3) === 3 && barPhase >= 0.5 && reverseAmt >= 0.35;
      const backbeatScratch = (bar & 1) === 1 && barPhase >= 0.5 && reverseAmt >= 0.5;
      const offbeatPull = beatPhase >= 0.52 && reverseAmt >= 0.68;
      const snarePull = snare > 0.6 && reverseAmt >= 0.45;
      reverse = inCooldown || phraseTurn || backbeatScratch || offbeatPull || snarePull;
    }
  }
  return { rate: reverse ? -mag : mag, reverse };
}

export function showroomPlaybackRate(
  f: Pick<FrameState, 'sinceDrop' | 'kickPulse' | 'energy' | 'tension'> &
    Partial<Pick<FrameState, 'snare' | 'state'>>,
  slowRate = 0.4,
  burstRate = 1.8,
): number {
  return showroomPlayback(f, 1, 0, slowRate, burstRate).rate;
}

export interface ShowroomPlayheadState {
  /** Current position in the video (seconds, wrapped 0..duration). */
  time: number;
  /** Current signed playback speed (e.g. -14 .. +14). */
  rate: number;
  /** Active target time (seconds) during a whip/sweep move, or null while cruising. */
  targetTime: number | null;
  /** Signed direction of the current move (+1 forward, -1 reverse). */
  moveDir: 1 | -1;
  /** Initialized bar anchor so the 4-bar choreography opens cleanly from stage 0. */
  lastMoveBar: number;
  /** Timestamp of the last drop trigger to debounce consecutive resets. */
  lastTriggerAt: number;
  /** Current choreography stage: 0 = full sweep, 1 = reverse to half, 2 = slow-mo hold, 3 = fast to start. */
  landmark: number;
  /** Bar index anchored to stage 0 (updated on drop). */
  phraseBarOffset?: number;
  /** Start phase (bars) of the active velocity whip stage. */
  stageStartPhase?: number;
  /** End phase (bars) where the active velocity whip lands on the beat. */
  stageEndPhase?: number;
  /** True while the immediate post-drop hyper-whip is active on bar 0. */
  dropWhip?: boolean;
  /** Continuous integrated orbital phase (radians) for C-infinity smooth snout sweeps. */
  orbitPhase?: number;
  /** Smoothed speed-ramp sharpness exponent `k` for continuous snout velocity curves. */
  smoothK?: number;
}

export function createShowroomPlayhead(initialTime = 0): ShowroomPlayheadState {
  return {
    time: initialTime,
    rate: 0.4,
    targetTime: null,
    moveDir: 1,
    lastMoveBar: -1,
    lastTriggerAt: -10,
    landmark: -1,
    phraseBarOffset: 0,
    stageStartPhase: 0,
    stageEndPhase: 0.72,
    dropWhip: false,
    orbitPhase: 0,
    smoothK: 2.8,
  };
}

function directedDistance(from: number, to: number, duration: number, dir: 1 | -1): number {
  const f = ((from % duration) + duration) % duration;
  const t = ((to % duration) + duration) % duration;
  return dir > 0 ? (t - f + duration) % duration : (f - t + duration) % duration;
}

function bounceDistance(from: number, to: number, duration: number): { dist: number; dir: 1 | -1 } {
  const f = Math.max(0, Math.min(duration, from));
  const t = Math.max(0, Math.min(duration, to));
  return t >= f ? { dist: t - f, dir: 1 } : { dist: f - t, dir: -1 };
}

/**
 * Beat-locked viral Velocity Zoom / Speed-Ramp Orbit choreographer:
 * Models the real CapCut / AE Speed Graph curve—sharp Bezier velocity spikes
 * accelerating across the pickup (beats 3.8..4.0) and slamming dead-sharp into
 * a near-frozen slow-mo valley (`0.06x..0.14x`) right ON Beat 1 of each bar,
 * supporting both seamless 360° loops ('wrap') and 180° boomerang arcs ('bounce'):
 *   - AMBIENT/COOLDOWN (low energy): serene slow-mo orbital glide (0.16x..0.34x)
 *   - GROOVE/PEAK: 8-stage 4-bar pickup-whip -> beat-1-landing cycle:
 *       Bar 0: Hero Front beat-1 hang (0.00..0.70) -> pickup whip to Rear (0.70..1.00)
 *       Bar 1: Backlit Rear beat-1 hang (1.00..1.70) -> boomerang snap to Front (1.70..2.00)
 *       Bar 2: Hero Front beat-1 hang (2.00..2.70) -> pickup whip to 90° Profile (2.70..3.00)
 *       Bar 3: 90° Profile beat-1 hang (3.00..3.68) -> turnaround whip to Front (3.68..4.00)
 *   - BUILDUP: tighter accelerating half-bar pickup whips landing on every beat 1 & 3
 *   - DROP: immediate hyper-velocity full-arc whip on bar 0 landing sharp into slow-mo
 */
export function stepShowroomPlayhead(
  state: ShowroomPlayheadState,
  dt: number,
  duration: number,
  f: Pick<FrameState, 'now' | 'sinceDrop' | 'kickPulse' | 'energy' | 'tension'> &
    Partial<Pick<FrameState, 'snare' | 'state' | 'beatPhase' | 'barPhase' | 'bar' | 'beatTime' | 'period' | 'meter'>>,
  rampAmt = 0.8,
  reverseAmt = 0.55,
  loopMode: 'wrap' | 'bounce' | 'snout' = 'wrap',
): ShowroomPlayheadState {
  if (!(duration > 0.5)) return state;
  const startTarget = 0.02 * duration;
  const halfTarget = 0.5 * duration;
  const endTarget = 0.97 * duration;
  const ramp = Math.max(0, Math.min(1, rampAmt));
  const rev = Math.max(0, Math.min(1, reverseAmt));
  const energy = Math.max(0, Math.min(1, f.energy));
  const tension = Math.max(0, Math.min(1, f.tension));
  const snare = Math.max(0, Math.min(1, f.snare ?? 0));
  const bar = f.bar ?? 0;
  const barPhase = Math.max(0, Math.min(0.999, f.barPhase ?? 0));
  const barSec = Math.max(0.8, Math.min(4.0, (f.period ?? 0.5) * (f.meter ?? 4)));
  const sinceTrigger = f.now - state.lastTriggerAt;
  const isSnout = loopMode === 'snout';
  const bounce = loopMode === 'bounce' || isSnout;

  if (state.lastMoveBar < 0) {
    state.lastMoveBar = bar;
    state.phraseBarOffset = bar;
  }

  // On a bass drop, immediately re-anchor and launch a hyper-velocity drop whip.
  const onDropHit = f.sinceDrop >= 0 && f.sinceDrop < 0.16;
  if (onDropHit && sinceTrigger > 1.8 && ramp > 0.15) {
    state.phraseBarOffset = bar;
    state.lastTriggerAt = f.now;
    state.landmark = -1;
    state.dropWhip = true;
  }

  const offset = state.phraseBarOffset ?? 0;
  const relBar = (((bar - offset) % 4) + 4) % 4;
  const phrasePos = relBar + barPhase;
  if (phrasePos >= 0.45) state.dropWhip = false;
  const isCalm = (f.state === 0 || f.state === 4) && energy < 0.35;
  const isBuildup = f.state === 2;

  // Continuous C-infinity smooth pendulum for viral Side <-> 0.5x Snout <-> Side clips:
  // Zero abrupt stage switches, zero sudden sign flips, zero frame skipping.
  // One smooth cycle (Snout -> Side #2 -> Snout -> Side #1 -> Snout) spans 4 bars (or 2 bars at peak/buildup),
  // lingering in silky slow-mo right across the 0.5x snout on Beat 1 and accelerating smoothly through the sides.
  if (isSnout) {
    const stepDt = Math.min(0.1, Math.max(0, dt));
    const targetK = isCalm
      ? 1.35 + 0.5 * ramp
      : isBuildup
        ? 2.2 + 1.5 * ramp * (0.5 + 0.5 * tension)
        : 1.2 + 2.3 * ramp * (0.65 + 0.35 * energy);
    const kPrev = state.smoothK ?? targetK;
    const k = stepDt > 0 ? kPrev + (targetK - kPrev) * (1 - Math.exp(-stepDt / 0.45)) : targetK;
    state.smoothK = k;

    // 4-bar full pendulum (2 bars per side sweep): smooth phase advance synced to musical tempo.
    const speedMul = isCalm ? 0.65 : isBuildup ? 1.15 + 0.35 * tension : f.state === 3 || f.state === 5 ? 1.15 : 1.0;
    const omega = (Math.PI / (2 * barSec)) * speedMul;
    let theta = (state.orbitPhase ?? 0) + omega * stepDt;

    // Gentle beat-grid phase pull (never jumps) so sin(theta) = 0 aligns softly onto Beat 1 of every 2nd bar.
    if (!isCalm && stepDt > 0) {
      const musicalTheta = phrasePos * (Math.PI * 0.5);
      const diff = Math.atan2(Math.sin(musicalTheta - theta), Math.cos(musicalTheta - theta));
      theta += diff * (1 - Math.exp(-stepDt / 0.85)) * 0.35;
    }
    state.orbitPhase = theta;

    const s = Math.sin(theta);
    const c = Math.cos(theta);
    const absS = Math.abs(s);
    const sgn = s < 0 ? -1 : 1;
    // Small linear floor (0.06) keeps the snout drifting smoothly at ~0.22x instead of freezing dead-still.
    const linFloor = 0.06;
    const amp = 0.47;
    const shaped = linFloor * s + (1 - linFloor) * sgn * Math.pow(absS, k);
    const nextTime = Math.max(0, Math.min(duration, (0.5 + amp * shaped) * duration));
    const analyticRate = amp * duration * omega * c * (linFloor + (1 - linFloor) * k * Math.pow(Math.max(absS, 1e-6), k - 1));

    state.rate = stepDt > 0 ? state.rate + (analyticRate - state.rate) * (1 - Math.exp(-stepDt / 0.06)) : analyticRate;
    state.time = nextTime;
    state.moveDir = state.rate >= 0 ? 1 : -1;
    state.targetTime = null;
    state.landmark = Math.floor((((theta / Math.PI) % 2) + 2) % 2);
    return state;
  }

  /** Bell-shaped Bezier velocity spike: fast concave surge peaking mid-whip, diving into slow-mo on the beat. */
  const bezierWhipRate = (
    dist: number,
    dir: 1 | -1,
    startPhase: number,
    endPhase: number,
    boostMul: number,
    softApex = false,
  ): number => {
    const span = Math.max(0.1, endPhase - startPhase);
    const u = Math.max(0, Math.min(1, (phrasePos - startPhase) / span));
    const remBars = Math.max(0.035, endPhase - phrasePos);
    const remSec = remBars * barSec;
    const bell = Math.pow(Math.sin(Math.max(0.03, Math.min(0.97, u)) * Math.PI), 1.35);
    const curveGain = 0.62 + 1.38 * bell;
    const maxSpeed = Math.max(20.0, duration * 2.6) * (0.45 + 0.55 * ramp) * boostMul;
    const paceSpeed = (dist / remSec) * curveGain * (1.16 + 0.22 * energy) * boostMul;
    const targetSpeed = Math.min(maxSpeed, Math.max(3.0 + 2.8 * ramp, paceSpeed));
    const brakeDist = softApex ? Math.max(0.18, targetSpeed * 0.05) : Math.max(0.3, targetSpeed * 0.1);
    const brake = Math.min(1, dist / brakeDist);
    const eased = brake * brake * (3 - 2 * brake);
    const floorSpeed = softApex ? 0.45 : 0.07;
    return dir * (floorSpeed + (targetSpeed - floorSpeed) * eased);
  };

  let desiredRate: number;
  if (isCalm || ramp <= 0.15) {
    state.targetTime = null;
    state.landmark = -1;
    state.dropWhip = false;
    if (isCalm) {
      const glideSpeed = 0.16 + 0.18 * energy + 0.08 * Math.pow(Math.max(0, f.kickPulse), 2.0);
      if (bounce) {
        if (state.time >= endTarget) state.moveDir = -1;
        else if (state.time <= startTarget) state.moveDir = 1;
        desiredRate = state.moveDir * glideSpeed;
      } else {
        desiredRate = glideSpeed;
      }
    } else {
      desiredRate = showroomPlayback(f, ramp, rev).rate;
      if (bounce) {
        if (state.time >= endTarget && desiredRate > 0) state.moveDir = -1;
        else if (state.time <= startTarget && desiredRate < 0) state.moveDir = 1;
        desiredRate = Math.abs(desiredRate) * state.moveDir;
      }
    }
  } else if (isBuildup) {
    // Rising anticipation: half-bar pickup whips landing on beats 1 and 3 as tension climbs.
    const halfIdx = Math.floor(phrasePos * 2);
    const halfFrac = phrasePos * 2 - halfIdx;
    const inPickup = halfFrac >= 0.58;
    const buildStage = (halfIdx % 4) * 2 + (inPickup ? 1 : 0);
    if (buildStage !== state.landmark) {
      state.landmark = buildStage;
      if (inPickup) {
        const target = halfIdx % 2 === 0 ? endTarget : startTarget;
        state.targetTime = target;
        state.moveDir = bounce
          ? bounceDistance(state.time, target, duration).dir
          : halfIdx % 2 === 0 || rev <= 0.15
            ? 1
            : -1;
        state.stageStartPhase = (halfIdx + 0.58) * 0.5;
        state.stageEndPhase = (halfIdx + 0.99) * 0.5;
      } else {
        state.targetTime = null;
      }
    }
    if (state.targetTime !== null) {
      const { dist, dir } = bounce
        ? bounceDistance(state.time, state.targetTime, duration)
        : { dist: directedDistance(state.time, state.targetTime, duration, state.moveDir), dir: state.moveDir };
      if (dist <= 0.06) {
        state.targetTime = null;
        desiredRate = (0.1 + 0.16 * tension) * dir;
      } else {
        desiredRate = bezierWhipRate(
          dist,
          dir,
          state.stageStartPhase ?? phrasePos,
          state.stageEndPhase ?? phrasePos + 0.2,
          0.85 + 0.45 * tension,
        );
      }
    } else {
      desiredRate = state.moveDir * (0.09 + 0.12 * tension + 0.22 * Math.pow(Math.max(0, f.kickPulse), 2.0));
    }
  } else if (state.dropWhip && phrasePos < 0.42) {
    if (state.landmark !== 99) {
      state.landmark = 99;
      const target = Math.abs(state.time - endTarget) > duration * 0.25 ? endTarget : startTarget;
      state.targetTime = target;
      state.moveDir = bounce ? bounceDistance(state.time, target, duration).dir : 1;
      state.stageStartPhase = phrasePos;
      state.stageEndPhase = 0.35;
    }
    if (state.targetTime !== null) {
      const { dist, dir } = bounce
        ? bounceDistance(state.time, state.targetTime, duration)
        : { dist: directedDistance(state.time, state.targetTime, duration, state.moveDir), dir: state.moveDir };
      if (dist <= 0.06) {
        state.targetTime = null;
        desiredRate = (0.07 + 0.04 * energy) * dir;
      } else {
        desiredRate = bezierWhipRate(dist, dir, state.stageStartPhase ?? 0, state.stageEndPhase ?? 0.35, 1.45);
      }
    } else {
      desiredRate = state.moveDir * (0.07 + 0.04 * energy);
    }
  } else {
    // 8-stage pickup-whip -> beat-1-landing viral velocity cycle:
    // Even stages = razor-sharp slow-mo valley landing ON beat 1;
    // Odd stages  = Bezier speed-ramp pickup whip landing precisely on the next bar's beat 1.
    const desiredStage =
      phrasePos < 0.7
        ? 0
        : phrasePos < 1.0
          ? 1
          : phrasePos < 1.7
            ? 2
            : phrasePos < 2.0
              ? 3
              : phrasePos < 2.7
                ? 4
                : phrasePos < 3.0
                  ? 5
                  : phrasePos < 3.68
                    ? 6
                    : 7;

    if (desiredStage !== state.landmark) {
      state.landmark = desiredStage;
      if (desiredStage === 1) {
        // Pickup 1 (0.70..1.00):
        //   snout: whip out from Snout (0.5) -> Left Profile (0.02), landing on Bar 1 Beat 1
        //   bounce/wrap: whip Front -> Rear (0.97), landing on Bar 1 Beat 1
        const target = isSnout ? startTarget : endTarget;
        state.targetTime = target;
        state.moveDir = bounce ? bounceDistance(state.time, target, duration).dir : 1;
        state.stageStartPhase = 0.7;
        state.stageEndPhase = 0.99;
      } else if (desiredStage === 3) {
        // Pickup 2 (1.70..2.00):
        //   snout: rocket from Left Profile -> SLAM onto 0.5x Snout (0.50) ON Bar 2 Beat 1
        //   bounce: boomerang snap Rear -> Hero Front; wrap: half-orbit
        const target = isSnout ? halfTarget : bounce ? startTarget : halfTarget;
        state.targetTime = target;
        state.moveDir = bounce ? bounceDistance(state.time, target, duration).dir : rev > 0.15 ? -1 : 1;
        state.stageStartPhase = 1.7;
        state.stageEndPhase = 1.99;
      } else if (desiredStage === 5) {
        // Pickup 3 (2.70..3.00):
        //   snout: whip out from Snout -> Right Profile (0.97), landing on Bar 3 Beat 1
        //   bounce/wrap: whip onto 90° Side Profile (0.50)
        const target = isSnout ? endTarget : halfTarget;
        state.targetTime = target;
        state.moveDir = bounce ? bounceDistance(state.time, target, duration).dir : 1;
        state.stageStartPhase = 2.7;
        state.stageEndPhase = 2.99;
      } else if (desiredStage === 7) {
        // Pickup 4 (3.68..4.00):
        //   snout: rocket from Right Profile -> SLAM onto 0.5x Snout (0.50) ON next Phrase Beat 1
        //   bounce/wrap: turnaround whip back to Hero Front (0.02)
        const target = isSnout ? halfTarget : startTarget;
        state.targetTime = target;
        state.moveDir = bounce ? bounceDistance(state.time, target, duration).dir : rev > 0.15 ? -1 : 1;
        state.stageStartPhase = 3.68;
        state.stageEndPhase = 3.99;
      } else {
        // Even stages (0, 2, 4, 6): razor-sharp ultra-slow-mo valley right on Beat 1.
        state.targetTime = null;
        if (desiredStage === 2 || desiredStage === 6) state.moveDir = bounce ? (isSnout ? (desiredStage === 2 ? 1 : -1) : -1) : 1;
        else state.moveDir = 1;
      }
    }

    if (state.targetTime !== null) {
      const { dist, dir } = bounce
        ? bounceDistance(state.time, state.targetTime, duration)
        : { dist: directedDistance(state.time, state.targetTime, duration, state.moveDir), dir: state.moveDir };
      if (dist <= 0.06) {
        state.targetTime = null;
        desiredRate = (0.07 + 0.04 * energy) * dir;
      } else {
        desiredRate = bezierWhipRate(
          dist,
          dir,
          state.stageStartPhase ?? phrasePos,
          state.stageEndPhase ?? Math.ceil(phrasePos),
          1.05,
        );
      }
    } else {
      // Ultra-slow-mo valley with subtle beat-locked kick pulse & snare boomerang micro-twitch.
      const kickLift = Math.pow(Math.max(0, f.kickPulse), 2.2) * (0.28 + 0.48 * energy) * ramp;
      const snareTwitch = snare > 0.62 && rev > 0.25 ? -(1.4 + 1.8 * rev) * ramp : 0;
      const baseSlow = 0.06 + 0.045 * energy + kickLift;
      desiredRate = snareTwitch !== 0 ? snareTwitch : state.moveDir * baseSlow;
      if (bounce) {
        if (state.time >= endTarget && desiredRate > 0) desiredRate = -Math.abs(desiredRate);
        else if (state.time <= startTarget && desiredRate < 0) desiredRate = Math.abs(desiredRate);
      }
    }
  }

  const tau = state.targetTime !== null ? 0.018 : 0.045;
  state.rate = dt > 0 ? state.rate + (desiredRate - state.rate) * (1 - Math.exp(-dt / tau)) : desiredRate;
  if (!bounce && rev <= 0.05 && state.rate < 0) state.rate = Math.abs(state.rate);
  const stepDt = Math.min(0.1, Math.max(0, dt));
  const nextTime = state.time + state.rate * stepDt;
  if (bounce) {
    if (nextTime >= duration) {
      state.time = Math.max(0, duration - (nextTime - duration));
      state.moveDir = -1;
      state.rate = -Math.abs(state.rate);
    } else if (nextTime <= 0) {
      state.time = Math.min(duration, -nextTime);
      state.moveDir = 1;
      state.rate = Math.abs(state.rate);
    } else {
      state.time = nextTime;
    }
  } else {
    state.time = ((nextTime % duration) + duration) % duration;
  }
  return state;
}
