/**
 * The Extinct pack: built-in stings of dead slang, lost manners, faded
 * affirmations and Web 1.0 lines, set in fonts that went the same way, plus a
 * few fossils. Fonts are local system font stacks only (nothing is fetched);
 * `textLength` keeps every SVG line in its box whichever fallback a machine
 * picks. The phrases are text stings, so they move word by word on the beat.
 * No real people are named. Every mark plays on the light side in Duality mode.
 */

import { FONT } from './fonts';
import type { StingFont, StingLook } from './fonts';
import { DEFAULT_STING } from './types';
import type { StingDef } from './types';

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

/**
 * A 2007 installer window: glossy aqua title bar, frosted body, and a green
 * progress bar that must stay the last shape (the `progress` preset fills it).
 */
const INSTALLER = `${open(400, 170)}<defs>
<linearGradient id="title" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9f4ff"/><stop offset="0.48" stop-color="#4cc3f0"/><stop offset="0.52" stop-color="#1590d4"/><stop offset="1" stop-color="#36b6ee"/></linearGradient>
<linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="0.92"/><stop offset="1" stop-color="#dff3fb" stop-opacity="0.86"/></linearGradient>
<linearGradient id="bar" gradientUnits="userSpaceOnUse" x1="0" y1="121" x2="0" y2="135"><stop offset="0" stop-color="#e8ffd8"/><stop offset="0.45" stop-color="#6fe05a"/><stop offset="0.55" stop-color="#22b33a"/><stop offset="1" stop-color="#5fd84f"/></linearGradient>
</defs>
<rect x="6" y="6" width="388" height="158" rx="10" fill="url(#body)" stroke="#5aa9cf" stroke-width="2"/>
<path d="M6 34V16A10 10 0 0 1 16 6H384A10 10 0 0 1 394 16V34Z" fill="url(#title)"/>
<path d="M16 9H384" stroke="#ffffff" stroke-opacity="0.8" stroke-width="2" stroke-linecap="round"/>
<rect x="364" y="11" width="22" height="17" rx="4" fill="#e0533d" stroke="#8a1d10" stroke-width="1"/>
<path d="M371 16 379 24M379 16 371 24" stroke="#fff" stroke-width="2" stroke-linecap="round"/>
${text({ text: 'Extinction Setup Wizard', y: 26, size: 14, font: 'aero', x: 120 }, 0, 'fill="#ffffff" stroke="#0b5a8a" stroke-width="2" paint-order="stroke"')}
${text({ text: 'Installing Extinction_v2.0...', y: 70, size: 22, font: 'aero', width: 300 }, 200, 'fill="#0d3b5c"')}
${text({ text: 'Time remaining: 66 million years', y: 100, size: 13, font: 'aero', width: 230 }, 200, 'fill="#3d7192"')}
${text({ text: '99%', y: 156, size: 12, font: 'aero', x: 360 }, 0, 'fill="#3d7192"')}
<rect x="38" y="119" width="324" height="18" rx="3" fill="#f4f8fa" stroke="#7d97a8" stroke-width="1.5"/>
<path d="M41 128H359" fill="none" stroke="url(#bar)" stroke-width="13" stroke-linecap="butt"/></svg>`;

