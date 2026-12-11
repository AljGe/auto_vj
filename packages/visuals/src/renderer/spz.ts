/**
 * Niantic SPZ v2 decoder, importance-ordered FP16 GPU packer, and cache-resident
 * 14-bit AABB counting sort for WebGL2 3D Gaussian Splatting (pure TS, no DOM/GL).
 */

export type AabbBounds = readonly [number, number, number, number, number, number];

export interface SplatCloud {
  count: number;
  /** RUB world-space positions (x, y, z) per splat. */
  positions: Float32Array;
  /** Packed sRGB color + opacity bytes (r, g, b, a) per splat. */
  rgba: Uint8Array;
  /** Precomputed symmetric 3x3 world covariance (cov00, cov01, cov02, cov11). */
  covA: Float32Array;
  /** Precomputed symmetric 3x3 world covariance (cov12, cov22, 0, 0). */
  covB: Float32Array;
}

export interface PackedSplatGpu {
  count: number;
  texWidth: number;
  texHeight: number;
  /** Importance-ordered RUB positions (x, y, z) for back-to-front sorting. */
  positions: Float32Array;
  /** Exact scene AABB [minX, minY, minZ, maxX, maxY, maxZ] for O(1) sort bounds. */
  bounds: [number, number, number, number, number, number];
  /** Power-of-two multiplier applied to covariances before FP16 packing. */
  covScale: number;
  /** Padded RGBA32F texture data: (x, y, z, alpha). */
  posAlpha: Float32Array;
  /** Padded RGBA16F texture data: (cov00, cov01, cov02, cov11) * covScale. */
  covAHalf: Uint16Array;
  /** Padded RG16F texture data: (cov12, cov22) * covScale. */
  covBHalf: Uint16Array;
  /** Padded RGBA8 texture data: pre-tonemapped pow(srgb, 1.12) + alpha byte. */
  colToned: Uint8Array;
}

export interface SortScratch {
  keys: Float32Array;
  bins: Uint16Array;
  counts: Uint32Array;
}

const SPZ_MAGIC = 0x5053474e;
const SH_C0 = Math.sqrt(1 / (4 * Math.PI));
const COLOR_SCALE = 0.15;
/** 14-bit histogram (64 KB) stays resident in L1/L2 cache during counting sort. */
export const SORT_BINS = 16384;
const IMP_BINS = 4096;

const F32_VIEW = new Float32Array(1);
const U32_VIEW = new Uint32Array(F32_VIEW.buffer);

/** Convert IEEE-754 float32 to IEEE-754 binary16 (uint16 bit pattern). */
export function floatToHalf(val: number): number {
  F32_VIEW[0] = val;
  const x = U32_VIEW[0]!;
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) {
    if (exp === 143 && mant !== 0) return sign | 0x7e00;
    return sign | 0x7bff;
  }
  const rounded = mant + 0x00001000;
  if (rounded & 0x00800000) {
    exp += 1;
    if (exp >= 31) return sign | 0x7bff;
    return sign | (exp << 10);
  }
  return sign | (exp << 10) | (rounded >>> 13);
}

/** Decode IEEE-754 binary16 (uint16 bit pattern) back to JS number (for tests). */
export function halfToFloat(h: number): number {
  const sign = (h & 0x8000) ? -1 : 1;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x03ff;
  if (exp === 0) return sign * Math.pow(2, -14) * (mant / 1024);
  if (exp === 31) return mant ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

const PHOTO_GAMMA_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  PHOTO_GAMMA_LUT[i] = Math.min(255, Math.round(Math.pow(i / 255, 1.12) * 255));
}

async function gunzip(data: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(data);
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const ds = new DecompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  }
  return bytes;
}

