/** Bloom set scenes: iridescent flowers, 3D flowers built from simple shapes, floating gardens, petal vortices, prism blooms and chains. */

import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * Shared Bloom 3D shapes and shading. Every flower is a union of plump oval
 * petals around a ball, with no smooth blending,
 * painted with an airbrushed gradient map: a smooth cyclic ramp (ink, the four
 * gradient stops, ink) laid through each object's own space, slid along at the
 * silhouettes and sunk into ink where shapes nest or interlock. Each scene
 * defines blSceneD, the distance it marches.
 */
const BLOOM_3D_LIB = `
// Shapes return vec3(distance, distance from the shape's own centre (0..1 at its rim), part id).
float blThick = 1.3;
vec3 blU(vec3 a, vec3 b) { return a.x < b.x ? a : b; }
// Ellipsoid with radii r (length x, width y, thickness z; thick scales y and z).
vec3 blOval(vec3 p, vec3 r, float id) {
  r.yz *= blThick;
  float k0 = length(p / r);
  float k1 = length(p / (r * r));
  return vec3(k0 * (k0 - 1.0) / max(k1, 1e-6), length(p) / r.x, id);
}
vec3 blBall(vec3 p, vec3 c, float r, float id) {
  r *= blThick;
  vec3 o = p - c;
  return vec3(length(o) - r, length(o) / r, id);
}
// The two petal sectors nearest to q (of n around z, shifted by off sectors),
// so a petal reaching over a sector edge is never cut off.
vec2 blNear(vec3 q, float n, float off) {
  float f = fastAtan(q.y, q.x) / (TAU / n) - off;
  float i0 = floor(f + 0.5);
  return vec2(i0, i0 + (f > i0 ? 1.0 : -1.0)) + off;
}
// q in the frame of petal i of n: x radial, y tangential.
vec3 blPetal(vec3 q, float i, float n) {
  float a = i * TAU / n;
  float c = cos(a), s = sin(a);
  return vec3(c * q.x + s * q.y, c * q.y - s * q.x, q.z);
}
// Lift a petal towards -z (the viewer) about the pivot at x0, then roll it about its axis.
vec3 blTilt(vec3 p, float x0, float lift, float roll) {
  p.x -= x0;
  float c = cos(lift), s = sin(lift);
  p.xz = vec2(c * p.x - s * p.z, c * p.z + s * p.x);
  c = cos(roll);
  s = sin(roll);
  p.yz = vec2(c * p.y + s * p.z, c * p.z - s * p.y);
  return p;
}
// An oval petal reaching out from the pivot at x0, lifted and rolled.
vec3 blPetalOval(vec3 pp, float x0, float lift, float roll, vec3 r, float id) {
  return blOval(blTilt(pp, x0, lift, roll) - vec3(r.x, 0.0, 0.0), r, id);
}
// Whorl of n oval petals (sectors shifted by off), unioned into res.
vec3 blWhorl(vec3 res, vec3 q, float n, float off, float x0, float lift, float roll, vec3 r, float id0) {
  vec2 ks = blNear(q, n, off);
  for (int k = 0; k < 2; k++) {
    float i = k == 0 ? ks.x : ks.y;
    res = blU(res, blPetalOval(blPetal(q, i, n), x0, lift, roll, r, id0 + mod(floor(i), n)));
  }
  return res;
}
// 0: a daisy: one whorl of long slim ovals around a ball.
vec3 blDaisy(vec3 q, float R, float n, float open, float roll) {
  vec3 res = blBall(q, vec3(0.0), 0.24 * R, 0.0);
  return blWhorl(res, q, n, 0.0, 0.16 * R, mix(0.55, 0.08, open), roll, vec3(0.42, 0.14, 0.07) * R, 1.0);
}
// 1: a lotus: two cupped tiers of broad ovals, the inner tier between the outer petals.
vec3 blLotus(vec3 q, float R, float n, float open, float roll) {
  vec3 res = blBall(q, vec3(0.0, 0.0, 0.04 * R), 0.20 * R, 0.0);
  res = blWhorl(res, q, n, 0.0, 0.14 * R, mix(0.85, 0.35, open), roll, vec3(0.36, 0.17, 0.07) * R, 1.0);
  return blWhorl(res, q, n, 0.5, 0.08 * R, mix(1.20, 0.70, open), -roll, vec3(0.26, 0.13, 0.06) * R, 9.0);
}
// 2: a dahlia: two whorls of plump round ovals, the inner one cupped.
vec3 blDahlia(vec3 q, float R, float n, float open, float roll) {
  vec3 res = blBall(q, vec3(0.0), 0.26 * R, 0.0);
  res = blWhorl(res, q, n, 0.0, 0.20 * R, mix(0.35, 0.06, open), roll, vec3(0.36, 0.20, 0.10) * R, 1.0);
  return blWhorl(res, q, n, 0.5, 0.12 * R, mix(0.95, 0.50, open), -roll, vec3(0.26, 0.16, 0.09) * R, 9.0);
}
// 3: a tulip: a cup of broad ovals standing up around a small ball, opening outward.
vec3 blTulip(vec3 q, float R, float n, float open, float roll) {
  float m = max(3.0, n - 2.0);
  vec3 res = blBall(q, vec3(0.0), 0.18 * R, 0.0);
  res = blWhorl(res, q, m, 0.0, 0.10 * R, mix(1.35, 0.80, open), roll, vec3(0.46, 0.24, 0.07) * R, 1.0);
  return blWhorl(res, q, m, 0.5, 0.06 * R, mix(1.45, 1.05, open), -roll, vec3(0.34, 0.18, 0.06) * R, 9.0);
}
vec3 blArch(int kind, vec3 q, float R, float n, float open, float roll) {
  if (kind == 0) return blDaisy(q, R, n, open, roll);
  if (kind == 1) return blLotus(q, R, n, open, roll);
  if (kind == 2) return blDahlia(q, R, n, open, roll);
  return blTulip(q, R, n, open, roll);
}
// An archetype at morph weight w: it shrinks into its centre as w falls.
vec3 blArchW(int kind, vec3 q, float w, float R, float n, float open, float roll) {
  float s = max(w, 1e-3);
  vec3 res = blArch(kind, q / s, R, n, open, roll);
  res.x *= s;
  return res;
}
// The deep ink the ramp passes through once per cycle, leaning to the first stop.
vec3 blInk() {
  return mix(vec3(0.010, 0.012, 0.035), uPalette[0] * 0.30, 0.40);
}
// Smooth cyclic gradient map: ink, stops 0..3, back to ink; colours linger at each stop.
vec3 blRamp(float t) {
  t = fract(t);
  vec3 a = uPalette[3];
  vec3 b = blInk();
  float t0 = 0.87, t1 = 1.0;
  if (t < 0.12) { a = blInk(); b = uPalette[0]; t0 = 0.0; t1 = 0.12; }
  else if (t < 0.37) { a = uPalette[0]; b = uPalette[1]; t0 = 0.12; t1 = 0.37; }
  else if (t < 0.62) { a = uPalette[1]; b = uPalette[2]; t0 = 0.37; t1 = 0.62; }
  else if (t < 0.87) { a = uPalette[2]; b = uPalette[3]; t0 = 0.62; t1 = 0.87; }
  float f = (t - t0) / (t1 - t0);
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}
float blSceneD(vec3 p);
// The probe loops start at min(iFrame, 0) so they stay loops: unrolled, ANGLE's D3D
// compiler pastes the whole field in once per tap and the scene never finishes compiling.
vec3 blNormal(vec3 p, float e) {
  vec3 n = vec3(0.0);
  for (int i = min(iFrame, 0); i < 4; i++) {
    vec3 k = 2.0 * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.0;
    n += k * blSceneD(p + k * e);
  }
  return normalize(n);
}
// Contact shade over reach s: 1 in the open, towards 0 where shapes nest or interlock.
// Measured from the surface, not from where the march stopped short of it.
float blOcclusion(vec3 p, vec3 n, float s) {
  float d0 = 0.0;
  float o = 0.0;
  float w = 1.0;
  for (int i = min(iFrame, 0); i <= 4; i++) {
    float h = s * 0.25 * float(i);
    float d = blSceneD(p + n * h);
    if (i == 0) {
      d0 = d;
    } else {
      o += w * max(h + d0 - d, 0.0);
      w *= 0.6;
    }
  }
  return clamp(1.0 - 1.5 * o / s, 0.0, 1.0);
}
// Ramp position on the surface: silhouettes slide on along the ramp.
float blField(float field, float ndv) {
  float rim = 1.0 - clamp(ndv, 0.0, 1.0);
  return field + 0.32 * rim * rim;
}
// Ramp colour finished with the contact shade and a soft facing falloff.
vec3 blFinish(vec3 c, float ndv, float ao, float glow, float energy) {
  c = mix(blInk(), c, 0.2 + 0.8 * ao);
  c *= 0.86 + 0.14 * clamp(ndv, 0.0, 1.0);
  return c * (0.95 + 0.35 * glow) * (0.9 + 0.2 * energy);
}
vec3 blSurface(float field, float ndv, float ao, float glow, float energy) {
  return blFinish(blRamp(blField(field, ndv)), ndv, ao, glow, energy);
}
// Black (light 0) up to a pale studio sweep (light 1, darker towards the top, tinted by the lightest stop).
vec3 blBackdrop(vec2 p, float light) {
  vec3 tint = uPalette[3] / max(max(uPalette[3].r, max(uPalette[3].g, uPalette[3].b)), 0.05);
  vec3 pale = mix(vec3(1.16, 1.19, 1.34), tint * 1.25, 0.06) * (1.03 - 0.10 * smoothstep(-0.5, 0.6, p.y));
  return pale * light;
}
// Coverage of a ray that missed, from its closest approach (distance over ray length) and the pixel's angular size.
float blCover(float hit, float closest, float pixel) {
  return hit > 0.5 ? 1.0 : 1.0 - smoothstep(0.0, 1.5 * pixel, closest);
}
`;

