/** Bloom set scenes: iridescent flowers, plump morphing 3D pills/toroids, floating gardens, floral vortices, prism blooms and chains. */

import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * Shared Bloom 3D rounded SDF primitives and pure self-luminous gradient
 * shading: no directional lighting, no specular and no material properties
 * (matching Bloom Chain). Gradients sit symmetrically on each object's local
 * geometry and span deep blacks, hyper-saturated palette colours and luminous
 * whites.
 */
const BLOOM_3D_LIB = `
float blSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float blCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
// Pure self-luminous high-dynamic-range gradient: deep obsidian black troughs,
// hyper-saturated colour bands and luminous white crests, shaped strictly by
// symmetric geometric form (no lighting, no specular).
vec3 blGrad(float hue, float band, float form, float glow, float energy) {
  float s = 0.5 + 0.5 * sin(band * TAU);
  float intoColor = smoothstep(0.10, 0.52, s);
  float intoWhite = pow(max(s, 1e-6), 9.0);
  vec3 vivid = rich(pal(hue), 4.0);
  // Keep saturated colours deeply rich under ACES; reserve HDR > 1 for tight white crests.
  vec3 obsidian = vec3(0.003, 0.004, 0.009);
  vec3 c = mix(obsidian, vivid * 0.64, intoColor);
  c = mix(c, mix(vivid, vec3(1.18, 1.20, 1.26), 0.78), intoWhite * 0.85);
  return c * form * (0.78 + 0.30 * glow) * (0.86 + 0.22 * energy);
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
 * Bloom 3D: plump, complex rounded 3D flowers floating in a dark studio,
 * smoothly morphing across four lush round archetypes (plump corolla, double-
 * tier toroid lotus, radial pill-capsule dahlia, braided double toroid bloom).
 * Pure self-luminous gradients wrap symmetrically around each flower's own
 * geometry, spanning deep blacks, vivid colours and luminous whites (no
 * lighting or material specular). Params: size, petals, glow, morph.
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
float sdBeads(vec3 q, float n, float padR, float padZ, float padSize) {
  float a = atan(q.y, q.x);
  float sector = TAU / n;
  float ai = floor(a / sector + 0.5) * sector;
  vec3 c = vec3(cos(ai) * padR, sin(ai) * padR, padZ);
  return length(q - c) - padSize;
}
// Archetype 0: Classic plump wavy torus-ring corolla + core sphere + pollen beads.
float sdCorolla(vec3 q, float petals, float R, float bloom) {
  float a = atan(q.y, q.x);
  float r = length(q.xy);
  float A = mix(0.12, 0.34, bloom);
  float lobe = R * (1.0 - A + A * pow(max(abs(cos(petals * a * 0.5)), 1e-6), mix(1.0, 0.45, bloom)));
  float tube = R * (0.35 - 0.06 * bloom);
  float ring = length(vec2(r - lobe, q.z)) - tube;
  float core = length(q) - R * 0.56;
  float beads = sdBeads(q, petals, R * (0.34 + 0.06 * bloom), R * (0.45 + 0.04 * bloom), R * (0.11 + 0.03 * bloom));
  return blSmin(blSmin(ring, core, 0.28 * R), beads, 0.08 * R);
}
// Archetype 1: Double-tier plump toroid lotus (inflated outer cup + offset inner cushion whorl).
float sdToroidLotus(vec3 q, float petals, float R, float bloom) {
  float a = atan(q.y, q.x);
  float r = length(q.xy);
  float rn = r / max(R, 1e-4);
  float A = mix(0.16, 0.32, bloom);
  float lobe1 = R * (1.0 - A + A * pow(max(abs(cos(petals * a * 0.5)), 1e-6), 0.55));
  float cup1 = -0.22 * R * clamp(rn * rn, 0.0, 1.4) * (0.65 + 0.35 * bloom);
  float outer = length(vec2(r - lobe1, q.z - cup1)) - R * 0.29;
  float a2 = a + PI / petals;
  float R2 = R * 0.64;
  float lobe2 = R2 * (0.84 + 0.20 * pow(max(abs(cos(petals * a2 * 0.5)), 1e-6), 0.55));
  float inner = length(vec2(r - lobe2, q.z + 0.26 * R - 0.14 * R * clamp(rn * rn, 0.0, 1.0))) - R * 0.24;
  float heart = length(q - vec3(0.0, 0.0, -0.14 * R)) - R * 0.46;
  return blSmin(blSmin(outer, inner, 0.18 * R), heart, 0.22 * R);
}
// Archetype 2: Radial pill-capsule dahlia (two offset whorls of plump rounded pills around a sphere core).
float sdPillDahlia(vec3 q, float petals, float R, float bloom) {
  float a = atan(q.y, q.x);
  float sec = TAU / petals;
  float ai1 = floor(a / sec + 0.5) * sec;
  vec2 d1 = vec2(cos(ai1), sin(ai1));
  float tilt1 = mix(0.42, 0.14, bloom) * R;
  vec3 a1 = vec3(d1 * R * 0.28, 0.04 * R);
  vec3 b1 = vec3(d1 * R * (0.98 + 0.16 * bloom), -tilt1);
  float outerPills = blCapsule(q, a1, b1, R * 0.27);

  float ai2 = floor((a + 0.5 * sec) / sec + 0.5) * sec - 0.5 * sec;
  vec2 d2 = vec2(cos(ai2), sin(ai2));
  float tilt2 = mix(0.62, 0.36, bloom) * R;
  vec3 a2 = vec3(d2 * R * 0.18, 0.12 * R);
  vec3 b2 = vec3(d2 * R * (0.64 + 0.10 * bloom), -tilt2);
  float innerPills = blCapsule(q, a2, b2, R * 0.21);

  float core = length(q) - R * 0.48;
  return blSmin(blSmin(outerPills, innerPills, 0.16 * R), core, 0.20 * R);
}
// Archetype 3: Braided double toroid bloom (thick woven tubular flower loops + orbiting round beads).
float sdBraidedToroid(vec3 q, float petals, float R, float bloom) {
  float a = atan(q.y, q.x);
  float r = length(q.xy);
  float R0 = R * (0.86 + 0.14 * bloom);
  vec2 c = rot(a * 1.5) * vec2(r - R0, q.z);
  c.x = abs(c.x) - R * (0.20 + 0.06 * bloom);
  float swell = 0.22 + 0.06 * cos(a * petals);
  float braid = length(c) - R * swell;
  float core = length(q) - R * 0.44;
  float beads = sdBeads(q, petals, R * (1.22 + 0.12 * bloom), 0.18 * R * sin(a * 2.0), R * 0.14);
  return blSmin(blSmin(braid * 0.85, core, 0.20 * R), beads, 0.10 * R);
}

float sdMorphFlower(vec3 q, float petals, float R, float bloom, vec4 w) {
  float d = 0.0;
  if (w.x > 0.001) d += w.x * sdCorolla(q, petals, R, bloom);
  if (w.y > 0.001) d += w.y * sdToroidLotus(q, petals, R, bloom);
  if (w.z > 0.001) d += w.z * sdPillDahlia(q, petals, R, bloom);
  if (w.w > 0.001) d += w.w * sdBraidedToroid(q, petals, R, bloom);
  return d;
}

vec3 flowerPos[3];
mat3 flowerMat0;
mat3 flowerMat1;
mat3 flowerMat2;
float flowerR[3];
float flowerPetals[3];
float flowerHue[3];
float flowerBloom[3];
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
float map(vec3 p) {
  float d = 1e3;
  for (int i = 0; i < 3; i++) {
    float bound = length(p - flowerPos[i]) - flowerR[i] * 1.85;
    if (bound > d + 0.18) continue;
    // Far from a flower its bounding sphere is a safe, cheap step.
    if (bound > 0.3) {
      d = min(d, bound);
      continue;
    }
    vec3 q = flowerLocal(i, p);
    d = blSmin(d, sdMorphFlower(q, flowerPetals[i], flowerR[i], flowerBloom[i], flowerSp[i]), 0.14);
  }
  return d;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float loop = uBarTime * TAU / 8.0;
  float size = mix(0.72, 1.42, uParams[0]);
  float basePetals = 5.0 + floor(uParams[1] * 4.0);
  float glow = mix(0.55, 1.55, uParams[2]);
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
    float h = b * b - dot(oc, oc) + sq(flowerR[i] * 1.85);
    if (h > 0.0) {
      h = sqrt(h);
      tIn = min(tIn, -b - h);
      tOut = max(tOut, -b + h);
    }
  }
  float tt = max(0.55, tIn);
  float tEnd = min(8.5, tOut);
  float hit = 0.0;
  if (tt < tEnd) {
    for (int i = 0; i < 60; i++) {
      float d = map(ro + rd * tt);
      if (d < 0.0025) { hit = 1.0; break; }
      tt += d * 0.80;
      if (tt > tEnd) break;
    }
  }

  vec3 bg = mix(vec3(0.004, 0.005, 0.010), rich(pal(uBarTime * 0.02 + 0.6), 1.4) * 0.06, 0.45);
  bg *= 1.0 - 0.55 * smoothstep(0.0, 1.35, length(p));
  vec3 col = bg;

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    const vec2 E = vec2(0.004, -0.004);
    vec3 n = normalize(E.xyy * map(pos + E.xyy) + E.yyx * map(pos + E.yyx) + E.yxy * map(pos + E.yxy) + E.xxx * map(pos + E.xxx));

    int bestI = 0;
    float best = 1e3;
    vec3 q = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      vec3 qi = flowerLocal(i, pos);
      float di = length(qi) / max(flowerR[i], 0.1);
      if (di < best) { best = di; q = qi; bestI = i; }
    }
    float R = flowerR[bestI];
    // Symmetric local coordinates around the flower's own centre and axis.
    float rn = length(q.xy) / max(R, 1e-4);
    float zn = abs(q.z) / max(R, 1e-4);
    float a = atan(q.y, q.x);
    float petSym = 0.5 + 0.5 * cos(flowerPetals[bestI] * a);
    float flow = uSceneTime * 0.12 + uBeatTime * 0.09 + uFlow * 0.18 + uKickPulse * 0.08;

    float hue = flowerHue[bestI] + rn * 0.42 - zn * 0.24 + petSym * 0.09 - flow;
    float band = rn * 0.92 - zn * 0.52 + petSym * 0.14 - flow * 0.95 + float(bestI) * 0.27;
    // Pure geometric form: deep seams in folds, full brightness on outer curves; no lighting.
    float ao = clamp((map(pos + n * 0.09) / 0.09) * 0.55 + (map(pos + n * 0.24) / 0.24) * 0.45, 0.0, 1.0);
    float form = mix(0.22, 1.0, ao) * (0.68 + 0.32 * smoothstep(0.0, 1.05, rn));
    col = blGrad(hue, band, form, glow, uEnergy);
  } else {
    col += glow * 0.02 * rich(pal(uBarTime * 0.02 + 0.3), 1.4) * exp(-dot(p, p) * 2.2);
  }
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Petal Morph: one monumental, plump 3D pill/toroid sculpture in a dark studio
 * that continuously morphs across four complex rounded organic forms (bundled
 * pill bud, two-tier pill-petal flower, inflated toroid rosette, braided
 * torus-knot bloom). Symmetric self-luminous gradients sweep from black through
 * vivid colour to white without surface lighting. Params: morph, petals, twist,
 * glow.
 */
const PETAL_MORPH = `${COMMON}${BLOOM_3D_LIB}
float pmPillBud(vec3 q, float petals, float open, float twist) {
  float a = atan(q.y, q.x) + q.z * 0.35 * twist;
  float sec = TAU / petals;
  float ai = floor(a / sec + 0.5) * sec;
  vec2 dir = vec2(cos(ai), sin(ai));
  float splay = mix(0.28, 0.72, open);
  vec3 p0 = vec3(dir * 0.24, -0.58);
  vec3 p1 = vec3(dir * (0.48 + 0.48 * splay), 0.55 - 0.22 * splay);
  float pills = blCapsule(q, p0, p1, 0.21);

  float ai2 = floor((a + 0.5 * sec) / sec + 0.5) * sec - 0.5 * sec;
  vec2 dir2 = vec2(cos(ai2), sin(ai2));
  vec3 q0 = vec3(dir2 * 0.16, -0.35);
  vec3 q1 = vec3(dir2 * (0.28 + 0.30 * splay), 0.62 - 0.16 * splay);
  float inner = blCapsule(q, q0, q1, 0.17);

  float heart = length(q - vec3(0.0, 0.0, 0.08)) - 0.38;
  return blSmin(blSmin(pills, inner, 0.09), heart, 0.11);
}
float pmPillFlower(vec3 q, float petals, float open, float twist) {
  float r = length(q.xy);
  float a = atan(q.y, q.x) + 0.22 * twist * r;
  float sec = TAU / petals;
  float ai1 = floor(a / sec + 0.5) * sec;
  vec2 d1 = vec2(cos(ai1), sin(ai1));
  float outer = blCapsule(q, vec3(d1 * 0.34, 0.04), vec3(d1 * (1.06 + 0.22 * open), -0.18), 0.23);

  float ai2 = floor((a + 0.5 * sec) / sec + 0.5) * sec - 0.5 * sec;
  vec2 d2 = vec2(cos(ai2), sin(ai2));
  float inner = blCapsule(q, vec3(d2 * 0.24, 0.18), vec3(d2 * (0.72 + 0.14 * open), 0.36 - 0.12 * open), 0.18);

  float core = length(q) - 0.42;
  vec3 pearlPos = vec3(d1 * (0.64 + 0.10 * open), 0.44);
  float pearls = length(q - pearlPos) - 0.12;
  return blSmin(blSmin(blSmin(outer, inner, 0.09), core, 0.11), pearls, 0.06);
}
float pmToroidRosette(vec3 q, float petals, float open, float twist) {
  float r = length(q.xy);
  float a = atan(q.y, q.x) + 0.25 * twist;
  float R1 = 1.00 + 0.20 * open;
  float lobe1 = R1 * (0.84 + 0.20 * cos(a * petals));
  float z1 = 0.20 * sin(a * petals * 0.5);
  float t1 = length(vec2(r - lobe1, q.z - z1)) - 0.21;

  float R2 = 0.60 + 0.12 * open;
  float lobe2 = R2 * (0.86 + 0.18 * cos(a * petals + PI));
  float z2 = -0.22 * sin(a * petals * 0.5) + 0.26;
  float t2 = length(vec2(r - lobe2, q.z - z2)) - 0.18;

  float core = length(q) - 0.38;
  return blSmin(blSmin(t1, t2, 0.09), core, 0.11);
}
float pmBraidedBloom(vec3 q, float petals, float open, float twist) {
  float a = atan(q.y, q.x);
  float r = length(q.xy);
  float R = 0.98 + 0.20 * open;
  vec2 cp = rot(a * 1.5 + twist * 0.9) * vec2(r - R, q.z);
  cp.x = abs(cp.x) - (0.26 + 0.06 * open);
  float swell = 0.19 + 0.05 * cos(a * petals);
  float knot = length(cp) - swell;

  float sec = TAU / petals;
  float ai = floor(a / sec + 0.5) * sec;
  vec3 bpos = vec3(cos(ai) * (1.30 + 0.14 * open), sin(ai) * (1.30 + 0.14 * open), 0.24 * sin(ai * 2.0 + twist));
  float beads = length(q - bpos) - 0.15;
  float core = length(q) - (0.38 + 0.06 * open);
  return blSmin(blSmin(knot * 0.84, core, 0.10), beads, 0.08);
}

