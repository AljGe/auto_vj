/**
 * Inner Landscape: night landscapes in a biospiritual, photographic
 * register, drawn (portal, stag, omen) or made from a photograph and its
 * depth map (the depthscapes). Ordinary suburban nature turned uncanny by white light: a portal
 * tearing the cloud deck, a stag made of light, a forest fire under falling
 * meteors. No people; the light is the subject.
 */

import type { SceneImage, SceneSpec } from '../engine/showState';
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
  float rays = pow(max(gnoise(vec2(a * 5.0, t * 3.0)), 1e-6), 3.0) + 0.5 * pow(max(gnoise(vec2(a * 13.0 + 4.0, -t * 2.0)), 1e-6), 4.0);
  col += holy * rays * exp(-max(r - R, 0.0) * 3.5) * (1.0 - 0.75 * cov) * (0.5 + 0.6 * uBeat + 0.5 * uAnticipation);

  // The other side: a soft white world with slow concentric halos.
  float edge = R * (1.0 + 0.12 * (gnoise(vec2(a * 4.0, t * 4.0)) - 0.5) + 0.04 * uKickPulse);
  float rr = r / edge;
  float halos = 0.5 + 0.5 * sin(rr * 14.0 - uBeatTime * PI * 0.5);
  vec3 inner = holy * (0.75 - 0.35 * rr) + mix(gold, uPalette[3], 0.4 + 0.3 * sin(rr * 5.0)) * halos * 0.55;
  inner += holy * exp(-length(d - vec2(0.25 * edge * sin(t * 9.0), 0.1 * edge)) / (0.05 * edge)) * 2.0;
  col = mix(col, inner, smoothstep(1.0, 0.86, rr));
  col += holy * exp(-sq((rr - 1.0) * 14.0)) * (2.4 + 1.5 * uBeat);

  // The beam, widening on its way down, streaked and rising with the music.
  float below = pc.y - p.y;
  float w = R * 0.55 + below * 0.2;
  float bx = (p.x - pc.x) / w;
  float beamMask = exp(-bx * bx * 1.6) * smoothstep(0.0, 0.08, below);
  float streak = 0.6 + 0.6 * gnoise(vec2(bx * 6.0, p.y * 2.0 + uBeatTime * 0.25 + 0.4 * uFlow));
  float beam = beamMask * streak * mix(0.4, 1.6, uParams[1]) * (0.55 + 0.45 * uBeat + 0.6 * uKickPulse + 0.5 * uTension);
  col += holy * beam * 1.4;
  col += gold * exp(-sq((p.y - horizon - 0.04) * 9.0) - abs(p.x - pc.x) * 3.0) * (0.6 + 0.8 * beam);

  // Dust rising in the beam, fireflies elsewhere.
  float dust = motes(p * 22.0 + vec2(0.0, -uSceneTime * 0.6 - 1.5 * uFlow), 0.5, 220.0);
  col += holy * dust * 2.5 * beamMask * (0.6 + 1.6 * uAir);
  float flies = motes(p * 9.0 + vec2(0.3 * sin(uSceneTime * 0.3), 0.0), 0.12, 300.0) * pow(max(0.5 + 0.5 * sin(uSceneTime * 1.7 + p.x * 40.0), 1e-6), 6.0);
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
 * The walking stag: Quaternius' CC0 Stag (Ultimate Animated Animal Pack), its
 * Walk clip baked to normal and depth sprites by tools/model/bake_stag.py.
 */
const STAG_IMAGE: SceneImage = { url: 'models/stag-walk.png', encoding: 'linear' };

/**
 * GLSL for the stag sprite; define SG_TEX (the sampler holding STAG_IMAGE) and
 * SG_RES (its size, 0 until loaded) first. Constants match bake_stag.py.
 */
const STAG_SPRITE = `const vec2 SG_CELL = vec2(256.0, 192.0);
const float SG_COLS = 4.0;
const float SG_FRAMES = 16.0;
const float SG_EDGE = 0.3;
const float SG_REACH = 0.12;
// The stag is SG_TALL cell heights tall, feet SG_FEET above the cell's bottom.
const float SG_TALL = 0.8;
const float SG_FEET = 0.04;
struct StagHit {
  vec3 n;       // view-space normal, z towards the viewer
  float cover;  // 0..1
  float near;   // 1 at the near side of the body, 0 at the far side
  float dist;   // outside: distance to the outline in stag heights (capped)
  float halo;   // 1 on the stag, falling to 0 where the baked distance runs out
};
vec3 sgTap(vec2 c, float frame) {
  vec2 tile = vec2(mod(frame, SG_COLS), floor(frame / SG_COLS));
  return texture(SG_TEX, (tile * SG_CELL + clamp(c, vec2(0.5), SG_CELL - 0.5)) / SG_RES).rgb;
}
// q: stag space, x forward (it faces +x), y up, feet at y = 0, height 1. phase: walk cycle, 1 a stride.
StagHit sgStag(vec2 q, float phase) {
  StagHit h = StagHit(vec3(0.0, 0.0, 1.0), 0.0, 0.0, 1e3, 0.0);
  vec2 c = (q * SG_TALL + vec2(0.0, SG_FEET)) * SG_CELL.y + vec2(SG_CELL.x * 0.5, 0.0);
  if (SG_RES.x < 1.0 || any(lessThan(c, vec2(0.0))) || any(greaterThan(c, SG_CELL))) return h;
  float f = fract(phase) * SG_FRAMES;
  float f0 = floor(f);
  vec3 s = mix(sgTap(c, f0), sgTap(c, mod(f0 + 1.0, SG_FRAMES)), f - f0);
  vec2 nxy = s.rg * 2.0 - 1.0;
  h.n = vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0)));
  h.cover = smoothstep(SG_EDGE - 0.012, SG_EDGE + 0.012, s.b);
  h.near = clamp((s.b - SG_EDGE) / (1.0 - SG_EDGE), 0.0, 1.0);
  h.dist = max(1.0 - s.b / SG_EDGE, 0.0) * SG_REACH / SG_TALL;
  h.halo = smoothstep(0.0, 1.0, s.b / SG_EDGE);
  return h;
}
// A creature made of light that still has a body: white emission, strongest on
// the back and where the outline turns away (light through the fur), dimmer and
// cooler on the underside, the far legs and the hooves, so it reads in the round.
vec3 sgLight(StagHit h, vec2 q, vec3 white, vec3 cool) {
  vec3 n = h.n;
  float top = max(0.5 + 0.6 * dot(n, normalize(vec3(-0.2, 0.9, 0.3))), 0.0);
  float b = top * mix(0.45, 1.0, h.near) * mix(0.55, 1.0, smoothstep(0.05, 0.4, q.y));
  return mix(cool, white, smoothstep(0.0, 1.0, b)) * (0.16 + 0.75 * b * b) + white * 0.9 * sq(1.0 - n.z) * (0.5 + 0.5 * h.near);
}
`;

/**
 * Lumen stag: a white hart made of light walks through a misted forest that
 * slides past in parallax, mirrored in shallow water. Its legs step on the beat
 * (one stride per two beats); it lights the trunks, the mist and the water
 * round it and sheds motes. A faint shaft from above follows it. Params: forest, glow, motes.
 */