/**
 * Hyperbloom: soft glowing flowers over a grainy aura gradient, written far
 * into HDR so the bloom pass floods the frame. Each flower flares once every
 * four beats; colour bands spiral over the petals, flowing outward or inward
 * and looping through the palette; sparkles twinkle on top. Params: size,
 * glow, sparkle.
 */
const HYPERBLOOM = `${COMMON}
float petals(vec2 d, float n, float open, float spin, float wob) {
  float a = fastAtan(d.y, d.x) + spin + 0.14 * sin(length(d) * 15.0 - wob);
  float shape = 0.42 + 0.58 * pow(max(abs(cos(a * n * 0.5)), 1e-6), mix(1.8, 0.55, open));
  return length(d) / shape;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.18 + 0.35 * uFlow + 0.2 * uRise;
  vec2 q = p * 0.9 + uCam.xy * 13.0;
  float n1 = fbm3(q + vec2(t, -0.6 * t));
  float n2 = fbm3(q * 1.3 + vec2(7.0 - t, 0.4 * t));
  vec3 col = mix(rich(uPalette[0], 0.7) * 0.2, rich(uPalette[1], 0.8) * 0.55, smoothstep(0.3, 0.7, n1));
  col = mix(col, rich(uPalette[2], 0.8) * 0.65, smoothstep(0.45, 0.8, n2) * 0.7);
  col = col * 1.5 + rich(uPalette[3], 0.5) * 0.35 * exp(-dot(p, p) * 1.5);

  float size = mix(0.8, 1.9, uParams[0]);
  float glow = mix(0.6, 2.0, uParams[1]);
  float flow = uBeatTime * 0.18 + uFlow * 0.25 + uKickPulse * 0.12;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 3.1, floor(uCam.z * 91.0)));
    float ph = fi * 2.1 + h.x * TAU;
    vec2 c = (h - 0.5) * vec2(1.5, 0.85);
    c += vec2(0.16 * sin(t * 1.3 + ph), 0.11 * cos(t * 1.1 + ph * 1.3));
    c += 0.05 * vec2(sin(t * 2.7 + fi * 3.0), cos(t * 2.3 + fi * 1.7));
    c += 0.10 * vec2(sin(t * 0.31 + uCam.x * TAU), cos(t * 0.27));
    float flare = exp(-4.0 * fract((uBeatTime + fi) * 0.25)) * (0.25 + 0.75 * uEnergy);
    float radius = (0.09 + 0.14 * h.y) * size * (1.0 + 0.3 * flare + 0.08 * uKickPulse + 0.12 * sin(t * 1.5 + fi * 1.1));
    float n = 5.0 + floor(h.x * 4.0);
    float spin = t * 2.4 * (h.x - 0.5) + fi + 0.35 * sin(t * 1.7 + fi * 2.3);
    vec2 d = p - c;
    float open = 0.4 + 0.6 * flare + 0.3 * uTension + 0.18 * sin(t * 1.9 + fi * 2.3);
    float wob = t * 3.0 + fi * 2.0;
    float f = petals(d, n, open, spin, wob) / radius;
    float g = petals(d, n, open, spin + PI / n, wob) / (radius * 0.58);
    float body = exp(-f * f * 1.3);
    float rim = exp(-(f - 0.86) * (f - 0.86) * 30.0);
    float inner = exp(-(g - 0.86) * (g - 0.86) * 24.0) + 0.6 * exp(-g * g * 1.5);
    float core = exp(-dot(d, d) / (radius * radius * 0.035));
    float ang = fastAtan(d.y, d.x);
    float dir = mod(fi, 2.0) * 2.0 - 1.0;
    float band = f * 1.3 + ang / TAU * 1.6 - flow * dir + fi * 0.19;
    float band2 = g * 1.1 + ang / TAU * 1.6 - flow * dir + fi * 0.19;
    vec3 tone = rich(pal(band + 0.3), 1.5);
    tone *= 0.55 / max(luma(tone), 0.05);
    vec3 tone2 = rich(pal(band2 + 0.55), 1.5);
    tone2 *= 0.55 / max(luma(tone2), 0.05);
    col += glow * (tone * (0.45 * body + 0.9 * rim) + tone2 * 0.6 * inner) * (0.55 + 0.9 * flare);
    col += glow * mix(tone, vec3(1.0), 0.3) * core * (0.7 + 1.2 * flare);
  }

  float sparkle = uParams[2];
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (5.0 + 4.0 * fl) + vec2(t * 2.0, t * (3.0 + fl)) + fl * 13.0;
    vec2 h = hash22(floor(g) + fl * 23.0);
    vec2 d = fract(g) - 0.5 - (h - 0.5) * 0.6;
    float twinkle = pow(max(0.5 + 0.5 * sin(uSceneTime * (1.5 + 2.5 * h.y) + h.x * 40.0), 1e-6), 4.0);
    float star = exp(-dot(d, d) * 40.0) / (1.0 + 2500.0 * abs(d.x * d.y)) + exp(-dot(d, d) * 900.0);
    col += mix(rich(uPalette[3], 0.4), vec3(1.0), 0.6) * star * twinkle * step(0.55, h.x) * sparkle * (1.5 + 2.0 * uAir + 1.5 * uBeat);
  }

  col *= 0.85 + 0.25 * uEnergy;
  col += (hash21(fragCoord + fract(uSceneTime) * 97.0) - 0.5) * 0.06;
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Superbloom: a field of glowing blossoms run through a lens chain: optics
 * compensation (radial barrel warp), a per-channel chromatic offset, a
 * screen-space edge pass that inks the petal rims, a luminance-driven Colorama
 * ramp with colour bands spiralling over the petals, a wide deep glow, an
 * S-curve and film grain. Params: size, optics, edges, glow.
 */
const SUPERBLOOM = `${COMMON}
float sbCamZ;
vec2 sbDrift;
vec3 blossom(vec2 p, vec2 c, float r, float petals, float spin, float open, float wob) {
  vec2 d = p - c;
  float d2 = dot(d, d);
  float ld = sqrt(d2);
  float ang = fastAtan(d.y, d.x);
  float a = ang + spin + 0.12 * sin(ld * 14.0 - wob);
  float shape = 0.45 + 0.55 * pow(max(abs(cos(a * petals * 0.5)), 1e-6), mix(1.6, 0.5, open));
  float f = ld / (r * shape);
  float body = 1.0 - smoothstep(0.94, 1.0, f);
  float rim = exp(-(f - 0.96) * (f - 0.96) * 200.0);
  float core = exp(-d2 / (r * r * 0.05));
  return vec3(body + rim * 0.9 + core * 0.8, f, ang);
}
vec4 flower(int i, float t, float size) {
  float fi = float(i);
  vec2 h = hash22(vec2(fi * 7.3, sbCamZ));
  vec2 h2 = hash22(vec2(fi * 3.7 + 11.0, sbCamZ + 5.0));
  vec2 cell = vec2(mod(fi, 4.0), floor(fi / 4.0));
  vec2 c = (cell + 0.15 + 0.7 * h) / vec2(4.0, 3.0) - 0.5;
  c.x *= 1.9;
  c.y *= 1.15;
  float ph = fi * 2.39996 + h.x * TAU;
  c += vec2(0.13 * sin(t * 1.1 + ph), 0.09 * cos(t * 0.9 + ph * 1.4));
  c += 0.04 * vec2(sin(t * 2.3 + fi * 3.1), cos(t * 1.9 + fi * 1.7));
  c += sbDrift;
  float r = (0.05 + 0.09 * h2.y) * size * (1.0 + 0.10 * uKickPulse + 0.10 * sin(t * 1.3 + fi * 1.9));
  return vec4(c, r, h2.x);
}
vec4 bloomField(vec2 p, float t, float size) {
  vec4 s = vec4(0.0);
  float flow = uBeatTime * 0.18 + uFlow * 0.25 + uKickPulse * 0.12;
  for (int i = 0; i < 12; i++) {
    vec4 f = flower(i, t, size);
    // Past 1.25 r a blossom adds under 1e-7 (shape <= 1, so f >= 1.25).
    vec2 d = p - f.xy;
    if (dot(d, d) > sq(1.25 * f.z)) continue;
    float open = 0.45 + 0.35 * uEnergy + 0.2 * uTension + 0.15 * sin(t * 1.7 + float(i) * 2.1);
    vec3 b = blossom(p, f.xy, f.z, 5.0 + floor(f.w * 4.0), t * 1.6 * (f.w - 0.5) + float(i), open, t * 2.5 + float(i) * 1.7);
    if (b.x > s.x) {
      float dir = mod(float(i), 2.0) * 2.0 - 1.0;
      float band = b.y * 1.3 + b.z / TAU * 1.6 - flow * dir;
      s = vec4(b.x, float(i) * 0.09 + f.w * 0.3, band, b.y);
    }
  }
  return s;
}
vec3 auraField(vec2 p, float t, float size) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    vec4 f = flower(i, t, size);
    vec2 d = p - f.xy;
    float d2 = dot(d, d) / (f.z * f.z);
    if (d2 > 40.0) continue;
    float halo = exp(-d2 * 1.3) * 0.75 + exp(-d2 * 0.35) * 0.25;
    vec3 tone = rich(pal(float(i) * 0.09 + f.w * 0.3 + uBarTime * 0.03 + 0.1), 1.5);
    s += tone * (0.6 / max(luma(tone), 0.05)) * halo;
  }
  return s;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.22 + 0.5 * uFlow + 0.3 * uRise + uCam.x * 10.0;
  sbCamZ = floor(uCam.z * 53.0);
  sbDrift = 0.10 * vec2(sin(t * 0.27 + uCam.x * TAU), cos(t * 0.23));

  float optics = mix(-0.35, 0.55, uParams[1]);
  vec2 q = p * (1.0 + optics * dot(p, p));

  float size = mix(0.7, 1.6, uParams[0]);
  float ca = 0.008 + 0.022 * uKickPulse + 0.012 * uSnare;
  vec4 fg = bloomField(q, t, size);

  float edge = clamp(length(vec2(dFdx(fg.x), dFdy(fg.x))) * mix(10.0, 34.0, uParams[2]), 0.0, 1.0);
  edge = smoothstep(0.04, 0.5, edge);
  // The red and blue offsets only show on the inked rims.
  float frx = 0.0;
  float fbx = 0.0;
  if (edge > 0.0) {
    frx = bloomField(q * (1.0 + ca), t, size).x;
    fbx = bloomField(q * (1.0 - ca), t, size).x;
  }

  float auraWeight = mix(0.18, 0.55, uParams[3]) * (1.0 - smoothstep(0.06, 0.5, fg.x));
  vec3 aura = auraWeight > 0.001 ? auraField(q * 0.9, t, size * 1.2) * auraWeight : vec3(0.0);

  float bgN = fbm3(q * 1.1 + vec2(t * 0.6, -t * 0.4));
  vec3 bg = rich(pal(bgN * 0.6 + uBarTime * 0.02 + 0.55), 1.3);
  bg *= 0.5 / max(luma(bg), 0.05);
  float bgFall = 1.0 - smoothstep(0.0, 1.4, length(p));
  vec3 col = bg * (0.10 + 0.16 * bgN) * bgFall;
  vec3 sun = rich(pal(uBarTime * 0.02 + 0.3), 1.3);
  sun *= 0.5 / max(luma(sun), 0.05);
  col += sun * (0.09 + 0.07 * uKickPulse) * exp(-dot(p, p) * 1.1);

  float lum = clamp(fg.x * 0.85, 0.0, 1.0);
  float hue = fg.y + fg.z + lum * 0.4 + uBarTime * 0.03 + 0.1;
  vec3 tone = rich(pal(hue), 4.0);
  tone *= 0.6 / max(luma(tone), 0.05);
  float sheen = 0.5 + 0.5 * sin(fg.z * TAU * 2.0 + fg.w * 4.0);
  vec3 sheenTone = rich(pal(hue + 0.2 + 0.15 * sheen), 4.0);
  sheenTone *= 0.6 / max(luma(sheenTone), 0.05);
  tone = mix(tone, sheenTone, 0.15);
  float cover = smoothstep(0.25, 0.55, fg.x);
  col = mix(col, tone * (0.5 + 0.7 * lum), cover);
  col = mix(col, vec3(1.0), smoothstep(1.05, 1.25, fg.x) * 0.08);
  col.r += frx * edge * 0.3;
  col.b += fbx * edge * 0.3;
  vec3 rimTone = rich(pal(hue + 0.42), 2.2);
  rimTone *= 0.65 / max(luma(rimTone), 0.05);
  col = mix(col, rimTone * 1.4, edge * 0.6);
  col += aura;

  col = col / (1.0 + col * 1.1);
  col = clamp(col, 0.0, 1.0);
  col = col * col * (3.0 - 2.0 * col);
  col *= 1.15 + 0.55 * uEnergy;

  float grain = hash21(fragCoord + fract(uSceneTime) * 97.0) - 0.5;
  col += grain * (0.04 + 0.04 * (1.0 - lum));

  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom 3D: three flowers built from simple shapes drift and orbit through a
 * studio, each morphing between four archetypes built from oval petals
 * (daisy, lotus, dahlia, tulip) by shrinking one into its centre while
 * the next grows out of it. The gradient map rings out from each flower's
 * centre and flows outward. Params: size, petals, backdrop, morph.
 */
