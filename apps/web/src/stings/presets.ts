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
  filter?: string;
  letterSpacing?: string;
}

export interface StingTrack {
  /**
   * `root`: the whole mark. `shape`: geometry element `index` of the SVG.
   * `numeral`: generated numeral `index` (countdown). `part`: top-level
   * element `index` of the SVG (`pop-in`, `widen`, `deflate`, `streak`).
   * `word` / `letter`: word or letter `index` of a text sting.
   */
  target: 'root' | 'shape' | 'numeral' | 'part' | 'word' | 'letter';
  index?: number;
  /** Optional CSS `transform-origin` override for `part` targets (pivot joint). */
  origin?: string;
  keyframes: StingKeyframe[];
}

export interface StingPlan {
  /** Total length in beats; the sting is removed when it is reached. */
  beats: number;
  tracks: StingTrack[];
  /** Numerals to generate (countdown), first to last. */
  numerals: string[];
  /**
   * Beat of the plan the forecast drop belongs on (a countdown's end, an
   * installer's 99 %), when the sting was started by `predrop` or `countin`;
   * the layer then steers the sting's clock onto the live forecast.
   */
  dropBeat?: number;
}

/** A word of a text sting as laid out at rest. */
export interface WordInfo {
  /** Offset from the word's centre to the phrase's centre, in ems of the word's font. */
  dx: number;
  dy: number;
  /** Scale at which the word alone fills the sting's box. */
  solo: number;
  /** Letter elements of the word (0 when the phrase is not split into letters). */
  letters: number;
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
  /** True when the event is a `countin`: a countdown then spans two bars. */
  countIn?: boolean;
  /** Words of a text sting; absent or empty for an SVG mark. */
  words?: readonly WordInfo[];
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

const NUMERAL = (x: number, y: number, scale: number, turn: number) =>
  `translate(${f2(x)}%, ${f2(y)}%) scale(${f2(scale)}) rotate(${f2(turn)}deg)`;
const BLUR = (em: number) => `blur(${f2(em)}em)`;
/** Blur `b` and a red/cyan split `o` ems either side at alpha `a`, as drop shadows so gradient looks keep their fill. */
const FX = (b: number, o: number, a: number) =>
  `blur(${f2(b)}em) drop-shadow(${f2(-o)}em 0 0 rgba(255, 40, 90, ${f2(a)})) drop-shadow(${f2(o)}em 0 0 rgba(0, 230, 255, ${f2(a)}))`;

function f2(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

/** Jitter of a hot numeral on each sixteenth: x %, y %. */
const SHAKE: readonly (readonly [number, number])[] = [
  [1, -0.6],
  [-0.8, 0.9],
  [0.5, 0.7],
  [-1, -0.4],
];

/**
 * Numerals one per beat, growing towards the drop. The last bar is hot: each
 * numeral slams in with an overshoot and a turn, shakes on the sixteenths and
 * splits red/cyan, harder every beat. The last numeral hits again on the
 * off-beat and flies through the screen into the drop.
 */
function countdown(count: number, meter: number): StingTrack[] {
  const tracks: StingTrack[] = [];
  const hotFrom = Math.max(0, count - Math.max(1, meter));
  const base = count > meter ? 0.5 : 0.72;
  const hidden = (s: number, turn: number) => ({ transform: NUMERAL(0, 0, s, turn), opacity: 0, filter: FX(0, 0, 0) });
  for (let i = 0; i < count; i++) {
    const s = base + (1 - base) * Math.pow((i + 1) / count, 1.3);
    const hot = i >= hotFrom;
    const heat = hot ? (i - hotFrom + 1) / Math.max(1, count - hotFrom) : 0;
    const turn = hot ? (i % 2 === 0 ? -1 : 1) * (3 + 6 * heat) : 0;
    const last = i === count - 1;
    const keyframes: StingKeyframe[] = [];
    if (i > 0) keyframes.push({ t: 0, ...hidden(s * 1.6, turn), easing: HOLD });
    if (!hot) {
      keyframes.push(
        { t: i, transform: NUMERAL(0, 0, s * 1.25, 0), opacity: 0.8, filter: FX(0.02, 0, 0), easing: OUT },
        { t: i + 0.3, transform: NUMERAL(0, 0, s, 0), opacity: 0.8, filter: FX(0, 0, 0), easing: 'linear' },
        { t: i + 0.75, transform: NUMERAL(0, 0, s, 0), opacity: 0.8, filter: FX(0, 0, 0), easing: 'ease-in' },
        { t: i + 1, ...hidden(s * 0.92, 0), easing: HOLD },
      );
    } else {
      const amp = 0.6 + 2.4 * heat;
      const split = 0.012 + 0.05 * heat;
      keyframes.push({ t: i, transform: NUMERAL(0, 0, s * (1.6 + 0.3 * heat), turn), opacity: 1, filter: FX(0.03, split * 3, 0.9), easing: OUT });
      keyframes.push({ t: i + 0.15, transform: NUMERAL(0, 0, s, turn * 0.3), opacity: 1, filter: FX(0, split, 0.85), easing: HOLD });
      const shakeEnd = last ? 0.5 : 1;
      for (let q = 1; q < shakeEnd * 4; q++) {
        const [x, y] = SHAKE[(i + q) % SHAKE.length];
        keyframes.push({ t: i + q / 4, transform: NUMERAL(x * amp, y * amp, s, turn * 0.3), opacity: 1, filter: FX(0, split * (q % 2 ? 1.6 : 0.8), 0.85), easing: HOLD });
      }
      if (last) {
        // The roll: a second hit on the off-beat, then through the screen.
        keyframes.push(
          { t: i + 0.5, transform: NUMERAL(0, 0, s * 1.35, -turn), opacity: 1, filter: FX(0.01, split * 2.5, 0.95), easing: OUT },
          { t: i + 0.62, transform: NUMERAL(0, 0, s * 1.1, -turn * 0.5), opacity: 1, filter: FX(0, split * 1.5, 0.9), easing: 'cubic-bezier(0.6, 0, 1, 0.6)' },
          { t: i + 1, transform: NUMERAL(0, 0, s * 4.2, 0), opacity: 0, filter: FX(0.12, split * 6, 0) },
        );
      } else {
        keyframes.push({ t: i + 1, ...hidden(s * 0.92, turn), easing: HOLD });
      }
    }
    if (!last) keyframes.push({ t: count, ...hidden(s * 0.92, hot ? turn : 0) });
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

/** A subtitle breathing in and out: a slow fade and a slight rise, no turn or zoom. */
function whisper(d: number): StingTrack[] {
  const rise = Math.min(d * 0.3, 4);
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'translateY(1.5%)', opacity: 0, easing: 'ease-out' },
        { t: rise, transform: 'translateY(0.5%)', opacity: 1, easing: 'linear' },
        { t: d - rise, transform: 'translateY(-0.5%)', opacity: 1, easing: 'ease-in' },
        { t: d, transform: 'translateY(-1.5%)', opacity: 0 },
      ],
    },
  ];
}

