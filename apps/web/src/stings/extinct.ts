/**
 * The Extinct pack: built-in stings of dead slang, lost manners, faded
 * affirmations and Web 1.0 lines, set in fonts that went the same way, plus a
 * few fossils. Fonts are local system font stacks only (nothing is fetched);
 * `textLength` keeps every line in its box whichever fallback a machine picks.
 * No real people are named.
 */

import { DEFAULT_STING } from './types';
import type { StingDef } from './types';

const FONT = {
  comic: "'Comic Sans MS', 'Comic Sans', 'Comic Neue', 'Chalkboard SE', 'Comic Relief', cursive",
  papyrus: "Papyrus, 'Papyrus LET', Herculanum, fantasy",
  impact: "Impact, Haettenschweiler, 'Arial Narrow Bold', 'Anton', sans-serif",
  times: "'Times New Roman', Times, 'Liberation Serif', serif",
  courier: "'Courier New', Courier, 'Liberation Mono', monospace",
  brush: "'Brush Script MT', 'Brush Script Std', 'URW Chancery L', cursive",
  lucida: "'Lucida Handwriting', 'Lucida Calligraphy', 'URW Chancery L', cursive",
  jokerman: "Jokerman, 'Curlz MT', fantasy",
  curlz: "'Curlz MT', Jokerman, fantasy",
  copperplate: "Copperplate, 'Copperplate Gothic Bold', 'Copperplate Gothic Light', serif",
} as const;
type Font = keyof typeof FONT;

const RAINBOW = ['#ff2a2a', '#ff9a00', '#ffee00', '#33dd33', '#2a9dff', '#a43cff'];
const GOLD = ['#fff6b0', '#ffcc33', '#b8860b', '#ffe680', '#c8901a'];
const BUBBLEGUM = ['#ff6ec7', '#ffffff', '#7afcff', '#ff6ec7'];
const SLIME = ['#d4ff3c', '#3cff7a', '#0bd3c8'];

