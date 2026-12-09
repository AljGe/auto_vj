/**
 * Reduces sampled display pixels to four palette stops, ordered dark to bright.
 * The WLED bar reads its wash, chase and kick colours from the stops in that
 * order, so a scene's actual colours drive the LEDs without a second palette
 * model.
 */

import type { Palette } from '@autovj/core';

/** A frame darker than this (0..1 luma) is treated as empty, not as a colour. */
const BLACK_LUMA = 0.02;

/**
 * Averages the pixels in each luminance quartile into one stop. Returns null
 * when the frame is black (a blackout or a scene that has not drawn yet), so
 * the caller keeps the last palette instead of fading the bar to black.
 */
export function reducePalette(pixels: Uint8Array, stride = 4): Palette[] | null {
  const count = Math.floor(pixels.length / stride);
  if (count < 4) return null;
  const luma = new Float32Array(count);
  let maxL = 0;
  for (let i = 0; i < count; i++) {
    const o = i * stride;
    const l = 0.2126 * pixels[o] + 0.7152 * pixels[o + 1] + 0.0722 * pixels[o + 2];
    luma[i] = l;
    if (l > maxL) maxL = l;
  }
  if (maxL < BLACK_LUMA * 255) return null;
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => luma[a] - luma[b]);
  const stops: Palette[] = [];
  for (let q = 0; q < 4; q++) {
    const start = Math.floor((q * count) / 4);
    const end = Math.max(start + 1, Math.floor(((q + 1) * count) / 4));
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = start; i < end; i++) {
      const o = order[i] * stride;
      r += pixels[o];
      g += pixels[o + 1];
      b += pixels[o + 2];
    }
    const k = end - start;
    stops.push([r / k / 255, g / k / 255, b / k / 255]);
  }
  return stops;
}

/** Largest per-channel difference between two palettes, 0..1. */
export function paletteDelta(a: Palette[], b: Palette[]): number {
  let max = 0;
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 3; k++) {
      const d = Math.abs((a[i]?.[k] ?? 0) - (b[i]?.[k] ?? 0));
      if (d > max) max = d;
    }
  }
  return max;
}