/** Steps of an installer bar: fraction of the fill time, fraction filled. The last stop is 99 %. */
const INSTALL_STEPS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.12, 0.08],
  [0.3, 0.14],
  [0.42, 0.47],
  [0.7, 0.62],
  [0.84, 0.9],
  [1, 0.99],
];

/**
 * An installer window: pops open, its progress bar (the last shape of the
 * mark) fills in uneven steps and stalls at 99 %. On a pre-drop the bar
 * reaches 99 % on the drop itself, one bar after the start.
 */
function progressFill(d: number, meter: number, opts: PlanOptions): number {
  if (opts.countIn) return 2 * meter;
  return Math.max(0.5, Math.min(d - 0.5, opts.barCountdown ? meter : d * 0.7));
}

function progress(d: number, fill: number, shapes: number): StingTrack[] {
  const open = Math.min(0.25, d / 8);
  const fade = Math.min(1, d * 0.2);
  const tracks: StingTrack[] = [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'scale(0.9)', opacity: 0, easing: OUT },
        { t: open, transform: 'scale(1)', opacity: 1, easing: 'linear' },
        { t: d - fade, transform: 'scale(1)', opacity: 1, easing: 'ease-in' },
        { t: d, transform: 'scale(0.97)', opacity: 0 },
      ],
    },
  ];
  if (shapes > 0) {
    tracks.push({
      target: 'shape',
      index: shapes - 1,
      keyframes: [
        ...INSTALL_STEPS.map(([at, done]) => ({ t: at * fill, strokeDashoffset: DRAW_HIDDEN * (1 - done), easing: 'ease-out' })),
        { t: d, strokeDashoffset: DRAW_HIDDEN * (1 - INSTALL_STEPS[INSTALL_STEPS.length - 1][1]) },
      ],
    });
  }
  return tracks;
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