float pmEval(int idx, vec3 q, float petals, float open, float twist) {
  if (idx == 0) return pmPillBud(q, petals, open, twist);
  if (idx == 1) return pmPillFlower(q, petals, open, twist);
  if (idx == 2) return pmToroidRosette(q, petals, open, twist);
  return pmBraidedBloom(q, petals, open, twist);
}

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

float pmMap(vec3 p) {
  float bound = length(p) - 2.15;
  if (bound > 0.25) return bound;
  vec3 q = pmRot * p;
  if (pmF <= 0.001) return pmEval(pmI0, q, pmPetals, pmOpen, pmTwist);
  if (pmF >= 0.999) return pmEval(pmI1, q, pmPetals, pmOpen, pmTwist);
  return mix(pmEval(pmI0, q, pmPetals, pmOpen, pmTwist), pmEval(pmI1, q, pmPetals, pmOpen, pmTwist), pmF);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float morphAmt = uRateParams.x;
  pmPetals = 5.0 + floor(uParams[1] * 4.0);
  float dropBurst = exp(-max(uSinceDrop, 0.0) * 0.55) * step(0.0, uSinceDrop);
  pmTwist = mix(0.2, 1.25, uParams[2]) + 0.45 * uTension + 0.30 * dropBurst;
  float glow = mix(0.55, 1.55, uParams[3]);

  float loop = uBarTime * TAU / 8.0;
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
  for (int i = 0; i < 62; i++) {
    float d = pmMap(ro + rd * tt);
    if (d < 0.0025) { hit = 1.0; break; }
    tt += d * 0.76;
    if (tt > 6.8) break;
  }

  vec3 bg = mix(vec3(0.004, 0.005, 0.010), rich(pal(uBarTime * 0.025 + 0.55), 1.4) * 0.06, 0.45);
  bg *= 1.0 - 0.55 * smoothstep(0.0, 1.35, length(p));
  vec3 col = bg;

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    const vec2 E = vec2(0.0035, -0.0035);
    vec3 n = normalize(E.xyy * pmMap(pos + E.xyy) + E.yyx * pmMap(pos + E.yyx) + E.yxy * pmMap(pos + E.yxy) + E.xxx * pmMap(pos + E.xxx));

    vec3 q = pmRot * pos;
    // Symmetric local coordinates around the sculpture's heart & axis.
    float r = length(q.xy);
    float zAbs = abs(q.z);
    float a = atan(q.y, q.x);
    float petSym = 0.5 + 0.5 * cos(a * pmPetals);
    float flow = uSceneTime * 0.12 + uBeatTime * 0.10 + uFlow * 0.18 + uKickPulse * 0.09 + dropBurst * 0.55;

    float hue = r * 0.40 - zAbs * 0.24 + petSym * 0.10 - flow + uCam.z * 0.4;
    float band = r * 0.88 - zAbs * 0.50 + petSym * 0.15 - flow * 1.05;
    float ao = clamp((pmMap(pos + n * 0.09) / 0.09) * 0.55 + (pmMap(pos + n * 0.26) / 0.26) * 0.45, 0.0, 1.0);
    float form = mix(0.20, 1.0, ao) * (0.68 + 0.32 * smoothstep(0.0, 1.3, length(q)));
    col = blGrad(hue, band, form, glow, uEnergy);

    float waveR = max(uSinceDrop, 0.0) * 1.85;
    float shock = exp(-sq((r - waveR) * 5.5)) * dropBurst;
    col += mix(rich(pal(hue + 0.45), 3.0), vec3(1.3), 0.6) * shock * 0.75 * ao;
  } else {
    col += glow * (0.025 + 0.04 * dropBurst) * rich(pal(uBarTime * 0.03 + 0.2), 1.4) * exp(-dot(p, p) * 2.5);
  }

  vec2 spG = p * 6.5 + vec2(uSceneTime * 0.15, -uSceneTime * 0.22) + uCam.xy * 12.0;
  vec2 spH = hash22(floor(spG));
  vec2 spD = fract(spG) - 0.5 - (spH - 0.5) * 0.6;
  float spark = exp(-dot(spD, spD) * 180.0) * step(0.72, spH.x) * (0.4 + 0.6 * sin(uSceneTime * 2.5 + spH.y * 30.0));
  col += mix(pal(spH.y + 0.2), vec3(1.2), 0.55) * spark * (0.35 + 0.6 * uAir + 0.5 * dropBurst) * glow;
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Petal Garden: an infinite 3D drifting canopy of plump, rounded sculpted
 * flowers, pill-buds and inflated toroids via domain repetition. Every flower
 * carries a symmetric pure-gradient colour wrap around its own local centre
 * and axis (no lighting). Params: density, variety, drift, glow.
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

