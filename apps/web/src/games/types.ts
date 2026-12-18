/**
 * Shared mini-game interface, show-aware theme engine (Extinct / Bloom / Inner / Showroom),
 * aspect-corrected physics space, and fast Canvas 2D glow/ribbon/orb drawing primitives.
 */

import type { Palette } from '@autovj/core';
import type { FrameState, LiveFxInput } from '@autovj/visuals';
import type { GameModeId, NormalizedPad } from '../gamepad/types';

export interface MiniGameCallbacks {
  onBurst(amp: number): void;
  onFlash(amp: number): void;
  onSting(reason: 'combo' | 'win'): void;
  onRumble(strong: number, weak: number, durationMs: number, padIndex?: number): void;
  onLiveFx?(fx: Partial<LiveFxInput>): void;
  onToast?(text: string, dur?: number): void;
}

export interface MiniGameContext {
  width: number;
  height: number;
  dt: number;
  now: number;
  frame: FrameState;
  pads: readonly NormalizedPad[];
  callbacks: MiniGameCallbacks;
}

export interface MiniGameSummary {
  score: number;
  label: string;
}

export interface MiniGame {
  readonly id: Exclude<GameModeId, 'vj'>;
  readonly name: string;
  readonly hint: string;
  reset(): void;
  update(ctx: MiniGameContext): void;
  draw(rc: CanvasRenderingContext2D, ctx: MiniGameContext): void;
  getSummary(): MiniGameSummary;
}

export interface NeonPalette {
  primary: string;
  secondary: string;
  accent: string;
  warm: string;
  white: string;
  halo: string;
}

export type ShowThemeKind = 'extinct' | 'bloom' | 'inner' | 'showroom' | 'default';

export interface ShowTheme {
  kind: ShowThemeKind;
  label: string;
  colors: NeonPalette;
  /** Primary display font stack for titles and callouts. */
  titleFont: string;
  /** Clean readout font for HUD counters and badges. */
  hudFont: string;
  /** Translucent dark scrim fill behind HUD pills and overlays. */
  scrim: string;
  /** Subtle border stroke for cards, courts, and dials. */
  border: string;
  /** Secondary glossy / highlight rim color. */
  rim: string;
}

function liftChannel(c: number): number {
  return Math.round(Math.max(0, Math.min(1, c)) * 255);
}

/** Boost a palette RGB stop so it stays bright and luminous over dark or bright scenes. */
function neonCss(stop: Palette | undefined, fallback: [number, number, number]): string {
  let r = stop ? stop[0] : fallback[0];
  let g = stop ? stop[1] : fallback[1];
  let b = stop ? stop[2] : fallback[2];
  const max = Math.max(r, g, b);
  if (max < 0.08) {
    [r, g, b] = fallback;
  } else {
    const scale = 0.96 / max;
    r = Math.min(1, r * scale * 0.85 + 0.15);
    g = Math.min(1, g * scale * 0.85 + 0.15);
    b = Math.min(1, b * scale * 0.85 + 0.15);
  }
  return `rgb(${liftChannel(r)}, ${liftChannel(g)}, ${liftChannel(b)})`;
}

export function gameColors(palette: readonly Palette[]): NeonPalette {
  return {
    primary: neonCss(palette[2], [0.28, 0.94, 0.78]),
    secondary: neonCss(palette[3], [1.0, 0.42, 0.72]),
    accent: neonCss(palette[1], [0.45, 0.74, 1.0]),
    warm: '#ffd166',
    white: '#f8fafc',
    halo: 'rgba(6, 8, 14, 0.82)',
  };
}

/** Resolve the show's active thematic world so overlays and games visually fuse with it. */
export function resolveShowThemeKind(frame: Pick<FrameState, 'style' | 'world'>): ShowThemeKind {
  const s = (frame.style || '').toLowerCase();
  if (s === 'inner-landscape' || (s === '' && frame.world === 'dark')) return 'inner';
  if (s === 'bloom') return 'bloom';
  if (s === 'dog-showroom') return 'showroom';
  if (s === 'extinct' || s === 'fossil-record') return 'extinct';
  return 'default';
}

