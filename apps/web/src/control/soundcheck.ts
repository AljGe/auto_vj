/**
 * Soundcheck metronome for the guided Sync wizard: synthesizes a crisp 120 BPM
 * Web Audio click scheduled ~160 ms ahead so both positive and negative visual
 * offsets (-150..+400 ms) can fire on the exact same wall-clock beat grid.
 */

const BPM = 120;
const PERIOD_S = 60 / BPM;
const LOOKAHEAD_S = 0.18;
const POLL_MS = 25;

export interface SoundcheckBeat {
  /** Control-wall time (performance.now() / 1000) when the click reaches the speaker. */
  wallSec: number;
  beatIndex: number;
  periodSec: number;
  downbeat: boolean;
}

/**
 * Skips the beats a stalled pump missed instead of emitting them all at once.
 * Returns the next beat time and how many beats were skipped.
 */
export function catchUp(next: number, horizon: number, period: number): { next: number; skipped: number } {
  if (next >= horizon - period) return { next, skipped: 0 };
  const skipped = Math.floor((horizon - next) / period);
  return { next: next + skipped * period, skipped };
}

/** Map an AudioContext time to control-wall seconds (`performance.now() / 1000`). */
function contextToWallSec(ctx: AudioContext, targetCtxTime: number): number {
  if (typeof ctx.getOutputTimestamp === 'function') {
    const stamp = ctx.getOutputTimestamp();
    if (
      typeof stamp.contextTime === 'number' &&
      typeof stamp.performanceTime === 'number' &&
      stamp.contextTime > 0 &&
      stamp.performanceTime > 0
    ) {
      return stamp.performanceTime / 1000 + (targetCtxTime - stamp.contextTime);
    }
  }
  const baseLat = typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0;
  return performance.now() / 1000 + (targetCtxTime - ctx.currentTime) + baseLat;
}

export class SoundcheckClick {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private nextCtxTime = 0;
  private nextWallSec = 0;
  private useWallFallback = false;
  private beatIndex = 0;
  private running = false;
  private onBeat: ((beat: SoundcheckBeat) => void) | null = null;
  /** Silence the click while beats and their wall times keep coming (tap sync's watch steps). */
  muted = false;

  get active(): boolean {
    return this.running;
  }

  async start(onBeat: (beat: SoundcheckBeat) => void): Promise<void> {
    this.stop();
    this.onBeat = onBeat;
    this.running = true;
    this.beatIndex = 0;
    this.useWallFallback = false;

    const AudioContextCtor = window.AudioContext;
    let ctx: AudioContext | null = null;
    if (AudioContextCtor) {
      try {
        ctx = new AudioContextCtor({ latencyHint: 'interactive' });
        this.ctx = ctx;
        if (ctx.state !== 'running') {
          await Promise.race([ctx.resume().catch(() => undefined), new Promise<void>((r) => window.setTimeout(r, 250))]);
        }
      } catch {
        ctx = null;
        this.ctx = null;
      }
    }
    if (!this.running) return;
    if (!ctx || ctx.state !== 'running') {
      // No live audio output device (e.g. headless or muted system): still drive the
      // 120 BPM visual/WLED flash grid cleanly from performance.now().
      this.useWallFallback = true;
      this.nextWallSec = performance.now() / 1000 + LOOKAHEAD_S;
    } else {
      this.nextCtxTime = ctx.currentTime + LOOKAHEAD_S;
    }
    this.pump();
    this.timer = window.setInterval(() => this.pump(), POLL_MS);
  }

  stop(): void {
    this.running = false;
    this.muted = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.onBeat = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  private pump(): void {
    if (!this.running) return;
    if (this.useWallFallback || !this.ctx) {
      const horizon = performance.now() / 1000 + LOOKAHEAD_S;
      const caught = catchUp(this.nextWallSec, horizon, PERIOD_S);
      this.nextWallSec = caught.next;
      this.beatIndex += caught.skipped;
      while (this.nextWallSec <= horizon) {
        const wallSec = this.nextWallSec;
        const idx = this.beatIndex++;
        this.onBeat?.({ wallSec, beatIndex: idx, periodSec: PERIOD_S, downbeat: idx % 4 === 0 });
        this.nextWallSec += PERIOD_S;
      }
      return;
    }
    const ctx = this.ctx;
    const horizon = ctx.currentTime + LOOKAHEAD_S;
    const caught = catchUp(this.nextCtxTime, horizon, PERIOD_S);
    this.nextCtxTime = caught.next;
    this.beatIndex += caught.skipped;
    while (this.nextCtxTime <= horizon) {
      const t = this.nextCtxTime;
      const idx = this.beatIndex++;
      const downbeat = idx % 4 === 0;
      if (!this.muted) this.scheduleTone(ctx, t, downbeat);
      const wallSec = contextToWallSec(ctx, t);
      this.onBeat?.({ wallSec, beatIndex: idx, periodSec: PERIOD_S, downbeat });
      this.nextCtxTime += PERIOD_S;
    }
  }

  /** Crisp 12 ms percussive woodblock-like click: unmistakable transient, zero DC pop. */
  private scheduleTone(ctx: AudioContext, at: number, downbeat: boolean): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(downbeat ? 1760 : 1180, at);
    osc.frequency.exponentialRampToValueAtTime(downbeat ? 880 : 590, at + 0.014);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(downbeat ? 0.55 : 0.36, at + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.022);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.028);
  }
}
