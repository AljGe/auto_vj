/**
 * How hard the control window's live preview may draw. Both windows share one
 * GPU process, so while an output window shows the set every preview frame is
 * taken from the output's budget (and on integrated graphics adds queueing
 * latency to it): the preview then draws less often and smaller, and backs off
 * further once the output reports it is short of GPU time.
 */

export interface PreviewBudget {
  /** Draw on every `every`-th tick of the 33 ms preview timer. */
  every: number;
  /** Scene scale of the preview renderer. */
  scale: number;
}

export interface OutputHealth {
  connected: boolean;
  fps: number;
  refreshHz: number | null;
  /** The output's current scene scale, null before it reported one. */
  scale: number | null;
}

/** Output below this share of its target frame rate is short of GPU time. */
const SLOW_FPS_SHARE = 0.9;

export function previewBudget(output: OutputHealth, ceiling: number, fpsCap = 0, lowPower = false): PreviewBudget {
  if (!output.connected) return { every: 1, scale: 1 };
  const refresh = output.refreshHz !== null && output.refreshHz > 0 ? output.refreshHz : 60;
  const target = fpsCap > 0 ? Math.min(fpsCap, refresh) : refresh;
  const scaledDown = output.scale !== null && output.scale < ceiling - 0.01;
  const slow = output.fps > 0 && output.fps < target * SLOW_FPS_SHARE;
  if (lowPower) return scaledDown || slow ? { every: 6, scale: 0.4 } : { every: 4, scale: 0.5 };
  return scaledDown || slow ? { every: 3, scale: 0.5 } : { every: 2, scale: 0.75 };
}
