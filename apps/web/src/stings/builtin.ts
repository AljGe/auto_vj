/**
 * Built-in example stings: original geometric marks, hand-written for this
 * project. They draw in `currentColor`, so `original` shows them white and
 * `tint` gives them a director palette colour.
 */

import { EXTINCT_STINGS } from './extinct';
import { DEFAULT_STING } from './types';
import type { StingDef } from './types';

const HEAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';

const BURST = `${HEAD} stroke-width="2.5">
<path d="M50 4 57 36 82 14 66 43 96 50 66 57 82 86 57 64 50 96 43 64 18 86 34 57 4 50 34 43 18 14 43 36Z" fill="currentColor" fill-opacity="0.22"/>
<circle cx="50" cy="50" r="8" fill="currentColor" stroke="none"/>
</svg>`;

const RINGS = `${HEAD} stroke-width="2.5">
<circle cx="50" cy="50" r="10" stroke-width="4"/>
<circle cx="50" cy="50" r="22"/>
<circle cx="50" cy="50" r="34" stroke-width="2"/>
<circle cx="50" cy="50" r="46" stroke-width="1.5"/>
<path d="M50 0v8M50 92v8M0 50h8M92 50h8" stroke-width="1.5"/>
</svg>`;

const BOLT = `${HEAD} stroke-width="3">
<path d="M58 4 22 54H44L36 96 78 40H54Z" fill="currentColor" fill-opacity="0.9"/>
</svg>`;

const CHEVRONS = `${HEAD} stroke-width="7">
<path d="M20 38 50 14 80 38"/>
<path d="M20 62 50 38 80 62"/>
<path d="M20 86 50 62 80 86"/>
</svg>`;

const PRISM = `${HEAD} stroke-width="2.5">
<path d="M50 8 92 84H8Z"/>
<path d="M26 58Q50 34 74 58 50 82 26 58Z"/>
<circle cx="50" cy="58" r="7" fill="currentColor" stroke="none"/>
<path d="M50 8V40M8 84 30 64M92 84 70 64" stroke-width="1.5"/>
</svg>`;

