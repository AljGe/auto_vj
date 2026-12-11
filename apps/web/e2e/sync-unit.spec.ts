/** Pure sync-calibration unit checks, run in Node by Playwright. */
import { expect, test } from '@playwright/test';
import {
  MAX_SYNC_PRESETS,
  VISUAL_OFFSET_MAX,
  VISUAL_OFFSET_MIN,
  WLED_OFFSET_MAX,
  WLED_OFFSET_MIN,
  nudgeVisualOffset,
  nudgeWledOffset,
  normalizeSyncPresets,
  removeSyncPreset,
  upsertSyncPreset,
  visualLeadWarning,
} from '../src/control/syncCalibration';

test('visual and WLED nudges move in the intuitive direction and clamp to bounds', () => {
  // Flash feels early -> delay visuals (+ms); feels late -> advance visuals (-ms).
  expect(nudgeVisualOffset(0, 'early', 20)).toBe(20);
  expect(nudgeVisualOffset(0, 'late', 20)).toBe(-20);
  expect(nudgeVisualOffset(VISUAL_OFFSET_MAX - 5, 'early', 20)).toBe(VISUAL_OFFSET_MAX);
  expect(nudgeVisualOffset(VISUAL_OFFSET_MIN + 5, 'late', 20)).toBe(VISUAL_OFFSET_MIN);

  // WLED hits before projector -> delay WLED (+ms); after projector -> advance WLED (-ms).
  expect(nudgeWledOffset(0, 'early', 25)).toBe(25);
  expect(nudgeWledOffset(0, 'late', 25)).toBe(-25);
  expect(nudgeWledOffset(WLED_OFFSET_MAX - 10, 'early', 25)).toBe(WLED_OFFSET_MAX);
  expect(nudgeWledOffset(WLED_OFFSET_MIN + 10, 'late', 25)).toBe(WLED_OFFSET_MIN);
});

test('visualLeadWarning only triggers below -50 ms', () => {
  expect(visualLeadWarning(0)).toBeNull();
  expect(visualLeadWarning(-50)).toBeNull();
  expect(visualLeadWarning(-51)).toContain('Game Mode');
});

test('venue sync presets upsert, deduplicate by name, clamp values, cap count and remove cleanly', () => {
  let list = upsertSyncPreset([], 'Club Projector', -45, 35);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ name: 'Club Projector', visualOffsetMs: -45, wledOffsetMs: 35 });

  // Case-insensitive update replaces offsets without creating a duplicate.
  list = upsertSyncPreset(list, 'club projector', -60, 40);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ name: 'club projector', visualOffsetMs: -60, wledOffsetMs: 40 });

  // Normalize clamps out-of-range offsets and drops invalid entries.
  const norm = normalizeSyncPresets([
    { id: 'a', name: 'Bad Bounds', visualOffsetMs: -999, wledOffsetMs: 999 },
    { id: 'b', name: '   ' },
    null,
  ]);
  expect(norm).toEqual([
    { id: 'a', name: 'Bad Bounds', visualOffsetMs: VISUAL_OFFSET_MIN, wledOffsetMs: WLED_OFFSET_MAX },
  ]);

  // Capped at MAX_SYNC_PRESETS.
  let full = list;
  for (let i = 0; i < MAX_SYNC_PRESETS + 4; i++) {
    full = upsertSyncPreset(full, `Venue ${i}`, i, -i);
  }
  expect(full).toHaveLength(MAX_SYNC_PRESETS);

  const afterRemove = removeSyncPreset(list, list[0].id);
  expect(afterRemove).toEqual([]);
});