/** 2010s hipster pastel badge: scalloped seal, chevron stripes, wide-eyed owl and handlebar mustache. */
const TWEE_STAMP = (() => {
  const chevron = (y: number) => {
    const pts: string[] = [];
    for (let x = 12, k = 0; x <= 228; x += 24, k++) pts.push(`${x},${k % 2 === 0 ? y + 10 : y - 4}`);
    return pts.join(' ');
  };
  return `${open(240, 240)}<defs><clipPath id="tweering"><circle cx="120" cy="120" r="88"/></clipPath></defs>
<polygon points="${burstPoints(120, 120, 113, 103, 24)}" fill="#fbf5e6" stroke="#2b3438" stroke-width="3.5" stroke-linejoin="round"/>
<circle cx="120" cy="120" r="95" fill="#a8e6cf" stroke="#2b3438" stroke-width="2.5"/>
<g clip-path="url(#tweering)">
<rect x="24" y="124" width="192" height="54" fill="#fbf5e6"/>
<polyline points="${chevron(134)}" fill="none" stroke="#f4978e" stroke-width="8.5" stroke-linejoin="miter"/>
<polyline points="${chevron(148)}" fill="none" stroke="#f7c967" stroke-width="8.5" stroke-linejoin="miter"/>
<polyline points="${chevron(162)}" fill="none" stroke="#5eb0a8" stroke-width="8.5" stroke-linejoin="miter"/>
<polyline points="${chevron(176)}" fill="none" stroke="#f4978e" stroke-width="8.5" stroke-linejoin="miter"/>
</g>
<circle cx="120" cy="120" r="88" fill="none" stroke="#2b3438" stroke-width="2" stroke-dasharray="5 4"/>
<path d="M96 68 88 52 108 61ZM144 68 152 52 132 61Z" fill="#8f6a52" stroke="#2b3438" stroke-width="2.5" stroke-linejoin="round"/>
<path d="M90 124C86 89 93 62 120 60C147 62 154 89 150 124Z" fill="#b48b6e" stroke="#2b3438" stroke-width="2.5" stroke-linejoin="round"/>
<path d="M90 95C79 101 80 118 92 123Z" fill="#8f6a52" stroke="#2b3438" stroke-width="2.5" stroke-linejoin="round"/>
<path d="M150 95C161 101 160 118 148 123Z" fill="#8f6a52" stroke="#2b3438" stroke-width="2.5" stroke-linejoin="round"/>
<ellipse cx="120" cy="110" rx="18" ry="13.5" fill="#fbf5e6" stroke="#2b3438" stroke-width="2"/>
<path d="M109 106 113 110 117 106M123 106 127 110 131 106M116 114 120 118 124 114" fill="none" stroke="#8f6a52" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="107" cy="83" r="12.5" fill="#d9f4f2" stroke="#2b3438" stroke-width="2.5"/>
<circle cx="133" cy="83" r="12.5" fill="#d9f4f2" stroke="#2b3438" stroke-width="2.5"/>
<circle cx="107" cy="83" r="8" fill="#ffffff" stroke="#2b3438" stroke-width="2"/>
<circle cx="133" cy="83" r="8" fill="#ffffff" stroke="#2b3438" stroke-width="2"/>
<circle cx="108" cy="83" r="4" fill="#2b3438"/>
<circle cx="132" cy="83" r="4" fill="#2b3438"/>
<circle cx="110" cy="81" r="1.5" fill="#ffffff"/>
<circle cx="134" cy="81" r="1.5" fill="#ffffff"/>
<polygon points="120,87 125.5,94 120,99.5 114.5,94" fill="#f7c967" stroke="#2b3438" stroke-width="2" stroke-linejoin="round"/>
<rect x="48" y="138" width="144" height="27" rx="13.5" fill="#fbf5e6" fill-opacity="0.94" stroke="#2b3438" stroke-width="2.5"/>
<path d="M120 146C112 138 96 139 85 148C77 154 68 153 66 147C64 142 70 140 73 144C69 137 59 140 61 150C64 161 81 163 97 158C109 154 116 151 120 154C124 151 131 154 143 158C159 163 176 161 179 150C181 140 171 137 167 144C170 140 176 142 174 147C172 153 163 154 155 148C144 139 128 138 120 146Z" fill="#2b3438"/>
${text({ text: 'ARTISANAL', y: 49, size: 12, font: 'copperplate', weight: 'bold', width: 74 }, 120, 'fill="#2b3438"')}
${text({ text: 'EST. 2011', y: 194, size: 17, font: 'copperplate', weight: 'bold', width: 84 }, 120, 'fill="#2b3438"')}
<polygon points="${burstPoints(67, 188, 6.5, 2.8, 5)}" fill="#f4978e" stroke="#2b3438" stroke-width="1.5"/>
<polygon points="${burstPoints(173, 188, 6.5, 2.8, 5)}" fill="#f4978e" stroke="#2b3438" stroke-width="1.5"/></svg>`;
})();

/**
 * Flat pastel CalArts cartoon face in part 0 and an oversized bean-shaped smile
 * in part 1 (the `widen` preset scales part 1 until the grin fills the frame).
 */
