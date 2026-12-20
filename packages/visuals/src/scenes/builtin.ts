import type { SceneSpec } from '../engine/showState';
import { BLOOM_SCENES } from './bloom';
import { EXTRA_SCENES } from './extra';
import { FOSSIL_SCENES } from './fossil';
import { INNER_SCENES } from './inner';
import { COMMON, param } from './lib';
import { REX_SET_SCENES } from './rexSet';
import { SHOWROOM_SCENES } from './showroom';
import { STYLE_SCENES } from './styles';

/** Domain-warped gradient-noise clouds with a star layer. Params: scale, drift. */
const NEBULA = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float scale = mix(0.8, 2.8, uParams[0]);
  float t = (uSceneTime + 1.5 * uFlow) * mix(0.01, 0.09, uRateParams.y);
  vec2 q = p * scale * (1.0 - 0.05 * uKickPulse) + uCam.xy * 37.0;
  vec2 w = vec2(fbm(q + vec2(0.0, t)), fbm(q + vec2(5.2, 1.3) - t));
  vec2 w2 = vec2(fbm3(q + 2.5 * w + vec2(1.7, 9.2) + 0.7 * t), fbm3(q + 2.5 * w + vec2(8.3, 2.8) - 0.6 * t));
  float n = fbm(q + 2.2 * w2);
  float cloud = smoothstep(0.3, 0.72, n);
  vec3 col = mix(rich(uPalette[0], 0.7) * 0.12, rich(uPalette[1], 0.7) * 1.05, cloud);
  col = mix(col, rich(uPalette[2], 0.6) * 1.1, smoothstep(0.4, 0.75, w2.x) * cloud * 0.8);
  col += uPalette[3] * smoothstep(0.6, 0.85, n) * (0.5 + 1.4 * uAir + 0.5 * uBeat);

  vec2 g = p * 64.0 + uCam.z * 50.0;
  vec2 h = hash22(floor(g));
  float star = smoothstep(0.09, 0.0, length(fract(g) - 0.5 - (h - 0.5) * 0.7)) * step(0.9, h.x);
  star *= 0.5 + 0.5 * sin(uSceneTime * (1.0 + 3.0 * h.y) + h.y * 40.0);
  col += vec3(1.3) * star * (1.0 - 0.8 * cloud);

  col *= 0.85 + 0.35 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Mirrored line pattern with trails. The trail is the previous frame, pulled
 * outwards and faded by elapsed time (not per frame), combined with max() so
 * the picture can never accumulate beyond the fresh light. Params: wedges, trail.
 */
