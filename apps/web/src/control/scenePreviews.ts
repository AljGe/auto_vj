/**
 * Scene thumbnails for the control window. One small offscreen Renderer draws
 * the scenes in turn: a still per scene after a short warm-up on a synthetic
 * 124 BPM groove, and the hovered scene live, fed from the preview's frame so
 * it moves with the music. Each still is cached and copied into whatever tile
 * canvas is attached for that scene. The renderer compiles only the scenes it
 * draws and is released whenever there is nothing left to draw.
 */

import { DIRECTOR_STATES, paletteFor, tintPalette } from '@autovj/core';
import type { DirectorState } from '@autovj/core';
import { neutralLiveFx, Renderer } from '@autovj/visuals';
import type { FrameState, SceneSpec, SlotState } from '@autovj/visuals';

export const THUMB_W = 224;
export const THUMB_H = 126;
const STEP = 1 / 30;
/** Synthetic frames rendered before a still is taken (feedback scenes build up). */
const WARM_FRAMES = 30;
/** Frames of still work per tick, so a tick stays a few milliseconds. */
const FRAMES_PER_TICK = 3;
/** Scene time the stills start at, so time-driven scenes have developed. */
const STILL_START = 6;
const BPM = 124;
/** Idle ticks before the renderer and its GPU memory are released. */
const IDLE_TICKS = 150;
const EMPTY_SLOT: SlotState = { id: '', time: 0, params: [], rateParams: [], flow: 0, rise: 0, cam: [0, 0, 0], serial: -1 };
const ZERO_CAM: [number, number, number] = [0, 0, 0];

interface Job {
  id: string;
  slot: SlotState;
  t: number;
  frames: number;
  /** Ticks spent waiting on a compile; a stuck one is given up. */
  waits: number;
}

function hash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

function params(spec: SceneSpec): number[] {
  const out = new Array<number>(8).fill(0.5);
  spec.params.forEach((p, i) => {
    const target = p.index ?? i;
    if (target >= 0 && target < 8 && Number.isFinite(p.default)) out[target] = p.default;
  });
  return out;
}

function sceneKey(spec: SceneSpec): string {
  return `${spec.source?.length ?? 0}:${hash(spec.source ?? '')}:${spec.splat?.url ?? ''}:${spec.params.map((p) => p.default).join(',')}`;
}

export class ScenePreviews {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: Renderer | null = null;
  private idleTicks = 0;
  private enabled = true;
  private held = false;
  private readonly failed = new Set<string>();
  private readonly frame: FrameState;
  private readonly stills = new Map<string, { key: string; image: HTMLCanvasElement }>();
  private readonly tiles = new Map<string, HTMLCanvasElement>();
  private scenes: SceneSpec[] = [];
  private byId = new Map<string, SceneSpec>();
  private queue: string[] = [];
  private job: Job | null = null;
  private hover: { id: string; slot: SlotState; t: number } | null = null;
  private serial = 0;
  private frameCount = 0;
  private lastLiveAt = 0;

  constructor() {
    this.frame = this.makeFrame();
    this.resetFrame(this.frame, 0, 'GROOVE', '', 0.5);
  }

  get ok(): boolean {
    return this.renderer?.ok ?? true;
  }

  /** Scenes whose shader failed to compile here. */
  get failedScenes(): string[] {
    return [...this.failed];
  }

  /** True while a renderer (and its GPU memory) is held. */
  get active(): boolean {
    return this.renderer !== null;
  }

  /** Held: no new stills (the live hover still runs), e.g. while the output compiles. */
  holdStills(held: boolean): void {
    this.held = held;
  }