// Per-cell cache: reused across all march steps (and normal/AO taps) inside the same cell.
vec3 pgLastId;
vec3 pgH;
vec3 pgH2;
vec3 pgJit;
bool pgSkipCell;
float pgBloom;
float pgR;
float pgPetals;
float pgPillKind;
float pgA;
float pgExp;
float pgCupMul;
float pgTubeR;
mat3 pgRot;

void pgLoadCell(vec3 id) {
  pgLastId = id;
  vec3 h = pgHash3(id + pgCamSeed1);
  vec3 h2 = pgHash3(id + 29.1 + pgCamSeed2);
  pgH = h;
  pgH2 = h2;
  vec3 jit = (h - 0.5) * pgCell * 0.30;
  pgJit = jit;
  vec3 cellWorld = (id + 0.5) * pgCell + jit;
  pgSkipCell = length(cellWorld - pgCamPos) < pgCell * 0.84;
  if (pgSkipCell) return;
  float wave = 0.5 + 0.5 * sin(id.z * 0.85 - pgBeat * PI * 0.5 + id.x * 0.45 + h.x * 2.0);
  float bloom = clamp(0.28 + 0.58 * wave + 0.24 * uKickPulse, 0.0, 1.0);
  pgBloom = bloom;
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
  pgR = pgCell * mix(0.17, 0.25, h.z) * (0.86 + 0.20 * bloom);
  pgPetals = 4.0 + floor(mix(1.0, 4.0 * h2.z + 0.5, pgVariety));
  pgPillKind = smoothstep(0.45, 0.72, h2.x) * pgVariety;
  pgA = mix(0.14, 0.34, bloom);
  pgExp = mix(0.85, 0.45, bloom);
  pgCupMul = -mix(0.0, 0.22, h2.y * pgVariety) * pgR;
  pgTubeR = pgR * mix(0.33, 0.27, h2.y * pgVariety);
}

