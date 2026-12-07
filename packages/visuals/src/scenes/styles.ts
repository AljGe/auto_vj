import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * Mercury: raymarched liquid-metal blobs (at most 56 steps) mirroring a chrome
 * horizon. Kicks swell them; tension pulls them into one mass. Params: spread,
 * merge, ripple.
 */
const MERCURY = `${COMMON}
vec3 blobCentre[5];
float blobRadius[5];
float blobBlend;
float blobRipple;
float blobTime;
float mercuryMap(vec3 q) {
  float d = 1e3;
  for (int i = 0; i < 5; i++) {
    float s = length(q - blobCentre[i]) - blobRadius[i];
    float h = clamp(0.5 + 0.5 * (d - s) / blobBlend, 0.0, 1.0);
    d = mix(d, s, h) - blobBlend * h * (1.0 - h);
  }
  return d - blobRipple * sin(5.0 * q.x + 2.0 * blobTime) * sin(5.0 * q.y - 1.5 * blobTime) * sin(5.0 * q.z + blobTime);
}
vec3 chromeSky(vec3 r, float t) {
  vec3 sky = mix(mix(uPalette[3], vec3(1.0), 0.5) * 1.7, rich(uPalette[1], 0.7) * 0.5, pow(max(r.y, 0.0), 0.45));
  vec3 ground = mix(uPalette[0] * 0.04, rich(uPalette[2], 0.7) * 0.8, pow(max(-r.y, 0.0), 0.7));
  vec3 col = mix(ground, sky, smoothstep(-0.03, 0.03, r.y));
  float strip = smoothstep(0.8, 1.0, sin(r.x * 5.0 + r.z * 3.0 - t));
  return col + uPalette[3] * strip * 0.9 * smoothstep(0.1, 0.5, abs(r.y));
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.35 + 0.6 * uFlow + 1.2 * uRise + uCam.x * 30.0;
  float spread = mix(0.5, 1.25, uParams[0]) * mix(1.0, 0.3, uTension * uTension);
  blobBlend = mix(0.15, 0.7, uParams[1]) + 0.3 * uTension;
  blobRipple = mix(0.0, 0.05, uParams[2]) * (0.4 + 0.8 * uEnergy);
  blobTime = t;
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    blobCentre[i] = spread * vec3(
      sin(t * (0.7 + 0.13 * fi) + fi * 2.1),
      0.6 * sin(t * (0.9 - 0.11 * fi) + fi * 1.3),
      0.7 * cos(t * (0.6 + 0.17 * fi) + fi * 4.2));
    blobRadius[i] = 0.5 + 0.14 * sin(fi * 3.7) + 0.07 * uKickPulse + 0.12 * uTension;
  }
  float orbit = 0.4 * sin(uBarTime * TAU / 8.0 + uCam.y * TAU);
  vec3 ro = vec3(0.0, 0.0, -3.0);
  vec3 rd = normalize(vec3(p, 1.1));
  ro.xz *= rot(orbit);
  rd.xz *= rot(orbit);

  vec3 col = chromeSky(rd, t * 0.5) * 0.16 * smoothstep(0.0, 0.25, abs(rd.y) + 0.08) + rich(uPalette[1], 0.6) * 0.2 * exp(-length(p) * 2.2);
  float tt = 0.6;
  float hit = 0.0;
  for (int i = 0; i < 56; i++) {
    float d = mercuryMap(ro + rd * tt);
    if (d < 0.004) {
      hit = 1.0;
      break;
    }
    tt += d * 0.85;
    if (tt > 6.5) break;
  }
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    const vec2 E = vec2(0.004, -0.004);
    vec3 n = normalize(E.xyy * mercuryMap(q + E.xyy) + E.yyx * mercuryMap(q + E.yyx) + E.yxy * mercuryMap(q + E.yxy) + E.xxx * mercuryMap(q + E.xxx));
    vec3 refl = reflect(rd, n);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    col = chromeSky(refl, t * 0.5) * (0.8 + 1.0 * fres);
    col *= mix(vec3(1.0), 0.5 + 1.0 * pal(0.3 * n.y + 0.2 * n.x + 0.05 * t), 0.3);
    float la = uBarTime * TAU / 4.0;
    vec3 light = normalize(vec3(cos(la), 0.8, -0.6 + 0.4 * sin(la)));
    col += uPalette[3] * pow(max(dot(refl, light), 0.0), 60.0) * (1.5 + 2.0 * uBeat + 1.5 * uTension);
    col *= 0.85 + 0.4 * uEnergy;
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Hyperbloom: soft glowing flowers over a grainy aura gradient, written far
 * into HDR so the bloom pass floods the frame. Each flower flares once every
 * four beats; sparkles twinkle on top. Params: size, glow, sparkle.
 */
const HYPERBLOOM = `${COMMON}
float petals(vec2 d, float n, float open, float spin) {
  float a = atan(d.y, d.x) + spin;
  float shape = 0.42 + 0.58 * pow(abs(cos(a * n * 0.5)), mix(1.8, 0.55, open));
  return length(d) / shape;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.05 + 0.08 * uFlow;
  vec2 q = p * 0.9 + uCam.xy * 13.0;
  float n1 = fbm3(q + vec2(t, -0.6 * t));
  float n2 = fbm3(q * 1.3 + vec2(7.0 - t, 0.4 * t));
  vec3 col = mix(rich(uPalette[0], 0.7) * 0.2, rich(uPalette[1], 0.8) * 0.55, smoothstep(0.3, 0.7, n1));
  col = mix(col, rich(uPalette[2], 0.8) * 0.65, smoothstep(0.45, 0.8, n2) * 0.7);
  col = col * 1.5 + rich(uPalette[3], 0.5) * 0.35 * exp(-dot(p, p) * 1.5);

  float size = mix(0.8, 1.9, uParams[0]);
  float glow = mix(0.6, 2.0, uParams[1]);
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    vec2 h = hash22(vec2(fi * 3.1, floor(uCam.z * 91.0)));
    vec2 c = (h - 0.5) * vec2(1.5, 0.85) + 0.09 * vec2(sin(t * 3.0 + fi * 2.0), cos(t * 2.3 + fi));
    float flare = exp(-4.0 * fract((uBeatTime + fi) * 0.25)) * (0.25 + 0.75 * uEnergy);
    float radius = (0.09 + 0.14 * h.y) * size * (1.0 + 0.3 * flare + 0.08 * uKickPulse);
    float n = 5.0 + floor(h.x * 4.0);
    float spin = t * 4.0 * (h.x - 0.5) + fi;
    vec2 d = p - c;
    float open = 0.4 + 0.6 * flare + 0.3 * uTension;
    float f = petals(d, n, open, spin) / radius;
    float g = petals(d, n, open, spin + PI / n) / (radius * 0.58);
    float body = exp(-f * f * 1.3);
    float rim = exp(-(f - 0.86) * (f - 0.86) * 30.0);
    float inner = exp(-(g - 0.86) * (g - 0.86) * 24.0) + 0.6 * exp(-g * g * 1.5);
    float core = exp(-dot(d, d) / (radius * radius * 0.035));
    vec3 tone = rich(pal(fi * 0.19 + 0.3), 0.75);
    vec3 tone2 = rich(pal(fi * 0.19 + 0.55), 0.75);
    col += glow * (tone * (0.45 * body + 0.9 * rim) + tone2 * 0.6 * inner) * (0.55 + 0.9 * flare);
    col += glow * mix(tone, vec3(1.0), 0.45) * core * (0.7 + 1.2 * flare);
  }

  float sparkle = uParams[2];
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (5.0 + 4.0 * fl) + vec2(t * 2.0, t * (3.0 + fl)) + fl * 13.0;
    vec2 h = hash22(floor(g) + fl * 23.0);
    vec2 d = fract(g) - 0.5 - (h - 0.5) * 0.6;
    float twinkle = pow(0.5 + 0.5 * sin(uSceneTime * (1.5 + 2.5 * h.y) + h.x * 40.0), 4.0);
    float star = exp(-dot(d, d) * 40.0) / (1.0 + 2500.0 * abs(d.x * d.y)) + exp(-dot(d, d) * 900.0);
    col += mix(rich(uPalette[3], 0.4), vec3(1.0), 0.6) * star * twinkle * step(0.55, h.x) * sparkle * (1.5 + 2.0 * uAir + 1.5 * uBeat);
  }

  col *= 0.85 + 0.25 * uEnergy;
  col += (hash21(fragCoord + fract(uSceneTime) * 97.0) - 0.5) * 0.06;
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Acid wave: hard-edged contour bands of a liquified field with an RGB split,
 * halftone in the dark bands and a lens bulge on the kick; the bands step on
 * the beat. Params: warp, bands, split.
 */