/**
 * Cartoon reaction: the mark pops in, holds so the face reads, then its last
 * top-level part widens until it fills the frame before cutting out. Single-part
 * marks widen as a whole.
 */
function widen(d: number, parts: number): StingTrack[] {
  const pop = Math.min(0.25, d * 0.12);
  const hold = Math.max(pop, d * 0.34);
  const wide = Math.max(hold, d * 0.72);
  const fade = Math.min(0.75, d * 0.18);
  const endHold = Math.max(wide, d - fade);
  if (parts <= 1) {
    return [
      {
        target: 'root',
        keyframes: [
          { t: 0, transform: 'scale(0.55)', opacity: 0, easing: OUT },
          { t: pop, transform: 'scale(1.06)', opacity: 1, easing: 'ease-out' },
          { t: hold, transform: 'scale(1)', opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.9, 0.4)' },
          { t: wide, transform: 'scale(6, 4.5)', opacity: 1, easing: 'linear' },
          { t: endHold, transform: 'scale(6.4, 4.8)', opacity: 1, easing: 'ease-in' },
          { t: d, transform: 'scale(7.5, 5.6)', opacity: 0 },
        ],
      },
    ];
  }
  return [
    {
      target: 'root',
      keyframes: [
        { t: 0, transform: 'scale(0.55) rotate(-4deg)', opacity: 0, easing: OUT },
        { t: pop, transform: 'scale(1.06) rotate(2deg)', opacity: 1, easing: 'ease-out' },
        { t: hold, transform: 'scale(1) rotate(0deg)', opacity: 1, easing: 'ease-in-out' },
        { t: wide, transform: 'scale(1.12) rotate(0deg)', opacity: 1, easing: 'linear' },
        { t: endHold, transform: 'scale(1.14) rotate(0deg)', opacity: 1, easing: 'ease-in' },
        { t: d, transform: 'scale(1.18) rotate(0deg)', opacity: 0 },
      ],
    },
    {
      target: 'part',
      index: parts - 1,
      keyframes: [
        { t: 0, transform: 'scale(1, 1)', easing: 'linear' },
        { t: hold, transform: 'scale(1, 1)', easing: 'cubic-bezier(0.45, 0, 0.85, 0.25)' },
        { t: (hold + wide) * 0.5, transform: 'scale(2.8, 2.2)', easing: 'cubic-bezier(0.55, 0, 0.95, 0.5)' },
        { t: wide, transform: 'scale(13, 10.5)', easing: 'ease-out' },
        { t: endHold, transform: 'scale(14, 11.2)', easing: 'ease-in' },
        { t: d, transform: 'scale(15, 12)' },
      ],
    },
  ];
}

/**
 * Corporate Memphis subversion: pops in, waves smoothly on the beat with
 * articulated parts (legs, torso, shoulder-pivoted giant hand, neck-pivoted
 * tiny head), then suddenly jolts and deflates into a flat balloon-skin
 * puddle (part 5). Marks with fewer than 6 parts fall back to a whole-root
 * wave-and-deflate squash.
 */
