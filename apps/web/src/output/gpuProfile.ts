/**
 * Classifies the WebGL2 renderer string so visuals automatically use dedicated-GPU
 * quality (HiDPI, live dual-slot crossfades, larger image cache) on discrete GPUs
 * while keeping the beat model on faster WASM CPU, and automatically apply iGPU
 * optimizations on integrated/software GPUs.
 */

export type GpuTier = 'dedicated' | 'integrated' | 'software' | 'unknown';

const SOFTWARE_RE = /swiftshader|llvmpipe|lavapipe|basic render|software raster|mesa offscreen|microsoft basic/i;
const DEDICATED_RE =
  /nvidia|geforce|\brtx\b|\bgtx\b|quadro|tesla|titan|radeon(?:\(tm\))?\s+(?:rx|pro|r9|r7|fury|vii|vega\s+(?:56|64|frontier))|firepro|intel(?:\(r\))?\s+arc|alchemist|battlemage|apple\s+m[1-9]/i;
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
