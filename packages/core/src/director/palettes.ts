import type { DirectorState, Palette } from './types';

interface CosPalette {
  a: [number, number, number];
  b: [number, number, number];
  c: [number, number, number];
  d: [number, number, number];
}

const STOPS = [0, 0.25, 0.5, 0.75];

/** Mod values a state is scaled around by the intensity setting. */
const NEUTRAL = { zoom: 1, contrast: 1, saturation: 1, bloom: 0.7 };
/** Intensity at which the mod tables below apply unscaled. */
const NOMINAL_INTENSITY = 0.8;

function sample(p: CosPalette, t: number, amplitude: number): Palette {
  const out: Palette = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = p.a[k] + amplitude * p.b[k] * Math.cos(2 * Math.PI * (p.c[k] * t + p.d[k]));
    out[k] = Math.min(1, Math.max(0, v));
  }
  return out;
}

/**
 * Four cosine-palette samples for a state. Hue is seeded and rotated per
 * section. The phase spread between the channels sets how far the four stops
 * wander from the hue: narrow for AMBIENT (analogous, calm), a full triad for
 * DROP and PEAK.
 */
export function paletteFor(state: DirectorState, hue: number, tension: number): Palette[] {
  let base: CosPalette;
  let amplitude = 1;
  switch (state) {
    case 'AMBIENT':
      base = { a: [0.4, 0.4, 0.44], b: [0.3, 0.3, 0.32], c: [1, 1, 1], d: [hue, hue + 0.1, hue + 0.22] };
      break;
    case 'BUILDUP':
      base = { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [hue + 0.08 * tension, hue + 0.15 + 0.08 * tension, hue + 0.35 + 0.08 * tension] };
      break;
    case 'DROP':
      base = { a: [0.55, 0.45, 0.45], b: [0.45, 0.5, 0.5], c: [1, 1, 0.8], d: [hue, hue + 0.33, hue + 0.67] };
      break;
    case 'PEAK':
      base = { a: [0.5, 0.48, 0.48], b: [0.5, 0.52, 0.52], c: [1, 1, 1], d: [hue, hue + 0.28, hue + 0.56] };
      break;
    case 'COOLDOWN':
      base = { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [hue, hue + 0.15, hue + 0.35] };
      amplitude = 0.75;
      break;
    case 'GROOVE':
    default:
      base = { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [hue, hue + 0.15, hue + 0.35] };
      break;
  }
  return STOPS.map((t) => sample(base, t, amplitude));
}

/**
 * Visual modulators per state. `drive` (0..1) shapes the build-up: the
 * director passes tension scaled by the build's progress. `intensity` is the
 * show master: 0.8 gives the table values, lower pulls every state towards
 * neutral, higher pushes a little past the table.
 */
export function modFor(
  state: DirectorState,
  drive: number,
  intensity = NOMINAL_INTENSITY,
): { zoom: number; contrast: number; saturation: number; bloom: number } {
  let m: { zoom: number; contrast: number; saturation: number; bloom: number };
  switch (state) {
    case 'AMBIENT':
      m = { zoom: 1, contrast: 0.85, saturation: 0.85, bloom: 0.9 };
      break;
    case 'BUILDUP':
      m = { zoom: 1 + 0.15 * drive, contrast: 1 + 0.1 * drive, saturation: 1 - 0.6 * drive, bloom: 0.7 + 0.5 * drive };
      break;
    case 'DROP':
      m = { zoom: 1.08, contrast: 1.25, saturation: 1.3, bloom: 1.5 };
      break;
    case 'PEAK':
      m = { zoom: 1.03, contrast: 1.15, saturation: 1.2, bloom: 1.15 };
      break;
    case 'COOLDOWN':
      m = { zoom: 1, contrast: 1, saturation: 0.9, bloom: 0.8 };
      break;
    case 'GROOVE':
    default:
      m = { ...NEUTRAL };
      break;
  }
  const k = Math.min(1.25, Math.max(0, intensity) / NOMINAL_INTENSITY);
  return {
    zoom: NEUTRAL.zoom + k * (m.zoom - NEUTRAL.zoom),
    contrast: NEUTRAL.contrast + k * (m.contrast - NEUTRAL.contrast),
    saturation: NEUTRAL.saturation + k * (m.saturation - NEUTRAL.saturation),
    bloom: NEUTRAL.bloom + k * (m.bloom - NEUTRAL.bloom),
  };
}

/** Seeded mulberry32 PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