const BLOOM3D = `${COMMON}${BLOOM_3D_LIB}
vec4 spWeights(float sp) {
  float m = mod(sp, 4.0);
  float i0 = floor(m);
  float f = smoothstep(0.16, 0.84, fract(m));
  vec4 w = vec4(0.0);
  if (i0 < 0.5) { w.x = 1.0 - f; w.y = f; }
  else if (i0 < 1.5) { w.y = 1.0 - f; w.z = f; }
  else if (i0 < 2.5) { w.z = 1.0 - f; w.w = f; }
  else { w.w = 1.0 - f; w.x = f; }
  return w;
}

vec3 flowerPos[3];
mat3 flowerMat0;
mat3 flowerMat1;
mat3 flowerMat2;
float flowerR[3];
float flowerPetals[3];
float flowerHue[3];
float flowerBloom[3];
float flowerRoll[3];
vec4 flowerSp[3];

mat3 buildFlowerMat(float spin, float tilt, float yaw) {
  mat2 rS = rot(spin), rT = rot(tilt), rY = rot(yaw);
  vec3 ex = vec3(1.0, 0.0, 0.0);
  vec3 ey = vec3(0.0, 1.0, 0.0);
  vec3 ez = vec3(0.0, 0.0, 1.0);
  ex.xy = rS * ex.xy; ex.yz = rT * ex.yz; ex.xz = rY * ex.xz;
  ey.xy = rS * ey.xy; ey.yz = rT * ey.yz; ey.xz = rY * ey.xz;
  ez.xy = rS * ez.xy; ez.yz = rT * ez.yz; ez.xz = rY * ez.xz;
  return mat3(ex, ey, ez);
}

vec3 flowerLocal(int i, vec3 p) {
  vec3 d = p - flowerPos[i];
  if (i == 0) return flowerMat0 * d;
  if (i == 1) return flowerMat1 * d;
  return flowerMat2 * d;
}
vec3 flowerShape(int i, vec3 q) {
  vec4 w = flowerSp[i];
  vec3 res = vec3(1e3, 0.0, 0.0);
  for (int k = 0; k < 4; k++) {
    if (w[k] > 0.02) res = blU(res, blArchW(k, q, w[k], flowerR[i], flowerPetals[i], flowerBloom[i], flowerRoll[i]));
  }
  return res;
}
// Part ids are offset by 32 per flower.
vec3 mapInfo(vec3 p) {
  vec3 res = vec3(1e3, 0.0, 0.0);
  for (int i = 0; i < 3; i++) {
    float bound = length(p - flowerPos[i]) - flowerR[i] * 1.5;
    if (bound > res.x + 0.18) continue;
    // Far from a flower its bounding sphere is a safe, cheap step.
    if (bound > 0.3) {
      res = blU(res, vec3(bound, 0.0, 0.0));
      continue;
    }
    vec3 f = flowerShape(i, flowerLocal(i, p));
    f.z += float(i) * 32.0;
    res = blU(res, f);
  }
  return res;
}
float blSceneD(vec3 p) { return mapInfo(p).x; }
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float loop = uBarTime * TAU / 8.0;
  float size = mix(0.72, 1.42, uParams[0]);
  float basePetals = 5.0 + floor(uParams[1] * 4.0);
  float glow = 1.15;
  float morphAmt = uRateParams.w;
  float formation = floor(uCam.x * 3.0);
  float baseSp = uCam.y * 4.0;
  float dropOpen = exp(-max(uSinceDrop, 0.0) * 0.7) * step(0.0, uSinceDrop);

  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ph = fi * 2.1 + uCam.z * TAU;
    float bloom = 0.5 + 0.5 * sin(loop * 2.0 + ph);
    bloom = clamp(bloom + 0.22 * uKickPulse + 0.35 * dropOpen - 0.15 * uTension, 0.0, 1.0);
    if (formation < 0.5) {
      flowerPos[i] = vec3(
        1.15 * sin(loop + ph) * (0.82 + 0.1 * fi),
        0.60 * cos(loop * 2.0 + ph * 1.3),
        0.52 * sin(loop * 3.0 + ph * 0.7) + fi * 0.35);
      flowerR[i] = (0.60 - 0.09 * fi) * size * (0.88 + 0.22 * bloom);
    } else if (formation < 1.5) {
      float s = fi - 1.0;
      flowerPos[i] = vec3(
        s * 1.08 + 0.22 * sin(loop * 2.0 + ph),
        s * 0.40 + 0.22 * cos(loop + ph),
        0.42 * s + 0.32 * sin(loop * 2.0 + fi));
      flowerR[i] = (0.56 - 0.05 * abs(s)) * size * (0.90 + 0.20 * bloom);
    } else {
      if (i == 0) {
        flowerPos[i] = vec3(0.16 * sin(loop + uCam.y * TAU), 0.12 * cos(loop * 2.0), -0.18);
        flowerR[i] = 0.78 * size * (0.88 + 0.22 * bloom);
      } else {
        float oa = loop * 2.0 + (fi - 1.0) * PI + uCam.z * TAU;
        flowerPos[i] = vec3(1.22 * cos(oa), 0.66 * sin(oa), 0.42 * sin(oa * 2.0) + 0.35);
        flowerR[i] = 0.42 * size * (0.88 + 0.22 * bloom);
      }
    }
    float fSpin = loop * (1.0 + 0.5 * fi) + ph + 0.25 * bloom;
    float fTilt = 0.65 * sin(loop * 2.0 + ph) + 0.20 * bloom;
    float fYaw = 0.58 * cos(loop + ph * 1.7) + 0.18 * bloom;
    mat3 fm = buildFlowerMat(fSpin, fTilt, fYaw);
    if (i == 0) flowerMat0 = fm;
    else if (i == 1) flowerMat1 = fm;
    else flowerMat2 = fm;
    flowerPetals[i] = basePetals + mod(fi + floor(uCam.z * 3.0), 3.0);
    flowerHue[i] = fi * 0.24 + uCam.y * 0.3;
    flowerBloom[i] = bloom;
    flowerRoll[i] = 0.35 * sin(loop + ph);
    float sp = baseSp + fi * (0.55 + 0.65 * uCam.z) + uBarTime * 0.25 * morphAmt;
    flowerSp[i] = spWeights(sp);
  }

  float camOrbit = 0.26 * sin(loop * 0.5 + uCam.x * TAU);
  vec3 ro = vec3(0.0, 0.0, -4.15);
  vec3 rd = normalize(vec3(p, 1.42));
  ro.xz *= rot(camOrbit);
  rd.xz *= rot(camOrbit);

  // March only between the first and last bounding sphere the ray crosses.
  float tIn = 1e3;
  float tOut = -1e3;
  for (int i = 0; i < 3; i++) {
    vec3 oc = ro - flowerPos[i];
    float b = dot(oc, rd);
    float h = b * b - dot(oc, oc) + sq(flowerR[i] * 1.5);
    if (h > 0.0) {
      h = sqrt(h);
      tIn = min(tIn, -b - h);
      tOut = max(tOut, -b + h);
    }
  }
  float tt = max(0.55, tIn);
  float tEnd = min(8.5, tOut);
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  if (tt < tEnd) {
    for (int i = 0; i < 64; i++) {
      float d = mapInfo(ro + rd * tt).x;
      if (d < 0.002) { hit = 1.0; break; }
      if (d / tt < closest) { closest = d / tt; tClose = tt; }
      tt += d * 0.9;
      if (tt > tEnd) break;
    }
  }

  vec3 col = blBackdrop(p, uParams[2]);
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 1.42));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    vec3 info = mapInfo(pos);
    int fi = int(floor(info.z / 32.0 + 0.001));
    vec3 n = blNormal(pos, 0.002);
    float ndv = -dot(n, rd);
    float ao = blOcclusion(pos, n, 0.22 * flowerR[fi]);
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10) * 0.65;
    float r = length(flowerLocal(fi, pos)) / flowerR[fi];
    vec3 surf = blSurface(flowerHue[fi] + r * 0.95 - flow, ndv, ao, glow, uEnergy);
    col = mix(col, surf, cover);
  }
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Petal Morph: one large flower built from simple shapes in a studio,
 * morphing through the four Bloom archetypes of oval petals (daisy, lotus,
 * dahlia, tulip); the outgoing form shrinks into the centre while the next
 * grows out. Twist rolls the petals about their own axis. The gradient map rings out from the flower's centre.
 * Params: morph, petals, twist, backdrop.
 */
const PETAL_MORPH = `${COMMON}${BLOOM_3D_LIB}
float pmPetals;
float pmOpen;
float pmTwist;
mat3 pmRot;
int pmI0;
int pmI1;
float pmF;

