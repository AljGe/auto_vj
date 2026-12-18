/** Toybox: kaleidoscopic additive ribbon painter, show-themed brushes, elastic material orbs, vortex & fireworks. */

import {
  createAspectSpace,
  drawGlowDot,
  drawHaloText,
  drawMaterialOrb,
  drawScrimPill,
  drawTaperedRibbon,
  gameTheme,
} from './types';
import type {
  AspectSpace,
  MiniGame,
  MiniGameContext,
  MiniGameSummary,
  ShowTheme,
  TaperedPoint,
} from './types';

type BrushId = 'ribbon' | 'petals' | 'spiro' | 'stardust';

interface BrushSpec {
  readonly id: BrushId;
  readonly label: string;
}

interface RibbonPoint {
  x: number;
  y: number;
  age: number;
  size: number;
  breakBefore?: boolean;
}

interface PetalParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  size: number;
  age: number;
  maxAge: number;
  color: string;
}

interface StardustParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  maxAge: number;
  phase: number;
  freq: number;
  color: string;
}

interface BouncyOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  squashX: number;
  squashY: number;
}

interface FireworkSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  size: number;
  swirl: number;
  splitAt?: number;
}

interface Shockwave {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  color: string;
}

interface DihedralTransform {
  cos: number;
  sin: number;
  mirror: boolean;
}

const SYMMETRIES = [1, 2, 4, 6, 8] as const;
const BRUSHES: readonly BrushSpec[] = [
  { id: 'ribbon', label: 'RIBBON' },
  { id: 'petals', label: 'PETALS' },
  { id: 'spiro', label: 'SPIRO' },
  { id: 'stardust', label: 'STARDUST' },
];

const MAX_RIBBON = 180;
const RIBBON_LIFE = 5.0;
const MAX_PETALS = 150;
const MAX_STARDUST = 170;
const MAX_ORBS = 40;
const MAX_SPARKS = 260;
const CONSTELLATION_RADIUS = 0.22;
const VORTEX_RIBBON_RADIUS = 0.55;
const CURSOR_SPEED = 0.72;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function buildDihedralTransforms(sym: number): DihedralTransform[] {
  if (sym === 1) return [{ cos: 1, sin: 0, mirror: false }];
  if (sym === 2) {
    return [
      { cos: 1, sin: 0, mirror: false },
      { cos: 1, sin: 0, mirror: true },
    ];
  }
  const folds = Math.max(2, Math.floor(sym / 2));
  const out: DihedralTransform[] = [];
  for (let i = 0; i < folds; i++) {
    const ang = (i / folds) * Math.PI * 2;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    out.push({ cos, sin, mirror: false });
    out.push({ cos, sin, mirror: true });
  }
  return out;
}

function transformPoint(
  px: number,
  py: number,
  cx: number,
  cy: number,
  t: DihedralTransform,
): { x: number; y: number } {
  const dx = t.mirror ? -(px - cx) : px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * t.cos - dy * t.sin,
    y: cy + dx * t.sin + dy * t.cos,
  };
}

export class ToyboxGame implements MiniGame {
  readonly id = 'toybox' as const;
  readonly name = 'Toybox';
  readonly hint =
    'Sticks: Paint · D-Pad: Brush · A/B: Orbs · R2: Fireworks · L2: Vortex · X: Symmetry · Y: Clear';

  private centered = false;
  private curX = 0.89;
  private curY = 0.5;
  private altX = 0.89;
  private altY = 0.5;
  private p2X = 0.89;
  private p2Y = 0.5;
  private rightMoved = false;
  private p2Active = false;

  private symmetryIdx = 2;
  private brushIdx = 0;

  private ribbonA: RibbonPoint[] = [];
  private ribbonB: RibbonPoint[] = [];
  private ribbonP2: RibbonPoint[] = [];
  private spiroA: RibbonPoint[] = [];
  private spiroB: RibbonPoint[] = [];
  private spiroP2: RibbonPoint[] = [];

  private idleA = 0;
  private idleB = 0;
  private idleP2 = 0;
  private spiroPhase = 0;

  private petals: PetalParticle[] = [];
  private stardust: StardustParticle[] = [];
  private orbs: BouncyOrb[] = [];
  private sparks: FireworkSpark[] = [];
  private shockwaves: Shockwave[] = [];

  private fireworkCd = 0;
  private fireworkCdP2 = 0;
  private fireworkStage = 0;
  private clearWave = 0;
  private lastKick = 0;
  private vortexStrength = 0;
  private vortexAngle = 0;
  private bloomSurge = 0;
  private fxActive = false;

  reset(): void {
    this.centered = false;
    this.curX = 0.89;
    this.curY = 0.5;
    this.altX = 0.89;
    this.altY = 0.5;
    this.p2X = 0.89;
    this.p2Y = 0.5;
    this.rightMoved = false;
    this.p2Active = false;

    this.ribbonA = [];
    this.ribbonB = [];
    this.ribbonP2 = [];
    this.spiroA = [];
    this.spiroB = [];
    this.spiroP2 = [];

    this.idleA = 0;
    this.idleB = 0;
    this.idleP2 = 0;
    this.spiroPhase = 0;

    this.petals = [];
    this.stardust = [];
    this.orbs = [];
    this.sparks = [];
    this.shockwaves = [];

    this.fireworkCd = 0;
    this.fireworkCdP2 = 0;
    this.fireworkStage = 0;
    this.clearWave = 0;
    this.lastKick = 0;
    this.vortexStrength = 0;
    this.vortexAngle = 0;
    this.bloomSurge = 0;
    this.fxActive = false;
  }

