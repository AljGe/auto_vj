/**
 * Transition effects: one fragment program each, mixing the outgoing scene
 * (texA) into the incoming one (texB) at linear progress uProgress. Every body
 * returns exactly A at 0 and exactly B at 1, so the swap is seamless. Values
 * are display-referred HDR like the scenes; edge glows may exceed 1.
 */

import type { SceneImage } from './engine/showState';
import { DINO_HEAD, REX_IMAGE } from './scenes/dino';

const HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D texA;
uniform sampler2D texB;
uniform float uProgress;
// Length of the transition in beats; 0 when unknown. It starts on a beat.
uniform float uSpan;
uniform vec2 uResolution;
uniform vec3 uSeed;
uniform vec3 uPalette[4];
// The transition's image (transitionImages), black with uImage0Res 0 until it has loaded.
uniform sampler2D uImage0;
uniform vec2 uImage0Res;

const float PI = 3.14159265359;
float ASP = 1.0;

vec3 getA(vec2 uv) { return texture(texA, uv).rgb; }
vec3 getB(vec2 uv) { return texture(texB, uv).rgb; }
float inside(vec2 uv) {
  vec2 s = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return s.x * s.y;
}
vec2 mirror(vec2 uv) { return 1.0 - abs(1.0 - mod(uv, 2.0)); }
mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}
vec3 rotY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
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
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = rot(0.6) * p * 2.03 + 7.1;
    a *= 0.5;
  }
  return s / 0.96875;
}
float smooth01(float t) {
  t = clamp(t, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float ease(float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(max(-2.0 * t + 2.0, 1e-6), 3.0) * 0.5;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 accent() {
  vec3 c = max(uPalette[3], uPalette[2]);
  return c / max(max(c.r, max(c.g, c.b)), 0.05);
}
vec2 toQ(vec2 uv) { return (uv - 0.5) * vec2(ASP, 1.0); }
vec2 toUv(vec2 q) { return q / vec2(ASP, 1.0) + 0.5; }

vec3 transition(vec2 uv, float p);

void main() {
  ASP = uResolution.x / max(uResolution.y, 1.0);
  fragColor = vec4(max(transition(vUv, clamp(uProgress, 0.0, 1.0)), 0.0), 1.0);
}
`;

/** The rex head, reading its volume from the transition image. */
const REX = `
#define DN_TEX uImage0
#define DN_READY (uImage0Res.x > 0.0)
${DINO_HEAD}`;

/** Shared palette and beat-locked rhythm helpers for the Bloom transitions. */
const BLOOM_FX = `
vec3 blPal(float t) {
  t = fract(t) * 4.0;
  int i = int(t);
  float f = fract(t);
  f = f * f * (3.0 - 2.0 * f);
  return mix(uPalette[i & 3], uPalette[(i + 1) & 3], f);
}
vec3 blRich(vec3 c, float target) {
  float l = luma(c);
  vec3 d = c - l;
  float m = max(max(abs(d.r), abs(d.g)), abs(d.b));
  return max(l + d * max(1.0, target * l / max(m, 0.03 * l + 1e-4)), 0.0);
}
// Beat-locked rhythmic progression for a span of S beats:
// returns vec4(beatPos, steppedEase, beatAttackPulse, beatCount).
vec4 blRhythm(float p, float S) {
  float n = clamp(floor(S + 0.5), 1.0, 8.0);
  float b = p * n;
  float bi = floor(b);
  float bf = fract(b);
  float stepE = (bi + smoothstep(0.0, 0.62, bf)) / n;
  float pulse = exp(-bf * 4.2) * sin(PI * clamp(p, 0.0, 1.0));
  return vec4(b, clamp(stepE, 0.0, 1.0), pulse, n);
}
// Pure self-luminous high-dynamic-range gradient band (no specular/material):
// deep obsidian black troughs, hyper-saturated colour and luminous white crests.
vec3 blGlossBand(float hue, float t, float form) {
  float w = 0.5 + 0.5 * sin(t * 2.0 * PI);
  vec3 vivid = blRich(blPal(hue), 3.8);
  vec3 col = mix(vec3(0.005, 0.006, 0.012), vivid * 1.12, smoothstep(0.08, 0.46, w));
  col = mix(col, mix(vivid, vec3(1.30, 1.32, 1.38), 0.80), smoothstep(0.78, 0.99, w) * 0.85);
  return col * form;
}
`;

/** Shared light, mote and slow beat-breathing helpers for the Inner Landscape transitions. */
const INNER_FX = `
vec3 inHoly() {
  return mix(vec3(1.0, 0.98, 0.94), uPalette[3], 0.22);
}
vec3 inMist() {
  return mix(vec3(0.06, 0.09, 0.14), uPalette[1] * 0.42, 0.45);
}
float inMotes(vec2 p, float density, float sharp) {
  float m = 0.0;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (1.0 + 0.62 * fl) + fl * vec2(17.3, 5.1);
    vec2 id = floor(g);
    vec3 h = vec3(hash22(id + fl * 31.0), hash21(id * 1.31 + fl));
    vec2 d = fract(g) - 0.15 - 0.7 * h.xy;
    m += exp(-dot(d, d) * sharp * (0.6 + h.z)) * step(1.0 - density, h.z);
  }
  return m;
}
float inBreath(float p) {
  float S = uSpan > 0.25 ? clamp(floor(uSpan + 0.5), 1.0, 8.0) : 4.0;
  float bf = fract(p * S);
  return exp(-bf * 3.5) * sin(PI * clamp(p, 0.0, 1.0));
}
`;

const BODIES: Record<string, string> = {
  dissolve: `
vec3 transition(vec2 uv, float p) {
  return mix(getA(uv), getB(uv), smooth01(p));
}`,

  // Bright parts of B and dark parts of A go first.
  luma: `
vec3 transition(vec2 uv, float p) {
  vec3 a = getA(uv), b = getB(uv);
  float lb = luma(b), la = luma(a);
  float key = 1.0 - 0.8 * clamp(lb / (0.35 + lb), 0.0, 1.0) - 0.2 * (1.0 - clamp(la / (0.35 + la), 0.0, 1.0));
  const float e = 0.18;
  float s = p * (1.0 + 2.0 * e) - e;
  return mix(a, b, smoothstep(key - e, key + e, s));
}`,

  // A burns away from a random point: scorched rim, ember front, B behind it.
  burn: `
vec3 transition(vec2 uv, float p) {
  vec3 a = getA(uv), b = getB(uv);
  vec2 q = toQ(uv);
  vec2 o = toQ(0.2 + 0.6 * uSeed.xy);
  float d = length(q - o) / length(vec2(ASP, 1.0));
  float k = clamp(0.55 * d + 0.45 * fbm(q * 3.0 + uSeed.z * 50.0), 0.0, 1.0);
  const float e = 0.14;
  float x = p * (1.0 + 2.0 * e) - e - k;
  vec3 col = a * (1.0 - 0.85 * smoothstep(-0.12, 0.0, x));
  col = mix(col, b, smoothstep(0.0, 0.025, x));
  vec3 ember = mix(vec3(1.0, 0.42, 0.08), accent(), 0.25);
  col += ember * (3.0 * exp(-abs(x) * 70.0) + 0.6 * exp(-abs(x) * 18.0)) * sin(PI * p);
  return col;
}`,

  // A ring of water spreads from near the centre and leaves B behind it.
  ripple: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.4);
  vec2 dq = q - c;
  float r = length(dq);
  vec2 dir = dq / max(r, 1e-4);
  float maxR = length(vec2(ASP, 1.0)) * 0.5 + length(c);
  float env = sin(PI * p);
  float front = p * (maxR + 0.4) - 0.2;
  float phase = r * 42.0 - p * 30.0;
  float near = exp(-abs(r - front) * 4.0);
  vec2 off = dir * sin(phase) * env * near * 0.025;
  off.x /= ASP;
  vec3 col = mix(getA(uv + off), getB(uv - 0.6 * off), 1.0 - smoothstep(front - 0.18, front + 0.18, r));
  col += accent() * pow(max(cos(phase), 1e-6), 12.0) * env * exp(-abs(r - front) * 6.0) * 0.35;
  return col;
}`,

  // Both pictures twist into a vortex; B unwinds out of it.
  swirl: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float env = sin(PI * p);
  float fall = 1.0 - smoothstep(0.0, 0.85, length(q));
  float spin = (uSeed.x < 0.5 ? -1.0 : 1.0) * 7.0 * env * env;
  vec2 w = rot(spin * fall * fall) * q * (1.0 + 0.35 * env * fall);
  vec2 s = mirror(toUv(w));
  return mix(getA(s), getB(s), smooth01((p - 0.25) / 0.5));
}`,

  kaleido: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  vec2 q = toQ(uv);
  float segs = 6.0 + 2.0 * floor(uSeed.y * 3.0);
  float sector = 2.0 * PI / segs;
  float a = atan(q.y, q.x) + env * 1.5 * (uSeed.x < 0.5 ? -1.0 : 1.0);
  float ka = abs(mod(a, sector) - 0.5 * sector);
  vec2 kuv = mirror(toUv(vec2(cos(ka), sin(ka)) * length(q) * (1.0 - 0.4 * env)));
  vec2 s = mix(uv, kuv, smooth01(env * 1.6));
  return mix(getA(s), getB(s), smoothstep(0.42, 0.58, p));
}`,

  // Blocks switch to B at their own moment; tears, RGB split, posterized cells.
  glitch: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float tick = floor(p * 18.0);
  float rows = 6.0 + floor(hash11(tick + uSeed.x * 91.0) * 18.0);
  float band = floor(uv.y * rows);
  float hb = hash21(vec2(band, tick + uSeed.y * 37.0));
  float cols = 3.0 + floor(hash11(band + tick * 7.0) * 6.0);
  float cell = floor(uv.x * cols);
  float hc = hash21(vec2(cell, band + 13.0 * tick));
  float th = 0.2 + 0.6 * hash21(vec2(band, cell + uSeed.z * 17.0));
  float shift = (hb - 0.5) * 0.3 * env * step(0.55, hb);
  vec2 s = mirror(uv + vec2(shift, 0.0));
  vec2 split = vec2(0.012 * env + 0.025 * env * step(0.8, hc), 0.0);
  vec3 col = p > th
    ? vec3(getB(mirror(s + split)).r, getB(s).g, getB(mirror(s - split)).b)
    : vec3(getA(mirror(s + split)).r, getA(s).g, getA(mirror(s - split)).b);
  if (hc > 0.85 && env > 0.3) col = floor(col * 4.0) / 4.0;
  if (hc < 0.05 * env) col = accent() * (0.3 + 1.5 * luma(col));
  col *= 1.0 - 0.15 * env * step(0.5, fract(uv.y * uResolution.y * 0.5));
  return col;
}`,

  // A and B side by side on one strip, thrown across with motion blur.
  whip: `
vec3 transition(vec2 uv, float p) {
  float pick = floor(uSeed.x * 4.0);
  bool vert = pick >= 2.0;
  float sg = mod(pick, 2.0) < 1.0 ? 1.0 : -1.0;
  const float k = 10.0;
  const float c0 = 0.42;
  float lo = tanh(-c0 * k), hi = tanh((1.0 - c0) * k);
  float th = tanh((p - c0) * k);
  float e = (th - lo) / (hi - lo);
  float vel = k * (1.0 - th * th) / (hi - lo);
  float blur = min(vel * 0.05, 0.4);
  float t = vert ? uv.y : uv.x;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float o = (float(i) / 15.0 - 0.5) * blur;
    float w = t + sg * (e + o);
    float f = fract(w);
    vec2 s = vert ? vec2(uv.x, f) : vec2(f, uv.y);
    acc += floor(w) == 0.0 ? getA(s) : getB(s);
  }
  return acc / 16.0;
}`,

  // Rush into A with a radial blur, land in B rushing out.
  zoom: `
vec3 transition(vec2 uv, float p) {
  const float mid = 0.4;
  bool second = p >= mid;
  float s = second ? 1.0 - smooth01((p - mid) / (1.0 - mid)) : pow(max(p / mid, 1e-6), 2.0);
  if (s < 1e-4) return second ? getB(uv) : getA(uv);
  float zoom = 1.0 + (second ? 1.5 : 2.5) * s;
  vec2 d = uv - 0.5;
  float sMin = 1.0 / (zoom * (1.0 + 0.25 * s)) - 0.012 * s;
  float sMax = 1.0 / zoom + 0.012 * s;
  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    float t = float(i) / 9.0;
    vec2 su = mirror(0.5 + d * mix(sMin, sMax, t));
    vec3 c = second ? getB(su) : getA(su);
    vec3 w = vec3(0.55 + 0.9 * t, 1.0 - 0.35 * abs(t - 0.5), 1.45 - 0.9 * t);
    acc += c * w;
    wsum += w;
  }
  return (acc / wsum) * (1.0 + 0.6 * s * s);
}`,

  // Staggered slices push A out and B in, alternating sides.
  slices: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.x > 0.65;
  float n = 5.0 + floor(uSeed.y * 8.0);
  float along = vert ? uv.y : uv.x;
  float across = vert ? uv.x : uv.y;
  float i = floor(across * n);
  float t = clamp((p - hash11(i + uSeed.z * 23.0) * 0.35) / 0.55, 0.0, 1.0);
  float side = mod(i, 2.0) < 1.0 ? 1.0 : -1.0;
  float w = along + side * ease(t);
  float f = fract(w);
  vec2 s = vert ? vec2(uv.x, f) : vec2(f, uv.y);
  vec3 col = floor(w) == 0.0 ? getA(s) : getB(s);
  float moving = sin(PI * t);
  float fr = fract(across * n);
  col *= mix(1.0, smoothstep(0.0, 0.04, fr) * smoothstep(1.0, 0.96, fr), moving);
  col += accent() * exp(-abs(w - floor(w + 0.5)) * 120.0) * moving * 1.5;
  return col;
}`,

  // Mosaic grows, swaps, and resolves; LED gaps and posterization at its coarsest.
  pixelate: `
vec3 transition(vec2 uv, float p) {
  const float mid = 0.4;
  float s = p < mid ? smooth01(p / mid) : 1.0 - smooth01((p - mid) / (1.0 - mid));
  float cells = mix(uResolution.y, 10.0, pow(max(s, 1e-6), 0.6));
  vec2 grid = vec2(cells * ASP, cells);
  vec2 cuv = s < 0.01 ? uv : (floor(uv * grid) + 0.5) / grid;
  vec3 col = mix(getA(cuv), getB(cuv), smoothstep(mid - 0.04, mid + 0.04, p));
  vec2 f = fract(uv * grid);
  float gap = smoothstep(0.0, 0.12, f.x) * smoothstep(1.0, 0.88, f.x) * smoothstep(0.0, 0.12, f.y) * smoothstep(1.0, 0.88, f.y);
  col *= mix(1.0, 0.35 + 0.65 * gap, smoothstep(0.4, 1.0, s));
  return mix(col, floor(col * 6.0 + 0.5) / 6.0, s);
}`,

  // A glowing ring opens on B, which settles from slightly zoomed.
  iris: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.3);
  float e = ease(p);
  float rad = e * (length(abs(c) + vec2(ASP, 1.0) * 0.5) + 0.05);
  float d = length(q - c) - rad;
  vec3 b = getB(mirror(toUv(c + (q - c) / mix(1.25, 1.0, e))));
  vec3 a = getA(uv) * (1.0 - 0.35 * sin(PI * p) * exp(-max(d, 0.0) * 4.0));
  float px = 1.5 / uResolution.y;
  vec3 col = mix(b, a, smoothstep(-px, px, d));
  col += accent() * (2.5 * exp(-abs(d) * 90.0) + 0.4 * exp(-abs(d) * 20.0)) * sin(PI * p);
  return col;
}`,

  // A soft edge of light crosses at a random angle, refracting a little.
  wipe: `