mat3 buildPmRot(float spin, float tilt) {
  mat2 rS = rot(spin), rT = rot(tilt);
  vec3 ex = vec3(1.0, 0.0, 0.0);
  vec3 ey = vec3(0.0, 1.0, 0.0);
  vec3 ez = vec3(0.0, 0.0, 1.0);
  ex.xz *= rS; ex.yz *= rT;
  ey.xz *= rS; ey.yz *= rT;
  ez.xz *= rS; ez.yz *= rT;
  return mat3(ex, ey, ez);
}

vec3 pmMapInfo(vec3 p) {
  float bound = length(p) - 1.85;
  if (bound > 0.25) return vec3(bound, 0.0, 0.0);
  vec3 q = pmRot * p;
  vec3 res = vec3(1e3, 0.0, 0.0);
  if (pmF < 0.98) res = blU(res, blArchW(pmI0, q, 1.0 - pmF, 1.2, pmPetals, pmOpen, pmTwist));
  if (pmF > 0.02) res = blU(res, blArchW(pmI1, q, pmF, 1.2, pmPetals, pmOpen, pmTwist));
  return res;
}
float blSceneD(vec3 p) { return pmMapInfo(p).x; }

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float morphAmt = uRateParams.x;
  pmPetals = 5.0 + floor(uParams[1] * 4.0);
  float dropBurst = exp(-max(uSinceDrop, 0.0) * 0.55) * step(0.0, uSinceDrop);
  float glow = 1.15;

  float loop = uBarTime * TAU / 8.0;
  pmTwist = mix(0.0, 0.9, uParams[2]) * sin(loop) + 0.35 * uTension + 0.30 * dropBurst;
  float pmPhase = uCam.x * 4.0 + uBarTime * (0.125 + 0.25 * morphAmt) + 0.15 * dropBurst;
  float mPhase = mod(pmPhase, 4.0);
  pmI0 = int(floor(mPhase));
  pmI1 = (pmI0 + 1) & 3;
  pmF = smoothstep(0.14, 0.86, fract(mPhase));
  pmOpen = clamp(0.45 + 0.25 * sin(loop * 2.0 + uCam.y * TAU) + 0.22 * uKickPulse + 0.50 * dropBurst - 0.30 * uTension, 0.05, 1.2);
  float pmSpin = uSceneTime * 0.22 + uFlow * 0.42 + uRise * 0.45 + uCam.y * TAU;
  float pmTilt = 0.48 * sin(loop + uCam.z * TAU) + 0.18 * cos(loop * 2.0);
  pmRot = buildPmRot(pmSpin, pmTilt);

  vec3 ro = vec3(0.0, 0.0, -3.55 + 0.32 * dropBurst - 0.16 * uTension);
  vec3 rd = normalize(vec3(p, 1.38));

  float tt = 0.7;
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  for (int i = 0; i < 64; i++) {
    float d = pmMapInfo(ro + rd * tt).x;
    if (d < 0.002) { hit = 1.0; break; }
    if (d / tt < closest) { closest = d / tt; tClose = tt; }
    tt += d * 0.9;
    if (tt > 6.8) break;
  }

  float light = uParams[3];
  vec3 col = blBackdrop(p, light);
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 1.38));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    vec3 n = blNormal(pos, 0.002);
    float ndv = -dot(n, rd);
    float ao = blOcclusion(pos, n, 0.26);
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10 + dropBurst * 0.55) * 0.65;
    float hue = uCam.z * 0.4 + float(pmI1) * 0.2 * pmF + float(pmI0) * 0.2 * (1.0 - pmF);
    vec3 q = pmRot * pos;
    vec3 surf = blSurface(hue + length(q) / 1.2 * 0.95 - flow, ndv, ao, glow, uEnergy);

    float waveR = max(uSinceDrop, 0.0) * 1.85;
    float shock = exp(-sq((length(q.xy) - waveR) * 5.5)) * dropBurst;
    surf = mix(surf, blRamp(hue + 0.5) * 1.3, shock * 0.7);
    col = mix(col, surf, cover);
  }

  vec2 spG = p * 6.5 + vec2(uSceneTime * 0.15, -uSceneTime * 0.22) + uCam.xy * 12.0;
  vec2 spH = hash22(floor(spG));
  vec2 spD = fract(spG) - 0.5 - (spH - 0.5) * 0.6;
  float spark = exp(-dot(spD, spD) * 180.0) * step(0.72, spH.x) * (0.4 + 0.6 * sin(uSceneTime * 2.5 + spH.y * 30.0));
  col += mix(blRamp(spH.y), vec3(1.2), 0.55) * spark * (0.35 + 0.6 * uAir + 0.5 * dropBurst) * glow * (1.0 - 0.8 * light);
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Petal Garden: an infinite drifting canopy of flowers built from simple
 * shapes, one per repeated cell, each one of the Bloom archetypes (variety
 * mixes in more of them), fading into the backdrop with distance. The
 * gradient map rings out from each flower's centre. Params: density, variety,
 * drift, backdrop.
 */
