/** Extinction Intercept: aspect-isotropic twin-stick arcade shooter fused with the live VJ show. */

import {
  createAspectSpace,
  drawGlowDot,
  drawHaloText,
  drawMaterialOrb,
  drawScrimPill,
  drawTaperedRibbon,
  gameTheme,
} from './types';
import type { AspectSpace, MiniGame, MiniGameContext, MiniGameSummary, ShowTheme, TaperedPoint } from './types';

type EnemyKind = 'drifter' | 'chaser' | 'splitter' | 'mini' | 'boss';

interface TrailSample {
  x: number;
  y: number;
  width: number;
  age: number;
}

interface DashGhost {
  x: number;
  y: number;
  ang: number;
  age: number;
}

interface Ship {
  index: 0 | 1;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aimX: number;
  aimY: number;
  fireCd: number;
  harmonicTapCd: number;
  lastHarmonicBeat: number;
  wasFiring: boolean;
  dashCd: number;
  dashTimer: number;
  dashVx: number;
  dashVy: number;
  invuln: number;
  shields: number;
  shieldRegen: number;
  thrustMag: number;
  trail: TrailSample[];
  ghosts: DashGhost[];
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  r: number;
  harmonic: boolean;
  pierceLeft: number;
  owner: 0 | 1;
  hitIds: Set<number>;
}

interface Enemy {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hp: number;
  maxHp: number;
  rot: number;
  rotSpd: number;
  kind: EnemyKind;
  hitFlash: number;
  facets: number[];
}

interface Shard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  size: number;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
  color: string;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
}

const MAX_ENEMIES = 20;
const SHOCKWAVE_BEATS = 8;
const DASH_COOLDOWN = 1.2;
const SHIP_RADIUS = 0.022;
const SHIP_MARGIN = 0.04;

function makeShip(index: 0 | 1, active: boolean): Ship {
  return {
    index,
    active,
    x: 0.85,
    y: 0.5,
    vx: 0,
    vy: 0,
    aimX: 1,
    aimY: 0,
    fireCd: 0,
    harmonicTapCd: 0,
    lastHarmonicBeat: -1,
    wasFiring: false,
    dashCd: 0,
    dashTimer: 0,
    dashVx: 0,
    dashVy: 0,
    invuln: 0.5,
    shields: 3,
    shieldRegen: 0,
    thrustMag: 0,
    trail: [],
    ghosts: [],
  };
}

function makeFacets(count: number): number[] {
  return Array.from({ length: count }, () => 0.78 + Math.random() * 0.36);
}

export class BlasterGame implements MiniGame {
  readonly id = 'blaster' as const;
  readonly name = 'Extinction Intercept';
  readonly hint = 'L-Stick: Fly · R-Stick/A/R2: Fire · B/R1: Phase Dash · L2/L1: Shockwave';

  private ships: [Ship, Ship] = [makeShip(0, true), makeShip(1, false)];
  private needsLayout = true;
  private spawnCd = 0.7;
  private bombCharge = SHOCKWAVE_BEATS;
  private lastBeatTime = 0;
  private score = 0;
  private streak = 0;
  private kills = 0;
  private wave = 1;
  private nextBossKills = 18;
  private dropBossCd = 0;
  private nextEnemyId = 1;
  private screenShake = 0;
  private fxChroma = 0;
  private fxKaleido = 0;
  private bullets: Bullet[] = [];
  private enemies: Enemy[] = [];
  private shards: Shard[] = [];
  private waves: Shockwave[] = [];
  private popups: Popup[] = [];

  reset(): void {
    this.ships = [makeShip(0, true), makeShip(1, false)];
    this.needsLayout = true;
    this.spawnCd = 0.65;
    this.bombCharge = SHOCKWAVE_BEATS;
    this.lastBeatTime = 0;
    this.score = 0;
    this.streak = 0;
    this.kills = 0;
    this.wave = 1;
    this.nextBossKills = 18;
    this.dropBossCd = 0;
    this.nextEnemyId = 1;
    this.screenShake = 0;
    this.fxChroma = 0;
    this.fxKaleido = 0;
    this.bullets = [];
    this.enemies = [];
    this.shards = [];
    this.waves = [];
    this.popups = [];
  }

  private ensureLayout(space: AspectSpace): void {
    if (this.needsLayout) {
      this.ships[0].x = space.aspect * 0.5;
      this.ships[0].y = 0.5;
      this.ships[1].x = Math.min(space.aspect - SHIP_MARGIN, space.aspect * 0.5 + 0.14);
      this.ships[1].y = 0.5;
      this.needsLayout = false;
    }
    for (const s of this.ships) {
      s.x = Math.max(SHIP_MARGIN, Math.min(space.aspect - SHIP_MARGIN, s.x));
      s.y = Math.max(SHIP_MARGIN, Math.min(1 - SHIP_MARGIN, s.y));
    }
  }

  private nearestShip(x: number, y: number): Ship {
    const s0 = this.ships[0];
    const s1 = this.ships[1];
    if (!s1.active) return s0;
    const d0 = Math.hypot(s0.x - x, s0.y - y);
    const d1 = Math.hypot(s1.x - x, s1.y - y);
    return d1 < d0 ? s1 : s0;
  }

