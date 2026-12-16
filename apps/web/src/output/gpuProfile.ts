/**
 * Classifies the WebGL2 renderer string so visuals automatically use dedicated-GPU
 * quality (HiDPI, live dual-slot crossfades, larger image cache) on discrete GPUs
 * while keeping the beat model on faster WASM CPU, and automatically apply iGPU
 * optimizations on integrated/software GPUs.
 */

export type GpuTier = 'dedicated' | 'integrated' | 'software' | 'unknown';

const SOFTWARE_RE = /swiftshader|llvmpipe|lavapipe|basic render|software raster|mesa offscreen|microsoft basic/i;
const DEDICATED_RE =
  /nvidia|geforce|\brtx\b|\bgtx\b|quadro|tesla|titan|radeon(?:\(tm\))?\s+(?:rx|pro|r9|r7|fury|vii|vega\s+(?:56|64|frontier))|firepro|intel(?:\(r\))?\s+arc|alchemist|battlemage|apple\s+m[1-9]|apple\s+gpu/i;
const INTEGRATED_RE =
  /intel|uhd graphics|hd graphics|iris|radeon(?:\(tm\))?\s+graphics|\b(?:610|660|680|740|760|780|880|890)m\b|mali|adreno|powervr/i;

export function classifyGpuRenderer(renderer: string): GpuTier {
  const s = renderer.trim();
  if (!s) return 'unknown';
  if (SOFTWARE_RE.test(s)) return 'software';
  if (DEDICATED_RE.test(s)) return 'dedicated';
  if (INTEGRATED_RE.test(s)) return 'integrated';
  return 'unknown';
}

/**
 * Whether output visuals should run at dedicated-GPU quality (full HiDPI, live
 * dual-slot crossfades, full-size image cache). Explicit Dedicated GPU mode
 * always enables it; otherwise auto-detected discrete GPUs get it automatically
 * while integrated/software/masked GPUs stay in low-power mode.
 */
export function useDedicatedVisuals(tier: GpuTier, dedicatedOverride: boolean): boolean {
  return dedicatedOverride || tier === 'dedicated';
}

/** Most canvas pixels a tier draws: the composite runs at canvas size, so it is the fixed per-frame cost. */
const MAX_CANVAS_PIXELS: Record<GpuTier, number> = {
  dedicated: Number.POSITIVE_INFINITY,
  integrated: 1920 * 1080,
  unknown: 1920 * 1080,
  software: 640 * 360,
};

/**
 * Device pixel ratio for the output canvas. Dedicated visuals keep HiDPI; other
 * tiers draw at most one canvas pixel per CSS pixel and at most their pixel
 * budget (a 4K projector on integrated graphics composites at 1080p and is
 * scaled by the browser; software rendering composites at 640x360).
 */
export function canvasDpr(tier: GpuTier, dedicated: boolean, cssW: number, cssH: number, rawDpr: number): number {
  if (dedicated) return rawDpr;
  const area = Math.max(1, cssW * cssH);
  return Math.min(rawDpr, 1, Math.sqrt(MAX_CANVAS_PIXELS[tier] / area));
}

/**
 * Frames the output may have on the GPU at once. One keeps an integrated GPU's
 * command queue, and with it the reaction latency, short. A discrete GPU in a
 * hybrid laptop idles between frames at one, the driver keeps it at its lowest
 * clocks and heavy scenes miss every other refresh, so it gets two.
 */
export function gpuFramesInFlight(dedicated: boolean): number {
  return dedicated ? 2 : 1;
}

/** Frame-rate cap applied when the user set none: software rendering shares the CPU with the beat model. */
export function defaultFpsCap(tier: GpuTier): number {
  return tier === 'software' ? 30 : 0;
}