const PETAL_GARDEN = `${COMMON}${BLOOM_3D_LIB}
vec3 pgHash3(vec3 id) {
  vec2 a = hash22(id.xy + id.z * 17.3);
  float b = hash21(id.yz * 3.1 + id.x * 11.7);
  return vec3(a, b);
}
float pgCell;
float pgVariety;
float pgBeat;
float pgSpinBase;
float pgCamSeed1;
float pgCamSeed2;
vec3 pgCamPos;

// Per-cell cache: reused across all march steps inside the same cell.
vec3 pgLastId;
vec3 pgH;
vec3 pgJit;
bool pgSkipCell;
float pgBloom;
float pgR;
float pgPetals;
int pgKind;
mat3 pgRot;

void pgLoadCell(vec3 id) {
  pgLastId = id;
  vec3 h = pgHash3(id + pgCamSeed1);
  vec3 h2 = pgHash3(id + 29.1 + pgCamSeed2);
  pgH = h;
  vec3 jit = (h - 0.5) * pgCell * 0.30;
  pgJit = jit;
  vec3 cellWorld = (id + 0.5) * pgCell + jit;
  pgSkipCell = length(cellWorld - pgCamPos) < pgCell * 0.84;
  if (pgSkipCell) return;
  float wave = 0.5 + 0.5 * sin(id.z * 0.85 - pgBeat * PI * 0.5 + id.x * 0.45 + h.x * 2.0);
  pgBloom = clamp(0.28 + 0.58 * wave + 0.24 * uKickPulse, 0.0, 1.0);
  float spin = pgSpinBase * mix(0.4, 1.4, h2.x) * (h.x > 0.5 ? 1.0 : -1.0) + h.y * TAU;
  float tilt = (h2.y - 0.5) * mix(0.35, 1.25, pgVariety) + 0.22 * sin(pgBeat * 0.5 + h.z * TAU);
  mat2 rS = rot(spin), rT = rot(tilt);
  vec3 ex = vec3(1.0, 0.0, 0.0);
  vec3 ey = vec3(0.0, 1.0, 0.0);
  vec3 ez = vec3(0.0, 0.0, 1.0);
  ex.xy = rS * ex.xy; ex.yz = rT * ex.yz;
  ey.xy = rS * ey.xy; ey.yz = rT * ey.yz;
  ez.xy = rS * ez.xy; ez.yz = rT * ez.yz;
  pgRot = mat3(ex, ey, ez);
  pgR = pgCell * mix(0.17, 0.25, h.z) * (0.86 + 0.20 * pgBloom);
  pgPetals = 4.0 + floor(mix(1.0, 4.0 * h2.z + 0.5, pgVariety));
  pgKind = int(min(3.0, floor(h2.x * (1.0 + 3.0 * pgVariety))));
}

vec3 pgInfo(vec3 p) {
  vec3 id = floor(p / pgCell);
  vec3 lp = p - (id + 0.5) * pgCell;
  if (any(notEqual(id, pgLastId))) pgLoadCell(id);
  vec3 edge = pgCell * 0.5 - abs(lp);
  float cellBound = min(min(edge.x, edge.y), edge.z) + 0.08;
  if (pgSkipCell) return vec3(cellBound, 0.0, 0.0);
  vec3 q0 = lp - pgJit;
  // Every archetype stays inside 1.45 R.
  float spBound = length(q0) - pgR * 1.5;
  if (spBound > 0.06) return vec3(min(spBound, cellBound), 0.0, 0.0);
  vec3 res = blArch(pgKind, pgRot * q0, pgR, pgPetals, pgBloom, 0.0);
  if (cellBound < res.x) res = vec3(cellBound, 0.0, 0.0);
  return res;
}
float blSceneD(vec3 p) { return pgInfo(p).x; }

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  pgCell = mix(3.1, 2.05, uParams[0]);
  pgVariety = uParams[1];
  float drift = mix(0.25, 1.25, uRateParams.z);
  float glow = 1.15;
  pgBeat = uBeatTime;
  pgSpinBase = uSceneTime * 0.25 + uFlow * 0.42;
  pgCamSeed1 = floor(uCam.z * 37.0);
  pgCamSeed2 = floor(uCam.x * 19.0);
  pgLastId = vec3(1e9);

  float travel = (uSceneTime * 0.42 + uFlow * 0.85 + uRise * 0.6) * drift;
  vec3 ro = vec3(
    1.15 * sin(travel * 0.28 + uCam.x * TAU),
    0.75 * cos(travel * 0.23 + uCam.y * TAU),
    travel * 1.45 + uCam.z * 12.0);
  pgCamPos = ro;
  vec2 look = p * rot(0.14 * sin(uBarTime * TAU / 16.0 + uCam.x * TAU));
  vec3 rd = normalize(vec3(look, 1.22));
  rd.xz = rot(0.18 * cos(travel * 0.28 + uCam.x * TAU)) * rd.xz;

  float tt = 0.35;
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  for (int i = 0; i < 60; i++) {
    float d = pgInfo(ro + rd * tt).x;
    if (d < 0.003 * (1.0 + tt * 0.12)) {
      hit = 1.0;
      break;
    }
    if (d / tt < closest) { closest = d / tt; tClose = tt; }
    tt += max(d * 0.85, 0.02);
    if (tt > 14.5) break;
  }

  float light = uParams[3];
  vec3 fogCol = blBackdrop(p, light);
  vec3 col = fogCol;
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 1.22));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    pgInfo(pos);
    float hue = pgH.x * 0.65 + pgLastId.z * 0.07 + pgH.y;
    float r = length(pos - (pgLastId + 0.5) * pgCell - pgJit) / pgR;
    float reach = 0.22 * pgR;
    float ao = 1.0;
    vec3 n = blNormal(pos, 0.002 * (1.0 + tt * 0.12));
    float ndv = -dot(n, rd);
    if (tt < 9.0) ao = blOcclusion(pos, n, reach);
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20) * 0.65;
    vec3 surf = blSurface(hue + r * 0.95 - flow, ndv, ao, glow, uEnergy);
    col = mix(fogCol, surf, exp(-tt * 0.13) * cover);
  }

  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (4.5 + 3.5 * fl) + vec2(travel * (0.25 + 0.15 * fl), -travel * 0.18) + fl * 17.0;
    vec2 h = hash22(floor(g) + fl * 13.0);
    vec2 d = fract(g) - 0.5 - (h - 0.5) * 0.55;
    float bokeh = smoothstep(0.18, 0.05, length(d)) * step(0.66, h.x);
    col += mix(blRamp(h.y + uBarTime * 0.03), vec3(1.2), 0.45) * bokeh * 0.16 * glow * (0.5 + 0.7 * uAir + 0.4 * uBeat) * (1.0 - 0.85 * light);
  }
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Vortex: a spiralling 3D tunnel of rings of oval petals rushing past
 * the camera, every other ring turned half a petal. The gradient map rings
 * out from each petal's centre. Params: petals (per ring), spiral, warp,
 * backdrop.
 */
const BLOOM_VORTEX = `${COMMON}${BLOOM_3D_LIB}
vec2 bvPath(float z, float warp) {
  return warp * vec2(0.82 * sin(z * 0.14) + 0.34 * cos(z * 0.07 + 1.4), 0.52 * cos(z * 0.11 + 0.5));
}
float bvPetals;
float bvSpiral;
float bvWarp;
float bvOpen;
const float BV_SEG = 1.15;