// Fast distance-only evaluation for march, normals and AO.
float pgDist(vec3 p) {
  vec3 id = floor(p / pgCell);
  vec3 lp = p - (id + 0.5) * pgCell;
  if (any(notEqual(id, pgLastId))) pgLoadCell(id);
  vec3 edge = pgCell * 0.5 - abs(lp);
  float cellBound = min(min(edge.x, edge.y), edge.z) + 0.08;
  if (pgSkipCell) return cellBound;
  vec3 q0 = lp - pgJit;
  float qLen = length(q0);
  float R = pgR;
  // Safe conservative bounding sphere outside max possible toroid/pill extent (1.41 * R).
  float spBound = qLen - R * 1.46;
  if (spBound > 0.06) return min(spBound, cellBound);

  vec3 q = pgRot * q0;
  float a = fastAtan(q.y, q.x);
  float r = length(q.xy);
  float rn = r / max(R, 1e-4);
  float lobe = R * (1.0 - pgA + pgA * pow(max(abs(cos(a * pgPetals * 0.5)), 1e-6), pgExp));
  float zCup = pgCupMul * clamp(rn * rn, 0.0, 1.4);
  float toroidFlower = length(vec2(r - lobe, q.z - zCup)) - pgTubeR;
  float core = qLen - R * 0.50;
  float dTor = blSmin(toroidFlower, core, 0.24 * R);

  float d = dTor;
  if (pgPillKind > 0.02) {
    float sec = TAU / pgPetals;
    float ai = floor(a / sec + 0.5) * sec;
    vec2 dd = vec2(cos(ai), sin(ai));
    float dPill = blSmin(blCapsule(q, vec3(dd * R * 0.22, 0.0), vec3(dd * R * (0.95 + 0.16 * pgBloom), -0.18 * R), R * 0.28), core, 0.20 * R);
    d = mix(dTor, dPill, pgPillKind);
  }
  return min(d, cellBound);
}