export async function decodeSpz(buffer: ArrayBuffer): Promise<SplatCloud> {
  const raw = await gunzip(buffer);
  if (raw.byteLength < 16) throw new Error('SPZ buffer too small');
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  const shDegree = raw[12]!;
  const fracBits = raw[13]!;
  if (fracBits > 30) throw new Error(`Invalid SPZ fractional bits ${fracBits}`);

  if (magic !== SPZ_MAGIC) throw new Error(`Invalid SPZ magic: 0x${magic.toString(16)}`);
  if (version !== 2) throw new Error(`Unsupported SPZ version ${version} (expected 2)`);

  const posBytes = count * 9;
  const alphaBytes = count;
  const colorBytes = count * 3;
  const scaleBytes = count * 3;
  const rotBytes = count * 3;
  const expected = 16 + posBytes + alphaBytes + colorBytes + scaleBytes + rotBytes;
  if (raw.byteLength < expected) {
    throw new Error(`Truncated SPZ payload: got ${raw.byteLength}, need ${expected} (shDegree=${shDegree})`);
  }

  let off = 16;
  const posOff = off;
  off += posBytes;
  const alphaOff = off;
  off += alphaBytes;
  const colorOff = off;
  off += colorBytes;
  const scaleOff = off;
  off += scaleBytes;
  const rotOff = off;

  const positions = new Float32Array(count * 3);
  const rgba = new Uint8Array(count * 4);
  const covA = new Float32Array(count * 4);
  const covB = new Float32Array(count * 4);

  const invPosScale = 1 / (1 << fracBits);
  const scaleLut = new Float32Array(256);
  for (let i = 0; i < 256; i++) scaleLut[i] = Math.exp(i / 16 - 10);

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const pb = posOff + i * 9;
    for (let j = 0; j < 3; j++) {
      const k = pb + j * 3;
      let v = raw[k]! | (raw[k + 1]! << 8) | (raw[k + 2]! << 16);
      if (v & 0x800000) v |= ~0xffffff;
      positions[p3 + j] = v * invPosScale;
    }

    const c4 = i * 4;
    const cb = colorOff + p3;
    for (let j = 0; j < 3; j++) {
      const shDc = (raw[cb + j]! / 255 - 0.5) / COLOR_SCALE;
      const srgb = Math.max(0, Math.min(1, shDc * SH_C0 + 0.5));
      rgba[c4 + j] = Math.round(srgb * 255);
    }
    rgba[c4 + 3] = raw[alphaOff + i]!;

    const sb = scaleOff + p3;
    const sx = scaleLut[raw[sb]!]!;
    const sy = scaleLut[raw[sb + 1]!]!;
    const sz = scaleLut[raw[sb + 2]!]!;

    const rb = rotOff + p3;
    let qx = raw[rb]! / 127.5 - 1;
    let qy = raw[rb + 1]! / 127.5 - 1;
    let qz = raw[rb + 2]! / 127.5 - 1;
    const sq = qx * qx + qy * qy + qz * qz;
    let qw = 0;
    if (sq < 1) {
      qw = Math.sqrt(1 - sq);
    } else if (sq > 1e-8) {
      const inv = 1 / Math.sqrt(sq);
      qx *= inv;
      qy *= inv;
      qz *= inv;
    }

    const xx = qx * qx;
    const yy = qy * qy;
    const zz = qz * qz;
    const xy = qx * qy;
    const xz = qx * qz;
    const yz = qy * qz;
    const wx = qw * qx;
    const wy = qw * qy;
    const wz = qw * qz;

    const m00 = (1 - 2 * (yy + zz)) * sx;
    const m01 = 2 * (xy - wz) * sy;
    const m02 = 2 * (xz + wy) * sz;
    const m10 = 2 * (xy + wz) * sx;
    const m11 = (1 - 2 * (xx + zz)) * sy;
    const m12 = 2 * (yz - wx) * sz;
    const m20 = 2 * (xz - wy) * sx;
    const m21 = 2 * (yz + wx) * sy;
    const m22 = (1 - 2 * (xx + yy)) * sz;

    covA[c4] = m00 * m00 + m01 * m01 + m02 * m02;
    covA[c4 + 1] = m00 * m10 + m01 * m11 + m02 * m12;
    covA[c4 + 2] = m00 * m20 + m01 * m21 + m02 * m22;
    covA[c4 + 3] = m10 * m10 + m11 * m11 + m12 * m12;
    covB[c4] = m10 * m20 + m11 * m21 + m12 * m22;
    covB[c4 + 1] = m20 * m20 + m21 * m21 + m22 * m22;
  }

  return { count, positions, rgba, covA, covB };
}

/**
 * Reorders splats in descending visual importance (projected screen footprint * opacity)
 * so any prefix `0..activeCount` acts as a zero-cost progressive LOD, and packs positions,
 * normalized FP16 covariances, and pre-tonemapped RGBA8 directly into GPU-ready buffers.
 */