const WAVE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5">
<path d="M4 40H22L30 22 40 58 50 8 62 72 74 16 86 64 96 28 106 52 116 34 124 46 132 40H156"/>
<path d="M4 40H156" stroke-width="1" stroke-opacity="0.5"/>
</svg>`;

const DIAMOND = `${HEAD} stroke-width="4">
<path d="M50 8 92 50 50 92 8 50Z"/>
<path d="M50 32 68 50 50 68 32 50Z" fill="currentColor" stroke="none"/>
</svg>`;

/** Revision of every entry here: 2 scoped them to style sets (December 2026). */
const REV = 2;

/** Sets where loud geometric marks fit; the photographic and botanical sets stay clean. */
const GRAPHIC = ['extinct', 'fossil-record', 'warehouse', 'light-lab', 'dog-showroom'];
/** Sets where soft, slow marks fit. */
const SOFT = ['inner-landscape', 'bloom', 'light-lab'];

function builtin(id: string, name: string, svg: string, patch: Partial<StingDef>): StingDef {
  return { ...DEFAULT_STING, id, name, svg, builtin: true, ...patch, rev: REV };
}

export const BUILT_IN_STINGS: readonly StingDef[] = [
  builtin('burst', 'Burst', BURST, { triggers: ['drop'], preset: 'stamp', durBeats: 4, scale: 0.8, glow: 0.6, react: 0.5, world: 'light', styles: GRAPHIC }),
  builtin('countdown', 'Countdown', '', {
    triggers: ['predrop', 'countin'],
    preset: 'countdown',
    durBeats: 4,
    scale: 0.7,
    blend: 'normal',
    glow: 0.3,
    colour: 'original',
    font: 'impact',
    look: 'chrome',
    react: 0,
  }),
  builtin('rings', 'Rings', RINGS, { triggers: ['buildup'], preset: 'draw-on', durBeats: 8, scale: 0.7, tintSlot: 3, react: 0.15, styles: SOFT }),
  builtin('prism', 'Prism', PRISM, {
    triggers: ['breakdown'],
    preset: 'drift',
    durBeats: 16,
    scale: 0.55,
    blend: 'screen',
    glow: 0.3,
    tintSlot: 1,
    react: 0,
    world: 'dark',
    styles: SOFT,
  }),
  builtin('bolt', 'Bolt', BOLT, { triggers: ['peak'], preset: 'glitch-in', durBeats: 4, scale: 0.6, glow: 0.5, react: 0.4, world: 'light', styles: GRAPHIC }),
  builtin('wave', 'Wave', WAVE, {
    triggers: ['groove'],
    preset: 'draw-on',
    durBeats: 4,
    y: 0.72,
    scale: 0.6,
    enabled: false,
    tintSlot: 3,
    world: 'light',
  }),
  builtin('chevrons', 'Chevrons', CHEVRONS, { triggers: ['manual'], preset: 'pulse', durBeats: 4, scale: 0.45, react: 0 }),
  builtin('diamond', 'Diamond', DIAMOND, {
    triggers: ['phrase'],
    preset: 'pulse',
    durBeats: 2,
    scale: 0.22,
    y: 0.2,
    glow: 0.3,
    enabled: false,
    react: 0,
  }),
  // Mantras for the dark side: a whispered lowercase subtitle in a serif that
  // slowly tracks out, word by word in the empty lower third.
  ...(
    [
      ['mantra-landscape', 'Mantra: inner landscape', 'i protect my inner landscape from all harm'],
      ['mantra-nothing', 'Mantra: nothing disappears', 'nothing truly disappears'],
      ['mantra-ash', 'Mantra: ash', 'breathe in the ash'],
      ['mantra-door', 'Mantra: door', 'every forest is a door'],
      ['mantra-held', 'Mantra: held', 'i am held by the light'],
      ['mantra-sky', 'Mantra: sky', 'breathe. the sky is open'],
      ['mantra-beneath', 'Mantra: pentimento', 'something luminous waits beneath the surface'],
      ['mantra-sanctuary', 'Mantra: sanctuary', 'this quiet earth is a sanctuary'],
      ['mantra-veil', 'Mantra: veil', 'let the sky part gently'],
      ['mantra-forever', 'Mantra: forever', 'i keep what is tender safe, forever'],
    ] as const
  ).map(([id, name, text]) =>
    builtin(id, name, '', {
        text,
      font: 'serif',
      look: 'whisper',
      triggers: ['breakdown'],
      preset: 'breathe',
      durBeats: 24,
      y: 0.83,
      scale: 1.35,
      blend: 'screen',
      colour: 'original',
      glow: 0.25,
      tintSlot: 3,
      react: 0,
      world: 'dark',
      styles: ['inner-landscape'],
    }),
  ),
  // Dealership HUD specs for Dog Showroom (opt-in/manual; the canvas renders the full telemetry HUD).
  ...(
    [
      ['showroom-edition', 'Showroom: Street Mix', '2024 STREET MIX / (LIMITED EDITION)', 'drop', 'slam', 0.5],
      ['showroom-drive', 'Showroom: 4-Paw Drive', '4-PAW DRIVE / ALL-TERRAIN', 'groove', 'type-on', 0.82],
      ['showroom-treats', 'Showroom: 0-60 Treats', '0-60 TREATS: / 1.2 SEC', 'peak', 'slam', 0.5],
      ['showroom-aero', 'Showroom: Ear-Perk Aero', 'EAR-PERK / AERODYNAMICS', 'buildup', 'type-on', 0.2],
    ] as const
  ).map(([id, name, text, trigger, preset, y]) =>
    builtin(id, name, '', {
        text,
      font: 'system',
      look: 'chrome',
      triggers: [trigger],
      preset,
      durBeats: 8,
      y,
      scale: 0.72,
      blend: 'plus-lighter',
      colour: 'tint',
      tintSlot: 1,
      glow: 0.45,
      react: 0.35,
      enabled: false,
      world: 'light',
      styles: ['dog-showroom'],
    }),
  ),
  ...EXTINCT_STINGS,
];