// Part ids: 16 per ring, ring index times 16 plus the petal.
vec3 bvInfo(vec3 q) {
  vec2 c = q.xy - bvPath(q.z, bvWarp);
  float zi = floor(q.z / BV_SEG);
  float zf = (fract(q.z / BV_SEG) - 0.5) * BV_SEG;
  float sa = zi * BV_SEG * bvSpiral;
  float cs = cos(sa), sn = sin(sa);
  vec3 lq = vec3(cs * c.x + sn * c.y, cs * c.y - sn * c.x, zf);
  float ringR = 1.45 + 0.25 * bvOpen;
  vec3 r = vec3(0.60, ringR * PI / bvPetals * 0.50, 0.10 + 0.04 * bvOpen);
  vec2 ks = blNear(lq, bvPetals, mod(zi, 2.0) * 0.5);
  vec3 res = vec3(1e3, 0.0, 0.0);
  for (int k = 0; k < 2; k++) {
    float i = k == 0 ? ks.x : ks.y;
    vec3 pp = blPetal(lq, i, bvPetals);
    res = blU(res, blOval(blTilt(vec3(pp.x - ringR, pp.y, pp.z), 0.0, 0.35, 0.0), r, zi * 16.0 + mod(floor(i), bvPetals)));
  }
  res.x *= 0.85;
  // The field holds one ring per cell: never step further than the next ring's petals
  // (each reaches under 0.42 from its ring's plane).
  res.x = min(res.x, BV_SEG - abs(zf) - 0.42);
  return res;
}
float blSceneD(vec3 p) { return bvInfo(p).x; }

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  bvPetals = 5.0 + floor(uParams[0] * 4.0);
  bvSpiral = mix(-0.38, 0.38, uParams[1]) + 0.15 * uTension;
  bvWarp = mix(0.15, 1.0, uParams[2]);
  float glow = 1.15;

  float dropBurst = exp(-max(uSinceDrop, 0.0) * 0.65) * step(0.0, uSinceDrop);
  bvOpen = clamp(0.45 + 0.25 * uEnergy + 0.22 * uKickPulse + 0.50 * dropBurst - 0.25 * uTension, 0.05, 1.15);

  float camZ = uBeatTime * 1.40 + uRise * 1.85 + floor(uCam.z * 48.0) * 3.0;
  vec3 ro = vec3(bvPath(camZ, bvWarp), camZ);
  vec3 ta = vec3(bvPath(camZ + 3.2, bvWarp), camZ + 3.2);
  vec3 fwd = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, rt);
  p *= rot(0.28 * sin(uBarTime * TAU / 8.0 + uCam.x * TAU) + 0.05 * dropBurst);
  vec3 rd = normalize(p.x * rt + p.y * up + 0.78 * fwd);

  float tt = 0.15;
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  for (int i = 0; i < 72; i++) {
    float d = bvInfo(ro + rd * tt).x;
    if (d < 0.003 * (1.0 + tt * 0.08)) { hit = 1.0; break; }
    if (d / tt < closest) { closest = d / tt; tClose = tt; }
    tt += max(d, 0.01);
    if (tt > 26.0) break;
  }

  float light = uParams[3];
  vec3 haze = blBackdrop(p, light);
  vec3 col = haze;
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 0.78));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    vec3 info = bvInfo(pos);
    float zi = floor(info.z / 16.0 + 0.001);
    float part = info.z - zi * 16.0;
    vec3 n = blNormal(pos, 0.002 * (1.0 + tt * 0.08));
    float ndv = -dot(n, rd);
    // No contact shade: the field holds one ring per cell, so probes see the cell seams.
    float ao = 1.0;
    float rel = pos.z - camZ;
    float chase = exp(-0.34 * abs(rel - 18.0 * fract(uBeatTime)));
    float dropWave = exp(-0.26 * abs(rel - 22.0 * max(uSinceDrop, 0.0))) * dropBurst;
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uKickPulse * 0.10) * 0.65;
    float hue = zi * 0.11 + mod(part, 2.0) * 0.18;
    vec3 surf = blSurface(hue + info.y * 0.8 - flow, ndv, ao, glow, uEnergy);
    surf = mix(surf, blRamp(hue + 0.5) * 1.35, clamp(0.40 * chase + 0.65 * dropWave, 0.0, 1.0));
    col = mix(haze, surf, exp(-tt * 0.095) * cover);
  }

  vec3 farP = vec3(bvPath(camZ + 18.0, bvWarp), camZ + 18.0) - ro;
  vec2 fp = vec2(dot(farP, rt), dot(farP, up)) / max(dot(farP, fwd), 0.2) * 0.78;
  float fr = length(p - fp);
  float star = 0.65 + 0.35 * cos(fastAtan(p.y - fp.y, p.x - fp.x) * bvPetals - uBeatTime);
  col += mix(blRamp(uBarTime * 0.04 + 0.4), vec3(1.3), 0.5) * star * (0.08 + 0.32 * uTension + 0.22 * uKickPulse + 0.55 * dropBurst) / (1.0 + 52.0 * fr * fr) * (1.0 - 0.8 * light);
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Prism: one flower of oval petals cycling through a dahlia, a tulip
 * and a daisy (shrinking into the centre as the next grows), its gradient map split per colour channel into a
 * prism. Plump thickens every shape. Params: prism, morph, plump, backdrop.
 */
