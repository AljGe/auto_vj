/** Transition effects a cut can carry: ids shared by the director, the renderer and the HUD. */

import type { DirectorState, World } from './types';

export interface TransitionDef {
  id: string;
  name: string;
  /** `modern`: VJ-style; `classic`: slideware (cube, page curl...); `extinct`: Extinct Futures wipes; `donk`: Fossil Record novelty. */
  family: 'modern' | 'classic' | 'extinct' | 'donk';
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
  /** Style sets the director limits this transition to when auto-picking; omit for all sets. */
  styles?: string[];
  /** Shortest length in beats, however it is fired: gags that need their beats to read. */
  minBeats?: number;
}

/** The plain crossfade; also what a cut without `fx` (or with an unknown one) shows. */
export const TRANSITION_DEFAULT = 'dissolve';

export const TRANSITIONS: readonly TransitionDef[] = [
  { id: 'dissolve', name: 'Dissolve', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['light', 'dark'] },
  { id: 'luma', name: 'Luma fade', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['dark'] },
  { id: 'burn', name: 'Film burn', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['dark'] },
  { id: 'ripple', name: 'Ripple', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN'], worlds: ['dark'] },
  { id: 'swirl', name: 'Swirl', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'], worlds: ['dark'] },
  { id: 'kaleido', name: 'Kaleidoscope', family: 'modern', smooth: true, punch: true, states: ['AMBIENT', 'BUILDUP', 'PEAK'], worlds: ['light'] },
  { id: 'glitch', name: 'Glitch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'] },
  { id: 'whip', name: 'Whip pan', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'] },
  { id: 'zoom', name: 'Zoom punch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'] },
  { id: 'slices', name: 'Slices', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'] },
  { id: 'pixelate', name: 'Pixelate', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'] },
  { id: 'iris', name: 'Iris', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light', 'dark'] },
  { id: 'wipe', name: 'Light wipe', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light', 'dark'] },
  { id: 'cube', name: 'Cube', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'], worlds: ['light'] },
  { id: 'flip', name: 'Flip', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'], worlds: ['light'] },
  { id: 'doors', name: 'Doors', family: 'classic', smooth: true, punch: false, states: ['GROOVE', 'BUILDUP', 'COOLDOWN'], worlds: ['light'] },
  { id: 'page-curl', name: 'Page curl', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'] },
  { id: 'crinkle', name: 'Crumpled paper', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'] },
  { id: 'shatter', name: 'Shatter', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'] },
  { id: 'blinds', name: 'Blinds', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'], worlds: ['light'] },
  { id: 'checker', name: 'Checkerboard', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'], worlds: ['light'] },
  { id: 'aero-wipe', name: 'Aero water wipe', family: 'extinct', smooth: true, punch: true, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct'] },
  { id: 'ink-bloom', name: 'Vectorhearts ink', family: 'extinct', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['extinct'] },
  { id: 'alegria-wipe', name: 'Alegria arm', family: 'extinct', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['extinct'] },
  { id: 'star-wipe', name: 'Star wipe', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'heart-wipe', name: 'Heart wipe', family: 'donk', smooth: true, punch: true, states: ['AMBIENT', 'GROOVE', 'COOLDOWN'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'newspaper', name: 'Newspaper spin', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'crt-off', name: 'Tube off', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'dial-up', name: 'Dial-up', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'goo', name: 'Goo', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'meteor', name: 'Meteor', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'hypno', name: 'Hypno spiral', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'jelly', name: 'Jelly', family: 'donk', smooth: false, punch: true, states: ['GROOVE', 'PEAK'], worlds: ['light'], styles: ['fossil-record'] },
  { id: 'chomp', name: 'Rex chomp', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
  { id: 'egg-hatch', name: 'Egg hatch', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
  { id: 'iris-peek', name: 'Iris peek', family: 'donk', smooth: true, punch: false, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
  { id: 'claw-tear', name: 'Claw tear', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'], worlds: ['light'], styles: ['fossil-record'], minBeats: 4 },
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
 * The candidates for a cut: enabled, not kept for a crossing, of the right pace, suited to the state
 * and, in Duality mode, to the side on screen. The side filter, then the state
 * filter, is dropped when it leaves nothing. Empty when every transition of
 * that pace is switched off.
 */
export function transitionPool(
  state: DirectorState,
  punch: boolean,
  off: readonly string[] = [],
  world?: World,
  style?: string,
): TransitionDef[] {
  const paced = TRANSITIONS.filter((t) => !t.crossing && (punch ? t.punch : t.smooth) && !off.includes(t.id));
  const styled = paced.filter((t) => !t.styles || (style !== undefined && style !== '' && t.styles.includes(style)));
  const inScope = styled.length > 0 ? styled : paced;
  const sided = world ? inScope.filter((t) => t.worlds.includes(world)) : inScope;
  const base = sided.length > 0 ? sided : inScope;
  const suited = base.filter((t) => t.states.includes(state));
  return suited.length > 0 ? suited : base;
}