vec3 transition(vec2 uv, float p) {
  float ang = uSeed.x * 2.0 * PI;
  vec2 dir = vec2(cos(ang), sin(ang));
  vec2 q = toQ(uv);
  float ext = 0.5 * (abs(dir.x) * ASP + abs(dir.y));
  const float soft = 0.06;
  float x = mix(-ext - 2.0 * soft, ext + 2.0 * soft, ease(p)) - dot(q, dir);
  float env = sin(PI * p);
  vec2 off = dir * 0.02 * exp(-abs(x) * 20.0) * env;
  off.x /= ASP;
  vec3 col = mix(getA(uv + off), getB(uv - off), smoothstep(-soft, soft, x));
  col += accent() * (2.0 * exp(-abs(x) * 40.0) + 0.35 * exp(-abs(x) * 8.0)) * env;
  return col;
}`,

  // A box with A on its front and B on its side turns a quarter, with a floor reflection.
  cube: `
vec4 traceBox(vec3 ro, vec3 rd, float theta, float W, float H, float sgn) {
  vec3 o = rotY(ro, -theta), d = rotY(rd, -theta);
  d = mix(d, vec3(1e-5), vec3(lessThan(abs(d), vec3(1e-5))));
  vec3 hb = vec3(0.5 * W, 0.5 * H, 0.5 * W);
  vec3 t0 = (-hb - o) / d, t1 = (hb - o) / d;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z);
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf <= max(tn, 0.0)) return vec4(0.0);
  vec3 pos = o + d * tn;
  vec3 n = tn == tmin.x ? vec3(-sign(d.x), 0.0, 0.0) : tn == tmin.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
  vec3 L = normalize(vec3(-0.35, 0.3, -1.0));
  float shade = (0.3 + 0.7 * max(dot(rotY(n, theta), L), 0.0)) / (0.3 + 0.7 * -L.z);
  vec3 face;
  if (n.z < -0.5) face = vec3(pos.x / W + 0.5, pos.y / H + 0.5, 0.0);
  else if (n.x * sgn > 0.5) face = vec3(sgn * pos.z / W + 0.5, pos.y / H + 0.5, 1.0);
  else return vec4(vec3(0.03) * shade, 1.0);
  return vec4(face, 2.0 + shade);
}
vec3 cubeSample(vec4 h, bool vert) {
  if (h.w < 1.5) return h.rgb;
  vec2 f = vert ? h.yx : h.xy;
  return (h.z > 0.5 ? getB(f) : getA(f)) * (h.w - 2.0);
}
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.y > 0.6;
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  float W = ASP, H = 1.0;
  if (vert) {
    q = q.yx;
    W = 1.0;
    H = ASP;
  }
  float theta = ease(p) * 0.5 * PI * sgn;
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -0.5 * W - F - 0.45 * pow(max(sin(PI * p), 1e-6), 1.5) * W);
  vec3 rd = normalize(vec3(q, F));
  vec4 h = traceBox(ro, rd, theta, W, H, sgn);
  if (h.w > 0.5) return cubeSample(h, vert);
  vec3 col = vec3(0.012, 0.012, 0.018) * (1.0 - q.y);
  if (!vert && rd.y < 0.0) {
    float t = (-0.5 * H - ro.y) / rd.y;
    vec3 hit = ro + rd * t;
    vec4 r = traceBox(hit, rd * vec3(1.0, -1.0, 1.0), theta, W, H, sgn);
    if (r.w > 0.5) col += cubeSample(r, vert) * 0.22 * smoothstep(-0.5 * H, -0.5 * H + 0.2, q.y);
  }
  return col;
}`,

  // A card with A on its face and B on its back turns over.
  flip: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.y > 0.6;
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  float W = ASP, H = 1.0;
  if (vert) {
    q = q.yx;
    W = 1.0;
    H = ASP;
  }
  float env = sin(PI * p);
  float theta = ease(p) * PI * sgn;
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -F - 0.3 * pow(max(env, 1e-6), 1.5) * W);
  vec3 rd = normalize(vec3(q, F));
  vec3 o = rotY(ro, -theta), d = rotY(rd, -theta);
  vec3 col = vec3(0.012, 0.012, 0.018);
  if (abs(d.z) < 1e-5) return col;
  float t = -o.z / d.z;
  vec3 pos = o + d * t;
  if (t <= 0.0 || abs(pos.x) > 0.5 * W || abs(pos.y) > 0.5 * H) return col;
  bool front = d.z > 0.0;
  vec2 f = vec2((front ? pos.x : -pos.x) / W + 0.5, pos.y / H + 0.5);
  if (vert) f = f.yx;
  float c = abs(cos(theta));
  float sheen = pow(max(1.0 - abs(pos.x / W * 2.0 - sin(theta) * 1.5), 1e-6), 6.0) * env * 0.25;
  return (front ? getA(f) : getB(f)) * mix(1.0, 0.45 + 0.55 * c, env) + accent() * sheen;
}`,

  // A splits down the middle and both halves swing open towards the viewer.
  doors: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float e = ease(p);
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -F);
  vec3 rd = normalize(vec3(q, F));
  vec2 bu = toUv(q / mix(0.82, 1.0, e));
  vec3 col = getB(bu) * inside(bu) * mix(0.4, 1.0, e);
  float hw = 0.5 * ASP;
  float a = e * 0.62 * PI;
  float best = 1e9;
  for (int k = 0; k < 2; k++) {
    float side = k == 0 ? -1.0 : 1.0;
    vec3 hinge = vec3(side * hw, 0.0, 0.0);
    vec3 along = vec3(-side * cos(a), 0.0, -sin(a));
    vec3 n = normalize(cross(along, vec3(0.0, 1.0, 0.0)));
    float dn = dot(rd, n);
    if (abs(dn) < 1e-5) continue;
    float t = dot(hinge - ro, n) / dn;
    vec3 pos = ro + rd * t;
    float u = dot(pos - hinge, along);
    if (t <= 0.0 || t >= best || u < 0.0 || u > hw || abs(pos.y) > 0.5) continue;
    best = t;
    vec2 f = vec2((side * hw - side * u) / ASP + 0.5, pos.y + 0.5);
    float rim = smoothstep(hw - 0.006, hw, u) * sin(PI * p);
    col = getA(f) * (0.45 + 0.55 * cos(a)) * (1.0 - 0.6 * rim);
  }
  return col;
}`,

  // A peels off a corner, rolling over a cylinder; its paper back shows on top.
  'page-curl': `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float pick = floor(uSeed.x * 4.0);
  vec2 d = normalize(vec2(pick < 2.0 ? 1.0 : -1.0, mod(pick, 2.0) < 1.0 ? 0.45 : -0.45));
  const float R = 0.13;
  float smax = dot(abs(d), vec2(ASP, 1.0) * 0.5);
  float L = mix(smax, -smax - R - 0.35, smooth01(p));
  float s = dot(q, d);
  float x = s - L;
  if (x > R) return getB(uv) * (1.0 - 0.55 * exp(-(x - R) * 14.0));
  float aBack = x < 0.0 ? PI : PI - asin(clamp(x / R, 0.0, 1.0));
  float uBack = x < 0.0 ? PI * R - x : R * aBack;
  vec2 src = toUv(q + d * (L + uBack - s));
  if (inside(src) > 0.5) {
    vec3 a = getA(src);
    vec3 paper = mix(vec3(0.78, 0.76, 0.72), vec3(luma(a)), 0.25);
    return paper * (0.5 + 0.5 * -cos(aBack));
  }
  if (x >= 0.0) {
    float a1 = asin(clamp(x / R, 0.0, 1.0));
    src = toUv(q + d * (L + R * a1 - s));
    if (inside(src) > 0.5) return getA(src) * (0.4 + 0.6 * cos(a1));
    return getB(uv) * 0.45;
  }
  return getA(uv);
}`,

  // A crumples into faceted paper, balls up and is tossed away, revealing B.
  crinkle: `