// Compute shading coordinates once on the hit point.
vec3 pgShadeInfo(vec3 p) {
  vec3 id = floor(p / pgCell);
  vec3 lp = p - (id + 0.5) * pgCell;
  if (any(notEqual(id, pgLastId))) pgLoadCell(id);
  vec3 q = pgRot * (lp - pgJit);
  float R = max(pgR, 1e-4);
  float rn = length(q.xy) / R;
  float zn = abs(q.z) / R;
  float a = fastAtan(q.y, q.x);
  float symBand = rn * 0.92 - zn * 0.50 + 0.10 * cos(a * pgPetals) + pgH.y;
  return vec3(pgH.x * 0.65 + id.z * 0.07, rn, symBand);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  pgCell = mix(3.1, 2.05, uParams[0]);
  pgVariety = uParams[1];
  float drift = mix(0.25, 1.25, uRateParams.z);
  float glow = mix(0.55, 1.55, uParams[3]);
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
  for (int i = 0; i < 56; i++) {
    float d = pgDist(ro + rd * tt);
    if (d < 0.004 * (1.0 + tt * 0.12)) {
      hit = 1.0;
      break;
    }
    tt += max(d * 0.78, 0.02);
    if (tt > 14.5) break;
  }

  vec3 fogCol = mix(vec3(0.004, 0.006, 0.012), rich(pal(uBarTime * 0.02 + 0.52), 1.4) * 0.07, 0.45);
  fogCol *= 1.0 - 0.45 * smoothstep(0.0, 1.4, length(p));
  vec3 col = fogCol;

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    vec3 info = pgShadeInfo(pos);
    const vec2 E = vec2(0.006, -0.006);
    vec3 n = normalize(
      E.xyy * pgDist(pos + E.xyy) +
      E.yyx * pgDist(pos + E.yyx) +
      E.yxy * pgDist(pos + E.yxy) +
      E.xxx * pgDist(pos + E.xxx));
    float flow = uSceneTime * 0.12 + uBeatTime * 0.09 + uFlow * 0.16;
    float hue = info.x + info.y * 0.44 - flow;
    float band = info.z - flow * 0.95;
    float ao = clamp(pgDist(pos + n * 0.14) / 0.14, 0.0, 1.0);
    float form = mix(0.24, 1.0, ao) * (0.68 + 0.32 * smoothstep(0.0, 1.1, info.y));
    vec3 surf = blGrad(hue, band, form, glow, uEnergy);
    col = mix(fogCol, surf, exp(-tt * 0.13));
  }

  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (4.5 + 3.5 * fl) + vec2(travel * (0.25 + 0.15 * fl), -travel * 0.18) + fl * 17.0;
    vec2 h = hash22(floor(g) + fl * 13.0);
    vec2 d = fract(g) - 0.5 - (h - 0.5) * 0.55;
    float bokeh = smoothstep(0.18, 0.05, length(d)) * step(0.66, h.x);
    col += mix(pal(h.y + uBarTime * 0.03), vec3(1.2), 0.45) * bokeh * 0.16 * glow * (0.5 + 0.7 * uAir + 0.4 * uBeat);
  }
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Vortex: a high-energy 3D spiraling tunnel of plump scalloped toroid
 * petal rings rushing past the camera. Pure self-luminous gradients wrap
 * symmetrically around every toroid cross-section (black troughs, vivid
 * colours, luminous white ridges; no lighting). Params: petals, spiral, warp,
 * glow.
 */
