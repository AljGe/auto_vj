/**
 * Projector 2D overlay driving VJ live FX mapping, the four beat-synced mini-games,
 * the on-screen mode switcher, radial hit bursts, and automatic idle return to pure visuals.
 */

import type { FrameState, LiveFxInput } from '@autovj/visuals';
import { ControllerGuardrails } from '../gamepad/guardrails';
import { summarizePads } from '../gamepad/poller';
import {
  DEFAULT_CONTROLLER_SETTINGS,
  GAME_MODE_LABELS,
  GAME_MODES,
} from '../gamepad/types';
import type {
  ControllerSettings,
  ControllerStatus,
  GameModeId,
  GamepadDiscreteAction,
  NormalizedPad,
} from '../gamepad/types';
import { BlasterGame } from './blaster';
import { PongGame } from './pong';
import { RhythmGame } from './rhythm';
import { ToyboxGame } from './toybox';
import {
  drawGlowDot,
  drawHaloText,
  drawRoundedRect,
  drawScrimPill,
  gameTheme,
} from './types';
import type { MiniGame, MiniGameCallbacks, ShowTheme } from './types';

export interface GameOverlayHooks {
  onLiveFx(fx: Partial<LiveFxInput>): void;
  onClearLiveFx(immediate?: boolean): void;
  onBurst(amp: number): void;
  onAction(action: GamepadDiscreteAction): void;
  onRumble(strong: number, weak: number, durationMs: number, padIndex?: number): void;
}

interface VjRingBurst {
  age: number;
  amp: number;
}

interface HelpEntry {
  key: string;
  action: string;
  badgeColor?: string;
  locked?: boolean;
  active?: (p: NormalizedPad | undefined) => boolean;
  analog?: (p: NormalizedPad | undefined) => number;
}

const KALEIDO_SIDES = [4, 6, 8] as const;

const MODE_DESCRIPTIONS: Record<GameModeId, string> = {
  vj: 'Steer 3D worlds, kaleido, glitch & live cues',
  rhythm: '4-lane beat compass synced to live BPM',
  pong: '1P vs Beat-AI or 2P shared pad duel',
  blaster: 'Twin-stick rhythm shooter + drop bosses',
  toybox: 'Mandala light ribbons, glass orbs & vortex',
};

const GAME_LIVE_FX_KEYS = [
  'panX',
  'panY',
  'zoom',
  'hueShift',
  'kaleido',
  'chroma',
  'glitch',
  'bloomBoost',
] as const;

type GameFxKey = (typeof GAME_LIVE_FX_KEYS)[number];
type GameLiveFxBuffer = Record<GameFxKey, number>;

function emptyGameLiveFx(): GameLiveFxBuffer {
  return {
    panX: 0,
    panY: 0,
    zoom: 0,
    hueShift: 0,
    kaleido: 0,
    chroma: 0,
    glitch: 0,
    bloomBoost: 0,
  };
}

function drawModeIcon(
  rc: CanvasRenderingContext2D,
  id: GameModeId,
  cx: number,
  cy: number,
  r: number,
  color: string,
): void {
  rc.save();
  rc.translate(cx, cy);
  rc.strokeStyle = color;
  rc.fillStyle = color;
  rc.lineCap = 'round';
  rc.lineJoin = 'round';
  rc.lineWidth = Math.max(1.5, r * 0.16);

  switch (id) {
    case 'vj': {
      // Three vertical fader tracks with staggered knobs.
      const xs = [-r * 0.56, 0, r * 0.56];
      const ys = [r * 0.28, -r * 0.34, r * 0.08];
      for (let i = 0; i < 3; i++) {
        rc.beginPath();
        rc.moveTo(xs[i], -r * 0.72);
        rc.lineTo(xs[i], r * 0.72);
        rc.stroke();
        rc.beginPath();
        rc.arc(xs[i], ys[i], Math.max(2, r * 0.22), 0, Math.PI * 2);
        rc.fill();
      }
      break;
    }
    case 'rhythm': {
      // 4-point diamond compass matching the Stadia face buttons.
      const d = r * 0.74;
      rc.beginPath();
      rc.moveTo(0, -d);
      rc.lineTo(d, 0);
      rc.lineTo(0, d);
      rc.lineTo(-d, 0);
      rc.closePath();
      rc.stroke();
      const pts: [number, number][] = [
        [0, -d],
        [d, 0],
        [0, d],
        [-d, 0],
      ];
      const pip = Math.max(1.8, r * 0.2);
      for (const [px, py] of pts) {
        rc.beginPath();
        rc.arc(px, py, pip, 0, Math.PI * 2);
        rc.fill();
      }
      break;
    }
    case 'pong': {
      // Two opposing paddles and a ball.
      const px = r * 0.68;
      const ph = r * 0.48;
      rc.lineWidth = Math.max(2, r * 0.22);
      rc.beginPath();
      rc.moveTo(-px, -ph - r * 0.14);
      rc.lineTo(-px, ph - r * 0.14);
      rc.moveTo(px, -ph + r * 0.14);
      rc.lineTo(px, ph + r * 0.14);
      rc.stroke();
      rc.beginPath();
      rc.arc(r * 0.08, -r * 0.12, Math.max(2, r * 0.22), 0, Math.PI * 2);
      rc.fill();
      break;
    }
    case 'blaster': {
      // Chevron starship silhouette.
      rc.beginPath();
      rc.moveTo(0, -r * 0.84);
      rc.lineTo(r * 0.76, r * 0.68);
      rc.lineTo(0, r * 0.26);
      rc.lineTo(-r * 0.76, r * 0.68);
      rc.closePath();
      rc.stroke();
      rc.beginPath();
      rc.arc(0, -r * 0.08, Math.max(1.6, r * 0.16), 0, Math.PI * 2);
      rc.fill();
      break;
    }
    case 'toybox': {
      // 6-point sparkle / mandala.
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3 - Math.PI / 2;
        const ex = Math.cos(a) * r * 0.78;
        const ey = Math.sin(a) * r * 0.78;
        rc.beginPath();
        rc.moveTo(0, 0);
        rc.lineTo(ex, ey);
        rc.stroke();
        rc.beginPath();
        rc.arc(ex, ey, Math.max(1.4, r * 0.15), 0, Math.PI * 2);
        rc.fill();
      }
      break;
    }
  }
  rc.restore();
}

