/**
 * Inner Landscape: three night landscapes in a biospiritual, photographic
 * register. Ordinary suburban nature turned uncanny by white light: a portal
 * tearing the cloud deck, a stag made of light, a forest fire under falling
 * meteors. No people; the light is the subject.
 */

import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/** Shared by the three scenes: a treeline silhouette and a phone-photo finish. */
const INNER = `${COMMON}
// Rounded suburban canopy above y = base, with a few taller crowns.
float canopy(float x, float base, float seed) {
  float h = 0.1 * fbm3(vec2(x * 2.2 + seed, seed * 1.7));
  h += 0.05 * smoothstep(0.3, 0.8, gnoise(vec2(x * 6.0 + seed * 3.0, 2.0)));
  h += 0.012 * gnoise(vec2(x * 40.0, seed));
  float c = floor(x * 2.6 + seed);
  float f = fract(x * 2.6 + seed) - 0.5 - 0.3 * (hash11(c * 7.3 + seed) - 0.5);
  h += 0.11 * step(0.5, hash11(c + seed)) * sqrt(max(0.0, 1.0 - f * f * 7.0));
  return base + h;
}
// Points of light scattered without a visible lattice: two jittered layers.
float motes(vec2 p, float density, float sharp) {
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
// Grain, slight warm/cool split by brightness, a soft lens fall-off.
vec3 photo(vec3 col, vec2 fragCoord, vec2 p) {
  float l = luma(col);
  col *= mix(vec3(0.92, 0.97, 1.08), vec3(1.06, 1.0, 0.92), smoothstep(0.05, 0.8, l));
  col *= 1.0 - 0.35 * dot(p, p);
  float g = hash21(fragCoord + fract(uSceneTime * 7.13) * 311.0) - 0.5;
  return max(col + g * (0.03 + 0.05 * sqrt(max(l, 0.0))), 0.0);
}
`;

/**
 * Portal: a suburban treeline and telephone wires under a cloud deck that
 * opens into a radiant hole. A white beam falls from it behind the trees with
 * dust rising in it; the clouds around the hole get silver linings. Tension
 * and the drop forecast widen the opening, the drop flares it, beats pulse
 * the beam. Params: aperture, beam, clouds.
 */
