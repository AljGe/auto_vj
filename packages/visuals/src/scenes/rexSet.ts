/**
 * Rex Extinction: a manually-triggered four-act 4th-wall 3D T-Rex showpiece set
 * integrated into the Extinction theme. Combines high-detail articulated 3D SDF
 * bodies, reptilian scale micro-bump, gnarled colossal claws, glossy metaball
 * magma physics and true depth-tested 3D jaw-crushing with the baked Quaternius
 * T-Rex head volume (`rex-head.png`).
 */

import type { SceneSpec } from '../engine/showState';
import { DINO_HEAD, REX_IMAGE } from './dino';
import { COMMON, param } from './lib';

const REX_SHARED = `${COMMON}
#define DN_TEX iChannel1
#define DN_READY (iChannelResolution[1].x > 0.0)
${DINO_HEAD}

const float RX_F = 1.65;

float rxLedgeY() {
  return mix(-0.24, -0.04, uParams[0]);
}

// 1 inside the fake LED wall strip, crisp 0 in the black void outside.
float rxScreenMask(vec2 q, float ledgeY, float px) {
  float asp = iResolution.x / iResolution.y;
  float sideX = 0.48 * asp;
  float topY = 0.455;
  float mx = smoothstep(sideX + px, sideX - px, abs(q.x));
  float my = smoothstep(ledgeY - px, ledgeY + px, q.y) * smoothstep(topY + px, topY - px, q.y);
  return mx * my;
}

float rxSeg2(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

// Stylized curved prehistoric palm tree (adapted to virtual screen coordinates).
float rxPalm(vec2 p, vec2 base, float scale, float lean, float sway) {
  vec2 q = (p - base) / scale;
  if (abs(q.x) > 0.55 || q.y < -0.05 || q.y > 0.85) return 1.0;
  vec2 a = vec2(0.0);
  vec2 b = vec2(0.06 * lean, 0.28);
  vec2 c = vec2(0.15 * lean + sway, 0.54);
  float d = rxSeg2(q, a, b) - mix(0.028, 0.019, clamp(q.y / 0.28, 0.0, 1.0));
  d = min(d, rxSeg2(q, b, c) - mix(0.019, 0.012, clamp((q.y - 0.28) / 0.26, 0.0, 1.0)));
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    float ang = -0.3 + fk * 0.58 + 0.14 * sin(fk * 2.3) + sway * 2.6;
    vec2 dir = vec2(cos(ang), sin(ang));
    float reach = 0.12 + 0.03 * sin(fk * 1.9);
    vec2 m = c + dir * reach;
    vec2 e = m + normalize(dir + vec2(0.0, -1.05)) * reach * 0.95;
    float leaf = min(rxSeg2(q, c, m) - 0.010, rxSeg2(q, m, e) - 0.007);
    vec2 rel = q - c;
    leaf -= 0.005 * smoothstep(0.02, 0.07, length(rel)) * max(0.0, sin(length(rel) * 190.0));
    d = min(d, leaf);
  }
  return d * scale;
}

// Clipped prehistoric Extinction world inside the virtual LED screen.
// hell: 0 golden-hour Aero-Jurassic meadow, 1 volcanic crimson apocalypse.
vec3 rxWorld(vec2 q, float ledgeY, float hell, float omen, float px) {
  float asp = iResolution.x / iResolution.y;
  float t = uSceneTime;
  float hz = ledgeY + 0.14;

  // Sky: lush Aero-Jurassic golden hour vs volcanic crimson/obsidian hellscape.
  vec3 warmTop = mix(vec3(0.16, 0.56, 0.96), vec3(0.38, 0.20, 0.22), omen * 0.55);
  vec3 warmMid = mix(vec3(0.96, 0.76, 0.54), vec3(1.05, 0.44, 0.18), omen * 0.65);
  vec3 warmHz = mix(vec3(1.18, 0.92, 0.54), vec3(1.35, 0.55, 0.16), omen * 0.65);
  vec3 skyWarm = mix(warmHz, warmMid, smoothstep(hz, hz + 0.22, q.y));
  skyWarm = mix(skyWarm, warmTop, smoothstep(hz + 0.18, 0.46, q.y));

  vec3 hellTop = vec3(0.025, 0.005, 0.014);
  vec3 hellMid = vec3(0.34, 0.028, 0.018);
  vec3 hellHz = vec3(1.32, 0.24, 0.04);
  vec3 skyHell = mix(hellHz, hellMid, smoothstep(hz, hz + 0.24, q.y));
  skyHell = mix(skyHell, hellTop, smoothstep(hz + 0.18, 0.46, q.y));

  vec3 col = mix(skyWarm, skyHell, hell);

  // Sun (warm) vs eclipsing blood corona (hell) + slanting volumetric sunbeams!
  vec2 sunP = vec2(0.24 * asp, hz + 0.25);
  float sd = length(q - sunP);
  vec3 sunWarm = vec3(1.4, 1.18, 0.72) * (smoothstep(0.072, 0.060, sd) + 0.45 * exp(-sd * 5.5));
  float rayAng = fastAtan(q.y - sunP.y, q.x - sunP.x);
  float godRays = pow(max(0.5 + 0.5 * sin(rayAng * 10.0 + 0.12 * t), 1e-6), 4.0) * exp(-sd * 2.2) * (1.0 - hell);
  sunWarm += vec3(1.15, 0.88, 0.45) * godRays * 0.22;
  vec3 sunHell = vec3(1.65, 0.26, 0.05) * (0.42 * exp(-sd * 4.2) + 0.75 * smoothstep(0.088, 0.068, sd) * smoothstep(0.048, 0.074, sd));
  col += mix(sunWarm, sunHell, hell);

  // Layered Aero cumulus clouds / glowing volcanic ash clouds.
  float cl = fbm3(vec2(q.x * 2.1 + 0.03 * t + 0.04 * uFlow, q.y * 6.0));
  float cl2 = fbm3(vec2(q.x * 3.8 - 0.02 * t, q.y * 9.0 + 4.1));
  float cloudMask = smoothstep(0.50, 0.76, cl * 0.7 + cl2 * 0.3) * smoothstep(hz + 0.02, hz + 0.16, q.y);
  vec3 cWarm = mix(vec3(1.06, 1.02, 0.96), vec3(1.12, 0.88, 0.68), smoothstep(0.3, 0.8, cl2));
  vec3 cHell = vec3(0.11, 0.02, 0.02) + vec3(1.05, 0.18, 0.03) * smoothstep(0.60, 0.85, cl);
  col = mix(col, mix(cWarm, cHell, hell), cloudMask * 0.62);

  // Distant volcanic peak on the left + jagged ridge on the right.
  vec2 vc = vec2(-0.28 * asp, hz + 0.22);
  float vdx = q.x - vc.x;
  float vY = vc.y - 0.022 * smoothstep(0.04, 0.0, abs(vdx)) - 0.34 * pow(max(abs(vdx) - 0.032, 1e-6), 0.78) + 0.012 * gnoise(vec2(q.x * 16.0, 2.0));
  vec2 pq = q - vc;
  float plumeOn = clamp(hell + omen * 0.85, 0.0, 1.0);
  if (pq.y > -0.02 && abs(pq.x) < 0.34 && plumeOn > 0.02) {
    float w = 0.035 + max(pq.y, 0.0) * 0.50;
    float env = smoothstep(w, w * 0.25, abs(pq.x - pq.y * 0.25)) * smoothstep(-0.01, 0.04, pq.y) * smoothstep(0.36, 0.08, pq.y);
    float sm = fbm3(vec2(pq.x * 7.5, pq.y * 4.5 - t * 0.5 - 0.35 * uFlow));
    vec3 smCol = mix(vec3(0.38, 0.34, 0.38), vec3(0.07, 0.018, 0.018) + vec3(1.6, 0.34, 0.05) * exp(-max(pq.y, 0.0) * 8.5) * (0.7 + 0.6 * uKickPulse), hell);
    col = mix(col, smCol, env * smoothstep(0.32, 0.72, sm) * plumeOn * 0.88);
  }
  float inVol = smoothstep(vY + px, vY - px, q.y);
  vec3 volWarm = mix(vec3(0.24, 0.42, 0.36), vec3(0.15, 0.27, 0.25), smoothstep(vc.y, hz, q.y));
  volWarm += vec3(0.35, 0.28, 0.14) * smoothstep(-0.02, 0.12, vdx) * 0.35; // sunlit flank
  float lava = smoothstep(0.56, 0.67, gnoise(vec2(vdx * 28.0, q.y * 5.0 - 0.38 * t - 0.4 * uFlow))) * smoothstep(hz, vc.y, q.y);
  vec3 volHell = vec3(0.045, 0.012, 0.016) + vec3(1.9, 0.40, 0.04) * (lava * (0.75 + 0.55 * uKickPulse) + 0.95 * exp(-length(pq) * 22.0));
  col = mix(col, mix(volWarm, volHell, hell), inVol);

  // Rolling prehistoric valley hills & lush Aero meadow / scorched obsidian ground.
  float hillBack = hz + 0.05 * sin(q.x * 4.0 + 0.9) + 0.025 * cos(q.x * 8.5);
  float inBack = smoothstep(hillBack + px, hillBack - px, q.y);
  col = mix(col, mix(vec3(0.22, 0.60, 0.22), vec3(0.07, 0.015, 0.018), hell), inBack);

  float hillFront = hz - 0.03 + 0.024 * sin(q.x * 5.5 - 1.1) + 0.012 * gnoise(vec2(q.x * 14.0, 2.0));
  float inFront = smoothstep(hillFront + px, hillFront - px, q.y);
  vec3 grassWarm = mix(vec3(0.14, 0.50, 0.13), vec3(0.44, 0.84, 0.20), smoothstep(ledgeY, hillFront, q.y));
  float blades = smoothstep(0.45, 0.85, gnoise(vec2(q.x * 52.0, q.y * 14.0)));
  grassWarm += vec3(0.16, 0.25, 0.05) * blades * 0.45;
  float crack = smoothstep(0.66, 0.77, gnoise(vec2(q.x * 16.0, q.y * 22.0 + 0.2 * t)));
  vec3 groundHell = vec3(0.035, 0.010, 0.012) + vec3(1.7, 0.28, 0.03) * crack * (0.65 + 0.55 * uKickPulse);
  col = mix(col, mix(grassWarm, groundHell, hell), inFront);

  // Prehistoric palm groves framing right & left sides (authentic Extinction flora, zero branding!).
  float wind = (0.02 + 0.035 * max(omen, hell)) * sin(uBarTime * PI + 0.6);
  float palmR1 = rxPalm(q, vec2(0.35 * asp, ledgeY - 0.02), 0.58, -0.85, -wind);
  float palmR2 = rxPalm(q, vec2(0.42 * asp, ledgeY - 0.03), 0.44, -1.25, -wind * 1.2);
  float palmL1 = rxPalm(q, vec2(-0.39 * asp, ledgeY - 0.02), 0.50, 0.95, wind);
  float palmD = min(min(palmR1, palmR2), palmL1);
  float inPalm = smoothstep(px * 1.4, -px * 0.6, palmD);
  vec3 palmWarm = mix(vec3(0.08, 0.26, 0.09), vec3(0.24, 0.48, 0.14), smoothstep(ledgeY, ledgeY + 0.35, q.y));
  // In hell mode the palms are dark silhouettes rim-lit by blazing fire!
  float palmRim = smoothstep(-0.008, 0.002, palmD) * inPalm;
  vec3 palmHell = vec3(0.03, 0.01, 0.012) + vec3(1.9, 0.45, 0.06) * palmRim * (0.7 + 0.6 * uKickPulse);
  col = mix(col, mix(palmWarm, palmHell, hell), inPalm);

  // Low foreground ferns along the bottom edge of the virtual meadow.
  float fernY = ledgeY + 0.035 + 0.022 * pow(max(abs(sin(q.x * 38.0 + 1.5 * gnoise(vec2(q.x * 5.0, 3.0)))), 1e-6), 3.0) * smoothstep(0.16, 0.36, abs(q.x));
  float inFern = smoothstep(fernY + px, fernY - px, q.y) * smoothstep(0.14, 0.28, abs(q.x));
  col = mix(col, mix(vec3(0.06, 0.24, 0.07), vec3(0.025, 0.008, 0.01), hell), inFern);

  // Floating sunlit Aero pollen/bubbles (warm) vs rising volcanic embers (hell/buildup).
  float sparksAmt = max(0.35, max(omen, hell));
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float ph = fract(0.18 * t + 0.08 * uFlow + fi * 0.37);
    float sx = (hash11(fi * 7.1 + floor(0.18 * t + 0.08 * uFlow + fi * 0.37) * 3.1) - 0.5) * 0.92 * asp;
    float sy = mix(ledgeY + 0.02, 0.44, ph);
    float d = length(q - vec2(sx + 0.03 * sin(t * 2.5 + fi), sy));
    float pt = exp(-d * mix(95.0, 120.0, hell)) * smoothstep(0.0, 0.15, ph) * smoothstep(1.0, 0.75, ph);
    vec3 sc = mix(vec3(1.2, 1.4, 1.0), vec3(2.4, 0.65, 0.08), clamp(hell + omen * 0.7, 0.0, 1.0));
    col += sc * pt * sparksAmt * 0.75;
  }

  // Hellish flanking torches / magma geysers that ignite on the drop!
  if (hell > 0.01) {
    for (int side = -1; side <= 1; side += 2) {
      vec2 tp = q - vec2(float(side) * 0.41 * asp, ledgeY + 0.11);
      if (tp.y > -0.02 && tp.y < 0.24 && abs(tp.x) < 0.10) {
        float sway = 0.018 * sin(t * 12.0 + tp.y * 28.0 + float(side) * 2.0);
        float fx = tp.x + sway;
        float fh = 0.14 + 0.06 * uKickPulse;
        float fw = 0.032 * (1.0 - clamp(tp.y / fh, 0.0, 1.0));
        float n = fbm3(vec2(fx * 28.0, tp.y * 18.0 - t * 7.0));
        float fl = smoothstep(fw + 0.02 * n, 0.0, abs(fx)) * smoothstep(fh, 0.0, tp.y) * smoothstep(-0.02, 0.02, tp.y);
        vec3 fire = mix(vec3(1.9, 0.28, 0.03), vec3(2.4, 1.55, 0.50), smoothstep(0.25, 0.85, fl));
        col += fire * fl * hell * 1.1;
      }
      col += vec3(1.5, 0.30, 0.04) * exp(-length(tp - vec2(0.0, 0.04)) * 8.5) * hell * (0.45 + 0.35 * uKickPulse);
    }
  }

  // Subtle LED screen bottom lip sheen so the eye locks onto the fake screen border.
  float bezel = smoothstep(2.2 * px, 0.0, abs(q.y - ledgeY));
  col += mix(vec3(0.42, 0.52, 0.38), vec3(0.85, 0.22, 0.08), hell) * bezel * 0.20;
  return col;
}

// --- Photorealistic Tempered-Glass Fracture & Solid 3D Splinter Shards ---
// Exact Voronoi bisector fracture centered on impact: straight razor-sharp polygonal
// glass panes with 1-pixel hairline bevel seams, per-pane refractive UV shift, faceted
// specular reflection, and punched-out jagged impact aperture.
void rxGlassFracture(
  vec2 q,
  vec2 center,
  float reach,
  float holeR,
  float seed,
  float px,
  out vec2 refractUv,
  out vec2 crackBevel,
  out float paneSpec,
  out float holeMask
) {
  refractUv = vec2(0.0);
  crackBevel = vec2(0.0);
  paneSpec = 0.0;
  holeMask = 0.0;
  if (reach <= 0.01) return;

  vec2 v = q - center;
  float r = length(v);
  if (r > reach * 1.15) return;

  // Radial density compression: tiny dense shattered shards near impact, larger sharp panes further out!
  float scale = mix(10.5, 4.2, smoothstep(0.0, reach, r));
  vec2 g = v * scale;
  vec2 ip = floor(g);
  vec2 fp = fract(g);

  vec2 mg = vec2(0.0);
  vec2 mr = vec2(0.0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = hash22(ip + o + seed * 17.3);
      vec2 rr = o + 0.12 + 0.76 * h - fp;
      float d = dot(rr, rr);
      if (d < md) { md = d; mr = rr; mg = o; }
    }
  }
  // Exact Euclidean distance to the nearest straight polygon edge!
  float ed = 8.0;
  vec2 edgeDir = vec2(1.0, 0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = mg + vec2(float(i), float(j));
      vec2 h = hash22(ip + o + seed * 17.3);
      vec2 rr = o + 0.12 + 0.76 * h - fp;
      vec2 dv = rr - mr;
      float l2 = dot(dv, dv);
      if (l2 > 1e-5) {
        vec2 ndv = dv * inversesqrt(l2);
        float d = dot(0.5 * (mr + rr), ndv);
        if (d < ed) { ed = d; edgeDir = ndv; }
      }
    }
  }
  // Convert cell-space edge distance to exact screen pixels.
  float edgePx = ed / (scale * max(px, 1e-5));

  vec2 cid = ip + mg;
  vec2 paneH = hash22(cid * 3.1 + seed * 11.7);
  float env = smoothstep(reach * 1.05, reach * 0.22, r);
  float jaggedHole = holeR * (0.72 + 0.56 * paneH.x);
  holeMask = smoothstep(jaggedHole + 1.5 * px, jaggedHole - 1.5 * px, r) * step(0.005, holeR);

  // Per-pane refractive UV tilt (visibly splits & offsets the world across each shard!).
  refractUv = (paneH - 0.5) * 0.055 * env * (1.0 - holeMask);

  // Crisp tilted flat-facet specular gradient (realistic glass reflection, never flat blotches!).
  vec2 tilt = normalize(paneH - 0.5 + 1e-4);
  float sheen = 0.5 + 0.5 * dot(mr, tilt);
  paneSpec = pow(max(dot(tilt, normalize(vec2(-0.55, 0.82))), 1e-6), 5.0) * (0.4 + 0.6 * sheen) * env * (1.0 - holeMask);

  // Razor-thin 1px hairline crack bevel: sunlit side catches crisp glint, opposite side casts fine dark seam!
  float litSide = smoothstep(-0.2, 0.8, dot(edgeDir, normalize(vec2(-0.5, 0.85))));
  float hairline = smoothstep(1.35, 0.15, edgePx) * env * (1.0 - holeMask);
  float darkSeam = smoothstep(2.1, 0.4, abs(edgePx - 0.9)) * env * (1.0 - holeMask);

  // Add subtle long jagged radial stress fractures radiating out from impact!
  float a = fastAtan(v.y, v.x);
  float radial = 0.0;
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    float ang = (fk + 0.65 * hash11(fk * 5.7 + seed)) * TAU / 7.0;
    float da = a - ang + 0.09 * (gnoise(vec2(r * 18.0, fk * 4.0 + seed)) - 0.5);
    float distPx = r * abs(sin(da)) / max(px, 1e-5);
    float len = reach * (0.55 + 0.45 * hash11(fk * 9.3 + seed));
    radial = max(radial, step(0.0, cos(da)) * smoothstep(len, len * 0.65, r) * smoothstep(1.3, 0.1, distPx));
  }
  float bright = min(hairline * (0.35 + 0.65 * litSide) + radial * 0.85 * (1.0 - holeMask), 1.0);
  float dark = min(darkSeam * 0.85 + radial * 0.65 * (1.0 - holeMask), 1.0);
  crackBevel = vec2(bright, dark);
}

// 2D signed distance to a sharp crystalline splinter polygon.
float rxTri2(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 e0 = b - a, e1 = c - b, e2 = a - c;
  vec2 v0 = p - a, v1 = p - b, v2 = p - c;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / max(dot(e0, e0), 1e-6), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / max(dot(e1, e1), 1e-6), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / max(dot(e2, e2), 1e-6), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(
    vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
    vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
    vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}

// Solid, elongated 3D tumbling crystalline glass splinters (sharp dagger silhouettes, glossy
// gradient faces and razor 1px sunlit edge glints—never thick glowing neon triangles!).
vec3 rxFlyingShards(vec2 q, vec2 origin, float age, float intensity, float seed, float px, vec3 tintCol) {
  if (age <= 0.001 || age > 2.2 || intensity <= 0.01) return vec3(0.0);
  vec3 add = vec3(0.0);
  float fade = smoothstep(0.0, 0.04, age) * smoothstep(2.15, 0.85, age) * intensity;
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    vec2 h1 = hash22(vec2(fi * 3.71 + seed * 5.1, seed * 13.7 + fi));
    vec2 h2 = hash22(vec2(fi * 8.13 + 2.3, seed * 4.9 + fi * 1.9));
    float ang = (fi + 0.75 * h1.x) * TAU / 24.0;
    float spd = 0.30 + 0.65 * h1.y;
    float zGrow = 1.0 + age * (0.40 + 1.05 * h2.x);
    vec2 pos = origin + vec2(cos(ang), sin(ang) * 0.82) * spd * age * (0.68 + 0.45 * zGrow) - vec2(0.0, 0.38 * age * age);
    float len = (0.012 + 0.024 * h2.y) * zGrow;
    vec2 rel = q - pos;
    if (abs(rel.x) > len * 1.8 || abs(rel.y) > len * 1.8) continue;

    float spin = h1.x * TAU + (h2.x > 0.5 ? 1.0 : -1.0) * age * (5.5 + 8.5 * h1.y);
    float flip = 0.18 + 0.82 * abs(cos(h2.y * TAU + age * (5.5 + 7.0 * h2.x)));
    vec2 p = rot(spin) * rel;
    p.y /= flip;

    // Asymmetric razor-sharp splinter dagger (narrow width, long sharp tip!).
    float wid = len * (0.24 + 0.30 * h1.x);
    vec2 a = vec2(0.0, len);
    vec2 b = vec2(-wid, -len * (0.45 + 0.35 * h2.x));
    vec2 c = vec2(wid * (0.65 + 0.65 * h2.y), -len * (0.20 + 0.45 * h1.y));
    float d = rxTri2(p, a, b, c);
    if (d > 2.0 * px) continue;

    float body = smoothstep(1.0 * px, -0.6 * px, d);
    // Razor 1px sunlit edge glint (only bright on one bevel side, stays crisp!).
    float edgeGlint = smoothstep(1.2 * px, 0.0, abs(d)) * smoothstep(-0.3, 0.8, p.y / max(len, 1e-4) - p.x / max(len, 1e-4));
    float tumbleFlash = pow(max(abs(sin(h2.y * TAU + age * (5.5 + 7.0 * h2.x))), 1e-6), 6.0);
    float grad = clamp(0.5 + 0.5 * (p.y / max(len, 1e-4)), 0.0, 1.0);
    // Solid crystalline glass face: cool specular sheen + warm reflection gradient.
    vec3 face = mix(vec3(0.22, 0.36, 0.46), mix(vec3(0.75, 0.92, 1.05), tintCol, 0.42), grad) * (0.42 + 1.15 * tumbleFlash);
    vec3 edgeC = mix(vec3(0.95, 1.25, 1.45), tintCol, 0.35) * (0.55 + 0.85 * tumbleFlash);
    add += (face * body + edgeC * edgeGlint * 0.75) * fade;
  }
  return add;
}

// Reptilian pebble-scale micro-pattern + normal bump perturbation.
float rxScales(vec3 p) {
  float a = sin(p.x * 46.0 + 0.6 * sin(p.z * 32.0)) * sin(p.y * 48.0) * sin(p.z * 44.0);
  float b = sin((p.x + p.z) * 68.0) * cos((p.y - p.x) * 64.0);
  return 0.65 * a + 0.35 * b;
}

vec3 rxBumpNormal(vec3 n, vec3 l, float amt) {
  float e = 0.008;
  float s0 = rxScales(l);
  vec3 g = vec3(rxScales(l + vec3(e, 0.0, 0.0)) - s0, rxScales(l + vec3(0.0, e, 0.0)) - s0, rxScales(l + vec3(0.0, 0.0, e)) - s0) / e;
  return normalize(n + g * amt);
}

// High-fidelity depth-reporting colossal T-Rex head pass (reuses baked rex-head.png volume).
vec4 dnRenderDepth(vec3 ro, vec3 rd, float px, vec3 rim, vec3 fill, out float outT) {
  outT = 1e9;
  if (!(DN_READY)) return vec4(0.0);
  vec3 oc = ro - dnPose.pos;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + 11.5;
  if (h < 0.0) return vec4(0.0);
  dnPreparePose();
  float t = max(-b - sqrt(h), 0.0);
  float tmax = -b + sqrt(h);
  bool hit = false;
  for (int i = 0; i < 76; i++) {
    float d = dnMap(ro + rd * t);
    if (d < 0.0014 * t) { hit = true; break; }
    t += d * 0.92;
    if (t > tmax) break;
  }
  if (!hit) return vec4(0.0);
  outT = t;
  float mat = dnMat;
  vec3 w = ro + rd * t;
  vec3 n = dnNormal(w);
  vec3 l = dnToLocal(w);
  vec3 lm = vec3(abs(l.x), l.yz);
  vec3 nl = dnInvRot * n;
  float spec = 0.55, shin = 26.0, emit = 0.0;
  vec3 alb;
  if (mat == 2.0) {
    // Glossy wet enamel ivory teeth with darker roots.
    alb = mix(vec3(0.76, 0.66, 0.48), vec3(1.0, 0.96, 0.84), smoothstep(-0.35, -0.05, l.y));
    spec = 1.6;
    shin = 64.0;
  } else if (mat == 3.0) {
    // Detailed glowing reptilian eye with sharp vertical slit pupil!
    vec3 e = lm - DN_EYE;
    float iris = smoothstep(0.016, 0.068, length(e.yz));
    alb = mix(vec3(1.6, 0.95, 0.08), vec3(1.4, 0.14, 0.02), iris);
    float slit = smoothstep(0.009, 0.018, abs(e.z + 0.015 * e.y));
    alb *= 0.06 + 0.94 * slit;
    emit = 1.65;
    spec = 2.4;
    shin = 96.0;
  } else if (mat == 4.0) {
    // Deep wet crimson gums & tongue interior.
    float ridges = 0.88 + 0.12 * sin(l.z * 28.0 + sin(l.x * 18.0));
    alb = vec3(0.58, 0.06, 0.11) * ridges;
    spec = 1.3;
    shin = 48.0;
  } else {
    // Rich mottled scaly T-Rex hide with bumped normals!
    n = rxBumpNormal(n, l * 0.75, 0.0022);
    float sc = rxScales(l * 0.75);
    alb = vec3(0.22, 0.56, 0.11) * (0.82 + 0.26 * sc);
    float stripe = smoothstep(0.42, 0.65, fract(l.z * 2.4 + 0.25 * sin(l.x * 6.5))) * smoothstep(0.12, 0.48, l.y);
    alb = mix(alb, vec3(0.06, 0.18, 0.045), stripe * 0.75);
    alb = mix(alb, vec3(0.78, 0.66, 0.36), smoothstep(-0.25, -0.75, nl.y) * (mat == 1.0 ? 1.0 : step(-0.25, -l.y)));
  }
  vec3 L1 = normalize(vec3(-0.45, 0.78, -0.45));
  vec3 L2 = normalize(vec3(0.6, 0.35, 0.75));
  vec3 L3 = normalize(vec3(0.15, -0.82, -0.35));
  float dif = max(dot(n, L1), 0.0);
  // 2-tap ambient occlusion for deeper mouth & brow crevices.
  float occ = clamp(0.22 + 0.45 * dnMap(w + n * 0.14) / 0.14 + 0.33 * dnMap(w + n * 0.32) / 0.32, 0.0, 1.0);
  vec3 col = alb * (vec3(1.38, 1.12, 0.88) * dif + fill * 0.52 * max(dot(n, L3), 0.0) + 0.08) * occ;
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 2.8);
  col += rim * fres * (0.75 + 1.35 * max(dot(n, L2), 0.0)) * (0.35 + 0.65 * occ);
  col += vec3(1.0, 0.96, 0.90) * spec * pow(max(dot(n, normalize(L1 - rd)), 1e-6), shin) * occ * 1.35;
  col += alb * emit;
  return vec4(col, 1.0);
}

// --- High-Fidelity Articulated 3D Small T-Rex SDF (with crush deformation) ---
struct SmallRexRig {
  vec3 root;
  float scale;
  float yaw;
  vec3 pelvis;
  vec3 chest;
  vec3 tail1; vec3 tail2; vec3 tail3;
  vec3 hipL; vec3 kneeL; vec3 ankleL; vec3 footL;
  vec3 hipR; vec3 kneeR; vec3 ankleR; vec3 footR;
  vec3 shL; vec3 elbL; vec3 handL;
  vec3 shR; vec3 elbR; vec3 handR;
  vec3 neck0; vec3 neck1;
  vec3 headPos;
  float headScale;
  mat3 headInv;
  vec2 jawCS;
  float feral;
  float earFire;
  // Physical crush deformation (Act III giant jaw clamp!).
  float squashY;
  float bulgeXZ;
  vec3 crushPivot;
};
SmallRexRig sr;
float srMat; // 0 skin, 1 belly, 2 teeth, 3 eye, 4 mouth, 5 claws/plates

vec3 srToWorld(vec3 l) {
  return sr.root + dnRotY(l * sr.scale, sr.yaw);
}

// poseMode: 0 realistic weight-shifted dance, 1 big rocking-back-and-forth puke heave, 2 trapped/flailing panic
void srBuildRig(vec3 rootPos, float scale, float yaw, int poseMode, float dance, float feral, float earFire) {
  sr.root = rootPos;
  sr.scale = scale;
  sr.yaw = yaw;
  sr.feral = feral;
  sr.earFire = earFire;
  sr.squashY = 1.0;
  sr.bulgeXZ = 1.0;
  sr.crushPivot = rootPos + vec3(0.0, 0.45 * scale, 0.0);

  float bt = uBeatTime;
  float ph = fract(bt);

  float hipX = 0.0;
  float squat = 0.0;
  float torsoTiltX = 0.0;
  float torsoPitch = 0.0;
  float jawOpen = 0.14;
  float hYaw = 0.0;
  float hPitch = 0.0;
  float wag1 = 0.0, wag2 = 0.0, wag3 = 0.0;
  float liftL = 0.0, fwdL = 0.0;
  float liftR = 0.0, fwdR = 0.0;
  float armPumpL = 0.0, armPumpR = 0.0;

  if (poseMode == 0) {
    // Natural weight-shifted bipedal groove!
    // One foot stays planted while the hips shift over it and the opposite foot lifts & stomps on the beat.
    float coil = clamp(uTension * 0.65 + uAnticipation * 0.85, 0.0, 1.0);
    float d = 0.35 + 0.65 * dance;
    float sway = sin(bt * PI);
    float stomp = abs(sin(bt * PI));
    hipX = 0.10 * sway * d;
    torsoTiltX = -0.07 * sway * d; // natural shoulder counter-balance
    squat = -0.065 * (1.0 - stomp) * d - 0.08 * coil;
    torsoPitch = 0.06 + 0.09 * stomp * d + 0.18 * coil;
    // Overlapping follow-through along the 3 tail segments!
    wag1 = -0.22 * sin(bt * PI - 0.6) * d;
    wag2 = -0.45 * sin(bt * PI - 1.35) * d;
    wag3 = -0.68 * sin(bt * PI - 2.15) * d;
    // Alternating step lift: left lifts when hips shift right, right lifts when hips shift left.
    liftL = pow(max(sway, 0.0), 1.4) * 0.14 * d;
    fwdL = max(sway, 0.0) * 0.10 * d;
    liftR = pow(max(-sway, 0.0), 1.4) * 0.14 * d;
    fwdR = max(-sway, 0.0) * 0.10 * d;
    // Playful head bob & happy beat grin.
    hYaw = 0.28 * sin(bt * PI * 0.5 - 0.3) * d;
    hPitch = -0.05 + 0.11 * sin(bt * TAU - 0.4) * d - 0.10 * coil;
    jawOpen = 0.10 + 0.26 * pow(max(uBeat, 1e-6), 1.6) * d + 0.22 * coil;
    armPumpL = 0.13 * sin(bt * TAU + 0.4) * d;
    armPumpR = 0.13 * sin(bt * TAU + PI + 0.4) * d;
  } else if (poseMode == 1) {
    // BIG dynamic rocking-back-and-forth puke heave!
    // Back-swing (ph 0..0.45): rears torso & head BACK charging up.
    // Forward heave (ph 0.45..1.0 -> slam on beat): whips spine, neck & head violently FORWARD/DOWN spewing!
    float heave = sin(bt * TAU - 0.65); // -1 = reared back, +1 = lunged deep forward
    float slam = exp(-ph * 6.5);
    float rock = clamp(heave * 0.85 + slam * 0.55, -1.0, 1.15);
    hipX = 0.07 * sin(bt * PI);
    squat = -0.07 * max(rock, 0.0) + 0.04 * max(-rock, 0.0);
    torsoPitch = mix(-0.28, 0.42, 0.5 + 0.5 * rock);
    torsoTiltX = 0.06 * sin(bt * PI);
    // Tail whips dramatically UP when chest throws forward (counter-balance!).
    wag1 = 0.18 * sin(bt * PI - 0.5);
    wag2 = 0.40 * sin(bt * PI - 1.1);
    wag3 = 0.62 * sin(bt * PI - 1.8);
    liftL = -0.08 + 0.07 * sin(bt * TAU);
    liftR = -0.08 - 0.07 * sin(bt * TAU);
    fwdL = -0.08 * rock;
    fwdR = 0.08 * rock;
    hYaw = 0.16 * sin(bt * PI * 0.5);
    // Head snaps back on inhale, whips down/forward on heave!
    hPitch = mix(0.28, -0.34, 0.5 + 0.5 * rock);
    jawOpen = 0.46 + 0.42 * (0.5 + 0.5 * rock) + 0.12 * uKickPulse;
    armPumpL = -0.10 * rock + 0.10 * sin(bt * TAU * 2.0);
    armPumpR = -0.10 * rock - 0.10 * sin(bt * TAU * 2.0);
  } else {
    // Trapped & panicking inside the colossal jaws: frantic flailing!
    hipX = 0.04 * sin(bt * TAU * 2.0);
    squat = 0.03 * sin(bt * TAU * 3.0);
    torsoPitch = -0.10 + 0.14 * sin(bt * TAU * 2.0);
    wag1 = 0.35 * sin(bt * TAU * 2.0);
    wag2 = 0.65 * sin(bt * TAU * 2.0 - 0.8);
    wag3 = 0.90 * sin(bt * TAU * 2.0 - 1.6);
    liftL = 0.12 * sin(bt * TAU * 3.0);
    liftR = -0.12 * sin(bt * TAU * 3.0);
    fwdL = 0.12 * cos(bt * TAU * 3.0);
    fwdR = -0.12 * cos(bt * TAU * 3.0);
    hYaw = 0.34 * sin(bt * TAU * 1.5);
    hPitch = 0.22 + 0.14 * sin(bt * TAU * 2.0);
    jawOpen = 0.72 + 0.18 * sin(bt * TAU * 3.0);
    armPumpL = 0.18 + 0.11 * sin(bt * TAU * 4.0);
    armPumpR = 0.18 - 0.11 * sin(bt * TAU * 4.0);
  }

  vec3 pel = vec3(hipX, 0.47 + squat, 0.06);
  // Rotate chest & spine cleanly around pelvis by torsoPitch!
  vec3 chestOff = dnRotX(vec3(torsoTiltX, 0.25, -0.16), -torsoPitch);
  vec3 chs = pel + chestOff;

  sr.pelvis = srToWorld(pel);
  sr.chest = srToWorld(chs);

  // Tail counter-pitches against torsoPitch for believable bipedal weight!
  float tailUp = torsoPitch * 0.45;
  sr.tail1 = srToWorld(pel + vec3(wag1, -0.04 + tailUp * 0.25, 0.33));
  sr.tail2 = srToWorld(pel + vec3(wag2, -0.02 + tailUp * 0.55, 0.65));
  sr.tail3 = srToWorld(pel + vec3(wag3, 0.04 + tailUp * 0.85, 0.95));

  // Articulated 3-segment digitigrade legs (hip -> knee -> reverse-angle ankle -> foot).
  sr.hipL = srToWorld(pel + vec3(-0.145, -0.02, 0.02));
  sr.kneeL = srToWorld(vec3(-0.165 + 0.5 * hipX, 0.31 + 0.45 * squat + 0.55 * liftL, -0.09 - 0.14 * fwdL));
  sr.ankleL = srToWorld(vec3(-0.16 + 0.25 * hipX, 0.15 + 0.75 * liftL, 0.07 - 0.10 * fwdL));
  sr.footL = srToWorld(vec3(-0.16, 0.04 + liftL, -0.01 - 0.12 * fwdL));

  sr.hipR = srToWorld(pel + vec3(0.145, -0.02, 0.02));
  sr.kneeR = srToWorld(vec3(0.165 + 0.5 * hipX, 0.31 + 0.45 * squat + 0.55 * liftR, -0.09 - 0.14 * fwdR));
  sr.ankleR = srToWorld(vec3(0.16 + 0.25 * hipX, 0.15 + 0.75 * liftR, 0.07 - 0.10 * fwdR));
  sr.footR = srToWorld(vec3(0.16, 0.04 + liftR, -0.01 - 0.12 * fwdR));

  // Elbow-jointed tiny T-Rex arms!
  vec3 shOffL = dnRotX(vec3(-0.145, -0.04, -0.05), -torsoPitch);
  vec3 shOffR = dnRotX(vec3(0.145, -0.04, -0.05), -torsoPitch);
  sr.shL = srToWorld(chs + shOffL);
  sr.elbL = srToWorld(chs + shOffL + vec3(-0.05, -0.07 + 0.4 * armPumpL, -0.08));
  sr.handL = srToWorld(chs + shOffL + vec3(-0.06, -0.02 + armPumpL, -0.20));
  sr.shR = srToWorld(chs + shOffR);
  sr.elbR = srToWorld(chs + shOffR + vec3(0.05, -0.07 + 0.4 * armPumpR, -0.08));
  sr.handR = srToWorld(chs + shOffR + vec3(0.06, -0.02 + armPumpR, -0.20));

  vec3 neckOff = dnRotX(vec3(0.03 * sin(bt * PI * 0.5), 0.21, -0.15), -torsoPitch);
  sr.neck0 = srToWorld(chs + vec3(0.0, 0.04, -0.03));
  sr.neck1 = srToWorld(chs + neckOff);

  sr.headScale = 0.225 * sr.scale;
  float totalYaw = sr.yaw + hYaw;
  float totalPitch = hPitch - torsoPitch * 0.45;
  vec3 ex = dnRotX(dnRotY(vec3(1.0, 0.0, 0.0), -totalYaw), -totalPitch);
  vec3 ey = dnRotX(dnRotY(vec3(0.0, 1.0, 0.0), -totalYaw), -totalPitch);
  vec3 ez = dnRotX(dnRotY(vec3(0.0, 0.0, 1.0), -totalYaw), -totalPitch);
  sr.headInv = mat3(ex, ey, ez);
  vec3 neckAnchor = dnRotY(dnRotX(vec3(0.0, -0.30, 0.80), totalPitch), totalYaw) * sr.headScale;
  sr.headPos = sr.neck1 - neckAnchor;
  sr.jawCS = vec2(cos(jawOpen), sin(jawOpen));
}

vec3 srMouthWorld() {
  mat3 headFwd = transpose(sr.headInv);
  return sr.headPos + headFwd * vec3(0.0, -0.22, -0.95) * sr.headScale;
}

vec3 srMouthDirWorld() {
  mat3 headFwd = transpose(sr.headInv);
  return normalize(headFwd * vec3(0.0, -0.32, -1.0));
}

vec3 srEarWorld(float side) {
  mat3 headFwd = transpose(sr.headInv);
  return sr.headPos + headFwd * vec3(side * 0.56, 0.24, 0.40) * sr.headScale;
}

float srSkull(vec3 w, out float matOut) {
  vec3 p = (sr.headInv * (w - sr.headPos)) / sr.headScale;
  float boxP = dnBox(p);
  vec3 qj = p - DN_HINGE;
  vec3 j = vec3(qj.x, sr.jawCS.x * qj.y - sr.jawCS.y * qj.z, sr.jawCS.y * qj.y + sr.jawCS.x * qj.z) + DN_HINGE;
  float boxJ = dnBox(j);
  float b = min(boxP, boxJ);
  matOut = 0.0;
  if (b > 0.14) return (b - 0.08) * sr.headScale;

  float r = 1e4;
  vec3 smp = vec3(1.0, 0.0, 0.0);
  float lipCut = p.z < DN_HINGE.z ? dnLips(p.z) - p.y : -1e3;
  if (boxP < 0.12 && lipCut < 0.12) {
    vec3 up = dnVol(p);
    float du = max(max(up.x, boxP), lipCut);
    if (du < r) { r = du; smp = up; matOut = 0.0; }
  }
  if (j.z < DN_HINGE.z && boxJ < r) {
    float jawCut = j.y - dnLips(j.z);
    if (jawCut < r) {
      vec3 lo = dnVol(j);
      float dl = max(max(lo.x, boxJ), jawCut);
      if (dl < r) { r = dl; smp = lo; matOut = 1.0; }
    }
  }
  vec3 pm = vec3(abs(p.x), p.yz);
  float eye = length(pm - DN_EYE) - 0.072;
  if (eye < r) { r = eye; matOut = 3.0; }
  if (matOut < 2.0 && smp.y > 0.5) matOut = 2.0;
  else if (matOut < 2.0 && smp.z > 0.5) matOut = 4.0;
  return r * sr.headScale;
}

float srFoot(vec3 w, vec3 foot, float s, out float clawD) {
  vec3 fwd = dnRotY(vec3(0.0, -0.015, -0.145), sr.yaw) * s;
  vec3 side = dnRotY(vec3(0.068, 0.0, 0.0), sr.yaw) * s;
  float f = dnCap(w, foot, foot + fwd * 0.85, 0.044 * s, 0.022 * s);
  f = min(f, dnCap(w, foot, foot + fwd * 0.72 + side, 0.036 * s, 0.017 * s));
  f = min(f, dnCap(w, foot, foot + fwd * 0.72 - side, 0.036 * s, 0.017 * s));
  // Dark keratin toe claws at the tips!
  clawD = dnCap(w, foot + fwd * 0.82, foot + fwd * 1.12, 0.020 * s, 0.004 * s);
  clawD = min(clawD, dnCap(w, foot + fwd * 0.70 + side, foot + fwd * 0.96 + side * 1.15, 0.016 * s, 0.004 * s));
  clawD = min(clawD, dnCap(w, foot + fwd * 0.70 - side, foot + fwd * 0.96 - side * 1.15, 0.016 * s, 0.004 * s));
  return f;
}

float srMapRaw(vec3 w) {
  float s = sr.scale;
  // Sculpted barrel ribcage + heavy haunches + arched neck.
  float d = dnCap(w, sr.pelvis, sr.chest, 0.175 * s, 0.155 * s);
  d = dnSmin(d, dnCap(w, sr.chest, sr.neck1, 0.112 * s, 0.080 * s), 0.055 * s);
  // Subtle dorsal spine ridge along back & tail base!
  vec3 spineMid = mix(sr.pelvis, sr.chest, 0.5) + vec3(0.0, 0.145 * s, 0.05 * s);
  float ridge = dnCap(w, sr.tail1 + vec3(0.0, 0.08 * s, 0.0), spineMid, 0.038 * s, 0.032 * s);
  d = dnSmin(d, ridge, 0.03 * s);

  // Muscular S-curved tail.
  float dt = dnCap(w, sr.pelvis, sr.tail1, 0.14 * s, 0.095 * s);
  dt = dnSmin(dt, dnCap(w, sr.tail1, sr.tail2, 0.095 * s, 0.048 * s), 0.03 * s);
  dt = dnSmin(dt, dnCap(w, sr.tail2, sr.tail3, 0.048 * s, 0.013 * s), 0.02 * s);
  d = dnSmin(d, dt, 0.05 * s);

  // Articulated 3-segment digitigrade legs + clawed feet.
  float clawL, clawR;
  float legL = dnCap(w, sr.hipL, sr.kneeL, 0.105 * s, 0.068 * s);
  legL = dnSmin(legL, dnCap(w, sr.kneeL, sr.ankleL, 0.064 * s, 0.044 * s), 0.022 * s);
  legL = dnSmin(legL, dnCap(w, sr.ankleL, sr.footL, 0.042 * s, 0.040 * s), 0.020 * s);
  legL = dnSmin(legL, srFoot(w, sr.footL, s, clawL), 0.016 * s);

  float legR = dnCap(w, sr.hipR, sr.kneeR, 0.105 * s, 0.068 * s);
  legR = dnSmin(legR, dnCap(w, sr.kneeR, sr.ankleR, 0.064 * s, 0.044 * s), 0.022 * s);
  legR = dnSmin(legR, dnCap(w, sr.ankleR, sr.footR, 0.042 * s, 0.040 * s), 0.020 * s);
  legR = dnSmin(legR, srFoot(w, sr.footR, s, clawR), 0.016 * s);
  d = dnSmin(d, min(legL, legR), 0.042 * s);

  // Elbow-jointed tiny arms!
  float armL = dnSmin(dnCap(w, sr.shL, sr.elbL, 0.036 * s, 0.026 * s), dnCap(w, sr.elbL, sr.handL, 0.026 * s, 0.020 * s), 0.012 * s);
  float armR = dnSmin(dnCap(w, sr.shR, sr.elbR, 0.036 * s, 0.026 * s), dnCap(w, sr.elbR, sr.handR, 0.026 * s, 0.020 * s), 0.012 * s);
  d = dnSmin(d, min(armL, armR), 0.018 * s);

  srMat = 0.0;
  float claws = min(clawL, clawR);
  if (claws < d) { d = claws; srMat = 5.0; }

  // Fuse baked Quaternius head when within its bounding sphere.
  if (DN_READY) {
    vec3 dh = w - sr.headPos;
    if (dot(dh, dh) < dnSq(sr.headScale * 2.15)) {
      float hMat;
      float hs = srSkull(w, hMat);
      if (hs < d) {
        if (hMat < 2.0) d = dnSmin(d, hs, 0.025 * s);
        else d = hs;
        srMat = hMat;
      }
    }
  }
  return d;
}

// Physical jaw-crush deformation wrapper around srMapRaw!
float srMap(vec3 w) {
  if (sr.squashY >= 0.999) return srMapRaw(w);
  vec3 rel = w - sr.crushPivot;
  vec3 u = sr.crushPivot + vec3(rel.x / sr.bulgeXZ, rel.y / sr.squashY, rel.z / sr.bulgeXZ);
  return srMapRaw(u) * min(sr.squashY, 1.0 / sr.bulgeXZ);
}

vec3 srNormal(vec3 w) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.004;
  return normalize(k.xyy * srMap(w + k.xyy * e) + k.yyx * srMap(w + k.yyx * e) + k.yxy * srMap(w + k.yxy * e) + k.xxx * srMap(w + k.xxx * e));
}

vec4 srRender(vec3 ro, vec3 rd, float px, float hell, vec3 rimCol, out float outT) {
  outT = 1e9;
  vec3 center = sr.squashY < 0.999 ? sr.crushPivot : sr.root + vec3(0.0, 0.56 * sr.scale, 0.05 * sr.scale);
  float rad = 1.35 * sr.scale * max(1.0, sr.bulgeXZ);
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + rad * rad;
  if (h < 0.0) return vec4(0.0);
  float t = max(-b - sqrt(h), 0.0);
  float tmax = -b + sqrt(h);
  bool hit = false;
  for (int i = 0; i < 68; i++) {
    float d = srMap(ro + rd * t);
    if (d < 0.0014 * t) { hit = true; break; }
    t += d * 0.88;
    if (t > tmax) break;
  }
  if (!hit) return vec4(0.0);
  outT = t;
  float mat = srMat;
  vec3 w = ro + rd * t;
  vec3 n = srNormal(w);
  vec3 l = dnRotY((w - sr.root) / sr.scale, -sr.yaw);
  float spec = 0.50, shin = 24.0, emit = 0.0;
  vec3 alb;
  if (mat == 2.0) {
    alb = vec3(1.0, 0.95, 0.80);
    spec = 1.5;
    shin = 56.0;
  } else if (mat == 3.0) {
    alb = mix(vec3(1.15, 0.92, 0.22), vec3(1.9, 0.18, 0.02), sr.feral);
    emit = mix(0.75, 1.9, sr.feral);
    spec = 2.2;
    shin = 84.0;
  } else if (mat == 4.0) {
    alb = vec3(0.66, 0.07, 0.14);
    spec = 1.1;
    shin = 42.0;
  } else if (mat == 5.0) {
    alb = vec3(0.24, 0.18, 0.14);
    spec = 1.2;
    shin = 48.0;
  } else {
    // Reptilian micro-scale bump + jungle-striped skin + ribbed cream underbelly!
    n = rxBumpNormal(n, l * 1.4, 0.0018);
    float sc = rxScales(l * 1.4);
    alb = mix(vec3(0.22, 0.64, 0.13), vec3(0.17, 0.46, 0.09), hell * 0.45) * (0.84 + 0.24 * sc);
    float stripe = smoothstep(0.45, 0.68, fract(l.z * 4.6 + l.y * 3.2 + 0.22 * sin(l.x * 11.0))) * smoothstep(0.22, 0.82, l.y);
    alb = mix(alb, vec3(0.06, 0.20, 0.045), stripe * 0.72);
    float belly = smoothstep(-0.15, -0.65, n.y) + smoothstep(0.17, 0.02, abs(l.x)) * smoothstep(0.0, -0.18, l.z) * smoothstep(0.30, 0.75, l.y) * 0.65;
    float rib = 0.90 + 0.10 * sin(l.y * 42.0);
    alb = mix(alb, vec3(0.88, 0.79, 0.46) * rib, clamp(belly, 0.0, 1.0) * (mat == 1.0 ? 1.0 : 0.78));
  }
  vec3 L1 = normalize(mix(vec3(-0.45, 0.82, -0.35), vec3(0.25, -0.75, -0.55), hell));
  vec3 L2 = normalize(vec3(0.65, 0.4, 0.65));
  float dif = max(dot(n, L1), 0.0);
  float occ = clamp(0.28 + 0.72 * srMap(w + n * 0.08 * sr.scale) / (0.08 * sr.scale), 0.0, 1.0);
  vec3 keyCol = mix(vec3(1.42, 1.22, 0.92), vec3(1.75, 0.30, 0.10), hell);
  vec3 ambCol = mix(vec3(0.30, 0.40, 0.52), vec3(0.18, 0.04, 0.04), hell);
  vec3 col = alb * (keyCol * dif + ambCol * (0.5 + 0.5 * n.y)) * occ;
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 2.6);
  col += rimCol * fres * (0.68 + 1.15 * max(dot(n, L2), 0.0)) * (0.4 + 0.6 * occ);
  col += vec3(1.0, 0.96, 0.88) * spec * pow(max(dot(n, normalize(L1 - rd)), 1e-6), shin) * occ;
  col += alb * emit;
  return vec4(col, 1.0);
}

// Twin fiery jets shooting sideways out of the feral T-Rex's ears!
vec3 srEarFlames(vec2 q, float amt) {
  if (amt <= 0.01) return vec3(0.0);
  vec3 add = vec3(0.0);
  for (int i = -1; i <= 1; i += 2) {
    float s = float(i);
    vec3 ew = srEarWorld(s);
    vec2 ep = ew.xy * RX_F / max(ew.z, 0.2);
    vec2 rel = q - ep;
    float along = rel.x * s;
    float across = rel.y - 0.05 * along;
    float len = (0.19 + 0.16 * uKickPulse) * amt;
    if (along > -0.01 && along < len && abs(across) < 0.095) {
      float u = clamp(along / max(len, 1e-3), 0.0, 1.0);
      float w = mix(0.015, 0.052, u);
      float n = fbm3(vec2(along * 26.0 - uSceneTime * 15.0 * s, across * 32.0));
      float mask = smoothstep(w + 0.022 * n, 0.0, abs(across)) * smoothstep(1.0, 0.10, u) * smoothstep(-0.005, 0.015, along);
      vec3 fc = mix(vec3(2.6, 1.9, 0.60), vec3(1.9, 0.22, 0.02), u);
      add += fc * mask * (0.95 + 0.70 * uKickPulse);
    }
  }
  return add;
}

// --- High-Fidelity Gnarled Colossal 3D T-Rex Claws Clamping Over the Fake Ledge ---
struct ClawState {
  float ledgeWorldY;
  float z;
  float slam;
  float shake;
};
ClawState clState;
float clMat; // 0 gnarled scaly skin, 1 curved sickle talon

float clOneHand(vec3 w, float side) {
  float lift = (1.0 - clState.slam) * 0.65;
  vec3 palm = vec3(side * 0.80, clState.ledgeWorldY + 0.02 + lift + clState.shake * side, clState.z);
  vec3 wrist = palm + vec3(side * 0.24, -0.04, 0.65);
  float d = dnCap(w, wrist, palm, 0.165, 0.13);
  float talon = 1e4;
  // Three gnarled knuckle-jointed clawed fingers curling over the ledge & hooking down into the void!
  for (int i = -1; i <= 1; i++) {
    float fi = float(i);
    float splay = fi * 0.102 - side * 0.018;
    vec3 knk = palm + vec3(splay, 0.052 - 0.014 * abs(fi), -0.095 + abs(fi) * 0.025);
    vec3 mid = knk + vec3(fi * 0.024, -0.095, -0.10);
    vec3 tip = mid + vec3(fi * 0.008, -0.155, 0.09);
    // Distinct bony knuckle bulge + segmented finger phalanges.
    float f = dnCap(w, palm, knk, 0.056, 0.052);
    f = dnSmin(f, length(w - knk) - 0.054, 0.014);
    f = dnSmin(f, dnCap(w, knk, mid, 0.044, 0.032), 0.014);
    d = dnSmin(d, f, 0.018);
    // Curved sickle claw hooking inward under the fake screen lip!
    vec3 clawMid = mix(mid, tip, 0.5) + vec3(0.0, 0.0, -0.03);
    talon = min(talon, min(dnCap(w, mid, clawMid, 0.032, 0.018), dnCap(w, clawMid, tip, 0.018, 0.003)));
  }
  if (talon < d) { clMat = 1.0; return talon; }
  clMat = 0.0;
  return d;
}

float clMap(vec3 w) {
  float side = w.x < 0.0 ? -1.0 : 1.0;
  return clOneHand(w, side);
}

vec3 clNormal(vec3 w) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.005;
  return normalize(k.xyy * clMap(w + k.xyy * e) + k.yyx * clMap(w + k.yyx * e) + k.yxy * clMap(w + k.yxy * e) + k.xxx * clMap(w + k.xxx * e));
}

vec4 clRender(vec3 ro, vec3 rd, float px, vec3 rimCol, out float outT) {
  outT = 1e9;
  if (clState.slam <= 0.01) return vec4(0.0);
  float lift = (1.0 - clState.slam) * 0.65;
  float t0 = 1e9, t1 = -1e9;
  for (int s = -1; s <= 1; s += 2) {
    vec3 c = vec3(float(s) * 0.80, clState.ledgeWorldY - 0.04 + lift, clState.z + 0.14);
    vec3 oc = ro - c;
    float b = dot(oc, rd);
    float h = b * b - dot(oc, oc) + 0.40;
    if (h > 0.0) {
      t0 = min(t0, max(-b - sqrt(h), 0.0));
      t1 = max(t1, -b + sqrt(h));
    }
  }
  if (t1 <= t0) return vec4(0.0);
  float t = t0;
  bool hit = false;
  for (int i = 0; i < 46; i++) {
    float d = clMap(ro + rd * t);
    if (d < 0.0018 * t) { hit = true; break; }
    t += d * 0.88;
    if (t > t1) break;
  }
  if (!hit) return vec4(0.0);
  outT = t;
  vec3 w = ro + rd * t;
  float mat = clMat;
  vec3 n = clNormal(w);
  vec3 alb;
  float spec = 0.55, shin = 26.0;
  if (mat > 0.5) {
    // Dark obsidian tips blending into ridged horn ivory at the claw base.
    float ridge = 0.9 + 0.1 * sin(w.y * 90.0);
    alb = mix(vec3(0.12, 0.09, 0.08), vec3(0.84, 0.74, 0.52) * ridge, smoothstep(clState.ledgeWorldY - 0.25, clState.ledgeWorldY - 0.06, w.y));
    spec = 1.7;
    shin = 72.0;
  } else {
    n = rxBumpNormal(n, w * 1.1, 0.0024);
    float sc = rxScales(w * 1.1);
    alb = vec3(0.18, 0.48, 0.09) * (0.80 + 0.28 * sc);
    alb = mix(alb, vec3(0.05, 0.15, 0.035), smoothstep(0.25, 0.75, n.y) * 0.68);
  }
  vec3 L1 = normalize(vec3(-0.35, 0.72, -0.6));
  vec3 L2 = normalize(vec3(0.2, -0.8, -0.5));
  float dif = max(dot(n, L1), 0.0);
  float occ = clamp(0.28 + 0.72 * clMap(w + n * 0.08) / 0.08, 0.0, 1.0);
  vec3 col = alb * (vec3(1.30, 0.90, 0.72) * dif + vec3(0.95, 0.22, 0.06) * max(dot(n, L2), 0.0) * 0.5 + 0.08) * occ;
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 2.8);
  col += rimCol * fres * 1.15;
  col += vec3(1.0, 0.96, 0.88) * spec * pow(max(dot(n, normalize(L1 - rd)), 1e-6), shin) * occ;
  return vec4(col, 1.0);
}
`;