const ACID = `${COMMON}
float acidField(vec2 p, float t, float warp) {
  for (int i = 0; i < 3; i++) {
    float fi = float(i) + 1.0;
    p += warp / fi * vec2(sin(p.y * 1.7 * fi + t + fi), cos(p.x * 1.9 * fi - t * 0.7 + 2.0 * fi));
    p *= rot(0.6);
  }
  return length(p) * 0.6 + 0.4 * sin(p.x * 1.3) * sin(p.y * 1.1);
}
float acidEdge(float v) {
  float s = sin(PI * v);
  float w = fwidth(v) * PI * 0.75 + 1e-4;
  return smoothstep(-w, w, s);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float r = length(p);
  p *= 1.0 - 0.22 * uKickPulse * exp(-r * r * 3.0);
  p *= rot(0.5 * sin(uBarTime * TAU / 4.0 + uCam.x * TAU) * exp(-r * 1.6));
  float t = uSceneTime * 0.25 + 0.5 * uFlow + uCam.y * 20.0;
  float warp = mix(0.3, 1.3, uParams[0]) * (0.8 + 0.5 * uMid);
  float count = mix(2.0, 7.0, uParams[1]);
  float scroll = 0.5 * (floor(uBeatTime) + smoothstep(0.0, 0.3, fract(uBeatTime)));
  float split = mix(0.0, 0.05, uParams[2]) * (0.3 + 1.2 * uKickPulse + 0.6 * uSnare);
  vec2 dir = normalize(p + 1e-4) * split;
  vec2 q = p * 2.2;
  float vg = acidField(q, t, warp) * count - scroll;
  float vr = acidField(q + dir * 2.2, t, warp) * count - scroll;
  float vb = acidField(q - dir * 2.2, t, warp) * count - scroll;
  float sg = acidEdge(vg);
  float sr = acidEdge(vr);
  float sb = acidEdge(vb);

  float id = floor(vg * 0.5 + 0.25);
  vec3 tone = rich(pal(id * 0.21 + 0.1), 0.85);
  vec3 col = tone * sg * (0.8 + 0.5 * uBeat);
  col += vec3(max(sr - sg, 0.0), 0.0, max(sb - sg, 0.0)) * uPalette[3] * 1.4;

  vec2 hg = p * rot(PI * 0.25) * mix(28.0, 44.0, uParams[1]);
  float dotR = 0.42 * (0.5 + 0.5 * sin(PI * vg + PI));
  float hd = length(fract(hg) - 0.5);
  float halftone = smoothstep(dotR, dotR - fwidth(hd) * 1.5, hd);
  col += rich(pal(id * 0.21 + 0.6), 0.85) * halftone * (1.0 - sg) * 0.55;

  float fire = step(0.8, hash11(id + floor(uBeatTime) * 7.0));
  col += uPalette[3] * sg * fire * (0.1 + 0.9 * uKickPulse);
  col *= 0.75 + 0.35 * uEnergy;
  col *= 1.0 - 0.35 * r * r;
  outColor = vec4(col, 1.0);
}`;