const BLOOM_PRISM = `${COMMON}${BLOOM_3D_LIB}
float bpSpin;
float bpOpen;
mat3 bpRot;
int bpStage;
float bpF;

mat3 buildBpRot(float spin, float tilt) {
  mat2 rS = rot(spin), rT = rot(tilt);
  vec3 ex = vec3(1.0, 0.0, 0.0);
  vec3 ey = vec3(0.0, 1.0, 0.0);
  vec3 ez = vec3(0.0, 0.0, 1.0);
  ex.xz *= rS; ex.yz *= rT;
  ey.xz *= rS; ey.yz *= rT;
  ez.xz *= rS; ez.yz *= rT;
  return mat3(ex, ey, ez);
}

int bpKind(int stage) {
  if (stage == 0) return 2;
  if (stage == 1) return 3;
  return 0;
}

vec3 bpMapInfo(vec3 p) {
  float bound = length(p) - 1.85;
  if (bound > 0.25) return vec3(bound, 0.0, 0.0);
  vec3 q = bpRot * p;
  int i1 = bpStage == 2 ? 0 : bpStage + 1;
  vec3 res = vec3(1e3, 0.0, 0.0);
  if (bpF < 0.98) res = blU(res, blArchW(bpKind(bpStage), q, 1.0 - bpF, 1.15, 6.0, bpOpen, bpSpin));
  if (bpF > 0.02) res = blU(res, blArchW(bpKind(i1), q, bpF, 1.15, 6.0, bpOpen, bpSpin));
  return res;
}
float blSceneD(vec3 p) { return bpMapInfo(p).x; }

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float prism = mix(0.03, 0.14, uParams[0]);
  float morphSpeed = uRateParams.y;
  blThick = 1.05 + 0.45 * uParams[2];
  float glow = 1.15;

  float loop = uBarTime * TAU / 8.0;
  float bpMorph = uCam.x * 3.0 + uBarTime * (0.12 + 0.22 * morphSpeed);
  float bm = mod(bpMorph, 3.0);
  bpStage = bm < 1.0 ? 0 : (bm < 2.0 ? 1 : 2);
  bpF = smoothstep(0.15, 0.85, fract(bm));
  bpSpin = 0.45 * sin(uSceneTime * 0.30 + uFlow * 0.34 + uCam.y * TAU);
  float bpTilt = 0.36 * sin(loop + uCam.z * TAU) + 0.14 * cos(loop * 2.0);
  bpRot = buildBpRot(bpSpin, bpTilt);
  bpOpen = 0.5 + 0.32 * sin(loop * 2.0) + 0.22 * uKickPulse;

  vec3 ro = vec3(0.0, 0.0, -3.65);
  vec3 rd = normalize(vec3(p, 1.4));

  float tt = 0.85;
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  for (int i = 0; i < 64; i++) {
    float d = bpMapInfo(ro + rd * tt).x;
    if (d < 0.002) { hit = 1.0; break; }
    if (d / tt < closest) { closest = d / tt; tClose = tt; }
    tt += d * 0.9;
    if (tt > 7.0) break;
  }

  vec3 col = blBackdrop(p, uParams[3]);
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 1.4));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    vec3 n = blNormal(pos, 0.002);
    float ndv = -dot(n, rd);
    float ao = blOcclusion(pos, n, 0.26);
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10) * 0.65;
    float f = blField(uCam.z * 0.3 + length(bpRot * pos) / 1.15 * 0.95 - flow, ndv);
    vec3 c = vec3(blRamp(f - prism).r, blRamp(f).g, blRamp(f + prism).b);
    col = mix(col, blFinish(c, ndv, ao, glow, uEnergy), cover);
  }

  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Chain: one chain of plump interlocking oval links draped left to
 * right across a studio. The gradient map rings out from each link's centre,
 * each link a step further along it, and sinks to ink where links interlock.
 * Kicks bounce the chain and pulse the links; tension pulls the sag out.
 * Params: links, sag, flow, backdrop.
 */
const BLOOM_CHAIN = `${COMMON}${BLOOM_3D_LIB}
// At most 7 links (3 + links * 4). Arrays stay small: they are indexed per march step.
const int MAX_LINKS = 7;
vec3 linkC[MAX_LINKS];
vec3 linkT[MAX_LINKS];
vec3 linkV[MAX_LINKS];
vec3 linkW[MAX_LINKS];
float linkA;
float linkR;
float linkTube;
float linkBoundR;
int chainN;
float chainHalf;
float chainPitch;
vec3 chainLo;
vec3 chainHi;

