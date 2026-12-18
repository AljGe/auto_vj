/** Style sets: named groups of scenes the director stays inside and cycles between. */

import type { DirectorState, Palette, World } from './types';

export interface StyleSet {
  id: string;
  name: string;
  /** One line for the HUD. */
  blurb: string;
  /** Four stops blended into the director palette while the set is on screen; absent when weight is 0. */
  palette?: [Palette, Palette, Palette, Palette];
  /** 0: the director palette as is; 1: the set's palette only. */
  weight: number;
  /** Bars multiplier for the auto cycle; 1 when absent. Small sets run longer. */
  bars?: number;
  /** Side of the Duality show the set plays on; none: not used in Duality mode. */
  world?: World;
  /** Excluded from automatic Auto/Duality cycling and crowd voting; only entered manually. */
  manualOnly?: boolean;
}

/** Operator choice: cycle automatically, ignore sets, or pin one set by id. */
export const STYLE_AUTO = 'auto';
export const STYLE_ALL = 'all';
/** Swing between the light and dark sets with the music. */
export const STYLE_DUALITY = 'duality';
/** The set imported scenes without a style of their own are given. */
export const STYLE_IMPORTED = 'imported';

/**
 * Built-in sets, in cycling order. Scenes name the sets they belong to; a set
 * id that no catalog scene uses is skipped. Ids not listed here (imported
 * scenes) cycle after these with no palette tint.
 */
export const STYLE_SETS: readonly StyleSet[] = [
  {
    id: 'inner-landscape',
    name: 'Inner Landscape',
    blurb: 'Sky and water portals, celestial veils, light beings, burning ridges and flooded groves; biospiritual, photographic',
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
    blurb: 'Iridescent flowers, morphing 3D petals, floating gardens, floral vortices, prism blooms and flower chains',
    palette: [
      [0.08, 0.26, 0.98],
      [0.8, 0.82, 0.88],
      [1.0, 0.4, 0.08],
      [1.0, 0.48, 0.62],
    ],
    weight: 1,
    bars: 1.2,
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
    bars: 1.5,
    world: 'light',
  },
  {
    id: 'light-lab',
    name: 'Light Lab',
    blurb: 'Abstract fields, ink and feedback; the director palette untouched',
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
    bars: 1.2,
  },
  {
    id: 'dog-showroom',
    name: 'Dog Showroom',
    blurb: 'Raw 360° speed-ramp orbits and velocity-zoom animal portraits in a brutalist sunlit courtyard',
    palette: [
      [0.10, 0.09, 0.08],
      [0.44, 0.43, 0.40],
      [0.92, 0.68, 0.36],
      [0.96, 0.94, 0.90],
    ],
    weight: 0.45,
    bars: 1.2,
    world: 'light',
  },
  {
    id: 'rex-extinction',
    name: 'Rex Extinction',
    blurb: 'Four-act 4th-wall T-Rex set: idyllic virtual meadow, volcanic breakout, colossal chomp and extinction comet',
    palette: [
      [1.0, 0.65, 0.16],
      [0.22, 0.96, 0.36],
      [0.95, 0.14, 0.1],
      [0.88, 0.97, 1.0],
    ],
    weight: 0.45,
    manualOnly: true,
  },
];

export interface ShowpieceDef {
  id: string;
  name: string;
  acts: readonly { sceneId: string; label: string }[];
}

export const REX_SHOWPIECE_ID = 'rex-extinction';

export const REX_SHOWPIECE_ACTS = [
  { sceneId: 'rex-meadow', label: 'Meadow' },
  { sceneId: 'rex-breakout', label: 'Breakout' },
  { sceneId: 'rex-apex', label: 'Apex' },
  { sceneId: 'rex-comet', label: 'Comet' },
] as const;

export const SHOWPIECES: Readonly<Record<string, ShowpieceDef>> = {
  [REX_SHOWPIECE_ID]: {
    id: REX_SHOWPIECE_ID,
    name: 'Rex Extinction',
    acts: REX_SHOWPIECE_ACTS,
  },
};

export function isManualOnlyStyle(id: string): boolean {
  return styleSetById(id)?.manualOnly === true;
}

export type PaletteStops = [Palette, Palette, Palette, Palette];