const KALEIDO = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = centered(fragCoord);
  float dt = min(iTimeDelta, 0.05);
  float wedges = 3.0 + floor(uParams[0] * 9.0 + 0.5);
  float r = length(p);
  float ang = fastAtan(p.y, p.x) + uBarTime * TAU / 16.0 + uCam.x * TAU;
  float seg = TAU / wedges;
  ang = abs(mod(ang, seg) - seg * 0.5);
  vec2 q = vec2(cos(ang), sin(ang)) * r;

  float t = uSceneTime * 0.5 + 1.5 * uFlow;
  float l1 = sin(q.y * 34.0 - t * 2.0 + q.x * 9.0);
  float l2 = sin(q.x * 21.0 + t * 1.3 - r * 13.0 + uCam.y * 9.0);
  float lines = smoothstep(0.9, 1.0, l1) + 0.7 * smoothstep(0.95, 1.0, l2);
  float dots = smoothstep(0.035, 0.0, abs(length(q - vec2(0.3 + 0.1 * sin(t), 0.0)) - 0.05 - 0.04 * uKickPulse));
  vec3 fresh = pal(r * 1.3 - uBeatTime * 0.0625 + q.y * 2.0) * (lines + dots) * (0.45 + 1.2 * uBeat + 0.5 * uMid);
  fresh *= smoothstep(0.0, 0.08, r);

  vec2 c = (uv - 0.5) * rot(0.25 * dt) * exp(-(0.5 + 1.2 * uKickPulse) * dt);
  vec3 prev = texture(iChannel0, c + 0.5).rgb;
  float tau = mix(0.08, 1.2, uParams[1]) * (1.0 + 0.5 * uAir);
  prev *= exp(-dt / tau);
  prev = mix(prev, prev.gbr, 1.0 - exp(-dt * 0.8));
  outColor = vec4(max(fresh, prev), 1.0);
}`;

/**
 * Liquid chrome: the iterated sine warp is a height field, lit as a mirror
 * surface reflecting a palette-coloured studio, with a ripple running out from
 * the centre on every beat. Params: warp, scale.
 */
const PLASMA = `${COMMON}
float chromeHeight(vec2 p, vec2 centre, float t, float warp, float ripple) {
  float r = length(p - centre);
  for (int i = 1; i < 5; i++) {
    float fi = float(i);
    p += warp / fi * vec2(sin(fi * p.y + t + 0.3 * fi), cos(fi * p.x - t * 0.8 + 1.7 * fi));
  }
  float h = 0.5 + 0.25 * sin(p.x + p.y + t * 0.5) + 0.25 * sin((p.x - p.y) * 0.7 + t * 0.3);
  float age = fract(uBeatTime);
  float front = (r - 3.2 * age) * 2.2;
  return h + ripple * exp(-2.5 * age - front * front) * sin(front * 4.0);
}
vec3 studio(vec3 r, float t) {
  float band = smoothstep(0.35, 0.95, sin(r.y * 4.0 + r.x * 1.5 + t));
  float strip = smoothstep(0.86, 1.0, sin(r.x * 6.0 - r.y * 2.0 - t * 0.7));
  vec3 col = rich(pal(r.x * 0.3 + r.y * 0.22 + 0.06 * t), 0.6) * (0.3 + 1.0 * band);
  return col + uPalette[3] * strip * 1.0;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p0 = centered(fragCoord);
  float scale = mix(1.5, 4.5, uParams[1]) * (1.0 + 0.35 * uTension);
  vec2 p = p0 * scale + uCam.yz * 9.0;
  vec2 centre = uCam.yz * 9.0;
  float t = uSceneTime * 0.3 + 1.4 * uRise + 0.5 * uFlow + uCam.x * 20.0;
  float warp = mix(0.25, 1.4, uParams[0]);
  float ripple = 0.1 * smoothstep(0.1, 0.5, uEnergy);
  float e = 2.0 * scale / iResolution.y;
  float h = chromeHeight(p, centre, t, warp, ripple);
  float hx = chromeHeight(p + vec2(e, 0.0), centre, t, warp, ripple) - h;
  float hy = chromeHeight(p + vec2(0.0, e), centre, t, warp, ripple) - h;
  vec3 n = normalize(vec3(-vec2(hx, hy) / e * 0.55 * sqrt(scale), 1.0));
  vec3 v = normalize(vec3(-p0 * 0.6, 1.0));
  vec3 refl = reflect(-v, n);
  float fres = pow(max(1.0 - max(dot(n, v), 0.0), 1e-6), 3.0);

  vec3 col = studio(refl, t * 0.6) * (0.55 + 0.9 * fres);
  col *= mix(vec3(1.0), 0.35 + 1.3 * pal(h * 1.1 + 0.4 * n.x + 0.04 * t), 0.55);
  float la = uBarTime * TAU / 4.0 + uCam.x * TAU;
  vec3 l1 = normalize(vec3(cos(la), sin(la), 0.9));
  vec3 l2 = normalize(vec3(-sin(la * 0.5), 0.6 * cos(la * 0.5), 0.7));
  float spec = pow(max(dot(refl, l1), 1e-6), 48.0) + 0.6 * pow(max(dot(refl, l2), 1e-6), 24.0);
  col += mix(uPalette[2], uPalette[3], 0.7) * spec * (0.9 + 1.2 * uBeat + 1.4 * uTension);
  col *= 0.5 + 0.5 * smoothstep(0.05, 0.85, h);
  col *= 1.1 + 0.35 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

/**
 * Raymarched faceted tunnel along a winding path (at most 48 steps). The camera
 * passes one light ring per beat; a chase light runs ahead on each beat
 * and tension twists the facets. Params: twist, panels.
 */
const TUNNEL = `${COMMON}
vec2 tunnelPath(float z) {
  return vec2(1.1 * sin(z * 0.09) + 0.5 * sin(z * 0.043 + 1.3), 0.7 * cos(z * 0.071 + 0.6));
}
float tunnelWall(vec3 q, float n, float twist) {
  vec2 l = q.xy - tunnelPath(q.z);
  float s = TAU / n;
  float a = mod(fastAtan(l.y, l.x) + twist * q.z + 0.5 * s, s) - 0.5 * s;
  return 1.0 - length(l) * cos(a);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float n = floor(mix(4.0, 10.0, uParams[1]) + 0.5);
  float twist = (uParams[0] - 0.5) * 0.5 + 0.12 * uTension;
  float camZ = uBeatTime * 2.0 + 2.5 * uRise + floor(uCam.z * 64.0) * 4.0;
  vec3 ro = vec3(tunnelPath(camZ), camZ);
  vec3 ta = vec3(tunnelPath(camZ + 4.0), camZ + 4.0);
  vec3 f = normalize(ta - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), f));
  vec3 up = cross(f, rt);
  p *= rot(0.3 * sin(uBarTime * TAU / 8.0 + uCam.x * TAU) + 0.03 * uKickPulse);
  vec3 rd = normalize(p.x * rt + p.y * up + 0.6 * f);

  float t = 0.0;
  float hit = 0.0;
  for (int i = 0; i < 48; i++) {
    float d = tunnelWall(ro + rd * t, n, twist);
    if (d < 0.003 * (1.0 + t)) {
      hit = 1.0;
      break;
    }
    t += d * 0.8;
    if (t > 60.0) break;
  }

  vec3 q = ro + rd * t;
  vec2 l = q.xy - tunnelPath(q.z);
  float s = TAU / n;
  float af = (fastAtan(l.y, l.x) + twist * q.z) / s + 0.5;
  float face = mod(floor(af), n);
  float u = fract(af);
  float zc = q.z * 0.5;
  float zi = floor(zc);
  float zf = fract(zc);
  float e = min(min(u, 1.0 - u), min(zf, 1.0 - zf));
  float h = hash21(vec2(face, zi));

  float ringId = floor(zc + 0.5);
  float dz = min(zf, 1.0 - zf) * 2.0;
  float rel = q.z - camZ;
  float chase = exp(-0.35 * abs(rel - 30.0 * fract(uBeatTime)));
  vec3 ringTone = pal(ringId * 0.13 + 0.3);
  float ringPower = 0.9 + 2.2 * chase + 1.2 * uKickPulse * exp(-max(rel, 0.0) * 0.12) + 0.8 * uTension;

  float brushed = 0.55 + 0.45 * hash21(vec2(face * 7.0 + floor(u * 24.0), zi));
  vec3 surf = uPalette[0] * 0.02 + ringTone * exp(-dz * 1.3) * ringPower * 0.45 * brushed;
  float lit = step(0.74 - 0.3 * uEnergy, fract(h + floor(uBeatTime) * 0.37));
  surf += pal(zi * 0.07 + h * 0.3) * lit * smoothstep(0.06, 0.12, e) * (0.5 + 1.0 * uBeat);
  surf *= 0.35 + 0.65 * smoothstep(0.0, 0.05, e);
  surf += ringTone * smoothstep(0.1, 0.04, dz) * ringPower * 1.6;
  surf += pal(zi * 0.07 + 0.55) * smoothstep(0.03, 0.0, min(u, 1.0 - u)) * (0.12 + 0.5 * uTension + 0.4 * chase);

  vec3 haze = mix(uPalette[0], uPalette[1], 0.5) * (0.05 + 0.08 * uEnergy);
  vec3 col = mix(haze, surf, hit * exp(-t * 0.05));
  vec3 far = vec3(tunnelPath(camZ + 28.0), camZ + 28.0) - ro;
  vec2 fp = vec2(dot(far, rt), dot(far, up)) / dot(far, f) * 0.6;
  col += uPalette[3] * (0.04 + 0.35 * uTension + 0.25 * uKickPulse) / (1.0 + 70.0 * dot(p - fp, p - fp));
  outColor = vec4(col, 1.0);
}`;

/**
 * Ridgeline: stacked terrain profiles with hidden-line occlusion, one row per
 * beat towards the camera; the kick lifts the central massif and a highlight
 * runs through the rows. Params: height, detail.
 */
const RIDGELINE = `${COMMON}
const float HORIZON = 0.2;
float ridgeY(float x, float z, float id, float amp, float detail, float sway, out float massif) {
  float xw = x * z * 1.15;
  vec2 np = vec2((xw + sway) * detail, id * 0.37) + uCam.yz * 40.0;
  float n1 = 0.65 * gnoise(np) + 0.35 * gnoise(np * 2.3 + 17.0);
  massif = exp(-xw * xw * 0.12);
  float reach = smoothstep(0.6, 2.6, z);
  float hgt = amp * reach * smoothstep(0.3, 0.8, n1) * (0.3 + 0.9 * massif);
  hgt += amp * 0.4 * reach * uKickPulse * massif * smoothstep(0.35, 0.6, n1);
  hgt += 0.03 * uAir * sin(xw * 23.0 + id * 5.0 + uSceneTime * 6.0) * massif;
  return HORIZON + (hgt - 1.0) / z * 0.62;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  const float N = 20.0;
  vec2 p = centered(fragCoord);
  p *= rot(0.05 * sin(uBarTime * TAU / 8.0 + uCam.x * TAU));
  float dpx = dFdx(p.x);
  float px = 1.0 / iResolution.y;
  float amp = mix(0.5, 1.5, uParams[0]) * (0.6 + 0.5 * uEnergy);
  float detail = mix(0.3, 1.0, uParams[1]);
  float fs = fract(uBeatTime);
  float base = floor(uBeatTime);
  float sway = 2.0 * sin(uBarTime * TAU / 16.0 + uCam.y * TAU);

  vec3 hazeTone = mix(uPalette[1], uPalette[2], 0.5);
  float up = max(p.y - HORIZON, 0.0);
  vec3 sky = mix(hazeTone * 0.2, rich(uPalette[0], 0.5) * 0.03, smoothstep(0.0, 0.45, up));
  sky += mix(uPalette[2], uPalette[3], 0.5) * exp(-length(p - vec2(0.0, HORIZON + 0.04)) * 5.0) * (0.35 + 0.35 * uEnergy + 0.3 * uBeat);

  // Nearest row first: what a row covers hides every row behind it, so stop once covered.
  float sweep = N * fract(uBeatTime * 0.25);
  vec3 col = vec3(0.0);
  float cover = 1.0;
  for (int i = 19; i >= 0; i--) {
    float fi = float(i);
    float k = fi + fs;
    float show = smoothstep(0.0, 3.0, k) * smoothstep(N, N - 1.0, k);
    if (show <= 0.0) continue;
    float id = fi - base;
    float z = 0.6 + (N - k) * 0.3;
    float w = (1.0 + 2.2 / z) * px;
    // Highest this row can reach; a pixel well above it gets neither body nor line.
    float reach = smoothstep(0.6, 2.6, z);
    float top = HORIZON + (amp * reach * (1.2 + 0.4 * max(uKickPulse, 0.0)) + 0.03 * abs(uAir) - 1.0) / z * 0.62;
    if (p.y - top > 16.0 * w + px) continue;
    float massif;
    float yl = ridgeY(p.x, z, id, amp, detail, sway, massif);
    float fog = exp(-z * 0.16);
    vec3 tone = pal(id * 0.045 + 0.3);
    float below = smoothstep(1.0, -1.0, (p.y - yl) * iResolution.y) * show;
    vec3 body = mix(hazeTone * 0.2, uPalette[0] * 0.015 + tone * 0.3 * exp(-(yl - p.y) * 5.0 * z), fog);
    vec3 add = body * below;
    float dy = abs(p.y - yl);
    if (dy < 16.0 * w) {
      float massif1;
      float slope = (ridgeY(p.x + dpx, z, id, amp, detail, sway, massif1) - yl) * iResolution.y;
      float line = smoothstep(w, w * 0.3, dy / sqrt(1.0 + slope * slope));
      float bright = 0.7 + 1.6 * exp(-0.7 * abs(k - sweep)) + 1.3 * uKickPulse * massif * smoothstep(N * 0.3, N, k) + 0.8 * uTension;
      add += mix(tone, uPalette[3], 0.25) * line * bright * show * mix(0.35, 1.0, fog);
    }
    col += cover * add;
    cover *= 1.0 - below;
    if (cover < 1e-3) break;
  }
  outColor = vec4(col + cover * sky, 1.0);
}`;

/**
 * A city of light columns seen from a low flight, two columns per beat. Column
 * height follows the band envelopes from kick (centre) to air (edges); every
 * beat sends a wave outwards. Exact grid traversal, at most 56 cells per ray.
 * Params: height, spread.
 */
const BLOCKS = `${COMMON}
vec2 columnHeight(vec2 c, float camZ, float peak) {
  vec2 rel = c + 0.5 - vec2(0.0, camZ);
  float b = clamp(abs(rel.x) / mix(5.0, 16.0, uParams[1]), 0.0, 1.0) * 3.0;
  float low = mix(uKickPulse, uMid, smoothstep(0.0, 1.0, b));
  float high = mix(uSnare, uAir, smoothstep(2.0, 3.0, b));
  float level = mix(low, high, smoothstep(1.0, 2.0, b));
  float h = hash21(c);
  float wobble = 0.55 + 0.45 * sin(h * TAU + uBeatTime * PI * 0.5);
  float age = fract(uBeatTime);
  float wave = exp(-0.5 * abs(length(rel - vec2(0.0, 6.0)) - 22.0 * age) - 2.0 * age) * smoothstep(0.1, 0.5, uEnergy);
  float skyline = gnoise(c * 0.17 + uCam.yz * 30.0) * smoothstep(0.35, 0.7, gnoise(c * 0.06 + 40.0));
  float lift = clamp(0.25 * h * h * (0.3 + uEnergy) + 0.7 * skyline + 0.7 * level * wobble + 0.5 * wave, 0.0, 1.0);
  return vec2(0.12 + peak * lift, clamp(0.3 * skyline + 0.9 * level * wobble + wave, 0.0, 1.0));
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  const float GAP = 0.07;
  vec2 p = centered(fragCoord);
  float peak = mix(1.5, 3.5, uParams[0]);
  float camZ = uBeatTime * 2.0;
  float swing = uBarTime * TAU / 8.0 + uCam.x * TAU;
  vec3 ro = vec3(0.0, peak + 1.5 + 0.3 * sin(swing * 0.5), camZ);
  vec3 f = normalize(vec3(0.35 * sin(swing), -0.42 + 0.06 * cos(swing), 1.0));
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), f));
  vec3 up = cross(f, rt);
  p *= rot(0.08 * sin(swing * 0.5));
  vec3 rd = normalize(p.x * rt + p.y * up + 0.95 * f);
  rd += 1e-4 * step(abs(rd), vec3(1e-4));

  vec3 hazeTone = mix(uPalette[1], uPalette[2], 0.5);
  float skyGlow = exp(-abs(rd.y + 0.02) * 9.0);
  vec3 sky = rich(uPalette[0], 0.5) * 0.03 + hazeTone * skyGlow * (0.22 + 0.25 * uEnergy + 0.2 * uBeat);
  vec3 col = sky;

  if (rd.y < 0.0) {
    vec2 cell = floor(ro.xz);
    vec2 rs = sign(rd.xz);
    vec2 ird = 1.0 / abs(rd.xz);
    vec2 side = (rs * (cell - ro.xz) + 0.5 + 0.5 * rs) * ird;
    vec3 m = 1.0 / rd;
    float t = 0.0;
    float hit = 0.0;
    vec3 nrm = vec3(0.0);
    vec2 info = vec2(0.0);
    float tGround = -ro.y / rd.y;
    // The ray descends, so it can only meet a column in a cell it leaves below the tallest one.
    float tTop = (ro.y - 0.12 - peak) / -rd.y;
    for (int i = 0; i < 56; i++) {
      float tExit = min(side.x, side.y);
      if (tExit >= tTop) {
        vec2 hh = columnHeight(cell, camZ, peak);
        vec3 bc = vec3(cell.x + 0.5, hh.x - 20.0, cell.y + 0.5);
        vec3 nn = m * (ro - bc);
        vec3 kk = abs(m) * vec3(0.5 - GAP, 20.0, 0.5 - GAP);
        vec3 t1 = -nn - kk;
        vec3 t2 = -nn + kk;
        float tN = max(max(t1.x, t1.y), t1.z);
        float tF = min(min(t2.x, t2.y), t2.z);
        if (tN < tF && tF > 0.0 && tN < tExit) {
          hit = 1.0;
          t = max(tN, 0.0);
          nrm = step(t1.yzx, t1.xyz) * step(t1.zxy, t1.xyz);
          info = hh;
          break;
        }
      }
      if (tGround < tExit) {
        hit = 2.0;
        t = tGround;
        break;
      }
      vec2 mask = side.x < side.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      side += mask * ird;
      cell += mask * rs;
      t = tExit;
      if (t > 60.0) break;
    }
    if (hit > 0.5) {
      vec3 q = ro + rd * t;
      vec3 surf;
      if (hit > 1.5) {
        surf = hazeTone * 0.02;
      } else {
        vec3 tone = ramp(info.x / (peak + 0.12));
        vec2 uv = abs(fract(q.xz) - 0.5) / (0.5 - GAP);
        float level = info.y;
        if (nrm.y > 0.5) {
          float rim = smoothstep(0.8, 0.97, max(uv.x, uv.y));
          surf = tone * (0.12 + 1.2 * level) + mix(tone, uPalette[3], 0.5) * rim * (0.6 + 2.0 * level);
        } else {
          float dy = info.x - q.y;
          float corner = smoothstep(0.9, 1.0, nrm.x > 0.5 ? uv.y : uv.x);
          float shade = nrm.x > 0.5 ? 0.6 : 1.0;
          surf = tone * shade * (0.03 + (0.25 + 1.3 * level) * exp(-dy * mix(3.5, 1.2, level)));
          surf += mix(tone, uPalette[3], 0.5) * smoothstep(0.05, 0.0, dy) * (0.5 + 1.6 * level);
          surf += tone * corner * 0.12;
        }
      }
      col = mix(sky, surf, exp(-t * 0.045));
    }
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Gyroscope of glowing tori marched as emissive volume (at most 48 steps).
 * The rings tumble freely; rising tension spins them up and pulls them into
 * one plane while the core ignites. Params: rings, segments.
 */
const RISER_RINGS = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p += uTension * uTension * 0.01 * (hash22(vec2(floor(uSceneTime * 30.0), 3.0)) - 0.5);
  p *= rot(0.2 * sin(uBarTime * TAU / 8.0 + uCam.y * TAU));
  float n = floor(mix(3.0, 6.0, uParams[0]) + 0.5);
  float segs = floor(mix(0.0, 10.0, uParams[1]) + 0.5);
  float spin = uSceneTime * 0.35 + 1.8 * uRise + uCam.x * 10.0;
  float lock = smoothstep(0.5, 1.0, uTension);
  float amp = mix(1.35, 0.1, lock);
  vec3 ro = vec3(0.0, 0.0, -3.7 + 0.5 * uTension);
  vec3 rd = normalize(vec3(p, 1.25));

  float r = length(p);
  vec3 col = uPalette[0] * 0.04 * (1.0 - 0.6 * r);
  float dc = length(cross(ro, rd));
  col += mix(uPalette[2], uPalette[3], uTension) * exp(-dc * mix(10.0, 5.0, uTension)) * (0.25 + 1.0 * uTension * uTension + 0.5 * uKickPulse);

  mat3 frame[6];
  vec3 tint[6];
  for (int k = 0; k < 6; k++) {
    float fk = float(k);
    float a1 = amp * sin(spin * (0.9 + 0.23 * fk) + fk * 1.7);
    float a2 = amp * cos(spin * (0.7 + 0.17 * fk) + fk * 2.9);
    float c1 = cos(a1), s1 = sin(a1), c2 = cos(a2), s2 = sin(a2);
    frame[k] = mat3(c2, 0.0, s2, 0.0, 1.0, 0.0, -s2, 0.0, c2) * mat3(1.0, 0.0, 0.0, 0.0, c1, -s1, 0.0, s1, c1);
    tint[k] = pal(fk * 0.17 + 0.2);
  }

  float reach = 0.35 + 0.2 * (n - 1.0) + 0.12;
  float b = dot(ro, rd);
  float disc = b * b - dot(ro, ro) + reach * reach;
  if (disc > 0.0) {
    float root = sqrt(disc);
    float t = -b - root + 0.03 * hash21(fragCoord + fract(uSceneTime) * 61.0);
    float tEnd = -b + root;
    float gain = 0.8 + 0.6 * uTension + 0.4 * uBeat + 0.4 * uKickPulse;
    for (int i = 0; i < 48; i++) {
      vec3 q = ro + rd * t;
      float dmin = 1.0;
      vec3 glow = vec3(0.0);
      for (int k = 0; k < 6; k++) {
        float fk = float(k);
        if (fk >= n) break;
        vec3 w = frame[k] * q;
        float radius = 0.35 + 0.2 * fk;
        float d = length(vec2(length(w.xy) - radius, w.z)) - 0.008;
        float dash = 1.0;
        if (segs > 0.5) {
          float dir = mod(fk, 2.0) * 2.0 - 1.0;
          float sa = fract(fastAtan(w.y, w.x) / TAU * segs * (1.0 + fk) + dir * spin * 0.35);
          dash = smoothstep(0.0, 0.05, sa) * smoothstep(0.72, 0.67, sa);
        }
        float dd = max(d, 0.0);
        glow += tint[k] * dash * (0.0014 / (0.0003 + dd * dd) + 0.03 * exp(-dd * 12.0));
        dmin = min(dmin, abs(d));
      }
      float ds = clamp(dmin * 0.7, 0.01, 0.3);
      col += glow * ds * gain;
      t += ds;
      if (t > tEnd) break;
    }
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Depth-sorted particle field with a focal plane: particles away from focus
 * swell into soft bokeh discs, tension and kicks stretch the sharp ones into
 * warp streaks. A drop bursts them into long radial light-speed streaks with a
 * hot white core, a shockwave ring and a tunnel glow. Six layers, four cells
 * each. Params: density, streak.
 */
const STARFIELD = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  vec2 drift = 0.12 * vec2(sin(uBarTime * TAU / 8.0 + uCam.x * TAU), cos(uBarTime * TAU / 6.0 + uCam.y * TAU));
  vec2 pc = p - drift;
  float r = length(pc) + 1e-4;
  float push = floor(uBeatTime) + smoothstep(0.0, 0.35, fract(uBeatTime));
  float travel = uSceneTime * 0.04 + 0.3 * uRise + 0.1 * uFlow + 0.02 * push;
  // The drop bursts the field into hyperspace: streaks stay long while it decays.
  float dropBurst = exp(-max(uSinceDrop, 0.0) * 0.65) * step(0.0, uSinceDrop);
  float warp = clamp(0.55 * uTension + 0.9 * dropBurst + 0.25 * uEnergy + 0.2 * uKickPulse, 0.0, 1.0);
  float stretch = mix(0.0, 8.0, uParams[1]) * (0.1 + 2.6 * warp) * smoothstep(0.0, 0.3, r);
  float cells = mix(3.0, 8.0, uParams[0]);
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 6; layer++) {
    float fl = float(layer);
    float z = fract(fl / 6.0 - travel);
    float depth = mix(0.3, 4.5, z * z);
    float fade = smoothstep(1.0, 0.85, z) * smoothstep(0.0, 0.1, z);
    mat2 turn = rot(fl * 2.4 + 0.15 * sin(uBarTime * TAU / 16.0));
    vec2 g = turn * pc * depth * cells + fl * 19.7;
    vec2 radial = turn * (pc / r);
    vec2 id = floor(g);
    vec2 f = fract(g);
    vec2 near = step(0.5, f) * 2.0 - 1.0;
    // Razor-crisp during warp and drop, soft bokeh at rest.
    float blur = 0.2 * abs(z - 0.45) * mix(1.0, 0.35, clamp(dropBurst + 0.5 * uTension, 0.0, 1.0));
    for (int j = 0; j < 2; j++) {
      for (int i = 0; i < 2; i++) {
        vec2 o = vec2(float(i), float(j)) * near;
        vec2 h = hash22(id + o + fl * 31.0 + floor(uCam.z * 97.0));
        vec2 c = o + 0.5 + (fract(h.yx * 57.31 + h * 13.7) - 0.5) * 0.5;
        vec2 d = f - c;
        float rad = 0.025 + 0.035 * h.y + blur;
        float pull = 1.0 + min(stretch * smoothstep(0.06, 0.02, blur), 0.7 / rad - 1.0);
        // The streak ends within rad * pull (with margin: radial is not quite unit near the centre); a third of the stars is off.
        if (h.x < 0.3 || dot(d, d) >= sq(1.25 * rad * pull)) continue;
        float along = dot(d, radial);
        float dd = length(vec2(along / pull, length(d - along * radial)));
        float disc = smoothstep(rad, rad * 0.8, dd);
        float rim = 1.0 + 0.7 * smoothstep(rad * 0.55, rad * 0.95, dd) * smoothstep(0.03, 0.08, blur);
        float power = 0.004 / (rad * rad) / sqrt(pull);
        float twinkle = 0.65 + 0.35 * sin(uSceneTime * (1.0 + 3.0 * h.y) + h.x * 40.0);
        // Hot incandescent cores fading into cohesive palette-tinted trails.
        vec3 tone = mix(pal(0.2 + 0.55 * h.y), vec3(1.0), 0.35 + 0.45 * dropBurst);
        col += tone * disc * rim * power * twinkle * fade * step(0.3, h.x);
      }
    }
  }
  col *= 0.8 + 0.9 * uEnergy + 0.5 * uBeat;
  col += uPalette[0] * 0.03 + mix(uPalette[1], uPalette[2], 0.5) * 0.05 * fbm3(p * 1.5 + uCam.xy * 9.0 + 0.02 * uSceneTime);
  // Tunnel core glow and the expanding hyperspace shockwave ring.
  col += uPalette[3] * exp(-r * 12.0) * (0.03 + 0.7 * uTension * uTension + 0.3 * uKickPulse + 1.4 * dropBurst);
  float ringR = 0.15 + 1.6 * max(uSinceDrop, 0.0);
  float ring = exp(-abs(r - ringR) * 26.0) * dropBurst;
  col += mix(uPalette[3], vec3(1.0), 0.5) * ring * 1.8;
  outColor = vec4(col, 1.0);
}`;

/**
 * One burst of sparks per beat, hashed per angular cell, each flying for a
 * whole bar with drag: 12 particle tests per pixel regardless of count.
 * Params: count, spread.
 */
const BURST = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float r = length(p);
  float a = fastAtan(p.y, p.x) / TAU;
  float spread = mix(0.5, 1.3, uParams[1]) * (0.8 + 0.4 * uEnergy);
  float beat = floor(uBeatTime);
  vec3 col = vec3(0.0);
  for (int b = 0; b < 4; b++) {
    float k = beat - float(b);
    float age = uBeatTime - k;
    float reach = 1.0 - exp(-age * 0.8);
    float fade = exp(-age * 0.6) * smoothstep(4.0, 3.2, age);
    for (int set = 0; set < 2; set++) {
      if (set == 1 && b > 1) break;
      float n = floor(mix(10.0, 44.0, uParams[0])) + float(set) * 7.0;
      float cell = floor(a * n);
      float side = fract(a * n) < 0.5 ? -1.0 : 1.0;
      for (int j = 0; j < 2; j++) {
        float c = cell + side * float(j);
        vec2 h = hash22(vec2(mod(c, n) + float(set) * 91.0, k + uCam.x * 57.0));
        float ang = (c + 0.5 + (h.x - 0.5) * 0.9) / n * TAU + (h.y - 0.5) * age * 0.25;
        float speed = 0.2 + 0.8 * h.y;
        vec2 pos = vec2(cos(ang), sin(ang)) * speed * reach * spread;
        pos.y -= 0.02 * age * age * speed;
        float size = 0.006 + 0.011 * h.x;
        vec2 d = p - pos;
        float glow = size * size / (dot(d, d) + size * size * 0.4);
        col += pal(h.x * 0.5 + k * 0.17) * glow * glow * fade * (0.5 + h.y);
      }
    }
    float ring = reach * 0.9 * spread;
    col += pal(k * 0.17 + 0.3) * smoothstep(0.012, 0.0, abs(r - ring)) * fade * 0.6;
  }
  col += uPalette[3] * exp(-r * 10.0) * (0.3 * uBeat + 1.6 * uKickPulse);
  col += uPalette[0] * 0.05 * (1.0 - r);
  outColor = vec4(col, 1.0);
}`;

/**
 * Broken mirror: Voronoi shards with exact edges, each a tilted pane that
 * refracts a banded backdrop and catches a moving light. Shards tumble in
 * eased steps on the beat; the kick opens the cracks. Params: shards, tumble.
 */
const FRACTURE = `${COMMON}
vec2 shardPoint(vec2 cell, float tick) {
  vec2 o = hash22(cell);
  return 0.5 + 0.38 * sin(TAU * o + 0.5 * tick * (0.5 + o.yx));
}
vec3 backdrop(vec2 q, float t) {
  float r = length(q);
  float a = fastAtan(q.y, q.x);
  float bands = sin(r * 10.0 - t * PI + 1.5 * sin(a * 3.0 + t * 0.5));
  return pal(r * 0.55 - t * 0.125 + 0.12 * sin(a * 2.0)) * (0.1 + 0.9 * smoothstep(-0.2, 0.3, bands));
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float tick = floor(uBeatTime) + smoothstep(0.0, 0.25, fract(uBeatTime));
  float scale = mix(2.5, 7.0, uParams[0]);
  vec2 g = p * rot(0.12 * tick + uCam.x * TAU) * scale * (1.0 - 0.06 * uKickPulse) + floor(uCam.yz * 30.0);
  vec2 ip = floor(g);
  vec2 fp = fract(g);
  vec2 mg = vec2(0.0);
  vec2 mr = vec2(0.0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 rr = o + shardPoint(ip + o, tick) - fp;
      float d = dot(rr, rr);
      if (d < md) {
        md = d;
        mr = rr;
        mg = o;
      }
    }
  }
  float ed = 8.0;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 o = mg + vec2(float(i), float(j));
      vec2 rr = o + shardPoint(ip + o, tick) - fp;
      vec2 dv = rr - mr;
      if (dot(dv, dv) > 1e-5) ed = min(ed, dot(0.5 * (mr + rr), normalize(dv)));
    }
  }
  vec2 cid = ip + mg;
  vec2 h = hash22(cid + 3.3);
  float h2 = hash21(cid + 9.1);
  float tumble = mix(0.15, 1.1, uParams[1]) * (0.4 + 0.6 * uEnergy);
  vec2 tilt = tumble * vec2(sin(tick * (0.6 + h.x) + h.y * TAU), cos(tick * (0.5 + h.y) + h.x * TAU));
  vec3 n = normalize(vec3(tilt, 1.0));

  vec2 local = -mr / scale;
  vec2 sp = p * (1.0 + 0.2 * (h2 - 0.5) * (0.5 + uKickPulse)) + n.xy * 0.4;
  vec3 col = backdrop(sp, uBeatTime) * (0.5 + 0.6 * n.z);
  float sheen = dot(local * scale, tilt);
  col *= 0.8 + 0.5 * sheen;
  float la = uBarTime * TAU / 2.0;
  vec3 light = normalize(vec3(0.55 * sin(la), 0.45 * cos(la * 0.5), 1.0));
  float spec = pow(max(dot(n, light), 1e-6), 40.0);
  col += mix(uPalette[2], uPalette[3], 0.7) * spec * (1.2 + 1.0 * uKickPulse);
  float fire = step(0.8, fract(h2 + floor(uBeatTime * 2.0) * 0.37));
  col += uPalette[3] * fire * (0.1 + 0.8 * uKickPulse);

  float gap = 0.012 + 0.055 * uKickPulse;
  float inside = smoothstep(gap, gap + 0.02, ed);
  float bevel = smoothstep(gap + 0.08, gap + 0.01, ed) * inside;
  col = col * inside + mix(pal(h.x), uPalette[3], 0.4) * bevel * (0.4 + 0.4 * uBeat);
  col += mix(uPalette[2], uPalette[3], 0.5) * (1.0 - inside) * (0.03 + 0.8 * uKickPulse);
  col *= 0.6 + 0.35 * uEnergy;
  outColor = vec4(col, 1.0);
}`;

const SCENES: SceneSpec[] = [
  {
    id: 'nebula',
    name: 'Nebula',
    tags: ['AMBIENT', 'COOLDOWN'],
    styles: ['light-lab'],
    feedback: false,
    enabled: false,
    archived: true,
    params: [param('Scale', 0.4), param('Drift', 0.4)],
    source: NEBULA,
  },
  {
    id: 'kaleido-feedback',
    name: 'Kaleido Feedback',
    tags: ['AMBIENT', 'GROOVE'],
    styles: ['light-lab'],
    feedback: true,
    enabled: false,
    archived: true,
    params: [param('Wedges', 0.5), param('Trail', 0.5)],
    source: KALEIDO,
  },
  {
    id: 'plasma',
    name: 'Liquid Chrome',
    tags: ['AMBIENT', 'BUILDUP'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Warp', 0.5), param('Scale', 0.4)],
    source: PLASMA,
  },
  {
    id: 'tunnel',
    name: 'Tunnel',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE', 'BUILDUP', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Twist', 0.6), param('Panels', 0.5)],
    source: TUNNEL,
  },
  {
    id: 'ridgeline',
    name: 'Ridgeline',
    tags: ['GROOVE', 'COOLDOWN'],
    styles: ['warehouse', 'light-lab'],
    feedback: false,
    enabled: false,
    archived: true,
    params: [param('Height', 0.5), param('Detail', 0.4)],
    source: RIDGELINE,
  },
  {
    id: 'blocks',
    name: 'Block City',
    tags: ['GROOVE', 'COOLDOWN', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Height', 0.5), param('Spread', 0.5)],
    source: BLOCKS,
  },
  {
    id: 'riser-rings',
    name: 'Riser Rings',
    tags: ['BUILDUP'],
    styles: ['bloom'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Rings', 0.5), param('Segments', 0)],
    source: RISER_RINGS,
  },
  {
    id: 'starfield-warp',
    name: 'Starfield Warp',
    tags: ['BUILDUP', 'DROP', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: false,
    archived: true,
    params: [param('Density', 0.5), param('Streak', 0.5)],
    source: STARFIELD,
  },
  {
    id: 'burst-particles',
    name: 'Burst Particles',
    tags: ['DROP', 'PEAK', 'GROOVE'],
    styles: ['warehouse', 'light-lab'],
    feedback: false,
    enabled: false,
    archived: true,
    params: [param('Count', 0.5), param('Spread', 0.5)],
    source: BURST,
  },
  {
    id: 'fracture',
    name: 'Fracture',
    tags: ['DROP', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Shards', 0.4), param('Tumble', 0.6)],
    source: FRACTURE,
  },
  ...EXTRA_SCENES,
  ...STYLE_SCENES,
  ...BLOOM_SCENES,
  ...FOSSIL_SCENES,
  ...INNER_SCENES,
  ...SHOWROOM_SCENES,
  ...REX_SET_SCENES,
];

/**
 * Intensity of the live scenes, 0 (calm) .. 3 (peak): what the director picks
 * by, so a drop never lands on something calmer than the scene before it.
 * Archived scenes take theirs from their tags.
 */
export const SCENE_LEVELS: Readonly<Record<string, 0 | 1 | 2 | 3>> = {
  // Extinct Futures
  aero: 0,
  plasma: 1,
  horizon: 1,
  mercury: 2,
  y2k: 2,
  'pixel-plaza': 2,
  'glass-rex': 2,
  optik: 3,
  'acid-wave': 3,
  vectorhearts: 3,
  'meteor-season': 3,
  // Bloom
  hyperbloom: 0,
  'petal-garden': 0,
  'bloom-3d': 1,
  'bloom-prism': 1,
  'bloom-chain': 1,
  superbloom: 2,
  'petal-morph': 2,
  'bloom-vortex': 3,
  // Inner Landscape
  'forest-moon-3d': 0,
  'lake-portal-3d': 0,
  'meadow-veil-3d': 0,
  'lumen-stag': 1,
  'rainbow-stag-3d': 1,
  'barren-3d': 1,
  'suburb-portal-3d': 1,
  'road-apparition-3d': 1,
  'megalodon-3d': 2,
  'fallen-rex-3d': 2,
  'ridge-omen-3d': 3,
  'ashen-grove-3d': 3,
  // Dog Showroom
  'orbit-dog': 2,
  'orbit-cow': 2,
  'orbit-trex': 2,
  // Rex Extinction
  'rex-meadow': 1,
  'rex-breakout': 2,
  'rex-apex': 3,
  'rex-comet': 3,
};

export const BUILT_IN_SCENES: SceneSpec[] = SCENES.map((s) => (SCENE_LEVELS[s.id] !== undefined ? { ...s, level: SCENE_LEVELS[s.id] } : s));