function deflate(d: number, parts: number): StingTrack[] {
  const pop = Math.min(0.25, d * 0.1);
  const fade = Math.min(0.6, d * 0.16);
  const cut = Math.max(pop + 0.02, Math.min(d - fade - 0.1, d * 0.54));
  const flat = Math.min(d - fade, Math.max(cut + 0.04, cut + Math.min(0.55, d * 0.12)));
  const jolt = cut + (flat - cut) * 0.2;
  const settle = Math.min(d - fade, flat + Math.min(0.32, Math.max(0.02, (d - fade - flat) * 0.45)));
  const endHold = Math.max(settle, d - fade);
  const dropEase = 'cubic-bezier(0.55, 0.02, 0.92, 0.35)';

  const waveSpan = Math.max(0, cut - pop);
  const waveSteps = Math.min(24, Math.max(2, Math.round(waveSpan * 2)));
  const waveAt = (i: number) => pop + (waveSpan * i) / waveSteps;

  if (parts < 6) {
    const frames: StingKeyframe[] = [
      { t: 0, transform: 'scale(0.6) translateY(6%)', opacity: 0, easing: OUT },
      { t: pop, transform: 'scale(1.04) translateY(0%)', opacity: 1, easing: 'ease-in-out' },
    ];
    for (let i = 1; i <= waveSteps; i++) {
      const dir = i % 2 === 1 ? 1 : -1;
      frames.push({
        t: waveAt(i),
        transform: `rotate(${f2(dir * 5)}deg) scale(${f2(1 + dir * 0.02)}, ${f2(1 - dir * 0.02)})`,
        opacity: 1,
        easing: i === waveSteps ? 'ease-out' : 'ease-in-out',
      });
    }
    frames.push(
      { t: jolt, transform: 'translateY(-4%) scale(0.94, 1.08) rotate(-3deg)', opacity: 1, easing: dropEase },
      { t: flat, transform: 'translateY(34%) scale(1.45, 0.14) skewX(16deg)', opacity: 1, easing: OUT },
      { t: settle, transform: 'translateY(32%) scale(1.38, 0.17) skewX(12deg)', opacity: 1, easing: 'linear' },
      { t: endHold, transform: 'translateY(32%) scale(1.38, 0.17) skewX(12deg)', opacity: 1, easing: 'ease-in' },
      { t: d, transform: 'translateY(36%) scale(1.42, 0.12) skewX(16deg)', opacity: 0 },
    );
    return [{ target: 'root', keyframes: frames }];
  }

  const root: StingTrack = {
    target: 'root',
    keyframes: [
      { t: 0, transform: 'scale(0.58) translateY(6%)', opacity: 0, easing: OUT },
      { t: pop, transform: 'scale(1.03) translateY(0%)', opacity: 1, easing: 'ease-out' },
      { t: Math.min(cut, pop + 0.15), transform: 'scale(1) translateY(0%)', opacity: 1, easing: 'linear' },
      { t: endHold, transform: 'scale(1) translateY(0%)', opacity: 1, easing: 'ease-in' },
      { t: d, transform: 'scale(0.96) translateY(3%)', opacity: 0 },
    ],
  };

  const backdrop: StingTrack = {
    target: 'part',
    index: 0,
    origin: '50% 50%',
    keyframes: [
      { t: 0, transform: 'scale(0.94)', easing: OUT },
      { t: cut, transform: 'scale(1)', easing: 'ease-out' },
      { t: flat, transform: 'scale(0.95)', easing: 'linear' },
      { t: d, transform: 'scale(0.95)' },
    ],
  };

  const legs: StingKeyframe[] = [{ t: 0, transform: 'scale(1, 1)', opacity: 1, easing: 'ease-in-out' }];
  const torso: StingKeyframe[] = [{ t: 0, transform: 'rotate(0deg)', opacity: 1, easing: 'ease-in-out' }];
  const arm: StingKeyframe[] = [{ t: 0, transform: 'rotate(-16deg)', opacity: 1, easing: 'ease-in-out' }];
  const head: StingKeyframe[] = [{ t: 0, transform: 'rotate(5deg)', opacity: 1, easing: 'ease-in-out' }];

  for (let i = 1; i <= waveSteps; i++) {
    const t = waveAt(i);
    const dir = i % 2 === 1 ? 1 : -1;
    const ease = i === waveSteps ? 'ease-out' : 'ease-in-out';
    legs.push({ t, transform: `scale(${f2(1 + dir * 0.02)}, ${f2(1 - dir * 0.02)})`, opacity: 1, easing: ease });
    torso.push({ t, transform: `rotate(${f2(dir * 2.5)}deg)`, opacity: 1, easing: ease });
    arm.push({ t, transform: `rotate(${f2(dir * 18)}deg)`, opacity: 1, easing: ease });
    head.push({ t, transform: `rotate(${f2(-dir * 7)}deg)`, opacity: 1, easing: ease });
  }

  legs.push(
    { t: jolt, transform: 'scale(0.96, 1.04)', opacity: 1, easing: dropEase },
    { t: flat, transform: 'translateY(28%) scale(1.26, 0.22) rotate(-7deg)', opacity: 0, easing: HOLD },
    { t: d, transform: 'translateY(28%) scale(1.26, 0.22) rotate(-7deg)', opacity: 0 },
  );
  torso.push(
    { t: jolt, transform: 'translateY(-4%) scale(0.94, 1.07)', opacity: 1, easing: dropEase },
    { t: flat, transform: 'translateY(44%) scale(1.42, 0.16) skewX(18deg)', opacity: 0, easing: HOLD },
    { t: d, transform: 'translateY(44%) scale(1.42, 0.16) skewX(18deg)', opacity: 0 },
  );
  arm.push(
    { t: jolt, transform: 'rotate(-26deg) translateY(-6%)', opacity: 1, easing: dropEase },
    { t: flat, transform: 'translate(10%, 60%) rotate(78deg) scale(1.08, 0.36)', opacity: 0, easing: HOLD },
    { t: d, transform: 'translate(10%, 60%) rotate(78deg) scale(1.08, 0.36)', opacity: 0 },
  );
  head.push(
    { t: jolt, transform: 'translateY(-10%) rotate(10deg)', opacity: 1, easing: dropEase },
    { t: flat, transform: 'translateY(82%) scale(0.92, 0.48) rotate(-24deg)', opacity: 0, easing: HOLD },
    { t: d, transform: 'translateY(82%) scale(0.92, 0.48) rotate(-24deg)', opacity: 0 },
  );

  const puddle: StingTrack = {
    target: 'part',
    index: 5,
    origin: '50% 84%',
    keyframes: [
      { t: 0, transform: 'scale(1.18, 0.72)', opacity: 0, easing: HOLD },
      { t: flat, transform: 'scale(1.16, 0.76)', opacity: 1, easing: OUT },
      { t: settle, transform: 'scale(0.97, 1.04)', opacity: 1, easing: 'ease-out' },
      { t: Math.min(d, settle + 0.16), transform: 'scale(1, 1)', opacity: 1, easing: 'linear' },
      { t: d, transform: 'scale(1, 1)', opacity: 1 },
    ],
  };

  return [
    root,
    backdrop,
    { target: 'part', index: 1, origin: '50% 96%', keyframes: legs },
    { target: 'part', index: 2, origin: '50% 92%', keyframes: torso },
    { target: 'part', index: 3, origin: '10% 86%', keyframes: arm },
    { target: 'part', index: 4, origin: '50% 92%', keyframes: head },
    puddle,
  ];
}

