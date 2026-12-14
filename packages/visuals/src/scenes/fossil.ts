/** Fossil Record scenes: things that went extinct, played loud. */

import type { SceneSpec } from '../engine/showState';
import { DINO_SCENES } from './dino';
import { COMMON, param } from './lib';

const SHAPES = `
float capsule(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float ellipseD(vec2 p, vec2 r) {
  return (length(p / r) - 1.0) * min(r.x, r.y);
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
`;

/**
 * Meteor Season: a prehistoric dusk. A herd of sauropods walks under a low
 * sun, legs stepping on the beat and heads nodding on the kick, past a smoking
 * volcano; meteors streak overhead, a shower of them with tension and after a
 * drop, when one lands on the horizon. Params: herd, meteors, lava.
 */
const METEOR_SEASON = `${COMMON}${SHAPES}
float sauropod(vec2 p, float stride, float bob) {
  float d = ellipseD(p, vec2(0.5, 0.25));
  vec2 n1 = vec2(0.6, 0.34 + 0.03 * bob);
  vec2 n2 = vec2(0.74, 0.64 + 0.06 * bob);
  vec2 n3 = vec2(0.88, 0.74 + 0.08 * bob);
  d = smin(d, capsule(p, vec2(0.3, 0.06), n1, 0.15, 0.085), 0.08);
  d = min(d, capsule(p, n1, n2, 0.085, 0.06));
  d = smin(d, capsule(p, n2, n3, 0.06, 0.05), 0.03);
  d = smin(d, ellipseD(p - n3 - vec2(0.06, -0.01), vec2(0.11, 0.055)), 0.03);
  vec2 t1 = vec2(-0.82, -0.02);
  vec2 t2 = vec2(-1.18, -0.08 + 0.05 * sin(stride * PI));
  d = smin(d, capsule(p, vec2(-0.4, 0.04), t1, 0.14, 0.05), 0.06);
  d = min(d, capsule(p, t1, t2, 0.05, 0.012));
  for (int i = 0; i < 4; i++) {
    float x = (i < 2 ? 0.28 : -0.26) + ((i == 0 || i == 2) ? 0.04 : -0.04);
    float ph = stride * PI + ((i == 0 || i == 3) ? 0.0 : PI);
    float swing = 0.11 * sin(ph);
    float lift = 0.06 * max(0.0, cos(ph));
    d = smin(d, capsule(p, vec2(x, -0.06), vec2(x + swing, -0.6 + lift), 0.09, 0.07), 0.05);
  }
  return d;
}
float palm(vec2 p, vec2 base, float lean, float sway) {
  if (abs(p.x - base.x) > 0.45 || p.y > base.y + 0.72) return 1.0;
  vec2 a = base;
  vec2 b = base + vec2(0.04 * lean, 0.24);
  vec2 c = base + vec2(0.11 * lean + sway, 0.46);
  float d = capsule(p, a, b, 0.02, 0.015);
  d = min(d, capsule(p, b, c, 0.015, 0.011));
  for (int k = 0; k < 9; k++) {
    float fk = float(k);
    float ang = -0.35 + fk * 0.48 + 0.12 * sin(fk * 3.1);
    ang += 0.55 * sign(ang - 0.5 * PI) * smoothstep(0.6, 0.0, abs(ang - 0.5 * PI)) + sway * 3.0;
    vec2 dir = vec2(cos(ang), sin(ang));
    float reach = 0.1 + 0.03 * sin(fk * 1.7);
    vec2 m = c + dir * reach;
    vec2 e = m + normalize(dir + vec2(0.0, -1.1)) * reach * 0.9;
    vec2 f = e + vec2(0.0, -0.05) + dir * 0.02;
    float leaf = min(capsule(p, c, m, 0.004, 0.009), min(capsule(p, m, e, 0.009, 0.005), capsule(p, e, f, 0.005, 0.0005)));
    vec2 rel = p - c;
    leaf -= 0.006 * smoothstep(0.02, 0.06, length(rel)) * max(0.0, sin(length(rel) * 260.0));
    d = min(d, leaf);
  }
  return d;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float asp = iResolution.x / iResolution.y;
  float aa = 1.5 / iResolution.y;
  float t = uSceneTime;
  float dropGlow = exp(-uSinceDrop / 6.0);

  vec3 horizon = mix(vec3(1.25, 0.55, 0.18), rich(uPalette[2], 0.8) * 1.2, 0.3);
  vec3 mid = mix(vec3(0.85, 0.2, 0.38), rich(uPalette[0], 0.8), 0.45);
  vec3 top = rich(uPalette[3], 0.6) * 0.16 + vec3(0.03, 0.015, 0.07);
  vec3 col = mix(horizon, mid, smoothstep(-0.2, 0.1, p.y));
  col = mix(col, top, smoothstep(0.08, 0.5, p.y));

  vec2 sg = p * 40.0;
  vec2 sh = hash22(floor(sg));
  float star = step(0.93, sh.x) * smoothstep(0.08, 0.0, length(fract(sg) - 0.5 - (sh - 0.5) * 0.6));
  col += vec3(1.0, 0.9, 0.8) * star * smoothstep(0.1, 0.4, p.y) * (0.6 + 0.4 * sin(t * 2.0 + sh.y * TAU));

  float cloud = fbm3(vec2(p.x * 1.6 + 0.02 * t + 0.03 * uFlow, p.y * 11.0));
  col += mix(vec3(1.2, 0.5, 0.6), rich(uPalette[0], 0.7), 0.3) * smoothstep(0.55, 0.8, cloud) * smoothstep(0.35, 0.0, abs(p.y - 0.12)) * 0.35;

  vec2 sun = vec2(0.32 - 0.5 * (uCam.x - 0.5), -0.07);
  float sd = length(p - sun);
  vec3 sunCol = vec3(1.7, 1.05, 0.5);
  col += sunCol * exp(-sd * 3.5) * 0.45;
  float band = step(0.5, fract((p.y - sun.y) * 28.0 + 0.5)) + step(sun.y + 0.04, p.y);
  col = mix(col, sunCol * (1.0 + 0.2 * uKickPulse), smoothstep(0.172, 0.168, sd) * min(band, 1.0));

  if (p.y > -0.25) {
    float count = 4.0 + 6.0 * uParams[1] + 10.0 * max(dropGlow, uTension);
    float camZSeed = floor(uCam.z * 50.0);
    for (int i = 0; i < 20; i++) {
      float fi = float(i);
      if (fi >= count) break;
      float h = hash11(fi * 7.31 + camZSeed);
      float cyc = 0.35 + 0.25 * hash11(fi * 3.7);
      float ph = t * cyc * 0.5 + 0.12 * uFlow + 0.3 * uRise + h * 13.0;
      float life = fract(ph);
      float k = floor(ph);
      vec2 dir = normalize(vec2(-1.0, -0.45 - 0.35 * hash11(k * 1.9 + fi)));
      vec2 start = vec2(-0.3 + (asp * 0.5 + 0.7) * hash11(k * 3.3 + fi * 1.7), 0.55 + 0.1 * hash11(k + fi));
      vec2 head = start + dir * life * 1.4;
      vec2 rel = p - head;
      if (abs(rel.x) > 0.28 || abs(rel.y) > 0.28) continue;
      float along = -dot(rel, dir);
      float across = abs(dot(rel, vec2(-dir.y, dir.x)));
      float len = 0.22;
      float trail = step(0.0, along) * smoothstep(len, 0.0, along) * exp(-across * across / (0.000015 + 0.00004 * max(along, 0.0) / len));
      float fade = smoothstep(0.0, 0.1, life) * smoothstep(1.0, 0.75, life) * step(-0.2, head.y);
      vec3 mc = mix(vec3(1.4, 0.9, 0.5), rich(uPalette[1], 0.7) * 1.5, 0.35);
      col += mc * (trail * 1.2 + exp(-length(rel) * 140.0) * 3.0) * fade;
    }
  }

  vec2 crater = vec2(-0.48 + 0.25 * (uCam.y - 0.5), 0.12);
  float vdx = p.x - crater.x;
  float vol = crater.y - 0.03 * smoothstep(0.05, 0.0, abs(vdx)) - 0.38 * pow(max(abs(vdx) - 0.045, 1e-6), 0.7) + 0.015 * gnoise(vec2(p.x * 11.0, 1.0));
  vec2 pq = p - crater;
  float rise = t * 0.06 + 0.03 * uFlow;
  float width = 0.04 + pq.y * 0.45;
  float smokeEnv = smoothstep(width, width * 0.3, abs(pq.x - pq.y * pq.y * 0.8)) * smoothstep(0.0, 0.04, pq.y) * smoothstep(0.6, 0.15, pq.y);
  float lava = mix(0.3, 1.6, uParams[2]);
  if (smokeEnv > 0.001) {
    float plume = fbm3(vec2(pq.x * 5.0 - pq.y * 1.5, pq.y * 3.0 - rise * 3.0));
    float smoke = smokeEnv * smoothstep(0.35, 0.7, plume);
    col = mix(col, vec3(0.1, 0.06, 0.08) + vec3(1.0, 0.3, 0.08) * lava * 0.3 * exp(-pq.y * 8.0), smoke * 0.9);
  }
  float inVol = smoothstep(vol + aa, vol - aa, p.y);
  float channel = smoothstep(0.62, 0.7, gnoise(vec2(vdx * 26.0, p.y * 3.0 - rise))) * smoothstep(crater.y - 0.25, crater.y, p.y);
  vec3 rock = vec3(0.07, 0.04, 0.07) + vec3(1.6, 0.45, 0.08) * lava * (channel * (0.7 + 0.4 * uKickPulse) + 0.6 * exp(-length(pq) * 30.0));
  col = mix(col, rock, inVol);
  col += vec3(1.5, 0.5, 0.1) * lava * 0.4 * exp(-length(pq - vec2(0.0, 0.02)) * 18.0) * (1.0 - inVol);

  vec2 impact = vec2(-0.1 + 0.6 * (uCam.z - 0.5), -0.16);
  float di = length((p - impact) * vec2(0.7, 1.4));
  float ring = min(uSinceDrop, 8.0) * 0.18;
  col += vec3(1.8, 0.9, 0.4) * dropGlow * (1.5 * exp(-di * 9.0) + 0.8 * exp(-abs(di - ring) * 40.0) * step(p.y, 0.2));

  float plain = -0.17 + 0.015 * gnoise(vec2(p.x * 3.0, 4.0));
  vec3 haze = mix(horizon, mid, 0.5);
  col = mix(col, mix(vec3(0.05, 0.03, 0.06), haze * 0.35, smoothstep(-0.32, plain, p.y)), smoothstep(plain + aa, plain - aa, p.y));

  float marsh = smoothstep(-0.27, -0.31, p.y);
  float ripple = sin(p.y * 160.0 + 3.0 * gnoise(vec2(p.x * 6.0, p.y * 30.0)) - 2.0 * t);
  col += sunCol * marsh * exp(-abs(p.x - sun.x) * 7.0) * smoothstep(0.3, 1.0, ripple) * smoothstep(-0.48, -0.3, p.y) * 0.7;
  col += horizon * marsh * 0.06 * smoothstep(-0.5, -0.3, p.y);

  float herd = mix(0.85, 1.3, uParams[0]);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float s = (0.06 + 0.035 * fi) * herd;
    float ground = -0.155 - 0.06 * fi;
    float wrap = asp + 3.0 * s;
    float x = mod(-0.5 * asp + fi * 0.71 * wrap + uCam.x + 0.012 * t + 0.02 * uFlow + 1.5 * s, wrap) - 0.5 * wrap;
    vec2 q = (p - vec2(x, ground + 0.6 * s)) / s;
    if (abs(q.x) > 1.5 || abs(q.y) > 1.1) continue;
    float stride = uBeatTime + fi * 0.37;
    float d = sauropod(q, stride, uKickPulse) * s;
    float depth = 1.0 - fi * 0.5;
    vec3 body = mix(vec3(0.03, 0.02, 0.04), haze * 0.3, depth * 0.6);
    body += sunCol * 0.9 * exp(d * 220.0) * smoothstep(-0.2, 0.6, q.y);
    col = mix(col, body, smoothstep(aa, -aa, d));
  }

  float fern = -0.43 + 0.03 * gnoise(vec2(p.x * 5.0, 2.0)) + 0.04 * pow(max(abs(sin(p.x * 34.0 + 2.0 * gnoise(vec2(p.x * 4.0, 7.0)))), 1e-6), 4.0);
  float sway = 0.012 * sin(uBarTime * PI);
  float pd = min(palm(p, vec2(-0.5 * asp + 0.12 + 0.1 * uCam.y, -0.5), 1.0, sway), palm(p, vec2(0.5 * asp - 0.1 - 0.08 * uCam.x, -0.5), -1.2, -sway));
  float fg = max(smoothstep(fern + aa, fern - aa, p.y), smoothstep(aa, -aa, pd));
  col = mix(col, vec3(0.015, 0.01, 0.02), fg);
  col *= 0.85 + 0.25 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Memphis: the eighties' loudest pattern. Squiggles, striped triangles,
 * zigzags, dot patches, rings and confetti bars with black outlines and hard
 * shadows scroll over a pastel ground; each pops on its own beat of the bar
 * and some turn a quarter each bar. Params: density, pop, spin.
 */
const MEMPHIS = `${COMMON}${SHAPES}
float sdTri(vec2 p, float r) {
  const float k = 1.7320508;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}
