import { SHADER_HEADER, SHADER_SUFFIX } from './shaderProtocol';

/** `uniform float uParam3;`, `uniform float uParam0, uParam2;` and `uniform float uParam0 = 0.5;` (0..7 only). */
const PARAM_DECLARATION =
  /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?float\s+uParam[0-7](?:\s*,\s*uParam[0-7])*\s*(?:=[^;]*)?;/g;

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
}

/**
 * Wrap a Shadertoy body into a compilable GLSL ES 3.00 fragment shader.
 *
 * The header maps `uParam0`..`uParam7` onto `uParams[0..7]`, the array the
 * renderer feeds from the scene sliders, so a pasted `uniform float uParamN;`
 * is removed here (line count preserved, so compile-log lines still match).
 */
export function wrapScene(body: string): string {
  // Comments first, so a commented-out declaration is not mistaken for a live
  // one (and a live one inside a comment is not left behind); both passes keep
  // the line count, so compile-log lines still match.
  const stripped = withoutComments(body).replace(PARAM_DECLARATION, (m) => m.replace(/[^\n]/g, ' '));
  return SHADER_HEADER + stripped + SHADER_SUFFIX;
}

export interface DetectedParam {
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** The N of `uParamN`: the `uParams[N]` element this slider drives. */
  index: number;
}

/**
 * Find `uniform float uParamN;` declarations in a pasted shader and turn each
 * into a 0..1 slider bound to `uParams[N]`, ordered by N, one per N. Shadertoy
 * code that uses its own uniforms is unaffected.
 */
export function detectParams(source: string): DetectedParam[] {
  const indices = new Set<number>();
  for (const declaration of withoutComments(source).match(PARAM_DECLARATION) ?? []) {
    for (const name of declaration.match(/uParam[0-7]/g) ?? []) indices.add(Number(name.slice(6)));
  }
  return [...indices]
    .sort((a, b) => a - b)
    .map((index) => ({
      label: `Param ${index}`,
      min: 0,
      max: 1,
      step: 0.01,
      default: 0.5,
      index,
    }));
}