/**
 * Sprite-stepped 8-bit streak: zips left-to-right across the frame with a
 * beat-synced hop while cycling top-level SVG parts in crisp `steps(1, end)`
 * sprite frames. Single-part marks zip as a whole.
 */
function streak(d: number, parts: number): StingTrack[] {
  const hops = Math.min(32, Math.max(2, Math.round(d * 2)));
  const rootFrames: StingKeyframe[] = [];
  for (let i = 0; i <= hops; i++) {
    const frac = i / hops;
    const x = -170 + 340 * frac;
    const y = i % 2 === 0 ? -2.2 : 2.2;
    rootFrames.push({
      t: d * frac,
      transform: `translate(${f2(x)}%, ${f2(y)}%)`,
      ...(i < hops ? { easing: 'linear' } : {}),
    });
  }
  const tracks: StingTrack[] = [
    { target: 'root', keyframes: rootFrames },
    fadeTrack(d, Math.min(0.2, d * 0.06), Math.min(0.25, d * 0.08)),
  ];
  if (parts < 2) return tracks;

  const step = d <= 16 ? 0.25 : Math.max(0.25, d / 64);
  const count = Math.max(1, Math.ceil(d / step - 1e-6));
  for (let p = 0; p < parts; p++) {
    const keyframes: StingKeyframe[] = [];
    for (let k = 0; k < count; k++) {
      keyframes.push({ t: Math.min(d, k * step), opacity: k % parts === p ? 1 : 0, easing: HOLD });
    }
    keyframes.push({ t: d, opacity: 0 });
    tracks.push({ target: 'part', index: p, keyframes });
  }
  return tracks;
}


// ---- Text stings: word and letter choreography -----------------------------

const WORD = (x: number, y: number, scale: number, turn: number) =>
  `translate(${f2(x)}em, ${f2(y)}em) scale(${f2(scale)}) rotate(${f2(turn)}deg)`;
const ROOT = (x: number, skew: number, sx: number, sy: number) => `translateX(${f2(x)}%) skewX(${f2(skew)}deg) scale(${f2(sx)}, ${f2(sy)})`;

