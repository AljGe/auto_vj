/**
 * Audio-reactive 6-DoF camera rig for 3D Gaussian Splat scenes in RUB OpenGL space.
 * Uses only integrated show clocks (`slot.time`, `slot.flow`, `f.barTime`) so camera
 * motion never jumps when tempo or energy changes.
 */

import type { FrameState, SceneSplat, SlotState } from '../engine/showState';

export interface SplatCamera {
  /** Column-major 4x4 view matrix (world RUB -> camera RUB). */
  view: Float32Array;
  /** Column-major 4x4 perspective projection matrix. */
  proj: Float32Array;
  /** Row 2 (x, y, z) of `view` for back-to-front depth sorting. */
  sortAxis: [number, number, number];
  /** Camera world position and orthonormal basis in RUB space. */
  camPos: [number, number, number];
  camRight: [number, number, number];
  camUp: [number, number, number];
  camFwd: [number, number, number];
  /** Projection focal lengths in rendered pixels. */
  focalX: number;
  focalY: number;
  /** Half-FOV tangents for frustum covariance clamping. */
  tanX: number;
  tanY: number;
}

function hash11(p: number): number {
  const x = Math.sin(p * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function cutBar(b: number): boolean {
  return b % 4 === 0 || hash11(b * 0.713 + 4.1) < 0.35;
}

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export function computeSplatCamera(
  f: FrameState,
  slot: SlotState,
  splat: SceneSplat,
  width: number,
  height: number,
  outView: Float32Array,
  outProj: Float32Array,
): SplatCamera {
  const t = slot.time;
  const flow = slot.flow;
  const seed = slot.cam[0] * Math.PI * 2;
  const driftSlider = slot.params[0] ?? 0.5;
  const drift = 0.3 + 1.15 * driftSlider;
  const orbit = splat.orbit ?? 1.0;

  const focusDepth = Math.max(0.8, splat.focusDepth ?? 4.0);
  const baseFovDeg = splat.fovYDeg ?? 40.0;

  const bar = Math.floor(f.barTime);
  let shot = bar - 3;
  for (let k = 0; k < 4; k++) {
    if (cutBar(bar - k)) {
      shot = bar - k;
      break;
    }
  }
  let prev = shot - 4;
  for (let k = 1; k <= 4; k++) {
    if (cutBar(shot - k)) {
      prev = shot - k;
      break;
    }
  }
  const since = Math.max(0, f.barTime - shot);
  const calm = f.state === 0 || f.state === 4;
  const rate = calm ? 2.2 : 34.0;
  const snap = 1 - (1 + rate * since) * Math.exp(-rate * since);

  const poseAt = (b: number): [number, number, number, number] => [
    hash11(b * 1.37 + 0.2) - 0.5,
    hash11(b * 2.91 + 0.5) - 0.5,
    hash11(b * 4.13 + 0.8) - 0.5,
    hash11(b * 5.77 + 0.3) - 0.5,
  ];
  const p0 = poseAt(prev);
  const p1 = poseAt(shot);
  const px = p0[0] + (p1[0] - p0[0]) * snap;
  const py = p0[1] + (p1[1] - p0[1]) * snap;
  const pz = p0[2] + (p1[2] - p0[2]) * snap;
  const pr = p0[3] + (p1[3] - p0[3]) * snap;

  // Orbital camera envelope scaled to focusDepth so motion reads physically at any metric scale.
  const arcSpan = focusDepth * 0.14 * orbit * drift;
  const liftSpan = focusDepth * 0.085 * orbit * drift;
  const dollySpan = focusDepth * 0.14 * orbit;

  const fx = f.liveFx;
  const panX = fx?.panX ?? 0;
  const panY = fx?.panY ?? 0;
  const fxZoom = fx?.zoom ?? 0;
  const ph = t * 0.19 + flow * 0.12 + seed;
  const camX =
    px * arcSpan * 1.35 +
    Math.sin(ph) * arcSpan * 0.55 +
    Math.sin(t * 0.43 + seed * 1.3) * arcSpan * 0.08 +
    panX * focusDepth * 0.24 * orbit;
  const camY =
    py * liftSpan * 1.3 +
    Math.cos(ph * 0.73 + 0.9) * liftSpan * 0.5 +
    Math.sin(t * 0.31 + seed) * liftSpan * 0.06 -
    panY * focusDepth * 0.14 * orbit;

  // Anticipation pulls physically back while narrowing FOV (Hitchcock dolly-zoom); drop slams forward.
  const dropSlam = Math.exp(-f.sinceDrop * 2.2) * focusDepth * 0.16 * orbit;
  const antPull = f.anticipation * focusDepth * 0.12 * orbit;
  const kickBreathe = f.kickPulse * focusDepth * 0.014 * orbit;
  const camZ = Math.max(
    -focusDepth * 0.34,
    Math.min(
      focusDepth * 0.22,
      pz * dollySpan -
        dropSlam +
        antPull -
        kickBreathe -
        fxZoom * focusDepth * 0.22 * orbit -
        Math.min(since, 4) * 0.012 * focusDepth * drift * orbit,
    ),
  );

  // Subtle camera roll + gentle look-at offset inside the hero focal plane.
  const roll = pr * 0.055 * drift + 0.008 * Math.sin(t * 0.27 + seed) + panX * 0.07;
  const targetX = -camX * 0.12;
  const targetY = -camY * 0.10;
  const targetZ = -focusDepth;

  // Right-handed lookAt (RUB: camera looks along -forwardZ).
  const [zx, zy, zz] = normalize3(camX - targetX, camY - targetY, camZ - targetZ);
  const upX = Math.sin(roll);
  const upY = Math.cos(roll);
  const upZ = 0;
  const [xx, xy, xz] = normalize3(upY * zz - upZ * zy, upZ * zx - upX * zz, upX * zy - upY * zx);
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  // Column-major view matrix.
  outView[0] = xx;
  outView[1] = yx;
  outView[2] = zx;
  outView[3] = 0;
  outView[4] = xy;
  outView[5] = yy;
  outView[6] = zy;
  outView[7] = 0;
  outView[8] = xz;
  outView[9] = yz;
  outView[10] = zz;
  outView[11] = 0;
  outView[12] = -(xx * camX + xy * camY + xz * camZ);
  outView[13] = -(yx * camX + yy * camY + yz * camZ);
  outView[14] = -(zx * camX + zy * camY + zz * camZ);
  outView[15] = 1;

  // Perspective projection (minimal edge crop so splat resolution stays as sharp as possible).
  const edgeCrop = 1 + 0.06 * drift * orbit + 0.12 * f.anticipation + 0.05 * Math.exp(-f.sinceDrop * 2.2);
  const fovY = ((baseFovDeg / edgeCrop) * Math.PI) / 180;
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const tanY = Math.tan(fovY * 0.5);
  const tanX = tanY * aspect;
  const near = 0.05;
  const far = 800;
  const fY = 1 / tanY;
  const fX = fY / aspect;

  outProj.fill(0);
  outProj[0] = fX;
  outProj[5] = fY;
  outProj[10] = (far + near) / (near - far);
  outProj[11] = -1;
  outProj[14] = (2 * far * near) / (near - far);

  return {
    view: outView,
    proj: outProj,
    sortAxis: [zx, zy, zz],
    camPos: [camX, camY, camZ],
    camRight: [xx, xy, xz],
    camUp: [yx, yy, yz],
    camFwd: [-zx, -zy, -zz],
    focalX: (fX * width) * 0.5,
    focalY: (fY * height) * 0.5,
    tanX,
    tanY,
  };
}
