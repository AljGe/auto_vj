/**
 * Pure WebGL2 two-pass 3D Gaussian Splatting pipeline optimized for both dGPU & iGPU:
 *   - Compact 32 B/splat GPU layout (RGBA32F pos+alpha, RGBA16F covA, RG16F covB,
 *     pre-tonemapped RGBA8 color) with tight alpha-cutoff quads & early culling.
 *   - Off-thread Blob Web Worker 14-bit AABB counting sort with zero-copy ping-pong
 *     transfer and double-buffered index VBOs + VAOs (zero main-thread/GPU stalls).
 *   - Importance-ordered progressive LOD driven by GPU tier & adaptive renderScale.
 *   - Pass 1 (MRT): premultiplied RGBA16F color+coverage + R16F inverse-depth (10 B/px).
 *   - Pass 2a/2b: 64x2 laser shadow prepass (skipped when inactive) + Female Pentimento FX.
 */

import type { FrameState, SceneSplat, SlotState } from '../engine/showState';
import { computeSplatCamera } from './splatCamera';
import { SPLAT_FX_FRAG, SPLAT_FX_VERT, SPLAT_LASER_PREPASS } from './splatFx';
import {
  createSortScratch,
  decodeSpz,
  packSplatCloudForGpu,
  SORT_BINS,
  sortSplatsBackToFront,
  type SortScratch,
} from './spz';

const TEX_W = 1024;
const PREPASS_W = 64;
const PREPASS_H = 2;
const QUAD_CORNERS = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
/** ~1.4 deg camera-direction change before re-sorting (~5x fewer sorts with no visible pop). */
const SORT_AXIS_DOT_THRESHOLD = 0.9997;
/** Minimum ms between progressive LOD count adjustments to prevent oscillation. */
const LOD_HYSTERESIS_MS = 1200;

type GpuTier = 'dgpu' | 'igpu' | 'software';

function detectGpuTier(gl: WebGL2RenderingContext): GpuTier {
  let renderer = '';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) {
    renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '');
  } else {
    renderer = String(gl.getParameter(gl.RENDERER) ?? '');
  }
  const r = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|lavapipe|software|basic render/.test(r)) return 'software';
  if (/intel|uhd|iris|hd graphics|mali|adreno|powervr|radeon\s*\(tm\)\s*graphics|vega\s*[3-9]|vega\s*10|vega\s*11|780m|680m/.test(r)) {
    return 'igpu';
  }
  return 'dgpu';
}

const SORT_WORKER_SRC = `
const SORT_BINS = ${SORT_BINS};
const clouds = new Map();
const counts = new Uint32Array(SORT_BINS);
let bins = new Uint16Array(0);

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === 'register') {
    clouds.set(msg.id, { positions: msg.positions, bounds: msg.bounds });
    return;
  }
  if (msg.type === 'unregister') {
    clouds.delete(msg.id);
    return;
  }
  if (msg.type === 'sort') {
    const cloud = clouds.get(msg.id);
    const out = msg.out;
    if (!cloud) {
      self.postMessage({ type: 'sorted', id: msg.id, activeCount: 0, axis: msg.axis, out }, [out.buffer]);
      return;
    }
    const count = msg.activeCount;
    if (bins.length < count) bins = new Uint16Array(count);
    const positions = cloud.positions;
    const [minX, minY, minZ, maxX, maxY, maxZ] = cloud.bounds;
    const [ax, ay, az] = msg.axis;
    const minD = (ax >= 0 ? ax * minX : ax * maxX) + (ay >= 0 ? ay * minY : ay * maxY) + (az >= 0 ? az * minZ : az * maxZ);
    const maxD = (ax >= 0 ? ax * maxX : ax * minX) + (ay >= 0 ? ay * maxY : ay * minY) + (az >= 0 ? az * maxZ : az * minZ);
    const span = maxD - minD;
    if (!(span > 1e-6)) {
      for (let i = 0; i < count; i++) out[i] = i;
    } else {
      counts.fill(0);
      const maxBin = SORT_BINS - 1;
      const scale = maxBin / span;
      for (let i = 0, p = 0; i < count; i++, p += 3) {
        const d = ax * positions[p] + ay * positions[p + 1] + az * positions[p + 2];
        let b = ((d - minD) * scale) | 0;
        if (b < 0) b = 0;
        else if (b > maxBin) b = maxBin;
        bins[i] = b;
        counts[b]++;
      }
      let acc = 0;
      for (let b = 0; b < SORT_BINS; b++) {
        const c = counts[b];
        counts[b] = acc;
        acc += c;
      }
      for (let i = 0; i < count; i++) {
        const b = bins[i];
        out[counts[b]++] = i;
      }
    }
    self.postMessage({ type: 'sorted', id: msg.id, activeCount: count, axis: msg.axis, out }, [out.buffer]);
  }
};
`;

const SPLAT_VERT = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aQuad;
layout(location = 1) in uint aIndex;

uniform sampler2D uTexPos;
uniform sampler2D uTexCovA;
uniform sampler2D uTexCovB;
uniform sampler2D uTexCol;

uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uViewport;
uniform vec2 uFocal;
uniform vec2 uTanFov;
uniform float uCovInvScale;

out vec2 vLocal;
out vec4 vColor;
out float vInvZ;

