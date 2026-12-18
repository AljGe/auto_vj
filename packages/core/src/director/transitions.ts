/** Transition effects a cut can carry: ids shared by the director, the renderer and the HUD. */

import type { DirectorState, World } from './types';

export interface TransitionDef {
  id: string;
  name: string;
  /** `modern`: VJ-style; `classic`: slideware (cube, page curl...); `inner`: Inner Landscape pentimento & portals; `extinct`: Extinct Futures wipes; `bloom`: Bloom rhythmic botanical; `donk`: Fossil Record novelty. */
  family: 'modern' | 'classic' | 'inner' | 'extinct' | 'bloom' | 'donk';
  /** Reads well over a bar or more. */
  smooth: boolean;
  /** Reads well in a single beat (phrase cuts). */
  punch: boolean;
  /** States the director uses it in. */
  states: DirectorState[];
  /** Duality sides it suits: slow, organic moves for the dark side, everything snappy for the light. */
  worlds: World[];
  /** Kept for the cut that crosses into this Duality side; never drawn at random. */
  crossing?: World;
  /** Style sets the director may pick this in; omit for every set. */
  styles?: string[];
  /** Shortest length in beats, however it is fired: gags that need their beats to read. */
  minBeats?: number;
}

/** The plain crossfade; also what a cut without `fx` (or with an unknown one) shows. */
export const TRANSITION_DEFAULT = 'dissolve';

