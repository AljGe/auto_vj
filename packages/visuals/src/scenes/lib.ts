import type { SceneParam } from '../engine/showState';

/** Helpers prepended to every built-in scene (imported scenes do not get them). */
export const COMMON = `
const float PI = 3.14159265;
const float TAU = 6.28318531;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}
// atan(y, x) to about 1e-5 rad; the built-in is several times slower on some GPUs.
float fastAtan(float y, float x) {
  float ax = abs(x);
  float ay = abs(y);
  float a = min(ax, ay) / max(max(ax, ay), 1e-20);
  float s = a * a;
  float r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
  r = ay > ax ? 1.57079637 - r : r;
  r = x < 0.0 ? 3.14159274 - r : r;
  return y < 0.0 ? -r : r;
}
// Square, exact for negative bases too (pow(x, 2.0) is undefined below zero).
float sq(float x) {
  return x * x;
}
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
// Gradient noise, 0..1, no visible lattice.
float gnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash22(i) * 2.0 - 1.0, f);
  float b = dot(hash22(i + vec2(1.0, 0.0)) * 2.0 - 1.0, f - vec2(1.0, 0.0));
  float c = dot(hash22(i + vec2(0.0, 1.0)) * 2.0 - 1.0, f - vec2(0.0, 1.0));
  float d = dot(hash22(i + vec2(1.0, 1.0)) * 2.0 - 1.0, f - vec2(1.0, 1.0));
  return clamp(0.5 + 0.75 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y), 0.0, 1.0);
}
float fbm(vec2 p) {
  const mat2 M = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * gnoise(p);
    p = M * p + 11.7;
    a *= 0.5;
  }
  return s / 0.96875;
}
float fbm3(vec2 p) {
  const mat2 M = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * gnoise(p);
    p = M * p + 11.7;
    a *= 0.5;
  }
  return s / 0.875;
}
// Director palette, cyclic: 0, 1, 2, 3 and back to 0 over t = 0..1.
vec3 pal(float t) {
  t = fract(t) * 4.0;
  int i = int(t);
  float f = fract(t);
  f = f * f * (3.0 - 2.0 * f);
  return mix(uPalette[i & 3], uPalette[(i + 1) & 3], f);
}
// Director palette as a ramp: 0 at t = 0 to 3 at t = 1, clamped.
vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * 3.0;
  int i = int(min(x, 2.0));
  return mix(uPalette[i], uPalette[i + 1], x - float(i));
}
float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}
// Raise a muted colour to at least the given saturation, keeping hue and
// brightness; colours that are already vivid pass through.
vec3 rich(vec3 c, float target) {
  float l = luma(c);
  vec3 d = c - l;
  float m = max(max(abs(d.r), abs(d.g)), abs(d.b));
  return max(l + d * max(1.0, target * l / max(m, 0.03 * l + 1e-4)), 0.0);
}
vec2 centered(vec2 fragCoord) {
  return (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
}
`;

/** A 0..1 slider. */
export function param(label: string, value: number): SceneParam {
  return { label, min: 0, max: 1, step: 0.01, default: value };
}