  /** Off: no new stills and no live hover; cached stills keep showing. */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) return;
    this.job = null;
    this.hover = null;
    this.release();
  }

  setScenes(scenes: SceneSpec[]): void {
    this.scenes = scenes;
    this.byId = new Map(scenes.map((s) => [s.id, s]));
    for (const id of [...this.stills.keys()]) if (!this.byId.has(id)) this.stills.delete(id);
    for (const id of [...this.failed]) {
      const s = this.byId.get(id);
      if (!s || (s.source === undefined && s.splat === undefined)) this.failed.delete(id);
    }
    const stale = scenes
      .filter((s) => s.enabled && (s.source !== undefined || s.splat !== undefined) && this.stills.get(s.id)?.key !== sceneKey(s))
      .map((s) => s.id);
    this.queue = stale;
    if (this.job && !stale.includes(this.job.id)) this.job = null;
  }

  attach(id: string, tile: HTMLCanvasElement): void {
    tile.width = THUMB_W;
    tile.height = THUMB_H;
    this.tiles.set(id, tile);
    this.paintStill(id);
  }

  detach(id: string, tile: HTMLCanvasElement): void {
    if (this.tiles.get(id) === tile) this.tiles.delete(id);
  }

  setHover(id: string | null): void {
    if (this.hover?.id === id) return;
    const previous = this.hover?.id;
    this.hover = null;
    if (previous) this.paintStill(previous);
    // Hover rendering took the renderer's targets: the still restarts its warm-up.
    if (this.job) this.job.frames = 0;
    const spec = id ? this.byId.get(id) : undefined;
    if (!spec || !id) return;
    this.hover = { id, slot: this.makeSlot(spec, 0), t: 0 };
  }

  /** Stop the live preview if it is showing `id`. */
  endHover(id: string): void {
    if (this.hover?.id === id) this.setHover(null);
  }

  /** One unit of work; `live` is the preview's frame of this tick, or null. */
  tick(live: FrameState | null): void {
    if (!this.enabled) return;
    if (!this.hover && (this.held || (!this.job && this.queue.length === 0))) {
      if (this.renderer && ++this.idleTicks > IDLE_TICKS) this.release();
      return;
    }
    this.idleTicks = 0;
    const renderer = this.acquire();
    if (!renderer.ok) return;
    if (this.hover) {
      this.tickHover(renderer, live);
      return;
    }
    this.tickStills(renderer);
  }

  private acquire(): Renderer {
    if (this.renderer) return this.renderer;
    // A fresh canvas: a released renderer lost its context, and a lost context stays lost.
    this.canvas = document.createElement('canvas');
    this.renderer = new Renderer(this.canvas, { maxImageBytes: 24 * 1024 * 1024, maxImageDim: 512, eager: false });
    this.renderer.resize(THUMB_W, THUMB_H, 1);
    return this.renderer;
  }

  private release(): void {
    this.renderer?.dispose(true);
    this.renderer = null;
    this.canvas = null;
    this.idleTicks = 0;
    // A still in progress restarts its warm-up on the next renderer.
    if (this.job) this.job.frames = 0;
  }

  private tickHover(renderer: Renderer, live: FrameState | null): void {
    const hover = this.hover!;
    const spec = this.byId.get(hover.id);
    const tile = this.tiles.get(hover.id);
    if (!spec || !tile) return;
    const now = performance.now() / 1000;
    const dt = this.lastLiveAt > 0 ? Math.min(0.1, Math.max(0, now - this.lastLiveAt)) : STEP;
    this.lastLiveAt = now;
    hover.t += dt;
    const f = this.frame;
    if (live && live.bpm > 0) {
      Object.assign(f, live);
    } else {
      this.fillSynthetic(f, hover.t + STILL_START, spec);
    }
    const slot = hover.slot;
    slot.time += dt;
    slot.flow += f.energy * dt;
    slot.rise += f.tension * dt;
    this.finishFrame(f, slot, dt, hover.t);
    renderer.render(f, this.scenes);
    if (renderer.sceneStatus(spec.id) === 'ready') this.copy(tile);
  }

  private tickStills(renderer: Renderer): void {
    if (!this.job) {
      const id = this.queue.shift();
      const spec = id ? this.byId.get(id) : undefined;
      if (!id || !spec) return;
      this.job = { id, slot: this.makeSlot(spec, STILL_START), t: STILL_START, frames: 0, waits: 0 };
    }
    const job = this.job;
    const spec = this.byId.get(job.id);
    if (!spec) {
      this.job = null;
      return;
    }
    const f = this.frame;
    const needed = spec.feedback ? WARM_FRAMES : 1;
    for (let i = 0; i < FRAMES_PER_TICK; i++) {
      job.t += STEP;
      this.fillSynthetic(f, job.t, spec);
      const slot = job.slot;
      slot.time += STEP;
      slot.flow += f.energy * STEP;
      slot.rise += f.tension * STEP;
      this.finishFrame(f, slot, STEP, job.t);
      renderer.render(f, this.scenes);
      const status = renderer.sceneStatus(spec.id);
      if (status === 'failed') {
        this.failed.add(spec.id);
        this.job = null;
        return;
      }
      // A scene with images waits for them too, or its still would be the placeholder.
      if (status !== 'ready' || !renderer.imagesReady(spec.id)) {
        if (++job.waits > 300) this.job = null;
        return;
      }
      if (++job.frames >= needed) {
        const image = document.createElement('canvas');
        image.width = THUMB_W;
        image.height = THUMB_H;
        if (this.canvas) image.getContext('2d')?.drawImage(this.canvas, 0, 0);
        this.stills.set(spec.id, { key: sceneKey(spec), image });
        this.failed.delete(spec.id);
        this.job = null;
        // The still holds the picture now: the thumbnail textures are dead weight.
        if ((spec.images?.length ?? 0) > 0 || spec.splat !== undefined) renderer.evictImages();
        this.paintStill(spec.id);
        return;
      }
    }
  }

  /** Release the renderer and every cached still; the previews are unusable afterwards. */
  dispose(): void {
    this.release();
    this.stills.clear();
    this.tiles.clear();
    this.queue = [];
    this.job = null;
    this.hover = null;
  }

  private paintStill(id: string): void {
    const tile = this.tiles.get(id);
    const still = this.stills.get(id);
    if (!tile || !still) return;
    tile.getContext('2d')?.drawImage(still.image, 0, 0);
  }

  private copy(tile: HTMLCanvasElement): void {
    // Same task as the draw, so the WebGL drawing buffer is still intact.
    if (this.canvas) tile.getContext('2d')?.drawImage(this.canvas, 0, 0, tile.width, tile.height);
  }

  private makeSlot(spec: SceneSpec, time: number): SlotState {
    const h = hash(spec.id);
    const p = params(spec);
    return {
      id: spec.id,
      time,
      params: p,
      rateParams: p.slice(),
      flow: 0.6 * time,
      rise: 0.3 * time,
      cam: [h, hash(`${spec.id}:1`), hash(`${spec.id}:2`)],
      serial: ++this.serial,
    };
  }

  /** One frame object, reused for every render: `resetFrame` fills it in place. */
  private makeFrame(): FrameState {
    return {
      now: 0,
      dt: STEP,
      frame: 0,
      slotA: EMPTY_SLOT,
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
      mid: 0.5,
      air: 0.4,
      energy: 0.6,
      tension: 0.3,
      state: 0,
      bpm: BPM,
      bar: 0,
      palette: [],
      cam: ZERO_CAM,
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
      sinceDrop: 1e4,
      section: 0,
      kickPulse: 0,
      period: 60 / BPM,
      meter: 4,
      strobeHz: 0,
      lastSting: null,
      dropIn: 64,
      dropConf: 0,
      anticipation: 0,
      whiteout: 0,
      style: '',
      world: undefined,
      flashSafety: true,
      liveFx: neutralLiveFx(),
    };
  }

  /** A steady four-on-the-floor groove in the scene's own state and style colours, written into `f`. */
  private resetFrame(f: FrameState, t: number, state: DirectorState, style: string, hue: number): void {
    const palette = style ? tintPalette(paletteFor(state, hue, 0.3), style) : paletteFor(state, hue, 0.3);
    f.now = t;
    f.dt = STEP;
    f.frame = 0;
    f.slotA = EMPTY_SLOT;
    f.slotB = null;
    f.mix = 1;
    f.fx = '';
    f.beatPhase = 0;
    f.barPhase = 0;
    f.beat = 0;
    f.downbeat = 0;
    f.kick = 0;
    f.snare = 0;
    f.mid = 0.5;
    f.air = 0.4;
    f.energy = 0.6;
    f.tension = 0.3;
    f.state = DIRECTOR_STATES.indexOf(state);
    f.bpm = BPM;
    f.bar = 0;
    f.palette = palette;
    f.cam = ZERO_CAM;
    f.flash = 0;
    f.flashBorder = false;
    f.blackout = 0;
    f.strobe = 1;
    f.zoom = 1;
    f.contrast = 1;
    f.saturation = 1;
    f.bloom = 0.7;
    f.beatTime = 0;
    f.barTime = 0;
    f.phrasePhase = 0;
    f.sinceDrop = 1e4;
    f.section = t;
    f.kickPulse = 0;
    f.period = 60 / BPM;
    f.meter = 4;
    f.strobeHz = 0;
    f.lastSting = null;
    f.dropIn = 64;
    f.dropConf = 0;
    f.anticipation = 0;
    f.whiteout = 0;
  }

  /** A steady four-on-the-floor groove in the scene's own state and style colours. */
  private fillSynthetic(f: FrameState, t: number, spec: SceneSpec): void {
    const state = spec.tags[0] ?? 'GROOVE';
    const style = spec.styles?.[0] ?? '';
    this.resetFrame(f, t, state, style, hash(spec.id));
    const period = 60 / BPM;
    const beats = t / period;
    const bars = beats / 4;
    f.beatTime = beats;
    f.barTime = bars;
    f.beatPhase = beats % 1;
    f.barPhase = bars % 1;
    f.bar = Math.floor(bars);
    f.phrasePhase = (bars / 8) % 1;
    f.beat = Math.exp(-(f.beatPhase * period) / 0.12);
    f.downbeat = Math.exp(-(f.barPhase * period * 4) / 0.2);
    f.kick = 0.85 * f.beat;
    f.kickPulse = f.beat;
    const backbeat = Math.floor(beats) % 2 === 1;
    f.snare = backbeat ? 0.7 * f.beat : 0;
    f.energy = state === 'AMBIENT' || state === 'COOLDOWN' ? 0.35 : state === 'DROP' || state === 'PEAK' ? 0.85 : 0.6;
    f.tension = state === 'BUILDUP' ? 0.7 : 0.3;
  }

  private finishFrame(f: FrameState, slot: SlotState, dt: number, now: number): void {
    f.now = now;
    f.dt = dt;
    f.frame = ++this.frameCount;
    f.slotA = slot;
    f.slotB = null;
    f.mix = 1;
    f.exposure = this.byId.get(slot.id)?.exposure ?? 1;
    f.cam = slot.cam;
    f.flash = 0;
    f.flashBorder = false;
    f.blackout = 0;
    f.strobe = 1;
    f.zoom = 1;
    f.anticipation = 0;
    f.whiteout = 0;
  }
}