export class GameOverlay {
  private readonly rc: CanvasRenderingContext2D | null;
  private readonly games: Record<Exclude<GameModeId, 'vj'>, MiniGame>;
  private readonly guardrails = new ControllerGuardrails();
  private settings: ControllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS };
  private mode: GameModeId = 'vj';
  private switcherOpen = false;
  private switcherAnim = 0;
  private switcherVel = 0;
  private helpOpen = false;
  private switcherIdx = 0;
  private switcherIdle = 0;
  private navRepeatCd = 0;
  private kaleidoIdx = 1; // 6x default
  private strobeHeld = false;
  private toast: { text: string; age: number; dur: number } | null = null;
  private hintAge = 99;
  private hintText = '';
  private fadeAlpha = 0;
  private idleSec = 0;
  private lastActiveAt = 0;
  private prevPadCount = 0;
  private dropRumbled = false;
  private cleared = true;
  private bursts: VjRingBurst[] = [];
  private highScores = { rhythm: 0, blaster: 0 };
  private cssW = 1280;
  private cssH = 720;
  private dpr = 1;
  private lastPads: readonly NormalizedPad[] = [];
  private gameLiveFx: GameLiveFxBuffer = emptyGameLiveFx();
  private gameLiveFxSides: 4 | 6 | 8 | undefined;
  private gameLiveFxDirty = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: GameOverlayHooks,
  ) {
    this.rc = canvas.getContext('2d');
    this.games = {
      rhythm: new RhythmGame(),
      pong: new PongGame(),
      blaster: new BlasterGame(),
      toybox: new ToyboxGame(),
    };
  }

  get activeMode(): GameModeId {
    return this.mode;
  }

  get isHelpOpen(): boolean {
    return this.helpOpen;
  }

  setHelpOpen(on: boolean, notify = false): void {
    if (this.helpOpen === on) return;
    this.helpOpen = on;
    if (notify) this.hooks.onAction({ kind: 'help', on });
  }

  resize(width: number, height: number, dpr: number): void {
    this.cssW = Math.max(1, width);
    this.cssH = Math.max(1, height);
    this.dpr = Math.max(1, Math.min(2, dpr));
    const pw = Math.round(this.cssW * this.dpr);
    const ph = Math.round(this.cssH * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.cleared = false;
    }
  }

  setSettings(next: ControllerSettings): void {
    this.settings = { ...next };
    if (!this.settings.enabled) {
      this.releaseStrobe();
      this.resetGameLiveFx();
      this.hooks.onClearLiveFx(false);
      this.switcherOpen = false;
    }
    if (!this.settings.allowGames && this.mode !== 'vj') {
      this.setMode('vj', false);
    }
  }

  setMode(next: GameModeId, announce = true): void {
    if (next !== 'vj' && !this.settings.allowGames) {
      if (announce) this.showToast('Games locked by host', 1.6);
      return;
    }
    this.releaseStrobe();
    this.resetGameLiveFx();
    this.hooks.onClearLiveFx(false);
    this.switcherOpen = false;
    this.idleSec = 0;
    this.mode = next;
    if (next !== 'vj') {
      const game = this.games[next];
      game.reset();
      this.fadeAlpha = 0.05;
      this.hintText = game.hint;
      this.hintAge = 0;
    } else {
      this.fadeAlpha = 0;
      this.hintText = 'Sticks: Steer & Warp · L2: Glitch · R2: Bloom · A/B/X/Y: FX · Menu: Games';
      this.hintAge = announce ? 0 : 99;
    }
    this.hooks.onAction({ kind: 'mode', mode: next });
  }

  onDisconnect(): void {
    this.releaseStrobe();
    this.resetGameLiveFx();
    this.hooks.onClearLiveFx(false);
  }

  reset(): void {
    this.releaseStrobe();
    this.resetGameLiveFx();
    this.guardrails.reset();
    this.hooks.onClearLiveFx(true);
    this.mode = 'vj';
    this.switcherOpen = false;
    this.switcherAnim = 0;
    this.switcherVel = 0;
    this.helpOpen = false;
    this.toast = null;
    this.hintAge = 99;
    this.bursts = [];
    this.fadeAlpha = 0;
    this.idleSec = 0;
    this.dropRumbled = false;
    this.clearCanvas();
  }

  showToast(text: string, dur = 1.4): void {
    if (!this.settings.showToasts && !this.switcherOpen) return;
    this.toast = { text, age: 0, dur };
  }

  private releaseStrobe(): void {
    if (!this.strobeHeld) return;
    this.strobeHeld = false;
    this.hooks.onAction({ kind: 'strobe', on: false });
  }

  private resetGameLiveFx(): void {
    for (const k of GAME_LIVE_FX_KEYS) this.gameLiveFx[k] = 0;
    this.gameLiveFxSides = undefined;
    this.gameLiveFxDirty = false;
  }

  private emitGameLiveFx(dt: number, touched: ReadonlySet<GameFxKey>): void {
    const decay = Math.exp(-dt * 8);
    let anyNonZero = false;
    for (const k of GAME_LIVE_FX_KEYS) {
      if (!touched.has(k)) {
        this.gameLiveFx[k] *= decay;
        if (Math.abs(this.gameLiveFx[k]) < 0.004) this.gameLiveFx[k] = 0;
      }
      if (this.gameLiveFx[k] !== 0) anyNonZero = true;
    }
    const dim = 0.78 * this.fadeAlpha;
    if (anyNonZero || this.gameLiveFxDirty) {
      const payload: Partial<LiveFxInput> = { ...this.gameLiveFx, gameDim: dim };
      if (this.gameLiveFxSides !== undefined) payload.kaleidoSides = this.gameLiveFxSides;
      this.hooks.onLiveFx(payload);
      if (!anyNonZero) {
        this.gameLiveFxSides = undefined;
        this.gameLiveFxDirty = false;
      }
    } else {
      this.hooks.onLiveFx({ gameDim: dim });
    }
  }

  update(frame: FrameState, pads: readonly NormalizedPad[], nowMs: number): void {
    this.lastPads = pads;
    const dt = Math.min(0.1, Math.max(0, frame.dt > 0 ? frame.dt : 1 / 60));
    this.navRepeatCd = Math.max(0, this.navRepeatCd - dt);
    this.hintAge += dt;
    if (this.toast) {
      this.toast.age += dt;
      if (this.toast.age >= this.toast.dur) this.toast = null;
    }
    for (const b of this.bursts) b.age += dt;
    this.bursts = this.bursts.filter((b) => b.age < 0.55);

    // Smooth spring open/close transition for the mode switcher.
    const targetAnim = this.switcherOpen ? 1 : 0;
    const subSteps = dt > 0.033 ? 2 : 1;
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      const force = (targetAnim - this.switcherAnim) * 190;
      this.switcherVel = (this.switcherVel + force * subDt) * Math.exp(-subDt * 18);
      this.switcherAnim = Math.max(0, Math.min(1.08, this.switcherAnim + this.switcherVel * subDt));
    }
    if (!this.switcherOpen && this.switcherAnim < 0.01 && Math.abs(this.switcherVel) < 0.02) {
      this.switcherAnim = 0;
      this.switcherVel = 0;
    }

    const anyActivity = pads.some((p) => p.hasActivity);
    if (anyActivity) {
      this.idleSec = 0;
      this.lastActiveAt = nowMs;
    } else {
      this.idleSec += dt;
    }

    const padCount = pads.length;
    if (this.settings.enabled) {
      if (this.prevPadCount === 0 && padCount >= 1) {
        this.showToast(
          pads[0]?.isStadia ? 'STADIA CONNECTED · MENU FOR GAMES' : 'CONTROLLER CONNECTED',
          2.2,
        );
      } else if (this.prevPadCount === 1 && padCount >= 2) {
        this.showToast('PLAYER 2 JOINED!', 1.8);
        this.hooks.onRumble(0.22, 0.4, 65, 1);
      }
    }
    this.prevPadCount = padCount;

    if (!this.settings.enabled) {
      this.releaseStrobe();
      return;
    }

    if (frame.sinceDrop >= 0.15) {
      this.dropRumbled = false;
    }
    if (frame.sinceDrop < 0.08 && !this.dropRumbled) {
      this.dropRumbled = true;
      if (
        this.mode === 'vj' &&
        !this.switcherOpen &&
        padCount > 0 &&
        this.lastActiveAt > 0 &&
        nowMs - this.lastActiveAt <= 10_000
      ) {
        this.hooks.onRumble(0.35, 0.55, 90);
      }
    }

    const p0 = pads[0];

    // Toggle projector button-mapping cheat sheet via Options (...) or Assistant button.
    if (p0 && (p0.pressed.options || p0.pressed.assistant)) {
      this.setHelpOpen(!this.helpOpen, true);
      this.hooks.onRumble(0.12, 0.28, 30);
    }

    // Toggle projector mode switcher via Menu or Stadia (home) button.
    if (p0 && (p0.pressed.menu || p0.pressed.home)) {
      if (!this.settings.allowGames) {
        this.showToast('Games locked by host', 1.6);
      } else {
        this.switcherOpen = !this.switcherOpen;
        this.switcherIdle = 0;
        if (this.switcherOpen) {
          this.switcherIdx = GAME_MODES.indexOf(this.mode);
          this.releaseStrobe();
          this.hooks.onRumble(0.15, 0.35, 35);
        }
      }
    }

    if (this.switcherOpen) {
      this.switcherIdle += dt;
      if (p0) {
        const dir =
          (p0.pressed.right ? 1 : 0) -
          (p0.pressed.left ? 1 : 0) +
          (this.navRepeatCd <= 0 ? (p0.lx > 0.55 ? 1 : p0.lx < -0.55 ? -1 : 0) : 0);
        if (dir !== 0) {
          this.switcherIdx = (this.switcherIdx + dir + GAME_MODES.length) % GAME_MODES.length;
          this.switcherIdle = 0;
          this.navRepeatCd = 0.22;
          this.hooks.onRumble(0.1, 0.25, 25);
        }
        if (p0.pressed.a) {
          this.setMode(GAME_MODES[this.switcherIdx], true);
          this.hooks.onRumble(0.3, 0.5, 50);
          return;
        }
        if (p0.pressed.b) {
          this.switcherOpen = false;
        }
      }
      if (this.switcherIdle > 5.0) {
        this.switcherOpen = false;
      }
      if (this.mode !== 'vj') {
        this.emitGameLiveFx(dt, new Set());
      }
      return;
    }

    if (this.mode === 'vj') {
      this.updateVjMode(p0, frame, nowMs);
      return;
    }

    // Active mini-game: handle idle fade-out back to pure visuals.
    const timeout = this.settings.idleTimeoutSec;
    if (timeout > 0 && this.idleSec > timeout) {
      this.fadeAlpha = Math.max(0, this.fadeAlpha - dt / 1.5);
      if (this.fadeAlpha <= 0.01) {
        this.setMode('vj', false);
        return;
      }
    } else {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + dt * 3.5);
    }

    const nowSec = nowMs / 1000;
    const touched = new Set<GameFxKey>();
    const game = this.games[this.mode];
    const callbacks: MiniGameCallbacks = {
      onBurst: (amp) => this.hooks.onBurst(amp),
      onFlash: (amp) => {
        const action: GamepadDiscreteAction = { kind: 'flash', amp, source: 'game' };
        if (this.guardrails.allow(action, this.settings, frame.flashSafety, nowSec)) {
          this.hooks.onAction(action);
        }
      },
      onSting: (reason) => {
        const action: GamepadDiscreteAction = { kind: 'sting', reason };
        if (this.guardrails.allow(action, this.settings, frame.flashSafety, nowSec)) {
          this.hooks.onAction(action);
        }
      },
      onRumble: (s, w, ms, idx) => this.hooks.onRumble(s, w, ms, idx),
      onLiveFx: (fx) => {
        for (const k of GAME_LIVE_FX_KEYS) {
          const val = fx[k];
          if (typeof val === 'number' && Number.isFinite(val)) {
            this.gameLiveFx[k] = val;
            touched.add(k);
            this.gameLiveFxDirty = true;
          }
        }
        if (fx.kaleidoSides === 4 || fx.kaleidoSides === 6 || fx.kaleidoSides === 8) {
          this.gameLiveFxSides = fx.kaleidoSides;
          this.gameLiveFxDirty = true;
        }
      },
      onToast: (text, dur) => this.showToast(text, dur),
    };
    game.update({
      width: this.cssW,
      height: this.cssH,
      dt,
      now: frame.now,
      frame,
      pads,
      callbacks,
    });
    this.emitGameLiveFx(dt, touched);

    const summary = game.getSummary();
    if (this.mode === 'rhythm' && summary.score > this.highScores.rhythm) {
      this.highScores.rhythm = summary.score;
    } else if (this.mode === 'blaster' && summary.score > this.highScores.blaster) {
      this.highScores.blaster = summary.score;
    }
  }

  private updateVjMode(p0: NormalizedPad | undefined, frame: FrameState, nowMs: number): void {
    if (!p0) {
      this.releaseStrobe();
      return;
    }
    const nowSec = nowMs / 1000;
    const flashSafety = frame.flashSafety;
    const strength = this.settings.fxStrength;
    const holdKaleido = p0.buttons.r1;
    const ryUp = p0.ry < 0 ? -p0.ry : 0;
    const ryDown = p0.ry > 0 ? p0.ry : 0;
    const sides = holdKaleido ? 8 : KALEIDO_SIDES[this.kaleidoIdx];

    if (p0.pressed.left || p0.pressed.right) {
      const step = p0.pressed.right ? 1 : -1;
      this.kaleidoIdx = (this.kaleidoIdx + step + KALEIDO_SIDES.length) % KALEIDO_SIDES.length;
      this.showToast(`KALEIDO ${KALEIDO_SIDES[this.kaleidoIdx]}x`, 1.1);
    }

    if (strength > 0.01) {
      this.hooks.onLiveFx({
        panX: p0.lx * strength,
        panY: p0.ly * strength,
        zoom: ryUp * strength,
        hueShift: p0.rx * strength,
        kaleido: (holdKaleido ? 1 : ryDown) * strength,
        kaleidoSides: sides,
        chroma: p0.l2 * strength,
        glitch: p0.l2 * strength,
        bloomBoost: Math.max(p0.r2, holdKaleido ? 0.65 : 0) * strength,
      });
    } else {
      this.hooks.onClearLiveFx(false);
    }

    if (p0.pressed.a) {
      const action: GamepadDiscreteAction = { kind: 'flash', amp: 0.85, source: 'vj' };
      if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
        this.hooks.onAction(action);
        this.hooks.onBurst(0.75);
        this.bursts.push({ age: 0, amp: 0.9 });
        this.hooks.onRumble(0.45, 0.65, 70);
      }
    }
    if (p0.pressed.b) {
      const action: GamepadDiscreteAction = { kind: 'sting', reason: 'manual' };
      if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
        this.hooks.onAction(action);
        this.showToast('STING');
        this.hooks.onRumble(0.25, 0.5, 55);
      } else {
        this.showToast('COOLDOWN', 0.65);
      }
    }
    if (p0.pressed.x) {
      if (!this.settings.allowCuts) {
        this.showToast('Cuts locked by host', 1.2);
      } else {
        const action: GamepadDiscreteAction = { kind: 'cut' };
        if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
          this.hooks.onAction(action);
          this.showToast('PUNCH CUT');
          this.hooks.onRumble(0.35, 0.5, 65);
        } else {
          this.showToast('COOLDOWN', 0.65);
        }
      }
    }
    if (p0.pressed.y) {
      if (!this.settings.allowCuts) {
        this.showToast('Cuts locked by host', 1.2);
      } else {
        const action: GamepadDiscreteAction = { kind: 'style' };
        if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
          this.hooks.onAction(action);
          this.showToast('NEXT STYLE');
          this.hooks.onRumble(0.35, 0.5, 65);
        } else {
          this.showToast('COOLDOWN', 0.65);
        }
      }
    }
    if (p0.pressed.up) {
      const action: GamepadDiscreteAction = { kind: 'intensity', delta: 0.1 };
      if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
        this.hooks.onAction(action);
        this.showToast('INTENSITY +', 0.9);
      }
    }
    if (p0.pressed.down) {
      const action: GamepadDiscreteAction = { kind: 'intensity', delta: -0.1 };
      if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
        this.hooks.onAction(action);
        this.showToast('INTENSITY -', 0.9);
      }
    }
    if (p0.pressed.capture || (p0.buttons.l3 && p0.pressed.r3) || (p0.buttons.r3 && p0.pressed.l3)) {
      const action: GamepadDiscreteAction = { kind: 'hype' };
      if (this.guardrails.allow(action, this.settings, flashSafety, nowSec)) {
        this.hooks.onAction(action);
        this.hooks.onBurst(1.0);
        this.bursts.push({ age: 0, amp: 1.0 });
        this.showToast('HYPE!', 1.5);
        this.hooks.onRumble(0.85, 0.9, 160);
      } else {
        this.showToast('COOLDOWN', 0.65);
      }
    }

    if (p0.buttons.l1 && !this.strobeHeld) {
      this.strobeHeld = true;
      this.hooks.onAction({ kind: 'strobe', on: true });
    } else if (!p0.buttons.l1 && this.strobeHeld) {
      this.releaseStrobe();
    }
  }

  private clearCanvas(): void {
    if (!this.rc || this.cleared) return;
    this.rc.setTransform(1, 0, 0, 1, 0, 0);
    this.rc.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.cleared = true;
  }

  draw(frame: FrameState): void {
    const rc = this.rc;
    if (!rc) return;

    const showHint = this.hintAge < 4.5 && this.hintText.length > 0 && !this.helpOpen;
    const switcherVisible = this.switcherOpen || this.switcherAnim > 0.01;
    const needsDraw =
      this.mode !== 'vj' ||
      switcherVisible ||
      this.helpOpen ||
      this.bursts.length > 0 ||
      this.toast !== null ||
      showHint;

    if (!needsDraw) {
      this.clearCanvas();
      return;
    }

    this.cleared = false;
    rc.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    rc.clearRect(0, 0, this.cssW, this.cssH);

    const theme = gameTheme(frame);
    const colors = theme.colors;
    const minDim = Math.min(this.cssW, this.cssH);

    // Draw active mini-game.
    if (this.mode !== 'vj' && this.fadeAlpha > 0.01) {
      rc.save();
      rc.globalAlpha = this.fadeAlpha;
      const game = this.games[this.mode];
      game.draw(rc, {
        width: this.cssW,
        height: this.cssH,
        dt: frame.dt,
        now: frame.now,
        frame,
        pads: this.lastPads,
        callbacks: {
          onBurst: () => undefined,
          onFlash: () => undefined,
          onSting: () => undefined,
          onRumble: () => undefined,
        },
      });
      rc.restore();
    }

    // Draw idle auto-return countdown indicator in final 5 seconds.
    if (this.mode !== 'vj' && this.settings.idleTimeoutSec > 0) {
      const remaining = this.settings.idleTimeoutSec - this.idleSec;
      if (remaining <= 5 && remaining > 0) {
        const msg = `RETURNING TO SHOW IN ${Math.ceil(remaining)}s`;
        const fontSize = Math.round(Math.max(11, minDim * 0.016));
        const font = `700 ${fontSize}px ${theme.hudFont}`;
        rc.save();
        rc.font = font;
        const textW = rc.measureText(msg).width;
        const pillW = textW + 26;
        const pillH = Math.max(26, fontSize + 14);
        const margin = Math.max(18, minDim * 0.028);
        const cx = this.cssW - margin - pillW * 0.5;
        const cy = margin + pillH * 0.5;
        rc.globalAlpha = Math.max(0.25, this.fadeAlpha) * Math.min(1, (5.1 - remaining) * 2.5);
        drawScrimPill(rc, cx, cy, pillW, pillH, theme.border, theme.scrim);
        rc.textAlign = 'center';
        rc.textBaseline = 'middle';
        rc.fillStyle = colors.warm;
        rc.fillText(msg, cx, cy + 0.5);
        rc.restore();
      }
    }

    // Draw VJ impact bursts (double-ring chromatic/glow wave).
    for (const b of this.bursts) {
      const k = b.age / 0.55;
      const alpha = Math.max(0, 1 - k);
      const cx = this.cssW * 0.5;
      const cy = this.cssH * 0.5;
      const rOuter = k * minDim * 0.62;
      const rInner = Math.max(4, k * 0.84 * minDim * 0.62);
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      rc.globalAlpha = alpha * 0.85;
      rc.strokeStyle = colors.primary;
      rc.lineWidth = Math.max(2, alpha * 14 * b.amp);
      rc.beginPath();
      rc.arc(cx, cy, rOuter, 0, Math.PI * 2);
      rc.stroke();

      rc.globalAlpha = alpha * 0.72;
      rc.strokeStyle = colors.secondary;
      rc.lineWidth = Math.max(1.5, alpha * 9 * b.amp);
      rc.beginPath();
      rc.arc(cx, cy, rInner, 0, Math.PI * 2);
      rc.stroke();

      rc.globalAlpha = alpha * 0.42;
      rc.strokeStyle = colors.white;
      rc.lineWidth = Math.max(1, alpha * 3 * b.amp);
      rc.beginPath();
      rc.arc(cx, cy, rOuter * 0.93, 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
    }

    // Draw minimal fading control hint strip.
    if (showHint && !switcherVisible) {
      const alpha = this.hintAge > 3.5 ? Math.max(0, 1 - (this.hintAge - 3.5)) : 0.92;
      rc.save();
      rc.globalAlpha = alpha;
      drawHaloText(
        rc,
        this.hintText,
        this.cssW * 0.5,
        this.cssH - Math.max(28, this.cssH * 0.045),
        colors.white,
        `600 ${Math.round(Math.max(13, minDim * 0.02))}px ${theme.hudFont}`,
      );
      rc.restore();
    }

    // Draw brief VJ action toast (moves to top-center when the bottom-left help card is open).
    if (this.toast && !switcherVisible) {
      const remain = this.toast.dur - this.toast.age;
      const alpha = remain < 0.35 ? Math.max(0, remain / 0.35) : 1;
      const toastY = this.helpOpen
        ? this.mode === 'vj'
          ? Math.max(44, this.cssH * 0.07)
          : Math.max(96, this.cssH * 0.14)
        : this.cssH - Math.max(66, this.cssH * 0.1);
      rc.save();
      rc.globalAlpha = alpha;
      drawHaloText(
        rc,
        this.toast.text,
        this.cssW * 0.5,
        toastY,
        colors.primary,
        `700 ${Math.round(Math.max(16, minDim * 0.028))}px ${theme.hudFont}`,
      );
      rc.restore();
    }

    // Draw toggleable button mapping overlay (bottom-left, clear of center playfield & QR).
    if (this.helpOpen) {
      this.drawHelpOverlay(rc, frame, theme);
    }

    // Draw on-screen Mode Switcher pill bar.
    if (switcherVisible) {
      this.drawSwitcher(rc, theme);
    }
  }

  private helpEntries(): HelpEntry[] {
    const cs = this.settings;
    switch (this.mode) {
      case 'vj':
        return [
          { key: 'L-Stick', action: '3D Steer / Pan', active: (p) => Boolean(p && (p.lx !== 0 || p.ly !== 0)) },
          { key: 'R-Stick', action: 'Hue · Zoom · Kaleido', active: (p) => Boolean(p && (p.rx !== 0 || p.ry !== 0)) },
          { key: 'L2', action: 'Prism Glitch', active: (p) => Boolean(p && p.l2 > 0.05), analog: (p) => p?.l2 ?? 0 },
          { key: 'R2', action: 'Hyper-Bloom', active: (p) => Boolean(p && p.r2 > 0.05), analog: (p) => p?.r2 ?? 0 },
          { key: 'A', action: 'Impact Flash', badgeColor: '#4ade80', active: (p) => Boolean(p?.buttons.a) },
          { key: 'B', action: 'Fire Sting', badgeColor: '#fb7185', active: (p) => Boolean(p?.buttons.b) },
          {
            key: 'X',
            action: cs.allowCuts ? 'Punch Cut' : 'Cut (locked)',
            badgeColor: '#38bdf8',
            locked: !cs.allowCuts,
            active: (p) => Boolean(p?.buttons.x),
          },
          {
            key: 'Y',
            action: cs.allowCuts ? 'Next Style' : 'Style (locked)',
            badgeColor: '#facc15',
            locked: !cs.allowCuts,
            active: (p) => Boolean(p?.buttons.y),
          },
          { key: 'L1', action: 'Hold Beat Strobe', active: (p) => Boolean(p?.buttons.l1) },
          { key: 'R1', action: 'Hold 8x Mandala', active: (p) => Boolean(p?.buttons.r1) },
          {
            key: 'D-Pad',
            action: 'Intensity · Kaleido',
            active: (p) => Boolean(p && (p.buttons.up || p.buttons.down || p.buttons.left || p.buttons.right)),
          },
          {
            key: 'Menu',
            action: cs.allowGames ? 'Mini-Games' : 'Games (locked)',
            locked: !cs.allowGames,
            active: (p) => Boolean(p && (p.buttons.menu || p.buttons.home)),
          },
        ];
      case 'rhythm':
        return [
          { key: 'Y / ↑', action: 'Top Lane', badgeColor: '#facc15', active: (p) => Boolean(p && (p.buttons.y || p.buttons.up)) },
          { key: 'B / →', action: 'Right Lane', badgeColor: '#fb7185', active: (p) => Boolean(p && (p.buttons.b || p.buttons.right)) },
          { key: 'A / ↓', action: 'Bottom Lane', badgeColor: '#4ade80', active: (p) => Boolean(p && (p.buttons.a || p.buttons.down)) },
          { key: 'X / ←', action: 'Left Lane', badgeColor: '#38bdf8', active: (p) => Boolean(p && (p.buttons.x || p.buttons.left)) },
          { key: 'Menu', action: 'Switch Mode / Exit', active: (p) => Boolean(p && (p.buttons.menu || p.buttons.home)) },
          { key: '⋯', action: 'Hide Controls', active: (p) => Boolean(p && (p.buttons.options || p.buttons.assistant)) },
        ];
      case 'pong':
        return [
          { key: 'L-Stick', action: 'Player 1 Paddle', active: (p) => Boolean(p && Math.abs(p.ly) > 0.05) },
          { key: 'R-Stick', action: 'Player 2 (Shared)', active: (p) => Boolean(p && Math.abs(p.ry) > 0.05) },
          {
            key: 'L2 / L1',
            action: 'P1 Smash Boost',
            active: (p) => Boolean(p && (p.l2 > 0.3 || p.buttons.l1)),
            analog: (p) => p?.l2 ?? 0,
          },
          {
            key: 'R2 / R1',
            action: 'P2 Smash Boost',
            active: (p) => Boolean(p && (p.r2 > 0.3 || p.buttons.r1)),
            analog: (p) => p?.r2 ?? 0,
          },
          { key: 'X', action: 'Toggle 1P / 2P', badgeColor: '#38bdf8', active: (p) => Boolean(p?.buttons.x) },
          { key: 'A', action: 'Rematch', badgeColor: '#4ade80', active: (p) => Boolean(p?.buttons.a) },
          { key: 'Menu', action: 'Switch Mode / Exit', active: (p) => Boolean(p && (p.buttons.menu || p.buttons.home)) },
          { key: '⋯', action: 'Hide Controls', active: (p) => Boolean(p && (p.buttons.options || p.buttons.assistant)) },
        ];
      case 'blaster':
        return [
          { key: 'L-Stick', action: 'Fly Ship', active: (p) => Boolean(p && (p.lx !== 0 || p.ly !== 0)) },
          { key: 'R-Stick', action: 'Aim & Auto-Fire', active: (p) => Boolean(p && (p.rx !== 0 || p.ry !== 0)) },
          {
            key: 'A / R2',
            action: 'Fire Forward',
            badgeColor: '#4ade80',
            active: (p) => Boolean(p && (p.buttons.a || p.r2 > 0.3)),
            analog: (p) => p?.r2 ?? 0,
          },
          {
            key: 'L2 / L1',
            action: 'Beat Shockwave',
            active: (p) => Boolean(p && (p.l2 > 0.3 || p.buttons.l1)),
            analog: (p) => p?.l2 ?? 0,
          },
          { key: 'Menu', action: 'Switch Mode / Exit', active: (p) => Boolean(p && (p.buttons.menu || p.buttons.home)) },
          { key: '⋯', action: 'Hide Controls', active: (p) => Boolean(p && (p.buttons.options || p.buttons.assistant)) },
        ];
      case 'toybox':
        return [
          { key: 'L-Stick', action: 'Paint Primary Ribbon', active: (p) => Boolean(p && (p.lx !== 0 || p.ly !== 0)) },
          { key: 'R-Stick', action: 'Paint Accent Ribbon', active: (p) => Boolean(p && (p.rx !== 0 || p.ry !== 0)) },
          { key: 'A / B', action: 'Spawn Kick Orbs', badgeColor: '#4ade80', active: (p) => Boolean(p && (p.buttons.a || p.buttons.b)) },
          { key: 'R2', action: 'Beat Fireworks', active: (p) => Boolean(p && p.r2 > 0.3), analog: (p) => p?.r2 ?? 0 },
          { key: 'L2', action: 'Gravity Vortex', active: (p) => Boolean(p && p.l2 > 0.1), analog: (p) => p?.l2 ?? 0 },
          { key: 'X', action: 'Cycle Symmetry', badgeColor: '#38bdf8', active: (p) => Boolean(p?.buttons.x) },
          { key: 'Y', action: 'Wave Clear', badgeColor: '#facc15', active: (p) => Boolean(p?.buttons.y) },
          { key: 'Menu', action: 'Switch Mode / Exit', active: (p) => Boolean(p && (p.buttons.menu || p.buttons.home)) },
        ];
    }
  }

  private drawHelpOverlay(rc: CanvasRenderingContext2D, frame: FrameState, theme: ShowTheme): void {
    const w = this.cssW;
    const h = this.cssH;
    const minDim = Math.min(w, h);
    const entries = this.helpEntries();
    const p0 = this.lastPads[0];
    const colors = theme.colors;

    const cols = entries.length > 6 ? 2 : 1;
    const rows = Math.ceil(entries.length / cols);
    const scale = Math.max(0.85, Math.min(1.25, minDim / 720));
    const padX = Math.round(16 * scale);
    const padY = Math.round(14 * scale);
    const headerH = Math.round(30 * scale);
    const rowH = Math.round(26 * scale);
    const colW = Math.round(218 * scale);
    const colGap = Math.round(14 * scale);
    const boxW = Math.max(padX * 2 + cols * colW + (cols - 1) * colGap, Math.round(380 * scale));
    const boxH = padY * 2 + headerH + rows * rowH;

    const bx = Math.round(24 * scale);
    const bottomOffset =
      this.switcherOpen || this.switcherAnim > 0.1 ? Math.round(142 * scale) : Math.round(24 * scale);
    const by = Math.max(20, h - boxH - bottomOffset);

    rc.save();
    drawRoundedRect(rc, bx, by, boxW, boxH, 14);
    rc.fillStyle = 'rgba(7, 10, 18, 0.82)';
    rc.fill();
    rc.fillStyle = theme.scrim;
    rc.fill();
    rc.lineWidth = 1.5;
    rc.strokeStyle = theme.border;
    rc.stroke();

    // Header row with title, active show world badge, and hide hint.
    const titleFont = `700 ${Math.round(13 * scale)}px ${theme.titleFont}`;
    const badgeFont = `700 ${Math.round(9.5 * scale)}px ${theme.hudFont}`;
    const subFont = `500 ${Math.round(11 * scale)}px ${theme.hudFont}`;
    const headerY = by + padY + 10 * scale;
    const titleText = `${GAME_MODE_LABELS[this.mode].toUpperCase()} CONTROLS`;

    rc.font = titleFont;
    rc.textAlign = 'left';
    rc.textBaseline = 'middle';
    rc.fillStyle = colors.primary;
    rc.fillText(titleText, bx + padX, headerY);
    const titleW = rc.measureText(titleText).width;

    const worldLabel = frame.world ? `${theme.label} · ${frame.world.toUpperCase()}` : theme.label;
    rc.font = badgeFont;
    const badgeTextW = rc.measureText(worldLabel).width;
    const badgeW = badgeTextW + Math.round(12 * scale);
    const badgeH = Math.round(17 * scale);
    const badgeX = bx + padX + titleW + Math.round(10 * scale);
    drawRoundedRect(rc, badgeX, headerY - badgeH * 0.5, badgeW, badgeH, badgeH * 0.5);
    rc.fillStyle = 'rgba(255, 255, 255, 0.08)';
    rc.fill();
    rc.lineWidth = 1;
    rc.strokeStyle = theme.border;
    rc.stroke();
    rc.textAlign = 'center';
    rc.fillStyle = colors.warm;
    rc.fillText(worldLabel, badgeX + badgeW * 0.5, headerY + 0.5);

    rc.font = subFont;
    rc.textAlign = 'right';
    rc.fillStyle = 'rgba(226, 232, 240, 0.65)';
    rc.fillText('⋯ to hide', bx + boxW - padX, headerY);

    // Subtle divider.
    const divY = by + padY + headerH - 4 * scale;
    rc.strokeStyle = theme.border;
    rc.globalAlpha = 0.5;
    rc.lineWidth = 1;
    rc.beginPath();
    rc.moveTo(bx + padX, divY);
    rc.lineTo(bx + boxW - padX, divY);
    rc.stroke();
    rc.globalAlpha = 1;

    // Mapping rows.
    const keyW = Math.round(68 * scale);
    const keyH = Math.round(20 * scale);
    const keyFont = `700 ${Math.round(11 * scale)}px ${theme.hudFont}`;
    const actFont = `500 ${Math.round(12 * scale)}px ${theme.hudFont}`;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const col = Math.floor(i / rows);
      const row = i % rows;
      const x = bx + padX + col * (colW + colGap);
      const y = by + padY + headerH + row * rowH + rowH * 0.5;
      const lit = Boolean(e.active?.(p0));
      const analogVal = e.analog ? Math.max(0, Math.min(1, e.analog(p0))) : null;

      if (analogVal !== null) {
        drawRoundedRect(rc, x, y - keyH * 0.5, keyW, keyH, 6);
        rc.fillStyle = 'rgba(255, 255, 255, 0.08)';
        rc.fill();
        if (analogVal > 0.01) {
          rc.save();
          drawRoundedRect(rc, x, y - keyH * 0.5, keyW, keyH, 6);
          rc.clip();
          rc.fillStyle = e.badgeColor ?? colors.primary;
          rc.globalAlpha = 0.85;
          rc.fillRect(x, y - keyH * 0.5, keyW * analogVal, keyH);
          rc.restore();
        }
        drawRoundedRect(rc, x, y - keyH * 0.5, keyW, keyH, 6);
        rc.lineWidth = 1;
        rc.strokeStyle =
          analogVal > 0.05 ? (e.badgeColor ?? colors.primary) : 'rgba(255, 255, 255, 0.24)';
        rc.stroke();

        drawHaloText(rc, e.key, x + keyW * 0.5, y + 0.5, '#f8fafc', keyFont);
      } else {
        drawRoundedRect(rc, x, y - keyH * 0.5, keyW, keyH, 6);
        if (lit) {
          rc.fillStyle = e.badgeColor ?? colors.primary;
          rc.fill();
        } else {
          rc.fillStyle = 'rgba(255, 255, 255, 0.08)';
          rc.fill();
          rc.lineWidth = 1;
          rc.strokeStyle = e.badgeColor ? e.badgeColor : 'rgba(255, 255, 255, 0.22)';
          rc.stroke();
        }

        rc.font = keyFont;
        rc.textAlign = 'center';
        rc.textBaseline = 'middle';
        rc.fillStyle = lit ? '#070a10' : e.badgeColor ?? '#f1f5f9';
        rc.fillText(e.key, x + keyW * 0.5, y + 0.5);
      }

      rc.font = actFont;
      rc.textAlign = 'left';
      rc.textBaseline = 'middle';
      rc.fillStyle = e.locked
        ? 'rgba(148, 163, 184, 0.55)'
        : lit
          ? '#ffffff'
          : 'rgba(241, 245, 249, 0.9)';
      rc.fillText(e.action, x + keyW + Math.round(9 * scale), y + 0.5);
    }

    rc.restore();
  }

  private drawSwitcher(rc: CanvasRenderingContext2D, theme: ShowTheme): void {
    const w = this.cssW;
    const h = this.cssH;
    const minDim = Math.min(w, h);
    const colors = theme.colors;
    const anim = this.switcherAnim;
    const alpha = Math.max(0, Math.min(1, anim));
    const popScale = 0.92 + 0.08 * anim;
    const slideY = (1 - anim) * 24;

    const pillW = Math.min(144, Math.max(96, w * 0.12));
    const pillH = Math.max(54, minDim * 0.082);
    const gap = 10;
    const totalW = GAME_MODES.length * pillW + (GAME_MODES.length - 1) * gap;
    const padX = 16;
    const padY = 14;
    const footerH = 40;
    const boxW = totalW + padX * 2;
    const boxH = pillH + padY * 2 + footerH;
    const bx = (w - boxW) * 0.5;
    const by = h - boxH - Math.max(24, h * 0.05);
    const centerX = bx + boxW * 0.5;
    const centerY = by + boxH * 0.5;

    rc.save();
    rc.globalAlpha = alpha;
    rc.translate(centerX, centerY + slideY);
    rc.scale(popScale, popScale);
    rc.translate(-centerX, -centerY);

    drawRoundedRect(rc, bx, by, boxW, boxH, 16);
    rc.fillStyle = 'rgba(7, 10, 18, 0.8)';
    rc.fill();
    rc.fillStyle = theme.scrim;
    rc.fill();
    rc.lineWidth = 1.5;
    rc.strokeStyle = theme.border;
    rc.stroke();

    const startX = bx + padX;
    const py = by + padY;
    const iconR = Math.max(8, Math.min(12, pillH * 0.19));
    for (let i = 0; i < GAME_MODES.length; i++) {
      const id = GAME_MODES[i];
      const x = startX + i * (pillW + gap);
      const selected = i === this.switcherIdx;
      const current = id === this.mode;
      drawRoundedRect(rc, x, py, pillW, pillH, 11);
      if (selected) {
        rc.fillStyle = colors.primary;
        rc.fill();
        rc.save();
        rc.globalCompositeOperation = 'lighter';
        drawGlowDot(rc, x + pillW * 0.5, py + pillH * 0.36, iconR * 2.1, colors.white, 0.35);
        rc.restore();
      } else {
        rc.fillStyle = current ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.06)';
        rc.fill();
        rc.lineWidth = 1;
        rc.strokeStyle = current ? colors.primary : 'rgba(255, 255, 255, 0.14)';
        rc.stroke();
      }

      const fg = selected ? '#070a10' : '#f1f5f9';
      drawModeIcon(rc, id, x + pillW * 0.5, py + pillH * 0.35, iconR, fg);

      rc.font = `700 ${Math.round(Math.max(12, minDim * 0.018))}px ${theme.hudFont}`;
      rc.textAlign = 'center';
      rc.textBaseline = 'middle';
      rc.fillStyle = fg;
      rc.fillText(GAME_MODE_LABELS[id], x + pillW * 0.5, py + pillH * 0.75);
    }

    const activeId = GAME_MODES[this.switcherIdx] ?? 'vj';
    rc.font = `600 ${Math.round(Math.max(11.5, minDim * 0.017))}px ${theme.titleFont}`;
    rc.textAlign = 'center';
    rc.textBaseline = 'middle';
    rc.fillStyle = colors.white;
    rc.fillText(MODE_DESCRIPTIONS[activeId], w * 0.5, by + boxH - 29);

    rc.font = `600 ${Math.round(Math.max(10.5, minDim * 0.015))}px ${theme.hudFont}`;
    rc.fillStyle = 'rgba(226, 232, 240, 0.68)';
    rc.fillText('←/→   ·   A Select   ·   B Close', w * 0.5, by + boxH - 12);
    rc.restore();
  }

  getStatus(keyboardTest: boolean): ControllerStatus {
    const summary =
      this.mode === 'vj'
        ? { score: 0, label: '' }
        : this.games[this.mode].getSummary();
    return {
      pads: summarizePads(this.lastPads),
      mode: this.mode,
      switcherOpen: this.switcherOpen,
      helpOpen: this.helpOpen,
      score: summary.score,
      scoreLabel: summary.label,
      highScores: { ...this.highScores },
      keyboardTest,
      lastActiveAt: this.lastActiveAt,
    };
  }
}