const BLOOM_VORTEX = `${COMMON}${BLOOM_3D_LIB}
vec2 bvPath(float z, float warp) {
  return warp * vec2(0.82 * sin(z * 0.14) + 0.34 * cos(z * 0.07 + 1.4), 0.52 * cos(z * 0.11 + 0.5));
}
float bvPetals;
float bvSpiral;
float bvWarp;
float bvOpen;

float bvMap(vec3 q) {
  vec2 c = q.xy - bvPath(q.z, bvWarp);
  float r = length(c);
  float segZ = 1.15;
  float zi = floor(q.z / segZ);
  float zf = (fract(q.z / segZ) - 0.5) * segZ;
  float a = fastAtan(c.y, c.x) + q.z * bvSpiral + mod(zi, 2.0) * (PI / bvPetals);

  float lobe = pow(max(abs(cos(a * bvPetals * 0.5)), 1e-6), mix(0.95, 0.55, bvOpen));
  float ringR = 1.52 + 0.30 * bvOpen - (0.28 + 0.14 * bvOpen) * lobe;
  float tubeR = 0.44 + 0.08 * lobe;
  float tor = length(vec2(r - ringR, zf)) - tubeR;
  float outerSleeve = (1.68 + 0.28 * bvOpen) - r;
  return blSmin(tor, outerSleeve, 0.18) * 0.80;
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  bvPetals = 5.0 + floor(uParams[0] * 4.0);
  bvSpiral = mix(-0.38, 0.38, uParams[1]) + 0.15 * uTension;
  bvWarp = mix(0.15, 1.0, uParams[2]);
  float glow = mix(0.6, 1.6, uParams[3]);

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
  for (int i = 0; i < 56; i++) {
    float d = bvMap(ro + rd * tt);
    if (d < 0.004 * (1.0 + tt * 0.08)) { hit = 1.0; break; }
    tt += max(d * 0.75, 0.02);
    if (tt > 26.0) break;
  }

  vec3 haze = vec3(0.004, 0.005, 0.012);
  vec3 col = haze;

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    const vec2 E = vec2(0.008, -0.008);
    vec3 n = normalize(E.xyy * bvMap(pos + E.xyy) + E.yyx * bvMap(pos + E.yyx) + E.yxy * bvMap(pos + E.yxy) + E.xxx * bvMap(pos + E.xxx));

    vec2 c = pos.xy - bvPath(pos.z, bvWarp);
    float segZ = 1.15;
    float zi = floor(pos.z / segZ);
    float zf = (fract(pos.z / segZ) - 0.5) * segZ;
    float a = fastAtan(c.y, c.x) + pos.z * bvSpiral + mod(zi, 2.0) * (PI / bvPetals);
    float petSym = 0.5 + 0.5 * cos(a * bvPetals);

    float rel = pos.z - camZ;
    float chase = exp(-0.34 * abs(rel - 18.0 * fract(uBeatTime)));
    float dropWave = exp(-0.26 * abs(rel - 22.0 * max(uSinceDrop, 0.0))) * dropBurst;
    float flow = uSceneTime * 0.10 + uBeatTime * 0.10 + uKickPulse * 0.08;

    // Symmetric cross-section gradient around each plump toroid ring (like Bloom Chain).
    float hue = zi * 0.09 + abs(zf) / segZ * 0.55 + petSym * 0.16 - flow;
    float band = (1.0 - abs(zf) / (0.5 * segZ)) * 0.90 + petSym * 0.25 - flow * 1.1;
    float ao = clamp(bvMap(pos + n * 0.22) / 0.22, 0.0, 1.0);
    float form = mix(0.18, 1.0, ao) * (0.55 + 0.45 * smoothstep(0.5 * segZ, 0.0, abs(zf)));
    vec3 surf = blGrad(hue, band, form, glow, uEnergy);
    surf += mix(rich(pal(hue + 0.35), 3.2), vec3(1.3), 0.55) * (0.40 * chase + 0.65 * dropWave) * ao;
    col = mix(haze, surf, exp(-tt * 0.095));
  }

  vec3 farP = vec3(bvPath(camZ + 18.0, bvWarp), camZ + 18.0) - ro;
  vec2 fp = vec2(dot(farP, rt), dot(farP, up)) / max(dot(farP, fwd), 0.2) * 0.78;
  float fr = length(p - fp);
  float star = 0.65 + 0.35 * cos(fastAtan(p.y - fp.y, p.x - fp.x) * bvPetals - uBeatTime);
  col += mix(rich(pal(uBarTime * 0.04 + 0.25), 2.5), vec3(1.3), 0.5) * star * (0.08 + 0.32 * uTension + 0.22 * uKickPulse + 0.55 * dropBurst) / (1.0 + 52.0 * fr * fr);
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Prism: plump rounded pill petals, interlocking braided toroids and
 * orbiting pearl spheres shaded with pure self-luminous symmetric RGB-dispersed
 * gradients (black troughs, vivid prismatic bands, luminous white crests; no
 * lighting or material specular). Params: prism, morph, plump, glow.
 */
const BLOOM_PRISM = `${COMMON}${BLOOM_3D_LIB}
float bpPlump;
float bpSpin;
float bpOpen;
mat3 bpRot;
int bpStage;
float bpF;