void fillChain(int n, float halfW, float yBase, float sag, float t) {
  chainN = n;
  chainHalf = halfW;
  float pitch = 2.0 * halfW / float(n);
  chainPitch = pitch;
  float R = 0.32 * pitch;
  float a = 0.58 * pitch;
  float tube = 0.15 * pitch;
  linkA = a;
  linkR = R;
  linkTube = tube;
  linkBoundR = a + R + tube;
  chainLo = vec3(1e3);
  chainHi = vec3(-1e3);
  for (int i = 0; i < MAX_LINKS; i++) {
    if (i >= n) break;
    float fi = float(i);
    float x = -halfW + (fi + 0.5) * pitch;
    float xn = x / halfW;
    float sway = 0.04 * sin(t * 0.6 + x * 0.9) + 0.07 * uKickPulse * sin(t * 2.0);
    float y = yBase - sag * (1.0 - xn * xn) + sway;
    float z = 0.34 * sin(x * 1.1 + t * 0.5);
    float dydx = 2.0 * sag * xn / halfW + 0.04 * 0.9 * cos(t * 0.6 + x * 0.9);
    float dzdx = 0.34 * 1.1 * cos(x * 1.1 + t * 0.5);
    vec3 T = normalize(vec3(1.0, dydx, dzdx));
    vec3 B = normalize(cross(T, vec3(0.0, 1.0, 0.0)));
    vec3 N = cross(B, T);
    float roll = 0.04 * sin(fi * 2.7 + 1.3);
    vec3 nk = N * cos(roll) + B * sin(roll);
    vec3 wk = cross(T, nk);
    bool odd = (i & 1) == 1;
    linkC[i] = vec3(x, y, z);
    linkT[i] = T;
    linkV[i] = odd ? wk : nk;
    linkW[i] = odd ? nk : wk;
    chainLo = min(chainLo, linkC[i]);
    chainHi = max(chainHi, linkC[i]);
  }
  // Every link lies within a + R + tube of its centre.
  chainLo -= linkBoundR + 0.01;
  chainHi += linkBoundR + 0.01;
}

float sdOvalLink(vec3 q, float a, float R, float tube) {
  float dx = max(abs(q.x) - a, 0.0);
  float d2 = abs(length(vec2(dx, q.y)) - R);
  return length(vec2(d2, q.z)) - tube;
}

float map(vec3 p) {
  float d = 1e3;
  int n = chainN;
  int i = int(clamp(floor((p.x + chainHalf) / chainPitch), 0.0, float(n - 1)));
  int kLo = max(0, i - 2);
  int kHi = min(n - 1, i + 2);
  for (int k = 0; k < MAX_LINKS; k++) {
    if (k < kLo || k > kHi) continue;
    vec3 q = p - linkC[k];
    float lim = linkBoundR + d;
    if (dot(q, q) > lim * lim) continue;
    float u = dot(q, linkT[k]);
    float vv = dot(q, linkV[k]);
    float ww = dot(q, linkW[k]);
    d = min(d, sdOvalLink(vec3(u, vv, ww), linkA, linkR, linkTube));
  }
  return d;
}
float blSceneD(vec3 p) { return map(p); }

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.2 + 0.4 * uFlow + uCam.z * 10.0;
  float links = uParams[0];
  float sagAmt = mix(0.15, 0.75, uParams[1]) * (1.0 - 0.55 * uTension);
  float flowAmt = mix(0.3, 1.0, uParams[2]);
  float glow = 1.15;

  int n = 3 + int(links * 4.0 + 0.5);
  fillChain(n, 2.9, 0.55, sagAmt, t);

  float orbit = 0.45 * sin(uBarTime * TAU / 16.0 + uCam.x * TAU);
  vec3 ro = vec3(0.0, 1.70, -3.6);
  vec3 rd = normalize(vec3(p, 1.5));
  rd.yz = rot(-0.35) * rd.yz;
  ro.xz *= rot(orbit);
  rd.xz *= rot(orbit);
  ro.y += 0.05 * sin(uBarTime * TAU / 12.0 + uCam.y * TAU);

  // March only where the ray crosses the chain's bounding box.
  vec3 inv = 1.0 / (rd + 1e-6 * step(abs(rd), vec3(1e-6)));
  vec3 tb0 = (chainLo - ro) * inv;
  vec3 tb1 = (chainHi - ro) * inv;
  vec3 tmin = min(tb0, tb1);
  vec3 tmax = max(tb0, tb1);
  float tIn = max(max(tmin.x, tmin.y), tmin.z);
  float tEnd = min(min(min(tmax.x, tmax.y), tmax.z), 9.0);
  float tt = max(0.5, tIn);
  float hit = 0.0;
  float closest = 1e3;
  float tClose = tt;
  if (tt < tEnd) {
    for (int i = 0; i < 80; i++) {
      float d = map(ro + rd * tt);
      if (d < 0.002) { hit = 1.0; break; }
      if (d / tt < closest) { closest = d / tt; tClose = tt; }
      tt += d * 0.9;
      if (tt > tEnd) break;
    }
  }

  vec3 col = blBackdrop(p, uParams[3]);
  float cover = blCover(hit, closest, 1.0 / (iResolution.y * 1.5));
  if (cover > 0.0) {
    if (hit < 0.5) tt = tClose;
    vec3 pos = ro + rd * tt;
    int i = int(clamp(floor((pos.x + chainHalf) / chainPitch), 0.0, float(chainN - 1)));
    int kLo = max(0, i - 2);
    int kHi = min(chainN - 1, i + 2);
    int best = kLo;
    float bestD = 1e3;
    for (int k = 0; k < MAX_LINKS; k++) {
      if (k < kLo || k > kHi) continue;
      vec3 q = pos - linkC[k];
      float u = dot(q, linkT[k]);
      float vv = dot(q, linkV[k]);
      float ww = dot(q, linkW[k]);
      float dk = sdOvalLink(vec3(u, vv, ww), linkA, linkR, linkTube);
      if (dk < bestD) { bestD = dk; best = k; }
    }
    vec3 n = blNormal(pos, 0.002);
    float ndv = -dot(n, rd);
    float ao = blOcclusion(pos, n, 0.9 * linkTube);
    float r = length(pos - linkC[best]) / (linkA + linkR + linkTube);
    float flow = (uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10) * flowAmt * 0.65;
    vec3 surf = blSurface(float(best) * 0.37 + r * 0.9 - flow, ndv, ao, glow, uEnergy);
    col = mix(col, surf, cover);
  }

  float grain = hash21(fragCoord + fract(uSceneTime) * 97.0) - 0.5;
  col += grain * 0.012;
  outColor = vec4(max(col, 0.0), 1.0);
}`;

export const BLOOM_SCENES: SceneSpec[] = [
  {
    id: 'hyperbloom',
    name: 'Hyperbloom',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    exposure: 0.2,
    params: [param('Size', 0.5), param('Glow', 0.5), param('Sparkle', 0.6)],
    source: HYPERBLOOM,
  },
  {
    id: 'superbloom',
    name: 'Superbloom',
    tags: ['AMBIENT', 'GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Size', 0.55), param('Optics', 0.5), param('Edges', 0.6), param('Glow', 0.6)],
    source: SUPERBLOOM,
  },
  {
    id: 'bloom-3d',
    name: 'Bloom 3D',
    tags: ['AMBIENT', 'GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Size', 0.55), param('Petals', 0.5), param('Backdrop', 0), param('Morph', 0.55)],
    source: BLOOM3D,
  },
  {
    id: 'petal-morph',
    name: 'Petal Morph',
    tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Morph', 0.55), param('Petals', 0.5), param('Twist', 0.45), param('Backdrop', 0)],
    source: PETAL_MORPH,
  },
  {
    id: 'petal-garden',
    name: 'Petal Garden',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Density', 0.5), param('Variety', 0.7), param('Drift', 0.5), param('Backdrop', 0)],
    source: PETAL_GARDEN,
  },
  {
    id: 'bloom-vortex',
    name: 'Bloom Vortex',
    tags: ['BUILDUP', 'DROP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Petals', 0.55), param('Spiral', 0.5), param('Warp', 0.5), param('Backdrop', 0)],
    source: BLOOM_VORTEX,
  },
  {
    id: 'bloom-prism',
    name: 'Bloom Prism',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Prism', 0.6), param('Morph', 0.5), param('Plump', 0.55), param('Backdrop', 0)],
    source: BLOOM_PRISM,
  },
  {
    id: 'bloom-chain',
    name: 'Bloom Chain',
    tags: ['AMBIENT', 'GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    bloom: 0,
    params: [param('Links', 0.6), param('Sag', 0.5), param('Flow', 0.65), param('Backdrop', 0)],
    source: BLOOM_CHAIN,
  },
];
