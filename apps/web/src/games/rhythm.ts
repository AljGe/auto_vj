/** Rhythm Hit: show-themed Stadia diamond beat catcher with musical charting, sustains, chords, and Drop Crash. */

import type { GamepadButtonName, NormalizedPad } from '../gamepad/types';
import {
  drawGlowDot,
  drawHaloText,
  drawMaterialOrb,
  drawScrimPill,
  gameTheme,
} from './types';
import type { MiniGame, MiniGameContext, MiniGameSummary, ShowTheme } from './types';

type LaneId = 0 | 1 | 2 | 3; // 0: Y (top), 1: B (right), 2: A (bottom), 3: X (left)

interface LaneSpec {
  id: LaneId;
  button: GamepadButtonName;
  alt: GamepadButtonName;
  label: string;
  angle: number;
  color: string;
}

const LANES: readonly LaneSpec[] = [
  { id: 0, button: 'y', alt: 'up', label: 'Y', angle: -Math.PI / 2, color: '#facc15' },
  { id: 1, button: 'b', alt: 'right', label: 'B', angle: 0, color: '#fb7185' },
  { id: 2, button: 'a', alt: 'down', label: 'A', angle: Math.PI / 2, color: '#4ade80' },
  { id: 3, button: 'x', alt: 'left', label: 'X', angle: Math.PI, color: '#38bdf8' },
];

interface BeatNote {
  id: number;
  lane: LaneId;
  targetBeat: number;
  holdBeats: number;
  holding: boolean;
  holdNextTickBeat: number;
  hit: boolean;
  missed: boolean;
}

interface DropCrash {
  targetBeat: number;
  spawnBeat: number;
  hit: boolean;
  missed: boolean;
}

interface HitFeedback {
  text: string;
  color: string;
  lane: LaneId;
  age: number;
  subtle?: boolean;
}

interface HitRipple {
  lane: LaneId | -1;
  color: string;
  age: number;
}

interface HitSpark {
  /** Normalized offset from compass center in `minDim` units. */
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  color: string;
  age: number;
  life: number;
  size: number;
}

const LEAD_BEATS = 2.0;
const PERFECT_SEC = 0.085;
const GOOD_SEC = 0.165;
const MASH_GUARD_SEC = 0.28;
const MAX_MISS_SEC = 0.21;
const DROP_WINDOW_SEC = 0.24;
const MIN_LANE_GAP_BEATS = 0.45;
const FALLBACK_PERIOD = 0.5;

export class RhythmGame implements MiniGame {
  readonly id = 'rhythm' as const;
  readonly name = 'Rhythm Hit';
  readonly hint = 'Hit Y / B / A / X (or D-Pad) on beat · L2/R2 on Drop Crash · Menu to switch';

  private notes: BeatNote[] = [];
  private dropCrashes: DropCrash[] = [];
  private feedbacks: HitFeedback[] = [];
  private ripples: HitRipple[] = [];
  private sparks: HitSpark[] = [];
  private nextNoteId = 1;
  private lastSpawnBeat = -1;
  private fallbackBeatTime = 0;
  private score = 0;
  private combo = 0;
  private maxCombo = 0;
  private hits = 0;
  private total = 0;
  private laneFlash = [0, 0, 0, 0];
  private laneSquash = [0, 0, 0, 0];
  private lastLaneBeat = [-99, -99, -99, -99];
  private prevShowState = -1;
  private prevDropIn = 64;
  private lastDropCrashBeat = -99;
  private spiralStep = 0;
  private feverActive = false;
  private prevTriggers: Array<{ l2: number; r2: number }> = [
    { l2: 0, r2: 0 },
    { l2: 0, r2: 0 },
  ];

  reset(): void {
    this.notes = [];
    this.dropCrashes = [];
    this.feedbacks = [];
    this.ripples = [];
    this.sparks = [];
    this.lastSpawnBeat = -1;
    this.fallbackBeatTime = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.hits = 0;
    this.total = 0;
    this.laneFlash = [0, 0, 0, 0];
    this.laneSquash = [0, 0, 0, 0];
    this.lastLaneBeat = [-99, -99, -99, -99];
    this.prevShowState = -1;
    this.prevDropIn = 64;
    this.lastDropCrashBeat = -99;
    this.spiralStep = 0;
    this.feverActive = false;
    this.prevTriggers = [
      { l2: 0, r2: 0 },
      { l2: 0, r2: 0 },
    ];
  }

  private currentBeat(ctx: MiniGameContext): { beatTime: number; period: number; beatPhase: number } {
    const f = ctx.frame;
    if (f.bpm > 30 && f.period > 0.15) {
      const phase = Number.isFinite(f.beatPhase) ? ((f.beatPhase % 1) + 1) % 1 : f.beatTime - Math.floor(f.beatTime);
      return { beatTime: f.beatTime, period: f.period, beatPhase: phase };
    }
    this.fallbackBeatTime += ctx.dt / FALLBACK_PERIOD;
    return {
      beatTime: this.fallbackBeatTime,
      period: FALLBACK_PERIOD,
      beatPhase: this.fallbackBeatTime - Math.floor(this.fallbackBeatTime),
    };
  }

  private currentMultiplier(): number {
    return this.combo >= 30 ? 8 : this.combo >= 15 ? 4 : this.combo >= 5 ? 2 : 1;
  }