/** The largest of whole, half and quarter beats that fits `n` steps into `budget` beats. */
function stepFor(n: number, budget: number): number {
  for (const step of [1, 0.5, 0.25]) if (n * step <= budget) return step;
  return Math.max(0.0625, budget / Math.max(1, n));
}

/** Per-beat squash of the whole phrase from beat `from` on (after an optional slam entry), then a whip-pan out over the last `out` beats. */
function beatRoot(d: number, from: number, out: number, squash: number, entry = false): StingTrack {
  const keyframes: StingKeyframe[] = entry
    ? [
        { t: 0, transform: ROOT(0, 0, 2.4, 2.4), opacity: 1, easing: OUT },
        { t: Math.min(0.2, d / 4), transform: ROOT(0, 0, 1, 1), opacity: 1, easing: 'linear' },
      ]
    : [{ t: 0, transform: ROOT(0, 0, 1, 1), opacity: 1, easing: 'linear' }];
  const end = d - out;
  for (let b = Math.ceil(from - 1e-9); b < end - 0.1; b++) {
    if (b <= 0) continue;
    keyframes.push(
      { t: b, transform: ROOT(0, 0, 1 + squash, 1 - squash), opacity: 1, easing: OUT },
      { t: Math.min(end, b + 0.3), transform: ROOT(0, 0, 1, 1), opacity: 1, easing: 'linear' },
    );
  }
  keyframes.push(
    { t: end, transform: ROOT(0, 0, 1, 1), opacity: 1, easing: 'cubic-bezier(0.7, 0, 1, 0.5)' },
    { t: d, transform: ROOT(-150, 28, 1.1, 0.95), opacity: 0 },
  );
  return { target: 'root', keyframes };
}

/**
 * Kinetic slam: each word alone, huge and centred, slams in on its own beat
 * (half or quarter beats when there are many); then the whole phrase lands at
 * once, squashes on every beat and whips out.
 */
function slam(d: number, words: readonly WordInfo[]): StingTrack[] {
  const n = words.length;
  if (n <= 1) {
    const out = Math.min(0.5, d / 4);
    if (n === 0) return [beatRoot(d, 1, out, 0.08, true)];
    const solo = Math.min(1.5, Math.max(1, words[0].solo));
    const settle = Math.min(0.2, d / 4);
    const hit: StingTrack = {
      target: 'word',
      index: 0,
      keyframes: [
        { t: 0, transform: WORD(0, 0, solo * 2.4, -8), opacity: 1, easing: OUT },
        { t: settle, transform: WORD(0, 0, solo, 0), opacity: 1, easing: 'linear' },
        { t: d, transform: WORD(0, 0, solo, 0), opacity: 1 },
      ],
    };
    return [hit, beatRoot(d, 1, out, 0.08)];
  }
  const step = stepFor(n, Math.max(0.25, d * 0.55));
  const together = Math.min(n * step, d * 0.75);
  const out = Math.min(0.5, Math.max(0.125, (d - together) / 3));
  const settle = Math.min(0.2, step * 0.6);
  const tracks: StingTrack[] = [];
  words.forEach((w, i) => {
    const t0 = Math.min(i * step, together);
    const turn = (i % 2 === 0 ? -1 : 1) * (5 + 3 * (i % 3));
    const solo = Math.max(1, w.solo);
    const keyframes: StingKeyframe[] = [];
    if (t0 > 0) keyframes.push({ t: 0, transform: WORD(w.dx, w.dy, solo * 2.6, turn), opacity: 0, easing: HOLD });
    keyframes.push(
      { t: t0, transform: WORD(w.dx, w.dy, solo * 2.2, turn), opacity: 1, easing: OUT },
      { t: t0 + settle, transform: WORD(w.dx, w.dy, solo, turn * 0.15), opacity: 1, easing: HOLD },
    );
    if (i < n - 1 && t0 + step < together - 1e-9) {
      keyframes.push({ t: t0 + step, transform: WORD(w.dx, w.dy, solo, turn * 0.15), opacity: 0, easing: HOLD });
    }
    keyframes.push(
      { t: together, transform: WORD(0, 0, 1.3, 0), opacity: 1, easing: OUT },
      { t: together + Math.min(0.25, (d - together) / 3), transform: WORD(0, 0, 1, 0), opacity: 1, easing: 'linear' },
      { t: d, transform: WORD(0, 0, 1, 0), opacity: 1 },
    );
    tracks.push({ target: 'word', index: i, keyframes });
  });
  tracks.push(beatRoot(d, together + 1, out, 0.07));
  return tracks;
}