interface Line {
  text: string;
  y: number;
  size: number;
  /** Forced width in viewBox units (`textLength`). */
  width?: number;
  font: Font;
  weight?: 'bold';
  italic?: boolean;
  x?: number;
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function text(l: Line, cx: number, paint: string): string {
  const x = l.x ?? cx;
  const extra =
    (l.weight ? ` font-weight="${l.weight}"` : '') +
    (l.italic ? ' font-style="italic"' : '') +
    (l.width ? ` textLength="${l.width}" lengthAdjust="spacingAndGlyphs"` : '');
  return `<text x="${x}" y="${l.y}" text-anchor="middle" font-family="${FONT[l.font]}" font-size="${l.size}"${extra} ${paint}>${esc(l.text)}</text>`;
}

function open(w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">`;
}

function gradient(stops: readonly string[], vertical = false): string {
  const end = vertical ? 'x2="0" y2="1"' : 'x2="1" y2="0"';
  const s = stops.map((c, i) => `<stop offset="${(i / (stops.length - 1)).toFixed(3)}" stop-color="${c}"/>`).join('');
  return `<defs><linearGradient id="g" x1="0" y1="0" ${end}>${s}</linearGradient></defs>`;
}

/** Classic word art: gradient fill, thick outline, a stepped extrusion behind. */
function wordArt(w: number, h: number, lines: Line[], stops: readonly string[], ink = '#2a0845', vertical = false): string {
  const cx = w / 2;
  const depth = [6, 4, 2]
    .map((d) => lines.map((l) => text(l, cx, `fill="${ink}" transform="translate(${d} ${d})"`)).join(''))
    .join('');
  const face = lines.map((l) => text(l, cx, `fill="url(#g)" stroke="${ink}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`)).join('');
  return `${open(w, h)}${gradient(stops, vertical)}${depth}${face}</svg>`;
}

/** Image-macro caption: white Impact capitals with a black outline. */
function macro(w: number, h: number, lines: Line[]): string {
  const paint = 'fill="#fff" stroke="#000" stroke-width="6" stroke-linejoin="round" paint-order="stroke"';
  return `${open(w, h)}${lines.map((l) => text({ ...l, text: l.text.toUpperCase() }, w / 2, paint)).join('')}</svg>`;
}

/** Plain lettering in currentColor, so `tint` takes the palette colour. */
function plain(w: number, h: number, lines: Line[], rules = false): string {
  const hair = rules ? `<path d="M${w * 0.18} 8H${w * 0.82}M${w * 0.18} ${h - 8}H${w * 0.82}" stroke="currentColor" stroke-width="1" stroke-opacity="0.6"/>` : '';
  return `${open(w, h)}${hair}${lines.map((l) => text(l, w / 2, 'fill="currentColor"')).join('')}</svg>`;
}

/** Scattered multicoloured words, each its own part for the pop-in preset. */
function scatter(words: readonly (readonly [string, number, number, number, string])[]): string {
  const parts = words.map(
    ([word, x, y, angle, colour]) =>
      `<g>${text({ text: word, x, y, size: 30, font: 'comic' }, 0, `fill="${colour}" stroke="#000" stroke-width="2" paint-order="stroke" transform="rotate(${angle} ${x} ${y})"`)}</g>`,
  );
  return `${open(400, 220)}${parts.join('')}</svg>`;
}

const SAUROPOD = `${open(200, 120)}<g fill="currentColor" fill-opacity="0.85" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
<path d="M8 84Q48 66 84 62C96 40 138 36 150 54Q160 30 168 14Q174 4 186 8Q194 12 186 18Q176 18 174 26Q168 50 164 66L162 98H151L148 76Q130 80 112 76L110 98H99L96 74Q88 74 82 72Q50 82 8 84Z"/>
</g><circle cx="182" cy="12" r="1.6" fill="#000"/></svg>`;

const METEOR = `${open(200, 120)}<g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
<path d="M70 44 196 4 178 26 198 30 170 50 190 62 74 80" fill="currentColor" fill-opacity="0.3"/>
<circle cx="58" cy="64" r="26" fill="currentColor" fill-opacity="0.75"/>
<circle cx="50" cy="56" r="6"/>
<circle cx="66" cy="72" r="4"/>
<circle cx="64" cy="54" r="2.5"/>
<path d="M14 112H186" stroke-width="1.5" stroke-dasharray="2 6"/>
</g></svg>`;

const TOMBSTONE = `${open(160, 150)}<path d="M30 140V58A50 50 0 0 1 130 58V140Z" fill="#8a8f98" stroke="#2b2e33" stroke-width="3"/>
<path d="M14 140H146" stroke="#3d5a2a" stroke-width="6" stroke-linecap="round"/>
${text({ text: 'R.I.P.', y: 72, size: 26, font: 'papyrus', weight: 'bold', width: 70 }, 80, 'fill="#2b2e33"')}
${text({ text: 'dial-up · pagers', y: 96, size: 11, font: 'papyrus', width: 82 }, 80, 'fill="#2b2e33"')}
${text({ text: 'manners · fax', y: 112, size: 11, font: 'papyrus', width: 70 }, 80, 'fill="#2b2e33"')}
${text({ text: 'gone but not forgotten', y: 128, size: 7, font: 'papyrus', width: 80 }, 80, 'fill="#2b2e33"')}</svg>`;

function burstPoints(cx: number, cy: number, outer: number, inner: number, n: number): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI * i) / n - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

const ON_TV = `${open(200, 200)}<polygon points="${burstPoints(100, 100, 96, 72, 18)}" fill="#e3121b" stroke="#ffe600" stroke-width="5" stroke-linejoin="round"/>
${text({ text: 'AS SEEN', y: 92, size: 34, font: 'impact', width: 120 }, 100, 'fill="#fff"')}
${text({ text: 'ON TV!', y: 132, size: 40, font: 'impact', width: 110 }, 100, 'fill="#ffe600"')}</svg>`;

const Y2K = `${open(200, 200)}<circle cx="100" cy="100" r="88" fill="#1b2a8a" stroke="#c0c0c0" stroke-width="8"/>
<circle cx="100" cy="100" r="72" fill="none" stroke="#c0c0c0" stroke-width="2" stroke-dasharray="4 5"/>
${text({ text: 'Y2K', y: 108, size: 60, font: 'impact', width: 110 }, 100, 'fill="#ffd200" stroke="#000" stroke-width="3" paint-order="stroke"')}
${text({ text: 'COMPLIANT', y: 140, size: 20, font: 'impact', width: 110 }, 100, 'fill="#fff"')}
${text({ text: '✓ certified 1999 ✓', y: 60, size: 12, font: 'courier', width: 110 }, 100, 'fill="#c0c0c0"')}</svg>`;