export function gameTheme(frame: Pick<FrameState, 'palette' | 'style' | 'world'>): ShowTheme {
  const kind = resolveShowThemeKind(frame);
  const colors = gameColors(frame.palette);
  switch (kind) {
    case 'inner':
      return {
        kind,
        label: 'INNER LANDSCAPE',
        colors: { ...colors, warm: '#fde68a' },
        titleFont: 'Georgia, "Times New Roman", serif',
        hudFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        scrim: 'rgba(8, 10, 20, 0.72)',
        border: 'rgba(253, 230, 138, 0.34)',
        rim: 'rgba(226, 232, 240, 0.75)',
      };
    case 'bloom':
      return {
        kind,
        label: 'BLOOM',
        colors: { ...colors, warm: '#ffb703' },
        titleFont: '"Trebuchet MS", ui-sans-serif, system-ui, sans-serif',
        hudFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        scrim: 'rgba(14, 8, 20, 0.7)',
        border: 'rgba(255, 190, 220, 0.36)',
        rim: 'rgba(255, 240, 248, 0.85)',
      };
    case 'showroom':
      return {
        kind,
        label: 'SHOWROOM',
        colors: { ...colors, warm: '#ff9f1c' },
        titleFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        hudFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        scrim: 'rgba(8, 12, 18, 0.76)',
        border: 'rgba(148, 226, 255, 0.38)',
        rim: 'rgba(224, 242, 254, 0.88)',
      };
    case 'extinct':
      return {
        kind,
        label: 'EXTINCT FUTURES',
        colors: { ...colors, warm: '#facc15' },
        titleFont: '"Trebuchet MS", "Segoe UI", ui-sans-serif, system-ui, sans-serif',
        hudFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        scrim: 'rgba(7, 14, 24, 0.74)',
        border: 'rgba(125, 249, 255, 0.42)',
        rim: 'rgba(255, 255, 255, 0.92)',
      };
    default:
      return {
        kind,
        label: 'AUTO-VJ',
        colors,
        titleFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        hudFont: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
        scrim: 'rgba(8, 10, 18, 0.74)',
        border: 'rgba(255, 255, 255, 0.28)',
        rim: 'rgba(255, 255, 255, 0.85)',
      };
  }
}

/**
 * Aspect-corrected physics space where vertical height is 1.0 (y in [0, 1]) and
 * horizontal width is `aspect = width / height` (x in [0, aspect]), so circles,
 * velocities, and radii stay 1:1 isotropic on 16:9, ultrawide, and 4:3 displays.
 */
export interface AspectSpace {
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly scale: number;
  toPxX(wx: number): number;
  toPxY(wy: number): number;
  toPxR(wr: number): number;
}

export function createAspectSpace(width: number, height: number): AspectSpace {
  const h = Math.max(1, height);
  const w = Math.max(1, width);
  const aspect = w / h;
  return {
    width: w,
    height: h,
    aspect,
    scale: h,
    toPxX: (wx: number) => wx * h,
    toPxY: (wy: number) => wy * h,
    toPxR: (wr: number) => wr * h,
  };
}

/** Draw high-contrast projector text with a crisp dark backing stroke. */
export function drawHaloText(
  rc: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  font: string,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle',
): void {
  rc.save();
  rc.font = font;
  rc.textAlign = align;
  rc.textBaseline = baseline;
  rc.lineJoin = 'round';
  rc.lineWidth = 5;
  rc.strokeStyle = 'rgba(5, 7, 12, 0.88)';
  rc.strokeText(text, x, y);
  rc.fillStyle = fill;
  rc.fillText(text, x, y);
  rc.restore();
}

export function drawRoundedRect(
  rc: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  rc.beginPath();
  rc.moveTo(x + rad, y);
  rc.arcTo(x + w, y, x + w, y + h, rad);
  rc.arcTo(x + w, y + h, x, y + h, rad);
  rc.arcTo(x, y + h, x, y, rad);
  rc.arcTo(x, y, x + w, y, rad);
  rc.closePath();
}

