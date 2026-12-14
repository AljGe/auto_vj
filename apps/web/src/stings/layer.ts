/**
 * StingLayer: the DOM overlay that plays stings above a show canvas. The same
 * class runs in the output window and (smaller) in the control preview.
 *
 * Nothing here runs on its own clock. Every animation is a PAUSED Web
 * Animation whose `currentTime` is set each frame from the show clock, in
 * beats since the sting's `at`; `update()` is called once per rendered frame
 * with that frame's state and returns at once while no sting is on screen.
 *
 * The host must share a stacking context with the canvas beneath it (no
 * opacity/transform/contain on the host), or the blend modes would have
 * nothing to blend with.
 */

import type { Palette, StingTrigger } from '@autovj/core';
import { NO_DROP_BEATS } from '@autovj/visuals';
import type { FrameState, StingEvent } from '@autovj/visuals';
import { FONT, FONT_WEIGHT, lookCss, splitPhrase } from './fonts';
import { BREATHE_SPACING, DRAW_DASH, MS_PER_BEAT, planSting, toWaapi } from './presets';
import type { WordInfo } from './presets';
import { SHAPE_SELECTOR, svgElementFrom } from './sanitize';
import { StingClock, StingPicker } from './timing';
import type { StingCounts } from './timing';
import { KINETIC_PRESETS, STING_LIMITS, normalizeSting } from './types';
import type { StingDef } from './types';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Beats a replaced sting takes to fade out. */
const KILL_BEATS = 0.25;
/** How much of a full-frame flash washes a sting out. */
const FLASH_WASH = 0.85;
/** Pending fires further ahead than this are a clock mix-up, not a schedule. */
const MAX_AHEAD = 30;
/** Pop-in animates at most this many top-level elements; the rest stay put. */
const MAX_PARTS = 24;
/** A countdown follows the live forecast only while it is at least this sure. */
const FOLLOW_CONF = 0.35;
/** Largest whisper-look type, in ems of the slot: a subtitle, never a headline. */
const WHISPER_EM = 0.035;
/** Turn (degrees) a full snare gives a kinetic text sting at full kick pulse. */
const SNARE_TURN = 4;

interface Template {
  svg: string;
  node: SVGSVGElement | null;
  pureCurrentColor: boolean;
}

interface Pending {
  id: string;
  at: number;
  period: number;
  meter: number;
  trigger: StingTrigger;
}

interface Active {
  def: StingDef;
  trigger: StingTrigger;
  slot: HTMLDivElement;
  tintTarget: HTMLElement | SVGSVGElement;
  nativeTint: boolean;
  oversample: number;
  anims: Animation[];
  clock: StingClock;
  beats: number;
  filter: SVGFilterElement | null;
  matrix: SVGFEColorMatrixElement | null;
  filterId: string;
  opacity: number;
  pulse: number;
  colourKey: number;
  killedAt: number | null;
  /** Beat of the plan the forecast drop belongs on, for a countdown that follows it. */
  dropBeat: number | null;
  /** Kinetic text: a snare gives the mark a jolt. */
  jolt: boolean;
  turn: number;
}

interface TextParts {
  lines: HTMLElement[];
  words: HTMLElement[];
  letters: HTMLElement[];
  /** Letters per word (all 0 when not split). */
  counts: number[];
}

/** A phrase as lines of words (and letters), styled but not yet sized. Text only: no markup is parsed. */
function buildText(root: HTMLElement, def: StingDef, splitLetters: boolean): TextParts {
  root.style.cssText +=
    `font-size:0.2em;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.06em;` +
    `white-space:nowrap;line-height:1.08;font-family:${FONT[def.font]};font-weight:${FONT_WEIGHT[def.font]};color:#fff;` +
    `text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;`;
  const look = lookCss(def.look);
  const parts: TextParts = { lines: [], words: [], letters: [], counts: [] };
  for (const line of splitPhrase(def.text)) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:0.3em;justify-content:center;align-items:baseline;';
    for (const word of line) {
      const span = document.createElement('span');
      span.style.cssText = 'display:inline-block;position:relative;transform-origin:50% 55%;';
      if (splitLetters) {
        const glyphs = Array.from(word);
        for (const glyph of glyphs) {
          const letter = document.createElement('span');
          letter.textContent = glyph;
          letter.style.cssText = `display:inline-block;transform-origin:50% 100%;${look}`;
          span.appendChild(letter);
          parts.letters.push(letter);
        }
        parts.counts.push(glyphs.length);
      } else {
        span.textContent = word;
        span.style.cssText += look;
        parts.counts.push(0);
      }
      row.appendChild(span);
      parts.words.push(span);
    }
    root.appendChild(row);
    parts.lines.push(row);
  }
  return parts;
}

