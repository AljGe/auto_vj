/**
 * Type for text stings: local font stacks (nothing is fetched) and surface
 * looks drawn with CSS gradients and strokes. Pure data: no DOM here.
 */

export const FONT = {
  system: "system-ui, -apple-system, 'Segoe UI', 'DejaVu Sans', sans-serif",
  aero: "'Segoe UI', Frutiger, 'Frutiger LT Std', 'Myriad Pro', Calibri, 'Helvetica Neue', 'DejaVu Sans', sans-serif",
  impact: "Impact, Haettenschweiler, 'Arial Narrow Bold', 'Anton', sans-serif",
  comic: "'Comic Sans MS', 'Comic Sans', 'Comic Neue', 'Chalkboard SE', 'Comic Relief', cursive",
  papyrus: "Papyrus, 'Papyrus LET', Herculanum, fantasy",
  times: "'Times New Roman', Times, 'Liberation Serif', serif",
  courier: "'Courier New', Courier, 'Liberation Mono', monospace",
  brush: "'Brush Script MT', 'Brush Script Std', 'URW Chancery L', cursive",
  lucida: "'Lucida Handwriting', 'Lucida Calligraphy', 'Snell Roundhand', 'Apple Chancery', 'URW Chancery L', cursive",
  jokerman: "Jokerman, 'Curlz MT', 'Marker Felt', 'Herculanum', fantasy",
  curlz: "'Curlz MT', Jokerman, 'Marker Felt', 'Herculanum', fantasy",
  copperplate: "Copperplate, 'Copperplate Gothic Bold', 'Copperplate Gothic Light', serif",
  serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif",
} as const;
export type StingFont = keyof typeof FONT;
export const STING_FONTS = Object.keys(FONT) as StingFont[];

/** Weight each stack is drawn at. */
export const FONT_WEIGHT: Record<StingFont, number> = {
  system: 800,
  aero: 600,
  impact: 400,
  comic: 700,
  papyrus: 700,
  times: 400,
  courier: 700,
  brush: 400,
  lucida: 400,
  jokerman: 400,
  curlz: 400,
  copperplate: 700,
  serif: 400,
};

export const STING_LOOKS = ['plain', 'chrome', 'slime', 'gloss', 'hazard', 'rainbow', 'bubblegum', 'gold', 'whisper'] as const;
export type StingLook = (typeof STING_LOOKS)[number];

/**
 * CSS for one glyph holder (a word or a letter) in a look. Gradient looks
 * clip a background to the text, so they ignore the palette tint unless the
 * sting is set to `tint` (the layer's colour filter then flattens them).
 */
export function lookCss(look: StingLook): string {
  const clip = (gradient: string, stroke: string, width = '0.035em') =>
    `background:${gradient};-webkit-background-clip:text;background-clip:text;color:transparent;` +
    `-webkit-text-stroke:${width} ${stroke};paint-order:stroke fill;`;
  switch (look) {
    case 'chrome':
      return clip(
        'linear-gradient(180deg,#ffffff 0%,#dfe8ef 38%,#5d6b78 50%,#1d2530 54%,#9fb2c2 70%,#ffffff 100%)',
        '#0d1218',
        '0.03em',
      );
    case 'slime':
      return clip('linear-gradient(180deg,#f4ff7a 0%,#9dff2e 40%,#22d14a 75%,#0b8f5e 100%)', '#0a3312', '0.045em');
    case 'gloss':
      return clip('linear-gradient(180deg,#f2feff 0%,#bdf2ff 46%,#2fb2ff 52%,#0a64d8 100%)', '#ffffff', '0.03em');
    case 'hazard':
      return 'color:#ffd200;-webkit-text-stroke:0.07em #111;paint-order:stroke fill;';
    case 'rainbow':
      return clip('linear-gradient(90deg,#ff2a2a,#ff9a00,#ffee00,#33dd33,#2a9dff,#a43cff)', '#14062a', '0.045em');
    case 'bubblegum':
      return clip('linear-gradient(180deg,#ffffff 0%,#ff9be0 40%,#ff3fb4 70%,#7afcff 100%)', '#3a0a2a', '0.045em');
    case 'gold':
      return clip('linear-gradient(180deg,#fff6b0 0%,#ffcc33 45%,#b8860b 55%,#ffe680 100%)', '#3a2200', '0.04em');
    case 'whisper':
      return 'color:inherit;opacity:0.92;text-transform:lowercase;';
    case 'plain':
    default:
      return 'color:inherit;';
  }
}

/** Words of a phrase by line: a newline or ` / ` breaks a line, spaces split words. */
export function splitPhrase(text: string): string[][] {
  return text
    .split(/\n| \/ /)
    .map((line) => line.split(/\s+/).filter((w) => w.length > 0))
    .filter((line) => line.length > 0);
}