export function packSplatCloudForGpu(cloud: SplatCloud, texWidth = 1024): PackedSplatGpu {
  const { count, positions: srcPos, rgba: srcRgba, covA: srcCovA, covB: srcCovB } = cloud;
  const texHeight = Math.max(1, Math.ceil(count / texWidth));
  const texels = texWidth * texHeight;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let maxAbsCov = 0;

  const scores = new Float32Array(count);
  let minScore = Number.POSITIVE_INFINITY;
  let maxScore = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < count; i++) {
    const p3 = i * 3;
    const x = srcPos[p3]!;
    const y = srcPos[p3 + 1]!;
    const z = srcPos[p3 + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    const c4 = i * 4;
    const c00 = srcCovA[c4]!;
    const c01 = srcCovA[c4 + 1]!;
    const c02 = srcCovA[c4 + 2]!;
    const c11 = srcCovA[c4 + 3]!;
    const c12 = srcCovB[c4]!;
    const c22 = srcCovB[c4 + 1]!;
    const m = Math.max(c00, c11, c22, Math.abs(c01), Math.abs(c02), Math.abs(c12));
    if (m > maxAbsCov) maxAbsCov = m;

    const alpha = srcRgba[c4 + 3]! / 255;
    const dist = Math.max(Math.hypot(x, y, z), 0.35);
    const trace = Math.max(c00 + c11 + c22, 1e-10);
    // Balance angular screen coverage with opacity and gentle near-boost (capped at 30m so
    // large distant sky splats are never starved out of progressive LOD slices).
    const angSize = Math.sqrt(trace) / dist;
    const nearBias = 1 / (1 + 0.012 * Math.min(dist, 30));
    const sc = Math.log(Math.max(alpha * Math.sqrt(alpha) * Math.pow(angSize, 0.72) * nearBias, 1e-9));
    scores[i] = sc;
    if (sc < minScore) minScore = sc;
    if (sc > maxScore) maxScore = sc;
  }

  if (count === 0) {
    minX = minY = minZ = 0;
    maxX = maxY = maxZ = 0;
  }

  // Pick a power-of-two covariance multiplier that keeps 100% of values in normalized FP16.
  let covScale = 1;
  if (maxAbsCov > 0) {
    const target = Math.min(32768 / maxAbsCov, 65536);
    covScale = Math.pow(2, Math.floor(Math.log2(Math.max(target, 1 / 65536))));
  }

  // O(N) 12-bit bucket sort in descending importance order (most important splats first).
  const order = new Uint32Array(count);
  const scoreSpan = maxScore - minScore;
  if (count > 1 && scoreSpan > 1e-6) {
    const impCounts = new Uint32Array(IMP_BINS);
    const impBins = new Uint16Array(count);
    const k = (IMP_BINS - 1) / scoreSpan;
    for (let i = 0; i < count; i++) {
      const b = Math.max(0, Math.min(IMP_BINS - 1, ((maxScore - scores[i]!) * k) | 0));
      impBins[i] = b;
      impCounts[b] = impCounts[b]! + 1;
    }
    let acc = 0;
    for (let b = 0; b < IMP_BINS; b++) {
      const c = impCounts[b]!;
      impCounts[b] = acc;
      acc += c;
    }
    for (let i = 0; i < count; i++) {
      const b = impBins[i]!;
      const dst = impCounts[b]!;
      impCounts[b] = dst + 1;
      order[dst] = i;
    }
  } else {
    for (let i = 0; i < count; i++) order[i] = i;
  }

  const positions = new Float32Array(count * 3);
  const posAlpha = new Float32Array(texels * 4);
  const covAHalf = new Uint16Array(texels * 4);
  const covBHalf = new Uint16Array(texels * 2);
  const colToned = new Uint8Array(texels * 4);

  for (let dst = 0; dst < count; dst++) {
    const src = order[dst]!;
    const sp3 = src * 3;
    const dp3 = dst * 3;
    const x = srcPos[sp3]!;
    const y = srcPos[sp3 + 1]!;
    const z = srcPos[sp3 + 2]!;
    positions[dp3] = x;
    positions[dp3 + 1] = y;
    positions[dp3 + 2] = z;

    const sc4 = src * 4;
    const dc4 = dst * 4;
    const aByte = srcRgba[sc4 + 3]!;
    posAlpha[dc4] = x;
    posAlpha[dc4 + 1] = y;
    posAlpha[dc4 + 2] = z;
    posAlpha[dc4 + 3] = aByte / 255;

    covAHalf[dc4] = floatToHalf(srcCovA[sc4]! * covScale);
    covAHalf[dc4 + 1] = floatToHalf(srcCovA[sc4 + 1]! * covScale);
    covAHalf[dc4 + 2] = floatToHalf(srcCovA[sc4 + 2]! * covScale);
    covAHalf[dc4 + 3] = floatToHalf(srcCovA[sc4 + 3]! * covScale);

    const dc2 = dst * 2;
    covBHalf[dc2] = floatToHalf(srcCovB[sc4]! * covScale);
    covBHalf[dc2 + 1] = floatToHalf(srcCovB[sc4 + 1]! * covScale);

    colToned[dc4] = PHOTO_GAMMA_LUT[srcRgba[sc4]!]!;
    colToned[dc4 + 1] = PHOTO_GAMMA_LUT[srcRgba[sc4 + 1]!]!;
    colToned[dc4 + 2] = PHOTO_GAMMA_LUT[srcRgba[sc4 + 2]!]!;
    colToned[dc4 + 3] = aByte;
  }

  return {
    count,
    texWidth,
    texHeight,
    positions,
    bounds: [minX, minY, minZ, maxX, maxY, maxZ],
    covScale,
    posAlpha,
    covAHalf,
    covBHalf,
    colToned,
  };
}