/**
 * Act I — Virtual Meadow: golden-hour Aero-Jurassic valley with prehistoric
 * palms, ferns, sunbeams and placid volcano inside the fake letterbox over a
 * pure black bottom void. The full-body small 3D T-Rex performs a weight-shifted
 * bipedal dance with alternating footwork and lagged tail follow-through.
 * Params: Ledge, Dance, Tension.
 */
const REX_MEADOW = `${REX_SHARED}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 q = centered(fragCoord);
  float px = 1.0 / iResolution.y;
  float ledgeY = rxLedgeY();
  float mask = rxScreenMask(q, ledgeY, px);
  float omen = clamp(uParams[2] * (0.2 + 0.8 * max(uTension, uAnticipation)), 0.0, 1.0);

  vec2 shake = (hash22(vec2(floor(uSceneTime * 34.0), 1.7)) - 0.5) * 0.008 * uAnticipation;
  vec2 qs = q + shake;

  vec3 col = vec3(0.0);
  if (mask > 0.001) {
    vec3 world = rxWorld(qs, ledgeY, 0.0, omen, px);

    // Full-body small T-Rex framed cleanly inside the virtual meadow with sky headroom.
    float rexZ = 4.15 - 0.22 * uAnticipation;
    float groundY = (ledgeY + 0.028) * rexZ / RX_F;
    float walkX = 0.14 * sin(uBarTime * TAU * 0.25);
    float yaw = 0.36 + 0.26 * sin(uBeatTime * PI * 0.5);
    srBuildRig(vec3(walkX, groundY, rexZ), 0.72, yaw, 0, uParams[1], uAnticipation * 0.65, 0.0);

    // Grounded contact shadow moving with the T-Rex's planted stance.
    vec2 feetQ = vec2(walkX + 0.06 * sin(uBeatTime * PI), groundY) * RX_F / rexZ;
    float sh = exp(-dot((qs - feetQ) * vec2(4.6, 22.0), (qs - feetQ) * vec2(4.6, 22.0)));
    world *= 1.0 - 0.42 * sh;

    vec3 rd = normalize(vec3(qs, RX_F));
    float hitT;
    vec3 rim = mix(vec3(1.15, 0.96, 0.52), vec3(1.45, 0.48, 0.14), omen * 0.75);
    vec4 rex = srRender(vec3(0.0), rd, px / RX_F, 0.0, rim, hitT);
    world = mix(world, rex.rgb, rex.a);
    col = world * mask;
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Act II — 4th-Wall Breakout: kinetic entry vault out of the virtual screen
 * with a crimson shock-inversion. Now BIG and close in the foreground, the
 * small 3D T-Rex rocks violently back and forth on every beat—rearing back to
 * charge and whipping forward/down to blast a high-velocity glossy 3D metaball
 * torrent straight past the bottom edge into the abyss (no virtual floor).
 * Params: Ledge, Vomit, Ear Fire.
 */
const REX_BREAKOUT = `${REX_SHARED}