float bpPillBlossom(vec3 q) {
  float a = fastAtan(q.y, q.x);
  float n = 6.0;
  float sec = TAU / n;
  float ai = floor(a / sec + 0.5) * sec;
  vec2 dd = vec2(cos(ai), sin(ai));
  float rad = 0.24 + 0.10 * bpPlump;
  float pills = blCapsule(q, vec3(dd * 0.30, 0.0), vec3(dd * (0.98 + 0.18 * bpOpen), -0.14), rad);
  float heart = length(q) - (0.44 + 0.08 * bpPlump);
  return blSmin(pills, heart, 0.20);
}
float bpBraidedToroids(vec3 q) {
  float a = fastAtan(q.y, q.x);
  float r = length(q.xy);
  float rad = 0.20 + 0.08 * bpPlump;
  vec2 c1 = rot(a * 1.5) * vec2(r - (0.90 + 0.16 * bpOpen), q.z);
  float d1 = length(vec2(abs(c1.x) - 0.24, c1.y)) - rad;
  float d2 = length(vec2(r - 0.52, q.z)) - (rad * 0.92);
  float heart = length(q) - 0.38;
  return blSmin(blSmin(d1 * 0.85, d2, 0.16), heart, 0.18);
}
float bpPearlCrown(vec3 q) {
  float r = length(q.xy);
  float a = fastAtan(q.y, q.x);
  float n = 7.0;
  float rad = 0.22 + 0.08 * bpPlump;
  float ring = length(vec2(r - (0.78 + 0.16 * bpOpen) * (0.84 + 0.18 * cos(a * n)), q.z)) - rad;
  float sec = TAU / n;
  float ai = floor(a / sec + 0.5) * sec;
  float orbR = 1.24 + 0.16 * bpOpen;
  vec3 c = vec3(cos(ai) * orbR, sin(ai) * orbR, 0.20 * sin(ai * 2.0 + bpSpin));
  float orbs = length(q - c) - (0.17 + 0.05 * bpPlump + 0.04 * uKickPulse);
  float core = length(q) - 0.44;
  return blSmin(blSmin(ring, core, 0.20), orbs, 0.14);
}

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

float bpEval(int idx, vec3 q) {
  if (idx == 0) return bpPillBlossom(q);
  if (idx == 1) return bpBraidedToroids(q);
  return bpPearlCrown(q);
}

float bpMap(vec3 p) {
  float bound = length(p) - 2.25;
  if (bound > 0.25) return bound;
  vec3 q = bpRot * p;
  int i0 = bpStage;
  int i1 = i0 == 2 ? 0 : i0 + 1;
  if (bpF <= 0.001) return bpEval(i0, q);
  if (bpF >= 0.999) return bpEval(i1, q);
  return mix(bpEval(i0, q), bpEval(i1, q), bpF);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float prism = mix(0.06, 0.30, uParams[0]);
  float morphSpeed = uRateParams.y;
  bpPlump = uParams[2];
  float glow = mix(0.55, 1.55, uParams[3]);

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
  for (int i = 0; i < 60; i++) {
    float d = bpMap(ro + rd * tt);
    if (d < 0.0025) { hit = 1.0; break; }
    tt += d * 0.80;
    if (tt > 7.0) break;
  }

  float bgA = fastAtan(p.y, p.x) / TAU;
  vec3 bg = mix(vec3(0.003, 0.004, 0.009), rich(pal(bgA * 0.5 + uBarTime * 0.02 + 0.4), 1.4) * 0.06, 0.4);
  bg *= 1.0 - 0.55 * smoothstep(0.0, 1.35, length(p));
  vec3 col = bg;

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    const vec2 E = vec2(0.0035, -0.0035);
    vec3 n = normalize(E.xyy * bpMap(pos + E.xyy) + E.yyx * bpMap(pos + E.yyx) + E.yxy * bpMap(pos + E.yxy) + E.xxx * bpMap(pos + E.xxx));

    vec3 q = bpRot * pos;
    // Symmetric local coordinates + prismatic RGB band split; zero surface lighting.
    float r = length(q.xy);
    float zAbs = abs(q.z);
    float flow = uSceneTime * 0.12 + uBeatTime * 0.10 + uFlow * 0.18 + uKickPulse * 0.08;
    float ao = clamp((bpMap(pos + n * 0.10) / 0.10) * 0.55 + (bpMap(pos + n * 0.26) / 0.26) * 0.45, 0.0, 1.0);
    float form = mix(0.20, 1.0, ao) * (0.68 + 0.32 * smoothstep(0.0, 1.35, length(q)));

    float h0 = r * 0.44 - zAbs * 0.26 - flow + uCam.z * 0.3;
    float b0 = r * 0.92 - zAbs * 0.48 - flow * 1.05;
    vec3 cR = blGrad(h0 - prism, b0 - prism * 0.6, form, glow, uEnergy);
    vec3 cG = blGrad(h0, b0, form, glow, uEnergy);
    vec3 cB = blGrad(h0 + prism, b0 + prism * 0.6, form, glow, uEnergy);
    col = vec3(cR.r, cG.g, cB.b);
  }

  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    float ga = loop + fk * TAU * 0.25 + uCam.y * TAU;
    vec2 gc = vec2(cos(ga), sin(ga) * 0.78) * (0.34 + 0.08 * sin(loop * 2.0 + fk));
    vec2 gd = (p - gc) / (0.042 + 0.022 * uKickPulse);
    float glint = exp(-dot(gd, gd) * 0.9) / (1.0 + 36.0 * abs(gd.x * gd.y));
    float tw = 0.4 + 0.6 * sin(uSceneTime * (2.0 + fk) + fk * 4.0);
    col += mix(pal(fk * 0.25 + 0.2), vec3(1.35), 0.68) * glint * tw * (0.30 + 0.80 * uAir + 0.65 * uSnare) * glow;
  }
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom Chain: one chain of interlocking oval links draped left to right
 * across a dark studio. The links are pure palette colour: bands run across
 * each link's wire, flowing from the torus inside to its outside, and every
 * link carries the same balanced gradient all the way round its loop. Kicks
 * bounce the chain and pulse the links; tension pulls the sag out. Params:
 * links, sag, flow, glow.
 */