export function createSortScratch(count: number): SortScratch {
  return {
    keys: new Float32Array(count),
    bins: new Uint16Array(count),
    counts: new Uint32Array(SORT_BINS),
  };
}

/**
 * Sorts splat indices `[0..count-1]` in ascending order of `dot(pos, axisZ)`
 * (back-to-front in OpenGL RUB view space). When `bounds` is provided, uses a
 * single-pass O(1)-bounds 14-bit cache-resident counting sort (no `keys` pass).
 */
export function sortSplatsBackToFront(
  positions: Float32Array,
  count: number,
  axisZ: readonly [number, number, number],
  outIndices: Uint32Array,
  scratch: SortScratch,
  bounds?: AabbBounds,
): void {
  if (count <= 0) return;
  const [ax, ay, az] = axisZ;
  const { bins, counts } = scratch;
  const maxBin = SORT_BINS - 1;

  if (bounds) {
    const [minX, minY, minZ, maxX, maxY, maxZ] = bounds;
    const minD = (ax >= 0 ? ax * minX : ax * maxX) + (ay >= 0 ? ay * minY : ay * maxY) + (az >= 0 ? az * minZ : az * maxZ);
    const maxD = (ax >= 0 ? ax * maxX : ax * minX) + (ay >= 0 ? ay * maxY : ay * minY) + (az >= 0 ? az * maxZ : az * minZ);
    const span = maxD - minD;
    if (!(span > 1e-6)) {
      for (let i = 0; i < count; i++) outIndices[i] = i;
      return;
    }
    counts.fill(0);
    const scale = maxBin / span;
    for (let i = 0, p = 0; i < count; i++, p += 3) {
      const d = ax * positions[p]! + ay * positions[p + 1]! + az * positions[p + 2]!;
      let b = ((d - minD) * scale) | 0;
      if (b < 0) b = 0;
      else if (b > maxBin) b = maxBin;
      bins[i] = b;
      counts[b] = counts[b]! + 1;
    }
  } else {
    const { keys } = scratch;
    let minD = Number.POSITIVE_INFINITY;
    let maxD = Number.NEGATIVE_INFINITY;
    for (let i = 0, p = 0; i < count; i++, p += 3) {
      const d = ax * positions[p]! + ay * positions[p + 1]! + az * positions[p + 2]!;
      keys[i] = d;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
    const span = maxD - minD;
    if (!(span > 1e-6)) {
      for (let i = 0; i < count; i++) outIndices[i] = i;
      return;
    }
    counts.fill(0);
    const scale = maxBin / span;
    for (let i = 0; i < count; i++) {
      let b = ((keys[i]! - minD) * scale) | 0;
      if (b < 0) b = 0;
      else if (b > maxBin) b = maxBin;
      bins[i] = b;
      counts[b] = counts[b]! + 1;
    }
  }

  let acc = 0;
  for (let b = 0; b < SORT_BINS; b++) {
    const c = counts[b]!;
    counts[b] = acc;
    acc += c;
  }

  for (let i = 0; i < count; i++) {
    const b = bins[i]!;
    const pos = counts[b]!;
    counts[b] = pos + 1;
    outIndices[pos] = i;
  }
}
