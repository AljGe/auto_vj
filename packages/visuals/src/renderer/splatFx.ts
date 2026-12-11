/**
 * Female Pentimento 3D atmospheric post-FX and volumetric laser shaders for
 * WebGL2 3D Gaussian Splat scenes. Matches inner.ts's noise, softGlow,
 * Ashen Grove wildfire/sanctuary/marsh palette, and backlit halation while
 * compositing true 3D-occluded geometry, multi-depth 3D particles, and
 * prepass-accelerated 3D volumetric lasers against MRT metric depth.
 */

export const SPLAT_FX_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = 0.5 * p + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const SHARED_3D_FX = `
const float PI = 3.14159265;
const float TAU = 6.28318530;

float sq(float x) { return x * x; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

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
vec3 hash31(float p) {
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
float fastAtan(float y, float x) {
  float ax = abs(x), ay = abs(y);
  float mn = min(ax, ay), mx = max(ax, ay);
  float a = mn / max(mx, 1e-6);
  float s = a * a;
  float r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
  if (ay > ax) r = 1.57079637 - r;
  if (x < 0.0) r = 3.14159274 - r;
  return y < 0.0 ? -r : r;
}
vec3 rich(vec3 c, float sat) {
  return mix(vec3(luma(c)), c, sat);
}
// Exact chromaticity-preserving highlight knee from inner.ts.
vec3 softGlow(vec3 c, float knee) {
  float l = max(luma(c), 1e-5);
  return c * (1.0 / (1.0 + l / max(knee, 1e-4)));
}
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5));
}
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float sampleDepthZ(sampler2D colorTex, sampler2D depthTex, vec2 uv) {
  vec2 cUv = clamp(uv, 0.001, 0.999);
  float cov = texture(colorTex, cUv).a;
  if (cov < 0.03) return 500.0;
  float invZ = texture(depthTex, cUv).r / max(cov, 1e-4);
  return clamp(1.0 / max(invZ, 1e-4), 0.06, 500.0);
}

vec3 projectWorld(vec3 wp, mat4 viewMat, mat4 projMat) {
  vec4 cp = viewMat * vec4(wp, 1.0);
  vec4 clip = projMat * cp;
  vec2 uv = (clip.xy / max(abs(clip.w), 1e-5)) * 0.5 + 0.5;
  return vec3(uv, -cp.z);
}

float laserGate(float barTime, float anticipation, float sinceDrop, float paramLaser, vec3 camSeed,
                out float block, out vec3 hb, out float scan, out float sweep, out float spread) {
  block = floor(barTime * 0.25);
  hb = hash31(block * 1.37 + floor(camSeed.x * 23.0) * 7.1);
  float localBar = barTime - block * 4.0;
  float env = smoothstep(0.0, 0.25, localBar) * smoothstep(4.0, 3.72, localBar);
  float show = step(1.0 - paramLaser * 0.85, hb.x);
  show = max(show, smoothstep(0.20, 0.55, anticipation) * step(0.05, paramLaser));
  show = max(show, smoothstep(2.8, 0.4, sinceDrop) * step(0.05, paramLaser));
  scan = step(0.56, hb.z);
  sweep = sin(barTime * 0.5 * PI + hb.y * TAU) * 0.55 + sin(barTime * 0.18 * PI + hb.z * TAU) * 0.30;
  spread = 0.28 + 0.24 * sin(barTime * 0.31 * PI + hb.x * TAU);
  return env * show * smoothstep(0.01, 0.14, paramLaser);
}

vec3 laserRigOrigin(vec3 hb, float focusDepth) {
  float side = hb.x < 0.5 ? -1.0 : 1.0;
  float x = side * focusDepth * (0.65 + 0.35 * hb.y);
  float y = focusDepth * (0.48 + 0.28 * hb.z);
  float z = -focusDepth * (0.20 + 0.35 * hb.y);
  return vec3(x, y, z);
}

vec3 laserBeamDir(int i, int count, vec3 hb, float sweep, float spread, float focusDepth, vec3 S) {
  float fi = (float(i) + 0.5) / float(count) - 0.5;
  float aimX = (fi * spread * 2.2 + sweep * 0.42) * focusDepth;
  float aimY = (-0.12 + 0.28 * sin(hb.y * TAU + fi * 4.2 + sweep * 1.4)) * focusDepth;
  float aimZ = -focusDepth * (1.05 + 0.45 * abs(fi));
  return normalize(vec3(aimX, aimY, aimZ) - S);
}

void laserScanPlane(int i, vec3 hb, float sweep, float barTime, float focusDepth, vec3 S,
                    out vec3 dA, out vec3 dB, out vec3 n, out vec3 uPerp, out float spanAngle) {
  float fi = float(i);
  float tilt = (hb.x - 0.5) * 0.45 + fi * 0.35;
  float pitch = -0.18 + 0.30 * sin(barTime * 0.32 * PI + fi * 2.1 + hb.y * TAU) + 0.10 * sweep;
  vec3 pA = vec3(-focusDepth * 1.15, (pitch - tilt * 0.45) * focusDepth, -focusDepth * 1.15);
  vec3 pB = vec3( focusDepth * 1.15, (pitch + tilt * 0.45) * focusDepth, -focusDepth * 1.15);
  dA = normalize(pA - S);
  dB = normalize(pB - S);
  n = normalize(cross(dA, dB));
  uPerp = normalize(cross(n, dA));
  spanAngle = acos(clamp(dot(dA, dB), -1.0, 1.0));
}
`;

export const SPLAT_LASER_PREPASS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSplatColor;
uniform sampler2D uSplatDepth;
uniform mat4 uView;
uniform mat4 uProj;
uniform float uFocusDepth;
uniform float uBarTime;
uniform float uAnticipation;
uniform float uSinceDrop;
uniform float uParamLaser;
uniform vec3 uCam;

${SHARED_3D_FX}

vec4 traceRay3D(vec3 S, vec3 dir, float maxDist) {
  const int STEPS = 32;
  float tPrev = 0.15;
  for (int k = 1; k <= STEPS; k++) {
    float f = float(k) / float(STEPS);
    float t = mix(0.15, maxDist, f * f);
    vec3 wp = S + dir * t;
    vec3 pr = projectWorld(wp, uView, uProj);
    if (pr.z < 0.08 || pr.x < 0.0 || pr.x > 1.0 || pr.y < 0.0 || pr.y > 1.0) {
      tPrev = t;
      continue;
    }
    float surfZ = sampleDepthZ(uSplatColor, uSplatDepth, pr.xy);
    float gap = pr.z - surfZ;
    float shell = max(0.35, surfZ * 0.22);
    if (gap >= 0.0 && gap < shell) {
      float tA = tPrev, tB = t;
      for (int j = 0; j < 5; j++) {
        float tm = 0.5 * (tA + tB);
        vec3 pm = projectWorld(S + dir * tm, uView, uProj);
        float zm = sampleDepthZ(uSplatColor, uSplatDepth, pm.xy);
        if (pm.z >= zm) tB = tm; else tA = tm;
      }
      float tHit = 0.5 * (tA + tB);
      return vec4(S + dir * tHit, tHit);
    }
    tPrev = t;
  }
  return vec4(S + dir * maxDist, -1.0);
}

