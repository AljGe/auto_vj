/**
 * Inner Landscape: night landscapes in a biospiritual, photographic
 * register, drawn (portal, stag, omen) or made from a photograph and its
 * depth map (the depthscapes). Ordinary suburban nature turned uncanny by white light: a portal
 * tearing the cloud deck, a stag made of light, a forest fire under falling
 * meteors. No people; the light is the subject.
 */

import type { SceneImage, SceneSpec, SceneSplat } from '../engine/showState';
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
  float a = fastAtan(d.y, d.x);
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
  if (any(lessThan(c, vec2(0.0))) || any(greaterThan(c, SG_CELL))) return h;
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
${STAG_SPRITE}vec3 forest(vec2 p, vec2 sp, float scroll, float stepPh, float glowAmt, vec3 holy, vec3 tint, vec3 fogCol, float t) {
  // Twilight sky behind the distant clearing, softly lit above the stag.
  vec3 nightSky = rich(uPalette[0], 0.55) * 0.05;
  vec3 duskSky = mix(fogCol * 1.4, tint * 0.24, 0.45);
  vec3 col = mix(duskSky, nightSky, smoothstep(-0.15, 0.55, p.y));
  float skyGlow = exp(-length((p - vec2(sp.x, 0.12)) * vec2(1.1, 1.8)) * 2.4);
  col += mix(tint, holy, 0.65) * 0.24 * skyGlow * glowAmt;
  // Soft moonlit clouds drifting behind the canopy.
  float cld = fbm3(vec2(p.x * 1.6 + scroll * 0.08 + t * 0.4, p.y * 3.8 + uCam.y * 7.0));
  col += (fogCol * 0.8 + holy * 0.14 * skyGlow) * smoothstep(0.38, 0.78, cld) * smoothstep(-0.08, 0.48, p.y);
  // Distant canopy horizon silhouette.
  float farTop = canopy(p.x * 1.1 + scroll * 0.12, -0.05, 11.0 + floor(uCam.z * 5.0));
  float farMask = smoothstep(farTop + 0.012, farTop - 0.012, p.y);
  col = mix(col, mix(nightSky * 1.2, fogCol * 0.7, 0.55), farMask * 0.82);

  float density = mix(2.4, 5.6, uParams[0]);
  for (int k = 3; k >= 0; k--) {
    float fk = float(k);
    float z = 1.0 + fk * 0.85;
    float x = p.x * z + scroll / z + fk * 7.3;
    float cell = floor(x * density / z);
    float h = hash11(cell * 1.7 + fk * 13.1);
    float h2 = hash11(cell * 4.3 + fk * 9.7);
    float cx = (cell + 0.5 + 0.58 * (h - 0.5)) * z / density;
    // Slight organic trunk lean, buttress flare near ground, and gentle sway in width.
    float yAbove = max(p.y + 0.24, 0.0);
    float lean = (h2 - 0.5) * 0.08 * yAbove + 0.012 * sin(p.y * 5.0 + cell * 2.1);
    float flare = 1.0 + 0.65 * exp(-yAbove * 14.0);
    float taper = max(0.55, 1.0 - yAbove * 0.42);
    float w = (0.022 + 0.028 * hash11(cell * 3.1 + fk)) * flare * taper / sqrt(z);
    float dx = x - (cx + lean);
    float trunk = smoothstep(w * 1.05, w * 0.78, abs(dx)) * step(0.24, h);
    // High overhanging boughs/foliage cluster on taller trees.
    float crownY = 0.22 + 0.22 * h2;
    float bough = 0.0;
    if (p.y > crownY - 0.12 && h > 0.35) {
      float bnoise = fbm3(vec2(x * 7.0 + cell, p.y * 9.0 + fk * 3.0));
      float span = 0.22 / sqrt(z);
      bough = smoothstep(0.46, 0.68, bnoise) * smoothstep(span, span * 0.2, abs(dx)) * smoothstep(crownY - 0.12, crownY + 0.08, p.y);
    }
    float treeMask = clamp(max(trunk, bough * 0.92), 0.0, 1.0);
    float bark = 0.68 + 0.64 * gnoise(vec2(dx / max(w, 1e-4) * 3.2, p.y * 28.0 / z + cell));
    float screenX = (cx - scroll / z - fk * 7.3) / z;
    float light = exp(-abs(screenX - sp.x) * 3.8) * glowAmt;
    float side = clamp(0.5 + 0.5 * sign(sp.x - screenX) * dx / max(w, 1e-4), 0.0, 1.0);
    // Backlit silhouette rim where the luminous stag shines past the edge of a trunk.
    float rim = smoothstep(w * 0.6, w * 1.05, abs(dx)) * trunk * light * (0.45 + 0.85 * side);
    float fog = 1.0 - exp(-fk * 0.52);
    vec3 trunkCol = (tint * 0.018 + (holy * 0.55 + tint * 0.45) * light * (0.14 + 0.86 * side * side) / z) * bark;
    trunkCol += holy * rim * 0.55 / z;
    col = mix(col, mix(trunkCol, fogCol, fog), treeMask);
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
    float wd0 = ground - p.y;
    pr.y = 2.0 * ground - p.y;
    pr.x += (0.0022 * sin(p.y * 85.0 + uSceneTime * 2.1) + 0.0012 * cos(p.x * 26.0 - uSceneTime * 1.4)) * smoothstep(0.0, 0.06, wd0);
  }
  vec2 qr = (pr - sp) / size;
  vec3 col = forest(pr, sp, scroll, stepPh, glowAmt, holy, tint, fogCol, t);

  // Mist band lit by the stag.
  float mist = fbm3(vec2(pr.x * 2.0 + t * 3.0, pr.y * 6.0) + uCam.yz * 9.0);
  float near = exp(-length((pr - sp - vec2(0.05, 0.2)) * vec2(1.2, 2.5)) * 2.2);
  col += (fogCol * 2.0 + holy * near * glowAmt * 0.65) * smoothstep(0.35, 0.8, mist) * smoothstep(0.28, -0.16, pr.y);

  // Parting divine shaft from above, streaked softly.
  float sx = pr.x - sp.x - 0.04 - 0.14 * (pr.y - ground);
  float shaft = exp(-sq(sx * 6.5)) * smoothstep(ground, 0.5, pr.y);
  float streak = 0.65 + 0.5 * gnoise(vec2(sx * 18.0, pr.y * 2.2 + t * 2.0));
  col += holy * shaft * streak * 0.22 * (0.6 + 0.4 * uBeat + 0.6 * uAnticipation);

  // The stag: a white hart made of light, overexposed like a photograph of
  // something too bright, with a subtle pentimento ghost stride trailing behind it.
  StagHit sh = sgStag(qr / 0.5, stepPh);
  StagHit shGhost = sgStag((qr - vec2(-0.045, 0.012)) / 0.5, stepPh - 0.08);
  float d = sh.dist * 0.5 * size;
  float inside = sh.cover;
  vec2 fq = qr * vec2(6.0, 4.0) + vec2(-t * 3.0, t * 2.0);
  float flow = fbm3(fq + fbm3(fq * 0.7 + 3.0));
  vec3 white = holy * glowAmt * (0.92 + 0.22 * uBeat);
  vec3 cool = mix(tint, uPalette[2], 0.4) * 0.6 * glowAmt;
  // Pentimento spectral under-echo behind the moving hart.
  vec3 ghostBody = sgLight(shGhost, (qr - vec2(-0.045, 0.012)) / 0.5, white, cool);
  col += ghostBody * shGhost.cover * (1.0 - inside) * (0.14 + 0.12 * uTension + 0.08 * uMid);
  vec3 body = sgLight(sh, qr / 0.5, white, cool) * (0.85 + 0.3 * flow);
  col = mix(col, body, inside);
  col += white * (0.32 * exp(-d * 240.0) + 0.28 * exp(-d * 32.0)) * sh.halo * (1.0 - inside);
  col += mix(white, cool, 0.4) * 0.14 * exp(-length((pr - sp - vec2(0.0, 0.18)) * vec2(1.4, 2.2)) * 3.8);
  col += white * 0.28 * exp(-sq((pr.x - sp.x) * 3.8)) * exp(-abs(pr.y - ground) * 38.0);

  // Motes shed from the outline, drifting up.
  float mote = motes(pr * 30.0 + vec2(0.0, -uSceneTime * 0.5 - 0.8 * uFlow), 0.08 + 0.4 * uParams[2], 300.0);
  col += holy * mote * (exp(-max(d, 0.0) * 12.0) * 2.0 * sh.halo + 0.012) * (0.7 + 1.5 * uAir);

  if (refl > 0.5) {
    float wd = ground - p.y;
    col *= 0.48 * (1.0 - smoothstep(0.0, 0.32, wd) * 0.48);
    // Concentric water ripple expanding from the stag's step on every beat.
    float rp = fract(uBeatTime * 0.5);
    float rad = length(vec2((p.x - sp.x) * 1.1, wd * 5.2));
    float ring = exp(-sq((rad - rp * 0.42) * 36.0)) * (1.0 - rp) * exp(-wd * 10.0);
    col += holy * ring * 0.42 * glowAmt;
    col += holy * 0.26 * pow(max(gnoise(vec2(p.x * 30.0, wd * 200.0 - uSceneTime)), 1e-6), 6.0) * exp(-abs(p.x - sp.x) * 2.8);
    col = mix(col, fogCol, smoothstep(0.005, 0.0, wd) * 0.55);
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
// Added only to scenes with a beam layer (uses the fourth image channel).
const BEAM_LAYER = `  // Beams painted into the photo, lifted onto their own layer at the
  // depth where they land: they move with the subject, and nearer things cover them.
  if (iChannelResolution[0].x > 1.0) {
    vec2 buv = viewUv(base, BEAMS);
    vec2 inside = step(vec2(0.0), buv) * step(buv, vec2(1.0));
    float cover = smoothstep(BEAMS + 0.06, BEAMS + 0.01, near);
    col += texture(iChannel0, buv).rgb * cover * inside.x * inside.y * (0.9 + 0.25 * uKick);
  }
`;

/** Shared depth, world projection, Hi-Z, and laser choreography helpers for prepass and main pass. */
const DEPTHSCAPE_SHARED = `float nearAt(vec2 uv) {
  return dot(texture(iChannel2, uv).rg, vec2(65280.0, 255.0) / 65535.0);
}
float depthOf(vec2 uv, bool plate) {
  return plate ? texture(iChannel2, uv).b : nearAt(uv);
}
// Conservative Hi-Z (max, min) depth range for photo or plate at a UV and mip level.
vec2 hiZRange(vec2 uv, float lod, bool plate) {
  vec4 h = textureLod(uDepthHiZ, clamp(uv, 0.001, 0.999), lod);
  return plate ? h.ga : h.rb;
}
float hiZMax(vec2 uv, float lod, bool plate) {
  return hiZRange(uv, lod, plate).x;
}
// Pseudo-distance for a depth value (1 nearest), camera at origin looking down +z.
float depthZ(float n) {
  return 1.0 / (0.06 + 0.94 * n);
}
vec3 toWorld(vec2 uv, float n) {
  float z = depthZ(n);
  vec2 ka = vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
  return vec3((uv - 0.5) * ka * z, z);
}
float laserGate(out float block, out vec3 hb, out float scan, out float sweep, out float spread) {
  float lasers = uParams[3];
  block = floor(uBarTime / 4.0);
  float inBlock = uBarTime - block * 4.0;
  float pick = hash11(block * 7.31 + uCam.y * 91.0);
  float forced = max(step(0.25, uAnticipation), step(uSinceDrop, 8.0));
  float on = max(step(pick, lasers * 0.72), forced) * step(0.01, lasers);
  on *= smoothstep(0.0, 0.25, inBlock) * smoothstep(4.0, 3.75, inBlock);
  hb = vec3(hash11(block * 3.1 + 0.7), hash11(block * 5.7 + 1.3), hash11(block * 9.3 + 2.9));
  // Favor individual beams (~82%) over volumetric scan fans (~18%).
  scan = step(0.82, hash11(block * 2.3 + 4.1));
  sweep = sin(TAU * uBeatTime / 16.0 + hb.y * TAU)
        + 0.20 * sin(TAU * uBeatTime / 4.0 + hb.z * TAU) * (0.35 + 0.65 * uEnergy);
  spread = (0.072 + 0.075 * hb.z) * (0.85 + 0.35 * uTension + 0.25 * uAnticipation);
  return on;
}
// Distant off-frame 3D projector rigs: always well outside the picture and far away
// so individual beams sweep across the landscape in clean, gently converging shafts.
vec3 laserSource(vec3 hb, vec2 ka) {
  int side = int(floor(hb.x * 5.0));
  vec2 O;
  float sz;
  if (side == 0) { O = vec2(-0.35 - 0.40 * hb.y, 1.55 + 0.35 * hb.z); sz = mix(2.6, 5.2, hb.z); }
  else if (side == 1) { O = vec2(0.50 + 0.55 * (hb.y - 0.5), 1.65 + 0.45 * hb.z); sz = mix(2.8, 5.8, hb.z); }
  else if (side == 2) { O = vec2(1.35 + 0.40 * hb.y, 1.55 + 0.35 * hb.z); sz = mix(2.6, 5.2, hb.z); }
  else if (side == 3) { O = vec2(-0.65 - 0.35 * hb.y, 1.15 + 0.35 * hb.z); sz = mix(2.4, 4.8, hb.z); }
  else { O = vec2(1.65 + 0.35 * hb.y, 1.15 + 0.35 * hb.z); sz = mix(2.4, 4.8, hb.z); }
  return vec3((O - 0.5) * ka * sz, sz);
}
vec3 laserBeamAim(int i, int count, vec3 hb, float sweep, float spread) {
  float k = float(i) - 0.5 * float(count - 1);
  vec2 T = vec2(
    0.34 + 0.32 * hb.y + spread * k + 0.14 * sweep,
    0.16 + 0.36 * hb.z + 0.05 * sin(TAU * uBeatTime / 8.0 + k * 1.1)
  );
  T = clamp(T, 0.14, 0.86);
  float tn = max(nearAt(T), 0.14);
  return toWorld(T, tn);
}
void laserScanPlane(
  int i,
  vec3 hb,
  vec3 S,
  vec2 ka,
  out vec3 dA,
  out vec3 dB,
  out vec3 n,
  out vec3 uPerp,
  out float spanAngle
) {
  float row = 0.18 + 0.44 * (0.5 + 0.5 * sin(TAU * uBeatTime / 16.0 + hb.y * TAU + float(i) * 2.2));
  float tilt = 0.075 * (hb.x - 0.5) + 0.035 * sin(TAU * uBeatTime / 8.0 + float(i));
  vec2 Au = vec2(0.08, clamp(row + tilt, 0.10, 0.84));
  vec2 Bu = vec2(0.92, clamp(row - tilt, 0.10, 0.84));
  // Smooth world-space scan depth (avoid wild single-pixel Z flips between twigs and sky).
  float zSweep = mix(2.0, 4.5, 0.5 + 0.5 * sin(TAU * uBeatTime / 32.0 + hb.z * TAU + float(i) * 1.7));
  if (uDepthHiZRes.x > 1.0) {
    vec2 midR = hiZRange(vec2(0.5, row), 3.0, false);
    float zMid = depthZ(clamp(mix(midR.y, midR.x, 0.45), 0.14, 0.72));
    zSweep = mix(zSweep, zMid, 0.45);
  }
  float zCant = 0.28 * (hb.y - 0.5);
  vec3 A = vec3((Au - 0.5) * ka * (zSweep - zCant), zSweep - zCant);
  vec3 B = vec3((Bu - 0.5) * ka * (zSweep + zCant), zSweep + zCant);
  dA = normalize(A - S);
  dB = normalize(B - S);
  n = normalize(cross(dA, dB));
  uPerp = normalize(cross(n, dA));
  spanAngle = acos(clamp(dot(dA, dB), -0.9999, 0.9999));
}
`;

/**
 * Shared 512x2 RGBA16F pre-pass for Depthscapes: traces beam hit points (row 0,
 * x = 0..5) and 1D angular occlusion strips for up to two volumetric scan fans
 * (row 0 & row 1, x = 0..511), accelerated by Hi-Z empty-space skipping.
 */
const DEPTHSCAPE_PREPASS = `${INNER}
${DEPTHSCAPE_SHARED}
// Clip a ray against one frustum half-space dot(N, S + D*t) >= 0.
bool clipHalfSpace(vec3 N, vec3 S, vec3 D, inout float tMin, inout float tMax) {
  float a = dot(N, S);
  float b = dot(N, D);
  if (abs(b) < 1e-6) return a >= 0.0;
  float t = -a / b;
  if (b > 0.0) tMin = max(tMin, t);
  else tMax = min(tMax, t);
  return tMin <= tMax;
}
// Trace a ray from distant off-screen S along unit direction D to its first surface crossing.
// Analytically jumps straight to the camera frustum entry so zero steps are wasted off-screen.
vec4 traceLaserRay(vec3 S, vec3 D, vec2 ka, float maxDist) {
  float tMin = 0.08;
  float tMax = maxDist;
  vec2 h = 0.5 * ka;
  if (!clipHalfSpace(vec3( 1.0,  0.0, h.x), S, D, tMin, tMax)) return vec4(S + D * maxDist, -maxDist);
  if (!clipHalfSpace(vec3(-1.0,  0.0, h.x), S, D, tMin, tMax)) return vec4(S + D * maxDist, -maxDist);
  if (!clipHalfSpace(vec3( 0.0,  1.0, h.y), S, D, tMin, tMax)) return vec4(S + D * maxDist, -maxDist);
  if (!clipHalfSpace(vec3( 0.0, -1.0, h.y), S, D, tMin, tMax)) return vec4(S + D * maxDist, -maxDist);
  float tStart = tMin;
  float t = tStart;
  float tPrev = tStart;
  bool seenClear = true;
  bool hasHiZ = uDepthHiZRes.x > 1.0;
  for (int j = 0; j < 88; j++) {
    vec3 X = S + D * t;
    float localT = t - tStart;
    float dt = 0.028 + 0.016 * localT;
    if (X.z > 0.08) {
      vec2 xu = X.xy / X.z / ka + 0.5;
      if (xu.x >= 0.0 && xu.x <= 1.0 && xu.y >= 0.0 && xu.y <= 1.0) {
        // Ignore grazing hits in the outer cropped border right where the beam enters the frame.
        bool borderMargin = (xu.x < 0.045 || xu.x > 0.955 || xu.y > 0.935) && localT < 0.85;
        if (!borderMargin) {
          if (hasHiZ && X.z < depthZ(hiZMax(xu, 0.0, false)) - 0.14) {
            seenClear = true;
            tPrev = t;
            t += dt * 2.4;
            if (t > tMax) break;
            continue;
          }
          float zs = depthZ(nearAt(xu));
          if (X.z <= zs) {
            seenClear = true;
          } else if (seenClear && X.z < zs * 1.24 + 0.25) {
            float ta = tPrev, tb = t;
            for (int r = 0; r < 7; r++) {
              float tm = 0.5 * (ta + tb);
              vec3 M = S + D * tm;
              vec2 mu = clamp(M.xy / max(M.z, 0.08) / ka + 0.5, 0.0, 1.0);
              if (M.z > depthZ(nearAt(mu))) tb = tm; else ta = tm;
            }
            vec3 H = S + D * tb;
            vec2 hu = clamp(H.xy / max(H.z, 0.08) / ka + 0.5, 0.0, 1.0);
            H = toWorld(hu, nearAt(hu));
            return vec4(H, length(H - S));
          } else if (localT < 0.001 && X.z < zs * 1.15 + 0.2) {
            vec3 H = toWorld(xu, nearAt(xu));
            return vec4(H, length(H - S));
          }
        }
      } else {
        seenClear = true;
      }
    }
    tPrev = t;
    t += dt;
    if (t > tMax) break;
  }
  return vec4(S + D * maxDist, -maxDist);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  outColor = vec4(0.0);
  if (iChannelResolution[2].x < 2.0) return;
  float block, scan, sweep, spread;
  vec3 hb;
  float on = laserGate(block, hb, scan, sweep, spread);
  if (on <= 0.001) return;
  vec2 ka = vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
  vec3 S = laserSource(hb, ka);
  int px = int(fragCoord.x);
  int py = int(fragCoord.y);
  if (scan < 0.5) {
    int count = 4 + int(floor(hb.y * 2.99));
    if (py != 0 || px >= count) return;
    vec3 PT = laserBeamAim(px, count, hb, sweep, spread);
    vec3 D = normalize(PT - S);
    outColor = traceLaserRay(S, D, ka, 36.0);
  } else {
    int count = 1 + int(floor(hb.z * 1.99));
    if (py >= count) return;
    vec3 dA, dB, n, uPerp;
    float spanAngle;
    laserScanPlane(py, hb, S, ka, dA, dB, n, uPerp, spanAngle);
    float u = (float(px) + 0.5) / iResolution.x;
    float ang = u * spanAngle;
    vec3 D = normalize(dA * cos(ang) + uPerp * sin(ang));
    vec4 hit = traceLaserRay(S, D, ka, 36.0);
    float tHit = hit.w > 0.0 ? hit.w : 36.0;
    outColor = vec4(tHit, hit.z, hit.w > 0.0 ? 1.0 : 0.0, 0.0);
  }
}`;

const DEPTHSCAPE = `${INNER}
${DEPTHSCAPE_SHARED}
// Tileable 3-octave noise in 1 hardware bilinear tap from the 256x256 uNoise texture.
float texFbm(vec2 p) {
  vec4 n = texture(uNoise, p * 0.085);
  return n.r * 0.56 + n.g * 0.29 + n.b * 0.15;
}
// Two-tap domain-warped organic cloud/mist noise (smoother and ~6x faster than 5-octave fbm).
float texCloud(vec2 p, vec2 drift) {
  vec4 a = texture(uNoise, p * 0.072 + drift);
  vec4 b = texture(uNoise, p * 0.165 - drift * 0.62 + (a.ra - 0.5) * 0.22);
  return a.r * 0.40 + a.g * 0.24 + b.r * 0.20 + b.b * 0.16;
}
// Chromaticity-preserving soft highlight knee so stacked actor/portal glows keep color and structure.
vec3 softGlow(vec3 c, float knee) {
  float l = max(luma(c), 1e-5);
  return c * (1.0 / (1.0 + l / max(knee, 1e-4)));
}
// Subtle split-tone & shadow-shaped film grain without duplicating COMPOSITE's vignette.
vec3 depthPhoto(vec3 col, vec2 fragCoord) {
  float l = luma(col);
  col *= mix(vec3(0.94, 0.98, 1.06), vec3(1.04, 1.0, 0.94), smoothstep(0.06, 0.85, l));
  float g = hash21(fragCoord + fract(uSceneTime * 7.13) * 311.0) - 0.5;
  float grainAmt = (0.016 + 0.026 * sqrt(max(l, 0.0))) * smoothstep(2.4, 0.35, l);
  return max(col + g * grainAmt, 0.0);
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
// How much of this pixel is open sky behind everything (packed sky matte or depth sky).
float gSky = 0.0;
// The photo's and the background plate's hits for this pixel, and the photo's share.
vec2 gPhotoUv;
float gPhotoNear;
float gPlateNear = 1.0;
vec3 gPlateCol;
float gPhotoW = 1.0;
vec2 gEye;
// Screen derivatives of the undisplaced picture point: the march jumps across depth
// edges inside a pixel quad, so implicit mip selection would blur every silhouette.
vec2 gBdx;
vec2 gBdy;
float gDolly;
float gZoom;
float gRoll;
vec2 rollBy(vec2 c, float a) {
  float ia = iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0);
  c.x *= ia;
  float ca = cos(a), sa = sin(a);
  c = mat2(ca, sa, -sa, ca) * c;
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
// Photo tone curve: gentle filmic contrast in display space (COMPOSITE applies toLinear + ACES).
vec3 photoTone(vec3 c) {
  return pow(max(c, vec3(1e-6)), vec3(1.12)) * 1.08;
}
// Henyey-Greenstein Mie forward-scattering phase function for mist/haze.
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5));
}
// Interleaved Gradient Noise (smoother than white noise for low-tap raymarching).
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
// Hi-Z accelerated steep parallax over the photo's or plate's depth:
// skips empty sky in 3 taps, leaps coarse empty space via 8x8 Hi-Z min/max tiles,
// and keeps 1-texel precision on silhouette cliffs/wires.
vec2 march(vec2 base, int steps, bool plate) {
  vec2 slide = gEye - (base - 0.5) * gDolly;
  vec2 uv1 = base + slide * (1.0 - FOCUS);
  vec2 uv0 = base - slide * FOCUS;
  float zStart = 1.0;
  bool hasHiZ = uDepthHiZRes.x > 1.0;
  if (hasHiZ) {
    // Five taps whose tiles (8 texels << lod) are at least as wide as the gap between them,
    // so no near object along the ray falls between tiles and is stepped over.
    float gapTex = 0.25 * max(abs(slide.x) * iChannelResolution[2].x, abs(slide.y) * iChannelResolution[2].y);
    float lod = clamp(ceil(log2(max(gapTex, 8.0) / 8.0)), 0.0, 5.0);
    float spanMax = 0.0;
    for (int i = 0; i < 5; i++) spanMax = max(spanMax, hiZMax(mix(uv0, uv1, float(i) * 0.25), lod, plate));
    if (spanMax <= 0.004) return clamp(uv0, 0.002, 0.998);
    zStart = min(1.0, spanMax + 0.025);
  }
  float dz = zStart / float(steps);
  vec2 dUv = -slide * dz;
  float z = zStart;
  vec2 uv = base + slide * (z - FOCUS);
  float prevZ = z;
  float prevGap = depthOf(uv, plate) - z;
  if (prevGap >= 0.0) return clamp(uv, 0.002, 0.998);
  for (int i = 0; i < 128; i++) {
    if (z <= 0.0) break;
    if (hasHiZ && z > 0.06) {
      float zLeap = z - 4.0 * dz - 0.015;
      float r0Max = hiZMax(uv, 0.0, plate);
      if (zLeap > r0Max) {
        float r1Max = hiZMax(uv + dUv * 4.0, 0.0, plate);
        float tMax = max(r0Max, r1Max);
        if (zLeap > tMax) {
          prevZ = z;
          prevGap = tMax - z;
          z -= 4.0 * dz;
          uv += 4.0 * dUv;
          continue;
        }
      }
    }
    float gap = depthOf(uv, plate) - z;
    if (gap >= 0.0) {
      float zA = prevZ, gA = prevGap, zB = z, gB = gap;
      for (int j = 0; j < 5; j++) {
        float zm = 0.5 * (zA + zB);
        float gm = depthOf(base + slide * (zm - FOCUS), plate) - zm;
        if (gm >= 0.0) { zB = zm; gB = gm; } else { zA = zm; gA = gm; }
      }
      z = mix(zA, zB, clamp(gA / min(gA - gB, -1e-5), 0.0, 1.0));
      return clamp(base + slide * (z - FOCUS), 0.002, 0.998);
    }
    prevZ = z;
    prevGap = gap;
    z -= dz;
    uv += dUv;
  }
  return clamp(uv0, 0.002, 0.998);
}
//ACTORFN
// Cuts land on downbeats: every fourth bar, and some bars between.
bool cutBar(float b) {
  return mod(b, 4.0) < 0.5 || hash11(b * 0.713 + 4.1) < 0.35;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  if (iChannelResolution[1].x < 2.0) {
    outColor = vec4(depthPhoto(vec3(0.004, 0.005, 0.008), fragCoord), 1.0);
    return;
  }
  float t = uSceneTime;
  float drift = mix(0.3, 1.5, uParams[0]);
  float seed = uCam.x * TAU;
  // State-aware camera motion: meditative smooth glide in AMBIENT/COOLDOWN,
  // crisp critically-damped downbeat angle cuts in GROOVE/BUILDUP/DROP/PEAK.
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
  bool calm = (uState == 0 || uState == 4);
  float rate = calm ? 2.4 : 40.0;
  float snap = 1.0 - (1.0 + rate * since) * exp(-rate * since);
  float moves = mix(0.28, 1.15, uParams[0]);
  vec4 h0 = vec4(hash11(prev * 1.37 + 0.2), hash11(prev * 2.91 + 0.5), hash11(prev * 4.13 + 0.8), hash11(prev * 5.77 + 0.3)) - 0.5;
  vec4 h1 = vec4(hash11(shot * 1.37 + 0.2), hash11(shot * 2.91 + 0.5), hash11(shot * 4.13 + 0.8), hash11(shot * 5.77 + 0.3)) - 0.5;
  vec4 pose = mix(h0, h1, snap) * moves;
  gEye = pose.xy * vec2(0.064, 0.038) + 0.012 * drift * vec2(sin(t * 0.071 + seed), 0.6 * cos(t * 0.053 + seed * 1.7))
       + 0.002 * vec2(sin(t * 0.31 + seed * 1.3), cos(t * 0.27 + seed));
  float dropPush = (0.16 * uAnticipation + 0.25 * exp(-uSinceDrop * 2.5)) * mix(0.35, 0.85, uParams[0]);
  gDolly = clamp(pose.z * 0.38 + 0.035 * min(since, 4.0) * moves + dropPush + 0.022 * uKick, -0.32, 0.42);
  gRoll = pose.w * 0.038 + 0.004 * sin(t * 0.19 + seed);
  // Keep layers safely inside the frame without over-cropping wide landscapes.
  float reach = max(abs(gEye.x), abs(gEye.y)) * 1.02 + abs(gDolly) * 0.50;
  gZoom = clamp((1.02 + 0.022 * drift * (0.5 - 0.5 * cos(t * 0.021 + seed))) * (1.0 + reach) * (1.0 + abs(gRoll) * 0.82), 1.02, 1.38);
  vec2 eye = gEye;
  float zoom = gZoom;
  vec2 base = screenBase(fragCoord);
  gBdx = dFdx(base);
  gBdy = dFdy(base);

  // Parallax raymarch: step budget matched to rendered resolution (bisection refines sub-step).
  vec2 slide = eye - (base - 0.5) * gDolly;
  vec2 effRes = min(iChannelResolution[2].xy, iResolution.xy * 1.25);
  float travel = abs(slide.x) * effRes.x + abs(slide.y) * effRes.y;
  int steps = int(clamp(travel * 0.85, 24.0, 120.0));
  vec2 uv = march(base, steps, false);
  float near = nearAt(uv);
  vec3 rawCol = textureGrad(iChannel1, uv, gBdx, gBdy).rgb;
  gPhotoUv = uv;
  gPhotoNear = near;

  // Disocclusion fill from the background plate: Hi-Z min/max range skips flat land tiles completely.
  bool hasHiZ = uDepthHiZRes.x > 1.0;
  vec2 tx = 1.0 / max(iChannelResolution[2].xy, vec2(1.0));
  vec2 cachedR0 = vec2(1.0, 0.0);
  bool haveR0 = false;
  if (iChannelResolution[3].x > 1.0 && near > 0.015) {
    bool hasCliff = true;
    if (hasHiZ) {
      cachedR0 = hiZRange(uv, 0.0, false);
      haveR0 = true;
      vec2 r1 = hiZRange(uv - slide * 0.035, 0.0, false);
      hasCliff = (max(cachedR0.x, r1.x) - min(cachedR0.y, r1.y)) > 0.035;
    }
    if (hasCliff) {
      float nL = nearAt(uv - vec2(tx.x, 0.0));
      float nR = nearAt(uv + vec2(tx.x, 0.0));
      float nD = nearAt(uv - vec2(0.0, tx.y));
      float nU = nearAt(uv + vec2(0.0, tx.y));
      vec2 grad = vec2(nR - nL, nU - nD) / (2.0 * tx);
      float slope = dot(grad, slide);
      // Require a disocclusion cliff (not a gentle oblique road/hill slope).
      float photoW = 1.0 - smoothstep(0.75, 2.0, -slope);
      if (photoW < 0.999) {
        vec2 puv = march(base, steps, true);
        float pNear = depthOf(puv, true);
        vec2 pgrad = vec2(depthOf(puv + vec2(tx.x, 0.0), true) - depthOf(puv - vec2(tx.x, 0.0), true),
                          depthOf(puv + vec2(0.0, tx.y), true) - depthOf(puv - vec2(0.0, tx.y), true)) / (2.0 * tx);
        float plateW = 1.0 - smoothstep(1.2, 3.0, -dot(pgrad, slide));
        vec3 plate = textureGrad(iChannel3, puv, gBdx, gBdy).rgb;
        if (plateW < 0.99) {
          plate = mix(textureLod(iChannel3, puv, 2.5).rgb, plate, plateW);
        }
        // Trim the 1-px foreground fringe where secant lands mid-cliff.
        float cleanW = smoothstep(0.18, 0.92, photoW);
        rawCol = mix(plate, rawCol, cleanW);
        near = mix(pNear, near, cleanW);
        gPlateNear = pNear;
        gPlateCol = plate;
        gPhotoW = cleanW;
        uv = mix(puv, uv, cleanW);
      }
    }
  }
  // Photo pixels just beyond a near edge carry some of the object; once a move opens the
  // edge they would trail it as a contour, so they take the registered plate instead.
  if (iChannelResolution[3].x > 1.0 && gPhotoW > 0.999 && (!hasHiZ || (haveR0 ? cachedR0.x : hiZMax(uv, 0.0, false)) - near > 0.05)) {
    vec2 f = 1.5 * tx;
    float nMax = max(max(nearAt(uv + vec2(f.x, 0.0)), nearAt(uv - vec2(f.x, 0.0))),
                     max(nearAt(uv + vec2(0.0, f.y)), nearAt(uv - vec2(0.0, f.y))));
    float jump = nMax - near;
    float fringe = smoothstep(0.04, 0.10, jump) * smoothstep(0.5, 1.5, jump * length(slide * iChannelResolution[2].xy));
    if (fringe > 0.0) rawCol = mix(rawCol, textureGrad(iChannel3, uv, gBdx, gBdy).rgb, fringe);
  }
  vec3 albedo = rawCol;
  vec3 col = photoTone(rawCol);
  //BEAMS
  //ACTOR

  // Unified 4-tap bilateral central-difference surface normal & silhouette detector (shared by light, rim, lasers).
  vec2 ka = vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
  vec3 P = toWorld(uv, near);
  vec2 nStep = 1.8 / max(iResolution.xy * zoom, vec2(1.0));
  float sR = near, sL = near, sU = near, sD = near;
  if (near > 0.015) {
    sR = nearAt(clamp(uv + vec2(nStep.x, 0.0), 0.001, 0.999));
    sL = nearAt(clamp(uv - vec2(nStep.x, 0.0), 0.001, 0.999));
    sU = nearAt(clamp(uv + vec2(0.0, nStep.y), 0.001, 0.999));
    sD = nearAt(clamp(uv - vec2(0.0, nStep.y), 0.001, 0.999));
  }
  // Bilateral derivative: choose the shallower depth side across cliffs so silhouettes never spike normals.
  vec3 dPx = abs(sR - near) < abs(near - sL)
    ? (toWorld(uv + vec2(nStep.x, 0.0), sR) - P)
    : (P - toWorld(uv - vec2(nStep.x, 0.0), sL));
  vec3 dPy = abs(sU - near) < abs(near - sD)
    ? (toWorld(uv + vec2(0.0, nStep.y), sU) - P)
    : (P - toWorld(uv - vec2(0.0, nStep.y), sD));
  vec3 surfN = cross(dPx, dPy);
  float nLen = length(surfN);
  surfN = nLen > 1e-6 ? surfN / nLen : vec3(0.0, 0.0, -1.0);
  if (surfN.z > 0.0) surfN = -surfN;

  // The light: behind everything nearer than its own depth, harmonized subtly with the show palette.
  vec2 L = LIGHT.xy;
  float lightDepth = LIGHT.z;
  float ld = lightDepth - FOCUS;
  vec2 Ls = rollBy((L - 0.5 - eye * ld) / (1.0 - gDolly * ld) * zoom, -gRoll) + 0.5;
  vec2 dl = (uv - L) * ka;
  float behind = mix(smoothstep(lightDepth + 0.08, lightDepth - 0.02, near), 1.0, gSky);
  float swell = mix(0.4, 1.40, uParams[2]) * (0.76 + 0.22 * sin(t * 0.37) + 0.28 * uKick + 0.95 * uAnticipation + 0.50 * exp(-uSinceDrop * 0.6));
  vec3 lightTint = mix(TINT, mix(vec3(1.0, 0.97, 0.93), uPalette[3], 0.35), 0.18);
  float r = length(dl);
  // Actor scenes draw their own sky light core; keep shared LIGHT glow restrained so highlights retain color.
  float lightGain = HAS_ACTOR > 0 ? 0.36 : 0.85;
  vec3 glow = lightTint * swell * lightGain * (0.38 * exp(-r * 8.5) + 0.10 * exp(-r * 2.4));
  col += softGlow(glow, 1.35) * behind;

  // Subtle physically-grounded directional bounce from LIGHT onto facing surfaces in the photograph.
  vec3 lightPos = toWorld(L, lightDepth);
  vec3 toLight3 = normalize(lightPos - P);
  float lightDist = length(lightPos - P);
  float ndotl = max(dot(surfN, toLight3), 0.0);
  float bounceAtten = exp(-lightDist * 0.22) * (1.0 - gSky) * smoothstep(0.05, 0.25, near);
  col += lightTint * albedo * ndotl * bounceAtten * swell * 0.24 * (0.85 + 0.28 * uBeat);

  // Volumetric god rays: early-out outside falloff + 10 IGN-jittered Hi-Z taps (smooth & L1-cached).
  vec2 suv = fragCoord / iResolution.xy;
  float fall = exp(-length((suv - Ls) * vec2(iResolution.x / iResolution.y, 1.0)) * 2.2);
  if (fall * swell > 0.015) {
    vec2 rayBase0 = base;
    vec2 rayBase1 = screenBase(Ls * iResolution.xy);
    float shafts = 0.0;
    const int TAPS = 10;
    float j = fract(ign(fragCoord) + fract(t * 0.73) * 0.6180339);
    for (int i = 0; i < TAPS; i++) {
      float f = (float(i) + j) / float(TAPS);
      vec2 qb = mix(rayBase0, rayBase1, f);
      float sampleZ = mix(0.42, lightDepth, f);
      vec2 quv = clamp(viewUv(qb, sampleZ), 0.001, 0.999);
      float occN;
      if (hasHiZ) {
        vec2 hr = hiZRange(quv, 0.0, false);
        occN = mix(hr.y, hr.x, 0.55);
      } else {
        occN = nearAt(quv);
      }
      shafts += smoothstep(lightDepth + 0.06, lightDepth - 0.04, occN) * (1.0 - f);
    }
    shafts /= float(TAPS) * 0.5;
    col += lightTint * shafts * fall * swell * (HAS_ACTOR > 0 ? 0.22 : 0.28) * (1.0 - 0.55 * near);
  }

  // Directional depth-edge backlight halation: reuses unified 4-tap cross (zero extra texture fetches).
  if (near > 0.18 && gSky < 0.95) {
    float minNb = min(min(sR, sL), min(sU, sD));
    vec2 edgeDir = vec2(sL - sR, sD - sU);
    float edgeLen = length(edgeDir);
    float facing = edgeLen > 1e-4 ? clamp(dot(edgeDir / edgeLen, normalize(L - uv + 1e-4)) * 0.55 + 0.55, 0.2, 1.1) : 0.6;
    float silJump = clamp((near - minNb - 0.14) * 2.6, 0.0, 1.0) * smoothstep(0.18, 0.36, near);
    col += lightTint * silJump * facing * (0.12 * fall * swell) * (0.85 + 0.25 * uBeat + 0.30 * uAnticipation);
  }

  // Depth-gated pentimento shimmer: luminous underpainting echo that stays behind nearer foreground silhouettes.
  float pentAmt = (0.032 + 0.045 * uMid + 0.055 * uTension + 0.045 * uAnticipation) * (0.7 + 0.3 * sin(t * 0.41 + seed));
  if (pentAmt > 0.015) {
    vec2 pentOff = vec2(0.006 * sin(t * 0.23 + seed), 0.008 * cos(t * 0.19 + seed * 1.4));
    vec2 pUv = clamp(uv + pentOff, 0.002, 0.998);
    float pentGate = smoothstep(near + 0.06, near - 0.02, nearAt(pUv));
    vec3 pentSrc = photoTone(textureGrad(iChannel1, pUv, gBdx, gBdy).rgb);
    float pentLum = smoothstep(0.24, 0.88, luma(pentSrc)) * pentGate;
    col += mix(pentSrc, lightTint * luma(pentSrc), 0.48) * pentLum * pentAmt;
  }

  // Depth-continuous height-exponential atmospheric fog + subtle aerial depth lift (fast uNoise taps).
  float fogAmt = mix(0.18, 1.02, uParams[1]) * (0.88 + 0.12 * uKick);
  vec3 twilight = mix(vec3(0.038, 0.050, 0.078), rich(uPalette[0], 0.45) * 0.10 + rich(uPalette[1], 0.45) * 0.085, 0.32);
  vec3 fogCol = mix(twilight, lightTint * 0.30, 0.30) + lightTint * 0.20 * fall * swell;
  float farFactor = mix(1.0 - near, 1.0, gSky);
  float heightFade = smoothstep(0.84, 0.08, uv.y);
  float optDepth = farFactor * farFactor * 0.32;
  if (heightFade > 0.01) {
    vec2 fuv1 = viewUv(base, 0.32);
    float mist1 = texFbm(vec2(fuv1.x * 2.8 + t * 0.014, fuv1.y * 4.6 - t * 0.004));
    float mist2 = 0.4;
    if (near < 0.72) {
      vec2 fuv2 = viewUv(base, 0.60);
      mist2 = texFbm(vec2(fuv2.x * 3.4 + t * 0.024 + 7.0, fuv2.y * 5.2 - t * 0.005));
    }
    optDepth += (smoothstep(0.28, 0.82, mist1) * 0.55 * farFactor + smoothstep(0.32, 0.85, mist2) * 0.30 * max(0.0, 0.75 - near)) * heightFade;
  }
  float fogMix = 1.0 - exp(-optDepth * fogAmt * 1.12);
  col = mix(col, fogCol, clamp(fogMix, 0.0, 0.80));
  // Subtle aerial contrast lift in the far distance so foreground silhouettes pop cleanly in 3D.
  col += twilight * farFactor * farFactor * (1.0 - gSky) * 0.14;

  // Prepass-accelerated 3D volumetric lasers with true z=0 virtual camera ray,
  // haze-coupled optics, Mie forward scatter, galvo scan sheets, and true cast shadows.
  float block, scan, sweep, spread;
  vec3 hb;
  float laserOn = laserGate(block, hb, scan, sweep, spread);
  if (laserOn > 0.001) {
    float px = 1.25 / iResolution.y;
    // True virtual camera ray extrapolated to z = 0 (eliminates near-field clipping for near > 0.85!).
    vec3 Q0 = toWorld(viewUv(base, 0.95), 0.95);
    vec3 Q1 = toWorld(viewUv(base, 0.15), 0.15);
    vec3 camD = normalize(Q1 - Q0);
    vec3 camO = Q0 - camD * (Q0.z / max(camD.z, 1e-4));
    float tSurf = dot(P - camO, camD);
    float smoothSurface = smoothstep(0.085, 0.015, max(abs(sR - sL), abs(sU - sD)));
    vec3 S = laserSource(hb, ka);
    float pulse = 0.86 + 0.30 * uKickPulse + 0.20 * uBeat + 0.28 * uAnticipation;
    float fogScale = mix(0.65, 1.45, uParams[1]);
    vec3 air = vec3(0.0);
    vec3 lit = vec3(0.0);

    if (scan < 0.5) {
      int count = 4 + int(floor(hb.y * 2.99));
      for (int i = 0; i < 6; i++) {
        if (i >= count) break;
        vec3 c = LASER.x < 0.0 ? 0.5 + 0.5 * cos(TAU * (float(i) / float(count) + vec3(0.0, 0.33, 0.67))) : LASER;
        vec4 pre = texelFetch(uPrepass, ivec2(i, 0), 0);
        vec3 H = pre.xyz;
        bool hasHit = pre.w > 0.0;
        vec3 d2 = H - S;
        float e = max(dot(d2, d2), 1e-6);
        float beamLen = sqrt(e);
        vec3 beamDir = d2 / beamLen;

        // Surface strike: color-rich core + normal-aware diffuse spill + smoothly windowed mist halo.
        if (hasHit) {
          float dh = length(P - H);
          float R = max(0.015, 1.05 * px * H.z);
          if (dh < 16.0 * R) {
            float win = smoothstep(16.0 * R, 4.0 * R, dh);
            float spot = smoothstep(R * 1.15, 0.50 * R, dh);
            float ndl = clamp(dot(surfN, -beamDir) * 0.72 + 0.32, 0.10, 1.0);
            float spill = exp(-dh / (4.8 * R)) * ndl * win;
            float halo = exp(-dh / (5.2 * R)) * 0.14 * fogScale * win;
            lit += (c * (spill * (0.14 + 1.9 * albedo) + halo) + mix(c, vec3(1.0), 0.36) * spot * 2.15) * pulse;
          }
        }

        // Closest approach between moving-camera ray (camO, camD) and beam segment S -> H.
        vec3 w0 = camO - S;
        float b = dot(camD, d2);
        float cc = dot(camD, w0);
        float ff = dot(d2, w0);
        float den = max(e - b * b, 1e-6);
        float tRay = (b * ff - cc * e) / den;
        float ss = clamp((b * tRay + ff) / e, 0.0, 1.0);
        tRay = max(b * ss - cc, 0.0);
        vec3 Xray = camO + camD * tRay;
        vec3 Xbeam = S + d2 * ss;
        float dist = length(Xray - Xbeam);
        float zc = max(Xbeam.z, 0.15);
        float w = max(px * zc, 0.0024 + 0.0030 * ss * min(beamLen * 0.12, 1.4));
        float inFront = smoothstep(tSurf + 0.06, tSurf - 0.04, tRay);

        // Early-out skips 90%+ of screen pixels before noise & Mie scattering math!
        if (dist < 14.0 * w && inFront > 0.001) {
          float core = exp(-sq(dist / max(0.45 * w, px * zc)));
          float body = 0.45 * exp(-sq(dist / (2.4 * w))) + 0.12 * exp(-dist / (6.8 * w));
          // 3D advected haze filaments + fine floating aerosol sparkle catching coherent beam light.
          vec2 hUv = Xbeam.xy / (0.65 + 0.25 * zc) * 2.1 + vec2(t * 0.075, -t * 0.032) + zc * 0.19;
          float h3 = texFbm(hUv);
          float glint = pow(max(texture(uNoise, hUv * 0.55 + vec2(-t * 0.04, t * 0.09)).b, 1e-6), 4.0) * 0.9;
          float mist = (0.28 + 1.28 * smoothstep(0.20, 0.82, h3) + glint) * fogScale;
          float phase = clamp(hgPhase(dot(beamDir, -camD), 0.72) * 2.1 + 0.35, 0.35, 2.3);
          float divAtten = (1.15 / (1.0 + 0.065 * ss * min(beamLen, 14.0))) * smoothstep(0.0, 0.02, ss);
          // Physically haze-coupled core: clear air turns gossamer, drifting mist blazes hot.
          vec3 beamLight = mix(c, vec3(1.0), 0.34) * core * (0.26 + 0.78 * mist) * mix(0.65, 1.25, phase)
                         + c * body * mist * phase * 0.95;
          air += beamLight * inFront * divAtten * pulse;
        }

        // Water/wet-road shimmer reflection only on genuinely flat reflective surfaces above waterline.
        if (hasHit && REFLECT_Y > -0.9 && uv.y < REFLECT_Y && near < 0.76 && surfN.y > 0.45) {
          vec2 hUv = H.xy / max(H.z, 0.1) / ka + 0.5;
          if (hUv.y > REFLECT_Y) {
            float wd = REFLECT_Y - uv.y;
            float rx = (uv.x - hUv.x) + 0.004 * sin(wd * 180.0 - t * 2.4);
            float streak = exp(-sq(rx / (0.009 + wd * 0.09))) * exp(-wd * 6.5) * smoothstep(0.0, 0.035, wd);
            lit += c * streak * 0.18 * pulse;
          }
        }
      }
    } else {
      int count = 1 + int(floor(hb.z * 1.99));
      for (int i = 0; i < 2; i++) {
        if (i >= count) break;
        vec3 c = LASER.x < 0.0 ? 0.5 + 0.5 * cos(TAU * (0.3 * float(i) + hb.x + vec3(0.0, 0.33, 0.67))) : LASER;
        vec3 dA, dB, n, uPerp;
        float spanAngle;
        laserScanPlane(i, hb, S, ka, dA, dB, n, uPerp, spanAngle);
        float rowV = (float(i) + 0.5) * 0.5;

        // Surface contour intersection with 1D shadow-strip visibility test (true cast shadows!).
        vec3 vP = P - S;
        float distP = length(vP);
        vec3 dirP = vP / max(distP, 1e-5);
        float uP = fastAtan(dot(dirP, uPerp), dot(dirP, dA)) / max(spanAngle, 1e-4);
        if (uP > -0.02 && uP < 1.02) {
          float fanEdge = smoothstep(0.0, 0.015, uP) * smoothstep(1.0, 0.985, uP);
          float tHitP = texture(uPrepass, vec2(clamp(uP, 0.001, 0.999), rowV)).r;
          float unshadowed = smoothstep(tHitP + 0.24, tHitP + 0.04, distP);
          float sd = dot(vP, n);
          float footprint = px * P.z;
          float rate = abs(dot(dPx, n)) + abs(dot(dPy, n));
          float dp = abs(sd) / max(rate * 0.55, 0.40 * footprint);
          if (dp < 16.0) {
            float energy = clamp(rate / max(footprint, 1e-5), 0.25, 1.0);
            float stroke = smoothstep(1.65, 0.65, dp) * 1.45;
            float glowS = exp(-dp / 5.2) * 0.72;
            float ndl = clamp(dot(surfN, -dirP) * 0.65 + 0.38, 0.14, 1.0);
            lit += (c * glowS * (0.14 + 1.8 * albedo) * ndl + mix(c, vec3(1.0), 0.28) * stroke)
                 * energy * smoothSurface * fanEdge * unshadowed * pulse;
          }
        }

        // Volumetric air sheet along moving-camera ray with knife-sharp dark shadow lanes behind trees!
        float denom = dot(camD, n);
        if (abs(denom) > 1e-4) {
          float tHitPlane = dot(S - camO, n) / denom;
          if (tHitPlane > 0.05 && tHitPlane < tSurf) {
            vec3 X = camO + camD * tHitPlane;
            vec3 vX = X - S;
            float distX = length(vX);
            vec3 dirX = vX / max(distX, 1e-5);
            float uX = fastAtan(dot(dirX, uPerp), dot(dirX, dA)) / max(spanAngle, 1e-4);
            if (uX > 0.0 && uX < 1.0) {
              float within = smoothstep(0.0, 0.02, uX) * smoothstep(1.0, 0.98, uX);
              float tOccl = texture(uPrepass, vec2(uX, rowV)).r;
              float shadowLane = smoothstep(tOccl + 0.15, tOccl - 0.05, distX);
              if (shadowLane > 0.002) {
                float graze = 0.14 / (abs(denom) + 0.28);
                float h3 = texFbm(X.xy / (0.65 + 0.25 * max(X.z, 0.2)) * 2.0 + vec2(t * 0.07, -t * 0.03) + X.z * 0.16);
                float scatter = (0.35 + 1.25 * smoothstep(0.22, 0.80, h3)) * fogScale;
                // Real galvo scan sheets show subtle aperture filaments & slightly brighter turnaround edges.
                float rays = 0.68 + 0.42 * texture(uNoise, vec2(uX * 1.8, t * 0.04 + float(i) * 0.37)).b;
                float edgeDwell = 1.0 + 0.42 * (exp(-uX * 20.0) + exp(-(1.0 - uX) * 20.0));
                float phase = clamp(hgPhase(dot(dirX, -camD), 0.68) * 1.7 + 0.45, 0.45, 2.1);
                float divFall = 1.0 / (1.0 + 0.055 * min(distX, 20.0));
                air += c * graze * within * shadowLane * scatter * rays * edgeDwell * phase * divFall * 1.15 * pulse;
              }
            }
          }
        }
      }
    }
    col += (air * (0.96 + 0.07 * ign(fragCoord + fract(t) * 61.0)) + lit) * laserOn;
  }

  // Depth-of-field bokeh ash/dust in front of the lens, softly weighted toward the light source.
  vec2 ap = p * 5.2 + vec2(eye.x * 24.0, t * 0.072 + eye.y * 24.0);
  float lightCluster = 0.32 + 0.68 * fall;
  float farDust = motes(ap * 1.15, 0.11, 520.0);
  float nearBokeh = motes(ap * 0.38 + vec2(3.1, t * 0.042), 0.07, 48.0);
  col += (vec3(0.76, 0.74, 0.70) * 0.045 + TINT * 0.095 * fall * swell) * (farDust * lightCluster + 0.35 * nearBokeh);

  col *= 0.96 + 0.08 * uEnergy;
  outColor = vec4(depthPhoto(col, fragCoord), 1.0);
}`;

/**
 * Actors: things that move inside a depthscape (a portal, a fire, meteors),
 * drawn after the photo and before the light, fog and ash, so the shared
 * atmosphere covers them like everything else. Each sits on a layer at a depth
 * z (1 nearest): `layerP` gives the layer's picture point under this pixel
 * (height 1, centred, y up) and `layerCover` how much of it shows (only where
 * the photo lies behind it). Sky mattes ride in `iChannel2.a` (no extra texture).
 */
const ACTOR_LIB = `vec2 layerP(vec2 base, float z) {
  vec2 q = viewUv(base, z);
  return (q - 0.5) * vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
}
vec2 surfaceP(vec2 uv) {
  return (uv - 0.5) * vec2(iChannelResolution[1].x / max(iChannelResolution[1].y, 1.0), 1.0);
}
// Anti-aliased in screen space: across a depth edge the hit jumps from one side to
// the other within a pixel, and fwidth spreads the cover over that pixel.
float layerCover(float z, float near) {
  float w = max(fwidth(near), 0.02);
  return mix(clamp((z + 0.03 - near) / w + 0.5, 0.0, 1.0), 1.0, gSky);
}
// Compute how much of this pixel receives the procedural sky (guard before expensive sky noise!).
float skyMask(out float mp, out float mq) {
  mp = smoothstep(0.05, 0.01, gPhotoNear);
  if (HAS_MATTE > 0) mp = max(texture(iChannel2, gPhotoUv).a, mp);
  mq = smoothstep(0.035, 0.008, gPlateNear);
  return mix(mq, mp, gPhotoW);
}
// Only trust the plate as old sky when the plate itself is sky (prevents dark hallucinated plate trees corrupting foliage mattes).
vec3 oldSky(vec3 col) {
  return HAS_MATTE > 0 && iChannelResolution[3].x > 1.0 && depthOf(gPhotoUv, true) < 0.035
    ? photoTone(textureGrad(iChannel3, gPhotoUv, gBdx, gBdy).rgb)
    : col;
}
void putSky(inout vec3 col, vec3 sky, vec3 old, float mp, float mq) {
  vec3 plate = gPhotoW < 0.999 ? photoTone(gPlateCol) : vec3(0.0);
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
  /** The photo has a soft sky matte packed in `<id>-depth.png` alpha channel. */
  matte?: boolean;
  /** Default of the Drift slider: how far the camera moves (shots, orbit). */
  drift?: number;
  /** Water/wet-surface UV y-level (0..1) for laser shimmer reflections; -1 disables. */
  reflectY?: number;
  /** A data image the actor reads, bound to the fourth image slot; not with beams. */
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
  { beams, actor, tags, lasers, matte, drift, reflectY, actorImage }: DepthscapeOptions = {},
  photoId = id,
): SceneSpec {
  const v = (a: number[]) => `vec3(${a.map((x) => x.toFixed(3)).join(', ')})`;
  const photo = beams === undefined ? `landscapes/${photoId}.jpg` : `landscapes/${photoId}-clean.jpg`;
  const defs =
    `#define LIGHT ${v(light)}\n` +
    `#define TINT ${v(tint)}\n` +
    `#define LASER ${v(laser)}\n` +
    `#define BEAMS ${(beams ?? -1).toFixed(3)}\n` +
    `#define HAS_MATTE ${matte === true ? 1 : 0}\n` +
    `#define HAS_ACTOR ${actor !== undefined ? 1 : 0}\n` +
    `#define REFLECT_Y ${(reflectY ?? -1).toFixed(3)}\n`;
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
      ...(beams !== undefined ? [`landscapes/${photoId}-beams.jpg`] : actorImage !== undefined ? [actorImage] : []),
    ],
    prepass: { source: DEPTHSCAPE_PREPASS, width: 512, height: 2, activeParam: 3 },
    source: `${defs}${shader}`,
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
  float amt = mix(0.4, 1.4, uParams[2]);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  vec3 gold = mix(TINT, rich(uPalette[2], 0.55), 0.42);
  float open = 0.8 + 0.28 * uTension + 0.32 * uAnticipation + 0.26 * exp(-uSinceDrop * 0.7);
  float R = 0.092 * open;

  // Sky layer: guarded so opaque land/treeline pixels skip cloud & ray noise completely.
  float mp, mq;
  float sw = skyMask(mp, mq);
  if (sw > 0.001) {
    vec2 p = layerP(base, 0.0);
    vec2 d = p - PC;
    d.y *= 1.35;
    float r = length(d);
    float a = fastAtan(d.y, d.x);
    vec3 old = oldSky(col);
    vec3 sky = old + gold * 0.055 * exp(-r * 3.0) * amt;
    float swirl = 1.25 * exp(-r * 4.8) + 0.14 * t;
    vec2 q = d * rot(swirl);
    q.y /= 0.35 + 0.65 * smoothstep(HORIZON - 0.05, 0.45, p.y);
    q *= 2.2;
    vec2 cDrift = vec2(t * 0.12, 0.0) + uCam.xy * 1.7;
    float dens = texCloud(q, cDrift);
    float dens2 = texCloud(q + normalize(-d + 1e-4) * 0.22, cDrift);
    float cov = smoothstep(0.38, 0.68, dens) * smoothstep(R * 1.05, R * 3.1, r);
    float silver = clamp((dens - dens2) * 5.2, 0.0, 1.0);
    float lit = exp(-max(r - R, 0.0) * 4.2);
    vec3 cloud = vec3(0.022, 0.024, 0.032) * (0.6 + 0.8 * dens) + (gold * 0.78 * lit + holy * 1.45 * silver * lit) * (1.0 + 0.20 * uBeat) * amt;
    sky = mix(sky, cloud, cov);
    // Organic broken crepuscular rays warped by cloud density (no uniform 2D starburst).
    float angWarp = a + (dens - 0.5) * 0.55;
    float rays = pow(max(texFbm(vec2(angWarp * 3.8, t * 1.4 + r * 2.2)), 1e-6), 2.8) * (0.55 + 0.45 * sin(angWarp * 7.0 + t * 2.0));
    sky += holy * rays * exp(-max(r - R, 0.0) * 3.6) * (1.0 - 0.72 * cov) * (0.36 + 0.38 * uBeat + 0.38 * uAnticipation) * amt;
    float edge = R * (1.0 + 0.11 * (texFbm(vec2(a * 2.8, t * 2.0)) - 0.5) + 0.035 * uKickPulse);
    float rr = r / edge;
    float wisp = texCloud(q * 1.6 + vec2(0.0, -uBeatTime * 0.04), cDrift * 0.7);
    float halos = 0.5 + 0.5 * sin(rr * 9.0 + wisp * 3.2 - uBeatTime * PI * 0.45);
    vec3 inner = holy * (0.56 - 0.24 * rr) + mix(gold, uPalette[3], 0.38 + 0.32 * wisp) * (0.32 + 0.42 * halos);
    vec3 portalCol = softGlow(inner * amt, 1.85);
    sky = mix(sky, portalCol, smoothstep(1.02, 0.82, rr));
    sky += softGlow(holy * exp(-sq((rr - 1.0) * 12.0)) * (1.25 + 0.65 * uBeat) * amt, 1.6);
    putSky(col, sky, old, mp, mq);
  }

  // The beam, on a layer just behind the trees: widening on its way down, streaked, dust rising.
  float coverB = layerCover(0.06, near);
  if (coverB > 0.001) {
    vec2 pb = layerP(base, 0.06);
    float below = PC.y - pb.y;
    float bx = (pb.x - PC.x) / (R * 0.55 + max(below, 0.0) * 0.2);
    float beamMask = exp(-bx * bx * 1.65) * smoothstep(0.0, 0.08, below);
    float streak = 0.58 + 0.62 * texFbm(vec2(bx * 5.2, pb.y * 2.2 + uBeatTime * 0.22 + 0.35 * uFlow));
    float beam = beamMask * streak * (0.44 + 0.34 * uBeat + 0.42 * uKickPulse + 0.40 * uTension) * amt;
    float dust = beamMask > 0.03 ? motes(pb * 18.0 + vec2(0.0, -uSceneTime * 0.55 - 1.3 * uFlow), 0.38, 150.0) : 0.0;
    vec3 shaft = holy * (beam * 0.88 + dust * 1.3 * beamMask * (0.6 + 1.2 * uAir) * amt);
    shaft += gold * exp(-sq((pb.y - HORIZON) * 9.0) - abs(pb.x - PC.x) * 3.0) * (0.30 + 0.45 * beam) * amt;
    col += softGlow(shaft, 1.65) * coverB;
  }

  // Fireflies clustered warmly over the lawn beneath the portal beam.
  vec2 pf = layerP(base, 0.42);
  if (pf.y < HORIZON + 0.02) {
    float cluster = 0.30 + 0.70 * exp(-abs(pf.x - PC.x) * 2.4);
    float flies = motes(pf * 8.5 + vec2(0.3 * sin(uSceneTime * 0.3), 0.0), 0.11, 140.0) * pow(max(0.5 + 0.5 * sin(uSceneTime * 1.7 + pf.x * 40.0), 1e-6), 5.0);
    col += mix(gold, vec3(0.8, 1.0, 0.5), 0.45) * flies * cluster * smoothstep(HORIZON + 0.02, HORIZON - 0.04, pf.y) * layerCover(0.42, near) * amt;
  }
}`;

/**
 * Ridge Omen: a real conifer ridge with the forest burning behind it. Flames
 * on a layer between the near treeline and the far hills, smoke lit from
 * below, meteors falling on the beat (a large one each bar) that vanish behind
 * the trees, embers drifting forward, one shaft of white light as tension
 * rises, and an impact behind the ridge on the drop.
 */
const RIDGE_OMEN = `const float RIDGE = -0.04;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.06 + 0.1 * uFlow;
  float amt = mix(0.4, 1.45, uParams[2]);
  vec3 fire = vec3(1.0, 0.36, 0.06) * 0.6 + rich(uPalette[2], 0.8) * 0.4;
  vec3 ember = vec3(1.0, 0.55, 0.2);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.2);
  float heat = amt * (0.72 + 0.30 * uEnergy + 0.26 * uKickPulse);

  // Sky: guarded so foreground trees/meadow skip smoke & meteor loops.
  float mp, mq;
  float swMask = skyMask(mp, mq);
  if (swMask > 0.001) {
    vec2 p = layerP(base, 0.0);
    float above = p.y - RIDGE;
    vec3 old = oldSky(col);
    vec3 sky = old + fire * 0.28 * exp(-max(above, 0.0) * 5.0) * heat;
    vec2 smokeQ = vec2(p.x * 1.8 + 0.15 * t, p.y * 1.5 - t * 0.9);
    smokeQ.x += 0.22 * sin(p.y * 2.0 + t);
    vec2 sDrift = vec2(0.0, -t * 0.06);
    float s = texCloud(smokeQ, sDrift);
    float s2 = texCloud(smokeQ + vec2(0.0, -0.10), sDrift);
    float plume = smoothstep(0.32, 0.72, s) * smoothstep(0.0, 0.12, above) * mix(0.45, 1.0, uParams[1]);
    float under = clamp((s2 - s) * 6.0 + 0.4, 0.0, 1.0);
    vec3 smokeCol = mix(ember * 0.48 * heat * (0.5 + under), vec3(0.05, 0.03, 0.04) * (0.6 + under), smoothstep(0.0, 0.5, above));
    sky = mix(sky, smokeCol, plume);
    float hx = 0.45 * sin(uCam.x * TAU);
    float hope = 0.2 + 0.55 * max(uTension, uAnticipation);
    float sw = 0.04 + 0.12 * (0.5 - p.y);
    sky += holy * exp(-sq((p.x - hx - 0.12 * (0.5 - p.y)) / sw)) * smoothstep(RIDGE, 0.5, p.y) * (1.0 - 0.4 * plume) * hope * 0.52;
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
      sky += mix(ember, holy, 0.55) * (tail * (0.8 + big) + core * (1.9 + 2.2 * big)) * smoothstep(2.6, 1.6, age);
    }
    putSky(col, sky, old, mp, mq);
  }

  // The impact on the drop, behind the ridge.
  float sd = uSinceDrop;
  if (sd >= 0.0 && sd < 6.0) {
    vec2 pi = layerP(base, 0.06);
    float ir = length((pi - vec2(0.25 * sin(uCam.y * TAU), RIDGE)) * vec2(1.0, 2.2));
    col += mix(holy, ember, 0.4) * exp(-sd * 1.2) * (1.5 * exp(-ir * 6.0) + 0.85 * exp(-sq((ir - 0.6 * sd) * 18.0))) * layerCover(0.06, near);
  }

  // Flames on a layer between the near treeline and the far hills (crisp licking wildfire tongues).
  float coverF = layerCover(0.3, near);
  if (coverF > 0.001) {
    vec2 pf = layerP(base, 0.3);
    float top = RIDGE - 0.05 + 0.03 * texFbm(vec2(pf.x * 9.0, 5.0));
    float fa = pf.y - top;
    if (fa > -0.08 && fa < 0.28) {
      float front = 0.35 + 0.88 * smoothstep(0.26, 0.76, texFbm(vec2(pf.x * 4.5 + 0.4 * t, 3.0)));
      float f1 = texFbm(vec2(pf.x * 24.0, fa * 11.0 - t * 14.0));
      float f2 = texture(uNoise, vec2(pf.x * 3.8, fa * 2.4 - t * 1.6)).b;
      float f = f1 * 0.68 + f2 * 0.32;
      float flame = smoothstep(0.0, 1.0, (f * front - fa * 7.2 - 0.18) * 2.6) * step(-0.01, fa);
      vec3 flames = mix(fire, vec3(1.0, 0.76, 0.28), smoothstep(0.38, 1.0, flame)) * flame * 1.45 * heat;
      flames += fire * 0.38 * heat * front * exp(-abs(fa) * 20.0);
      col += softGlow(flames, 1.55) * coverF;
    }
  }

  // Embers concentrated near the burning ridge and fading smoothly higher into the smoke.
  vec2 pe = layerP(base, 0.68);
  if (pe.y > RIDGE - 0.14 && pe.y < 0.32) {
    float riseFall = exp(-max(pe.y - RIDGE, 0.0) * 8.0) * smoothstep(RIDGE - 0.14, RIDGE + 0.01, pe.y);
    vec2 eg = pe * 20.0 + vec2(1.4 * sin(pe.y * 5.0 + t * 4.0), -uSceneTime * 0.82 - 1.0 * uFlow);
    float spark = motes(eg, 0.10, 125.0) * riseFall;
    col += ember * spark * 1.25 * heat * (0.6 + 0.8 * uAir) * layerCover(0.68, near);
  }
}`;

/**
 * Moon Forest: now and then a white hart made of light walks across the misted
 * clearing, always left to right, lighting the mist and the floor round it,
 * behind the near bushes and trunks by the photo's depth.
 */
const MOON_STAG = `#define SG_TEX iChannel0
#define SG_RES iChannelResolution[0].xy
${STAG_SPRITE}
const float MS_Z = 0.31;
const float MS_GROUND = -0.13;
const float MS_TALL = 0.17;
const float MS_CYCLE = 128.0;
const float MS_CHANCE = 0.3;
const float MS_WALK = 56.0;
const float MS_EDGE = 1.05;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float cycle = floor(uBeatTime / MS_CYCLE);
  float w = (uBeatTime - cycle * MS_CYCLE) / MS_WALK;
  if (w > 1.0 || hash11(cycle * 7.31 + floor(uCam.x * 61.0)) > MS_CHANCE) return;
  float amt = mix(0.4, 1.5, uParams[2]);
  vec3 holy = mix(vec3(0.9, 0.95, 1.0), uPalette[3], 0.2);
  float x = mix(-MS_EDGE, MS_EDGE, w);
  vec2 p = layerP(base, MS_Z);
  vec2 q = (p - vec2(x, MS_GROUND)) / MS_TALL;
  if (abs(q.x) > 1.6 || q.y < -0.3 || q.y > 1.3) return;
  float show = layerCover(MS_Z, near);
  StagHit sh = sgStag(q, uBeatTime * 0.5);
  vec3 white = holy * amt * (1.3 + 0.28 * uBeat);
  vec3 cool = mix(TINT, uPalette[2], 0.3) * 0.6 * amt;
  vec2 fq = q * vec2(5.0, 3.0) + vec2(-uSceneTime * 0.15, uSceneTime * 0.1);
  vec3 body = sgLight(sh, q, white, cool) * (0.85 + 0.3 * fbm3(fq + fbm3(fq * 0.7 + 3.0)));
  col = mix(col, body, sh.cover * show);
  float d = sh.dist * MS_TALL;
  vec3 spill = white * (0.28 * exp(-d * 600.0) + 0.22 * exp(-d * 90.0)) * sh.halo * (1.0 - sh.cover);
  spill += mix(white, cool, 0.4) * 0.09 * exp(-length((q - vec2(0.0, 0.5)) * vec2(0.7, 1.1)) * 1.6);
  // Floor bounce anchored to actual clearing floor depth around MS_Z.
  vec2 sp = surfaceP(uv);
  float floorMatch = exp(-sq((near - MS_Z) * 9.0)) * exp(-sq((sp.x - x) / (MS_TALL * 1.2)));
  spill += white * 0.22 * floorMatch * step(q.y, 0.15);
  col += spill * show;
  float mote = motes(p * 60.0 + vec2(0.0, -uSceneTime * 0.4), 0.1 + 0.3 * uAir, 300.0);
  col += holy * mote * exp(-d * 15.0) * sh.halo * 1.8 * amt * show;
  near = mix(near, max(near, MS_Z), sh.cover * show);
}`;

/**
 * Mirror Portal (lake-portal): a radiant opening hovers over a still twilight
 * pond and mirrors itself into a glowing water portal below — anchored directly
 * in 3D surface UV space so ripples never swim off the lake during parallax.
 */
const LAKE_PORTAL = `const vec2 LP_PC = vec2(0.06, 0.21);
const float LP_WATER = -0.015;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.03 + 0.05 * uFlow;
  float amt = mix(0.4, 1.38, uParams[2]);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.24);
  vec3 tint = mix(TINT, rich(uPalette[1], 0.55), 0.35);
  vec3 gold = mix(vec3(1.0, 0.90, 0.72), rich(uPalette[2], 0.55), 0.45);
  float open = 0.82 + 0.24 * uTension + 0.30 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7);
  float R = 0.088 * open;

  // Sky layer: guarded so water/forest/reeds skip sky noise completely.
  float mp, mq;
  float sw = skyMask(mp, mq);
  if (sw > 0.001) {
    vec2 p = layerP(base, 0.0);
    vec2 d = p - LP_PC;
    vec2 de = vec2(d.x * 1.15, d.y * 0.92);
    float r = length(de);
    float a = fastAtan(de.y, de.x);
    vec3 old = oldSky(col);
    vec3 sky = old + tint * 0.08 * exp(-r * 2.6) * amt;
    vec2 cDrift = vec2(t * 0.10, -t * 0.02) + uCam.xy * 1.1;
    float cld = texCloud(p * vec2(2.2, 3.6), cDrift);
    float cld2 = texCloud(p * vec2(2.2, 3.6) + normalize(-d + 1e-4) * 0.16, cDrift);
    float silver = clamp((cld - cld2) * 5.0, 0.0, 1.0);
    float lit = exp(-max(r - R, 0.0) * 4.2);
    float cov = smoothstep(0.36, 0.72, cld) * smoothstep(R * 0.9, R * 2.8, r);
    vec3 cloudCol = vec3(0.02, 0.032, 0.055) * (0.65 + 0.75 * cld) + (tint * 0.58 * lit + holy * 1.35 * silver * lit) * (1.0 + 0.18 * uBeat) * amt;
    sky = mix(sky, cloudCol, cov);
    float angWarp = a + (cld - 0.5) * 0.5;
    float rays = pow(max(texFbm(vec2(angWarp * 4.2, t * 1.4 + r * 2.4)), 1e-6), 2.8) * (0.55 + 0.45 * sin(angWarp * 6.0 - t * 1.5));
    sky += holy * rays * exp(-max(r - R, 0.0) * 3.8) * (1.0 - 0.65 * cov) * (0.34 + 0.34 * uBeat + 0.34 * uAnticipation) * amt;
    float edge = R * (1.0 + 0.08 * (texFbm(vec2(a * 3.0, t * 2.2)) - 0.5) + 0.03 * uKickPulse);
    float rr = r / edge;
    float wisp = texCloud(de * 5.2, cDrift * 0.8);
    float halos = 0.5 + 0.5 * sin(rr * 9.0 + wisp * 3.0 - uBeatTime * PI * 0.45);
    vec3 inner = holy * (0.48 - 0.20 * rr) + mix(gold, tint, 0.5 + 0.3 * wisp) * (0.30 + 0.38 * halos);
    sky = mix(sky, softGlow(inner * amt, 1.65), smoothstep(1.02, 0.82, rr));
    sky += softGlow(holy * exp(-sq((rr - 1.0) * 13.0)) * (1.15 + 0.55 * uBeat) * amt, 1.5);
    sky += mix(tint, holy, 0.55) * exp(-sq((rr - 1.65) * 6.0)) * (0.18 + 0.14 * uMid) * amt;
    putSky(col, sky, old, mp, mq);
  }

  // Descending sanctuary veil from sky portal onto the cove water, behind willows & reeds.
  float coverB = layerCover(0.14, near);
  if (coverB > 0.001) {
    vec2 pb = layerP(base, 0.14);
    float below = LP_PC.y - pb.y;
    float bx = (pb.x - LP_PC.x) / (R * 0.60 + max(below, 0.0) * 0.15);
    float beam = exp(-bx * bx * 1.9) * smoothstep(0.0, 0.08, below) * smoothstep(LP_WATER - 0.04, LP_WATER + 0.06, pb.y);
    float streak = 0.60 + 0.55 * texFbm(vec2(bx * 6.0, pb.y * 3.0 + uBeatTime * 0.2 + 0.35 * uFlow));
    col += holy * beam * streak * (0.32 + 0.24 * uBeat + 0.28 * uTension) * amt * coverB;
  }

  // Perspective-foreshortened Fresnel pond reflection anchored in surface UV space.
  vec2 pw = surfaceP(uv);
  if (pw.y < LP_WATER + 0.01 && near < 0.82) {
    float wd = max(LP_WATER - pw.y, 0.0);
    float waterMask = smoothstep(LP_WATER + 0.01, LP_WATER - 0.02, pw.y) * smoothstep(0.78, 0.62, near);
    float wNoise = texFbm(vec2(pw.x * 7.5, wd * 48.0 - uSceneTime * 0.85));
    // Perspective wave ripples widen horizontally and compress vertically toward the far shore.
    float ripX = (0.014 * (wNoise - 0.5) + 0.006 * sin(wd * 165.0 - uSceneTime * 2.1 + pw.x * 16.0)) * smoothstep(0.0, 0.04, wd);
    float ripY = 0.018 * (wNoise - 0.5) * smoothstep(0.0, 0.06, wd);
    float fresnel = 0.24 + 0.76 * pow(max(1.0 - clamp(wd * 2.1, 0.0, 1.0), 1e-6), 2.4);
    // Foreshortened reflected vertical axis (2.1x vertical compression onto receding water plane).
    vec2 refP = vec2(pw.x + ripX, LP_WATER + wd * 1.85 + ripY);
    vec2 rd = vec2((refP.x - LP_PC.x) * 1.10, (refP.y - LP_PC.y) * 0.92);
    float rRef = length(rd) / max(R, 1e-4);
    float waveGlint = 0.32 + 0.68 * smoothstep(0.22, 0.82, wNoise) * (0.62 + 0.38 * sin(wd * 240.0 - uSceneTime * 2.4 + pw.x * 14.0));
    float portalRef = (smoothstep(1.22, 0.70, rRef) * 0.52 + exp(-sq((rRef - 1.0) * 7.5)) * 0.65) * waveGlint;
    vec2 wq = vec2((pw.x - LP_PC.x) * 0.85, (pw.y - (LP_WATER - 0.11)) * 3.6);
    float wr = length(wq);
    float pulse = fract(uBeatTime * 0.25);
    float wRing = exp(-sq((wr - mix(0.05, 0.36, pulse)) * 24.0)) * (1.0 - pulse) * 0.65 + exp(-sq((wr - 0.12 * open) * 20.0)) * 0.32;
    vec3 reflCol = mix(tint, holy, 0.62) * (portalRef * 0.65 + wRing * waveGlint * (0.38 + 0.25 * uBeat));
    float colStreak = exp(-sq((pw.x - LP_PC.x + ripX * 1.8) / (0.042 + wd * 0.22))) * exp(-wd * 3.2) * waveGlint;
    reflCol += mix(gold, holy, 0.72) * colStreak * (0.36 + 0.24 * uKickPulse);
    col += softGlow(reflCol * fresnel * waterMask * amt * (0.78 + 0.26 * uEnergy), 1.35);
  }

  // Soft bioluminescent spores clustered gently over the illuminated cove water.
  vec2 pm = layerP(base, 0.58);
  if (pm.y < 0.22) {
    float coveCluster = 0.18 + 0.82 * exp(-abs(pm.x - LP_PC.x) * 2.5);
    float spores = motes(pm * 19.0 + vec2(0.22 * sin(uSceneTime * 0.25), -uSceneTime * 0.42 - 0.8 * uFlow), 0.14, 110.0);
    col += mix(tint, holy, 0.55) * spores * coveCluster * smoothstep(0.22, -0.32, pm.y) * layerCover(0.58, near) * (0.55 + 1.0 * uAir) * amt;
  }
}`;

/**
 * Celestial Veil (meadow-veil): parting twilight clouds over a quiet meadow
 * reveal a towering translucent curtain of white-gold light and non-corporeal
 * luminous ribbons standing in the field, with ground pool anchored to field depth.
 */
const MEADOW_VEIL = `const vec2 MV_PC = vec2(-0.04, 0.26);
const float MV_HORIZON = -0.02;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.032 + 0.055 * uFlow;
  float amt = mix(0.4, 1.35, uParams[2]);
  vec3 holy = mix(vec3(1.0, 0.98, 0.94), uPalette[3], 0.22);
  vec3 gold = mix(TINT, rich(uPalette[2], 0.55), 0.45);
  vec3 teal = rich(uPalette[1], 0.55);
  float swell = 0.8 + 0.28 * uTension + 0.34 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7);

  // Sky layer: guarded so meadow/treeline pixels skip cloud & ray noise.
  float mp, mq;
  float sw = skyMask(mp, mq);
  if (sw > 0.001) {
    vec2 p = layerP(base, 0.0);
    vec2 d = p - MV_PC;
    float r = length(d * vec2(0.85, 1.2));
    float a = fastAtan(d.y, d.x);
    vec3 old = oldSky(col);
    vec3 sky = old + mix(gold, holy, 0.5) * 0.10 * exp(-r * 2.5) * swell * amt;
    float cld = texCloud(vec2(p.x * 2.0, p.y * 3.4), vec2(t * 0.10, 0.0) + uCam.xy * 1.3);
    float part = smoothstep(0.08 * swell, 0.38 * swell, abs(d.x) + 0.35 * max(-d.y, 0.0));
    float cov = smoothstep(0.36, 0.72, cld) * part;
    float rim = exp(-r * 3.2) * smoothstep(0.28, 0.65, cld);
    vec3 cloud = vec3(0.022, 0.028, 0.048) * (0.6 + 0.8 * cld) + (gold * 0.68 + holy * 1.05) * rim * (0.85 + 0.22 * uBeat) * amt;
    sky = mix(sky, cloud, cov);
    float rays = pow(max(texFbm(vec2((a + (cld - 0.5) * 0.4) * 4.5, t * 1.3)), 1e-6), 2.8);
    sky += softGlow(holy * (0.28 * exp(-r * 8.0) + 0.22 * rays * exp(-r * 2.8) * (1.0 - 0.65 * cov)) * swell * (0.82 + 0.22 * uBeat) * amt, 1.35);
    putSky(col, sky, old, mp, mq);
  }

  // Non-corporeal luminous veil & folded silk curtain standing IN the meadow (soft-kneed so golden folds stay detailed!).
  float showMid = layerCover(0.28, near);
  if (showMid > 0.001) {
    vec2 pm = layerP(base, 0.28);
    float groundY = -0.15;
    float h = pm.y - groundY;
    float sway = 0.03 * sin(pm.y * 4.5 - t * 3.5) + 0.018 * cos(pm.y * 8.0 + t * 2.4);
    float cx = MV_PC.x + sway * smoothstep(-0.15, 0.35, pm.y);
    float width = mix(0.062, 0.165, smoothstep(0.45, groundY, pm.y)) * (0.85 + 0.20 * swell);
    float dx = (pm.x - cx) / width;
    float curtain = exp(-dx * dx * 2.5) * smoothstep(-0.08, 0.05, h);
    float fold = 0.32 + 0.78 * pow(max(texFbm(vec2(dx * 5.2 + sin(t * 2.0), pm.y * 3.2 - uBeatTime * 0.22 - 0.35 * uFlow)), 1e-6), 1.6);
    vec3 veil = mix(gold, holy, 0.52) * curtain * fold * (0.26 + 0.16 * uBeat + 0.18 * uKickPulse) * swell;

    vec2 ec = vec2(cx, 0.04 + 0.022 * sin(t * 2.6));
    vec2 eq = pm - ec;
    float wingL = abs(eq.y - 0.06 * sin(abs(eq.x) * 8.5 - t * 3.0) - 0.28 * sq(eq.x));
    float wingSpan = smoothstep(0.44 * swell, 0.04, abs(eq.x));
    float ribbon1 = exp(-wingL * 62.0) * wingSpan;
    float wingL2 = abs(eq.y + 0.048 - 0.045 * cos(abs(eq.x) * 11.0 + t * 2.2) - 0.16 * sq(eq.x));
    float ribbon2 = exp(-wingL2 * 54.0) * smoothstep(0.34 * swell, 0.02, abs(eq.x));
    float haloRing = exp(-sq((length(eq * vec2(1.0, 1.3)) - 0.088 * swell) * 38.0));
    float orb = exp(-length(eq * vec2(1.2, 0.85)) * 18.0);
    vec3 entity = mix(gold, holy, 0.65) * (orb * 0.36 + haloRing * 0.52 + ribbon1 * 0.65) + mix(teal, holy, 0.45) * ribbon2 * 0.58;
    col += softGlow((veil + entity * (0.55 + 0.22 * uMid + 0.18 * uBeat)) * amt, 1.25) * showMid;
  }

  // Warm sanctuary pool anchored directly onto the meadow grass depth (~0.28).
  vec2 sp = surfaceP(uv);
  if (sp.y < MV_HORIZON) {
    float fieldHit = exp(-sq((near - 0.28) * 7.5)) * exp(-sq((sp.x - MV_PC.x) * 3.4));
    col += mix(gold, holy, 0.45) * fieldHit * (0.30 + 0.20 * uBeat) * amt;
  }

  // Soft golden bokeh pollen clustered near the veil light pool.
  vec2 pf = layerP(base, 0.65);
  if (pf.y < 0.28) {
    float poolCluster = 0.20 + 0.80 * exp(-abs(pf.x - MV_PC.x) * 2.4);
    float pollen = motes(pf * 16.0 + vec2(0.30 * sin(uSceneTime * 0.28), -uSceneTime * 0.36 - 0.7 * uFlow), 0.14, 95.0);
    float blink = 0.55 + 0.45 * sin(uSceneTime * 1.9 + pf.x * 32.0 + pf.y * 19.0);
    col += mix(gold, holy, 0.5) * pollen * blink * poolCluster * smoothstep(0.28, -0.35, pf.y) * layerCover(0.65, near) * (0.55 + 0.95 * uAir) * amt;
  }
}`;

/**
 * Ashen Grove (ashen-grove): smoldering wildfire glow and smoke rise behind the
 * distant dark ridge while a restrained pure white sanctuary shaft descends
 * between the skeletal dead birch trunks and reflects rigidly across the flooded
 * marsh surface.
 */
const ASHEN_GROVE = `const vec2 AG_PC = vec2(0.05, 0.30);
const float AG_RIDGE = 0.00;
const float AG_WATER = -0.09;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.05 + 0.08 * uFlow;
  float amt = mix(0.4, 1.35, uParams[2]);
  vec3 fire = mix(vec3(1.0, 0.36, 0.07), rich(uPalette[2], 0.75), 0.32);
  vec3 ember = vec3(1.0, 0.58, 0.22);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.22);
  float heat = amt * (0.62 + 0.28 * uEnergy + 0.25 * uKickPulse);
  float hope = amt * (0.66 + 0.30 * uTension + 0.38 * uAnticipation + 0.26 * exp(-uSinceDrop * 0.7));

  // Sky layer: guarded so dark water/trunks/ridge skip smoke & meteor work.
  float mp, mq;
  float sw = skyMask(mp, mq);
  if (sw > 0.001) {
    vec2 p = layerP(base, 0.0);
    float above = p.y - AG_RIDGE;
    vec3 old = oldSky(col);
    vec3 sky = old + fire * 0.26 * exp(-max(above, 0.0) * 5.2) * heat;
    vec2 sqp = vec2(p.x * 1.9 + 0.14 * t, p.y * 1.6 - t * 0.75);
    sqp.x += 0.20 * sin(p.y * 2.2 + t);
    vec2 sDrift = vec2(0.0, -t * 0.05);
    float sm = texCloud(sqp, sDrift);
    float sm2 = texCloud(sqp + vec2(0.0, -0.09), sDrift);
    float under = clamp((sm2 - sm) * 5.5 + 0.38, 0.0, 1.0);
    float partHole = smoothstep(0.06, 0.30, abs(p.x - AG_PC.x));
    float plume = smoothstep(0.32, 0.72, sm) * smoothstep(-0.04, 0.12, above) * mix(0.45, 0.95, uParams[1]) * (0.3 + 0.7 * partHole);
    vec3 smokeCol = mix(ember * 0.38 * heat * (0.45 + under), vec3(0.045, 0.032, 0.042) * (0.6 + under), smoothstep(0.0, 0.45, above));
    sky = mix(sky, smokeCol, plume);

    // Restrained luminous sanctuary opening tearing through the upper dark smoke.
    float sr = length((p - AG_PC) * vec2(1.15, 1.55));
    sky += softGlow(holy * (0.58 * exp(-sr * 10.5) + 0.18 * exp(-sr * 3.4)) * hope * (0.9 + 0.18 * uBeat), 1.45);

    // Sparse falling meteorites on bar lines in the smoky upper sky.
    vec2 dir = normalize(vec2(-0.52, -1.0));
    for (int i = 0; i < 4; i++) {
      float b = floor(uBeatTime * 0.5) * 2.0 - float(i) * 2.0;
      float age = uBeatTime - b;
      float big = step(mod(b, 4.0), 0.5);
      vec2 hh = hash22(vec2(b, 13.0 + floor(uCam.z * 7.0)));
      if (hh.y > 0.55 + 0.35 * big) continue;
      vec2 head = vec2(-0.55 + 1.4 * hh.x, 0.56) + dir * age * mix(0.28, 0.46, hh.y);
      if (head.y < AG_RIDGE - 0.15) continue;
      vec2 rel = p - head;
      float along = dot(rel, -dir);
      float across = dot(rel, vec2(-dir.y, dir.x));
      float tail = smoothstep(0.14 + 0.18 * big, 0.0, along) * step(0.0, along) * exp(-across * across * (big > 0.5 ? 11000.0 : 35000.0));
      float core = exp(-dot(rel, rel) * (big > 0.5 ? 3000.0 : 9500.0));
      sky += mix(ember, holy, 0.55) * (tail * (0.65 + 0.7 * big) + core * (1.7 + 1.9 * big)) * smoothstep(2.8, 1.5, age) * amt;
    }
    putSky(col, sky, old, mp, mq);
  }

  // Razor-clean white sanctuary shaft descending BETWEEN the dead birch trunks (z = 0.24).
  float trunkOccl = mix(smoothstep(0.32, 0.21, near), 1.0, gSky);
  if (trunkOccl > 0.001) {
    vec2 pb = layerP(base, 0.24);
    float bx = (pb.x - AG_PC.x) / (0.036 + max(AG_PC.y - pb.y, 0.0) * 0.10);
    float shaftMask = exp(-bx * bx * 2.6) * smoothstep(AG_WATER - 0.04, AG_WATER + 0.08, pb.y);
    float streak = 0.62 + 0.52 * texFbm(vec2(bx * 7.0, pb.y * 3.0 + uBeatTime * 0.22 + 0.3 * uFlow));
    vec3 beam = holy * shaftMask * streak * (0.42 + 0.20 * uBeat + 0.22 * uKickPulse) * hope;
    float hitPool = exp(-sq((pb.x - AG_PC.x) * 4.8)) * exp(-sq((pb.y - AG_WATER) * 22.0));
    beam += holy * hitPool * 0.36 * hope;
    col += softGlow(beam, 1.45) * trunkOccl;
  }

  // Surface-anchored Fresnel marsh water reflection with horizontal wave breakup.
  vec2 pw = surfaceP(uv);
  if (pw.y < AG_WATER + 0.01 && near < 0.76) {
    float wd = max(AG_WATER - pw.y, 0.0);
    float waterMask = smoothstep(AG_WATER + 0.01, AG_WATER - 0.025, pw.y) * smoothstep(0.74, 0.58, near);
    float fresnel = 0.28 + 0.72 * pow(max(1.0 - clamp(wd * 2.4, 0.0, 1.0), 1e-6), 2.2);
    float wNoise = texFbm(vec2(pw.x * 8.5, wd * 52.0 - uSceneTime * 1.1));
    float rip = 0.010 * (wNoise - 0.5) + 0.004 * sin(wd * 220.0 - uSceneTime * 2.2 + pw.x * 20.0);
    float shimmer = 0.38 + 0.62 * smoothstep(0.20, 0.82, wNoise) * (0.70 + 0.30 * sin(wd * 290.0 - uSceneTime * 2.8));
    float wShaft = exp(-sq((pw.x - AG_PC.x + rip * 1.8) / (0.040 + wd * 0.22))) * exp(-wd * 3.6) * shimmer;
    float wFire = exp(-wd * 5.2) * (0.35 + 0.65 * smoothstep(0.08, 0.45, abs(pw.x - AG_PC.x)));
    col += (holy * wShaft * 0.52 * hope + fire * wFire * 0.14 * heat) * fresnel * waterMask;
  }

  // Soft depth-layered embers clustered gently toward the horizon and shaft.
  vec2 pe = layerP(base, 0.56);
  if (pe.y > AG_WATER - 0.10 && pe.y < 0.38) {
    float eCluster = (0.35 + 0.65 * exp(-abs(pe.x - AG_PC.x) * 1.8)) * exp(-max(pe.y - AG_WATER, 0.0) * 3.2);
    vec2 eg = pe * 18.0 + vec2(1.2 * sin(pe.y * 5.0 + t * 3.2), -uSceneTime * 0.68 - 0.85 * uFlow);
    float spark = motes(eg, 0.10, 115.0) * smoothstep(AG_WATER - 0.10, AG_WATER + 0.04, pe.y) * eCluster;
    col += mix(ember, holy, 0.25 * exp(-abs(pe.x - AG_PC.x) * 4.0)) * spark * 1.05 * heat * (0.6 + 0.8 * uAir) * layerCover(0.56, near);
  }
}`;

/**
 * Night Road (road-apparition): wet suburban asphalt road curving into dark
 * woods under overhead power lines. A crisp sanctuary column and restrained
 * Pelton halo rings hover above the vanishing point, reflected rigidly along
 * the damp glistening tarmac in surface UV space.
 */
const ROAD_APPARITION = `const vec2 RA_PC = vec2(-0.012, 0.19);
const float RA_VP = -0.055;
void actor(vec2 base, vec2 uv, inout vec3 col, inout float near) {
  float t = uSceneTime * 0.032 + 0.05 * uFlow;
  float amt = mix(0.4, 1.32, uParams[2]);
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.22);
  vec3 cool = mix(TINT, rich(uPalette[1], 0.55), 0.40);
  vec3 gold = mix(vec3(1.0, 0.92, 0.75), rich(uPalette[2], 0.55), 0.42);
  float swell = 0.8 + 0.26 * uTension + 0.32 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7);

  // Sky layer: guarded (skips 88% of pixels in this canyon-framed road scene!).
  float mp, mq;
  float sw = skyMask(mp, mq);
  if (sw > 0.001) {
    vec2 p = layerP(base, 0.0);
    vec2 d = p - RA_PC;
    float r = length(d * vec2(1.05, 1.2));
    float a = fastAtan(d.y, d.x);
    vec3 old = oldSky(col);
    vec3 sky = old + cool * 0.09 * exp(-r * 2.5) * swell * amt;
    float cld = texCloud(vec2(p.x * 2.4, p.y * 3.6), vec2(t * 0.10, -t * 0.02) + uCam.xy * 1.3);
    float cov = smoothstep(0.38, 0.74, cld) * smoothstep(0.08, 0.28, r);
    float rim = exp(-r * 3.8);
    vec3 cloud = vec3(0.02, 0.028, 0.045) * (0.65 + 0.75 * cld) + (cool * 0.65 + holy * 1.05) * rim * (0.85 + 0.20 * uBeat) * amt;
    sky = mix(sky, cloud, cov);
    float rays = pow(max(texFbm(vec2((a + (cld - 0.5) * 0.4) * 4.2, t * 1.4)), 1e-6), 2.8);
    sky += softGlow(holy * (0.32 * exp(-r * 9.0) + 0.22 * rays * exp(-r * 2.8) * (1.0 - 0.65 * cov)) * swell * (0.85 + 0.22 * uBeat) * amt, 1.35);
    putSky(col, sky, old, mp, mq);
  }

  // Apparition & vertical sanctuary column hovering over the road vanishing point (z = 0.16).
  float showApp = layerCover(0.16, near);
  if (showApp > 0.001) {
    vec2 pa = layerP(base, 0.16);
    float below = RA_PC.y - pa.y;
    float bx = (pa.x - RA_PC.x) / (0.030 + max(below, 0.0) * 0.10);
    float shaft = exp(-bx * bx * 2.7) * smoothstep(RA_VP - 0.03, RA_VP + 0.06, pa.y);
    float streak = 0.58 + 0.55 * texFbm(vec2(bx * 7.0, pa.y * 3.2 + uBeatTime * 0.24 + 0.35 * uFlow));
    vec3 colApp = holy * shaft * streak * (0.30 + 0.18 * uBeat + 0.20 * uKickPulse) * swell;

    // Fine Pelton halo rings hovering cleanly above the road bend (sharp & jewel-like, soft-kneed against bloom).
    vec2 oc = vec2(RA_PC.x, 0.065 + 0.014 * sin(t * 2.2));
    vec2 od = (pa - oc) * vec2(1.0, 1.32);
    float orad = length(od);
    float ringR = (0.088 + 0.020 * swell) * (1.0 + 0.035 * uKickPulse);
    float ring1 = exp(-sq((orad - ringR) * 78.0)) * (0.72 + 0.26 * uBeat);
    float rp = fract(uBeatTime * 0.5);
    float ring2 = exp(-sq((orad - mix(ringR * 0.72, ringR * 2.2, rp)) * 46.0)) * (1.0 - rp) * 0.42;
    float core = exp(-orad * 28.0) * 0.28;
    colApp += holy * (core + ring1) + mix(cool, gold, 0.45) * ring2;
    col += softGlow(colApp * amt, 1.35) * showApp;
  }

  // Surface-anchored wet asphalt reflection with damp micro-roughness & grazing Fresnel.
  vec2 pr = surfaceP(uv);
  if (pr.y < RA_VP + 0.01) {
    float rd = max(RA_VP - pr.y, 0.0);
    float roadHalf = 0.035 + rd * 1.65;
    float roadMask = smoothstep(RA_VP + 0.01, RA_VP - 0.02, pr.y) * smoothstep(roadHalf, roadHalf * 0.45, abs(pr.x - RA_PC.x));
    if (roadMask > 0.001) {
      float tarmac = 0.35 + 0.65 * texFbm(vec2(pr.x * 14.0 / max(rd + 0.12, 0.12), rd * 34.0));
      float fresnel = 0.30 + 0.70 * pow(max(1.0 - clamp(rd * 2.0, 0.0, 1.0), 1e-6), 2.0);
      float wetStreak = exp(-sq((pr.x - RA_PC.x) / (0.030 + rd * 0.30))) * exp(-rd * 2.0);
      float sheen = wetStreak * (0.40 + 0.85 * tarmac) * (0.65 + 0.26 * uBeat + 0.26 * uKickPulse);
      col += mix(cool, holy, 0.70) * sheen * fresnel * roadMask * swell * amt * 0.60;
    }
  }

  // Luminous nocturnal moths / fireflies clustered warmly near the road & light column.
  vec2 pm = layerP(base, 0.65);
  if (pm.y < 0.20) {
    float roadCluster = 0.18 + 0.82 * exp(-abs(pm.x - RA_PC.x) * 2.6);
    float moths = motes(pm * 16.0 + vec2(0.35 * sin(uSceneTime * 0.35 + pm.y * 4.0), -uSceneTime * 0.30 - 0.55 * uFlow), 0.10, 110.0);
    float flutter = 0.5 + 0.5 * sin(uSceneTime * 3.1 + pm.x * 38.0);
    col += mix(gold, holy, 0.5) * moths * flutter * roadCluster * smoothstep(0.20, -0.35, pm.y) * layerCover(0.65, near) * (0.50 + 0.95 * uAir) * amt;
  }
}`;

export const DEPTHSCAPE_SCENES: SceneSpec[] = [
  depthscape('forest-moon', 'Moon Forest (2D)', [0.53, 0.55, 0.12], [0.8, 0.9, 1.0], [0.62, 0.82, 1.0], { actor: MOON_STAG, actorImage: STAG_IMAGE, drift: 0.32, lasers: 0.45 }),
  depthscape('rainbow-stag', 'Rainbow Stag (2D)', [0.52, 0.5, 0.42], [0.75, 0.45, 1.0], [0.95, 0.25, 1.0], { drift: 0.36, reflectY: 0.28 }),
  depthscape('barren', 'Barren Rainbow (2D)', [0.52, 0.74, 0.04], [1.0, 0.92, 0.8], [-1, 0, 0], { drift: 0.34 }),
  depthscape('megalodon', 'Beached Megalodon (2D)', [0.74, 0.97, 0.03], [0.45, 1.0, 0.6], [0.25, 1.0, 0.35], { beams: 0.58, drift: 0.36 }),
  depthscape('fallen-rex', 'Fallen Rex (2D)', [0.56, 0.97, 0.08], [0.75, 0.88, 1.0], [0.25, 1.0, 0.35], { beams: 0.61, drift: 0.36 }),
  depthscape('suburb-portal', 'Suburb Portal (2D)', [0.433, 0.43, 0.04], [1.0, 0.93, 0.8], [0.9, 0.95, 1.0], { actor: SUBURB_PORTAL, tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'], lasers: 0.25, matte: true, drift: 0.28 }, 'suburb'),
  depthscape('ridge-omen', 'Ridge Omen (2D)', [0.5, 0.45, 0.3], [1.0, 0.45, 0.14], [1.0, 0.5, 0.2], { actor: RIDGE_OMEN, tags: ['DROP', 'PEAK', 'BUILDUP', 'GROOVE'], lasers: 0.25, matte: true, drift: 0.28 }, 'ridge'),
  depthscape('lake-portal', 'Mirror Portal (2D)', [0.53, 0.71, 0.05], [0.88, 0.94, 1.0], [0.78, 0.9, 1.0], { actor: LAKE_PORTAL, tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'], lasers: 0.30, matte: true, drift: 0.32, reflectY: 0.485 }),
  depthscape('meadow-veil', 'Celestial Veil (2D)', [0.48, 0.74, 0.08], [1.0, 0.95, 0.86], [0.95, 0.92, 1.0], { actor: MEADOW_VEIL, tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'], lasers: 0.25, matte: true, drift: 0.30 }),
  depthscape('ashen-grove', 'Ashen Grove (2D)', [0.52, 0.76, 0.10], [1.0, 0.86, 0.74], [1.0, 0.62, 0.28], { actor: ASHEN_GROVE, tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'DROP', 'PEAK'], lasers: 0.35, matte: true, drift: 0.32, reflectY: 0.41 }),
  depthscape('road-apparition', 'Night Road (2D)', [0.495, 0.68, 0.08], [0.92, 0.96, 1.0], [0.85, 0.94, 1.0], { actor: ROAD_APPARITION, tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'], lasers: 0.30, matte: true, drift: 0.30, reflectY: 0.445 }),
];

/** 3D Gaussian Splat (.spz) Inner Landscape scenes baked locally via Apple SHARP. */
function splatscape(
  id: string,
  name: string,
  file: string,
  focusDepth: number,
  lightDir: [number, number, number],
  tint: [number, number, number],
  laser: [number, number, number],
  opts: {
    actor?: SceneSplat['actor'];
    actorImage?: SceneImage;
    fovYDeg?: number;
    orbit?: number;
    drift?: number;
    fog?: number;
    light?: number;
    lasers?: number;
    exposure?: number;
    tags?: SceneSpec['tags'];
  } = {},
): SceneSpec {
  return {
    id,
    name,
    tags: opts.tags ?? ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    exposure: opts.exposure,
    params: [
      param('Drift', opts.drift ?? 0.5),
      param('Fog', opts.fog ?? 0.38),
      param('Light', opts.light ?? 0.6),
      param('Lasers', opts.lasers ?? 0.35),
    ],
    images: opts.actorImage ? [opts.actorImage] : undefined,
    splat: {
      url: `scenes3d/${file}.spz`,
      focusDepth,
      fovYDeg: opts.fovYDeg ?? 38.73,
      orbit: opts.orbit ?? 1.0,
      lightDir,
      tint,
      laser,
      actor: opts.actor,
    },
  };
}

export const SPLATSCAPE_SCENES: SceneSpec[] = [
  splatscape('forest-moon-3d', 'Moon Forest', 'forest-moon', 5.8, [0.03, 0.04, -0.998], [0.8, 0.9, 1.0], [0.62, 0.82, 1.0], {
    exposure: 0.58,
    actor: 'forest-moon',
    actorImage: STAG_IMAGE,
    orbit: 0.95,
    lasers: 0.45,
  }),
  splatscape('rainbow-stag-3d', 'Rainbow Stag', 'rainbow-stag', 5.2, [0.04, 0.02, -0.999], [0.75, 0.45, 1.0], [0.95, 0.25, 1.0], {
    actor: 'rainbow-stag',
    orbit: 1.0,
    fog: 0.40,
    light: 0.62,
    lasers: 0.35,
  }),
  splatscape('barren-3d', 'Barren Rainbow', 'barren', 5.6, [0.02, 0.28, -0.960], [1.0, 0.92, 0.8], [-1, 0, 0], {
    exposure: 0.74,
    actor: 'barren',
    orbit: 0.9,
    fog: 0.36,
    light: 0.58,
    lasers: 0.35,
  }),
  splatscape('megalodon-3d', 'Beached Megalodon', 'megalodon', 3.4, [0.24, 0.34, -0.909], [0.45, 1.0, 0.6], [0.25, 1.0, 0.35], {
    actor: 'megalodon',
    orbit: 1.0,
    fog: 0.46,
    light: 0.65,
    lasers: 0.55,
    tags: ['AMBIENT', 'BUILDUP', 'GROOVE', 'DROP', 'PEAK'],
  }),
  splatscape('fallen-rex-3d', 'Fallen Rex', 'fallen-rex', 2.7, [0.05, 0.32, -0.946], [0.75, 0.88, 1.0], [0.25, 1.0, 0.35], {
    actor: 'fallen-rex',
    orbit: 1.0,
    lasers: 0.45,
    tags: ['AMBIENT', 'BUILDUP', 'GROOVE', 'DROP', 'PEAK'],
  }),
  splatscape('suburb-portal-3d', 'Suburb Portal', 'suburb', 26.5, [-0.08, 0.19, -0.978], [1.0, 0.93, 0.8], [0.9, 0.95, 1.0], {
    actor: 'suburb',
    orbit: 0.72,
    fog: 0.30,
    light: 0.65,
    lasers: 0.25,
    tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'],
  }),
  splatscape('ridge-omen-3d', 'Ridge Omen', 'ridge', 52.0, [0.0, 0.08, -0.997], [1.0, 0.45, 0.14], [1.0, 0.5, 0.2], {
    exposure: 3,
    actor: 'ridge',
    orbit: 0.68,
    fog: 0.42,
    light: 0.70,
    lasers: 0.25,
    tags: ['DROP', 'PEAK', 'BUILDUP', 'GROOVE'],
  }),
  splatscape('lake-portal-3d', 'Mirror Portal', 'lake-portal', 6.1, [0.04, 0.15, -0.988], [0.88, 0.94, 1.0], [0.78, 0.9, 1.0], {
    exposure: 1.45,
    actor: 'lake-portal',
    orbit: 0.88,
    fog: 0.35,
    light: 0.65,
    lasers: 0.28,
    tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'],
  }),
  splatscape('meadow-veil-3d', 'Celestial Veil', 'meadow-veil', 7.0, [-0.03, 0.18, -0.983], [1.0, 0.95, 0.86], [0.95, 0.92, 1.0], {
    exposure: 0.59,
    actor: 'meadow-veil',
    orbit: 0.88,
    fog: 0.34,
    light: 0.65,
    lasers: 0.25,
    tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'],
  }),
  splatscape('ashen-grove-3d', 'Ashen Grove', 'ashen-grove', 8.0, [0.04, 0.22, -0.974], [1.0, 0.86, 0.74], [1.0, 0.50, 0.18], {
    exposure: 1.4,
    actor: 'ashen-grove',
    orbit: 0.9,
    fog: 0.42,
    light: 0.70,
    lasers: 0.25,
    tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'DROP', 'PEAK'],
  }),
  splatscape('road-apparition-3d', 'Night Road', 'road-apparition', 11.9, [-0.01, 0.17, -0.985], [0.92, 0.96, 1.0], [0.85, 0.94, 1.0], {
    actor: 'road-apparition',
    orbit: 0.85,
    fog: 0.34,
    light: 0.65,
    lasers: 0.28,
    tags: ['AMBIENT', 'COOLDOWN', 'BUILDUP', 'GROOVE'],
  }),
];

export const INNER_SCENES: SceneSpec[] = [
  {
    id: 'portal',
    name: 'Portal',
    tags: ['AMBIENT', 'BUILDUP', 'COOLDOWN', 'GROOVE'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: false,
    archived: true,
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
    exposure: 1.6,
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
    archived: true,
    params: [param('Fire', 0.5), param('Meteors', 0.6), param('Smoke', 0.6)],
    source: OMEN,
  },
  ...DEPTHSCAPE_SCENES.map((scene): SceneSpec => ({ ...scene, archived: true })),
  ...SPLATSCAPE_SCENES,
];
