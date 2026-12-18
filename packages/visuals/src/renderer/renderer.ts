/**
 * WebGL2 renderer: scene pass per slot into a float target, a transition pass
 * that mixes the two slots during a cut, bloom chain over the result, composite with grade, tonemap, strobe, flash, blackout
 * and dither. Scenes and bloom run at `sceneScale` times the canvas size (the
 * composite always at the canvas size); changing it resamples each running
 * scene's feedback history into the new targets. Scene programs live in one
 * cache shared by both slots and are compiled ahead of time, spread over frames.
 * Scene images load on demand, under a byte budget, and are dropped with the
 * rest of the GL state on context loss.
 */

import type { Palette } from '@autovj/core';
import {
  createShowroomPlayhead,
  neutralLiveFx,
  sceneImageUrl,
  showroomPlayback,
  stepShowroomPlayhead,
  type FrameState,
  type SceneImage,
  type SceneSpec,
  type SceneVideo,
  type ShowroomPlayheadState,
  type SlotState,
} from '../engine/showState';
import { wrapScene } from '../importShaders';
import { TRANSITION_IDS, transitionImages, transitionSource } from '../transitions';
import { SCENE_UNIFORMS, type SceneUniform } from '../shaderProtocol';
import { GpuTimer, type GpuTiming } from './gpuTimer';
import {
  BLOOM_DOWN,
  BLOOM_PREFILTER,
  BLOOM_UP,
  BORDER,
  COMPOSITE,
  COPY,
  DEPTH_HIZ_BASE,
  DEPTH_HIZ_DOWN,
  VERTEX,
} from './passes';
import { pickVictim } from './imageCache';
import type { CachedImage } from './imageCache';
import { reducePalette } from './sample';
import { SplatPass } from './splatPass';

export interface RendererOptions {
  /** Total bytes of decoded scene images kept in GPU textures (default 256 MiB). */
  maxImageBytes?: number;
  /** Longest side a plain picture is downsampled to; 0 keeps the source size. */
  maxImageDim?: number;
  /**
   * Compile every enabled scene (and transition) ahead of its first use (default true).
   * Off, a scene compiles when it is first drawn: for previews that show few scenes.
   */
  eager?: boolean;
}

/** Free cache a preload leaves for the next on-demand image (one depthscape plate set). */
const PRELOAD_ROOM = 48 * 1024 * 1024;