/** Draw a sleek frosted dark pill backing for legible top HUD bars over busy shaders. */
export function drawScrimPill(
  rc: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  borderColor: string,
  bgColor = 'rgba(7, 10, 18, 0.74)',
): void {
  const x = cx - w * 0.5;
  const y = cy - h * 0.5;
  rc.save();
  drawRoundedRect(rc, x, y, w, h, h * 0.5);
  rc.fillStyle = bgColor;
  rc.fill();
  rc.lineWidth = 1.4;
  rc.strokeStyle = borderColor;
  rc.stroke();
  rc.restore();
}

// --- Cached radial glow sprites (replaces slow per-shape Canvas2D shadowBlur) ---

const GLOW_SPRITE_SIZE = 64;
const glowCache = new Map<string, HTMLCanvasElement>();

function getGlowSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  let sprite = glowCache.get(color);
  if (sprite) return sprite;
  if (glowCache.size > 48) {
    const oldest = glowCache.keys().next().value;
    if (oldest !== undefined) glowCache.delete(oldest);
  }
  sprite = document.createElement('canvas');
  sprite.width = GLOW_SPRITE_SIZE;
  sprite.height = GLOW_SPRITE_SIZE;
  const g = sprite.getContext('2d');
  if (!g) return null;
  const half = GLOW_SPRITE_SIZE * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.22, color);
  grad.addColorStop(0.55, color);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.globalAlpha = 1;
  g.fillStyle = grad;
  g.beginPath();
  g.arc(half, half, half, 0, Math.PI * 2);
  g.fill();
  // Soften outer halo alpha cleanly.
  g.globalCompositeOperation = 'destination-in';
  const mask = g.createRadialGradient(half, half, 0, half, half, half);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.32, 'rgba(255,255,255,0.82)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.22)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = mask;
  g.fillRect(0, 0, GLOW_SPRITE_SIZE, GLOW_SPRITE_SIZE);
  glowCache.set(color, sprite);
  return sprite;
}

/** Fast additive luminous orb/spark rendered from a cached radial sprite (zero shadowBlur cost). */
export function drawGlowDot(
  rc: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha = 1,
): void {
  if (radius <= 0.4 || alpha <= 0.01) return;
  const sprite = getGlowSprite(color);
  rc.save();
  rc.globalAlpha = Math.max(0, Math.min(1, alpha));
  if (sprite) {
    const d = radius * 2;
    rc.drawImage(sprite, x - radius, y - radius, d, d);
  } else {
    rc.fillStyle = color;
    rc.beginPath();
    rc.arc(x, y, radius * 0.55, 0, Math.PI * 2);
    rc.fill();
  }
  rc.restore();
}

export interface TaperedPoint {
  x: number;
  y: number;
  width: number;
  alpha: number;
}

/**
 * Render a smooth continuous tapered polygon ribbon with zero segment beading.
 * Splits automatically whenever consecutive points exceed `maxGapPx`.
 */