const BLOOM_CHAIN = `${COMMON}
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
  float R = 0.28 * pitch;
  float a = 0.58 * pitch;
  float tube = 0.12 * pitch;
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

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.2 + 0.4 * uFlow + uCam.z * 10.0;
  float links = uParams[0];
  float sagAmt = mix(0.15, 0.75, uParams[1]) * (1.0 - 0.55 * uTension);
  float flowAmt = mix(0.3, 1.0, uParams[2]);
  float glow = mix(0.6, 1.8, uParams[3]);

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
  if (tt < tEnd) {
    for (int i = 0; i < 80; i++) {
      float d = map(ro + rd * tt);
      if (d < 0.002) { hit = 1.0; break; }
      tt += d * 0.9;
      if (tt > tEnd) break;
    }
  }

  vec3 bg = mix(vec3(0.008, 0.01, 0.016), rich(pal(uBarTime * 0.02 + 0.6), 1.2) * 0.12, 0.5);
  bg *= 1.0 - 0.5 * smoothstep(0.0, 1.4, length(p));
  bg += rich(pal(uBarTime * 0.02 + 0.3), 1.2) * 0.05 * exp(-sq(p.y * 2.0));
  vec3 col = bg;
  col += glow * 0.02 * rich(pal(uBarTime * 0.02 + 0.3), 1.2) * exp(-dot(p, p) * 2.0);

  if (hit > 0.5) {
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
    vec3 q = pos - linkC[best];
    float u = dot(q, linkT[best]);
    float vv = dot(q, linkV[best]);
    float ww = dot(q, linkW[best]);
    float a = linkA;
    float R = linkR;
    float tube = linkTube;
    float dx = max(abs(u) - a, 0.0);
    float d2 = length(vec2(dx, vv)) - R;
    float tubeA = fastAtan(ww, d2);
    float flow = uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10;
    float hue = float(best) * 0.15 - d2 / tube * 0.35 + flow * flowAmt;
    vec3 base = rich(pal(hue), 2.0) * 0.85;
    float outer = smoothstep(-tube, tube, d2);
    float form = (0.65 + 0.35 * outer) * (0.80 + 0.20 * cos(tubeA));
    col = base * form * (0.9 + 0.3 * glow) * (0.9 + 0.2 * uEnergy);
    col *= mix(0.6, 1.0, exp(-max(pos.z + 0.3, 0.0) * 0.5));
    col *= 1.0 - 0.3 * smoothstep(0.4, 1.3, length(p));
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
    params: [param('Size', 0.55), param('Petals', 0.5), param('Glow', 0.6), param('Morph', 0.55)],
    source: BLOOM3D,
  },
  {
    id: 'petal-morph',
    name: 'Petal Morph',
    tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Morph', 0.55), param('Petals', 0.5), param('Twist', 0.45), param('Glow', 0.6)],
    source: PETAL_MORPH,
  },
  {
    id: 'petal-garden',
    name: 'Petal Garden',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Density', 0.5), param('Variety', 0.7), param('Drift', 0.5), param('Glow', 0.6)],
    source: PETAL_GARDEN,
  },
  {
    id: 'bloom-vortex',
    name: 'Bloom Vortex',
    tags: ['BUILDUP', 'DROP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Petals', 0.55), param('Spiral', 0.5), param('Warp', 0.5), param('Glow', 0.65)],
    source: BLOOM_VORTEX,
  },
  {
    id: 'bloom-prism',
    name: 'Bloom Prism',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Prism', 0.6), param('Morph', 0.5), param('Plump', 0.55), param('Glow', 0.6)],
    source: BLOOM_PRISM,
  },
  {
    id: 'bloom-chain',
    name: 'Bloom Chain',
    tags: ['AMBIENT', 'GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    params: [param('Links', 0.6), param('Sag', 0.5), param('Flow', 0.65), param('Glow', 0.6)],
    source: BLOOM_CHAIN,
  },
];
