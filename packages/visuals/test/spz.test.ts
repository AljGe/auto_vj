import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createSortScratch,
  decodeSpz,
  floatToHalf,
  halfToFloat,
  packSplatCloudForGpu,
  sortSplatsBackToFront,
} from '../src/renderer/spz';
import { computeSplatCamera } from '../src/renderer/splatCamera';
import type { FrameState, SlotState } from '../src/engine/showState';

const SH_C0 = Math.sqrt(1 / (4 * Math.PI));

function buildSpzV2(
  splats: {
    pos: [number, number, number];
    rgb: [number, number, number];
    alpha: number;
    scale: [number, number, number];
    quat: [number, number, number, number]; // xyzw
  }[],
  fracBits = 12,
): ArrayBuffer {
  const n = splats.length;
  const header = new ArrayBuffer(16);
  const dv = new DataView(header);
  dv.setUint32(0, 0x5053474e, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, n, true);
  dv.setUint8(12, 0);
  dv.setUint8(13, fracBits);
  dv.setUint8(14, 0);
  dv.setUint8(15, 0);

  const pos = new Uint8Array(n * 9);
  const alphas = new Uint8Array(n);
  const colors = new Uint8Array(n * 3);
  const scales = new Uint8Array(n * 3);
  const rots = new Uint8Array(n * 3);

  const posScale = 1 << fracBits;
  for (let i = 0; i < n; i++) {
    const s = splats[i]!;
    for (let j = 0; j < 3; j++) {
      const v = Math.round(s.pos[j]! * posScale);
      const o = i * 9 + j * 3;
      pos[o] = v & 0xff;
      pos[o + 1] = (v >> 8) & 0xff;
      pos[o + 2] = (v >> 16) & 0xff;
    }
    alphas[i] = Math.round(Math.max(0, Math.min(1, s.alpha)) * 255);
    for (let j = 0; j < 3; j++) {
      const shDc = (s.rgb[j]! - 0.5) / SH_C0;
      colors[i * 3 + j] = Math.max(0, Math.min(255, Math.round(shDc * (0.15 * 255) + 127.5)));
      scales[i * 3 + j] = Math.max(0, Math.min(255, Math.round((Math.log(s.scale[j]!) + 10) * 16)));
    }
    const [qx, qy, qz, qw] = s.quat;
    const len = Math.hypot(qx, qy, qz, qw) || 1;
    const sign = qw < 0 ? -1 : 1;
    rots[i * 3] = Math.max(0, Math.min(255, Math.round((sign * qx) / len * 127.5 + 127.5)));
    rots[i * 3 + 1] = Math.max(0, Math.min(255, Math.round((sign * qy) / len * 127.5 + 127.5)));
    rots[i * 3 + 2] = Math.max(0, Math.min(255, Math.round((sign * qz) / len * 127.5 + 127.5)));
  }

  const raw = new Uint8Array(16 + pos.length + alphas.length + colors.length + scales.length + rots.length);
  let off = 0;
  raw.set(new Uint8Array(header), off);
  off += 16;
  raw.set(pos, off);
  off += pos.length;
  raw.set(alphas, off);
  off += alphas.length;
  raw.set(colors, off);
  off += colors.length;
  raw.set(scales, off);
  off += scales.length;
  raw.set(rots, off);

  const gz = gzipSync(raw);
  return gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength);
}

