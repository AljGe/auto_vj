/**
 * Declarative animation presets. A preset turns a length in beats into
 * keyframe tracks whose times are BEATS since the sting's start; the layer
 * plays them as paused Web Animations and scrubs `currentTime` from the show
 * clock. Pure: no DOM here.
 */

import type { StingPreset } from './types';

/** One keyframe: `t` in beats, an optional easing towards the next, CSS properties. */
export interface StingKeyframe {
  t: number;
  easing?: string;
  transform?: string;
  opacity?: number;
  strokeDashoffset?: number;
  fillOpacity?: number;
  clipPath?: string;
}

export interface StingTrack {
  /**
   * `root`: the whole mark. `shape`: geometry element `index` of the SVG.
   * `numeral`: generated numeral `index` (countdown). `part`: top-level
   * element `index` of the SVG (pop-in).
   */
  target: 'root' | 'shape' | 'numeral' | 'part';
  index?: number;
  keyframes: StingKeyframe[];
}

export interface StingPlan {
  /** Total length in beats; the sting is removed when it is reached. */
  beats: number;
  tracks: StingTrack[];
  /** Numerals to generate (countdown), first to last. */
  numerals: string[];
}

export interface PlanOptions {
  /** Beats per bar at the event (countdown length for a pre-drop). */
  meter: number;
  /** Geometry elements available for per-shape tracks (draw-on). */
  shapes: number;
  /** True when the event is a pre-drop: the countdown then spans exactly one bar. */
  barCountdown: boolean;
  /** Top-level elements of the SVG (pop-in); 0 or absent: the mark as a whole. */
  parts?: number;
}

const OUT = 'cubic-bezier(0.16, 0.84, 0.3, 1)';
const HOLD = 'steps(1, end)';
/** Dash pattern for pathLength="1" shapes: one dash, then a gap longer than the path. */
export const DRAW_DASH = '1 1.1';
/** Offset that hides the whole dash, with room so a round cap does not peek in. */
export const DRAW_HIDDEN = 1.04;
/** Above this many shapes a draw-on reveals the mark as a whole instead. */
export const MAX_DRAW_SHAPES = 120;

/** Stepped offsets for glitch-in, one per sixteenth: x %, y %, skew deg, clip top %, clip bottom %, opacity. */
const GLITCH: readonly (readonly [number, number, number, number, number, number])[] = [
  [-9, 0, 14, 0, 62, 1],
  [6, 2, -8, 38, 0, 0.8],
  [0, 0, 0, 0, 0, 0],
  [-4, -3, 6, 12, 30, 1],
  [11, 0, -18, 55, 5, 0.9],
  [-2, 1, 3, 0, 44, 1],
  [3, 0, -4, 20, 0, 0.7],
  [0, -1, 0, 0, 12, 1],
];

function stamp(d: number): StingTrack[] {
  const hit = Math.min(0.5, d / 4);
  const fade = Math.min(2, d / 2);
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'scale(1.4)', opacity: 1, easing: OUT },
        { t: hit, transform: 'scale(1)', opacity: 1, easing: 'linear' },
        { t: d - fade, transform: 'scale(1)', opacity: 1, easing: 'ease-in' },
        { t: d, transform: 'scale(0.94)', opacity: 0 },
      ],
    },
  ];
}