  private spawnEnemy(space: AspectSpace, energy: number, forcedKind?: EnemyKind): void {
    const edge = Math.floor(Math.random() * 4);
    let x = space.aspect * 0.5;
    let y = 0.5;
    if (edge === 0) {
      x = Math.random() * space.aspect;
      y = -0.05;
    } else if (edge === 1) {
      x = space.aspect + 0.05;
      y = Math.random();
    } else if (edge === 2) {
      x = Math.random() * space.aspect;
      y = 1.05;
    } else {
      x = -0.05;
      y = Math.random();
    }
    const target = this.nearestShip(x, y);
    const dx = target.x - x;
    const dy = target.y - y;
    const d = Math.hypot(dx, dy) || 1;
    let kind: EnemyKind;
    if (forcedKind) {
      kind = forcedKind;
    } else {
      const roll = Math.random();
      kind = roll < 0.22 ? 'splitter' : roll < 0.65 ? 'chaser' : 'drifter';
    }
    const waveScale = 1 + Math.min(0.45, (this.wave - 1) * 0.05);
    const spd =
      (kind === 'boss' ? 0.11 : kind === 'splitter' ? 0.14 : kind === 'chaser' ? 0.23 : 0.18) *
      (0.85 + energy * 0.42) *
      waveScale;
    const hp = kind === 'boss' ? 6 : kind === 'splitter' ? 2 : 1;
    const r = kind === 'boss' ? 0.052 : kind === 'splitter' ? 0.029 : kind === 'chaser' ? 0.022 : 0.024;
    this.enemies.push({
      id: this.nextEnemyId++,
      x,
      y,
      vx: (dx / d) * spd,
      vy: (dy / d) * spd,
      r,
      hp,
      maxHp: hp,
      rot: Math.random() * Math.PI * 2,
      rotSpd: kind === 'boss' ? -1.1 : kind === 'splitter' ? 1.8 : 2.4,
      kind,
      hitFlash: 0,
      facets: makeFacets(kind === 'drifter' ? 5 : 4),
    });
  }

