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
import type { FrameState, StingEvent } from '@autovj/visuals';
import { DRAW_DASH, MS_PER_BEAT, planSting, toWaapi } from './presets';
import { SHAPE_SELECTOR, svgElementFrom } from './sanitize';
import { StingClock, StingPicker } from './timing';
import type { StingCounts } from './timing';
import { STING_LIMITS, normalizeSting } from './types';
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

interface Template {
  svg: string;
  node: SVGSVGElement | null;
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
}

let layerSerial = 0;

function hasStroke(el: Element, root: Element): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const inline = /(?:^|;)\s*stroke\s*:\s*([^;]+)/i.exec(node.getAttribute('style') ?? '');
    const value = inline ? inline[1].trim() : node.getAttribute('stroke');
    if (value) return value !== 'none';
    if (node === root) break;
  }
  return false;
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
      this.templates.set(def.id, { svg: def.svg, node: def.svg ? svgElementFrom(def.svg) : null });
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
    const def = this.picker.pick(this.stings, event.trigger, event.at);
    if (!def) return;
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
    for (const a of this.active) {
      const beats = a.clock.advance(f.now, f.beatTime, hasGrid);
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
      if (Math.abs(pulse - a.pulse) > 0.002) {
        a.pulse = pulse;
        a.slot.style.transform = `translate(-50%, -50%) scale(${pulse.toFixed(3)})`;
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
    this.host.style.setProperty('--sting-u', `${unit.toFixed(1)}px`);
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
    const template = this.templates.get(def.id);
    const svg = def.preset === 'countdown' ? null : (template?.node?.cloneNode(true) as SVGSVGElement | undefined) ?? null;
    if (def.preset !== 'countdown' && !svg) return;

    const shapes: SVGElement[] = [];
    if (svg && def.preset === 'draw-on') {
      for (const el of Array.from(svg.querySelectorAll<SVGElement>(SHAPE_SELECTOR))) {
        if (!el.closest('defs,clipPath,mask,symbol')) shapes.push(el);
      }
    }
    const parts = svg && def.preset === 'pop-in' ? partsOf(svg) : [];
    const plan = planSting(def.preset, def.durBeats, {
      meter: p.meter,
      shapes: shapes.length,
      barCountdown: p.trigger === 'predrop',
      parts: parts.length,
    });
    const clock = new StingClock(f.now, p.at, p.period > 0 ? p.period : f.period, f.beatTime);
    // Delivered so late that it would already be over (a stalled tab).
    if (clock.value >= plan.beats) return;

    // A drop clears the stage; a sting that fires again restarts; the oldest
    // makes room when the stage is full.
    for (const a of this.active) {
      if (a.def.id === def.id || p.trigger === 'drop') this.kill(a);
    }
    const running = this.active.filter((a) => a.killedAt === null);
    for (let i = 0; i <= running.length - STING_LIMITS.active; i++) this.kill(running[i]);

    const slot = document.createElement('div');
    slot.className = 'sting';
    slot.dataset.sting = def.id;
    slot.style.cssText =
      'position:absolute;pointer-events:none;will-change:transform,opacity;' +
      'transform:translate(-50%, -50%) scale(1);opacity:0;line-height:1;';
    const root = document.createElement('div');
    root.style.cssText = 'position:absolute;inset:0;will-change:transform,opacity;transform-origin:50% 50%;';
    slot.appendChild(root);

    const numerals: HTMLElement[] = [];
    if (svg) {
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
          'will-change:transform,opacity;color:#fff;font:800 0.8em/1 system-ui,-apple-system,"Segoe UI",sans-serif;' +
          'font-variant-numeric:tabular-nums;';
        root.appendChild(numeral);
        numerals.push(numeral);
      }
    }

    if (shapes.length > 0 && plan.tracks.some((t) => t.target === 'shape')) {
      const box = svg!.viewBox.baseVal;
      const width = Math.max(box?.width ?? 100, box?.height ?? 100) / 120;
      for (const shape of shapes) {
        if (!hasStroke(shape, svg!)) {
          shape.style.stroke = 'currentColor';
          shape.style.strokeWidth = String(width);
        }
        // pathLength="1" normalises every shape's own length, so one dash
        // pattern traces each of them fully whatever its geometry.
        shape.setAttribute('pathLength', '1');
        shape.style.strokeDasharray = DRAW_DASH;
      }
    }

    const a: Active = {
      def,
      trigger: p.trigger,
      slot,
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
    };
    this.restyle(a, def);
    this.host.appendChild(slot);

    const timing: KeyframeAnimationOptions = { duration: plan.beats * MS_PER_BEAT, fill: 'both', easing: 'linear' };
    for (const track of plan.tracks) {
      const target: Element | undefined =
        track.target === 'root'
          ? root
          : track.target === 'shape'
            ? shapes[track.index ?? 0]
            : track.target === 'part'
              ? parts[track.index ?? 0]
              : numerals[track.index ?? 0];
      if (!target) continue;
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
    const s = a.slot.style;
    s.left = `${(def.x * 100).toFixed(2)}%`;
    s.top = `${(def.y * 100).toFixed(2)}%`;
    const size = `calc(var(--sting-u) * ${def.scale.toFixed(3)})`;
    s.width = size;
    s.height = size;
    s.fontSize = size;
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
    if (def.glow > 0.01) {
      const alpha = (0.35 + 0.6 * def.glow).toFixed(2);
      const radius = (0.012 + 0.05 * def.glow) * def.scale;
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