float shapeD(vec2 l, int kind, float r) {
  if (kind == 0) return length(l) - r * 0.75;
  if (kind == 1) return sdTri(l, r * 0.8);
  if (kind == 2) {
    float w = 3.0 * PI / r;
    float y = 0.25 * r * sin(l.x * w);
    float slope = 0.25 * r * w * cos(l.x * w);
    return max(abs(l.y - y) / sqrt(1.0 + slope * slope) - 0.09 * r, abs(l.x) - r);
  }
  if (kind == 3) {
    float y = 0.3 * r * (abs(fract(l.x / (0.5 * r)) - 0.5) * 4.0 - 1.0);
    return max(abs(l.y - y) / 2.6 - 0.08 * r, abs(l.x) - r);
  }
  if (kind == 4) return sdBox(l, vec2(r * 0.7), r * 0.05);
  if (kind == 5) return sdBox(l, vec2(r * 0.9, r * 0.17), r * 0.17);
  return abs(length(l) - r * 0.6) - r * 0.13;
}
vec3 vivid(int i) {
  vec3 c = rich(uPalette[i & 3], 0.9);
  return c / max(max(c.r, max(c.g, c.b)), 0.2);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime;
  vec3 paper = mix(vec3(1.0, 0.95, 0.86), vivid(1), 0.1) * 0.95;
  vec3 ink = vec3(0.02, 0.015, 0.03);
  vec3 col = paper;

  vec2 dg = p * 22.0 + vec2(0.3 * t + 0.4 * uFlow, 0.0);
  col = mix(col, ink, 0.3 * smoothstep(0.13, 0.09, length(fract(dg) - 0.5)));
  float blob = fbm3(p * 1.3 + vec2(0.04 * t, -0.03 * t) + uCam.xy * 9.0);
  float be = fwidth(blob);
  col = mix(col, vivid(2) * 0.95, smoothstep(0.6 - be, 0.6 + be, blob));
  float hatch = smoothstep(0.62 - be, 0.62 + be, 1.0 - blob) * smoothstep(0.16, 0.1, 0.5 - abs(fract((p.x - p.y) * 30.0) - 0.5));
  col = mix(col, ink, hatch * 0.7);

  float density = mix(2.6, 5.5, uParams[0]);
  vec2 scroll = vec2(0.05 * t + 0.09 * uFlow, -0.02 * t - 0.03 * uFlow);
  vec2 q = (p + scroll) * density;
  vec2 cell = floor(q);
  float px = 1.6 * density / iResolution.y;
  float beat = floor(uBeatTime);
  float pop = exp(-6.0 * fract(uBeatTime)) * mix(0.0, 0.55, uParams[1]) * (0.6 + 0.6 * uEnergy);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 id = cell + vec2(float(i), float(j));
      vec2 h = hash22(id + floor(uCam.xy * 97.0));
      vec2 h2 = hash22(id * 1.37 + 5.1);
      if (hash21(id + 0.5) > 0.82) continue;
      vec2 c = id + 0.5 + (h - 0.5) * 0.45;
      int kind = int(h2.x * 7.0);
      float mine = step(abs(mod(beat, 4.0) - floor(h2.y * 4.0)), 0.5);
      float r = (0.26 + 0.16 * h.x) * (1.0 + pop * mine);
      float b = uBarTime + h2.x;
      float spin = step(h.y, uParams[2]) * (h.x > 0.5 ? 1.0 : -1.0) * 0.5 * PI * (floor(b) + smoothstep(0.0, 0.25, fract(b)));
      mat2 m = rot(h.y * TAU + spin);
      vec2 l = m * (q - c);
      float d = shapeD(l, kind, r);
      float ds = shapeD(m * (q - c - vec2(0.07, -0.07)), kind, r);
      vec3 fill = vivid(int(h.x * 4.0 + h2.y * 2.0));
      if (kind == 1) fill = mix(fill, ink, step(0.5, fract((l.x + l.y) * 6.0 / r)));
      if (kind == 4) {
        float g = r * 0.28;
        float dots = length(fract(l / g) - 0.5) * g - r * 0.075;
        col = mix(col, ink, smoothstep(px, -px, max(dots, d)));
        continue;
      }
      col = mix(col, ink, smoothstep(px, -px, ds));
      col = mix(col, fill, smoothstep(px, -px, d));
      col = mix(col, ink, smoothstep(px, -px, abs(d) - 0.035 * r));
    }
  }
  col *= 0.9 + 0.2 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Homepage 1.0: a personal web page from the last century. Twinkling tiled
 * star wallpaper, scrolling rainbow dividers, two spinning globes, an LED hit
 * counter that counts beats, an under-construction band whose stripes crawl a
 * half stripe per beat with beacons blinking in turn, and a fire along the
 * bottom. Params: stars, flames, counter.
 */
