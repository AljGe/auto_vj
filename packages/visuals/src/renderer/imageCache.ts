/** Victim choice for the scene image cache: images outside the preloaded style set go first, then least recently used. */

export interface CachedImage {
  url: string;
  /** Frame counter of the last render that used it. */
  lastUsed: number;
  /** Part of the preloaded set. */
  wanted: boolean;
}

/** The image to drop among evictable ones, or null; `unwantedOnly` never picks one of the set. */
export function pickVictim(candidates: readonly CachedImage[], unwantedOnly: boolean): string | null {
  let victim: CachedImage | null = null;
  for (const c of candidates) {
    if (unwantedOnly && c.wanted) continue;
    if (!victim || (victim.wanted && !c.wanted) || (victim.wanted === c.wanted && c.lastUsed < victim.lastUsed)) victim = c;
  }
  return victim ? victim.url : null;
}