/**
 * Chant: the whole phrase stays up and each beat punches the next word,
 * the others ducking back, like a crowd shouting it a word at a time.
 */
function chant(d: number, words: readonly WordInfo[]): StingTrack[] {
  const n = words.length;
  if (n === 0) return pulse(d);
  const beats = Math.max(1, Math.ceil(d - 1e-6));
  const tracks: StingTrack[] = words.map((_, i) => {
    const turn = (i % 2 === 0 ? -1 : 1) * 4;
    const keyframes: StingKeyframe[] = [];
    for (let b = 0; b < beats; b++) {
      const on = b % n === i;
      const t = Math.min(d, b);
      if (on) {
        keyframes.push(
          { t, transform: WORD(0, -0.06, 1.22, turn), opacity: 1, easing: OUT },
          { t: Math.min(d, b + 0.35), transform: WORD(0, 0, 1.06, turn * 0.4), opacity: 1, easing: 'ease-in' },
        );
      } else {
        keyframes.push({ t, transform: WORD(0, 0.04, 0.9, 0), opacity: 0.4, easing: 'ease-out' });
      }
    }
    keyframes.push({ t: d, transform: WORD(0, 0.04, 0.9, 0), opacity: 0.4 });
    return { target: 'word' as const, index: i, keyframes };
  });
  tracks.push(fadeTrack(d, 0.125, 0.5));
  return tracks;
}

/**
 * Type-on: letters drop in one per sixteenth (or faster for long phrases)
 * and squash as they land; the line then bounces on every beat, and at the
 * end the letters fall away in reverse order.
 */
function typeOn(d: number, words: readonly WordInfo[]): StingTrack[] {
  const total = words.reduce((sum, w) => sum + w.letters, 0);
  if (total === 0) return bounce(d);
  // A sixteenth a letter, or a thirty-second or sixty-fourth when the phrase is long.
  const step = stepFor(total, Math.max(0.25, d * 0.45) * 4) / 4;
  const typed = total * step;
  const out = Math.min(1, d * 0.25);
  const fall = d - out;
  const tracks: StingTrack[] = [];
  for (let i = 0; i < total; i++) {
    const t0 = i * step;
    const land = Math.min(0.18, step * 2);
    const turn = ((i * 37) % 21) - 10;
    const gone = fall + ((total - 1 - i) / Math.max(1, total - 1)) * out * 0.6;
    const keyframes: StingKeyframe[] = [];
    if (t0 > 0) keyframes.push({ t: 0, transform: WORD(0, -1.2, 1, turn), opacity: 0, easing: HOLD });
    keyframes.push(
      { t: t0, transform: WORD(0, -1.2, 1, turn), opacity: 1, easing: 'cubic-bezier(0.5, 0, 1, 0.6)' },
      { t: t0 + land, transform: `translate(0em, 0em) scale(1.3, 0.7) rotate(0deg)`, opacity: 1, easing: OUT },
      { t: t0 + land + 0.12, transform: WORD(0, 0, 1, 0), opacity: 1, easing: 'linear' },
      { t: gone, transform: WORD(0, 0, 1, 0), opacity: 1, easing: 'cubic-bezier(0.5, 0, 1, 0.5)' },
      { t: Math.min(d, gone + out * 0.4), transform: WORD(0.3 * Math.sign(turn || 1), 1.6, 0.8, turn * 4), opacity: 0 },
    );
    if (gone + out * 0.4 < d) keyframes.push({ t: d, transform: WORD(0.3 * Math.sign(turn || 1), 1.6, 0.8, turn * 4), opacity: 0 });
    tracks.push({ target: 'letter', index: i, keyframes });
  }
  const root: StingKeyframe[] = [{ t: 0, transform: ROOT(0, 0, 1, 1), easing: 'linear' }];
  for (let b = Math.ceil(typed + 1e-9); b < fall; b++) {
    root.push(
      { t: b, transform: ROOT(0, 0, 1.06, 0.92), easing: OUT },
      { t: Math.min(fall, b + 0.3), transform: ROOT(0, 0, 1, 1), easing: 'linear' },
    );
  }
  root.push({ t: d, transform: ROOT(0, 0, 1, 1) });
  tracks.push({ target: 'root', keyframes: root });
  return tracks;
}