function drawOn(d: number, shapes: number): StingTrack[] {
  const draw = d * 0.6;
  const filled = d * 0.75;
  const fade = Math.min(1, d * 0.2);
  const root: StingTrack = {
    target: 'root',
    keyframes: [
      { t: 0, opacity: 1, easing: 'linear' },
      { t: d - fade, opacity: 1, easing: 'ease-in' },
      { t: d, opacity: 0 },
    ],
  };
  if (shapes <= 0 || shapes > MAX_DRAW_SHAPES) {
    // Nothing to trace (or far too much): bring the mark in as a whole.
    root.keyframes = [
      { t: 0, opacity: 0, easing: 'ease-out' },
      { t: filled, opacity: 1, easing: 'linear' },
      { t: d - fade, opacity: 1, easing: 'ease-in' },
      { t: d, opacity: 0 },
    ];
    return [root];
  }
  const tracks: StingTrack[] = [root];
  // Shapes start one after another over the first 40 % of the draw time.
  const stagger = shapes > 1 ? (draw * 0.4) / (shapes - 1) : 0;
  const each = shapes > 1 ? draw * 0.6 : draw;
  for (let i = 0; i < shapes; i++) {
    const start = i * stagger;
    const keyframes: StingKeyframe[] = [];
    if (start > 0) keyframes.push({ t: 0, strokeDashoffset: DRAW_HIDDEN, fillOpacity: 0, easing: HOLD });
    keyframes.push(
      { t: start, strokeDashoffset: DRAW_HIDDEN, fillOpacity: 0, easing: 'ease-in-out' },
      { t: start + each, strokeDashoffset: 0, fillOpacity: 0, easing: 'linear' },
      { t: draw, strokeDashoffset: 0, fillOpacity: 0, easing: 'ease-out' },
      { t: filled, strokeDashoffset: 0, fillOpacity: 1, easing: 'linear' },
      { t: d, strokeDashoffset: 0, fillOpacity: 1 },
    );
    tracks.push({ target: 'shape', index: i, keyframes });
  }
  return tracks;
}

function countdown(count: number): StingTrack[] {
  const tracks: StingTrack[] = [];
  for (let i = 0; i < count; i++) {
    const keyframes: StingKeyframe[] = [];
    if (i > 0) keyframes.push({ t: 0, opacity: 0, transform: 'scale(1.5)', easing: HOLD });
    keyframes.push(
      { t: i, opacity: 1, transform: 'scale(1.5)', easing: OUT },
      { t: i + 0.25, opacity: 1, transform: 'scale(1)', easing: 'linear' },
      { t: i + 0.7, opacity: 1, transform: 'scale(1)', easing: 'ease-in' },
      { t: i + 1, opacity: 0, transform: 'scale(0.9)', easing: HOLD },
    );
    if (i + 1 < count) keyframes.push({ t: count, opacity: 0, transform: 'scale(0.9)' });
    tracks.push({ target: 'numeral', index: i, keyframes });
  }
  return tracks;
}

function drift(d: number): StingTrack[] {
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'translateY(4%) rotate(-5deg) scale(0.94)', easing: 'linear' },
        { t: d, transform: 'translateY(-4%) rotate(5deg) scale(1.06)' },
      ],
    },
    {
      target: 'root',
      keyframes: [
        { t: 0, opacity: 0, easing: 'ease-out' },
        { t: d * 0.2, opacity: 1, easing: 'linear' },
        { t: d * 0.7, opacity: 1, easing: 'ease-in-out' },
        { t: d, opacity: 0 },
      ],
    },
  ];
}

function pulse(d: number): StingTrack[] {
  const keyframes: StingKeyframe[] = [];
  const beats = Math.max(1, Math.ceil(d - 1e-6));
  for (let k = 0; k < beats; k++) {
    const end = Math.min(d, k + 1);
    const last = k === beats - 1;
    keyframes.push(
      { t: k, transform: 'scale(1.14)', opacity: 1, easing: OUT },
      { t: end, transform: 'scale(1)', opacity: last ? 0 : 0.55, easing: 'linear' },
    );
  }
  return [{ target: 'root', keyframes }];
}

function spin(d: number): StingTrack[] {
  const turns = Math.max(1, Math.round(d / 4));
  const fade = Math.min(1, d / 3);
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'rotate(0deg)', easing: 'linear' },
        { t: d, transform: `rotate(${turns * 360}deg)` },
      ],
    },
    {
      target: 'root',
      keyframes: [
        { t: 0, opacity: 0, easing: 'ease-out' },
        { t: Math.min(0.25, d / 4), opacity: 1, easing: 'linear' },
        { t: d - fade, opacity: 1, easing: 'ease-in' },
        { t: d, opacity: 0 },
      ],
    },
  ];
}

