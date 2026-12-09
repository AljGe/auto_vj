import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * Mercury: raymarched liquid-metal blobs (at most 56 steps) mirroring a dark
 * studio: obsidian floor, a silver horizon band and overhead softbox strips.
 * Kicks swell them; tension pulls them into one mass. Params: spread, merge,
 * ripple.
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
// A dark studio: obsidian floor, a crisp silver horizon band, overhead softbox
// strips and a curved backdrop, so the chrome has hard edges to mirror.
vec3 studioSky(vec3 r, float t) {
  vec3 floorCol = uPalette[0] * 0.05 + vec3(0.004, 0.005, 0.008);
  vec3 silver = vec3(0.62, 0.66, 0.72);
  float up = smoothstep(-0.55, 0.35, r.y);
  vec3 col = mix(floorCol, silver * 0.55, up * up);
  col += vec3(0.85, 0.9, 1.0) * exp(-abs(r.y) * 18.0) * 1.2;
  float strip = smoothstep(0.86, 0.98, sin(r.x * 3.2 + t * 0.4)) * smoothstep(0.05, 0.4, r.y);
  col += vec3(1.0) * strip * 1.1;
  float strip2 = smoothstep(0.9, 0.99, sin(r.z * 4.1 - t * 0.3 + 1.7)) * smoothstep(0.1, 0.5, r.y);
  col += vec3(0.9, 0.95, 1.0) * strip2 * 0.8;
  return col * (0.75 + 0.25 * smoothstep(-0.9, 0.9, r.y));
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

  // The backdrop: the studio itself, dimmed and vignetted so the sculpture sits in it.
  vec3 col = studioSky(rd, t * 0.5) * 0.22;
  col *= 1.0 - 0.35 * smoothstep(0.4, 1.4, length(p));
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
    float fres = pow(max(1.0 - max(dot(n, -rd), 0.0), 1e-6), 3.0);
    // Cool clean chrome: the studio mirrored, a silver base, iridescence only at grazing angles.
    vec3 chrome = studioSky(refl, t * 0.5);
    col = mix(vec3(0.55, 0.58, 0.64), chrome, 0.85);
    col += mix(uPalette[2], vec3(0.7, 0.85, 1.0), 0.5) * fres * 0.55;
    float la = uBarTime * TAU / 4.0;
    vec3 light = normalize(vec3(cos(la), 0.8, -0.6 + 0.4 * sin(la)));
    col += uPalette[3] * pow(max(dot(refl, light), 1e-6), 60.0) * (0.5 + 0.5 * uBeat + 0.4 * uTension);
    col *= 0.9 + 0.25 * uEnergy;
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Hyperbloom: soft glowing flowers over a grainy aura gradient, written far
 * into HDR so the bloom pass floods the frame. Each flower flares once every
 * four beats; colour bands spiral over the petals, flowing outward or inward
 * and looping through the palette; sparkles twinkle on top. Params: size,
 * glow, sparkle.
 */
const HYPERBLOOM = `${COMMON}
float petals(vec2 d, float n, float open, float spin, float wob) {
  float a = atan(d.y, d.x) + spin + 0.14 * sin(length(d) * 15.0 - wob);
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
  // Colour-band flow: tempo-locked, energy-driven, with a kick pump.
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
    // A palette spiral over the petals: even flowers flow outward, odd inward.
    float ang = atan(d.y, d.x);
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
// One blossom: an opaque petal body with a bright rim and core; y is the
// normalised petal distance and z the geometric angle, for the colour bands.
vec3 blossom(vec2 p, vec2 c, float r, float petals, float spin, float open, float wob) {
  vec2 d = p - c;
  float ang = atan(d.y, d.x);
  float a = ang + spin + 0.12 * sin(length(d) * 14.0 - wob);
  float shape = 0.45 + 0.55 * pow(max(abs(cos(a * petals * 0.5)), 1e-6), mix(1.6, 0.5, open));
  float f = length(d) / (r * shape);
  // A hard edge at f = 1 keeps the petals solid; the rim and core are bright
  // lines that give the flower its definition.
  float body = 1.0 - smoothstep(0.94, 1.0, f);
  float rim = exp(-(f - 0.96) * (f - 0.96) * 200.0);
  float core = exp(-dot(d, d) / (r * r * 0.05));
  return vec3(body + rim * 0.9 + core * 0.8, f, ang);
}
// Flower i of the field: a jittered position inside the frame, a size and a
// hue seed. The same layout feeds the sharp field and the aura.
vec4 flower(int i, float t, float size) {
  float fi = float(i);
  vec2 h = hash22(vec2(fi * 7.3, floor(uCam.z * 53.0)));
  vec2 h2 = hash22(vec2(fi * 3.7 + 11.0, floor(uCam.z * 53.0) + 5.0));
  // A 4x3 jittered grid, so the frame fills evenly instead of clustering.
  vec2 cell = vec2(mod(fi, 4.0), floor(fi / 4.0));
  vec2 c = (cell + 0.15 + 0.7 * h) / vec2(4.0, 3.0) - 0.5;
  c.x *= 1.9;
  c.y *= 1.15;
  // Each flower orbits its home cell on its own ellipse and phase, plus a slow
  // global drift, so the field never sits still.
  float ph = fi * 2.39996 + h.x * TAU;
  c += vec2(0.13 * sin(t * 1.1 + ph), 0.09 * cos(t * 0.9 + ph * 1.4));
  c += 0.04 * vec2(sin(t * 2.3 + fi * 3.1), cos(t * 1.9 + fi * 1.7));
  c += 0.10 * vec2(sin(t * 0.27 + uCam.x * TAU), cos(t * 0.23));
  float r = (0.05 + 0.09 * h2.y) * size * (1.0 + 0.10 * uKickPulse + 0.10 * sin(t * 1.3 + fi * 1.9));
  return vec4(c, r, h2.x);
}
// The sharp field is the max of the blossoms, so overlapping flowers stay
// distinct; y carries the winning flower's hue seed, z its colour-band phase
// and w its petal distance for the ramp.
vec4 bloomField(vec2 p, float t, float size) {
  vec4 s = vec4(0.0);
  // Colour-band flow: tempo-locked, energy-driven, with a kick pump.
  float flow = uBeatTime * 0.18 + uFlow * 0.25 + uKickPulse * 0.12;
  for (int i = 0; i < 12; i++) {
    vec4 f = flower(i, t, size);
    float open = 0.45 + 0.35 * uEnergy + 0.2 * uTension + 0.15 * sin(t * 1.7 + float(i) * 2.1);
    vec3 b = blossom(p, f.xy, f.z, 5.0 + floor(f.w * 4.0), t * 1.6 * (f.w - 0.5) + float(i), open, t * 2.5 + float(i) * 1.7);
    if (b.x > s.x) {
      // A palette spiral over the petals: even flowers flow outward, odd inward.
      float dir = mod(float(i), 2.0) * 2.0 - 1.0;
      float band = b.y * 1.3 + b.z / TAU * 1.6 - flow * dir;
      s = vec4(b.x, float(i) * 0.09 + f.w * 0.3, band, b.y);
    }
  }
  return s;
}
// The aura is a sum of per-flower halos in the flower's own hue (a tight core
// plus a wide falloff), so the deep glow reads as coloured light in the air.
vec3 auraField(vec2 p, float t, float size) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    vec4 f = flower(i, t, size);
    vec2 d = p - f.xy;
    float d2 = dot(d, d) / (f.z * f.z);
    float halo = exp(-d2 * 1.3) * 0.75 + exp(-d2 * 0.35) * 0.25;
    vec3 tone = rich(pal(float(i) * 0.09 + f.w * 0.3 + uBarTime * 0.03 + 0.1), 1.5);
    s += tone * (0.6 / max(luma(tone), 0.05)) * halo;
  }
  return s;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.22 + 0.5 * uFlow + 0.3 * uRise + uCam.x * 10.0;

  // Optics compensation: a radial barrel warp, strongest at the rim.
  float optics = mix(-0.35, 0.55, uParams[1]);
  vec2 q = p * (1.0 + optics * dot(p, p));

  float size = mix(0.7, 1.6, uParams[0]);
  float ca = 0.008 + 0.022 * uKickPulse + 0.012 * uSnare;
  vec4 fr = bloomField(q * (1.0 + ca), t, size);
  vec4 fg = bloomField(q, t, size);
  vec4 fb = bloomField(q * (1.0 - ca), t, size);

  // Find edges: the screen-space gradient of the field inks the petal rims.
  float edge = clamp(length(vec2(dFdx(fg.x), dFdy(fg.x))) * mix(10.0, 34.0, uParams[2]), 0.0, 1.0);
  edge = smoothstep(0.04, 0.5, edge);

  // Deep glow: wide halos around the same flowers.
  vec3 aura = auraField(q * 0.9, t, size * 1.2);
  aura *= mix(0.18, 0.55, uParams[3]) * (1.0 - smoothstep(0.06, 0.5, fg.x));

  // Background: a slow palette gradient with drifting noise, so the field sits
  // in air rather than on a flat wash.
  float bgN = fbm3(q * 1.1 + vec2(t * 0.6, -t * 0.4));
  vec3 bg = rich(pal(bgN * 0.6 + uBarTime * 0.02 + 0.55), 1.3);
  bg *= 0.5 / max(luma(bg), 0.05);
  float bgFall = 1.0 - smoothstep(0.0, 1.4, length(p));
  vec3 col = bg * (0.10 + 0.16 * bgN) * bgFall;
  // A soft sun behind the field, breathing with the kick.
  vec3 sun = rich(pal(uBarTime * 0.02 + 0.3), 1.3);
  sun *= 0.5 / max(luma(sun), 0.05);
  col += sun * (0.09 + 0.07 * uKickPulse) * exp(-dot(p, p) * 1.1);

  // Colorama: a luminance-driven palette ramp with a colour-band spiral over
  // each blossom, cycling with the bar. The petals are opaque: coverage mixes
  // the background out, and the tone is normalised to unit luma so brightness
  // comes from the field alone.
  float lum = clamp(fg.x * 0.85, 0.0, 1.0);
  float hue = fg.y + fg.z + lum * 0.4 + uBarTime * 0.03 + 0.1;
  vec3 tone = rich(pal(hue), 4.0);
  tone *= 0.6 / max(luma(tone), 0.05);
  // Iridescence: a thin-film sheen shifts the hue across the petal.
  float sheen = 0.5 + 0.5 * sin(fg.z * TAU * 2.0 + fg.w * 4.0);
  vec3 sheenTone = rich(pal(hue + 0.2 + 0.15 * sheen), 4.0);
  sheenTone *= 0.6 / max(luma(sheenTone), 0.05);
  tone = mix(tone, sheenTone, 0.15);
  float cover = smoothstep(0.25, 0.55, fg.x);
  col = mix(col, tone * (0.5 + 0.7 * lum), cover);
  col = mix(col, vec3(1.0), smoothstep(1.05, 1.25, fg.x) * 0.08);
  col.r += fr.x * edge * 0.3;
  col.b += fb.x * edge * 0.3;
  vec3 rimTone = rich(pal(hue + 0.42), 2.2);
  rimTone *= 0.65 / max(luma(rimTone), 0.05);
  col = mix(col, rimTone * 1.4, edge * 0.6);
  col += aura;

  // Curves: a shoulder and an S-curve, then lift back into HDR for the bloom.
  col = col / (1.0 + col * 1.1);
  col = clamp(col, 0.0, 1.0);
  col = col * col * (3.0 - 2.0 * col);
  col *= 1.15 + 0.55 * uEnergy;

  // Noise: film grain, heavier in the dark.
  float grain = hash21(fragCoord + fract(uSceneTime) * 97.0) - 0.5;
  col += grain * (0.04 + 0.04 * (1.0 - lum));

  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Bloom 3D: rounded 3D flowers floating in a dark studio, their surfaces
 * glowing with palette gradients anchored to the petals and core. The
 * flowers orbit, bob and spin in loops locked to the bar. Params: size,
 * petals, glow.
 */
const BLOOM3D = `${COMMON}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
// A ring of small round pads, evenly spaced around the flower axis.
float sdPads(vec3 q, float n, float padR, float padZ, float padSize) {
  float a = atan(q.y, q.x);
  float sector = TAU / n;
  float ai = floor(a / sector + 0.5) * sector;
  vec3 c = vec3(cos(ai) * padR, sin(ai) * padR, padZ);
  return length(q - c) - padSize;
}
// A rounded flower: a wavy ring of petals around a centre sphere, with a ring
// of pollen pads on the face.
float sdFlower(vec3 q, float petals, float R, float A, float expo, float tube, float coreR, float padR, float padZ, float padSize) {
  float a = atan(q.y, q.x);
  float r = length(q.xy);
  float lobe = R * (1.0 - A + A * pow(max(abs(cos(petals * a * 0.5)), 1e-6), expo));
  float ring = length(vec2(r - lobe, q.z)) - tube;
  float core = length(q) - coreR;
  float pads = sdPads(q, petals, padR, padZ, padSize);
  return smin(smin(ring, core, 0.3 * R), pads, 0.06 * R);
}
vec3 flowerPos[3];
float flowerSpin[3];
float flowerTilt[3];
float flowerYaw[3];
float flowerR[3];
float flowerPetals[3];
float flowerHue[3];
float flowerA[3];
float flowerExpo[3];
float flowerTube[3];
float flowerCore[3];
float flowerPadR[3];
float flowerPadZ[3];
float flowerPadSize[3];
vec3 flowerLocal(int i, vec3 p) {
  vec3 q = p - flowerPos[i];
  q.xy = rot(flowerSpin[i]) * q.xy;
  q.yz = rot(flowerTilt[i]) * q.yz;
  q.xz = rot(flowerYaw[i]) * q.xz;
  return q;
}
float map(vec3 p) {
  float d = 1e3;
  for (int i = 0; i < 3; i++) {
    vec3 q = flowerLocal(i, p);
    d = smin(d, sdFlower(q, flowerPetals[i], flowerR[i], flowerA[i], flowerExpo[i], flowerTube[i], flowerCore[i], flowerPadR[i], flowerPadZ[i], flowerPadSize[i]), 0.1);
  }
  return d;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  // One full orbit, spin and colour cycle every eight bars.
  float loop = uBarTime * TAU / 8.0;
  float size = mix(0.7, 1.4, uParams[0]);
  float petals = 5.0 + floor(uParams[1] * 4.0);
  float glow = mix(0.5, 1.5, uParams[2]);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ph = fi * 2.1;
    // Bloom: a slow open/close cycle, nudged open by the kick.
    float bloom = 0.5 + 0.5 * sin(loop * 2.0 + ph);
    bloom = clamp(bloom + 0.18 * uKickPulse, 0.0, 1.0);
    flowerPos[i] = vec3(
      1.15 * sin(loop + ph) * (0.8 + 0.1 * fi),
      0.65 * cos(loop * 2.0 + ph * 1.3),
      0.6 * sin(loop * 3.0 + ph * 0.7) + fi * 0.35);
    flowerSpin[i] = loop * (1.0 + fi) + ph + 0.25 * bloom;
    flowerTilt[i] = 0.8 * sin(loop * 2.0 + ph) + 0.2 * bloom;
    flowerYaw[i] = 0.7 * cos(loop + ph * 1.7) + 0.2 * bloom;
    flowerR[i] = (0.55 - 0.1 * fi) * size * (0.85 + 0.25 * bloom);
    flowerPetals[i] = petals + fi;
    flowerHue[i] = fi * 0.21;
    flowerA[i] = mix(0.08, 0.38, bloom);
    flowerExpo[i] = mix(1.2, 0.45, bloom);
    flowerTube[i] = 0.32 * flowerR[i] * (1.1 - 0.25 * bloom);
    flowerCore[i] = 0.55 * flowerR[i];
    flowerPadR[i] = (0.3 + 0.05 * bloom) * flowerR[i];
    flowerPadZ[i] = (0.45 + 0.05 * bloom) * flowerR[i];
    flowerPadSize[i] = (0.08 + 0.04 * bloom) * flowerR[i];
  }
  vec3 ro = vec3(0.0, 0.0, -4.0);
  vec3 rd = normalize(vec3(p, 1.4));
  float tt = 0.5;
  float hit = 0.0;
  for (int i = 0; i < 64; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.002) { hit = 1.0; break; }
    tt += d * 0.9;
    if (tt > 8.0) break;
  }
  vec3 col = vec3(0.0);
  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    // The nearest flower owns the surface gradient.
    float best = 1e3;
    vec3 q = vec3(0.0);
    float hueSeed = 0.0;
    float petals = 0.0;
    float R = 0.0;
    float A = 0.0;
    float expo = 0.0;
    float tube = 0.0;
    float coreR = 0.0;
    float padR = 0.0;
    float padZ = 0.0;
    float padSize = 0.0;
    for (int i = 0; i < 3; i++) {
      vec3 qi = flowerLocal(i, pos);
      float di = length(qi);
      if (di < best) {
        best = di; q = qi; hueSeed = flowerHue[i]; petals = flowerPetals[i]; R = flowerR[i];
        A = flowerA[i]; expo = flowerExpo[i]; tube = flowerTube[i]; coreR = flowerCore[i];
        padR = flowerPadR[i]; padZ = flowerPadZ[i]; padSize = flowerPadSize[i];
      }
    }
    float a = atan(q.y, q.x);
    float r = length(q.xy);
    float lobe = R * (1.0 - A + A * pow(max(abs(cos(petals * a * 0.5)), 1e-6), expo));
    float dr = r - lobe;
    float ringD = length(vec2(dr, q.z)) - tube;
    float coreD = length(q) - coreR;
    float padD = sdPads(q, petals, padR, padZ, padSize);
    // Which constituent owns this point: the core, the petal ring or a pad.
    float ringW = smoothstep(-0.1 * R, 0.1 * R, coreD - ringD);
    float padW = smoothstep(-0.05 * R, 0.05 * R, min(coreD, ringD) - padD);
    // Petal gradient: across the tube and along the flower's axis.
    float across = clamp(dr / tube * 0.5 + 0.5, 0.0, 1.0);
    float huePetal = hueSeed + across * 0.35 + q.z / tube * 0.2 - loop * 2.0;
    // Core gradient: the same axis, so it meets the petals at the seam.
    float hueCore = hueSeed + 0.15 * q.z / coreR - loop * 2.0;
    // Pads: a close palette neighbour with its own small sweep.
    float huePad = hueSeed + 0.08 + 0.15 * (q.z - padZ) / padSize - loop * 2.0;
    float hue = mix(hueCore, huePetal, ringW);
    hue = mix(hue, huePad, padW);
    vec3 base = rich(pal(hue), 4.0);
    base *= 0.45 / max(luma(base), 0.05);
    // Form from the constituent geometry: bright outer faces, soft seams.
    float crevice = smoothstep(0.0, 0.18 * R, abs(coreD - ringD));
    float outer = smoothstep(-tube, tube, dr);
    float form = (0.7 + 0.3 * crevice) * (0.75 + 0.25 * outer);
    col = base * form * (0.9 + 0.3 * glow) * (0.9 + 0.2 * uEnergy);
  }
  vec3 bg = mix(vec3(0.008, 0.01, 0.016), rich(pal(uBarTime * 0.02 + 0.6), 1.2) * 0.08, 0.5);
  bg *= 1.0 - 0.5 * smoothstep(0.0, 1.4, length(p));
  col += bg;
  col += glow * 0.02 * rich(pal(uBarTime * 0.02 + 0.3), 1.2) * exp(-dot(p, p) * 2.0);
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
const int MAX_LINKS = 16;
vec3 linkC[MAX_LINKS];
vec3 linkT[MAX_LINKS];
vec3 linkN[MAX_LINKS];
vec3 linkB[MAX_LINKS];
float linkOdd[MAX_LINKS];
float linkA[MAX_LINKS];
float linkR[MAX_LINKS];
float linkTube[MAX_LINKS];
float linkHue[MAX_LINKS];
int chainN;
float chainHalf;
float chainPitch;