  private isLaneClear(lane: LaneId, targetBeat: number, holdBeats: number): boolean {
    if (Math.abs(targetBeat - this.lastLaneBeat[lane]) < MIN_LANE_GAP_BEATS) return false;
    const newEnd = targetBeat + holdBeats;
    for (const n of this.notes) {
      if (n.lane !== lane || n.hit || n.missed) continue;
      const existingEnd = n.targetBeat + n.holdBeats;
      if (targetBeat < existingEnd + MIN_LANE_GAP_BEATS && newEnd > n.targetBeat - MIN_LANE_GAP_BEATS) {
        return false;
      }
    }
    return true;
  }

  private trySpawnNote(
    preferredLane: LaneId,
    targetBeat: number,
    holdBeats = 0,
    candidates?: readonly LaneId[],
  ): LaneId | null {
    const order: readonly LaneId[] = candidates ?? [
      preferredLane,
      ((preferredLane + 1) % 4) as LaneId,
      ((preferredLane + 3) % 4) as LaneId,
      ((preferredLane + 2) % 4) as LaneId,
    ];
    for (const lane of order) {
      if (this.isLaneClear(lane, targetBeat, holdBeats)) {
        this.lastLaneBeat[lane] = targetBeat + holdBeats;
        this.notes.push({
          id: this.nextNoteId++,
          lane,
          targetBeat,
          holdBeats,
          holding: false,
          holdNextTickBeat: targetBeat + 0.25,
          hit: false,
          missed: false,
        });
        return lane;
      }
    }
    return null;
  }

  private spawnNotesForBeat(beatInt: number, ctx: MiniGameContext): void {
    const f = ctx.frame;
    const meter = f.meter === 3 || f.meter === 4 ? f.meter : 4;
    const showState = Number.isFinite(f.state) ? f.state : 1;
    const pos = ((beatInt % meter) + meter) % meter;
    const barIdx = Math.floor(beatInt / meter);
    const isBuildup = showState === 2 || f.anticipation > 0.35;

    if (isBuildup) {
      const l0 = (this.spiralStep++ % 4) as LaneId;
      this.trySpawnNote(l0, beatInt, 0);
      const l1 = (this.spiralStep++ % 4) as LaneId;
      this.trySpawnNote(l1, beatInt + 0.5, 0);
      return;
    }

    if (showState === 0 || showState === 4) {
      // Sparse half-time phrasing with occasional 1-beat sustain ribbons.
      const activeBeat = meter === 3 ? pos === 0 || (f.energy > 0.48 && pos === 2) : pos === 0 || (pos === 2 && (f.energy > 0.35 || barIdx % 2 === 0));
      if (!activeBeat) return;
      const lane = pos === 0 ? (barIdx % 2 === 0 ? 2 : 0) : (((barIdx + pos) % 4) as LaneId);
      const holdBeats = pos === 0 && barIdx % 2 === 1 ? 1.0 : 0;
      this.trySpawnNote(lane as LaneId, beatInt, holdBeats);
      return;
    }

    // GROOVE (1), DROP (3), PEAK (5): musical phrasing + ergonomic adjacent chords.
    const anchor = (barIdx % 4 === 3 ? 0 : 2) as LaneId;
    const primary =
      pos === 0
        ? anchor
        : (((beatInt * 3 + barIdx + (pos === 1 ? 1 : 0)) % 4 + 4) % 4) as LaneId;

    const spawned = this.trySpawnNote(primary, beatInt, 0);

    if (spawned !== null && pos === 2 && (f.energy > 0.72 || showState === 5)) {
      const cw = ((spawned + 1) % 4) as LaneId;
      const ccw = ((spawned + 3) % 4) as LaneId;
      this.trySpawnNote(cw, beatInt, 0, [cw, ccw]);
    }

    const pickupBeat = meter === 3 ? pos === 2 : pos === 3;
    if (pickupBeat && (f.energy > 0.62 || showState === 5)) {
      const offLane = (((spawned ?? primary) + 1) % 4) as LaneId;
      this.trySpawnNote(offLane, beatInt + 0.5, 0);
    }
  }

  private isLaneHeld(pads: readonly NormalizedPad[], spec: LaneSpec): boolean {
    const count = Math.min(2, pads.length);
    for (let i = 0; i < count; i++) {
      const p = pads[i];
      if (p.buttons[spec.button] || p.buttons[spec.alt]) return true;
    }
    return false;
  }

  private spawnSparks(lane: LaneId | -1, color: string, count: number): void {
    const angles = lane === -1 ? [0, 1, 2, 3].map((i) => LANES[i].angle) : [LANES[lane].angle];
    for (const baseAngle of angles) {
      const ox = Math.cos(baseAngle) * 0.26;
      const oy = Math.sin(baseAngle) * 0.26;
      for (let i = 0; i < count; i++) {
        const a = baseAngle + (Math.random() - 0.5) * 2.1;
        const spd = 0.14 + Math.random() * 0.28;
        this.sparks.push({
          ox,
          oy,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          color,
          age: 0,
          life: 0.28 + Math.random() * 0.24,
          size: 0.008 + Math.random() * 0.009,
        });
      }
    }
    if (this.sparks.length > 96) {
      this.sparks.splice(0, this.sparks.length - 96);
    }
  }