// High-velocity pressurized 3D metaball vomit torrent pouring continuously from the rocking jaw!
float vmMap(vec3 w, vec3 origin, vec3 dir, float amt, float rock) {
  float d = 1e4;
  float rate = uSceneTime * 2.4 + 0.55 * uFlow;
  float jetBoost = 0.78 + 0.48 * clamp(rock, 0.0, 1.0);
  for (int i = 0; i < 18; i++) {
    float fi = float(i);
    float ph = fract(rate + fi / 18.0);
    float id = floor(rate + fi / 18.0);
    float h = hash11(fi * 7.31 + id * 1.9);
    float h2 = hash11(fi * 3.17 + id * 5.3);
    float tFly = ph * 0.92;
    // Tighter parabolic core stream so metaballs fuse into glossy liquid ribbons & chunks!
    vec3 spread = vec3((h - 0.5) * 0.13, (h2 - 0.5) * 0.09, -0.22 - 0.14 * h);
    vec3 vel = dir * (0.82 * jetBoost) + spread;
    vec3 bp = origin + vel * tFly - vec3(0.0, 1.25 * tFly * tFly, 0.0);
    float r = (0.030 + 0.022 * sin(fi * 2.3 + ph * PI)) * (0.55 + 0.65 * amt) * (0.85 + 0.30 * uKickPulse) * smoothstep(0.0, 0.07, ph);
    vec3 q = w - bp;
    q.y *= mix(0.85, 0.60, ph);
    d = dnSmin(d, length(q) - r, 0.068);
  }
  return d;
}