vec3 facets(vec2 x) {
  vec2 n = floor(x), f = fract(x);
  float md = 8.0;
  vec2 mc = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(n + g) - f;
      float dd = dot(r, r);
      if (dd < md) {
        md = dd;
        mc = n + g;
      }
    }
  }
  return vec3(mc, sqrt(md));
}
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float c = smooth01(p / 0.55);
  float f = smooth01((p - 0.3) / 0.7);
  float sgn = uSeed.x < 0.5 ? -1.0 : 1.0;
  vec2 cen = vec2(sgn, -0.3 - 0.4 * uSeed.y) * f * f * 1.6;
  float scale = 1.0 - 0.97 * f;
  vec2 lq = rot(-f * 2.5 * sgn) * (q - cen) / scale;
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  float ang = atan(lq.y, lq.x);
  float rr = 1.0 / max(abs(cos(ang)) / hb.x, abs(sin(ang)) / hb.y);
  float rd = 0.55 * (1.0 + 0.24 * (vnoise(vec2(ang * 2.5 + 10.0, uSeed.z * 20.0)) - 0.5));
  vec2 sq = lq * mix(1.0, rr / rd, c);
  float shape = max(abs(sq.x) / hb.x, abs(sq.y) / hb.y);
  vec3 cell = facets(sq * (4.0 + 7.0 * c) + uSeed.xy * 40.0);
  vec2 tilt = (hash22(cell.xy) - 0.5) * 1.8 * c;
  vec3 nrm = normalize(vec3(tilt, 1.0));
  vec3 L = normalize(vec3(-0.4, 0.5, 0.9));
  float wrinkle = (vnoise(sq * 40.0) - 0.5) * 0.25 * c;
  float shade = (0.25 + 0.75 * max(dot(nrm, L), 0.0)) / (0.25 + 0.75 * L.z) + wrinkle;
  shade *= 1.0 - 0.35 * c * smoothstep(0.08, 0.0, cell.z);
  vec3 paper = getA(toUv(sq + tilt * 0.02)) * shade;
  float m = 1.0 - smoothstep(1.0 - 0.03 * c - 1e-4, 1.0, shape);
  return mix(getB(uv) * mix(0.55, 1.0, f), paper, m);
}`,

  // A cracks from an impact point into triangles that tumble and shrink away.
  shatter: `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  vec2 q = toQ(uv);
  const float N = 9.0;
  vec2 impact = toQ(0.3 + 0.4 * uSeed.xy);
  float bestT = -1.0;
  bool hit = false;
  vec2 bestLp = vec2(0.0);
  float bestEdge = 0.0;
  float bestAng = 0.0;
  float bestCrack = 0.0;
  vec2 base = floor(q * N);
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      float h = hash21(cell + uSeed.z * 31.0);
      float delay = clamp(length((cell + 0.5) / N - impact) * 0.4, 0.0, 0.4) + hash11(h * 91.0) * 0.1;
      float t = clamp((p - delay) / 0.45, 0.0, 1.0);
      float sc = (1.0 - t) * (1.0 + 0.6 * t);
      if (sc <= 0.01 || t <= bestT) continue;
      bool flipped = h > 0.5;
      float crack = smoothstep(delay - 0.1, delay, p) * smoothstep(0.0, 0.05, p);
      float maxR2 = sc * sc * (0.095 * 0.095);
      for (int k = 0; k < 2; k++) {
        vec2 cl = flipped ? (k == 0 ? vec2(2.0, 1.0) : vec2(1.0, 2.0)) / 3.0 : (k == 0 ? vec2(1.0) : vec2(2.0)) / 3.0;
        vec2 pc = (cell + cl) / N;
        float hk = hash21(cell * 1.7 + float(k) + 3.1);
        vec2 dir = normalize(pc - impact + 1e-4);
        vec2 move = dir * t * (0.1 + 0.08 * hk) + vec2(0.0, -0.08 * t * t);
        vec2 dv = q - pc - move;
        if (dot(dv, dv) > maxR2) continue;
        float ang = (hk - 0.5) * 6.0 * t;
        vec2 lp = rot(-ang) * dv / sc + pc;
        vec2 l = lp * N - cell;
        if (any(lessThan(l, vec2(0.0))) || any(greaterThan(l, vec2(1.0)))) continue;
        bool first = flipped ? l.x > l.y : l.x + l.y < 1.0;
        if (first != (k == 0)) continue;
        bestT = t;
        hit = true;
        bestLp = lp;
        bestAng = ang;
        bestCrack = crack;
        float diag = flipped ? abs(l.x - l.y) : abs(l.x + l.y - 1.0);
        bestEdge = min(min(min(l.x, l.y), min(1.0 - l.x, 1.0 - l.y)), diag * 0.7071) / sc;
      }
    }
  }
  if (hit) {
    vec3 col = getA(toUv(bestLp)) * (1.0 + 0.4 * sin(bestAng * 1.3) * bestT);
    return col + accent() * exp(-bestEdge * 60.0) * bestCrack * (1.5 - bestT);
  }
  return getB(uv) * mix(0.35, 1.0, smooth01(p * 1.4 - 0.2));
}`,

  // Slats turn over one after another, A on one side and B on the other.
  blinds: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.x > 0.7;
  float n = 8.0 + floor(uSeed.y * 5.0);
  float across = vert ? uv.x : uv.y;
  float i = floor(across * n);
  float v = fract(across * n) - 0.5;
  float delay = (vert ? i : n - 1.0 - i) / n * 0.3;
  float t = clamp((p - delay) / 0.7, 0.0, 1.0);
  float c = cos(ease(t) * PI);
  if (abs(v) > 0.5 * abs(c)) return getB(uv) * 0.25;
  float src = (i + 0.5 + v / max(abs(c), 1e-3)) / n;
  vec2 s = vert ? vec2(src, uv.y) : vec2(uv.x, src);
  float env = sin(PI * t);
  vec3 col = (c > 0.0 ? getA(s) : getB(s)) * mix(1.0, 0.5 + 0.5 * abs(c), env);
  return col + accent() * pow(max(1.0 - abs(c), 1e-6), 3.0) * env * 0.15;
}`,

  // Squares wipe to B across the frame, alternate rows half a square ahead.
  checker: `
vec3 transition(vec2 uv, float p) {
  vec2 u = uSeed.x < 0.5 ? uv : vec2(1.0 - uv.x, uv.y);
  float cols = 8.0;
  float rows = max(2.0, floor(cols / ASP + 0.5));
  vec2 g = u * vec2(cols, rows);
  vec2 cell = floor(g), l = fract(g);
  float delay = (cell.x + mod(cell.y, 2.0) * 0.5) / (cols + 0.5) * 0.6;
  float t = clamp((p - delay) / 0.4, 0.0, 1.0);
  float edge = smooth01(t);
  float m = edge >= 1.0 ? 1.0 : edge <= 0.0 ? 0.0 : 1.0 - smoothstep(edge - 0.01, edge + 0.01, l.x);
  vec3 col = mix(getA(uv), getB(uv), m);
  return col + accent() * exp(-abs(l.x - edge) * cols * 30.0) * sin(PI * t) * 0.8;
}`,
  // Inner Landscape: pentimento — the incoming image shimmers up through translucent
  // layers of A like a hidden underpainting emerging through dark oil glaze and film grain.
  pentimento: `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float breath = inBreath(p);
  vec2 q = toQ(uv);
  vec2 driftDir = normalize(vec2(uSeed.x - 0.5, (uSeed.y - 0.5) * 0.6) + vec2(0.18, 0.07));
  // Subtle opposing double-exposure parallax drift, zero at both ends.
  vec2 offA = driftDir * (0.018 * env * p);
  vec2 offB = -driftDir * (0.022 * env * (1.0 - p));
  offA.x /= ASP;
  offB.x /= ASP;
  vec3 a = getA(mirror(uv + offA));
  vec3 b = getB(mirror(uv + offB));
  // Ghostly underpainting echo of B shifted gently upward (Duane Michals double-exposure).
  vec2 ghostOff = vec2(0.012 * (uSeed.z - 0.5) / ASP, 0.018) * env;
  vec3 bGhost = getB(mirror(uv + offB + ghostOff));

  // Translucent glaze thinning across organic brushwork & B's brightest highlights first.
  float glaze = fbm(q * 2.6 + vec2(uSeed.x * 19.0, p * 0.45 + uSeed.y * 13.0));
  float lb = luma(b);
  float lumLift = clamp(lb / (0.35 + lb), 0.0, 1.0);
  float revealKey = 0.62 * glaze + 0.38 * (1.0 - lumLift);
  float band = 0.28;
  float s = p * (1.0 + 2.0 * band) - band;
  float m = smoothstep(revealKey - band, revealKey + band, s);

  // First the luminous underpainting bleeds through A's shadows before A fully yields.
  float underBleed = smoothstep(0.04, 0.48, p) * (1.0 - smoothstep(0.62, 1.0, p));
  vec3 under = mix(b, bGhost, 0.45) * (0.55 + 0.65 * lumLift);
  vec3 col = mix(a + under * underBleed * 0.48, b, m);

  // Subtle silver-ivory luminous veil along the thinning paint seam + fine emulsion grain.
  float seam = exp(-abs(s - revealKey) * 14.0) * env;
  vec3 holy = inHoly();
  col += (holy * 0.22 + mix(uPalette[2], holy, 0.5) * 0.14 * breath) * seam * (0.4 + 0.8 * lumLift);
  float grain = (hash21(uv * uResolution + fract(p * 37.0) * 131.0) - 0.5) * 0.035 * env;
  return max(col + grain, 0.0);
}`,

  // Inner Landscape: a radiant elliptical portal tears open in the upper sky with
  // Pelton halo rings and volumetric rays, revealing B on the other side.
  'portal-veil': `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float breath = inBreath(p);
  vec2 q = toQ(uv);
  vec2 c = toQ(vec2(0.5 + (uSeed.x - 0.5) * 0.24, 0.58 + (uSeed.y - 0.5) * 0.16));
  vec2 d = q - c;
  // Slightly vertical elliptical sanctuary opening.
  vec2 de = vec2(d.x, d.y * 1.18);
  float r = length(de);
  float ang = atan(de.y, de.x);
  float maxR = length(abs(c) + vec2(0.5 * ASP, 0.5)) * 1.28 + 0.12;

  float t = ease(p);
  float edgeNoise = 1.0 + 0.10 * (vnoise(vec2(ang * 3.5 + uSeed.z * 9.0, p * 3.0)) - 0.5) * (1.0 - t * 0.85);
  float R = mix(0.0, maxR, t * t * 0.45 + t * 0.55) * edgeNoise;
  float dist = r - R;

  // Gentle depth pull inside the opening as you pass through into B.
  vec2 pullUv = toUv(c + d / mix(1.10, 1.0, smooth01(p)));
  vec3 a = getA(uv) * (1.0 - 0.35 * exp(-max(dist, 0.0) * 10.0) * env);
  vec3 b = getB(mirror(pullUv));
  float insideM = 1.0 - smoothstep(-0.025, 0.035, dist);
  vec3 col = mix(a, b, insideM);

  // Saturated white portal rim, Pelton concentric halo rings and soft radial rays.
  vec3 holy = inHoly();
  vec3 gold = mix(uPalette[2], holy, 0.45);
  float rim = exp(-abs(dist) * 48.0) * 1.65 + exp(-abs(dist) * 12.0) * 0.42;
  float rays = pow(max(vnoise(vec2(ang * 5.0 + uSeed.x * 7.0, p * 2.2)), 1e-6), 3.0)
             + 0.5 * pow(max(vnoise(vec2(ang * 12.0 + 3.0, -p * 1.8)), 1e-6), 4.0);
  float halo = (0.5 + 0.5 * sin(r * 28.0 - p * 12.0)) * exp(-abs(dist) * 18.0) * insideM;
  col += holy * rim * env * (0.9 + 0.35 * breath);
  col += mix(gold, holy, 0.65) * rays * exp(-max(dist, 0.0) * 4.2) * (1.0 - insideM * 0.7) * env * 0.75;
  col += mix(uPalette[1], holy, 0.7) * halo * env * 0.35;
  return col;
}`,

  // Inner Landscape: a vertical column of saturated white sanctuary light descends
  // from above with rising dust motes and widens across the horizon to unveil B.
  'light-veil': `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float breath = inBreath(p);
  vec2 q = toQ(uv);
  float cx = (uSeed.x - 0.5) * 0.34 * ASP;
  // Beam descends quickly then widens to encompass the full frame width.
  float descend = smoothstep(0.0, 0.34, p);
  float widen = ease(clamp((p - 0.14) / 0.80, 0.0, 1.0));
  float maxW = 0.5 * ASP + abs(cx) + 0.25;
  float halfW = mix(0.035, maxW, widen * widen * 0.55 + widen * 0.45);

  float dx = abs(q.x - cx);
  float yGate = smoothstep(mix(0.65, -0.65, descend), mix(0.85, -0.50, descend), q.y);
  float inBeam = (1.0 - smoothstep(halfW - 0.09, halfW + 0.09, dx)) * yGate;
  // B rises softly out of the sanctuary column as it opens.
  float reveal = smoothstep(0.18, 0.86, p) * inBeam + smoothstep(0.76, 1.0, p) * (1.0 - inBeam);
  reveal = clamp(reveal, 0.0, 1.0);
  vec3 col = mix(getA(uv), getB(uv), reveal);

  // Streaked saturated white shaft, soft luminous wall along its spreading edges, rising dust.
  float streak = 0.55 + 0.65 * vnoise(vec2((q.x - cx) * 14.0 + uSeed.y * 9.0, q.y * 2.4 - p * 3.0));
  float coreShaft = exp(-dx * dx / max(halfW * halfW * 0.38, 0.002)) * yGate * (1.0 - smoothstep(0.58, 1.0, p));
  float wall = exp(-abs(dx - halfW) * 26.0) * yGate * env;
  float dust = inMotes(q * 18.0 + vec2(0.0, -p * 3.8 + uSeed.z * 11.0), 0.38, 220.0);
  vec3 holy = inHoly();
  vec3 gold = mix(uPalette[2], holy, 0.5);
  col += holy * (coreShaft * streak * 1.15 + wall * 0.95) * env * (0.9 + 0.3 * breath);
  col += mix(gold, holy, 0.7) * dust * (coreShaft + wall) * env * 1.6;
  return col;
}`,

  // Inner Landscape: two depth-parallaxed nocturnal fog banks roll across and part,
  // backlit by a soft celestial glow as A recedes into mist and B surfaces.
  'mist-part': `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);

  float farFog = fbm(vec2(q.x * 2.1 - dir * p * 1.1 + uSeed.y * 13.0, q.y * 3.2 + 0.25 * p));
  float nearFog = fbm(vec2(q.x * 3.4 + dir * p * 1.8 + uSeed.z * 21.0, q.y * 4.4 - 0.15 * p));
  float density = clamp(0.55 * farFog + 0.65 * nearFog, 0.0, 1.0);

  // Subtle horizontal atmospheric veil moving with the fog banks.
  float sweep = (dir > 0.0 ? uv.x : 1.0 - uv.x);
  float key = 0.55 * sweep + 0.45 * density;
  float edge = 0.28;
  float s = p * (1.0 + 2.0 * edge) - edge;
  float m = smoothstep(key - edge, key + edge, s);

  vec3 a = getA(uv);
  vec3 b = getB(uv);
  vec3 col = mix(a, b, m);

  // Backlit twilight mist concentrated in the crossing band and lower horizon.
  float band = exp(-abs(s - key) * 6.5) * env;
  float lowBias = 0.55 + 0.45 * smoothstep(0.55, -0.45, q.y);
  float moon = exp(-length(q - vec2(0.0, 0.18)) * 2.2);
  vec3 mistCol = inMist() + inHoly() * (0.28 * moon + 0.16 * density);
  float fogAlpha = clamp(density * (0.45 * env + 0.65 * band) * lowBias, 0.0, 0.88);
  col = mix(col, mistCol, fogAlpha);
  col += inHoly() * 0.14 * moon * band * density;
  return col;
}`,

  // Inner Landscape: darkroom spectral halo — luminous edges of A softly solarize
  // into silver-white contours and cross-expose with B's emerging light silhouettes.
  solarize: `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float breath = inBreath(p);
  vec2 tx = 2.2 / max(uResolution, vec2(1.0));
  vec3 a = getA(uv);
  vec3 b = getB(uv);

  // Soft luminance gradient (contour energy) on A and B.
  float ea = length(vec2(
    luma(getA(clamp(uv + vec2(tx.x, 0.0), 0.0, 1.0))) - luma(getA(clamp(uv - vec2(tx.x, 0.0), 0.0, 1.0))),
    luma(getA(clamp(uv + vec2(0.0, tx.y), 0.0, 1.0))) - luma(getA(clamp(uv - vec2(0.0, tx.y), 0.0, 1.0)))
  ));
  float eb = length(vec2(
    luma(getB(clamp(uv + vec2(tx.x, 0.0), 0.0, 1.0))) - luma(getB(clamp(uv - vec2(tx.x, 0.0), 0.0, 1.0))),
    luma(getB(clamp(uv + vec2(0.0, tx.y), 0.0, 1.0))) - luma(getB(clamp(uv - vec2(0.0, tx.y), 0.0, 1.0)))
  ));
  float edgeA = clamp(ea * 3.8, 0.0, 1.0);
  float edgeB = clamp(eb * 3.8, 0.0, 1.0);

  // Sabattier-like tonal veil: midtones dip slightly into nocturnal indigo while rims glow silver-white.
  float peak = env * env;
  vec3 haloA = mix(a, vec3(luma(a)) * vec3(0.75, 0.86, 1.05), 0.45 * peak);
  vec3 haloB = mix(b, vec3(luma(b)) * vec3(0.88, 0.92, 1.05), 0.45 * peak);
  float sw = smooth01(p);
  vec3 col = mix(haloA, haloB, sw);

  // Delicate chromatic halation + glowing contours + spectral motes.
  vec2 q = toQ(uv);
  vec3 holy = inHoly();
  vec3 tint = mix(uPalette[1], uPalette[3], 0.55);
  float rimGlow = mix(edgeA, edgeB, sw) * peak;
  col += holy * rimGlow * (1.25 + 0.45 * breath);
  col += tint * (edgeA * (1.0 - sw) + edgeB * sw) * env * 0.45;
  float motes = inMotes(q * 22.0 + vec2(0.0, -p * 2.2 + uSeed.z * 7.0), 0.25, 280.0);
  col += holy * motes * peak * 0.85;
  return col;
}`,

  // Inner Landscape: ecological anxiety — a wind-driven front of dark nocturnal smoke
  // and glowing embers sweeps diagonally across A, revealing B out of drifting ash.
  'ash-drift': `${INNER_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);

  float tilt = 0.32 * (uSeed.y - 0.5);
  float axis = (dir > 0.0 ? uv.x : 1.0 - uv.x) * 0.82 + (1.0 - uv.y) * 0.18 + tilt * (uv.y - 0.5);
  float turb = fbm(q * 3.1 + vec2(-dir * p * 1.4 + uSeed.z * 17.0, -p * 1.2));
  float key = clamp(0.68 * axis + 0.32 * turb, 0.0, 1.0);
  float edge = 0.18;
  float s = p * (1.0 + 2.0 * edge) - edge;
  float dist = s - key;

  vec3 a = getA(uv);
  vec3 b = getB(uv);
  // Subtle darkening smoke right ahead of the ember front.
  float smokeBand = exp(-dist * dist * 16.0) * env;
  float reveal = smoothstep(-0.08, 0.10, dist);
  vec3 col = mix(a * (1.0 - 0.45 * smokeBand), b, reveal);

  vec3 smokeCol = vec3(0.05, 0.035, 0.04) + mix(vec3(0.6, 0.22, 0.06), uPalette[2], 0.3) * 0.18 * turb;
  col = mix(col, smokeCol, smokeBand * (0.45 + 0.45 * turb) * 0.72);

  // Restrained charred ember rim + drifting glowing sparks along the gust.
  vec3 ember = mix(vec3(1.0, 0.44, 0.10), uPalette[2], 0.25);
  float rim = exp(-abs(dist) * 42.0) * (0.5 + 0.8 * turb) * env;
  vec2 sparkP = q * 24.0 + vec2(-dir * p * 6.5, -p * 5.2) + uSeed.xy * 11.0;
  float sparks = inMotes(sparkP, 0.42, 300.0) * exp(-abs(dist) * 5.5) * env;
  col += ember * (rim * 1.25 + sparks * 2.1);
  return col;
}`,

  // Extinct Futures: a glossy aqua wave and sweeping lens flare refract A into B.
  'aero-wipe': `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  float tilt = (uSeed.y - 0.5) * 0.4;
  float coord = (dir > 0.0 ? uv.x : 1.0 - uv.x) + tilt * (uv.y - 0.5);
  float front = mix(-0.42, 1.42, smooth01(p));
  float swell = 0.055 * sin(uv.y * 8.5 + p * 7.5 + uSeed.z * 12.0) + 0.04 * (vnoise(vec2(uv.y * 6.0, p * 4.0 + uSeed.z * 17.0)) - 0.5);
  float dist = coord - (front + swell);
  float band = exp(-dist * dist * 38.0);
  float wake = smoothstep(0.04, -0.02, dist) * exp(-max(-dist, 0.0) * 6.0);
  float rip = sin(dist * 54.0 - p * 24.0 + uv.y * 5.0) * exp(-abs(dist) * 12.0);
  vec2 nrm = vec2(dir * (-dist * 5.5 * band + rip * 0.35), cos(uv.y * 8.5 + p * 7.5 + uSeed.z * 12.0) * 0.45 * band);
  vec2 off = nrm * 0.044 * env;
  off.x /= ASP;
  float m = 1.0 - smoothstep(-0.03, 0.03, dist);
  vec3 a = getA(mirror(uv + off * 0.7));
  vec3 b = getB(mirror(uv - off));
  vec3 col = mix(a, b, m);
  vec3 aqua = vec3(0.06, 0.74, 1.0);
  vec3 lime = vec3(0.45, 0.98, 0.52);
  float caus = pow(max(0.5 + 0.5 * sin(uv.y * 30.0 + dist * 46.0 - p * 14.0), 1e-6), 5.0);
  float ridge = exp(-abs(dist) * 65.0);
  col = mix(col, col * 0.75 + mix(aqua, lime, 0.35 * uv.y) * 0.72, (band * 0.4 + wake * 0.26) * env);
  col += mix(aqua, vec3(1.0), 0.62) * (ridge * 0.88 + caus * (band + wake * 0.6) * 0.68) * env;
  // Glossy rising bubbles riding the wave crest.
  vec2 bg = vec2(uv.x * ASP, uv.y) * 8.5 + vec2(-dir * p * 2.5, -p * 2.8);
  vec2 bh = hash22(floor(bg) + floor(uSeed.z * 37.0));
  vec2 bd = fract(bg) - 0.5 - (bh - 0.5) * 0.45;
  float br = 0.14 + 0.16 * bh.y;
  float bl = length(bd) / br;
  float bIn = smoothstep(1.0, 0.82, bl) * step(0.42, bh.x) * (band + wake * 0.75) * env;
  float bRim = smoothstep(0.65, 0.98, bl) * bIn;
  float bSpec = exp(-dot(bd / br - vec2(-0.35, 0.38), bd / br - vec2(-0.35, 0.38)) * 12.0) * bIn;
  col += (mix(aqua, vec3(1.0), 0.6) * bRim * 0.6 + vec3(1.0) * bSpec * 1.1);
  // Sweeping Aero sun lens flare and ghosts riding along the wave front.
  float fx = dir > 0.0 ? front : 1.0 - front;
  float fy = 0.56 + 0.22 * sin(p * 3.2 + uSeed.y * 6.0);
  vec2 q = toQ(uv);
  vec2 fc = toQ(vec2(fx, fy));
  vec2 fd = q - fc;
  float fr = length(fd);
  col += vec3(1.0, 0.99, 0.94) * (0.85 * exp(-fr * 12.0) + 0.32 * exp(-fr * 3.5)) * env;
  col += mix(aqua, vec3(1.0), 0.5) * exp(-abs(fd.y) * 95.0) * exp(-abs(fd.x) * 1.8) * 0.88 * env;
  for (int i = 1; i <= 3; i++) {
    float fi = float(i);
    vec2 gc = mix(fc, -fc * 0.85, 0.38 * fi);
    float gr = 0.03 + 0.025 * fi;
    float gd = length(q - gc);
    float ghost = smoothstep(gr, gr * 0.78, gd) * (0.4 + 0.6 * smoothstep(gr * 0.55, gr, gd));
    col += mix(lime, aqua, fi / 3.0) * ghost * 0.22 * env;
  }
  return col;
}`,

  // Extinct Futures: black Vectorhearts swirls and winged motifs grow from the corners,
  // fill the frame, then invert colors to reveal B.
  'ink-bloom': `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  vec2 q = toQ(uv);
  vec2 hs = vec2(ASP, 1.0) * 0.5;
  float maxR = length(hs);
  // Evaluate all four corners and combine with min() so winged swirls never seam across axes.
  float field = 1e3;
  vec2 bestLoc = vec2(0.0);
  float bestCh = 0.0;
  for (int ci = 0; ci < 4; ci++) {
    vec2 sgn = vec2(ci == 1 || ci == 3 ? 1.0 : -1.0, ci >= 2 ? 1.0 : -1.0);
    vec2 corner = sgn * hs;
    float ch = hash21(sgn * 3.7 + uSeed.xy * 23.0);
    vec2 loc = -sgn * (q - corner);
    float r = length(loc);
    float ang = atan(loc.y, loc.x);
    float wing = 0.14 * sin(ang * 2.0) + 0.095 * sin(ang * 10.0 + ch * 5.0) + 0.042 * sin(ang * 22.0 - r * 7.0);
    float swirl = 0.07 * sin(r * 22.0 - ang * 5.0 + uSeed.z * 11.0) * smoothstep(0.04, 0.35, r);
    float f = r - (wing + swirl);
    if (f < field) {
      field = f;
      bestLoc = loc;
      bestCh = ch;
    }
  }
  bool first = p < 0.5;
  float g = first ? smooth01(p * 2.0) : smooth01((p - 0.5) * 2.0);
  float reach = first ? mix(-0.18, maxR + 0.14, g) : mix(maxR + 0.14, -0.18, g);
  float edge = field - reach;
  float ink = 1.0 - smoothstep(-0.008, 0.008, edge);
  // Crisp ink splatter droplets dancing just ahead of the vector flourish front.
  vec2 sg = bestLoc * 15.0 + vec2(bestCh * 13.0, uSeed.z * 9.0);
  vec2 sh = hash22(floor(sg));
  float dr = (0.09 + 0.2 * sh.x) * smoothstep(0.24, 0.0, max(edge, 0.0)) * step(0.0, edge) * sin(PI * g);
  float splat = smoothstep(dr + 0.03, dr - 0.03, length(fract(sg) - 0.5 - (sh - 0.5) * 0.45)) * step(0.48, sh.y);
  float mask = max(ink, splat);
  float rim = exp(-abs(edge) * 110.0) * sin(PI * g);
  if (first) {
    vec3 base = getA(uv);
    vec3 blackInk = vec3(0.014, 0.012, 0.024);
    vec3 col = mix(base, blackInk, mask);
    col += mix(vec3(1.0), accent(), 0.45) * rim * 0.85;
    return col;
  }
  // Second half: inverted negative cutout retracts cleanly back into the corners.
  vec3 b = getB(uv);
  vec3 invTone = mix(vec3(0.98, 0.97, 1.0), max(vec3(1.0) - b * 0.65, vec3(0.0)) + accent() * 0.25, 0.45);
  vec3 col = mix(b, invTone, mask);
  col = mix(col, vec3(0.02, 0.015, 0.04), rim * 0.85);
  return col;
}`,

  // Extinct Futures: an oversized rubbery Corporate Memphis (Alegria) arm stretches across,
  // morphs into a flat geometric blob covering the frame, then snaps back to reveal B.
  'alegria-wipe': `
float alCap(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float alSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  q.x *= dir;
  float halfW = ASP * 0.5;
  bool first = p < 0.5;
  // Extend across in [0..0.5], snap elastically back in [0.5..1].
  float t = first ? smooth01(p * 2.0) : 1.0 - smooth01((p - 0.5) * 2.0);
  float recoil = first ? 0.0 : sin((p - 0.5) * 2.0 * PI * 2.0) * 0.07 * (1.0 - (p - 0.5) * 2.0);
  float reach = clamp(t + recoil, 0.0, 1.06);
  float bend = (uSeed.y - 0.5) * 0.28;
  vec2 sh = vec2(-halfW - 0.42, -0.14 + bend);
  vec2 wr = vec2(mix(-halfW - 0.34, halfW * 0.72, reach), 0.04 - bend * 0.4 + 0.08 * sin(reach * PI));
  vec2 el = mix(sh, wr, 0.48) + vec2(0.0, 0.16 * sin(reach * PI) + bend * 0.5);
  // Rubbery Alegria arm (flared forearm, exaggerated giant hand with five chunky fingers).
  float armD = alSmin(alCap(q, sh, el, 0.11, 0.095), alCap(q, el, wr, 0.095, 0.125), 0.08);
  vec2 cuffP = mix(sh, el, 0.62);
  float cuffD = alCap(q, cuffP - vec2(0.05, 0.0), cuffP + vec2(0.05, 0.0), 0.125, 0.125);
  vec2 palm = wr + vec2(0.11, 0.01);
  float handD = length((q - palm) * vec2(0.88, 1.05)) - 0.145;
  for (int i = 0; i < 5; i++) {
    float fi = float(i) - 2.0;
    float fa = fi * 0.34 + 0.15 * sin(p * 2.0 * PI);
    vec2 fdir = vec2(cos(fa), sin(fa));
    float flen = i == 0 ? 0.14 : 0.185 - abs(fi) * 0.018;
    handD = alSmin(handD, alCap(q, palm + fdir * 0.08, palm + fdir * (0.08 + flen), 0.046, 0.036), 0.03);
  }
  // Morph into a giant flat organic geometric blob peaking sharply at p = 0.5.
  float blobPhase = smoothstep(0.32, 0.5, p) * (1.0 - smoothstep(0.5, 0.68, p));
  float fullBlob = smoothstep(0.47, 0.5, p) * (1.0 - smoothstep(0.5, 0.53, p));
  vec2 bc = mix(palm, vec2(0.0), smooth01(blobPhase));
  vec2 bd = q - bc;
  float ba = atan(bd.y, bd.x);
  float lump = 1.0 + 0.14 * sin(ba * 3.0 + uSeed.z * 6.0) + 0.08 * cos(ba * 5.0 - p * 5.0);
  float maxR = length(vec2(halfW, 0.5)) * 1.15;
  float blobR = mix(0.01, maxR, pow(max(blobPhase, 1e-6), 0.85)) + fullBlob * 0.42;
  float blobD = length(bd) / lump - blobR;
  float bodyD = alSmin(armD, blobD, 0.14 * blobPhase + 0.01);
  float allD = min(bodyD, handD);
  float aa = 2.0 / max(uResolution.y, 1.0);
  float bodyM = smoothstep(aa, -aa, bodyD);
  float handM = smoothstep(aa, -aa, handD) * (1.0 - smoothstep(0.45, 0.72, blobPhase));
  float cuffM = smoothstep(aa, -aa, max(cuffD, armD - 0.005)) * (1.0 - smoothstep(0.55, 0.72, blobPhase));
  // Iconic flat matte Alegria colours (cobalt sleeve/blob, warm coral hand, butter-yellow & mint accents).
  vec3 cobalt = vec3(0.18, 0.39, 0.93);
  vec3 coral = vec3(0.98, 0.47, 0.34);
  vec3 butter = vec3(1.0, 0.82, 0.25);
  vec3 mint = vec3(0.46, 0.87, 0.74);
  vec3 fill = cobalt;
  // Playful flat geometric shapes appear cleanly inside the morphing blob.
  float accentPop = smoothstep(0.28, 0.75, blobPhase);
  if (accentPop > 0.01) {
    float dot1 = smoothstep(aa, -aa, length(q - vec2(-0.28, 0.18)) - 0.16 * accentPop);
    float dot2 = smoothstep(aa, -aa, length((q - vec2(0.32, -0.16)) * vec2(0.75, 1.25)) - 0.19 * accentPop);
    float ring = smoothstep(aa, -aa, abs(length(q - vec2(0.05, 0.24)) - 0.11 * accentPop) - 0.022 * accentPop);
    fill = mix(fill, mint, dot1);
    fill = mix(fill, coral, dot2);
    fill = mix(fill, butter, ring);
  }
  vec3 base = first ? getA(uv) : getB(uv);
  vec3 col = mix(base, fill, bodyM);
  col = mix(col, butter, cuffM);
  col = mix(col, coral, handM);
  // Crisp dark-navy flat vector outline around the arm & hand.
  float outline = smoothstep(aa * 2.2, 0.0, abs(allD)) * smoothstep(0.02, 0.1, t) * (1.0 - fullBlob);
  col = mix(col, vec3(0.08, 0.11, 0.26), outline * 0.65);
  return col;
}`,

  // Bloom: concentric multi-tier petal rings unfurl outward on beat swells,
  // refracting B along curled iridescent rims.
  'petal-unfurl': `${BLOOM_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  float prog = mix(smooth01(p), rhy.y, 0.62);
  float env = sin(PI * p);

  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.26);
  vec2 dq = q - c;
  float r = length(dq);
  vec2 dir = dq / max(r, 1e-4);
  float maxR = length(abs(c) + vec2(ASP, 1.0) * 0.5) + 0.22;
  float pet = 5.0 + floor(uSeed.z * 4.0);
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  float px = 1.6 / max(uResolution.y, 1.0);

  // Outer petal tier reveals B; mid and inner offset whorls trail behind with translucent colour bands.
  float t0 = clamp(prog / 0.84, 0.0, 1.0);
  float t1 = clamp((prog - 0.10) / 0.82, 0.0, 1.0);
  float t2 = clamp((prog - 0.20) / 0.80, 0.0, 1.0);

  float a0 = atan(dq.y, dq.x) + sgn * (0.45 * (1.0 - t0) + 0.12 * rhy.z);
  float sh0 = 0.54 + 0.46 * pow(max(abs(cos(a0 * pet * 0.5)), 1e-6), mix(1.35, 0.55, t0));
  float d0 = r - ease(t0) * maxR * 1.18 * sh0;

  float a1 = atan(dq.y, dq.x) + PI / pet - sgn * (0.35 * (1.0 - t1));
  float sh1 = 0.50 + 0.50 * pow(max(abs(cos(a1 * pet * 0.5)), 1e-6), mix(1.45, 0.58, t1));
  float d1 = r - ease(t1) * maxR * 1.12 * sh1;

  float a2 = atan(dq.y, dq.x) + sgn * (0.28 * (1.0 - t2));
  float sh2 = 0.56 + 0.44 * pow(max(abs(cos(a2 * pet * 0.5)), 1e-6), mix(1.2, 0.5, t2));
  float d2 = r - ease(t2) * maxR * 1.08 * sh2;

  vec2 off = dir * 0.024 * exp(-abs(d0) * 26.0) * env;
  off.x /= ASP;
  vec3 a = getA(mirror(uv + off * 0.7)) * (1.0 - 0.35 * exp(-max(d0, 0.0) * 16.0) * env);
  vec3 b = getB(mirror(toUv(c + dq / mix(1.14, 1.0, ease(t0))) - off * 0.6));

  float m0 = 1.0 - smoothstep(-px, px, d0);
  float m1 = (1.0 - smoothstep(-px * 2.0, px * 2.0, d1)) * smoothstep(-0.14, 0.02, d1);
  float m2 = (1.0 - smoothstep(-px * 2.0, px * 2.0, d2)) * smoothstep(-0.12, 0.02, d2);

  vec3 col = mix(a, b, m0);
  vec3 rim0 = blRich(blPal(a0 / (2.0 * PI) + p * 0.8 + uSeed.z), 2.4);
  vec3 rim1 = blRich(blPal(a1 / (2.0 * PI) + p * 0.8 + 0.33 + uSeed.z), 2.6);
  vec3 rim2 = blRich(blPal(a2 / (2.0 * PI) + p * 0.8 + 0.66 + uSeed.z), 2.6);

  // Translucent iridescent petal lips between the three tiers.
  col = mix(col, mix(b, rim1 * 0.85, 0.48), m1 * env * 0.85);
  col = mix(col, mix(b, rim2 * 0.9, 0.42), m2 * env * 0.75);
  col += rim0 * (1.55 * exp(-abs(d0) * 65.0) + 0.30 * exp(-abs(d0) * 16.0)) * env * (0.85 + 0.45 * rhy.z);
  col += rim1 * exp(-abs(d1) * 55.0) * env * 0.85;
  col += rim2 * exp(-abs(d2) * 55.0) * env * 0.75;
  return col;
}`,

  // Bloom: sculpted overlapping petals spiral shut on beats into a glowing bud,
  // then blossom wide open to unveil B.
  'corolla-iris': `${BLOOM_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  vec2 q = toQ(uv);
  float maxR = length(vec2(ASP, 1.0)) * 0.52 + 0.12;
  float pet = 6.0 + 2.0 * floor(uSeed.y * 2.0);
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  float px = 1.5 / max(uResolution.y, 1.0);

  const float MID = 0.48;
  bool closing = p < MID;
  float u = closing ? p / MID : (p - MID) / (1.0 - MID);
  float eu = mix(ease(u), smooth01(u), 0.35);
  // Aperture radius shrinks to 0 at MID, then blooms back out to full frame.
  float openFrac = closing ? (1.0 - eu) : eu;
  float rad = openFrac * maxR * 1.15;

  float spin = sgn * (rhy.y * 1.9 + (closing ? 0.8 * eu : -0.8 * (1.0 - eu)));
  float r = length(q);
  float ang = atan(q.y, q.x) + spin + 0.32 * r * (1.0 - openFrac) * sgn;
  float sector = 2.0 * PI / pet;
  float localA = mod(ang, sector) / sector;
  float petalCurve = 0.62 + 0.38 * pow(max(abs(cos(ang * pet * 0.5)), 1e-6), 0.72);
  float d = r - rad * petalCurve;

  // Base picture visible inside the floral aperture.
  vec2 innerUv = closing
    ? toUv(q * mix(1.0, 1.12, eu))
    : toUv(q / mix(1.14, 1.0, eu));
  vec3 pic = closing ? getA(mirror(innerUv)) : getB(mirror(innerUv));

  // Sculpted plump iridescent petals forming the shutter blades outside the aperture.
  float blade = 1.0 - smoothstep(-px, px, -d);
  float symA = abs(localA - 0.5) * 2.0;
  float vein = 0.5 + 0.5 * cos(symA * PI);
  float overlapShadow = smoothstep(0.0, 0.14, localA) * smoothstep(1.0, 0.86, localA);
  float hue = floor(mod(ang, 2.0 * PI) / sector) / pet * 0.5 + r * 0.65 + symA * 0.22 + p * 0.7 + uSeed.z;
  vec3 petCol = blGlossBand(hue, r * 1.35 + symA * 0.75 - p * 1.1, (0.38 + 0.62 * vein) * (0.28 + 0.72 * overlapShadow));
  petCol += mix(blRich(blPal(hue + 0.3), 3.0), vec3(1.3), 0.5) * exp(-abs(d) * 42.0) * (0.8 + 0.5 * rhy.z);

  float env = sin(PI * p);
  // Soft luminous stamen bud flash right at the midpoint switch.
  float bd = (p - MID) * 7.5;
  float bud = exp(-bd * bd);
  vec3 col = mix(pic * (1.0 - 0.25 * exp(-max(-d, 0.0) * 18.0) * env), petCol, blade);
  col += blRich(blPal(hue + 0.45), 2.2) * exp(-r * 5.0) * bud * 0.85;
  col += blRich(blPal(hue + 0.2), 2.2) * exp(-abs(d) * 80.0) * env * (1.2 + 0.5 * rhy.z);
  return col;
}`,

  // Bloom: a beat-synced diagonal breeze of overlapping translucent petals
  // sweeps A away and unveils B in its wake.
  'petal-cascade': `${BLOOM_FX}
float pcPetal(vec2 lp, float halfLen, float rad) {
  // Plump rounded pill / capsule petal silhouette.
  float dx = max(abs(lp.x) - halfLen, 0.0);
  return length(vec2(dx, lp.y)) - rad;
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  float prog = mix(smooth01(p), rhy.y, 0.52);
  float env = sin(PI * p);

  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  float tilt = (uSeed.y - 0.5) * 0.42;
  float coord = (dir > 0.0 ? uv.x : 1.0 - uv.x) + tilt * (uv.y - 0.5);
  float front = mix(-0.34, 1.34, prog);
  float wave = 0.045 * sin(uv.y * 10.0 + prog * 8.0 + uSeed.z * 11.0);
  float dist = coord - (front + wave);

  vec2 refractOff = vec2(dir * 0.022 / ASP, 0.008 * sin(uv.y * 12.0)) * exp(-dist * dist * 24.0) * env;
  float mask = 1.0 - smoothstep(-0.04, 0.04, dist);
  vec3 col = mix(getA(mirror(uv + refractOff)), getB(mirror(uv - refractOff * 0.7)), mask);

  // Three depth layers of drifting sculpted petals concentrated across the gust front.
  vec2 q = toQ(uv);
  float gust = prog * 2.1 + 0.05 * rhy.z;
  float band = exp(-dist * dist * 13.0) * env;
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    float scale = 2.8 + fl * 1.25;
    vec2 flow = vec2(-dir * gust * (1.1 + 0.32 * fl), -gust * (0.25 + 0.14 * fl) * (uSeed.y < 0.5 ? 1.0 : -1.0));
    vec2 g = q * scale + flow + vec2(fl * 7.3, uSeed.z * 19.0);
    vec2 cell = floor(g);
    vec2 f = fract(g) - 0.5;
    vec2 h = hash22(cell + fl * 31.0);
    vec2 off = (h - 0.5) * 0.32;
    float spin = (h.x - 0.5) * 2.6 + prog * 2.8 * (h.y - 0.5) + 0.25 * rhy.z;
    vec2 lp = rot(spin) * (f - off);
    float rad = 0.17 + 0.05 * h.x;
    float pd = pcPetal(lp, 0.14 + 0.08 * h.y, rad);
    float show = step(0.16, h.x) * band * smoothstep(0.025, -0.025, pd);
    if (show > 0.01) {
      // Symmetric cross-section gradient across each plump pill petal (no lighting).
      float across = clamp((pd + rad) / rad, 0.0, 1.0);
      float form = 0.45 + 0.55 * sqrt(max(1.0 - across * across, 0.0));
      float hue = h.y * 0.55 + across * 0.55 + p * 0.5 + fl * 0.18;
      vec3 pCol = blGlossBand(hue, across * 1.25 - p * 1.0 + h.y, form);
      col = mix(col, pCol, show * (0.82 + 0.16 * (1.0 - fl * 0.25)));
    }
  }
  col += blRich(blPal(uv.y * 0.5 + p * 0.9 + uSeed.z), 2.2) * exp(-abs(dist) * 38.0) * env * (0.55 + 0.35 * rhy.z);
  return col;
}`,

  // Bloom: rhythmic botanical kaleidoscope that steps its petal symmetry on
  // beats, morphs A to B through a prism stamen core, and unfolds cleanly.
  'kaleido-bloom': `${BLOOM_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  float env = sin(PI * p);
  float beatKick = rhy.z;

  vec2 q = toQ(uv);
  float r = length(q);
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  float segs = 6.0 + 2.0 * floor(uSeed.y * 3.0);
  float sector = 2.0 * PI / segs;

  float rotA = sgn * (1.75 * rhy.y + 0.45 * env);
  float a = atan(q.y, q.x) + rotA;
  float ka = abs(mod(a, sector) - 0.5 * sector);
  float petalScale = 1.0 - 0.30 * env - 0.08 * beatKick + 0.06 * env * cos(ka * segs);
  vec2 folded = vec2(cos(ka), sin(ka)) * r * petalScale;
  vec2 kuv = mirror(toUv(folded));
  vec2 s = mix(uv, kuv, smooth01(min(env * 1.55, 1.0)));

  // Prism chromatic dispersion peaking at the midpoint fold.
  vec2 caDir = (q / max(r, 1e-4)) * (0.014 * env * (1.0 + 0.55 * beatKick));
  caDir.x /= ASP;
  float sw = smoothstep(0.35, 0.65, p);
  vec3 colA = vec3(getA(mirror(s + caDir)).r, getA(s).g, getA(mirror(s - caDir)).b);
  vec3 colB = vec3(getB(mirror(s + caDir)).r, getB(s).g, getB(mirror(s - caDir)).b);
  vec3 col = mix(colA, colB, sw);

  // Iridescent petal-fold ribs and glowing stamen mandala at the centre.
  float rib = exp(-ka * 24.0) + exp(-abs(ka - 0.5 * sector) * 24.0);
  float stamen = exp(-r * 6.5) * (0.55 + 0.45 * cos(ka * segs * 2.0));
  vec3 tint = blRich(blPal(r * 0.9 + p * 1.1 + uSeed.z), 2.8);
  col += tint * (rib * 0.32 + stamen * 0.85) * env * (0.85 + 0.5 * beatKick);
  return col;
}`,

  // Bloom: harmonic flower-shaped ripple rings expand on each beat, switching
  // sculpted zones from A to B with liquid refraction and glowing pollen bokeh.
  'pollen-pulse': `${BLOOM_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  float prog = mix(smooth01(p), rhy.y, 0.58);
  float env = sin(PI * p);

  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.30);
  vec2 dq = q - c;
  float r = length(dq);
  vec2 dir = dq / max(r, 1e-4);
  float ang = atan(dq.y, dq.x);
  float pet = 5.0 + floor(uSeed.z * 4.0);
  float petalMod = 0.78 + 0.22 * cos(ang * pet + p * 2.4 * (uSeed.x < 0.5 ? 1.0 : -1.0));
  float rf = r / petalMod;
  float maxR = (length(abs(c) + vec2(ASP, 1.0) * 0.5) + 0.12) / 0.56;

  float front = mix(-0.18, maxR + 0.18, prog);
  float dist = rf - front;
  float wave = sin(rf * 28.0 - rhy.x * 2.0 * PI) * exp(-abs(dist) * 4.2);
  vec2 off = dir * wave * 0.026 * env;
  off.x /= ASP;

  float m = 1.0 - smoothstep(-0.11, 0.11, dist);
  vec3 col = mix(getA(mirror(uv + off)), getB(mirror(uv - 0.7 * off)), m);

  // Iridescent crest highlight along the floral ripple.
  vec3 crestCol = blRich(blPal(ang / (2.0 * PI) + rf * 0.7 - p * 0.8 + uSeed.z), 2.6);
  col += crestCol * (0.95 * exp(-abs(dist) * 28.0) + 0.38 * pow(max(wave * 0.5 + 0.5, 1e-6), 6.0) * exp(-abs(dist) * 5.0)) * env * (0.85 + 0.5 * rhy.z);

  // Soft pollen bokeh orbs drifting along the expanding floral wave crest.
  float crestBand = exp(-abs(dist) * 5.5) * env;
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = (q - c) * (8.5 + 5.0 * fl) - dir * prog * (2.6 + fl) + fl * 13.7;
    vec2 h = hash22(floor(g) + floor(uSeed.z * 43.0) + fl * 17.0);
    vec2 bd = fract(g) - 0.5 - (h - 0.5) * 0.45;
    float br = 0.16 + 0.14 * h.y;
    float orb = smoothstep(br, br * 0.25, length(bd)) * step(0.45, h.x) * crestBand;
    col += mix(blRich(blPal(h.y + p + fl * 0.3), 2.4), vec3(1.0), 0.35) * orb * (0.75 + 0.45 * rhy.z);
  }
  return col;
}`,

  // Bloom: radial lotus facets lift and curl on beat steps, revealing
  // iridescent curved petal undersides before settling flat onto B.
  'lotus-fold': `${BLOOM_FX}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  vec4 rhy = blRhythm(p, S);
  float prog = mix(p, rhy.y, 0.52);

  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.18);
  vec2 dq = q - c;
  float r = length(dq);
  float ang = atan(dq.y, dq.x);
  float segs = 6.0 + 2.0 * floor(uSeed.y * 3.0);
  float sector = 2.0 * PI / segs;
  float idx = floor((ang + PI) / sector);
  float midA = (idx + 0.5) * sector - PI;
  float localA = ang - midA;

  // Alternate lotus whorls stagger their fold rhythmically across the bar.
  float alt = mod(idx, 2.0);
  float delay = alt * 0.22 + hash11(idx * 3.7 + uSeed.z * 29.0) * 0.18;
  float lt = clamp((prog - delay) / 0.60, 0.0, 1.0);
  float theta = ease(lt) * PI;
  float cf = cos(theta);
  float sf = sin(theta);

  // Rotate into the sector's radial/tangential frame to curl each petal facet.
  vec2 radDir = vec2(cos(midA), sin(midA));
  vec2 tanDir = vec2(-radDir.y, radDir.x);
  float uRad = dot(dq, radDir);
  float uTan = dot(dq, tanDir);
  float curlScale = mix(1.0, 0.78, sf);
  vec2 srcQ = c + radDir * (uRad / max(abs(cf), 0.18)) * curlScale + tanDir * uTan;
  vec2 srcUv = mirror(toUv(srcQ));

  vec3 pic = cf >= 0.0 ? getA(srcUv) : getB(srcUv);
  float sheen = pow(max(sf, 1e-6), 1.4);
  float edgeGlow = exp(-abs(abs(localA) - 0.5 * sector) * 34.0) * sf;
  float hue = idx / segs + r * 0.75 + p * 0.65 + uSeed.z;
  float lobeGloss = 0.5 + 0.5 * cos(localA * segs);
  vec3 underside = blGlossBand(hue, r * 1.25 + lobeGloss * 0.65 - p * 1.1, 0.35 + 0.65 * lobeGloss);

  // Mid-fold exposes the glossy iridescent petal underside; ends settle cleanly to A or B.
  float flipMask = smoothstep(0.68, 0.08, abs(cf)) * smoothstep(0.0, 0.08, lt) * smoothstep(1.0, 0.92, lt);
  vec3 col = mix(pic * mix(1.0, 0.35 + 0.65 * abs(cf), sf), underside, flipMask * 0.88);
  col += mix(blRich(blPal(hue + 0.35), 2.8), vec3(1.3), 0.45) * (edgeGlow * 0.9 + sheen * exp(-r * 6.0) * 0.55) * (0.85 + 0.45 * rhy.z);
  return col;
}`,
  // Donk: B inside a five-point star that spins and grows from the middle.
  'star-wipe': `
float star5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
vec3 transition(vec2 uv, float p) {
  vec2 q = rot(p * PI * (uSeed.x > 0.5 ? 1.5 : -1.5)) * toQ(uv);
  float d = star5(q, smooth01(p) * 2.8, 0.5);
  float m = 1.0 - smoothstep(-0.004, 0.004, d);
  vec3 col = mix(getA(uv), getB(uv), m);
  float env = sin(PI * p);
  return col + mix(vec3(1.0, 0.9, 0.3), accent(), 0.4) * (2.0 * exp(-abs(d) * 90.0) + 0.4 * exp(-abs(d) * 14.0)) * env;
}`,

  // Donk: B inside a pink heart that beats as it grows.
  'heart-wipe': `
float dot2(vec2 v) { return dot(v, v); }
float heart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float beat = 1.0 + 0.12 * env * pow(max(abs(sin(p * 4.0 * PI)), 1e-6), 6.0);
  float s = max(smooth01(p) * 3.4 * beat, 1e-4);
  vec2 q = toQ(uv) / s + vec2(0.0, 0.5);
  float d = heart(q) * s + 0.01 * (1.0 - smoothstep(0.98, 1.0, p));
  float m = 1.0 - smoothstep(-0.004, 0.004, d);
  vec3 col = mix(getA(uv) * (1.0 - 0.35 * env), getB(uv), m);
  vec3 pink = vec3(1.0, 0.25, 0.6);
  return col + pink * (2.2 * exp(-abs(d) * 80.0) + 0.6 * exp(-max(d, 0.0) * 10.0) * (1.0 - m)) * env;
}`,

  // Donk: B spins in from the middle like a newspaper headline, white margin and all.
  newspaper: `
vec3 transition(vec2 uv, float p) {
  float e = 1.0 - pow(max(1.0 - p, 1e-6), 3.0);
  float s = max(e, 1e-4);
  float spins = (3.0 + floor(uSeed.x * 2.0)) * (uSeed.y > 0.5 ? 1.0 : -1.0);
  vec2 q = toQ(uv);
  vec2 lq = rot((1.0 - e) * spins * 2.0 * PI) * q / s;
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  float outer = max(abs(lq.x) - hb.x, abs(lq.y) - hb.y);
  vec3 col = getA(uv) * mix(1.0, 0.35, smooth01(p * 3.0));
  float margin = 0.06 * (1.0 - e);
  if (outer < margin) col = vec3(0.92, 0.9, 0.82) * (0.9 + 0.1 * vnoise(lq * 90.0));
  if (outer < 0.0) col = getB(toUv(lq));
  return col;
}`,

  // Donk: A switches off like a tube set, squeezed to a line and a dot; B switches on the same way.
  'crt-off': `
vec3 transition(vec2 uv, float p) {
  bool first = p < 0.5;
  float t = first ? p * 2.0 : (1.0 - p) * 2.0;
  float sy = mix(1.0, 0.006, smooth01(t / 0.6));
  float sx = mix(1.0, 0.004, smooth01((t - 0.55) / 0.45));
  vec2 q = toQ(uv);
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  vec2 lq = q / vec2(sx, sy);
  float inside = step(abs(lq.x), hb.x) * step(abs(lq.y), hb.y);
  vec3 src = first ? getA(toUv(lq)) : getB(toUv(lq));
  float glow = smoothstep(0.25, 1.0, t);
  vec3 col = src * inside * (1.0 + 2.0 * glow) + vec3(0.85, 0.92, 1.0) * inside * glow * 1.2;
  float over = max(abs(q.x) - hb.x * sx, 0.0);
  col += vec3(0.7, 0.85, 1.0) * glow * exp(-abs(q.y) * 90.0) * exp(-over * 40.0) * 0.8;
  col += vec3(1.0) * smoothstep(0.85, 1.0, t) * exp(-length(q) * 30.0) * 2.0;
  return col;
}`,

  // Donk: B arrives over a slow modem, coarse rows first, then sharper passes top to bottom.
  'dial-up': `
vec3 pixelB(vec2 uv, float b) {
  if (b <= 1.0) return getB(uv);
  vec2 cells = uResolution / b;
  return getB((floor(uv * cells) + 0.5) / cells);
}
vec3 transition(vec2 uv, float p) {
  const float ROWS = 16.0;
  float y = 1.0 - uv.y;
  vec3 col = getA(uv);
  float front = 0.0;
  float scale = max(uResolution.y / 360.0, 0.5);
  for (int k = 0; k < 3; k++) {
    float start = float(k) * 0.27;
    float f = clamp((p - start) / 0.45, 0.0, 1.0);
    float loaded = floor(f * ROWS + 1e-4) / ROWS;
    if (y < loaded) {
      float b = k == 0 ? 28.0 * scale : k == 1 ? 7.0 * scale : 1.0;
      col = pixelB(uv, b);
    }
    if (f > 0.0 && f < 1.0) front = max(front, exp(-abs(y - loaded - 0.5 / ROWS) * ROWS * 4.0));
  }
  return col + accent() * front * 0.35 * sin(PI * p);
}`,

  // Donk: B pours down over A as glossy goo with drips, a tar shadow ahead of it.
  goo: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float x = uv.x * ASP;
  float n = vnoise(vec2(x * 6.0 + uSeed.x * 40.0, uSeed.y * 10.0));
  float n2 = vnoise(vec2(x * 21.0 + 5.0, uSeed.z * 10.0 + 3.0));
  float drip = pow(max(n, 1e-6), 3.0) * 0.9 + 0.12 * n2;
  float reach = smooth01(p) * 1.3 - 0.02 + drip * 0.5 * env;
  float d = reach - (1.0 - uv.y);
  float m = smoothstep(-0.004, 0.004, d);
  float rim = exp(-max(d, 0.0) * 30.0) * m;
  vec3 b = getB(uv + vec2(0.0, 0.05 * rim * env));
  vec3 a = getA(uv) * (1.0 - 0.7 * exp(-max(-d, 0.0) * 20.0) * env);
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.45 * exp(-abs(d) * 70.0) * env;
  col += mix(vec3(1.0), accent(), 0.3) * exp(-abs(d - 0.012) * 200.0) * m * env * 1.4;
  return col;
}`,

  // Donk: a fireball falls, hits, and the shock wave rings B outwards from the crater.
  meteor: `
