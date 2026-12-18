/**
 * Pure sync-calibration helpers: plain-language offset nudges, lead-limit hints,
 * and persisted venue preset management.
 */

export const VISUAL_OFFSET_MIN = -150;
export const VISUAL_OFFSET_MAX = 400;
export const WLED_OFFSET_MIN = -500;
export const WLED_OFFSET_MAX = 500;
export const MAX_SYNC_PRESETS = 16;

export type SyncStep = 'preflight' | 'tap' | 'projector' | 'wled';
export type SyncFeeling = 'early' | 'late';

export interface SyncPreset {
  id: string;
  name: string;
  visualOffsetMs: number;
  wledOffsetMs: number;
}

export function clampVisualOffset(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.max(VISUAL_OFFSET_MIN, Math.min(VISUAL_OFFSET_MAX, Math.round(ms)));
}

export function clampWledOffset(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.max(WLED_OFFSET_MIN, Math.min(WLED_OFFSET_MAX, Math.round(ms)));
}

/**
 * Shift `visualOffsetMs` from a plain-language observation:
 * - `early`: flash appeared before the sound -> delay visuals (+ms)
 * - `late`: flash appeared after the sound -> advance beat-locked visuals (-ms)
 */
export function nudgeVisualOffset(currentMs: number, feeling: SyncFeeling, stepMs: number): number {
  const delta = Math.abs(stepMs) * (feeling === 'early' ? 1 : -1);
  return clampVisualOffset(currentMs + delta);
}

/**
 * Shift `wledOffsetMs` from a visual comparison against the projector:
 * - `early`: WLED flashed before the projector -> delay WLED (+ms)
 * - `late`: WLED flashed after the projector -> advance WLED (-ms)
 */
export function nudgeWledOffset(currentMs: number, feeling: SyncFeeling, stepMs: number): number {
  const delta = Math.abs(stepMs) * (feeling === 'early' ? 1 : -1);
  return clampWledOffset(currentMs + delta);
}

/** Honest note when visual offset asks for more negative lead than audio-reactive envelopes can provide. */
export function visualLeadWarning(visualOffsetMs: number): string | null {
  if (visualOffsetMs >= -50) return null;
  return (
    'Large negative visual offsets pull beat-locked cuts, strobes and stings ahead, ' +
    'but raw kick/snare pulses still wait for the projector. Check that TV/projector Game Mode is on.'
  );
}

export function normalizeSyncPresets(raw: unknown): SyncPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: SyncPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 48) : '';
    if (!name) continue;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 48)
        : `preset-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      visualOffsetMs: clampVisualOffset(typeof rec.visualOffsetMs === 'number' ? rec.visualOffsetMs : 0),
      wledOffsetMs: clampWledOffset(typeof rec.wledOffsetMs === 'number' ? rec.wledOffsetMs : 0),
    });
    if (out.length >= MAX_SYNC_PRESETS) break;
  }
  return out;
}

/** Insert or overwrite a venue preset by case-insensitive name. */
export function upsertSyncPreset(
  list: readonly SyncPreset[],
  rawName: string,
  visualOffsetMs: number,
  wledOffsetMs: number,
): SyncPreset[] {
  const name = rawName.trim().slice(0, 48);
  if (!name) return [...list];
  const key = name.toLowerCase();
  const v = clampVisualOffset(visualOffsetMs);
  const w = clampWledOffset(wledOffsetMs);
  const existing = list.findIndex((p) => p.name.toLowerCase() === key);
  if (existing >= 0) {
    return list.map((p, i) => (i === existing ? { ...p, name, visualOffsetMs: v, wledOffsetMs: w } : p));
  }
  const baseId = `preset-${key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'venue'}`;
  let id = baseId;
  let n = 2;
  while (list.some((p) => p.id === id)) {
    id = `${baseId}-${n++}`;
  }
  const next = [...list, { id, name, visualOffsetMs: v, wledOffsetMs: w }];
  return next.length > MAX_SYNC_PRESETS ? next.slice(next.length - MAX_SYNC_PRESETS) : next;
}

export function removeSyncPreset(list: readonly SyncPreset[], id: string): SyncPreset[] {
  return list.filter((p) => p.id !== id);
}
