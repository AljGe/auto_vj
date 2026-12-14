/** Audio-to-picture latency for the HUD: the measured and reported parts, and the totals they add up to. */

export interface LatencyParts {
  /** Capture before the analysis sees the audio; null when unknown (counted as 0). */
  inputMs: number | null;
  /** Age of the audio envelopes when they reach the output window, p50. */
  envAgeMs: number | null;
  /** One display refresh. */
  frameMs: number | null;
  /** Frame start to GPU completion, p50. */
  doneMs: number | null;
  visualOffsetMs: number;
  /** The frame-rate cap in fps, 0 for none: a capped output draws less often than the display refreshes. */
  fpsCap?: number;
}

export interface LatencySummary {
  /** Sound at the input to a reaction (kick, snare, level) on screen; null until the output reports. */
  reactionMs: number | null;
  /** Reactions wait for the visual offset rather than for the pipeline. */
  reactionHeld: boolean;
  /** Sound at the input to a beat-locked change on screen. */
  beatMs: number;
}

/**
 * A reaction is drawn on the first frame after the envelope arrives (half a
 * refresh on average, half the cap's interval with a cap) and reaches the screen at the first refresh after the
 * GPU finishes it, half a refresh after completion on average and never
 * sooner than one refresh. A positive visual offset holds it until `offset`
 * after the audio. Beat-locked changes run on the predicted beat grid, so they
 * appear `offset` after the audio.
 */
export function summarizeLatency(p: LatencyParts): LatencySummary {
  const input = p.inputMs ?? 0;
  let reactionMs: number | null = null;
  let reactionHeld = false;
  if (p.envAgeMs !== null && p.frameMs !== null) {
    const toScreen = p.doneMs === null ? p.frameMs : Math.max(p.frameMs, p.doneMs + 0.5 * p.frameMs);
    const drawMs = p.fpsCap && p.fpsCap > 0 ? Math.max(p.frameMs, 1000 / p.fpsCap) : p.frameMs;
    const pipeline = p.envAgeMs + 0.5 * drawMs + toScreen;
    reactionHeld = p.visualOffsetMs > pipeline;
    reactionMs = input + Math.max(pipeline, p.visualOffsetMs);
  }
  return { reactionMs, reactionHeld, beatMs: input + p.visualOffsetMs };
}

/** p50 of a sample window, or null when it is empty. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}