vec3 transition(vec2 uv, float p) {
  const float HIT = 0.3;
  vec2 q = toQ(uv);
  vec2 impact = toQ(0.3 + 0.4 * uSeed.xy);
  float side = uSeed.z > 0.5 ? 1.0 : -1.0;
  vec2 start = impact + vec2(-side * (ASP * 0.5 + 0.6), 1.4);
  vec2 v = normalize(impact - start);
  float t = clamp((p - HIT) / (1.0 - HIT), 0.0, 1.0);
  float after = step(HIT, p) * (1.0 - t);
  float maxR = length(vec2(ASP, 1.0)) * 0.5 + length(impact) + 0.1;
  float R = p < HIT ? -1.0 : (1.0 - (1.0 - t) * (1.0 - t)) * maxR * 1.1;
  float r = length(q - impact);
  float ring = r - R;
  vec2 dir = (q - impact) / max(r, 1e-4);
  vec2 warp = dir * 0.035 * exp(-abs(ring) * 25.0) * after;
  warp.x /= ASP;
  vec2 shake = vec2(sin(p * 173.0), cos(p * 211.0)) * 0.012 * exp(-t * 5.0) * after;
  float inside = 1.0 - smoothstep(-0.01, 0.01, ring);
  vec3 col = mix(getA(uv + shake + warp), getB(uv - warp), inside);
  vec3 fire = mix(vec3(1.0, 0.42, 0.08), accent(), 0.3);
  col += fire * (2.2 * exp(-abs(ring) * 60.0) + 0.5 * exp(-abs(ring) * 12.0)) * after;
  col += vec3(1.0, 0.85, 0.6) * exp(-r * 9.0) * exp(-t * 5.0) * after * 2.0;
  if (p < HIT) {
    vec2 pos = mix(start, impact, pow(max(p / HIT, 1e-6), 1.6));
    vec2 d = q - pos;
    float along = dot(d, -v);
    float across = abs(dot(d, vec2(-v.y, v.x)));
    float trail = step(0.0, along) * exp(-along * 3.0) * exp(-across * across * 900.0 / (1.0 + along * 6.0));
    float head = exp(-length(d) * 28.0);
    col = col * (1.0 - 0.3 * smooth01(p / HIT)) + (fire * trail * 1.6 + vec3(1.0, 0.9, 0.7) * head * 3.0) * smoothstep(0.0, 0.05, p);
  }
  return col;
}`,

  // Donk: a hypnotic spiral opens onto B, rainbow along its leading edge.
  hypno: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float env = sin(PI * p);
  float r = length(q);
  float arms = 2.0 + floor(uSeed.x * 3.0);
  float a = atan(q.y, q.x);
  float s = fract(a / (2.0 * PI) * arms + log(max(r, 1e-3)) * 1.6 - p * 3.0);
  float w = p * 1.25 - 0.12;
  float m = 1.0 - smoothstep(w - 0.025, w + 0.025, s);
  vec2 tw = toUv(rot(env * 0.5 / (r + 0.3)) * q);
  vec3 col = mix(getA(tw), getB(tw), m);
  vec3 rainbow = 0.5 + 0.5 * cos(2.0 * PI * (s * 2.0 + p + vec3(0.0, 0.33, 0.67)));
  return col + rainbow * exp(-abs(s - w) * 70.0) * env * 1.2;
}`,

  // Donk: the picture wobbles like jelly while B sets in.
  jelly: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  vec2 q = toQ(uv);
  vec2 base = vec2(0.0, -0.5);
  float k = env * 0.22 * sin(p * 6.0 * PI);
  vec2 lq = q - base;
  lq *= vec2(1.0 + k, 1.0 / (1.0 + k));
  lq += vec2(sin(q.y * 9.0 + p * 20.0), sin(q.x * 7.0 - p * 17.0)) * 0.025 * env;
  vec2 s = mirror(toUv(lq + base));
  vec3 col = mix(getA(s), getB(s), smoothstep(0.35, 0.65, p));
  float sheen = pow(max(sin((q.x + q.y) * 3.0 - p * 9.0), 1e-6), 24.0);
  return col * (1.0 + 0.1 * env) + accent() * sheen * env * 0.35;
}`,

  // Donk: a T-rex behind the screen bites through the glass on the beats:
  // each bite punches out a chunk of A, cracks the pane around it and knocks
  // shards out at the crowd. Then it clamps onto what is left and drags the
  // cracked pane down out of frame.
  chomp: `${REX}