vec3 vmNormal(vec3 w, vec3 origin, vec3 dir, float amt, float rock) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.004;
  return normalize(
    k.xyy * vmMap(w + k.xyy * e, origin, dir, amt, rock) +
    k.yyx * vmMap(w + k.yyx * e, origin, dir, amt, rock) +
    k.yxy * vmMap(w + k.yxy * e, origin, dir, amt, rock) +
    k.xxx * vmMap(w + k.xxx * e, origin, dir, amt, rock)
  );
}

vec4 vmRender(vec3 ro, vec3 rd, vec3 origin, vec3 dir, float amt, float rock, out float outT) {
  outT = 1e9;
  if (amt <= 0.02) return vec4(0.0);
  vec3 c = origin + vec3(0.0, -0.45, -0.32);
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + 0.85;
  if (h < 0.0) return vec4(0.0);
  float t = max(-b - sqrt(h), 0.0);
  float tmax = -b + sqrt(h);
  bool hit = false;
  for (int i = 0; i < 42; i++) {
    float d = vmMap(ro + rd * t, origin, dir, amt, rock);
    if (d < 0.0018 * t) { hit = true; break; }
    t += d * 0.85;
    if (t > tmax) break;
  }
  if (!hit) return vec4(0.0);
  outT = t;
  vec3 w = ro + rd * t;
  vec3 n = vmNormal(w, origin, dir, amt, rock);
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 2.3);
  float swirl = 0.5 + 0.5 * sin(w.y * 14.0 - uSceneTime * 9.0 + w.x * 8.0);
  vec3 glow = mix(vec3(0.32, 1.92, 0.22), vec3(2.05, 0.55, 0.06), swirl * 0.65);
  vec3 L = normalize(vec3(-0.35, 0.78, -0.55));
  float spec = pow(max(dot(n, normalize(L - rd)), 1e-6), 60.0);
  vec3 col = glow * (0.55 + 0.55 * max(dot(n, L), 0.0) + 0.75 * fres) + vec3(1.7, 1.65, 1.35) * spec;
  return vec4(col, 1.0);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 q = centered(fragCoord);
  float px = 1.0 / iResolution.y;
  float ledgeY = rxLedgeY();
  float mask = rxScreenMask(q, ledgeY, px);
  float t = uSceneTime;
  float bt = uBeatTime;
  float ph = fract(bt);

  // Kinetic entry vault (0..0.55s): physically leaps UP & FORWARD smashing through the screen glass!
  float leap = smoothstep(0.0, 0.52, t);
  float arc = sin(leap * PI) * 0.12;
  float hell = smoothstep(0.0, 0.32, t);
  float shock = exp(-t * 6.5);

  float jolt = max(exp(-ph * 7.5) * leap, shock * 1.2);
  vec2 shake = (hash22(vec2(floor(t * 44.0), 2.3)) - 0.5) * 0.018 * (0.45 + 0.55 * uKickPulse) * jolt;
  vec2 qs = q + shake;

  // Shattered glass fracture web around the breakout hole in the virtual screen!
  vec2 refractUv, crackBevel;
  float paneSpec, holeMask;
  float shatterReach = smoothstep(0.06, 0.42, t) * 0.62;
  rxGlassFracture(qs, vec2(0.0, ledgeY + 0.12), shatterReach, 0.12 * leap, 2.1, px, refractUv, crackBevel, paneSpec, holeMask);

  // Layer 1: Clipped world refracted through razor-sharp shattered glass panes!
  vec3 col = vec3(0.0);
  if (mask > 0.001) {
    vec3 wCol = rxWorld(qs + refractUv, ledgeY, hell, 1.0, px);
    wCol *= 1.0 - 0.62 * crackBevel.y;
    wCol += vec3(0.68, 0.85, 0.98) * crackBevel.x * 0.62 + vec3(1.1, 0.65, 0.42) * paneSpec * 0.36;
    wCol *= 1.0 - 0.35 * holeMask;
    col = wCol * mask;
  }
  if (shock > 0.01) {
    float srRing = exp(-abs(length(qs - vec2(0.0, ledgeY + 0.05)) - t * 1.4) * 22.0) * shock;
    col += vec3(2.2, 0.55, 0.10) * srRing * 1.2;
  }

  // Layer 2 (UNCLIPPED 4th-wall foreground): BIG, close, full headroom, dynamically rocking back & forth!
  float rock = sin(bt * TAU - 0.65);
  float rexZ = mix(3.85, 2.48, leap) - 0.18 * max(rock, 0.0) - 0.06 * uKickPulse;
  float rootY = (mix(ledgeY + 0.02, ledgeY - 0.33, leap) + arc) * rexZ / RX_F;
  float rootX = 0.08 * sin(bt * PI * 0.5) * leap;
  float yaw = 0.24 * sin(bt * PI * 0.5) + 0.12 * cos(bt * PI);
  srBuildRig(vec3(rootX, rootY, rexZ), mix(0.76, 0.96, leap), yaw, 1, 1.0, 1.0, uParams[2]);

  vec3 rd = normalize(vec3(qs, RX_F));
  float rexT, vmT;
  vec3 strobeRim = mix(vec3(1.5, 0.36, 0.08), vec3(0.42, 1.45, 1.95), step(0.5, uSnare) * 0.8);
  vec4 rex = srRender(vec3(0.0), rd, px / RX_F, hell, strobeRim, rexT);

  vec3 mouthW = srMouthWorld();
  vec3 mouthDir = srMouthDirWorld();
  float spewOn = smoothstep(0.28, 0.55, t) * uParams[1];
  vec4 vm = vmRender(vec3(0.0), rd, mouthW, mouthDir, spewOn, rock, vmT);

  if (rex.a > 0.01 && (vm.a < 0.01 || rexT < vmT)) {
    col = mix(col, rex.rgb, rex.a);
    if (vm.a > 0.01) col = mix(col, vm.rgb, vm.a * 0.20);
  } else if (vm.a > 0.01) {
    if (rex.a > 0.01) col = mix(col, rex.rgb, rex.a);
    col = mix(col, vm.rgb, vm.a);
  }

  // Twin fire jets blasting sideways from the rocking T-Rex's ears!
  col += srEarFlames(qs, uParams[2] * leap);

  // Exploding 3D tumbling glass shards bursting out past the fake letterbox on entry!
  col += rxFlyingShards(qs, vec2(0.0, ledgeY + 0.08), t - 0.06, 1.0, 2.7, px, vec3(1.6, 0.55, 0.18));

  outColor = vec4(col, 1.0);
}`;

/**
 * Act III — Apex Chomp ("Bigger Fish"): kinetic continuation with the big
 * 4th-wall-broken small T-Rex out front as colossal gnarled claws slam onto
 * the fake letterbox ledge. The colossal 3D T-Rex head lunges forward around
 * the small T-Rex so it sits PHYSICALLY INSIDE the yawning jaws (true 3D depth
 * compositing!), then clamps shut—physically squashing & crushing the small
 * T-Rex between the upper and lower teeth before swallowing it and roaring!
 * Params: Ledge, Chomp, Strobe.
 */
const REX_APEX = `${REX_SHARED}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 q = centered(fragCoord);
  float px = 1.0 / iResolution.y;
  float ledgeY = rxLedgeY();
  float mask = rxScreenMask(q, ledgeY, px);
  float t = uSceneTime;
  float bt = uBeatTime;
  float ph = fract(bt);

  // Kinetic four-phase crush choreography:
  //   0.0..1.0s : Big foreground small Rex whips around as colossal claws SLAM onto the ledge!
  //   1.0..2.3s : Giant jaws yawn HUGE & lunge forward AROUND the small Rex (physically inside mouth!)
  //   2.3..3.0s : PHYSICAL CRUSH — giant teeth clamp shut, visibly squashing the small Rex flat!
  //   3.0..3.7s : Swallow gulp + shattered glass burst; 3.7s+ feral apex headbanging & roaring!
  float clawSlam = smoothstep(0.12, 0.72, t);
  float slamRecoil = exp(-sq((t - 0.72) * 8.0));
  float rise = smoothstep(0.35, 1.95, t);
  float envelop = smoothstep(1.15, 2.25, t);
  float crush = smoothstep(2.30, 2.95, t);
  float swallow = smoothstep(3.05, 3.55, t);
  float postCrush = smoothstep(3.55, 4.25, t);
  float crunchFlash = exp(-sq((t - 2.92) * 7.5));

  float jolt = max(max(exp(-ph * 8.5) * postCrush, crunchFlash * 1.4), slamRecoil * 0.9);
  vec2 shake = (hash22(vec2(floor(t * 46.0), 5.1)) - 0.5) * 0.025 * jolt * (0.45 + 0.55 * uParams[1]);
  vec2 qs = q + shake;

  float bassFlash = (pow(max(uKickPulse, 1e-6), 2.5) * 0.65 + uSnare * 0.85) * uParams[2];
  vec3 strobeCol = mix(vec3(0.35, 1.38, 1.90), vec3(1.55, 1.60, 1.70), step(0.55, uSnare));

  // Real refracting tempered-glass cracks radiating from the claw slam & chomp shock!
  vec2 refL, refR, refC, bevL, bevR, bevC;
  float spL, spR, spC, hL, hR, hC;
  float clawCrack = smoothstep(0.60, 0.95, t) * 0.34 * uParams[1];
  float chompCrack = smoothstep(2.78, 3.15, t) * 0.88 * uParams[1];
  rxGlassFracture(qs, vec2(-0.52, ledgeY + 0.03), clawCrack, 0.0, 4.1, px, refL, bevL, spL, hL);
  rxGlassFracture(qs, vec2(0.52, ledgeY + 0.03), clawCrack, 0.0, 7.3, px, refR, bevR, spR, hR);
  rxGlassFracture(qs, vec2(0.0, ledgeY + 0.14), chompCrack, 0.14 * smoothstep(2.82, 3.15, t), 9.2, px, refC, bevC, spC, hC);

  // Layer 1: Clipped crimson apocalypse refracted through the shattered virtual window!
  vec3 col = vec3(0.0);
  if (mask > 0.001) {
    vec2 totalRef = refL + refR + refC;
    col = rxWorld(qs + totalRef, ledgeY, 1.0, 1.0, px);
    float beam = exp(-abs(qs.x - 0.35 * sin(bt * PI * 0.5)) * 7.0) + exp(-abs(qs.x + 0.35 * sin(bt * PI * 0.5)) * 7.0);
    col += strobeCol * beam * bassFlash * 0.45 * smoothstep(ledgeY, 0.4, qs.y);
    float clawShadow = smoothstep(ledgeY + 0.10, ledgeY, qs.y) * smoothstep(0.72, 0.35, abs(qs.x)) * clawSlam;
    col *= 1.0 - 0.68 * clawShadow;
    // Apply razor-thin hairline fracture seams & subtle tilted glass reflections!
    float darkCr = min(bevL.y + bevR.y + bevC.y, 1.0);
    float brightCr = min(bevL.x + bevR.x + bevC.x, 1.0);
    float specCr = min(spL + spR + spC, 1.0);
    col *= 1.0 - 0.65 * darkCr;
    col += vec3(0.72, 0.92, 1.08) * brightCr * 0.68 + mix(vec3(1.15, 0.62, 0.35), strobeCol, 0.35) * specCr * 0.38;
    col *= mask;
  }

  vec3 rd = normalize(vec3(qs, RX_F));

  // Layer 2a: Colossal 3D T-Rex Head (high-detail smooth normals + depth output!).
  float beatSnap = max(pow(max(smoothstep(0.46, 1.0, ph), 1e-6), 3.0), exp(-ph * 8.0)) * postCrush;
  float gulpTilt = sin(swallow * PI) * 0.36;
  float aggro = mix(0.65, 1.25, uParams[1]);

  dnPose.yaw = mix(0.08 * sin(t * 2.5) * (1.0 - envelop), 0.38 * sin(bt * PI * 0.5), postCrush);
  dnPose.pitch = mix(0.16 - 0.14 * crush + gulpTilt, 0.24 * smoothstep(0.15, 0.65, ph) * (1.0 - smoothstep(0.82, 1.0, ph)) - 0.22 * beatSnap, postCrush);
  float preJaw = mix(0.32, 0.96, smoothstep(0.75, 2.05, t)) * (1.0 - smoothstep(2.28, 2.95, t));
  float postJaw = 0.10 + 0.80 * smoothstep(0.12, 0.55, ph) * (1.0 - smoothstep(0.84, 0.98, ph));
  dnPose.jaw = mix(preJaw, postJaw, postCrush);
  dnPose.glass = -10.0;

  float headZ = mix(4.25, 3.25, rise) - 0.25 * envelop - 0.44 * beatSnap * aggro;
  float headY = mix(ledgeY - 0.06, ledgeY + 0.22, rise) - 0.10 * crush + 0.08 * gulpTilt - 0.05 * beatSnap;
  dnPose.pos = vec3(0.0, headY * headZ / RX_F, headZ);

  vec3 rimCol = mix(vec3(1.55, 0.38, 0.08), strobeCol * 1.45, clamp(bassFlash, 0.0, 1.0));
  vec3 fillCol = mix(vec3(0.95, 0.14, 0.06), vec3(0.25, 0.95, 1.25), bassFlash * 0.6);

  float giantT;
  vec4 giant = dnRenderDepth(vec3(0.0), rd, px / RX_F, rimCol, fillCol, giantT);

  // Layer 2b: Colossal gnarled 3D Claws slamming over the black fake letterbox ledge!
  clState.z = 2.15;
  clState.ledgeWorldY = ledgeY * clState.z / RX_F;
  clState.slam = clawSlam;
  clState.shake = 0.028 * jolt;
  float clawT;
  vec4 claws = clRender(vec3(0.0), rd, px / RX_F, rimCol, clawT);

  // Layer 2c: The 4th-wall-broken SMALL T-Rex — physically INSIDE the giant jaws & CRUSHED!
  float smallT = 1e9;
  vec4 small = vec4(0.0);
  if (swallow < 0.96) {
    float smallZ = mix(2.38, headZ - 0.58, envelop) + 0.65 * swallow;
    float biteY = dnPose.pos.y - 0.28 + 0.12 * crush;
    float smallScale = mix(0.82, 0.64, envelop);
    float rootY = mix((ledgeY - 0.24) * smallZ / RX_F, biteY - 0.36 * smallScale, envelop);
    srBuildRig(vec3(0.0, rootY, smallZ), smallScale, 0.35 * sin(t * 9.0) + 0.4 * crush, 2, 1.0, 1.0, 0.35);
    sr.crushPivot = vec3(0.0, biteY, smallZ);
    sr.squashY = mix(1.0, 0.16, crush);
    sr.bulgeXZ = mix(1.0, 1.45, crush);
    small = srRender(vec3(0.0), rd, px / RX_F, 1.0, rimCol, smallT);
    small.a *= 1.0 - smoothstep(0.65, 0.96, swallow);
  }

  // TRUE 3D DEPTH-TESTED COMPOSITING of giant head, crushed small T-Rex, and colossal claws!
  float curT = 1e9;
  if (giant.a > 0.01) { col = mix(col, giant.rgb, giant.a); curT = giantT; }
  if (small.a > 0.01 && smallT < curT) { col = mix(col, small.rgb, small.a); curT = smallT; }
  if (claws.a > 0.01 && clawT < curT) { col = mix(col, claws.rgb, claws.a); curT = clawT; }

  // Sideways crunch sparks (no blinding white center orb!) + exploding 3D tumbling glass shards!
  vec2 crunchPt = vec2(0.0, ledgeY + 0.02);
  if (crunchFlash > 0.01) {
    for (int k = 0; k < 12; k++) {
      float fk = float(k);
      float side = mod(fk, 2.0) < 0.5 ? -1.0 : 1.0;
      float ang = (side > 0.0 ? 0.0 : PI) + (hash11(fk * 3.7) - 0.5) * 0.95;
      float spR = 0.08 + max(t - 2.82, 0.0) * (0.60 + 0.48 * hash11(fk * 5.3));
      vec2 sp = crunchPt + vec2(cos(ang), sin(ang)) * spR - vec2(0.0, 0.32 * spR * spR);
      vec3 spCol = mix(vec3(2.2, 1.35, 0.25), vec3(0.45, 2.1, 0.35), step(0.5, hash11(fk * 9.1)));
      col += spCol * exp(-length(qs - sp) * 65.0) * crunchFlash * 1.4;
    }
  }
  col += rxFlyingShards(qs, vec2(-0.52, ledgeY + 0.02), t - 0.65, 0.65 * uParams[1], 3.3, px, vec3(1.5, 0.45, 0.14));
  col += rxFlyingShards(qs, vec2(0.52, ledgeY + 0.02), t - 0.65, 0.65 * uParams[1], 6.1, px, vec3(1.5, 0.45, 0.14));
  col += rxFlyingShards(qs, crunchPt + vec2(-0.22, 0.04), t - 2.84, 0.85 * uParams[1], 8.9, px, strobeCol);
  col += rxFlyingShards(qs, crunchPt + vec2(0.22, 0.04), t - 2.84, 0.85 * uParams[1], 12.4, px, strobeCol);

  outColor = vec4(col, 1.0);
}`;

/**
 * Act IV — Extinction Comet: the colossal T-Rex is clamped to the ledge roaring
 * up as a massive blazing 3D Extinction Comet tears across the volcanic sky,
 * plunges past the fake letterbox frame, and slams straight into the Rex and
 * virtual screen—blasting it spinning backward inside an expanding 3D shockwave
 * ring into a shattered molten crater with glowing debris raining into the abyss.
 * Params: Ledge, Impact, Debris.
 */
const REX_COMET = `${REX_SHARED}