const PORTAL = `${INNER}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.03 + 0.05 * uFlow;
  float horizon = -0.2;
  vec2 pc = vec2(0.18 * sin(uCam.x * TAU), 0.2 + 0.04 * cos(uCam.y * TAU));
  float open = mix(0.6, 1.3, uParams[0]) * (0.8 + 0.3 * uTension + 0.35 * uAnticipation + 0.3 * exp(-uSinceDrop * 0.7));
  float R = 0.11 * open;

  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  vec3 gold = rich(uPalette[2], 0.55);
  vec3 night = rich(uPalette[0], 0.5) * 0.05;
  vec3 dusk = rich(uPalette[1], 0.55) * 0.18;

  vec2 d = p - pc;
  d.y *= 1.35;
  float r = length(d);
  float a = atan(d.y, d.x);
  float glow = exp(-r * 3.2);
  vec3 col = mix(dusk, night, smoothstep(horizon, 0.55, p.y)) + gold * 0.25 * glow;
  col += mix(dusk, gold, 0.25) * 1.6 * exp(-max(p.y - horizon, 0.0) * 9.0);

  // Cloud deck, swirled around the hole and thinned towards it.
  float swirl = 1.4 * exp(-r * 5.0) + 0.15 * t;
  vec2 q = d * rot(swirl);
  q.y /= 0.35 + 0.65 * smoothstep(horizon - 0.05, 0.45, p.y);
  q *= mix(1.6, 3.2, uParams[2]);
  vec2 drift = vec2(t * 1.5, 0.0) + uCam.xy * 17.0;
  float dens = fbm(q + drift);
  vec2 toward = normalize(-d + 1e-4) * 0.06;
  float dens2 = fbm3(q + drift + toward * 3.0);
  float hole = smoothstep(R * 1.1, R * 3.2, r);
  float cov = smoothstep(0.42, 0.68, dens) * hole * smoothstep(horizon - 0.02, horizon + 0.12, p.y);
  float silver = clamp((dens - dens2) * 5.0, 0.0, 1.0);
  float lit = exp(-max(r - R, 0.0) * 4.5);
  vec3 cloud = mix(dusk * 1.3, night * 2.0, smoothstep(horizon, 0.5, p.y)) * (0.6 + 0.8 * dens);
  cloud += (gold * 1.1 * lit + holy * 2.2 * silver * lit) * (1.0 + 0.25 * uBeat);
  col = mix(col, cloud, cov);

  // Rays out of the hole, blocked by cloud.
  float rays = pow(gnoise(vec2(a * 5.0, t * 3.0)), 3.0) + 0.5 * pow(gnoise(vec2(a * 13.0 + 4.0, -t * 2.0)), 4.0);
  col += holy * rays * exp(-max(r - R, 0.0) * 3.5) * (1.0 - 0.75 * cov) * (0.5 + 0.6 * uBeat + 0.5 * uAnticipation);

  // The other side: a soft white world with slow concentric halos.
  float edge = R * (1.0 + 0.12 * (gnoise(vec2(a * 4.0, t * 4.0)) - 0.5) + 0.04 * uKickPulse);
  float rr = r / edge;
  float halos = 0.5 + 0.5 * sin(rr * 14.0 - uBeatTime * PI * 0.5);
  vec3 inner = holy * (0.75 - 0.35 * rr) + mix(gold, uPalette[3], 0.4 + 0.3 * sin(rr * 5.0)) * halos * 0.55;
  inner += holy * exp(-length(d - vec2(0.25 * edge * sin(t * 9.0), 0.1 * edge)) / (0.05 * edge)) * 2.0;
  col = mix(col, inner, smoothstep(1.0, 0.86, rr));
  col += holy * exp(-pow((rr - 1.0) * 14.0, 2.0)) * (2.4 + 1.5 * uBeat);

  // The beam, widening on its way down, streaked and rising with the music.
  float below = pc.y - p.y;
  float w = R * 0.55 + below * 0.2;
  float bx = (p.x - pc.x) / w;
  float beamMask = exp(-bx * bx * 1.6) * smoothstep(0.0, 0.08, below);
  float streak = 0.6 + 0.6 * gnoise(vec2(bx * 6.0, p.y * 2.0 + uBeatTime * 0.25 + 0.4 * uFlow));
  float beam = beamMask * streak * mix(0.4, 1.6, uParams[1]) * (0.55 + 0.45 * uBeat + 0.6 * uKickPulse + 0.5 * uTension);
  col += holy * beam * 1.4;
  col += gold * exp(-pow((p.y - horizon - 0.04) * 9.0, 2.0) - abs(p.x - pc.x) * 3.0) * (0.6 + 0.8 * beam);

  // Dust rising in the beam, fireflies elsewhere.
  float dust = motes(p * 22.0 + vec2(0.0, -uSceneTime * 0.6 - 1.5 * uFlow), 0.5, 220.0);
  col += holy * dust * 2.5 * beamMask * (0.6 + 1.6 * uAir);
  float flies = motes(p * 9.0 + vec2(0.3 * sin(uSceneTime * 0.3), 0.0), 0.12, 300.0) * pow(0.5 + 0.5 * sin(uSceneTime * 1.7 + p.x * 40.0), 6.0);
  col += mix(gold, vec3(0.8, 1.0, 0.5), 0.5) * flies * 1.5 * step(p.y, horizon + 0.15);

  // Telephone pole and sagging wires.
  float poleX = -0.62 + 0.08 * sin(uCam.z * TAU);
  float wireY = horizon + 0.3 + 0.03 * (p.x - poleX) * (p.x - poleX);
  float wires = smoothstep(0.003, 0.0, abs(p.y - wireY)) + smoothstep(0.003, 0.0, abs(p.y - wireY + 0.025));
  float pole = step(abs(p.x - poleX), 0.007) * step(p.y, horizon + 0.34);
  pole = max(pole, step(abs(p.x - poleX), 0.06) * step(abs(p.y - horizon - 0.3), 0.004));
  col = mix(col, night * 0.4, clamp(wires * 0.8 + pole, 0.0, 1.0));

  // Treeline, backlit where the beam lands behind it.
  float top = canopy(p.x, horizon + 0.03, 3.0 + floor(uCam.z * 7.0));
  float back = exp(-abs(p.x - pc.x) * 3.5) * (0.4 + beam * 0.3 + 0.4 * uTension);
  top += 0.022 * (gnoise(p * vec2(60.0, 75.0)) - 0.5) + 0.012 * (gnoise(p * 150.0) - 0.5);
  if (p.y < top) {
    float depth = top - p.y;
    vec3 tree = night * 0.35 + gold * 0.04;
    float gaps = smoothstep(0.72, 0.9, gnoise(p * vec2(70.0, 90.0))) * exp(-depth * 40.0);
    tree += (gold + holy) * gaps * back * 1.2;
    tree += mix(gold, holy, 0.5) * exp(-depth * 140.0) * back * 1.6;
    col = mix(col, tree, smoothstep(0.0, 0.003, depth));
  }

  // Lawn in front of the trees.
  if (p.y < horizon) {
    float fd = horizon - p.y;
    vec3 lawn = mix(rich(uPalette[1], 0.5) * 0.09, night * 0.8, smoothstep(0.0, 0.3, fd));
    lawn += mix(gold, holy, 0.3) * 0.7 * exp(-fd * 9.0 - abs(p.x - pc.x) * 2.2) * (0.5 + 0.5 * beam + 0.3 * uTension);
    float blade = gnoise(vec2(p.x * 220.0, fd * 25.0));
    lawn *= 0.8 + 0.4 * blade;
    col = mix(col, lawn, smoothstep(0.0, 0.004, fd));
  }

  col *= 0.8 + 0.3 * uEnergy;
  outColor = vec4(photo(col, fragCoord, p), 1.0);
}`;

