import { describe, expect, it } from 'vitest';
import { STYLE_SETS } from '@autovj/core';
import { detectParams, wrapScene } from '../src/importShaders';
import { BLOOM_PREFILTER, COMPOSITE } from '../src/renderer/passes';
import { SCENE_UNIFORMS, SHADER_HEADER } from '../src/shaderProtocol';
import { BUILT_IN_SCENES } from '../src/scenes';

/** The renderer passes that run pow() on scene colour. */
const PASSES = [
  ['bloom-prefilter', BLOOM_PREFILTER],
  ['composite', COMPOSITE],
] as const;

const BODY = `uniform float uParam3;
// uniform float uParam7;
uniform float uParam0, uParam1;
uniform   highp float
  uParam3 ;
uniform float uParam9;
uniform float mine;
void mainImage(out vec4 c, in vec2 p) { c = vec4(uParam0, uParam1, uParam3, mine); }`;

describe('detectParams', () => {
  it('finds one slider per declared uParamN, ordered by N and bound to N', () => {
    const params = detectParams(BODY);
    expect(params.map((p) => p.index)).toEqual([0, 1, 3]);
    expect(params.map((p) => p.label)).toEqual(['Param 0', 'Param 1', 'Param 3']);
    for (const p of params) expect(p).toMatchObject({ min: 0, max: 1, default: 0.5 });
  });

  it('returns nothing for a plain Shadertoy body', () => {
    expect(detectParams('void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }')).toEqual([]);
  });
});

describe('wrapScene', () => {
  it('maps uParamN onto uParams[N] and removes the pasted declarations', () => {
    const wrapped = wrapScene(BODY);
    for (let n = 0; n < 8; n++) expect(SHADER_HEADER).toContain(`#define uParam${n} uParams[${n}]`);
    const body = wrapped.slice(SHADER_HEADER.length);
    expect(body).not.toMatch(/uniform\s+(highp\s+)?float\s+uParam[0-7]/);
    expect(body).toContain('uniform float uParam9;');
    expect(body).toContain('uniform float mine;');
    expect(body).toContain('c = vec4(uParam0, uParam1, uParam3, mine);');
  });

  it('keeps the line count so compile-log line numbers still match', () => {
    const lines = (text: string) => text.split('\n').length;
    expect(lines(wrapScene(BODY))).toBe(lines(wrapScene('')) + lines(BODY) - 1);
  });

  it('removes declarations with initializers and blanks commented ones', () => {
    const source = `uniform float uParam0 = 0.5;
// uniform float uParam1 = 0.25;
/* uniform float uParam2; */
uniform float uParam3 = 1.0, uParam4 = 0.0;
void mainImage(out vec4 c, in vec2 p) { c = vec4(uParam0, uParam3, uParam4, 1.0); }`;
    const body = wrapScene(source).slice(SHADER_HEADER.length);
    expect(body).not.toMatch(/uniform\s+float\s+uParam[0-7]/);
    // Comments are blanked, not removed, so compile-log line numbers still match.
    expect(body.split('\n').length).toBe(wrapScene('').slice(SHADER_HEADER.length).split('\n').length + source.split('\n').length - 1);
    expect(detectParams(source).map((p) => p.index)).toEqual([0, 3, 4]);
  });

  it('declares every uniform the renderer sets', () => {
    for (const name of SCENE_UNIFORMS) expect(SHADER_HEADER).toMatch(new RegExp(`uniform \\w+ ${name}(\\[\\d\\])?;`));
  });
});