const BOMB = `${open(400, 160)}<circle cx="70" cy="96" r="50" fill="#111" stroke="#555" stroke-width="3"/>
<circle cx="52" cy="78" r="12" fill="#fff" fill-opacity="0.35"/>
<rect x="56" y="36" width="28" height="16" rx="3" fill="#333" stroke="#555" stroke-width="2"/>
<path d="M70 36Q76 14 98 18Q112 20 112 8" fill="none" stroke="#c8a060" stroke-width="4" stroke-linecap="round"/>
<polygon points="${burstPoints(114, 8, 14, 5, 8)}" fill="#ffd200" stroke="#ff5a00" stroke-width="2"/>
${text({ text: 'DA BOMB!', y: 116, size: 70, font: 'impact', width: 250, x: 262 }, 0, 'fill="#ffd200" stroke="#c8102e" stroke-width="6" stroke-linejoin="round" paint-order="stroke"')}</svg>`;

const CONSTRUCTION = (() => {
  const stripes: string[] = [];
  for (let x = -20; x < 400; x += 40) stripes.push(`M${x} 130L${x + 20} 100H${x + 40}L${x + 20} 130Z`);
  return `${open(400, 140)}<defs><clipPath id="band"><rect x="20" y="100" width="360" height="30" rx="4"/></clipPath></defs>
<rect x="20" y="100" width="360" height="30" rx="4" fill="#ffd200"/>
<path d="${stripes.join('')}" fill="#111" clip-path="url(#band)"/>
<rect x="20" y="100" width="360" height="30" rx="4" fill="none" stroke="#111" stroke-width="3"/>
${text({ text: 'UNDER CONSTRUCTION', y: 62, size: 44, font: 'impact', width: 350 }, 200, 'fill="#ffd200" stroke="#111" stroke-width="5" stroke-linejoin="round" paint-order="stroke"')}
${text({ text: 'please excuse our dust', y: 90, size: 16, font: 'times', italic: true, width: 170 }, 200, 'fill="#fff" stroke="#111" stroke-width="3" paint-order="stroke"')}</svg>`;
})();

const VISITOR = (() => {
  const digits = '000042'
    .split('')
    .map((d, i) => {
      const x = 92 + i * 38;
      return `<rect x="${x}" y="64" width="32" height="46" fill="#000" stroke="#777" stroke-width="2"/>${text({ text: d, x: x + 16, y: 100, size: 38, font: 'courier', weight: 'bold' }, 0, 'fill="#33ff66"')}`;
    })
    .join('');
  return `${open(400, 130)}${text({ text: 'You are visitor No.', y: 46, size: 30, font: 'times', width: 260 }, 200, 'fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke"')}${digits}</svg>`;
})();

const VHS = `${open(400, 150)}<g fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round">
<rect x="120" y="8" width="160" height="88" rx="6"/>
<rect x="146" y="30" width="108" height="40" rx="4"/>
<circle cx="172" cy="50" r="13"/><circle cx="228" cy="50" r="13"/>
<path d="M172 37V44M172 56V63M228 37V44M228 56V63M159 50H166M178 50H185M215 50H222M234 50H241" stroke-width="2"/>
</g>
${text({ text: 'Be kind, please rewind', y: 134, size: 30, font: 'courier', weight: 'bold', width: 380 }, 200, 'fill="currentColor"')}</svg>`;

const TABLOID = `${open(400, 120)}<rect x="10" y="16" width="380" height="88" fill="#d4001a" transform="rotate(-2 200 60)"/>
${text({ text: 'WHERE ARE THEY NOW?', y: 74, size: 42, font: 'impact', width: 350 }, 200, 'fill="#fff" transform="rotate(-2 200 60)"')}
${text({ text: 'exclusive!', y: 22, size: 18, font: 'brush', x: 330 }, 0, 'fill="#ffe600" stroke="#000" stroke-width="2" paint-order="stroke" transform="rotate(-8 330 22)"')}</svg>`;