describe('SPZ v2 decoder and counting sort', () => {
  it('rejects a header with impossible fractional bits', async () => {
    const buf = buildSpzV2(
      [{ pos: [0, 0, -1], rgb: [0.5, 0.5, 0.5], alpha: 1, scale: [0.1, 0.1, 0.1], quat: [0, 0, 0, 1] }],
      32,
    );
    await expect(decodeSpz(buf)).rejects.toThrow(/fractional bits/);
  });

  it('decodes gzipped SPZ v2 positions, colors, alphas and symmetric 3x3 covariances', async () => {
    const buf = buildSpzV2([
      { pos: [-1.25, 0.5, -4.5], rgb: [0.8, 0.4, 0.2], alpha: 0.9, scale: [0.1, 0.2, 0.3], quat: [0, 0, 0, 1] },
      { pos: [2.0, -3.5, -10.0], rgb: [0.1, 0.9, 0.7], alpha: 0.5, scale: [0.5, 0.5, 0.5], quat: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
    ]);

    const cloud = await decodeSpz(buf);
    expect(cloud.count).toBe(2);

    expect(cloud.positions[0]).toBeCloseTo(-1.25, 3);
    expect(cloud.positions[1]).toBeCloseTo(0.5, 3);
    expect(cloud.positions[2]).toBeCloseTo(-4.5, 3);
    expect(cloud.positions[3]).toBeCloseTo(2.0, 3);
    expect(cloud.positions[4]).toBeCloseTo(-3.5, 3);
    expect(cloud.positions[5]).toBeCloseTo(-10.0, 3);

    // Colors quantize via SH DC -> sRGB bytes.
    expect(cloud.rgba[0]! / 255).toBeCloseTo(0.8, 1);
    expect(cloud.rgba[1]! / 255).toBeCloseTo(0.4, 1);
    expect(cloud.rgba[2]! / 255).toBeCloseTo(0.2, 1);
    expect(cloud.rgba[3]! / 255).toBeCloseTo(0.9, 2);

    // Identity rotation => diagonal covariance = [sx^2, 0, 0, sy^2, 0, sz^2] (within 8-bit quat quantization).
    expect(cloud.covA[0]).toBeCloseTo(0.01, 2);
    expect(cloud.covA[1]).toBeCloseTo(0, 2);
    expect(cloud.covA[2]).toBeCloseTo(0, 2);
    expect(cloud.covA[3]).toBeCloseTo(0.04, 2);
    expect(cloud.covB[0]).toBeCloseTo(0, 2);
    expect(cloud.covB[1]).toBeCloseTo(0.09, 2);

    // Isotropic scale 0.5 under 90-deg Z rotation => diagonal 0.25.
    expect(cloud.covA[4]).toBeCloseTo(0.25, 1);
    expect(cloud.covA[7]).toBeCloseTo(0.25, 1);
    expect(cloud.covB[5]).toBeCloseTo(0.25, 1);
  });

  it('sorts splats strictly back-to-front along arbitrary camera axes', () => {
    const positions = new Float32Array([
      0, 0, -2, // index 0: nearest
      0, 0, -15, // index 1: farthest
      0, 0, -6, // index 2: mid
      0, 0, -9, // index 3: far-mid
    ]);
    const out = new Uint32Array(4);
    const scratch = createSortScratch(4);
    sortSplatsBackToFront(positions, 4, [0, 0, 1], out, scratch);
    expect(Array.from(out)).toEqual([1, 3, 2, 0]);

    // Single-pass 14-bit AABB sort produces identical back-to-front ordering.
    const outAabb = new Uint32Array(4);
    sortSplatsBackToFront(positions, 4, [0, 0, 1], outAabb, scratch, [0, 0, -15, 0, 0, -2]);
    expect(Array.from(outAabb)).toEqual([1, 3, 2, 0]);
  });

  it('packs normalized FP16 covariances and orders splats by visual importance for progressive LOD', async () => {
    for (const v of [0, -0, 1, -1, 0.0005, 0.25, 12.5, -1024, 32768]) {
      const rt = halfToFloat(floatToHalf(v));
      expect(Math.abs(rt - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 2e-3, 1e-6));
    }

    const buf = buildSpzV2([
      // Small distant faint splat (low importance)
      { pos: [0, 0, -20], rgb: [0.2, 0.2, 0.2], alpha: 0.1, scale: [0.01, 0.01, 0.01], quat: [0, 0, 0, 1] },
      // Large near opaque splat (highest importance)
      { pos: [0, 0, -2], rgb: [0.9, 0.5, 0.3], alpha: 0.95, scale: [0.4, 0.4, 0.4], quat: [0, 0, 0, 1] },
      // Medium splat (middle importance)
      { pos: [1, -1, -6], rgb: [0.4, 0.8, 0.5], alpha: 0.6, scale: [0.15, 0.15, 0.15], quat: [0, 0, 0, 1] },
    ]);
    const cloud = await decodeSpz(buf);
    const packed = packSplatCloudForGpu(cloud, 1024);

    expect(packed.count).toBe(3);
    expect(packed.bounds).toEqual([0, -1, -20, 1, 0, -2]);
    // Most important splat (z=-2) must come first, least important (z=-20) last.
    expect(packed.positions[2]).toBeCloseTo(-2, 2);
    expect(packed.positions[5]).toBeCloseTo(-6, 2);
    expect(packed.positions[8]).toBeCloseTo(-20, 2);
    // FP16 scaled covariance matches decoded float32 covariance to 3+ decimal places.
    expect(halfToFloat(packed.covAHalf[0]!) / packed.covScale).toBeCloseTo(cloud.covA[4]!, 3);
    expect(packed.posAlpha[3]).toBeCloseTo(0.95, 2);
  });

  it('produces valid orthonormal view and projection matrices across states', () => {
    const slot: SlotState = {
      id: 'forest-moon-3d',
      time: 12.4,
      params: [0.5, 0.35, 0.55],
      flow: 7.2,
      rise: 1.5,
      cam: [0.25, 0.5, 0.75],
      serial: 1,
    };
    const base: FrameState = {
      now: 12.4,
      dt: 1 / 60,
      frame: 744,
      slotA: slot,
      slotB: null,
      mix: 1,
      fx: '',
      xfadeBeats: 0,
      beatPhase: 0.2,
      barPhase: 0.5,
      beat: 0.4,
      downbeat: 0.1,
      kick: 0.3,
      kickPulse: 0.4,
      snare: 0.1,
      mid: 0.5,
      air: 0.4,
      energy: 0.6,
      tension: 0.4,
      state: 0,
      bpm: 124,
      bar: 10,
      palette: [[0.1, 0.2, 0.3], [0.2, 0.3, 0.5], [0.5, 0.6, 0.8], [0.9, 0.95, 1]],
      cam: slot.cam,
      flash: 0,
      flashBorder: false,
      blackout: 0,
      strobe: 1,
      zoom: 1,
      contrast: 1,
      saturation: 1,
      bloom: 0.5,
      exposure: 1,
      beatTime: 40.5,
      barTime: 10.125,
      phrasePhase: 0.25,
      sinceDrop: 0.4,
      section: 4,
      lastSting: null,
      period: 0.5,
      meter: 4,
      strobeHz: 0,
      dropIn: 8,
      dropConf: 0.7,
      anticipation: 0.5,
      whiteout: 0,
    };
    const view = new Float32Array(16);
    const proj = new Float32Array(16);
    for (const st of [0, 1, 2, 3, 4, 5]) {
      const cam = computeSplatCamera(
        { ...base, state: st },
        slot,
        { url: 'scenes3d/forest-moon.spz', focusDepth: 4.5, fovYDeg: 40, orbit: 1 },
        1920,
        1080,
        view,
        proj,
      );
      expect(Array.from(cam.view).every(Number.isFinite)).toBe(true);
      expect(Array.from(cam.proj).every(Number.isFinite)).toBe(true);
      // Upper-left 3x3 rows must be unit length.
      const lenX = Math.hypot(view[0]!, view[4]!, view[8]!);
      const lenY = Math.hypot(view[1]!, view[5]!, view[9]!);
      const lenZ = Math.hypot(view[2]!, view[6]!, view[10]!);
      expect(lenX).toBeCloseTo(1, 5);
      expect(lenY).toBeCloseTo(1, 5);
      expect(lenZ).toBeCloseTo(1, 5);
      expect(cam.focalX).toBeGreaterThan(200);
      expect(cam.focalY).toBeGreaterThan(200);
    }
  });
});
