/** Style sets: named groups of scenes the director stays inside and cycles between. */

import type { DirectorState, Palette, World } from './types';

export interface StyleSet {
  id: string;
  name: string;
  /** One line for the HUD. */
  blurb: string;
  /** Four stops blended into the director palette while the set is on screen. */
  palette: [Palette, Palette, Palette, Palette];
  /** 0: the director palette as is; 1: the set's palette only. */
  weight: number;
  /** Side of the Duality show the set plays on; none: not used in Duality mode. */
  world?: World;
}

/** Operator choice: cycle automatically, ignore sets, or pin one set by id. */
export const STYLE_AUTO = 'auto';
export const STYLE_ALL = 'all';
/** Swing between the light and dark sets with the music. */
export const STYLE_DUALITY = 'duality';

/**
 * Built-in sets, in cycling order. Scenes name the sets they belong to; a set
 * id that no catalog scene uses is skipped. Ids not listed here (imported
 * scenes) cycle after these with no palette tint.
 */
export const STYLE_SETS: readonly StyleSet[] = [
  {
    id: 'inner-landscape',
    name: 'Inner Landscape',
    blurb: 'Portals, light beings and burning forests; biospiritual, photographic',
    palette: [
      [0.05, 0.07, 0.2],
      [0.12, 0.42, 0.46],
      [1.0, 0.82, 0.52],
      [0.93, 0.9, 1.0],
    ],
    weight: 0.6,
    world: 'dark',
  },
  {
    id: 'extinct',
    name: 'Extinct Futures',
    blurb: 'Frutiger Aero, Vectorhearts, Pixel Plaza, Y2K chrome, mercury, acid wave, outrun, op-art: futures nobody uses any more',
    palette: [
      [0.03, 0.42, 0.95],
      [0.18, 0.85, 0.88],
      [0.58, 0.95, 0.32],
      [0.96, 0.62, 0.95],
    ],
    weight: 0.6,
    world: 'light',
  },
  {
    id: 'bloom',
    name: 'Bloom',
    blurb: 'Iridescent bloom, a flower chain and glowing rings in a dark studio',
    palette: [
      [0.03, 0.42, 0.95],
      [0.18, 0.85, 0.88],
      [0.58, 0.95, 0.32],
      [0.96, 0.62, 0.95],
    ],
    weight: 0.6,
    world: 'light',
  },
  {
    id: 'fossil-record',
    name: 'Fossil Record',
    blurb: 'Dinosaurs, meteors, Memphis confetti and Web 1.0: everything that went extinct',
    palette: [
      [1.0, 0.18, 0.55],
      [0.0, 0.72, 0.7],
      [1.0, 0.8, 0.1],
      [0.55, 0.25, 0.95],
    ],
    weight: 0.45,
    world: 'light',
  },
  {
    id: 'light-lab',
    name: 'Light Lab',
    blurb: 'Abstract fields, ink and feedback; the director palette untouched',
    palette: [
      [0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
    ],
    weight: 0,
  },
  {
    id: 'warehouse',
    name: 'Warehouse',
    blurb: 'Tunnels, lasers, shards: red, amber and UV',
    palette: [
      [0.85, 0.08, 0.14],
      [1.0, 0.5, 0.1],
      [0.45, 0.15, 1.0],
      [1.0, 0.95, 0.9],
    ],
    weight: 0.6,
  },
];

export function styleSetById(id: string): StyleSet | undefined {
  return STYLE_SETS.find((s) => s.id === id);
}

/** Display name for any set id, including ones without a definition. */
export function styleName(id: string): string {
  const set = styleSetById(id);
  if (set) return set.name;
  return id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');
}

/** Cycling order of the set ids the scenes use: built-in order first, then the rest sorted. */
export function styleOrder(ids: Iterable<string>): string[] {
  const present = new Set(ids);
  const known = STYLE_SETS.map((s) => s.id).filter((id) => present.has(id));
  const rest = [...present].filter((id) => !styleSetById(id)).sort();
  return [...known, ...rest];
}

/** The director palette pulled towards a set's own stops. */
export function tintPalette(palette: Palette[], styleId: string): Palette[] {
  const set = styleSetById(styleId);
  if (!set || set.weight <= 0) return palette;
  const w = set.weight;
  return palette.map((c, i) => {
    const s = set.palette[i % 4];
    return [c[0] + w * (s[0] - c[0]), c[1] + w * (s[1] - c[1]), c[2] + w * (s[2] - c[2])] as Palette;
  });
}

/** The side a set plays on in Duality mode, if any. */
export function worldOf(styleId: string): World | undefined {
  return styleSetById(styleId)?.world;
}

/**
 * The side a state belongs to. Breakdowns and the wind-down are the dark
 * side; grooves, drops and peaks the light side. A build stays where it
 * started, so a build out of a breakdown rises in the dark and the drop
 * snaps to the light.
 */
export function worldFor(state: DirectorState, current: World): World {
  if (state === 'AMBIENT' || state === 'COOLDOWN') return 'dark';
  if (state === 'BUILDUP') return current;
  return 'light';
}