const STAG = `${INNER}
#define SG_TEX iChannel1
#define SG_RES iChannelResolution[1].xy
${STAG_SPRITE}vec3 forest(vec2 p, vec2 sp, float scroll, float stepPh, float glowAmt, vec3 holy, vec3 tint, vec3 fogCol) {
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
  float shaft = exp(-sq((pr.x - sp.x - 0.04 - 0.15 * (pr.y - ground)) * 7.0)) * smoothstep(ground, 0.5, pr.y);
  col += holy * shaft * 0.18 * (0.6 + 0.4 * uBeat + 0.6 * uAnticipation);

  // The stag: a white hart made of light, overexposed like a photograph of
  // something too bright, a faint current moving under its coat; it lights the
  // mist round it and the water at its feet.
  StagHit sh = sgStag(qr / 0.5, stepPh);
  float d = sh.dist * 0.5 * size;
  float inside = sh.cover;
  vec2 fq = qr * vec2(6.0, 4.0) + vec2(-t * 3.0, t * 2.0);
  float flow = fbm3(fq + fbm3(fq * 0.7 + 3.0));
  vec3 white = holy * glowAmt * (0.9 + 0.2 * uBeat);
  vec3 cool = mix(tint, uPalette[2], 0.4) * 0.6 * glowAmt;
  vec3 body = sgLight(sh, qr / 0.5, white, cool) * (0.85 + 0.3 * flow);
  col = mix(col, body, inside);
  col += white * (0.3 * exp(-d * 250.0) + 0.25 * exp(-d * 35.0)) * sh.halo * (1.0 - inside);
  col += mix(white, cool, 0.4) * 0.12 * exp(-length((pr - sp - vec2(0.0, 0.18)) * vec2(1.4, 2.2)) * 4.0);
  col += white * 0.25 * exp(-sq((pr.x - sp.x) * 4.0)) * exp(-abs(pr.y - ground) * 40.0);

  // Motes shed from the outline, drifting up.
  float mote = motes(pr * 30.0 + vec2(0.0, -uSceneTime * 0.5 - 0.8 * uFlow), 0.08 + 0.4 * uParams[2], 300.0);
  col += holy * mote * (exp(-max(d, 0.0) * 12.0) * 2.0 * sh.halo + 0.01) * (0.7 + 1.5 * uAir);

  if (refl > 0.5) {
    float wd = ground - p.y;
    col *= 0.45 * (1.0 - smoothstep(0.0, 0.3, wd) * 0.5);
    col += holy * 0.25 * pow(max(gnoise(vec2(p.x * 30.0, wd * 200.0 - uSceneTime)), 1e-6), 6.0) * exp(-abs(p.x - sp.x) * 3.0);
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
  vec2 smokeQ = vec2(p.x * 1.8 + 0.15 * t, p.y * 1.5 - t * 0.9);
  smokeQ.x += 0.25 * sin(p.y * 2.0 + t);
  float s = fbm(smokeQ + fbm3(smokeQ * 1.3 + vec2(0.0, -t * 0.5)));
  float s2 = fbm3(smokeQ + vec2(0.0, -0.08) + fbm3(smokeQ * 1.3 + vec2(0.0, -t * 0.5)));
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
  col += holy * exp(-sq((pr.x - hx - 0.12 * (0.5 - pr.y)) / sw)) * smoothstep(horizon, 0.5, pr.y) * hope * 0.9;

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
  col += mix(holy, ember, 0.4) * impact * (2.5 * exp(-ir * 6.0) + 1.5 * exp(-sq((ir - 0.6 * sd) * 18.0)));

  // Burning forest silhouette.
  vec3 treeCol = smoke * 0.02 + fire * exp(-max(pr.y - horizon, 0.0) * 30.0) * 0.15 * heat;
  float gaps = smoothstep(0.78, 0.95, gnoise(pr * vec2(90.0, 50.0) + vec2(0.0, -t * 4.0))) * smoothstep(0.0, 0.08, pr.y - horizon);
  treeCol += mix(fire, ember, 0.5) * gaps * heat * 1.5;
  col = mix(col, treeCol, smoothstep(0.0, -0.0025, tree));
  col += fire * exp(-max(tree, 0.0) * 120.0) * 0.4 * heat * step(0.0, tree);

  if (water > 0.5) {
    float wd = horizon - 0.06 - p.y;
    col *= 0.5 * (1.0 - 0.5 * smoothstep(0.0, 0.3, wd));
    col += fire * 0.25 * heat * pow(max(gnoise(vec2(p.x * 14.0, wd * 160.0 - uSceneTime * 2.0)), 1e-6), 5.0) * smoothstep(0.35, 0.0, wd);
  }
  col *= 0.85 + 0.25 * uEnergy;
  outColor = vec4(photo(col, fragCoord, p), 1.0);
}`;

/**
 * Depthscape: a still photograph and its depth map (iChannel1, iChannel2: 1
 * nearest, 0 sky) turned into a 2.5D shot. The camera drifts glacially and
 * cuts to new angles on downbeats; the picture parallaxes in layers (steep
 * parallax over the depth map), and the background plate (iChannel3, its depth
 * in the map's blue) fills what a move uncovers behind near edges. Beams
 * painted into a photo can be lifted onto a layer (iChannel0) at BEAMS depth.
 * Fog banks sit at two depths, so nearer trees cover them; a divine light sits
 * at LIGHT (uv, depth) behind the foreground and throws rays through the gaps;
 * ash falls in front of the lens. Mostly dark: one light does the work. The
 * kick breathes the light and the fog, the drop forecast swells the light (the
 * build in the dark), the drop flares it. Now and then lasers from a far point
 * outside the picture shine onto the landscape in 3D: beams that land as sharp
 * spots, or scan fans that draw a line along its contours. Params: drift, fog,
 * light, lasers.
 */
// Added only to scenes with a beam layer: iChannel0 is otherwise the feedback channel.
const BEAM_LAYER = `  // Beams painted into the photo, lifted onto their own layer (iChannel0) at the
  // depth where they land: they move with the subject, and nearer things cover them.
  if (iChannelResolution[0].x > 1.0) {
    vec2 buv = viewUv(base, BEAMS);
    vec2 inside = step(vec2(0.0), buv) * step(buv, vec2(1.0));
    float cover = smoothstep(BEAMS + 0.06, BEAMS + 0.01, near);
    col += texture(iChannel0, buv).rgb * cover * inside.x * inside.y * (0.9 + 0.25 * uKick);
  }
`;