/**
 * Lumen stag: a stag drawn in light walks through a misted forest that slides
 * past in parallax, mirrored in shallow water. Its legs step on the beat (one
 * stride per two beats); it lights the trunks around it and sheds motes. A
 * faint shaft from above follows it. Params: forest, glow, motes.
 */
const STAG = `${INNER}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float leg(vec2 q, vec2 hip, float phase, float len) {
  float s = sin(TAU * phase);
  float lift = max(0.0, cos(TAU * phase));
  vec2 knee = hip + len * vec2(sin(0.32 * s), -1.0) * 0.5;
  vec2 foot = knee + len * 0.5 * vec2(sin(0.32 * s - 0.55 * lift), -cos(0.32 * s - 0.55 * lift));
  return min(segDist(q, hip, knee) - 0.013, segDist(q, knee, foot) - 0.008);
}
float antler(vec2 q, vec2 o, float s) {
  vec2 b0 = o, b1 = o + s * vec2(-0.03, 0.09), b2 = o + s * vec2(-0.07, 0.16), b3 = o + s * vec2(-0.06, 0.23);
  float d = segDist(q, b0, b1);
  d = min(d, segDist(q, b1, b2));
  d = min(d, segDist(q, b2, b3));
  d = min(d, segDist(q, b1, b1 + s * vec2(0.05, 0.05)));
  d = min(d, segDist(q, b2, b2 + s * vec2(0.05, 0.06)));
  d = min(d, segDist(q, b3, b3 + s * vec2(-0.04, 0.05)));
  d = min(d, segDist(q, b3, b3 + s * vec2(0.03, 0.04)));
  d = min(d, segDist(q, o + s * vec2(-0.005, 0.02), o + s * vec2(0.04, 0.04)));
  return d - 0.005;
}
// Stag facing +x, feet at y = 0, about 0.5 tall with antlers.
float stag(vec2 q, float step) {
  q.y -= 0.004 * sin(TAU * 2.0 * step);
  vec2 bq = (q - vec2(0.0, 0.25)) / vec2(0.15, 0.06);
  float d = (length(bq) - 1.0) * 0.06;
  d = smin(d, length(q - vec2(-0.1, 0.25)) - 0.068, 0.04);
  d = smin(d, length(q - vec2(0.1, 0.26)) - 0.07, 0.04);
  d = smin(d, segDist(q, vec2(0.12, 0.28), vec2(0.19, 0.39)) - 0.032, 0.03);
  d = smin(d, segDist(q, vec2(0.19, 0.4), vec2(0.27, 0.37)) - 0.022, 0.02);
  d = min(d, segDist(q, vec2(0.19, 0.42), vec2(0.165, 0.46)) - 0.008);
  d = min(d, segDist(q, vec2(-0.15, 0.28), vec2(-0.17, 0.25)) - 0.01);
  d = min(d, leg(q, vec2(-0.11, 0.22), step, 0.22));
  d = min(d, leg(q, vec2(-0.08, 0.22), step + 0.5, 0.22));
  d = min(d, leg(q, vec2(0.1, 0.22), step + 0.5, 0.22));
  d = min(d, leg(q, vec2(0.13, 0.22), step, 0.22));
  d = min(d, antler(q, vec2(0.2, 0.43), 1.0));
  d = min(d, antler(q, vec2(0.18, 0.43), 0.9));
  return d;
}
vec3 forest(vec2 p, vec2 sp, float scroll, float stepPh, float glowAmt, vec3 holy, vec3 tint, vec3 fogCol) {
  vec3 col = fogCol * (0.6 + 0.6 * smoothstep(0.5, -0.1, p.y));
  float density = mix(2.5, 6.0, uParams[0]);
  for (int k = 3; k >= 0; k--) {
    float fk = float(k);
    float z = 1.0 + fk * 0.9;
    float x = p.x * z + scroll / z + fk * 7.3;
    float cell = floor(x * density / z);
    float h = hash11(cell * 1.7 + fk * 13.1);
    float cx = (cell + 0.5 + 0.6 * (h - 0.5)) * z / density;
    float w = (0.025 + 0.03 * hash11(cell * 3.1 + fk)) / sqrt(z);
    float dx = x - cx;
    float trunk = smoothstep(w, w * 0.8, abs(dx)) * step(0.25, h);
    float bark = 0.7 + 0.6 * gnoise(vec2(dx / w * 3.0, p.y * 30.0 / z + cell));
    float screenX = (cx - scroll / z - fk * 7.3) / z;
    float light = exp(-abs(screenX - sp.x) * 4.0) * glowAmt;
    float side = clamp(0.5 + 0.5 * sign(sp.x - screenX) * dx / w, 0.0, 1.0);
    float fog = 1.0 - exp(-fk * 0.55);
    vec3 trunkCol = (tint * 0.02 + (holy * 0.5 + tint * 0.5) * light * (0.15 + 0.85 * side * side) / z) * bark;
    col = mix(col, mix(trunkCol, fogCol, fog), trunk);
  }
  return col;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.05 + 0.06 * uFlow;
  float ground = -0.24;
  float stepPh = uBeatTime * 0.5;
  float scroll = uBeatTime * 0.09 + uCam.x * 40.0;
  vec3 holy = mix(vec3(1.0, 0.99, 0.96), uPalette[3], 0.25);
  vec3 tint = rich(uPalette[1], 0.6);
  vec3 fogCol = mix(rich(uPalette[0], 0.5) * 0.08, tint * 0.16, 0.5);
  float glowAmt = mix(0.6, 1.6, uParams[1]) * (0.7 + 0.5 * uBeat + 0.3 * uEnergy + 0.4 * uTension);

  vec2 sp = vec2(-0.12 + 0.1 * sin(t * 2.0), ground);
  float size = 0.82;
  vec2 q = (p - sp) / size;

  float refl = step(p.y, ground);
  vec2 pr = p;
  if (refl > 0.5) {
    pr.y = 2.0 * ground - p.y;
    pr.x += 0.0015 * sin(p.y * 90.0 + uSceneTime * 2.0) * smoothstep(0.0, 0.08, ground - p.y);
  }
  vec2 qr = (pr - sp) / size;
  vec3 col = forest(pr, sp, scroll, stepPh, glowAmt, holy, tint, fogCol);

  // Mist band lit by the stag.
  float mist = fbm3(vec2(pr.x * 2.0 + t * 3.0, pr.y * 6.0) + uCam.yz * 9.0);
  float near = exp(-length((pr - sp - vec2(0.05, 0.2)) * vec2(1.2, 2.5)) * 2.2);
  col += (fogCol * 2.0 + holy * near * glowAmt * 0.6) * smoothstep(0.35, 0.8, mist) * smoothstep(0.25, -0.15, pr.y);

  // Shaft from above.
  float shaft = exp(-pow((pr.x - sp.x - 0.04 - 0.15 * (pr.y - ground)) * 7.0, 2.0)) * smoothstep(ground, 0.5, pr.y);
  col += holy * shaft * 0.18 * (0.6 + 0.4 * uBeat + 0.6 * uAnticipation);

  // The stag.
  float d = stag(qr, stepPh) * size;
  float inside = smoothstep(0.003, -0.003, d);
  vec2 fq = qr * vec2(6.0, 4.0) + vec2(-t * 3.0, t * 2.0);
  float flow = fbm3(fq + fbm3(fq * 0.7 + 3.0));
  vec3 body = holy * (0.15 + 0.7 * flow * flow) + mix(tint, uPalette[2], 0.5) * 0.35 * (1.0 - flow);
  col = mix(col, col * 0.5 + body * glowAmt, inside * 0.9);
  col += holy * exp(-abs(d) * 380.0) * 1.6 * glowAmt;
  col += mix(holy, tint, 0.3) * exp(-max(d, 0.0) * 22.0) * 0.35 * glowAmt;
  col += tint * exp(-max(d, 0.0) * 6.0) * 0.12 * glowAmt;

  // Motes shed from the outline, drifting up.
  float mote = motes(pr * 30.0 + vec2(0.0, -uSceneTime * 0.5 - 0.8 * uFlow), 0.12 + 0.5 * uParams[2], 300.0);
  col += holy * mote * (exp(-max(d, 0.0) * 12.0) * 3.0 + 0.012) * (0.7 + 1.5 * uAir);

  if (refl > 0.5) {
    float wd = ground - p.y;
    col *= 0.45 * (1.0 - smoothstep(0.0, 0.3, wd) * 0.5);
    col += holy * 0.25 * pow(gnoise(vec2(p.x * 30.0, wd * 200.0 - uSceneTime)), 6.0) * exp(-abs(p.x - sp.x) * 3.0);
    col = mix(col, fogCol, smoothstep(0.004, 0.0, wd) * 0.5);
  }
  col *= 0.85 + 0.25 * uEnergy;
  outColor = vec4(photo(col, fragCoord, p), 1.0);
}`;