function glitchIn(d: number): StingTrack[] {
  const span = Math.min(GLITCH.length / 4, Math.max(0.25, d / 2));
  const steps = Math.max(1, Math.round(span * 4));
  const fade = Math.min(1, d / 4);
  const settled = 'translate(0%, 0%) skewX(0deg)';
  const open = 'inset(-25% -25% -25% -25%)';
  const keyframes: StingKeyframe[] = [];
  for (let j = 0; j < steps; j++) {
    const [x, y, skew, top, bottom, opacity] = GLITCH[j % GLITCH.length];
    keyframes.push({
      t: j / 4,
      transform: `translate(${x}%, ${y}%) skewX(${skew}deg)`,
      clipPath: `inset(${top}% -25% ${bottom}% -25%)`,
      opacity,
      easing: HOLD,
    });
  }
  keyframes.push(
    { t: steps / 4, transform: settled, clipPath: open, opacity: 1, easing: 'linear' },
    { t: Math.max(steps / 4, d - fade), transform: settled, clipPath: open, opacity: 1, easing: 'ease-in' },
    { t: Math.max(steps / 4, d), transform: settled, clipPath: open, opacity: 0 },
  );
  return [{ target: 'root', keyframes }];
}

/** Root opacity: in over `inBeats`, out over the last `outBeats`. */
function fadeTrack(d: number, inBeats: number, outBeats: number): StingTrack {
  const fin = Math.min(inBeats, d / 4);
  const fout = Math.min(outBeats, d / 3);
  return {
    target: 'root',
    keyframes: [
      { t: 0, opacity: fin > 0 ? 0 : 1, easing: 'ease-out' },
      { t: fin, opacity: 1, easing: 'linear' },
      { t: d - fout, opacity: 1, easing: 'ease-in' },
      { t: d, opacity: 0 },
    ],
  };
}

const WORDART = (y: number, x: number, skew: number, s: number) =>
  `perspective(500px) rotateY(${y}deg) rotateX(${x}deg) skewX(${skew}deg) scale(${s})`;

/** Swoops in out of the screen in fake 3D, sways on the half-bar, swoops away. */
function wordart(d: number): StingTrack[] {
  const land = Math.min(1, d / 4);
  const leave = Math.min(1, d / 4);
  const keyframes: StingKeyframe[] = [
    { t: 0, transform: WORDART(-75, 30, -25, 0.15), easing: OUT },
    { t: land, transform: WORDART(10, -8, 6, 1.08), easing: 'ease-in-out' },
  ];
  let side = -1;
  for (let t = land + 1; t < d - leave; t += 2, side = -side) {
    keyframes.push({ t, transform: WORDART(12 * side, 6 * side, -5 * side, 1), easing: 'ease-in-out' });
  }
  keyframes.push(
    { t: d - leave, transform: WORDART(0, 0, 0, 1), easing: 'ease-in' },
    { t: d, transform: WORDART(85, -20, 20, 0.6) },
  );
  return [{ target: 'root', keyframes }, fadeTrack(d, land * 0.5, leave)];
}

/** Crawls across the picture from right to left, like the tag that went extinct. */
function marquee(d: number): StingTrack[] {
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'translateX(175%)', easing: 'linear' },
        { t: d, transform: 'translateX(-175%)' },
      ],
    },
    fadeTrack(d, 0, 0.25),
  ];
}

/** Hops on every beat: squash on the beat, stretch on the way up. */
function bounce(d: number): StingTrack[] {
  const keyframes: StingKeyframe[] = [];
  const beats = Math.max(1, Math.ceil(d - 1e-6));
  for (let k = 0; k < beats; k++) {
    const at = (f: number) => Math.min(d, k + f);
    keyframes.push(
      { t: k, transform: 'translateY(0%) scale(1.18, 0.8)', easing: OUT },
      { t: at(0.15), transform: 'translateY(-4%) scale(0.9, 1.12)', easing: 'ease-out' },
      { t: at(0.5), transform: 'translateY(-16%) scale(1, 1)', easing: 'ease-in' },
      { t: at(0.95), transform: 'translateY(0%) scale(0.95, 1.05)', easing: 'linear' },
    );
  }
  keyframes.push({ t: d, transform: 'translateY(0%) scale(1.18, 0.8)' });
  return [{ target: 'root', keyframes }, fadeTrack(d, 0.1, 0.75)];
}

