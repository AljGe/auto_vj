/**
 * Stings: small SVG animations that play over the show on section events
 * (drop, pre-drop countdown, build-up, breakdown, peak, phrase) or by hand.
 * Pure data: no DOM here.
 */

import type { StingTrigger } from '@autovj/core';
import { STING_FONTS, STING_LOOKS } from './fonts';
import type { StingFont, StingLook } from './fonts';

export const STING_TRIGGERS: readonly StingTrigger[] = [
  'drop',
  'predrop',
  'countin',
  'buildup',
  'breakdown',
  'peak',
  'groove',
  'phrase',
  'manual',
];

export const STING_PRESETS = [
  'stamp',
  'draw-on',
  'countdown',
  'drift',
  'pulse',
  'spin',
  'glitch-in',
  'wordart',
  'marquee',
  'bounce',
  'pop-in',
  'newspaper',
  'whisper',
  'progress',
  'widen',
  'deflate',
  'streak',
  'slam',
  'chant',
  'type-on',
  'breathe',
] as const;
export type StingPreset = (typeof STING_PRESETS)[number];

/** Presets that move a text sting word by word or letter by letter. */
export const KINETIC_PRESETS: readonly StingPreset[] = ['slam', 'chant', 'type-on', 'breathe'];

export const STING_BLENDS = ['plus-lighter', 'screen', 'normal'] as const;
export type StingBlend = (typeof STING_BLENDS)[number];

export const STING_COLOURS = ['original', 'tint'] as const;
export type StingColour = (typeof STING_COLOURS)[number];

/** Duality side a sting plays on; `any` plays on both. */
export const STING_WORLDS = ['any', 'light', 'dark'] as const;
export type StingWorld = (typeof STING_WORLDS)[number];

export interface StingDef {
  id: string;
  name: string;
  /** Sanitised SVG markup; unused by the `countdown` preset, which draws numerals, and by text stings. */
  svg: string;
  /**
   * A text sting: the phrase drawn as live text instead of the SVG, so every
   * word and letter can move on its own. A newline or ` / ` breaks a line.
   */
  text: string;
  font: StingFont;
  look: StingLook;
  /** Built-in revision: saved settings of an older revision are dropped (all but `enabled`). */
  rev: number;
  builtin: boolean;
  enabled: boolean;
  /** Section events that start this sting; `manual` means button/hotkey only. */
  triggers: StingTrigger[];
  preset: StingPreset;
  /** Length in beats (0.5 s per beat while no tempo is known). */
  durBeats: number;
  /** Centre of the mark, 0..1 of the picture. */
  x: number;
  y: number;
  /** Size of the mark's box as a fraction of the picture's shorter side. */
  scale: number;
  blend: StingBlend;
  /** Glow strength 0..1 (CSS drop-shadow in the palette colour); 0 is off. */
  glow: number;
  /** `tint` recolours the whole mark with director palette colour `tintSlot`. */
  colour: StingColour;
  tintSlot: number;
  /** Kick-pulse scale amount 0..1. */
  react: number;
  /** Chance 0..1 that a matching event plays it. */
  probability: number;
  /** Plays on every Nth matching event. */
  every: number;
  /** In Duality mode, plays only on this side; `any` on both. Outside Duality mode it is ignored. */
  world: StingWorld;
  /** Style set ids it plays in; empty plays in every set. */
  styles: string[];
}

export const STING_LIMITS = {
  /** Largest SVG accepted by the importer, in UTF-8 bytes. */
  svgBytes: 200_000,
  /** All imported SVGs together (they are persisted in localStorage). */
  totalBytes: 1_500_000,
  /** Characters of a text sting. */
  textChars: 120,
  /** Above this many letters a text sting moves by word only. */
  letters: 64,
  /** Elements in one SVG after sanitising. */
  nodes: 3000,
  /** Stings in the list, built-ins included. */
  count: 96,
  /** Stings on screen at once. */
  active: 3,
  /** Style sets one sting can be scoped to. */
  styles: 8,
  minBeats: 0.5,
  maxBeats: 64,
} as const;

export const DEFAULT_STING: Omit<StingDef, 'id' | 'name' | 'svg'> = {
  text: '',
  font: 'impact',
  look: 'plain',
  rev: 0,
  builtin: false,
  enabled: true,
  triggers: ['manual'],
  preset: 'stamp',
  durBeats: 4,
  x: 0.5,
  y: 0.5,
  scale: 0.5,
  blend: 'plus-lighter',
  glow: 0.4,
  colour: 'tint',
  tintSlot: 2,
  react: 0.3,
  probability: 1,
  every: 1,
  world: 'any',
  styles: [],
};

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Clamp and complete a sting that came from storage, the channel or the HUD.
 * Returns null when it has no usable id. The SVG is NOT checked here: every
 * consumer that turns it into DOM runs it through the sanitiser.
 */
export function normalizeSting(raw: unknown, base: Omit<StingDef, 'id' | 'name' | 'svg'> = DEFAULT_STING): StingDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.length === 0 || r.id.length > 64) return null;
  const triggers = Array.isArray(r.triggers)
    ? STING_TRIGGERS.filter((t) => (r.triggers as unknown[]).includes(t))
    : [...base.triggers];
  return {
    id: r.id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 48) : 'Sting',
    svg: typeof r.svg === 'string' ? r.svg : '',
    text:
      typeof r.text === 'string'
        ? r.text
            .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
            .trim()
            .slice(0, STING_LIMITS.textChars)
        : base.text,
    font: oneOf(r.font, STING_FONTS, base.font),
    look: oneOf(r.look, STING_LOOKS, base.look),
    rev: Math.round(num(r.rev, base.rev, 0, 1e6)),
    builtin: r.builtin === true,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    triggers,
    preset: oneOf(r.preset, STING_PRESETS, base.preset),
    durBeats: num(r.durBeats, base.durBeats, STING_LIMITS.minBeats, STING_LIMITS.maxBeats),
    x: num(r.x, base.x, 0, 1),
    y: num(r.y, base.y, 0, 1),
    scale: num(r.scale, base.scale, 0.05, 1.5),
    blend: oneOf(r.blend, STING_BLENDS, base.blend),
    glow: num(r.glow, base.glow, 0, 1),
    colour: oneOf(r.colour, STING_COLOURS, base.colour),
    tintSlot: Math.round(num(r.tintSlot, base.tintSlot, 0, 3)),
    react: num(r.react, base.react, 0, 1),
    probability: num(r.probability, base.probability, 0, 1),
    every: Math.round(num(r.every, base.every, 1, 16)),
    world: oneOf(r.world, STING_WORLDS, base.world),
    styles: Array.isArray(r.styles)
      ? [...new Set(r.styles.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 48))].slice(0, STING_LIMITS.styles)
      : [...base.styles],
  };
}