  private tryHitDropCrash(beatTime: number, period: number, padIdx: number, ctx: MiniGameContext): boolean {
    let best: DropCrash | null = null;
    let bestAbs = Number.POSITIVE_INFINITY;
    for (const dc of this.dropCrashes) {
      if (dc.hit || dc.missed) continue;
      const absErr = Math.abs((beatTime - dc.targetBeat) * period);
      if (absErr <= DROP_WINDOW_SEC && absErr < bestAbs) {
        bestAbs = absErr;
        best = dc;
      }
    }
    if (!best) return false;

    best.hit = true;
    this.score += 500;
    this.hits++;
    this.total++;
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    for (let i = 0; i < 4; i++) {
      this.laneFlash[i] = 1;
      this.laneSquash[i] = 1;
    }
    this.ripples.push({ lane: -1, color: '#fde047', age: 0 });
    this.spawnSparks(-1, '#fde047', 8);
    this.feedbacks.push({ text: 'DROP +500', color: '#fde047', lane: 0, age: 0 });
    ctx.callbacks.onBurst(0.85);
    ctx.callbacks.onFlash(0.8);
    ctx.callbacks.onSting('combo');
    ctx.callbacks.onRumble(0.85, 0.9, 180, padIdx);
    ctx.callbacks.onToast?.('DROP CRASH! +500', 1.4);
    return true;
  }

  update(ctx: MiniGameContext): void {
    const dt = Math.min(0.1, Math.max(0, ctx.dt));
    const { beatTime, period } = this.currentBeat(ctx);

    for (let i = 0; i < 4; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 4.8);
      this.laneSquash[i] = Math.max(0, this.laneSquash[i] - dt * 6.5);
    }

    // Spawn upcoming beat notes LEAD_BEATS ahead (first note arrives at beatTime + 2).
    const horizon = Math.floor(beatTime + LEAD_BEATS);
    if (this.lastSpawnBeat < 0) {
      this.lastSpawnBeat = Math.floor(beatTime + 1);
    }
    while (this.lastSpawnBeat < horizon) {
      this.lastSpawnBeat++;
      this.spawnNotesForBeat(this.lastSpawnBeat, ctx);
    }

    // Spawn golden ring-wide Drop Crash on DROP entry or dropIn crossing 0.
    const showState = Number.isFinite(ctx.frame.state) ? ctx.frame.state : 1;
    const dropIn = Number.isFinite(ctx.frame.dropIn) ? ctx.frame.dropIn : 64;
    const enteredDrop = showState === 3 && this.prevShowState !== 3;
    const dropCrossed = this.prevDropIn > 0 && this.prevDropIn < 16 && dropIn <= 0;
    if ((enteredDrop || dropCrossed) && beatTime - this.lastDropCrashBeat >= 3.5) {
      this.lastDropCrashBeat = beatTime;
      this.dropCrashes.push({
        spawnBeat: beatTime,
        targetBeat: Math.ceil(beatTime + 0.75),
        hit: false,
        missed: false,
      });
    }
    this.prevShowState = showState;
    this.prevDropIn = dropIn;

    // Handle player 1 & player 2 presses (seamless 2P co-op).
    const padCount = Math.min(2, ctx.pads.length);
    for (let pIdx = 0; pIdx < padCount; pIdx++) {
      const pad = ctx.pads[pIdx];
      if (!pad) continue;
      const prevTrig = this.prevTriggers[pIdx];
      const l2Rising = pad.l2 > 0.45 && prevTrig.l2 <= 0.45;
      const r2Rising = pad.r2 > 0.45 && prevTrig.r2 <= 0.45;
      prevTrig.l2 = pad.l2;
      prevTrig.r2 = pad.r2;

      if (l2Rising || r2Rising) {
        this.tryHitDropCrash(beatTime, period, pIdx, ctx);
      }

      for (const lane of LANES) {
        if (pad.pressed[lane.button] || pad.pressed[lane.alt]) {
          this.laneFlash[lane.id] = 1;
          this.laneSquash[lane.id] = Math.max(this.laneSquash[lane.id], 0.65);
          const hitCrash = this.tryHitDropCrash(beatTime, period, pIdx, ctx);
          this.evaluateHit(lane.id, beatTime, period, pIdx, hitCrash, ctx);
        }
      }
    }

    // Advance active sustain/hold notes.
    for (const n of this.notes) {
      if (!n.holding) continue;
      const spec = LANES[n.lane];
      const endBeat = n.targetBeat + n.holdBeats;
      if (beatTime >= endBeat) {
        n.holding = false;
        n.hit = true;
        this.score += 75 * this.currentMultiplier();
        this.laneFlash[n.lane] = 1;
        this.laneSquash[n.lane] = 1;
        this.spawnSparks(n.lane, spec.color, 9);
        this.ripples.push({ lane: n.lane, color: spec.color, age: 0 });
        this.feedbacks.push({ text: 'GOOD', color: spec.color, lane: n.lane, age: 0 });
        ctx.callbacks.onBurst(0.32);
        ctx.callbacks.onRumble(0.22, 0.45, 45);
        continue;
      }
      if (!this.isLaneHeld(ctx.pads, spec) && beatTime > n.targetBeat + 0.15) {
        n.holding = false;
        n.hit = true;
        continue;
      }
      this.laneFlash[n.lane] = Math.max(this.laneFlash[n.lane], 0.72);
      if (beatTime >= n.holdNextTickBeat) {
        n.holdNextTickBeat += 0.25;
        this.score += 25 * this.currentMultiplier();
        this.spawnSparks(n.lane, spec.color, 3);
        ctx.callbacks.onRumble(0.06, 0.14, 20);
      }
    }