const float CH_F = 1.6;
const float CH_GLASS = 1.75;
vec2 chBiteAt(float k, float n) {
  if (k >= n - 1.0) return vec2((uSeed.z < 0.5 ? 0.08 : -0.08) * ASP, -0.06);
  float side = (mod(k, 2.0) < 0.5) == (uSeed.z < 0.5) ? -1.0 : 1.0;
  return vec2(side * (0.17 + 0.1 * hash11(k + uSeed.x * 31.0)) * ASP, 0.1 * (hash11(k * 3.1 + uSeed.y * 17.0) - 0.4));
}
float chYaw(vec2 s) { return (s.x > 0.0 ? 1.0 : -1.0) * 0.95 + 0.2 * s.x; }
// A bite mark: a wide oval with a zigzag of tooth points round its edge.
float chHole(vec2 q, vec2 c, float r) {
  vec2 v = (q - c) * vec2(0.85, 1.15);
  float tw = abs(fract(atan(v.y, v.x) * 15.0 / (2.0 * PI)) - 0.5) * 2.0;
  return length(v) - r * (0.88 + 0.14 * tw);
}
// Spider cracks in A's glass round an impact at c; age in beats since it.
float chCrack(vec2 q, vec2 c, float seed, float age, float px) {
  float grow = smoothstep(0.0, 0.12, age);
  if (grow <= 0.001) return 0.0;
  vec2 v = q - c;
  float r2 = dot(v, v);
  float maxR = max(0.66 * grow, 0.40);
  if (r2 > maxR * maxR) return 0.0;
  float r = sqrt(r2);
  vec2 dir = v / max(r, 1e-4);
  float a = atan(v.y, v.x);
  float sr = r * 9.0, s0 = floor(sr), sf = sr - s0;
  float jagScale = 0.5 / (1.0 + sr);
  float lines = 0.0;
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float jag = mix(hash11(s0 + fi * 17.0 + seed * 3.1), hash11(s0 + 1.0 + fi * 17.0 + seed * 3.1), sf) - 0.5;
    float da = a + jag * jagScale - 2.0 * PI * (fi + 0.7 * hash11(fi * 3.7 + seed * 11.0)) / 10.0;
    float len = (0.25 + 0.4 * hash11(fi + seed * 5.3)) * grow;
    float on = step(0.0, cos(da)) * (1.0 - smoothstep(len * 0.6, len, r));
    lines = max(lines, on * (1.0 - smoothstep(0.8 * px, 2.0 * px, r * abs(sin(da)))));
  }
  if (r < 0.40) {
    for (int k = 0; k < 2; k++) {
      float fk = float(k);
      float R = (0.24 + 0.1 * fk) * (1.0 + 0.2 * (vnoise(dir * 2.0 + seed + fk * 5.0) - 0.5));
      float seg = step(0.4, vnoise(dir * 4.0 + seed * 3.0 + fk * 9.0));
      lines = max(lines, seg * grow * (1.0 - smoothstep(0.5 * px, 1.4 * px, abs(r - R))));
    }
  }
  return lines;
}
// Glass shards knocked out of the hole at c toward the viewer, age beats ago: rgb and cover.
vec4 chShards(vec2 q, vec2 c, float seed, float age, float px) {
  vec4 acc = vec4(0.0);
  if (age < 0.0 || age > 1.3) return acc;
  float grow = 1.0 + 1.8 * age;
  float fade = 1.0 - smoothstep(0.85, 1.3, age);
  for (int j = 0; j < 9; j++) {
    float fj = float(j);
    vec2 h = hash22(vec2(fj * 7.1 + seed * 13.0, seed));
    float th = 2.0 * PI * (fj + 0.6 * h.x) / 9.0;
    vec2 d = vec2(cos(th), sin(th));
    vec2 o = c + d * 0.12 * (0.4 + 0.6 * h.y);
    vec2 pos = o + d * (0.35 + 0.5 * h.y) * age * grow * 0.6 + vec2(0.0, -1.1 * age * age);
    float size = (0.022 + 0.03 * h.x) * grow;
    vec2 dv = q - pos;
    float maxR = size * 1.25;
    if (dot(dv, dv) > maxR * maxR) continue;
    vec2 lp = rot(-(h.x * 6.0 + (h.y - 0.5) * 9.0 * age)) * dv / size;
    float tri = max(max(dot(lp, vec2(0.0, 1.0)), dot(lp, vec2(0.87, -0.5))), dot(lp, vec2(-0.87, -0.5 + 0.4 * h.y))) - 0.5;
    float cov = (1.0 - smoothstep(-px / size, px / size, tri)) * fade;
    if (cov <= 0.001) continue;
    vec3 g = getA(clamp(toUv(o), 0.0, 1.0)) * 0.9 + vec3(0.8, 0.9, 1.0) * (0.25 + 1.2 * exp(-abs(tri) * 12.0));
    acc = mix(acc, vec4(g, 1.0), cov);
  }
  return acc;
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  float b = p * S;
  float n, gap, last;
  if (S >= 2.0) {
    n = clamp(floor(S + 0.5) - 1.0, 1.0, 4.0);
    last = S - 1.0;
    gap = n > 1.0 ? (last - 1.0) / (n - 1.0) : 1.0;
  } else {
    n = 1.0;
    last = 0.6 * S;
    gap = last;
  }
  float first = last - gap * (n - 1.0);
  float k = clamp(floor((b - first) / gap), -1.0, n - 1.0);
  float since = b - (first + k * gap);

  // After the last bite the head drags A away: ease-in, so it rips.
  float e = smooth01((b - last) / max(S - last, 1e-3));
  e *= e;
  float side = uSeed.z < 0.5 ? 1.0 : -1.0;
  vec2 yank = vec2(0.25 * side, -2.1) * e;
  float ang = 0.5 * side * e;

  float jolt = k >= 0.0 ? exp(-since * 8.0) : 0.0;
  vec2 q = toQ(uv) + (hash22(vec2(floor(p * 90.0), uSeed.x)) - 0.5) * 0.03 * jolt;

  // A, in its own frame (holes travel with it).
  vec2 qa = rot(ang) * (q - yank);
  float hole = 1e3;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (fi > k || fi >= n - 1.0) break;
    hole = min(hole, chHole(qa, chBiteAt(fi, n), 0.17 + 0.05 * hash11(fi + uSeed.y * 9.0)));
  }
  float px = 1.0 / uResolution.y;
  vec2 ua = toUv(qa);
  float inA = inside(ua) * smoothstep(-0.002, 0.002, hole);
  float crack = 0.0;
  float frost = 0.0;
  if (inA > 0.001) {
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      if (fi > k) break;
      vec2 ci = chBiteAt(fi, n);
      float age = b - (first + fi * gap);
      crack = max(crack, chCrack(qa, ci, fi + floor(uSeed.x * 50.0), age, px));
      frost += exp(-dot(qa - ci, qa - ci) * 30.0) * exp(-age * 1.5) * 0.35;
    }
  }
  vec3 col = getB(uv);
  float shade = inside(toUv(rot(ang) * (q - yank - vec2(0.03, -0.03)))) * smoothstep(0.0, 0.02, hole) * step(0.001, e);
  col *= 1.0 - 0.6 * shade * (1.0 - inA);
  col *= 1.0 - 0.55 * exp(-max(-hole, 0.0) * 30.0) * step(hole, 1e2) * (1.0 - inA);
  vec3 a = getA(clamp(ua, 0.0, 1.0)) * (1.0 - 0.6 * exp(-hole * 45.0));
  a += vec3(1.0, 0.97, 0.9) * exp(-abs(hole - 0.006) * 350.0) * 1.2;
  a = mix(a, vec3(0.8, 0.88, 0.95), min(frost, 0.5));
  a = a * (1.0 - 0.5 * crack) + vec3(1.1, 1.15, 1.25) * crack * 0.9;
  col = mix(col, a, inA);

  // The head: aims its snout at the next bite, lunges and snaps on the beat.
  float next = min(k + 1.0, n - 1.0);
  float ph = k >= n - 1.0 ? 1.0 : clamp(since / gap, 0.0, 1.0);
  if (k < 0.0) ph = clamp(b / first, 0.0, 1.0);
  vec2 from = k < 0.0 ? chBiteAt(0.0, n) + vec2(0.0, -1.1) : chBiteAt(k, n);
  float turn = smoothstep(0.05, 0.7, ph);
  vec2 s = mix(from, chBiteAt(next, n), turn);
  float yaw = mix(chYaw(from), chYaw(chBiteAt(next, n)), turn);
  float c = pow(max(smoothstep(0.4, 1.0, ph), 1e-6), 3.0);
  if (k >= 0.0) c = max(c, exp(-since * 9.0));
  float open = smoothstep(0.08, 0.45, ph) * (1.0 - smoothstep(0.86, 0.99, ph));
  if (k >= n - 1.0) {
    c = 1.0;
    open = 0.0;
    s = rot(-ang) * chBiteAt(n - 1.0, n) + yank;
    yaw = chYaw(chBiteAt(n - 1.0, n));
  }
  dnPose.yaw = yaw * (1.0 - 0.45 * c);
  dnPose.pitch = 0.3 * open - 0.15 * c;
  dnPose.jaw = 0.05 + 0.8 * open;
  dnPose.glass = CH_GLASS;
  float zt = CH_GLASS - 0.05 + (1.0 - c) * 1.6;
  dnPose.pos = vec3(s * zt / CH_F, zt) - dnToWorld(vec3(0.0, -0.05, -1.25));
  vec4 dino = dnRender(vec3(0.0), normalize(vec3(q, CH_F)), 1.0 / (uResolution.y * CH_F), accent() * 1.2, uPalette[1] + 0.3, 0.55, 0.0);
  col = mix(col, dino.rgb, dino.a);
  // The latest bite's glass flies out at the crowd, white flash on impact.
  if (k >= 0.0 && k < n - 1.0) {
    vec2 ck = chBiteAt(k, n);
    vec4 sh = chShards(q, ck, k + floor(uSeed.y * 50.0), since, px);
    col = mix(col, sh.rgb, sh.a);
    col += vec3(1.0, 0.97, 0.92) * exp(-since * 10.0) * exp(-length(q - ck) * 7.0) * 1.2;
  }
  return col;
}`,

  // Donk: the screen turns into an egg. It rocks and a zigzag crack runs across it on the
  // beats; two knocks lift the top in the half-beat before it splits on the beat. The halves
  // fly apart and a baby rex pops up, looks around, squeaks at the crowd on the next beat
  // and ducks out of frame.
  'egg-hatch': `${REX}