interface Program {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

type SceneLocations = Record<SceneUniform, WebGLUniformLocation | null>;

interface SharedPrepass {
  source: string;
  status: 'compiling' | 'ready' | 'failed';
  program: WebGLProgram | null;
  shader: WebGLShader | null;
  locations: SceneLocations | null;
}

interface SceneProgram {
  source: string;
  prepassSource: string;
  prepassW: number;
  prepassH: number;
  prepassActiveParam: number | undefined;
  status: 'compiling' | 'ready' | 'failed';
  program: WebGLProgram | null;
  shader: WebGLShader | null;
  locations: SceneLocations | null;
  prepass: SharedPrepass | null;
  /** Show-clock time a slot first needed this program while it was compiling. */
  wantedAt: number;
}

interface PendingTransition {
  id: string;
  program: WebGLProgram;
  shader: WebGLShader;
  /** Part of the warm-up that `warm` waits for. */
  core: boolean;
}

interface PendingFrameFence {
  sync: WebGLSync;
  at: number;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

/** A ping-pong target pair owned by one running scene (`SlotState.serial`). */
interface RenderSlot {
  serial: number;
  targets: [Target, Target] | null;
  write: number;
  last: number;
}

interface ImageEntry {
  tex: WebGLTexture | null;
  hiZTex: WebGLTexture | null;
  hiZW: number;
  hiZH: number;
  w: number;
  h: number;
  done: boolean;
  /** Decoded size in bytes (including mipmaps and Hi-Z pyramid), for the LRU budget. */
  bytes: number;
  /** Frame counter of the last render that referenced it. */
  lastUsed: number;
}

const RING_W = 640;
const RING_H = 360;
const RING_CAP = 144;
const RING_FPS = 18;
const TL_CAP = 144;
const TL_MIN_READY = 48;

function buildScanOrder(cap: number): number[] {
  const seen = new Uint8Array(cap);
  const order: number[] = [];
  const push = (idx: number) => {
    const i = Math.max(0, Math.min(cap - 1, idx));
    if (seen[i]) return;
    seen[i] = 1;
    order.push(i);
  };
  push(0);
  push(cap - 1);
  push(Math.round(0.5 * (cap - 1)));
  push(Math.round(0.25 * (cap - 1)));
  push(Math.round(0.75 * (cap - 1)));
  for (const stride of [8, 4, 2, 1]) {
    for (let i = 0; i < cap; i += stride) push(i);
  }
  return order;
}

function findTimelineNeighbors(
  timeline: (WebGLTexture | null)[],
  fIdx: number,
  bounce = false,
): { tex0: WebGLTexture | null; tex1: WebGLTexture | null; blend: number } {
  const cap = timeline.length;
  if (cap === 0) return { tex0: null, tex1: null, blend: 0 };
  if (bounce) {
    const clamped = Math.max(0, Math.min(cap - 1, fIdx));
    const loStart = Math.floor(clamped);
    const hiStart = Math.min(cap - 1, loStart + 1);
    let i0 = -1;
    let i1 = -1;
    for (let i = loStart; i >= 0; i--) {
      if (timeline[i]) {
        i0 = i;
        break;
      }
    }
    for (let i = hiStart; i < cap; i++) {
      if (timeline[i]) {
        i1 = i;
        break;
      }
    }
    if (i0 < 0 && i1 < 0) return { tex0: null, tex1: null, blend: 0 };
    if (i0 < 0) return { tex0: timeline[i1], tex1: timeline[i1], blend: 0 };
    if (i1 < 0) return { tex0: timeline[i0], tex1: timeline[i0], blend: 0 };
    const span = i1 - i0;
    const blend = span > 0 ? Math.max(0, Math.min(1, (clamped - i0) / span)) : 0;
    return { tex0: timeline[i0], tex1: timeline[i1], blend };
  }
  const wrapped = ((fIdx % cap) + cap) % cap;
  const loStart = Math.floor(wrapped);
  const hiStart = (loStart + 1) % cap;
  let i0 = -1;
  let i1 = -1;
  for (let d = 0; d < cap; d++) {
    const cand = ((loStart - d) % cap + cap) % cap;
    if (timeline[cand]) {
      i0 = cand;
      break;
    }
  }
  for (let d = 0; d < cap; d++) {
    const cand = (hiStart + d) % cap;
    if (timeline[cand]) {
      i1 = cand;
      break;
    }
  }
  if (i0 < 0 || i1 < 0) return { tex0: null, tex1: null, blend: 0 };
  const span = ((i1 - i0) % cap + cap) % cap;
  const offset = ((wrapped - i0) % cap + cap) % cap;
  const blend = span > 0 ? Math.max(0, Math.min(1, offset / span)) : 0;
  return { tex0: timeline[i0], tex1: timeline[i1], blend };
}

function releaseVideoEl(el: HTMLVideoElement | null): void {
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
}

interface VideoEntry {
  el: HTMLVideoElement;
  tex: WebGLTexture | null;
  w: number;
  h: number;
  ready: boolean;
  failed: boolean;
  lastUsed: number;
  lastUploadedTime: number;
  /** Ring buffer of downsampled frames for glitch-free reverse scrubbing & echo trails. */
  ring: WebGLTexture[];
  ringHead: number;
  ringCount: number;
  ringCursor: number;
  lastCaptureVideoTime: number;
  lastStepAt: number;
  bounceForward: boolean;
  effectiveRate: number;
  ringBlend: number;
  playTime: number;
  playhead: ShowroomPlayheadState;
  playheadSynced: boolean;
  scanEl: HTMLVideoElement | null;
  scanTex: WebGLTexture | null;
  scanDuration: number;
  scanBounce: boolean;
  timeline: (WebGLTexture | null)[];
  timelineW: number;
  timelineH: number;
  timelineReady: number;
  scanOrder: number[];
  scanCursor: number;
  scanPendingSlot: number;
  scanReadySlot: number;
  activeTex: WebGLTexture | null;
  activeW: number;
  activeH: number;
  echoTex: WebGLTexture | null;
  echoW: number;
  echoH: number;
}

interface ParallelCompile {
  COMPLETION_STATUS_KHR: number;
}

/** Bloom gain per level relative to the level below it (wider = a bit stronger). */
const BLOOM_SPREAD = 1.15;
const BLOOM_THRESHOLD = 0.55;
const BLOOM_KNEE = 0.45;
const BLOOM_MAX_LEVELS = 8;
/** Compiles in flight at once when the driver compiles in the background. */
const PARALLEL_COMPILES = 4;
/** Longest a cut waits on a background compile before it is forced (seconds). */
const COMPILE_HOLD = 0.4;
/** ACES places scene 0.18 below display 0.18; this pre-gain puts it back. */
const EXPOSURE_BIAS = 1.46;
const NEUTRAL_LIVE_FX = neutralLiveFx();
/** Side of each of the four blocks the colour sample reads, px. */
const COLOR_BLOCK = 16;

/** Transitions warmed before `warm`; the rest compile in the background after it, or when a cue names them. */
const CORE_TRANSITIONS: readonly string[] = ['dissolve', 'luma', 'wipe', 'iris', 'cube', 'burn', 'ripple', 'swirl'];
const LATE_TRANSITIONS = (): string[] => TRANSITION_IDS.filter((id) => !CORE_TRANSITIONS.includes(id));

export class Renderer {
  private readonly gl: WebGL2RenderingContext | null;
  ok = false;
  /** Linear gain before the tonemap; 1 keeps mid grey where scenes put it. */
  exposure = 1;
  /** How far colours are pulled to the director palette by luminance, 0..1. */
  paletteTint = 0.2;
  /** Compile transition programs ahead of use; off for renderers that never cut. */
  warmTransitions = true;
  /** Integrated-GPU hints: freeze outgoing slot during crossfades. */
  lowPower = false;
  private readonly canvas: HTMLCanvasElement;
  private maxImageBytes: number;
  private maxImageDim: number;
  /** Images being fetched and decoded. */
  private loadingImages = 0;
  private readonly eager: boolean;
  private preloadList: SceneImage[] = [];
  private readonly preloadUrls = new Set<string>();
  private vao: WebGLVertexArrayObject | null = null;
  private parallel: ParallelCompile | null = null;
  private vertexShader: WebGLShader | null = null;
  private composite: Program | null = null;
  private prefilter: Program | null = null;
  private down: Program | null = null;
  private up: Program | null = null;
  private border: Program | null = null;
  private copy: Program | null = null;
  private hiZBase: Program | null = null;
  private hiZDown: Program | null = null;
  private timer: GpuTimer | null = null;
  private blackTex: WebGLTexture | null = null;
  private noiseTex: WebGLTexture | null = null;
  private warmTarget: Target | null = null;
  private prepassTarget: Target | null = null;
  /** Output of the transition pass, at scene size. */
  private mixTarget: Target | null = null;
  /** Transition programs by id; null after a failed compile (the dissolve stands in). */
  private readonly transitions = new Map<string, Program | null>();
  private transitionQueue: string[] = [...CORE_TRANSITIONS];
  private lateTransitions: string[] = LATE_TRANSITIONS();
  /** A shader was compiled or first drawn inside this frame's timed region: its GPU time is not the scene's. */
  private coldFrame = false;
  private compilingTransition: PendingTransition | null = null;
  private glRendererName = '';
  private prioritySceneIds = new Set<string>();
  private hiZFbo: WebGLFramebuffer | null = null;
  private readonly frameFences: PendingFrameFence[] = [];
  /** Fence of the frame being timed to GPU completion (`probeFrameDone`). */
  private doneProbe: PendingFrameFence | null = null;
  private floatTargets = false;
  private bloomFormat = 0;
  private readonly programs = new Map<string, SceneProgram>();
  private readonly prepassPrograms = new Map<string, SharedPrepass>();
  private readonly slots: [RenderSlot, RenderSlot] = [
    { serial: -1, targets: null, write: 0, last: 0 },
    { serial: -1, targets: null, write: 0, last: 0 },
  ];
  private shownA: RenderSlot | null = null;
  private sceneList: SceneSpec[] | null = null;
  /** Scene images by URL: loading, loaded (with size) or failed (tex stays null). */
  private readonly images = new Map<string, ImageEntry>();
  private imageBytes = 0;
  private readonly activeImageUrls = new Set<string>();
  /** Scene videos by URL: looping muted <video> elements uploaded on active frames. */
  private readonly videos = new Map<string, VideoEntry>();
  private readonly activeVideoUrls = new Set<string>();
  private readonly videoOverrides = new Map<string, SceneVideo[]>();
  private videoReadFbo: WebGLFramebuffer | null = null;
  private videoDrawFbo: WebGLFramebuffer | null = null;
  private readonly channelTime = new Float32Array(4);
  private frameCounter = 0;
  private readonly channelRes = new Float32Array(12);
  private readonly sceneById = new Map<string, SceneSpec>();
  private compileQueue: SceneSpec[] = [];
  private compiling = 0;
  private bloom: Target[] = [];
  private readonly paletteFlat = new Float32Array(12);
  private readonly paramsFlat = new Float32Array(8);
  private readonly rateParamsFlat = new Float32Array(4);
  private width = 1;
  private height = 1;
  private lastResize: [number, number, number] | null = null;
  private sceneScale = 1;
  private sceneW = 0;
  private sceneH = 0;
  private contextLost = false;
  private disposed = false;
  /** Pixel buffer and fence of the colour sample in flight. */
  private colorBuffer: WebGLBuffer | null = null;
  private colorFence: WebGLSync | null = null;
  /** Per-slot scratch: the video bound to each channel this frame. */
  private readonly vidEntries: (VideoEntry | undefined)[] = [undefined, undefined, undefined, undefined];
  private readonly colorPixels = new Uint8Array(4 * COLOR_BLOCK * COLOR_BLOCK * 4);
  private readonly splatPass: SplatPass;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    this.canvas = canvas;
    this.maxImageBytes = options.maxImageBytes ?? 256 * 1024 * 1024;
    this.splatPass = new SplatPass(Math.max(48 * 1024 * 1024, Math.floor(this.maxImageBytes * 0.5)));
    this.maxImageDim = options.maxImageDim ?? 0;
    this.eager = options.eager !== false;
    if (!this.eager) this.warmTransitions = false;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      desynchronized: true,
    });
    this.gl = gl;
    if (!gl) return;
    this.initGl();
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  /** Canvas (output) size in device pixels; the composite runs at this size. */
  resize(width: number, height: number, pixelRatio = 1): void {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width * pixelRatio));
    const h = Math.max(1, Math.round(height * pixelRatio));
    if (w === this.width && h === this.height && this.slots[0].targets) return;
    this.lastResize = [width, height, pixelRatio];
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.layoutScene();
  }

  /** Scene and bloom resolution as a fraction of the canvas (above 1 supersamples). */
  setSceneScale(scale: number): void {
    if (this.disposed || !(scale > 0) || scale === this.sceneScale) return;
    this.sceneScale = scale;
    if (this.slots[0].targets) this.layoutScene();
  }

  /** Scene target size in pixels. */
  get sceneSize(): [number, number] {
    return [this.sceneW, this.sceneH];
  }

  /** The newest GPU timing (scaled passes, composite), once; null without timer queries. */
  takeGpuTiming(): GpuTiming | null {
    return this.timer?.take() ?? null;
  }

  get gpuTimed(): boolean {
    return this.timer?.available ?? false;
  }

  /** Unmasked WebGL2 GPU renderer string when available, else GL_RENDERER. */
  get rendererName(): string {
    return this.glRendererName;
  }

  private initGl(): void {
    const gl = this.gl;
    if (!gl) return;
    this.floatTargets = gl.getExtension('EXT_color_buffer_float') !== null;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile') as ParallelCompile | null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.glRendererName = String(
      (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? '',
    );
    this.bloomFormat = this.floatTargets ? probeBloomFormat(gl) : gl.RGBA8;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    this.vertexShader = compile(gl, gl.VERTEX_SHADER, VERTEX);
    this.composite = this.makeProgram(COMPOSITE);
    this.prefilter = this.makeProgram(BLOOM_PREFILTER);
    this.down = this.makeProgram(BLOOM_DOWN);
    this.up = this.makeProgram(BLOOM_UP);
    this.border = this.makeProgram(BORDER);
    this.copy = this.makeProgram(COPY);
    this.hiZBase = this.makeProgram(DEPTH_HIZ_BASE);
    this.hiZDown = this.makeProgram(DEPTH_HIZ_DOWN);
    this.timer = new GpuTimer(gl);
    this.blackTex = makeBlackTexture(gl);
    this.noiseTex = makeNoiseTexture(gl);
    // Same format as the scene targets: drivers that build a pipeline per target format
    // otherwise compile again on the first real draw, which is the cut.
    this.warmTarget = createTarget(gl, 1, 1, this.floatTargets ? gl.RGBA16F : gl.RGBA8);
    this.ok =
      this.vertexShader !== null &&
      this.composite !== null &&
      this.prefilter !== null &&
      this.down !== null &&
      this.up !== null &&
      this.border !== null &&
      this.copy !== null &&
      this.blackTex !== null;
  }

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.ok = false;
    this.dropGlHandles();
  };

  private readonly onContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.initGl();
    if (this.lastResize) this.resize(...this.lastResize);
    if (this.sceneList) this.prepare(this.sceneList);
  };

  /** Forget every GL handle: the context that owned them is gone. */
  private dropGlHandles(): void {
    this.programs.clear();
    this.prepassPrograms.clear();
    this.transitions.clear();
    this.images.clear();
    this.imageBytes = 0;
    this.splatPass.dropHandles();
    this.clearVideos(false);
    this.bloom = [];
    for (const slot of this.slots) {
      slot.targets = null;
      slot.serial = -1;
      slot.write = 0;
      slot.last = 0;
    }
    this.shownA = null;
    this.mixTarget = null;
    this.warmTarget = null;
    this.prepassTarget = null;
    this.blackTex = null;
    this.noiseTex = null;
    this.vertexShader = null;
    this.composite = null;
    this.prefilter = null;
    this.down = null;
    this.up = null;
    this.border = null;
    this.copy = null;
    this.hiZBase = null;
    this.hiZDown = null;
    this.timer = null;
    this.colorBuffer = null;
    this.colorFence = null;
    this.hiZFbo = null;
    this.frameFences.length = 0;
    this.doneProbe = null;
    this.compilingTransition = null;
    this.compiling = 0;
    this.compileQueue = [];
    this.transitionQueue = [...CORE_TRANSITIONS];
    this.lateTransitions = LATE_TRANSITIONS();
    this.sceneW = 0;
    this.sceneH = 0;
  }

  private layoutScene(): void {
    const gl = this.gl;
    if (!gl || this.disposed || this.contextLost) return;
    const w = Math.max(1, Math.round(this.width * this.sceneScale));
    const h = Math.max(1, Math.round(this.height * this.sceneScale));
    if (w === this.sceneW && h === this.sceneH && this.slots[0].targets) return;
    this.sceneW = w;
    this.sceneH = h;
    const sceneFormat = this.floatTargets ? gl.RGBA16F : gl.RGBA8;
    for (const slot of this.slots) {
      const next: [Target, Target] = [createTarget(gl, w, h, sceneFormat), createTarget(gl, w, h, sceneFormat)];
      if (slot.targets && slot.serial >= 0) {
        // Keep the running scene's picture and feedback history: resample it.
        const from = slot.targets[slot.last];
        for (const t of next) this.resample(gl, from, t);
        slot.write = 0;
        slot.last = 0;
      } else {
        gl.clearColor(0, 0, 0, 0);
        for (const t of next) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
        slot.serial = -1;
        slot.write = 0;
        slot.last = 0;
      }
      if (slot.targets) for (const t of slot.targets) deleteTarget(gl, t);
      slot.targets = next;
    }
    if (this.mixTarget) deleteTarget(gl, this.mixTarget);
    this.mixTarget = createTarget(gl, w, h, sceneFormat);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // Half resolution down to roughly 8 px on the short side: the widest level
    // spans the same fraction of the picture at any output size.
    for (const t of this.bloom) deleteTarget(gl, t);
    this.bloom = [];
    const levels = Math.min(BLOOM_MAX_LEVELS, Math.max(2, Math.floor(Math.log2(Math.min(w, h))) - 3));
    let bw = w;
    let bh = h;
    for (let i = 0; i < levels; i++) {
      bw = Math.max(1, bw >> 1);
      bh = Math.max(1, bh >> 1);
      this.bloom.push(createTarget(gl, bw, bh, this.bloomFormat));
    }
  }

  private resample(gl: WebGL2RenderingContext, from: Target, to: Target): void {
    const p = this.copy!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
    gl.viewport(0, 0, to.w, to.h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.program);
    bindTexture(gl, p, 'src', 0, from.tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Queue every enabled scene for compilation so no cut has to wait for one.
   * `render` calls this itself whenever it is handed a new `scenes` array and
   * then works the queue off a little each frame; call it directly only to
   * start warming up before the first frame. Scene images load on demand.
   */
  prepare(scenes: SceneSpec[]): void {
    if (!this.gl || !this.ok || this.disposed) return;
    this.sceneList = scenes;
    this.sceneById.clear();
    for (const scene of scenes) this.sceneById.set(scene.id, scene);
    for (const [id, entry] of this.programs) {
      const spec = this.sceneById.get(id);
      const preSrc = spec?.prepass?.source ?? '';
      if (!spec || spec.source !== entry.source || preSrc !== entry.prepassSource) this.dropProgram(id, entry);
    }
    this.compileQueue = this.eager
      ? scenes.filter((s) => s.enabled && s.source !== undefined && !this.programs.has(s.id))
      : [];
    this.reorderCompileQueue();
  }

  /**
   * A cue was announced: start compiling its scene and transition now, so the
   * cut does not compile them on the frame it lands.
   */
  prepareCue(sceneId: string, fx: string | undefined): void {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed) return;
    const spec = this.sceneById.get(sceneId);
    if (spec?.splat) this.splatPass.ensureLoaded(gl, spec.splat.url, this.frameCounter);
    const i = this.compileQueue.findIndex((s) => s.id === sceneId);
    if (i > 0) this.compileQueue.unshift(...this.compileQueue.splice(i, 1));
    if (!fx || !TRANSITION_IDS.includes(fx) || this.transitions.has(fx) || this.compilingTransition?.id === fx) return;
    if (!this.parallel) return;
    if (this.compilingTransition) {
      this.lateTransitions = [fx, ...this.lateTransitions.filter((id) => id !== fx)];
      return;
    }
    this.startTransitionCompile(gl, fx, false);
  }

  /** Move these scene ids to the front of the compile queue so the active style warms first. */
  prioritizeScenes(ids: Iterable<string>): void {
    this.prioritySceneIds = new Set(ids);
    this.reorderCompileQueue();
  }

  private reorderCompileQueue(): void {
    if (this.compileQueue.length <= 1 || this.prioritySceneIds.size === 0) return;
    const front: SceneSpec[] = [];
    const rest: SceneSpec[] = [];
    for (const spec of this.compileQueue) {
      if (this.prioritySceneIds.has(spec.id)) front.push(spec);
      else rest.push(spec);
    }
    this.compileQueue = front.concat(rest);
  }

  /**
   * Change the image cache budget and the longest side of a plain picture. A new
   * size limit reloads the images (not the videos) at that size as they are used.
   */
  setImageLimits(maxBytes: number, maxDim: number): void {
    if (maxDim !== this.maxImageDim) {
      this.maxImageDim = maxDim;
      this.dropImages();
    }
    this.maxImageBytes = maxBytes;
    this.splatPass.setBudget(Math.max(48 * 1024 * 1024, Math.floor(maxBytes * 0.5)));
    this.evictOverBudget();
  }

  /**
   * Load these scenes' images ahead of their first cut, one at a time once the
   * shaders are warm, and evict other scenes' images first when the cache is
   * full. An empty list stops preloading.
   */
  setPreload(scenes: SceneSpec[]): void {
    this.preloadUrls.clear();
    this.preloadList = [];
    for (const scene of scenes) {
      for (const image of scene.images ?? []) {
        const url = sceneImageUrl(image);
        if (this.preloadUrls.has(url)) continue;
        this.preloadUrls.add(url);
        this.preloadList.push(image);
      }
    }
  }

  /** Images queued by `setPreload` that are not in the cache yet. */
  get preloadPending(): number {
    let n = 0;
    for (const image of this.preloadList) if (!this.images.get(sceneImageUrl(image))?.done) n++;
    return n;
  }

  private pumpPreload(): void {
    if (this.loadingImages > 0 || !this.warm) return;
    const image = this.preloadList.find((i) => !this.images.has(sceneImageUrl(i)));
    if (!image) return;
    while (this.imageBytes + PRELOAD_ROOM > this.maxImageBytes) {
      if (!this.evictOne(true)) return;
    }
    this.loadImage(image);
  }

  /** True once every image (or splat) of the scene has loaded or failed (also with none). */
  imagesReady(id: string): boolean {
    const spec = this.sceneById.get(id);
    if (spec?.splat && !this.splatPass.isDone(spec.splat.url)) return false;
    return (spec?.images ?? []).every((image) => this.images.get(sceneImageUrl(image))?.done === true);
  }

  /** Delete every cached scene image texture; scenes reload theirs on the next frame. */
  evictImages(): void {
    this.dropImages();
    this.splatPass.evictAll(this.gl);
    this.activeImageUrls.clear();
    this.clearVideos(true);
  }

  private dropImages(): void {
    const gl = this.gl;
    for (const entry of this.images.values()) {
      if (entry.tex && gl) gl.deleteTexture(entry.tex);
      if (entry.hiZTex && gl) gl.deleteTexture(entry.hiZTex);
    }
    this.images.clear();
    this.imageBytes = 0;
  }

  /** Register runtime video clips for scene ids (used alongside still image fallbacks). */
  setSceneVideos(map: Record<string, SceneVideo[]>): void {
    this.videoOverrides.clear();
    for (const [id, list] of Object.entries(map)) {
      if (Array.isArray(list) && list.length > 0) this.videoOverrides.set(id, list);
    }
  }

  private videosFor(spec: SceneSpec): SceneVideo[] | undefined {
    return this.videoOverrides.get(spec.id) ?? spec.videos;
  }

  private clearVideos(deleteTextures: boolean): void {
    const gl = this.gl;
    for (const entry of this.videos.values()) {
      releaseVideoEl(entry.el);
      releaseVideoEl(entry.scanEl);
      entry.scanEl = null;
      if (deleteTextures && gl) {
        if (entry.tex) gl.deleteTexture(entry.tex);
        if (entry.scanTex) gl.deleteTexture(entry.scanTex);
        for (const rt of entry.ring) gl.deleteTexture(rt);
        for (const tt of entry.timeline) if (tt) gl.deleteTexture(tt);
      }
    }
    if (deleteTextures && gl) {
      if (this.videoReadFbo) gl.deleteFramebuffer(this.videoReadFbo);
      if (this.videoDrawFbo) gl.deleteFramebuffer(this.videoDrawFbo);
    }
    this.videoReadFbo = null;
    this.videoDrawFbo = null;
    this.videos.clear();
    this.activeVideoUrls.clear();
  }

  private createSizedTexture(gl: WebGL2RenderingContext, w: number, h: number): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private timelineDims(): { w: number; h: number } {
    return this.maxImageBytes >= 512 * 1024 * 1024 ? { w: 854, h: 480 } : { w: RING_W, h: RING_H };
  }

  private evictIdleTimelines(gl: WebGL2RenderingContext, keepUrl: string): void {
    const withTimeline: [string, VideoEntry][] = [];
    for (const [url, e] of this.videos) {
      if (url !== keepUrl && (e.timelineReady > 0 || e.scanEl)) withTimeline.push([url, e]);
    }
    if (withTimeline.length <= 1) return;
    withTimeline.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (withTimeline.length > 1) {
      const [, victim] = withTimeline.shift()!;
      releaseVideoEl(victim.scanEl);
      victim.scanEl = null;
      if (victim.scanTex) {
        gl.deleteTexture(victim.scanTex);
        victim.scanTex = null;
      }
      for (const tt of victim.timeline) if (tt) gl.deleteTexture(tt);
      victim.timeline = [];
      victim.timelineReady = 0;
      victim.playheadSynced = false;
    }
  }

  private blitVideoTex(
    gl: WebGL2RenderingContext,
    srcTex: WebGLTexture,
    srcW: number,
    srcH: number,
    dstTex: WebGLTexture,
    dstW = RING_W,
    dstH = RING_H,
  ): void {
    if (!this.videoReadFbo) this.videoReadFbo = gl.createFramebuffer();
    if (!this.videoDrawFbo) this.videoDrawFbo = gl.createFramebuffer();
    if (!this.videoReadFbo || !this.videoDrawFbo) return;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.videoReadFbo);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, srcTex, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.videoDrawFbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dstTex, 0);
    gl.blitFramebuffer(0, 0, srcW, srcH, 0, 0, dstW, dstH, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  private initTimelineScanner(gl: WebGL2RenderingContext, entry: VideoEntry, url: string, duration: number, bounce: boolean): void {
    this.evictIdleTimelines(gl, url);
    const dims = this.timelineDims();
    entry.scanDuration = duration;
    entry.scanBounce = bounce;
    entry.timelineW = dims.w;
    entry.timelineH = dims.h;
    entry.timeline = new Array<WebGLTexture | null>(TL_CAP).fill(null);
    entry.timelineReady = 0;
    entry.scanOrder = buildScanOrder(TL_CAP);
    entry.scanCursor = 0;
    entry.scanPendingSlot = -1;
    entry.scanReadySlot = -1;
    const scanEl = document.createElement('video');
    scanEl.muted = true;
    scanEl.playsInline = true;
    scanEl.preload = 'auto';
    scanEl.src = url;
    entry.scanEl = scanEl;
    scanEl.addEventListener('seeked', () => {
      if (entry.scanEl !== scanEl || entry.scanPendingSlot < 0) return;
      entry.scanReadySlot = entry.scanPendingSlot;
      entry.scanPendingSlot = -1;
    });
    scanEl.addEventListener('loadeddata', () => {
      if (entry.scanEl === scanEl) this.seekNextTimelineSlot(entry);
    });
    scanEl.addEventListener('error', () => {
      if (entry.scanEl === scanEl) {
        releaseVideoEl(scanEl);
        entry.scanEl = null;
      }
    });
  }

  private seekNextTimelineSlot(entry: VideoEntry): void {
    const scanEl = entry.scanEl;
    if (!scanEl || scanEl.readyState < 1 || entry.scanPendingSlot >= 0 || entry.scanReadySlot >= 0) return;
    while (entry.scanCursor < entry.scanOrder.length) {
      const slot = entry.scanOrder[entry.scanCursor++];
      if (entry.timeline[slot]) continue;
      entry.scanPendingSlot = slot;
      const frac = entry.scanBounce ? slot / (TL_CAP - 1) : slot / TL_CAP;
      const targetTime = Math.max(0, Math.min(entry.scanDuration - 0.04, frac * entry.scanDuration));
      scanEl.currentTime = targetTime;
      return;
    }
    releaseVideoEl(scanEl);
    entry.scanEl = null;
  }

  private stepTimelineScan(gl: WebGL2RenderingContext, entry: VideoEntry): void {
    const scanEl = entry.scanEl;
    if (!scanEl) return;
    if (entry.scanReadySlot >= 0 && scanEl.readyState >= 2 && scanEl.videoWidth > 0 && scanEl.videoHeight > 0) {
      const slot = entry.scanReadySlot;
      entry.scanReadySlot = -1;
      if (!entry.scanTex) {
        const tex = gl.createTexture();
        if (tex) {
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          entry.scanTex = tex;
        }
      }
      let dst = entry.timeline[slot];
      if (!dst) {
        dst = this.createSizedTexture(gl, entry.timelineW, entry.timelineH);
        if (dst) entry.timeline[slot] = dst;
      }
      if (entry.scanTex && dst) {
        gl.bindTexture(gl.TEXTURE_2D, entry.scanTex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scanEl);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        this.blitVideoTex(gl, entry.scanTex, scanEl.videoWidth, scanEl.videoHeight, dst, entry.timelineW, entry.timelineH);
        entry.timelineReady++;
      }
      this.seekNextTimelineSlot(entry);
      if (!entry.scanEl && entry.scanTex) {
        gl.deleteTexture(entry.scanTex);
        entry.scanTex = null;
      }
    } else if (scanEl.readyState >= 2 && entry.scanPendingSlot < 0 && entry.scanReadySlot < 0) {
      this.seekNextTimelineSlot(entry);
    }
  }

  private captureVideoRing(gl: WebGL2RenderingContext, entry: VideoEntry): void {
    if (this.maxImageBytes <= 32 * 1024 * 1024 || !entry.tex) return;
    const nextHead = (entry.ringHead + 1) % RING_CAP;
    let target = entry.ring[nextHead];
    if (!target) {
      const tex = this.createSizedTexture(gl, RING_W, RING_H);
      if (!tex) return;
      entry.ring[nextHead] = tex;
      target = tex;
    }
    this.blitVideoTex(gl, entry.tex, entry.w, entry.h, target);
    entry.ringHead = nextHead;
    entry.ringCount = Math.min(RING_CAP, entry.ringCount + 1);
  }

  private ringAt(entry: VideoEntry, back: number): WebGLTexture | null {
    if (entry.ringCount === 0 || entry.ringHead < 0) return null;
    const clamped = Math.max(0, Math.min(entry.ringCount - 1, Math.round(back)));
    const idx = ((entry.ringHead - clamped) % RING_CAP + RING_CAP) % RING_CAP;
    return entry.ring[idx] ?? null;
  }

  private ensureVideo(
    gl: WebGL2RenderingContext,
    spec: SceneVideo,
    f: FrameState,
    params: number[],
    allowReverse: boolean,
  ): VideoEntry | undefined {
    if (this.disposed || this.contextLost || typeof document === 'undefined') return undefined;
    const url = spec.url;
    this.activeVideoUrls.add(url);
    let entry = this.videos.get(url);
    if (!entry) {
      const el = document.createElement('video');
      el.muted = true;
      el.loop = true;
      el.playsInline = true;
      el.autoplay = true;
      el.preload = 'auto';
      el.src = url;
      const created: VideoEntry = {
        el,
        tex: null,
        w: 0,
        h: 0,
        ready: false,
        failed: false,
        lastUsed: this.frameCounter,
        lastUploadedTime: -1,
        ring: [],
        ringHead: -1,
        ringCount: 0,
        ringCursor: 0,
        lastCaptureVideoTime: -1,
        lastStepAt: f.now,
        bounceForward: false,
        effectiveRate: 0.4,
        ringBlend: -1,
        playTime: 0,
        playhead: createShowroomPlayhead(0),
        playheadSynced: false,
        scanEl: null,
        scanTex: null,
        scanDuration: 0,
        scanBounce: false,
        timeline: [],
        timelineW: RING_W,
        timelineH: RING_H,
        timelineReady: 0,
        scanOrder: [],
        scanCursor: 0,
        scanPendingSlot: -1,
        scanReadySlot: -1,
        activeTex: null,
        activeW: 0,
        activeH: 0,
        echoTex: null,
        echoW: 0,
        echoH: 0,
      };
      el.addEventListener('error', () => {
        created.failed = true;
      });
      this.videos.set(url, created);
      entry = created;
    }
    entry.lastUsed = this.frameCounter;
    if (entry.failed) return undefined;

    const dt = Math.min(0.1, Math.max(0, f.now - entry.lastStepAt));
    entry.lastStepAt = f.now;
    const rampAmt = allowReverse ? (params[0] ?? 0.8) : 1;
    const reverseAmt = allowReverse ? (params[3] ?? params[2] ?? 0.55) : 0;
    const loopMode = spec.loopMode ?? 'wrap';
    const bounce = loopMode === 'bounce' || loopMode === 'snout';

    if (
      allowReverse &&
      this.maxImageBytes > 64 * 1024 * 1024 &&
      !entry.scanEl &&
      entry.timelineReady === 0 &&
      Number.isFinite(entry.el.duration) &&
      entry.el.duration >= 1.5
    ) {
      this.initTimelineScanner(gl, entry, url, entry.el.duration, bounce);
    }
    if (entry.scanEl) this.stepTimelineScan(gl, entry);

    if (allowReverse && entry.timelineReady >= TL_MIN_READY && entry.scanDuration >= 1.5) {
      if (!entry.playheadSynced) {
        const initTime = loopMode === 'snout' ? entry.scanDuration * 0.5 : entry.el.currentTime || 0;
        entry.playhead = createShowroomPlayhead(initTime);
        entry.playhead.rate = entry.effectiveRate;
        entry.playheadSynced = true;
      }
      if (!entry.el.paused) entry.el.pause();
      stepShowroomPlayhead(entry.playhead, dt, entry.scanDuration, f, rampAmt, reverseAmt, loopMode);
      entry.effectiveRate = entry.playhead.rate;
      entry.playTime = entry.playhead.time;
      const fIdx = bounce
        ? (entry.playhead.time / entry.scanDuration) * (TL_CAP - 1)
        : (entry.playhead.time / entry.scanDuration) * TL_CAP;
      const { tex0, tex1, blend } = findTimelineNeighbors(entry.timeline, fIdx, bounce);
      if (tex0) {
        entry.activeTex = tex0;
        entry.activeW = entry.timelineW;
        entry.activeH = entry.timelineH;
        entry.echoTex = tex1 ?? tex0;
        entry.echoW = entry.timelineW;
        entry.echoH = entry.timelineH;
        entry.ringBlend = blend;
        return entry;
      }
    }

    const target = showroomPlayback(f, rampAmt, reverseAmt, spec.slowRate, spec.burstRate);

    let desiredRate = target.rate;
    if (desiredRate < 0 && entry.ringCount < 4) desiredRate = Math.abs(desiredRate);
    if (desiredRate >= 0) entry.bounceForward = false;
    else if (entry.bounceForward) desiredRate = Math.abs(desiredRate);

    // Smoothly slew rate across fast -> slow -> zero -> reverse -> slow -> fast.
    const onDropSurge = f.sinceDrop >= 0 && f.sinceDrop < 0.22;
    const tau = onDropSurge ? 0.035 : 0.12;
    const slewed =
      dt > 0 ? entry.effectiveRate + (desiredRate - entry.effectiveRate) * (1 - Math.exp(-dt / tau)) : desiredRate;

    const mag = Math.abs(slewed);
    if (slewed < -0.02 && entry.ringCount >= 4) {
      if (!entry.el.paused) entry.el.pause();
      entry.ringCursor += dt * mag * RING_FPS;
      if (entry.ringCursor >= entry.ringCount - 1) {
        entry.ringCursor = entry.ringCount - 1;
        entry.bounceForward = true;
      }
      entry.effectiveRate = slewed;
    } else if (entry.ringCursor > 0.5 && entry.ringCount >= 2) {
      // Catch up forward smoothly through the ring buffer back to the live playhead.
      if (!entry.el.paused) entry.el.pause();
      if (slewed > 0.02) entry.ringCursor = Math.max(0, entry.ringCursor - dt * mag * RING_FPS);
      entry.effectiveRate = slewed;
    } else {
      entry.ringCursor = 0;
      entry.bounceForward = false;
      entry.effectiveRate = slewed;
      const playRate = Math.min(3.8, Math.max(0.08, mag));
      if (Math.abs(entry.el.playbackRate - playRate) > 0.02) entry.el.playbackRate = playRate;
      if (entry.el.paused) void entry.el.play().catch(() => undefined);
    }

    if (entry.el.readyState >= 2 && entry.el.videoWidth > 0 && entry.el.videoHeight > 0) {
      const vw = entry.el.videoWidth;
      const vh = entry.el.videoHeight;
      if (!entry.tex) {
        const tex = gl.createTexture();
        if (!tex) return undefined;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        entry.tex = tex;
      }
      if (entry.ringCursor <= 0.5 && (!entry.ready || entry.w !== vw || entry.h !== vh || entry.el.currentTime !== entry.lastUploadedTime)) {
        gl.bindTexture(gl.TEXTURE_2D, entry.tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.el);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        entry.w = vw;
        entry.h = vh;
        entry.ready = true;
        entry.lastUploadedTime = entry.el.currentTime;
        const vt = entry.el.currentTime;
        const wrapped = vt < entry.lastCaptureVideoTime - 0.1;
        if (entry.lastCaptureVideoTime < 0 || wrapped || vt - entry.lastCaptureVideoTime >= 1 / RING_FPS) {
          entry.lastCaptureVideoTime = vt;
          this.captureVideoRing(gl, entry);
        }
      }
      if (!entry.ready) return undefined;
      entry.playTime = entry.el.currentTime;
      if (entry.ringCursor > 0.5) {
        const base = Math.floor(entry.ringCursor);
        const frac = entry.ringCursor - base;
        const f0 = this.ringAt(entry, base);
        const f1 = this.ringAt(entry, Math.min(entry.ringCount - 1, base + 1));
        entry.activeTex = f0 ?? entry.tex;
        entry.activeW = f0 ? RING_W : entry.w;
        entry.activeH = f0 ? RING_H : entry.h;
        entry.echoTex = f1 ?? entry.activeTex;
        entry.echoW = f1 ? RING_W : entry.activeW;
        entry.echoH = f1 ? RING_H : entry.activeH;
        entry.ringBlend = frac;
      } else {
        entry.activeTex = entry.tex;
        entry.activeW = entry.w;
        entry.activeH = entry.h;
        const echoFrame = entry.ringCount > 4 ? this.ringAt(entry, 4) : null;
        entry.echoTex = echoFrame ?? entry.tex;
        entry.echoW = echoFrame ? RING_W : entry.w;
        entry.echoH = echoFrame ? RING_H : entry.h;
        entry.ringBlend = -1;
      }
      return entry;
    }
    return undefined;
  }

  /** Start loading any image of `spec` that is missing and mark the rest as used now. */
  private ensureImages(spec: SceneSpec): void {
    for (const image of spec.images ?? []) this.ensureImage(image);
  }

  private ensureImage(image: SceneImage): void {
    const url = sceneImageUrl(image);
    this.activeImageUrls.add(url);
    const entry = this.images.get(url);
    if (entry) entry.lastUsed = this.frameCounter;
    else this.loadImage(image);
  }

  private loadImage(image: SceneImage): void {
    const gl = this.gl;
    const url = sceneImageUrl(image);
    if (!gl || this.disposed || this.contextLost || this.images.has(url) || typeof Image === 'undefined') return;
    const entry: ImageEntry = { tex: null, hiZTex: null, hiZW: 0, hiZH: 0, w: 0, h: 0, done: false, bytes: 0, lastUsed: this.frameCounter };
    this.images.set(url, entry);
    this.loadingImages++;
    void this.decodeImage(image)
      .then((source) => {
        if (!source || this.disposed || this.contextLost || this.images.get(url) !== entry || gl.isContextLost()) {
          if (source && 'close' in source) source.close();
          return;
        }
        this.uploadImage(gl, image, entry, source);
      })
      .catch(() => undefined)
      .finally(() => {
        entry.done = true;
        this.loadingImages--;
      });
  }

  /**
   * Decode (and flip, and for a plain picture over `maxImageDim`, shrink) off
   * the main thread where the browser can: the frame that uploads it then only
   * copies pixels. Falls back to an <img> element.
   */
  private async decodeImage(image: SceneImage): Promise<ImageBitmap | HTMLImageElement | HTMLCanvasElement | null> {
    const url = sceneImageUrl(image);
    const data = typeof image !== 'string';
    if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        const options: ImageBitmapOptions = {
          imageOrientation: 'flipY',
          premultiplyAlpha: 'none',
          colorSpaceConversion: data ? 'none' : 'default',
        };
        const bmp = await createImageBitmap(blob, options);
        if (data || this.maxImageDim <= 0 || Math.max(bmp.width, bmp.height) <= this.maxImageDim) return bmp;
        // Already flipped: the resize must not flip again.
        const scale = this.maxImageDim / Math.max(bmp.width, bmp.height);
        const small = await createImageBitmap(bmp, {
          resizeWidth: Math.max(1, Math.round(bmp.width * scale)),
          resizeHeight: Math.max(1, Math.round(bmp.height * scale)),
          resizeQuality: 'high',
          premultiplyAlpha: 'none',
        });
        bmp.close();
        return small;
      } catch {
        // Fall through to the element path.
      }
    }
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    // Data images (depth, mattes) must keep every texel; plain pictures may shrink.
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!data && this.maxImageDim > 0 && Math.max(w, h) > this.maxImageDim && typeof document !== 'undefined') {
      const scale = this.maxImageDim / Math.max(w, h);
      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.round(w * scale));
      off.height = Math.max(1, Math.round(h * scale));
      const ctx = off.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, off.width, off.height);
        return off;
      }
    }
    return img;
  }

  private uploadImage(
    gl: WebGL2RenderingContext,
    image: SceneImage,
    entry: ImageEntry,
    source: ImageBitmap | HTMLImageElement | HTMLCanvasElement,
  ): void {
    const data = typeof image !== 'string';
    const isDepth16 = typeof image !== 'string' && image.encoding === 'depth16';
    const bitmap = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
    const w = bitmap ? source.width : source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const h = bitmap ? source.height : source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    const tex = gl.createTexture();
    if (!tex) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // An ImageBitmap is already flipped and unconverted; WebGL ignores these for it.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !bitmap);
    if (data) gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    if (bitmap) source.close();
    // Mipmaps would round each byte on its own and break the packing.
    if (!data) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, data ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    entry.tex = tex;
    entry.w = w;
    entry.h = h;
    entry.bytes = Math.round(w * h * 4 * (data ? 1 : 1.334));
    if (isDepth16 && this.hiZBase && this.hiZDown) {
      const hiz = this.buildDepthHiZ(gl, tex, w, h);
      if (hiz) {
        entry.hiZTex = hiz.tex;
        entry.hiZW = hiz.w;
        entry.hiZH = hiz.h;
        entry.bytes += hiz.bytes;
      }
    }
    this.imageBytes += entry.bytes;
    this.evictOverBudget();
  }

  /**
   * Build a conservative 8x8 min/max Hi-Z mip pyramid from a `depth16` texture
   * (R = max photo near, G = max plate near, B = min photo near, A = min plate near).
   * Uses temporary scratch targets so no texture is ever read and written at once.
   */
  private buildDepthHiZ(
    gl: WebGL2RenderingContext,
    srcTex: WebGLTexture,
    srcW: number,
    srcH: number,
  ): { tex: WebGLTexture; w: number; h: number; bytes: number } | null {
    const baseProg = this.hiZBase;
    const downProg = this.hiZDown;
    if (!baseProg || !downProg || srcW < 8 || srcH < 8) return null;
    const bw = Math.max(1, Math.ceil(srcW / 8));
    const bh = Math.max(1, Math.ceil(srcH / 8));
    const levels = Math.min(6, Math.max(1, Math.floor(Math.log2(Math.max(bw, bh))) + 1));
    const hiZTex = gl.createTexture();
    if (!hiZTex) return null;
    gl.bindTexture(gl.TEXTURE_2D, hiZTex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, bw, bh);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    if (!this.hiZFbo) this.hiZFbo = gl.createFramebuffer();
    const fbo = this.hiZFbo;
    if (!fbo) {
      gl.deleteTexture(hiZTex);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, hiZTex, 0);
    gl.viewport(0, 0, bw, bh);
    gl.useProgram(baseProg.program);
    bindTexture(gl, baseProg, 'src', 0, srcTex);
    const baseSizeLoc = location(gl, baseProg, 'srcSize');
    if (baseSizeLoc) gl.uniform2i(baseSizeLoc, srcW, srcH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    let lw = bw;
    let lh = bh;
    let totalBytes = bw * bh * 4;
    if (levels > 1) {
      gl.useProgram(downProg.program);
      const downSizeLoc = location(gl, downProg, 'srcSize');
      bindTexture(gl, downProg, 'src', 0, hiZTex);
      for (let lvl = 1; lvl < levels; lvl++) {
        const nw = Math.max(1, lw >> 1);
        const nh = Math.max(1, lh >> 1);
        // Restrict sampling to mip lvl - 1 (texelFetch lod 0 maps to BASE_LEVEL) so attaching mip lvl has no feedback loop.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, lvl - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, lvl - 1);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, hiZTex, lvl);
        gl.viewport(0, 0, nw, nh);
        if (downSizeLoc) gl.uniform2i(downSizeLoc, lw, lh);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        lw = nw;
        lh = nh;
        totalBytes += lw * lh * 4;
      }
      gl.bindTexture(gl.TEXTURE_2D, hiZTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels - 1);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex: hiZTex, w: bw, h: bh, bytes: totalBytes };
  }

  private ensurePrepassTarget(gl: WebGL2RenderingContext, w: number, h: number): Target | null {
    if (this.prepassTarget && this.prepassTarget.w === w && this.prepassTarget.h === h) return this.prepassTarget;
    if (this.prepassTarget) deleteTarget(gl, this.prepassTarget);
    const fmt = this.floatTargets ? gl.RGBA16F : gl.RGBA8;
    this.prepassTarget = createTarget(gl, w, h, fmt);
    return this.prepassTarget;
  }

  private setSceneUniforms(
    gl: WebGL2RenderingContext,
    u: SceneLocations,
    f: FrameState,
    state: SlotState,
    res: Float32Array,
    w: number,
    h: number,
    hiZW: number,
    hiZH: number,
  ): void {
    gl.uniform2f(u.iResolution, w, h);
    gl.uniform1f(u.iTime, f.now);
    gl.uniform1i(u.iFrame, f.frame);
    const lfx = f.liveFx;
    if (lfx?.active && (lfx.panX !== 0 || lfx.panY !== 0)) {
      const mx = (0.5 + lfx.panX * 0.45) * w;
      const my = (0.5 - lfx.panY * 0.45) * h;
      gl.uniform4f(u.iMouse, mx, my, mx, my);
    } else {
      gl.uniform4f(u.iMouse, 0, 0, 0, 0);
    }
    gl.uniform1f(u.iTimeDelta, f.dt);
    if (u.iChannelResolution) gl.uniform3fv(u.iChannelResolution, res);
    if (u.iChannelTime) gl.uniform1fv(u.iChannelTime, this.channelTime);
    if (u.uDepthHiZRes) gl.uniform2f(u.uDepthHiZRes, hiZW, hiZH);
    gl.uniform1f(u.uPhase, f.beatPhase);
    gl.uniform1f(u.uBarPhase, f.barPhase);
    gl.uniform1f(u.uBeat, f.beat);
    gl.uniform1f(u.uDownbeat, f.downbeat);
    gl.uniform1f(u.uKick, f.kick);
    gl.uniform1f(u.uSnare, f.snare);
    gl.uniform1f(u.uMid, f.mid);
    gl.uniform1f(u.uAir, f.air);
    gl.uniform1f(u.uEnergy, f.energy);
    gl.uniform1f(u.uTension, f.tension);
    gl.uniform1i(u.uState, f.state);
    gl.uniform1f(u.uSceneTime, state.time);
    gl.uniform1f(u.uBpm, f.bpm);
    gl.uniform1f(u.uBar, f.bar);
    gl.uniform1f(u.uFlow, state.flow);
    gl.uniform1f(u.uRise, state.rise);
    gl.uniform1f(u.uBeatTime, f.beatTime);
    gl.uniform1f(u.uBarTime, f.barTime);
    gl.uniform1f(u.uPhrasePhase, f.phrasePhase);
    gl.uniform1f(u.uSinceDrop, f.sinceDrop);
    gl.uniform1f(u.uSection, f.section);
    gl.uniform1f(u.uKickPulse, f.kickPulse);
    gl.uniform1f(u.uDropIn, f.dropIn);
    gl.uniform1f(u.uDropConf, f.dropConf);
    gl.uniform1f(u.uAnticipation, f.anticipation);
    if (u.uPalette) gl.uniform3fv(u.uPalette, this.flattenPalette(f.palette));
    if (u.uParams) {
      const flat = this.paramsFlat;
      for (let i = 0; i < 8; i++) {
        const v = state.params[i];
        flat[i] = Number.isFinite(v) ? v : 0.5;
      }
      gl.uniform1fv(u.uParams, flat);
    }
    if (u.uRateParams) {
      const flat = this.rateParamsFlat;
      for (let i = 0; i < 4; i++) {
        const v = state.rateParams[i];
        flat[i] = Number.isFinite(v) ? v : 0.5;
      }
      gl.uniform4fv(u.uRateParams, flat);
    }
    gl.uniform3f(u.uCam, state.cam[0], state.cam[1], state.cam[2]);
  }

  /** Drop images until the cache fits. */
  private evictOverBudget(): void {
    while (this.imageBytes > this.maxImageBytes) if (!this.evictOne(false)) return;
  }

  /**
   * Drop one image: the least recently used outside the preload set, else (unless
   * `unwantedOnly`) the least recently used of it. A decode can finish between
   * frames, so an image a live slot shows, or one the last frame used, is never a
   * victim: evicting it would reload it on the next frame.
   */
  private evictOne(unwantedOnly: boolean): boolean {
    const gl = this.gl;
    if (!gl) return false;
    const candidates: CachedImage[] = [];
    for (const [url, entry] of this.images) {
      if (!entry.tex || this.activeImageUrls.has(url) || entry.lastUsed >= this.frameCounter - 1) continue;
      candidates.push({ url, lastUsed: entry.lastUsed, wanted: this.preloadUrls.has(url) });
    }
    const url = pickVictim(candidates, unwantedOnly);
    const victim = url === null ? undefined : this.images.get(url);
    if (!victim || url === null) return false;
    gl.deleteTexture(victim.tex);
    if (victim.hiZTex) gl.deleteTexture(victim.hiZTex);
    this.imageBytes -= victim.bytes;
    this.images.delete(url);
    return true;
  }

  /** True once every enabled scene (and warmed transition) has been compiled or failed. */
  get warm(): boolean {
    const transitionsDone =
      !this.warmTransitions || (this.transitionQueue.length === 0 && !this.compilingTransition?.core);
    return this.compileQueue.length === 0 && this.compiling === 0 && transitionsDone;
  }

  /**
   * Number of submitted frames still running on the GPU, after reaping any
   * fences that have already signaled. Never blocks.
   */
  gpuInFlight(nowMs = performance.now()): number {
    const gl = this.gl;
    if (!gl || this.disposed || this.contextLost) return 0;
    while (this.frameFences.length > 0) {
      const head = this.frameFences[0];
      const status = gl.clientWaitSync(head.sync, 0, 0);
      if (
        status === gl.ALREADY_SIGNALED ||
        status === gl.CONDITION_SATISFIED ||
        status === gl.WAIT_FAILED ||
        nowMs - head.at > 500
      ) {
        gl.deleteSync(head.sync);
        this.frameFences.shift();
      } else {
        break;
      }
    }
    return this.frameFences.length;
  }

  /**
   * Time the frame just flushed (started at `startedAt`) to GPU completion;
   * read the result with `pollFrameDone`. One probe at a time.
   */
  probeFrameDone(startedAt: number): void {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed || this.contextLost || this.doneProbe) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    this.doneProbe = { sync, at: startedAt };
    gl.flush();
  }

  /**
   * Milliseconds from the probed frame's start to GPU completion once it has
   * completed, null while it runs or with no probe. Never blocks.
   */
  pollFrameDone(nowMs = performance.now()): number | null {
    const gl = this.gl;
    const probe = this.doneProbe;
    if (!gl || !probe || this.disposed || this.contextLost) return null;
    const status = gl.clientWaitSync(probe.sync, 0, 0);
    const done = status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED;
    if (!done && status !== gl.WAIT_FAILED && nowMs - probe.at <= 500) return null;
    gl.deleteSync(probe.sync);
    this.doneProbe = null;
    return done ? nowMs - probe.at : null;
  }

  get probing(): boolean {
    return this.doneProbe !== null;
  }

  /** Push a fence for the frame just rendered and flush commands immediately for low latency. */
  flushFrame(nowMs = performance.now()): void {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed || this.contextLost) return;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) {
      this.frameFences.push({ sync, at: nowMs });
      if (this.frameFences.length > 8) {
        gl.deleteSync(this.frameFences.shift()!.sync);
      }
    }
    gl.flush();
  }

  /** Where a scene's program stands: not started, compiling, ready or failed. */
  sceneStatus(id: string): 'none' | SceneProgram['status'] {
    if (this.sceneById.get(id)?.splat) return 'ready';
    return this.programs.get(id)?.status ?? 'none';
  }

  /** Ids of scenes whose shader failed to compile or link. */
  get failedScenes(): string[] {
    const out: string[] = [];
    for (const [id, entry] of this.programs) if (entry.status === 'failed') out.push(id);
    return out;
  }

  render(f: FrameState, scenes: SceneSpec[]): void {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed) return;
    if (!this.slots[0].targets) this.resize(this.canvas.clientWidth || 640, this.canvas.clientHeight || 360, 1);
    if (scenes !== this.sceneList) this.prepare(scenes);

    this.frameCounter++;
    this.activeImageUrls.clear();
    this.activeVideoUrls.clear();
    this.markActive(f.slotA);
    if (f.slotB) this.markActive(f.slotB);
    for (const [url, entry] of this.videos) {
      if (!this.activeVideoUrls.has(url) && !entry.el.paused) entry.el.pause();
    }
    if (f.slotB) for (const image of transitionImages(f.fx)) this.ensureImage(image);

    const timer = this.timer!;
    this.coldFrame = false;
    timer.begin(this.sceneScale);
    const frozenA = this.lowPower && f.slotB ? (this.slots.find((s) => s.serial === f.slotA.serial && s.targets) ?? null) : null;
    const a = frozenA ?? this.renderSlot(gl, f, f.slotA, true, f.slotB ? f.slotB.serial : -1, null);
    const b = f.slotB ? this.renderSlot(gl, f, f.slotB, false, f.slotA.serial, a) : null;
    this.shownA = a;

    const targetA = a?.targets?.[a.last];
    if (!targetA) {
      timer.end(false);
      this.pumpCompiles(gl);
      if (this.preloadList.length > 0) this.pumpPreload();
      return;
    }
    const targetB = b?.targets?.[b.last] ?? null;
    const scene = targetB && f.mix > 0 ? this.renderTransition(gl, f, targetA, targetB) : targetA;

    // A forecast drop pulls the frame in: closer, tighter, a little drained of colour.
    const ant = f.anticipation;
    const fx = f.liveFx ?? NEUTRAL_LIVE_FX;
    const zoom = (f.zoom > 0.01 ? f.zoom : 1) * (1 + 0.05 * ant) * (1 + 0.45 * fx.zoom + 0.08 * fx.burst);
    const bloomGain = f.bloom + 1.1 * fx.bloomBoost + 0.35 * fx.burst;
    const hasBloom = bloomGain > 0.001;
    if (hasBloom) this.renderBloom(gl, scene, zoom);
    timer.split();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    const p = this.composite!;
    gl.useProgram(p.program);
    bindTexture(gl, p, 'texA', 0, scene.tex);
    bindTexture(gl, p, 'texBloom', 2, hasBloom ? (this.bloom[0]?.tex ?? this.blackTex) : this.blackTex);
    setUniform1f(gl, p, 'uZoom', zoom);
    setUniform1f(gl, p, 'uChroma', 0.004 * f.kick + 0.006 * ant + 0.028 * fx.chroma + 0.014 * fx.burst);
    const primarySplat = Boolean(scenes.find((s) => s.id === f.slotA.id)?.splat) && !f.slotB;
    setUniform1f(gl, p, 'uAnticipation', ant);
    setUniform1f(gl, p, 'uWhiteout', f.whiteout);
    setUniform2f(gl, p, 'uPan', primarySplat ? 0 : fx.panX, primarySplat ? 0 : fx.panY);
    setUniform1f(gl, p, 'uHueShift', fx.hueShift * Math.PI);
    setUniform1f(gl, p, 'uKaleido', fx.kaleido);
    setUniform1f(gl, p, 'uKaleidoSides', fx.kaleidoSides);
    setUniform1f(gl, p, 'uKaleidoAngle', f.beatTime * 0.35);
    setUniform1f(gl, p, 'uGlitch', fx.glitch);
    setUniform1f(gl, p, 'uGlitchTime', f.flashSafety ? f.now : f.beatTime);
    setUniform1f(gl, p, 'uGlitchRate', f.flashSafety ? 2.5 : 16.0);
    setUniform1f(gl, p, 'uGameDim', fx.gameDim);
    setUniform1f(gl, p, 'uBloom', hasBloom ? bloomGain : 0);
    setUniform1f(gl, p, 'uExposure', this.exposure * EXPOSURE_BIAS * f.exposure);
    setUniform1f(gl, p, 'uSaturation', f.saturation * (1 - 0.3 * ant) * (1 + 0.35 * fx.bloomBoost));
    setUniform1f(gl, p, 'uContrast', f.contrast * (1 + 0.18 * fx.glitch));
    setUniform1f(gl, p, 'uStrobe', f.strobe);
    setUniform1f(gl, p, 'uFlash', f.flashBorder ? 0 : f.flash);
    setUniform1f(gl, p, 'uBlackout', f.blackout);
    setUniform1f(gl, p, 'uPaletteMix', this.paletteTint);
    setUniform1f(gl, p, 'uSeed', (f.frame % 64) * 17.31);
    const paletteLoc = location(gl, p, 'uPalette');
    if (paletteLoc) gl.uniform3fv(paletteLoc, this.flattenPalette(f.palette));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (f.flashBorder && f.flash > 0.001) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      const border = this.border!;
      gl.useProgram(border.program);
      setUniform2f(gl, border, 'iResolution', this.width, this.height);
      setUniform1f(gl, border, 'uFlash', f.flash);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
    }
    timer.end(!this.coldFrame);
    // Run background shader compilation and image preloading outside the GPU timer
    // and never during an active crossfade, so cuts stay smooth and timings stay clean.
    if (!f.slotB) this.pumpCompiles(gl);
    if (this.preloadList.length > 0) this.pumpPreload();
  }

  private markActive(state: SlotState): void {
    const spec = this.sceneById.get(state.id);
    if (!spec) return;
    for (const image of spec.images ?? []) this.activeImageUrls.add(sceneImageUrl(image));
    for (const video of this.videosFor(spec) ?? []) this.activeVideoUrls.add(video.url);
  }

  /**
   * Starts reading a 2x2 grid of small blocks from the frame just rendered
   * into a pixel buffer, without waiting for the GPU. Call right after
   * `render`, while the default framebuffer still holds the composite; the
   * result arrives through `takeColors` a frame or two later. A read already
   * in flight is left to finish.
   */
  requestColors(): void {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed || this.colorFence) return;
    const w = this.width;
    const h = this.height;
    if (w < COLOR_BLOCK || h < COLOR_BLOCK) return;
    if (!this.colorBuffer) {
      this.colorBuffer = gl.createBuffer();
      if (!this.colorBuffer) return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.colorBuffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.colorPixels.byteLength, gl.STREAM_READ);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.colorBuffer);
    const blockBytes = COLOR_BLOCK * COLOR_BLOCK * 4;
    let offset = 0;
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const x = Math.max(0, Math.min(w - COLOR_BLOCK, Math.round(((gx + 0.5) * w) / 2 - COLOR_BLOCK / 2)));
        const y = Math.max(0, Math.min(h - COLOR_BLOCK, Math.round(((gy + 0.5) * h) / 2 - COLOR_BLOCK / 2)));
        gl.readPixels(x, y, COLOR_BLOCK, COLOR_BLOCK, gl.RGBA, gl.UNSIGNED_BYTE, offset);
        offset += blockBytes;
      }
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.colorFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  /**
   * The palette (four stops, dark to bright) of the last `requestColors` once
   * the GPU has finished it, once; null while it is in flight, or when the
   * frame was black.
   */
  takeColors(): Palette[] | null {
    const gl = this.gl;
    const fence = this.colorFence;
    if (!gl || !fence || !this.colorBuffer || this.disposed) return null;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return null;
    gl.deleteSync(fence);
    this.colorFence = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.colorBuffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.colorPixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return reducePalette(this.colorPixels);
  }

  /**
   * Mix slot A into slot B through the cut's transition effect; returns the
   * target holding the result. Falls back to the dissolve while the effect's
   * program is missing or broken.
   */
  private renderTransition(gl: WebGL2RenderingContext, f: FrameState, a: Target, b: Target): Target {
    const out = this.mixTarget;
    const p = this.transitionProgram(gl, f.fx) ?? this.transitionProgram(gl, 'dissolve');
    if (!out || !p) return f.mix < 0.5 ? a : b;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.viewport(0, 0, out.w, out.h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.program);
    bindTexture(gl, p, 'texA', 0, a.tex);
    bindTexture(gl, p, 'texB', 1, b.tex);
    const ref = transitionImages(f.fx)[0];
    const image = ref !== undefined ? this.images.get(sceneImageUrl(ref)) : undefined;
    bindTexture(gl, p, 'uImage0', 2, image?.tex ?? this.blackTex);
    setUniform2f(gl, p, 'uImage0Res', image?.tex ? image.w : 0, image?.tex ? image.h : 0);
    setUniform1f(gl, p, 'uProgress', f.mix);
    setUniform1f(gl, p, 'uSpan', f.xfadeBeats);
    setUniform2f(gl, p, 'uResolution', out.w, out.h);
    const seed = f.slotB?.cam ?? f.cam;
    const seedLoc = location(gl, p, 'uSeed');
    if (seedLoc) gl.uniform3f(seedLoc, seed[0], seed[1], seed[2]);
    const paletteLoc = location(gl, p, 'uPalette');
    if (paletteLoc) gl.uniform3fv(paletteLoc, this.flattenPalette(f.palette));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return out;
  }

  /** A transition's program, compiled on first use if the warm-up has not reached it. */
  private transitionProgram(gl: WebGL2RenderingContext, id: string): Program | null {
    const key = TRANSITION_IDS.includes(id) ? id : 'dissolve';
    if (this.compilingTransition?.id === key) this.finishTransitionCompile(gl, true);
    let p = this.transitions.get(key);
    if (p === undefined) {
      this.coldFrame = true;
      p = this.makeProgram(transitionSource(key));
      if (!p) console.error(`autovj: transition "${key}" failed to compile`);
      this.transitions.set(key, p);
      for (const image of transitionImages(key)) if (!this.images.has(sceneImageUrl(image))) this.loadImage(image);
    }
    return p;
  }

  /** Ids of transitions whose shader failed to compile. */
  get failedTransitions(): string[] {
    const out: string[] = [];
    for (const [id, p] of this.transitions) if (p === null) out.push(id);
    return out;
  }

  /** Compile every transition now (tests and tools; the output warms them up over frames). */
  compileTransitions(): void {
    const gl = this.gl;
    if (!gl || !this.ok) return;
    for (const id of TRANSITION_IDS) this.transitionProgram(gl, id);
    this.transitionQueue = [];
  }

  /**
   * Draw one show slot and return the target pair holding its image. The pair
   * follows `SlotState.serial`, so a scene promoted from slot B to slot A keeps
   * its program and feedback history; a scene that starts gets cleared targets.
   * While a program is still compiling in the background the main slot keeps
   * showing its previous picture instead of stalling the frame.
   */
  private renderSlot(
    gl: WebGL2RenderingContext,
    f: FrameState,
    state: SlotState,
    main: boolean,
    otherSerial: number,
    taken: RenderSlot | null,
  ): RenderSlot | null {
    const spec = this.sceneById.get(state.id);
    if (spec) this.ensureImages(spec);
    let slot = this.slots[0].serial === state.serial ? this.slots[0] : this.slots[1].serial === state.serial ? this.slots[1] : null;
    const fallback = main ? this.shownA : null;
    const canHold = slot === null && (!main || (fallback !== null && fallback.serial !== otherSerial));
    const program = spec ? this.sceneProgram(gl, spec, f.now, canHold) : null;
    if (!slot) {
      if (spec && !program && canHold && this.programs.get(spec.id)?.status === 'compiling') return fallback;
      slot = this.slots[0] !== taken && this.slots[0].serial !== otherSerial ? this.slots[0] : this.slots[1];
      if (slot === taken || !slot.targets) return null;
      slot.serial = state.serial;
      slot.write = 0;
      slot.last = 0;
      // Non-feedback scenes overwrite their whole write target and never read the other one.
      if (!spec || spec.feedback) {
        gl.clearColor(0, 0, 0, 0);
        for (const t of slot.targets) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
      }
    }
    if (spec?.splat && slot.targets) {
      const write = slot.targets[1 - slot.write];
      const actorRef = spec.images?.[0];
      const actorImg = actorRef !== undefined ? this.images.get(sceneImageUrl(actorRef)) : undefined;
      this.splatPass.draw(gl, f, state, spec.splat, {
        destFbo: write.fbo,
        width: write.w,
        height: write.h,
        frameCounter: this.frameCounter,
        floatTargets: this.floatTargets,
        renderScale: this.sceneScale,
        noiseTex: this.noiseTex,
        blackTex: this.blackTex,
        actorTex: actorImg?.tex ?? null,
        actorW: actorImg?.w ?? 0,
        actorH: actorImg?.h ?? 0,
        restoreVao: this.vao,
      });
      slot.write = 1 - slot.write;
      slot.last = slot.write;
      return slot;
    }
    if (!spec || !program || !program.program || !program.locations || !slot.targets) return slot;

    const videos = this.videosFor(spec);
    const allowReverse = Boolean(spec.orbitVideo);
    const vidEntries = this.vidEntries;
    for (let idx = 0; idx < 4; idx++) {
      const vidSpec = videos?.[idx];
      vidEntries[idx] = vidSpec ? this.ensureVideo(gl, vidSpec, f, state.params, allowReverse) : undefined;
    }

    const read = slot.targets[slot.write];
    const write = slot.targets[1 - slot.write];
    const u = program.locations;
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    const vid0 = spec.feedback ? undefined : vidEntries[3];
    const ref0 = spec.feedback ? undefined : spec.images?.[3];
    const image0 = ref0 !== undefined ? this.images.get(sceneImageUrl(ref0)) : undefined;
    const chan0Tex = spec.feedback ? read.tex : (vid0?.activeTex ?? image0?.tex ?? this.blackTex);
    gl.bindTexture(gl.TEXTURE_2D, chan0Tex);
    const res = this.channelRes;
    res.fill(0);
    res[0] = vid0?.activeTex ? vid0.activeW : image0?.tex ? image0.w : write.w;
    res[1] = vid0?.activeTex ? vid0.activeH : image0?.tex ? image0.h : write.h;
    res[2] = 1;
    let hiZTex: WebGLTexture | null = null;
    let hiZW = 0;
    let hiZH = 0;
    const chTime = this.channelTime;
    chTime.fill(0);
    for (let i = 1; i < 4; i++) {
      const vid = vidEntries[i - 1];
      const ref = spec.images?.[i - 1];
      const image = ref !== undefined ? this.images.get(sceneImageUrl(ref)) : undefined;
      // Channel 3 doubles as the time-echo trail frame when no explicit channel 3 media exists.
      const echoSource = i === 3 && !vid && !image && vidEntries[0]?.echoTex ? vidEntries[0] : undefined;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, vid?.activeTex ?? image?.tex ?? echoSource?.echoTex ?? this.blackTex);
      if (vid?.activeTex) {
        res[i * 3] = vid.activeW;
        res[i * 3 + 1] = vid.activeH;
        res[i * 3 + 2] = 1;
        chTime[i] = i === 2 ? vid.effectiveRate : vid.el.currentTime;
      } else if (image?.tex) {
        res[i * 3] = image.w;
        res[i * 3 + 1] = image.h;
        res[i * 3 + 2] = 1;
        if (i === 2 && image.hiZTex) {
          hiZTex = image.hiZTex;
          hiZW = image.hiZW;
          hiZH = image.hiZH;
        }
      } else if (echoSource?.echoTex) {
        res[i * 3] = echoSource.echoW;
        res[i * 3 + 1] = echoSource.echoH;
        res[i * 3 + 2] = 1;
        chTime[i] = echoSource.ringBlend;
      }
    }
    if (vidEntries[0]?.activeTex) {
      const dur = vidEntries[0].scanDuration || vidEntries[0].el.duration || 0;
      chTime[0] = dur > 0 && Number.isFinite(dur) ? vidEntries[0].playTime / dur : 0;
      chTime[1] = vidEntries[0].playTime;
      chTime[2] = vidEntries[0].effectiveRate;
      chTime[3] = vidEntries[0].ringBlend;
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, hiZTex ?? this.blackTex);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.noiseTex ?? this.blackTex);

    let prepassTex: WebGLTexture | null = null;
    const pre = program.prepass;
    const preActive =
      program.prepassActiveParam === undefined || (state.params[program.prepassActiveParam] ?? 0) > 0.01;
    if (preActive && pre && pre.status === 'ready' && pre.program && pre.locations && program.prepassW > 0 && program.prepassH > 0) {
      const pt = this.ensurePrepassTarget(gl, program.prepassW, program.prepassH);
      if (pt) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pt.fbo);
        gl.viewport(0, 0, pt.w, pt.h);
        gl.useProgram(pre.program);
        this.setSceneUniforms(gl, pre.locations, f, state, res, pt.w, pt.h, hiZW, hiZH);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        prepassTex = pt.tex;
      }
    }

    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, prepassTex ?? this.blackTex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
    gl.viewport(0, 0, write.w, write.h);
    gl.useProgram(program.program);
    this.setSceneUniforms(gl, u, f, state, res, write.w, write.h, hiZW, hiZH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    slot.write = 1 - slot.write;
    slot.last = slot.write;
    return slot;
  }

  /**
   * The ready program for a scene, or null while it compiles (when `canWait`
   * and the driver compiles in the background) or after it failed.
   */
  private sceneProgram(gl: WebGL2RenderingContext, spec: SceneSpec, now: number, canWait: boolean): SceneProgram | null {
    if (spec.source === undefined) return null;
    let entry = this.programs.get(spec.id);
    if (entry && (entry.source !== spec.source || entry.prepassSource !== (spec.prepass?.source ?? ''))) {
      this.dropProgram(spec.id, entry);
      entry = undefined;
    }
    if (!entry) entry = this.startCompile(gl, spec);
    if (entry.status === 'compiling') {
      if (entry.wantedAt < 0) entry.wantedAt = now;
      const waited = now - entry.wantedAt;
      const force = !this.parallel || !canWait || waited > COMPILE_HOLD || waited < 0;
      this.finishCompile(gl, spec.id, entry, force);
    }
    return entry.status === 'ready' ? entry : null;
  }

  private startCompile(gl: WebGL2RenderingContext, spec: SceneSpec): SceneProgram {
    const pre = spec.prepass;
    const entry: SceneProgram = {
      source: spec.source ?? '',
      prepassSource: pre?.source ?? '',
      prepassW: pre?.width ?? 0,
      prepassH: pre?.height ?? 0,
      prepassActiveParam: pre?.activeParam,
      status: 'failed',
      program: null,
      shader: null,
      locations: null,
      prepass: null,
      wantedAt: -1,
    };
    this.programs.set(spec.id, entry);
    const shader = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!shader || !program || !this.vertexShader) return entry;
    gl.shaderSource(shader, wrapScene(entry.source));
    gl.compileShader(shader);
    gl.attachShader(program, this.vertexShader);
    gl.attachShader(program, shader);
    gl.linkProgram(program);
    entry.program = program;
    entry.shader = shader;
    if (pre && pre.source && pre.width > 0 && pre.height > 0) {
      let shared = this.prepassPrograms.get(pre.source);
      if (!shared) {
        shared = { source: pre.source, status: 'failed', program: null, shader: null, locations: null };
        const pShader = gl.createShader(gl.FRAGMENT_SHADER);
        const pProgram = gl.createProgram();
        if (pShader && pProgram) {
          gl.shaderSource(pShader, wrapScene(pre.source));
          gl.compileShader(pShader);
          gl.attachShader(pProgram, this.vertexShader);
          gl.attachShader(pProgram, pShader);
          gl.linkProgram(pProgram);
          shared.program = pProgram;
          shared.shader = pShader;
          shared.status = 'compiling';
        }
        this.prepassPrograms.set(pre.source, shared);
      }
      entry.prepass = shared;
    }
    entry.status = 'compiling';
    this.compiling++;
    return entry;
  }

  /** Resolve a compiling program if it is done, or block on it when `force`. */
  private finishCompile(gl: WebGL2RenderingContext, id: string, entry: SceneProgram, force: boolean): void {
    const program = entry.program;
    if (entry.status !== 'compiling' || !program) return;
    if (!force && this.parallel) {
      if (!gl.getProgramParameter(program, this.parallel.COMPLETION_STATUS_KHR)) return;
      if (entry.prepass && entry.prepass.status === 'compiling' && entry.prepass.program) {
        if (!gl.getProgramParameter(entry.prepass.program, this.parallel.COMPLETION_STATUS_KHR)) return;
      }
    }
    this.compiling--;
    this.coldFrame = true;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = (entry.shader && gl.getShaderInfoLog(entry.shader)) || gl.getProgramInfoLog(program);
      console.error(`autovj: scene "${id}" failed to compile`, log);
      if (entry.shader) gl.deleteShader(entry.shader);
      gl.deleteProgram(program);
      entry.program = null;
      entry.shader = null;
      entry.prepass = null;
      entry.status = 'failed';
      return;
    }
    if (entry.shader) gl.deleteShader(entry.shader);
    entry.shader = null;
    const pre = entry.prepass;
    if (pre && pre.status === 'compiling' && pre.program) {
      const preProg = pre.program;
      if (!gl.getProgramParameter(preProg, gl.LINK_STATUS)) {
        const log = (pre.shader && gl.getShaderInfoLog(pre.shader)) || gl.getProgramInfoLog(preProg);
        console.error(`autovj: scene "${id}" prepass failed to compile`, log);
        if (pre.shader) gl.deleteShader(pre.shader);
        gl.deleteProgram(preProg);
        pre.program = null;
        pre.shader = null;
        pre.status = 'failed';
      } else {
        if (pre.shader) gl.deleteShader(pre.shader);
        pre.shader = null;
        const pLocs = {} as SceneLocations;
        for (const name of SCENE_UNIFORMS) pLocs[name] = gl.getUniformLocation(preProg, name);
        pre.locations = pLocs;
        pre.status = 'ready';
        gl.useProgram(preProg);
        gl.uniform1i(pLocs.iChannel0, 0);
        gl.uniform1i(pLocs.iChannel1, 1);
        gl.uniform1i(pLocs.iChannel2, 2);
        gl.uniform1i(pLocs.iChannel3, 3);
        gl.uniform1i(pLocs.uDepthHiZ, 4);
        gl.uniform1i(pLocs.uPrepass, 5);
        gl.uniform1i(pLocs.uNoise, 6);
      }
    }
    const locations = {} as SceneLocations;
    for (const name of SCENE_UNIFORMS) locations[name] = gl.getUniformLocation(program, name);
    entry.locations = locations;
    entry.status = 'ready';
    gl.useProgram(program);
    gl.uniform1i(locations.iChannel0, 0);
    gl.uniform1i(locations.iChannel1, 1);
    gl.uniform1i(locations.iChannel2, 2);
    gl.uniform1i(locations.iChannel3, 3);
    gl.uniform1i(locations.uDepthHiZ, 4);
    gl.uniform1i(locations.uPrepass, 5);
    gl.uniform1i(locations.uNoise, 6);
    // One throwaway pixel: drivers that defer code generation to the first
    // draw do it here instead of on the cut.
    if (this.warmTarget) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.warmTarget.fbo);
      gl.viewport(0, 0, 1, 1);
      for (let i = 0; i < 7; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, this.blackTex);
      }
      gl.uniform2f(locations.iResolution, 1, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pre = entry.prepass;
      if (pre && pre.status === 'ready' && pre.program && pre.locations) {
        gl.useProgram(pre.program);
        gl.uniform2f(pre.locations.iResolution, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
  }

  /** Start compiling a transition asynchronously via KHR_parallel_shader_compile. */
  private startTransitionCompile(gl: WebGL2RenderingContext, id: string, core: boolean): void {
    const key = TRANSITION_IDS.includes(id) ? id : 'dissolve';
    if (this.transitions.has(key) || !this.vertexShader) return;
    const shader = gl.createShader(gl.FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!shader || !program) {
      if (shader) gl.deleteShader(shader);
      if (program) gl.deleteProgram(program);
      this.transitions.set(key, null);
      return;
    }
    gl.shaderSource(shader, transitionSource(key));
    gl.compileShader(shader);
    gl.attachShader(program, this.vertexShader);
    gl.attachShader(program, shader);
    gl.linkProgram(program);
    this.compilingTransition = { id: key, program, shader, core };
  }

  /** Finish an async transition compile if ready (or force it), and warm its pipeline into warmTarget. */
  private finishTransitionCompile(gl: WebGL2RenderingContext, force: boolean): boolean {
    const pending = this.compilingTransition;
    if (!pending) return false;
    if (!force && this.parallel && !gl.getProgramParameter(pending.program, this.parallel.COMPLETION_STATUS_KHR)) {
      return false;
    }
    this.compilingTransition = null;
    this.coldFrame = true;
    if (!gl.getProgramParameter(pending.program, gl.LINK_STATUS)) {
      console.error(`autovj: transition "${pending.id}" failed to compile`, gl.getShaderInfoLog(pending.shader) || gl.getProgramInfoLog(pending.program));
      gl.deleteShader(pending.shader);
      gl.deleteProgram(pending.program);
      this.transitions.set(pending.id, null);
      return true;
    }
    gl.deleteShader(pending.shader);
    const p: Program = { program: pending.program, uniforms: new Map() };
    this.transitions.set(pending.id, p);
    for (const image of transitionImages(pending.id)) if (!this.images.has(sceneImageUrl(image))) this.loadImage(image);
    if (this.warmTarget) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.warmTarget.fbo);
      gl.viewport(0, 0, 1, 1);
      gl.useProgram(p.program);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return true;
  }

  /** Advance ahead-of-time compilation by a bounded amount of work (at most one warm draw per frame). */
  private pumpCompiles(gl: WebGL2RenderingContext): void {
    let finishedOne = false;
    if (this.compiling > 0) {
      for (const [id, entry] of this.programs) {
        if (entry.status !== 'compiling') continue;
        this.finishCompile(gl, id, entry, !this.parallel);
        if ((entry.status as SceneProgram['status']) !== 'compiling') {
          finishedOne = true;
          break;
        }
      }
    }
    if (!finishedOne && this.compilingTransition) {
      finishedOne = this.finishTransitionCompile(gl, !this.parallel);
    }
    // Warm core transitions asynchronously once the scenes are done; rarer
    // transitions compile on demand so background linking never stalls live frames.
    if (
      !finishedOne &&
      this.compileQueue.length === 0 &&
      this.compiling === 0 &&
      this.warmTransitions &&
      !this.compilingTransition &&
      this.transitionQueue.length > 0
    ) {
      while (this.transitionQueue.length > 0 && !this.compilingTransition) {
        const nextId = this.transitionQueue.shift()!;
        if (this.transitions.has(nextId)) continue;
        this.startTransitionCompile(gl, nextId, true);
        if (!this.parallel && this.compilingTransition) this.finishTransitionCompile(gl, true);
      }
    }
    // The rest only with a background compiler: a blocking one would stall a live frame each time.
    if (
      !finishedOne &&
      this.parallel &&
      this.warm &&
      this.eager &&
      this.warmTransitions &&
      !this.compilingTransition &&
      this.lateTransitions.length > 0
    ) {
      while (this.lateTransitions.length > 0 && !this.compilingTransition) {
        const nextId = this.lateTransitions.shift()!;
        if (!this.transitions.has(nextId)) this.startTransitionCompile(gl, nextId, false);
      }
    }
    const limit = this.parallel ? PARALLEL_COMPILES : 1;
    let started = 0;
    while (this.compileQueue.length > 0 && this.compiling < limit && started < 1) {
      const spec = this.compileQueue.shift()!;
      if (this.programs.has(spec.id)) continue;
      const entry = this.startCompile(gl, spec);
      started++;
      if (!this.parallel) this.finishCompile(gl, spec.id, entry, true);
    }
  }

  private dropProgram(id: string, entry: SceneProgram): void {
    const gl = this.gl;
    if (entry.status === 'compiling') this.compiling--;
    if (gl && entry.shader) gl.deleteShader(entry.shader);
    if (gl && entry.program) gl.deleteProgram(entry.program);
    this.programs.delete(id);
  }

  private flattenPalette(palette: FrameState['palette']): Float32Array {
    const flat = this.paletteFlat;
    for (let i = 0; i < 4; i++) {
      const c = palette[i];
      flat[i * 3] = c ? c[0] : 0.5;
      flat[i * 3 + 1] = c ? c[1] : 0.5;
      flat[i * 3 + 2] = c ? c[2] : 0.5;
    }
    return flat;
  }

  private renderBloom(gl: WebGL2RenderingContext, a: Target, zoom: number): void {
    const levels = this.bloom.length;
    if (levels < 2) return;
    gl.disable(gl.BLEND);
    const prefilter = this.prefilter!;
    const first = this.bloom[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, first.fbo);
    gl.viewport(0, 0, first.w, first.h);
    gl.useProgram(prefilter.program);
    bindTexture(gl, prefilter, 'texA', 0, a.tex);
    setUniform2f(gl, prefilter, 'texel', 1 / a.w, 1 / a.h);
    setUniform1f(gl, prefilter, 'uZoom', zoom > 0.01 ? zoom : 1);
    setUniform1f(gl, prefilter, 'uThreshold', BLOOM_THRESHOLD);
    setUniform1f(gl, prefilter, 'uKnee', BLOOM_KNEE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const down = this.down!;
    gl.useProgram(down.program);
    for (let i = 1; i < levels; i++) {
      const src = this.bloom[i - 1];
      const dst = this.bloom[i];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
      bindTexture(gl, down, 'src', 0, src.tex);
      setUniform2f(gl, down, 'texel', 1 / src.w, 1 / src.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Each level is added onto the finer one; the gains make the finest level
    // end up as a normalised sum (weights BLOOM_SPREAD^level / total).
    let total = 0;
    for (let i = 0; i < levels; i++) total += BLOOM_SPREAD ** i;
    const up = this.up!;
    gl.useProgram(up.program);
    gl.enable(gl.BLEND);
    gl.blendColor(1 / total, 1 / total, 1 / total, 1);
    for (let i = levels - 1; i > 0; i--) {
      const src = this.bloom[i];
      const dst = this.bloom[i - 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
      // The last step also scales what is already in level 0 by 1/total.
      if (i === 1) gl.blendFunc(gl.ONE, gl.CONSTANT_COLOR);
      else gl.blendFunc(gl.ONE, gl.ONE);
      bindTexture(gl, up, 'src', 0, src.tex);
      setUniform2f(gl, up, 'texel', 1 / src.w, 1 / src.h);
      setUniform1f(gl, up, 'uGain', i === 1 ? BLOOM_SPREAD / total : BLOOM_SPREAD);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
  }

  /** Link a fragment shader against the shared vertex shader; null on any failure. */
  private makeProgram(fs: string): Program | null {
    const gl = this.gl;
    if (!gl || !this.vertexShader) return null;
    const f = compile(gl, gl.FRAGMENT_SHADER, fs);
    if (!f) return null;
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(f);
      return null;
    }
    gl.attachShader(program, this.vertexShader);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('autovj: link failed', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }
    return { program, uniforms: new Map() };
  }

  /**
   * Release every GL object and stop listening for context events; the renderer
   * is unusable afterwards. `loseContext` also drops the context itself.
   */
  dispose(loseContext = false): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ok = false;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    const gl = this.gl;
    if (!gl) return;
    this.timer?.dispose();
    this.timer = null;
    if (this.colorFence) gl.deleteSync(this.colorFence);
    this.colorFence = null;
    for (const f of this.frameFences) gl.deleteSync(f.sync);
    this.frameFences.length = 0;
    if (this.doneProbe) gl.deleteSync(this.doneProbe.sync);
    this.doneProbe = null;
    if (this.hiZFbo) gl.deleteFramebuffer(this.hiZFbo);
    this.hiZFbo = null;
    if (this.compilingTransition) {
      gl.deleteShader(this.compilingTransition.shader);
      gl.deleteProgram(this.compilingTransition.program);
      this.compilingTransition = null;
    }
    if (this.colorBuffer) gl.deleteBuffer(this.colorBuffer);
    this.colorBuffer = null;
    for (const t of this.bloom) deleteTarget(gl, t);
    this.bloom = [];
    for (const slot of this.slots) {
      if (slot.targets) for (const t of slot.targets) deleteTarget(gl, t);
      slot.targets = null;
      slot.serial = -1;
    }
    if (this.mixTarget) deleteTarget(gl, this.mixTarget);
    this.mixTarget = null;
    if (this.warmTarget) deleteTarget(gl, this.warmTarget);
    this.warmTarget = null;
    if (this.prepassTarget) deleteTarget(gl, this.prepassTarget);
    this.prepassTarget = null;
    for (const entry of this.programs.values()) {
      if (entry.shader) gl.deleteShader(entry.shader);
      if (entry.program) gl.deleteProgram(entry.program);
    }
    this.programs.clear();
    for (const pre of this.prepassPrograms.values()) {
      if (pre.shader) gl.deleteShader(pre.shader);
      if (pre.program) gl.deleteProgram(pre.program);
    }
    this.prepassPrograms.clear();
    this.splatPass.dispose(gl);
    for (const p of this.transitions.values()) if (p) gl.deleteProgram(p.program);
    this.transitions.clear();
    for (const p of [this.composite, this.prefilter, this.down, this.up, this.border, this.copy, this.hiZBase, this.hiZDown]) {
      if (p) gl.deleteProgram(p.program);
    }
    this.composite = null;
    this.prefilter = null;
    this.down = null;
    this.up = null;
    this.border = null;
    this.copy = null;
    this.hiZBase = null;
    this.hiZDown = null;
    if (this.vertexShader) gl.deleteShader(this.vertexShader);
    this.vertexShader = null;
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.vao = null;
    if (this.blackTex) gl.deleteTexture(this.blackTex);
    this.blackTex = null;
    if (this.noiseTex) gl.deleteTexture(this.noiseTex);
    this.noiseTex = null;
    for (const entry of this.images.values()) {
      if (entry.tex) gl.deleteTexture(entry.tex);
      if (entry.hiZTex) gl.deleteTexture(entry.hiZTex);
    }
    this.images.clear();
    this.imageBytes = 0;
    this.clearVideos(true);
    this.compiling = 0;
    if (loseContext) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Pick the bloom target format once: R11F_G11F_B10F when renderable, else RGBA16F. */
function probeBloomFormat(gl: WebGL2RenderingContext): number {
  const probe = createTarget(gl, 4, 4, gl.R11F_G11F_B10F);
  gl.bindFramebuffer(gl.FRAMEBUFFER, probe.fbo);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  deleteTarget(gl, probe);
  return complete ? gl.R11F_G11F_B10F : gl.RGBA16F;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('autovj: shader compile failed', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function location(gl: WebGL2RenderingContext, p: Program, name: string): WebGLUniformLocation | null {
  let loc = p.uniforms.get(name);
  if (loc === undefined) {
    loc = gl.getUniformLocation(p.program, name);
    p.uniforms.set(name, loc);
  }
  return loc;
}

function setUniform1f(gl: WebGL2RenderingContext, p: Program, name: string, v: number): void {
  const loc = location(gl, p, name);
  if (loc) gl.uniform1f(loc, v);
}

function setUniform2f(gl: WebGL2RenderingContext, p: Program, name: string, x: number, y: number): void {
  const loc = location(gl, p, name);
  if (loc) gl.uniform2f(loc, x, y);
}

function bindTexture(
  gl: WebGL2RenderingContext,
  p: Program,
  name: string,
  unit: number,
  tex: WebGLTexture | null,
): void {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const loc = location(gl, p, name);
  if (loc) gl.uniform1i(loc, unit);
}

function createTarget(gl: WebGL2RenderingContext, w: number, h: number, internalFormat: number): Target {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) {
    if (tex) gl.deleteTexture(tex);
    if (fbo) gl.deleteFramebuffer(fbo);
    throw new Error('WebGL: could not allocate a render target');
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

function deleteTarget(gl: WebGL2RenderingContext, t: Target): void {
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

function makeBlackTexture(gl: WebGL2RenderingContext): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/** Tileable 256x256 4-channel periodic smooth value noise (8, 16, 32, 24 cycles) for cheap volumetric fog/haze/clouds. */
function makeNoiseTexture(gl: WebGL2RenderingContext): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const freqs = [8, 16, 32, 24];
  const seeds = [11, 37, 73, 131];
  for (let c = 0; c < 4; c++) {
    const f = freqs[c]!;
    const s = seeds[c]!;
    const grid = new Float32Array(f * f);
    for (let gy = 0; gy < f; gy++) {
      for (let gx = 0; gx < f; gx++) {
        let h = Math.imul(gx * 374761393 + gy * 668265263 + s * 1442695041, 1274126177) >>> 0;
        h ^= h >>> 16;
        h = Math.imul(h, 2246822519) >>> 0;
        h ^= h >>> 13;
        grid[gy * f + gx] = (h >>> 0) / 4294967295;
      }
    }
    const step = f / N;
    for (let y = 0; y < N; y++) {
      const fy = y * step;
      const y0 = Math.floor(fy) % f;
      const y1 = (y0 + 1) % f;
      const ty = fy - Math.floor(fy);
      const sy = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      const row0 = y0 * f;
      const row1 = y1 * f;
      for (let x = 0; x < N; x++) {
        const fx = x * step;
        const x0 = Math.floor(fx) % f;
        const x1 = (x0 + 1) % f;
        const tx = fx - Math.floor(fx);
        const sx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
        const v00 = grid[row0 + x0]!;
        const v10 = grid[row0 + x1]!;
        const v01 = grid[row1 + x0]!;
        const v11 = grid[row1 + x1]!;
        const v0 = v00 + (v10 - v00) * sx;
        const v1 = v01 + (v11 - v01) * sx;
        data[(y * N + x) * 4 + c] = Math.round((v0 + (v1 - v0) * sy) * 255);
      }
    }
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return tex;
}