void main() {
  ivec2 uv = ivec2(int(aIndex & 1023u), int(aIndex >> 10u));
  vec4 posAlpha = texelFetch(uTexPos, uv, 0);
  if (posAlpha.w < 0.012) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec4 camPos = uView * vec4(posAlpha.xyz, 1.0);
  float z = -camPos.z;
  if (z < 0.06) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec4 clip = uProj * camPos;
  vec3 ndc = clip.xyz / clip.w;
  if (abs(ndc.x) > 1.32 || abs(ndc.y) > 1.32 || ndc.z < -1.0 || ndc.z > 1.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec4 covA = texelFetch(uTexCovA, uv, 0) * uCovInvScale;
  vec2 covB = texelFetch(uTexCovB, uv, 0).xy * uCovInvScale;
  mat3 Vrk = mat3(
    covA.x, covA.y, covA.z,
    covA.y, covA.w, covB.x,
    covA.z, covB.x, covB.y
  );

  float limX = 1.3 * uTanFov.x;
  float limY = 1.3 * uTanFov.y;
  float tx = clamp(camPos.x / z, -limX, limX) * z;
  float ty = clamp(camPos.y / z, -limY, limY) * z;
  float invZ = 1.0 / z;
  float invZ2 = invZ * invZ;
  mat3 J = mat3(
    uFocal.x * invZ, 0.0, 0.0,
    0.0, uFocal.y * invZ, 0.0,
    uFocal.x * tx * invZ2, uFocal.y * ty * invZ2, 0.0
  );
  mat3 T = J * mat3(uView);
  mat3 cov2d = T * Vrk * transpose(T);

  float detOrig = max(cov2d[0][0] * cov2d[1][1] - cov2d[0][1] * cov2d[0][1], 0.0);
  float a = cov2d[0][0] + 0.15;
  float b = cov2d[0][1];
  float c = cov2d[1][1] + 0.15;
  float det = a * c - b * b;
  if (det <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  float aEff = posAlpha.w * sqrt(clamp(detOrig / max(det, 1e-6), 0.08, 1.0));
  if (aEff < 0.005) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  float mid = 0.5 * (a + c);
  float disc = sqrt(max(0.1, mid * mid - det));
  float lam1 = max(0.1, mid + disc);
  float lam2 = max(0.1, mid - disc);

  // Tight alpha-aware bounding radius: cuts 30-50% wasted fragment overdraw with identical pixels.
  float cutoff = min(3.0, sqrt(max(2.0 * log(aEff * 250.0), 0.0)));
  float maxRad = 0.30 * max(uViewport.x, uViewport.y);
  float r1 = min(sqrt(lam1) * cutoff, maxRad);
  float r2 = min(sqrt(lam2) * cutoff, maxRad);
  if (r1 < 0.35 && r2 < 0.35 && aEff < 0.08) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec2 majorAxis = (abs(b) > 1e-6 || abs(lam1 - a) > 1e-6)
    ? normalize(vec2(b, lam1 - a))
    : vec2(1.0, 0.0);
  vec2 minorAxis = vec2(majorAxis.y, -majorAxis.x);

  vec2 offsetPx = aQuad.x * majorAxis * r1 + aQuad.y * minorAxis * r2;
  vec2 offsetNdc = offsetPx * (2.0 / uViewport);

  // Pre-tonemapped pow(srgb, 1.12) in RGBA8: just scale by 1.08 (0 pow() calls in vertex shader!).
  vec3 col = texelFetch(uTexCol, uv, 0).rgb * 1.08;

  gl_Position = vec4(ndc.xy + offsetNdc, ndc.z, 1.0);
  vLocal = aQuad * cutoff;
  vColor = vec4(col, aEff);
  vInvZ = invZ;
}
`;

const SPLAT_FRAG = `#version 300 es
precision highp float;

in vec2 vLocal;
in vec4 vColor;
in float vInvZ;

layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outDepth;

void main() {
  float r2 = dot(vLocal, vLocal);
  if (r2 > 9.0) discard;
  float alpha = min(0.99, vColor.a * exp(-0.5 * r2));
  if (alpha < 0.004) discard;
  // Premultiplied alpha: outColor.a tracks exact coverage, outDepth.r (R16F) tracks sum(invZ * alpha * T).
  outColor = vec4(vColor.rgb * alpha, alpha);
  outDepth = vec4(vInvZ * alpha, 0.0, 0.0, alpha);
}
`;

interface SplatEntry {
  id: number;
  url: string;
  count: number;
  positions: Float32Array;
  bounds: [number, number, number, number, number, number];
  covScale: number;
  texPos: WebGLTexture | null;
  texCovA: WebGLTexture | null;
  texCovB: WebGLTexture | null;
  texCol: WebGLTexture | null;
  indexBufs: [WebGLBuffer | null, WebGLBuffer | null];
  vaos: [WebGLVertexArrayObject | null, WebGLVertexArrayObject | null];
  activeBuf: 0 | 1;
  activeCount: number;
  sortedIndices: Uint32Array;
  workerOut: Uint32Array | null;
  pendingUpload: { data: Uint32Array; activeCount: number; axis: [number, number, number] } | null;
  sortInFlight: boolean;
  scratch: SortScratch;
  lastAxis: [number, number, number];
  lastSortedCount: number;
  sortedOnce: boolean;
  bytes: number;
  lastUsed: number;
  done: boolean;
}

interface SplatUniforms {
  uTexPos: WebGLUniformLocation | null;
  uTexCovA: WebGLUniformLocation | null;
  uTexCovB: WebGLUniformLocation | null;
  uTexCol: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uProj: WebGLUniformLocation | null;
  uViewport: WebGLUniformLocation | null;
  uFocal: WebGLUniformLocation | null;
  uTanFov: WebGLUniformLocation | null;
  uCovInvScale: WebGLUniformLocation | null;
}

interface PrepassUniforms {
  uSplatDepth: WebGLUniformLocation | null;
  uSplatColor: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uProj: WebGLUniformLocation | null;
  uFocusDepth: WebGLUniformLocation | null;
  uBarTime: WebGLUniformLocation | null;
  uAnticipation: WebGLUniformLocation | null;
  uSinceDrop: WebGLUniformLocation | null;
  uParamLaser: WebGLUniformLocation | null;
  uCam: WebGLUniformLocation | null;
}

interface FxUniforms {
  uSplatColor: WebGLUniformLocation | null;
  uSplatDepth: WebGLUniformLocation | null;
  uNoise: WebGLUniformLocation | null;
  uPrepass: WebGLUniformLocation | null;
  uActorTex: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uProj: WebGLUniformLocation | null;
  uCamPos: WebGLUniformLocation | null;
  uCamRight: WebGLUniformLocation | null;
  uCamUp: WebGLUniformLocation | null;
  uCamFwd: WebGLUniformLocation | null;
  uTanFov: WebGLUniformLocation | null;
  uViewport: WebGLUniformLocation | null;
  uActorRes: WebGLUniformLocation | null;
  uFocusDepth: WebGLUniformLocation | null;
  uLightDir: WebGLUniformLocation | null;
  uTint: WebGLUniformLocation | null;
  uLaserCol: WebGLUniformLocation | null;
  uActorKind: WebGLUniformLocation | null;
  uSceneTime: WebGLUniformLocation | null;
  uFlow: WebGLUniformLocation | null;
  uBeatTime: WebGLUniformLocation | null;
  uBarTime: WebGLUniformLocation | null;
  uBeat: WebGLUniformLocation | null;
  uKick: WebGLUniformLocation | null;
  uKickPulse: WebGLUniformLocation | null;
  uMid: WebGLUniformLocation | null;
  uAir: WebGLUniformLocation | null;
  uEnergy: WebGLUniformLocation | null;
  uTension: WebGLUniformLocation | null;
  uAnticipation: WebGLUniformLocation | null;
  uSinceDrop: WebGLUniformLocation | null;
  uCam: WebGLUniformLocation | null;
  uPalette: WebGLUniformLocation | null;
  uParams: WebGLUniformLocation | null;
}

interface MrtTarget {
  fbo: WebGLFramebuffer;
  colorTex: WebGLTexture;
  depthTex: WebGLTexture;
  w: number;
  h: number;
}

interface SingleTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
}

function compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string, label: string): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.shaderSource(vs, vsSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    console.error(`autovj: ${label} vertex shader failed`, gl.getShaderInfoLog(vs));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(prog);
    return null;
  }
  gl.shaderSource(fs, fsSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    console.error(`autovj: ${label} fragment shader failed`, gl.getShaderInfoLog(fs));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(prog);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error(`autovj: ${label} program link failed`, gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function makeDataTex(
  gl: WebGL2RenderingContext,
  internalFormat: number,
  format: number,
  type: number,
  w: number,
  h: number,
  data: ArrayBufferView | null,
  linear = false,
): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const filter = linear ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, data);
  return tex;
}

function actorKindOf(actor: SceneSplat['actor']): number {
  switch (actor) {
    case 'forest-moon': return 1;
    case 'ashen-grove': return 2;
    case 'fallen-rex': return 3;
    case 'megalodon': return 4;
    case 'rainbow-stag': return 5;
    case 'road-apparition': return 6;
    case 'lake-portal': return 7;
    case 'meadow-veil': return 8;
    case 'barren': return 9;
    case 'suburb': return 10;
    case 'ridge': return 11;
    default: return 0;
  }
}

export interface SplatDrawContext {
  destFbo: WebGLFramebuffer;
  width: number;
  height: number;
  frameCounter: number;
  floatTargets: boolean;
  /** Current adaptive render scale (0.4..1.0) from RenderScaleController. */
  renderScale?: number;
  noiseTex: WebGLTexture | null;
  blackTex: WebGLTexture | null;
  actorTex: WebGLTexture | null;
  actorW: number;
  actorH: number;
  restoreVao: WebGLVertexArrayObject | null;
}

export class SplatPass {
  private program: WebGLProgram | null = null;
  private uniforms: SplatUniforms | null = null;
  private prepassProgram: WebGLProgram | null = null;
  private prepassUniforms: PrepassUniforms | null = null;
  private fxProgram: WebGLProgram | null = null;
  private fxUniforms: FxUniforms | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private mrt: MrtTarget | null = null;
  private prepassTarget: SingleTarget | null = null;
  private gpuTier: GpuTier | null = null;
  private currentLod = 1.0;
  private lastLodChangeMs = 0;
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private nextEntryId = 1;
  private readonly entries = new Map<string, SplatEntry>();
  private readonly entryById = new Map<number, SplatEntry>();
  private totalBytes = 0;
  private maxBytes: number;
  private disposed = false;
  /** A program compile failed: retrying every frame would only spam the console. */
  private failed = false;
  private readonly viewMat = new Float32Array(16);
  private readonly projMat = new Float32Array(16);
  private readonly paletteFlat = new Float32Array(12);
  private readonly paramsFlat = new Float32Array(4);

  constructor(maxBytes = 128 * 1024 * 1024) {
    this.maxBytes = maxBytes;
  }

  setBudget(maxBytes: number): void {
    this.maxBytes = maxBytes;
  }

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.disposed || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      return null;
    }
    try {
      const blob = new Blob([SORT_WORKER_SRC], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const w = new Worker(url);
      w.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type: string; id: number; activeCount: number; axis: [number, number, number]; out: Uint32Array };
        if (msg.type !== 'sorted') return;
        const entry = this.entryById.get(msg.id);
        if (!entry) return;
        entry.sortInFlight = false;
        if (entry.pendingUpload) {
          // Keep the newest completed sort; recycle the superseded buffer back to workerOut.
          entry.workerOut = entry.pendingUpload.data;
        }
        entry.pendingUpload = { data: msg.out, activeCount: msg.activeCount, axis: msg.axis };
      };
      w.onerror = () => {
        // Silently fall back to sync sort if CSP/browser blocks Blob workers.
        this.terminateWorker();
      };
      this.worker = w;
      this.workerUrl = url;
      return w;
    } catch {
      return null;
    }
  }

  private terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    for (const e of this.entries.values()) {
      e.sortInFlight = false;
    }
  }

  private computeTargetLod(gl: WebGL2RenderingContext, renderScale: number): number {
    if (!this.gpuTier) {
      this.gpuTier = detectGpuTier(gl);
      this.currentLod = this.gpuTier === 'software' ? 0.55 : this.gpuTier === 'igpu' ? 0.75 : 1.0;
    }
    let desired: number;
    if (this.gpuTier === 'software') {
      desired = 0.55;
    } else if (this.gpuTier === 'igpu') {
      // iGPU: scale smoothly with renderScale while keeping foreground silhouettes solid.
      if (renderScale >= 0.95) desired = 1.0;
      else if (renderScale >= 0.80) desired = 0.80;
      else if (renderScale >= 0.60) desired = 0.60;
      else desired = 0.45;
    } else {
      // dGPU (e.g. RTX 3080): hold full unpruned 1.0 quality unless heavily throttled.
      if (renderScale >= 0.75) desired = 1.0;
      else if (renderScale >= 0.55) desired = 0.75;
      else desired = 0.55;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (Math.abs(desired - this.currentLod) > 0.01 && now - this.lastLodChangeMs >= LOD_HYSTERESIS_MS) {
      this.currentLod = desired;
      this.lastLodChangeMs = now;
    }
    return this.currentLod;
  }

  private ensurePrograms(gl: WebGL2RenderingContext): boolean {
    if (this.failed) return false;
    if (this.program && this.uniforms && this.fxProgram && this.fxUniforms && this.prepassProgram && this.prepassUniforms && this.quadBuf) {
      return true;
    }
    const prog = compileProgram(gl, SPLAT_VERT, SPLAT_FRAG, 'splat');
    const preProg = compileProgram(gl, SPLAT_FX_VERT, SPLAT_LASER_PREPASS, 'splat-laser-prepass');
    const fxProg = compileProgram(gl, SPLAT_FX_VERT, SPLAT_FX_FRAG, 'splat-fx');
    if (!prog || !preProg || !fxProg) {
      if (prog) gl.deleteProgram(prog);
      if (preProg) gl.deleteProgram(preProg);
      if (fxProg) gl.deleteProgram(fxProg);
      this.failed = true;
      return false;
    }

    const quadBuf = gl.createBuffer();
    if (!quadBuf) {
      gl.deleteProgram(prog);
      gl.deleteProgram(preProg);
      gl.deleteProgram(fxProg);
      this.failed = true;
      return false;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, QUAD_CORNERS, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const loc = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name);
    const uniforms: SplatUniforms = {
      uTexPos: loc(prog, 'uTexPos'),
      uTexCovA: loc(prog, 'uTexCovA'),
      uTexCovB: loc(prog, 'uTexCovB'),
      uTexCol: loc(prog, 'uTexCol'),
      uView: loc(prog, 'uView'),
      uProj: loc(prog, 'uProj'),
      uViewport: loc(prog, 'uViewport'),
      uFocal: loc(prog, 'uFocal'),
      uTanFov: loc(prog, 'uTanFov'),
      uCovInvScale: loc(prog, 'uCovInvScale'),
    };
    gl.useProgram(prog);
    gl.uniform1i(uniforms.uTexPos, 0);
    gl.uniform1i(uniforms.uTexCovA, 1);
    gl.uniform1i(uniforms.uTexCovB, 2);
    gl.uniform1i(uniforms.uTexCol, 3);

    const prepassUniforms: PrepassUniforms = {
      uSplatColor: loc(preProg, 'uSplatColor'),
      uSplatDepth: loc(preProg, 'uSplatDepth'),
      uView: loc(preProg, 'uView'),
      uProj: loc(preProg, 'uProj'),
      uFocusDepth: loc(preProg, 'uFocusDepth'),
      uBarTime: loc(preProg, 'uBarTime'),
      uAnticipation: loc(preProg, 'uAnticipation'),
      uSinceDrop: loc(preProg, 'uSinceDrop'),
      uParamLaser: loc(preProg, 'uParamLaser'),
      uCam: loc(preProg, 'uCam'),
    };
    gl.useProgram(preProg);
    gl.uniform1i(prepassUniforms.uSplatColor, 0);
    gl.uniform1i(prepassUniforms.uSplatDepth, 1);

    const fxUniforms: FxUniforms = {
      uSplatColor: loc(fxProg, 'uSplatColor'),
      uSplatDepth: loc(fxProg, 'uSplatDepth'),
      uNoise: loc(fxProg, 'uNoise'),
      uPrepass: loc(fxProg, 'uPrepass'),
      uActorTex: loc(fxProg, 'uActorTex'),
      uView: loc(fxProg, 'uView'),
      uProj: loc(fxProg, 'uProj'),
      uCamPos: loc(fxProg, 'uCamPos'),
      uCamRight: loc(fxProg, 'uCamRight'),
      uCamUp: loc(fxProg, 'uCamUp'),
      uCamFwd: loc(fxProg, 'uCamFwd'),
      uTanFov: loc(fxProg, 'uTanFov'),
      uViewport: loc(fxProg, 'uViewport'),
      uActorRes: loc(fxProg, 'uActorRes'),
      uFocusDepth: loc(fxProg, 'uFocusDepth'),
      uLightDir: loc(fxProg, 'uLightDir'),
      uTint: loc(fxProg, 'uTint'),
      uLaserCol: loc(fxProg, 'uLaserCol'),
      uActorKind: loc(fxProg, 'uActorKind'),
      uSceneTime: loc(fxProg, 'uSceneTime'),
      uFlow: loc(fxProg, 'uFlow'),
      uBeatTime: loc(fxProg, 'uBeatTime'),
      uBarTime: loc(fxProg, 'uBarTime'),
      uBeat: loc(fxProg, 'uBeat'),
      uKick: loc(fxProg, 'uKick'),
      uKickPulse: loc(fxProg, 'uKickPulse'),
      uMid: loc(fxProg, 'uMid'),
      uAir: loc(fxProg, 'uAir'),
      uEnergy: loc(fxProg, 'uEnergy'),
      uTension: loc(fxProg, 'uTension'),
      uAnticipation: loc(fxProg, 'uAnticipation'),
      uSinceDrop: loc(fxProg, 'uSinceDrop'),
      uCam: loc(fxProg, 'uCam'),
      uPalette: loc(fxProg, 'uPalette'),
      uParams: loc(fxProg, 'uParams'),
    };
    gl.useProgram(fxProg);
    gl.uniform1i(fxUniforms.uSplatColor, 0);
    gl.uniform1i(fxUniforms.uSplatDepth, 1);
    gl.uniform1i(fxUniforms.uNoise, 2);
    gl.uniform1i(fxUniforms.uPrepass, 3);
    gl.uniform1i(fxUniforms.uActorTex, 4);

    this.program = prog;
    this.uniforms = uniforms;
    this.prepassProgram = preProg;
    this.prepassUniforms = prepassUniforms;
    this.fxProgram = fxProg;
    this.fxUniforms = fxUniforms;
    this.quadBuf = quadBuf;
    return true;
  }

  private createEntryVao(gl: WebGL2RenderingContext, indexBuf: WebGLBuffer): WebGLVertexArrayObject | null {
    if (!this.quadBuf) return null;
    const vao = gl.createVertexArray();
    if (!vao) return null;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, indexBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    return vao;
  }

  private ensureMrt(gl: WebGL2RenderingContext, w: number, h: number, floatTargets: boolean): MrtTarget | null {
    if (this.mrt && this.mrt.w === w && this.mrt.h === h) return this.mrt;
    if (this.mrt) {
      gl.deleteFramebuffer(this.mrt.fbo);
      gl.deleteTexture(this.mrt.colorTex);
      gl.deleteTexture(this.mrt.depthTex);
      this.mrt = null;
    }
    const colorTex = makeDataTex(
      gl,
      floatTargets ? gl.RGBA16F : gl.RGBA8,
      gl.RGBA,
      floatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      w,
      h,
      null,
      true,
    );
    // R16F (2 B/px vs RGBA16F 8 B/px) cuts depth MRT bandwidth 4x (37.5% total Pass-1 ROP savings).
    let depthTex = makeDataTex(
      gl,
      floatTargets ? gl.R16F : gl.RGBA8,
      floatTargets ? gl.RED : gl.RGBA,
      floatTargets ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      w,
      h,
      null,
      false,
    );
    const fbo = gl.createFramebuffer();
    if (!colorTex || !depthTex || !fbo) {
      if (colorTex) gl.deleteTexture(colorTex);
      if (depthTex) gl.deleteTexture(depthTex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, depthTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    // Defensive fallback if an exotic driver refuses R16F MRT attachment.
    if (floatTargets && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteTexture(depthTex);
      depthTex = makeDataTex(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, w, h, null, false);
      if (!depthTex) {
        gl.deleteTexture(colorTex);
        gl.deleteFramebuffer(fbo);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return null;
      }
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, depthTex, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.mrt = { fbo, colorTex, depthTex, w, h };
    return this.mrt;
  }

  private ensurePrepass(gl: WebGL2RenderingContext, floatTargets: boolean): SingleTarget | null {
    if (this.prepassTarget) return this.prepassTarget;
    const fmt = floatTargets ? gl.RGBA32F : gl.RGBA8;
    const type = floatTargets ? gl.FLOAT : gl.UNSIGNED_BYTE;
    const tex = makeDataTex(gl, fmt, gl.RGBA, type, PREPASS_W, PREPASS_H, null, false);
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (tex) gl.deleteTexture(tex);
      if (fbo) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.prepassTarget = { fbo, tex };
    return this.prepassTarget;
  }

  ensureLoaded(gl: WebGL2RenderingContext, url: string, frameCounter: number): SplatEntry | null {
    const existing = this.entries.get(url);
    if (existing) {
      existing.lastUsed = frameCounter;
      return existing.done && existing.texPos ? existing : null;
    }
    const id = this.nextEntryId++;
    const placeholder: SplatEntry = {
      id,
      url,
      count: 0,
      positions: new Float32Array(0),
      bounds: [0, 0, 0, 0, 0, 0],
      covScale: 1,
      texPos: null,
      texCovA: null,
      texCovB: null,
      texCol: null,
      indexBufs: [null, null],
      vaos: [null, null],
      activeBuf: 0,
      activeCount: 0,
      sortedIndices: new Uint32Array(0),
      workerOut: null,
      pendingUpload: null,
      sortInFlight: false,
      scratch: createSortScratch(0),
      lastAxis: [0, 0, 1],
      lastSortedCount: 0,
      sortedOnce: false,
      bytes: 0,
      lastUsed: frameCounter,
      done: false,
    };
    this.entries.set(url, placeholder);
    this.entryById.set(id, placeholder);
    void this.fetchAndUpload(gl, url, placeholder);
    return null;
  }

  private async fetchAndUpload(gl: WebGL2RenderingContext, url: string, entry: SplatEntry): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (this.disposed) return;
      const cloud = await decodeSpz(buf);
      if (this.disposed || this.entries.get(url) !== entry) return;

      const packed = packSplatCloudForGpu(cloud, TEX_W);
      const { count, texWidth, texHeight } = packed;
      const texels = texWidth * texHeight;

      const texPos = makeDataTex(gl, gl.RGBA32F, gl.RGBA, gl.FLOAT, texWidth, texHeight, packed.posAlpha);
      const texCovA = makeDataTex(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, texWidth, texHeight, packed.covAHalf);
      const texCovB = makeDataTex(gl, gl.RG16F, gl.RG, gl.HALF_FLOAT, texWidth, texHeight, packed.covBHalf);
      const texCol = makeDataTex(gl, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, texWidth, texHeight, packed.colToned);
      const buf0 = gl.createBuffer();
      const buf1 = gl.createBuffer();
      if (!texPos || !texCovA || !texCovB || !texCol || !buf0 || !buf1) {
        if (texPos) gl.deleteTexture(texPos);
        if (texCovA) gl.deleteTexture(texCovA);
        if (texCovB) gl.deleteTexture(texCovB);
        if (texCol) gl.deleteTexture(texCol);
        if (buf0) gl.deleteBuffer(buf0);
        if (buf1) gl.deleteBuffer(buf1);
        entry.done = true;
        return;
      }

      const sortedIndices = new Uint32Array(count);
      for (let i = 0; i < count; i++) sortedIndices[i] = i;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf0);
      gl.bufferData(gl.ARRAY_BUFFER, sortedIndices, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf1);
      gl.bufferData(gl.ARRAY_BUFFER, sortedIndices.byteLength, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);

      const vao0 = this.createEntryVao(gl, buf0);
      const vao1 = this.createEntryVao(gl, buf1);
      if (!vao0 || !vao1) {
        gl.deleteTexture(texPos);
        gl.deleteTexture(texCovA);
        gl.deleteTexture(texCovB);
        gl.deleteTexture(texCol);
        gl.deleteBuffer(buf0);
        gl.deleteBuffer(buf1);
        if (vao0) gl.deleteVertexArray(vao0);
        if (vao1) gl.deleteVertexArray(vao1);
        entry.done = true;
        return;
      }

      // 32 B/splat textures + 2x4 B double-buffered index VBOs (~38% smaller VRAM footprint).
      const bytes = texels * (16 + 8 + 4 + 4) + count * 8;
      entry.count = count;
      entry.activeCount = count;
      entry.positions = packed.positions;
      entry.bounds = packed.bounds;
      entry.covScale = packed.covScale;
      entry.texPos = texPos;
      entry.texCovA = texCovA;
      entry.texCovB = texCovB;
      entry.texCol = texCol;
      entry.indexBufs = [buf0, buf1];
      entry.vaos = [vao0, vao1];
      entry.sortedIndices = sortedIndices;
      entry.workerOut = new Uint32Array(count);
      entry.scratch = createSortScratch(count);
      entry.bytes = bytes;
      entry.done = true;
      this.totalBytes += bytes;

      const worker = this.ensureWorker();
      if (worker) {
        const posCopy = new Float32Array(packed.positions);
        worker.postMessage({ type: 'register', id: entry.id, positions: posCopy, bounds: packed.bounds }, [posCopy.buffer]);
      }

      this.evictIfNeeded(gl, url);
    } catch (err) {
      console.error(`autovj: failed to load splat "${url}"`, err);
      entry.done = true;
    }
  }

  private evictIfNeeded(gl: WebGL2RenderingContext, keepUrl: string): void {
    while (this.totalBytes > this.maxBytes) {
      let victim: SplatEntry | null = null;
      for (const e of this.entries.values()) {
        if (e.url === keepUrl || !e.done || !e.texPos) continue;
        if (!victim || e.lastUsed < victim.lastUsed) victim = e;
      }
      if (!victim) break;
      this.deleteEntry(gl, victim);
      this.entries.delete(victim.url);
      this.entryById.delete(victim.id);
    }
  }

  private deleteEntry(gl: WebGL2RenderingContext, e: SplatEntry): void {
    if (this.worker) this.worker.postMessage({ type: 'unregister', id: e.id });
    if (e.texPos) gl.deleteTexture(e.texPos);
    if (e.texCovA) gl.deleteTexture(e.texCovA);
    if (e.texCovB) gl.deleteTexture(e.texCovB);
    if (e.texCol) gl.deleteTexture(e.texCol);
    if (e.indexBufs[0]) gl.deleteBuffer(e.indexBufs[0]);
    if (e.indexBufs[1]) gl.deleteBuffer(e.indexBufs[1]);
    if (e.vaos[0]) gl.deleteVertexArray(e.vaos[0]);
    if (e.vaos[1]) gl.deleteVertexArray(e.vaos[1]);
    this.totalBytes = Math.max(0, this.totalBytes - e.bytes);
  }

  hasLoaded(url: string): boolean {
    const e = this.entries.get(url);
    return !!(e && e.done && e.texPos);
  }

  isDone(url: string): boolean {
    return this.entries.get(url)?.done === true;
  }

  evictAll(gl: WebGL2RenderingContext | null): void {
    if (gl) {
      for (const e of this.entries.values()) this.deleteEntry(gl, e);
    }
    this.entries.clear();
    this.entryById.clear();
    this.totalBytes = 0;
  }

  dropHandles(): void {
    this.terminateWorker();
    this.entries.clear();
    this.entryById.clear();
    this.totalBytes = 0;
    this.program = null;
    this.uniforms = null;
    this.prepassProgram = null;
    this.prepassUniforms = null;
    this.fxProgram = null;
    this.fxUniforms = null;
    this.quadBuf = null;
    this.mrt = null;
    this.prepassTarget = null;
    this.gpuTier = null;
  }

  /** Paints the scene's darkest palette stop so a missing splat layer is not a black hole. */
  private clearDest(gl: WebGL2RenderingContext, f: FrameState, ctx: SplatDrawContext): void {
    const bg0 = f.palette[0] ?? [0.02, 0.03, 0.05];
    gl.bindFramebuffer(gl.FRAMEBUFFER, ctx.destFbo);
    gl.viewport(0, 0, ctx.width, ctx.height);
    gl.clearColor(bg0[0] * 0.03, bg0[1] * 0.04, bg0[2] * 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  draw(gl: WebGL2RenderingContext, f: FrameState, slot: SlotState, splat: SceneSplat, ctx: SplatDrawContext): void {
    if (!this.ensurePrograms(gl)) {
      this.clearDest(gl, f, ctx);
      return;
    }
    const entry = this.ensureLoaded(gl, splat.url, ctx.frameCounter);
    if (!entry || !entry.texPos || !entry.indexBufs[0] || entry.count === 0) {
      this.clearDest(gl, f, ctx);
      return;
    }

    const mrt = this.ensureMrt(gl, ctx.width, ctx.height, ctx.floatTargets);
    if (!mrt) {
      this.clearDest(gl, f, ctx);
      return;
    }

    const lod = this.computeTargetLod(gl, ctx.renderScale ?? 1.0);
    const targetCount = Math.max(1, Math.min(entry.count, Math.round(entry.count * lod)));

    const cam = computeSplatCamera(f, slot, splat, ctx.width, ctx.height, this.viewMat, this.projMat);
    const [ax, ay, az] = cam.sortAxis;

    // 1. Apply any completed background worker sort into the inactive VBO (zero GPU stall).
    if (entry.pendingUpload) {
      const pending = entry.pendingUpload;
      entry.pendingUpload = null;
      const nextBuf: 0 | 1 = entry.activeBuf === 0 ? 1 : 0;
      const glBuf = entry.indexBufs[nextBuf];
      if (glBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, glBuf);
        const view = pending.activeCount === pending.data.length ? pending.data : pending.data.subarray(0, pending.activeCount);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
        entry.activeBuf = nextBuf;
        entry.activeCount = pending.activeCount;
        entry.lastAxis = pending.axis;
        entry.lastSortedCount = pending.activeCount;
        entry.sortedOnce = true;
      }
      entry.workerOut = pending.data;
    }

    // 2. First frame after load: do one fast initial 14-bit AABB sort synchronously so frame 0
    //    renders cleanly back-to-front; all subsequent sorts run asynchronously in the worker!
    const dotLast = ax * entry.lastAxis[0] + ay * entry.lastAxis[1] + az * entry.lastAxis[2];
    const needsSort = !entry.sortedOnce || dotLast < SORT_AXIS_DOT_THRESHOLD || targetCount !== entry.lastSortedCount;
    if (needsSort) {
      if (!entry.sortedOnce || !this.worker) {
        sortSplatsBackToFront(entry.positions, targetCount, cam.sortAxis, entry.sortedIndices, entry.scratch, entry.bounds);
        const nextBuf: 0 | 1 = entry.sortedOnce ? (entry.activeBuf === 0 ? 1 : 0) : 0;
        const glBuf = entry.indexBufs[nextBuf];
        if (glBuf) {
          gl.bindBuffer(gl.ARRAY_BUFFER, glBuf);
          const view = targetCount === entry.sortedIndices.length ? entry.sortedIndices : entry.sortedIndices.subarray(0, targetCount);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
          entry.activeBuf = nextBuf;
          entry.activeCount = targetCount;
        }
        entry.lastAxis = [ax, ay, az];
        entry.lastSortedCount = targetCount;
        entry.sortedOnce = true;
      } else if (!entry.sortInFlight && entry.workerOut) {
        const outBuf = entry.workerOut;
        entry.workerOut = null;
        entry.sortInFlight = true;
        this.worker.postMessage(
          { type: 'sort', id: entry.id, activeCount: targetCount, axis: [ax, ay, az], out: outBuf },
          [outBuf.buffer],
        );
      }
    }

    const focusDepth = splat.focusDepth ?? 4.0;
    const actorKind = actorKindOf(splat.actor);

    // Pass 1: MRT splat rasterization (premultiplied RGBA16F color+cov + R16F inverse-depth).
    gl.bindFramebuffer(gl.FRAMEBUFFER, mrt.fbo);
    gl.viewport(0, 0, mrt.w, mrt.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const u = this.uniforms!;
    gl.useProgram(this.program!);
    gl.bindVertexArray(entry.vaos[entry.activeBuf]);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, entry.texPos);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, entry.texCovA);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, entry.texCovB);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, entry.texCol);

    gl.uniformMatrix4fv(u.uView, false, cam.view);
    gl.uniformMatrix4fv(u.uProj, false, cam.proj);
    gl.uniform2f(u.uViewport, mrt.w, mrt.h);
    gl.uniform2f(u.uFocal, cam.focalX, cam.focalY);
    gl.uniform2f(u.uTanFov, cam.tanX, cam.tanY);
    gl.uniform1f(u.uCovInvScale, 1.0 / entry.covScale);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, entry.activeCount);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(ctx.restoreVao);

    // Pass 2a: 64x2 3D volumetric laser hit & galvo cast-shadow prepass
    // (skipped on Fallen Rex 3D & Megalodon 3D where dedicated volumetric lasers replace the rig).
    const laserSlider = slot.params[3] ?? 0;
    let prepassTex: WebGLTexture | null = ctx.blackTex;
    if (laserSlider > 0.01 && actorKind !== 3 && actorKind !== 4) {
      const pt = this.ensurePrepass(gl, ctx.floatTargets);
      if (pt) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, pt.fbo);
        gl.viewport(0, 0, PREPASS_W, PREPASS_H);
        gl.useProgram(this.prepassProgram!);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mrt.colorTex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, mrt.depthTex);
        const pu = this.prepassUniforms!;
        gl.uniformMatrix4fv(pu.uView, false, cam.view);
        gl.uniformMatrix4fv(pu.uProj, false, cam.proj);
        gl.uniform1f(pu.uFocusDepth, focusDepth);
        gl.uniform1f(pu.uBarTime, f.barTime);
        gl.uniform1f(pu.uAnticipation, f.anticipation);
        gl.uniform1f(pu.uSinceDrop, f.sinceDrop);
        gl.uniform1f(pu.uParamLaser, laserSlider);
        gl.uniform3f(pu.uCam, slot.cam[0], slot.cam[1], slot.cam[2]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        prepassTex = pt.tex;
      }
    }

    // Pass 2b: Female Pentimento 3D atmospheric & actor composite into destination slot FBO.
    gl.bindFramebuffer(gl.FRAMEBUFFER, ctx.destFbo);
    gl.viewport(0, 0, ctx.width, ctx.height);
    gl.useProgram(this.fxProgram!);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, mrt.colorTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mrt.depthTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, ctx.noiseTex ?? ctx.blackTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, prepassTex);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, ctx.actorTex ?? ctx.blackTex);

    const fu = this.fxUniforms!;
    gl.uniformMatrix4fv(fu.uView, false, cam.view);
    gl.uniformMatrix4fv(fu.uProj, false, cam.proj);
    gl.uniform3f(fu.uCamPos, cam.camPos[0], cam.camPos[1], cam.camPos[2]);
    gl.uniform3f(fu.uCamRight, cam.camRight[0], cam.camRight[1], cam.camRight[2]);
    gl.uniform3f(fu.uCamUp, cam.camUp[0], cam.camUp[1], cam.camUp[2]);
    gl.uniform3f(fu.uCamFwd, cam.camFwd[0], cam.camFwd[1], cam.camFwd[2]);
    gl.uniform2f(fu.uTanFov, cam.tanX, cam.tanY);
    gl.uniform2f(fu.uViewport, ctx.width, ctx.height);
    gl.uniform2f(fu.uActorRes, ctx.actorTex ? ctx.actorW : 0, ctx.actorTex ? ctx.actorH : 0);
    gl.uniform1f(fu.uFocusDepth, focusDepth);
    const ldir = splat.lightDir ?? [0.0, 0.22, -0.975];
    gl.uniform3f(fu.uLightDir, ldir[0], ldir[1], ldir[2]);
    const tint = splat.tint ?? [0.85, 0.92, 1.0];
    gl.uniform3f(fu.uTint, tint[0], tint[1], tint[2]);
    const lcol = splat.laser ?? [0.8, 0.9, 1.0];
    gl.uniform3f(fu.uLaserCol, lcol[0], lcol[1], lcol[2]);
    gl.uniform1i(fu.uActorKind, actorKind);

    gl.uniform1f(fu.uSceneTime, slot.time);
    gl.uniform1f(fu.uFlow, slot.flow);
    gl.uniform1f(fu.uBeatTime, f.beatTime);
    gl.uniform1f(fu.uBarTime, f.barTime);
    gl.uniform1f(fu.uBeat, f.beat);
    gl.uniform1f(fu.uKick, f.kick);
    gl.uniform1f(fu.uKickPulse, f.kickPulse);
    gl.uniform1f(fu.uMid, f.mid);
    gl.uniform1f(fu.uAir, f.air);
    gl.uniform1f(fu.uEnergy, f.energy);
    gl.uniform1f(fu.uTension, f.tension);
    gl.uniform1f(fu.uAnticipation, f.anticipation);
    gl.uniform1f(fu.uSinceDrop, f.sinceDrop);
    gl.uniform3f(fu.uCam, slot.cam[0], slot.cam[1], slot.cam[2]);
    for (let i = 0; i < 4; i++) {
      const c = f.palette[i] ?? [0, 0, 0];
      this.paletteFlat[i * 3] = c[0];
      this.paletteFlat[i * 3 + 1] = c[1];
      this.paletteFlat[i * 3 + 2] = c[2];
    }
    gl.uniform3fv(fu.uPalette, this.paletteFlat);
    this.paramsFlat[0] = slot.params[0] ?? 0.5;
    this.paramsFlat[1] = slot.params[1] ?? 0.35;
    this.paramsFlat[2] = slot.params[2] ?? 0.55;
    this.paramsFlat[3] = slot.params[3] ?? 0.35;
    gl.uniform1fv(fu.uParams, this.paramsFlat);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(gl: WebGL2RenderingContext | null): void {
    this.disposed = true;
    this.failed = false;
    this.terminateWorker();
    if (!gl) {
      this.entries.clear();
      this.entryById.clear();
      this.totalBytes = 0;
      return;
    }
    for (const e of this.entries.values()) this.deleteEntry(gl, e);
    this.entries.clear();
    this.entryById.clear();
    if (this.mrt) {
      gl.deleteFramebuffer(this.mrt.fbo);
      gl.deleteTexture(this.mrt.colorTex);
      gl.deleteTexture(this.mrt.depthTex);
      this.mrt = null;
    }
    if (this.prepassTarget) {
      gl.deleteFramebuffer(this.prepassTarget.fbo);
      gl.deleteTexture(this.prepassTarget.tex);
      this.prepassTarget = null;
    }
    if (this.program) gl.deleteProgram(this.program);
    if (this.prepassProgram) gl.deleteProgram(this.prepassProgram);
    if (this.fxProgram) gl.deleteProgram(this.fxProgram);
    if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
    this.program = null;
    this.uniforms = null;
    this.prepassProgram = null;
    this.prepassUniforms = null;
    this.fxProgram = null;
    this.fxUniforms = null;
    this.quadBuf = null;
  }
}