const float EG_F = 1.6;
const float EG_W = 0.74;
const float EG_H = 0.98;
const float EG_SPAN = 2.0 * EG_W;
vec3 egNest() { return vec3(0.06, 0.04, 0.03); }
float egVert(float i) {
  return (mod(i, 2.0) < 0.5 ? 1.0 : -1.0) * (0.03 + 0.04 * hash11(i + uSeed.x * 13.0)) - 0.03;
}
float egCrack(float x) {
  float u = clamp(x / EG_SPAN + 0.5, 0.0, 1.0) * 7.0;
  float i = floor(u);
  return mix(egVert(i), egVert(i + 1.0), u - i);
}
float egSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
// The crack across the egg, run from the side to front (0..1 of its width), with a spur off each vertex it has passed.
float egLine(vec2 a, float front, float side, float px) {
  float run = side * a.x / EG_SPAN + 0.5;
  float d = run < front ? abs(a.y - egCrack(a.x)) * 0.87 : 1.0;
  float i = floor((a.x / EG_SPAN + 0.5) * 7.0 + 0.5);
  vec2 v = vec2((i / 7.0 - 0.5) * EG_SPAN, egVert(i));
  float h = hash11(i * 5.3 + uSeed.y * 7.0);
  float ang = (egVert(i) > -0.03 ? 0.5 : -0.5) * PI + (h - 0.5) * 1.3;
  if (side * v.x / EG_SPAN + 0.5 < front && h > 0.25) d = min(d, egSeg(a, v, v + vec2(cos(ang), sin(ang)) * (0.03 + 0.06 * h)) + 0.0004);
  return 1.0 - smoothstep(1.4 * px, 3.2 * px, d);
}
// Distance-like value to the egg's outline in egg space (y up, pointed at the top); negative inside.
float egOutline(vec2 a) {
  vec2 e = a / vec2(EG_W * (1.0 - 0.2 * clamp(a.y / EG_H, -1.0, 1.0)), EG_H);
  return (length(e) - 1.0) * EG_H;
}
vec3 egShellColor(vec2 a) {
  vec3 shell = vec3(0.97, 0.91, 0.79) * (0.82 + 0.18 * vnoise(a * 25.0 + uSeed.x * 9.0));
  shell *= 1.0 - 0.45 * step(0.82, vnoise(a * 110.0 + 3.0));
  vec2 e = a / vec2(EG_W, EG_H);
  shell *= 0.72 + 0.28 * smoothstep(1.3, 0.55, length(e));
  shell *= 0.86 + 0.14 * smoothstep(1.1, 0.0, length(e - vec2(-0.35, 0.4)));
  return shell;
}
// One half of the shell in its own frame (the top when top is 1): the cream thickness of the
// shell along its broken edge; rgb and coverage.
vec4 egShell(vec2 a, float top, float px) {
  float e = (top > 0.5 ? a.y - egCrack(a.x) : egCrack(a.x) - a.y) * 0.87;
  float cov = (1.0 - smoothstep(-px, px, egOutline(a))) * smoothstep(-px, px, e);
  if (cov <= 0.001) return vec4(0.0);
  vec3 col = egShellColor(a) * (1.0 - 0.35 * exp(-e * 70.0));
  vec3 thick = vec3(1.0, 0.95, 0.84) * (0.75 + 0.35 * smoothstep(0.0, 0.011, e));
  col = mix(thick, col, smoothstep(0.011, 0.011 + 1.2 * px, e));
  return vec4(mix(vec3(0.1, 0.07, 0.05), col, smoothstep(0.0, 1.5 * px, e)), cov);
}
// The egg grows up from its bottom over the first fifth of a beat, with a small overshoot.
float egPop(float b) {
  float x = clamp(b / 0.2, 0.0, 1.0);
  return x < 0.7 ? smooth01(x / 0.7) * 1.06 : 1.06 - 0.06 * smooth01((x - 0.7) / 0.3);
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  float b = p * S;
  // The hatch act (split, baby, duck) runs two beats; at least one beat stays for the egg and its crack.
  float hatch = S < 2.0 ? 0.6 * S : min(2.0, S - 1.0);
  float split = S - hatch;
  float steps = clamp(floor(split + 0.001) - 1.0, 1.0, 4.0);
  float first = split - steps;
  float side = uSeed.z < 0.5 ? 1.0 : -1.0;
  float px = 1.0 / uResolution.y;
  vec2 q = toQ(uv);

  if (b < split) {
    float k = clamp(floor(b - first), -1.0, steps - 1.0);
    float since = b - (first + k);
    float front = k < 0.0 ? 0.0 : (k + smooth01(since / 0.25)) / steps;
    // Each crack rocks the egg about its bottom.
    float rk = k >= 0.0 ? exp(-since * 4.0) * sin(since * 22.0) * 0.045 * (mod(k, 2.0) < 0.5 ? side : -side) : 0.0;
    vec2 piv = vec2(0.0, -EG_H);
    vec2 a = piv + rot(rk) * (q - piv) / max(egPop(b), 1e-4);
    vec3 col = mix(getA(uv), egNest(), smooth01(b / 0.12));
    if (front >= 1.0) {
      // Cracked through: two knocks from inside lift the top half a little in the half-beat before the split.
      float s = abs(sin((b - split + 0.5) * 4.0 * PI));
      float knock = s * s * s * 0.02;
      vec4 bottom = egShell(a, 0.0, px);
      vec4 top = egShell(a - vec2(0.0, knock), 1.0, px);
      col = mix(col, bottom.rgb, bottom.a);
      return mix(col, top.rgb, top.a);
    }
    float inside = 1.0 - smoothstep(-px, px, egOutline(a));
    vec3 egg = egShellColor(a);
    float fresh = k >= 0.0 ? exp(-since * 6.0) : 0.0;
    float glow = egLine(a - vec2(0.0, 2.5 * px), front, side, px);
    egg = mix(egg, vec3(1.0, 0.96, 0.86) * (1.0 + fresh), glow * 0.5);
    egg = mix(egg, vec3(0.06, 0.04, 0.03), egLine(a, front, side, px) * 0.9);
    return mix(col, egg, inside);
  }

  // Hatch act time in beats, so it plays at the same speed whatever the span.
  float hb = (b - split) * 2.0 / hatch;
  float t = hb * 0.5;
  vec3 col = mix(egNest(), getB(uv), smooth01(hb / 0.3));
  // The baby: rises out of the bottom half, looks left and right, squeaks at the crowd, ducks.
  float rise = smooth01((hb - 0.02) / 0.35) - smooth01((hb - 1.45) / 0.45);
  if (rise > 0.0) {
    float look = mix(0.8, -0.8, smooth01((hb - 0.3) / 0.3));
    look = mix(look, 0.3, smooth01((hb - 0.8) / 0.15));
    float squeak = smooth01((hb - 0.95) / 0.06) * (1.0 - smooth01((hb - 1.3) / 0.1));
    float hop = abs(sin(min(hb / 0.4, 1.0) * PI * 2.0)) * 0.05 * (1.0 - smooth01((hb - 0.35) / 0.15));
    dnPose.yaw = look * side + 0.05 * sin(hb * 40.0) * squeak;
    dnPose.pitch = 0.1 + 0.3 * squeak;
    dnPose.jaw = 0.05 + 0.8 * squeak;
    dnPose.glass = -10.0;
    float zt = 3.6;
    vec2 s = vec2(0.04 * side, mix(-1.25, -0.06, rise) + hop);
    dnPose.pos = vec3(s * zt / EG_F, zt) - dnToWorld(vec3(0.0, 0.1, -0.3));
    vec4 dino = dnRender(vec3(0.0), normalize(vec3(q, EG_F)), px / EG_F, accent() * 1.2, uPalette[1] + 0.3, 0.55, 0.0);
    col = mix(col, dino.rgb, dino.a);
  }
  // Bottom half: holds while the baby climbs out, then drops.
  float fall = smooth01((hb - 0.4) / 1.6);
  vec2 offB = vec2(-0.06 * side * fall, -2.3 * fall * fall);
  vec4 bottom = egShell(rot(0.15 * side * fall) * (q - offB), 0.0, px);
  col = mix(col, bottom.rgb, bottom.a);
  // Top half: pops up and spins away.
  vec2 offT = vec2(0.3 * side * t, 0.12 * smooth01(t * 6.0) + 1.9 * t * t);
  vec4 top = egShell(rot(0.8 * side * t) * (q - offT), 1.0, px);
  col = mix(col, top.rgb, top.a);
  return col;
}`,

  // Donk: an old cartoon iris closes on A one beat at a time and shuts to a dot. Light of B
  // cracks through the black card as the rex leans on it from behind, then the rex bursts
  // through, roars at the crowd, and drops away as the torn hole springs open onto B.
  'iris-peek': `${REX}
