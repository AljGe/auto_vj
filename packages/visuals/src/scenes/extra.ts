import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

/**
 * Raymarched corridor with neon frames and fog (at most 44 steps). The camera
 * travels a fixed number of frames per beat. Params: speed (1/4, 1/2 or 1
 * frame per beat), sway, glow.
 */
const CORRIDOR = `${COMMON}
const float CW = 1.0;
const float CH = 0.7;
const float CS = 2.0;
float frameDist(vec3 p) {
  vec2 q = abs(p.xy);
  float slab = abs(mod(p.z, CS) - 0.5 * CS) - 0.07;
  float opening = min(CW - 0.2 - q.x, CH - 0.2 - q.y);
  return max(slab, opening);
}
float wallDist(vec3 p) {
  vec2 q = abs(p.xy);
  return min(CW - q.x, CH - q.y);
}
float frameLight(float rel) {
  return 0.35 + 1.4 * exp(-1.5 * abs(rel - 9.0 * fract(uBeatTime))) + 1.2 * uKickPulse * exp(-max(rel, 0.0) * 0.35);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float speed = 0.25 * exp2(floor(uRateParams.x * 2.99));
  float camZ = uBeatTime * CS * speed;
  float sway = uParams[1];
  float swing = uBarTime * TAU / 8.0 + uCam.x * TAU;
  vec3 ro = vec3(0.35 * sway * sin(swing), 0.15 * sway * sin(swing * 2.0 + 1.0), camZ);
  vec3 rd = normalize(vec3(p, 0.75));
  rd.xy *= rot(0.4 * sway * sin(swing * 0.5) + 0.03 * uKickPulse);
  rd.xz *= rot(0.2 * sway * cos(swing));

  float t = 0.0;
  float hit = 0.0;
  float glow = 0.0;
  float glowRib = 0.0;
  for (int i = 0; i < 44; i++) {
    vec3 q = ro + rd * t;
    float fr = frameDist(q);
    float d = min(fr, wallDist(q));
    float rel = (q.z - ro.z) / CS;
    float g = exp(-max(fr, 0.0) * 6.0) * frameLight(rel) * min(d, 0.6);
    glow += g;
    glowRib += g * floor(q.z / CS);
    if (d < 0.002 * (1.0 + t)) {
      hit = 1.0;
      break;
    }
    t += d * 0.95;
    if (t > 42.0) break;
  }

  vec3 q = ro + rd * t;
  vec2 a = abs(q.xy);
  float rid = floor(q.z / CS);
  float lit = frameLight((q.z - ro.z) / CS);
  vec3 tone = pal(rid * 0.13 + 0.3);
  bool sideWall = CW - a.x < CH - a.y;
  float s = sideWall ? q.y : q.x;
  float seams = max(smoothstep(0.03, 0.0, abs(fract(s * 2.5) - 0.5)), smoothstep(0.03, 0.0, abs(fract(q.z * 2.0) - 0.5)));
  float spill = exp(-abs(mod(q.z, CS) - 0.5 * CS) * 2.4);
  vec3 surface = tone * (0.05 + spill * lit * 0.6) * (1.0 - 0.6 * seams) + uPalette[0] * 0.03;
  float strip = smoothstep(0.03, 0.015, abs(s)) * step(0.4, fract(q.z * 0.5 - uBeatTime * speed * 2.0));
  surface += pal(q.z * 0.02 + 0.6) * strip * (0.5 + 1.2 * uKickPulse);
  float opening = min(CW - 0.2 - a.x, CH - 0.2 - a.y);
  if (frameDist(q) < 0.02) surface = tone * lit * (0.12 + 1.5 * smoothstep(0.07, 0.0, -opening));

  float fog = exp(-t * 0.075);
  vec3 col = surface * hit * fog;
  col += pal(glowRib / max(glow, 1e-4) * 0.13 + 0.3) * glow * mix(0.3, 1.3, uParams[2]);
  col += mix(uPalette[1], uPalette[2], 0.5) * (1.0 - fog) * (0.04 + 0.1 * uEnergy);
  col *= 0.85 + 0.35 * uBeat;
  outColor = vec4(col, 1.0);
}`;

/**
 * Laser fans in haze. Each emitter resolves its nearest beam analytically (no
 * per-beam loop); fans sweep over two bars and open and close over four.
 * Params: beams, spread, haze.
 */
