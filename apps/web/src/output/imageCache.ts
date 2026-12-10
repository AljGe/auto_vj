/** How much of the scene image cache the output keeps, and which set's images it loads ahead. */
import type { SceneSpec } from '@autovj/visuals';

const MiB = 1024 * 1024;

export interface ImageLimits {
  maxBytes: number;
  /** Longest side of a plain picture; 0 keeps the source size. */
  maxDim: number;
}

/** A dedicated GPU keeps full-size photos and three times the cache. */
export function imageLimits(dedicatedGpu: boolean): ImageLimits {
  return dedicatedGpu ? { maxBytes: 768 * MiB, maxDim: 0 } : { maxBytes: 256 * MiB, maxDim: 2048 };
}

/** The enabled scenes of the style set the director picks from; none when it uses the whole catalog. */
export function preloadScenes(scenes: SceneSpec[], style: string | undefined): SceneSpec[] {
  if (!style) return [];
  return scenes.filter((s) => s.enabled && (s.images?.length ?? 0) > 0 && (s.styles ?? []).includes(style));
}