const float IP_F = 1.6;
float ipSpring(float x) { return 1.0 - exp(-x * 9.0) * cos(x * 11.0); }
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  float b = p * S;
  float burst, open, steps, gap;
  if (S >= 3.0) {
    burst = floor(S * 0.5);
    open = S >= 6.0 ? S - 2.0 : S - 1.0;
    steps = min(burst, 3.0);
    gap = floor(burst / steps);
  } else {
    burst = 0.45 * S;
    open = 0.75 * S;
    steps = 1.0;
    gap = burst;
  }
  float first = burst - gap * steps;
  float px = 1.0 / uResolution.y;
  vec2 c = vec2((uSeed.x - 0.5) * 0.35 * ASP, (uSeed.y - 0.5) * 0.2);
  float diag = length(abs(c) + vec2(0.5 * ASP, 0.5)) + 0.02;

  if (b < burst) {
    vec2 d = toQ(uv) - c;
    const float DOT = 0.085;
    float k = clamp(floor((b - first) / gap), -1.0, steps - 1.0);
    float since = b - (first + k * gap);
    float r0 = diag * pow(DOT / diag, max(k, 0.0) / steps);
    float r1 = diag * pow(DOT / diag, (k + 1.0) / steps);
    float r = k < 0.0 ? diag : mix(r0, r1, ipSpring(since / gap));
    vec3 col = getA(uv) * (1.0 - smoothstep(-px, px, length(d) - r));
    // The rex leans on the card from behind: B's light leaks through cracks that run out from the dot.
    float leak = smooth01((b - burst + 0.8 * gap) / (0.8 * gap));
    if (leak > 0.001) {
      float rr = length(d);
      float ang = atan(d.y, d.x);
      float lines = 0.0;
      for (int i = 0; i < 7; i++) {
        float fi = float(i);
        float h = hash11(fi * 3.7 + uSeed.x * 11.0);
        float dir = 2.0 * PI * (fi + 0.8 * h) / 7.0 + 0.3 * (vnoise(vec2(rr * 6.0, fi * 7.0 + uSeed.y)) - 0.5);
        float len = DOT + (0.35 + 0.6 * hash11(fi + uSeed.z * 5.3)) * diag * leak;
        float da = ang - dir;
        float on = step(0.0, cos(da)) * smoothstep(len, len * 0.8, rr);
        lines = max(lines, on * (1.0 - smoothstep(1.0 * px, 2.4 * px, rr * abs(sin(da)))));
      }
      vec3 lb = getB(uv);
      col += min(lb * (0.6 / max(luma(lb), 0.05)), 1.0) * lines;
    }
    return col;
  }

  float sb = b - burst;
  float u = clamp((b - open) / max(S - open, 1e-3), 0.0, 1.0);
  float roar = smooth01(sb / 0.25) * (1.0 - smooth01((b - open + 0.2) / 0.35));
  vec2 q = toQ(uv) + (hash22(vec2(floor(b * 24.0), uSeed.x)) - 0.5) * 0.02 * roar;
  vec2 d = q - c;
  vec2 dir = d / max(length(d), 1e-4);
  float tear = 0.14 * (vnoise(dir * 2.5 + uSeed.z * 9.0) - 0.5) + 0.07 * (vnoise(dir * 9.0 + 3.0) - 0.5);
  float rh = 0.38 * max(ipSpring(sb * 1.3), 0.0);
  float rr = mix(rh, diag * 1.25, 1.0 - pow(1.0 - u, 3.0));
  float hole = length(d) - rr * (1.0 + tear);
  vec3 col = getB(toUv(q)) * (1.0 - smoothstep(-px, px, hole));
  // Grey card core showing along the torn edge.
  col += vec3(0.32, 0.3, 0.28) * smoothstep(px, 0.0, abs(hole - 0.006) - 0.004) * (0.7 + 0.6 * vnoise(dir * 40.0));

  float lunge = 1.0 - exp(-sb * 6.0);
  float zt = mix(7.0, 2.4, lunge) + 6.0 * u * u;
  vec2 s = c + vec2(0.0, -2.4 * u * u);
  dnPose.yaw = (uSeed.z < 0.5 ? 0.4 : -0.4) + 0.06 * sin(b * 70.0) * roar;
  dnPose.pitch = 0.1 + 0.35 * roar;
  dnPose.jaw = 0.05 + 0.85 * roar;
  dnPose.glass = -10.0;
  dnPose.pos = vec3(s * zt / IP_F, zt) - dnToWorld(vec3(0.0, -0.05, -1.25));
  vec4 dino = dnRender(vec3(0.0), normalize(vec3(q, IP_F)), px / IP_F, accent() * 1.2, uPalette[1] + 0.3, 0.55, 0.0);
  return mix(col, dino.rgb, dino.a);
}`,

  // Donk: something behind the screen claws through it. Three-talon slashes
  // rip A on the beats, talons pale in the tears and drawn back out, then they
  // hook the torn top and peel A down like wallpaper, showing the cream back
  // of the print, onto B.
  'claw-tear': `
