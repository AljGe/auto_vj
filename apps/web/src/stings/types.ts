/**
 * Stings: small SVG animations that play over the show on section events
 * (drop, pre-drop countdown, build-up, breakdown, peak, phrase) or by hand.
 * Pure data: no DOM here.
 */

import type { StingTrigger } from '@autovj/core';

export const STING_TRIGGERS: readonly StingTrigger[] = [
  'drop',
  'predrop',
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
] as const;
export type StingPreset = (typeof STING_PRESETS)[number];

export const STING_BLENDS = ['plus-lighter', 'screen', 'normal'] as const;
export type StingBlend = (typeof STING_BLENDS)[number];

export const STING_COLOURS = ['original', 'tint'] as const;
export type StingColour = (typeof STING_COLOURS)[number];

export interface StingDef {
  id: string;
  name: string;
  /** Sanitised SVG markup; unused by the `countdown` preset, which draws numerals. */
  svg: string;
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
}

export const STING_LIMITS = {
  /** Largest SVG accepted by the importer, in UTF-8 bytes. */
  svgBytes: 200_000,
  /** All imported SVGs together (they are persisted in localStorage). */
  totalBytes: 1_500_000,
  /** Elements in one SVG after sanitising. */
  nodes: 3000,
  /** Stings in the list, built-ins included. */
  count: 96,
  /** Stings on screen at once. */
  active: 3,
  minBeats: 0.5,
  maxBeats: 64,
} as const;

export const DEFAULT_STING: Omit<StingDef, 'id' | 'name' | 'svg'> = {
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
  };
}
