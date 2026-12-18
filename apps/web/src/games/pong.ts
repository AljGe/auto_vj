/** Duality Pong: aspect-isotropic neon court with slice spin, Beat Smash, center bumper, and Drop Multiball. */

import {
  createAspectSpace,
  drawGlowDot,
  drawHaloText,
  drawMaterialOrb,
  drawRoundedRect,
  drawScrimPill,
  drawTaperedRibbon,
  gameTheme,
} from './types';
import type { AspectSpace, MiniGame, MiniGameContext, MiniGameSummary, ShowThemeKind, TaperedPoint } from './types';

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  size: number;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  life: number;
}

interface WallRipple {
  x: number;
  y: number;
  normalY: 1 | -1;
  color: string;
  life: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  trail: Array<{ x: number; y: number }>;
  lastHitter: 0 | 1 | 2;
  smashed: boolean;
  squashX: number;
  squashY: number;
  bumperCd: number;
}

const WIN_SCORE = 5;
const COURT_TOP = 0.05;
const COURT_BOT = 0.915;
const COURT_PAD_X = 0.024;
const PADDLE_H = 0.2;
const PADDLE_W = 0.022;
const PADDLE_MARGIN = 0.06;
const BALL_R = 0.017;
const BUMPER_BASE_R = 0.042;
const SMASH_DURATION = 0.28;
const SMASH_COOLDOWN = 1.4;
const HIT_STOP_SEC = 0.038;
const MAX_TRAIL = 22;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function withAlpha(color: string, alpha: number): string {
  const a = clamp(alpha, 0, 1);
  if (color.startsWith('rgb(')) {
    return `rgba(${color.slice(4, -1)}, ${a})`;
  }
  if (color.startsWith('rgba(')) {
    const parts = color.slice(5, -1).split(',');
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${a})`;
  }
  if (color.startsWith('#') && color.length === 7) {
    const r = Number.parseInt(color.slice(1, 3), 16);
    const g = Number.parseInt(color.slice(3, 5), 16);
    const b = Number.parseInt(color.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return color;
}

function createBall(x: number, y: number, vx: number, vy: number): Ball {
  return {
    x,
    y,
    vx,
    vy,
    spin: 0,
    trail: [],
    lastHitter: 0,
    smashed: false,
    squashX: 1,
    squashY: 1,
    bumperCd: 0,
  };
}

export class PongGame implements MiniGame {
  readonly id = 'pong' as const;
  readonly name = 'Duality Pong';
  readonly hint = 'L-Stick: P1 · R-Stick / Pad 2: P2 · X: 1P/2P · L2/L1 & R2/R1: Beat Smash';

  private aspect = 16 / 9;
  private twoPlayer = false;
  private p1Y = 0.5;
  private p2Y = 0.5;
  private p1VelY = 0;
  private p2VelY = 0;
  private p1Smash = 0;
  private p2Smash = 0;
  private p1SmashCd = 0;
  private p2SmashCd = 0;
  private p1Flash = 0;
  private p2Flash = 0;
  private p1Recoil = 0;
  private p2Recoil = 0;

  private ball: Ball = createBall(this.aspect * 0.5, 0.5, 0.78, 0.28);
  private bonusBall: Ball | null = null;
  private dropSpawnedThisPoint = false;

  private sparks: Spark[] = [];
  private shockwaves: Shockwave[] = [];
  private ripples: WallRipple[] = [];
  private popups: Popup[] = [];

  private score1 = 0;
  private score2 = 0;
  private rally = 0;
  private serveTimer = 0.7;
  private serveDuration = 0.7;
  private winner: 0 | 1 | 2 = 0;
  private winTimer = 0;
  private lastBar = -1;
  private hitStop = 0;
  private shake = 0;
  private bumperFlash = 0;
  private fxChroma = 0;
  private fxZoom = 0;

  reset(): void {
    this.p1Y = 0.5;
    this.p2Y = 0.5;
    this.p1VelY = 0;
    this.p2VelY = 0;
    this.p1Smash = 0;
    this.p2Smash = 0;
    this.p1SmashCd = 0;
    this.p2SmashCd = 0;
    this.p1Flash = 0;
    this.p2Flash = 0;
    this.p1Recoil = 0;
    this.p2Recoil = 0;
    this.score1 = 0;
    this.score2 = 0;
    this.rally = 0;
    this.winner = 0;
    this.winTimer = 0;
    this.hitStop = 0;
    this.shake = 0;
    this.bumperFlash = 0;
    this.fxChroma = 0;
    this.fxZoom = 0;
    this.sparks = [];
    this.shockwaves = [];
    this.ripples = [];
    this.popups = [];
    this.bonusBall = null;
    this.dropSpawnedThisPoint = false;
    this.resetBall(1);
  }

  private syncAspect(newAspect: number): void {
    if (Math.abs(newAspect - this.aspect) <= 0.001) return;
    const scaleX = newAspect / this.aspect;
    const scaleBall = (b: Ball | null) => {
      if (!b) return;
      b.x *= scaleX;
      for (const pt of b.trail) pt.x *= scaleX;
    };
    scaleBall(this.ball);
    scaleBall(this.bonusBall);
    for (const s of this.sparks) s.x *= scaleX;
    for (const sw of this.shockwaves) sw.x *= scaleX;
    for (const rp of this.ripples) rp.x *= scaleX;
    for (const pp of this.popups) pp.x *= scaleX;
    this.aspect = newAspect;
  }

  private resetBall(dir: 1 | -1): void {
    const angle = (Math.random() - 0.5) * 0.65;
    const speed = 0.82;
    this.ball = createBall(this.aspect * 0.5, 0.5, Math.cos(angle) * speed * dir, Math.sin(angle) * speed);
    this.bonusBall = null;
    this.dropSpawnedThisPoint = false;
    this.rally = 0;
    this.serveDuration = 0.68;
    this.serveTimer = this.serveDuration;
  }

  private spawnSparks(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.18 + Math.random() * 0.62;
      const maxLife = 0.35 + Math.random() * 0.3;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        color,
        life: maxLife,
        maxLife,
        size: 0.005 + Math.random() * 0.006,
      });
    }
    if (this.sparks.length > 120) this.sparks.splice(0, this.sparks.length - 120);
  }

  private spawnShockwave(x: number, y: number, color: string, maxR = 0.18): void {
    this.shockwaves.push({ x, y, r: BALL_R, maxR, color, life: 1 });
    if (this.shockwaves.length > 12) this.shockwaves.shift();
  }

  private spawnPopup(x: number, y: number, text: string, color: string): void {
    this.popups.push({ x, y, text, color, age: 0, maxAge: 0.9 });
    if (this.popups.length > 8) this.popups.shift();
  }

  update(ctx: MiniGameContext): void {
    const { dt, pads, frame } = ctx;
    const space = createAspectSpace(ctx.width, ctx.height);
    this.syncAspect(space.aspect);

    const p1 = pads[0];
    const p2 = pads[1];
    const theme = gameTheme(frame);
    const colors = theme.colors;

    // Auto-switch to 2P if a 2nd pad connects, X toggles mode, or R-stick is clearly deflected.
    if (p2 && !this.twoPlayer) {
      this.twoPlayer = true;
      ctx.callbacks.onToast?.('2P DUAL PADS', 1.5);
    }
    if (p1?.pressed.x) {
      this.twoPlayer = !this.twoPlayer;
      ctx.callbacks.onToast?.(
        this.twoPlayer ? (p2 ? '2P DUAL PADS' : '2P SHARED PAD · L vs R') : '1P vs BEAT AI',
        1.5,
      );
    }
    if (!this.twoPlayer && p1 && Math.abs(p1.ry) > 0.45) {
      this.twoPlayer = true;
      ctx.callbacks.onToast?.('2P SHARED PAD · L vs R', 1.5);
    }

    this.fxChroma = Math.max(0, this.fxChroma - dt * 1.45);
    this.fxZoom = Math.max(0, this.fxZoom - dt * 0.55);
    this.shake = Math.max(0, this.shake - dt * 0.14);
    this.bumperFlash = Math.max(0, this.bumperFlash - dt * 3.8);
    this.p1Flash = Math.max(0, this.p1Flash - dt * 4.5);
    this.p2Flash = Math.max(0, this.p2Flash - dt * 4.5);
    this.p1Recoil = Math.max(0, this.p1Recoil - dt * 7.5);
    this.p2Recoil = Math.max(0, this.p2Recoil - dt * 7.5);

    if (this.winner !== 0) {
      this.winTimer += dt;
      if ((p1?.pressed.a || p2?.pressed.a) && this.winTimer > 0.4) {
        this.reset();
      } else if (this.winTimer > 4.5) {
        this.reset();
      }
      this.updateEffects(dt);
      ctx.callbacks.onLiveFx?.({ panX: 0, chroma: this.fxChroma, zoom: this.fxZoom });
      return;
    }

    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      return;
    }

    const paddleMinY = COURT_TOP + PADDLE_H * 0.5;
    const paddleMaxY = COURT_BOT - PADDLE_H * 0.5;
    const paddleSpeed = 1.08;
    const safeDt = Math.max(0.001, dt);

    const prevP1Y = this.p1Y;
    if (p1) {
      const dir1 = p1.ly !== 0 ? p1.ly : (p1.buttons.down ? 1 : 0) - (p1.buttons.up ? 1 : 0);
      this.p1Y = clamp(this.p1Y + dir1 * paddleSpeed * dt, paddleMinY, paddleMaxY);
      if ((p1.l2 > 0.5 || p1.pressed.l1) && this.p1SmashCd <= 0) {
        this.p1Smash = SMASH_DURATION;
        this.p1SmashCd = SMASH_COOLDOWN;
      }
    }
    this.p1VelY = (this.p1Y - prevP1Y) / safeDt;

    const prevP2Y = this.p2Y;
    if (this.twoPlayer) {
      const dir2 = p2
        ? p2.ly !== 0
          ? p2.ly
          : (p2.buttons.down ? 1 : 0) - (p2.buttons.up ? 1 : 0)
        : p1?.ry ?? 0;
      this.p2Y = clamp(this.p2Y + dir2 * paddleSpeed * dt, paddleMinY, paddleMaxY);
      const smash2 = p2
        ? p2.r2 > 0.5 || p2.l2 > 0.5 || p2.pressed.r1 || p2.pressed.l1 || p2.pressed.a
        : Boolean(p1 && (p1.r2 > 0.5 || p1.pressed.r1));
      if (smash2 && this.p2SmashCd <= 0) {
        this.p2Smash = SMASH_DURATION;
        this.p2SmashCd = SMASH_COOLDOWN;
      }
    } else {
      // Beat-reactive AI: tracks nearest incoming ball with a rhythmic sway.
      const targetBall =
        this.bonusBall && this.bonusBall.vx > 0 && this.bonusBall.x > this.ball.x ? this.bonusBall : this.ball;
      const sway = Math.sin(frame.beatTime * 1.1) * 0.05;
      const target = targetBall.vx > 0 ? targetBall.y + sway : 0.5 + sway;
      const diff = target - this.p2Y;
      const aiSpeed = 0.64 + frame.energy * 0.28;
      const step = clamp(diff * 6 * dt, -aiSpeed * dt, aiSpeed * dt);
      this.p2Y = clamp(this.p2Y + step, paddleMinY, paddleMaxY);
    }
    this.p2VelY = (this.p2Y - prevP2Y) / safeDt;

    this.p1Smash = Math.max(0, this.p1Smash - dt);
    this.p2Smash = Math.max(0, this.p2Smash - dt);
    this.p1SmashCd = Math.max(0, this.p1SmashCd - dt);
    this.p2SmashCd = Math.max(0, this.p2SmashCd - dt);

    if (this.serveTimer > 0) {
      this.serveTimer = Math.max(0, this.serveTimer - dt);
      this.updateEffects(dt);
      ctx.callbacks.onLiveFx?.({ panX: 0, chroma: this.fxChroma, zoom: this.fxZoom });
      return;
    }

    // Gentle speed bump on downbeats.
    if (frame.bar !== this.lastBar) {
      this.lastBar = frame.bar;
      for (const b of this.bonusBall ? [this.ball, this.bonusBall] : [this.ball]) {
        if (Math.hypot(b.vx, b.vy) < 1.28) {
          b.vx *= 1.04;
          b.vy *= 1.04;
        }
      }
    }

    // Drop Multiball: spawn golden Bonus Ball once per point on a director DROP.
    if (frame.sinceDrop < 0.12 && !this.dropSpawnedThisPoint && !this.bonusBall) {
      this.dropSpawnedThisPoint = true;
      const dir = Math.random() < 0.5 ? 1 : -1;
      const ang = (Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.35);
      const spd = 0.86;
      this.bonusBall = createBall(
        space.aspect * 0.5,
        0.5,
        Math.cos(ang) * spd * dir,
        Math.sin(ang) * spd,
      );
      this.spawnShockwave(space.aspect * 0.5, 0.5, colors.warm, 0.24);
      this.spawnPopup(space.aspect * 0.5, 0.38, 'DROP MULTIBALL!', colors.warm);
      ctx.callbacks.onBurst(0.45);
      ctx.callbacks.onToast?.('DROP MULTIBALL!', 1.5);
    }

    const bumperActive = frame.state === 3 || frame.state === 5 || this.rally >= 6;
    const bumperR = BUMPER_BASE_R + frame.kickPulse * 0.014;

    const mainOutcome = this.stepBall(this.ball, space, ctx, bumperActive, bumperR);
    if (mainOutcome !== 0) {
      if (mainOutcome === 1) this.score1++;
      else this.score2++;
      this.onGoal(mainOutcome, ctx, mainOutcome === 1 ? colors.primary : colors.secondary);
    }

    if (this.bonusBall && this.winner === 0) {
      const bonusOutcome = this.stepBall(this.bonusBall, space, ctx, bumperActive, bumperR);
      if (bonusOutcome !== 0) {
        if (bonusOutcome === 1) this.score1++;
        else this.score2++;
        const goalX = bonusOutcome === 1 ? space.aspect - COURT_PAD_X : COURT_PAD_X;
        this.spawnSparks(goalX, this.bonusBall.y, colors.warm, 24);
        this.spawnShockwave(goalX, this.bonusBall.y, colors.warm, 0.2);
        this.bonusBall = null;
        ctx.callbacks.onFlash(0.45);
        ctx.callbacks.onBurst(0.6);
        ctx.callbacks.onRumble(0.7, 0.7, 110);
        if (this.score1 >= WIN_SCORE || this.score2 >= WIN_SCORE) {
          this.winner = this.score1 >= WIN_SCORE ? 1 : 2;
          this.winTimer = 0;
          ctx.callbacks.onSting('win');
        }
      }
    }

    this.updateEffects(dt);

    // Subtle 2-way show fusion: camera panX tracks rally position, plus Beat Smash surges.
    const panX = (this.ball.x / space.aspect - 0.5) * 0.22;
    ctx.callbacks.onLiveFx?.({ panX, chroma: this.fxChroma, zoom: this.fxZoom });
  }

  private stepBall(
    ball: Ball,
    space: AspectSpace,
    ctx: MiniGameContext,
    bumperActive: boolean,
    bumperR: number,
  ): 0 | 1 | 2 {
    const { dt, frame } = ctx;
    const colors = gameTheme(frame).colors;

    // Magnus curve spin & motion integration.
    ball.vy += ball.spin * 0.48 * dt;
    ball.spin *= Math.max(0, 1 - dt * 0.35);
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.bumperCd = Math.max(0, ball.bumperCd - dt);

    const relax = Math.min(1, dt * 12);
    ball.squashX += (1 - ball.squashX) * relax;
    ball.squashY += (1 - ball.squashY) * relax;

    // Top / bottom wall bounce with squash-and-stretch and wall ripples.
    if (ball.y - BALL_R < COURT_TOP) {
      ball.y = COURT_TOP + BALL_R;
      ball.vy = Math.abs(ball.vy);
      ball.spin *= 0.65;
      ball.squashX = 1.32;
      ball.squashY = 0.72;
      this.spawnSparks(ball.x, COURT_TOP, colors.accent, 6);
      this.ripples.push({ x: ball.x, y: COURT_TOP, normalY: 1, color: colors.accent, life: 1 });
    } else if (ball.y + BALL_R > COURT_BOT) {
      ball.y = COURT_BOT - BALL_R;
      ball.vy = -Math.abs(ball.vy);
      ball.spin *= 0.65;
      ball.squashX = 1.32;
      ball.squashY = 0.72;
      this.spawnSparks(ball.x, COURT_BOT, colors.accent, 6);
      this.ripples.push({ x: ball.x, y: COURT_BOT, normalY: -1, color: colors.accent, life: 1 });
    }

    // Exact circle-vs-rect paddle collisions.
    this.collidePaddle(ball, 1, PADDLE_MARGIN, this.p1Y, this.p1VelY, this.p1Smash > 0, ctx, colors.primary);
    this.collidePaddle(
      ball,
      2,
      space.aspect - PADDLE_MARGIN - PADDLE_W,
      this.p2Y,
      this.p2VelY,
      this.p2Smash > 0,
      ctx,
      colors.secondary,
    );

    // Center Beat Bumper collision.
    if (bumperActive && ball.bumperCd <= 0) {
      const bx = space.aspect * 0.5;
      const by = 0.5;
      const dx = ball.x - bx;
      const dy = ball.y - by;
      const dist = Math.hypot(dx, dy);
      const minDist = bumperR + BALL_R;
      if (dist < minDist) {
        const nx = dist > 0.0001 ? dx / dist : ball.vx >= 0 ? -1 : 1;
        const ny = dist > 0.0001 ? dy / dist : 0.25;
        ball.x = bx + nx * (minDist + 0.002);
        ball.y = by + ny * (minDist + 0.002);
        const dot = ball.vx * nx + ball.vy * ny;
        if (dot < 0) {
          ball.vx -= 2 * dot * nx;
          ball.vy -= 2 * dot * ny;
        }
        // Keep horizontal rally momentum alive so the ball never traps vertically.
        const spd = Math.min(1.58, Math.max(0.75, Math.hypot(ball.vx, ball.vy)) * 1.05);
        if (Math.abs(ball.vx) < 0.36) {
          ball.vx = (ball.vx >= 0 ? 1 : -1) * 0.42;
        }
        const nLen = Math.hypot(ball.vx, ball.vy) || 1;
        ball.vx = (ball.vx / nLen) * spd;
        ball.vy = (ball.vy / nLen) * spd;
        ball.bumperCd = 0.14;
        ball.squashX = 0.78;
        ball.squashY = 1.25;
        this.bumperFlash = 1;
        this.spawnShockwave(bx, by, colors.warm, bumperR * 2.6);
        this.spawnSparks(ball.x, ball.y, colors.warm, 12);
        ctx.callbacks.onBurst(0.32);
        ctx.callbacks.onRumble(0.35, 0.45, 65);
      }
    }

    ball.trail.push({ x: ball.x, y: ball.y });
    if (ball.trail.length > MAX_TRAIL) ball.trail.shift();

    if (ball.x < -BALL_R) return 2;
    if (ball.x > space.aspect + BALL_R) return 1;
    return 0;
  }

  private collidePaddle(
    ball: Ball,
    player: 1 | 2,
    rx: number,
    paddleY: number,
    paddleVelY: number,
    smashActive: boolean,
    ctx: MiniGameContext,
    playerColor: string,
  ): void {
    if (player === 1 && ball.vx >= 0) return;
    if (player === 2 && ball.vx <= 0) return;

    const ry = paddleY - PADDLE_H * 0.5;
    const cx = clamp(ball.x, rx, rx + PADDLE_W);
    const cy = clamp(ball.y, ry, ry + PADDLE_H);
    const dx = ball.x - cx;
    const dy = ball.y - cy;
    if (dx * dx + dy * dy > BALL_R * BALL_R) return;

    const { frame, pads } = ctx;
    const colors = gameTheme(frame).colors;
    const outDir = player === 1 ? 1 : -1;
    ball.x = player === 1 ? rx + PADDLE_W + BALL_R : rx - BALL_R;

    const rel = clamp((ball.y - paddleY) / (PADDLE_H * 0.5), -1, 1);
    const onBeat = frame.beatPhase < 0.22 || frame.beatPhase > 0.78;
    const mult = smashActive ? (onBeat ? 1.36 : 1.24) : 1.05;
    const maxSpd = smashActive ? 1.65 : 1.42;
    const spd = Math.min(maxSpd, Math.max(0.72, Math.hypot(ball.vx, ball.vy)) * mult);
    const ang = rel * 1.02;

    ball.vx = outDir * Math.cos(ang) * spd;
    ball.vy = Math.sin(ang) * spd;
    ball.spin = clamp(paddleVelY * 1.15, -1.6, 1.6);
    ball.lastHitter = player;
    ball.smashed = smashActive;
    ball.squashX = 0.7;
    ball.squashY = 1.34;
    this.rally++;

    if (player === 1) {
      this.p1Flash = 1;
      this.p1Recoil = 1;
    } else {
      this.p2Flash = 1;
      this.p2Recoil = 1;
    }

    const padIdx = player === 2 && pads[1] ? 1 : 0;
    if (smashActive) {
      this.hitStop = HIT_STOP_SEC;
      this.shake = onBeat ? 0.022 : 0.015;
      this.fxChroma = 0.45;
      this.fxZoom = 0.14;
      ctx.callbacks.onLiveFx?.({ chroma: 0.45, zoom: 0.14 });
      const fxColor = onBeat ? colors.warm : playerColor;
      this.spawnShockwave(ball.x, ball.y, fxColor, 0.24);
      this.spawnPopup(ball.x + outDir * 0.1, clamp(ball.y - 0.07, 0.14, 0.86), 'BEAT SMASH!', fxColor);
      this.spawnSparks(ball.x, ball.y, fxColor, 22);
      ctx.callbacks.onBurst(0.65);
      ctx.callbacks.onFlash(onBeat ? 0.45 : 0.25);
      ctx.callbacks.onRumble(0.8, 0.55, 95, padIdx);
    } else {
      this.spawnSparks(ball.x, ball.y, playerColor, 10);
      ctx.callbacks.onBurst(0.22);
      ctx.callbacks.onRumble(0.25, 0.4, 55, padIdx);
    }
  }

  private onGoal(scorer: 1 | 2, ctx: MiniGameContext, color: string): void {
    const goalX = scorer === 1 ? this.aspect - COURT_PAD_X : COURT_PAD_X;
    this.spawnSparks(goalX, this.ball.y, color, 28);
    this.spawnShockwave(goalX, this.ball.y, color, 0.28);
    ctx.callbacks.onFlash(0.6);
    ctx.callbacks.onBurst(0.75);
    ctx.callbacks.onRumble(0.8, 0.8, 140);
    if (this.score1 >= WIN_SCORE || this.score2 >= WIN_SCORE) {
      this.winner = this.score1 >= WIN_SCORE ? 1 : 2;
      this.winTimer = 0;
      ctx.callbacks.onSting('win');
    } else {
      this.resetBall(scorer === 1 ? -1 : 1);
    }
  }

  private updateEffects(dt: number): void {
    for (const s of this.sparks) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0);

    for (const sw of this.shockwaves) {
      sw.life -= dt * 2.6;
      sw.r = sw.maxR * (1 - sw.life);
    }
    this.shockwaves = this.shockwaves.filter((sw) => sw.life > 0);

    for (const rp of this.ripples) {
      rp.life -= dt * 2.8;
    }
    this.ripples = this.ripples.filter((rp) => rp.life > 0);
    if (this.ripples.length > 16) this.ripples.splice(0, this.ripples.length - 16);

    for (const pp of this.popups) {
      pp.age += dt;
      pp.y -= dt * 0.08;
    }
    this.popups = this.popups.filter((pp) => pp.age < pp.maxAge);
  }

  draw(rc: CanvasRenderingContext2D, ctx: MiniGameContext): void {
    const { width: w, height: h, frame } = ctx;
    const space = createAspectSpace(w, h);
    this.syncAspect(space.aspect);

    const minDim = Math.min(w, h);
    const theme = gameTheme(frame);
    const colors = theme.colors;

    rc.save();

    if (this.shake > 0.0005) {
      const sx = (Math.random() - 0.5) * 2 * space.toPxR(this.shake);
      const sy = (Math.random() - 0.5) * 2 * space.toPxR(this.shake);
      rc.translate(sx, sy);
    }

    // 1. Duality Court frosted arena frame & goal-zone heat gradients.
    const cx0 = space.toPxX(COURT_PAD_X);
    const cy0 = space.toPxY(COURT_TOP);
    const cw = space.toPxX(space.aspect - COURT_PAD_X * 2);
    const ch = space.toPxY(COURT_BOT - COURT_TOP);
    const courtRadius = space.toPxR(0.028);

    rc.save();
    drawRoundedRect(rc, cx0, cy0, cw, ch, courtRadius);
    rc.fillStyle = 'rgba(6, 9, 18, 0.24)';
    rc.fill();
    rc.clip();

    const heatRange = space.aspect * 0.36;
    const threatBallLeft =
      this.bonusBall && this.bonusBall.x < this.ball.x ? this.bonusBall : this.ball;
    const threatBallRight =
      this.bonusBall && this.bonusBall.x > this.ball.x ? this.bonusBall : this.ball;
    const leftProx = clamp(1 - (threatBallLeft.x - COURT_PAD_X) / heatRange, 0, 1);
    const rightProx = clamp(1 - (space.aspect - COURT_PAD_X - threatBallRight.x) / heatRange, 0, 1);
    const leftHeat = 0.08 + leftProx * (threatBallLeft.vx < 0 ? 0.36 : 0.18);
    const rightHeat = 0.08 + rightProx * (threatBallRight.vx > 0 ? 0.36 : 0.18);

    const heatW = cw * 0.16;
    const leftGrad = rc.createLinearGradient(cx0, 0, cx0 + heatW, 0);
    leftGrad.addColorStop(0, withAlpha(colors.primary, leftHeat));
    leftGrad.addColorStop(1, withAlpha(colors.primary, 0));
    rc.fillStyle = leftGrad;
    rc.fillRect(cx0, cy0, heatW, ch);

    const rightGrad = rc.createLinearGradient(cx0 + cw, 0, cx0 + cw - heatW, 0);
    rightGrad.addColorStop(0, withAlpha(colors.secondary, rightHeat));
    rightGrad.addColorStop(1, withAlpha(colors.secondary, 0));
    rc.fillStyle = rightGrad;
    rc.fillRect(cx0 + cw - heatW, cy0, heatW, ch);

    // Expanding wall-ripple arcs along top/bottom rails.
    for (const rp of this.ripples) {
      const progress = 1 - rp.life;
      const rx = space.toPxX(rp.x);
      const ry = space.toPxY(rp.y);
      const rr = space.toPxR(0.015 + progress * 0.085);
      rc.save();
      rc.globalAlpha = clamp(rp.life, 0, 1) * 0.85;
      rc.strokeStyle = rp.color;
      rc.lineWidth = Math.max(1.5, space.toPxR(0.004 * rp.life));
      rc.beginPath();
      if (rp.normalY === 1) {
        rc.arc(rx, ry, rr, 0, Math.PI);
      } else {
        rc.arc(rx, ry, rr, Math.PI, Math.PI * 2);
      }
      rc.stroke();
      rc.restore();
    }

    rc.restore();

    // Crisp rounded glowing border rails in theme.border.
    rc.save();
    drawRoundedRect(rc, cx0, cy0, cw, ch, courtRadius);
    rc.lineWidth = 2;
    rc.strokeStyle = theme.border;
    rc.stroke();
    rc.restore();

    // 2. Audio-reactive center waveform spine that physically bows away from the ball.
    this.drawCenterSpine(rc, space, frame, colors.accent, colors.white);

    // 3. Center Beat Bumper (active during PEAK/DROP or high rally >= 6).
    const bumperActive = frame.state === 3 || frame.state === 5 || this.rally >= 6;
    if (bumperActive) {
      this.drawCenterBumper(rc, space, frame, theme.kind, colors.warm, colors.accent);
    }

    // 4. Smash & bumper shockwave rings.
    for (const sw of this.shockwaves) {
      rc.save();
      rc.globalAlpha = clamp(sw.life, 0, 1) * 0.85;
      rc.strokeStyle = sw.color;
      rc.lineWidth = Math.max(2, space.toPxR(0.007 * sw.life));
      rc.beginPath();
      rc.arc(space.toPxX(sw.x), space.toPxY(sw.y), space.toPxR(sw.r), 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
    }

    // 5. Serve telegraph arrow + shrinking beat ring.
    if (this.serveTimer > 0 && this.winner === 0) {
      this.drawServeTelegraph(rc, space, frame, colors.warm);
    }

    // 6. Tapered ribbon trails + material orbs (Bonus Ball + Main Ball).
    if (this.winner === 0) {
      if (this.bonusBall) {
        this.drawBallAndTrail(rc, space, this.bonusBall, theme.kind, frame.kickPulse, colors.warm, '#ffffff', true);
      }
      const mainTrailColor =
        this.ball.smashed || this.rally >= 6
          ? colors.warm
          : this.ball.lastHitter === 1
            ? colors.primary
            : this.ball.lastHitter === 2
              ? colors.secondary
              : colors.accent;
      this.drawBallAndTrail(rc, space, this.ball, theme.kind, frame.kickPulse, mainTrailColor, '#ffffff', false);
    }

    // 7. Show-themed paddles with embedded Smash gauge, recoil, and impact flash.
    this.drawPaddle(
      rc,
      space,
      PADDLE_MARGIN - this.p1Recoil * 0.012,
      this.p1Y,
      colors.primary,
      colors.warm,
      theme.kind,
      theme.rim,
      this.p1Smash,
      this.p1SmashCd,
      this.p1Flash,
      frame.kickPulse,
    );
    this.drawPaddle(
      rc,
      space,
      space.aspect - PADDLE_MARGIN - PADDLE_W + this.p2Recoil * 0.012,
      this.p2Y,
      colors.secondary,
      colors.warm,
      theme.kind,
      theme.rim,
      this.p2Smash,
      this.p2SmashCd,
      this.p2Flash,
      frame.kickPulse,
    );

    // 8. Sparks.
    rc.save();
    rc.globalCompositeOperation = 'lighter';
    for (const s of this.sparks) {
      const k = clamp(s.life / s.maxLife, 0, 1);
      drawGlowDot(rc, space.toPxX(s.x), space.toPxY(s.y), space.toPxR(s.size * (0.6 + k)), s.color, k);
    }
    rc.restore();

    // 9. Popups ('BEAT SMASH!', 'DROP MULTIBALL!').
    for (const pp of this.popups) {
      const alpha = clamp(1 - pp.age / pp.maxAge, 0, 1);
      rc.save();
      rc.globalAlpha = alpha;
      drawHaloText(
        rc,
        pp.text,
        space.toPxX(pp.x),
        space.toPxY(pp.y),
        pp.color,
        `800 ${Math.round(minDim * 0.032)}px ${theme.titleFont}`,
      );
      rc.restore();
    }

    // 10. Top frosted HUD pills (mode badge + scores + rally / match point).
    this.drawHud(rc, w, h, minDim, frame, theme, Boolean(ctx.pads[1]));

    if (this.winner !== 0) {
      const title = this.winner === 1 ? 'PLAYER 1 WINS' : this.twoPlayer ? 'PLAYER 2 WINS' : 'BEAT AI WINS';
      drawHaloText(
        rc,
        title,
        w * 0.5,
        h * 0.45,
        colors.warm,
        `800 ${Math.round(minDim * 0.068)}px ${theme.titleFont}`,
      );
      drawHaloText(
        rc,
        'Press A for rematch',
        w * 0.5,
        h * 0.54,
        colors.white,
        `600 ${Math.round(minDim * 0.025)}px ${theme.hudFont}`,
      );
    }

    rc.restore();
  }

  private drawCenterSpine(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    frame: MiniGameContext['frame'],
    accentColor: string,
    whiteColor: string,
  ): void {
    const cx = space.aspect * 0.5;
    const steps = 42;
    const amp = 0.008 + frame.mid * 0.018 + frame.kickPulse * 0.016;
    const shimmer = frame.snare * 0.009;
    const ptsX: number[] = [];
    const ptsY: number[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const y = COURT_TOP + t * (COURT_BOT - COURT_TOP);
      let wx =
        cx +
        Math.sin(t * Math.PI * 6 + frame.beatTime * 3.2) * amp * Math.sin(t * Math.PI) +
        Math.sin(t * Math.PI * 16 - frame.now * 14) * shimmer * Math.sin(t * Math.PI);

      // Physical bow away from nearby ball(s) as they cross mid-court.
      for (const b of this.bonusBall ? [this.ball, this.bonusBall] : [this.ball]) {
        const dx = b.x - cx;
        const dy = b.y - y;
        if (Math.abs(dx) < 0.24 && Math.abs(dy) < 0.26) {
          const bow = -Math.tanh(dx * 16) * Math.exp(-(dx * dx) / 0.018) * Math.exp(-(dy * dy) / 0.016) * 0.048;
          wx += bow;
        }
      }

      ptsX.push(space.toPxX(wx));
      ptsY.push(space.toPxY(y));
    }

    rc.save();
    rc.lineCap = 'round';
    rc.lineJoin = 'round';

    rc.beginPath();
    rc.moveTo(ptsX[0], ptsY[0]);
    for (let i = 1; i < ptsX.length; i++) rc.lineTo(ptsX[i], ptsY[i]);
    rc.strokeStyle = withAlpha(accentColor, 0.34 + frame.kickPulse * 0.28);
    rc.lineWidth = Math.max(4, space.toPxR(0.011 + frame.kickPulse * 0.008));
    rc.stroke();

    rc.strokeStyle = withAlpha(whiteColor, 0.72 + frame.kickPulse * 0.22);
    rc.lineWidth = Math.max(1.5, space.toPxR(0.003 + frame.kickPulse * 0.002));
    rc.stroke();
    rc.restore();
  }

  private drawCenterBumper(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    frame: MiniGameContext['frame'],
    themeKind: ShowThemeKind,
    warmColor: string,
    accentColor: string,
  ): void {
    const bx = space.toPxX(space.aspect * 0.5);
    const by = space.toPxY(0.5);
    const br = space.toPxR(BUMPER_BASE_R + frame.kickPulse * 0.014);
    const col = this.bumperFlash > 0.2 ? '#ffffff' : warmColor;

    rc.save();
    rc.globalCompositeOperation = 'lighter';
    drawGlowDot(rc, bx, by, br * (1.7 + this.bumperFlash * 0.7), col, 0.45 + frame.kickPulse * 0.25);
    rc.restore();

    rc.save();
    rc.fillStyle = withAlpha(col, 0.18 + this.bumperFlash * 0.4);
    rc.beginPath();
    rc.arc(bx, by, br, 0, Math.PI * 2);
    rc.fill();

    rc.lineWidth = Math.max(2, br * 0.09);
    rc.strokeStyle = withAlpha(col, 0.85);
    rc.stroke();

    // Inner beat ring themed to the show.
    rc.rotate(frame.beatTime * (themeKind === 'inner' ? 0.5 : 1.1));
    rc.strokeStyle = withAlpha(accentColor, 0.75);
    rc.lineWidth = 1.6;
    const innerR = br * (0.52 + frame.kickPulse * 0.14);
    rc.beginPath();
    if (themeKind === 'showroom' || themeKind === 'extinct') {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = bx + Math.cos(a) * innerR;
        const py = by + Math.sin(a) * innerR;
        if (i === 0) rc.moveTo(px, py);
        else rc.lineTo(px, py);
      }
      rc.closePath();
    } else {
      rc.arc(bx, by, innerR, 0, Math.PI * 2);
    }
    rc.stroke();
    rc.restore();
  }

  private drawServeTelegraph(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    frame: MiniGameContext['frame'],
    warmColor: string,
  ): void {
    const t = clamp(this.serveTimer / Math.max(0.01, this.serveDuration), 0, 1);
    const bx = space.toPxX(space.aspect * 0.5);
    const by = space.toPxY(0.5);
    const ringR = space.toPxR(BALL_R * (1.5 + t * 3.4));
    const dir = this.ball.vx >= 0 ? 1 : -1;
    const pulse = 0.5 + 0.5 * Math.sin(frame.now * 16);

    rc.save();
    rc.strokeStyle = withAlpha(warmColor, 0.45 + (1 - t) * 0.45);
    rc.lineWidth = Math.max(2, space.toPxR(0.004));
    rc.beginPath();
    rc.arc(bx, by, ringR, 0, Math.PI * 2);
    rc.stroke();

    const arrowTipX = bx + dir * space.toPxR(0.09 + pulse * 0.024);
    const arrowBaseX = bx + dir * space.toPxR(0.042);
    const wing = space.toPxR(0.022);
    rc.strokeStyle = withAlpha(warmColor, 0.85);
    rc.lineWidth = Math.max(2.5, space.toPxR(0.0055));
    rc.lineCap = 'round';
    rc.lineJoin = 'round';
    rc.beginPath();
    rc.moveTo(arrowBaseX, by);
    rc.lineTo(arrowTipX, by);
    rc.moveTo(arrowTipX - dir * wing, by - wing * 0.75);
    rc.lineTo(arrowTipX, by);
    rc.lineTo(arrowTipX - dir * wing, by + wing * 0.75);
    rc.stroke();
    rc.restore();
  }

  private drawBallAndTrail(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    ball: Ball,
    themeKind: ShowThemeKind,
    kickPulse: number,
    color: string,
    coreColor: string,
    isBonus: boolean,
  ): void {
    const br = space.toPxR(isBonus ? BALL_R * 0.92 : BALL_R);
    if (ball.trail.length >= 2) {
      const pts: TaperedPoint[] = ball.trail.map((pt, i) => {
        const k = (i + 1) / ball.trail.length;
        return {
          x: space.toPxX(pt.x),
          y: space.toPxY(pt.y),
          width: br * 1.65 * k,
          alpha: k * (ball.smashed ? 0.92 : 0.72),
        };
      });
      pts.push({
        x: space.toPxX(ball.x),
        y: space.toPxY(ball.y),
        width: br * 1.75,
        alpha: ball.smashed ? 0.95 : 0.78,
      });
      drawTaperedRibbon(rc, pts, color, coreColor, space.toPxR(0.25));
    }

    drawMaterialOrb(
      rc,
      space.toPxX(ball.x),
      space.toPxY(ball.y),
      br * (1 + kickPulse * 0.12),
      isBonus ? color : ball.smashed ? '#fff8dc' : color,
      themeKind,
      kickPulse,
      ball.squashX,
      ball.squashY,
    );
  }

  private drawPaddle(
    rc: CanvasRenderingContext2D,
    space: AspectSpace,
    wx: number,
    wy: number,
    color: string,
    warmColor: string,
    themeKind: ShowThemeKind,
    rimColor: string,
    smash: number,
    smashCd: number,
    flash: number,
    kickPulse: number,
  ): void {
    const pw = Math.max(12, space.toPxR(PADDLE_W));
    const ph = space.toPxR(PADDLE_H);
    const px = space.toPxX(wx);
    const py = space.toPxY(wy) - ph * 0.5;
    const rad = pw * 0.5;

    // Fast radial glow aura behind paddle.
    rc.save();
    rc.globalCompositeOperation = 'lighter';
    const glowAlpha = smash > 0 ? 0.75 : 0.35 + flash * 0.35 + (smashCd <= 0 ? kickPulse * 0.15 : 0);
    drawGlowDot(rc, px + pw * 0.5, py + ph * 0.5, ph * 0.48, smash > 0 ? warmColor : color, glowAlpha);
    rc.restore();

    rc.save();
    drawRoundedRect(rc, px, py, pw, ph, rad);
    if (themeKind === 'showroom') {
      const grad = rc.createLinearGradient(px, py, px + pw, py);
      grad.addColorStop(0, withAlpha(color, 0.95));
      grad.addColorStop(0.45, '#ffffff');
      grad.addColorStop(1, color);
      rc.fillStyle = smash > 0 ? '#ffffff' : grad;
    } else if (themeKind === 'bloom') {
      const grad = rc.createLinearGradient(px, py, px, py + ph);
      grad.addColorStop(0, '#fff4fa');
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, withAlpha(color, 0.85));
      rc.fillStyle = smash > 0 ? '#ffffff' : grad;
    } else {
      const grad = rc.createLinearGradient(px, py, px + pw, py);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.32, color);
      grad.addColorStop(1, withAlpha(color, 0.78));
      rc.fillStyle = smash > 0 ? '#ffffff' : grad;
    }
    rc.fill();

    if (flash > 0.02) {
      rc.fillStyle = withAlpha('#ffffff', flash * 0.78);
      rc.fill();
    }

    rc.lineWidth = smash > 0 ? 2.8 : 2;
    rc.strokeStyle = smash > 0 ? warmColor : rimColor;
    rc.stroke();

    // Embedded vertical Smash Ready / Cooldown charge bar inside paddle.
    const charge = 1 - clamp(smashCd / SMASH_COOLDOWN, 0, 1);
    const barW = Math.max(3, pw * 0.28);
    const barH = ph * 0.68;
    const barX = px + (pw - barW) * 0.5;
    const barY = py + (ph - barH) * 0.5;
    drawRoundedRect(rc, barX, barY, barW, barH, barW * 0.5);
    rc.fillStyle = 'rgba(5, 8, 16, 0.72)';
    rc.fill();

    const fillH = barH * charge;
    if (fillH > 1) {
      const fillY = barY + (barH - fillH) * 0.5;
      drawRoundedRect(rc, barX, fillY, barW, fillH, barW * 0.5);
      rc.fillStyle = charge >= 0.999 ? (kickPulse > 0.45 ? '#ffffff' : warmColor) : withAlpha(warmColor, 0.55);
      rc.fill();
    }

    rc.restore();
  }

  private drawHud(
    rc: CanvasRenderingContext2D,
    w: number,
    h: number,
    minDim: number,
    frame: MiniGameContext['frame'],
    theme: ReturnType<typeof gameTheme>,
    hasPad2: boolean,
  ): void {
    const colors = theme.colors;
    const topY = Math.max(26, h * 0.055);
    const modeLabel = this.twoPlayer ? (hasPad2 ? '2P DUAL PADS' : '2P SHARED PAD · L vs R') : '1P vs BEAT AI';
    const modeFont = `700 ${Math.round(minDim * 0.02)}px ${theme.hudFont}`;
    const scoreFont = `800 ${Math.round(minDim * 0.048)}px ${theme.hudFont}`;

    rc.save();
    rc.font = modeFont;
    const modeW = Math.max(196, rc.measureText(modeLabel).width + 36);
    const modeH = Math.max(28, minDim * 0.044);
    const scoreW = Math.max(54, minDim * 0.088);
    const scoreH = Math.max(36, minDim * 0.064);
    const gap = Math.max(10, minDim * 0.018);
    rc.restore();

    drawScrimPill(rc, w * 0.5, topY, modeW, modeH, theme.border, theme.scrim);
    drawHaloText(rc, modeLabel, w * 0.5, topY, colors.white, modeFont);

    const p1X = w * 0.5 - modeW * 0.5 - scoreW * 0.5 - gap;
    const p2X = w * 0.5 + modeW * 0.5 + scoreW * 0.5 + gap;
    drawScrimPill(rc, p1X, topY, scoreW, scoreH, withAlpha(colors.primary, 0.72), theme.scrim);
    drawHaloText(rc, String(this.score1), p1X, topY + 1, colors.primary, scoreFont);

    drawScrimPill(rc, p2X, topY, scoreW, scoreH, withAlpha(colors.secondary, 0.72), theme.scrim);
    drawHaloText(rc, String(this.score2), p2X, topY + 1, colors.secondary, scoreFont);

    let subY = topY + scoreH * 0.5 + Math.max(20, minDim * 0.032);
    if (this.rally >= 4 && this.winner === 0) {
      const rallyText = `RALLY ${this.rally}x`;
      const rallyFont = `800 ${Math.round(minDim * 0.022)}px ${theme.hudFont}`;
      const rw = Math.max(118, minDim * 0.16);
      const rh = Math.max(24, minDim * 0.036);
      drawScrimPill(rc, w * 0.5, subY, rw, rh, withAlpha(colors.warm, 0.8), theme.scrim);
      drawHaloText(rc, rallyText, w * 0.5, subY, colors.warm, rallyFont);
      subY += rh + 8;
    }

    const matchPoint = this.winner === 0 && (this.score1 === WIN_SCORE - 1 || this.score2 === WIN_SCORE - 1);
    if (matchPoint) {
      const pulse = 0.65 + 0.35 * Math.sin(frame.now * 8);
      rc.save();
      rc.globalAlpha = pulse;
      const mpFont = `800 ${Math.round(minDim * 0.022)}px ${theme.titleFont}`;
      drawScrimPill(rc, w * 0.5, subY, Math.max(146, minDim * 0.2), Math.max(24, minDim * 0.036), colors.warm, theme.scrim);
      drawHaloText(rc, 'MATCH POINT', w * 0.5, subY, colors.warm, mpFont);
      rc.restore();
    }
  }

  getSummary(): MiniGameSummary {
    const mode = this.twoPlayer ? '2P' : '1P';
    return {
      score: Math.max(this.score1, this.score2),
      label: `${mode} · ${this.score1} - ${this.score2}`,
    };
  }
}