const BEAN_MOUTH = `${open(260, 260)}<defs><clipPath id="beanclip"><path d="M96 144C112 137 148 137 164 144C176 150 172 173 152 177C137 180 123 180 108 177C88 173 84 150 96 144Z"/></clipPath></defs>
<g stroke="#3d2c3e" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
<circle cx="130" cy="130" r="112" fill="#d9f2f7"/>
<path d="M58 214C66 184 95 174 130 174C165 174 194 184 202 214A112 112 0 0 1 58 214Z" fill="#c7b8ea"/>
<circle cx="66" cy="126" r="13" fill="#ffe0c8"/>
<circle cx="194" cy="126" r="13" fill="#ffe0c8"/>
<ellipse cx="130" cy="125" rx="64" ry="62" fill="#ffe0c8"/>
<path d="M70 107C66 67 100 46 135 50C165 53 188 71 190 105C174 88 156 82 135 84C141 72 126 64 112 75C97 86 83 96 70 107Z" fill="#f7a8b8"/>
<path d="M90 88Q104 80 116 88M144 88Q156 80 170 88" fill="none"/>
<ellipse cx="104" cy="111" rx="14" ry="17" fill="#ffffff"/>
<ellipse cx="156" cy="111" rx="14" ry="17" fill="#ffffff"/>
<circle cx="107" cy="112" r="5" fill="#3d2c3e" stroke="none"/>
<circle cx="153" cy="112" r="5" fill="#3d2c3e" stroke="none"/>
<ellipse cx="82" cy="134" rx="11" ry="6" fill="#ff9eb5" stroke="none"/>
<ellipse cx="178" cy="134" rx="11" ry="6" fill="#ff9eb5" stroke="none"/>
<path d="M126 121C133 121 135 128 128 130" fill="none"/>
</g>
<g>
<path d="M96 144C112 137 148 137 164 144C176 150 172 173 152 177C137 180 123 180 108 177C88 173 84 150 96 144Z" fill="#4f1e35"/>
<g clip-path="url(#beanclip)">
<rect x="82" y="135" width="96" height="18" fill="#ffffff" stroke="#3d2c3e" stroke-width="2.5"/>
<path d="M108 137V153M130 137V153M152 137V153" fill="none" stroke="#3d2c3e" stroke-width="2"/>
<ellipse cx="130" cy="176" rx="28" ry="13" fill="#ff7fa0" stroke="#3d2c3e" stroke-width="2.5"/>
</g>
<path d="M96 144C112 137 148 137 164 144C176 150 172 173 152 177C137 180 123 180 108 177C88 173 84 150 96 144Z" fill="none" stroke="#3d2c3e" stroke-width="4.5" stroke-linejoin="round"/>
</g></svg>`;

/**
 * Corporate Memphis / Alegria subversion in 6 articulated parts for `deflate`:
 * 0 sterile startup blob backdrop, 1 disproportionate legs & slab feet,
 * 2 rubbery torso & resting giant hand, 3 shoulder-pivoted giant waving arm,
 * 4 tiny pinhead with startup smile, 5 crumpled deflated balloon puddle with
 * escaping-air puff and flatlined waveform pill.
 */