/**
 * Size a phrase to the slot's box (in ems of the slot, so it follows a
 * resize) and measure where each word sits, untransformed, for the presets
 * that move a word to the centre. Without layout (a hidden host) the phrase
 * keeps a default size and no word moves.
 */
function fitText(slot: HTMLElement, root: HTMLElement, parts: TextParts, spacing: number | null, maxEm: number): WordInfo[] {
  const box = slot.clientWidth;
  const flat = parts.counts.map((letters) => ({ dx: 0, dy: 0, solo: 1, letters }));
  if (!(box > 0)) return flat;
  if (spacing !== null) root.style.letterSpacing = `${spacing}em`;
  const widest = Math.max(1, ...parts.lines.map((l) => l.offsetWidth));
  const tall = Math.max(1, parts.lines.reduce((sum, l) => sum + l.offsetHeight, 0));
  const fit = Math.min((0.94 * box) / widest, (0.92 * box) / tall);
  root.style.fontSize = `${Math.min(maxEm, 0.2 * fit).toFixed(4)}em`;
  if (spacing !== null) root.style.letterSpacing = '';
  const cx = root.clientWidth / 2;
  const cy = root.clientHeight / 2;
  const px = parseFloat(getComputedStyle(root).fontSize) || 1;
  return parts.words.map((word, i) => {
    const w = Math.max(1, word.offsetWidth);
    const h = Math.max(1, word.offsetHeight);
    return {
      dx: (cx - (word.offsetLeft + w / 2)) / px,
      dy: (cy - (word.offsetTop + h / 2)) / px,
      solo: Math.max(1, Math.min(3, (0.92 * box) / w, (0.6 * box) / h)),
      letters: parts.counts[i],
    };
  });
}

let layerSerial = 0;

function strokeState(el: Element, root: Element): 'present' | 'none' | 'absent' {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const inline = /(?:^|;)\s*stroke\s*:\s*([^;]+)/i.exec(node.getAttribute('style') ?? '');
    const value = inline ? inline[1].trim().toLowerCase() : node.getAttribute('stroke')?.trim().toLowerCase();
    if (value) return value === 'none' ? 'none' : 'present';
    if (node === root) break;
  }
  return 'absent';
}

/**
 * Top-level drawn elements of a mark, each set to scale about its own centre.
 * One with a `transform` attribute is wrapped in a group first, because the
 * animated CSS transform would replace it.
 */
function partsOf(svg: SVGSVGElement): SVGElement[] {
  const parts: SVGElement[] = [];
  for (const child of Array.from(svg.children)) {
    const name = child.localName;
    if (name === 'defs' || name === 'clipPath' || name === 'mask' || name === 'symbol') continue;
    let part = child as SVGElement;
    if (part.hasAttribute('transform')) {
      const group = document.createElementNS(SVG_NS, 'g');
      svg.insertBefore(group, part);
      group.appendChild(part);
      part = group;
    }
    part.style.transformBox = 'fill-box';
    part.style.transformOrigin = '50% 50%';
    parts.push(part);
    if (parts.length >= MAX_PARTS) break;
  }
  return parts;
}