const float CT_LEN = 0.95;
const float CT_GAP = 0.075;
void ctSlash(float k, out vec2 c, out vec2 dir) {
  float s = (mod(k, 2.0) < 0.5 ? 1.0 : -1.0) * (uSeed.z < 0.5 ? 1.0 : -1.0);
  c = vec2(-s * (0.04 + 0.1 * hash11(k * 3.7 + uSeed.x * 11.0) + 0.16 * floor(k * 0.5)) * ASP, (hash11(k * 5.1 + uSeed.y * 7.0) - 0.5) * 0.25);
  float a = -0.5 * PI + s * (0.45 + 0.3 * hash11(k * 9.3 + uSeed.z * 5.0));
  dir = vec2(cos(a), sin(a));
}
// Distance-like value to slash k's three tears, cut as far as g (0..1); < 0 inside.
float ctTear(vec2 q, float k, float g) {
  vec2 c, dir;
  ctSlash(k, c, dir);
  vec2 rel = q - c;
  float s = dot(rel, dir) / CT_LEN + 0.5;
  if (s < -0.1 || s > 1.1) return 1.0;
  float v0 = dot(rel, vec2(-dir.y, dir.x));
  float best = 1.0;
  for (int j = 0; j < 3; j++) {
    float fj = float(j) - 1.0;
    float sj = s + 0.07 * abs(fj);
    float v = v0 - fj * CT_GAP * (1.0 + 0.3 * sj) + 0.005 * (vnoise(vec2(sj * 70.0, fj * 5.0 + k)) - 0.5);
    float w = 0.024 * pow(max(sin(PI * clamp(sj, 0.0, 1.0)), 0.0), 0.6) * (0.55 + 0.9 * vnoise(vec2(sj * 14.0, fj * 3.0 + k * 7.0 + uSeed.x * 20.0)));
    w *= 1.0 - smoothstep(g - 0.12, g, sj);
    float dj = abs(v) - w;
    if (sj < 0.0 || sj > 1.0) dj = max(dj, 0.01);
    best = min(best, dj);
  }
  return best;
}
float ctHoles(vec2 q, float kmax, float g) {
  float h = 1.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (fi > kmax) break;
    h = min(h, ctTear(q, fi, fi < kmax ? 1.0 : g));
  }
  return h;
}
// The flat print: A with torn holes showing what is under it, white paper fibre on the lips.
vec3 ctFlat(vec2 q, float h, vec3 under, float px) {
  vec3 a = getA(clamp(toUv(q), 0.0, 1.0));
  vec3 hole = under * (1.0 - 0.65 * exp(min(h, 0.0) * 70.0));
  float lip = exp(-max(h, 0.0) * 260.0) * (0.5 + 0.7 * vnoise(q * 320.0));
  vec3 paper = mix(a, vec3(1.0, 0.97, 0.9) * 1.15, clamp(lip, 0.0, 1.0) * 0.85);
  return mix(hole, paper, smoothstep(-0.7 * px, 0.7 * px, h));
}
const float CT_TALON = 0.2;
// One talon, tip at tip pointing along fwd, hooked to its right; toe adds the scaly digit behind it.
vec4 ctTalon(vec2 q, vec2 tip, vec2 fwd, float len, float toe, float px) {
  vec2 rel = q - tip;
  float x = dot(rel, fwd);
  float y = dot(rel, vec2(-fwd.y, fwd.x));
  if (x > 0.05 || x < -8.0 * len || abs(y) > 1.2 * len) return vec4(0.0);
  float tt = clamp(-x / len, 0.0, 1.0);
  float dy = y + 0.35 * len * (1.0 - tt) * (1.0 - tt);
  float hw = 0.16 * len * pow(tt, 0.7);
  float claw = x > 0.0 ? length(vec2(x, dy)) : abs(dy) - hw;
  if (x < -len) claw = max(abs(y) - hw, -x - 1.15 * len);
  vec3 bone = mix(vec3(0.99, 0.96, 0.88), vec3(0.55, 0.44, 0.28), smoothstep(0.2, 1.0, tt));
  bone *= 0.75 + 0.4 * clamp(dy / max(hw, 1e-4), -1.0, 1.0);
  float digit = toe > 0.0 ? max(abs(y) - 0.3 * len, x + 0.8 * len) : 1.0;
  float sc = sin(x * 260.0 / len * 0.1) * sin(y * 260.0 / len * 0.1);
  vec3 skin = vec3(0.34, 0.62, 0.2) * (0.8 + 0.2 * sc) * (0.75 + 0.35 * clamp(y / (0.3 * len), -1.0, 1.0));
  float d = min(claw, digit);
  vec3 col = claw < digit ? bone : skin;
  col = mix(vec3(0.04, 0.03, 0.02), col, smoothstep(1.2 * px, 2.4 * px, -d));
  return vec4(col, 1.0 - smoothstep(-px, px, d));
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float S = uSpan > 0.25 ? uSpan : 4.0;
  float b = p * S;
  float n, gap, last;
  if (S >= 2.0) {
    last = S - 1.0;
    n = clamp(floor(last + 0.5), 1.0, 3.0);
    gap = max(1.0, floor(last / n));
  } else {
    last = 0.5 * S;
    n = 1.0;
    gap = last;
  }
  float first = last - gap * n;
  float k = clamp(floor((b - first) / gap), -1.0, n - 1.0);
  float since = b - (first + k * gap);
  float sw = min(0.2, 0.4 * gap);
  float g = k < 0.0 ? 0.0 : clamp(since / sw, 0.0, 1.0);
  float px = 1.0 / uResolution.y;
  float t = clamp((b - last) / max(S - last, 1e-3), 0.0, 1.0);
  float jolt = k >= 0.0 && t <= 0.0 ? exp(-since * 9.0) : 0.0;
  vec2 q = toQ(uv) + (hash22(vec2(floor(b * 30.0), uSeed.x)) - 0.5) * 0.025 * jolt;
  vec3 under = getB(toUv(q));
  float h = ctHoles(q, k, g);

  vec2 nf = normalize(vec2((uSeed.z < 0.5 ? 0.3 : -0.3), 1.0));
  float ext = 0.5 * ASP * abs(nf.x) + 0.5 * nf.y;
  float f = mix(ext + 0.01, -ext - 0.02, pow(t, 1.6));
  float dq = dot(q, nf) - f;
  vec3 col;
  if (dq > 0.0) {
    col = under * (1.0 - 0.45 * exp(-dq * 22.0));
  } else {
    col = ctFlat(q, h, under, px);
    vec2 src = q - 2.0 * dq * nf;
    if (inside(toUv(src)) > 0.5) {
      // The peeled flap, folded over: the back of the print, rolled bright at the fold.
      vec3 back = vec3(0.93, 0.89, 0.8) * (0.88 + 0.12 * luma(getA(toUv(src))));
      back *= 0.78 + 0.45 * exp(dq * 16.0) - 0.3 * exp(dq * 70.0);
      float hs = ctHoles(src, k, g);
      col = mix(col, back, smoothstep(-px, px, hs));
    } else if (t > 0.0) {
      vec2 o = max(abs(src) - vec2(0.5 * ASP, 0.5), 0.0);
      col *= 1.0 - 0.45 * exp(-length(o) * 35.0);
    }
  }

  // Talons: through the tear while it is cut, then drawn back out of it; later hooked over the flap's edge.
  vec2 c, dir;
  ctSlash(max(k, 0.0), c, dir);
  vec2 side = vec2(-dir.y, dir.x);
  float run = k >= 0.0 && t <= 0.0 ? since / sw : 9.0;
  vec4 claw = vec4(0.0);
  if (run < 4.35) {
    // Through the tear while it is cut, then drawn slowly back out of it, fading as it goes.
    float sj0 = run < 1.45 ? run : 1.45 - (run - 1.45) * 1.2;
    float fade = run < 1.45 ? 1.0 : 1.0 - (run - 1.45) / 2.9;
    for (int j = 0; j < 3; j++) {
      float fj = float(j) - 1.0;
      float sj = sj0 - 0.07 * abs(fj);
      vec2 tip = c + dir * CT_LEN * (sj - 0.5) + side * fj * CT_GAP * (1.0 + 0.3 * sj);
      vec4 tl = ctTalon(q, tip, dir, CT_TALON, 0.0, px);
      claw = mix(claw, vec4(tl.rgb, tl.a * fade), tl.a * fade);
    }
  }
  if (t > 0.0) {
    ctSlash(n - 1.0, c, dir);
    vec2 e = vec2(c.x, 0.5);
    float de = dot(e, nf) - f;
    if (de > 0.0) {
      vec2 m = e - 2.0 * de * nf;
      vec2 tan2 = vec2(nf.y, -nf.x);
      for (int j = 0; j < 3; j++) {
        float fj = float(j) - 1.0;
        vec4 tl = ctTalon(q, m + tan2 * fj * 0.15 + nf * 0.06, nf, CT_TALON, 1.0, px);
        claw = mix(claw, tl, tl.a);
      }
    }
  }
  return mix(col, claw.rgb, claw.a);
}`,

  // Light -> dark. A's glass cracks from an impact near the top and its shards
  // drain off the bottom, dragging wet streaks; behind is black mist that a
  // single white beam cuts through while B fades up out of the dark.
  'glass-drain': `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  vec2 q = toQ(uv);
  const float N = 6.0;
  // The shard grid is tilted so the cracks do not run along the screen's axes.
  mat2 tilt = rot(0.38 + 0.3 * uSeed.y);
  mat2 untilt = rot(-0.38 - 0.3 * uSeed.y);
  vec2 g = tilt * q;
  vec2 impact = tilt * toQ(vec2(0.35 + 0.3 * uSeed.x, 0.62 + 0.2 * uSeed.y));
  vec2 down = tilt * vec2(0.0, -1.0);
  vec2 side = tilt * vec2(1.0, 0.0);
  float reveal = smooth01((p - 0.3) / 0.7);
  float mist = fbm(q * 2.5 + vec2(0.0, -p * 0.6) + uSeed.z * 17.0);
  vec3 col = getB(uv) * mix(0.06, 1.0, reveal) + vec3(0.55, 0.6, 0.66) * mist * 0.22 * (1.0 - p) * smoothstep(0.1, 0.3, p);
  // Water drains: thin streaks of A sliding down in the gaps, gone by the end.
  float streak = smoothstep(0.62, 0.9, vnoise(vec2(q.x * 46.0, 3.0 + uSeed.z)));
  float wet = streak * smoothstep(0.08, 0.2, p) * (1.0 - smoothstep(0.45, 0.85, p));
  if (wet > 0.001) col = mix(col, getA(vec2(uv.x, uv.y + 0.7 * p * p)) * vec3(0.75, 0.95, 1.1), wet * 0.7);
  float bestT = -1.0;
  vec2 base = floor(g * N);
  for (int j = -1; j <= 3; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      float h = hash21(cell + uSeed.z * 31.0);
      vec2 c0 = (cell + 0.5) / N;
      float delay = 0.05 + clamp(length(c0 - impact) * 0.22, 0.0, 0.3) + hash11(h * 91.0) * 0.08;
      float t = clamp((p - delay) / 0.55, 0.0, 1.0);
      if (t >= 1.0 || t <= bestT) continue;
      bool flipped = h > 0.5;
      float crack = smoothstep(0.0, 0.05, p) * smoothstep(delay - 0.12, delay, p);
      float sc = 1.0 - 0.6 * t * t;
      float maxR2 = sc * sc * (0.14 * 0.14);
      vec2 fall = down * 0.62 * t * t;
      for (int k = 0; k < 2; k++) {
        vec2 cl = flipped ? (k == 0 ? vec2(2.0, 1.0) : vec2(1.0, 2.0)) / 3.0 : (k == 0 ? vec2(1.0) : vec2(2.0)) / 3.0;
        vec2 pc = (cell + cl) / N;
        float hk = hash21(cell * 1.7 + float(k) + 3.1);
        vec2 move = side * (hk - 0.5) * 0.06 * t + fall;
        vec2 dv = g - pc - move;
        if (dot(dv, dv) > maxR2) continue;
        float ang = (hk - 0.5) * 1.4 * t;
        vec2 lp = rot(-ang) * dv / sc + pc;
        vec2 l = lp * N - cell;
        if (any(lessThan(l, vec2(0.0))) || any(greaterThan(l, vec2(1.0)))) continue;
        bool first = flipped ? l.x > l.y : l.x + l.y < 1.0;
        if (first != (k == 0)) continue;
        bestT = t;
        float diag = flipped ? abs(l.x - l.y) : abs(l.x + l.y - 1.0);
        float edge = min(min(min(l.x, l.y), min(1.0 - l.x, 1.0 - l.y)), diag * 0.7071) / sc;
        float fade = 1.0 - smoothstep(0.6, 1.0, t);
        vec3 shard = getA(toUv(untilt * lp)) * (1.0 + 0.5 * pow(max(sin(ang * 3.0 + l.y * 2.0), 1e-6), 6.0) * t);
        shard += vec3(0.9, 0.97, 1.0) * (exp(-edge * 70.0) * 1.6 + exp(-edge * 14.0) * 0.15) * crack;
        col = mix(col, shard, fade);
      }
    }
  }
  // The beam: a hairline core and a soft halo down the middle, there only while the dark opens.
  float bx = (uSeed.x - 0.5) * 0.12;
  float beam = smoothstep(0.12, 0.32, p) * (1.0 - smoothstep(0.68, 1.0, p));
  float dx = abs(q.x - bx);
  col += vec3(1.0, 0.98, 0.95) * beam * (2.4 * exp(-dx * 260.0) + 0.35 * exp(-dx * 16.0)) * (0.8 + 0.2 * mist);
  return col;
}`,

  // Dark -> light. A overexposes to white in the first moment; the white then
  // recedes into B through a hyper-saturated sunbeam and a lens flare.
  blowout: `
vec3 transition(vec2 uv, float p) {
  const float PEAK = 0.06;
  float rise = smoothstep(0.0, PEAK, p);
  float fall = 1.0 - smoothstep(PEAK, 0.55, p);
  float w = rise * fall * fall;
  vec3 base = p < PEAK ? getA(uv) : getB(uv);
  vec3 col = base * (1.0 + 4.0 * w) + vec3(1.0, 0.98, 0.92) * 3.0 * w;
  // Sunbeam and flare as the white recedes.
  float env = sin(PI * smoothstep(PEAK, 1.0, p)) * rise;
  vec2 q = toQ(uv);
  vec2 sun = toQ(vec2(0.62 + 0.2 * uSeed.x, 0.78 + 0.12 * uSeed.y));
  vec2 d = q - sun;
  float r = length(d);
  float ang = atan(d.y, d.x);
  float rays = pow(max(sin(ang * 9.0 + uSeed.z * 20.0), 1e-6), 10.0) + 0.6 * pow(max(sin(ang * 23.0 - uSeed.z * 13.0), 1e-6), 16.0);
  vec3 aero = mix(vec3(0.55, 0.95, 1.0), vec3(0.75, 1.0, 0.45), smoothstep(-0.4, 0.4, d.x));
  col += vec3(1.0, 0.97, 0.88) * env * (1.6 * exp(-r * 9.0) + 0.5 * exp(-r * 2.5));
  col += aero * env * rays * exp(-r * 1.4) * 0.9;
  col += vec3(0.4, 0.85, 1.0) * env * exp(-abs(d.y) * 120.0) * exp(-abs(d.x) * 1.8) * 1.2;
  // Ghosts along the line through the centre.
  for (int i = 1; i <= 3; i++) {
    vec2 g = -sun * (0.4 * float(i));
    float gr = length(q - g);
    col += aero * env * 0.25 * smoothstep(0.06 + 0.03 * float(i), 0.0, gr) / float(i);
  }
  return col;
}`,
};

/** Transition ids that have a shader. */
export const TRANSITION_IDS: readonly string[] = Object.keys(BODIES);

const IMAGES: Record<string, readonly SceneImage[]> = {
  chomp: [REX_IMAGE],
  'egg-hatch': [REX_IMAGE],
  'iris-peek': [REX_IMAGE],
};

/** Images a transition reads (the first is bound to uImage0); empty for most. */
export function transitionImages(id: string): readonly SceneImage[] {
  return IMAGES[id] ?? [];
}

/** The full fragment shader of a transition; the dissolve for an unknown id. */
export function transitionSource(id: string): string {
  return HEADER + (BODIES[id] ?? BODIES.dissolve);
}