float cmMap(vec3 w, vec3 center, float rad) {
  vec3 p = w - center;
  float bump = 0.14 * sin(p.x * 16.0 / rad + uSceneTime * 4.0) * sin(p.y * 15.0 / rad) * sin(p.z * 17.0 / rad);
  return length(p) - rad * (1.0 + bump);
}

vec4 cmRender(vec3 ro, vec3 rd, vec3 center, float rad) {
  if (rad <= 0.005) return vec4(0.0);
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + dnSq(rad * 1.3);
  if (h < 0.0) return vec4(0.0);
  float t = max(-b - sqrt(h), 0.0);
  float tmax = -b + sqrt(h);
  bool hit = false;
  for (int i = 0; i < 32; i++) {
    float d = cmMap(ro + rd * t, center, rad);
    if (d < 0.002 * t) { hit = true; break; }
    t += d * 0.85;
    if (t > tmax) break;
  }
  if (!hit) return vec4(0.0);
  vec3 w = ro + rd * t;
  vec3 n = normalize(w - center);
  float hot = smoothstep(-0.3, 0.7, dot(n, normalize(vec3(-0.6, -0.5, -0.6))));
  float veins = smoothstep(0.42, 0.75, gnoise(n.xy * 12.0 + n.z * 8.0 + uSceneTime * 1.5));
  vec3 rock = vec3(0.08, 0.025, 0.02) + vec3(2.2, 0.85, 0.18) * veins * 1.4;
  vec3 plasma = vec3(2.5, 1.9, 1.1) * (0.4 + 0.85 * hot);
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 2.2);
  return vec4(mix(rock, plasma, hot * 0.65) + vec3(2.4, 1.25, 0.35) * fres * 1.2, 1.0);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 q = centered(fragCoord);
  float px = 1.0 / iResolution.y;
  float ledgeY = rxLedgeY();
  float mask = rxScreenMask(q, ledgeY, px);
  float t = uSceneTime;
  float bt = uBeatTime;

  float approach = clamp(t / 2.65, 0.0, 1.0);
  float impactAge = max(t - 2.65, 0.0);
  float hitMask = step(2.65, t);
  float blast = hitMask * exp(-impactAge * 1.65);
  float after = smoothstep(2.8, 3.9, t);
  float scaleP = mix(0.65, 1.35, uParams[1]);

  float quake = (0.007 * approach + 0.040 * blast + 0.012 * uKickPulse * after) * scaleP;
  vec2 shake = (hash22(vec2(floor(t * 48.0), 9.2)) - 0.5) * quake;
  vec2 qs = q + shake;

  // Layer 1: Virtual world shattering into refracting Voronoi glass panes around the molten crater!
  vec2 cmRef, cmBev;
  float cmSpec, cmHole;
  float shatterGrow = smoothstep(2.62, 3.05, t) * 1.45;
  rxGlassFracture(qs, vec2(0.0, ledgeY + 0.05), shatterGrow, 0.26 * smoothstep(2.65, 3.10, t), 11.4, px, cmRef, cmBev, cmSpec, cmHole);

  vec3 col = vec3(0.0);
  if (mask > 0.001) {
    col = rxWorld(qs + cmRef * 1.5, ledgeY, 1.0, 1.0, px);
    col += vec3(1.4, 0.55, 0.14) * approach * approach * 0.55;
    if (after > 0.01) {
      vec2 crP = qs - vec2(0.0, ledgeY + 0.04);
      float cd = length(crP * vec2(0.75, 1.25));
      float ang = fastAtan(crP.y, crP.x);
      float ray = pow(max(0.5 + 0.5 * sin(ang * 14.0 + 2.0 * gnoise(vec2(ang * 4.0, cd * 8.0))), 1e-6), 5.0);
      vec3 crater = vec3(0.035, 0.008, 0.012) + vec3(2.1, 0.58, 0.10) * exp(-cd * 4.5) * (0.85 + 0.45 * uKickPulse);
      crater += vec3(1.6, 0.38, 0.06) * ray * smoothstep(0.55, 0.12, cd) * 0.55;
      float magmaRing = exp(-abs(cd - 0.25 - 0.04 * uKickPulse) * 26.0);
      crater += vec3(2.3, 1.05, 0.22) * magmaRing * 0.85;
      col = mix(col, crater, max(after * 0.78, cmHole * 0.92));
    }
    // Razor-thin crystalline glass fracture seams & subtle faceted pane reflections across the ruined screen!
    col *= 1.0 - 0.68 * cmBev.y;
    col += vec3(0.75, 0.96, 1.12) * cmBev.x * 0.72 + vec3(1.35, 0.78, 0.40) * cmSpec * 0.42;
    col *= mask;
  }

  vec3 rd = normalize(vec3(qs, RX_F));

  // Layer 2a: Colossal Rex clamped to ledge looking up in terror — blasted spinning back on impact!
  float knock = smoothstep(2.65, 3.55, t);
  if (knock < 0.98) {
    dnPose.yaw = -0.38 * (1.0 - knock) + 1.15 * knock;
    dnPose.pitch = 0.28 * (1.0 - knock) - 0.65 * knock;
    dnPose.jaw = 0.76 + 0.20 * sin(bt * TAU);
    dnPose.glass = -10.0;
    float gz = mix(3.60, 6.2, knock);
    float gy = mix(ledgeY + 0.22, ledgeY + 0.72, knock);
    dnPose.pos = vec3((-0.14 - 0.25 * knock) * gz / RX_F, gy * gz / RX_F, gz);
    vec3 rimC = mix(vec3(1.8, 0.85, 0.25), vec3(2.6, 1.9, 1.1), approach);
    float gT;
    vec4 giant = dnRenderDepth(vec3(0.0), rd, px / RX_F, rimC, vec3(1.3, 0.26, 0.05), gT);
    col = mix(col, giant.rgb, giant.a * (1.0 - knock));

    clState.z = 2.15 + 1.4 * knock;
    clState.ledgeWorldY = ledgeY * 2.15 / RX_F - 0.28 * knock;
    clState.slam = 1.0 - knock;
    clState.shake = 0.030 * (approach + blast);
    float clT;
    vec4 claws = clRender(vec3(0.0), rd, px / RX_F, rimC, clT);
    col = mix(col, claws.rgb, claws.a * (1.0 - knock));
  }

  // Layer 2b (UNCLIPPED 4th-wall comet!): plunges diagonally FROM sky PAST the fake ledge!
  if (t < 3.05) {
    float p = pow(max(approach, 1e-6), 1.55);
    vec3 cmStart = vec3(1.78, 1.28, 5.2);
    vec3 cmEnd = vec3(0.0, (ledgeY - 0.06) * 1.72 / RX_F, 1.72);
    vec3 cmPos = mix(cmStart, cmEnd, p);
    float cmRad = mix(0.18, 0.43, p) * scaleP;

    vec2 headQ = cmPos.xy * RX_F / cmPos.z;
    vec2 tailDir = normalize(vec2(0.76, 0.56));
    vec2 rel = qs - headQ;
    float along = dot(rel, tailDir);
    float across = abs(dot(rel, vec2(-tailDir.y, tailDir.x)));
    float tailLen = mix(0.70, 1.60, p) * scaleP;
    if (along > -0.15 && along < tailLen) {
      float u = clamp(along / max(tailLen, 1e-3), 0.0, 1.0);
      float w = mix(0.06 + 0.12 * p, 0.26, u) * scaleP;
      float turb = fbm3(vec2(along * 12.0 - t * 9.0, across * 14.0));
      float streak = exp(-sq(across / max(w, 0.01))) * smoothstep(1.0, 0.0, u) * smoothstep(-0.12, 0.04, along);
      vec3 tc = mix(vec3(2.5, 1.9, 1.1), vec3(1.7, 0.26, 0.03), u);
      col += tc * streak * (0.62 + 0.72 * turb) * (1.0 - smoothstep(2.65, 3.05, t));
    }
    col += vec3(2.1, 1.25, 0.42) * exp(-length(rel) * mix(9.5, 4.2, p)) * 0.78 * (1.0 - smoothstep(2.65, 3.05, t));

    vec4 rock = cmRender(vec3(0.0), rd, cmPos, cmRad * (1.0 - smoothstep(2.65, 2.98, t)));
    col = mix(col, rock.rgb, rock.a);
  }

  // Layer 2c (UNCLIPPED 4th-wall impact shockwave, exploding 3D glass shards & fissures!).
  vec2 impC = vec2(0.0, ledgeY - 0.03);
  float impD = length(qs - impC);
  if (blast > 0.005) {
    float waveR = impactAge * 1.18 * scaleP;
    float ring = exp(-abs(impD - waveR) * 20.0) * blast;
    float core = exp(-impD * mix(5.0, 2.8, blast)) * blast;
    col += vec3(2.5, 1.9, 1.2) * core * 0.95 + vec3(2.4, 0.70, 0.12) * ring * 1.75;
  }
  // Massive storm of 3D tumbling glossy glass shards exploding straight toward the viewer!
  col += rxFlyingShards(qs, impC, impactAge, 1.25 * scaleP, 14.2, px, vec3(2.2, 1.05, 0.32));
  col += rxFlyingShards(qs, impC + vec2(0.18, 0.08), impactAge - 0.12, 0.95 * scaleP, 19.8, px, vec3(1.1, 1.65, 2.1));

  if (after > 0.01) {
    float beatRingR = fract(bt * 0.5) * 0.98 * scaleP;
    float beatRing = exp(-abs(impD - beatRingR) * 28.0) * (1.0 - fract(bt * 0.5)) * uKickPulse;
    col += vec3(1.8, 0.45, 0.08) * beatRing * after * 0.85;

    float spill = exp(-length((qs - impC) * vec2(1.3, 2.3)) * 5.0) * after;
    float fissure = smoothstep(0.55, 0.85, gnoise(vec2(qs.x * 16.0, qs.y * 12.0))) * smoothstep(ledgeY - 0.18, ledgeY, qs.y) * smoothstep(0.45, 0.0, abs(qs.x));
    col += vec3(1.6, 0.36, 0.06) * (spill * (0.55 + 0.45 * uKickPulse) + fissure * after * 0.75);

    // Glowing molten embers & shards plunging freely past the bottom edge into the abyss!
    float deb = uParams[2];
    if (deb > 0.02) {
      float rate = t * 0.85 + 0.25 * uFlow;
      for (int i = 0; i < 14; i++) {
        float fi = float(i);
        float ph = fract(rate + fi / 14.0);
        float id = floor(rate + fi / 14.0);
        float h = hash11(fi * 9.1 + id * 3.7);
        float hx = (h - 0.5) * 1.45;
        float hy = mix(ledgeY + 0.28, -0.58, ph * ph);
        float d = length((qs - vec2(hx, hy)) * vec2(1.0, 0.65));
        float spark = exp(-d * 60.0) * smoothstep(0.0, 0.1, ph);
        vec3 ec = mix(vec3(2.4, 1.35, 0.30), vec3(2.1, 0.38, 0.06), step(0.55, h));
        col += ec * spark * deb * after * 1.15;
      }
    }
  }

  outColor = vec4(col, 1.0);
}`;

export const REX_SET_SCENES: SceneSpec[] = [
  {
    id: 'rex-meadow',
    name: 'Act I: Virtual Meadow',
    tags: ['AMBIENT', 'GROOVE', 'BUILDUP'],
    styles: ['rex-extinction'],
    feedback: false,
    enabled: true,
    exposure: 1.05,
    params: [param('Ledge', 0.5), param('Dance', 0.7), param('Tension', 0.6)],
    images: [REX_IMAGE],
    source: REX_MEADOW,
  },
  {
    id: 'rex-breakout',
    name: 'Act II: 4th-Wall Breakout',
    tags: ['BUILDUP', 'DROP', 'PEAK'],
    styles: ['rex-extinction'],
    feedback: false,
    enabled: true,
    exposure: 1.05,
    params: [param('Ledge', 0.5), param('Vomit', 0.8), param('Ear Fire', 0.75)],
    images: [REX_IMAGE],
    source: REX_BREAKOUT,
  },
  {
    id: 'rex-apex',
    name: 'Act III: Apex Chomp',
    tags: ['DROP', 'PEAK', 'GROOVE'],
    styles: ['rex-extinction'],
    feedback: false,
    enabled: true,
    exposure: 1.1,
    params: [param('Ledge', 0.5), param('Chomp', 0.75), param('Strobe', 0.6)],
    images: [REX_IMAGE],
    source: REX_APEX,
  },
  {
    id: 'rex-comet',
    name: 'Act IV: Extinction Comet',
    tags: ['DROP', 'PEAK', 'COOLDOWN'],
    styles: ['rex-extinction'],
    feedback: false,
    enabled: true,
    exposure: 1.0,
    params: [param('Ledge', 0.5), param('Impact', 0.75), param('Debris', 0.65)],
    images: [REX_IMAGE],
    source: REX_COMET,
  },
];
