/** Output image cache policy, run in Node by the Playwright runner: limits per GPU mode and the set preloaded. */
import { expect, test } from '@playwright/test';
import type { SceneSpec } from '@autovj/visuals';
import { imageLimits, preloadScenes } from '../src/output/imageCache';

const MiB = 1024 * 1024;

function scene(id: string, styles: string[], images: number, enabled = true): SceneSpec {
  return {
    id,
    name: id,
    tags: ['GROOVE'],
    styles,
    feedback: false,
    enabled,
    params: [],
    images: Array.from({ length: images }, (_, i) => `/landscapes/${id}-${i}.jpg`),
  } as unknown as SceneSpec;
}

test('a dedicated GPU keeps full-size photos and a three times larger cache', () => {
  expect(imageLimits(false)).toEqual({ maxBytes: 256 * MiB, maxDim: 2048 });
  expect(imageLimits(true)).toEqual({ maxBytes: 768 * MiB, maxDim: 0 });
});

test('only the enabled scenes with images of the active set are preloaded', () => {
  const scenes = [
    scene('forest', ['inner-landscape'], 3),
    scene('barren', ['inner-landscape'], 2, false),
    scene('glass', ['inner-landscape'], 0),
    scene('dog', ['dog-showroom'], 1),
    scene('both', ['dog-showroom', 'inner-landscape'], 1),
  ];
  expect(preloadScenes(scenes, 'inner-landscape').map((s) => s.id)).toEqual(['forest', 'both']);
  expect(preloadScenes(scenes, 'dog-showroom').map((s) => s.id)).toEqual(['dog', 'both']);
  // The whole catalog in play: nothing is loaded ahead.
  expect(preloadScenes(scenes, undefined)).toEqual([]);
});
