/** Glass Rex: a raymarched T-rex head in early-CGI box-art lighting, shared by a scene and the dino transitions. */

import type { SceneImage, SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * The head as a signed distance volume, baked by tools/model/bake_rex.py from
 * Quaternius' CC0 Animated Dinosaur Pack T-rex. Bind it as a 'linear' image.
 */
export const REX_IMAGE: SceneImage = { url: 'models/rex-head.png', encoding: 'linear' };

/**
 * Self-contained GLSL (every name starts with `dn`). Define DN_TEX (the sampler
 * holding REX_IMAGE) and DN_READY (true once it has loaded) first, set `dnPose`
 * and call `dnRender`; its `squash` (0..1.3) spreads the head on the glass and
 * the transitions pass 0. Head space: snout towards -z, up +y, about 2.9 long;
 * the world camera sits at the origin looking down +z. `glass` is the world z
 * of the screen surface the head squashes flat against.
 */
export const DINO_HEAD = `
struct DinoPose {
  vec3 pos;
  float yaw;
  float pitch;
  float jaw;
  float glass;
};
DinoPose dnPose;
float dnMat;
float dnSquash;
mat3 dnInvRot;
vec2 dnJawCS;

float dnSq(float x) { return x * x; }
vec3 dnRotY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
vec3 dnRotX(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
}
vec3 dnToWorld(vec3 l) { return dnRotY(dnRotX(l, dnPose.pitch), dnPose.yaw); }
vec3 dnToLocal(vec3 w) { return dnInvRot * (w - dnPose.pos); }
vec3 dnRotJaw(vec3 v) { return vec3(v.x, dnJawCS.x * v.y - dnJawCS.y * v.z, dnJawCS.y * v.y + dnJawCS.x * v.z); }
void dnPreparePose() {
  vec3 ex = dnRotX(dnRotY(vec3(1.0, 0.0, 0.0), -dnPose.yaw), -dnPose.pitch);
  vec3 ey = dnRotX(dnRotY(vec3(0.0, 1.0, 0.0), -dnPose.yaw), -dnPose.pitch);
  vec3 ez = dnRotX(dnRotY(vec3(0.0, 0.0, 1.0), -dnPose.yaw), -dnPose.pitch);
  dnInvRot = mat3(ex, ey, ez);
  dnJawCS = vec2(cos(dnPose.jaw), sin(dnPose.jaw));
}
float dnSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float dnCap(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
// The baked volume; these match tools/model/bake_rex.py.
const vec3 DN_LO = vec3(-0.75, -1.1, -1.35);
const vec3 DN_DIM = vec3(60.0, 84.0, 120.0);
const float DN_VOX = 0.025;
const float DN_RANGE = 0.12;
const float DN_COLS = 12.0;
const vec2 DN_ATLAS = vec2(720.0, 840.0);
vec3 dnSlice(vec2 g, float k) {
  vec2 tile = vec2(mod(k, DN_COLS), floor(k / DN_COLS));
  return texture(DN_TEX, (tile * DN_DIM.xy + g + 0.5) / DN_ATLAS).rgb;
}
// Signed distance, teeth, inside of the mouth.
vec3 dnVol(vec3 p) {
  vec3 g = clamp((p - DN_LO) / DN_VOX - 0.5, vec3(0.0), DN_DIM - 1.0);
  float k = floor(g.z);
  vec3 s = mix(dnSlice(g.xy, k), dnSlice(g.xy, min(k + 1.0, DN_DIM.z - 1.0)), g.z - k);
  s.x = (s.x * 2.0 - 1.0) * DN_RANGE;
  return s;
}
float dnBox(vec3 p) {
  vec3 h = DN_DIM * DN_VOX * 0.5;
  vec3 q = abs(p - DN_LO - h) - h;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}
const vec3 DN_HINGE = vec3(0.0, -0.1, 0.6);
const vec3 DN_EYE = vec3(0.5, 0.46, -0.15);
const vec3 DN_NECK0 = vec3(0.0, -0.55, 1.25);
const vec3 DN_NECK1 = vec3(0.0, -2.0, 2.6);
// Where the lips meet; the lower jaw is everything under it in front of the hinge.
float dnLips(float z) { return mix(-0.27, -0.08, smoothstep(-0.25, 0.3, z)) - 0.05 * smoothstep(0.35, 0.6, z); }
vec3 dnSample;
// The point of the unsquashed head that lands on w: from the glass back, the head is spread
// from the snout axis by up to 0.6 * squash (the spread builds up over the 0.5 in front of
// the glass), so a squashing head comes out fat where it meets the glass. squash 0 is the identity.
vec3 dnUnsquash(vec3 w, float squash) {
  float d = w.z - (dnPose.glass - 0.5);
  if (squash <= 0.001 || d <= 0.0) return w;
  vec2 c = (dnPose.pos + dnToWorld(vec3(0.0, -0.05, -1.25 - d))).xy;
  return vec3(c + (w.xy - c) / (1.0 + 0.6 * squash * min(d / 0.5, 1.0)), w.z);
}
// Distances inside the spread zone are shorter by the spread; marching needs that scale.
float dnScale(vec3 w, float squash) {
  float d = w.z - (dnPose.glass - 0.5);
  return squash <= 0.001 || d <= 0.0 ? 1.0 : 1.0 + 0.6 * squash * min(d / 0.5, 1.0);
}
// Materials: 0 skin, 1 lower jaw, 2 teeth, 3 eye, 4 inside of the mouth, 5 pressed on the glass.
float dnHeadRaw(vec3 u) {
  vec3 p = dnToLocal(u);
  vec3 j = dnRotJaw(p - DN_HINGE) + DN_HINGE;
  float neck = dnCap(p, DN_NECK0, DN_NECK1, 0.4, 0.62);
  float boxP = dnBox(p);
  float boxJ = dnBox(j);
  float bound = min(min(boxP, boxJ), neck);
  if (bound > 0.15) {
    dnMat = 0.0;
    return bound - 0.1;
  }
  vec3 up = vec3(1.0, 0.0, 0.0);
  float du = neck;
  float lipCut = p.z < DN_HINGE.z ? dnLips(p.z) - p.y : -1e3;
  if (boxP < neck + 0.12 && lipCut < neck + 0.12) {
    up = dnVol(p);
    float dUp = max(max(up.x, boxP), lipCut);
    du = dnSmin(dUp, neck, 0.12);
  }
  float r = du;
  dnSample = up;
  dnMat = 0.0;
  if (j.z < DN_HINGE.z && boxJ < r) {
    float jawCut = j.y - dnLips(j.z);
    if (jawCut < r) {
      vec3 lo = dnVol(j);
      float dl = max(max(lo.x, boxJ), jawCut);
      if (dl < r) { r = dl; dnSample = lo; dnMat = 1.0; }
    }
  }
  vec3 pm = vec3(abs(p.x), p.yz);
  float eye = length(pm - DN_EYE) - 0.055;
  if (eye < r) { r = eye; dnMat = 3.0; }
  if (dnMat < 2.0 && dnSample.y > 0.5) dnMat = 2.0;
  else if (dnMat < 2.0 && dnSample.z > 0.5) dnMat = 4.0;
  return r;
}
float dnHead(vec3 w) {
  return dnHeadRaw(dnUnsquash(w, dnSquash)) / dnScale(w, dnSquash);
}
float dnMap(vec3 w) {
  float r = dnHead(w);
  float g = dnPose.glass - w.z;
  if (g > r) { r = g; dnMat = 5.0; }
  return r;
}
vec3 dnNormal(vec3 w) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.006;
  return normalize(k.xyy * dnMap(w + k.xyy * e) + k.yyx * dnMap(w + k.yyx * e) + k.yxy * dnMap(w + k.yxy * e) + k.xxx * dnMap(w + k.xxx * e));
}
// rgb and coverage. px: pixel size at unit distance. jank 0..1: faceted
// normals and posterized light, the mid-2000s box-art look.
vec4 dnRender(vec3 ro, vec3 rd, float px, vec3 rim, vec3 fill, float jank, float squash) {
  vec3 oc = ro - dnPose.pos;
  float b = dot(oc, rd);
  if (!(DN_READY)) return vec4(0.0);
  float h = b * b - dot(oc, oc) + 11.0;
  if (h < 0.0) return vec4(0.0);
  dnPreparePose();
  dnSquash = squash;
  float t = max(-b - sqrt(h), 0.0);
  float tmax = -b + sqrt(h);
  float best = 1e9;
  bool hit = false;
  for (int i = 0; i < 72; i++) {
    float d = dnMap(ro + rd * t);
    best = min(best, d / (px * t));
    if (d < 0.0015 * t) { hit = true; break; }
    t += d * 0.95;
    if (t > tmax) break;
  }
  if (!hit) return vec4(0.0, 0.0, 0.0, clamp(2.2 - best, 0.0, 1.0));
  float mat = dnMat;
  vec3 w = ro + rd * t;
  vec3 n = dnNormal(w);
  vec3 ns = normalize(mix(n, normalize(floor(n * 2.5 + 0.5)), jank * 0.8));
  vec3 l = dnToLocal(dnUnsquash(w, dnSquash));
  vec3 lm = vec3(abs(l.x), l.yz);
  vec3 nl = dnInvRot * n;
  float spec = 0.45, shin = 18.0, emit = 0.0;
  vec3 alb;
  if (mat == 2.0) {
    alb = vec3(1.0, 0.93, 0.74);
    spec = 1.2;
    shin = 48.0;
  } else if (mat == 3.0) {
    vec3 e = lm - DN_EYE;
    alb = mix(vec3(1.0, 0.75, 0.05), vec3(1.0, 0.2, 0.02), smoothstep(0.02, 0.08, length(e.yz)));
    alb *= smoothstep(0.012, 0.022, abs(e.z + 0.01 * e.y));
    emit = 1.4;
    spec = 2.0;
    shin = 80.0;
  } else if (mat == 4.0) {
    alb = vec3(0.65, 0.08, 0.16);
    spec = 0.9;
    shin = 36.0;
  } else {
    float sc = sin(l.x * 41.0) * sin(l.y * 43.0) * sin(l.z * 39.0);
    alb = vec3(0.24, 0.6, 0.12) * (0.85 + 0.25 * sc);
    float stripe = step(0.55, fract(l.z * 2.6 + 0.25 * sin(l.x * 7.0))) * smoothstep(0.15, 0.45, l.y);
    alb = mix(alb, vec3(0.08, 0.22, 0.06), stripe * 0.7);
    alb = mix(alb, vec3(0.8, 0.68, 0.36), smoothstep(-0.3, -0.75, nl.y) * (mat == 1.0 ? 1.0 : step(-0.3, -l.y)));
    if (mat == 5.0) {
      float pen = clamp(-dnHead(w) * dnScale(w, dnSquash) / 0.06, 0.0, 1.0);
      alb = mix(alb * 0.35, mix(alb, vec3(0.84, 0.8, 0.68), 0.5), pen);
      spec = 1.2;
      shin = 60.0;
    }
  }
  vec3 L1 = normalize(vec3(-0.5, 0.75, -0.45));
  vec3 L2 = normalize(vec3(0.6, 0.35, 0.75));
  vec3 L3 = normalize(vec3(0.2, -0.8, -0.3));
  float dif = max(dot(ns, L1), 0.0);
  dif = mix(dif, floor(dif * 4.0 + 0.5) / 4.0, jank);
  vec3 wao = w + n * 0.2;
  float occ = clamp(0.25 + 0.75 * dnMap(wao) * dnScale(wao, dnSquash) / 0.2, 0.0, 1.0);
  vec3 col = alb * (vec3(1.35, 1.12, 0.85) * dif + fill * 0.45 * max(dot(ns, L3), 0.0) + 0.1) * occ;
  float fres = pow(max(1.0 - max(dot(-rd, n), 0.0), 1e-6), 3.0);
  col += rim * fres * (0.8 + 1.4 * max(dot(ns, L2), 0.0)) * (0.4 + 0.6 * occ);
  col += vec3(1.0) * spec * pow(max(dot(ns, normalize(L1 - rd)), 1e-6), shin) * occ * 1.4;
  col += alb * emit;
  col *= smoothstep(0.0, 0.18, dot(-rd, n));
  return vec4(col, 1.0);
}
`;

/**
 * Glass Rex: a giant T-rex head behind the LED wall headbangs into the glass
 * on every beat: it rears up roaring, lunges, snaps its jaws shut on the beat
 * and splats its snout flat and wide on the screen and springs back; the hit
 * that opens a bar is the harder one and stays down longer. The screen cracks
 * where it hit and the cracks of the last four beats linger. Backdrop:
 * box-art sunburst, lava horizon and a neon grid floor. No post bloom.
 * Params: lunge, cracks, jank.
 */
const GLASS_REX = `${COMMON}
#define DN_TEX iChannel1
#define DN_READY (iChannelResolution[1].x > 0.0)
${DINO_HEAD}
const float GR_F = 1.6;
const float GR_GLASS = 1.75;
// Where the snout hits the glass on beat k (centered coordinates).
vec2 grAim(float k) {
  vec2 h = hash22(vec2(k * 1.37, floor(uCam.x * 97.0)));
  float asp = iResolution.x / iResolution.y;
  return vec2((h.x < 0.5 ? -1.0 : 1.0) * (0.05 + 0.13 * fract(h.x * 7.3)) * asp, -0.16 + 0.24 * h.y);
}
// 1 on the beat (impact), recoils fast, winds back up through the beat.
float grLunge(float ph) {
  return max(pow(max(smoothstep(0.45, 1.0, ph), 1e-6), 3.0), exp(-ph * 9.0));
}
float grSquash;
float grBar;
// Squash on the glass, its spring-back and the bar accent of the beat being hit.
void grPose(float bt, float reach) {
  float n = floor(bt);
  float ph = fract(bt);
  float c = grLunge(ph);
  // This beat opened a bar when the downbeat pulse, undone by its decay since the beat, is still high.
  grBar = step(0.5, uDownbeat * exp(ph * 60.0 / (0.2 * max(uBpm, 20.0))));
  grSquash = max(smoothstep(0.92, 1.0, ph), 1.0 - smoothstep(0.06, mix(0.2, 0.32, grBar), ph)) * mix(1.0, 1.3, grBar);
  vec2 s = mix(grAim(n), grAim(n + 1.0), smoothstep(0.2, 0.8, ph));
  dnPose.yaw = clamp(s.x * 4.0, -1.0, 1.0) * (1.0 - 0.45 * c);
  dnPose.pitch = 0.32 * smoothstep(0.2, 0.65, ph) * (1.0 - smoothstep(0.8, 1.0, ph)) - 0.15 * c;
  dnPose.jaw = 0.05 + 0.72 * smoothstep(0.12, 0.5, ph) * (1.0 - smoothstep(0.86, 0.99, ph));
  dnPose.glass = GR_GLASS;
  // Squashing, the head is held on the glass and pushed on until the snout is pressed 0.04 into it.
  float zt = GR_GLASS - 0.06 + (1.0 - max(c, grSquash)) * reach - grSquash * 0.04;
  dnPose.pos = vec3(s * zt / GR_F, zt) - dnToWorld(vec3(0.0, -0.05, -1.25));
}
// Spider crack around c on the glass; age in beats.
float grCrack(vec2 q, vec2 c, float seed, float age, float px) {
  vec2 v = q - c;
  float r = length(v);
  float a = fastAtan(v.y, v.x);
  float grow = smoothstep(0.0, 0.08, age);
  float jag = (gnoise(vec2(r * 22.0, seed * 7.0)) - 0.5) * 0.5;
  float lines = 0.0;
  float reach = 0.0;
  for (int i = 0; i < 9; i++) {
    float fi = float(i);
    float h = hash11(fi * 3.7 + seed * 11.0);
    float ang = TAU * (fi + 0.7 * h) / 9.0;
    float len = (0.08 + 0.3 * hash11(fi + seed * 5.3)) * grow;
    float da = a + jag - ang;
    float dist = r * abs(sin(da));
    float on = step(0.0, cos(da)) * smoothstep(len, len * 0.6, r);
    lines = max(lines, on * smoothstep(1.6 * px, 0.0, dist - 0.0004 * (1.0 - r / max(len, 1e-3))));
    reach = max(reach, len);
  }
  for (int k = 0; k < 2; k++) {
    float R = (0.035 + 0.05 * float(k)) * (1.0 + 0.25 * gnoise(vec2(a * 2.0, seed + float(k))));
    float seg = step(0.35, gnoise(vec2(a * 4.0, seed * 3.0 + float(k))));
    lines = max(lines, seg * grow * step(R, reach) * smoothstep(1.4 * px, 0.0, abs(r - R)));
  }
  return lines + 0.6 * exp(-r * r * 2500.0) * grow;
}
vec3 grBackdrop(vec2 q) {
  vec3 deep = vec3(0.04, 0.01, 0.1) + rich(uPalette[3], 0.6) * 0.06;
  vec3 hot = mix(vec3(1.25, 0.38, 0.08), rich(uPalette[0], 0.8), 0.35);
  vec2 c = q - vec2(0.0, -0.06);
  float r = length(c);
  vec3 col = mix(hot * 0.85, deep, smoothstep(0.0, 0.8, r));
  float rays = pow(max(0.5 + 0.5 * sin(fastAtan(c.y, c.x) * 14.0 + 0.12 * uSceneTime + 0.35 * uFlow), 1e-6), 6.0);
  col += hot * rays * 0.4 * smoothstep(0.95, 0.1, r) * (0.7 + 0.5 * uKickPulse);
  float hz = -0.12;
  float ridge = hz + 0.07 * fbm3(vec2(q.x * 3.0, 1.7)) + 0.05 * exp(-dnSq((q.x + 0.45) * 6.0));
  col = mix(col, vec3(0.05, 0.015, 0.06) + hot * 0.25 * smoothstep(ridge - 0.08, ridge, q.y), step(q.y, ridge));
  if (q.y < hz) {
    float dz = 0.3 / (hz - q.y + 0.015);
    vec2 g = vec2(q.x * dz, dz + 0.6 * uSceneTime + 1.2 * uFlow);
    vec2 fw = fwidth(g);
    vec2 gd = 0.5 - abs(fract(g) - 0.5);
    float line = max(1.0 - smoothstep(0.0, 1.5 * fw.x, gd.x), 1.0 - smoothstep(0.0, 1.5 * fw.y, gd.y));
    vec3 neon = mix(vec3(1.0, 0.2, 0.9), rich(uPalette[1], 0.9), 0.4) * 1.4;
    col = mix(vec3(0.02, 0.0, 0.04), col * 0.3, smoothstep(hz - 0.1, hz, q.y));
    col += neon * line * smoothstep(-0.5, hz - 0.01, q.y) * (0.6 + 0.6 * uKickPulse) / (1.0 + 0.05 * dz);
  }
  vec2 fl = q - vec2(-0.6, 0.36);
  col += vec3(1.0, 0.9, 0.7) * (0.6 * exp(-length(fl) * 9.0) + 0.5 * exp(-abs(fl.y) * 160.0) * exp(-abs(fl.x) * 2.5));
  for (int i = 1; i <= 3; i++) {
    vec2 gp = q + vec2(-0.6, 0.36) * (0.5 * float(i) - 0.4);
    col += hot * 0.12 * smoothstep(0.05 * float(i), 0.04 * float(i), length(gp));
  }
  return col;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 q = centered(fragCoord);
  float px = 1.0 / iResolution.y;
  float bt = uBeatTime;
  float ph = fract(bt);
  float reach = mix(0.8, 2.2, uParams[0]);
  float jolt = exp(-ph * 10.0);
  grPose(bt, reach);
  vec2 shake = (hash22(vec2(floor(uSceneTime * 40.0), 3.0)) - 0.5) * 0.025 * jolt * uParams[0] * (1.0 + 0.6 * grBar);
  q += shake;
  vec3 col = grBackdrop(q);
  vec3 rim = mix(vec3(0.3, 0.9, 1.4), rich(uPalette[2], 0.9) * 1.3, 0.4);
  vec3 fill = mix(vec3(0.9, 0.2, 1.0), rich(uPalette[1], 0.8), 0.4);
  vec4 dino = dnRender(vec3(0.0), normalize(vec3(q, GR_F)), px / GR_F, rim, fill, uParams[2], grSquash);
  col = mix(col, dino.rgb, dino.a);

  float cracks = 0.0;
  float fog = 0.0;
  for (int k = 0; k < 4; k++) {
    float m = floor(bt) - float(k);
    float age = bt - m;
    vec2 c = grAim(m);
    if (dot(q - c, q - c) > 0.2) continue;
    float fade = exp(-age * 0.55) * uParams[1] * 1.6;
    cracks = max(cracks, grCrack(q, c, m, age, px) * fade);
    fog += exp(-dot(q - c, q - c) * 60.0) * exp(-age * 2.0) * 0.3;
  }
  col = mix(col, vec3(0.75, 0.85, 0.95), min(fog, 0.6));
  col = col * (1.0 - 0.5 * cracks) + vec3(1.1, 1.15, 1.25) * cracks * 0.9;
  float glare = smoothstep(0.03, 0.0, abs(q.x * 0.6 + q.y - 0.32)) + 0.5 * smoothstep(0.012, 0.0, abs(q.x * 0.6 + q.y - 0.4));
  col += vec3(0.6, 0.7, 0.8) * glare * 0.08;
  col *= 0.85 + 0.25 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

export const DINO_SCENES: SceneSpec[] = [
  {
    id: 'glass-rex',
    name: 'Glass Rex',
    tags: ['GROOVE', 'DROP', 'PEAK'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    bloom: 0,
    exposure: 1.6,
    params: [param('Lunge', 0.6), param('Cracks', 0.6), param('Jank', 0.7)],
    images: [REX_IMAGE],
    source: GLASS_REX,
  },
];