const DEPTHSCAPE = `${INNER}
float nearAt(vec2 uv) {
  return dot(texture(iChannel2, uv).rg, vec2(65280.0, 255.0) / 65535.0);
}
// The background plate's depth rides in the depth map's blue channel.
float depthOf(vec2 uv, bool plate) {
  return plate ? texture(iChannel2, uv).b : nearAt(uv);
}
// A pseudo-distance for a depth value (1 nearest), and a pixel's surface point:
// camera at the origin looking down +z, picture height 1 at distance 1.
float depthZ(float n) {
  return 1.0 / (0.06 + 0.94 * n);
}
vec3 toWorld(vec2 uv, float n) {
  float z = depthZ(n);
  vec2 ka = vec2(iChannelResolution[1].x / iChannelResolution[1].y, 1.0);
  return vec3((uv - 0.5) * ka * z, z);
}
vec2 coverUv(vec2 fragCoord) {
  vec2 img = max(iChannelResolution[1].xy, vec2(1.0));
  float sa = iResolution.x / iResolution.y;
  float ia = img.x / img.y;
  vec2 uv = fragCoord / iResolution.xy - 0.5;
  if (sa > ia) uv.y *= ia / sa;
  else uv.x *= sa / ia;
  return uv;
}
// The camera: eye offset (parallax), dolly (near and far layers scale apart),
// zoom and roll. A depth z (1 nearest) at picture point b is seen at viewUv.
const float FOCUS = 0.45;
// How much of this pixel is open sky behind everything (an actor's soft sky matte).
float gSky = 0.0;
// The photo's and the background plate's hits for this pixel, and the photo's share.
vec2 gPhotoUv;
float gPhotoNear;
float gPlateNear = 1.0;
vec3 gPlateCol;
float gPhotoW = 1.0;
vec2 gEye;
float gDolly;
float gZoom;
float gRoll;
vec2 rollBy(vec2 c, float a) {
  float ia = iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0);
  c.x *= ia;
  c = mat2(cos(a), sin(a), -sin(a), cos(a)) * c;
  c.x /= ia;
  return c;
}
vec2 screenBase(vec2 fragCoord) {
  return rollBy(coverUv(fragCoord), gRoll) / gZoom + 0.5;
}
vec2 viewUv(vec2 b, float z) {
  float d = z - FOCUS;
  return b + gEye * d - (b - 0.5) * gDolly * d;
}
// Steep parallax over the photo's or the plate's depth: the first crossing,
// bisected and landed by the secant so the hit follows the depth smoothly.
vec2 march(vec2 base, int steps, bool plate) {
  float z = 1.0;
  float dz = 1.0 / float(steps);
  vec2 uv = viewUv(base, z);
  float prevZ = z;
  float prevGap = depthOf(uv, plate) - z;
  for (int i = 0; i < 72; i++) {
    if (i >= steps) break;
    float gap = depthOf(uv, plate) - z;
    if (gap >= 0.0) {
      float zA = prevZ, gA = prevGap, zB = z, gB = gap;
      for (int j = 0; j < 5; j++) {
        float zm = 0.5 * (zA + zB);
        float gm = depthOf(viewUv(base, zm), plate) - zm;
        if (gm >= 0.0) { zB = zm; gB = gm; } else { zA = zm; gA = gm; }
      }
      z = mix(zA, zB, clamp(gA / min(gA - gB, -1e-5), 0.0, 1.0));
      return clamp(viewUv(base, z), 0.002, 0.998);
    }
    prevZ = z;
    prevGap = gap;
    z -= dz;
    uv = viewUv(base, z);
  }
  return clamp(uv, 0.002, 0.998);
}
//ACTORFN
// Cuts land on downbeats: every fourth bar, and some bars between.
bool cutBar(float b) {
  return mod(b, 4.0) < 0.5 || hash11(b * 0.713 + 4.1) < 0.35;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  if (iChannelResolution[1].x < 2.0) {
    // Image not loaded yet: the night it will come out of.
    outColor = vec4(photo(vec3(0.004, 0.005, 0.008), fragCoord, p), 1.0);
    return;
  }
  float t = uSceneTime;
  float drift = mix(0.3, 1.6, uParams[0]);
  float seed = uCam.x * TAU;
  // Camera shots: on a cut bar the view snaps to a new angle on the downbeat
  // (about a tenth of a second, critically damped) and creeps in until the
  // next cut. Between, a glacial orbit; the forecast drop winds a vertigo
  // dolly, the drop slams in, the kick breathes.
  float bar = floor(uBarTime);
  float shot = bar - 3.0;
  for (int k = 0; k < 4; k++) {
    if (cutBar(bar - float(k))) { shot = bar - float(k); break; }
  }
  float prev = shot - 4.0;
  for (int k = 1; k <= 4; k++) {
    if (cutBar(shot - float(k))) { prev = shot - float(k); break; }
  }
  float since = max(uBarTime - shot, 0.0);
  float snap = 1.0 - (1.0 + 45.0 * since) * exp(-45.0 * since);
  float moves = mix(0.3, 1.3, uParams[0]);
  vec4 h0 = vec4(hash11(prev * 1.37 + 0.2), hash11(prev * 2.91 + 0.5), hash11(prev * 4.13 + 0.8), hash11(prev * 5.77 + 0.3)) - 0.5;
  vec4 h1 = vec4(hash11(shot * 1.37 + 0.2), hash11(shot * 2.91 + 0.5), hash11(shot * 4.13 + 0.8), hash11(shot * 5.77 + 0.3)) - 0.5;
  vec4 pose = mix(h0, h1, snap) * moves;
  gEye = pose.xy * vec2(0.075, 0.045) + 0.014 * drift * vec2(sin(t * 0.071 + seed), 0.6 * cos(t * 0.053 + seed * 1.7));
  gDolly = pose.z * 0.5 + 0.05 * min(since, 4.0) * moves + 0.22 * uAnticipation + 0.35 * exp(-uSinceDrop * 2.5) + 0.03 * uKick;
  gRoll = pose.w * 0.05;
  // Zoom keeps the shifted, scaled and rolled layers inside the picture.
  float reach = max(abs(gEye.x), abs(gEye.y)) * 0.55 * 2.0 + abs(gDolly) * 0.55;
  gZoom = (1.04 + 0.03 * drift * (0.5 - 0.5 * cos(t * 0.021 + seed))) * (1.0 + reach) * (1.0 + abs(gRoll) * 0.9);
  vec2 eye = gEye;
  float zoom = gZoom;
  vec2 base = screenBase(fragCoord);

  // Steep parallax: march from the near plane back; the focus plane stays put.
  // Steps scale with how far the view slides across the map (about two
  // texels a step), so thin shapes (antlers, twigs) are not stepped over.
  float travel = (abs(eye.x) + abs(eye.y) + length(base - 0.5) * abs(gDolly)) * iChannelResolution[2].x;
  int steps = int(clamp(travel * 0.5, 24.0, 72.0));
  vec2 uv = march(base, steps, false);
  float near = nearAt(uv);
  vec3 col = texture(iChannel1, uv).rgb;
  gPhotoUv = uv;
  gPhotoNear = near;
  // Where the move uncovers what the photo never saw, the hit lands on a depth
  // wall and one texel smears over many pixels: a texel covers 1 - s pixels
  // (in area), s the depth slope along the slide, so s well below 0 is a smear. There the background plate shows
  // instead, marched on its own depth. At rest s is 0 and the photo is untouched.
  if (iChannelResolution[3].x > 1.0) {
    vec2 tx = 1.0 / iChannelResolution[2].xy;
    vec2 grad = vec2(nearAt(uv + vec2(tx.x, 0.0)) - nearAt(uv - vec2(tx.x, 0.0)),
                     nearAt(uv + vec2(0.0, tx.y)) - nearAt(uv - vec2(0.0, tx.y))) / (2.0 * tx);
    float slope = dot(grad, eye - (base - 0.5) * gDolly);
    float photoW = 1.0 - smoothstep(0.6, 2.0, -slope);
    if (photoW < 0.999) {
      vec2 puv = march(base, steps, true);
      // Where even the plate runs out (a reveal wider than its strip), a soft
      // blur of it, like fog, rather than streaks.
      vec2 pgrad = vec2(depthOf(puv + vec2(tx.x, 0.0), true) - depthOf(puv - vec2(tx.x, 0.0), true),
                        depthOf(puv + vec2(0.0, tx.y), true) - depthOf(puv - vec2(0.0, tx.y), true)) / (2.0 * tx);
      float plateW = 1.0 - smoothstep(0.6, 2.0, -dot(pgrad, eye - (base - 0.5) * gDolly));
      vec3 plate = mix(textureLod(iChannel3, puv, 5.0).rgb, texture(iChannel3, puv).rgb, plateW);
      col = mix(plate, col, photoW);
      near = mix(depthOf(puv, true), near, photoW);
      gPlateNear = depthOf(puv, true);
      gPlateCol = plate;
      gPhotoW = photoW;
      if (photoW < 0.5) uv = puv;
    }
  }
  //BEAMS
  col = pow(max(col, vec3(1e-6)), vec3(1.7)) * 1.2;
  //ACTOR

  // The light: behind everything nearer than its own depth.
  vec2 L = LIGHT.xy;
  float lightDepth = LIGHT.z;
  float ld = lightDepth - FOCUS;
  vec2 Ls = rollBy((L - 0.5 - eye * ld) / (1.0 - gDolly * ld) * zoom, -gRoll) + 0.5;
  vec2 dl = (uv - L) * vec2(iChannelResolution[1].x / iChannelResolution[1].y, 1.0);
  float behind = mix(smoothstep(lightDepth + 0.08, lightDepth - 0.02, near), 1.0, gSky);
  float swell = mix(0.4, 1.6, uParams[2]) * (0.75 + 0.25 * sin(t * 0.37) + 0.35 * uKick + 1.4 * uAnticipation + 0.6 * exp(-uSinceDrop * 0.6));
  float r = length(dl);
  vec3 glow = TINT * swell * (0.5 * exp(-r * 9.0) + 0.12 * exp(-r * 2.5));
  col += glow * behind;

  // Rays: march the depth map towards the light; open sky and far gaps let light through.
  vec2 suv = fragCoord / iResolution.xy;
  vec2 toL = Ls - suv;
  float shafts = 0.0;
  const int TAPS = 14;
  float j = hash21(fragCoord + fract(t) * 97.0);
  for (int i = 0; i < TAPS; i++) {
    float f = (float(i) + j) / float(TAPS);
    vec2 q = suv + toL * f;
    vec2 quv = clamp(viewUv(screenBase(q * iResolution.xy), lightDepth), 0.0, 1.0);
    shafts += smoothstep(lightDepth + 0.06, lightDepth - 0.04, nearAt(quv)) * (1.0 - f);
  }
  shafts /= float(TAPS) * 0.5;
  float fall = exp(-length((suv - Ls) * vec2(iResolution.x / iResolution.y, 1.0)) * 2.2);
  col += TINT * shafts * fall * swell * 0.35 * (1.0 - 0.6 * near);

  // Fog banks at two depths, drifting; each shows only where the picture lies behind it.
  float fogAmt = mix(0.2, 1.1, uParams[1]) * (0.85 + 0.15 * uKick);
  vec3 fogCol = mix(vec3(0.05, 0.06, 0.08), TINT * 0.35, 0.35) + TINT * 0.25 * fall * swell;
  for (int k = 0; k < 2; k++) {
    float fz = k == 0 ? 0.3 : 0.62;
    vec2 fuv = viewUv(base, fz);
    float sheet = fbm(vec2(fuv.x * 3.0 + t * 0.013 * (1.0 + float(k)) + float(k) * 7.0, fuv.y * 5.0 - t * 0.004));
    sheet = smoothstep(0.35, 0.85, sheet) * smoothstep(0.85, 0.15, fuv.y + 0.2 * float(k));
    float cover = mix(smoothstep(fz + 0.06, fz - 0.06, near), 1.0, gSky);
    col = mix(col, fogCol, sheet * cover * fogAmt * (k == 0 ? 0.55 : 0.35));
  }
  // Distance haze, thickest in the far plane.
  col = mix(col, fogCol * 0.8, mix((1.0 - near) * (1.0 - near), 1.0, gSky) * 0.35 * fogAmt);

  // Lasers, an effect that comes and goes: on some four-bar blocks (more with
  // the slider), always through the build before a drop and just after it.
  // The picture is a 3D surface: every pixel a point at its depth. Each block
  // a laser source sits far outside the frame. Beam blocks: a fan of rays aimed
  // at points of the landscape, sweeping on the beat, traced through the depth
  // map to the first surface they meet; they land there as a hard, blown-out
  // spot with a spill of light on the surface around it, and show in the haze
  // only in front of things. Scan blocks: fans of light whose plane cuts the
  // landscape along a line that follows its contours and sweeps across it,
  // with a faint fan in the haze. The light takes the surface's own colour.
  // Fades over a quarter bar, never blinks.
  float lasers = uParams[3];
  float block = floor(uBarTime / 4.0);
  float inBlock = uBarTime - block * 4.0;
  float pick = hash11(block * 7.31 + uCam.y * 91.0);
  float forced = max(step(0.25, uAnticipation), step(uSinceDrop, 8.0));
  float laserOn = max(step(pick, lasers * 0.7), forced) * step(0.01, lasers);
  laserOn *= smoothstep(0.0, 0.25, inBlock) * smoothstep(4.0, 3.75, inBlock);
  if (laserOn > 0.001) {
    vec2 ka = vec2(iChannelResolution[1].x / iChannelResolution[1].y, 1.0);
    float px = 1.3 / iResolution.y;
    vec3 P = toWorld(uv, near);
    vec3 albedo = texture(iChannel1, uv).rgb;
    // The surface one pixel right and up (from the depth map, not from screen
    // derivatives, which come in 2x2 blocks). Lines on the surface fade where
    // the depth is too ragged (foliage) to carry them.
    vec2 texel = 1.0 / (iResolution.xy * zoom);
    float nx = nearAt(uv + vec2(texel.x, 0.0));
    float ny = nearAt(uv + vec2(0.0, texel.y));
    vec3 dPx = toWorld(uv + vec2(texel.x, 0.0), nx) - P;
    vec3 dPy = toWorld(uv + vec2(0.0, texel.y), ny) - P;
    float smoothSurface = smoothstep(0.06, 0.015, abs(nx - near) + abs(ny - near));
    vec3 hb = vec3(hash11(block * 3.1 + 0.7), hash11(block * 5.7 + 1.3), hash11(block * 9.3 + 2.9));
    int side = int(floor(hb.x * 5.0));
    vec2 O = side == 0 ? vec2(-0.3, 1.25) : side == 1 ? vec2(0.5, 1.35) : side == 2 ? vec2(1.3, 1.25) : side == 3 ? vec2(-0.4, 0.75) : vec2(1.4, 0.8);
    vec3 S = vec3((O - 0.5) * ka * 15.0, 15.0);
    float haze = fbm3(vec2(base.x * 2.2 + t * 0.017, base.y * 3.0 - t * 0.007));
    float scatter = 0.55 + 0.9 * smoothstep(0.25, 0.8, haze) * mix(0.6, 1.3, uParams[1]);
    float sweep = sin(TAU * uBeatTime / 16.0 + hb.y * TAU);
    float scan = step(0.55, hash11(block * 2.3 + 4.1));
    vec3 air = vec3(0.0);
    vec3 lit = vec3(0.0);
    if (scan < 0.5) {
      int count = 3 + int(floor(hb.y * 2.99));
      float spread = 0.08 + 0.07 * hb.z;
      for (int i = 0; i < 5; i++) {
        if (i >= count) break;
        float k = float(i) - 0.5 * float(count - 1);
        vec3 c = LASER.x < 0.0 ? 0.5 + 0.5 * cos(TAU * (float(i) / float(count) + vec3(0.0, 0.33, 0.67))) : LASER;
        vec2 T = vec2(0.3 + 0.4 * hb.y + spread * k + 0.2 * sweep, 0.18 + 0.35 * hb.z + 0.06 * sin(TAU * uBeatTime / 8.0 + k));
        T = clamp(T, 0.04, 0.96);
        vec3 PT = toWorld(T, nearAt(T));
        // Trace from the source to where the beam first crosses the visible
        // surface (in front of it, then behind it within a thin shell), refine
        // the crossing, and end the beam exactly on the surface: a tip left
        // inside or behind an object would glow round its silhouette.
        vec3 H = PT;
        float fa = 0.0;
        for (int j = 1; j <= 24; j++) {
          float f = float(j) / 24.0;
          vec3 X = mix(S, PT, f);
          vec2 xu = X.xy / X.z / ka + 0.5;
          if (xu.x < 0.0 || xu.x > 1.0 || xu.y < 0.0 || xu.y > 1.0) { fa = f; continue; }
          float zs = depthZ(nearAt(xu));
          if (X.z <= zs) { fa = f; continue; }
          if (X.z < zs * 1.12 + 0.15) {
            float fb = f;
            for (int r = 0; r < 6; r++) {
              float fm = 0.5 * (fa + fb);
              vec3 M = mix(S, PT, fm);
              vec2 mu = clamp(M.xy / M.z / ka + 0.5, 0.0, 1.0);
              if (M.z > depthZ(nearAt(mu))) fb = fm; else fa = fm;
            }
            vec3 M = mix(S, PT, fb);
            vec2 mu = clamp(M.xy / M.z / ka + 0.5, 0.0, 1.0);
            H = toWorld(mu, nearAt(mu));
            break;
          }
          fa = f;
        }
        // On the surface: a small hard spot, and the light spilling round it.
        float dh = length(P - H);
        float R = 0.9 * px * H.z;
        float spot = smoothstep(R, 0.75 * R, dh);
        float spill = exp(-dh / (7.0 * R));
        lit += c * spill * (0.15 + 2.2 * albedo) + mix(c, vec3(1.0), 0.6) * spot * 3.2;
        // In the air: the segment source-to-hit, only where it passes in front of the surface.
        vec3 d2 = H - S;
        float a = dot(P, P);
        float e = dot(d2, d2);
        float b = dot(P, d2);
        float cc = dot(P, -S);
        float ff = dot(d2, -S);
        float den = max(a * e - b * b, 1e-6);
        float tt = clamp((b * ff - cc * e) / den, 0.0, 1.0);
        float ss = clamp((b * tt + ff) / e, 0.0, 1.0);
        tt = clamp((b * ss - cc) / a, 0.0, 1.0);
        vec3 gap = P * tt - (S + d2 * ss);
        float zc = max(P.z * tt, 0.1);
        float w = max(px * zc, 0.004 + 0.01 * ss);
        float dist = length(gap);
        float core = exp(-sq(dist / max(0.45 * w, px * zc)));
        float body = 0.4 * exp(-sq(dist / (2.2 * w))) + 0.08 * exp(-dist / (6.0 * w));
        float inFront = step(tt, 0.999);
        air += (mix(c, vec3(1.0), 0.45) * core * 1.2 + c * body * scatter) * inFront * smoothstep(0.0, 0.08, ss) * mix(0.35, 1.0, ss);
      }
    } else {
      int count = 1 + int(floor(hb.z * 1.99));
      for (int i = 0; i < 2; i++) {
        if (i >= count) break;
        vec3 c = LASER.x < 0.0 ? 0.5 + 0.5 * cos(TAU * (0.3 * float(i) + hb.x + vec3(0.0, 0.33, 0.67))) : LASER;
        float row = 0.12 + 0.5 * (0.5 + 0.5 * sin(TAU * uBeatTime / 16.0 + hb.y * TAU + float(i) * 2.2));
        vec2 Au = vec2(0.06, row + 0.08 * (hb.x - 0.5));
        vec2 Bu = vec2(0.94, row - 0.08 * (hb.x - 0.5));
        vec3 A = toWorld(Au, nearAt(Au));
        vec3 B = toWorld(Bu, nearAt(Bu));
        vec3 n = normalize(cross(A - S, B - S));
        // On the surface: the line where the fan's plane meets the landscape,
        // measured in screen pixels so it stays one clean stroke at any slope.
        // A glancing hit spreads the line but dims it, like real light; the band is capped.
        float sd = dot(P - S, n);
        float footprint = px * P.z;
        float rate = abs(dot(dPx, n)) + abs(dot(dPy, n));
        float dp = abs(sd) / max(rate, 0.35 * footprint);
        float energy = clamp(rate / footprint, 0.25, 1.0);
        float stroke = smoothstep(1.8, 0.9, dp) * 2.6;
        float glow = exp(-dp / 6.0) * 0.8;
        lit += (c * glow * (0.12 + 1.8 * albedo) + mix(c, vec3(1.0), 0.6) * stroke) * energy * smoothSurface;
        // In the haze: the fan between its two edge rays, in front of the surface.
        float sa = dot(-S, n);
        float sb = dot(P - S, n);
        if (sa * sb < 0.0) {
          vec3 X = P * (sa / (sa - sb));
          float within = step(0.0, dot(cross(A - S, X - S), n)) * step(0.0, dot(cross(X - S, B - S), n));
          float graze = 0.05 / (abs(dot(normalize(P), n)) + 0.12);
          air += c * graze * within * scatter * 0.35;
        }
      }
    }
    col += (air * (0.96 + 0.08 * hash21(fragCoord + fract(t) * 61.0)) + lit) * laserOn;
  }

  // Ash and dust in front of the lens, falling slowly, sliding with the near plane.
  vec2 ap = p * 6.0 + vec2(eye.x * 30.0, t * 0.08 + eye.y * 30.0);
  float ash = motes(ap, 0.18, 900.0) + 0.6 * motes(ap * 0.55 + vec2(3.1, t * 0.03), 0.12, 300.0);
  col += (vec3(0.75, 0.72, 0.68) * 0.08 + TINT * 0.12 * fall * swell) * ash;

  col *= 0.95 + 0.1 * uEnergy;
  outColor = vec4(photo(col, fragCoord, p), 1.0);
}`;