const LASERS = `${COMMON}
vec3 fan(vec2 p, vec2 origin, float up, float centre, float spread, float count, float seed) {
  vec2 d = p - origin;
  d.y *= up;
  float dist = length(d);
  float ang = fastAtan(d.x, -d.y);
  float stepA = spread / max(count - 1.0, 1.0);
  float off = 0.5 * (count - 1.0);
  float fi = (ang - centre) / stepA;
  float idx = clamp(floor(fi + off + 0.5), 0.0, count - 1.0) - off;
  float da = clamp((fi - idx) * stepA, -1.5, 1.5);
  float perp = abs(dist * sin(da));
  float w = 0.0016 + 0.0045 * dist;
  float core = exp(-perp * perp / (w * w));
  float halo = 0.22 * exp(-perp / (w * 6.0));
  float gate = step(0.3 * uEnergy, hash21(vec2(idx + seed * 17.0, floor(uBeatTime * 2.0))));
  float atten = 1.0 / (1.0 + 1.2 * dist);
  vec3 tone = pal(seed * 0.23 + idx * 0.04 + 0.35);
  vec3 col = (tone * (core * 1.8 + halo) + vec3(core * core) * 0.8) * gate * atten;
  col += tone * 0.0012 / (dist * dist + 0.0012);
  return col;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float ax = 0.5 * iResolution.x / iResolution.y;
  float count = floor(mix(3.0, 11.0, uParams[0]) + 0.5);
  float aperture = 0.5 + 0.5 * sin(uBarTime * TAU / 4.0 + uCam.x * TAU);
  float spread = mix(0.25, 1.5, uParams[1]) * (0.35 + 0.65 * aperture) * (1.0 - 0.6 * uTension);
  float sweep = 0.55 * sin(uBarTime * TAU / 2.0);
  float drive = 0.55 + 0.45 * uEnergy + 1.1 * uKickPulse;

  vec3 col = vec3(0.0);
  col += fan(p, vec2(-0.62 * ax, 0.54), 1.0, 0.45 + sweep, spread, count, 0.0);
  col += fan(p, vec2(0.62 * ax, 0.54), 1.0, -0.45 - sweep, spread, count, 1.0);
  col += fan(p, vec2(0.0, 0.56), 1.0, 0.3 * sin(uBarTime * TAU), spread * 1.3, count, 2.0) * (0.3 + 0.7 * uBeat);
  col += fan(p, vec2(-0.3 * ax, -0.54), -1.0, -0.3 + sweep * 0.8, spread * 0.7, count, 3.0);
  col += fan(p, vec2(0.3 * ax, -0.54), -1.0, 0.3 - sweep * 0.8, spread * 0.7, count, 4.0);

  float haze = fbm3(p * 2.5 + vec2(uSceneTime * 0.06 + 0.1 * uFlow, uSceneTime * 0.02));
  float amount = uParams[2];
  col *= drive * mix(1.0, 0.35 + 1.5 * haze, amount);
  col += mix(uPalette[0], uPalette[1], haze) * (0.02 + 0.07 * amount * haze) * (0.6 + uEnergy);
  outColor = vec4(col, 1.0);
}`;

/**
 * Low-poly wireframe terrain under a striped sun: a marched height field (at
 * most 40 steps plus 8 refinements), one grid cell per beat towards the camera.
 * Params: height, sun.
 */