// One chain of interlocking oval links along a hanging curve. Links sit at
// uniform x; the pitch is set so each link's cap passes through the previous
// link's hole without touching its wire.
void fillChain(int n, float halfW, float yBase, float sag, float t) {
  chainN = n;
  chainHalf = halfW;
  float pitch = 2.0 * halfW / float(n);
  chainPitch = pitch;
  float R = 0.28 * pitch;
  float a = 0.58 * pitch;
  float tube = 0.12 * pitch;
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
    // A little twist keeps the chain from looking machined.
    float roll = 0.04 * sin(fi * 2.7 + 1.3);
    vec3 N2 = N * cos(roll) + B * sin(roll);
    vec3 B2 = B * cos(roll) - N * sin(roll);
    linkC[i] = vec3(x, y, z);
    linkT[i] = T;
    linkN[i] = N2;
    linkB[i] = B2;
    linkOdd[i] = mod(fi, 2.0);
    linkA[i] = a;
    linkR[i] = R;
    linkTube[i] = tube;
    linkHue[i] = fi * 0.15;
  }
}

// An oval link: a stadium centerline (two straight sides and two round caps)
// swept by a tube. q.x runs along the chain, q.y across the link plane and
// q.z through it.
float sdOvalLink(vec3 q, float a, float R, float tube) {
  float dx = max(abs(q.x) - a, 0.0);
  float d2 = abs(length(vec2(dx, q.y)) - R);
  return length(vec2(d2, q.z)) - tube;
}

