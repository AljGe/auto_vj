import { describe, expect, it } from 'vitest';
import { detectParams, wrapScene } from '../src/importShaders';
import { SCENE_UNIFORMS, SHADER_HEADER } from '../src/shaderProtocol';
import { BUILT_IN_SCENES } from '../src/scenes';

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

  it('declares every uniform the renderer sets', () => {
    for (const name of SCENE_UNIFORMS) expect(SHADER_HEADER).toMatch(new RegExp(`uniform \\w+ ${name}(\\[\\d\\])?;`));
  });
});

describe('built-in scenes', () => {
  it('ships at least fifteen, with unique ids and one to three 0..1 params each', () => {
    expect(BUILT_IN_SCENES.length).toBeGreaterThanOrEqual(15);
    expect(new Set(BUILT_IN_SCENES.map((s) => s.id)).size).toBe(BUILT_IN_SCENES.length);
    for (const scene of BUILT_IN_SCENES) {
      expect(scene.params.length).toBeGreaterThanOrEqual(1);
      expect(scene.params.length).toBeLessThanOrEqual(3);
      scene.params.forEach((p, i) => {
        expect(p.min).toBe(0);
        expect(p.max).toBe(1);
        expect(p.default).toBeGreaterThanOrEqual(0);
        expect(p.default).toBeLessThanOrEqual(1);
        expect(scene.source).toContain(`uParams[${i}]`);
      });
      expect(scene.source).toContain('void mainImage');
      expect(scene.feedback).toBe(scene.source!.includes('iChannel0'));
    }
  });

  it('never multiplies a clock by a changing rate', () => {
    for (const scene of BUILT_IN_SCENES) {
      expect(scene.source).not.toMatch(/uSceneTime\s*\*\s*\([^)]*u(Energy|Tension|Kick|Mid|Air|Snare)/);
    }
  });

  it('covers every director state with at least three scenes', () => {
    for (const state of ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'COOLDOWN', 'PEAK'] as const) {
      expect(BUILT_IN_SCENES.filter((s) => s.tags.includes(state)).length).toBeGreaterThanOrEqual(3);
    }
  });
});
