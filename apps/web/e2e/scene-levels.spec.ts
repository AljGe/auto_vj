/**
 * Scene levels: every live scene runs in its preview tile on the synthetic 124 BPM groove
 * (no audio source, so the director's state does not leak in) and no scene sits far off
 * its style set's brightness.
 */
import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { BUILT_IN_SCENES } from '../../../packages/visuals/src/scenes/builtin';

/** Largest allowed ratio between a scene's mean luma and its set's median, either way. */
const MAX_RATIO = 2.5;
const SAMPLES = 6;

interface Level {
  id: string;
  set: string;
  luma: number;
  sat: number;
  black: number;
  clip: number;
}

test('every live scene sits within its set brightness band', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.locator('.tile').first()).toBeVisible({ timeout: 90_000 });
  expect(await page.evaluate(() => document.body.dataset.source)).not.toBe('demo');

  const live = BUILT_IN_SCENES.filter((s) => s.enabled && !s.archived);
  const levels: Level[] = [];
  for (const scene of live) {
    const tile = page.locator(`.tile[data-scene="${scene.id}"]`);
    await tile.scrollIntoViewIfNeeded();
    await tile.locator('.thumb').hover();
    const canvas = tile.locator('canvas');
    // Splat scenes fetch their .spz first; wait until the tile shows something.
    await expect
      .poll(() => canvas.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
        return s / (d.length / 4);
      }), { timeout: 60_000 })
      .toBeGreaterThan(1);
    await page.waitForTimeout(800);
    const sum = { luma: 0, sat: 0, black: 0, clip: 0 };
    for (let k = 0; k < SAMPLES; k++) {
      const m = await canvas.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
        let luma = 0, sat = 0, black = 0, clip = 0;
        const n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
          const l = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          luma += l;
          sat += mx > 0 ? (mx - mn) / mx : 0;
          if (mx < 0.06) black++;
          if (mx > 0.97) clip++;
        }
        return { luma: luma / n, sat: sat / n, black: black / n, clip: clip / n };
      });
      sum.luma += m.luma; sum.sat += m.sat; sum.black += m.black; sum.clip += m.clip;
      await page.waitForTimeout(250);
    }
    levels.push({
      id: scene.id,
      set: scene.styles![0],
      luma: +(sum.luma / SAMPLES).toFixed(4),
      sat: +(sum.sat / SAMPLES).toFixed(3),
      black: +(sum.black / SAMPLES).toFixed(3),
      clip: +(sum.clip / SAMPLES).toFixed(4),
    });
  }

  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const sets = [...new Set(levels.map((l) => l.set))];
  const medians = Object.fromEntries(sets.map((set) => [set, median(levels.filter((l) => l.set === set).map((l) => l.luma))]));
  const report = levels.map((l) => ({ ...l, ratio: +(l.luma / medians[l.set]).toFixed(2) }));
  mkdirSync('e2e-artifacts', { recursive: true });
  writeFileSync('e2e-artifacts/scene-levels.json', JSON.stringify({ medians, scenes: report }, null, 1));

  for (const l of report) {
    expect(l.ratio, `${l.id} vs ${l.set} median`).toBeLessThanOrEqual(MAX_RATIO);
    expect(l.ratio, `${l.id} vs ${l.set} median`).toBeGreaterThanOrEqual(1 / MAX_RATIO);
  }
});