export function drawTaperedRibbon(
  rc: CanvasRenderingContext2D,
  pts: readonly TaperedPoint[],
  color: string,
  coreColor = '#ffffff',
  maxGapPx = 140,
): void {
  if (pts.length < 2) return;
  const drawStrip = (start: number, end: number, scale: number, fill: string, alphaMul: number) => {
    const count = end - start;
    if (count < 2) return;
    const leftX: number[] = new Array(count);
    const leftY: number[] = new Array(count);
    const rightX: number[] = new Array(count);
    const rightY: number[] = new Array(count);
    let maxA = 0;

    for (let i = 0; i < count; i++) {
      const idx = start + i;
      const p = pts[idx];
      const prev = pts[Math.max(start, idx - 1)];
      const next = pts[Math.min(end - 1, idx + 1)];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const len = Math.hypot(tx, ty) || 1;
      tx /= len;
      ty /= len;
      const nx = -ty;
      const ny = tx;
      const hw = Math.max(0.5, p.width * 0.5 * scale);
      leftX[i] = p.x + nx * hw;
      leftY[i] = p.y + ny * hw;
      rightX[i] = p.x - nx * hw;
      rightY[i] = p.y - ny * hw;
      if (p.alpha > maxA) maxA = p.alpha;
    }

    if (maxA <= 0.01) return;
    rc.save();
    rc.globalAlpha = Math.max(0, Math.min(1, maxA * alphaMul));
    rc.fillStyle = fill;
    rc.beginPath();
    rc.moveTo(leftX[0], leftY[0]);
    for (let i = 1; i < count; i++) rc.lineTo(leftX[i], leftY[i]);
    for (let i = count - 1; i >= 0; i--) rc.lineTo(rightX[i], rightY[i]);
    rc.closePath();
    rc.fill();
    rc.restore();
  };

  let segStart = 0;
  for (let i = 1; i <= pts.length; i++) {
    const isBreak =
      i === pts.length ||
      Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) > maxGapPx;
    if (isBreak) {
      if (i - segStart >= 2) {
        drawStrip(segStart, i, 2.0, color, 0.28);
        drawStrip(segStart, i, 1.0, color, 0.78);
        drawStrip(segStart, i, 0.36, coreColor, 0.85);
      }
      segStart = i;
    }
  }
}

/**
 * Draw a show-themed orb: glossy Frutiger Aero glass bubble, Bloom airbrushed petal orb,
 * Inner Landscape luminous ember, or Showroom LED lens.
 */
export function drawMaterialOrb(
  rc: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  themeKind: ShowThemeKind,
  kick = 0,
  squashX = 1,
  squashY = 1,
): void {
  if (r <= 0.5) return;
  rc.save();
  rc.translate(x, y);
  rc.scale(squashX, squashY);

  // Soft additive outer glow aura.
  rc.save();
  rc.globalCompositeOperation = 'lighter';
  drawGlowDot(rc, 0, 0, r * (1.75 + kick * 0.35), color, 0.55);
  rc.restore();

  if (themeKind === 'bloom') {
    // Soft airbrushed botanical gradient with inner bloom calyx.
    const grad = rc.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.35, color);
    grad.addColorStop(0.85, color);
    grad.addColorStop(1, 'rgba(12, 6, 20, 0.9)');
    rc.fillStyle = grad;
    rc.beginPath();
    rc.arc(0, 0, r, 0, Math.PI * 2);
    rc.fill();
    rc.strokeStyle = 'rgba(255, 240, 248, 0.78)';
    rc.lineWidth = Math.max(1.5, r * 0.1);
    rc.stroke();
  } else if (themeKind === 'inner') {
    // Biospiritual moon-orb with warm radiant core and delicate double halo.
    const grad = rc.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, '#fffdf5');
    grad.addColorStop(0.45, color);
    grad.addColorStop(1, 'rgba(6, 10, 22, 0.65)');
    rc.fillStyle = grad;
    rc.beginPath();
    rc.arc(0, 0, r, 0, Math.PI * 2);
    rc.fill();
    rc.strokeStyle = 'rgba(253, 230, 138, 0.72)';
    rc.lineWidth = 1.5;
    rc.stroke();
  } else {
    // Frutiger Aero / Showroom translucent glass sphere with crisp specular crescent.
    const body = rc.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.08, 0, 0, r);
    body.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    body.addColorStop(0.28, color);
    body.addColorStop(0.78, 'rgba(8, 16, 30, 0.55)');
    body.addColorStop(1, color);
    rc.fillStyle = body;
    rc.beginPath();
    rc.arc(0, 0, r, 0, Math.PI * 2);
    rc.fill();
    rc.lineWidth = Math.max(1.5, r * 0.11);
    rc.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    rc.stroke();

    // Glossy top-left glass reflection crescent.
    rc.fillStyle = 'rgba(255, 255, 255, 0.72)';
    rc.beginPath();
    rc.ellipse(-r * 0.28, -r * 0.34, r * 0.34, r * 0.18, -Math.PI / 5, 0, Math.PI * 2);
    rc.fill();
  }

  rc.restore();
}