const HORIZON = `${COMMON}
float vertexHeight(vec2 c) {
  float valley = smoothstep(1.0, 5.0, abs(c.x));
  return valley * (0.15 + hash21(c) * hash21(c + 31.7) * 2.6);
}
float terrain(vec2 xz) {
  vec2 i = floor(xz);
  vec2 f = fract(xz);
  float a = vertexHeight(i);
  float b = vertexHeight(i + vec2(1.0, 0.0));
  float c = vertexHeight(i + vec2(0.0, 1.0));
  float d = vertexHeight(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec3 sky(vec2 p, float sunSize) {
  float h = max(p.y, 0.0);
  vec3 col = mix(mix(uPalette[1], uPalette[2], 0.4) * 0.5, rich(uPalette[0], 0.5) * 0.06, smoothstep(0.0, 0.5, h));
  vec2 sp = p - vec2(0.0, 0.17);
  float d = length(sp);
  float disc = smoothstep(sunSize, sunSize - 0.004, d);
  float y = sp.y / sunSize;
  float bars = smoothstep(0.0, 0.02, fract(y * 5.0 - uSceneTime * 0.15) - (0.15 + 0.4 * max(-y, 0.0))) ;
  bars = max(bars, step(0.15, y));
  vec3 sun = mix(uPalette[2], uPalette[3], smoothstep(-1.0, 1.0, y)) * (1.1 + 0.9 * uKickPulse);
  col = mix(col, sun, disc * bars);
  col += mix(uPalette[2], uPalette[3], 0.5) * exp(-d * 5.0) * (0.3 + 0.3 * uEnergy);
  vec2 g = p * 70.0;
  vec2 hh = hash22(floor(g) + uCam.z * 9.0);
  col += vec3(0.9) * step(0.94, hh.x) * smoothstep(0.1, 0.0, length(fract(g) - 0.5 - (hh - 0.5) * 0.6)) * smoothstep(0.1, 0.4, p.y);
  return col;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p.y += 0.1;
  float amp = mix(0.4, 1.8, uParams[0]) * (0.8 + 0.3 * uEnergy + 0.15 * uKickPulse);
  float sunSize = mix(0.1, 0.3, uParams[1]);
  vec3 ro = vec3(0.0, 1.0, uBeatTime);
  vec3 rd = normalize(vec3(p.x, p.y, 1.0));

  vec3 col = sky(p, sunSize);
  vec3 haze = mix(uPalette[1], uPalette[2], 0.4) * 0.5;
  if (rd.y < 0.32) {
    float t = 0.4;
    float prev = t;
    float hit = 0.0;
    float fall = max(-rd.y, 0.0);
    for (int i = 0; i < 40; i++) {
      vec3 q = ro + rd * t;
      float d = q.y - terrain(q.xz) * amp;
      if (d < 0.0) {
        hit = 1.0;
        break;
      }
      prev = t;
      // Nearly exact over the flat valley, cautious where the hills can rise.
      float rise = 0.15 + 1.3 * amp * smoothstep(0.0, 4.0, abs(q.x));
      t += max(0.01 * t, d / (fall + rise));
      if (t > 46.0) break;
    }
    if (hit > 0.5) {
      float lo = prev;
      float hi = t;
      for (int i = 0; i < 8; i++) {
        float m = 0.5 * (lo + hi);
        vec3 q = ro + rd * m;
        if (q.y - terrain(q.xz) * amp < 0.0) hi = m;
        else lo = m;
      }
      t = hi;
      vec3 q = ro + rd * t;
      vec2 g = abs(fract(q.xz - 0.5) - 0.5);
      float w = 0.012 + t * 2.4 / iResolution.y;
      float line = smoothstep(w, w * 0.35, min(g.x, g.y));
      float h = q.y / max(amp, 1e-3);
      float fog = exp(-t * 0.07);
      float pulse = exp(-6.0 * abs(fract((q.z - ro.z) * 0.125 - uBeatTime * 0.25) - 0.5));
      vec3 ground = mix(uPalette[0] * 0.03, uPalette[1] * 0.3, clamp(h * 0.6, 0.0, 1.0));
      ground += mix(uPalette[2], uPalette[3], clamp(h * 0.5, 0.0, 1.0)) * line * (0.9 + 1.8 * uKickPulse * pulse + 0.8 * uTension);
      col = mix(haze, ground, fog);
    } else if (rd.y < -0.01) {
      col = haze;
    }
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * Dye in a curl-noise flow field: the previous frame is advected and decays by
 * elapsed time; injection saturates, so the buffer stays bounded at any frame
 * rate. Params: flow, persistence, scale.
 */
const INK = `${COMMON}
vec2 flowAt(vec2 p, float t) {
  const float E = 0.06;
  vec2 o = vec2(0.0, t);
  float n0 = fbm3(p + o);
  float nx = fbm3(p + o + vec2(E, 0.0));
  float ny = fbm3(p + o + vec2(0.0, E));
  return vec2(ny - n0, n0 - nx) / E;
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = centered(fragCoord);
  float dt = min(iTimeDelta, 0.05);
  float scale = mix(1.0, 4.5, uParams[2]);
  vec2 v = flowAt(p * scale + uCam.xy * 20.0, uSceneTime * 0.04 + 0.15 * uFlow);
  v *= mix(0.05, 0.35, uParams[0]) * (0.5 + 1.2 * uEnergy);
  v += p * 0.12 * uKickPulse;
  vec2 src = uv - vec2(v.x * iResolution.y / iResolution.x, v.y) * dt;
  vec3 prev = texture(iChannel0, src).rgb;
  prev *= exp(-dt / mix(0.5, 6.0, uParams[1]));

  vec3 dye = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float ph = uBarTime * TAU / (4.0 + 2.0 * fi) + fi * 2.1 + uCam.z * TAU;
    vec2 c = vec2(0.65 * cos(ph), 0.34 * sin(ph * 1.5 + fi));
    float rad = 0.07 + 0.07 * uKickPulse;
    dye += rich(pal(fi * 0.27 + uBarTime * 0.02), 0.6) * smoothstep(rad, 0.0, length(p - c)) * 1.5;
  }
  float mist = fbm3(p * 1.6 + vec2(7.0, uSceneTime * 0.05));
  dye += rich(pal(mist + uBarTime * 0.01), 0.6) * smoothstep(0.5, 0.8, mist) * 0.35;
  float beat = floor(uBeatTime);
  float age = uBeatTime - beat;
  vec2 sc = (hash22(vec2(beat, uCam.x * 71.0)) - 0.5) * vec2(1.3, 0.8);
  float ring = smoothstep(0.02, 0.0, abs(length(p - sc) - age * 0.22)) * (1.0 - age);
  dye += pal(beat * 0.19) * ring * (0.5 + 1.5 * uEnergy);

  float room = max(0.0, 1.25 - max(prev.r, max(prev.g, prev.b)));
  outColor = vec4(prev + dye * room * (1.0 - exp(-7.0 * dt)), 1.0);
}`;

/**
 * Tempo-locked op-art: concentric tiles XOR rotating stripes. Everything moves
 * in eased steps on the beat; nothing drifts. Params: tiles, shape, stripes.
 */
const OPTIK = `${COMMON}
float aastep(float v) {
  float w = fwidth(v) * 0.75 + 1e-4;
  return smoothstep(-w, w, v);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float tick = floor(uBeatTime) + smoothstep(0.0, 0.3, fract(uBeatTime));
  float slow = floor(uBarTime) + smoothstep(0.0, 0.2, fract(uBarTime));
  float tiles = floor(mix(1.0, 5.0, uParams[0]) + 0.5);
  vec2 g = p * tiles;
  vec2 f = g - floor(g + 0.5);
  float shape = clamp(uParams[1] + 0.35 * sin(TAU * uPhrasePhase), 0.0, 1.0);
  float d = mix(max(abs(f.x), abs(f.y)), length(f), shape);
  float rings = d * 12.0 - tick * 0.5;
  float a = aastep(sin(PI * rings));

  vec2 s = p * rot(PI * 0.25 * slow + uCam.x * TAU);
  float freq = floor(mix(3.0, 14.0, uParams[2]) + 0.5);
  float b = aastep(sin(PI * (s.x * freq + 0.5 * tick)));
  float v = abs(a - b);

  float band = mod(floor(rings), 4.0);
  vec3 light = mix(uPalette[2], uPalette[3], smoothstep(0.0, 0.6, length(p)));
  light = mix(light, uPalette[1], step(2.5, band) * 0.8);
  light *= 0.75 + 1.5 * uKickPulse * step(band, 0.5) + 0.4 * uBeat;
  vec3 dark = uPalette[0] * 0.03;
  vec3 col = mix(dark, light, v);
  col *= 1.0 - 0.5 * dot(p, p);
  outColor = vec4(col, 1.0);
}`;

/**
 * Slow sanctuary curtains of light piercing deep water with caustic shimmer,
 * an overhead luminous portal opening, drifting bioluminescent motes, and a
 * nocturnal film-grain finish matching the Inner Landscape set.
 * Params: depth, glow, drift.
 */
const DEEP = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float t = uSceneTime * mix(0.015, 0.08, uRateParams.z) + 0.04 * uFlow;
  vec3 holy = mix(vec3(1.0, 0.98, 0.95), uPalette[3], 0.25);
  vec3 top = rich(uPalette[1], 0.65) * 0.32;
  vec3 bottom = rich(uPalette[0], 0.65) * 0.045;
  float rise = smoothstep(-0.55, 0.62, p.y);
  vec3 col = mix(bottom, top, rise * rise);

  // Overhead water-surface sanctuary opening casting shafts down into the deep.
  vec2 surf = vec2(0.14 * sin(uCam.x * TAU + t * 0.6), 0.56);
  vec2 ds = (p - surf) * vec2(0.85, 1.9);
  float glow = mix(0.5, 1.6, uParams[1]) * (0.8 + 0.32 * uAir + 0.25 * uMid + 0.35 * uAnticipation);
  float portal = exp(-dot(ds, ds) * 3.8);
  col += holy * portal * 0.95 * glow;

  // Caustic ripple veil along the underside of the water surface.
  vec2 cq = vec2(p.x * 4.5 / max(0.75 - p.y, 0.25), (0.6 - p.y) * 5.0);
  float caust = pow(max(1.0 - abs(fbm3(cq + vec2(t * 2.4, -t * 1.3)) - 0.5) * 3.2, 1e-6), 4.0);
  col += mix(top * 1.8, holy, 0.6) * caust * smoothstep(-0.15, 0.52, p.y) * 0.65 * glow;

  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float depth = 1.0 + fi * 0.55 * mix(0.5, 1.6, uParams[0]);
    vec2 q = vec2((p.x - surf.x * 0.5) * depth + fi * 3.7 + uCam.x * 10.0, p.y);
    q.x += (q.y + 0.5) * 0.32 * sin(t * 2.0 + fi * 1.9);
    q.x += 0.35 * fbm3(vec2(q.x * 0.8, q.y * 0.5 - t * 3.0 + fi * 5.0));
    float c = gnoise(vec2(q.x * 2.1, t * 4.0 + fi * 9.0));
    c = smoothstep(0.42, 0.86, c);
    float fall = smoothstep(-0.6, 0.52, p.y);
    vec3 rayCol = mix(rich(pal(fi * 0.21 + 0.15 + t * 0.35), 0.65), holy, 0.35 * fall);
    col += rayCol * c * fall * fall * glow * 0.85 / depth;
  }

  // Suspended bioluminescent motes drifting gently upward.
  for (int l = 0; l < 2; l++) {
    float fl = float(l);
    vec2 g = p * (12.0 + 10.0 * fl) + vec2(t * 1.8 * (fl + 1.0) + uCam.y * 30.0, -t * 3.6);
    vec2 h = hash22(floor(g) + fl * 17.0);
    float mote = smoothstep(0.065, 0.0, length(fract(g) - 0.5 - (h - 0.5) * 0.8)) * step(0.58, h.x);
    mote *= 0.45 + 0.55 * sin(uSceneTime * (0.5 + h.y) + h.x * 30.0);
    col += mix(rich(uPalette[3], 0.35), holy, 0.5) * mote * (0.7 + 0.8 * uAir);
  }

  col *= 0.88 + 0.12 * sin(TAU * uBarTime * 0.5) + 0.14 * uKickPulse;
  // Photographic nocturnal vignette and subtle film grain for set cohesion.
  col *= 1.0 - 0.38 * dot(p, p);
  float grain = hash21(fragCoord + fract(uSceneTime * 7.13) * 311.0) - 0.5;
  col = max(col + grain * (0.025 + 0.04 * sqrt(max(luma(col), 0.0))), 0.0);
  outColor = vec4(col, 1.0);
}`;