export const TRANSITIONS: readonly TransitionDef[] = [
  { id: 'dissolve', name: 'Dissolve', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['light', 'dark'] },
  { id: 'luma', name: 'Luma fade', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['dark', 'light'], styles: ['inner-landscape', 'dog-showroom'] },
  { id: 'burn', name: 'Film burn', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['dark', 'light'], styles: ['inner-landscape', 'dog-showroom'] },
  { id: 'ripple', name: 'Ripple', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN'], worlds: ['dark', 'light'], styles: ['inner-landscape', 'bloom', 'light-lab'] },
  { id: 'swirl', name: 'Swirl', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'], worlds: ['dark', 'light'], styles: ['inner-landscape', 'bloom', 'light-lab'] },
  { id: 'kaleido', name: 'Kaleidoscope', family: 'modern', smooth: true, punch: true, states: ['AMBIENT', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct', 'bloom', 'warehouse', 'light-lab'] },
  { id: 'glitch', name: 'Glitch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct', 'warehouse', 'dog-showroom', 'rex-extinction'] },
  { id: 'whip', name: 'Whip pan', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'], styles: ['extinct', 'warehouse', 'dog-showroom', 'rex-extinction'] },
  { id: 'zoom', name: 'Zoom punch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct', 'bloom', 'warehouse', 'dog-showroom', 'rex-extinction'] },
  { id: 'slices', name: 'Slices', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'], styles: ['extinct', 'warehouse', 'dog-showroom'] },
  { id: 'pixelate', name: 'Pixelate', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'], styles: ['extinct', 'warehouse'] },
  { id: 'iris', name: 'Iris', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light', 'dark'] },
  { id: 'wipe', name: 'Light wipe', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light', 'dark'] },
  { id: 'cube', name: 'Cube', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'flip', name: 'Flip', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'doors', name: 'Doors', family: 'classic', smooth: true, punch: false, states: ['GROOVE', 'BUILDUP', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'page-curl', name: 'Page curl', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'crinkle', name: 'Crumpled paper', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'shatter', name: 'Shatter', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct', 'warehouse', 'dog-showroom', 'rex-extinction'] },
  { id: 'blinds', name: 'Blinds', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'checker', name: 'Checkerboard', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'pentimento', name: 'Pentimento', family: 'inner', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'portal-veil', name: 'Portal veil', family: 'inner', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'light-veil', name: 'Divine shaft', family: 'inner', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'mist-part', name: 'Mist parting', family: 'inner', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'solarize', name: 'Spectral halo', family: 'inner', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'ash-drift', name: 'Ember & ash', family: 'inner', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['dark'], styles: ['inner-landscape'] },
  { id: 'aero-wipe', name: 'Aero water wipe', family: 'extinct', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct'] },
  { id: 'ink-bloom', name: 'Vectorhearts ink', family: 'extinct', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct'] },
  { id: 'alegria-wipe', name: 'Alegria arm', family: 'extinct', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'petal-unfurl', name: 'Petal unfurl', family: 'bloom', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['bloom'] },
  { id: 'corolla-iris', name: 'Corolla iris', family: 'bloom', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['bloom'] },
  { id: 'petal-cascade', name: 'Petal cascade', family: 'bloom', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['bloom'] },
  { id: 'kaleido-bloom', name: 'Kaleido bloom', family: 'bloom', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['bloom'] },
  { id: 'pollen-pulse', name: 'Pollen pulse', family: 'bloom', smooth: true, punch: true, states: ['AMBIENT', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['bloom'] },
  { id: 'lotus-fold', name: 'Lotus fold', family: 'bloom', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['light'], styles: ['bloom'] },
  { id: 'star-wipe', name: 'Star wipe', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'heart-wipe', name: 'Heart wipe', family: 'donk', smooth: true, punch: true, states: ['AMBIENT', 'GROOVE', 'COOLDOWN'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'newspaper', name: 'Newspaper spin', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'crt-off', name: 'Tube off', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'dial-up', name: 'Dial-up', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'goo', name: 'Goo', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'meteor', name: 'Meteor', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record', 'rex-extinction'] },
  { id: 'hypno', name: 'Hypno spiral', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'jelly', name: 'Jelly', family: 'donk', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'chomp', name: 'Rex chomp', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record', 'rex-extinction'], minBeats: 4 },
  { id: 'egg-hatch', name: 'Egg hatch', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
  { id: 'iris-peek', name: 'Iris peek', family: 'donk', smooth: true, punch: false, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
  { id: 'claw-tear', name: 'Claw tear', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record', 'rex-extinction'], minBeats: 4 },
  // Duality crossings: the glass of the light side breaks and drains away to the dark; the dark side blows out to white and resolves into the light.
  { id: 'glass-drain', name: 'Glass shatter', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN'], worlds: ['dark'], crossing: 'dark' },
  { id: 'blowout', name: 'Exposure blowout', family: 'modern', smooth: true, punch: true, states: ['DROP', 'GROOVE', 'PEAK'], worlds: ['light'], crossing: 'light' },
];

/** The transition kept for a cut into `world`, unless switched off. */
export function crossingFx(world: World, off: readonly string[] = []): string | null {
  return TRANSITIONS.find((t) => t.crossing === world && !off.includes(t.id))?.id ?? null;
}

export function transitionById(id: string): TransitionDef | undefined {
  return TRANSITIONS.find((t) => t.id === id);
}

/**
 * What a set may draw: the transitions scoped to it plus the unscoped ones.
 * Without a set (All), or for a set no transition names (imported scenes), the
 * general-purpose modern and classic families. A set whose whole kit of that
 * pace is switched off falls back to everything of that pace.
 */
function kitFor(paced: TransitionDef[], style?: string): TransitionDef[] {
  const general = paced.filter((t) => !t.styles || t.family === 'modern' || t.family === 'classic');
  if (!style || !TRANSITIONS.some((t) => t.styles?.includes(style))) return general;
  const kit = paced.filter((t) => !t.styles || t.styles.includes(style));
  return kit.length > 0 ? kit : paced;
}

/**
 * The candidates for a cut: enabled, not kept for a crossing, of the right pace, in the
 * set's kit, suited to the state and, in Duality mode, to the side on screen. The side
 * filter, then the state filter, is dropped when it leaves nothing. Empty when every
 * transition of that pace is switched off.
 */
export function transitionPool(
  state: DirectorState,
  punch: boolean,
  off: readonly string[] = [],
  world?: World,
  style?: string,
): TransitionDef[] {
  const paced = TRANSITIONS.filter((t) => !t.crossing && (punch ? t.punch : t.smooth) && !off.includes(t.id));
  const inScope = kitFor(paced, style);
  const sided = world ? inScope.filter((t) => t.worlds.includes(world)) : inScope;
  const base = sided.length > 0 ? sided : inScope;
  const suited = base.filter((t) => t.states.includes(state));
  return suited.length > 0 ? suited : base;
}
