/**
 * Turns output and analysis statistics into warnings for the HUD. A condition
 * has to hold for `HOLD_S` before it is shown (a cut or a compile stall is not
 * a slow machine) and clears as soon as it stops.
 */

/** The model's frame budget: 50 frames a second. */
export const STEP_BUDGET_MS = 20;
const HOLD_S = 4;
/** Output below this share of its target frame rate counts as slow. */
const SLOW_FPS_SHARE = 0.85;
/** Highest target the warning holds the output to: above it adaptive resolution trades sharpness for frames. */
const SMOOTH_FPS = 60;
/** Beats announced later than this (ms after they sound) are flagged. */
const LATE_LEAD_MS = -20;

export interface PerfInput {
  output: { connected: boolean; fps: number; refreshHz: number | null; scale: number | null };
  stat: { stepMsP95: number; leadMsP50: number; backlog: number } | null;
  /** Analysis is running on live input (lead and step mean nothing otherwise). */
  analysing: boolean;
  fpsCap: number;
  renderAuto: boolean;
  beatModel: string;
  gpuMode: string;
}

export interface PerfWarning {
  id: 'output' | 'model' | 'lead';
  text: string;
}

export class PerfWatch {
  private readonly since = new Map<PerfWarning['id'], number>();

  update(input: PerfInput, nowS: number): PerfWarning[] {
    const now = candidates(input);
    for (const id of [...this.since.keys()]) if (!now.some((w) => w.id === id)) this.since.delete(id);
    return now.filter((w) => {
      const start = this.since.get(w.id) ?? nowS;
      this.since.set(w.id, start);
      return nowS - start >= HOLD_S;
    });
  }
}

function candidates(i: PerfInput): PerfWarning[] {
  const out: PerfWarning[] = [];
  const o = i.output;
  if (o.connected && o.refreshHz !== null && o.refreshHz > 0) {
    const target = Math.min(i.fpsCap > 0 ? i.fpsCap : o.refreshHz, o.refreshHz, SMOOTH_FPS);
    if (o.fps < target * SLOW_FPS_SHARE) {
      const atFloor = o.scale !== null && o.scale <= 0.5 + 1e-6;
      const advice = !i.renderAuto
        ? 'Turn on Adaptive resolution or lower the render scale.'
        : atFloor
          ? i.fpsCap === 0 || i.fpsCap > 30
            ? 'The scene scale is already at its floor: cap the frame rate at 30, close other GPU-heavy apps, or plug the laptop in.'
            : 'The scene scale is already at its floor: the scenes in use are too heavy for this GPU, or the CPU is busy.'
          : 'Adaptive resolution is lowering the scene scale.';
      out.push({ id: 'output', text: `Output runs at ${o.fps} of ${target} fps. ${advice}` });
    }
  }
  const s = i.stat;
  if (i.analysing && s) {
    if (s.stepMsP95 > STEP_BUDGET_MS || s.backlog > 0) {
      const advice =
        i.beatModel === 'zero'
          ? 'Close other heavy tabs or apps.'
          : i.gpuMode === 'dedicated'
            ? 'Use the Zero model.'
            : 'Use the Zero model, or Dedicated GPU mode.';
      out.push({
        id: 'model',
        text: `The beat model needs ${s.stepMsP95.toFixed(1)} ms a step of a ${STEP_BUDGET_MS} ms budget: beats arrive late and audio gets dropped. ${advice}`,
      });
    }
    if (s.leadMsP50 < LATE_LEAD_MS) {
      const why =
        i.beatModel === 'zero'
          ? 'The analysis is falling behind.'
          : 'Live and Large look one frame ahead instead of three, so they report beats about 40 ms later than Zero even with no load.';
      out.push({
        id: 'lead',
        text: `Beats are reported ${Math.round(-s.leadMsP50)} ms after they sound, so beat-locked cuts land late; the Visual offset cannot make up for it. ${why}`,
      });
    }
  }
  return out;
}