export const EXTRA_SCENES: SceneSpec[] = [
  {
    id: 'corridor',
    name: 'Neon Corridor',
    tags: ['GROOVE', 'DROP', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: false,
    archived: true,
    params: [param('Speed', 0.5), param('Sway', 0.5), param('Glow', 0.5)],
    source: CORRIDOR,
  },
  {
    id: 'laser-fans',
    name: 'Laser Fans',
    tags: ['DROP', 'PEAK'],
    styles: ['warehouse'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Beams', 0.5), param('Spread', 0.5), param('Haze', 0.6)],
    source: LASERS,
  },
  {
    id: 'horizon',
    name: 'Horizon Grid',
    tags: ['GROOVE', 'BUILDUP', 'COOLDOWN'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    params: [param('Height', 0.5), param('Sun', 0.5)],
    source: HORIZON,
  },
  {
    id: 'ink-flow',
    name: 'Ink Flow',
    tags: ['AMBIENT', 'COOLDOWN', 'GROOVE'],
    styles: ['light-lab'],
    feedback: true,
    enabled: false,
    archived: true,
    params: [param('Flow', 0.5), param('Persistence', 0.5), param('Scale', 0.4)],
    source: INK,
  },
  {
    id: 'optik',
    name: 'Optik',
    tags: ['GROOVE', 'PEAK', 'DROP'],
    styles: ['extinct'],
    feedback: false,
    enabled: true,
    exposure: 1.36,
    params: [param('Tiles', 0.3), param('Shape', 0.4), param('Stripes', 0.4)],
    source: OPTIK,
  },
  {
    id: 'deep',
    name: 'Deep',
    tags: ['AMBIENT', 'COOLDOWN'],
    styles: ['inner-landscape'],
    feedback: false,
    enabled: true,
    archived: true,
    params: [param('Depth', 0.5), param('Glow', 0.5), param('Drift', 0.4)],
    source: DEEP,
  },
];