// The nearest five links in x bound the chain: the links overlap by less than
// their own length, so a farther link can never be closer.
float map(vec3 p) {
  float d = 1e3;
  int n = chainN;
  int i = int(clamp(floor((p.x + chainHalf) / chainPitch), 0.0, float(n - 1)));
  for (int j = -2; j <= 2; j++) {
    int k = clamp(i + j, 0, n - 1);
    vec3 q = p - linkC[k];
    float u = dot(q, linkT[k]);
    float v = dot(q, linkN[k]);
    float w = dot(q, linkB[k]);
    float odd = linkOdd[k];
    float vv = mix(v, w, odd);
    float ww = mix(w, v, odd);
    d = min(d, sdOvalLink(vec3(u, vv, ww), linkA[k], linkR[k], linkTube[k]));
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
  // Look down so both link orientations show their faces.
  rd.yz = rot(-0.35) * rd.yz;
  ro.xz *= rot(orbit);
  rd.xz *= rot(orbit);
  ro.y += 0.05 * sin(uBarTime * TAU / 12.0 + uCam.y * TAU);

  float tt = 0.5;
  float hit = 0.0;
  for (int i = 0; i < 80; i++) {
    float d = map(ro + rd * tt);
    if (d < 0.002) { hit = 1.0; break; }
    tt += d * 0.9;
    if (tt > 9.0) break;
  }

  vec3 bg = mix(vec3(0.008, 0.01, 0.016), rich(pal(uBarTime * 0.02 + 0.6), 1.2) * 0.12, 0.5);
  bg *= 1.0 - 0.5 * smoothstep(0.0, 1.4, length(p));
  bg += rich(pal(uBarTime * 0.02 + 0.3), 1.2) * 0.05 * exp(-sq(p.y * 2.0));
  vec3 col = bg;
  col += glow * 0.02 * rich(pal(uBarTime * 0.02 + 0.3), 1.2) * exp(-dot(p, p) * 2.0);

  if (hit > 0.5) {
    vec3 pos = ro + rd * tt;
    // The nearest link owns the surface gradient.
    int i = int(clamp(floor((pos.x + chainHalf) / chainPitch), 0.0, float(chainN - 1)));
    int best = 0;
    float bestD = 1e3;
    for (int j = -2; j <= 2; j++) {
      int k = clamp(i + j, 0, chainN - 1);
      vec3 q = pos - linkC[k];
      float u = dot(q, linkT[k]);
      float v = dot(q, linkN[k]);
      float w = dot(q, linkB[k]);
      float odd = linkOdd[k];
      float vv = mix(v, w, odd);
      float ww = mix(w, v, odd);
      float dk = sdOvalLink(vec3(u, vv, ww), linkA[k], linkR[k], linkTube[k]);
      if (dk < bestD) { bestD = dk; best = k; }
    }
    vec3 q = pos - linkC[best];
    float u = dot(q, linkT[best]);
    float v = dot(q, linkN[best]);
    float w = dot(q, linkB[best]);
    float odd = linkOdd[best];
    float vv = mix(v, w, odd);
    float ww = mix(w, v, odd);
    float a = linkA[best];
    float R = linkR[best];
    float tube = linkTube[best];
    // Distance from the link's centreline and angle around its wire.
    float dx = max(abs(u) - a, 0.0);
    float d2 = length(vec2(dx, vv)) - R;
    float tubeA = atan(ww, d2);
    // Colour: the bands depend only on the wire's cross-section, so every
    // link carries the same balanced gradient all the way round its loop.
    float flow = uSceneTime * 0.15 + uBeatTime * 0.10 + uFlow * 0.20 + uKickPulse * 0.10;
    float hue = linkHue[best] - d2 / tube * 0.35 + flow * flowAmt;
    // Keep the palette's own light and dark stops instead of flattening
    // every band to one luma.
    vec3 base = rich(pal(hue), 2.0) * 0.85;
    // Form from the link's own geometry: bright outer faces, darker toward
    // the hole, and a gentle wrap around the wire; no lighting.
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
    float fres = pow(max(1.0 - facing, 1e-6), 2.5);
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
 * Aero: glossy glass bubbles rising through a clear sky over bass-reactive
 * caustic water, light ribbons, sun lens flare and translucent 2007-style
 * equalizer bars. Half the colour is a fixed aqua and lime so the look holds
 * under any director palette. Params: bubbles, ribbons, gloss, eq.
 */
const AERO = `${COMMON}
float aeroBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float aeroCaustic(vec2 p, float t) {
  vec2 q = p;
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i) + 1.0;
    q = rot(0.55) * q + 0.42 * vec2(sin(q.y * 1.35 + t * (0.85 + 0.2 * fi)), cos(q.x * 1.25 - t * (0.75 + 0.25 * fi)));
    sum += 1.0 / (1.0 + 10.0 * abs(sin(q.x + t * 0.35) + cos(q.y - t * 0.3)));
  }
  return sum / 3.0;
}
float aeroBarLevel(float i, float n, float t) {
  float u = (i + 0.5) / n;
  float low = exp(-sq((u - 0.14) * 4.6));
  float mid = exp(-sq((u - 0.48) * 3.8));
  float hi = exp(-sq((u - 0.85) * 4.6));
  float h1 = hash11(i * 3.17 + floor(uCam.x * 29.0));
  float ripple = 0.5 + 0.5 * sin(u * 17.0 - uBeatTime * 1.9 + h1 * TAU);
  float ripple2 = 0.5 + 0.5 * cos(u * 27.0 + t * 9.0 + i * 1.3);
  float bass = (0.55 * uKickPulse + 0.45 * uKick) * low * (0.45 + 0.55 * ripple);
  float body = (0.6 * uMid + 0.45 * uSnare) * mid * (0.4 + 0.6 * ripple2);
  float air = (0.65 * uAir + 0.35 * uSnare) * hi * (0.35 + 0.65 * ripple);
  float idle = (0.07 + 0.08 * ripple * ripple2) * (0.55 + 0.45 * uEnergy);
  float beat = 0.14 * uBeat * exp(-sq((u - 0.5) * 2.4)) * (0.6 + 0.4 * h1);
  return clamp(idle + beat + (bass + body + air) * 0.94, 0.05, 0.98);
}
vec4 aeroEq(vec2 p, float horizon, float eq, float gloss, vec3 aqua, vec3 lime, float t) {
  float span = 0.56;
  if (eq < 0.01 || abs(p.x) > span + 0.04 || p.y < horizon - 0.02 || p.y > horizon + 0.38) return vec4(0.0);
  float n = 16.0;
  float gx = (p.x / span * 0.5 + 0.5) * n;
  float idx = clamp(floor(gx), 0.0, n - 1.0);
  float lx = (gx - idx - 0.5) * (2.0 * span / n);
  float halfW = span / n * 0.74;
  float maxH = 0.31 * mix(0.45, 1.0, eq);
  float lvl = aeroBarLevel(idx, n, t);
  float h = max(0.026, lvl * maxH);
  float aa = 1.6 / iResolution.y;
  float yRel = p.y - (horizon + 0.014);
  float barD = aeroBox(vec2(lx, yRel - h * 0.5), vec2(halfW, h * 0.5), min(halfW * 0.75, 0.011));
  float inBar = smoothstep(aa, -aa, barD);
  // Frosted glass trough behind each bar.
  float trackD = aeroBox(vec2(lx, yRel - maxH * 0.5), vec2(halfW, maxH * 0.5), min(halfW * 0.75, 0.011));
  float inTrack = smoothstep(aa, -aa, trackD);
  float vFrac = clamp(yRel / max(maxH, 0.01), 0.0, 1.0);
  // Segmented WMP/Vista gel bricks with a crisp curved gloss streak along the left/top.
  float seg = smoothstep(0.08, 0.22, fract(yRel / 0.024));
  vec3 gel = mix(aqua * 1.15, lime * 1.1, smoothstep(0.1, 0.85, vFrac));
  float sheen = smoothstep(0.0, -halfW * 0.9, lx) * (0.35 + 0.45 * smoothstep(0.3, 0.95, yRel / h));
  float rim = smoothstep(0.005, 0.0, abs(barD));
  vec3 barCol = gel * (0.65 + 0.45 * seg) + vec3(1.0) * (sheen * 0.65 * gloss + rim * 0.45);
  // Floating glossy peak cap above the bar.
  float peakY = min(maxH + 0.01, h + 0.02 + 0.016 * uBeat);
  float capD = aeroBox(vec2(lx, yRel - peakY), vec2(halfW * 0.92, 0.0055), 0.004);
  float inCap = smoothstep(aa, -aa, capD);
  vec3 capCol = mix(lime, vec3(1.0), 0.55) * (1.1 + 0.5 * gloss);
  float a = inTrack * 0.14 * eq;
  vec3 col = mix(aqua, vec3(1.0), 0.65) * 0.55;
  col = mix(col, barCol, inBar);
  a = max(a, inBar * 0.78 * eq);
  col = mix(col, capCol, inCap);
  a = max(a, inCap * 0.92 * eq);
  return vec4(col, a);
}
vec4 glassBubble(vec2 d, float radius, vec3 tint, float gloss) {
  float r = length(d) / radius;
  float aa = fwidth(r) * 1.5;
  float inside = smoothstep(1.0, 1.0 - aa, r);
  float z = sqrt(max(1.0 - r * r, 0.0));
  vec2 u = d / radius;
  float fres = pow(max(1.0 - z, 1e-6), 2.0);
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
  vec3 aqua = mix(vec3(0.02, 0.54, 1.0), rich(uPalette[1], 0.8), 0.5);
  vec3 lime = mix(vec3(0.45, 0.95, 0.3), rich(uPalette[2], 0.8), 0.5);
  vec2 sun = vec2(0.45 + 0.05 * sin(t), 0.33);

  float horizon = -0.2;
  vec3 col = mix(mix(aqua, vec3(1.0), 0.45) * 0.78, aqua * 0.5, smoothstep(horizon, 0.55, p.y));
  float cloud = fbm3(vec2(p.x * 1.4 + t * 2.0, p.y * 3.5) + uCam.xy * 9.0);
  col += vec3(1.0) * smoothstep(0.5, 0.85, cloud) * 0.18 * smoothstep(horizon, 0.3, p.y);
  float sd = length(p - sun);
  col += vec3(1.0, 0.98, 0.9) * (exp(-sd * 5.0) * (0.55 + 0.35 * uBeat) + 0.7 * exp(-sd * 22.0));

  float gloss = mix(0.4, 1.4, uParams[2]);
  float eq = uParams[3];
  if (p.y < horizon) {
    float depth = 0.06 / (horizon - p.y + 0.02);
    vec2 wp = vec2(p.x * depth * 6.0, depth * 9.0 + t * 6.0);
    float bass = 0.65 * uKickPulse + 0.35 * uKick;
    // Bass-driven concentric ripple rings on the water plane.
    float ringAge = fract(uBeatTime);
    float rad = length(vec2(p.x * 2.2, (horizon - p.y) * 5.0 - 0.55));
    float ringWave = sin((rad - ringAge * 2.1) * 24.0) * exp(-sq((rad - ringAge * 2.1) * 2.4)) * (0.35 + 0.9 * bass);
    wp += vec2(ringWave * 0.35, ringWave * 0.25);
    float wave = gnoise(wp + 0.4 * sin(wp.yx * 1.7));
    float caus = aeroCaustic(wp * 0.55, t * 7.0 + uCam.y * 12.0);
    vec3 water = mix(aqua * 0.32, aqua * 0.92, smoothstep(0.0, 3.0, depth));
    water += mix(aqua, vec3(0.85, 1.0, 1.0), 0.65) * caus * (0.45 + 1.15 * bass) * smoothstep(3.4, 0.25, depth);
    water += vec3(1.0) * pow(max(wave, 1e-6), 5.0) * (1.1 + 0.9 * uAir + 0.7 * uKickPulse);
    water += mix(lime, vec3(1.0), 0.55) * max(ringWave, 0.0) * 0.45 * smoothstep(3.0, 0.2, depth);
    water += vec3(1.0, 0.98, 0.9) * exp(-abs(p.x - sun.x) * 5.0) * pow(max(wave, 1e-6), 2.0) * 0.6;
    // Shimmering reflection of the glossy WMP equalizer bars in the water.
    if (eq > 0.01) {
      vec2 rp = vec2(p.x + 0.008 * sin(depth * 14.0 + t * 18.0) * (0.4 + bass), horizon + (horizon - p.y) * 1.15);
      vec4 refEq = aeroEq(rp, horizon, eq, gloss, aqua, lime, t);
      water = mix(water, water + refEq.rgb * 0.65, refEq.a * 0.55 * smoothstep(-0.48, horizon, p.y));
    }
    col = mix(col, water, smoothstep(horizon, horizon - 0.006, p.y));
  }
  col += vec3(1.0) * exp(-abs(p.y - horizon) * 60.0) * 0.22;

  float ribbons = uParams[1];
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float y = -0.02 + 0.13 * fi + 0.11 * sin(p.x * (1.6 + 0.5 * fi) + t * (5.0 + 2.0 * fi) + fi * 2.0 + uCam.z * TAU);
    float w = 0.02 + 0.035 * (0.5 + 0.5 * sin(p.x * 2.3 + fi * 1.7 - t * 4.0));
    float d = (p.y - y) / w;
    vec3 tone = mix(mix(lime, aqua, 0.5 * fi), vec3(1.0), 0.12);
    col += tone * ribbons * (0.22 * exp(-d * d) + 0.3 * exp(-(d - 0.8) * (d - 0.8) * 40.0)) * (0.6 + 0.8 * uMid + 0.4 * uBeat);
  }

  vec4 eqBar = aeroEq(p, horizon, eq, gloss, aqua, lime, t);
  col = mix(col, col * 0.35 + eqBar.rgb, eqBar.a);

  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float scale = mix(2.2, 4.5, uParams[0]) * (1.0 + 0.45 * fl);
    vec2 g = p * scale + vec2(0.15 * sin(t * 6.0 + fl * 2.0) + fl * 5.3, -t * (9.0 + 4.0 * fl) - 0.02 * uBeatTime);
    vec2 id = floor(g);
    vec2 h = hash22(id + fl * 41.0 + floor(uCam.x * 53.0));
    float radius = (0.12 + 0.18 * h.y) * (1.0 + 0.12 * uKickPulse * (0.5 + h.x));
    vec2 c = 0.5 + (h - 0.5) * 0.36 + 0.03 * vec2(sin(uSceneTime * (0.5 + h.x) + h.y * 20.0), 0.0);
    vec4 bubble = glassBubble(fract(g) - c, radius, mix(aqua, lime, h.x), gloss);
    col = mix(col, col * 0.8 + bubble.rgb, bubble.a * step(0.4, h.x));
  }

  // Anamorphic sun flare streak and hexagonal/ring lens ghosts.
  vec2 ds = p - sun;
  col += mix(aqua, vec3(1.0), 0.55) * exp(-abs(ds.y) * 90.0) * exp(-abs(ds.x) * 2.2) * (0.35 + 0.45 * uBeat) * gloss;
  vec2 axis = -sun;
  for (int i = 1; i < 5; i++) {
    float fi = float(i);
    vec2 gc = sun + axis * (0.48 * fi);
    float gr = 0.026 + 0.022 * fi;
    float d = length(p - gc);
    float ghost = smoothstep(gr, gr * 0.82, d) * (0.45 + 0.55 * smoothstep(gr * 0.55, gr, d));
    float ring = exp(-sq((d - gr * 0.92) * 90.0)) * 0.4;
    col += mix(lime, aqua, fi / 4.0) * (ghost * 0.14 + ring * 0.18) * gloss * (0.85 + 0.35 * uBeat);
  }
  col *= 0.82 + 0.25 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Vectorhearts: 2000s Frutiger Metro and iPod-ad silhouette graphics. A vivid
 * neon gradient snaps hue on snare hits behind floral vector flourishes,
 * starburst rays, audio-triggered ink splatters and a high-contrast black
 * silhouette dancer with glowing white earbuds. Params: flourish, splatter,
 * dancer.
 */
const VECTORHEARTS = `${COMMON}
float vhCapsule(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float vhEllipse(vec2 p, vec2 r) {
  return (length(p / r) - 1.0) * min(r.x, r.y);
}
float vhSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float vhHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return length(p - vec2(0.25, 0.75)) - 0.35355;
  vec2 a = p - vec2(0.0, 1.0);
  vec2 b = p - 0.5 * max(p.x + p.y, 0.0);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
float vhBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float vhCurve(vec2 p, vec2 a, vec2 b, vec2 c, float r) {
  float d = 1e3;
  vec2 prev = a;
  for (int i = 1; i <= 5; i++) {
    float u = float(i) / 5.0;
    vec2 q = mix(mix(a, b, u), mix(b, c, u), u);
    d = min(d, vhCapsule(p, prev, q, r, r));
    prev = q;
  }
  return d;
}
// Articulated 2006 iPod-commercial silhouette dancer; returns vec2(bodyD, whiteGearD).
vec2 vhDancer(vec2 p, float beat, float kick, float snare) {
  float b = beat * PI;
  float hop = abs(sin(b)) * 0.032 + 0.01 * kick;
  float sway = sin(b * 0.5) * 0.042;
  float groove = sin(b);
  float alt = cos(b * 0.5);
  vec2 hip = vec2(sway, -0.07 + hop);
  vec2 chest = hip + vec2(0.022 * groove + 0.018 * alt, 0.205);
  vec2 headC = chest + vec2(0.018 * alt + 0.012 * snare, 0.13);

  // Athletic silhouette: V-tapered torso, shoulder line, wide pelvis and a short neck.
  float d = vhCapsule(p, hip + vec2(0.0, 0.075), chest, 0.050, 0.078);
  d = vhSmin(d, vhCapsule(p, chest + vec2(-0.070, 0.012), chest + vec2(0.072, 0.012), 0.032, 0.030), 0.022);
  d = vhSmin(d, vhCapsule(p, hip + vec2(-0.020, 0.040), hip + vec2(0.022, 0.040), 0.030, 0.028), 0.024);
  d = vhSmin(d, vhCapsule(p, chest + vec2(0.0, 0.020), headC - vec2(0.0, 0.046), 0.024, 0.020), 0.016);

  // Head: smooth skull under a knit beanie whose cuff overhangs the skull, with
  // a narrower dome and a pom on top. Symmetric, so it never reads as a limb.
  float headTilt = 0.16 * groove - 0.1 * alt;
  vec2 hp = rot(headTilt) * (p - headC);
  float head = vhEllipse(hp, vec2(0.048, 0.058));
  float cuff = vhEllipse(hp - vec2(0.0, 0.006), vec2(0.053, 0.017));
  float dome = max(vhEllipse(hp - vec2(0.0, 0.038), vec2(0.049, 0.036)), 0.014 - hp.y);
  float pom = length(hp - vec2(0.0, 0.084)) - 0.013;
  float hat = vhSmin(vhSmin(cuff, dome, 0.008), pom, 0.006);
  head = vhSmin(head, hat, 0.004);
  d = min(d, head);

  // Left arm: raised fist pump with a clear elbow bend, hand clear of the head.
  vec2 lSh = chest + vec2(-0.062, 0.020);
  vec2 lEl = lSh + vec2(-0.078 - 0.012 * groove, -0.040 + 0.018 * abs(groove));
  vec2 lHa = lEl + vec2(-0.008 + 0.016 * alt, 0.118 + 0.022 * kick);
  float lArm = vhSmin(vhCapsule(p, lSh, lEl, 0.028, 0.022), vhCapsule(p, lEl, lHa, 0.021, 0.016), 0.016);
  lArm = vhSmin(lArm, length(p - lHa) - 0.021, 0.010);
  d = vhSmin(d, lArm, 0.020);

  // Right arm: bent out confidently holding the white 2006 click-wheel music player.
  vec2 rSh = chest + vec2(0.064, 0.015);
  vec2 rEl = rSh + vec2(0.098 + 0.02 * alt, -0.052 + 0.028 * groove);
  vec2 rHa = rEl + vec2(0.058 + 0.02 * groove, 0.062 - 0.02 * alt);
  float rArm = vhSmin(vhCapsule(p, rSh, rEl, 0.028, 0.022), vhCapsule(p, rEl, rHa, 0.021, 0.016), 0.016);
  rArm = vhSmin(rArm, length(p - rHa) - 0.021, 0.01);
  d = vhSmin(d, rArm, 0.020);

  // Left leg: wide planted dance stance with bent knee and sneaker.
  vec2 lHip = hip + vec2(-0.040, -0.010);
  vec2 lKn = lHip + vec2(-0.092 - 0.02 * alt, -0.15 + 0.02 * hop);
  vec2 lFt = lKn + vec2(-0.052 + 0.02 * groove, -0.17);
  float lLeg = vhSmin(vhCapsule(p, lHip, lKn, 0.036, 0.028), vhCapsule(p, lKn, lFt, 0.028, 0.020), 0.018);
  lLeg = vhSmin(lLeg, vhCapsule(p, lFt, lFt + vec2(-0.048, -0.006), 0.022, 0.017), 0.01);
  d = vhSmin(d, lLeg, 0.020);

  // Right leg: grooving step/kick out on alternate beats.
  vec2 rHip = hip + vec2(0.042, -0.010);
  vec2 rKn = rHip + vec2(0.104 + 0.028 * groove, -0.13 + 0.045 * max(groove, 0.0));
  vec2 rFt = rKn + vec2(0.072 - 0.028 * alt, -0.17 + 0.05 * max(groove, 0.0));
  float rLeg = vhSmin(vhCapsule(p, rHip, rKn, 0.036, 0.028), vhCapsule(p, rKn, rFt, 0.028, 0.020), 0.018);
  rLeg = vhSmin(rLeg, vhCapsule(p, rFt, rFt + vec2(0.050, -0.008), 0.022, 0.017), 0.01);
  d = vhSmin(d, rLeg, 0.020);

  // White earbuds seated right at the left/right ear contour of the tilted head,
  // with downward-hanging Y-split cables and a gravity-draped U-loop to the player.
  mat2 headInv = rot(-headTilt);
  vec2 earL = headC + headInv * vec2(-0.046, -0.010);
  vec2 earR = headC + headInv * vec2(0.046, -0.010);
  vec2 stemL = earL + vec2(0.0, -0.016);
  vec2 stemR = earR + vec2(0.0, -0.016);
  float gear = min(length(p - earL) - 0.0085, length(p - earR) - 0.0085);
  gear = min(gear, min(vhCapsule(p, earL, stemL, 0.004, 0.0034), vhCapsule(p, earR, stemR, 0.004, 0.0034)));
  vec2 playerC = rHa + vec2(0.006, 0.012);
  float pTilt = -0.24 + 0.12 * groove;
  vec2 pp = rot(pTilt) * (p - playerC);
  gear = min(gear, vhBox(pp, vec2(0.021, 0.035), 0.006));
  // Cables drop straight past the jaw to the shoulders, then converge at the
  // sternum, so nothing crosses the neck or the face.
  vec2 yJoin = chest + vec2(0.0, -0.070);
  float jawY = chest.y + 0.010;
  vec2 ctrlL = vec2(earL.x - 0.002, jawY);
  vec2 ctrlR = vec2(earR.x + 0.002, jawY);
  vec2 jack = playerC + rot(-pTilt) * vec2(0.0, -0.035);
  // Shallow gravity sag between the sternum and the player's jack.
  vec2 sag = vec2(mix(yJoin.x, jack.x, 0.5) + 0.03 * sway, mix(yJoin.y, jack.y, 0.5) - 0.09 - 0.02 * hop);
  float cord = min(vhCurve(p, stemL, ctrlL, yJoin, 0.0033), vhCurve(p, stemR, ctrlR, yJoin, 0.0033));
  cord = min(cord, vhCurve(p, yJoin, sag, jack, 0.004));
  gear = min(gear, cord);
  return vec2(d, gear);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float aa = 1.6 / iResolution.y;
  float t = uSceneTime * 0.18 + 0.35 * uFlow;
  float beat = uBeatTime;
  float snarePop = smoothstep(0.08, 0.85, uSnare);

  // Snare-reactive 2000s neon gradient backdrop (iPod pink/lime/cyan/orange).
  float stepId = floor(uBarTime * 0.5 + uCam.x * 4.0);
  vec3 gA = mix(vec3(0.98, 0.12, 0.56), rich(uPalette[0], 0.92), 0.35);
  vec3 gB = mix(vec3(0.45, 0.95, 0.12), rich(uPalette[2], 0.92), 0.35);
  vec3 gC = mix(vec3(0.05, 0.84, 0.98), rich(uPalette[1], 0.92), 0.35);
  vec3 gD = mix(vec3(1.0, 0.52, 0.06), rich(uPalette[3], 0.92), 0.35);
  float slot = mod(stepId, 4.0);
  vec3 c1 = slot < 1.0 ? gA : slot < 2.0 ? gB : slot < 3.0 ? gC : gD;
  vec3 c2 = slot < 1.0 ? gD : slot < 2.0 ? gC : slot < 3.0 ? gA : gB;
  vec3 cSnare1 = slot < 1.0 ? gC : slot < 2.0 ? gA : slot < 3.0 ? gD : gB;
  vec3 cSnare2 = slot < 1.0 ? gB : slot < 2.0 ? gD : slot < 3.0 ? gB : gA;
  c1 = mix(c1, cSnare1, snarePop * 0.85);
  c2 = mix(c2, cSnare2, snarePop * 0.85);
  float gradAng = 0.55 + 0.7 * snarePop + 0.25 * sin(t);
  vec2 gp = rot(gradAng) * p;
  vec3 col = mix(c1, c2, smoothstep(-0.75, 0.75, gp.x + 0.35 * gp.y));
  col *= 0.96 - 0.16 * length(p);

  // Metro-grunge sunburst rays rotating smoothly behind the silhouette.
  vec2 burstC = vec2(-0.06 * sin(t * 0.6), -0.05);
  vec2 bp = p - burstC;
  float br = length(bp);
  float ba = atan(bp.y, bp.x) + t * 0.18 + 0.22 * snarePop;
  float rays = smoothstep(0.04, -0.04, sin(ba * 10.0));
  col = mix(col, col * 1.18 + vec3(0.1), rays * 0.45 * smoothstep(1.25, 0.1, br));

  // Diagonal metro halftone dot field in the grunge corners.
  vec2 hg = rot(0.45) * p * 34.0;
  float hMask = smoothstep(0.32, 0.85, length(p - vec2(-0.2, 0.15))) * smoothstep(0.35, 0.75, fbm3(p * 2.2 + vec2(t * 0.3, 0.0)));
  float dotR = mix(0.08, 0.38, hMask) * (0.75 + 0.4 * uMid);
  float halftone = smoothstep(dotR + 0.05, dotR - 0.05, length(fract(hg) - 0.5));
  col = mix(col, mix(vec3(0.03, 0.02, 0.05), vec3(1.0), step(0.5, slot * 0.5)), halftone * 0.26 * hMask);

  // Expanding floral vector flourishes & curling Vectorheart vines.
  float flourish = uParams[0];
  float bloom = (0.72 + 0.36 * uEnergy + 0.24 * uKickPulse) * mix(0.25, 1.18, flourish);
  if (flourish > 0.01) {
    // Concentric dashed graphic vector rings framing the dancer.
    float ring1 = abs(br - 0.37 * bloom) - 0.008;
    float ring2 = abs(br - 0.52 * bloom) - 0.005;
    float dash = step(0.32, fract(ba * 3.0 / TAU + t * 0.2));
    float ringMask = max(smoothstep(aa, -aa, ring1), smoothstep(aa, -aa, ring2) * dash);
    col = mix(col, vec3(1.0, 0.98, 0.95), ringMask * 0.78 * flourish);

    // Sweeping curling logarithmic spiral tendrils & floral lobes radiating outward.
    float vineInk = 0.0;
    float vineWhite = 0.0;
    for (int i = 0; i < 8; i++) {
      float fi = float(i);
      float a0 = fi * TAU / 8.0 + 0.32 + 0.18 * sin(t * 0.7 + fi);
      vec2 vp = rot(-a0) * bp;
      float reach = (0.42 + 0.16 * hash11(fi * 7.1 + uCam.z * 23.0)) * bloom;
      float x = vp.x;
      float curveY = 0.11 * sin(x * 7.2 - fi) * smoothstep(0.06, reach, x);
      float w = mix(0.02, 0.0045, clamp((x - 0.1) / max(reach - 0.1, 0.05), 0.0, 1.0));
      float stalk = abs(vp.y - curveY) - w;
      float inSpan = smoothstep(0.1, 0.15, x) * smoothstep(reach + 0.02, reach - 0.04, x);
      if (inSpan > 0.01) {
        float m = smoothstep(aa, -aa, stalk) * inSpan;
        if (mod(fi, 2.0) < 0.5) vineInk = max(vineInk, m);
        else vineWhite = max(vineWhite, m);
      }
      vec2 tip = vec2(reach, 0.11 * sin(reach * 7.2 - fi));
      vec2 tp = vp - tip;
      float tr = length(tp);
      float ta = atan(tp.y, tp.x);
      float spiral = abs(sin(tr * 60.0 - ta * 2.0 - t * 2.0)) * 0.014;
      float curl = smoothstep(0.095 * bloom, 0.015, tr) * smoothstep(0.0065, 0.002, spiral);
      if (mod(fi, 2.0) < 0.5) {
        float hs = (0.056 + 0.018 * uBeat) * mix(0.6, 1.15, flourish);
        float hd = vhHeart(rot(0.25 * sin(t + fi)) * tp / hs + vec2(0.0, 0.45)) * hs;
        float motif = smoothstep(aa, -aa, hd);
        vineWhite = max(vineWhite, smoothstep(aa, -aa, hd - 0.008) * (1.0 - motif));
        vineInk = max(vineInk, max(motif, curl * 0.9));
      } else {
        float pr = (0.052 + 0.018 * uMid) * mix(0.6, 1.15, flourish);
        float petal = length(tp) / (0.62 + 0.38 * abs(cos((ta + t * 0.5) * 2.5))) - pr;
        float motif = smoothstep(aa, -aa, petal);
        vineInk = max(vineInk, smoothstep(aa, -aa, petal - 0.007) * (1.0 - motif));
        vineWhite = max(vineWhite, max(motif, curl * 0.9));
      }
    }
    col = mix(col, vec3(1.0, 0.99, 0.97), vineWhite * 0.94);
    col = mix(col, vec3(0.02, 0.015, 0.03), vineInk * 0.95);
  }

  // Audio-triggered grunge ink splatters radiating outward around the silhouette.
  float splat = uParams[1];
  if (splat > 0.01) {
    float amp = (0.45 + 0.75 * uKickPulse + 0.45 * snarePop + 0.35 * uEnergy) * splat;
    float blotA = atan(bp.y, bp.x);
    float lobe = 0.14 + 0.06 * sin(blotA * 7.0 + uCam.x * TAU) + 0.045 * sin(blotA * 13.0 - uCam.y * TAU) + 0.05 * gnoise(vec2(blotA * 6.0, br * 7.0));
    float coreSplat = smoothstep(aa, -aa, br - lobe * (0.6 + 0.38 * amp));
    float droplets = 0.0;
    for (int k = 0; k < 2; k++) {
      float fk = float(k);
      vec2 sg = bp * (9.5 + 7.5 * fk) + vec2(fk * 5.3, uCam.z * 17.0);
      vec2 sid = floor(sg);
      vec2 sh = hash22(sid + fk * 31.0);
      vec2 dc = fract(sg) - 0.5 - (sh - 0.5) * 0.55;
      float rad = (0.08 + 0.24 * pow(max(sh.x, 1e-6), 2.0)) * clamp(amp * 1.15, 0.2, 1.35);
      vec2 rdir = normalize(bp + 1e-4);
      vec2 stretch = vec2(dot(dc, rdir) * 0.68, dot(dc, vec2(-rdir.y, rdir.x)) * 1.22);
      float dropM = smoothstep(rad + 0.04, rad - 0.04, length(stretch)) * step(0.56 - 0.18 * amp, sh.y);
      droplets = max(droplets, dropM * smoothstep(1.05, 0.18, br) * smoothstep(0.14, 0.28, br));
    }
    float inkMask = max(coreSplat * 0.75, droplets);
    col = mix(col, vec3(0.02, 0.015, 0.03), inkMask * smoothstep(0.0, 0.2, splat));
  }

  // High-contrast silhouette dancer with white earbuds & hanging U-loop cord.
  float dancerParam = uParams[2];
  if (dancerParam > 0.02) {
    float dScale = mix(0.62, 0.98, dancerParam);
    vec2 dp = (p - vec2(0.0, -0.02)) / dScale;
    if (abs(dp.x) < 0.55 && abs(dp.y) < 0.65) {
      vec2 res = vhDancer(dp, beat, uKickPulse, snarePop);
      float bodyD = res.x * dScale;
      float gearD = res.y * dScale;
      float bodyMask = smoothstep(aa, -aa, bodyD);
      float rim = smoothstep(0.011, 0.0, abs(bodyD)) * (0.25 + 0.75 * snarePop);
      col = mix(col, vec3(1.0, 0.99, 0.97), rim * 0.85);
      col = mix(col, vec3(0.012, 0.01, 0.018), bodyMask);
      float gearMask = smoothstep(aa, -aa, gearD);
      col = mix(col, vec3(1.2, 1.2, 1.25), gearMask);
    }
  }

  col += (hash21(fragCoord + fract(uSceneTime) * 73.0) - 0.5) * 0.025;
  col *= 0.86 + 0.24 * uEnergy;
  outColor = vec4(max(col, 0.0), 1.0);
}`;

/**
 * Pixel Plaza: a 2000s Flash virtual world (Habbo cutaway club room meets
 * Club Penguin icy town plaza). Quantised 2:1 pixel-art isometric tiles light
 * up on the beat while tiny low-FPS pixel penguins and blocky clubbers dance
 * in sync with the BPM and melody-triggered pixel speech bubbles pop up above
 * their heads. Params: crowd, chatter, disco.
 */
const PIXEL_PLAZA = `${COMMON}
const float PP_TW = 14.0;
const float PP_TH = 7.0;
const vec2 PP_AV_POS[12] = vec2[12](
  vec2(0.75, 0.75),
  vec2(3.5, 1.4),
  vec2(1.4, 3.5),
  vec2(2.5, 2.6),
  vec2(4.7, 1.9),
  vec2(1.9, 4.7),
  vec2(3.5, 3.4),
  vec2(5.5, 2.7),
  vec2(2.7, 5.5),
  vec2(4.6, 3.9),
  vec2(3.7, 4.9),
  vec2(4.9, 5.1)
);
// Priority order so low Crowd slider keeps the DJ and center dancers first.
const float PP_AV_RANK[12] = float[12](0.0, 4.0, 5.0, 2.0, 6.0, 7.0, 1.0, 10.0, 11.0, 3.0, 8.0, 9.0);

vec2 ppIso(vec2 uv, vec2 orig) {
  return orig + vec2((uv.x - uv.y) * PP_TW, -(uv.x + uv.y) * PP_TH);
}

// 3x5 bitmap font glyphs (row 0 = bottom, row 4 = top, bit 0 = left col).
int ppGlyph3x5(int id, int ry) {
  if (ry < 0 || ry > 4) return 0;
  // 0:H 1:I 2:! 3:L 4:O 5:Y 6:: 7:D
  if (id == 0) return ry == 2 ? 7 : 5;
  if (id == 1) return (ry == 0 || ry == 4) ? 7 : 2;
  if (id == 2) return ry == 1 ? 0 : 2;
  if (id == 3) return ry == 0 ? 7 : 1;
  if (id == 4) return (ry == 0 || ry == 4) ? 7 : 5;
  if (id == 5) return ry >= 3 ? 5 : 2;
  if (id == 6) return (ry == 1 || ry == 3) ? 2 : 0;
  if (id == 7) return (ry == 0 || ry == 4) ? 3 : 5;
  return 0;
}

// 5x5 pixel emotes (row 0 = bottom, row 4 = top, bit 0 = left col).
int ppIcon5x5(int id, int ry) {
  if (ry < 0 || ry > 4) return 0;
  if (id == 0) {
    // Heart
    if (ry == 0) return 4;
    if (ry == 1) return 14;
    if (ry == 2 || ry == 3) return 31;
    return 10;
  }
  if (id == 1) {
    // Beamed eighth note
    if (ry <= 1) return 27;
    if (ry <= 3) return 18;
    return 30;
  }
  // Single eighth note
  if (ry <= 1) return 14;
  if (ry == 2) return 4;
  if (ry == 3) return 20;
  return 12;
}

vec3 ppAvatarTint(float id) {
  float h = mod(id, 6.0);
  vec3 base = h < 1.0 ? vec3(0.12, 0.72, 0.98)
    : h < 2.0 ? vec3(0.98, 0.24, 0.62)
    : h < 3.0 ? vec3(0.32, 0.88, 0.34)
    : h < 4.0 ? vec3(1.0, 0.62, 0.12)
    : h < 5.0 ? vec3(0.64, 0.34, 0.98)
    : vec3(0.98, 0.84, 0.18);
  return mix(base, rich(pal(id * 0.19), 0.9), 0.28);
}

// Draw one pixel penguin (kind == 0) or blocky Habbo clubber (kind == 1).
// Returns rgb in xyz and coverage mask in w.
vec4 ppDrawAvatarBody(vec2 rel, int kind, int pose, float kickHop, vec3 tint, vec3 hatCol, bool hasHat, float facing) {
  vec3 ink = vec3(0.05, 0.06, 0.11);
  float hop = (pose == 1 ? 2.0 : (pose == 3 ? 1.0 : 0.0)) + kickHop;
  float lean = pose == 0 ? -1.0 : (pose == 2 ? 1.0 : 0.0);
  vec2 p = vec2(rel.x - lean * step(5.0, rel.y - hop), rel.y - hop);
  float ix = p.x;
  float iy = p.y;
  if (abs(ix) > 8.0 || iy < 0.0 || iy > 20.0) return vec4(0.0);

  if (kind == 0) {
    // Plump Club Penguin style pixel penguin.
    float ax = abs(ix);
    // Webbed orange feet (y = 0..1)
    float footShift = pose == 0 ? 1.0 : (pose == 2 ? -1.0 : 0.0);
    bool lFoot = iy >= 0.0 && iy <= 1.0 && ix >= -3.0 + footShift && ix <= -1.0 + footShift;
    bool rFoot = iy >= 0.0 && iy <= 1.0 && ix >= 1.0 - footShift && ix <= 3.0 - footShift;
    if (lFoot || rFoot) {
      return vec4(iy == 0.0 ? vec3(0.95, 0.48, 0.06) : vec3(1.0, 0.68, 0.14), 1.0);
    }

    // Flippers animated per pose.
    float lFlipY = pose == 1 ? 9.0 : (pose == 0 ? 8.0 : (pose == 3 ? 8.0 : 6.0));
    float rFlipY = pose == 1 ? 9.0 : (pose == 2 ? 8.0 : (pose == 3 ? 8.0 : 6.0));
    bool lFlip = (ix == -5.0 && abs(iy - lFlipY) <= 1.0) || (ix == -6.0 && iy == lFlipY + (pose == 1 ? 1.0 : 0.0));
    bool rFlip = (ix == 5.0 && abs(iy - rFlipY) <= 1.0) || (ix == 6.0 && iy == rFlipY + (pose == 1 ? 1.0 : 0.0));
    bool flipOut = (ix == -6.0 && abs(iy - lFlipY) <= 1.0) || (ix == -5.0 && abs(iy - lFlipY) == 2.0)
      || (ix == 6.0 && abs(iy - rFlipY) <= 1.0) || (ix == 5.0 && abs(iy - rFlipY) == 2.0);
    if (lFlip || rFlip) return vec4(tint * 0.85, 1.0);

    // Round pear body (y = 2..14)
    float bw = iy >= 2.0 && iy <= 8.0 ? 4.0 : (iy >= 9.0 && iy <= 13.0 ? 3.0 : (iy == 14.0 ? 2.0 : -1.0));
    bool inBody = bw >= 0.0 && ax <= bw;
    bool onEdge = (bw >= 0.0 && ax == bw + 1.0)
      || (iy == 1.0 && ax <= 3.0)
      || (iy == 15.0 && ax <= 2.0)
      || (iy == 9.0 && ax == 4.0)
      || (iy == 14.0 && ax == 3.0);

    // Hat / beanie / propeller cap (y = 14..18)
    if (hasHat) {
      if (iy == 15.0 && ax <= 3.0) return vec4(hatCol, 1.0);
      if (iy == 16.0 && ax <= 2.0) return vec4(hatCol * 1.15, 1.0);
      if (iy == 17.0 && ix == 0.0) return vec4(vec3(1.0, 0.96, 0.88), 1.0);
      if (iy == 17.0 && abs(ix) == 1.0 && (pose == 1 || pose == 3)) return vec4(vec3(1.0, 0.85, 0.2), 1.0);
      if ((iy == 15.0 && ax == 4.0) || (iy == 16.0 && ax == 3.0) || (iy == 17.0 && ax == 1.0) || (iy == 18.0 && ix == 0.0)) return vec4(ink, 1.0);
    }

    if (inBody) {
      // Cute big Club Penguin eyes & orange beak
      if (iy == 12.0 && (ix == -2.0 || ix == 2.0)) return vec4(vec3(0.98, 0.99, 1.0), 1.0);
      if (iy == 12.0 && (ix == -1.0 || ix == 1.0)) return vec4(ink, 1.0);
      if (iy == 13.0 && (ix == -2.0 || ix == -1.0 || ix == 1.0 || ix == 2.0)) return vec4(vec3(0.98, 0.99, 1.0), 1.0);
      if (iy == 10.0 && ax <= 1.0) return vec4(vec3(1.0, 0.62, 0.1), 1.0);
      if (iy == 11.0 && ix == 0.0) return vec4(vec3(1.0, 0.74, 0.2), 1.0);
      // White snow belly
      if (iy >= 3.0 && iy <= 8.0 && ax <= (iy >= 4.0 && iy <= 7.0 ? 2.0 : 1.0)) {
        return vec4(vec3(0.95, 0.98, 1.0) * (iy == 3.0 ? 0.88 : 1.0), 1.0);
      }
      // Slight 2-tone isometric shading (lighter left, richer right)
      float shade = ix < 0.0 ? 1.08 : (ix > 2.0 ? 0.78 : 0.96);
      return vec4(tint * shade, 1.0);
    }
    if (onEdge || flipOut) return vec4(ink, 1.0);
    return vec4(0.0);
  }

  // Blocky Habbo Hotel style pixel clubber.
  float ax = abs(ix);
  float stepOff = pose == 0 ? 1.0 : (pose == 2 ? -1.0 : 0.0);
  // Sneakers & trousers (y = 0..4)
  bool lLeg = iy >= 0.0 && iy <= 4.0 && ix >= -2.0 && ix <= -1.0;
  bool rLeg = iy >= 0.0 && iy <= 4.0 && ix >= 1.0 && ix <= 2.0;
  if (lLeg || rLeg) {
    if (iy == 0.0 || (iy == 1.0 && ((lLeg && stepOff > 0.0) || (rLeg && stepOff < 0.0)))) {
      return vec4(vec3(0.94, 0.96, 1.0), 1.0);
    }
    return vec4(vec3(0.16, 0.22, 0.36) * (ix < 0.0 ? 1.15 : 0.85), 1.0);
  }
  if (iy >= 0.0 && iy <= 4.0 && (ix == -3.0 || ix == 0.0 || ix == 3.0)) return vec4(ink, 1.0);

  // Arms swinging on the beat (y = 5..10)
  float lArmY = pose == 1 ? 10.0 : (pose == 0 ? 9.0 : 6.0);
  float rArmY = pose == 1 ? 10.0 : (pose == 2 ? 9.0 : 6.0);
  vec3 skin = vec3(0.98, 0.82, 0.68);
  bool lArm = (ix == -4.0 && iy >= min(lArmY, 8.0) && iy <= max(lArmY, 8.0)) || (ix == -5.0 && iy == lArmY);
  bool rArm = (ix == 4.0 && iy >= min(rArmY, 8.0) && iy <= max(rArmY, 8.0)) || (ix == 5.0 && iy == rArmY);
  if (lArm || rArm) {
    bool hand = (lArm && iy == lArmY && ix == -5.0) || (rArm && iy == rArmY && ix == 5.0);
    return vec4(hand ? skin : tint * 0.85, 1.0);
  }

  // Blocky shirt/hoodie torso (y = 5..10, x = -3..3)
  if (iy >= 5.0 && iy <= 10.0 && ax <= 3.0) {
    if (ax == 3.0) return vec4(ink, 1.0);
    if (iy == 10.0 && ax <= 2.0) return vec4(tint * 0.68, 1.0);
    if (iy == 7.0 && ax <= 1.0) return vec4(vec3(1.0, 0.98, 0.92), 1.0);
    float shade = ix < 0.0 ? 1.08 : 0.88;
    return vec4(tint * shade, 1.0);
  }

  // Blocky Habbo head (y = 11..16, x = -3..3) & chunky hair/cap (y = 15..18)
  if (iy >= 11.0 && iy <= 16.0 && ax <= 3.0) {
    if (ax == 3.0) return vec4(ink, 1.0);
    if (iy >= 15.0) return vec4(hatCol * (ix < 0.0 ? 1.12 : 0.86), 1.0);
    if (iy == 13.0 && (ix == -1.0 + facing || ix == 1.0 + facing)) return vec4(ink, 1.0);
    if (iy == 12.0 && ix == facing) return vec4(vec3(0.86, 0.42, 0.46), 1.0);
    return vec4(skin * (ix < 0.0 ? 1.04 : 0.92), 1.0);
  }
  if (iy == 17.0 && ax <= 2.0) return vec4(hatCol * 1.15, 1.0);
  if ((iy == 17.0 && ax == 3.0) || (iy == 18.0 && ax <= 2.0) || (iy == 11.0 && ax == 3.0)) return vec4(ink, 1.0);
  return vec4(0.0);
}

vec4 ppDrawAvatar(vec2 rel, int kind, int pose, float kickHop, vec3 tint, vec3 hatCol, bool hasHat, float facing) {
  vec4 body = ppDrawAvatarBody(rel, kind, pose, kickHop, tint, hatCol, hasHat, facing);
  if (body.a > 0.5) return body;
  float shD = (rel.x * rel.x) / 20.0 + (rel.y * rel.y) / 4.5;
  if (shD <= 1.0 && rel.y <= 1.0 && rel.y >= -1.0) return vec4(0.04, 0.07, 0.14, 0.35);
  return vec4(0.0);
}

// Crisp Habbo/Club Penguin pixel speech bubble with 1px border, tail, and bitmap glyphs.
vec4 ppDrawBubble(vec2 rel, int msgId) {
  // Bubble box: x in [-11, 11], y in [3, 13]; pointer tail at y = 0..2.
  float ax = abs(rel.x);
  float y = rel.y;
  if (ax > 11.0 || y < 0.0 || y > 13.0) return vec4(0.0);
  vec3 ink = vec3(0.06, 0.08, 0.14);
  vec3 fill = vec3(0.97, 0.99, 1.0);
  vec3 rim = vec3(0.76, 0.87, 0.96);

  // Pointer tail
  if (y < 3.0) {
    float tw = y;
    if (ax == tw) return vec4(ink, 1.0);
    if (ax < tw) return vec4(fill, 1.0);
    return vec4(0.0);
  }
  // Rounded 1px corners
  if ((y == 3.0 || y == 13.0) && ax == 11.0) return vec4(0.0);
  bool border = (y == 3.0 && ax >= 2.0) || y == 13.0 || ax == 11.0 || ((y == 4.0 || y == 12.0) && ax == 10.0);
  if (border) return vec4(ink, 1.0);

  vec3 col = y == 4.0 ? rim : fill;
  int gy = int(y) - 6;
  if (gy >= 0 && gy <= 4) {
    if (msgId == 0) {
      // Two music notes
      int x1 = int(rel.x) + 6;
      int x2 = int(rel.x) - 1;
      if (x1 >= 0 && x1 <= 4 && ((ppIcon5x5(1, gy) >> x1) & 1) == 1) col = vec3(0.05, 0.56, 0.95);
      if (x2 >= 0 && x2 <= 4 && ((ppIcon5x5(2, gy) >> x2) & 1) == 1) col = vec3(0.72, 0.18, 0.95);
    } else if (msgId == 1) {
      // "HI!"
      int x0 = int(rel.x) + 5;
      int x1 = int(rel.x) + 1;
      int x2 = int(rel.x) - 3;
      if (x0 >= 0 && x0 <= 2 && ((ppGlyph3x5(0, gy) >> x0) & 1) == 1) col = ink;
      if (x1 >= 0 && x1 <= 2 && ((ppGlyph3x5(1, gy) >> x1) & 1) == 1) col = ink;
      if (x2 >= 0 && x2 <= 2 && ((ppGlyph3x5(2, gy) >> x2) & 1) == 1) col = vec3(0.95, 0.18, 0.48);
    } else if (msgId == 2) {
      // Two hearts
      int x1 = int(rel.x) + 6;
      int x2 = int(rel.x) - 1;
      if (x1 >= 0 && x1 <= 4 && ((ppIcon5x5(0, gy) >> x1) & 1) == 1) col = vec3(0.98, 0.16, 0.52);
      if (x2 >= 0 && x2 <= 4 && ((ppIcon5x5(0, gy) >> x2) & 1) == 1) col = vec3(0.98, 0.16, 0.52);
    } else if (msgId == 3) {
      // ":D"
      int x0 = int(rel.x) + 4;
      int x1 = int(rel.x);
      if (x0 >= 0 && x0 <= 2 && ((ppGlyph3x5(6, gy) >> x0) & 1) == 1) col = vec3(0.92, 0.45, 0.05);
      if (x1 >= 0 && x1 <= 2 && ((ppGlyph3x5(7, gy) >> x1) & 1) == 1) col = vec3(0.92, 0.45, 0.05);
    } else if (msgId == 4) {
      // "LOL"
      int x0 = int(rel.x) + 5;
      int x1 = int(rel.x) + 1;
      int x2 = int(rel.x) - 3;
      if (x0 >= 0 && x0 <= 2 && ((ppGlyph3x5(3, gy) >> x0) & 1) == 1) col = vec3(0.1, 0.46, 0.88);
      if (x1 >= 0 && x1 <= 2 && ((ppGlyph3x5(4, gy) >> x1) & 1) == 1) col = vec3(0.1, 0.46, 0.88);
      if (x2 >= 0 && x2 <= 2 && ((ppGlyph3x5(3, gy) >> x2) & 1) == 1) col = vec3(0.1, 0.46, 0.88);
    } else {
      // "YO!"
      int x0 = int(rel.x) + 5;
      int x1 = int(rel.x) + 1;
      int x2 = int(rel.x) - 3;
      if (x0 >= 0 && x0 <= 2 && ((ppGlyph3x5(5, gy) >> x0) & 1) == 1) col = vec3(0.14, 0.62, 0.34);
      if (x1 >= 0 && x1 <= 2 && ((ppGlyph3x5(4, gy) >> x1) & 1) == 1) col = vec3(0.14, 0.62, 0.34);
      if (x2 >= 0 && x2 <= 2 && ((ppGlyph3x5(2, gy) >> x2) & 1) == 1) col = vec3(0.96, 0.56, 0.08);
    }
  }
  return vec4(col, 1.0);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  float asp = iResolution.x / iResolution.y;
  float vh = 180.0;
  float vw = floor(vh * asp + 0.5);
  vec2 vp = floor(fragCoord / iResolution.xy * vec2(vw, vh));
  vec2 orig = vec2(floor(vw * 0.5), 116.0);
  vec2 q = vp - orig;
  float lowT = floor((uSceneTime + 0.45 * uFlow) * 6.0) / 6.0;
  float beatTick = floor(uBeatTime * 2.0);
  float disco = uParams[2];
  vec3 ink = vec3(0.05, 0.07, 0.13);

  // 1. Stepped winter twilight Flash sky + snowy igloo horizon.
  float skyY = clamp(vp.y / vh, 0.0, 1.0);
  float band = floor(skyY * 14.0) / 14.0;
  vec3 skyTop = vec3(0.05, 0.10, 0.26);
  vec3 skyMid = mix(vec3(0.12, 0.34, 0.66), rich(uPalette[0], 0.8), 0.25);
  vec3 skyLow = mix(vec3(0.32, 0.68, 0.88), rich(uPalette[1], 0.8), 0.28);
  vec3 col = band > 0.52
    ? mix(skyMid, skyTop, (band - 0.52) / 0.48)
    : mix(skyLow, skyMid, band / 0.52);

  // Pixel aurora ribbon in upper sky.
  float aurWave = 148.0 + floor(10.0 * sin(vp.x * 0.045 + lowT * 0.6) + 5.0 * cos(vp.x * 0.09 - lowT * 0.4));
  float aurBand = smoothstep(14.0, 0.0, abs(vp.y - aurWave));
  col += mix(vec3(0.14, 0.92, 0.72), rich(uPalette[2], 0.9), 0.4) * floor(aurBand * 4.0) * 0.07 * (0.6 + 0.5 * uEnergy);

  // Twinkling pixel stars & crescent moon.
  vec2 sc = floor(vp / 10.0);
  vec2 sh = hash22(sc + floor(uCam.xy * 17.0));
  if (sh.x > 0.72 && vp.y > 95.0) {
    vec2 sp = floor(sc * 10.0 + 2.0 + sh * 6.0);
    vec2 sd = abs(vp - sp);
    float tw = mod(floor(uBeatTime + sh.y * 8.0), 4.0) < 1.0 ? 1.0 : 0.0;
    if ((sd.x == 0.0 && sd.y == 0.0) || (tw > 0.5 && sd.x + sd.y == 1.0)) {
      col = mix(vec3(0.92, 0.97, 1.0), vec3(1.15, 1.08, 0.75), tw);
    }
  }
  vec2 moonC = vec2(floor(vw * 0.14), 156.0);
  float md = length(vp - moonC);
  float mc = length(vp - (moonC + vec2(3.0, 2.0)));
  if (md <= 8.5 && mc >= 7.5) col = vec3(1.1, 1.06, 0.85);

  // Distant pixelated snowy hills & tiny Club Penguin igloo domes on the wings.
  float hillH = 54.0 + floor(11.0 * sin(vp.x * 0.035 + 0.9) + 6.0 * cos(vp.x * 0.08));
  if (vp.y <= hillH) {
    col = vp.y >= hillH - 2.0 ? vec3(0.88, 0.96, 1.0) : mix(vec3(0.56, 0.78, 0.92), vec3(0.36, 0.58, 0.78), clamp((hillH - vp.y) / 45.0, 0.0, 1.0));
  }
  for (int ig = 0; ig < 2; ig++) {
    vec2 ic = vec2(ig == 0 ? floor(vw * 0.12) : floor(vw * 0.88), 58.0);
    vec2 ip = vp - ic;
    if (ip.y >= 0.0 && length(ip * vec2(1.0, 1.25)) <= 13.0) {
      float edge = length(ip * vec2(1.0, 1.25));
      if (edge > 11.8) col = ink;
      else if (abs(ip.x) <= 2.0 && ip.y <= 5.0) col = vec3(1.08, 0.86, 0.34) * (0.85 + 0.25 * uBeat);
      else col = ip.x < 0.0 ? vec3(0.86, 0.96, 1.0) : vec3(0.68, 0.86, 0.96);
    }
  }

  // 2. Isometric room cutaway back walls (left wall v = 0..7, right wall u = 0..7).
  float wallH = 44.0;
  float leftV = -q.x / PP_TW;
  float leftBase = orig.y - leftV * PP_TH;
  float rightU = q.x / PP_TW;
  float rightBase = orig.y - rightU * PP_TH;
  bool inLeftWall = q.x <= 0.0 && leftV >= 0.0 && leftV <= 7.0 && vp.y >= leftBase && vp.y <= leftBase + wallH;
  bool inRightWall = q.x >= 0.0 && rightU >= 0.0 && rightU <= 7.0 && vp.y >= rightBase && vp.y <= rightBase + wallH;

  if (inLeftWall) {
    float h = vp.y - leftBase;
    bool outline = h >= wallH - 1.0 || leftV >= 6.92 || q.x == 0.0;
    bool snowCap = h >= wallH - 4.0 && !outline;
    if (outline) {
      col = ink;
    } else if (snowCap) {
      col = vec3(0.88, 0.96, 1.0);
    } else {
      // Frosted brick wallpaper
      float brick = mod(floor(h / 5.0) + floor(leftV * 2.0), 2.0);
      col = mix(vec3(0.24, 0.38, 0.58), vec3(0.29, 0.44, 0.65), brick * 0.5);
      if (h < 5.0) col = vec3(0.18, 0.29, 0.46);
      // Two frosted winter windows
      bool win1 = leftV >= 1.4 && leftV <= 3.2 && h >= 13.0 && h <= 34.0;
      bool win2 = leftV >= 4.4 && leftV <= 6.2 && h >= 13.0 && h <= 34.0;
      if (win1 || win2) {
        float wv = win1 ? leftV - 1.4 : leftV - 4.4;
        bool frame = wv < 0.15 || wv > 1.65 || h < 15.0 || h > 32.0 || abs(wv - 0.9) < 0.09 || abs(h - 23.5) < 1.0;
        if (frame) col = vec3(0.12, 0.18, 0.30);
        else {
          col = mix(vec3(0.32, 0.68, 0.92), vec3(0.12, 0.26, 0.54), (h - 15.0) / 17.0);
          if (abs((h - 18.0) - wv * 7.0) < 1.5) col += vec3(0.28, 0.36, 0.42);
        }
      }
    }
  } else if (inRightWall) {
    float h = vp.y - rightBase;
    bool outline = h >= wallH - 1.0 || rightU >= 6.92;
    bool snowCap = h >= wallH - 4.0 && !outline;
    if (outline) {
      col = ink;
    } else if (snowCap) {
      col = vec3(0.76, 0.89, 0.97);
    } else {
      float brick = mod(floor(h / 5.0) + floor(rightU * 2.0), 2.0);
      col = mix(vec3(0.17, 0.28, 0.45), vec3(0.21, 0.33, 0.52), brick * 0.5);
      if (h < 5.0) col = vec3(0.13, 0.21, 0.35);
      // Club LED equalizer screen on right wall
      if (rightU >= 1.0 && rightU <= 3.8 && h >= 10.0 && h <= 34.0) {
        bool frame = rightU < 1.15 || rightU > 3.65 || h < 12.0 || h > 32.0;
        if (frame) {
          col = vec3(0.08, 0.11, 0.19);
        } else {
          col = vec3(0.04, 0.06, 0.12);
          float bx = (rightU - 1.15) / 2.5 * 7.0;
          float bIdx = floor(bx);
          float inBar = step(0.18, fract(bx)) * step(fract(bx), 0.86);
          float seg = (h - 12.0) / 20.0;
          float lvl = bIdx < 1.5 ? (0.32 + 0.65 * uKickPulse)
            : bIdx < 3.5 ? (0.28 + 0.62 * uMid + 0.2 * uSnare)
            : bIdx < 5.5 ? (0.25 + 0.58 * uAir + 0.25 * uBeat)
            : (0.3 + 0.55 * uEnergy);
          lvl = clamp(lvl * (0.65 + 0.45 * disco), 0.12, 0.98);
          if (inBar > 0.5 && seg <= lvl && mod(floor(h), 2.0) < 1.0) {
            vec3 eqCol = seg < 0.45 ? vec3(0.18, 1.05, 0.52) : (seg < 0.75 ? vec3(1.15, 0.92, 0.16) : vec3(1.25, 0.22, 0.64));
            col = mix(eqCol, rich(pal(bIdx * 0.15 + 0.2), 0.95) * 1.15, 0.35);
          }
        }
      }
      // Frosted right window
      if (rightU >= 4.4 && rightU <= 6.2 && h >= 13.0 && h <= 34.0) {
        float wu = rightU - 4.4;
        bool frame = wu < 0.15 || wu > 1.65 || h < 15.0 || h > 32.0 || abs(wu - 0.9) < 0.09 || abs(h - 23.5) < 1.0;
        if (frame) col = vec3(0.09, 0.14, 0.24);
        else col = mix(vec3(0.24, 0.54, 0.78), vec3(0.09, 0.20, 0.44), (h - 15.0) / 17.0);
      }
    }
  }

  // 3. Isometric 7x7 plaza floor + 3D cutaway ice slab beneath front edges.
  float u = 0.5 * (q.x / PP_TW - q.y / PP_TH);
  float v = 0.5 * (-q.x / PP_TW - q.y / PP_TH);
  bool onFloor = u >= 0.0 && u < 7.0 && v >= 0.0 && v < 7.0;

  // Cutaway floor slab faces below front edges (u = 7 or v = 7).
  float slabD = 10.0;
  float frontLeftY = orig.y - (7.0 + (7.0 + q.x / PP_TW)) * PP_TH;
  float frontRightY = orig.y - (7.0 + (7.0 - q.x / PP_TW)) * PP_TH;
  if (!onFloor && q.x <= 0.0 && q.x >= -7.0 * PP_TW && vp.y <= frontLeftY && vp.y >= frontLeftY - slabD) {
    float dy = frontLeftY - vp.y;
    bool rim = dy <= 1.0 || dy >= slabD - 1.0 || q.x == 0.0 || q.x <= -7.0 * PP_TW + 1.0;
    col = rim ? ink : (dy <= 3.0 ? vec3(0.84, 0.94, 1.0) : vec3(0.32, 0.46, 0.64));
  } else if (!onFloor && q.x > 0.0 && q.x <= 7.0 * PP_TW && vp.y <= frontRightY && vp.y >= frontRightY - slabD) {
    float dy = frontRightY - vp.y;
    bool rim = dy <= 1.0 || dy >= slabD - 1.0 || q.x >= 7.0 * PP_TW - 1.0;
    col = rim ? ink : (dy <= 3.0 ? vec3(0.72, 0.85, 0.96) : vec3(0.20, 0.30, 0.46));
  }

  if (onFloor) {
    vec2 tid = floor(vec2(u, v));
    vec2 tf = fract(vec2(u, v));
    bool outerBorder = u < 0.09 || v < 0.09 || u > 6.91 || v > 6.91;
    bool tileLine = tf.x < 0.07 || tf.y < 0.07;
    bool isDance = tid.x >= 1.0 && tid.x <= 5.0 && tid.y >= 1.0 && tid.y <= 5.0;

    if (outerBorder) {
      col = ink;
    } else if (!isDance) {
      // Snowy icy plaza perimeter tiles.
      float chk = mod(tid.x + tid.y, 2.0);
      col = mix(vec3(0.68, 0.86, 0.96), vec3(0.80, 0.93, 0.99), chk);
      if (tileLine) col *= 0.78;
    } else {
      // Reactive Habbo Club LED dance floor (5x5 inner tiles).
      float mode = mod(floor(uBarTime * 0.25 + uCam.z * 3.0), 3.0);
      float onTile = 0.0;
      if (mode < 1.0) {
        onTile = mod(tid.x + tid.y + floor(uBeatTime), 2.0);
      } else if (mode < 2.0) {
        float ring = max(abs(tid.x - 3.0), abs(tid.y - 3.0));
        onTile = step(abs(ring - mod(beatTick, 3.0)), 0.5);
      } else {
        onTile = step(0.5, mod(floor((tid.x + tid.y) * 0.5 + beatTick * 0.5), 2.0));
      }
      float dropFlare = exp(-uSinceDrop * 1.4);
      float lit = clamp(onTile * (0.45 + 0.55 * disco) + 0.45 * dropFlare, 0.0, 1.0);
      vec3 tileHue = mix(
        rich(pal((tid.x * 0.17 + tid.y * 0.23) + floor(uBarTime) * 0.13), 0.95),
        vec3(0.18, 0.92, 0.98),
        0.22);
      vec3 offTile = mix(vec3(0.18, 0.27, 0.42), vec3(0.24, 0.36, 0.54), mod(tid.x + tid.y, 2.0));
      col = mix(offTile, tileHue * (0.95 + 0.32 * uKickPulse + 0.22 * uEnergy), lit);
      // Crisp pixel bevel highlight on tile top-left inside edge.
      if (tf.x > 0.07 && tf.x < 0.18 && tf.y > 0.07 && tf.y < 0.9) col *= 1.15;
      if (tileLine) col = vec3(0.08, 0.11, 0.20);
    }

    // Twinkling disco ball pixel spots drifting over the floor.
    if (disco > 0.05) {
      vec2 spCell = floor(vec2(u, v) * 2.5 + vec2(lowT * 0.6, -lowT * 0.4));
      vec2 spH = hash22(spCell + 19.3);
      vec2 spF = fract(vec2(u, v) * 2.5 + vec2(lowT * 0.6, -lowT * 0.4));
      if (spH.x > 0.84 && length(spF - 0.5) < 0.16) {
        col += vec3(0.85, 0.95, 1.15) * disco * (0.35 + 0.55 * uAir + 0.35 * uBeat);
      }
    }
  }

  // 4. Hanging pixel disco ball at top center.
  vec2 ballC = vec2(orig.x, 152.0);
  if (vp.x == ballC.x && vp.y > ballC.y + 7.0 && vp.y <= vh) col = vec3(0.55, 0.68, 0.84);
  vec2 bp = vp - ballC;
  float br = length(bp);
  if (br <= 7.5) {
    if (br > 6.5) col = ink;
    else {
      float facet = mod(floor((bp.x + floor(uBeatTime * 2.0)) / 2.0) + floor(bp.y / 2.0), 2.0);
      float hi = step(length(bp - vec2(-2.0, 2.0)), 2.5);
      vec3 glint = mix(vec3(0.45, 0.62, 0.82), vec3(1.1, 1.18, 1.32), facet);
      col = mix(glint, rich(pal(bp.x * 0.12 + uBarTime * 0.25), 0.95) * 1.2, 0.35 * disco) + vec3(0.6) * hi * (0.5 + 0.5 * uBeat);
    }
  }

  // 5. Low-FPS BPM-synced pixel avatars in strict painter's order (DJ behind booth, then crowd).
  float crowdCount = mix(4.0, 12.0, uParams[0]);
  float kickHop = step(0.55, uKickPulse);
  for (int i = 0; i < 12; i++) {
    // Draw DJ booth immediately after avatar 0 (the DJ penguin) so the DJ stands behind the decks.
    if (i == 1) {
      vec2 djPos = ppIso(vec2(1.3, 1.3), orig);
      vec2 djp = vp - floor(djPos);
      if (abs(djp.x) <= 13.0 && djp.y >= -1.0 && djp.y <= 12.0) {
        if (djp.y >= 0.0 && djp.y <= 9.0 && abs(djp.x) <= 12.0) {
          bool edge = abs(djp.x) == 12.0 || djp.y == 0.0 || djp.y == 9.0;
          if (edge) col = ink;
          else if (djp.y >= 7.0) col = vec3(0.76, 0.88, 0.98);
          else {
            col = djp.x < 0.0 ? vec3(0.20, 0.26, 0.40) : vec3(0.14, 0.19, 0.31);
            if (djp.y >= 2.0 && djp.y <= 5.0 && abs(abs(djp.x) - 6.0) <= 2.0) {
              float cone = length(vec2(abs(djp.x) - 6.0, djp.y - 3.5));
              col = cone < 1.3 ? vec3(0.95, 0.25, 0.62) * (0.7 + 0.7 * uKickPulse) : vec3(0.08, 0.10, 0.16);
            }
          }
        }
        if (djp.y >= 10.0 && djp.y <= 11.0 && abs(abs(djp.x) - 5.0) <= 3.0) {
          col = djp.y == 11.0 ? vec3(0.14, 0.88, 0.98) * (0.75 + 0.45 * uBeat) : ink;
        }
      }
    }
    if (PP_AV_RANK[i] >= crowdCount) continue;
    float fi = float(i);
    vec2 base = floor(ppIso(PP_AV_POS[i], orig));
    vec2 rel = vp - base;
    if (abs(rel.x) > 8.0 || rel.y < -2.0 || rel.y > 22.0) continue;

    int kind = (i == 0 || i == 2 || i == 4 || i == 6 || i == 8 || i == 10) ? 0 : 1;
    float seed = fi + floor(uCam.x * 11.0);
    float phase = floor(hash11(seed * 7.3) * 4.0);
    int pose = int(mod(beatTick + phase, 4.0));
    vec3 tint = ppAvatarTint(seed);
    vec3 hatCol = ppAvatarTint(seed + 2.5);
    bool hasHat = hash11(seed * 13.1) > 0.32 || i == 0;
    float facing = PP_AV_POS[i].x > PP_AV_POS[i].y ? -1.0 : 1.0;
    vec4 av = ppDrawAvatar(rel, kind, pose, kickHop, tint, hatCol, hasHat, facing);
    if (av.a > 0.01) col = mix(col, av.rgb, av.a);
  }

  // 7. Melody-triggered pixel speech bubbles (drawn cleanly over all avatars).
  float chatter = uParams[1];
  if (chatter > 0.02) {
    float melody = clamp(uMid * 0.85 + uAir * 0.55 + uSnare * 0.35, 0.0, 1.5);
    for (int s = 0; s < 3; s++) {
      float fs = float(s);
      float gate = s == 0 ? mix(0.45, 0.05, chatter) : (s == 1 ? mix(0.75, 0.22, chatter) : mix(1.05, 0.42, chatter));
      if (melody < gate && !(s == 0 && uEnergy > 0.22 && chatter > 0.2)) continue;
      float win = floor(uBeatTime * 0.5 + fs * 0.37);
      float age = fract(uBeatTime * 0.5 + fs * 0.37);
      if (age > 0.90) continue;
      int pick = int(mod(floor(hash11(win * 11.7 + fs * 29.3 + uCam.y * 13.0) * 12.0), 12.0));
      // Pick one of the visible avatars by wrapping into active crowd.
      int chosen = 6;
      int seen = 0;
      int targetRank = int(mod(float(pick), max(floor(crowdCount), 1.0)));
      for (int k = 0; k < 12; k++) {
        if (PP_AV_RANK[k] < crowdCount) {
          if (seen == targetRank) { chosen = k; break; }
          seen++;
        }
      }
      vec2 avBase = floor(ppIso(PP_AV_POS[chosen], orig));
      float rise = floor(min(age * 5.0, 1.0) * 2.0);
      vec2 bRel = vp - (avBase + vec2(0.0, 19.0 + rise));
      if (abs(bRel.x) > 11.0 || bRel.y < 0.0 || bRel.y > 13.0) continue;
      int msgId = int(mod(floor(hash11(win * 5.9 + fs * 17.1 + float(chosen)) * 6.0), 6.0));
      vec4 bub = ppDrawBubble(bRel, msgId);
      if (bub.a > 0.5) col = bub.rgb;
    }
  }

  // 8. Low-FPS falling pixel snow across the plaza.
  for (int layer = 0; layer < 2; layer++) {
    float cell = layer == 0 ? 18.0 : 28.0;
    float fall = floor(lowT * (layer == 0 ? 7.0 : 12.0));
    vec2 fp = vp + vec2(floor(sin(lowT * 0.5 + float(layer)) * 3.0), fall);
    vec2 fc = floor(fp / cell);
    vec2 fh = hash22(fc + float(layer) * 41.0);
    if (fh.x > 0.62) {
      vec2 sf = floor(fract(fp / cell) * cell);
      vec2 sp = floor(fh * (cell - 3.0)) + 1.0;
      if (sf.x == sp.x && sf.y == sp.y) {
        col = mix(col, vec3(0.95, 0.99, 1.05), layer == 0 ? 0.55 : 0.85);
      }
    }
  }

  col *= 0.90 + 0.18 * uEnergy;
  outColor = vec4(max(col, 0.0), 1.0);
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
    params: [param('Size', 0.55), param('Petals', 0.5), param('Glow', 0.6)],
    source: BLOOM3D,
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
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Bubbles', 0.4), param('Ribbons', 0.6), param('Gloss', 0.6), param('EQ', 0.55)],
    source: AERO,
  },
  {
    id: 'vectorhearts',
    name: 'Vectorhearts',
    tags: ['GROOVE', 'DROP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Flourish', 0.65), param('Splatter', 0.55), param('Dancer', 0.7)],
    source: VECTORHEARTS,
  },
  {
    id: 'pixel-plaza',
    name: 'Pixel Plaza',
    tags: ['GROOVE', 'BUILDUP', 'DROP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Crowd', 0.65), param('Chatter', 0.65), param('Disco', 0.6)],
    source: PIXEL_PLAZA,
  },
];