const CORPORATE_DEFLATE = `${open(280, 280)}
<g>
<path d="M36 164C22 104 60 36 138 30C216 24 260 76 250 156C240 226 196 260 132 256C68 252 46 212 36 164Z" fill="#dff4ec"/>
<path d="M224 88C244 106 252 140 238 176C222 146 214 114 224 88Z" fill="#c6bdf7" fill-opacity="0.7"/>
<circle cx="64" cy="76" r="7" fill="#ff6b4a"/>
<circle cx="222" cy="196" r="5.5" fill="#f5c23b"/>
<path d="M52 126H64M58 120V132M206 54H216M211 49V59" fill="none" stroke="#4a6cf7" stroke-width="3" stroke-linecap="round"/>
<ellipse cx="136" cy="248" rx="84" ry="11" fill="#b6dcd0"/>
</g>
<g>
<path d="M104 162C96 192 86 216 80 239L122 241C124 212 128 186 133 163Z" fill="#f5c23b"/>
<path d="M130 163C137 190 144 214 150 239L188 237C179 208 168 184 158 162Z" fill="#e2ad24"/>
<path d="M48 244C48 231 66 227 94 231L126 233C129 239 128 247 122 249L54 249C49 249 48 247 48 244Z" fill="#1d2340"/>
<rect x="47" y="246" width="80" height="6" rx="3" fill="#ffffff"/>
<path d="M146 233L178 229C206 225 226 231 226 244C226 247 224 249 220 249L150 249C144 247 143 239 146 233Z" fill="#1d2340"/>
<rect x="145" y="246" width="82" height="6" rx="3" fill="#ffffff"/>
<path d="M78 234L86 236M88 235L96 237M184 235L192 233M194 234L202 232" fill="none" stroke="#ff6b4a" stroke-width="2.5" stroke-linecap="round"/>
</g>
<g>
<path d="M98 94C68 104 52 132 56 164L78 162C76 140 86 122 104 114Z" fill="#eb5a3a"/>
<path d="M48 162C37 167 34 184 44 195C54 205 76 200 84 184C88 174 82 160 72 159C64 158 56 158 48 162Z" fill="#4a6cf7"/>
<path d="M41 180C36 184 37 192 43 193M50 194C49 201 56 203 60 198M63 195C65 202 72 201 73 194" fill="none" stroke="#3451d1" stroke-width="2.5" stroke-linecap="round"/>
<path d="M96 88C114 78 150 78 168 88C179 98 175 148 164 170L100 170C89 148 85 98 96 88Z" fill="#ff6b4a"/>
<path d="M118 84Q132 95 146 84" fill="none" stroke="#ffd8c7" stroke-width="4" stroke-linecap="round"/>
</g>
<g>
<path d="M162 96C184 96 198 84 210 68L224 80C208 104 188 118 162 120Z" fill="#ff6b4a"/>
<path d="M204 68C198 56 202 38 211 32C217 28 221 36 218 48C221 32 227 24 233 27C238 29 236 42 232 50C239 36 246 31 251 35C255 39 249 52 243 58C252 48 258 47 260 53C262 59 252 68 244 74C238 84 224 89 212 84C204 80 202 74 204 68Z" fill="#4a6cf7"/>
<path d="M214 68C222 63 231 64 236 70" fill="none" stroke="#3451d1" stroke-width="2.5" stroke-linecap="round"/>
</g>
<g>
<rect x="127" y="72" width="10" height="14" rx="4" fill="#3451d1"/>
<ellipse cx="132" cy="60" rx="13" ry="14" fill="#4a6cf7"/>
<path d="M118 58C116 44 134 39 144 47C148 51 146 58 142 56C136 51 126 51 118 58Z" fill="#1d2340"/>
<circle cx="127" cy="60" r="1.8" fill="#ffffff"/>
<circle cx="137" cy="60" r="1.8" fill="#ffffff"/>
<path d="M126 65Q132 71 138 65" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
</g>
<g>
<path d="M62 242C68 226 98 220 128 226L116 248L58 248Z" fill="#e2ad24"/>
<path d="M74 246C88 228 118 224 146 232L134 250L70 250Z" fill="#f5c23b"/>
<path d="M40 232C40 220 56 218 68 228L76 246C66 250 48 249 42 242C40 239 40 235 40 232Z" fill="#1d2340"/>
<path d="M40 236L72 248" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>
<path d="M72 246C76 226 102 214 134 216C166 218 196 222 218 238C224 242 222 250 212 250L82 250C74 250 70 249 72 246Z" fill="#ff6b4a"/>
<path d="M90 242Q114 233 140 242Q166 248 194 238" fill="none" stroke="#d94828" stroke-width="3" stroke-linecap="round"/>
<path d="M110 237Q130 234 150 238" fill="none" stroke="#ffd8c7" stroke-width="2.5" stroke-linecap="round"/>
<path d="M196 234C210 224 232 222 246 228C252 231 250 236 240 236C250 238 254 243 246 246C238 249 224 247 216 247C204 247 194 242 196 234Z" fill="#4a6cf7"/>
<path d="M214 237H236" fill="none" stroke="#3451d1" stroke-width="2" stroke-linecap="round"/>
<ellipse cx="128" cy="222" rx="13" ry="11" fill="#4a6cf7"/>
<path d="M115 220C115 210 132 206 141 214C135 214 123 215 115 220Z" fill="#1d2340"/>
<path d="M121 219L126 224M126 219L121 224M132 219L137 224M137 219L132 224" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
<path d="M124 228Q129 225 134 228" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
<path d="M134 202C138 186 124 176 132 162M148 206C156 192 146 180 156 170M118 204C110 192 118 182 110 172" fill="none" stroke="#627796" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="6 5"/>
${text({ text: 'pffft...', y: 158, size: 17, font: 'courier', weight: 'bold', x: 108 }, 0, 'fill="#1d2340"')}
<rect x="150" y="122" width="96" height="30" rx="15" fill="#ffffff" stroke="#1d2340" stroke-width="2.5"/>
<circle cx="164" cy="137" r="4.5" fill="#ff6b4a"/>
<path d="M174 137L179 128L185 145L191 131L196 137H234" fill="none" stroke="#1d2340" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
</g></svg>`;