const HOMEPAGE = `${COMMON}${SHAPES}
const int SEGMENTS[10] = int[10](0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F);
vec3 hue(float h) {
  return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
// x: distance to a lit segment, y: to an unlit one (digit box -0.3..0.3 x -0.5..0.5).
vec2 sevenSeg(vec2 p, int digit) {
  p.x += p.y * 0.12;
  int mask = SEGMENTS[digit];
  vec2 d = vec2(1e3);
  for (int s = 0; s < 7; s++) {
    vec2 a, b;
    if (s == 0) { a = vec2(-0.2, 0.45); b = vec2(0.2, 0.45); }
    else if (s == 1) { a = vec2(0.26, 0.39); b = vec2(0.26, 0.06); }
    else if (s == 2) { a = vec2(0.26, -0.06); b = vec2(0.26, -0.39); }
    else if (s == 3) { a = vec2(-0.2, -0.45); b = vec2(0.2, -0.45); }
    else if (s == 4) { a = vec2(-0.26, -0.06); b = vec2(-0.26, -0.39); }
    else if (s == 5) { a = vec2(-0.26, 0.39); b = vec2(-0.26, 0.06); }
    else { a = vec2(-0.2, 0.0); b = vec2(0.2, 0.0); }
    float dd = capsule(p, a, b, 0.055, 0.055);
    if (((mask >> s) & 1) == 1) d.x = min(d.x, dd);
    else d.y = min(d.y, dd);
  }
  return d;
}
vec3 globe(vec2 p, vec2 c, float r, float turn, float aa) {
  vec2 v = (p - c) / r;
  float l2 = dot(v, v);
  vec3 col = vec3(0.0);
  if (l2 < 1.0) {
    float z = sqrt(1.0 - l2);
    float lon = fastAtan(v.x, z) + turn;
    float lat = asin(clamp(v.y, -1.0, 1.0));
    float grid = max(
      smoothstep(0.1, 0.02, abs(fract(lon / (PI / 6.0)) - 0.5) * 2.0 * (PI / 6.0) * z * 6.0),
      smoothstep(0.1, 0.02, abs(fract(lat / (PI / 6.0) + 0.5) - 0.5) * 2.0 * (PI / 6.0) * 6.0));
    float land = smoothstep(0.52, 0.56, gnoise(vec2(lon * 1.6, lat * 2.2) + 3.0));
    col = mix(vec3(0.05, 0.25, 0.9), vec3(0.15, 0.8, 0.25), land) * (0.35 + 0.75 * z);
    col += vec3(0.6, 1.0, 1.0) * grid * 0.9;
    col += vec3(1.5) * pow(max(dot(normalize(vec3(v, z)), normalize(vec3(-0.5, 0.6, 0.6))), 1e-6), 30.0);
  }
  float edge = abs(sqrt(l2) - 1.0) * r;
  return col + vec3(0.4, 0.8, 1.2) * smoothstep(2.0 * aa, 0.0, edge);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float asp = iResolution.x / iResolution.y;
  float aa = 1.5 / iResolution.y;
  float t = uSceneTime;
  vec3 col = vec3(0.015, 0.015, 0.06) + rich(uPalette[3], 0.6) * 0.03;

  vec2 g = p * 13.0 + vec2(0.0, 0.08 * t);
  vec2 cell = floor(g);
  vec2 h = hash22(cell + floor(uCam.xy * 31.0));
  vec2 d = fract(g) - 0.5 - (h - 0.5) * 0.5;
  float on = step(1.0 - mix(0.2, 0.75, uParams[0]), h.x);
  float tw = 0.45 + 0.55 * sin(t * (1.5 + 2.0 * h.y) + h.x * TAU);
  float flare = step(abs(mod(floor(uBeatTime), 4.0) - floor(h.y * 4.0)), 0.5) * exp(-5.0 * fract(uBeatTime));
  float rays = exp(-abs(d.x) * 90.0) * exp(-abs(d.y) * 9.0) + exp(-abs(d.y) * 90.0) * exp(-abs(d.x) * 9.0);
  float sparkle = (exp(-length(d) * 35.0) + 0.6 * rays) * on * (tw + 1.5 * flare);
  col += mix(vec3(1.0, 0.95, 0.7), pal(h.y), 0.4) * sparkle;

  for (int k = 0; k < 2; k++) {
    float y0 = k == 0 ? 0.34 : -0.03;
    float bar = smoothstep(aa, -aa, abs(p.y - y0) - 0.011) * smoothstep(aa, -aa, abs(p.x) - 0.42 * asp);
    vec3 rb = hue(p.x * 0.7 - 0.15 * t - 0.25 * uFlow + float(k) * 0.5) * 1.3;
    rb *= 1.0 + 0.5 * smoothstep(0.0, 0.011, p.y - y0);
    col = mix(col, rb, bar);
  }

  vec2 cc = vec2(0.0, 0.17);
  float size = mix(0.075, 0.11, uParams[2]);
  vec2 half_ = vec2(3.0 * size * 0.72 + 0.02, size * 0.5 + 0.022);
  vec2 lp = p - cc;
  float outer = sdBox(lp, half_, 0.0);
  float inner = sdBox(lp, half_ - 0.012, 0.0);
  if (outer < 0.0) {
    if (inner < 0.0) {
      col = vec3(0.01);
      float n = 1000.0 + floor(uCam.x * 8000.0) + floor(uBeatTime);
      float slot = floor((lp.x + 3.0 * size * 0.72) / (size * 0.72));
      if (slot >= 0.0 && slot < 6.0) {
        float place = 5.0 - slot;
        float digit = mod(floor(n / pow(10.0, place) + 0.001), 10.0);
        vec2 dp = vec2(lp.x + 3.0 * size * 0.72 - (slot + 0.5) * size * 0.72, lp.y) / size;
        vec2 sdd = sevenSeg(dp, int(digit));
        float changed = place < 0.5 ? 1.0 : step(mod(floor(uBeatTime), pow(10.0, place)), 0.5);
        float glow = 1.0 + 1.2 * changed * exp(-6.0 * fract(uBeatTime));
        vec3 led = vec3(1.7, 0.12, 0.08);
        col += led * 0.07 * smoothstep(0.02, -0.02, sdd.y);
        col += led * glow * (smoothstep(0.02, -0.02, sdd.x) + 0.25 * exp(-max(sdd.x, 0.0) * 25.0));
      }
    } else {
      float hx = half_.x - abs(lp.x), hy = half_.y - abs(lp.y);
      bool light = hy < hx ? lp.y > 0.0 : lp.x < 0.0;
      col = vec3(light ? 0.8 : 0.22);
    }
  }
  float turn = uBarTime * PI;
  col += globe(p, vec2(-0.3 * asp, 0.17), 0.075, turn, aa);
  col += globe(p, vec2(0.3 * asp, 0.17), 0.075, -turn, aa);

  float yc = -0.17;
  float bandMask = smoothstep(aa, -aa, abs(p.y - yc) - 0.045);
  float stripe = step(0.5, fract((p.x + p.y) * 7.0 - 0.5 * uBeatTime));
  vec3 hazard = mix(vec3(1.25, 0.95, 0.05), vec3(0.02), stripe);
  hazard = mix(hazard, vec3(0.02), smoothstep(-aa, aa, abs(p.y - yc) - 0.036));
  col = mix(col, hazard, bandMask);
  for (int k = 0; k < 2; k++) {
    float side = k == 0 ? -1.0 : 1.0;
    vec2 bc = vec2(side * (0.42 * asp - 0.03), yc + 0.075);
    float lit = step(abs(mod(floor(uBeatTime), 2.0) - float(k)), 0.5) * exp(-4.0 * fract(uBeatTime));
    float dome = length((p - bc) * vec2(1.0, 1.2)) - 0.03;
    col = mix(col, vec3(0.5, 0.2, 0.02) + vec3(2.2, 1.0, 0.1) * lit, smoothstep(aa, -aa, max(dome, bc.y - 0.012 - p.y)));
    col += vec3(1.6, 0.7, 0.05) * lit * exp(-length(p - bc) * 25.0) * 0.8;
  }

  float fy = p.y + 0.5;
  float hmax = mix(0.1, 0.26, uParams[1]) * (0.75 + 0.45 * uEnergy);
  float rise = 1.2 * t + 1.6 * uFlow;
  float n1 = fbm3(vec2(p.x * 7.0, fy * 5.0 - rise));
  float heat = clamp((hmax - fy) / hmax + (n1 - 0.5) * 1.1 + 0.15 * sin(p.x * 23.0 + n1 * 4.0), 0.0, 1.0);
  vec3 fire = vec3(1.6, 0.25, 0.04) * smoothstep(0.1, 0.5, heat) + vec3(0.6, 0.75, 0.15) * smoothstep(0.45, 0.85, heat) + vec3(0.5, 0.5, 0.4) * smoothstep(0.8, 1.0, heat);
  col = mix(col, fire, smoothstep(0.08, 0.3, heat));
  col *= 0.9 + 0.2 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

export const FOSSIL_SCENES: SceneSpec[] = [
  {
    id: 'meteor-season',
    name: 'Meteor Season',
    tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Herd', 0.5), param('Meteors', 0.4), param('Lava', 0.6)],
    source: METEOR_SEASON,
  },
  {
    id: 'memphis',
    name: 'Memphis',
    tags: ['GROOVE', 'DROP', 'PEAK'],
    styles: ['fossil-record'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Density', 0.4), param('Pop', 0.6), param('Spin', 0.5)],
    source: MEMPHIS,
  },
  {
    id: 'homepage',
    name: 'Homepage 1.0',
    tags: ['AMBIENT', 'GROOVE', 'COOLDOWN', 'BUILDUP'],
    styles: ['fossil-record'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Stars', 0.5), param('Flames', 0.5), param('Counter', 0.4)],
    source: HOMEPAGE,
  },
  ...DINO_SCENES,
];