/**
 * Actors: things that move inside a depthscape (a portal, a fire, meteors),
 * drawn after the photo and before the light, fog and ash, so the shared
 * atmosphere covers them like everything else. Each sits on a layer at a depth
 * z (1 nearest): `layerP` gives the layer's picture point under this pixel
 * (height 1, centred, y up) and `layerCover` how much of it shows (only where
 * the photo lies behind it). An actor may raise `near` where it is opaque.
 */
const ACTOR_LIB = `vec2 layerP(vec2 base, float z) {
  vec2 q = viewUv(base, z);
  return (q - 0.5) * vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
}
// Anti-aliased in screen space: across a depth edge the hit jumps from one side to
// the other within a pixel, and fwidth spreads the cover over that pixel.
float layerCover(float z, float near) {
  float w = max(fwidth(near), 0.02);
  return mix(clamp((z + 0.03 - near) / w + 0.5, 0.0, 1.0), 1.0, gSky);
}
// A new sky goes in by the soft sky matte (iChannel0, tools/landscapes/matte.py)
// over the old one (the plate has the wires and edges painted out), so soft
// edges, gaps in foliage and thin wires keep their anti-aliasing; without a
// matte, by the depth edge. Mixed pixels then count as partly sky for the
// light, the fog and the other layers, linearly (gSky). matte.py also spreads the land's depth
// a few texels into the sky, so an edge's mixed pixels move with the edge.
// The photo's part of a pixel and the plate's part (where a move uncovers what the
// photo never saw) take the new sky separately: the photo's by its matte, the
// plate's by its own depth, so a strip uncovered behind a treeline gets the whole
// new sky, not the photo's old one.
vec3 oldSky(vec3 col) {
  return iChannelResolution[0].x > 1.0 && iChannelResolution[3].x > 1.0 ? pow(max(texture(iChannel3, gPhotoUv).rgb, vec3(1e-6)), vec3(1.7)) * 1.2 : col;
}
void putSky(inout vec3 col, vec3 sky, vec3 old) {
  float mp = smoothstep(0.05, 0.01, gPhotoNear);
  if (iChannelResolution[0].x > 1.0) mp = max(texture(iChannel0, gPhotoUv).r, mp);
  float mq = smoothstep(0.05, 0.01, gPlateNear);
  vec3 plate = pow(max(gPlateCol, vec3(1e-6)), vec3(1.7)) * 1.2;
  col += mix(mq * (sky - plate), mp * (sky - old), gPhotoW);
  gSky = mix(mq, mp, gPhotoW);
}
`;

