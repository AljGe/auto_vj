/** Output image cache policy, run in Node by the Playwright runner: limits per GPU mode and the set preloaded. */
import { expect, test } from '@playwright/test';
import type { SceneSpec } from '@autovj/visuals';
import { classifyGpuRenderer, useDedicatedVisuals } from '../src/output/gpuProfile';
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

test('GPU tier classification separates dedicated, integrated, and software renderers', () => {
  expect(classifyGpuRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Laptop GPU Direct3D11, D3D11)')).toBe('dedicated');
  expect(classifyGpuRenderer('ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11, D3D11)')).toBe('dedicated');
  expect(classifyGpuRenderer('Apple M3 Max')).toBe('dedicated');
  expect(classifyGpuRenderer('ANGLE (Microsoft Corporation, D3D12 (Intel(R) UHD Graphics), OpenGL ES 3.0)')).toBe('integrated');
  expect(classifyGpuRenderer('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11, D3D11)')).toBe('integrated');
  expect(classifyGpuRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)')).toBe('software');
  expect(classifyGpuRenderer('llvmpipe (LLVM 19.1.7, 256 bits)')).toBe('software');
  expect(classifyGpuRenderer('')).toBe('unknown');

  // Auto-detected dedicated GPUs get full visuals even while beat analysis stays on WASM CPU.
  expect(useDedicatedVisuals('dedicated', false)).toBe(true);
  expect(useDedicatedVisuals('integrated', false)).toBe(false);
  expect(useDedicatedVisuals('software', false)).toBe(false);
  expect(useDedicatedVisuals('unknown', false)).toBe(false);
  expect(useDedicatedVisuals('integrated', true)).toBe(true);
});