const RAWR = `${open(400, 170)}<g transform="translate(300 40) scale(0.48)">${SAUROPOD.replace(/^<svg[^>]*>|<\/svg>$/g, '').replace(/currentColor/g, '#2fbf4a')}</g>
${text({ text: 'RAWR', y: 86, size: 80, font: 'comic', weight: 'bold', width: 270, x: 160 }, 0, 'fill="#2fbf4a" stroke="#0b3d14" stroke-width="5" stroke-linejoin="round" paint-order="stroke"')}
${text({ text: 'means I love you in dinosaur', y: 140, size: 26, font: 'comic', width: 380 }, 200, 'fill="#ff6ec7" stroke="#3a0a2a" stroke-width="4" stroke-linejoin="round" paint-order="stroke"')}</svg>`;

const one = (t: string, font: Font, size = 56, more: Partial<Line> = {}): Line[] => [{ text: t, y: 70, size, font, width: 360, ...more }];
const two = (a: string, b: string, font: Font, more: Partial<Line> = {}): Line[] => [
  { text: a, y: 66, size: 52, font, width: 340, ...more },
  { text: b, y: 128, size: 52, font, width: 360, ...more },
];

function sting(id: string, name: string, svg: string, patch: Partial<StingDef>): StingDef {
  return { ...DEFAULT_STING, id: `ext-${id}`, name: `Extinct: ${name}`, svg, builtin: true, ...patch };
}

/** Loud full-colour marks: drawn in their own colours, opaque over the picture. */
const LOUD: Partial<StingDef> = { colour: 'original', blend: 'normal', glow: 0.15 };
/** Quiet lettering that takes the palette colour. */
const QUIET: Partial<StingDef> = { colour: 'tint', blend: 'screen', glow: 0.45, react: 0, preset: 'drift', durBeats: 16, triggers: ['breakdown'], y: 0.78, scale: 0.95 };