void main() {
  float block, scan, sweep, spread;
  vec3 hb;
  float on = laserGate(uBarTime, uAnticipation, uSinceDrop, uParamLaser, uCam, block, hb, scan, sweep, spread);
  if (on <= 0.001) {
    outColor = vec4(0.0, 0.0, 0.0, -1.0);
    return;
  }
  vec3 S = laserRigOrigin(hb, uFocusDepth);
  float maxDist = max(uFocusDepth * 4.5, 24.0);
  ivec2 px = ivec2(gl_FragCoord.xy);

  if (scan < 0.5) {
    int count = 4 + int(floor(hb.y * 2.99));
    if (px.y != 0 || px.x >= count) {
      outColor = vec4(0.0, 0.0, 0.0, -1.0);
      return;
    }
    vec3 dir = laserBeamDir(px.x, count, hb, sweep, spread, uFocusDepth, S);
    outColor = traceRay3D(S, dir, maxDist);
  } else {
    int count = 1 + int(floor(hb.z * 1.99));
    if (px.y >= count) {
      outColor = vec4(maxDist, 0.0, 0.0, 0.0);
      return;
    }
    vec3 dA, dB, n, uPerp;
    float spanAngle;
    laserScanPlane(px.y, hb, sweep, uBarTime, uFocusDepth, S, dA, dB, n, uPerp, spanAngle);
    float ang = vUv.x * spanAngle;
    vec3 dir = normalize(dA * cos(ang) + uPerp * sin(ang));
    vec4 hit = traceRay3D(S, dir, maxDist);
    outColor = vec4(hit.w > 0.0 ? hit.w : maxDist, 0.0, 0.0, hit.w > 0.0 ? 1.0 : 0.0);
  }
}
`;

export const SPLAT_FX_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSplatColor;
uniform sampler2D uSplatDepth;
uniform sampler2D uNoise;
uniform sampler2D uPrepass;
uniform sampler2D uActorTex;

uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform vec2 uTanFov;
uniform vec2 uViewport;
uniform vec2 uActorRes;

uniform float uFocusDepth;
uniform vec3 uLightDir;
uniform vec3 uTint;
uniform vec3 uLaserCol;
uniform int uActorKind;

uniform float uSceneTime;
uniform float uFlow;
uniform float uBeatTime;
uniform float uBarTime;
uniform float uBeat;
uniform float uKick;
uniform float uKickPulse;
uniform float uMid;
uniform float uAir;
uniform float uEnergy;
uniform float uTension;
uniform float uAnticipation;
uniform float uSinceDrop;
uniform vec3 uCam;
uniform vec3 uPalette[4];
uniform float uParams[4];

${SHARED_3D_FX}

// Exact inner.ts tileable noise samplers (each uNoise channel is already a smooth octave).
float texFbm(vec2 p) {
  vec4 n = texture(uNoise, p * 0.085);
  return n.r * 0.56 + n.g * 0.29 + n.b * 0.15;
}

float texCloud(vec2 p, vec2 drift) {
  vec4 a = texture(uNoise, p * 0.072 + drift);
  vec4 b = texture(uNoise, p * 0.165 - drift * 0.62 + (a.ra - 0.5) * 0.22);
  return a.r * 0.40 + a.g * 0.24 + b.r * 0.20 + b.b * 0.16;
}

// Single sparse cell layer with sub-pixel pinpoint core (no grid lattice, no coarse polka dots).
float microSpecks(vec2 g, float density, float sharp, float seed) {
  vec2 id = floor(g);
  vec3 h = vec3(hash22(id + seed * 31.7), hash21(id * 1.37 + seed * 11.3));
  vec2 d = fract(g) - 0.18 - 0.64 * h.xy;
  float r2 = dot(d, d);
  float keep = step(1.0 - density, h.z);
  float twinkle = 0.55 + 0.45 * sin(uSceneTime * (1.4 + 2.2 * h.x) + h.y * TAU);
  return exp(-r2 * sharp * (0.65 + 0.9 * h.z)) * keep * twinkle;
}

// True 3D multi-depth volumetric particle field: 5 spaced world planes individually
// occluded by metric splat depth, with perspective-correct fine speck sizing and
// near-lens depth-of-field softness.
float particleField3D(vec3 rayDir, float tSurf, float baseZ, float spanZ, vec2 focusXY,
                      float focusTight, float riseRate, float density, float seedOffset) {
  if (rayDir.z > -0.05) return 0.0;
  float total = 0.0;
  for (int k = 0; k < 5; k++) {
    float fk = float(k) / 4.0;
    // Exponential depth spacing from foreground twigs through midground to far mist.
    float planeZ = -(baseZ * mix(0.45, 1.95, fk * fk * 0.7 + fk * 0.3) + spanZ * fk);
    float tPl = (planeZ - uCamPos.z) / rayDir.z;
    if (tPl < 0.35 || tPl > tSurf + 0.6) continue;
    float margin = max(0.18, tPl * 0.055);
    float occl = smoothstep(tPl - margin, tPl + margin, tSurf);
    if (occl <= 0.001) continue;

    vec3 hit = uCamPos + rayDir * tPl;
    // Normalize into reference picture-height space at that 3D depth so specks keep fine
    // angular size across depths (far specks stay razor-tiny, closest plane gets subtle bokeh).
    float scale = 1.0 / max(-planeZ * 0.702, 0.35);
    vec2 q = hit.xy * scale;
    float driftX = (0.045 + 0.03 * fk) * sin(q.y * 4.5 + uSceneTime * (0.28 + 0.12 * fk) + float(k) * 2.1);
    float driftY = -(uSceneTime * riseRate + uFlow * riseRate * 1.15) * (0.75 + 0.45 * (1.0 - fk));
    vec2 cell = (q + vec2(driftX, driftY)) * mix(16.0, 28.0, fk) + vec2(float(k) * 19.3, float(k) * 7.7);

    // Closest layer: faint soft-focus bokeh; deeper layers: ultra-fine crisp pinpoints.
    float sharp = mix(115.0, 920.0, smoothstep(0.0, 0.45, fk));
    float layerGain = mix(0.22, 0.85, smoothstep(0.0, 0.35, fk)) * (1.0 - 0.35 * fk);
    float cluster = mix(1.0, 0.18 + 0.82 * exp(-length(q - focusXY) * focusTight), step(0.01, focusTight));
    float spk = microSpecks(cell, density * mix(0.45, 1.0, fk), sharp, seedOffset + float(k) * 3.17);
    total += spk * layerGain * cluster * occl;
  }
  return total;
}

vec4 sampleStag(vec2 q, float phase, vec3 holy, vec3 cool, float glowAmt) {
  const vec2 SG_CELL = vec2(256.0, 192.0);
  const float SG_COLS = 4.0;
  const float SG_FRAMES = 16.0;
  const float SG_EDGE = 0.3;
  const float SG_REACH = 0.12;
  const float SG_TALL = 0.8;
  const float SG_FEET = 0.04;
  vec2 c = (q * SG_TALL + vec2(0.0, SG_FEET)) * SG_CELL.y + vec2(SG_CELL.x * 0.5, 0.0);
  if (uActorRes.x < 1.0 || any(lessThan(c, vec2(0.0))) || any(greaterThan(c, SG_CELL))) return vec4(0.0);
  float f = fract(phase) * SG_FRAMES;
  float f0 = floor(f);
  vec2 t0 = vec2(mod(f0, SG_COLS), floor(f0 / SG_COLS));
  vec2 t1 = vec2(mod(f0 + 1.0, SG_COLS), floor(mod(f0 + 1.0, SG_FRAMES) / SG_COLS));
  vec2 cc = clamp(c, vec2(0.5), SG_CELL - 0.5);
  vec3 s = mix(
    texture(uActorTex, (t0 * SG_CELL + cc) / uActorRes).rgb,
    texture(uActorTex, (t1 * SG_CELL + cc) / uActorRes).rgb,
    f - f0
  );
  vec2 nxy = s.rg * 2.0 - 1.0;
  vec3 n = vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.0)));
  float cover = smoothstep(SG_EDGE - 0.015, SG_EDGE + 0.015, s.b);
  float nearSide = clamp((s.b - SG_EDGE) / (1.0 - SG_EDGE), 0.0, 1.0);
  float dist = max(1.0 - s.b / SG_EDGE, 0.0) * SG_REACH / SG_TALL;
  float halo = smoothstep(0.0, 1.0, s.b / SG_EDGE);
  float top = max(0.5 + 0.6 * dot(n, normalize(vec3(-0.2, 0.9, 0.3))), 0.0);
  float b = top * mix(0.45, 1.0, nearSide) * mix(0.55, 1.0, smoothstep(0.05, 0.4, q.y));
  vec3 body = mix(cool, holy, smoothstep(0.0, 1.0, b)) * (0.22 + 0.85 * b * b)
            + holy * 0.95 * sq(1.0 - n.z) * (0.5 + 0.5 * nearSide);
  vec3 aura = holy * (0.35 * exp(-dist * 180.0) + 0.32 * exp(-dist * 26.0)) * halo * (1.0 - cover);
  return vec4((body * cover + aura) * glowAmt, cover);
}

// Exact pine-ridge horizon curve measured from ashen-grove-depth.png (unit-height wp coords).
float agRidgeY(float x) {
  return mix(0.012, 0.038 - x * 0.165, smoothstep(0.18, -0.05, x)) + 0.025 * smoothstep(0.72, 0.92, x);
}

// Distance from 3D point p to 3D line segment a -> b.
float distPointSeg3(vec3 p, vec3 a, vec3 b) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

// Fast single-tap coarse 3D fog bank for upstream Beer-Lambert shadow striations.
float rexFogBank(vec3 X) {
  float tf = uSceneTime * 0.22 + uFlow * 0.35;
  vec2 p1 = X.xy * 2.1 + vec2(X.z * 0.72, -X.z * 0.48) + vec2(tf * 0.55, -tf * 0.24);
  return smoothstep(0.28, 0.80, texFbm(p1));
}

// 3D world-space swirling nocturnal forest fog density for volumetric laser tomography.
// Returns vec2(billowingSmokeDensity, fineTurbulentWisp) in [0, 1] using domain-warped
// multi-scale uNoise so smoke curls visibly roll, fold and slice through BOTH laser planes.
vec2 rexFogVolume(vec3 X) {
  float tf = uSceneTime * 0.22 + uFlow * 0.35;
  // Slow rolling jungle mist banks drifting diagonally across the clearing.
  vec2 drift1 = vec2(tf * 0.55, -tf * 0.24);
  vec2 p1 = X.xy * 2.1 + vec2(X.z * 0.72, -X.z * 0.48) + drift1;
  float bank = texFbm(p1);
  // Domain-warped curling smoke tendrils (buoyant rise + gentle swirl).
  vec2 warp = vec2(
    texFbm(p1 * 1.4 + vec2(3.7, 1.9)) - 0.5,
    texFbm(p1 * 1.4 + vec2(-2.4, 5.1)) - 0.5
  );
  vec2 drift2 = vec2(tf * 0.92, -tf * 0.58);
  vec2 p2 = X.xy * 4.5 + vec2(X.z * 1.15, X.z * 0.75) + warp * 2.2 + drift2;
  float plume = texFbm(p2);
  // High-contrast ridged smoke filaments that ignite sharply when sliced by the laser plane.
  vec2 p3 = X.xy * 9.2 + vec2(-X.z * 1.7, X.z * 1.3) + warp * 1.4 + vec2(tf * 1.35, -tf * 0.85);
  float fine = texture(uNoise, p3 * 0.085).g;
  // High-contrast sculpted smoke plumes + razor-sharp backlit wisps so drifting fog carves
  // dramatic bright emerald ribbons & dark clear-air gaps right across both laser planes!
  float curl = smoothstep(0.32, 0.80, bank * 0.40 + plume * 0.60);
  float ridge = pow(max(1.0 - abs(fine * 2.0 - 1.0), 0.0), 3.0) * smoothstep(0.24, 0.72, plume);
  return vec2(curl, ridge);
}

// Evaluate one crisp analytical 3D volumetric laser sheet spanning triangle (S, A, B) with
// real laser-fog volumetric interaction: 3D domain-warped smoke slicing, upstream fog
// Beer-Lambert shadow striations, Tyndall airborne mist-droplet glints, and fog-coupled
// multiple-scattering halo around dense smoke banks.
vec2 rexCrossSheet(vec3 S, vec3 A, vec3 B, vec3 rayDir, float tSurf, float fogParam) {
  vec3 dA = normalize(A - S);
  vec3 dB = normalize(B - S);
  vec3 n = normalize(cross(dA, dB));
  vec3 uPerp = normalize(cross(n, dA));
  float span = max(acos(clamp(dot(dA, dB), -1.0, 1.0)), 1e-4);

  float denom = dot(rayDir, n);
  if (abs(denom) <= 1e-4) return vec2(0.0);
  float tPl = dot(S - uCamPos, n) / denom;
  if (tPl <= 0.15 || tPl >= tSurf + 0.06) return vec2(0.0);

  vec3 X = uCamPos + rayDir * tPl;
  vec3 vX = X - S;
  float distX = length(vX);
  vec3 dirX = vX / max(distX, 1e-5);
  float uX = fastAtan(dot(dirX, uPerp), dot(dirX, dA)) / span;
  if (uX < -0.22 || uX > 1.22) return vec2(0.0);

  vec3 armPt = mix(A, B, clamp(uX, 0.0, 1.0));
  float armDist = length(armPt - S);
  float beforeArm = smoothstep(armDist + 0.05, armDist - 0.02, distX) * smoothstep(0.08, 0.35, distX);
  float inFront = smoothstep(tSurf + 0.05, tSurf - 0.03, tPl);
  float baseMask = beforeArm * inFront;
  if (baseMask <= 0.001) return vec2(0.0);

  // Sample 3D swirling fog right where this ray pierces the laser cross plane.
  vec2 fog = rexFogVolume(X);
  float fogAmt = mix(0.55, 1.75, fogParam);

  // Upstream fog extinction along the laser ray from S -> X (fast single-tap bank samples).
  vec3 Xup1 = S + dirX * (distX * 0.42);
  vec3 Xup2 = S + dirX * (distX * 0.72);
  float upFog = 0.55 * rexFogBank(Xup1) + 0.45 * rexFogBank(Xup2);
  float striation = exp(-upFog * mix(0.55, 1.35, fogParam))
                  * (0.58 + 0.68 * smoothstep(0.22, 0.82, texFbm(vec2(uX * 9.0 + uSceneTime * 0.09, uSceneTime * 0.16))));

  float graze = 0.24 / (abs(denom) + 0.28);
  float phase = clamp(hgPhase(dot(dirX, -rayDir), 0.68) * 1.65 + 0.45, 0.45, 2.2);
  float divFall = 1.0 / (1.0 + 0.19 * distX);
  float wave = 0.88 + 0.12 * sin(distX * 2.8 - uBeatTime * PI * 2.0);

  // 1. Razor-edged crisp laser sheet: clear glassy emerald cross in thin air, blazing into
  //    vivid sculpted emerald volumetric slices wherever dense fog curls cross the plane!
  float fanEdge = smoothstep(-0.004, 0.014, uX) * smoothstep(1.004, 0.986, uX);
  float sheet = 0.0;
  if (fanEdge > 0.001) {
    // High-contrast smoke tomography: crisp laser baseline + dramatic bright illuminated smoke curls.
    float smokeSlice = 2.95 * pow(fog.x, 1.35) * fogAmt + 2.10 * fog.y * fogAmt;
    float scatter = (0.28 + smokeSlice) * striation;
    // Pinpoint Tyndall airborne mist droplets igniting briefly as they drift through the laser plane!
    vec2 spUv = vec2(uX * 14.0, distX * 6.5) + vec2(uSceneTime * 0.18 + uFlow * 0.25, -uSceneTime * 0.34);
    float droplets = microSpecks(spUv, 0.28 * fogAmt, 310.0, 17.3) * (0.40 + 1.35 * fog.x);
    sheet = graze * (scatter + droplets * 1.60) * wave * phase * divFall * fanEdge * baseMask * 0.64;
  }

  // 2. Fog-coupled multiple-scattering glow: dense fog banks intersecting the cross bloom
  //    softly outward into adjacent mist (clear air stays razor-sharp!).
  float outsideU = max(max(-uX, uX - 1.0), 0.0);
  float scatterBloom = exp(-outsideU * 14.0) * pow(fog.x, 1.55) * fogAmt * striation
                     * graze * phase * divFall * baseMask * 0.28;

  return vec2(sheet, scatterBloom);
}

// Unified 3D volumetric cross-shaped laser beam projecting from canopy emitter S onto
// the exact 3D skull X (SW-NE and NW-SE). Two pure intersecting razor-edged laser planes
// soft-unioned into ONE seamless 3D cross-shaped volume with physical fog tomography,
// radial shadow striations, Tyndall mist glints, fog-coupled multiple scattering, and
// illuminated ground-mist curling off the T-rex's skull.
void rexVolumetricCross(
  vec3 S, vec3 C, vec3 SW, vec3 NE, vec3 NW, vec3 SE,
  vec3 rayDir, float tSurf, vec3 P, vec3 surfN, vec3 albedo,
  float fogParam, float pulse, vec3 laserCol,
  out vec3 air, out vec3 lit
) {
  vec2 s1 = rexCrossSheet(S, SW, NE, rayDir, tSurf, fogParam);
  vec2 s2 = rexCrossSheet(S, NW, SE, rayDir, tSurf, fogParam);

  // Soft-union keeps both perpendicular cross wings unified as one 3D cross prism without
  // doubling/clipping along the central axis, while keeping rich electric laser emerald!
  float coreVol = (max(s1.x, s2.x) + 0.45 * min(s1.x, s2.x)) * pulse;
  float fogHalo = (max(s1.y, s2.y) + 0.35 * min(s1.y, s2.y)) * pulse;
  vec3 coreCol = mix(laserCol, vec3(0.72, 1.0, 0.80), clamp(coreVol * 0.22 + min(s1.x, s2.x) * 0.32, 0.0, 0.42));
  vec3 haloCol = mix(laserCol, vec3(0.18, 0.92, 0.42), 0.30);
  air = coreCol * coreVol + haloCol * fogHalo;

  // Seamless unified 3D surface retrace of the glowing green X onto the T-rex's skull +
  // swirling humid ground-fog lit emerald right around the impact point.
  lit = vec3(0.0);
  float ds = min(distPointSeg3(P, SW, NE), distPointSeg3(P, NW, SE));
  if (ds < 0.42) {
    float win = smoothstep(0.42, 0.04, ds);
    float core = exp(-sq(ds / 0.013));
    float glow = exp(-ds / 0.048) * smoothstep(0.28, 0.04, ds);
    vec3 toEmit = normalize(S - P);
    float ndl = clamp(dot(surfN, toEmit) * 0.65 + 0.40, 0.18, 1.0);
    // Swirling mist hovering over the wet skull scales catches extra emerald scatter from the X!
    float gFog = rexFogVolume(P + vec3(0.0, 0.06, 0.0)).x * mix(0.45, 1.45, fogParam);
    float mistPool = exp(-ds / 0.14) * win * gFog * 0.34;
    lit = (mix(laserCol, vec3(0.92, 1.0, 0.94), 0.45) * core * 1.35
        + laserCol * (glow * (0.30 + 1.75 * albedo) * ndl + mistPool)) * pulse;
  }
}

// Unified 3D volumetric emerald triangle-prism laser projecting from stormy sky emitter S
// onto the 3 exact 3D forehead triangle vertices (V0, V1, V2) of Beached Megalodon 3D.
// Reuses rexCrossSheet's 3D swirling fog tomography, Beer-Lambert shadow striations,
// Tyndall sea-spray droplets, and fog-coupled multiple scattering across all 3 prism faces.
void megalodonVolumetricTriangle(
  vec3 S, vec3 V0, vec3 V1, vec3 V2,
  vec3 rayDir, float tSurf, vec3 P, vec3 surfN, vec3 albedo,
  float fogParam, float pulse, vec3 laserCol,
  out vec3 air, out vec3 lit
) {
  vec2 s0 = rexCrossSheet(S, V0, V1, rayDir, tSurf, fogParam);
  vec2 s1 = rexCrossSheet(S, V1, V2, rayDir, tSurf, fogParam);
  vec2 s2 = rexCrossSheet(S, V2, V0, rayDir, tSurf, fogParam);

  float mCore = max(s0.x, max(s1.x, s2.x));
  float sumCore = s0.x + s1.x + s2.x - mCore;
  float coreVol = (mCore + 0.42 * sumCore) * pulse * 1.45;
  float mHalo = max(s0.y, max(s1.y, s2.y));
  float sumHalo = s0.y + s1.y + s2.y - mHalo;
  float fogHalo = (mHalo + 0.34 * sumHalo) * pulse * 1.25;

  vec3 coreCol = mix(laserCol, vec3(0.70, 1.0, 0.80), clamp(coreVol * 0.20 + sumCore * 0.24, 0.0, 0.40));
  vec3 haloCol = mix(laserCol, vec3(0.18, 0.94, 0.46), 0.32);
  air = coreCol * coreVol + haloCol * fogHalo;

  // Seamless unified 3D surface retrace of the crisp glowing green triangle on the shark's brow.
  lit = vec3(0.0);
  float ds = min(distPointSeg3(P, V0, V1), min(distPointSeg3(P, V1, V2), distPointSeg3(P, V2, V0)));
  if (ds < 0.44) {
    float win = smoothstep(0.44, 0.04, ds);
    float core = exp(-sq(ds / 0.0075));
    float glow = exp(-ds / 0.036) * smoothstep(0.26, 0.03, ds);
    vec3 toEmit = normalize(S - P);
    float ndl = clamp(dot(surfN, toEmit) * 0.65 + 0.40, 0.18, 1.0);
    float gFog = rexFogBank(P + vec3(0.0, 0.08, 0.0)) * mix(0.45, 1.45, fogParam);
    float mistPool = exp(-ds / 0.15) * win * gFog * 0.28;
    lit = (mix(laserCol, vec3(0.92, 1.0, 0.94), 0.40) * core * 1.20
        + laserCol * (glow * (0.22 + 1.45 * albedo) * ndl + mistPool)) * pulse;
  }
}

void main() {
  vec2 uv = vUv;
  vec2 ndc = uv * 2.0 - 1.0;
  float aspect = uViewport.x / max(uViewport.y, 1.0);

  vec3 rayDir = normalize(uCamFwd + ndc.x * uTanFov.x * uCamRight + ndc.y * uTanFov.y * uCamUp);

  vec4 rawColTex = texture(uSplatColor, uv);
  float rawDepthR = texture(uSplatDepth, uv).r;
  float cov = rawColTex.a;
  float invZ = cov > 0.03 ? rawDepthR / max(cov, 1e-4) : 0.002;
  float surfZ = clamp(1.0 / max(invZ, 1e-4), 0.06, 500.0);
  float cosRay = max(dot(rayDir, uCamFwd), 0.15);
  float tSurf = surfZ / cosRay;
  vec3 P = uCamPos + rayDir * tSurf;
  float near = clamp(uFocusDepth / (surfZ + uFocusDepth), 0.0, 1.0);

  vec3 bgNight = mix(vec3(0.012, 0.016, 0.026), rich(uPalette[0], 0.45) * 0.05, 0.4);
  vec3 albedo = cov > 0.02 ? rawColTex.rgb / max(cov, 0.02) : bgNight;
  vec3 col = mix(bgNight, albedo, clamp(cov, 0.0, 1.0));

  // Bilateral 4-tap 3D surface normal + silhouette cliff detector (skipped on distant sky pixels!).
  float zR = surfZ, zL = surfZ, zU = surfZ, zD = surfZ;
  vec3 dPx = uCamRight * 0.01;
  vec3 dPy = uCamUp * 0.01;
  vec3 surfN = -rayDir;
  if (cov > 0.20 && surfZ < 45.0) {
    vec2 pxStep = 1.4 / max(uViewport, vec2(1.0));
    zR = sampleDepthZ(uSplatColor, uSplatDepth, uv + vec2(pxStep.x, 0.0));
    zL = sampleDepthZ(uSplatColor, uSplatDepth, uv - vec2(pxStep.x, 0.0));
    zU = sampleDepthZ(uSplatColor, uSplatDepth, uv + vec2(0.0, pxStep.y));
    zD = sampleDepthZ(uSplatColor, uSplatDepth, uv - vec2(0.0, pxStep.y));

    vec3 dirR = normalize(uCamFwd + (ndc.x + 2.0 * pxStep.x) * uTanFov.x * uCamRight + ndc.y * uTanFov.y * uCamUp);
    vec3 dirL = normalize(uCamFwd + (ndc.x - 2.0 * pxStep.x) * uTanFov.x * uCamRight + ndc.y * uTanFov.y * uCamUp);
    vec3 dirU = normalize(uCamFwd + ndc.x * uTanFov.x * uCamRight + (ndc.y + 2.0 * pxStep.y) * uTanFov.y * uCamUp);
    vec3 dirD = normalize(uCamFwd + ndc.x * uTanFov.x * uCamRight + (ndc.y - 2.0 * pxStep.y) * uTanFov.y * uCamUp);

    dPx = abs(zR - surfZ) < abs(surfZ - zL)
      ? (uCamPos + dirR * (zR / max(dot(dirR, uCamFwd), 0.15)) - P)
      : (P - (uCamPos + dirL * (zL / max(dot(dirL, uCamFwd), 0.15))));
    dPy = abs(zU - surfZ) < abs(surfZ - zD)
      ? (uCamPos + dirU * (zU / max(dot(dirU, uCamFwd), 0.15)) - P)
      : (P - (uCamPos + dirD * (zD / max(dot(dirD, uCamFwd), 0.15))));
    vec3 nRaw = cross(dPx, dPy);
    float nLen = length(nRaw);
    if (nLen > 1e-6) {
      surfN = nRaw / nLen;
      if (dot(surfN, -rayDir) < 0.0) surfN = -surfN;
    }
  }

  float t = uSceneTime * 0.05 + 0.08 * uFlow;
  float lightAmt = mix(0.40, 1.35, uParams[2]);
  float fogParam = uParams[1];
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.22);
  vec3 lightTint = mix(uTint, holy, 0.20);
  float swell = lightAmt * (0.76 + 0.20 * sin(uSceneTime * 0.37) + 0.24 * uKick
              + 0.72 * uAnticipation + 0.42 * exp(-uSinceDrop * 0.7));

  vec3 Ldir = normalize(uLightDir);
  vec3 Lproj = projectWorld(uCamPos + Ldir * max(uFocusDepth * 6.0, 30.0), uView, uProj);
  vec2 Ls = Lproj.xy;
  float lightFall = exp(-length((uv - Ls) * vec2(aspect, 1.0)) * 2.2);

  // Unit-height world-locked picture coordinates (exact 1:1 scale with inner.ts layerP!).
  // 2 * tan(38.73 deg / 2) = 0.7024 -> maps rayDir into [-0.89..0.89] x [-0.5..0.5].
  vec2 wp = (rayDir.xy / max(-rayDir.z, 0.25)) / 0.7024;

  // =========================================================================
  // SCENE-SPECIFIC FEMALE PENTIMENTO 3D WORLD ACTORS
  // =========================================================================
  float skyFactor = smoothstep(uFocusDepth * 3.2, uFocusDepth * 7.5, surfZ);

  if (uActorKind == 2) {
    // -----------------------------------------------------------------------
    // ASHEN GROVE 3D — Female Pentimento Gallery Composition:
    //   - Preserves the deep velvety Nordic teal-indigo twilight sky & glassy
    //     dark marsh water of ashen-grove.jpg as the soulful base.
    //   - Follows the exact measured pine-ridge silhouette agRidgeY(wp.x) so
    //     burnt-amber wildfire glow & translucent smoke hug the real hillside
    //     behind the pines while every dead birch trunk (2.5-17m) cuts cleanly
    //     in true 3D parallax!
    //   - Gossamer Agnes-Pelton sanctuary aperture + sleek vertical white shaft
    //     standing physically at z = -15.5m between near & far trunks, casting
    //     directional rim illumination onto the nearby 3D birch trunks!
    //   - Mirror-like Fresnel marsh water reflections + sparse falling meteorites
    //     + 5-layer ultra-fine 3D drifting embers.
    // -----------------------------------------------------------------------
    const vec2 AG_PC = vec2(0.048, 0.295);
    const float AG_WATER = -0.088;
    float ridgeY = agRidgeY(wp.x);

    // Exact 3D sky mask: dead birch trunks (<18m) occluded in 3D, pine hillside protected by ridgeY + luminance.
    float ridgeSkyLum = smoothstep(0.030, 0.070, luma(albedo));
    float skyZMask = smoothstep(18.0, 30.0, surfZ) * smoothstep(ridgeY - 0.018, ridgeY + 0.018, wp.y) * ridgeSkyLum;
    skyFactor = max(skyZMask, 1.0 - cov);

    vec3 fireDeep = mix(vec3(0.98, 0.22, 0.03), rich(uPalette[2], 0.80), 0.18);
    vec3 fireHot  = vec3(1.0, 0.56, 0.14);
    vec3 ember    = vec3(1.0, 0.66, 0.26);
    float heat = lightAmt * (0.72 + 0.26 * uEnergy + 0.22 * uKickPulse);
    float hope = lightAmt * (0.70 + 0.28 * uTension + 0.40 * uAnticipation + 0.26 * exp(-uSinceDrop * 0.7));

    if (skyZMask > 0.002) {
      float above = max(wp.y - ridgeY, 0.0);
      // Deep velvety Nordic indigo-teal zenith, warming cleanly to molten ember along the pine ridge
      // (warm-tint the cool sky near the horizon first so orange + teal never cancel into muddy grey!).
      float fireZone = exp(-above * 4.6);
      float ridgeRim = exp(-above * 14.5);
      float fireBreathe = 0.72 + 0.45 * texFbm(vec2(wp.x * 3.4 + t * 0.14, t * 0.16));
      float sideBias = 0.52 + 0.48 * smoothstep(0.05, 0.34, abs(wp.x - AG_PC.x));
      vec3 sky = col * mix(vec3(0.84, 1.00, 1.18), vec3(0.70, 0.88, 1.12), smoothstep(0.18, 0.45, above));
      sky = mix(sky, sky * vec3(1.22, 0.68, 0.38), clamp(fireZone * 0.78 * sideBias, 0.0, 0.82));
      sky += (fireDeep * 0.44 * fireZone + fireHot * 0.34 * ridgeRim) * fireBreathe * sideBias * heat;

      // Sculpted dark obsidian-charcoal smoke plumes underlit by molten embers (parting around the sanctuary).
      vec2 sqp = vec2(wp.x * 1.85 + 0.12 * t, wp.y * 1.55 - t * 0.70);
      sqp.x += 0.18 * sin(wp.y * 2.3 + t);
      vec2 sDrift = vec2(0.0, -t * 0.048);
      float sm = texCloud(sqp, sDrift);
      float sm2 = texCloud(sqp + vec2(0.0, -0.09), sDrift);
      float under = clamp((sm2 - sm) * 5.6 + 0.34, 0.0, 1.0);
      float partHole = smoothstep(0.05, 0.30, abs(wp.x - AG_PC.x));
      float plume = smoothstep(0.35, 0.76, sm) * smoothstep(0.0, 0.09, above)
                  * mix(0.32, 0.72, fogParam) * (0.20 + 0.80 * partHole);
      vec3 darkSmoke = vec3(0.018, 0.024, 0.038) * (0.55 + 0.65 * under);
      vec3 litSmoke = (fireDeep * 0.30 + ember * 0.42 * under) * heat * exp(-above * 2.8);
      vec3 smokeCol = darkSmoke + litSmoke;
      sky = mix(sky, smokeCol, plume);

      // Gossamer Agnes-Pelton sanctuary aperture: elongated vertical parting of twilight clouds (no round lamp!).
      vec2 pd = wp - AG_PC;
      float sr = length(pd * vec2(1.45, 1.25));
      float pa = fastAtan(pd.y, pd.x);
      float rays = pow(max(texFbm(vec2(pa * 3.8, t * 1.1)), 1e-6), 2.8);
      float slitVeil = exp(-sq(pd.x * 16.0)) * exp(-abs(pd.y) * 5.5) * 0.32;
      vec3 portalGlow = holy * (0.68 * exp(-sr * 15.0) + slitVeil + 0.14 * rays * exp(-sr * 5.2))
                      * hope * (0.90 + 0.18 * uBeat);
      sky += softGlow(portalGlow, 1.35);

      // Sparse, jewel-sharp bar-locked falling meteorites streaking behind the dead birch trunks.
      vec2 mDir = normalize(vec2(-0.52, -1.0));
      for (int i = 0; i < 4; i++) {
        float b = floor(uBeatTime * 0.5) * 2.0 - float(i) * 2.0;
        float age = uBeatTime - b;
        float big = step(mod(b, 4.0), 0.5);
        vec2 hh = hash22(vec2(b, 13.0 + floor(uCam.z * 7.0)));
        if (hh.y > 0.58 + 0.32 * big) continue;
        vec2 head = vec2(-0.55 + 1.4 * hh.x, 0.56) + mDir * age * mix(0.28, 0.44, hh.y);
        if (head.y < ridgeY - 0.08) continue;
        vec2 rel = wp - head;
        float along = dot(rel, -mDir);
        float across = dot(rel, vec2(-mDir.y, mDir.x));
        float tail = smoothstep(0.13 + 0.16 * big, 0.0, along) * step(0.0, along)
                   * exp(-across * across * (big > 0.5 ? 16000.0 : 48000.0));
        float core = exp(-dot(rel, rel) * (big > 0.5 ? 4500.0 : 14000.0));
        sky += mix(ember, holy, 0.62) * (tail * (0.60 + 0.65 * big) + core * (1.5 + 1.7 * big))
             * smoothstep(2.8, 1.5, age) * lightAmt;
      }
      col = mix(col, sky, skyZMask);
    }

    // Sleek, sacred white sanctuary column standing physically BETWEEN the near & far birch trunks!
    float shaftZ = -15.5;
    vec3 shaftCenter = vec3(AG_PC.x * abs(shaftZ) * 0.7024, 0.2, shaftZ);
    if (rayDir.z < -0.05) {
      float tShaft = (shaftZ - uCamPos.z) / rayDir.z;
      if (tShaft > 0.5) {
        vec3 pShaft = uCamPos + rayDir * tShaft;
        float trunkOccl = smoothstep(tShaft - 1.4, tShaft + 0.7, tSurf);
        if (trunkOccl > 0.001) {
          vec2 pb = pShaft.xy / (abs(shaftZ) * 0.7024);
          float coreW = 0.017 + max(AG_PC.y - pb.y, 0.0) * 0.054;
          float bx = (pb.x - AG_PC.x) / coreW;
          float yBound = smoothstep(AG_WATER - 0.025, AG_WATER + 0.060, pb.y)
                       * smoothstep(AG_PC.y + 0.04, AG_PC.y - 0.03, pb.y);
          float coreBeam = exp(-bx * bx * 3.8);
          float sheath = 0.22 * exp(-bx * bx * 0.62);
          float streak = 0.62 + 0.52 * texFbm(vec2(bx * 6.5, pb.y * 2.8 + uBeatTime * 0.22 + 0.3 * uFlow));
          vec3 beam = holy * (coreBeam * streak + sheath) * yBound * (0.48 + 0.20 * uBeat + 0.22 * uKickPulse) * hope;
          float hitPool = exp(-sq((pb.x - AG_PC.x) * 6.8)) * exp(-sq((pb.y - AG_WATER) * 30.0));
          beam += holy * hitPool * 0.48 * hope;
          col += softGlow(beam, 1.38) * trunkOccl;
        }
      }
    }

    // Dual 3D museum lighting on the pale silver birch trunks:
    //  (1) gentle silver bark lift so trunks read as ghostly pale birch (not crushed charcoal)
    //  (2) cool ivory bounce from the central sanctuary shaft + warm burnt-amber rim from the wildfire!
    if (cov > 0.25 && surfZ > 3.2 && surfZ < 24.0 && wp.y > AG_WATER - 0.05) {
      float barkLift = smoothstep(0.055, 0.20, luma(albedo));
      col += albedo * vec3(0.28, 0.32, 0.38) * barkLift;
      vec3 toShaft = shaftCenter - P;
      float dShaft = length(toShaft.xz);
      vec3 sDir = toShaft / max(length(toShaft), 1e-4);
      float nds = clamp(dot(surfN, sDir) * 0.65 + 0.35, 0.0, 1.0);
      float prox = exp(-dShaft * 0.13);
      col += holy * (0.08 + 0.72 * albedo) * nds * prox * 0.26 * hope * (0.85 + 0.20 * uBeat);
      float maxNb = max(max(zR, zL), max(zU, zD));
      float trunkRim = clamp((maxNb / max(surfZ, 0.1) - 1.45) * 0.95, 0.0, 1.0);
      float fireRimMask = smoothstep(0.32, -0.02, wp.y) * smoothstep(0.04, 0.30, abs(wp.x - AG_PC.x));
      col += mix(fireDeep, ember, 0.45) * trunkRim * fireRimMask * 0.22 * heat;
    }

    // Glassy Fresnel marsh water reflection (cleanly occluded by foreground log & near trunks!).
    float waterMask = smoothstep(AG_WATER + 0.01, AG_WATER - 0.025, wp.y) * smoothstep(5.5, 11.5, surfZ);
    if (waterMask > 0.002) {
      float wd = max(AG_WATER - wp.y, 0.0);
      float fresnel = 0.28 + 0.72 * pow(max(1.0 - clamp(wd * 2.3, 0.0, 1.0), 1e-6), 2.0);
      float wNoise = texFbm(vec2(wp.x * 9.5, wd * 58.0 - uSceneTime * 1.1));
      float rip = 0.008 * (wNoise - 0.5) + 0.003 * sin(wd * 230.0 - uSceneTime * 2.2 + wp.x * 20.0);
      float shimmer = 0.40 + 0.60 * smoothstep(0.22, 0.80, wNoise) * (0.70 + 0.30 * sin(wd * 290.0 - uSceneTime * 2.8));
      float wShaft = exp(-sq((wp.x - AG_PC.x + rip * 1.8) / (0.022 + wd * 0.15))) * exp(-wd * 3.1) * shimmer;
      float wFire = exp(-wd * 5.2) * (0.35 + 0.65 * smoothstep(0.06, 0.40, abs(wp.x - AG_PC.x))) * (0.65 + 0.35 * shimmer);
      col += (holy * wShaft * 0.66 * hope + mix(fireDeep, fireHot, 0.45) * wFire * 0.28 * heat) * fresnel * waterMask;
    }

    // 5-layer ultra-fine 3D wildfire embers drifting between the birch trunks (gated on Y band).
    float embY = smoothstep(AG_WATER - 0.06, AG_WATER + 0.06, wp.y) * smoothstep(0.42, 0.06, wp.y);
    if (embY > 0.002) {
      float emb = particleField3D(rayDir, tSurf, 5.5, 12.0, vec2(AG_PC.x, 0.04), 2.2, 0.072, 0.072, 1.0);
      col += mix(ember, holy, 0.22 * exp(-abs(wp.x - AG_PC.x) * 3.5)) * emb * embY * 0.72 * heat * (0.55 + 0.75 * uAir);
    }
  } else if (uActorKind == 1) {
    // -----------------------------------------------------------------------
    // MOON FOREST 3D:
    // 10-tap radial depth-occluded volumetric moonbeams through 3D branches,
    // 3D Luminous Stag crossing at z = -5.5m behind foreground mossy twigs,
    // and 5-layer ultra-fine 3D bioluminescent forest dust.
    // -----------------------------------------------------------------------
    skyFactor = smoothstep(9.5, 16.0, surfZ);
    if (lightFall * swell > 0.015 && Lproj.z > 0.0) {
      float shafts = 0.0;
      const int TAPS = 10;
      float j = fract(ign(gl_FragCoord.xy) + fract(uSceneTime * 0.73) * 0.6180339);
      for (int i = 0; i < TAPS; i++) {
        float f = (float(i) + j) / float(TAPS);
        vec2 quv = mix(uv, Ls, f);
        float occZ = sampleDepthZ(uSplatColor, uSplatDepth, quv);
        shafts += smoothstep(7.5, 13.5, occZ) * (1.0 - f);
      }
      shafts /= float(TAPS) * 0.5;
      col += lightTint * shafts * lightFall * swell * 0.30 * (1.0 - 0.45 * near);
    }

    // Luminous Stag walking calmly through the real 3D moonlit clearing (z = -10.8m: behind
    // foreground brambles 3-5m AND behind the right-hand tree trunk 9.0m). Walk speed is
    // mathematically locked to its 4-beat stride length (0.64 * height/stride) for zero foot sliding!
    const float STAG_CYCLE = 64.0;
    const float STAG_WALK_BEATS = 36.0;
    const float STAG_Z = -10.8;
    const float STAG_H = 1.32;
    const float STAG_GROUND_Y = -1.86;
    const float STAG_STRIDE = STAG_H * 0.64; // ~0.84m per full 4-leg stride cycle
    float cycle = floor(uBeatTime / STAG_CYCLE);
    float cHash = hash11(cycle * 7.31 + floor(uCam.x * 19.0) * 1.73);
    float age = mod(uBeatTime, STAG_CYCLE);
    if ((cycle < 0.5 || cHash < 0.72) && age < STAG_WALK_BEATS && rayDir.z < -0.05) {
      float walkPhase = age * 0.25; // serene 1 stride per 4 beats (~0.53 strides/sec at 128 BPM)
      float halfSpan = 0.5 * (STAG_WALK_BEATS * 0.25) * STAG_STRIDE; // ~4.10m across glade
      float stagX = -halfSpan + walkPhase * STAG_STRIDE;
      float progress = age / STAG_WALK_BEATS;
      float fade = smoothstep(0.0, 0.10, progress) * smoothstep(1.0, 0.88, progress);
      // Gentle natural vertical step bob synced to stride cadence + slight forest floor contour.
      float stepBob = 0.024 * STAG_H * abs(sin(walkPhase * TAU));
      float floorY = STAG_GROUND_Y + 0.06 * sin(stagX * 0.45) + stepBob;
      vec3 stagWorld = vec3(stagX, floorY + 0.45 * STAG_H, STAG_Z);

      float tStag = (STAG_Z - uCamPos.z) / rayDir.z;
      float stagOccl = smoothstep(tStag - 0.85, tStag + 0.45, tSurf);
      if (tStag > 0.5 && stagOccl > 0.001) {
        vec3 pStag = uCamPos + rayDir * tStag;
        vec2 q = vec2((pStag.x - stagX) / STAG_H, (pStag.y - floorY) / STAG_H);
        if (abs(q.x) < 1.8 && q.y > -0.35 && q.y < 1.35) {
          vec3 cool = mix(lightTint, uPalette[2], 0.35) * 0.65;
          vec4 sg = sampleStag(q, walkPhase, holy, cool, swell * 1.05 * fade);
          // Subtle luminous aura mist & antler-mote glow around the stag inside the clearing.
          float auraR = length((q - vec2(0.0, 0.52)) * vec2(0.75, 1.1));
          vec3 stagMist = mix(holy, cool, 0.38) * 0.14 * exp(-auraR * 1.85) * swell * fade;
          col = mix(col, sg.rgb, sg.a * stagOccl * 0.90) + (sg.rgb * (1.0 - sg.a) * 0.72 + stagMist) * stagOccl;
        }
      }

      // Real 3D floor & fern bounce illumination cast by the luminous stag onto nearby splats!
      if (cov > 0.25 && fade > 0.01) {
        vec3 dFloor = P - vec3(stagX, floorY + 0.18, STAG_Z);
        float d2 = dot(dFloor * vec3(0.55, 1.15, 0.45), dFloor * vec3(0.55, 1.15, 0.45));
        if (d2 < 9.0) {
          float bounce = exp(-d2 * 0.68) * smoothstep(floorY + 0.95, floorY - 0.15, P.y);
          col += mix(holy, lightTint, 0.30) * (0.14 + 0.85 * albedo) * bounce * 0.28 * swell * fade;
        }
      }
    }

    float m3d = particleField3D(rayDir, tSurf, 3.6, 4.5, vec2(0.03, 0.04), 2.4, 0.045, 0.07, 4.0);
    col += mix(lightTint, holy, 0.45) * m3d * 0.45 * lightAmt * (0.45 + 0.9 * uAir);
  } else if (uActorKind == 3) {
    // -----------------------------------------------------------------------
    // FALLEN REX 3D:
    //   - True 3D Volumetric Virtual Laser Cross projecting diagonally down from
    //     the upper-right canopy onto the exact measured 3D corners of the green X
    //     on the T-rex's skull, with haze-coupled Mie scattering, galvo corner
    //     dwells, animated scanning tracer, 3D occlusion behind foreground twigs,
    //     and direct HDR skull retrace!
    //   - Overhead misty moonlight god rays + 5-layer ultra-fine 3D spores.
    // -----------------------------------------------------------------------
    skyFactor = smoothstep(5.5, 9.5, surfZ);
    if (lightFall * swell > 0.015 && Lproj.z > 0.0) {
      float shafts = 0.0;
      const int TAPS = 8;
      float j = fract(ign(gl_FragCoord.xy) + fract(uSceneTime * 0.61) * 0.6180339);
      for (int i = 0; i < TAPS; i++) {
        float f = (float(i) + j) / float(TAPS);
        vec2 quv = mix(uv, Ls, f);
        float occZ = sampleDepthZ(uSplatColor, uSplatDepth, quv);
        shafts += smoothstep(3.8, 7.2, occZ) * (1.0 - f);
      }
      shafts /= float(TAPS) * 0.5;
      col += mix(lightTint, vec3(0.45, 1.0, 0.62), 0.25) * shafts * lightFall * swell * 0.20 * (1.0 - 0.4 * near);
    }

    // Exact 3D RUB endpoints of the green X measured from fallen-rex.spz + upper-right canopy emitter.
    // Emitter positioned so both arms span a crisp ~84 deg 3D cross volume descending from the canopy.
    const vec3 REX_EMIT   = vec3(0.72, 1.78, -1.45);
    const vec3 REX_CENTER = vec3(-0.651, -0.086, -3.132);
    const vec3 REX_SW     = vec3(-0.810, -0.178, -3.094);
    const vec3 REX_NE     = vec3(-0.526, -0.041, -3.102);
    const vec3 REX_NW     = vec3(-0.776,  0.026, -3.416);
    const vec3 REX_SE     = vec3(-0.498, -0.190, -2.933);

    float crossStrength = mix(0.35, 1.35, uParams[3]) * mix(0.70, 1.15, uParams[2]);
    float crossPulse = crossStrength * (0.85 + 0.28 * uKickPulse + 0.20 * uBeat + 0.32 * uAnticipation);
    vec3 xCol = vec3(0.10, 1.0, 0.30);
    vec3 xAir, xLit;
    rexVolumetricCross(REX_EMIT, REX_CENTER, REX_SW, REX_NE, REX_NW, REX_SE, rayDir, tSurf, P, surfN, albedo, fogParam, crossPulse, xCol, xAir, xLit);
    col += softGlow(xAir + xLit, 2.0);

    float sp3d = particleField3D(rayDir, tSurf, 2.0, 3.5, vec2(-0.08, 0.02), 1.8, 0.055, 0.068, 9.0);
    col += mix(vec3(0.42, 1.0, 0.58), holy, 0.45) * sp3d * 0.45 * lightAmt * (0.45 + 0.95 * uAir);
  } else if (uActorKind == 4) {
    // -----------------------------------------------------------------------
    // BEACHED MEGALODON 3D:
    //   - Unified 3D volumetric emerald triangle-prism laser projecting diagonally
    //     from the stormy coastal sky onto the exact 3D forehead triangle on the
    //     shark's brow, with full swirling sea-mist fog tomography, upstream
    //     Beer-Lambert shadow striations, Tyndall spray droplets & HDR retrace.
    //   - Drifting coastal sea-spray motes & wet shingle sheen.
    // -----------------------------------------------------------------------
    skyFactor = smoothstep(28.0, 55.0, surfZ);
    const vec3 MEG_EMIT = vec3(1.42, 1.85, -1.75);
    const vec3 MEG_V0   = vec3(0.409, 0.069, -2.467);
    const vec3 MEG_V1   = vec3(0.713, -0.052, -2.318);
    const vec3 MEG_V2   = vec3(0.601, 0.123, -2.672);

    float triStrength = mix(0.35, 1.35, uParams[3]) * mix(0.70, 1.15, uParams[2]);
    float triPulse = triStrength * (0.85 + 0.28 * uKickPulse + 0.20 * uBeat + 0.32 * uAnticipation);
    vec3 mCol = vec3(0.10, 1.0, 0.34);
    vec3 mAir, mLit;
    megalodonVolumetricTriangle(MEG_EMIT, MEG_V0, MEG_V1, MEG_V2, rayDir, tSurf, P, surfN, albedo, fogParam, triPulse, mCol, mAir, mLit);
    col += softGlow(mAir + mLit, 2.0);

    // Subtle emerald puddle reflection on the wet black pebbles beneath the shark's snout.
    if (cov > 0.25 && wp.y < -0.18 && surfZ < 5.5) {
      float wetX = exp(-sq((wp.x - 0.32) * 3.8)) * smoothstep(-0.18, -0.32, wp.y);
      float rip = 0.55 + 0.45 * texFbm(vec2(wp.x * 16.0, wp.y * 38.0 - uSceneTime * 0.8));
      col += mCol * wetX * rip * (0.12 + 0.65 * albedo) * 0.32 * triPulse;
    }

    float spray = particleField3D(rayDir, tSurf, 2.2, 5.5, vec2(0.34, 0.06), 1.6, 0.042, 0.065, 13.0);
    col += mix(vec3(0.42, 1.0, 0.62), holy, 0.45) * spray * 0.44 * lightAmt * (0.45 + 0.90 * uAir);
  } else if (uActorKind == 5) {
    // -----------------------------------------------------------------------
    // RAINBOW STAG 3D:
    //   - Real 3D luminous violet/magenta aura anchored to the standing stag
    //     at (0.21, 0.04, -5.20), pulsing antler/eye glow, wet clearing puddle
    //     reflection beneath hooves, gentle spectral sky-rainbow shimmer, and
    //     swirling 3D bioluminescent motes.
    // -----------------------------------------------------------------------
    skyFactor = smoothstep(45.0, 78.0, surfZ);
    const vec3 RS_POS = vec3(0.210, 0.037, -5.203);
    vec3 vio = mix(vec3(0.86, 0.26, 1.0), rich(uPalette[2], 0.85), 0.32);
    float pulse = lightAmt * (0.76 + 0.26 * uKickPulse + 0.20 * uBeat + 0.34 * uAnticipation);

    // 3D volumetric violet halo centered on the stag (occluded naturally by nearer rocks/branches).
    if (rayDir.z < -0.05) {
      float tStag = (RS_POS.z - uCamPos.z) / rayDir.z;
      float stagOccl = smoothstep(tStag - 1.2, tStag + 0.5, tSurf);
      if (tStag > 0.5 && stagOccl > 0.001) {
        vec3 pS = uCamPos + rayDir * tStag;
        vec2 dS = (pS.xy - RS_POS.xy) * vec2(0.75, 0.62);
        float rS = length(dS);
        float mist = 0.55 + 0.65 * texFbm(pS.xy * 1.8 + vec2(uSceneTime * 0.06, -uSceneTime * 0.03));
        col += softGlow(vio * (0.24 * exp(-rS * 1.45) + 0.14 * exp(-rS * 0.65) * mist) * pulse, 1.25) * stagOccl;
      }
    }

    // Direct 3D stag antler/eye enhancement + wet puddle magenta reflection under the hooves.
    if (cov > 0.25 && surfZ > 2.0 && surfZ < 10.5) {
      float dStag = length((P - RS_POS) * vec3(0.8, 0.55, 0.7));
      float mag = max(min(albedo.r, albedo.b) - albedo.g, 0.0);
      float antlerBoost = smoothstep(0.05, 0.25, mag) * exp(-dStag * 0.45);
      col += mix(vio, holy, 0.35) * antlerBoost * (0.45 + 0.55 * uKickPulse + 0.35 * uBeat) * lightAmt;
      // Ground puddle bounce under the stag's hooves.
      if (P.y < -0.85) {
        float pd = length((P.xz - RS_POS.xz) * vec2(0.75, 0.55));
        float rip = 0.55 + 0.45 * texFbm(vec2(P.x * 5.0, P.z * 5.0 - uSceneTime * 0.7));
        col += vio * exp(-pd * 0.95) * rip * (0.14 + 0.95 * albedo) * 0.36 * pulse;
      }
    }

    // Subtle iridescent spectral shimmer along the sky rainbow arch behind the stag.
    if (skyFactor > 0.02) {
      float rArc = length((wp - vec2(0.08, -0.20)) * vec2(0.92, 1.05));
      float band = exp(-sq((rArc - 0.50) * 14.0)) * smoothstep(-0.04, 0.18, wp.y);
      vec3 spec = 0.5 + 0.5 * cos(TAU * ((rArc - 0.42) * 5.5 + vec3(0.0, 0.33, 0.67)));
      col += spec * band * 0.16 * (0.65 + 0.35 * uMid + 0.35 * uTension) * lightAmt * skyFactor;
    }

    float mStag = particleField3D(rayDir, tSurf, 2.8, 6.5, vec2(0.05, 0.02), 1.9, 0.048, 0.068, 17.0);
    col += mix(vio, holy, 0.50) * mStag * 0.48 * lightAmt * (0.45 + 0.90 * uAir);
  } else if (uActorKind == 6) {
    // -----------------------------------------------------------------------
    // NIGHT ROAD 3D (road-apparition):
    //   - Quiet twilight sky parting at the corridor vanishing point + sleek
    //     vertical white-silver sanctuary column standing down the highway
    //     behind foreground utility poles & dark pine boughs.
    //   - Wet asphalt Fresnel road reflection + warm nocturnal moths/fireflies.
    // -----------------------------------------------------------------------
    const vec2 RA_PC = vec2(-0.015, 0.24);
    const float RA_VP = -0.055;
    float skyLum = smoothstep(0.10, 0.17, luma(albedo));
    float skyZMask = smoothstep(32.0, 68.0, surfZ) * smoothstep(RA_VP - 0.02, RA_VP + 0.06, wp.y) * skyLum;
    skyFactor = max(skyZMask, 1.0 - cov);
    float hope = lightAmt * (0.72 + 0.28 * uTension + 0.36 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7));
    vec3 cool = mix(vec3(0.84, 0.93, 1.0), rich(uPalette[1], 0.55), 0.30);
    vec3 gold = mix(vec3(1.0, 0.90, 0.70), rich(uPalette[2], 0.55), 0.35);

    if (skyZMask > 0.002) {
      vec2 pd = wp - RA_PC;
      float sr = length(pd * vec2(1.35, 1.15));
      float cld = texCloud(wp * vec2(2.0, 3.2), vec2(t * 0.09, 0.0) + uCam.xy * 0.9);
      float slit = exp(-sq(pd.x * 15.0)) * exp(-abs(pd.y) * 4.8) * 0.32;
      vec3 sky = col + mix(cool, holy, 0.65) * (0.46 * exp(-sr * 11.0) + slit + 0.16 * smoothstep(0.35, 0.78, cld) * exp(-sr * 3.2)) * hope;
      col = mix(col, sky, skyZMask);
    }

    // Sanctuary column standing down the receding highway corridor (z = -38m, behind foreground poles).
    float colZ = -38.0;
    if (rayDir.z < -0.05) {
      float tCol = (colZ - uCamPos.z) / rayDir.z;
      float poleOccl = smoothstep(tCol - 3.5, tCol + 1.5, tSurf);
      if (tCol > 1.0 && poleOccl > 0.001) {
        vec3 pCol = uCamPos + rayDir * tCol;
        vec2 pb = pCol.xy / (abs(colZ) * 0.7024);
        float w = 0.018 + max(RA_PC.y - pb.y, 0.0) * 0.048;
        float bx = (pb.x - RA_PC.x) / w;
        float yB = smoothstep(RA_VP - 0.02, RA_VP + 0.05, pb.y) * smoothstep(RA_PC.y + 0.05, RA_PC.y - 0.02, pb.y);
        float streak = 0.64 + 0.50 * texFbm(vec2(bx * 6.0, pb.y * 3.0 + uBeatTime * 0.22 + 0.3 * uFlow));
        vec3 beam = holy * (exp(-bx * bx * 3.4) * streak + 0.22 * exp(-bx * bx * 0.6)) * yB * (0.46 + 0.20 * uBeat + 0.22 * uKickPulse) * hope;
        beam += holy * exp(-sq((pb.x - RA_PC.x) * 8.5)) * exp(-sq((pb.y - RA_VP) * 34.0)) * 0.45 * hope;
        col += softGlow(beam, 1.38) * poleOccl;
      }
    }

    // Wet asphalt grazing Fresnel road sheen down the curving night highway.
    if (wp.y < RA_VP + 0.01 && cov > 0.25) {
      float rd = max(RA_VP - wp.y, 0.0);
      float roadHalf = 0.032 + rd * 1.55;
      float roadMask = smoothstep(RA_VP + 0.01, RA_VP - 0.02, wp.y) * smoothstep(roadHalf, roadHalf * 0.42, abs(wp.x - RA_PC.x));
      if (roadMask > 0.002) {
        float tarmac = 0.38 + 0.62 * texFbm(vec2(wp.x * 14.0 / max(rd + 0.12, 0.12), rd * 32.0));
        float fresnel = 0.30 + 0.70 * pow(max(1.0 - clamp(rd * 2.0, 0.0, 1.0), 1e-6), 2.0);
        float wetStreak = exp(-sq((wp.x - RA_PC.x) / (0.026 + rd * 0.26))) * exp(-rd * 2.1);
        col += mix(cool, holy, 0.72) * wetStreak * (0.45 + 0.80 * tarmac) * (0.68 + 0.24 * uBeat + 0.24 * uKickPulse) * fresnel * roadMask * hope * 0.58;
      }
    }

    float mothY = smoothstep(-0.42, -0.10, wp.y) * smoothstep(0.26, -0.02, wp.y);
    if (mothY > 0.002) {
      float moths = particleField3D(rayDir, tSurf, 5.5, 14.0, vec2(RA_PC.x, -0.04), 2.1, 0.042, 0.068, 21.0);
      col += mix(gold, holy, 0.52) * moths * mothY * 0.58 * lightAmt * (0.48 + 0.90 * uAir);
    }
  } else if (uActorKind == 7) {
    // -----------------------------------------------------------------------
    // MIRROR PORTAL 3D (lake-portal):
    //   - Radiant Agnes-Pelton pearl-gold portal + silver-lined clouds behind
    //     the hanging foreground willow curtains (z = 2.5-6.5m) & far treeline.
    //   - Descending ivory sanctuary veil + Fresnel cove reflection with
    //     beat-synced expanding concentric water rings + 3D cove spores.
    // -----------------------------------------------------------------------
    const vec2 LP_PC = vec2(0.06, 0.21);
    const float LP_WATER = -0.015;
    float skyZMask = smoothstep(54.0, 74.0, surfZ) * smoothstep(LP_WATER - 0.01, LP_WATER + 0.04, wp.y);
    skyFactor = max(skyZMask, 1.0 - cov);
    vec3 gold = mix(vec3(1.0, 0.90, 0.72), rich(uPalette[2], 0.55), 0.35);
    vec3 tint = mix(vec3(0.84, 0.93, 1.0), rich(uPalette[1], 0.55), 0.32);
    float open = 0.84 + 0.24 * uTension + 0.32 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7);
    float R = 0.082 * open;

    if (skyZMask > 0.002) {
      vec2 d = wp - LP_PC;
      vec2 de = vec2(d.x * 1.15, d.y * 0.92);
      float r = length(de);
      float a = fastAtan(de.y, de.x);
      vec2 cDrift = vec2(t * 0.10, -t * 0.02) + uCam.xy * 0.9;
      float cld = texCloud(wp * vec2(2.2, 3.6), cDrift);
      float cld2 = texCloud(wp * vec2(2.2, 3.6) + normalize(-d + 1e-4) * 0.16, cDrift);
      float silver = clamp((cld - cld2) * 5.0, 0.0, 1.0);
      float lit = exp(-max(r - R, 0.0) * 4.2);
      float covC = smoothstep(0.36, 0.72, cld) * smoothstep(R * 0.9, R * 2.8, r);
      vec3 sky = col * vec3(0.92, 0.98, 1.08) + tint * 0.09 * exp(-r * 2.8) * lightAmt;
      vec3 cloudCol = vec3(0.022, 0.034, 0.058) * (0.65 + 0.75 * cld) + (tint * 0.52 * lit + holy * 1.25 * silver * lit) * (1.0 + 0.18 * uBeat) * lightAmt;
      sky = mix(sky, cloudCol, covC * 0.78);
      float rays = pow(max(texFbm(vec2((a + (cld - 0.5) * 0.45) * 4.2, t * 1.4 + r * 2.4)), 1e-6), 2.8);
      sky += holy * rays * exp(-max(r - R, 0.0) * 4.0) * (1.0 - 0.65 * covC) * (0.30 + 0.30 * uBeat + 0.30 * uAnticipation) * lightAmt;
      float edge = R * (1.0 + 0.07 * (texFbm(vec2(a * 3.0, t * 2.0)) - 0.5) + 0.03 * uKickPulse);
      float rr = r / max(edge, 1e-4);
      float wisp = texCloud(de * 5.0, cDrift * 0.7);
      float halos = 0.5 + 0.5 * sin(rr * 9.0 + wisp * 3.0 - uBeatTime * PI * 0.45);
      vec3 inner = holy * (0.46 - 0.18 * rr) + mix(gold, tint, 0.5 + 0.3 * wisp) * (0.28 + 0.36 * halos);
      sky = mix(sky, softGlow(inner * lightAmt, 1.55), smoothstep(1.02, 0.80, rr));
      sky += softGlow(holy * exp(-sq((rr - 1.0) * 13.0)) * (1.05 + 0.48 * uBeat) * lightAmt, 1.45);
      col = mix(col, sky, skyZMask);
    }

    // Descending sanctuary veil standing behind the hanging foreground willow curtains.
    float veilZ = -26.0;
    if (rayDir.z < -0.05) {
      float tV = (veilZ - uCamPos.z) / rayDir.z;
      float willowOccl = smoothstep(tV - 3.0, tV + 1.5, tSurf);
      if (tV > 1.0 && willowOccl > 0.001) {
        vec3 pV = uCamPos + rayDir * tV;
        vec2 pb = pV.xy / (abs(veilZ) * 0.7024);
        float below = LP_PC.y - pb.y;
        float bx = (pb.x - LP_PC.x) / (R * 0.58 + max(below, 0.0) * 0.14);
        float beam = exp(-bx * bx * 2.2) * smoothstep(0.0, 0.07, below) * smoothstep(LP_WATER - 0.03, LP_WATER + 0.06, pb.y);
        float streak = 0.62 + 0.52 * texFbm(vec2(bx * 6.0, pb.y * 3.0 + uBeatTime * 0.2 + 0.35 * uFlow));
        col += softGlow(holy * beam * streak * (0.34 + 0.22 * uBeat + 0.24 * uTension) * lightAmt, 1.35) * willowOccl;
      }
    }

    // Fresnel cove water reflection with beat-synced expanding rings (occluded by foreground reeds & willows!).
    float waterMask = smoothstep(LP_WATER + 0.01, LP_WATER - 0.025, wp.y) * smoothstep(6.5, 14.0, surfZ);
    if (waterMask > 0.002) {
      float wd = max(LP_WATER - wp.y, 0.0);
      float wNoise = texFbm(vec2(wp.x * 7.8, wd * 50.0 - uSceneTime * 0.85));
      float ripX = (0.012 * (wNoise - 0.5) + 0.005 * sin(wd * 165.0 - uSceneTime * 2.1 + wp.x * 16.0)) * smoothstep(0.0, 0.04, wd);
      float fresnel = 0.26 + 0.74 * pow(max(1.0 - clamp(wd * 2.1, 0.0, 1.0), 1e-6), 2.2);
      float waveGlint = 0.36 + 0.64 * smoothstep(0.22, 0.82, wNoise) * (0.65 + 0.35 * sin(wd * 240.0 - uSceneTime * 2.4 + wp.x * 14.0));
      vec2 wq = vec2((wp.x - LP_PC.x) * 0.85, (wp.y - (LP_WATER - 0.11)) * 3.6);
      float wr = length(wq);
      float bp = fract(uBeatTime * 0.25);
      float wRing = exp(-sq((wr - mix(0.05, 0.34, bp)) * 24.0)) * (1.0 - bp) * 0.62 + exp(-sq((wr - 0.11 * open) * 20.0)) * 0.30;
      float colStreak = exp(-sq((wp.x - LP_PC.x + ripX * 1.8) / (0.036 + wd * 0.20))) * exp(-wd * 3.0) * waveGlint;
      vec3 reflCol = mix(tint, holy, 0.62) * wRing * waveGlint * (0.40 + 0.24 * uBeat)
                   + mix(gold, holy, 0.72) * colStreak * (0.52 + 0.26 * uKickPulse);
      col += softGlow(reflCol * fresnel * waterMask * lightAmt * (0.80 + 0.24 * uEnergy), 1.35);
    }

    float spMask = smoothstep(0.24, -0.18, wp.y);
    if (spMask > 0.002) {
      float sp = particleField3D(rayDir, tSurf, 4.5, 14.0, vec2(LP_PC.x, -0.06), 2.2, 0.042, 0.065, 25.0);
      col += mix(tint, holy, 0.55) * sp * spMask * 0.48 * lightAmt * (0.48 + 0.90 * uAir);
    }
  } else if (uActorKind == 8) {
    // -----------------------------------------------------------------------
    // CELESTIAL VEIL 3D (meadow-veil):
    //   - Parting twilight sky clouds behind the treeline (surfZ > 64m).
    //   - Towering translucent white-gold folded silk curtain & ethereal halo
    //     ribbons standing physically IN the 3D meadow (z = -18m, behind the
    //     receding right split-rail fence & foreground grass!).
    //   - Warm sanctuary grass pool + 3D golden bokeh pollen.
    // -----------------------------------------------------------------------
    const vec2 MV_PC = vec2(-0.04, 0.26);
    const float MV_HORIZON = -0.02;
    float skyZMask = smoothstep(64.0, 84.0, surfZ) * smoothstep(MV_HORIZON - 0.02, MV_HORIZON + 0.04, wp.y);
    skyFactor = max(skyZMask, 1.0 - cov);
    vec3 gold = mix(vec3(1.0, 0.92, 0.78), rich(uPalette[2], 0.55), 0.35);
    vec3 teal = rich(uPalette[1], 0.55);
    float hope = lightAmt * (0.80 + 0.26 * uTension + 0.34 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7));

    if (skyZMask > 0.002) {
      vec2 d = wp - MV_PC;
      float r = length(d * vec2(0.85, 1.2));
      float a = fastAtan(d.y, d.x);
      float cld = texCloud(vec2(wp.x * 2.0, wp.y * 3.4), vec2(t * 0.10, 0.0) + uCam.xy * 0.9);
      float part = smoothstep(0.08, 0.36, abs(d.x) + 0.35 * max(-d.y, 0.0));
      float covC = smoothstep(0.36, 0.72, cld) * part * 0.78;
      float rim = exp(-r * 3.2) * smoothstep(0.28, 0.65, cld);
      vec3 sky = col * vec3(0.92, 0.98, 1.08) + mix(gold, holy, 0.5) * 0.11 * exp(-r * 2.6) * hope;
      vec3 cloud = vec3(0.022, 0.028, 0.048) * (0.6 + 0.8 * cld) + (gold * 0.65 + holy * 1.00) * rim * (0.85 + 0.22 * uBeat) * lightAmt;
      sky = mix(sky, cloud, covC);
      float rays = pow(max(texFbm(vec2((a + (cld - 0.5) * 0.4) * 4.5, t * 1.3)), 1e-6), 2.8);
      sky += softGlow(holy * (0.28 * exp(-r * 8.5) + 0.22 * rays * exp(-r * 3.0) * (1.0 - 0.65 * covC)) * hope * (0.85 + 0.20 * uBeat), 1.35);
      col = mix(col, sky, skyZMask);
    }

    // Non-corporeal luminous silk curtain & winged halo apparition standing IN the 3D meadow.
    float veilZ = -18.0;
    if (rayDir.z < -0.05) {
      float tM = (veilZ - uCamPos.z) / rayDir.z;
      float grassOccl = smoothstep(tM - 2.0, tM + 1.0, tSurf);
      if (tM > 1.0 && grassOccl > 0.001) {
        vec3 pM = uCamPos + rayDir * tM;
        vec2 pm = pM.xy / (abs(veilZ) * 0.7024);
        float groundY = -0.15;
        float h = pm.y - groundY;
        float sway = 0.026 * sin(pm.y * 4.5 - t * 3.5) + 0.014 * cos(pm.y * 8.0 + t * 2.4);
        float cx = MV_PC.x + sway * smoothstep(-0.15, 0.35, pm.y);
        float width = mix(0.055, 0.145, smoothstep(0.45, groundY, pm.y)) * (0.88 + 0.16 * uTension);
        float dx = (pm.x - cx) / width;
        float curtain = exp(-dx * dx * 2.6) * smoothstep(-0.07, 0.05, h);
        float fold = 0.34 + 0.76 * pow(max(texFbm(vec2(dx * 5.2 + sin(t * 2.0), pm.y * 3.2 - uBeatTime * 0.22 - 0.35 * uFlow)), 1e-6), 1.6);
        vec3 veil = mix(gold, holy, 0.54) * curtain * fold * (0.28 + 0.16 * uBeat + 0.18 * uKickPulse) * hope;

        vec2 eq = pm - vec2(cx, 0.04 + 0.02 * sin(t * 2.6));
        float wingL1 = abs(eq.y - 0.055 * sin(abs(eq.x) * 8.5 - t * 3.0) - 0.26 * sq(eq.x));
        float wingL2 = abs(eq.y + 0.045 - 0.042 * cos(abs(eq.x) * 11.0 + t * 2.2) - 0.16 * sq(eq.x));
        float rib1 = exp(-wingL1 * 62.0) * smoothstep(0.42, 0.04, abs(eq.x));
        float rib2 = exp(-wingL2 * 54.0) * smoothstep(0.32, 0.02, abs(eq.x));
        float haloRing = exp(-sq((length(eq * vec2(1.0, 1.3)) - 0.082 * (0.9 + 0.14 * uTension)) * 38.0));
        float orb = exp(-length(eq * vec2(1.2, 0.85)) * 18.0);
        vec3 entity = mix(gold, holy, 0.66) * (orb * 0.36 + haloRing * 0.50 + rib1 * 0.62) + mix(teal, holy, 0.45) * rib2 * 0.54;
        col += softGlow(veil + entity * (0.55 + 0.22 * uMid + 0.18 * uBeat) * lightAmt, 1.25) * grassOccl;
      }
    }

    // Warm sanctuary grass glow pool anchored directly onto the 3D meadow splats (~18m).
    if (cov > 0.25 && wp.y < MV_HORIZON && surfZ > 8.0 && surfZ < 30.0) {
      float fieldHit = exp(-sq((surfZ - 18.0) * 0.14)) * exp(-sq((wp.x - MV_PC.x) * 3.2));
      col += mix(gold, holy, 0.48) * fieldHit * (0.28 + 0.20 * uBeat) * lightAmt;
    }

    float polY = smoothstep(0.30, -0.25, wp.y);
    if (polY > 0.002) {
      float pol = particleField3D(rayDir, tSurf, 4.0, 14.0, vec2(MV_PC.x, -0.02), 2.0, 0.044, 0.068, 29.0);
      col += mix(gold, holy, 0.50) * pol * polY * 0.52 * lightAmt * (0.48 + 0.90 * uAir);
    }
  } else if (uActorKind == 9) {
    // -----------------------------------------------------------------------
    // BARREN RAINBOW 3D:
    //   - Volumetric overcast cloud-break god rays streaming down from the
    //     overhead sky break onto the misty valley + subtle spectral boost
    //     along the valley rainbow + wet foreground rock glint + 3D rain motes.
    // -----------------------------------------------------------------------
    skyFactor = smoothstep(55.0, 82.0, surfZ);
    if (lightFall * swell > 0.015 && Lproj.z > 0.0) {
      float shafts = 0.0;
      const int TAPS = 8;
      float j = fract(ign(gl_FragCoord.xy) + fract(uSceneTime * 0.67) * 0.6180339);
      for (int i = 0; i < TAPS; i++) {
        float f = (float(i) + j) / float(TAPS);
        vec2 quv = mix(uv, Ls, f);
        float occZ = sampleDepthZ(uSplatColor, uSplatDepth, quv);
        shafts += smoothstep(32.0, 68.0, occZ) * (1.0 - f);
      }
      shafts /= float(TAPS) * 0.5;
      col += mix(vec3(1.0, 0.95, 0.84), holy, 0.45) * shafts * lightFall * swell * 0.26 * (1.0 - 0.35 * near);
    }

    // Subtle iridescent shimmer following the valley rainbow arch.
    if (surfZ > 22.0 && wp.y > -0.08 && wp.y < 0.34) {
      float rArc = length((wp - vec2(-0.01, -0.18)) * vec2(0.95, 1.08));
      float band = exp(-sq((rArc - 0.38) * 16.0)) * smoothstep(-0.08, 0.06, wp.y);
      vec3 spec = 0.5 + 0.5 * cos(TAU * ((rArc - 0.31) * 6.5 + vec3(0.0, 0.33, 0.67)));
      col += spec * band * 0.16 * (0.65 + 0.35 * uMid + 0.35 * uTension) * lightAmt;
    }

    float mistMotes = particleField3D(rayDir, tSurf, 3.0, 9.0, vec2(0.0, 0.10), 1.5, 0.036, 0.065, 33.0);
    col += mix(vec3(1.0, 0.94, 0.82), holy, 0.55) * mistMotes * 0.44 * lightAmt * (0.45 + 0.90 * uAir);
  } else if (uActorKind == 10) {
    // -----------------------------------------------------------------------
    // SUBURB PORTAL 3D:
    //   - Radiant swirling golden-pearl sky portal tearing open behind the
    //     suburban houses & treeline (surfZ > 105m).
    //   - Descending backlit warm sanctuary shaft standing behind the treeline
    //     + warm lawn fireflies drifting in 3D across the suburban yard!
    // -----------------------------------------------------------------------
    const vec2 SP_PC = vec2(-0.12, 0.27);
    const float SP_HORIZON = -0.07;
    float openSkyZ = smoothstep(104.0, 136.0, surfZ);
    float skyZMask = openSkyZ * smoothstep(SP_HORIZON - 0.02, SP_HORIZON + 0.04, wp.y);
    skyFactor = max(skyZMask, 1.0 - cov);
    vec3 gold = mix(vec3(1.0, 0.92, 0.76), rich(uPalette[2], 0.55), 0.38);
    float open = 0.82 + 0.26 * uTension + 0.32 * uAnticipation + 0.24 * exp(-uSinceDrop * 0.7);
    float R = 0.088 * open;

    if (skyZMask > 0.002) {
      vec2 d = wp - SP_PC;
      vec2 de = vec2(d.x, d.y * 1.30);
      float r = length(de);
      float a = fastAtan(de.y, de.x);
      float swirl = 1.15 * exp(-r * 4.8) + 0.14 * t;
      float cs = cos(swirl), sn = sin(swirl);
      vec2 q = mat2(cs, -sn, sn, cs) * de;
      q.y /= 0.38 + 0.62 * smoothstep(SP_HORIZON - 0.05, 0.45, wp.y);
      q *= 2.2;
      vec2 cDrift = vec2(t * 0.12, 0.0) + uCam.xy * 1.2;
      float dens = texCloud(q, cDrift);
      float dens2 = texCloud(q + normalize(-d + 1e-4) * 0.22, cDrift);
      float covC = smoothstep(0.38, 0.68, dens) * smoothstep(R * 1.05, R * 3.1, r);
      float silver = clamp((dens - dens2) * 5.2, 0.0, 1.0);
      float lit = exp(-max(r - R, 0.0) * 4.2);
      vec3 sky = col + gold * 0.07 * exp(-r * 3.0) * lightAmt;
      vec3 cloud = vec3(0.022, 0.024, 0.032) * (0.6 + 0.8 * dens) + (gold * 0.74 * lit + holy * 1.38 * silver * lit) * (1.0 + 0.20 * uBeat) * lightAmt;
      sky = mix(sky, cloud, covC * 0.85);
      float rays = pow(max(texFbm(vec2((a + (dens - 0.5) * 0.5) * 3.8, t * 1.4 + r * 2.2)), 1e-6), 2.8);
      sky += holy * rays * exp(-max(r - R, 0.0) * 3.8) * (1.0 - 0.72 * covC) * (0.34 + 0.34 * uBeat + 0.34 * uAnticipation) * lightAmt;
      float edge = R * (1.0 + 0.10 * (texFbm(vec2(a * 2.8, t * 2.0)) - 0.5) + 0.03 * uKickPulse);
      float rr = r / max(edge, 1e-4);
      float wisp = texCloud(q * 1.5 + vec2(0.0, -uBeatTime * 0.04), cDrift * 0.7);
      float halos = 0.5 + 0.5 * sin(rr * 9.0 + wisp * 3.2 - uBeatTime * PI * 0.45);
      vec3 inner = holy * (0.54 - 0.22 * rr) + mix(gold, uPalette[3], 0.38 + 0.32 * wisp) * (0.30 + 0.40 * halos);
      sky = mix(sky, softGlow(inner * lightAmt, 1.70), smoothstep(1.02, 0.80, rr));
      sky += softGlow(holy * exp(-sq((rr - 1.0) * 12.0)) * (1.15 + 0.55 * uBeat) * lightAmt, 1.50);
      col = mix(col, sky, skyZMask);
    }

    // Backlit descending sanctuary beam standing physically behind the suburban treeline.
    float shaftZ = -96.0;
    if (rayDir.z < -0.05) {
      float tSh = (shaftZ - uCamPos.z) / rayDir.z;
      float treeOccl = smoothstep(tSh - 14.0, tSh + 6.0, tSurf);
      if (tSh > 2.0 && treeOccl > 0.001) {
        vec3 pSh = uCamPos + rayDir * tSh;
        vec2 pb = pSh.xy / (abs(shaftZ) * 0.7024);
        float below = SP_PC.y - pb.y;
        float bx = (pb.x - SP_PC.x) / (R * 0.54 + max(below, 0.0) * 0.18);
        float beamMask = exp(-bx * bx * 1.9) * smoothstep(0.0, 0.08, below) * smoothstep(SP_HORIZON - 0.04, SP_HORIZON + 0.06, pb.y);
        float streak = 0.60 + 0.56 * texFbm(vec2(bx * 5.2, pb.y * 2.2 + uBeatTime * 0.22 + 0.35 * uFlow));
        vec3 shaft = holy * beamMask * streak * (0.44 + 0.26 * uBeat + 0.32 * uKickPulse + 0.28 * uTension) * lightAmt;
        shaft += gold * exp(-sq((pb.y - SP_HORIZON) * 9.5) - abs(pb.x - SP_PC.x) * 3.2) * (0.28 + 0.38 * beamMask) * lightAmt;
        col += softGlow(shaft, 1.55) * treeOccl;
      }
    }

    float ffY = smoothstep(0.04, -0.18, wp.y);
    if (ffY > 0.002) {
      float ff = particleField3D(rayDir, tSurf, 11.0, 22.0, vec2(SP_PC.x, -0.16), 2.0, 0.036, 0.068, 37.0);
      col += mix(gold, holy, 0.40) * ff * ffY * 0.58 * lightAmt * (0.50 + 0.90 * uAir);
    }
  } else if (uActorKind == 11) {
    // -----------------------------------------------------------------------
    // RIDGE OMEN 3D:
    //   - Dramatic Anthropocene wildfire glow, ember-underlit billowing charcoal
    //     smoke plumes, ridge-crest flame glow, and bar-locked falling meteorites
    //     behind the dark spruce mountain ridge (surfZ > 95m) + rising 3D embers!
    // -----------------------------------------------------------------------
    float ridgeY = mix(-0.14, -0.09, smoothstep(0.15, -0.45, wp.x));
    float skyZMask = smoothstep(96.0, 136.0, surfZ) * smoothstep(ridgeY - 0.02, ridgeY + 0.03, wp.y);
    skyFactor = max(skyZMask, 1.0 - cov);

    vec3 fireDeep = mix(vec3(0.98, 0.22, 0.03), rich(uPalette[2], 0.80), 0.18);
    vec3 fireHot = vec3(1.0, 0.54, 0.14);
    vec3 ember = vec3(1.0, 0.66, 0.26);
    float heat = lightAmt * (0.70 + 0.26 * uEnergy + 0.22 * uKickPulse);

    if (skyZMask > 0.002) {
      float above = max(wp.y - ridgeY, 0.0);
      float fireZone = exp(-above * 4.6);
      float ridgeRim = exp(-above * 14.0);
      float breathe = 0.72 + 0.46 * texFbm(vec2(wp.x * 3.2 + t * 0.14, t * 0.18));
      vec3 sky = col * vec3(0.84, 0.92, 1.08);
      sky = mix(sky, sky * vec3(1.22, 0.68, 0.38), clamp(fireZone * 0.78, 0.0, 0.82));
      sky += (fireDeep * 0.44 * fireZone + fireHot * 0.28 * ridgeRim) * breathe * heat;

      // Sculpted ember-underlit wildfire smoke plumes rolling across the upper sky.
      vec2 sqp = vec2(wp.x * 1.7 + 0.12 * t, wp.y * 1.5 - t * 0.72);
      sqp.x += 0.18 * sin(wp.y * 2.2 + t);
      vec2 sDrift = vec2(0.0, -t * 0.05);
      float sm = texCloud(sqp, sDrift);
      float sm2 = texCloud(sqp + vec2(0.0, -0.09), sDrift);
      float under = clamp((sm2 - sm) * 5.5 + 0.35, 0.0, 1.0);
      float plume = smoothstep(0.34, 0.76, sm) * smoothstep(0.0, 0.10, above) * mix(0.36, 0.78, fogParam);
      vec3 darkSmoke = vec3(0.018, 0.022, 0.034) * (0.55 + 0.65 * under);
      vec3 litSmoke = (fireDeep * 0.32 + ember * 0.42 * under) * heat * exp(-above * 2.8);
      sky = mix(sky, darkSmoke + litSmoke, plume);

      // Soft smoldering wildfire flames rising directly behind the dark spruce treetops.
      if (above < 0.20) {
        float f1 = texFbm(vec2(wp.x * 16.0, above * 8.5 - uSceneTime * 0.75));
        float f2 = texture(uNoise, vec2(wp.x * 3.0, above * 2.0 - uSceneTime * 0.22)).b;
        float flame = smoothstep(0.0, 1.0, ((f1 * 0.68 + f2 * 0.32) - above * 6.8 - 0.20) * 2.4);
        sky += softGlow(mix(fireDeep, fireHot, smoothstep(0.38, 1.0, flame)) * flame * 0.68 * heat, 1.25);
      }

      // Bar-locked falling meteorites streaking through the smoky twilight sky.
      vec2 mDir = normalize(vec2(-0.54, -1.0));
      for (int i = 0; i < 4; i++) {
        float b = floor(uBeatTime * 0.5) * 2.0 - float(i) * 2.0;
        float age = uBeatTime - b;
        float big = step(mod(b, 4.0), 0.5);
        vec2 hh = hash22(vec2(b, 19.0 + floor(uCam.z * 7.0)));
        if (hh.y > 0.56 + 0.34 * big) continue;
        vec2 head = vec2(-0.55 + 1.45 * hh.x, 0.56) + mDir * age * mix(0.28, 0.45, hh.y);
        if (head.y < ridgeY - 0.06) continue;
        vec2 rel = wp - head;
        float along = dot(rel, -mDir);
        float across = dot(rel, vec2(-mDir.y, mDir.x));
        float tail = smoothstep(0.14 + 0.16 * big, 0.0, along) * step(0.0, along)
                   * exp(-across * across * (big > 0.5 ? 14000.0 : 44000.0));
        float core = exp(-dot(rel, rel) * (big > 0.5 ? 4200.0 : 13000.0));
        sky += mix(ember, holy, 0.58) * (tail * (0.62 + 0.68 * big) + core * (1.6 + 1.8 * big))
             * smoothstep(2.8, 1.5, age) * lightAmt;
      }
      col = mix(col, sky, skyZMask);
    }

    float embY = smoothstep(ridgeY - 0.18, ridgeY + 0.04, wp.y) * smoothstep(0.42, 0.04, wp.y);
    if (embY > 0.002) {
      float emb = particleField3D(rayDir, tSurf, 24.0, 48.0, vec2(0.0, 0.0), 1.2, 0.075, 0.072, 41.0);
      col += mix(ember, fireHot, 0.45) * emb * embY * 0.78 * heat * (0.55 + 0.75 * uAir);
    }
  }

  // =========================================================================
  // SHARED FEMALE PENTIMENTO 3D EFFECTS (HALATION, PENTIMENTO, FOG, LASERS)
  // =========================================================================

  // 1. Directional depth-edge silhouette backlight halation — attenuated sharply with
  //    distance from the light source and skipped on ultra-near foreground ground/logs.
  if (cov > 0.25 && skyFactor < 0.85 && lightFall > 0.06) {
    float maxNbZ = max(max(zR, zL), max(zU, zD));
    float silRatio = clamp((maxNbZ / max(surfZ, 0.1) - 1.35) * 1.15, 0.0, 1.0);
    float nearMask = smoothstep(uFocusDepth * 0.48, uFocusDepth * 0.95, surfZ);
    vec2 edgeDir = vec2(zR - zL, zU - zD);
    float eLen = length(edgeDir);
    vec2 toL = normalize(Ls - uv + 1e-4);
    float facing = eLen > 1e-4 ? clamp(dot(edgeDir / eLen, toL) * 0.55 + 0.55, 0.2, 1.1) : 0.55;
    float tightFall = lightFall * sqrt(lightFall);
    col += lightTint * silRatio * facing * nearMask * (0.11 * tightFall * swell) * (0.85 + 0.25 * uBeat + 0.30 * uAnticipation);
  }

  // 2. Depth-gated Pentimento Shimmer: luminous underpainting echo behind nearer silhouettes.
  float pentAmt = (0.032 + 0.045 * uMid + 0.055 * uTension + 0.045 * uAnticipation)
                * (0.7 + 0.3 * sin(uSceneTime * 0.41 + uCam.x * TAU));
  if (pentAmt > 0.015) {
    vec2 pentOff = vec2(0.006 * sin(uSceneTime * 0.23 + uCam.x * TAU), 0.008 * cos(uSceneTime * 0.19 + uCam.y * TAU));
    vec2 pUv = clamp(uv + pentOff, 0.002, 0.998);
    float pZ = sampleDepthZ(uSplatColor, uSplatDepth, pUv);
    float pentGate = smoothstep(surfZ * 0.88, surfZ * 1.05, pZ);
    vec4 pCol = texture(uSplatColor, pUv);
    vec3 pentSrc = pCol.a > 0.02 ? pCol.rgb / max(pCol.a, 0.02) : vec3(0.0);
    float pentLum = smoothstep(0.24, 0.88, luma(pentSrc)) * pentGate;
    col += mix(pentSrc, lightTint * luma(pentSrc), 0.48) * pentLum * pentAmt;
  }

  // 3. Height-exponential 3D atmospheric twilight mist (world-space anchored).
  float fogAmt = mix(0.14, 0.96, fogParam) * (0.88 + 0.12 * uKick);
  vec3 twilight = mix(vec3(0.036, 0.048, 0.076), rich(uPalette[0], 0.45) * 0.095 + rich(uPalette[1], 0.45) * 0.08, 0.32);
  vec3 fogCol = mix(twilight, lightTint * 0.28, 0.28) + lightTint * 0.18 * lightFall * swell;
  float distNorm = clamp(surfZ / max(uFocusDepth * 2.6, 1.0), 0.0, 3.5);
  float heightFade = smoothstep(0.45, -0.25, rayDir.y);
  float mistTex = texFbm(vec2(wp.x * 2.8 + uSceneTime * 0.014, wp.y * 4.6 - uSceneTime * 0.004));
  float optDepth = (1.0 - exp(-distNorm * distNorm * 0.20)) * (0.35 + 0.65 * smoothstep(0.28, 0.82, mistTex) * heightFade);
  // Keep procedural twilight skies & mirror water crisp on sky-actor scenes (low horizon mist only).
  float skyDamp = (uActorKind == 2)
    ? (1.0 - 0.80 * skyFactor) * smoothstep(-0.22, -0.02, wp.y) * smoothstep(0.24, 0.02, wp.y)
    : (uActorKind == 6 || uActorKind == 7 || uActorKind == 8 || uActorKind == 10 || uActorKind == 11)
      ? (1.0 - 0.78 * skyFactor)
      : 1.0;
  float fogMix = clamp((1.0 - exp(-optDepth * fogAmt * 1.12)) * skyDamp, 0.0, 0.65);
  col = mix(col, fogCol, fogMix);

  // 4. Prepass-accelerated 3D volumetric laser fans & galvo scan sheets with cast shadows
  //    (skipped on Fallen Rex 3D & Megalodon 3D where dedicated volumetric lasers replace the rig).
  float block, scan, sweep, spread;
  vec3 hb;
  float laserOn = (uActorKind == 3 || uActorKind == 4) ? 0.0 : laserGate(uBarTime, uAnticipation, uSinceDrop, uParams[3], uCam, block, hb, scan, sweep, spread);
  if (laserOn > 0.001) {
    float px = 1.25 / max(uViewport.y, 1.0);
    vec3 S = laserRigOrigin(hb, uFocusDepth);
    float pulse = 0.86 + 0.30 * uKickPulse + 0.20 * uBeat + 0.28 * uAnticipation;
    float fogScale = mix(0.65, 1.45, fogParam);
    vec3 air = vec3(0.0);
    vec3 lit = vec3(0.0);

    if (scan < 0.5) {
      int count = 4 + int(floor(hb.y * 2.99));
      for (int i = 0; i < 6; i++) {
        if (i >= count) break;
        vec3 c = uLaserCol.x < 0.0
          ? 0.5 + 0.5 * cos(TAU * (float(i) / float(count) + vec3(0.0, 0.33, 0.67)))
          : uLaserCol;
        vec4 pre = texelFetch(uPrepass, ivec2(i, 0), 0);
        vec3 H = pre.xyz;
        bool hasHit = pre.w > 0.0;
        vec3 d2 = H - S;
        float e = max(dot(d2, d2), 1e-6);
        float beamLen = sqrt(e);
        vec3 beamDir = d2 / beamLen;

        if (hasHit && cov > 0.2) {
          float dh = length(P - H);
          float R = max(0.025, 1.15 * px * max(surfZ, 0.5));
          if (dh < 15.0 * R) {
            float win = smoothstep(15.0 * R, 3.5 * R, dh);
            float spot = smoothstep(R * 1.15, 0.45 * R, dh);
            float ndl = clamp(dot(surfN, -beamDir) * 0.72 + 0.32, 0.12, 1.0);
            float spill = exp(-dh / (4.8 * R)) * ndl * win;
            float halo = exp(-dh / (5.2 * R)) * 0.15 * fogScale * win;
            lit += (c * (spill * (0.16 + 1.8 * albedo) + halo) + mix(c, vec3(1.0), 0.36) * spot * 2.1) * pulse;
          }
        }

        vec3 w0 = uCamPos - S;
        float b = dot(rayDir, d2);
        float cc = dot(rayDir, w0);
        float ff = dot(d2, w0);
        float den = max(e - b * b, 1e-6);
        float tRay = (b * ff - cc * e) / den;
        float ss = clamp((b * tRay + ff) / e, 0.0, 1.0);
        tRay = max(b * ss - cc, 0.0);
        vec3 Xray = uCamPos + rayDir * tRay;
        vec3 Xbeam = S + d2 * ss;
        float dist = length(Xray - Xbeam);
        float zc = max(tRay, 0.25);
        float w = max(px * zc, (0.0022 + 0.0026 * ss) * uFocusDepth);
        float inFront = smoothstep(tSurf + 0.18, tSurf - 0.12, tRay);

        if (dist < 13.0 * w && inFront > 0.001) {
          float core = exp(-sq(dist / max(0.45 * w, px * zc)));
          float body = 0.45 * exp(-sq(dist / (2.4 * w))) + 0.12 * exp(-dist / (6.8 * w));
          vec2 hUv = Xbeam.xy / max(uFocusDepth * 0.7, 0.5) * 2.1 + vec2(uSceneTime * 0.075, -uSceneTime * 0.032) + zc * 0.15;
          float h3 = texFbm(hUv);
          float mist = (0.28 + 1.25 * smoothstep(0.20, 0.82, h3)) * fogScale;
          float phase = clamp(hgPhase(dot(beamDir, -rayDir), 0.72) * 2.0 + 0.35, 0.35, 2.2);
          float divAtten = (1.15 / (1.0 + 0.055 * ss * min(beamLen, 18.0))) * smoothstep(0.0, 0.02, ss);
          vec3 beamLight = mix(c, vec3(1.0), 0.34) * core * (0.26 + 0.78 * mist) * mix(0.65, 1.25, phase)
                         + c * body * mist * phase * 0.92;
          air += beamLight * inFront * divAtten * pulse;
        }
      }
    } else {
      int count = 1 + int(floor(hb.z * 1.99));
      for (int i = 0; i < 2; i++) {
        if (i >= count) break;
        vec3 c = uLaserCol.x < 0.0
          ? 0.5 + 0.5 * cos(TAU * (0.3 * float(i) + hb.x + vec3(0.0, 0.33, 0.67)))
          : uLaserCol;
        vec3 dA, dB, n, uPerp;
        float spanAngle;
        laserScanPlane(i, hb, sweep, uBarTime, uFocusDepth, S, dA, dB, n, uPerp, spanAngle);
        float rowV = (float(i) + 0.5) * 0.5;

        if (cov > 0.2) {
          vec3 vP = P - S;
          float distP = length(vP);
          vec3 dirP = vP / max(distP, 1e-5);
          float uP = fastAtan(dot(dirP, uPerp), dot(dirP, dA)) / max(spanAngle, 1e-4);
          if (uP > -0.02 && uP < 1.02) {
            float fanEdge = smoothstep(0.0, 0.02, uP) * smoothstep(1.0, 0.98, uP);
            float tHitP = texture(uPrepass, vec2(clamp(uP, 0.001, 0.999), rowV)).r;
            float unshadowed = smoothstep(tHitP + 0.35, tHitP + 0.06, distP);
            float sd = dot(vP, n);
            float footprint = px * max(surfZ, 0.5);
            // Guard against depth cliffs (silhouette edges) so scan planes only light true 3D surface crossings.
            float cliff = max(length(dPx), length(dPy));
            float smoothSurf = smoothstep(7.5 * footprint, 2.5 * footprint, cliff);
            float rate = clamp(abs(dot(dPx, n)) + abs(dot(dPy, n)), 0.45 * footprint, 2.5 * footprint);
            float dp = abs(sd) / max(rate * 0.55, 0.45 * footprint);
            if (dp < 12.0 && smoothSurf > 0.01) {
              float lineCore = exp(-sq(dp * 0.95));
              float lineHalo = 0.30 * exp(-dp * 0.48);
              float galvo = 1.0 + 0.85 * (exp(-sq(uP * 14.0)) + exp(-sq((1.0 - uP) * 14.0)));
              lit += (mix(c, vec3(1.0), 0.35) * lineCore * 1.35 + c * lineHalo * (0.25 + 1.1 * albedo))
                   * fanEdge * unshadowed * smoothSurf * galvo * pulse;
            }
          }
        }

        float denom = dot(rayDir, n);
        if (abs(denom) > 1e-4) {
          float tPl = dot(S - uCamPos, n) / denom;
          if (tPl > 0.2 && tPl < tSurf + 0.15) {
            vec3 X = uCamPos + rayDir * tPl;
            vec3 vX = X - S;
            float distX = length(vX);
            vec3 dirX = vX / max(distX, 1e-5);
            float uX = fastAtan(dot(dirX, uPerp), dot(dirX, dA)) / max(spanAngle, 1e-4);
            if (uX > 0.0 && uX < 1.0) {
              float tHitX = texture(uPrepass, vec2(clamp(uX, 0.001, 0.999), rowV)).r;
              float unshadowed = smoothstep(tHitX + 0.20, tHitX - 0.08, distX);
              float inFront = smoothstep(tSurf + 0.15, tSurf - 0.10, tPl);
              float fanEdge = smoothstep(0.0, 0.03, uX) * smoothstep(1.0, 0.97, uX);
              float hSheet = texFbm(X.xy / max(uFocusDepth * 0.65, 0.5) * 2.0 + vec2(uSceneTime * 0.06, -uSceneTime * 0.025));
              float mist = (0.18 + 0.90 * smoothstep(0.24, 0.82, hSheet)) * fogScale;
              float edgeDwell = 0.65 + 1.35 * (exp(-uX * 18.0) + exp(-(1.0 - uX) * 18.0));
              float sheetStr = 0.14 / (1.0 + 0.12 * distX) * (0.35 + 0.65 * abs(denom)) * edgeDwell;
              air += c * sheetStr * mist * fanEdge * unshadowed * inFront * pulse;
            }
          }
        }
      }
    }
    col += softGlow((air + lit) * laserOn, 2.4);
  }

  // 5. Documentary night-photo finish (matches inner.ts depthPhoto, no duplicate vignette).
  col *= 0.96 + 0.08 * uEnergy;
  float l = luma(col);
  col *= mix(vec3(0.94, 0.98, 1.06), vec3(1.04, 1.0, 0.94), smoothstep(0.06, 0.85, l));
  float grain = hash21(gl_FragCoord.xy + fract(uSceneTime * 7.13) * 311.0) - 0.5;
  float grainAmt = (0.016 + 0.026 * sqrt(max(l, 0.0))) * smoothstep(2.4, 0.35, l);
  col = max(col + grain * grainAmt, 0.0);

  outColor = vec4(col, 1.0);
}
`;