/**
 * Y2K: a see-through wireframe globe with a glass rim and lit cells, ticked
 * HUD rings that step on the beat, a tilted orbit and four-point flares.
 * Tension spins the globe up. Params: grid, hud, flare.
 */
const Y2K = `${COMMON}
float flare4(vec2 d, float size) {
  d /= size;
  return exp(-dot(d, d) * 0.6) / (1.0 + 40.0 * abs(d.x * d.y)) + 0.6 * exp(-dot(d, d) * 9.0);
}
vec3 globeFace(vec3 q, float lines, float spin) {
  q.xy *= rot(0.4);
  q.xz *= rot(spin);
  float lon = atan(q.z, q.x) / TAU * lines * 2.0;
  float lat = asin(clamp(q.y, -1.0, 1.0)) / PI * lines;
  float wl = min(fwidth(lon), 0.5) * 1.2 + 0.03;
  float wa = min(fwidth(lat), 0.5) * 1.2 + 0.03;
  float grid = max(smoothstep(wl, wl * 0.4, abs(fract(lon) - 0.5)), smoothstep(wa, wa * 0.4, abs(fract(lat) - 0.5)));
  vec2 cell = floor(vec2(lon + 0.5, lat + 0.5));
  float lit = step(0.86, hash21(cell + floor(uBeatTime) * 3.7));
  return vec3(grid, lit, cell.y);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p *= rot(0.06 * sin(uBarTime * TAU / 8.0 + uCam.x * TAU));
  float r = length(p);
  float a = atan(p.y, p.x) / TAU;
  float t = uSceneTime * 0.2 + 1.2 * uRise + 0.2 * uFlow + uCam.y * 10.0;
  float tick = floor(uBeatTime) + smoothstep(0.0, 0.25, fract(uBeatTime));
  vec3 steel = rich(uPalette[1], 0.7);
  vec3 ice = mix(uPalette[3], vec3(1.0), 0.5);

  vec3 col = mix(uPalette[0] * 0.05, steel * 0.35, smoothstep(0.6, -0.5, p.y));
  float swoosh = p.y - 0.12 * sin(p.x * 2.0 + t) + 0.1;
  col += rich(uPalette[2], 0.7) * 0.3 * exp(-swoosh * swoosh * 30.0);
  vec2 dm = fract(p * 26.0) - 0.5;
  col += steel * 0.12 * smoothstep(0.16, 0.1, length(dm)) * smoothstep(0.2, 0.7, r);

  float lines = floor(mix(6.0, 16.0, uParams[0]) + 0.5);
  vec3 ro = vec3(0.0, 0.0, -3.0);
  vec3 rd = normalize(vec3(p, 1.05));
  float radius = 1.0 + 0.04 * uKickPulse;
  float b = dot(ro, rd);
  float disc = b * b - dot(ro, ro) + radius * radius;
  float tNear = 1e3;
  if (disc > 0.0) {
    float root = sqrt(disc);
    tNear = -b - root;
    vec3 front = (ro + rd * tNear) / radius;
    vec3 back = (ro + rd * (-b + root)) / radius;
    vec3 gf = globeFace(front, lines, t);
    vec3 gb = globeFace(back, lines, t);
    float facing = max(-dot(front, rd), 0.0);
    float fres = pow(1.0 - facing, 2.5);
    vec3 tone = pal(gf.z * 0.07 + 0.3);
    col = col * 0.45 + steel * 0.08;
    col += pal(gb.z * 0.07 + 0.5) * (gb.x * 0.35 + gb.y * 0.25 * (0.3 + uBeat));
    col += mix(tone, ice, 0.4) * gf.x * (0.9 + 1.0 * uBeat + 0.4 * uTension);
    col += tone * gf.y * (1.0 - gf.x) * (0.25 + 1.3 * uKickPulse);
    col += mix(rich(uPalette[2], 0.7), ice, 0.4) * fres * 1.0;
    vec2 hl = front.xy - vec2(-0.42, 0.48);
    col += ice * exp(-dot(hl, hl) * 9.0) * 0.9;
  }

  vec3 axis = normalize(vec3(0.35 * sin(t * 0.7), 1.0, 0.45));
  float tp = -dot(ro, axis) / dot(rd, axis);
  if (tp > 0.0) {
    vec3 hp = ro + rd * tp;
    float ring = abs(length(hp) - 1.5);
    float seen = disc > 0.0 && tp > tNear ? 0.15 : 1.0;
    float w = 0.012 * tp / 3.0;
    col += ice * smoothstep(w, w * 0.3, ring) * seen * (0.7 + 0.8 * uBeat);
  }

  float hud = uParams[1];
  float ticks = step(fract((a + tick / 32.0) * 72.0), 0.3) * smoothstep(0.012, 0.008, abs(r - 0.43));
  float major = step(fract((a + tick / 32.0) * 8.0), 0.04) * smoothstep(0.03, 0.025, abs(r - 0.44));
  float arc = step(fract((a - tick / 16.0) * 3.0), 0.55) * smoothstep(0.004, 0.002, abs(r - 0.39 + 0.02 * uTension));
  float outer = smoothstep(0.003, 0.0015, abs(r - 0.475));
  float cross = smoothstep(0.002, 0.001, min(abs(p.x), abs(p.y))) * smoothstep(0.4, 0.5, r) * step(r, 0.62);
  col += mix(steel, ice, 0.5) * hud * (0.9 * ticks + 1.2 * major + 1.0 * arc + 0.4 * outer + 0.5 * cross) * (0.7 + 0.6 * uBeat);

  float amount = uParams[2];
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float fa = t * 0.5 + fi * TAU / 3.0 + tick * 0.05;
    vec2 fc = vec2(cos(fa), sin(fa) * 0.6) * (0.5 + 0.08 * fi);
    float pulse = 0.5 + 0.5 * sin(uBeatTime * PI + fi * 2.1);
    col += mix(pal(fi * 0.3 + 0.2), vec3(1.0), 0.6) * flare4(p - fc, 0.05 + 0.03 * pulse + 0.03 * uKickPulse) * amount * 1.6;
  }
  col += ice * flare4(p - vec2(-0.147, 0.168), 0.035 + 0.03 * uKickPulse) * amount * step(0.0, disc);
  col *= 0.75 + 0.25 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Aero: glossy glass bubbles rising through a clear sky over water, with light
 * ribbons and a sun flare. Half the colour is a fixed aqua and lime so the look
 * holds under any director palette. Params: bubbles, ribbons, gloss.
 */
const AERO = `${COMMON}
vec4 glassBubble(vec2 d, float radius, vec3 tint, float gloss) {
  float r = length(d) / radius;
  float aa = fwidth(r) * 1.5;
  float inside = smoothstep(1.0, 1.0 - aa, r);
  float z = sqrt(max(1.0 - r * r, 0.0));
  vec2 u = d / radius;
  float fres = pow(1.0 - z, 2.0);
  vec3 col = tint * (0.1 + 0.5 * fres) + pal(0.5 * r + 0.15 * atan(u.y, u.x)) * fres * 0.5;
  col += mix(vec3(1.0), tint, 0.2) * 0.35 * smoothstep(0.2, -0.9, u.y) * z;
  vec2 w = u - vec2(-0.38, 0.42);
  w *= rot(0.6);
  col += vec3(1.0) * exp(-(w.x * w.x * 9.0 + w.y * w.y * 34.0)) * gloss * 1.8;
  vec2 w2 = u - vec2(0.32, -0.5);
  col += vec3(1.0) * exp(-dot(w2, w2) * 9.0) * 0.3 * gloss;
  col += vec3(1.0) * smoothstep(0.86, 0.99, r) * 0.45;
  return vec4(col, inside * (0.35 + 0.65 * fres));
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.06 + 0.08 * uFlow;
  vec3 aqua = mix(vec3(0.02, 0.5, 1.0), rich(uPalette[1], 0.8), 0.5);
  vec3 lime = mix(vec3(0.45, 0.95, 0.3), rich(uPalette[2], 0.8), 0.5);
  vec2 sun = vec2(0.45 + 0.05 * sin(t), 0.33);

  float horizon = -0.2;
  vec3 col = mix(mix(aqua, vec3(1.0), 0.45) * 0.75, aqua * 0.5, smoothstep(horizon, 0.55, p.y));
  float cloud = fbm3(vec2(p.x * 1.4 + t * 2.0, p.y * 3.5) + uCam.xy * 9.0);
  col += vec3(1.0) * smoothstep(0.5, 0.85, cloud) * 0.18 * smoothstep(horizon, 0.3, p.y);
  float sd = length(p - sun);
  col += vec3(1.0, 0.98, 0.9) * (exp(-sd * 5.0) * (0.5 + 0.3 * uBeat) + 0.6 * exp(-sd * 22.0));

  if (p.y < horizon) {
    float depth = 0.06 / (horizon - p.y + 0.02);
    vec2 wp = vec2(p.x * depth * 6.0, depth * 9.0 + t * 6.0);
    float wave = gnoise(wp + 0.4 * sin(wp.yx * 1.7));
    vec3 water = mix(aqua * 0.35, aqua * 0.9, smoothstep(0.0, 3.0, depth));
    water += vec3(1.0) * pow(wave, 5.0) * (1.2 + 1.0 * uAir + 0.8 * uKickPulse);
    water += vec3(1.0, 0.98, 0.9) * exp(-abs(p.x - sun.x) * 5.0) * pow(wave, 2.0) * 0.6;
    col = mix(col, water, smoothstep(horizon, horizon - 0.006, p.y));
  }
  col += vec3(1.0) * exp(-abs(p.y - horizon) * 60.0) * 0.2;

  float ribbons = uParams[1];
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float y = -0.02 + 0.13 * fi + 0.11 * sin(p.x * (1.6 + 0.5 * fi) + t * (5.0 + 2.0 * fi) + fi * 2.0 + uCam.z * TAU);
    float w = 0.02 + 0.035 * (0.5 + 0.5 * sin(p.x * 2.3 + fi * 1.7 - t * 4.0));
    float d = (p.y - y) / w;
    vec3 tone = mix(mix(lime, aqua, 0.5 * fi), vec3(1.0), 0.12);
    col += tone * ribbons * (0.22 * exp(-d * d) + 0.3 * exp(-(d - 0.8) * (d - 0.8) * 40.0)) * (0.6 + 0.8 * uMid + 0.4 * uBeat);
  }

  float gloss = mix(0.4, 1.4, uParams[2]);
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float scale = mix(2.2, 4.5, uParams[0]) * (1.0 + 0.45 * fl);
    vec2 g = p * scale + vec2(0.15 * sin(t * 6.0 + fl * 2.0) + fl * 5.3, -t * (9.0 + 4.0 * fl) - 0.02 * uBeatTime);
    vec2 id = floor(g);
    vec2 h = hash22(id + fl * 41.0 + floor(uCam.x * 53.0));
    float radius = (0.12 + 0.18 * h.y) * (1.0 + 0.1 * uKickPulse * (0.5 + h.x));
    vec2 c = 0.5 + (h - 0.5) * 0.36 + 0.03 * vec2(sin(uSceneTime * (0.5 + h.x) + h.y * 20.0), 0.0);
    vec4 bubble = glassBubble(fract(g) - c, radius, mix(aqua, lime, h.x), gloss);
    col = mix(col, col * 0.8 + bubble.rgb, bubble.a * step(0.4, h.x));
  }

  vec2 axis = -sun;
  for (int i = 1; i < 4; i++) {
    float fi = float(i);
    vec2 gc = sun + axis * (0.55 * fi);
    float gr = 0.03 + 0.025 * fi;
    float ghost = smoothstep(gr, gr * 0.8, length(p - gc)) * (0.5 + 0.5 * smoothstep(gr * 0.5, gr, length(p - gc)));
    col += mix(lime, aqua, fi / 3.0) * ghost * 0.12 * gloss;
  }
  col *= 0.8 + 0.25 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

export const STYLE_SCENES: SceneSpec[] = [
  {
    id: 'mercury',
    name: 'Mercury',
    tags: ['GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Spread', 0.6), param('Merge', 0.5), param('Ripple', 0.4)],
    source: MERCURY,
  },
  {
    id: 'hyperbloom',
    name: 'Hyperbloom',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Size', 0.5), param('Glow', 0.5), param('Sparkle', 0.6)],
    source: HYPERBLOOM,
  },
  {
    id: 'acid-wave',
    name: 'Acid Wave',
    tags: ['GROOVE', 'DROP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Warp', 0.5), param('Bands', 0.5), param('Split', 0.5)],
    source: ACID,
  },
  {
    id: 'y2k',
    name: 'Y2K Globe',
    tags: ['GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Grid', 0.5), param('HUD', 0.7), param('Flare', 0.6)],
    source: Y2K,
  },
  {
    id: 'aero',
    name: 'Aero',
    tags: ['AMBIENT', 'COOLDOWN'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Bubbles', 0.4), param('Ribbons', 0.6), param('Gloss', 0.6)],
    source: AERO,
  },
];
