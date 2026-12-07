/**
 * Scene thumbnails for the control window. One small offscreen Renderer draws
 * the scenes in turn: a still per scene after a short warm-up on a synthetic
 * 124 BPM groove, and the hovered scene live, fed from the preview's frame so
 * it moves with the music. Each still is cached and copied into whatever tile
 * canvas is attached for that scene.
 */

import { DIRECTOR_STATES, paletteFor, tintPalette } from '@autovj/core';
import type { DirectorState } from '@autovj/core';
import { Renderer } from '@autovj/visuals';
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
  return `${spec.source?.length ?? 0}:${hash(spec.source ?? '')}:${spec.params.map((p) => p.default).join(',')}`;
}

export class ScenePreviews {
  private readonly canvas = document.createElement('canvas');
  private readonly renderer: Renderer;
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
    this.renderer = new Renderer(this.canvas);
    this.renderer.warmTransitions = false;
    this.renderer.resize(THUMB_W, THUMB_H, 1);
    this.frame = this.synthetic(0, 'GROOVE', '', 0.5);
  }

  get ok(): boolean {
    return this.renderer.ok;
  }

  setScenes(scenes: SceneSpec[]): void {
    this.scenes = scenes;
    this.byId = new Map(scenes.map((s) => [s.id, s]));
    for (const id of [...this.stills.keys()]) if (!this.byId.has(id)) this.stills.delete(id);
    const stale = scenes
      .filter((s) => s.source !== undefined && this.stills.get(s.id)?.key !== sceneKey(s))
      .map((s) => s.id);
    // Enabled scenes first: those are the ones that can come on air.
    stale.sort((a, b) => Number(this.byId.get(b)!.enabled) - Number(this.byId.get(a)!.enabled));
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
    if (!this.renderer.ok) return;
    if (this.hover) {
      this.tickHover(live);
      return;
    }
    this.tickStills();
  }

  private tickHover(live: FrameState | null): void {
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
    this.renderer.render(f, this.scenes);
    if (this.renderer.sceneStatus(spec.id) === 'ready') this.copy(tile);
  }

  private tickStills(): void {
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
    for (let i = 0; i < FRAMES_PER_TICK; i++) {
      job.t += STEP;
      this.fillSynthetic(f, job.t, spec);
      const slot = job.slot;
      slot.time += STEP;
      slot.flow += f.energy * STEP;
      slot.rise += f.tension * STEP;
      this.finishFrame(f, slot, STEP, job.t);
      this.renderer.render(f, this.scenes);
      const status = this.renderer.sceneStatus(spec.id);
      if (status === 'failed') {
        this.job = null;
        return;
      }
      if (status !== 'ready') {
        if (++job.waits > 90) this.job = null;
        return;
      }
      if (++job.frames >= WARM_FRAMES) {
        const image = document.createElement('canvas');
        image.width = THUMB_W;
        image.height = THUMB_H;
        image.getContext('2d')?.drawImage(this.canvas, 0, 0);
        this.stills.set(spec.id, { key: sceneKey(spec), image });
        this.job = null;
        this.paintStill(spec.id);
        return;
      }
    }
  }

  private paintStill(id: string): void {
    const tile = this.tiles.get(id);
    const still = this.stills.get(id);
    if (!tile || !still) return;
    tile.getContext('2d')?.drawImage(still.image, 0, 0);
  }

  private copy(tile: HTMLCanvasElement): void {
    // Same task as the draw, so the WebGL drawing buffer is still intact.
    tile.getContext('2d')?.drawImage(this.canvas, 0, 0, tile.width, tile.height);
  }

  private makeSlot(spec: SceneSpec, time: number): SlotState {
    const h = hash(spec.id);
    return {
      id: spec.id,
      time,
      params: params(spec),
      flow: 0.6 * time,
      rise: 0.3 * time,
      cam: [h, hash(`${spec.id}:1`), hash(`${spec.id}:2`)],
      serial: ++this.serial,
    };
  }

  private synthetic(t: number, state: DirectorState, style: string, hue: number): FrameState {
    const palette = style ? tintPalette(paletteFor(state, hue, 0.3), style) : paletteFor(state, hue, 0.3);
    return {
      now: t,
      dt: STEP,
      frame: 0,
      slotA: { id: '', time: 0, params: [], flow: 0, rise: 0, cam: [0, 0, 0], serial: -1 },
      slotB: null,
      mix: 1,
      fx: '',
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
      state: DIRECTOR_STATES.indexOf(state),
      bpm: BPM,
      bar: 0,
      palette,
      cam: [0, 0, 0],
      flash: 0,
      flashBorder: false,
      blackout: 0,
      strobe: 1,
      zoom: 1,
      contrast: 1,
      saturation: 1,
      bloom: 0.7,
      beatTime: 0,
      barTime: 0,
      phrasePhase: 0,
      sinceDrop: 1e4,
      section: t,
      kickPulse: 0,
      period: 60 / BPM,
      meter: 4,
      strobeHz: 0,
      lastSting: null,
      dropIn: 64,
      dropConf: 0,
      anticipation: 0,
    };
  }

  /** A steady four-on-the-floor groove in the scene's own state and style colours. */
  private fillSynthetic(f: FrameState, t: number, spec: SceneSpec): void {
    const state = spec.tags[0] ?? 'GROOVE';
    const style = spec.styles?.[0] ?? '';
    Object.assign(f, this.synthetic(t, state, style, hash(spec.id)));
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
    f.cam = slot.cam;
    f.flash = 0;
    f.flashBorder = false;
    f.blackout = 0;
    f.strobe = 1;
    f.zoom = 1;
    f.anticipation = 0;
  }
}