interface DepthscapeOptions {
  /** Depth (1 nearest) of the beams lifted out of the photo (tools/landscapes/beams.py). */
  beams?: number;
  /** GLSL defining \`void actor(vec2 base, vec2 uv, inout vec3 col, inout float near)\`. */
  actor?: string;
  tags?: SceneSpec['tags'];
  /** Default of the Lasers slider. */
  lasers?: number;
  /** The photo has a soft sky matte (`<id>-matte.png`, iChannel0); not with beams. */
  matte?: boolean;
  /** Default of the Drift slider: how far the camera moves (shots, orbit). */
  drift?: number;
  /** A data image the actor reads, bound to iChannel0; not with beams or a matte. */
  actorImage?: SceneImage;
}

/** One Depthscape per prepared photograph (tools/landscapes/prepare.py). */
/** `laser`: beam colour, taken from the lights in the photo; x < 0 gives every beam its own rainbow hue. */
function depthscape(
  id: string,
  name: string,
  light: [number, number, number],
  tint: [number, number, number],
  laser: [number, number, number],
  { beams, actor, tags, lasers, matte, drift, actorImage }: DepthscapeOptions = {},
  photoId = id,
): SceneSpec {
  const v = (a: number[]) => `vec3(${a.map((x) => x.toFixed(3)).join(', ')})`;
  const photo = beams === undefined ? `landscapes/${photoId}.jpg` : `landscapes/${photoId}-clean.jpg`;
  const shader = DEPTHSCAPE.replace('  //BEAMS\n', beams === undefined ? '' : BEAM_LAYER)
    .replace('//ACTORFN\n', actor === undefined ? '' : `${ACTOR_LIB}${actor}\n`)
    .replace('  //ACTOR\n', actor === undefined ? '' : '  actor(base, uv, col, near);\n');
  return {
    id,
    name,
    tags: tags ?? ['AMBIENT', 'COOLDOWN', 'BUILDUP'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    params: [param('Drift', drift ?? 0.5), param('Fog', 0.5), param('Light', 0.5), param('Lasers', lasers ?? 0.5)],
    images: [
      photo,
      { url: `landscapes/${photoId}-depth.png`, encoding: 'depth16' },
      `landscapes/${photoId}-plate.jpg`,
      ...(beams !== undefined ? [`landscapes/${photoId}-beams.jpg`] : matte === true ? [{ url: `landscapes/${photoId}-matte.png`, encoding: 'linear' as const }] : actorImage !== undefined ? [actorImage] : []),
    ],
    source: `#define LIGHT ${v(light)}\n#define TINT ${v(tint)}\n#define LASER ${v(laser)}\n#define BEAMS ${(beams ?? -1).toFixed(3)}\n${shader}`,
  };
}

/**
 * Suburb Portal: the cloud deck over a real suburban treeline tears open into
 * a radiant hole; its beam falls behind the trees and backlights them. The
 * telephone wires and the trees cover sky, hole and beam by their depth.
 * Tension and the drop forecast widen the opening, the drop flares it, beats
 * pulse the beam. The Light slider scales the portal.
 */
const SUBURB_PORTAL = `// The hole and the treeline top under it, in picture coordinates.
const vec2 PC = vec2(-0.12, 0.27);
const float HORIZON = -0.07;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.03 + 0.05 * uFlow;
  float amt = mix(0.4, 1.6, uParams[2]);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  vec3 gold = mix(TINT, rich(uPalette[2], 0.55), 0.4);
  float open = 0.8 + 0.3 * uTension + 0.35 * uAnticipation + 0.3 * exp(-uSinceDrop * 0.7);
  float R = 0.1 * open;

  // Sky layer: the cloud deck swirled round the hole, silver linings, rays, the other side.
  vec2 p = layerP(base, 0.0);
  vec2 d = p - PC;
  d.y *= 1.35;
  float r = length(d);
  float a = atan(d.y, d.x);
  vec3 old = oldSky(col);
  vec3 sky = old + gold * 0.05 * exp(-r * 3.2) * amt;
  float swirl = 1.4 * exp(-r * 5.0) + 0.15 * t;
  vec2 q = d * rot(swirl);
  q.y /= 0.35 + 0.65 * smoothstep(HORIZON - 0.05, 0.45, p.y);
  q *= 2.4;
  vec2 drift = vec2(t * 1.5, 0.0) + uCam.xy * 17.0;
  float dens = fbm(q + drift);
  float dens2 = fbm3(q + drift + normalize(-d + 1e-4) * 0.18);
  float cov = smoothstep(0.42, 0.68, dens) * smoothstep(R * 1.1, R * 3.2, r);
  float silver = clamp((dens - dens2) * 5.0, 0.0, 1.0);
  float lit = exp(-max(r - R, 0.0) * 4.5);
  vec3 cloud = vec3(0.022, 0.024, 0.032) * (0.6 + 0.8 * dens) + (gold * 0.9 * lit + holy * 1.8 * silver * lit) * (1.0 + 0.25 * uBeat) * amt;
  sky = mix(sky, cloud, cov);
  float rays = pow(max(gnoise(vec2(a * 5.0, t * 3.0)), 1e-6), 3.0) + 0.5 * pow(max(gnoise(vec2(a * 13.0 + 4.0, -t * 2.0)), 1e-6), 4.0);
  sky += holy * rays * exp(-max(r - R, 0.0) * 3.5) * (1.0 - 0.75 * cov) * (0.4 + 0.5 * uBeat + 0.5 * uAnticipation) * amt;
  float edge = R * (1.0 + 0.12 * (gnoise(vec2(a * 4.0, t * 4.0)) - 0.5) + 0.04 * uKickPulse);
  float rr = r / edge;
  float halos = 0.5 + 0.5 * sin(rr * 14.0 - uBeatTime * PI * 0.5);
  vec3 inner = holy * (0.75 - 0.35 * rr) + mix(gold, uPalette[3], 0.4 + 0.3 * sin(rr * 5.0)) * halos * 0.55;
  sky = mix(sky, inner * amt, smoothstep(1.0, 0.86, rr));
  sky += holy * exp(-sq((rr - 1.0) * 14.0)) * (2.0 + 1.2 * uBeat) * amt;
  putSky(col, sky, old);

  // The beam, on a layer just behind the trees: widening on its way down, streaked, dust rising.
  vec2 pb = layerP(base, 0.06);
  float below = PC.y - pb.y;
  float bx = (pb.x - PC.x) / (R * 0.55 + below * 0.2);
  float beamMask = exp(-bx * bx * 1.6) * smoothstep(0.0, 0.08, below);
  float streak = 0.6 + 0.6 * gnoise(vec2(bx * 6.0, pb.y * 2.0 + uBeatTime * 0.25 + 0.4 * uFlow));
  float beam = beamMask * streak * (0.55 + 0.45 * uBeat + 0.6 * uKickPulse + 0.5 * uTension) * amt;
  float dust = motes(pb * 22.0 + vec2(0.0, -uSceneTime * 0.6 - 1.5 * uFlow), 0.5, 220.0);
  vec3 shaft = holy * (beam * 1.2 + dust * 2.0 * beamMask * (0.6 + 1.6 * uAir) * amt);
  shaft += gold * exp(-sq((pb.y - HORIZON) * 9.0) - abs(pb.x - PC.x) * 3.0) * (0.4 + 0.6 * beam) * amt;
  col += shaft * layerCover(0.06, near);

  // Fireflies over the lawn, in front of the trees.
  vec2 pf = layerP(base, 0.4);
  float flies = motes(pf * 9.0 + vec2(0.3 * sin(uSceneTime * 0.3), 0.0), 0.12, 300.0) * pow(max(0.5 + 0.5 * sin(uSceneTime * 1.7 + pf.x * 40.0), 1e-6), 6.0);
  col += mix(gold, vec3(0.8, 1.0, 0.5), 0.5) * flies * step(pf.y, HORIZON) * layerCover(0.4, near) * amt;
}`;

/**
 * Ridge Omen: a real conifer ridge with the forest burning behind it. Flames
 * on a layer between the near treeline and the far hills, smoke lit from
 * below, meteors falling on the beat (a large one each bar) that vanish behind
 * the trees, embers drifting forward, one shaft of white light as tension
 * rises, and an impact behind the ridge on the drop. The Light slider scales
 * the fire.
 */
const RIDGE_OMEN = `// The treeline top in picture coordinates (it rises to the left).
const float RIDGE = -0.04;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.06 + 0.1 * uFlow;
  float amt = mix(0.4, 1.6, uParams[2]);
  vec3 fire = vec3(1.0, 0.36, 0.06) * 0.6 + rich(uPalette[2], 0.8) * 0.4;
  vec3 ember = vec3(1.0, 0.55, 0.2);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  float heat = amt * (0.75 + 0.35 * uEnergy + 0.3 * uKickPulse);

  // Sky: glow over the fire, smoke rising lit from below, a shaft of light, meteors.
  vec2 p = layerP(base, 0.0);
  float above = p.y - RIDGE;
  vec3 old = oldSky(col);
  vec3 sky = old + fire * 0.3 * exp(-max(above, 0.0) * 5.0) * heat;
  vec2 smokeQ = vec2(p.x * 1.8 + 0.15 * t, p.y * 1.5 - t * 0.9);
  smokeQ.x += 0.25 * sin(p.y * 2.0 + t);
  float s = fbm(smokeQ + fbm3(smokeQ * 1.3 + vec2(0.0, -t * 0.5)));
  float s2 = fbm3(smokeQ + vec2(0.0, -0.08) + fbm3(smokeQ * 1.3 + vec2(0.0, -t * 0.5)));
  float plume = smoothstep(0.35, 0.7, s) * smoothstep(0.0, 0.12, above) * mix(0.45, 1.0, uParams[1]);
  float under = clamp((s2 - s) * 6.0 + 0.4, 0.0, 1.0);
  vec3 smokeCol = mix(ember * 0.5 * heat * (0.5 + under), vec3(0.05, 0.03, 0.04) * (0.6 + under), smoothstep(0.0, 0.5, above));
  sky = mix(sky, smokeCol, plume);
  float hx = 0.45 * sin(uCam.x * TAU);
  float hope = 0.2 + 0.6 * max(uTension, uAnticipation);
  float sw = 0.04 + 0.12 * (0.5 - p.y);
  sky += holy * exp(-sq((p.x - hx - 0.12 * (0.5 - p.y)) / sw)) * smoothstep(RIDGE, 0.5, p.y) * hope * 0.6;
  float amount = 0.6;
  vec2 dir = normalize(vec2(-0.55, -1.0));
  for (int i = 0; i < 6; i++) {
    float b = floor(uBeatTime) - float(i);
    float age = uBeatTime - b;
    float big = step(mod(b, 4.0), 0.5);
    vec2 hh = hash22(vec2(b, 5.0 + floor(uCam.z * 7.0)));
    if (hh.y > amount + big) continue;
    vec2 head = vec2(-0.6 + 1.5 * hh.x, 0.6) + dir * age * mix(0.35, 0.55, hh.y) * (1.0 + 0.4 * big);
    if (head.y < RIDGE - 0.2) continue;
    vec2 rel = p - head;
    float along = dot(rel, -dir);
    float across = dot(rel, vec2(-dir.y, dir.x));
    float len = 0.15 + 0.25 * big;
    float tail = smoothstep(len, 0.0, along) * step(0.0, along) * exp(-across * across * (big > 0.5 ? 9000.0 : 40000.0));
    float core = exp(-dot(rel, rel) * (big > 0.5 ? 2500.0 : 9000.0));
    sky += mix(ember, holy, 0.6) * (tail * (0.8 + big) + core * (2.5 + 3.0 * big)) * smoothstep(2.6, 1.6, age);
  }
  putSky(col, sky, old);

  // The impact on the drop, behind the ridge.
  float sd = uSinceDrop;
  vec2 pi = layerP(base, 0.06);
  float ir = length((pi - vec2(0.25 * sin(uCam.y * TAU), RIDGE)) * vec2(1.0, 2.2));
  col += mix(holy, ember, 0.4) * exp(-sd * 1.2) * step(0.0, sd) * (1.8 * exp(-ir * 6.0) + 1.0 * exp(-sq((ir - 0.6 * sd) * 18.0))) * layerCover(0.06, near);

  // Flames on a layer between the near treeline and the far hills.
  vec2 pf = layerP(base, 0.3);
  float top = RIDGE - 0.05 + 0.03 * fbm3(vec2(pf.x * 3.0, 5.0));
  float fa = pf.y - top;
  float front = 0.35 + 0.9 * smoothstep(0.3, 0.75, fbm3(vec2(pf.x * 1.4 + 0.2 * t, 3.0)));
  float f = fbm3(vec2(pf.x * 9.0, fa * 4.0 - t * 6.0));
  float flame = smoothstep(0.0, 1.0, (f * front - fa * 7.0 - 0.2) * 2.5) * step(-0.01, fa);
  vec3 flames = mix(fire, vec3(1.0, 0.9, 0.6), smoothstep(0.4, 1.0, flame)) * flame * 2.0 * heat;
  flames += fire * 0.5 * heat * front * exp(-abs(fa) * 18.0);
  col += flames * layerCover(0.3, near);

  // Embers drifting up and forward.
  vec2 pe = layerP(base, 0.7);
  vec2 eg = pe * 26.0 + vec2(1.5 * sin(pe.y * 5.0 + t * 4.0), -uSceneTime * 0.9 - 1.2 * uFlow);
  float spark = motes(eg, 0.12, 350.0) * smoothstep(0.4, RIDGE + 0.05, pe.y) * smoothstep(RIDGE - 0.15, RIDGE, pe.y);
  col += ember * spark * 1.4 * heat * (0.6 + 0.8 * uAir) * layerCover(0.7, near);
}`;

/**
 * Moon Forest: now and then a white hart made of light walks across the misted
 * clearing, always left to right, lighting the mist and the floor round it,
 * behind the near bushes and trunks by the photo's depth. A crossing
 * may start at each MS_CYCLE-beat line with chance MS_CHANCE; its legs step on
 * the beat (one stride per two beats). The Light slider scales its glow.
 */
const MOON_STAG = `#define SG_TEX iChannel0
#define SG_RES iChannelResolution[0].xy
${STAG_SPRITE}
// The clearing floor: its depth (1 nearest) and height in picture coordinates.
const float MS_Z = 0.4;
const float MS_GROUND = -0.13;
const float MS_TALL = 0.17;
// Beats between chances, the chance, and the beats a crossing takes, edge to edge.
const float MS_CYCLE = 128.0;
const float MS_CHANCE = 0.3;
const float MS_WALK = 56.0;
const float MS_EDGE = 1.05;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float cycle = floor(uBeatTime / MS_CYCLE);
  float w = (uBeatTime - cycle * MS_CYCLE) / MS_WALK;
  if (w > 1.0 || hash11(cycle * 7.31 + floor(uCam.x * 61.0)) > MS_CHANCE) return;
  float amt = mix(0.4, 1.6, uParams[2]);
  vec3 holy = mix(vec3(0.9, 0.95, 1.0), uPalette[3], 0.2);
  float x = mix(-MS_EDGE, MS_EDGE, w);
  vec2 p = layerP(base, MS_Z);
  vec2 q = (p - vec2(x, MS_GROUND)) / MS_TALL;
  if (abs(q.x) > 1.6 || q.y < -0.3 || q.y > 1.3) return;
  float show = layerCover(MS_Z, near);
  StagHit sh = sgStag(q, uBeatTime * 0.5);
  vec3 white = holy * amt * (1.4 + 0.3 * uBeat);
  vec3 cool = mix(TINT, uPalette[2], 0.3) * 0.6 * amt;
  vec2 fq = q * vec2(5.0, 3.0) + vec2(-uSceneTime * 0.15, uSceneTime * 0.1);
  vec3 body = sgLight(sh, q, white, cool) * (0.85 + 0.3 * fbm3(fq + fbm3(fq * 0.7 + 3.0)));
  col = mix(col, body, sh.cover * show);
  float d = sh.dist * MS_TALL;
  vec3 spill = white * (0.3 * exp(-d * 600.0) + 0.25 * exp(-d * 90.0)) * sh.halo * (1.0 - sh.cover);
  // The mist round it and the floor at its feet take its light.
  spill += mix(white, cool, 0.4) * 0.1 * exp(-length((q - vec2(0.0, 0.5)) * vec2(0.7, 1.1)) * 1.6);
  spill += white * 0.2 * exp(-sq(q.x * 0.8)) * exp(-abs(q.y) * 7.0) * step(q.y, 0.15);
  col += spill * show;
  float mote = motes(p * 60.0 + vec2(0.0, -uSceneTime * 0.4), 0.1 + 0.3 * uAir, 300.0);
  col += holy * mote * exp(-d * 15.0) * sh.halo * 2.0 * amt * show;
  near = mix(near, max(near, MS_Z), sh.cover * show);
}`;

export const DEPTHSCAPE_SCENES: SceneSpec[] = [
  depthscape('forest-moon', 'Moon Forest', [0.53, 0.55, 0.12], [0.8, 0.9, 1.0], [0.62, 0.82, 1.0], { actor: MOON_STAG, actorImage: STAG_IMAGE }),
  depthscape('rainbow-stag', 'Rainbow Stag', [0.52, 0.5, 0.42], [0.75, 0.45, 1.0], [0.95, 0.25, 1.0]),
  depthscape('barren', 'Barren Rainbow', [0.52, 0.74, 0.04], [1.0, 0.92, 0.8], [-1, 0, 0]),
  depthscape('megalodon', 'Beached Megalodon', [0.74, 0.97, 0.03], [0.45, 1.0, 0.6], [0.25, 1.0, 0.35], { beams: 0.7 }),
  depthscape('fallen-rex', 'Fallen Rex', [0.56, 0.97, 0.08], [0.75, 0.88, 1.0], [0.25, 1.0, 0.35], { beams: 0.76 }),
  depthscape('suburb-portal', 'Suburb Portal', [0.433, 0.43, 0.04], [1.0, 0.93, 0.8], [0.9, 0.95, 1.0], { actor: SUBURB_PORTAL, tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'], lasers: 0, matte: true, drift: 0.15 }, 'suburb'),
  depthscape('ridge-omen', 'Ridge Omen', [0.5, 0.45, 0.3], [1.0, 0.45, 0.14], [1.0, 0.5, 0.2], { actor: RIDGE_OMEN, tags: ['DROP', 'PEAK', 'BUILDUP', 'GROOVE'], lasers: 0, matte: true, drift: 0.15 }, 'ridge'),
];

export const INNER_SCENES: SceneSpec[] = [
  {
    id: 'portal',
    name: 'Portal',
    tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: false,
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
    images: [STAG_IMAGE],
    source: STAG,
  },
  {
    id: 'omen',
    name: 'Omen',
    tags: ['DROP', 'PEAK', 'BUILDUP', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: false,
    params: [param('Fire', 0.5), param('Meteors', 0.6), param('Smoke', 0.6)],
    source: OMEN,
  },
  ...DEPTHSCAPE_SCENES,
];