/**
 * Breathe: the dark side's subtitle. Words surface one after another out of a
 * blur, the line slowly tracks out, and the words sink back in the same order.
 * No turn, no zoom, nothing on the beat.
 */
function breathe(d: number, words: readonly WordInfo[]): StingTrack[] {
  const n = words.length;
  if (n === 0) return whisper(d);
  const fadeIn = Math.min(3, d * 0.2);
  const fadeOut = Math.min(4, d * 0.2);
  const tracks: StingTrack[] = words.map((_, i) => {
    const a = (i / n) * d * 0.3;
    const z = d * 0.62 + (i / n) * (d * 0.38 - fadeOut);
    return {
      target: 'word' as const,
      index: i,
      keyframes: [
        { t: 0, transform: WORD(0, 0.18, 1, 0), opacity: 0, filter: BLUR(0.22), easing: HOLD },
        { t: a, transform: WORD(0, 0.18, 1, 0), opacity: 0, filter: BLUR(0.22), easing: 'ease-out' },
        { t: a + fadeIn, transform: WORD(0, 0, 1, 0), opacity: 1, filter: BLUR(0), easing: 'linear' },
        { t: z, transform: WORD(0, 0, 1, 0), opacity: 1, filter: BLUR(0), easing: 'ease-in' },
        { t: z + fadeOut, transform: WORD(0, -0.18, 1, 0), opacity: 0, filter: BLUR(0.3), easing: 'linear' },
        { t: d, transform: WORD(0, -0.18, 1, 0), opacity: 0, filter: BLUR(0.3) },
      ],
    };
  });
  tracks.push({
    target: 'root',
    keyframes: [
      { t: 0, letterSpacing: '0.04em', easing: 'linear' },
      { t: d, letterSpacing: `${BREATHE_SPACING}em` },
    ],
  });
  return tracks;
}

/** Letter spacing a `breathe` line ends at; the layer fits the phrase at this spacing. */
export const BREATHE_SPACING = 0.22;

/** Numerals and length of a countdown: two bars for a count-in, one for a pre-drop, else the sting's own length. */
export function countdownCount(durBeats: number, opts: PlanOptions): number {
  const meter = opts.meter >= 1 ? opts.meter : 4;
  const wanted = opts.countIn ? 2 * meter : opts.barCountdown ? meter : durBeats;
  return Math.min(16, Math.max(1, Math.round(wanted)));
}

export function planSting(preset: StingPreset, durBeats: number, opts: PlanOptions): StingPlan {
  const d = Number.isFinite(durBeats) && durBeats > 0 ? durBeats : 4;
  switch (preset) {
    case 'countdown': {
      const count = countdownCount(d, opts);
      const numerals = Array.from({ length: count }, (_, i) => String(count - i));
      const follows = opts.countIn || opts.barCountdown;
      return { beats: count, tracks: countdown(count, opts.meter >= 1 ? opts.meter : 4), numerals, ...(follows ? { dropBeat: count } : {}) };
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
    case 'whisper':
      return { beats: d, tracks: whisper(d), numerals: [] };
    case 'progress': {
      const fill = progressFill(d, Math.max(1, opts.meter), opts);
      const beats = opts.countIn ? Math.max(d, fill + 2) : d;
      const follows = opts.countIn || opts.barCountdown;
      return { beats, tracks: progress(beats, fill, opts.shapes), numerals: [], ...(follows ? { dropBeat: fill } : {}) };
    }
    case 'widen':
      return { beats: d, tracks: widen(d, opts.parts ?? 0), numerals: [] };
    case 'deflate':
      return { beats: d, tracks: deflate(d, opts.parts ?? 0), numerals: [] };
    case 'streak':
      return { beats: d, tracks: streak(d, opts.parts ?? 0), numerals: [] };
    case 'slam':
      return { beats: d, tracks: slam(d, opts.words ?? []), numerals: [] };
    case 'chant':
      return { beats: d, tracks: chant(d, opts.words ?? []), numerals: [] };
    case 'type-on':
      return { beats: d, tracks: typeOn(d, opts.words ?? []), numerals: [] };
    case 'breathe':
      return { beats: d, tracks: breathe(d, opts.words ?? []), numerals: [] };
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
