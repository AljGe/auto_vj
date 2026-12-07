/** Transition effects a cut can carry: ids shared by the director, the renderer and the HUD. */

import type { DirectorState } from './types';

export interface TransitionDef {
  id: string;
  name: string;
  /** `modern`: VJ-style; `classic`: slideware (cube, page curl...); `donk`: extinct novelty (star wipe, meteor, goo...). */
  family: 'modern' | 'classic' | 'donk';
  /** Reads well over a bar or more. */
  smooth: boolean;
  /** Reads well in a single beat (phrase cuts). */
  punch: boolean;
  /** States the director uses it in. */
  states: DirectorState[];
}

/** The plain crossfade; also what a cut without `fx` (or with an unknown one) shows. */
export const TRANSITION_DEFAULT = 'dissolve';

export const TRANSITIONS: readonly TransitionDef[] = [
  { id: 'dissolve', name: 'Dissolve', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'] },
  { id: 'luma', name: 'Luma fade', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'] },
  { id: 'burn', name: 'Film burn', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'] },
  { id: 'ripple', name: 'Ripple', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN'] },
  { id: 'swirl', name: 'Swirl', family: 'modern', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'] },
  { id: 'kaleido', name: 'Kaleidoscope', family: 'modern', smooth: true, punch: true, states: ['AMBIENT', 'BUILDUP', 'PEAK'] },
  { id: 'glitch', name: 'Glitch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'whip', name: 'Whip pan', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'] },
  { id: 'zoom', name: 'Zoom punch', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'slices', name: 'Slices', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'] },
  { id: 'pixelate', name: 'Pixelate', family: 'modern', smooth: false, punch: true, states: ['GROOVE', 'PEAK'] },
  { id: 'iris', name: 'Iris', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'wipe', name: 'Light wipe', family: 'modern', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'cube', name: 'Cube', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'] },
  { id: 'flip', name: 'Flip', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'] },
  { id: 'doors', name: 'Doors', family: 'classic', smooth: true, punch: false, states: ['GROOVE', 'BUILDUP', 'COOLDOWN'] },
  { id: 'page-curl', name: 'Page curl', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'] },
  { id: 'crinkle', name: 'Crumpled paper', family: 'classic', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'] },
  { id: 'shatter', name: 'Shatter', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'blinds', name: 'Blinds', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'] },
  { id: 'checker', name: 'Checkerboard', family: 'classic', smooth: true, punch: true, states: ['GROOVE', 'COOLDOWN'] },
  { id: 'star-wipe', name: 'Star wipe', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'heart-wipe', name: 'Heart wipe', family: 'donk', smooth: true, punch: true, states: ['AMBIENT', 'GROOVE', 'COOLDOWN'] },
  { id: 'newspaper', name: 'Newspaper spin', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'crt-off', name: 'Tube off', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'PEAK', 'COOLDOWN'] },
  { id: 'dial-up', name: 'Dial-up', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE'] },
  { id: 'goo', name: 'Goo', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP'] },
  { id: 'meteor', name: 'Meteor', family: 'donk', smooth: true, punch: true, states: ['GROOVE', 'BUILDUP', 'PEAK'] },
  { id: 'hypno', name: 'Hypno spiral', family: 'donk', smooth: true, punch: false, states: ['AMBIENT', 'GROOVE', 'BUILDUP'] },
  { id: 'jelly', name: 'Jelly', family: 'donk', smooth: false, punch: true, states: ['GROOVE', 'PEAK'] },
];

export function transitionById(id: string): TransitionDef | undefined {
  return TRANSITIONS.find((t) => t.id === id);
}

/**
 * The candidates for a cut: enabled, of the right pace, suited to the state;
 * the state filter is dropped when it leaves nothing. Empty when every
 * transition of that pace is switched off.
 */
export function transitionPool(state: DirectorState, punch: boolean, off: readonly string[] = []): TransitionDef[] {
  const paced = TRANSITIONS.filter((t) => (punch ? t.punch : t.smooth) && !off.includes(t.id));
  const suited = paced.filter((t) => t.states.includes(state));
  return suited.length > 0 ? suited : paced;
}