  private explode(x: number, y: number, color: string, count: number, ringSpd = 0): void {
    for (let i = 0; i < count; i++) {
      const a = ringSpd > 0 ? (i / count) * Math.PI * 2 + Math.random() * 0.12 : Math.random() * Math.PI * 2;
      const spd = ringSpd > 0 ? ringSpd * (0.75 + Math.random() * 0.45) : 0.14 + Math.random() * 0.48;
      this.shards.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        life: 0.75 + Math.random() * 0.35,
        size: ringSpd > 0 ? 5.5 : 4,
      });
    }
    if (this.shards.length > 220) this.shards.splice(0, this.shards.length - 220);
  }

  private killEnemy(ctx: MiniGameContext, e: Enemy, onBeat: boolean, theme: ShowTheme): void {
    this.kills++;
    this.streak++;
    const nextWave = 1 + Math.floor(this.kills / 12);
    if (nextWave > this.wave) {
      this.wave = nextWave;
      this.popups.push({ x: e.x, y: Math.max(0.12, e.y - 0.05), text: `WAVE ${this.wave}`, color: theme.colors.accent, age: 0 });
    }

    const basePts = e.kind === 'boss' ? 800 : e.kind === 'splitter' ? 250 : e.kind === 'mini' ? 120 : 100;
    const pts = basePts * (onBeat ? 2 : 1);
    this.score += pts;

    if (e.kind === 'splitter') {
      const baseAng = Math.atan2(e.vy, e.vx);
      for (const sign of [-1, 1]) {
        const ang = baseAng + sign * 1.05;
        const spd = 0.28;
        this.enemies.push({
          id: this.nextEnemyId++,
          x: e.x + Math.cos(ang) * 0.018,
          y: e.y + Math.sin(ang) * 0.018,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 0.015,
          hp: 1,
          maxHp: 1,
          rot: Math.random() * Math.PI * 2,
          rotSpd: 4.5 * sign,
          kind: 'mini',
          hitFlash: 0,
          facets: makeFacets(4),
        });
      }
      this.explode(e.x, e.y, theme.colors.accent, 16);
    } else if (e.kind === 'boss') {
      this.explode(e.x, e.y, theme.colors.warm, 36, 0.56);
      this.explode(e.x, e.y, theme.colors.secondary, 18);
      this.waves.push({ x: e.x, y: e.y, r: 0.04, maxR: 0.36, alpha: 1, color: theme.colors.warm });
      this.screenShake = Math.max(this.screenShake, 0.022);
      this.fxKaleido = Math.max(this.fxKaleido, 0.65);
      this.fxChroma = Math.max(this.fxChroma, 0.45);
      ctx.callbacks.onFlash(0.75);
      ctx.callbacks.onSting('combo');
      ctx.callbacks.onBurst(0.85);
      ctx.callbacks.onRumble(0.9, 0.75, 180);
      ctx.callbacks.onToast?.('DROP CORE SHATTERED!', 1.6);
      this.popups.push({ x: e.x, y: e.y, text: `CORE SHATTER +${pts}`, color: theme.colors.warm, age: 0 });
      return;
    } else {
      this.explode(e.x, e.y, onBeat ? theme.colors.warm : theme.colors.secondary, 12);
    }

    if (onBeat) {
      this.popups.push({ x: e.x, y: e.y, text: `ON-BEAT +${pts}`, color: theme.colors.warm, age: 0 });
    }
    ctx.callbacks.onBurst(onBeat ? 0.42 : 0.2);
    ctx.callbacks.onRumble(0.25, 0.45, 45);
    if (this.streak === 15 || (this.streak > 15 && this.streak % 20 === 0)) {
      ctx.callbacks.onFlash(0.55);
      ctx.callbacks.onSting('combo');
    }
  }

  private fireBullet(ship: Ship, harmonic: boolean): void {
    const speed = harmonic ? 1.32 : 1.18;
    const muzzle = SHIP_RADIUS + 0.008;
    this.bullets.push({
      x: ship.x + ship.aimX * muzzle,
      y: ship.y + ship.aimY * muzzle,
      vx: ship.aimX * speed,
      vy: ship.aimY * speed,
      life: harmonic ? 1.18 : 1.05,
      r: harmonic ? 0.022 : 0.012,
      harmonic,
      pierceLeft: harmonic ? 1 : 0,
      owner: ship.index,
      hitIds: new Set<number>(),
    });
  }

  private triggerShockwave(ctx: MiniGameContext, ship: Ship, theme: ShowTheme): void {
    this.bombCharge = 0;
    const maxR = 0.48;
    this.waves.push({ x: ship.x, y: ship.y, r: 0.03, maxR, alpha: 1, color: theme.colors.primary });
    this.screenShake = Math.max(this.screenShake, 0.018);
    this.fxChroma = Math.max(this.fxChroma, 0.55);
    this.fxKaleido = Math.max(this.fxKaleido, 0.35);

    let cleared = 0;
    for (const e of this.enemies) {
      const dx = e.x - ship.x;
      const dy = e.y - ship.y;
      const dist = Math.hypot(dx, dy);
      if (dist < maxR) {
        if (e.kind === 'boss') {
          const nx = dist > 0.001 ? dx / dist : 1;
          const ny = dist > 0.001 ? dy / dist : 0;
          e.x += nx * 0.2;
          e.y += ny * 0.2;
          e.hp -= 2;
          e.hitFlash = 0.16;
          this.explode(e.x, e.y, theme.colors.warm, 10);
          if (e.hp <= 0) {
            cleared++;
            this.killEnemy(ctx, e, true, theme);
          }
        } else {
          e.hp = 0;
          cleared++;
          this.kills++;
          this.explode(e.x, e.y, theme.colors.primary, 13);
        }
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0);
    this.score += cleared * 150;
    ctx.callbacks.onFlash(0.6);
    ctx.callbacks.onBurst(0.9);
    ctx.callbacks.onRumble(0.85, 0.85, 160, ship.index);
  }

  private updateShip(ctx: MiniGameContext, ship: Ship, pad: MiniGameContext['pads'][number] | undefined, space: AspectSpace, theme: ShowTheme): void {
    const { dt, frame } = ctx;
    if (ship.shields < 3) {
      ship.shieldRegen += dt;
      if (ship.shieldRegen >= 9) {
        ship.shields++;
        ship.shieldRegen = 0;
      }
    }
    ship.invuln = Math.max(0, ship.invuln - dt);
    ship.fireCd = Math.max(0, ship.fireCd - dt);
    ship.harmonicTapCd = Math.max(0, ship.harmonicTapCd - dt);
    ship.dashCd = Math.max(0, ship.dashCd - dt);
    ship.dashTimer = Math.max(0, ship.dashTimer - dt);

    const onBeatWindow = frame.beatPhase < 0.2 || frame.beatPhase > 0.8;
    const curBeat = Math.floor(frame.beatTime);

    if (pad) {
      const mx = pad.lx;
      const my = pad.ly;
      const lMag = Math.hypot(mx, my);
      const rMag = Math.hypot(pad.rx, pad.ry);
      ship.thrustMag = Math.min(1, lMag);

      if (rMag > 0.2) {
        ship.aimX = pad.rx / rMag;
        ship.aimY = pad.ry / rMag;
      } else if (lMag > 0.25) {
        ship.aimX = mx / lMag;
        ship.aimY = my / lMag;
      }

      if ((pad.pressed.b || pad.pressed.r1) && ship.dashCd <= 0) {
        const beatDash = onBeatWindow;
        const dirX = lMag > 0.15 ? mx / lMag : ship.aimX;
        const dirY = lMag > 0.15 ? my / lMag : ship.aimY;
        const dashSpd = beatDash ? 2.35 : 1.75;
        ship.dashVx = dirX * dashSpd;
        ship.dashVy = dirY * dashSpd;
        ship.dashTimer = beatDash ? 0.21 : 0.16;
        ship.dashCd = DASH_COOLDOWN;
        ship.invuln = Math.max(ship.invuln, ship.dashTimer + 0.08);
        if (beatDash) {
          this.explode(ship.x, ship.y, theme.colors.warm, 12, 0.34);
          this.popups.push({ x: ship.x, y: ship.y - 0.04, text: 'BEAT DASH!', color: theme.colors.warm, age: 0 });
          ctx.callbacks.onBurst(0.32);
          ctx.callbacks.onRumble(0.35, 0.55, 65, ship.index);
        } else {
          ctx.callbacks.onBurst(0.15);
          ctx.callbacks.onRumble(0.2, 0.35, 45, ship.index);
        }
      }

      if (ship.dashTimer > 0) {
        ship.vx = ship.dashVx;
        ship.vy = ship.dashVy;
        ship.ghosts.push({ x: ship.x, y: ship.y, ang: Math.atan2(ship.aimY, ship.aimX), age: 0 });
        if (ship.ghosts.length > 8) ship.ghosts.shift();
      } else {
        const accel = 1 - Math.exp(-13 * dt);
        ship.vx += (mx * 0.68 - ship.vx) * accel;
        ship.vy += (my * 0.68 - ship.vy) * accel;
      }

      const firing = rMag > 0.25 || pad.buttons.a || pad.r2 > 0.35;
      if (firing) {
        const beatAuto = curBeat !== ship.lastHarmonicBeat;
        const beatManualTap = !ship.wasFiring && onBeatWindow && ship.harmonicTapCd <= 0;
        if (beatAuto || beatManualTap) {
          this.fireBullet(ship, true);
          ship.lastHarmonicBeat = curBeat;
          ship.harmonicTapCd = 0.18;
          ship.fireCd = 0.12;
        } else if (ship.fireCd <= 0) {
          this.fireBullet(ship, false);
          ship.fireCd = 0.13;
        }
      }
      ship.wasFiring = firing;

      if ((pad.l2 > 0.5 || pad.pressed.l1) && this.bombCharge >= SHOCKWAVE_BEATS) {
        this.triggerShockwave(ctx, ship, theme);
      }
    } else {
      ship.thrustMag = 0;
      const damp = Math.exp(-8 * dt);
      ship.vx *= damp;
      ship.vy *= damp;
      ship.wasFiring = false;
    }

    ship.x = Math.max(SHIP_MARGIN, Math.min(space.aspect - SHIP_MARGIN, ship.x + ship.vx * dt));
    ship.y = Math.max(SHIP_MARGIN, Math.min(1 - SHIP_MARGIN, ship.y + ship.vy * dt));

    const speed = Math.hypot(ship.vx, ship.vy);
    const nozzleX = ship.x - ship.aimX * (SHIP_RADIUS * 0.85);
    const nozzleY = ship.y - ship.aimY * (SHIP_RADIUS * 0.85);
    if (speed > 0.04 || ship.thrustMag > 0.12 || ship.dashTimer > 0) {
      const w = (0.008 + ship.thrustMag * 0.011 + frame.kickPulse * 0.008) * (ship.dashTimer > 0 ? 1.5 : 1);
      ship.trail.push({ x: nozzleX, y: nozzleY, width: w, age: 0 });
      if (ship.trail.length > 16) ship.trail.shift();
    }
    for (const t of ship.trail) t.age += dt;
    ship.trail = ship.trail.filter((t) => t.age < 0.24);

    for (const g of ship.ghosts) g.age += dt;
    ship.ghosts = ship.ghosts.filter((g) => g.age < 0.28);
  }

  update(ctx: MiniGameContext): void {
    const { dt, pads, frame } = ctx;
    const space = createAspectSpace(ctx.width, ctx.height);
    const theme = gameTheme(frame);
    this.ensureLayout(space);

    const beatDelta = frame.beatTime > this.lastBeatTime ? Math.min(2, frame.beatTime - this.lastBeatTime) : dt * 2;
    this.lastBeatTime = frame.beatTime;
    this.bombCharge = Math.min(SHOCKWAVE_BEATS, this.bombCharge + beatDelta);

    this.dropBossCd = Math.max(0, this.dropBossCd - dt);
    this.screenShake = Math.max(0, this.screenShake - dt * 0.11);
    this.fxChroma = Math.max(0, this.fxChroma - dt * 1.15);
    this.fxKaleido = Math.max(0, this.fxKaleido - dt * 0.78);

    // Seamless 2P co-op spawn/disconnect on pads[1].
    const p2 = pads[1];
    const p2Active = Boolean(p2 && p2.connected);
    if (p2Active && !this.ships[1].active) {
      const s0 = this.ships[0];
      this.ships[1] = makeShip(1, true);
      this.ships[1].x = Math.min(space.aspect - SHIP_MARGIN, s0.x + 0.12);
      this.ships[1].y = s0.y;
      this.ships[1].invuln = 1.6;
      this.popups.push({ x: this.ships[1].x, y: this.ships[1].y - 0.05, text: 'P2 JOINED', color: theme.colors.secondary, age: 0 });
      ctx.callbacks.onToast?.('PLAYER 2 JOINED', 1.4);
    } else if (!p2Active) {
      this.ships[1].active = false;
    }

    this.updateShip(ctx, this.ships[0], pads[0], space, theme);
    if (this.ships[1].active) {
      this.updateShip(ctx, this.ships[1], p2, space, theme);
    }

    // Two-way show fusion: steer pan gently from Ship 1's offset from center.
    const panX = Math.max(-0.24, Math.min(0.24, ((this.ships[0].x / space.aspect) * 2 - 1) * 0.18));
    const panY = Math.max(-0.24, Math.min(0.24, (this.ships[0].y * 2 - 1) * 0.18));
    ctx.callbacks.onLiveFx?.({
      panX,
      panY,
      chroma: this.fxChroma,
      kaleido: this.fxKaleido,
      kaleidoSides: 6,
    });

    // Spawn Drop Core Elite on director DROP or every 18 kills.
    const bossAlive = this.enemies.some((e) => e.kind === 'boss');
    if (!bossAlive && ((frame.sinceDrop < 0.15 && this.dropBossCd <= 0) || this.kills >= this.nextBossKills)) {
      this.spawnEnemy(space, frame.energy, 'boss');
      this.dropBossCd = 4.5;
      if (this.kills >= this.nextBossKills) this.nextBossKills += 18;
      ctx.callbacks.onToast?.('DROP CORE ELITE INBOUND', 1.6);
    }

    this.spawnCd -= dt;
    if (this.spawnCd <= 0 && this.enemies.length < MAX_ENEMIES) {
      this.spawnEnemy(space, frame.energy);
      this.spawnCd = Math.max(0.42, 1.32 - frame.energy * 0.62 - Math.min(0.25, (this.wave - 1) * 0.03));
    }

    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
    }
    this.bullets = this.bullets.filter(
      (b) => b.life > 0 && b.x > -0.08 && b.x < space.aspect + 0.08 && b.y > -0.08 && b.y < 1.08,
    );

    const beatLunge = 1 + frame.kickPulse * 0.85;
    const onBeat = frame.beatPhase < 0.22 || frame.beatPhase > 0.78;
    for (const e of this.enemies) {
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.kind === 'chaser' || e.kind === 'boss') {
        const target = this.nearestShip(e.x, e.y);
        const dx = target.x - e.x;
        const dy = target.y - e.y;
        const d = Math.hypot(dx, dy) || 1;
        const maxSpd = e.kind === 'boss' ? 0.13 : 0.25;
        const steer = e.kind === 'boss' ? 1.1 : 2.1;
        e.vx += ((dx / d) * maxSpd - e.vx) * Math.min(1, dt * steer);
        e.vy += ((dy / d) * maxSpd - e.vy) * Math.min(1, dt * steer);
      }
      e.x += e.vx * beatLunge * dt;
      e.y += e.vy * beatLunge * dt;
      e.rot += e.rotSpd * dt;
    }

    // Bullet vs enemy collisions (isotropic).
    for (const b of this.bullets) {
      if (b.life <= 0) continue;
      for (const e of this.enemies) {
        if (e.hp <= 0 || b.hitIds.has(e.id)) continue;
        if (Math.hypot(b.x - e.x, b.y - e.y) <= e.r + b.r) {
          b.hitIds.add(e.id);
          e.hp--;
          if (b.pierceLeft > 0) {
            b.pierceLeft--;
          } else {
            b.life = 0;
          }
          if (e.hp <= 0) {
            this.killEnemy(ctx, e, b.harmonic || onBeat, theme);
          } else {
            e.hitFlash = 0.13;
            this.explode(b.x, b.y, b.harmonic ? theme.colors.warm : theme.colors.white, 6);
          }
          if (b.life <= 0) break;
        }
      }
    }
    this.enemies = this.enemies.filter(
      (e) => e.hp > 0 && e.x > -0.18 && e.x < space.aspect + 0.18 && e.y > -0.18 && e.y < 1.18,
    );

    // Ship vs enemy collisions (dash grants invulnerability).
    for (const ship of this.ships) {
      if (!ship.active || ship.invuln > 0 || ship.dashTimer > 0) continue;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        if (Math.hypot(e.x - ship.x, e.y - ship.y) <= e.r + SHIP_RADIUS) {
          if (e.kind === 'boss') {
            const dx = ship.x - e.x;
            const dy = ship.y - e.y;
            const d = Math.hypot(dx, dy) || 1;
            ship.vx = (dx / d) * 0.7;
            ship.vy = (dy / d) * 0.7;
          } else {
            e.hp = 0;
          }
          this.explode(ship.x, ship.y, '#fb7185', 16);
          this.screenShake = Math.max(this.screenShake, 0.014);
          this.streak = 0;
          ship.shields--;
          ship.invuln = 1.6;
          ctx.callbacks.onBurst(0.65);
          ctx.callbacks.onRumble(0.8, 0.6, 150, ship.index);
          if (ship.shields <= 0) {
            ship.shields = 3;
            this.score = Math.floor(this.score * 0.75);
            this.popups.push({ x: ship.x, y: ship.y - 0.04, text: 'SHIELD REBOOT', color: '#fb7185', age: 0 });
          }
          break;
        }
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0);

    for (const s of this.shards) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt * 2.1;
    }
    this.shards = this.shards.filter((s) => s.life > 0);

    for (const w of this.waves) {
      w.r += dt * 1.25;
      w.alpha = Math.max(0, 1 - w.r / w.maxR);
    }
    this.waves = this.waves.filter((w) => w.alpha > 0.01);

    for (const p of this.popups) p.age += dt;
    this.popups = this.popups.filter((p) => p.age < 0.75);
  }

  private drawEnemy(rc: CanvasRenderingContext2D, e: Enemy, space: AspectSpace, theme: ShowTheme, kick: number): void {
    const ex = space.toPxX(e.x);
    const ey = space.toPxY(e.y);
    const er = space.toPxR(e.r) * (1 + kick * 0.16);
    const flash = e.hitFlash > 0;
    const baseColor =
      e.kind === 'boss'
        ? theme.colors.warm
        : e.kind === 'splitter'
          ? theme.colors.accent
          : e.kind === 'mini'
            ? theme.colors.warm
            : theme.colors.secondary;
    const stroke = flash ? theme.colors.white : baseColor;

    rc.save();
    rc.translate(ex, ey);

    if (e.kind === 'chaser') {
      const ang = Math.atan2(e.vy, e.vx);
      rc.save();
      rc.rotate(ang);
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      drawGlowDot(rc, -er * 0.95, 0, er * (0.9 + kick * 0.35), baseColor, 0.72);
      rc.restore();

      rc.beginPath();
      rc.moveTo(er * 1.35, 0);
      rc.lineTo(-er * 0.85, -er * 0.92);
      rc.lineTo(-er * 0.38, 0);
      rc.lineTo(-er * 0.85, er * 0.92);
      rc.closePath();
      rc.fillStyle = 'rgba(6, 9, 16, 0.9)';
      rc.fill();
      rc.lineWidth = 4.5;
      rc.strokeStyle = baseColor;
      rc.globalAlpha = 0.45;
      rc.stroke();
      rc.globalAlpha = 1;
      rc.lineWidth = 2.4;
      rc.strokeStyle = stroke;
      rc.stroke();
      rc.restore();
    } else if (e.kind === 'splitter') {
      rc.save();
      rc.rotate(e.rot);
      rc.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * er;
        const py = Math.sin(a) * er;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.closePath();
      rc.fillStyle = 'rgba(6, 9, 16, 0.9)';
      rc.fill();
      rc.lineWidth = 4.8;
      rc.strokeStyle = baseColor;
      rc.globalAlpha = 0.42;
      rc.stroke();
      rc.globalAlpha = 1;
      rc.lineWidth = 2.4;
      rc.strokeStyle = stroke;
      rc.stroke();
      rc.restore();

      const orbitR = er * 0.48;
      const orbSize = Math.max(4, er * 0.24);
      for (const s of [-1, 1]) {
        const ox = Math.cos(e.rot * 2) * orbitR * s;
        const oy = Math.sin(e.rot * 2) * orbitR * s;
        drawMaterialOrb(rc, ox, oy, orbSize, theme.colors.warm, theme.kind, kick);
      }
    } else if (e.kind === 'boss') {
      // Multi-ring rotating anomaly + segmented HP arc.
      rc.save();
      rc.rotate(e.rot);
      rc.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const rr = i % 2 === 0 ? er : er * 0.72;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.closePath();
      rc.fillStyle = 'rgba(6, 9, 16, 0.92)';
      rc.fill();
      rc.lineWidth = 6;
      rc.strokeStyle = theme.colors.secondary;
      rc.globalAlpha = 0.45;
      rc.stroke();
      rc.globalAlpha = 1;
      rc.lineWidth = 2.8;
      rc.strokeStyle = flash ? theme.colors.white : theme.colors.warm;
      rc.stroke();
      rc.restore();

      rc.save();
      rc.rotate(-e.rot * 1.45);
      rc.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * er * 0.56;
        const py = Math.sin(a) * er * 0.56;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.closePath();
      rc.lineWidth = 2.2;
      rc.strokeStyle = theme.colors.primary;
      rc.stroke();
      rc.restore();

      // Segmented HP arc around Drop Core Elite.
      const segGap = 0.14;
      const segSpan = (Math.PI * 2) / e.maxHp;
      for (let i = 0; i < e.maxHp; i++) {
        const a0 = -Math.PI / 2 + i * segSpan + segGap * 0.5;
        const a1 = -Math.PI / 2 + (i + 1) * segSpan - segGap * 0.5;
        rc.beginPath();
        rc.arc(0, 0, er * 1.24, a0, a1);
        rc.lineWidth = 4;
        rc.lineCap = 'round';
        rc.strokeStyle = i < e.hp ? theme.colors.warm : 'rgba(255, 255, 255, 0.16)';
        rc.stroke();
      }
    } else {
      // Drifter / mini faceted crystal prism.
      rc.save();
      rc.rotate(e.rot);
      rc.beginPath();
      const n = e.facets.length;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rr = er * e.facets[i];
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.closePath();
      rc.fillStyle = 'rgba(6, 9, 16, 0.9)';
      rc.fill();
      rc.lineWidth = 4.5;
      rc.strokeStyle = baseColor;
      rc.globalAlpha = 0.42;
      rc.stroke();
      rc.globalAlpha = 1;
      rc.lineWidth = 2.2;
      rc.strokeStyle = stroke;
      rc.stroke();
      rc.restore();
    }

    // Kick-throbbing inner heart on every enemy.
    rc.save();
    rc.globalCompositeOperation = 'lighter';
    drawGlowDot(
      rc,
      0,
      0,
      er * (e.kind === 'boss' ? 0.65 : 0.58) * (1 + kick * 0.45),
      flash ? theme.colors.white : baseColor,
      0.92,
    );
    rc.restore();

    rc.restore();
  }

  private drawShip(rc: CanvasRenderingContext2D, ship: Ship, space: AspectSpace, ctx: MiniGameContext, theme: ShowTheme): void {
    const sx = space.toPxX(ship.x);
    const sy = space.toPxY(ship.y);
    const shipR = space.toPxR(SHIP_RADIUS);
    const shipColor = ship.index === 0 ? theme.colors.primary : theme.colors.secondary;
    const kick = ctx.frame.kickPulse;
    const ang = Math.atan2(ship.aimY, ship.aimX);

    // Phase Dash afterimage ghosts.
    for (const g of ship.ghosts) {
      const alpha = Math.max(0, 1 - g.age / 0.28) * 0.45;
      rc.save();
      rc.globalAlpha = alpha;
      rc.translate(space.toPxX(g.x), space.toPxY(g.y));
      rc.rotate(g.ang);
      rc.beginPath();
      rc.moveTo(shipR * 1.28, 0);
      rc.lineTo(-shipR * 0.85, -shipR * 0.78);
      rc.lineTo(-shipR * 0.42, 0);
      rc.lineTo(-shipR * 0.85, shipR * 0.78);
      rc.closePath();
      rc.fillStyle = shipColor;
      rc.fill();
      rc.restore();
    }

    // Thruster flame ribbon wake.
    if (ship.trail.length >= 2) {
      const pts: TaperedPoint[] = ship.trail.map((t) => {
        const k = Math.max(0, 1 - t.age / 0.24);
        return {
          x: space.toPxX(t.x),
          y: space.toPxY(t.y),
          width: space.toPxR(t.width) * k,
          alpha: k * 0.85,
        };
      });
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      drawTaperedRibbon(rc, pts, shipColor, theme.colors.white, 160);
      rc.restore();
    }

    // Reactive engine flame plume driven by stick & kickPulse.
    const flameLen = shipR * (0.95 + ship.thrustMag * 1.15 + kick * 0.7 + (ship.dashTimer > 0 ? 1.1 : 0));
    rc.save();
    rc.translate(sx, sy);
    rc.rotate(ang);
    rc.globalCompositeOperation = 'lighter';
    drawGlowDot(rc, -shipR * 0.85, 0, flameLen * 0.65, shipColor, 0.8);
    rc.restore();

    // Subtle dotted aiming laser sightline.
    rc.save();
    rc.setLineDash([4, 7]);
    rc.strokeStyle = shipColor;
    rc.globalAlpha = 0.34;
    rc.lineWidth = 1.6;
    rc.beginPath();
    rc.moveTo(sx + ship.aimX * shipR * 1.35, sy + ship.aimY * shipR * 1.35);
    rc.lineTo(sx + ship.aimX * space.toPxR(0.22), sy + ship.aimY * space.toPxR(0.22));
    rc.stroke();
    rc.restore();

    // Diegetic pulsing golden shockwave readiness ring.
    const chargeFrac = this.bombCharge / SHOCKWAVE_BEATS;
    const ready = chargeFrac >= 1;
    rc.save();
    rc.strokeStyle = ready ? theme.colors.warm : 'rgba(255, 255, 255, 0.28)';
    rc.lineWidth = ready ? 3 + kick * 1.6 : 2;
    rc.globalAlpha = ready ? 0.78 + kick * 0.22 : 0.65;
    rc.beginPath();
    rc.arc(sx, sy, shipR * (1.46 + (ready ? kick * 0.14 : 0)), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * chargeFrac);
    rc.stroke();

    // Diegetic orbiting shield arcs directly around the ship.
    const orbitBase = ctx.now * 0.9 + ship.index * 1.1;
    const shieldSpan = (Math.PI * 2) / 3;
    for (let i = 0; i < 3; i++) {
      const a0 = orbitBase + i * shieldSpan + 0.18;
      const a1 = orbitBase + (i + 1) * shieldSpan - 0.18;
      rc.beginPath();
      rc.arc(sx, sy, shipR * 1.88, a0, a1);
      rc.lineWidth = i < ship.shields ? 3.2 : 1.6;
      rc.lineCap = 'round';
      rc.strokeStyle = i < ship.shields ? shipColor : 'rgba(255, 255, 255, 0.16)';
      rc.globalAlpha = i < ship.shields ? 0.88 : 0.45;
      rc.stroke();
    }
    rc.restore();

    // Ship hull (blink during post-hit invulnerability, solid during dash).
    const blink = ship.invuln > 0 && ship.dashTimer <= 0 && Math.floor(ship.invuln * 14) % 2 === 0;
    if (!blink) {
      rc.save();
      rc.translate(sx, sy);
      rc.rotate(ang);
      rc.beginPath();
      rc.moveTo(shipR * 1.32, 0);
      rc.lineTo(-shipR * 0.88, -shipR * 0.82);
      rc.lineTo(-shipR * 0.42, 0);
      rc.lineTo(-shipR * 0.88, shipR * 0.82);
      rc.closePath();
      rc.fillStyle = shipColor;
      rc.fill();
      rc.lineWidth = 2.4;
      rc.strokeStyle = theme.colors.white;
      rc.stroke();

      // Dark contrast canopy core.
      rc.beginPath();
      rc.moveTo(shipR * 0.65, 0);
      rc.lineTo(-shipR * 0.15, -shipR * 0.28);
      rc.lineTo(-shipR * 0.15, shipR * 0.28);
      rc.closePath();
      rc.fillStyle = 'rgba(6, 9, 16, 0.88)';
      rc.fill();
      rc.restore();
    }
  }

  draw(rc: CanvasRenderingContext2D, ctx: MiniGameContext): void {
    const space = createAspectSpace(ctx.width, ctx.height);
    const theme = gameTheme(ctx.frame);
    const kick = ctx.frame.kickPulse;
    this.ensureLayout(space);

    rc.save();
    if (this.screenShake > 0.0005) {
      const shakePx = space.toPxR(this.screenShake);
      rc.translate((Math.random() - 0.5) * shakePx * 2, (Math.random() - 0.5) * shakePx * 2);
    }

    // Expanding double-ring isotropic plasma shockwaves.
    for (const wave of this.waves) {
      const wx = space.toPxX(wave.x);
      const wy = space.toPxY(wave.y);
      const wr = space.toPxR(wave.r);
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      rc.globalAlpha = wave.alpha;
      rc.strokeStyle = wave.color;
      rc.lineWidth = Math.max(2, 8 * wave.alpha);
      rc.beginPath();
      rc.arc(wx, wy, wr, 0, Math.PI * 2);
      rc.stroke();

      rc.globalAlpha = wave.alpha * 0.72;
      rc.strokeStyle = theme.colors.warm;
      rc.lineWidth = Math.max(1.5, 4 * wave.alpha);
      rc.beginPath();
      rc.arc(wx, wy, wr * 0.84, 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
    }

    // Enemies.
    for (const e of this.enemies) {
      this.drawEnemy(rc, e, space, theme, kick);
    }

    // Bullets (light lasers + thick golden/cyan Harmonic Pulse Bolts).
    for (const b of this.bullets) {
      const bx = space.toPxX(b.x);
      const by = space.toPxY(b.y);
      const tailX = space.toPxX(b.x - b.vx * (b.harmonic ? 0.032 : 0.022));
      const tailY = space.toPxY(b.y - b.vy * (b.harmonic ? 0.032 : 0.022));
      if (b.harmonic) {
        rc.save();
        rc.globalCompositeOperation = 'lighter';
        rc.lineCap = 'round';
        rc.strokeStyle = theme.colors.warm;
        rc.lineWidth = 10;
        rc.globalAlpha = 0.45;
        rc.beginPath();
        rc.moveTo(tailX, tailY);
        rc.lineTo(bx, by);
        rc.stroke();

        rc.strokeStyle = theme.colors.primary;
        rc.lineWidth = 5;
        rc.globalAlpha = 0.95;
        rc.beginPath();
        rc.moveTo(tailX, tailY);
        rc.lineTo(bx, by);
        rc.stroke();
        rc.restore();
        drawMaterialOrb(rc, bx, by, Math.max(5, space.toPxR(0.009)), theme.colors.warm, theme.kind, kick);
      } else {
        rc.save();
        rc.lineCap = 'round';
        rc.strokeStyle = b.owner === 0 ? theme.colors.primary : theme.colors.secondary;
        rc.lineWidth = 5.5;
        rc.globalAlpha = 0.42;
        rc.beginPath();
        rc.moveTo(tailX, tailY);
        rc.lineTo(bx, by);
        rc.stroke();

        rc.strokeStyle = theme.colors.white;
        rc.lineWidth = 2.6;
        rc.globalAlpha = 1;
        rc.beginPath();
        rc.moveTo(tailX, tailY);
        rc.lineTo(bx, by);
        rc.stroke();
        rc.restore();
      }
    }

    // Sparks / shards.
    rc.save();
    rc.globalCompositeOperation = 'lighter';
    for (const s of this.shards) {
      drawGlowDot(rc, space.toPxX(s.x), space.toPxY(s.y), s.size * 2.2 * Math.max(0.2, s.life), s.color, Math.max(0, s.life));
    }
    rc.restore();

    // Active ships.
    for (const ship of this.ships) {
      if (ship.active) this.drawShip(rc, ship, space, ctx, theme);
    }

    // Score & beat popups.
    const popFont = `700 ${Math.round(space.scale * 0.021)}px ${theme.hudFont}`;
    for (const p of this.popups) {
      const k = p.age / 0.75;
      rc.save();
      rc.globalAlpha = Math.max(0, 1 - k);
      drawHaloText(rc, p.text, space.toPxX(p.x), space.toPxY(p.y) - k * 30, p.color, popFont);
      rc.restore();
    }

    rc.restore();

    // Crisp frosted top HUD pill (unshaken).
    const chargeReady = this.bombCharge >= SHOCKWAVE_BEATS;
    const coopTag = this.ships[1].active ? '  ·  2P CO-OP' : '';
    const waveTag = chargeReady ? '  ·  SHOCKWAVE READY' : '';
    const hudText = `SCORE ${this.score}  ·  STREAK ${this.streak}  ·  WAVE ${this.wave}${waveTag}${coopTag}`;
    const hudFont = `700 ${Math.round(Math.max(13, space.scale * 0.022))}px ${theme.hudFont}`;
    rc.save();
    rc.font = hudFont;
    const textW = rc.measureText(hudText).width;
    rc.restore();
    const pillW = Math.min(space.width - 24, textW + 42);
    const pillH = Math.max(30, space.scale * 0.048);
    const pillY = Math.max(28, space.scale * 0.052);
    drawScrimPill(rc, space.width * 0.5, pillY, pillW, pillH, chargeReady ? theme.colors.warm : theme.border, theme.scrim);
    drawHaloText(rc, hudText, space.width * 0.5, pillY + 1, chargeReady ? theme.colors.warm : theme.colors.white, hudFont);
  }

  getSummary(): MiniGameSummary {
    return {
      score: this.score,
      label: `${this.score} pts · ${this.streak} streak · W${this.wave}`,
    };
  }
}