    // Expire missed notes and Drop Crashes.
    for (const n of this.notes) {
      if (n.hit || n.missed || n.holding) continue;
      const deltaSec = (beatTime - n.targetBeat) * period;
      if (deltaSec > MAX_MISS_SEC) {
        n.missed = true;
        this.total++;
        this.combo = 0;
        this.feedbacks.push({ text: 'MISS', color: '#f87171', lane: n.lane, age: 0 });
      }
    }
    this.notes = this.notes.filter(
      (n) => !n.hit && (!n.missed || (beatTime - n.targetBeat) * period < 0.35),
    );

    for (const dc of this.dropCrashes) {
      if (dc.hit || dc.missed) continue;
      if ((beatTime - dc.targetBeat) * period > 0.28) dc.missed = true;
    }
    this.dropCrashes = this.dropCrashes.filter((dc) => !dc.hit && !dc.missed);

    for (const fb of this.feedbacks) fb.age += dt;
    this.feedbacks = this.feedbacks.filter((fb) => fb.age < 0.65);

    for (const r of this.ripples) r.age += dt;
    this.ripples = this.ripples.filter((r) => r.age < 0.55);

    for (const s of this.sparks) {
      s.age += dt;
      s.ox += s.vx * dt;
      s.oy += s.vy * dt;
      s.vx *= 0.94;
      s.vy *= 0.94;
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);