  private ensureCentered(space: AspectSpace): void {
    const cx = space.aspect * 0.5;
    if (!this.centered) {
      this.curX = cx;
      this.curY = 0.5;
      this.altX = cx;
      this.altY = 0.5;
      this.p2X = cx;
      this.p2Y = 0.5;
      this.centered = true;
      return;
    }
    const maxX = Math.max(0.1, space.aspect - 0.04);
    this.curX = clamp(this.curX, 0.04, maxX);
    this.altX = clamp(this.altX, 0.04, maxX);
    this.p2X = clamp(this.p2X, 0.04, maxX);
  }

  private spawnOrb(x: number, y: number, color: string): void {
    const a = Math.random() * Math.PI * 2;
    const spd = 0.16 + Math.random() * 0.22;
    this.orbs.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 0.18,
      r: 0.017 + Math.random() * 0.013,
      color,
      squashX: 1.24,
      squashY: 0.78,
    });
    if (this.orbs.length > MAX_ORBS) this.orbs.shift();
  }

  private pushRibbonPoint(
    list: RibbonPoint[],
    x: number,
    y: number,
    size: number,
    breakBefore: boolean,
  ): void {
    list.push({ x, y, age: 0, size, breakBefore });
    if (list.length > MAX_RIBBON) list.shift();
  }

  private emitBrush(
    x: number,
    y: number,
    dx: number,
    dy: number,
    color: string,
    accent: string,
    ribbonList: RibbonPoint[],
    spiroList: RibbonPoint[],
    idleTime: number,
    ctx: MiniGameContext,
    phaseOffset: number,
  ): void {
    const { frame } = ctx;
    const brush = BRUSHES[this.brushIdx].id;
    const breakBefore = idleTime > 0.24;

    if (brush === 'ribbon') {
      const spd = Math.hypot(dx, dy) / Math.max(0.004, ctx.dt);
      const size = 9 + frame.kickPulse * 11 + Math.min(8, spd * 5);
      this.pushRibbonPoint(ribbonList, x, y, size, breakBefore);
      return;
    }

    if (brush === 'spiro') {
      const r = 0.028 + frame.energy * 0.022 + frame.kickPulse * 0.018;
      const theta = this.spiroPhase + phaseOffset + frame.beatPhase * Math.PI * 2;
      const sx = x + Math.cos(theta) * r + Math.cos(theta * 3) * r * 0.42;
      const sy = y + Math.sin(theta) * r + Math.sin(theta * 3) * r * 0.42;
      this.pushRibbonPoint(spiroList, sx, sy, 7 + frame.kickPulse * 8, breakBefore);
      return;
    }

    if (brush === 'petals') {
      const airBoost = 0.08 + frame.air * 0.24 + frame.mid * 0.16;
      const count = frame.kickPulse > 0.4 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = airBoost * (0.4 + Math.random() * 0.9);
        this.petals.push({
          x,
          y,
          vx: Math.cos(ang) * spd + dx * 2.2,
          vy: Math.sin(ang) * spd + dy * 2.2,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 4.5,
          size: 0.01 + Math.random() * 0.013 + frame.mid * 0.007,
          age: 0,
          maxAge: 1.6 + Math.random() * 1.4,
          color: i % 2 === 0 ? color : accent,
        });
      }
      if (this.petals.length > MAX_PETALS) {
        this.petals.splice(0, this.petals.length - MAX_PETALS);
      }
      return;
    }

    // Stardust brush
    const count = 2;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.02 + Math.random() * (0.09 + frame.air * 0.16);
      this.stardust.push({
        x: x + (Math.random() - 0.5) * 0.02,
        y: y + (Math.random() - 0.5) * 0.02,
        vx: Math.cos(ang) * spd + dx * 1.2,
        vy: Math.sin(ang) * spd + dy * 1.2,
        size: 0.007 + Math.random() * 0.011,
        age: 0,
        maxAge: 1.8 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
        freq: 6 + Math.random() * 9,
        color: Math.random() < 0.3 ? '#ffffff' : i === 0 ? color : accent,
      });
    }
    if (this.stardust.length > MAX_STARDUST) {
      this.stardust.splice(0, this.stardust.length - MAX_STARDUST);
    }
  }

  private launchFirework(x: number, y: number, colors: readonly string[]): void {
    const stage = this.fireworkStage % 3;
    this.fireworkStage += 1;

    if (stage === 0) {
      // Chrysanthemum burst
      const count = 28;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
        const spd = 0.22 + Math.random() * 0.38;
        const maxLife = 0.85 + Math.random() * 0.45;
        this.sparks.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          color: colors[i % colors.length],
          life: maxLife,
          maxLife,
          size: 0.015,
          swirl: 0,
        });
      }
    } else if (stage === 1) {
      // Double-ring starburst with secondary crackle split
      const outerCount = 20;
      for (let i = 0; i < outerCount; i++) {
        const a = (i / outerCount) * Math.PI * 2;
        const spd = 0.42 + Math.random() * 0.08;
        const maxLife = 0.95;
        this.sparks.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          color: colors[i % 2],
          life: maxLife,
          maxLife,
          size: 0.016,
          swirl: 0,
          splitAt: i % 2 === 0 ? 0.48 : undefined,
        });
      }
      const innerCount = 12;
      for (let i = 0; i < innerCount; i++) {
        const a = (i / innerCount) * Math.PI * 2 + 0.15;
        const spd = 0.2;
        const maxLife = 0.72;
        this.sparks.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          color: colors[3],
          life: maxLife,
          maxLife,
          size: 0.014,
          swirl: 0,
        });
      }
    } else {
      // Spiral Catherine wheel
      const arms = 6;
      const perArm = 5;
      for (let arm = 0; arm < arms; arm++) {
        const baseA = (arm / arms) * Math.PI * 2 + this.fireworkStage * 0.4;
        for (let j = 0; j < perArm; j++) {
          const a = baseA + j * 0.16;
          const spd = 0.14 + j * 0.08;
          const maxLife = 0.9 + j * 0.08;
          this.sparks.push({
            x,
            y,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            color: colors[(arm + j) % colors.length],
            life: maxLife,
            maxLife,
            size: 0.015,
            swirl: 1.9,
          });
        }
      }
    }

    if (this.sparks.length > MAX_SPARKS) {
      this.sparks.splice(0, this.sparks.length - MAX_SPARKS);
    }
  }

  private pullRibbonsInVortex(list: RibbonPoint[], dt: number): void {
    const pull = this.vortexStrength * 1.15;
    for (const pt of list) {
      const dx = this.curX - pt.x;
      const dy = this.curY - pt.y;
      const d = Math.hypot(dx, dy);
      if (d > VORTEX_RIBBON_RADIUS || d < 0.01) continue;
      const falloff = 1 - d / VORTEX_RIBBON_RADIUS;
      const invD = 1 / Math.max(0.035, d);
      const radial = pull * falloff * 0.75;
      const tangent = pull * falloff * 1.35;
      pt.x += (dx * invD * radial - dy * invD * tangent) * dt;
      pt.y += (dy * invD * radial + dx * invD * tangent) * dt;
    }
  }

  private flingRibbonsOutward(list: RibbonPoint[]): void {
    for (const pt of list) {
      const dx = pt.x - this.curX;
      const dy = pt.y - this.curY;
      const d = Math.hypot(dx, dy);
      if (d > VORTEX_RIBBON_RADIUS || d < 0.005) continue;
      const push = (1 - d / VORTEX_RIBBON_RADIUS) * 0.14;
      pt.x += (dx / d) * push;
      pt.y += (dy / d) * push;
    }
  }

  private updateOrbs(dt: number, space: AspectSpace, frame: MiniGameContext['frame'], kickRising: boolean): void {
    const maxX = space.aspect;
    for (const o of this.orbs) {
      if (this.vortexStrength > 0.08) {
        const dx = this.curX - o.x;
        const dy = this.curY - o.y;
        const d = Math.max(0.04, Math.hypot(dx, dy));
        const pull = this.vortexStrength * 1.45;
        o.vx += ((dx / d) * pull - (dy / d) * pull * 1.05) * dt;
        o.vy += ((dy / d) * pull + (dx / d) * pull * 1.05) * dt;
      } else {
        o.vy += 0.38 * dt;
        if (kickRising) {
          o.vy -= 0.36 * (0.6 + frame.energy * 0.7);
          o.vx += (Math.random() - 0.5) * 0.2;
          o.squashX = 0.84;
          o.squashY = 1.22;
        }
      }

      const drag = Math.pow(0.992, dt * 60);
      o.vx *= drag;
      o.vy *= drag;
      o.x += o.vx * dt;
      o.y += o.vy * dt;

      if (o.x < o.r) {
        o.x = o.r;
        o.vx = Math.abs(o.vx) * 0.88;
        o.squashX = 0.72;
        o.squashY = 1.28;
      } else if (o.x > maxX - o.r) {
        o.x = maxX - o.r;
        o.vx = -Math.abs(o.vx) * 0.88;
        o.squashX = 0.72;
        o.squashY = 1.28;
      }
      if (o.y < o.r) {
        o.y = o.r;
        o.vy = Math.abs(o.vy) * 0.88;
        o.squashX = 1.26;
        o.squashY = 0.74;
      } else if (o.y > 1 - o.r) {
        o.y = 1 - o.r;
        o.vy = -Math.abs(o.vy) * 0.86;
        o.squashX = 1.28;
        o.squashY = 0.72;
      }

      const spring = Math.min(1, dt * 14);
      o.squashX += (1 - o.squashX) * spring;
      o.squashY += (1 - o.squashY) * spring;
    }

    // Orb-to-orb elastic collisions
    const count = this.orbs.length;
    for (let i = 0; i < count; i++) {
      const a = this.orbs[i];
      for (let j = i + 1; j < count; j++) {
        const b = this.orbs[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.r + b.r;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist) continue;

        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-5 ? dx / dist : 1;
        const ny = dist > 1e-5 ? dy / dist : 0;
        const overlap = 0.5 * (minDist - dist);

        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          const ma = a.r * a.r;
          const mb = b.r * b.r;
          const restitution = 0.92;
          const jImp = (-(1 + restitution) * vn) / (1 / ma + 1 / mb);
          a.vx -= (jImp / ma) * nx;
          a.vy -= (jImp / ma) * ny;
          b.vx += (jImp / mb) * nx;
          b.vy += (jImp / mb) * ny;

          const impSquash = Math.min(0.2, Math.abs(vn) * 0.35);
          a.squashX = 1 - impSquash;
          a.squashY = 1 + impSquash;
          b.squashX = 1 - impSquash;
          b.squashY = 1 + impSquash;
        }
      }
    }
  }

  update(ctx: MiniGameContext): void {
    const { dt, pads, frame } = ctx;
    const space = createAspectSpace(ctx.width, ctx.height);
    this.ensureCentered(space);

    const theme = gameTheme(frame);
    const { colors } = theme;
    const paletteList = [colors.primary, colors.secondary, colors.accent, colors.warm];

    this.fireworkCd = Math.max(0, this.fireworkCd - dt);
    this.fireworkCdP2 = Math.max(0, this.fireworkCdP2 - dt);
    this.clearWave = Math.max(0, this.clearWave - dt * 1.6);
    this.bloomSurge = Math.max(0, this.bloomSurge - dt * 2.4);
    this.spiroPhase += dt * (8.5 + frame.energy * 6.5);

    const kickRising = frame.kick > 0.55 && this.lastKick <= 0.55;
    this.lastKick = frame.kick;

    const maxX = Math.max(0.1, space.aspect - 0.03);
    const pad = pads[0];
    if (pad) {
      if (pad.pressed.right || pad.pressed.down) {
        this.brushIdx = (this.brushIdx + 1) % BRUSHES.length;
        ctx.callbacks.onToast?.(`BRUSH: ${BRUSHES[this.brushIdx].label}`);
        ctx.callbacks.onRumble(0.08, 0.2, 25);
      } else if (pad.pressed.left || pad.pressed.up) {
        this.brushIdx = (this.brushIdx + BRUSHES.length - 1) % BRUSHES.length;
        ctx.callbacks.onToast?.(`BRUSH: ${BRUSHES[this.brushIdx].label}`);
        ctx.callbacks.onRumble(0.08, 0.2, 25);
      }

      if (pad.lx !== 0 || pad.ly !== 0) {
        const prevX = this.curX;
        const prevY = this.curY;
        this.curX = clamp(this.curX + pad.lx * CURSOR_SPEED * dt, 0.03, maxX);
        this.curY = clamp(this.curY + pad.ly * CURSOR_SPEED * dt, 0.04, 0.96);
        this.emitBrush(
          this.curX,
          this.curY,
          this.curX - prevX,
          this.curY - prevY,
          colors.primary,
          colors.accent,
          this.ribbonA,
          this.spiroA,
          this.idleA,
          ctx,
          0,
        );
        this.idleA = 0;
      } else {
        this.idleA += dt;
      }

      if (pad.rx !== 0 || pad.ry !== 0) {
        this.rightMoved = true;
        const prevX = this.altX;
        const prevY = this.altY;
        this.altX = clamp(this.altX + pad.rx * CURSOR_SPEED * dt, 0.03, maxX);
        this.altY = clamp(this.altY + pad.ry * CURSOR_SPEED * dt, 0.04, 0.96);
        this.emitBrush(
          this.altX,
          this.altY,
          this.altX - prevX,
          this.altY - prevY,
          colors.secondary,
          colors.warm,
          this.ribbonB,
          this.spiroB,
          this.idleB,
          ctx,
          Math.PI * 0.5,
        );
        this.idleB = 0;
      } else {
        this.idleB += dt;
      }

      if (pad.pressed.x) {
        this.symmetryIdx = (this.symmetryIdx + 1) % SYMMETRIES.length;
        const sym = SYMMETRIES[this.symmetryIdx];
        ctx.callbacks.onToast?.(`SYMMETRY: ${sym === 2 ? '2x MIRROR' : `${sym}x`}`);
        ctx.callbacks.onRumble(0.1, 0.25, 30);
      }

      if (pad.pressed.a) {
        this.spawnOrb(this.curX, this.curY, colors.primary);
        ctx.callbacks.onRumble(0.2, 0.4, 40);
      }
      if (pad.pressed.b) {
        const bx = this.rightMoved ? this.altX : this.curX;
        const by = this.rightMoved ? this.altY : this.curY;
        this.spawnOrb(bx, by, colors.secondary);
        ctx.callbacks.onRumble(0.2, 0.4, 40);
      }

      if (pad.r2 > 0.35 && this.fireworkCd <= 0) {
        this.fireworkCd = 0.22;
        this.launchFirework(this.curX, this.curY, paletteList);
        ctx.callbacks.onBurst(0.35);
        ctx.callbacks.onRumble(0.3, 0.5, 50);
      }

      if (pad.pressed.y) {
        this.ribbonA = [];
        this.ribbonB = [];
        this.ribbonP2 = [];
        this.spiroA = [];
        this.spiroB = [];
        this.spiroP2 = [];
        this.petals = [];
        this.stardust = [];
        this.orbs = [];
        this.sparks = [];
        this.shockwaves = [];
        this.clearWave = 1;
        ctx.callbacks.onBurst(0.45);
      }

      const prevVortex = this.vortexStrength;
      this.vortexStrength = pad.l2;
      if (this.vortexStrength > 0.08) {
        this.vortexAngle += dt * (4.5 + this.vortexStrength * 7.5);
      }
      if (prevVortex > 0.35 && this.vortexStrength < 0.1) {
        for (const o of this.orbs) {
          const dx = o.x - this.curX;
          const dy = o.y - this.curY;
          const d = Math.hypot(dx, dy) || 0.05;
          o.vx += (dx / d) * 0.68;
          o.vy += (dy / d) * 0.68;
          o.squashX = 1.25;
          o.squashY = 0.78;
        }
        this.flingRibbonsOutward(this.ribbonA);
        this.flingRibbonsOutward(this.ribbonB);
        this.flingRibbonsOutward(this.ribbonP2);
        this.flingRibbonsOutward(this.spiroA);
        this.flingRibbonsOutward(this.spiroB);
        this.flingRibbonsOutward(this.spiroP2);
        this.shockwaves.push({
          x: this.curX,
          y: this.curY,
          age: 0,
          maxAge: 0.48,
          color: colors.warm,
        });
        this.bloomSurge = 0.85;
        ctx.callbacks.onBurst(0.5);
        ctx.callbacks.onRumble(0.45, 0.6, 80);
      }
    } else {
      this.vortexStrength = 0;
    }

    // Pad 2 co-painting & orb spawning
    const pad2 = pads[1];
    if (pad2) {
      if (pad2.lx !== 0 || pad2.ly !== 0) {
        this.p2Active = true;
        const prevX = this.p2X;
        const prevY = this.p2Y;
        this.p2X = clamp(this.p2X + pad2.lx * CURSOR_SPEED * dt, 0.03, maxX);
        this.p2Y = clamp(this.p2Y + pad2.ly * CURSOR_SPEED * dt, 0.04, 0.96);
        this.emitBrush(
          this.p2X,
          this.p2Y,
          this.p2X - prevX,
          this.p2Y - prevY,
          colors.accent,
          colors.warm,
          this.ribbonP2,
          this.spiroP2,
          this.idleP2,
          ctx,
          Math.PI,
        );
        this.idleP2 = 0;
      } else {
        this.idleP2 += dt;
      }
      if (pad2.pressed.a || pad2.pressed.b) {
        this.p2Active = true;
        this.spawnOrb(this.p2X, this.p2Y, colors.accent);
        ctx.callbacks.onRumble(0.2, 0.4, 40, 1);
      }
      if (pad2.r2 > 0.35 && this.fireworkCdP2 <= 0) {
        this.p2Active = true;
        this.fireworkCdP2 = 0.24;
        this.launchFirework(this.p2X, this.p2Y, paletteList);
        ctx.callbacks.onBurst(0.32);
        ctx.callbacks.onRumble(0.28, 0.45, 45, 1);
      }
    }

    // Drive WebGL live FX during vortex / release bloom surge, settling cleanly to zero.
    const vortexActive = this.vortexStrength > 0.05;
    if (vortexActive || this.bloomSurge > 0.01) {
      ctx.callbacks.onLiveFx?.({
        zoom: vortexActive ? this.vortexStrength * 0.22 : 0,
        chroma: vortexActive ? this.vortexStrength * 0.35 : 0,
        bloomBoost: this.bloomSurge,
      });
      this.fxActive = true;
    } else if (this.fxActive) {
      ctx.callbacks.onLiveFx?.({ zoom: 0, chroma: 0, bloomBoost: 0 });
      this.fxActive = false;
    }

    // Age & vortex-warp ribbons
    if (this.vortexStrength > 0.08) {
      this.pullRibbonsInVortex(this.ribbonA, dt);
      this.pullRibbonsInVortex(this.ribbonB, dt);
      this.pullRibbonsInVortex(this.ribbonP2, dt);
      this.pullRibbonsInVortex(this.spiroA, dt);
      this.pullRibbonsInVortex(this.spiroB, dt);
      this.pullRibbonsInVortex(this.spiroP2, dt);
    }

    const ageRibbon = (list: RibbonPoint[]): RibbonPoint[] => {
      for (const pt of list) pt.age += dt;
      return list.filter((pt) => pt.age < RIBBON_LIFE);
    };
    this.ribbonA = ageRibbon(this.ribbonA);
    this.ribbonB = ageRibbon(this.ribbonB);
    this.ribbonP2 = ageRibbon(this.ribbonP2);
    this.spiroA = ageRibbon(this.spiroA);
    this.spiroB = ageRibbon(this.spiroB);
    this.spiroP2 = ageRibbon(this.spiroP2);

    // Update petals
    for (const p of this.petals) {
      if (this.vortexStrength > 0.08) {
        const dx = this.curX - p.x;
        const dy = this.curY - p.y;
        const d = Math.max(0.04, Math.hypot(dx, dy));
        p.vx += ((dx / d) * 1.1 - (dy / d) * 1.0) * this.vortexStrength * dt;
        p.vy += ((dy / d) * 1.1 + (dx / d) * 1.0) * this.vortexStrength * dt;
      } else {
        p.vx *= Math.pow(0.96, dt * 60);
        p.vy = p.vy * Math.pow(0.96, dt * 60) + 0.025 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      p.age += dt;
    }
    this.petals = this.petals.filter((p) => p.age < p.maxAge);

    // Update stardust
    for (const s of this.stardust) {
      if (this.vortexStrength > 0.08) {
        const dx = this.curX - s.x;
        const dy = this.curY - s.y;
        const d = Math.max(0.04, Math.hypot(dx, dy));
        s.vx += ((dx / d) * 1.2 - (dy / d) * 1.1) * this.vortexStrength * dt;
        s.vy += ((dy / d) * 1.2 + (dx / d) * 1.1) * this.vortexStrength * dt;
      } else {
        s.vx *= Math.pow(0.97, dt * 60);
        s.vy *= Math.pow(0.97, dt * 60);
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.age += dt;
    }
    this.stardust = this.stardust.filter((s) => s.age < s.maxAge);

    // Update physics orbs
    this.updateOrbs(dt, space, frame, kickRising);

    // Update firework sparks
    const spawnedSplits: FireworkSpark[] = [];
    for (const s of this.sparks) {
      if (this.vortexStrength > 0.1) {
        const dx = this.curX - s.x;
        const dy = this.curY - s.y;
        const d = Math.max(0.05, Math.hypot(dx, dy));
        s.vx += ((dx / d) * 1.2 - (dy / d) * 1.1) * this.vortexStrength * dt;
        s.vy += ((dy / d) * 1.2 + (dx / d) * 1.1) * this.vortexStrength * dt;
      } else {
        if (s.swirl !== 0) {
          const ang = s.swirl * dt;
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          const nvx = s.vx * cs - s.vy * sn;
          const nvy = s.vx * sn + s.vy * cs;
          s.vx = nvx;
          s.vy = nvy;
        }
        s.vy += 0.26 * dt;
      }
      s.vx *= Math.pow(0.985, dt * 60);
      s.vy *= Math.pow(0.985, dt * 60);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;

      if (s.splitAt !== undefined && s.life <= s.splitAt) {
        s.splitAt = undefined;
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + Math.random() * 0.6;
          const spd = 0.12 + Math.random() * 0.1;
          spawnedSplits.push({
            x: s.x,
            y: s.y,
            vx: s.vx * 0.4 + Math.cos(a) * spd,
            vy: s.vy * 0.4 + Math.sin(a) * spd,
            color: colors.white,
            life: 0.35,
            maxLife: 0.35,
            size: 0.011,
            swirl: 0,
          });
        }
      }
    }
    if (spawnedSplits.length > 0) {
      this.sparks.push(...spawnedSplits);
      if (this.sparks.length > MAX_SPARKS) {
        this.sparks.splice(0, this.sparks.length - MAX_SPARKS);
      }
    }
    this.sparks = this.sparks.filter((s) => s.life > 0);

    // Update shockwaves
    for (const sw of this.shockwaves) sw.age += dt;
    this.shockwaves = this.shockwaves.filter((sw) => sw.age < sw.maxAge);
  }

  private drawSymRibbon(
    rc: CanvasRenderingContext2D,
    pts: readonly RibbonPoint[],
    color: string,
    space: AspectSpace,
    transforms: readonly DihedralTransform[],
    kick: number,
  ): void {
    if (pts.length < 2) return;
    const cx = space.width * 0.5;
    const cy = space.height * 0.5;
    const maxGapPx = space.scale * 0.22;

    // Split into contiguous stroke runs so old strokes fade independently of fresh strokes.
    let segStart = 0;
    for (let i = 1; i <= pts.length; i++) {
      const isBreak = i === pts.length || Boolean(pts[i].breakBefore);
      if (!isBreak) continue;
      if (i - segStart >= 2) {
        for (const t of transforms) {
          const transformed: TaperedPoint[] = [];
          for (let j = segStart; j < i; j++) {
            const p = pts[j];
            const life = Math.max(0, 1 - p.age / RIBBON_LIFE);
            const pos = transformPoint(space.toPxX(p.x), space.toPxY(p.y), cx, cy, t);
            transformed.push({
              x: pos.x,
              y: pos.y,
              width: Math.max(0.6, p.size * life * (1 + kick * 0.35)),
              alpha: Math.pow(life, 0.72),
            });
          }
          drawTaperedRibbon(rc, transformed, color, '#ffffff', maxGapPx);
        }
      }
      segStart = i;
    }
  }

  private drawPetals(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    transforms: readonly DihedralTransform[],
  ): void {
    if (this.petals.length === 0) return;
    const cx = space.width * 0.5;
    const cy = space.height * 0.5;

    for (const p of this.petals) {
      const life = Math.max(0, 1 - p.age / p.maxAge);
      const px = space.toPxX(p.x);
      const py = space.toPxY(p.y);
      const r = space.toPxR(p.size) * (0.65 + 0.35 * life);
      const cosR = Math.cos(p.rot);
      const sinR = Math.sin(p.rot);

      for (const t of transforms) {
        const pos = transformPoint(px, py, cx, cy, t);
        const ux = (t.mirror ? -cosR : cosR) * t.cos - sinR * t.sin;
        const uy = (t.mirror ? -cosR : cosR) * t.sin + sinR * t.cos;
        const ang = Math.atan2(uy, ux);

        drawGlowDot(rc, pos.x, pos.y, r * 1.9, p.color, life * 0.42);
        rc.save();
        rc.translate(pos.x, pos.y);
        rc.rotate(ang);
        rc.globalAlpha = life * 0.72;
        rc.fillStyle = p.color;
        rc.beginPath();
        rc.ellipse(0, 0, r * 1.2, r * 0.52, 0, 0, Math.PI * 2);
        rc.fill();
        rc.restore();
      }
    }
  }

  private drawStardust(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    transforms: readonly DihedralTransform[],
    now: number,
  ): void {
    if (this.stardust.length === 0) return;
    const cx = space.width * 0.5;
    const cy = space.height * 0.5;

    for (const s of this.stardust) {
      const life = Math.max(0, 1 - s.age / s.maxAge);
      const twinkle = life * (0.45 + 0.55 * Math.sin(now * s.freq + s.phase));
      if (twinkle <= 0.04) continue;
      const px = space.toPxX(s.x);
      const py = space.toPxY(s.y);
      const r = space.toPxR(s.size);

      for (const t of transforms) {
        const pos = transformPoint(px, py, cx, cy, t);
        drawGlowDot(rc, pos.x, pos.y, r * 2.3, s.color, twinkle * 0.85);
        if (twinkle > 0.55) {
          rc.save();
          rc.strokeStyle = '#ffffff';
          rc.globalAlpha = (twinkle - 0.55) * 1.6;
          rc.lineWidth = 1.2;
          const arm = r * 1.4;
          rc.beginPath();
          rc.moveTo(pos.x - arm, pos.y);
          rc.lineTo(pos.x + arm, pos.y);
          rc.moveTo(pos.x, pos.y - arm);
          rc.lineTo(pos.x, pos.y + arm);
          rc.stroke();
          rc.restore();
        }
      }
    }
  }

  private drawConstellationWeb(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    frame: MiniGameContext['frame'],
    theme: ShowTheme,
  ): void {
    const count = this.orbs.length;
    if (count < 2) return;
    const pulse = 0.25 + frame.mid * 0.45 + frame.air * 0.45;
    rc.save();
    rc.lineWidth = 1.4 + frame.mid * 1.1;

    for (let i = 0; i < count; i++) {
      const a = this.orbs[i];
      for (let j = i + 1; j < count; j++) {
        const b = this.orbs[j];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d >= CONSTELLATION_RADIUS) continue;
        const prox = 1 - d / CONSTELLATION_RADIUS;
        const alpha = Math.min(0.85, prox * pulse);
        if (alpha <= 0.02) continue;

        const ax = space.toPxX(a.x);
        const ay = space.toPxY(a.y);
        const bx = space.toPxX(b.x);
        const by = space.toPxY(b.y);
        rc.strokeStyle = (i + j) % 2 === 0 ? theme.colors.primary : theme.colors.accent;
        rc.globalAlpha = alpha;
        rc.beginPath();
        rc.moveTo(ax, ay);
        rc.lineTo(bx, by);
        rc.stroke();
      }
    }
    rc.restore();
  }

  private drawVortex(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    theme: ShowTheme,
  ): void {
    if (this.vortexStrength <= 0.06) return;
    const cx = space.toPxX(this.curX);
    const cy = space.toPxY(this.curY);
    const maxR = space.toPxR(0.06 + 0.14 * this.vortexStrength);

    drawGlowDot(rc, cx, cy, maxR * 1.45, theme.colors.accent, 0.38 * this.vortexStrength);
    drawGlowDot(rc, cx, cy, maxR * 0.65, theme.colors.warm, 0.55 * this.vortexStrength);

    rc.save();
    for (let arm = 0; arm < 3; arm++) {
      const base = this.vortexAngle + (arm / 3) * Math.PI * 2;
      rc.strokeStyle = arm === 0 ? theme.colors.warm : arm === 1 ? theme.colors.primary : theme.colors.accent;
      rc.globalAlpha = 0.72 * this.vortexStrength;
      rc.lineWidth = 2.2;
      rc.beginPath();
      const steps = 18;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const r = maxR * (0.12 + 0.92 * u);
        const a = base + u * Math.PI * 1.45;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.stroke();
    }
    rc.restore();
  }

  private drawCursor(
    rc: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    kickPulse: number,
    tag?: string,
  ): void {
    const r = 10 + kickPulse * 4;
    drawGlowDot(rc, x, y, r * 1.4, color, 0.5);
    rc.save();
    rc.strokeStyle = color;
    rc.lineWidth = 2;
    rc.beginPath();
    rc.arc(x, y, r, 0, Math.PI * 2);
    rc.stroke();

    rc.fillStyle = '#ffffff';
    rc.beginPath();
    rc.arc(x, y, 2.2, 0, Math.PI * 2);
    rc.fill();

    if (tag) {
      drawHaloText(
        rc,
        tag,
        x,
        y - r - 10,
        color,
        '700 11px ui-monospace, monospace',
      );
    }
    rc.restore();
  }

  draw(rc: CanvasRenderingContext2D, ctx: MiniGameContext): void {
    const { width: w, height: h, frame, now } = ctx;
    const space = createAspectSpace(w, h);
    this.ensureCentered(space);

    const theme = gameTheme(frame);
    const { colors } = theme;
    const sym = SYMMETRIES[this.symmetryIdx];
    const transforms = buildDihedralTransforms(sym);

    rc.save();
    rc.globalCompositeOperation = 'lighter';

    // Kaleidoscopic ribbons & spirographs
    this.drawSymRibbon(rc, this.ribbonA, colors.primary, space, transforms, frame.kickPulse);
    this.drawSymRibbon(rc, this.ribbonB, colors.secondary, space, transforms, frame.kickPulse);
    this.drawSymRibbon(rc, this.ribbonP2, colors.accent, space, transforms, frame.kickPulse);
    this.drawSymRibbon(rc, this.spiroA, colors.primary, space, transforms, frame.kickPulse);
    this.drawSymRibbon(rc, this.spiroB, colors.secondary, space, transforms, frame.kickPulse);
    this.drawSymRibbon(rc, this.spiroP2, colors.accent, space, transforms, frame.kickPulse);

    // Kaleidoscopic petals & stardust
    this.drawPetals(rc, space, transforms);
    this.drawStardust(rc, space, transforms, now);

    // Constellation web between nearby orbs
    this.drawConstellationWeb(rc, space, frame, theme);

    // Multi-stage fireworks (fast glow sprites + crisp spark trails)
    for (const s of this.sparks) {
      const lifeRatio = clamp(s.life / s.maxLife, 0, 1);
      const sx = space.toPxX(s.x);
      const sy = space.toPxY(s.y);
      const tailX = sx - space.toPxX(s.vx) * 0.035;
      const tailY = sy - space.toPxY(s.vy) * 0.035;

      rc.save();
      rc.strokeStyle = s.color;
      rc.globalAlpha = lifeRatio * 0.78;
      rc.lineWidth = 2;
      rc.beginPath();
      rc.moveTo(tailX, tailY);
      rc.lineTo(sx, sy);
      rc.stroke();
      rc.restore();

      drawGlowDot(rc, sx, sy, space.toPxR(s.size) * (0.45 + 0.65 * lifeRatio), s.color, lifeRatio);
    }

    // Accretion vortex & shockwaves
    this.drawVortex(rc, space, theme);
    for (const sw of this.shockwaves) {
      const u = sw.age / sw.maxAge;
      const alpha = 1 - u;
      rc.save();
      rc.strokeStyle = sw.color;
      rc.globalAlpha = alpha * 0.85;
      rc.lineWidth = 3.5 * alpha + 1;
      rc.beginPath();
      rc.arc(space.toPxX(sw.x), space.toPxY(sw.y), space.toPxR(0.04 + u * 0.48), 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
    }

    if (this.clearWave > 0.01) {
      const k = 1 - this.clearWave;
      rc.save();
      rc.strokeStyle = colors.primary;
      rc.globalAlpha = this.clearWave;
      rc.lineWidth = 5;
      rc.beginPath();
      rc.arc(w * 0.5, h * 0.5, k * space.scale * 0.75, 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
    }

    // Material physics orbs
    rc.globalCompositeOperation = 'source-over';
    rc.globalAlpha = 1;
    for (const o of this.orbs) {
      const ox = space.toPxX(o.x);
      const oy = space.toPxY(o.y);
      const or = space.toPxR(o.r) * (1 + frame.kickPulse * 0.25);
      if (frame.snare > 0.18) {
        rc.save();
        rc.globalCompositeOperation = 'lighter';
        drawGlowDot(rc, ox, oy, or * (1.7 + frame.snare * 0.7), colors.white, frame.snare * 0.35);
        rc.restore();
      }
      drawMaterialOrb(rc, ox, oy, or, o.color, theme.kind, frame.kickPulse, o.squashX, o.squashY);
    }

    // Minimal cursors for Left Stick, Right Stick (once moved), and Pad 2 (when active)
    this.drawCursor(rc, space.toPxX(this.curX), space.toPxY(this.curY), colors.primary, frame.kickPulse);
    if (this.rightMoved) {
      this.drawCursor(rc, space.toPxX(this.altX), space.toPxY(this.altY), colors.secondary, frame.kickPulse);
    }
    if (this.p2Active || (ctx.pads[1]?.connected ?? false)) {
      this.drawCursor(
        rc,
        space.toPxX(this.p2X),
        space.toPxY(this.p2Y),
        colors.accent,
        frame.kickPulse,
        'P2',
      );
    }

    // Clean top HUD inside a frosted scrim pill
    const brushLabel = BRUSHES[this.brushIdx].label;
    const hudText = `TOYBOX · ${sym}x SYM · ${brushLabel} · ${this.orbs.length} ORBS`;
    const fontSize = Math.max(12, Math.round(space.scale * 0.02));
    const font = `700 ${fontSize}px ${theme.hudFont}`;
    rc.save();
    rc.font = font;
    const textW = rc.measureText(hudText).width;
    rc.restore();
    const pillCy = Math.max(32, h * 0.055);
    const pillH = Math.max(30, fontSize * 1.9);
    drawScrimPill(rc, w * 0.5, pillCy, textW + 34, pillH, theme.border, theme.scrim);
    drawHaloText(rc, hudText, w * 0.5, pillCy + 0.5, colors.white, font);

    rc.restore();
  }

  getSummary(): MiniGameSummary {
    return {
      score: this.orbs.length,
      label: `${SYMMETRIES[this.symmetryIdx]}x · ${BRUSHES[this.brushIdx].label} · ${this.orbs.length} orbs`,
    };
  }
}
