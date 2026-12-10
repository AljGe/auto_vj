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
import { sceneImageUrl, type FrameState, type SceneImage, type SceneSpec, type SlotState } from '../engine/showState';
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
import { reducePalette } from './sample';

export interface RendererOptions {
  /** Total bytes of decoded scene images kept in GPU textures (default 128 MiB). */
  maxImageBytes?: number;
  /** Longest side a plain picture is downsampled to; 0 keeps the source size. */
  maxImageDim?: number;
}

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

interface ParallelCompile {
  COMPLETION_STATUS_KHR: number;
}

/** Bloom gain per level relative to the level below it (wider = a bit stronger). */
const BLOOM_SPREAD = 1.15;
const BLOOM_THRESHOLD = 0.55;
const BLOOM_KNEE = 0.45;
const BLOOM_MAX_LEVELS = 8;
/** Compiles in flight at once when the driver compiles in the background. */
const PARALLEL_COMPILES = 2;
/** Longest a cut waits on a background compile before it is forced (seconds). */
const COMPILE_HOLD = 0.4;
/** ACES places scene 0.18 below display 0.18; this pre-gain puts it back. */
const EXPOSURE_BIAS = 1.46;

export class Renderer {
  private readonly gl: WebGL2RenderingContext | null;
  ok = false;
  /** Linear gain before the tonemap; 1 keeps mid grey where scenes put it. */
  exposure = 1;
  /** How far colours are pulled to the director palette by luminance, 0..1. */
  paletteTint = 0.2;
  /** Compile transition programs ahead of use; off for renderers that never cut. */
  warmTransitions = true;
  private readonly canvas: HTMLCanvasElement;
  private readonly maxImageBytes: number;
  private readonly maxImageDim: number;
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
  private transitionQueue: string[] = [...TRANSITION_IDS];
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
  private frameCounter = 0;
  private readonly channelRes = new Float32Array(12);
  private readonly sceneById = new Map<string, SceneSpec>();
  private compileQueue: SceneSpec[] = [];
  private compiling = 0;
  private bloom: Target[] = [];
  private readonly paletteFlat = new Float32Array(12);
  private readonly paramsFlat = new Float32Array(8);
  private width = 1;
  private height = 1;
  private lastResize: [number, number, number] | null = null;
  private sceneScale = 1;
  private sceneW = 0;
  private sceneH = 0;
  private contextLost = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}) {
    this.canvas = canvas;
    this.maxImageBytes = options.maxImageBytes ?? 256 * 1024 * 1024;
    this.maxImageDim = options.maxImageDim ?? 0;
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

  private initGl(): void {
    const gl = this.gl;
    if (!gl) return;
    this.floatTargets = gl.getExtension('EXT_color_buffer_float') !== null;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile') as ParallelCompile | null;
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
    this.warmTarget = createTarget(gl, 1, 1, gl.RGBA8);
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
    this.compiling = 0;
    this.compileQueue = [];
    this.transitionQueue = [...TRANSITION_IDS];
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
    this.compileQueue = scenes.filter((s) => s.enabled && s.source !== undefined && !this.programs.has(s.id));
  }

  /** True once every image of the scene has loaded or failed (also with none). */
  imagesReady(id: string): boolean {
    const spec = this.sceneById.get(id);
    return (spec?.images ?? []).every((image) => this.images.get(sceneImageUrl(image))?.done === true);
  }

  /** Delete every cached scene image texture; scenes reload theirs on the next frame. */
  evictImages(): void {
    const gl = this.gl;
    for (const entry of this.images.values()) {
      if (entry.tex && gl) gl.deleteTexture(entry.tex);
      if (entry.hiZTex && gl) gl.deleteTexture(entry.hiZTex);
    }
    this.images.clear();
    this.activeImageUrls.clear();
    this.imageBytes = 0;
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
    const data = typeof image !== 'string';
    const isDepth16 = typeof image !== 'string' && image.encoding === 'depth16';
    if (!gl || this.disposed || this.contextLost || this.images.has(url) || typeof Image === 'undefined') return;
    const entry: ImageEntry = { tex: null, hiZTex: null, hiZW: 0, hiZH: 0, w: 0, h: 0, done: false, bytes: 0, lastUsed: this.frameCounter };
    this.images.set(url, entry);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    img
      .decode()
      .then(() => {
        if (this.disposed || this.contextLost || this.images.get(url) !== entry) return;
        const tex = gl.createTexture();
        if (!tex || gl.isContextLost()) return;
        let source: TexImageSource = img;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        // Data images (depth, mattes) must keep every texel; plain pictures may shrink.
        if (!data && this.maxImageDim > 0 && Math.max(w, h) > this.maxImageDim && typeof document !== 'undefined') {
          const scale = this.maxImageDim / Math.max(w, h);
          const dw = Math.max(1, Math.round(w * scale));
          const dh = Math.max(1, Math.round(h * scale));
          const off = document.createElement('canvas');
          off.width = dw;
          off.height = dh;
          const ctx = off.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, dw, dh);
            source = off;
            w = dw;
            h = dh;
          }
        }
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        if (data) gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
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
      })
      .catch(() => undefined)
      .finally(() => {
        entry.done = true;
      });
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
    let prev = createTarget(gl, bw, bh, gl.RGBA8);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev.fbo);
    gl.viewport(0, 0, bw, bh);
    gl.useProgram(baseProg.program);
    bindTexture(gl, baseProg, 'src', 0, srcTex);
    const baseSizeLoc = location(gl, baseProg, 'srcSize');
    if (baseSizeLoc) gl.uniform2i(baseSizeLoc, srcW, srcH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, hiZTex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, bw, bh);

    let lw = bw;
    let lh = bh;
    let totalBytes = bw * bh * 4;
    for (let lvl = 1; lvl < levels; lvl++) {
      const nw = Math.max(1, lw >> 1);
      const nh = Math.max(1, lh >> 1);
      const next = createTarget(gl, nw, nh, gl.RGBA8);
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
      gl.viewport(0, 0, nw, nh);
      gl.useProgram(downProg.program);
      bindTexture(gl, downProg, 'src', 0, prev.tex);
      const downSizeLoc = location(gl, downProg, 'srcSize');
      if (downSizeLoc) gl.uniform2i(downSizeLoc, lw, lh);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, hiZTex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, lvl, 0, 0, 0, 0, nw, nh);
      deleteTarget(gl, prev);
      prev = next;
      lw = nw;
      lh = nh;
      totalBytes += lw * lh * 4;
    }
    deleteTarget(gl, prev);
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
    gl.uniform4f(u.iMouse, 0, 0, 0, 0);
    gl.uniform1f(u.iTimeDelta, f.dt);
    if (u.iChannelResolution) gl.uniform3fv(u.iChannelResolution, res);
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
    gl.uniform3f(u.uCam, state.cam[0], state.cam[1], state.cam[2]);
  }

  /**
   * Drop least-recently-used images until the cache fits. A decode can finish
   * between frames, so an image a live slot shows, or one the last frame used,
   * is never a victim: evicting it would reload it on the next frame.
   */
  private evictOverBudget(): void {
    const gl = this.gl;
    if (!gl) return;
    while (this.imageBytes > this.maxImageBytes) {
      let victimUrl: string | null = null;
      let victim: ImageEntry | null = null;
      for (const [url, entry] of this.images) {
        if (!entry.tex || this.activeImageUrls.has(url) || entry.lastUsed >= this.frameCounter - 1) continue;
        if (!victim || entry.lastUsed < victim.lastUsed) {
          victimUrl = url;
          victim = entry;
        }
      }
      if (!victim || victimUrl === null) return;
      gl.deleteTexture(victim.tex);
      if (victim.hiZTex) gl.deleteTexture(victim.hiZTex);
      this.imageBytes -= victim.bytes;
      this.images.delete(victimUrl);
    }
  }

  /** True once every enabled scene has been compiled (or has failed). */
  get warm(): boolean {
    return this.compileQueue.length === 0 && this.compiling === 0;
  }

  /** Where a scene's program stands: not started, compiling, ready or failed. */
  sceneStatus(id: string): 'none' | SceneProgram['status'] {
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
    for (const state of [f.slotA, f.slotB]) {
      if (!state) continue;
      const spec = this.sceneById.get(state.id);
      for (const image of spec?.images ?? []) this.activeImageUrls.add(sceneImageUrl(image));
    }
    if (f.slotB) for (const image of transitionImages(f.fx)) this.ensureImage(image);

    const timer = this.timer!;
    timer.begin(this.sceneScale);
    const a = this.renderSlot(gl, f, f.slotA, true, f.slotB ? f.slotB.serial : -1, null);
    const b = f.slotB ? this.renderSlot(gl, f, f.slotB, false, f.slotA.serial, a) : null;
    this.shownA = a;
    this.pumpCompiles(gl);

    const targetA = a?.targets?.[a.last];
    if (!targetA) {
      timer.end(false);
      return;
    }
    const targetB = b?.targets?.[b.last] ?? null;
    const scene = targetB && f.mix > 0 ? this.renderTransition(gl, f, targetA, targetB) : targetA;

    // A forecast drop pulls the frame in: closer, tighter, a little drained of colour.
    const ant = f.anticipation;
    const zoom = (f.zoom > 0.01 ? f.zoom : 1) * (1 + 0.05 * ant);
    this.renderBloom(gl, scene, zoom);
    timer.split();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    const p = this.composite!;
    gl.useProgram(p.program);
    bindTexture(gl, p, 'texA', 0, scene.tex);
    bindTexture(gl, p, 'texBloom', 2, this.bloom[0]?.tex ?? this.blackTex);
    setUniform1f(gl, p, 'uZoom', zoom);
    setUniform1f(gl, p, 'uChroma', 0.004 * f.kick + 0.006 * ant);
    setUniform1f(gl, p, 'uAnticipation', ant);
    setUniform1f(gl, p, 'uWhiteout', f.whiteout);
    setUniform1f(gl, p, 'uBloom', f.bloom);
    setUniform1f(gl, p, 'uExposure', this.exposure * EXPOSURE_BIAS);
    setUniform1f(gl, p, 'uSaturation', f.saturation * (1 - 0.3 * ant));
    setUniform1f(gl, p, 'uContrast', f.contrast);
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
    timer.end();
  }

  /**
   * Reads a 2x2 grid of small blocks from the last rendered frame and reduces
   * them to four palette stops, dark to bright. Call right after `render`,
   * while the default framebuffer still holds the composite; returns null when
   * there is no frame or it is black.
   */
  sampleColors(): Palette[] | null {
    const gl = this.gl;
    if (!gl || !this.ok || this.disposed) return null;
    const w = this.width;
    const h = this.height;
    const size = 16;
    if (w < size || h < size) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const block = new Uint8Array(size * size * 4);
    const pixels = new Uint8Array(block.length * 4);
    let offset = 0;
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const x = Math.max(0, Math.min(w - size, Math.round(((gx + 0.5) * w) / 2 - size / 2)));
        const y = Math.max(0, Math.min(h - size, Math.round(((gy + 0.5) * h) / 2 - size / 2)));
        gl.readPixels(x, y, size, size, gl.RGBA, gl.UNSIGNED_BYTE, block);
        pixels.set(block, offset);
        offset += block.length;
      }
    }
    return reducePalette(pixels);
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
    let p = this.transitions.get(key);
    if (p === undefined) {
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
      gl.clearColor(0, 0, 0, 0);
      for (const t of slot.targets) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
    }
    if (!spec || !program || !program.program || !program.locations || !slot.targets) return slot;

    const read = slot.targets[slot.write];
    const write = slot.targets[1 - slot.write];
    const u = program.locations;
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    const ref0 = spec.feedback ? undefined : spec.images?.[3];
    const image0 = ref0 !== undefined ? this.images.get(sceneImageUrl(ref0)) : undefined;
    gl.bindTexture(gl.TEXTURE_2D, spec.feedback ? read.tex : (image0?.tex ?? this.blackTex));
    const res = this.channelRes;
    res.fill(0);
    res[0] = image0?.tex ? image0.w : write.w;
    res[1] = image0?.tex ? image0.h : write.h;
    res[2] = 1;
    let hiZTex: WebGLTexture | null = null;
    let hiZW = 0;
    let hiZH = 0;
    for (let i = 1; i < 4; i++) {
      const ref = spec.images?.[i - 1];
      const image = ref !== undefined ? this.images.get(sceneImageUrl(ref)) : undefined;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, image?.tex ?? this.blackTex);
      if (image?.tex) {
        res[i * 3] = image.w;
        res[i * 3 + 1] = image.h;
        res[i * 3 + 2] = 1;
        if (i === 2 && image.hiZTex) {
          hiZTex = image.hiZTex;
          hiZW = image.hiZW;
          hiZH = image.hiZH;
        }
      }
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
    }
  }

  /** Advance ahead-of-time compilation by a bounded amount of work. */
  private pumpCompiles(gl: WebGL2RenderingContext): void {
    if (this.compiling > 0) {
      for (const [id, entry] of this.programs) {
        if (entry.status === 'compiling') this.finishCompile(gl, id, entry, !this.parallel);
      }
    }
    // Transitions are small; one a frame once the scenes are done.
    if (this.compileQueue.length === 0 && this.compiling === 0 && this.warmTransitions && this.transitionQueue.length > 0) {
      this.transitionProgram(gl, this.transitionQueue.shift()!);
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
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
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