    // Two-way show fusion: heat up WebGL bloom & subtle kick zoom during streaks >= 10.
    if (this.combo >= 10) {
      this.feverActive = true;
      ctx.callbacks.onLiveFx?.({
        bloomBoost: Math.min(0.45, (this.combo - 8) * 0.02),
        zoom: ctx.frame.kickPulse * 0.06,
      });
    } else if (this.feverActive) {
      this.feverActive = false;
      ctx.callbacks.onLiveFx?.({ bloomBoost: 0, zoom: 0 });
    }
  }

  private evaluateHit(
    lane: LaneId,
    beatTime: number,
    period: number,
    padIdx: number,
    hitCrash: boolean,
    ctx: MiniGameContext,
  ): void {
    let best: BeatNote | null = null;
    let bestDelta = 0;
    let bestAbs = Number.POSITIVE_INFINITY;
    let nearGuard = false;

    for (const n of this.notes) {
      if (n.hit || n.missed || n.holding || n.lane !== lane) continue;
      const deltaSec = (beatTime - n.targetBeat) * period;
      const errSec = Math.abs(deltaSec);
      if (errSec <= MASH_GUARD_SEC) nearGuard = true;
      if (errSec < bestAbs && errSec <= GOOD_SEC) {
        bestAbs = errSec;
        bestDelta = deltaSec;
        best = n;
      }
    }

    if (!best) {
      if (!nearGuard && !hitCrash) {
        this.feedbacks.push({
          text: 'OFF-BEAT',
          color: '#94a3b8',
          lane,
          age: 0,
          subtle: true,
        });
        if (this.combo >= 3) this.combo = 0;
      }
      return;
    }

    this.hits++;
    this.total++;
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    const mult = this.currentMultiplier();
    const perfect = bestAbs <= PERFECT_SEC;
    this.score += (perfect ? 100 : 50) * mult;

    if (best.holdBeats > 0) {
      best.holding = true;
      best.holdNextTickBeat = Math.max(beatTime, best.targetBeat) + 0.25;
    } else {
      best.hit = true;
    }

    const spec = LANES[lane];
    const label = perfect ? 'PERFECT' : bestDelta < 0 ? 'EARLY' : 'LATE';
    const fbColor = perfect ? '#fde047' : bestDelta < 0 ? '#38bdf8' : '#fb923c';

    this.laneSquash[lane] = 1;
    this.feedbacks.push({ text: label, color: fbColor, lane, age: 0 });
    this.ripples.push({ lane, color: spec.color, age: 0 });
    this.spawnSparks(lane, perfect ? '#fde047' : spec.color, perfect ? 10 : 6);
    ctx.callbacks.onBurst(perfect ? 0.45 : 0.25);
    ctx.callbacks.onRumble(perfect ? 0.25 : 0.12, perfect ? 0.55 : 0.25, 45, padIdx);

    if (this.combo === 10 || this.combo === 25 || (this.combo > 25 && this.combo % 25 === 0)) {
      ctx.callbacks.onFlash(0.65);
      ctx.callbacks.onSting('combo');
      ctx.callbacks.onRumble(0.7, 0.8, 130, padIdx);
      ctx.callbacks.onToast?.(`${this.combo}x STREAK!`, 1.1);
    }
  }

  private drawDialTheme(
    rc: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    ringR: number,
    beatTime: number,
    theme: ShowTheme,
    ctx: MiniGameContext,
  ): void {
    const { frame } = ctx;
    const pulse = 1 + frame.kickPulse * 0.08;
    const rMain = ringR * pulse;

    if (theme.kind === 'inner') {
      // Celestial astrolabe: thin golden orbital rings + rotating ecliptic ticks.
      rc.strokeStyle = 'rgba(253, 230, 138, 0.26)';
      rc.lineWidth = 1.4;
      rc.beginPath();
      rc.arc(cx, cy, ringR * 0.78, 0, Math.PI * 2);
      rc.stroke();

      rc.strokeStyle = 'rgba(253, 230, 138, 0.45)';
      rc.lineWidth = 2 + frame.kickPulse * 1.5;
      rc.beginPath();
      rc.arc(cx, cy, rMain, 0, Math.PI * 2);
      rc.stroke();

      const rot = beatTime * 0.08;
      rc.strokeStyle = 'rgba(253, 230, 138, 0.38)';
      rc.lineWidth = 1.2;
      rc.beginPath();
      rc.arc(cx, cy, rMain * 1.09, 0, Math.PI * 2);
      rc.stroke();
      for (let i = 0; i < 12; i++) {
        const a = rot + (i * Math.PI) / 6;
        const inner = rMain * (i % 3 === 0 ? 1.04 : 1.07);
        const outer = rMain * 1.12;
        rc.beginPath();
        rc.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
        rc.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
        rc.stroke();
      }
      for (const lane of LANES) {
        const sr = rMain * 1.16;
        const sx = cx + Math.cos(lane.angle) * sr;
        const sy = cy + Math.sin(lane.angle) * sr;
        drawGlowDot(rc, sx, sy, 8, '#fde68a', 0.65);
      }
      return;
    }

    if (theme.kind === 'extinct') {
      // Glossy Frutiger Aero orbital dial with specular upper highlight & segmented EQ arc.
      rc.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      rc.lineWidth = 3 + frame.kickPulse * 2.5;
      rc.beginPath();
      rc.arc(cx, cy, rMain, 0, Math.PI * 2);
      rc.stroke();

      rc.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      rc.lineWidth = 2;
      rc.beginPath();
      rc.arc(cx, cy, rMain * 0.96, -Math.PI * 0.85, -Math.PI * 0.15);
      rc.stroke();

      const segs = 24;
      const eqAmp = [frame.kickPulse, frame.mid, frame.air, frame.energy];
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2 - Math.PI / 2;
        const a1 = a0 + (Math.PI * 2) / segs * 0.62;
        const level = eqAmp[i % 4];
        const eqR = rMain * (1.08 + level * 0.08);
        rc.strokeStyle = i % 2 === 0 ? theme.colors.primary : theme.colors.accent;
        rc.globalAlpha = 0.28 + level * 0.52;
        rc.lineWidth = 3.5;
        rc.beginPath();
        rc.arc(cx, cy, eqR, a0, a1);
        rc.stroke();
      }
      rc.globalAlpha = 1;
      return;
    }

    if (theme.kind === 'bloom') {
      // Botanical calyx mandala with soft petal arcs around the target ring.
      const petals = 8;
      rc.lineWidth = 2;
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * Math.PI * 2 + Math.sin(beatTime * 0.4) * 0.04;
        const rTip = rMain * (1.13 + frame.kickPulse * 0.05);
        const aSpan = Math.PI / petals;
        rc.strokeStyle = i % 2 === 0 ? 'rgba(255, 190, 220, 0.36)' : 'rgba(255, 240, 248, 0.24)';
        rc.beginPath();
        rc.moveTo(cx + Math.cos(a - aSpan) * rMain * 0.92, cy + Math.sin(a - aSpan) * rMain * 0.92);
        rc.quadraticCurveTo(
          cx + Math.cos(a) * rTip,
          cy + Math.sin(a) * rTip,
          cx + Math.cos(a + aSpan) * rMain * 0.92,
          cy + Math.sin(a + aSpan) * rMain * 0.92,
        );
        rc.stroke();
      }
      rc.strokeStyle = 'rgba(255, 240, 248, 0.4)';
      rc.lineWidth = 2.5 + frame.kickPulse * 2;
      rc.beginPath();
      rc.arc(cx, cy, rMain, 0, Math.PI * 2);
      rc.stroke();
      return;
    }

    if (theme.kind === 'showroom') {
      // Automotive RPM tachometer dial with tick marks and glowing LED nodes.
      rc.strokeStyle = 'rgba(148, 226, 255, 0.34)';
      rc.lineWidth = 2.5;
      rc.beginPath();
      rc.arc(cx, cy, rMain, 0, Math.PI * 2);
      rc.stroke();

      const ticks = 24;
      const litCount = Math.round(4 + Math.min(1, frame.energy * 0.65 + Math.min(this.combo, 24) / 40) * (ticks - 4));
      for (let i = 0; i < ticks; i++) {
        const a = -Math.PI * 0.75 + (i / (ticks - 1)) * Math.PI * 1.5;
        const redline = i >= ticks - 5;
        const lit = i < litCount;
        const r0 = rMain * 1.04;
        const r1 = rMain * (i % 4 === 0 ? 1.13 : 1.09);
        rc.strokeStyle = redline ? '#fb7185' : lit ? theme.colors.primary : 'rgba(148, 163, 184, 0.28)';
        rc.lineWidth = i % 4 === 0 ? 2.5 : 1.5;
        rc.beginPath();
        rc.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        rc.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        rc.stroke();
        if (lit && i % 3 === 0) {
          drawGlowDot(rc, cx + Math.cos(a) * (r1 + 4), cy + Math.sin(a) * (r1 + 4), 5, redline ? '#fb7185' : theme.colors.primary, 0.75);
        }
      }
      return;
    }

    // Default orbital dial.
    rc.lineWidth = 3 + frame.kickPulse * 3;
    rc.strokeStyle = 'rgba(248, 250, 252, 0.35)';
    rc.beginPath();
    rc.arc(cx, cy, rMain, 0, Math.PI * 2);
    rc.stroke();
  }

  private drawNoteHead(
    rc: CanvasRenderingContext2D,
    nx: number,
    ny: number,
    noteRad: number,
    color: string,
    theme: ShowTheme,
    kickPulse: number,
  ): void {
    drawGlowDot(rc, nx, ny, noteRad * 1.95, color, 0.55);
    if (theme.kind === 'bloom') {
      rc.save();
      rc.globalAlpha = 0.45;
      rc.fillStyle = color;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        rc.beginPath();
        rc.ellipse(
          nx + Math.cos(a) * noteRad * 0.45,
          ny + Math.sin(a) * noteRad * 0.45,
          noteRad * 0.52,
          noteRad * 0.28,
          a,
          0,
          Math.PI * 2,
        );
        rc.fill();
      }
      rc.restore();
    }
    drawMaterialOrb(rc, nx, ny, noteRad, color, theme.kind, kickPulse);
    if (theme.kind === 'inner') {
      drawGlowDot(rc, nx, ny, noteRad * 0.6, '#fef3c7', 0.85);
    }
  }

  draw(rc: CanvasRenderingContext2D, ctx: MiniGameContext): void {
    const { width: w, height: h, frame } = ctx;
    const { beatTime, beatPhase } = this.currentBeat(ctx);
    const theme = gameTheme(frame);
    const colors = theme.colors;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const ringR = minDim * 0.26;
    const spawnR = minDim * 0.055;
    const receptorR = Math.max(20, minDim * 0.036);

    rc.save();

    // Dark vignette disk behind the compass so notes pop cleanly over bright shaders.
    const grad = rc.createRadialGradient(cx, cy, spawnR * 0.4, cx, cy, ringR * 1.5);
    grad.addColorStop(0, 'rgba(6, 8, 14, 0.62)');
    grad.addColorStop(0.75, 'rgba(6, 8, 14, 0.38)');
    grad.addColorStop(1, 'rgba(6, 8, 14, 0)');
    rc.fillStyle = grad;
    rc.beginPath();
    rc.arc(cx, cy, ringR * 1.5, 0, Math.PI * 2);
    rc.fill();

    // Themed outer dial + inner spawn hub.
    this.drawDialTheme(rc, cx, cy, ringR, beatTime, theme, ctx);

    // Expanding live beat-wave ring from center hub to outer target ring every beat.
    const waveR = spawnR + (ringR - spawnR) * beatPhase;
    const waveAlpha = (1 - beatPhase * 0.72) * (0.34 + frame.kickPulse * 0.28);
    rc.save();
    rc.globalCompositeOperation = 'lighter';
    rc.globalAlpha = waveAlpha * 0.32;
    rc.strokeStyle = colors.primary;
    rc.lineWidth = 6 - beatPhase * 2;
    rc.beginPath();
    rc.arc(cx, cy, waveR, 0, Math.PI * 2);
    rc.stroke();
    rc.globalAlpha = waveAlpha;
    rc.lineWidth = 2.2 - beatPhase * 0.8;
    rc.beginPath();
    rc.arc(cx, cy, waveR, 0, Math.PI * 2);
    rc.stroke();
    rc.restore();

    // Inner spawn hub.
    rc.lineWidth = 2;
    rc.strokeStyle = colors.primary;
    rc.beginPath();
    rc.arc(cx, cy, spawnR * (1 + frame.beat * 0.26), 0, Math.PI * 2);
    rc.stroke();

    // Guide spokes and squash-and-stretch diamond receptors.
    for (const lane of LANES) {
      const dx = Math.cos(lane.angle);
      const dy = Math.sin(lane.angle);
      const rx = cx + dx * ringR;
      const ry = cy + dy * ringR;

      rc.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      rc.lineWidth = 2;
      rc.beginPath();
      rc.moveTo(cx + dx * spawnR, cy + dy * spawnR);
      rc.lineTo(rx, ry);
      rc.stroke();

      const flash = this.laneFlash[lane.id];
      const squash = this.laneSquash[lane.id];
      if (flash > 0.04) {
        drawGlowDot(rc, rx, ry, receptorR * (1.8 + flash * 0.7), lane.color, flash * 0.6);
      }

      const baseRad = receptorR * (1 + frame.kickPulse * 0.05);
      rc.save();
      rc.translate(rx, ry);
      rc.rotate(lane.angle);
      rc.scale(1 + squash * 0.24, 1 - squash * 0.16);
      rc.fillStyle = flash > 0.05 ? lane.color : 'rgba(8, 11, 18, 0.76)';
      rc.globalAlpha = flash > 0.05 ? 0.35 + flash * 0.55 : 0.88;
      rc.beginPath();
      rc.arc(0, 0, baseRad, 0, Math.PI * 2);
      rc.fill();
      rc.globalAlpha = 1;
      rc.lineWidth = 3.2;
      rc.strokeStyle = lane.color;
      rc.stroke();
      rc.restore();

      drawHaloText(
        rc,
        lane.label,
        rx,
        ry + 1,
        '#ffffff',
        `700 ${Math.round(receptorR * 0.9)}px ${theme.hudFont}`,
      );
    }

    // Golden ring-wide Drop Crash approaching pulses.
    for (const dc of this.dropCrashes) {
      if (dc.hit || dc.missed) continue;
      const lead = Math.max(0.5, dc.targetBeat - dc.spawnBeat);
      const p = Math.min(1.15, Math.max(0, 1 - (dc.targetBeat - beatTime) / lead));
      const r = spawnR + (ringR - spawnR) * p;
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      rc.strokeStyle = '#fde047';
      rc.globalAlpha = 0.35;
      rc.lineWidth = 10;
      rc.beginPath();
      rc.arc(cx, cy, r, 0, Math.PI * 2);
      rc.stroke();
      rc.strokeStyle = '#ffffff';
      rc.globalAlpha = 0.92;
      rc.lineWidth = 3;
      rc.beginPath();
      rc.arc(cx, cy, r, 0, Math.PI * 2);
      rc.stroke();
      rc.restore();
      if (p > 0.25) {
        drawHaloText(
          rc,
          'DROP · L2 / R2',
          cx,
          cy - ringR * 0.42,
          '#fde047',
          `800 ${Math.round(minDim * 0.022)}px ${theme.hudFont}`,
        );
      }
    }

    // Glowing chord connector arcs between simultaneous notes.
    for (let i = 0; i < this.notes.length; i++) {
      const a = this.notes[i];
      if (a.hit || a.missed || a.holding) continue;
      const pa = 1 - (a.targetBeat - beatTime) / LEAD_BEATS;
      if (pa < 0 || pa > 1.1) continue;
      for (let j = i + 1; j < this.notes.length; j++) {
        const b = this.notes[j];
        if (b.hit || b.missed || b.holding) continue;
        if (Math.abs(a.targetBeat - b.targetBeat) >= 0.01) continue;
        const specA = LANES[a.lane];
        const specB = LANES[b.lane];
        let diff = specB.angle - specA.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const r = spawnR + (ringR - spawnR) * pa;
        const startA = diff >= 0 ? specA.angle : specA.angle + diff;
        const endA = diff >= 0 ? specA.angle + diff : specA.angle;
        rc.save();
        rc.globalCompositeOperation = 'lighter';
        rc.strokeStyle = colors.warm;
        rc.globalAlpha = 0.34;
        rc.lineWidth = 8;
        rc.beginPath();
        rc.arc(cx, cy, r, startA, endA);
        rc.stroke();
        rc.strokeStyle = '#fffbeb';
        rc.globalAlpha = 0.88;
        rc.lineWidth = 2.4;
        rc.beginPath();
        rc.arc(cx, cy, r, startA, endA);
        rc.stroke();
        rc.restore();
      }
    }

    // Approaching notes, motion approach tails, and sustain ribbons.
    for (const n of this.notes) {
      if (n.hit || n.missed) continue;
      const spec = LANES[n.lane];
      const dx = Math.cos(spec.angle);
      const dy = Math.sin(spec.angle);

      if (n.holdBeats > 0) {
        const headP = n.holding ? 1 : Math.min(1.06, Math.max(0, 1 - (n.targetBeat - beatTime) / LEAD_BEATS));
        const tailP = Math.min(1, Math.max(0, 1 - (n.targetBeat + n.holdBeats - beatTime) / LEAD_BEATS));
        if (headP > tailP + 0.01) {
          const rTail = spawnR + (ringR - spawnR) * tailP;
          const rHead = spawnR + (ringR - spawnR) * headP;
          rc.save();
          rc.globalCompositeOperation = 'lighter';
          rc.lineCap = 'round';
          rc.strokeStyle = spec.color;
          rc.globalAlpha = n.holding ? 0.55 : 0.32;
          rc.lineWidth = receptorR * 0.82;
          rc.beginPath();
          rc.moveTo(cx + dx * rTail, cy + dy * rTail);
          rc.lineTo(cx + dx * rHead, cy + dy * rHead);
          rc.stroke();

          rc.globalAlpha = n.holding ? 0.95 : 0.72;
          rc.lineWidth = receptorR * 0.38;
          rc.stroke();

          rc.strokeStyle = '#ffffff';
          rc.globalAlpha = n.holding ? 0.95 : 0.75;
          rc.lineWidth = receptorR * 0.14;
          rc.stroke();
          rc.restore();
        }
      }

      if (n.holding) {
        drawGlowDot(rc, cx + dx * ringR, cy + dy * ringR, receptorR * 1.8, '#ffffff', 0.65);
        continue;
      }

      const remaining = n.targetBeat - beatTime;
      const p = 1 - remaining / LEAD_BEATS;
      if (p < -0.05 || p > 1.2) continue;
      const r = spawnR + (ringR - spawnR) * p;
      const nx = cx + dx * r;
      const ny = cy + dy * r;
      const noteRad = receptorR * (0.42 + 0.48 * Math.min(1, Math.max(0, p)));

      // Tapered motion approach tail behind the note toward the hub.
      if (p > 0.04) {
        const tailR = Math.max(spawnR, r - (ringR - spawnR) * 0.24);
        const tx = cx + dx * tailR;
        const ty = cy + dy * tailR;
        const px = -dy;
        const py = dx;
        const hw = noteRad * 0.72;
        const tGrad = rc.createLinearGradient(tx, ty, nx, ny);
        tGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
        tGrad.addColorStop(1, spec.color);
        rc.save();
        rc.globalCompositeOperation = 'lighter';
        rc.globalAlpha = 0.68;
        rc.fillStyle = tGrad;
        rc.beginPath();
        rc.moveTo(tx, ty);
        rc.lineTo(nx + px * hw, ny + py * hw);
        rc.lineTo(nx - px * hw, ny - py * hw);
        rc.closePath();
        rc.fill();
        rc.restore();
      }

      this.drawNoteHead(rc, nx, ny, noteRad, spec.color, theme, frame.kickPulse);
    }

    // Hit ripples (lane-specific + ring-wide Drop Crash shockwaves).
    for (const rp of this.ripples) {
      const k = rp.age / 0.55;
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      rc.globalAlpha = Math.max(0, 1 - k);
      rc.strokeStyle = rp.color;
      if (rp.lane === -1) {
        rc.lineWidth = Math.max(2, 8 * (1 - k));
        rc.beginPath();
        rc.arc(cx, cy, ringR * (1 + k * 1.1), 0, Math.PI * 2);
        rc.stroke();
      } else {
        const spec = LANES[rp.lane];
        const rx = cx + Math.cos(spec.angle) * ringR;
        const ry = cy + Math.sin(spec.angle) * ringR;
        rc.lineWidth = Math.max(1.5, 4.5 * (1 - k));
        rc.beginPath();
        rc.arc(rx, ry, receptorR * (1 + k * 1.9), 0, Math.PI * 2);
        rc.stroke();
      }
      rc.restore();
    }

    // Particle burst sparks.
    if (this.sparks.length > 0) {
      rc.save();
      rc.globalCompositeOperation = 'lighter';
      for (const s of this.sparks) {
        const alpha = Math.max(0, 1 - s.age / s.life);
        drawGlowDot(
          rc,
          cx + s.ox * minDim,
          cy + s.oy * minDim,
          s.size * minDim * 2.2,
          s.color,
          alpha,
        );
      }
      rc.restore();
    }

    // Hit judgements on an inner diagonal arc cleanly clear of A receptor & bottom hint.
    const fbBaseR = Math.max(spawnR + minDim * 0.065, ringR - receptorR * 1.75);
    for (const fb of this.feedbacks) {
      const spec = LANES[fb.lane];
      const k = fb.age / 0.65;
      const pop = fb.age < 0.12 ? 0.55 + 0.61 * (fb.age / 0.12) : 1.16 - 0.16 * Math.min(1, (fb.age - 0.12) / 0.53);
      const alpha = fb.age > 0.36 ? Math.max(0, 1 - (fb.age - 0.36) / 0.29) : 1;
      const angle = spec.angle + 0.36;
      const r = fbBaseR - k * minDim * 0.025;
      const fx = cx + Math.cos(angle) * r;
      const fy = cy + Math.sin(angle) * r;
      const fontSize = Math.round(minDim * (fb.subtle ? 0.019 : 0.025));

      rc.save();
      rc.translate(fx, fy);
      rc.scale(pop, pop);
      rc.globalAlpha = fb.subtle ? alpha * 0.78 : alpha;
      drawHaloText(rc, fb.text, 0, 0, fb.color, `800 ${fontSize}px ${theme.hudFont}`);
      rc.restore();
    }

    // Center combo readout.
    if (this.combo >= 2) {
      const mult = this.currentMultiplier();
      drawHaloText(
        rc,
        `${this.combo}x`,
        cx,
        cy - 4,
        mult >= 4 ? colors.warm : colors.white,
        `800 ${Math.round(minDim * 0.044)}px ${theme.hudFont}`,
      );
      if (mult > 1) {
        drawHaloText(
          rc,
          `MULT ${mult}x`,
          cx,
          cy + minDim * 0.032,
          colors.primary,
          `700 ${Math.round(minDim * 0.017)}px ${theme.hudFont}`,
        );
      }
    }

    // Top HUD inside sleek frosted scrim pill.
    const bpmStr = frame.bpm > 30 ? `${Math.round(frame.bpm)} BPM` : '120 BPM';
    const acc = this.total > 0 ? `${Math.round((this.hits / this.total) * 100)}%` : '--';
    const hudText = `SCORE ${this.score}  ·  BEST ${this.maxCombo}x  ·  ${acc}  ·  ${bpmStr}`;
    const hudFont = `700 ${Math.round(minDim * 0.023)}px ${theme.hudFont}`;
    const hudY = Math.max(36, h * 0.06);
    rc.font = hudFont;
    const pillW = Math.max(minDim * 0.48, rc.measureText(hudText).width + 44);
    const pillH = Math.max(32, minDim * 0.05);
    drawScrimPill(rc, cx, hudY, pillW, pillH, theme.border, theme.scrim);
    drawHaloText(rc, hudText, cx, hudY + 1, colors.white, hudFont);

    rc.restore();
  }

  getSummary(): MiniGameSummary {
    return {
      score: this.score,
      label: `${this.score} pts · ${this.combo}x combo`,
    };
  }
}
