import { describe, expect, it } from 'vitest';
import type { Palette } from '@autovj/core';
import { paletteDelta, reducePalette } from '../src/renderer/sample';

function pixels(colors: Array<[number, number, number]>): Uint8Array {
  const out = new Uint8Array(colors.length * 4);
  colors.forEach(([r, g, b], i) => {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  });
  return out;
}

describe('reducePalette', () => {
  it('orders the stops from dark to bright', () => {
    const stops = reducePalette(
      pixels([
        [0, 0, 0],
        [10, 10, 10],
        [20, 20, 20],
        [30, 30, 30],
        [200, 0, 0],
        [220, 0, 0],
        [240, 0, 0],
        [255, 0, 0],
      ]),
    );
    expect(stops).not.toBeNull();
    expect(stops![0][0]).toBeLessThan(stops![3][0]);
    expect(stops![3][0]).toBeGreaterThan(0.8);
  });

  it('returns null for a black frame', () => {
    expect(reducePalette(pixels([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]))).toBeNull();
  });

  it('returns null for too few pixels', () => {
    expect(reducePalette(pixels([[255, 0, 0]]))).toBeNull();
  });
});

describe('paletteDelta', () => {
  it('measures the largest channel change', () => {
    const a: Palette[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const b: Palette[] = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0.5, 0, 0]];
    expect(paletteDelta(a, b)).toBeCloseTo(0.5, 5);
  });
});