/** Top-level parts pop in one after another with an overshoot, then hold. */
function popIn(d: number, parts: number): StingTrack[] {
  if (parts <= 1) return stamp(d);
  const fade = Math.min(1, d / 4);
  const step = Math.min(0.5, (d * 0.5) / parts);
  const tracks: StingTrack[] = [fadeTrack(d, 0, fade)];
  for (let i = 0; i < parts; i++) {
    const t0 = i * step;
    const keyframes: StingKeyframe[] = [];
    if (t0 > 0) keyframes.push({ t: 0, transform: 'scale(0) rotate(-20deg)', opacity: 0, easing: HOLD });
    keyframes.push(
      { t: t0, transform: 'scale(0) rotate(-20deg)', opacity: 1, easing: OUT },
      { t: t0 + Math.min(0.25, step * 1.5), transform: 'scale(1.3) rotate(6deg)', opacity: 1, easing: 'ease-out' },
      { t: t0 + Math.min(0.5, step * 3), transform: 'scale(1) rotate(0deg)', opacity: 1, easing: 'linear' },
      { t: d, transform: 'scale(1) rotate(0deg)', opacity: 1 },
    );
    tracks.push({ target: 'part', index: i, keyframes });
  }
  return tracks;
}

/** Spins in from a dot like a headline in an old film, holds, then drops away. */
function newspaper(d: number): StingTrack[] {
  const land = Math.min(2, d * 0.4);
  const fade = Math.min(1, d / 4);
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'rotate(-1080deg) scale(0.02)', opacity: 1, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
        { t: land, transform: 'rotate(0deg) scale(1)', opacity: 1, easing: 'linear' },
        { t: d - fade, transform: 'rotate(0deg) scale(1)', opacity: 1, easing: 'ease-in' },
        { t: d, transform: 'rotate(8deg) scale(1.6)', opacity: 0 },
      ],
    },
  ];
}

/** Numerals and length of a countdown: one bar for a pre-drop, else the sting's own length. */
export function countdownCount(durBeats: number, opts: PlanOptions): number {
  const wanted = opts.barCountdown && opts.meter >= 1 ? opts.meter : durBeats;
  return Math.min(16, Math.max(1, Math.round(wanted)));
}

export function planSting(preset: StingPreset, durBeats: number, opts: PlanOptions): StingPlan {
  const d = Number.isFinite(durBeats) && durBeats > 0 ? durBeats : 4;
  switch (preset) {
    case 'countdown': {
      const count = countdownCount(d, opts);
      const numerals = Array.from({ length: count }, (_, i) => String(count - i));
      return { beats: count, tracks: countdown(count), numerals };
    }
    case 'draw-on':
      return { beats: d, tracks: drawOn(d, opts.shapes), numerals: [] };
    case 'drift':
      return { beats: d, tracks: drift(d), numerals: [] };
    case 'pulse':
      return { beats: d, tracks: pulse(d), numerals: [] };
    case 'spin':
      return { beats: d, tracks: spin(d), numerals: [] };
    case 'glitch-in':
      return { beats: Math.max(d, 0.25), tracks: glitchIn(d), numerals: [] };
    case 'wordart':
      return { beats: d, tracks: wordart(d), numerals: [] };
    case 'marquee':
      return { beats: d, tracks: marquee(d), numerals: [] };
    case 'bounce':
      return { beats: d, tracks: bounce(d), numerals: [] };
    case 'pop-in':
      return { beats: d, tracks: popIn(d, opts.parts ?? 0), numerals: [] };
    case 'newspaper':
      return { beats: d, tracks: newspaper(d), numerals: [] };
    case 'stamp':
    default:
      return { beats: d, tracks: stamp(d), numerals: [] };
  }
}

/** One Web Animations keyframe: `offset` 0..1 of the plan's length. */
export type WaapiKeyframe = Omit<StingKeyframe, 't'> & { offset: number };

/**
 * Convert a track to Web Animations keyframes for an animation whose duration
 * is `beats * MS_PER_BEAT`. Offsets are clamped and kept non-decreasing, as the
 * API requires.
 */
export function toWaapi(track: StingTrack, beats: number): WaapiKeyframe[] {
  let previous = 0;
  return track.keyframes.map((keyframe) => {
    const { t, ...rest } = keyframe;
    const offset = Math.max(previous, Math.min(1, beats > 0 ? t / beats : 1));
    previous = offset;
    return { ...rest, offset };
  });
}

/** Animation-timeline milliseconds per beat: `currentTime = beats * MS_PER_BEAT`. */
export const MS_PER_BEAT = 1000;