describe('built-in scenes', () => {
  it('ships at least fifteen, with unique ids and one to four 0..1 params each', () => {
    expect(BUILT_IN_SCENES.length).toBeGreaterThanOrEqual(15);
    expect(new Set(BUILT_IN_SCENES.map((s) => s.id)).size).toBe(BUILT_IN_SCENES.length);
    for (const scene of BUILT_IN_SCENES) {
      expect(scene.params.length).toBeGreaterThanOrEqual(1);
      expect(scene.params.length).toBeLessThanOrEqual(4);
      scene.params.forEach((p, i) => {
        expect(p.min).toBe(0);
        expect(p.max).toBe(1);
        expect(p.default).toBeGreaterThanOrEqual(0);
        expect(p.default).toBeLessThanOrEqual(1);
        // A rate reads the frozen copy; every other use reads the live slider.
        // The renderer reads dog-reveal's Reverse slider for video scrubbing.
        if (!scene.splat && !(scene.id === 'dog-reveal' && p.label === 'Reverse')) {
          const k = p.index ?? i;
          const used =
            scene.source!.includes(`uParams[${k}]`) || scene.source!.includes(`uRateParams.${'xyzw'[k]}`);
          expect(used, `${scene.id} param ${i}`).toBe(true);
        }
      });
      if (scene.splat) {
        expect(scene.splat.url).toMatch(/\.spz$/);
        continue;
      }
      expect(scene.source).toContain('void mainImage');
      // iChannel0 is the previous frame, or a fourth image in a scene without feedback.
      const fourthImage = !scene.feedback && (scene.images?.length ?? 0) >= 4;
      expect(scene.feedback || fourthImage).toBe(scene.source!.includes('iChannel0'));
    }
  });

  it('never multiplies a clock by a changing rate', () => {
    for (const scene of BUILT_IN_SCENES) {
      if (scene.source === undefined) continue;
      expect(scene.source).not.toMatch(/uSceneTime\s*\*\s*\([^)]*u(Energy|Tension|Kick|Mid|Air|Snare)/);
    }
  });

  it('freezes every scene rate in uRateParams', () => {
    // A rate read from uParams would change mid-scene when the slider moves.
    const ids = ['nebula', 'corridor', 'deep', 'bloom-3d', 'petal-morph', 'petal-garden', 'bloom-prism'];
    for (const id of ids) {
      const scene = BUILT_IN_SCENES.find((s) => s.id === id);
      expect(scene?.source, id).toContain('uRateParams');
    }
  });

  it('covers every director state with at least three live scenes in every live set', () => {
    const live = BUILT_IN_SCENES.filter((s) => s.enabled && !s.archived);
    const sets = new Set(live.flatMap((s) => s.styles ?? []));
    for (const state of ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'COOLDOWN', 'PEAK'] as const) {
      expect(live.filter((s) => s.tags.includes(state)).length).toBeGreaterThanOrEqual(3);
      for (const set of sets) {
        expect(live.filter((s) => s.styles?.includes(set) && s.tags.includes(state)).length, `${set} ${state}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('never takes pow() of a base that can be zero or negative', () => {
    // pow(x, e) is undefined for x < 0 and NaN at x = 0 with a negative
    // exponent; every base must be lifted by max(..., 1e-6) or be a literal.
    const unsafe = /pow\(\s*(?!max\(|10\.0\b)/g;
    const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const sources = [
      ...BUILT_IN_SCENES.filter((s) => s.source !== undefined).map((s) => [s.id, s.source!] as const),
      ...PASSES,
    ];
    for (const [id, raw] of sources) {
      const source = code(raw);
      for (const match of source.matchAll(unsafe)) {
        const base = source.slice(match.index!, match.index! + 80);
        expect(base, `${id}: ${base}`).toMatch(/^pow\(\s*(max\(|10\.0\b)/);
      }
    }
  });

  it('never squares a signed expression with pow()', () => {
    for (const scene of BUILT_IN_SCENES) {
      if (scene.source !== undefined) expect(scene.source).not.toMatch(/exp\(\s*-\s*pow\(/);
    }
    for (const [, source] of PASSES) expect(source).not.toMatch(/exp\(\s*-\s*pow\(/);
  });

  it('ships the cut scenes switched off, the retired ones archived, and every live scene in one defined set', () => {
    const byId = new Map(BUILT_IN_SCENES.map((s) => [s.id, s]));
    const depthscapes = ['forest-moon', 'rainbow-stag', 'barren', 'megalodon', 'fallen-rex', 'suburb-portal', 'ridge-omen', 'lake-portal', 'meadow-veil', 'ashen-grove', 'road-apparition'];
    expect(BUILT_IN_SCENES.filter((s) => s.archived).map((s) => s.id).sort()).toEqual(
      [
        ...depthscapes,
        'blocks',
        'burst-particles',
        'corridor',
        'deep',
        'fracture',
        'homepage',
        'ink-flow',
        'kaleido-feedback',
        'laser-fans',
        'memphis',
        'nebula',
        'omen',
        'portal',
        'ridgeline',
        'riser-rings',
        'starfield-warp',
        'tunnel',
      ].sort(),
    );
    expect(BUILT_IN_SCENES.filter((s) => !s.enabled && !s.archived).map((s) => s.id)).toEqual([]);
    for (const id of depthscapes) {
      expect(byId.get(`${id}-3d`)?.enabled, id).toBe(true);
      expect(byId.get(`${id}-3d`)?.archived, id).toBeFalsy();
    }
    for (const id of ['hyperbloom', 'superbloom', 'bloom-3d', 'petal-morph', 'petal-garden', 'bloom-vortex', 'bloom-prism', 'bloom-chain']) {
      expect(byId.get(id)?.styles, id).toEqual(['bloom']);
    }
    for (const id of ['optik', 'plasma', 'meteor-season', 'glass-rex']) expect(byId.get(id)?.styles, id).toEqual(['extinct']);
    for (const scene of BUILT_IN_SCENES) {
      if (!scene.enabled || scene.archived) continue;
      expect(scene.styles, scene.id).toHaveLength(1);
      expect(STYLE_SETS.some((set) => set.id === scene.styles![0]), scene.id).toBe(true);
      expect(['fossil-record', 'light-lab', 'warehouse'], scene.id).not.toContain(scene.styles![0]);
    }
  });

  it('keeps post bloom off the 3D Bloom scenes and Glass Rex', () => {
    const off = BUILT_IN_SCENES.filter((s) => s.bloom === 0).map((s) => s.id).sort();
    expect(off).toEqual(['bloom-3d', 'bloom-chain', 'bloom-prism', 'bloom-vortex', 'glass-rex', 'petal-garden', 'petal-morph']);
  });
});