/**
 * Omen: a forest burning along the horizon, smoke rising lit from below,
 * meteors falling on the beat (a large one on each bar line) and embers, all
 * mirrored in a lake; one shaft of white light breaks the smoke as tension
 * rises. The drop lands an impact flash on the horizon. Params: fire,
 * meteors, smoke.
 */
const OMEN = `${INNER}
// Conifer silhouettes over undergrowth: negative inside, roughly the distance to the edge outside.
float pines(vec2 p, float base, float seed) {
  float y0 = p.y - base;
  float d = y0 - 0.02 - 0.025 * fbm3(vec2(p.x * 4.0, seed));
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    float s = 13.0 + 9.0 * fl;
    float c = floor(p.x * s);
    for (int k = -1; k <= 1; k++) {
      float cell = c + float(k);
      float r = hash11(cell * 3.7 + seed + fl * 9.0);
      float r2 = hash11(cell * 1.3 + seed * 2.0 + fl);
      float cx = (cell + 0.5 + 0.6 * (r - 0.5)) / s;
      float h = (0.06 + 0.13 * r2) * (1.0 - 0.35 * fl);
      float y = clamp(y0 / h, 0.0, 1.0);
      float halfw = (0.5 / s) * (1.0 - y) * (0.65 + 0.35 * fract((1.0 - y) * 7.0 + r));
      float dd = max(abs(p.x - cx) - halfw, y0 - h);
      d = min(d, dd);
    }
  }
  return d;
}
vec3 skyFire(vec2 p, float horizon, float top, float t, vec3 fire, vec3 ember, vec3 smoke, float heat) {
  float above = p.y - top;
  vec3 col = mix(smoke * 0.5, smoke * 0.07, smoothstep(horizon, 0.5, p.y));
  col += fire * 0.9 * exp(-max(p.y - horizon, 0.0) * 5.0) * heat;
  vec2 sq = vec2(p.x * 1.8 + 0.15 * t, p.y * 1.5 - t * 0.9);
  sq.x += 0.25 * sin(p.y * 2.0 + t);
  float s = fbm(sq + fbm3(sq * 1.3 + vec2(0.0, -t * 0.5)));
  float s2 = fbm3(sq + vec2(0.0, -0.08) + fbm3(sq * 1.3 + vec2(0.0, -t * 0.5)));
  float plume = smoothstep(0.35, 0.7, s) * smoothstep(horizon, horizon + 0.12, p.y) * mix(0.45, 1.0, uParams[2]);
  float under = clamp((s2 - s) * 6.0 + 0.4, 0.0, 1.0);
  vec3 lit = mix(ember * 1.1 * heat * (0.5 + under), smoke * 0.18 * (0.6 + under), smoothstep(0.0, 0.6, above));
  col = mix(col, lit, plume);
  float front = 0.35 + 0.9 * smoothstep(0.3, 0.75, fbm3(vec2(p.x * 1.4 + 0.2 * t, 3.0)));
  float f = fbm3(vec2(p.x * 9.0, above * 4.0 - t * 6.0));
  float flame = smoothstep(0.0, 1.0, (f * front - above * 7.0 - 0.2) * 2.5) * step(-0.01, above);
  col *= 0.6 + 0.5 * front;
  col += mix(fire, vec3(1.0, 0.9, 0.6), smoothstep(0.4, 1.0, flame)) * flame * 2.4 * heat;
  return col;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * 0.06 + 0.1 * uFlow;
  float horizon = -0.12;
  vec3 fire = vec3(1.0, 0.36, 0.06) * 0.6 + rich(uPalette[2], 0.8) * 0.4;
  vec3 ember = vec3(1.0, 0.55, 0.2);
  vec3 smoke = mix(vec3(0.35, 0.12, 0.2), rich(uPalette[0], 0.6), 0.4);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  float heat = mix(0.5, 1.4, uParams[0]) * (0.75 + 0.35 * uEnergy + 0.3 * uKickPulse);
  float seed = 5.0 + floor(uCam.z * 7.0);

  float water = step(p.y, horizon - 0.06);
  vec2 pr = p;
  if (water > 0.5) {
    pr.y = 2.0 * (horizon - 0.06) - p.y;
    pr.x += 0.002 * sin(p.y * 70.0 + uSceneTime * 1.5);
  }
  float top = horizon + 0.05 + 0.04 * fbm3(vec2(pr.x * 3.0, seed));
  float tree = pines(pr, horizon, seed);
  vec3 col = skyFire(pr, horizon, top, t, fire, ember, smoke, heat);

  // A shaft of light through the smoke.
  float hx = 0.45 * sin(uCam.x * TAU);
  float hope = 0.25 + 0.75 * max(uTension, uAnticipation);
  float sw = 0.04 + 0.12 * (0.5 - pr.y);
  col += holy * exp(-pow((pr.x - hx - 0.12 * (0.5 - pr.y)) / sw, 2.0)) * smoothstep(horizon, 0.5, pr.y) * hope * 0.9;

  // Meteors, one per beat and a large one per bar, falling from upper right.
  float amount = mix(0.3, 1.0, uParams[1]);
  vec2 dir = normalize(vec2(-0.55, -1.0));
  for (int i = 0; i < 6; i++) {
    float b = floor(uBeatTime) - float(i);
    float age = uBeatTime - b;
    float big = step(mod(b, 4.0), 0.5);
    vec2 hh = hash22(vec2(b, seed));
    if (hh.y > amount + big) continue;
    vec2 start = vec2(-0.3 + 1.3 * hh.x, 0.6);
    float speed = mix(0.35, 0.55, hh.y) * (1.0 + 0.4 * big);
    vec2 head = start + dir * age * speed;
    if (head.y < top - 0.05) continue;
    vec2 rel = pr - head;
    float along = dot(rel, -dir);
    float across = dot(rel, vec2(-dir.y, dir.x));
    float len = 0.15 + 0.25 * big;
    float tail = smoothstep(len, 0.0, along) * step(0.0, along) * exp(-across * across * (big > 0.5 ? 9000.0 : 40000.0));
    float core = exp(-dot(rel, rel) * (big > 0.5 ? 2500.0 : 9000.0));
    float fade = smoothstep(2.6, 1.6, age);
    col += mix(ember, holy, 0.6) * (tail * (0.8 + big) + core * (3.0 + 4.0 * big)) * fade;
  }

  // Embers.
  vec2 eg = pr * 26.0 + vec2(1.5 * sin(pr.y * 5.0 + t * 4.0), -uSceneTime * 0.9 - 1.2 * uFlow);
  float spark = motes(eg, 0.35, 350.0) * smoothstep(0.4, horizon, pr.y);
  col += ember * spark * 2.5 * heat * (0.6 + 0.8 * uAir);

  // Impact on the drop.
  float sd = uSinceDrop;
  float impact = exp(-sd * 1.2) * step(0.0, sd);
  vec2 ic = vec2(0.25 * sin(uCam.y * TAU), horizon);
  float ir = length((pr - ic) * vec2(1.0, 2.2));
  col += mix(holy, ember, 0.4) * impact * (2.5 * exp(-ir * 6.0) + 1.5 * exp(-pow((ir - 0.6 * sd) * 18.0, 2.0)));

  // Burning forest silhouette.
  vec3 treeCol = smoke * 0.02 + fire * exp(-max(pr.y - horizon, 0.0) * 30.0) * 0.15 * heat;
  float gaps = smoothstep(0.78, 0.95, gnoise(pr * vec2(90.0, 50.0) + vec2(0.0, -t * 4.0))) * smoothstep(0.0, 0.08, pr.y - horizon);
  treeCol += mix(fire, ember, 0.5) * gaps * heat * 1.5;
  col = mix(col, treeCol, smoothstep(0.0, -0.0025, tree));
  col += fire * exp(-max(tree, 0.0) * 120.0) * 0.4 * heat * step(0.0, tree);

  if (water > 0.5) {
    float wd = horizon - 0.06 - p.y;
    col *= 0.5 * (1.0 - 0.5 * smoothstep(0.0, 0.3, wd));
    col += fire * 0.25 * heat * pow(gnoise(vec2(p.x * 14.0, wd * 160.0 - uSceneTime * 2.0)), 5.0) * smoothstep(0.35, 0.0, wd);
  }
  col *= 0.85 + 0.25 * uEnergy;
  outColor = vec4(photo(col, fragCoord, p), 1.0);
}`;

export const INNER_SCENES: SceneSpec[] = [
  {
    id: 'portal',
    name: 'Portal',
    tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    params: [param('Aperture', 0.5), param('Beam', 0.6), param('Clouds', 0.5)],
    source: PORTAL,
  },
  {
    id: 'lumen-stag',
    name: 'Lumen Stag',
    tags: ['AMBIENT', 'GROOVE', 'COOLDOWN', 'PEAK'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    params: [param('Forest', 0.5), param('Glow', 0.5), param('Motes', 0.5)],
    source: STAG,
  },
  {
    id: 'omen',
    name: 'Omen',
    tags: ['DROP', 'PEAK', 'BUILDUP', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    params: [param('Fire', 0.5), param('Meteors', 0.6), param('Smoke', 0.6)],
    source: OMEN,
  },
];