/** Operator-selectable Bloom gradients; `custom` uses `ShowSettings.bloomCustom`. */
export const BLOOM_PALETTES: readonly { id: string; name: string; stops: PaletteStops }[] = [
  {
    id: 'chains',
    name: 'Chains',
    stops: [
      [0.08, 0.26, 0.98],
      [0.8, 0.82, 0.88],
      [1.0, 0.4, 0.08],
      [1.0, 0.48, 0.62],
    ],
  },
  {
    id: 'meadow',
    name: 'Meadow',
    stops: [
      [0.2, 0.36, 0.98],
      [0.97, 0.91, 0.78],
      [0.26, 0.6, 0.14],
      [1.0, 0.3, 0.42],
    ],
  },
  {
    id: 'abyss',
    name: 'Abyss',
    stops: [
      [0.01, 0.03, 0.08],
      [0.04, 0.26, 0.33],
      [0.42, 0.7, 0.66],
      [0.8, 0.86, 0.9],
    ],
  },
  {
    id: 'ember',
    name: 'Ember',
    stops: [
      [0.16, 0.02, 0.03],
      [0.55, 0.18, 0.06],
      [0.95, 0.55, 0.16],
      [1.0, 0.86, 0.58],
    ],
  },
  {
    id: 'nocturne',
    name: 'Nocturne',
    stops: [
      [0.03, 0.03, 0.12],
      [0.22, 0.08, 0.36],
      [0.72, 0.38, 0.5],
      [0.98, 0.9, 0.8],
    ],
  },
  {
    id: 'orchid',
    name: 'Orchid',
    stops: [
      [0.1, 0.02, 0.1],
      [0.36, 0.08, 0.32],
      [0.78, 0.42, 0.8],
      [0.98, 0.8, 0.86],
    ],
  },
];
export const PALETTE_CUSTOM = 'custom';
export const DEFAULT_BLOOM_PALETTES = ['chains', 'meadow'];

/**
 * The Bloom stops for the `step`-th phrase: the operator's picks in turn,
 * `custom` meaning `custom`. Unknown ids are skipped; nothing usable gives the
 * set's own stops.
 */
export function bloomStops(picks: readonly string[] | undefined, custom: readonly Palette[] | undefined, step: number): PaletteStops | undefined {
  const usable: PaletteStops[] = [];
  for (const id of picks ?? DEFAULT_BLOOM_PALETTES) {
    if (id === PALETTE_CUSTOM) {
      if (custom && custom.length >= 4 && custom.slice(0, 4).every(validColor)) {
        usable.push(custom.slice(0, 4).map((c) => [c[0], c[1], c[2]]) as PaletteStops);
      }
      continue;
    }
    const preset = BLOOM_PALETTES.find((p) => p.id === id);
    if (preset) usable.push(preset.stops);
  }
  if (usable.length === 0) return undefined;
  const i = ((Math.floor(step) % usable.length) + usable.length) % usable.length;
  return usable[i];
}

function validColor(c: readonly number[]): boolean {
  return c.length >= 3 && c.slice(0, 3).every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
}

export function styleSetById(id: string): StyleSet | undefined {
  return STYLE_SETS.find((s) => s.id === id);
}

/** Display name for any set id, including ones without a definition. */
export function styleName(id: string): string {
  const set = styleSetById(id);
  if (set) return set.name;
  return id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');
}

/** Operator ids that are not sets; a scene that names one is ignored as a set. */
const RESERVED_STYLE_IDS = new Set([STYLE_AUTO, STYLE_ALL, STYLE_DUALITY]);

/**
 * Cycling order of the set ids the scenes use: built-in order first, then the
 * rest sorted. Reserved operator ids are skipped.
 */
export function styleOrder(ids: Iterable<string>): string[] {
  const present = new Set([...ids].filter((id) => !RESERVED_STYLE_IDS.has(id)));
  const known = STYLE_SETS.map((s) => s.id).filter((id) => present.has(id));
  const rest = [...present].filter((id) => !styleSetById(id)).sort();
  return [...known, ...rest];
}

/** Bars multiplier for a set's auto cycle; 1 for sets without a definition. */
export function styleBars(styleId: string): number {
  return styleSetById(styleId)?.bars ?? 1;
}

/** The director palette pulled towards a set's own stops, or `override` in their place. */
export function tintPalette(palette: Palette[], styleId: string, override?: readonly Palette[]): Palette[] {
  const set = styleSetById(styleId);
  const stops = override ?? set?.palette;
  if (!set || set.weight <= 0 || !stops) return palette;
  const w = set.weight;
  return palette.map((c, i) => {
    const s = stops[i % 4];
    return [c[0] + w * (s[0] - c[0]), c[1] + w * (s[1] - c[1]), c[2] + w * (s[2] - c[2])] as Palette;
  });
}

/**
 * The side a set plays on in Duality mode, if any. Imported scenes have no set
 * definition; they play on the light side so Duality does not hide them.
 */
export function worldOf(styleId: string): World | undefined {
  if (styleId === STYLE_IMPORTED) return 'light';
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