/** True when an SVG paints purely via `currentColor`, so CSS `color` tints it in vector without an SVG filter bitmap. */
function isPureCurrentColor(svg: string): boolean {
  if (!svg || !svg.includes('currentColor')) return false;
  if (/\b(?:fill|stroke)\s*=\s*"(?!(?:none|currentColor)")[^"]+"/i.test(svg)) return false;
  if (/\b(?:fill|stroke)\s*:\s*(?!(?:none|currentColor)\b)[^;"]+/i.test(svg)) return false;
  return true;
}

/**
 * Layout oversample factor for presets that CSS-scale glyphs/SVGs above 1x:
 * laying out larger and scaling `slot` down by `1 / k` keeps composited
 * transforms rasterized at native screen resolution instead of upscaling a
 * small bitmap. `wordart` stays at 1 because its `perspective(500px)` is in px.
 */
function oversampleFor(def: StingDef, unit: number): number {
  const want =
    def.preset === 'slam'
      ? 3
      : def.preset === 'countdown'
        ? 2.5
        : def.preset === 'newspaper' || def.preset === 'stamp' || def.preset === 'pop-in' || def.preset === 'chant' || def.preset === 'widen' || def.preset === 'deflate'
          ? 1.8
          : 1;
  if (want <= 1) return 1;
  const base = Math.max(1, unit * def.scale);
  return Math.max(1, Math.min(want, 2400 / base));
}

/** Palette colour scaled to full brightness (hue kept), as 0..255 channels. */
function tintOf(palette: Palette[], slot: number): [number, number, number] {
  const c = palette[slot] ?? palette[0];
  if (!c) return [255, 255, 255];
  const peak = Math.max(c[0], c[1], c[2], 0.05);
  const channel = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v / peak)));
  return [channel(c[0]), channel(c[1]), channel(c[2])];
}
export class StingLayer {
  private stings: StingDef[] = [];
  private readonly templates = new Map<string, Template>();
  private readonly picker = new StingPicker();
  private pending: Pending[] = [];
  private active: Active[] = [];
  private readonly defs: SVGDefsElement;
  private readonly resize: ResizeObserver | null = null;
  private readonly prefix = `autovj-sting-${layerSerial++}-`;
  private filterSerial = 0;
  private shownActive = -1;
  private unit = 720;
  constructor(private readonly host: HTMLElement) {
    const holder = document.createElementNS(SVG_NS, 'svg');
    holder.setAttribute('width', '0');
    holder.setAttribute('height', '0');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    this.defs = document.createElementNS(SVG_NS, 'defs');
    holder.appendChild(this.defs);
    host.appendChild(holder);
    this.measure(host.clientWidth, host.clientHeight);
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.contentRect;
        if (box) this.measure(box.width, box.height);
      });
      this.resize.observe(host);
    }
    this.setActiveCount(0);
  }

  /** Apply bounded crowd probability weights (1..2.5) to section-triggered picks. */
  setWeights(weights: Record<string, number>): void {
    this.picker.weights = weights;
  }

  /** Replace the sting list. SVGs are sanitised and parsed here, once, not at trigger time. */
  setStings(stings: readonly unknown[]): void {
    const next: StingDef[] = [];
    for (const raw of stings.slice(0, STING_LIMITS.count)) {
      const def = normalizeSting(raw);
      if (def) next.push(def);
    }
    this.stings = next;
    const keep = new Set<string>();
    for (const def of next) {
      keep.add(def.id);
      const cached = this.templates.get(def.id);
      if (cached && cached.svg === def.svg) continue;
      this.templates.set(def.id, {
        svg: def.svg,
        node: def.svg ? svgElementFrom(def.svg) : null,
        pureCurrentColor: isPureCurrentColor(def.svg),
      });
    }
    for (const id of [...this.templates.keys()]) if (!keep.has(id)) this.templates.delete(id);
    for (const a of this.active) {
      const def = next.find((s) => s.id === a.def.id);
      if (!def) this.kill(a);
      else this.restyle(a, def);
    }
  }

  /** Change fields of one sting (never its SVG); a running instance follows position, size and look. */
  patch(id: string, patch: Record<string, unknown>): void {
    const index = this.stings.findIndex((s) => s.id === id);
    if (index < 0) return;
    const current = this.stings[index];
    const def = normalizeSting({ ...current, ...patch, id, svg: current.svg, builtin: current.builtin }, current);
    if (!def) return;
    this.stings[index] = def;
    for (const a of this.active) if (a.def.id === id) this.restyle(a, def);
  }

  /** A section event from `ShowState.onSting`: pick a sting bound to it, if any. */
  onEvent(event: StingEvent): void {
    const def = this.picker.pick(this.stings, event.trigger, event.at, event.world, event.style, event.period, event.meter);
    if (!def) return;
    if (this.pending.length >= 16) this.pending.shift();
    this.pending.push({ id: def.id, at: event.at, period: event.period, meter: event.meter, trigger: event.trigger });
  }

  /** Schedule a specific sting (manual trigger) for show-clock time `at`. */
  fire(id: string, at: number, period: number, meter: number): void {
    if (!Number.isFinite(at)) return;
    if (this.pending.length >= 16) this.pending.shift();
    this.pending.push({ id, at, period, meter, trigger: 'manual' });
  }

  /** Per-trigger event counts, so a reopened output window rotates in step with the preview. */
  get counts(): StingCounts {
    return { ...this.picker.counts };
  }

  set counts(value: StingCounts) {
    this.picker.counts = { ...value };
  }

  get activeCount(): number {
    return this.active.length;
  }

  /** Drop everything on screen and everything scheduled. */
  clear(): void {
    this.pending.length = 0;
    for (const a of this.active) this.dispose(a);
    this.active.length = 0;
    this.setActiveCount(0);
  }

  destroy(): void {
    this.clear();
    this.resize?.disconnect();
    this.defs.ownerSVGElement?.remove();
  }

  /** Call once per rendered frame, after `ShowState.frame()`. */
  update(f: FrameState): void {
    if (this.pending.length > 0) this.startDue(f);
    if (this.active.length === 0) return;

    const hasGrid = f.bpm > 0;
    const mirror = f.strobe * (1 - f.blackout) * (1 - FLASH_WASH * (f.flashBorder ? 0 : Math.min(1, f.flash)));
    let finished = false;
    const following = f.dropConf >= FOLLOW_CONF && f.dropIn < NO_DROP_BEATS;
    const side = Math.floor(f.beatTime) % 2 === 0 ? 1 : -1;
    for (const a of this.active) {
      const before = a.clock.value;
      let beats = a.clock.advance(f.now, f.beatTime, hasGrid);
      if (a.dropBeat !== null && following && a.killedAt === null) beats = a.clock.steer(a.dropBeat - f.dropIn, before);
      let fade = 1;
      if (a.killedAt !== null) fade = 1 - (beats - a.killedAt) / KILL_BEATS;
      if (beats >= a.beats || fade <= 0) {
        this.dispose(a);
        finished = true;
        continue;
      }
      const time = beats * MS_PER_BEAT;
      for (const anim of a.anims) anim.currentTime = time;

      const opacity = Math.max(0, mirror * fade);
      if (Math.abs(opacity - a.opacity) > 0.004 || (opacity === 0) !== (a.opacity === 0)) {
        a.opacity = opacity;
        a.slot.style.opacity = opacity.toFixed(3);
      }
      const pulse = 1 + a.def.react * 0.18 * f.kickPulse;
      const turn = a.jolt ? side * SNARE_TURN * a.def.react * Math.min(1, f.snare) : 0;
      if (Math.abs(pulse - a.pulse) > 0.002 || Math.abs(turn - a.turn) > 0.05) {
        a.pulse = pulse;
        a.turn = turn;
        a.slot.style.transform = `translate(-50%, -50%) scale(${(pulse / a.oversample).toFixed(4)}) rotate(${turn.toFixed(2)}deg)`;
      }
      this.colour(a, f.palette);
    }
    if (finished) {
      this.active = this.active.filter((a) => a.slot.isConnected);
      this.setActiveCount(this.active.length);
    }
  }

  private measure(width: number, height: number): void {
    const unit = Math.max(1, Math.min(width, height));
    if (Math.abs(unit - this.unit) < 0.5 && this.host.style.getPropertyValue('--sting-u')) return;
    this.unit = unit;
    this.host.style.setProperty('--sting-u', `${unit.toFixed(1)}px`);
    for (const a of this.active) this.restyle(a, a.def);
  }

  private setActiveCount(n: number): void {
    if (n === this.shownActive) return;
    this.shownActive = n;
    this.host.dataset.active = String(n);
  }

  private startDue(f: FrameState): void {
    const waiting: Pending[] = [];
    for (const p of this.pending) {
      if (p.at > f.now) {
        if (p.at - f.now < MAX_AHEAD) waiting.push(p);
        continue;
      }
      const def = this.stings.find((s) => s.id === p.id);
      if (def) this.start(def, p, f);
    }
    this.pending = waiting;
  }

  private start(def: StingDef, p: Pending, f: FrameState): void {
    // A count-in already running follows the forecast down to this drop.
    if (p.trigger === 'predrop' && this.active.some((a) => a.trigger === 'countin' && a.killedAt === null)) return;
    const countdown = def.preset === 'countdown';
    const text = !countdown && def.text.length > 0;
    const template = this.templates.get(def.id);
    const svg = countdown || text ? null : (template?.node?.cloneNode(true) as SVGSVGElement | undefined) ?? null;
    if (!countdown && !text && !svg) return;

    const shapes: SVGElement[] = [];
    if (svg && (def.preset === 'draw-on' || def.preset === 'progress')) {
      for (const el of Array.from(svg.querySelectorAll<SVGElement>(SHAPE_SELECTOR))) {
        if (!el.closest('defs,clipPath,mask,symbol')) shapes.push(el);
      }
      // A progress bar is the mark's last shape; the rest of it stays as drawn.
      if (def.preset === 'progress') shapes.splice(0, Math.max(0, shapes.length - 1));
    }
    const parts = svg && (def.preset === 'pop-in' || def.preset === 'widen' || def.preset === 'deflate' || def.preset === 'streak') ? partsOf(svg) : [];
    const planFor = (words?: WordInfo[]) =>
      planSting(def.preset, def.durBeats, {
        meter: p.meter,
        shapes: shapes.length,
        barCountdown: p.trigger === 'predrop',
        countIn: p.trigger === 'countin',
        parts: parts.length,
        words,
      });
    // Length and numerals do not depend on the layout; a text plan is redone once it is measured.
    let plan = planFor();
    const clock = new StingClock(f.now, p.at, p.period > 0 ? p.period : f.period, f.beatTime);
    // Delivered so late that it would already be over (a stalled tab).
    if (clock.value >= plan.beats) return;

    // A drop clears the stage; a sting that fires again restarts; stings occupying
    // the same screen zone (such as two center marks) mutually exclude each other.
    for (const a of this.active) {
      if (a.def.id === def.id || p.trigger === 'drop' || Math.hypot(a.def.x - def.x, a.def.y - def.y) < 0.18) {
        this.kill(a);
      }
    }
    const running = this.active.filter((a) => a.killedAt === null);
    for (let i = 0; i <= running.length - STING_LIMITS.active; i++) this.kill(running[i]);

    const slot = document.createElement('div');
    slot.className = 'sting';
    slot.dataset.sting = def.id;
    slot.style.cssText =
      'position:absolute;pointer-events:none;' +
      'transform:translate(-50%, -50%) scale(1);opacity:0;line-height:1;';
    const root = document.createElement('div');
    root.style.cssText = 'position:absolute;inset:0;transform-origin:50% 50%;';
    slot.appendChild(root);

    const numerals: HTMLElement[] = [];
    let textParts: TextParts | null = null;
    if (text) {
      const letters = Array.from(def.text.replace(/\s+/g, '')).length;
      textParts = buildText(root, def, def.preset === 'type-on' && letters <= STING_LIMITS.letters);
    } else if (svg) {
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.style.cssText = 'display:block;overflow:visible;color:#fff;';
      root.appendChild(svg);
    } else {
      for (const text of plan.numerals) {
        const numeral = document.createElement('div');
        numeral.textContent = text;
        numeral.style.cssText =
          'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:0;' +
          `color:#fff;font-family:${FONT[def.font]};font-weight:${FONT_WEIGHT[def.font]};` +
          `font-size:0.8em;line-height:1;font-variant-numeric:tabular-nums;` +
          `text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;${lookCss(def.look)}`;
        root.appendChild(numeral);
        numerals.push(numeral);
      }
    }

    if (shapes.length > 0 && plan.tracks.some((t) => t.target === 'shape')) {
      const box = svg!.viewBox.baseVal;
      const width = Math.max(box?.width ?? 100, box?.height ?? 100) / 120;
      for (const shape of shapes) {
        const state = strokeState(shape, svg!);
        if (state === 'none') continue;
        if (state === 'absent') {
          shape.style.stroke = 'currentColor';
          shape.style.strokeWidth = String(width);
        }
        // pathLength="1" normalises every shape's own length, so one dash
        // pattern traces each of them fully whatever its geometry.
        shape.setAttribute('pathLength', '1');
        shape.style.strokeDasharray = DRAW_DASH;
      }
    }

    const nativeTint = svg
      ? template?.pureCurrentColor === true
      : def.look === 'plain' || def.look === 'whisper';
    const a: Active = {
      def,
      trigger: p.trigger,
      slot,
      tintTarget: svg ?? root,
      nativeTint,
      oversample: oversampleFor(def, this.unit),
      anims: [],
      clock,
      beats: plan.beats,
      filter: null,
      matrix: null,
      filterId: `${this.prefix}${this.filterSerial++}`,
      opacity: 0,
      pulse: 1,
      colourKey: -1,
      killedAt: null,
      dropBeat: plan.dropBeat ?? null,
      jolt: text && KINETIC_PRESETS.includes(def.preset) && def.preset !== 'breathe',
      turn: 0,
    };
    this.restyle(a, def);
    this.host.appendChild(slot);
    if (textParts) {
      const spacing = def.preset === 'breathe' ? BREATHE_SPACING : null;
      plan = planFor(fitText(slot, root, textParts, spacing, def.look === 'whisper' ? WHISPER_EM : 0.9));
    }

    const timing: KeyframeAnimationOptions = { duration: plan.beats * MS_PER_BEAT, fill: 'both', easing: 'linear' };
    for (const track of plan.tracks) {
      const target: Element | undefined =
        track.target === 'root'
          ? root
          : track.target === 'shape'
            ? shapes[track.index ?? 0]
            : track.target === 'part'
              ? parts[track.index ?? 0]
              : track.target === 'word'
                ? textParts?.words[track.index ?? 0]
                : track.target === 'letter'
                  ? textParts?.letters[track.index ?? 0]
                  : numerals[track.index ?? 0];
      if (!target) continue;
      if (track.target === 'part' && track.origin && target instanceof SVGElement) {
        target.style.transformOrigin = track.origin;
      }
      try {
        const anim = target.animate(toWaapi(track, plan.beats) as Keyframe[], timing);
        anim.pause();
        anim.currentTime = clock.value * MS_PER_BEAT;
        a.anims.push(anim);
      } catch {
        /* a keyframe the browser rejects leaves that track static */
      }
    }
    this.active.push(a);
    this.setActiveCount(this.active.length);
  }

  /** Static look of a slot: position, size, blend. Colour and glow follow in `colour()`. */
  private restyle(a: Active, def: StingDef): void {
    a.def = def;
    a.oversample = oversampleFor(def, this.unit);
    const s = a.slot.style;
    s.left = `${(def.x * 100).toFixed(2)}%`;
    s.top = `${(def.y * 100).toFixed(2)}%`;
    const size = `calc(var(--sting-u) * ${(def.scale * a.oversample).toFixed(3)})`;
    s.width = size;
    s.height = size;
    s.fontSize = size;
    s.transform = `translate(-50%, -50%) scale(${(a.pulse / a.oversample).toFixed(4)}) rotate(${a.turn.toFixed(2)}deg)`;
    s.mixBlendMode = def.blend;
    a.colourKey = -1;
  }

  /** Tint and glow from the live palette; touches the DOM only when the colour moves. */
  private colour(a: Active, palette: Palette[]): void {
    const def = a.def;
    const [r, g, b] = tintOf(palette, def.tintSlot);
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    if (key === a.colourKey) return;
    a.colourKey = key;
    const parts: string[] = [];
    if (def.colour === 'tint' && a.nativeTint) {
      a.tintTarget.style.color = `rgb(${r} ${g} ${b})`;
      if (a.filter) {
        a.filter.remove();
        a.filter = null;
        a.matrix = null;
      }
    } else {
      if (a.nativeTint) a.tintTarget.style.color = '#fff';
      if (def.colour === 'tint') {
        if (!a.filter) {
          const filter = document.createElementNS(SVG_NS, 'filter');
          filter.setAttribute('id', a.filterId);
          filter.setAttribute('x', '-50%');
          filter.setAttribute('y', '-50%');
          filter.setAttribute('width', '200%');
          filter.setAttribute('height', '200%');
          filter.setAttribute('color-interpolation-filters', 'sRGB');
          const matrix = document.createElementNS(SVG_NS, 'feColorMatrix');
          matrix.setAttribute('type', 'matrix');
          filter.appendChild(matrix);
          this.defs.appendChild(filter);
          a.filter = filter;
          a.matrix = matrix;
        }
        // Flat recolour: every pixel takes the tint, the mark's alpha is kept.
        const v = (c: number) => (c / 255).toFixed(3);
        a.matrix!.setAttribute('values', `0 0 0 0 ${v(r)} 0 0 0 0 ${v(g)} 0 0 0 0 ${v(b)} 0 0 0 1 0`);
        parts.push(`url(#${a.filterId})`);
      } else if (a.filter) {
        a.filter.remove();
        a.filter = null;
        a.matrix = null;
      }
    }
    if (def.glow > 0.01) {
      const alpha = (0.35 + 0.6 * def.glow).toFixed(2);
      const radius = (0.012 + 0.05 * def.glow) * def.scale * a.oversample;
      parts.push(`drop-shadow(0 0 calc(var(--sting-u) * ${radius.toFixed(4)}) rgb(${r} ${g} ${b} / ${alpha}))`);
    }
    a.slot.style.filter = parts.length > 0 ? parts.join(' ') : 'none';
  }

  private kill(a: Active): void {
    if (a.killedAt === null) a.killedAt = a.clock.value;
  }

  private dispose(a: Active): void {
    for (const anim of a.anims) anim.cancel();
    a.anims.length = 0;
    a.filter?.remove();
    a.slot.remove();
  }
}