/** Merge adjacent same-colour pixels per row into crisp integer `<rect>` runs. */
function pixelGrid(rows: readonly string[], palette: Record<string, string>): string {
  const rects: string[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      const fill = palette[ch];
      if (!fill) {
        x++;
        continue;
      }
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`);
      x = end;
    }
  }
  return rects.join('');
}

/**
 * 4-frame 8-bit rainbow streak behind a deadpan frosted-pastry pixel cat,
 * with twinkling pixel stars, for the `streak` sprite-stepped preset.
 */
const NYAN_STREAK = (() => {
  const W = 92;
  const H = 34;
  const PAL: Record<string, string> = {
    K: '#161622',
    W: '#ffffff',
    Y: '#fff38a',
    G: '#9ea4b0',
    D: '#6c7280',
    C: '#ff8cb4',
    T: '#f4c87e',
    P: '#ff8fe0',
    S: '#ff1f8e',
    '1': '#ff1e27',
    '2': '#ff9900',
    '3': '#ffee00',
    '4': '#33dd22',
    '5': '#1a9cff',
    '6': '#8833ff',
  };
  const HEAD = [
    '..KK.......KK..',
    '.KGDK.....KDGK.',
    '.KGGKK...KKGGK.',
    '.KGGGGKKKGGGGK.',
    'KGGGGGGGGGGGGGK',
    'KGGGGGGGGGGGGGK',
    'KGGWKGGGGGWKGGK',
    'KGGKKGGKGGKKGGK',
    'KGCCGGGGGGGCCGK',
    'KGGGGKGKGKGGGGK',
    '.KGGGGKKKGGGGK.',
    '..KKKKKKKKKKK..',
  ];
  const TAILS = [
    ['.KK....', 'KGGKK..', '.KKGGKK', '...KKGG'],
    ['.......', '.KKKK..', 'KGGGGKK', '.KKKKGG'],
    ['.......', '..KKKK.', 'KKGGGGK', '..KKKK.'],
    ['...KKGG', '.KKGGKK', 'KGGKK..', '.KK....'],
  ];
  const STARS: readonly (readonly [number, number])[] = [
    [10, 4],
    [30, 5],
    [52, 4],
    [85, 6],
    [16, 29],
    [40, 30],
    [66, 30],
    [87, 27],
  ];
  const SPRINKLES: readonly (readonly [number, number])[] = [
    [3, 3],
    [7, 2],
    [11, 4],
    [5, 6],
    [9, 7],
    [13, 3],
    [4, 9],
    [8, 10],
  ];
  const WAVE = [0, -1, 0, 1];
  const BANDS = ['1', '2', '3', '4', '5', '6'];

  const frames: string[] = [];
  for (let f = 0; f < 4; f++) {
    const buf = Array.from({ length: H }, () => Array<string>(W).fill('.'));
    const put = (x: number, y: number, ch: string) => {
      if (ch !== '.' && x >= 0 && x < W && y >= 0 && y < H) buf[y][x] = ch;
    };
    const blit = (ox: number, oy: number, art: readonly string[]) => {
      for (let r = 0; r < art.length; r++) for (let c = 0; c < art[r].length; c++) put(ox + c, oy + r, art[r][c]);
    };

    // 6-band stepped rainbow streak trailing behind the mascot with a staggered 8-bit tail.
    for (let b = 0; b < 6; b++) {
      const startX = 2 + (((b + f) & 1) * 3);
      for (let x = startX; x <= 61; x++) {
        const seg = Math.floor((x - 2) / 7);
        const dy = WAVE[(seg + f) & 3];
        put(x, 11 + dy + b * 2, BANDS[b]);
        put(x, 12 + dy + b * 2, BANDS[b]);
      }
    }

    // 4-frame twinkling 8-bit pixel stars.
    STARS.forEach(([sx, sy], i) => {
      const phase = (i + f) & 3;
      if (phase === 0) {
        put(sx, sy, 'W');
      } else if (phase === 1) {
        put(sx, sy, 'W');
        put(sx - 1, sy, 'W');
        put(sx + 1, sy, 'W');
        put(sx, sy - 1, 'W');
        put(sx, sy + 1, 'W');
      } else if (phase === 2) {
        put(sx - 2, sy, 'Y');
        put(sx + 2, sy, 'Y');
        put(sx, sy - 2, 'Y');
        put(sx, sy + 2, 'Y');
        put(sx - 1, sy, 'W');
        put(sx + 1, sy, 'W');
        put(sx, sy - 1, 'W');
        put(sx, sy + 1, 'W');
      } else {
        put(sx - 1, sy - 1, 'W');
        put(sx + 1, sy - 1, 'W');
        put(sx - 1, sy + 1, 'W');
        put(sx + 1, sy + 1, 'W');
      }
    });

    const by = f === 1 || f === 2 ? -1 : 0;
    const hy = f === 2 || f === 3 ? -1 : 0;

    // Wagging grey pixel tail.
    blit(51, 15 + by, TAILS[f]);

    // 4-frame trotting pixel paws underneath the pastry.
    const stride = [-1, 0, 1, 0][f];
    for (const [px, alt] of [
      [58, stride],
      [63, -stride],
      [71, stride],
      [76, -stride],
    ] as const) {
      const x0 = px + alt;
      const y0 = 22 + by;
      for (let r = 0; r < 3; r++) {
        put(x0, y0 + r, 'K');
        put(x0 + 1, y0 + r, r === 2 ? 'K' : 'G');
        put(x0 + 2, y0 + r, r === 2 ? 'K' : 'G');
        put(x0 + 3, y0 + r, 'K');
      }
    }

    // Frosted sprinkle pastry body (20x13 chamfered rectangle).
    const ox = 57;
    const oy = 10 + by;
    for (let r = 0; r < 13; r++) {
      for (let c = 0; c < 18; c++) {
        const corner = (r === 0 || r === 12) && (c === 0 || c === 17);
        if (corner) continue;
        const edge =
          r === 0 ||
          r === 12 ||
          c === 0 ||
          c === 17 ||
          ((r === 1 || r === 11) && (c === 1 || c === 16));
        if (edge) put(ox + c, oy + r, 'K');
        else if (r === 1 || r === 11 || c === 1 || c === 16) put(ox + c, oy + r, 'T');
        else put(ox + c, oy + r, 'P');
      }
    }
    for (const [sc, sr] of SPRINKLES) put(ox + sc, oy + sr, 'S');

    // Deadpan pixel cat head overlapping the front of the pastry.
    blit(68, 10 + hy, HEAD);

    frames.push(`<g>${pixelGrid(buf.map((row) => row.join('')), PAL)}</g>`);
  }
  return `${open(W, H)}${frames.join('')}</svg>`;
})();

const one = (t: string, font: Font, size = 56, more: Partial<Line> = {}): Line[] => [{ text: t, y: 70, size, font, width: 360, ...more }];
const two = (a: string, b: string, font: Font, more: Partial<Line> = {}): Line[] => [
  { text: a, y: 66, size: 52, font, width: 340, ...more },
  { text: b, y: 128, size: 52, font, width: 360, ...more },
];

function sting(id: string, name: string, svg: string, patch: Partial<StingDef>): StingDef {
  return { ...DEFAULT_STING, id: `ext-${id}`, name: `Extinct: ${name}`, svg, builtin: true, world: 'light', ...patch };
}

/** A phrase drawn as live text in its own colours, moved word by word on the beat. No glow: a filter over words scaled for a slam is costly. */
function phrase(id: string, text: string, font: StingFont, look: StingLook, patch: Partial<StingDef>): StingDef {
  return sting(id, text.replace(/ \/ /g, ' '), '', { ...LOUD, text, font, look, rev: TEXT_REV, glow: 0, react: 0.35, ...patch });
}

/** Revision of the entries that became text stings (December 2026): older saved settings are dropped. */
const TEXT_REV = 1;

/** Loud full-colour marks: drawn in their own colours, opaque over the picture. */
const LOUD: Partial<StingDef> = { colour: 'original', blend: 'normal', glow: 0.15 };
/** Quiet lettering that takes the palette colour. */
const QUIET: Partial<StingDef> = { colour: 'tint', blend: 'screen', glow: 0.45, react: 0, preset: 'drift', durBeats: 16, triggers: ['breakdown'], y: 0.78, scale: 0.95 };

export const EXTINCT_STINGS: readonly StingDef[] = [
  // Pre-drop: the bar reaches 99 % on the drop
  sting('installer', 'Installing Extinction_v2.0', INSTALLER, {
    rev: TEXT_REV,
    triggers: ['predrop', 'countin'],
    preset: 'progress',
    durBeats: 6,
    y: 0.5,
    scale: 0.75,
    colour: 'original',
    blend: 'normal',
    glow: 0.2,
    react: 0,
  }),
  // Drops
  phrase('hand', 'Talk to the hand', 'impact', 'hazard', { triggers: ['drop'], preset: 'slam', durBeats: 8, scale: 1.1 }),
  phrase('epic-fail', 'EPIC / FAIL', 'impact', 'chrome', { triggers: ['drop'], preset: 'slam', durBeats: 6, scale: 1.05, react: 0.5 }),
  sting('not', '...NOT!', macro(400, 140, [{ text: '...not!', y: 112, size: 120, font: 'impact', width: 330 }]), { ...LOUD, triggers: ['drop'], preset: 'stamp', durBeats: 4, scale: 1.1, react: 0.6 }),
  sting('da-bomb', 'Da bomb', BOMB, { ...LOUD, triggers: ['drop'], preset: 'stamp', durBeats: 4, scale: 1.05, react: 0.6 }),
  sting('on-tv', 'As seen on TV', ON_TV, { ...LOUD, triggers: ['drop', 'peak'], preset: 'spin', durBeats: 8, x: 0.82, y: 0.26, scale: 0.42, react: 0.5 }),
  sting('twee', 'Twee stamp', TWEE_STAMP, { ...LOUD, triggers: ['drop'], preset: 'stamp', durBeats: 6, scale: 0.76, react: 0.55 }),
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
  phrase('gag', 'Gag me / with a spoon', 'comic', 'slime', { triggers: ['peak'], preset: 'chant', durBeats: 8, scale: 0.85 }),
  phrase('roflcopter', 'ROFLCOPTER', 'comic', 'rainbow', { triggers: ['peak'], preset: 'type-on', durBeats: 8, scale: 0.95 }),
  phrase('pardon', 'Pardon / my / French', 'brush', 'gold', { triggers: ['peak'], preset: 'slam', durBeats: 8, scale: 0.9 }),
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
  phrase('hang-in', 'Hang in there!', 'comic', 'slime', { triggers: ['buildup'], preset: 'type-on', durBeats: 8, y: 0.32, scale: 0.85, react: 0.25 }),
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
  phrase('live-laugh', 'Live Laugh Love', 'papyrus', 'bubblegum', { triggers: ['peak', 'groove'], preset: 'slam', durBeats: 8, scale: 0.95 }),
  phrase('teamwork', 'Teamwork makes / the dream work', 'papyrus', 'gloss', { triggers: ['groove'], preset: 'chant', durBeats: 16, y: 0.72, scale: 0.8, react: 0.25 }),
  phrase('obliged', 'Much obliged', 'brush', 'gold', { triggers: ['groove'], preset: 'type-on', durBeats: 8, y: 0.7, scale: 0.75, react: 0.25 }),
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
  sting('bean-mouth', 'Bean smile', BEAN_MOUTH, { ...LOUD, triggers: ['peak', 'phrase'], preset: 'widen', durBeats: 6, scale: 0.68, glow: 0, react: 0.2 }),
  sting('memphis-subvert', 'Startup wave', CORPORATE_DEFLATE, { ...LOUD, triggers: ['groove', 'phrase'], preset: 'deflate', durBeats: 6, y: 0.54, scale: 0.72, glow: 0, react: 0.15 }),
  sting('nyan', 'Nyan streak', NYAN_STREAK, { ...LOUD, triggers: ['peak', 'phrase'], preset: 'streak', durBeats: 6, y: 0.34, scale: 0.92, glow: 0, react: 0.15 }),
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
  phrase('how-do', 'How do you do?', 'times', 'chrome', { triggers: ['phrase'], preset: 'chant', durBeats: 8, y: 0.25, scale: 0.7, react: 0.2 }),
  phrase('after-you', 'After you, I insist', 'lucida', 'plain', { triggers: ['phrase'], preset: 'type-on', durBeats: 8, y: 0.78, scale: 0.75, react: 0.2, colour: 'tint', blend: 'screen', glow: 0.45 }),
  phrase('ps-qs', 'Mind your / Ps & Qs', 'papyrus', 'rainbow', { triggers: ['phrase'], preset: 'slam', durBeats: 8, scale: 0.85 }),
  // Breakdowns outside Duality mode: the last screens of dead machines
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