export const EXTINCT_STINGS: readonly StingDef[] = [
  // Drops
  sting('hand', 'Talk to the hand', macro(400, 100, one('Talk to the hand', 'impact', 64)), { ...LOUD, triggers: ['drop'], preset: 'newspaper', durBeats: 6, scale: 1.1, react: 0.4 }),
  sting('not', '...NOT!', macro(400, 140, [{ text: '...not!', y: 112, size: 120, font: 'impact', width: 330 }]), { ...LOUD, triggers: ['drop'], preset: 'stamp', durBeats: 4, scale: 1.1, react: 0.6 }),
  sting('da-bomb', 'Da bomb', BOMB, { ...LOUD, triggers: ['drop'], preset: 'stamp', durBeats: 4, scale: 1.05, react: 0.6 }),
  sting('on-tv', 'As seen on TV', ON_TV, { ...LOUD, triggers: ['drop', 'peak'], preset: 'spin', durBeats: 8, x: 0.82, y: 0.26, scale: 0.42, react: 0.5 }),
  sting(
    'doge-fossil',
    'such extinct',
    scatter([
      ['wow', 200, 40, -6, '#ffee00'],
      ['such extinct', 96, 92, -12, '#ff4df0'],
      ['very fossil', 300, 110, 8, '#33ffcc'],
      ['much drop', 130, 170, 6, '#7cff3c'],
      ['so meteor', 300, 196, -8, '#ff9a00'],
    ]),
    { ...LOUD, triggers: ['drop'], preset: 'pop-in', durBeats: 8, scale: 0.95, react: 0.3 },
  ),
  // Peaks
  sting(
    'doge-bass',
    'very bass',
    scatter([
      ['wow', 70, 44, -10, '#ff4df0'],
      ['very bass', 270, 56, 6, '#ffee00'],
      ['such nostalgia', 170, 120, -4, '#33ffcc'],
      ['much rave', 90, 190, 10, '#ff9a00'],
      ['so 1999', 310, 172, -8, '#7cff3c'],
    ]),
    { ...LOUD, triggers: ['peak'], preset: 'pop-in', durBeats: 8, scale: 0.95, react: 0.3 },
  ),
  sting('rawr', 'Rawr means I love you', RAWR, { ...LOUD, triggers: ['peak'], preset: 'bounce', durBeats: 8, y: 0.62, scale: 0.9, react: 0.2 }),
  sting('as-if', 'As if!', wordArt(400, 120, one('As if!', 'comic', 84, { weight: 'bold', width: 300, y: 92 }), RAINBOW), {
    ...LOUD,
    triggers: ['peak'],
    preset: 'wordart',
    durBeats: 8,
    scale: 0.9,
    react: 0.3,
  }),
  sting('gag', 'Gag me with a spoon', wordArt(400, 150, two('Gag me', 'with a spoon', 'comic', { weight: 'bold' }), SLIME, '#14380c', true), {
    ...LOUD,
    triggers: ['peak'],
    preset: 'bounce',
    durBeats: 8,
    scale: 0.85,
    react: 0.2,
  }),
  sting('radical', 'Radical', wordArt(400, 120, one('Radical!', 'jokerman', 80, { y: 90 }), BUBBLEGUM, '#1a0a3a'), {
    ...LOUD,
    triggers: ['peak'],
    preset: 'newspaper',
    durBeats: 6,
    scale: 0.9,
    react: 0.3,
  }),
  sting('whatever', 'Whatever', macro(400, 110, [{ text: 'W H A T E V E R', y: 80, size: 64, font: 'impact', width: 370 }]), {
    ...LOUD,
    triggers: ['peak'],
    preset: 'glitch-in',
    durBeats: 4,
    scale: 0.95,
    react: 0.3,
  }),
  // Build-ups
  sting('construction', 'Under construction', CONSTRUCTION, { ...LOUD, triggers: ['buildup'], preset: 'bounce', durBeats: 8, y: 0.3, scale: 0.85, react: 0.2 }),
  sting('tubular', 'Totally tubular', wordArt(400, 150, two('Totally', 'Tubular', 'curlz'), RAINBOW, '#1a0a3a', true), {
    ...LOUD,
    triggers: ['buildup'],
    preset: 'wordart',
    durBeats: 16,
    scale: 0.85,
    react: 0.2,
  }),
  sting('reach', 'Reach for the stars', wordArt(400, 150, two('Reach for', 'the stars', 'papyrus', { weight: 'bold' }), GOLD, '#3a2200', true), {
    ...LOUD,
    triggers: ['buildup'],
    preset: 'wordart',
    durBeats: 16,
    scale: 0.85,
    react: 0.1,
  }),
  sting('meteor', 'Meteor', METEOR, { triggers: ['buildup'], preset: 'draw-on', durBeats: 8, x: 0.7, y: 0.3, scale: 0.6, tintSlot: 2, glow: 0.6, react: 0.2 }),
  // Grooves: marquees crawl across the bottom
  sting('800x600', 'Best viewed in 800×600', plain(400, 70, one('Best viewed in 800 × 600', 'times', 44, { y: 50 })), {
    triggers: ['groove'],
    preset: 'marquee',
    durBeats: 16,
    y: 0.88,
    scale: 0.55,
    blend: 'screen',
    glow: 0.3,
    react: 0,
  }),
  sting('guestbook', 'Sign my guestbook', wordArt(400, 90, one('Sign my guestbook!', 'comic', 52, { y: 64, weight: 'bold' }), RAINBOW), {
    ...LOUD,
    triggers: ['groove'],
    preset: 'marquee',
    durBeats: 16,
    y: 0.86,
    scale: 0.6,
    react: 0.15,
  }),
  sting('rewind', 'Be kind, please rewind', VHS, { triggers: ['groove'], preset: 'marquee', durBeats: 16, y: 0.84, scale: 0.6, blend: 'screen', glow: 0.3, react: 0 }),
  sting('cool-beans', 'Cool beans', wordArt(400, 110, one('Cool beans', 'comic', 72, { y: 84, weight: 'bold' }), BUBBLEGUM, '#14385a'), {
    ...LOUD,
    triggers: ['groove'],
    preset: 'bounce',
    durBeats: 8,
    y: 0.7,
    scale: 0.7,
    react: 0.15,
  }),
  // Phrases
  sting('visitor', 'Visitor counter', VISITOR, { ...LOUD, triggers: ['phrase'], preset: 'stamp', durBeats: 8, y: 0.84, scale: 0.6, react: 0 }),
  sting('where-now', 'Where are they now?', TABLOID, { ...LOUD, triggers: ['phrase'], preset: 'newspaper', durBeats: 8, scale: 0.9, react: 0.1 }),
  sting('one-hit', 'One-hit wonder', wordArt(400, 110, one('One-hit wonder', 'copperplate', 56, { y: 76, weight: 'bold' }), GOLD, '#3a2200'), {
    ...LOUD,
    triggers: ['phrase'],
    preset: 'newspaper',
    durBeats: 8,
    scale: 0.85,
    react: 0.1,
  }),
  sting('fifteen', '15 minutes of fame', plain(400, 90, one('15 minutes of fame', 'courier', 44, { y: 58, weight: 'bold' }), true), {
    triggers: ['phrase'],
    preset: 'glitch-in',
    durBeats: 8,
    y: 0.2,
    scale: 0.7,
    blend: 'plus-lighter',
    glow: 0.5,
    react: 0,
  }),
  sting('since', 'Extinct since 66,000,000 BC', plain(400, 120, two('Extinct since', '66,000,000 BC', 'papyrus', { size: 44 }), true), {
    triggers: ['phrase'],
    preset: 'drift',
    durBeats: 16,
    y: 0.78,
    scale: 0.8,
    blend: 'screen',
    glow: 0.5,
    tintSlot: 3,
    react: 0,
  }),
  sting('sauropod', 'Sauropod', SAUROPOD, { triggers: ['phrase'], preset: 'draw-on', durBeats: 8, x: 0.25, y: 0.72, scale: 0.55, tintSlot: 1, glow: 0.5, react: 0.15 }),
  sting('y2k', 'Y2K compliant', Y2K, { ...LOUD, triggers: ['phrase'], preset: 'spin', durBeats: 8, x: 0.82, y: 0.24, scale: 0.4, react: 0.3 }),
  // Breakdowns: manners and affirmations, drifting in the palette colour
  sting('live-laugh', 'Live Laugh Love', plain(400, 80, one('Live · Laugh · Love', 'papyrus', 52, { y: 56 }), true), { ...QUIET, preset: 'wordart' }),
  sting('obliged', 'Much obliged', plain(400, 90, one('Much obliged', 'brush', 64, { y: 64, width: 300 })), QUIET),
  sting('how-do', 'How do you do?', plain(400, 80, one('How do you do?', 'times', 52, { y: 56, italic: true, width: 320 }), true), QUIET),
  sting('after-you', 'After you, I insist', plain(400, 80, one('After you, I insist', 'lucida', 44, { y: 54 })), QUIET),
  sting('ps-qs', 'Mind your Ps & Qs', plain(400, 80, one('Mind your Ps & Qs', 'papyrus', 50, { y: 56 }), true), QUIET),
  sting('pardon', 'Pardon my French', plain(400, 80, one('Pardon my French', 'brush', 60, { y: 58, width: 320 })), QUIET),
  sting('hang-in', 'Hang in there', plain(400, 80, one('Hang in there!', 'comic', 54, { y: 56, width: 320 })), { ...QUIET, preset: 'bounce', durBeats: 8 }),
  sting('teamwork', 'Teamwork makes the dream work', plain(400, 120, two('Teamwork makes', 'the dream work', 'papyrus', { size: 42 }), true), QUIET),
  sting('safe-off', 'Safe to turn off', plain(400, 120, two('It is now safe to turn', 'off your computer.', 'courier', { size: 30, weight: 'bold' })), {
    ...QUIET,
    preset: 'stamp',
    durBeats: 16,
    y: 0.5,
    scale: 0.8,
    blend: 'normal',
    colour: 'original',
    glow: 0.7,
  }),
  sting('rip', 'R.I.P.', TOMBSTONE, { ...QUIET, ...LOUD, triggers: ['breakdown'], preset: 'drift', x: 0.78, y: 0.62, scale: 0.55, glow: 0 }),
];
