import type { SceneSpec } from '../engine/showState';
import { EXTRA_SCENES } from './extra';
import { COMMON, param } from './lib';

/** Domain-warped gradient-noise clouds with a star layer. Params: scale, drift. */
const NEBULA = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float scale = mix(0.8, 2.8, uParams[0]);
  float t = (uSceneTime + 1.5 * uFlow) * mix(0.01, 0.09, uParams[1]);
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
  float ang = atan(p.y, p.x) + uBarTime * TAU / 16.0 + uCam.x * TAU;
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

/** Iterated sine warp: liquid bands that tighten and spark with tension. Params: warp, scale. */
const PLASMA = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord) * mix(2.0, 6.0, uParams[1]) * (1.0 + 0.5 * uTension);
  float t = uSceneTime * 0.35 + 1.6 * uRise + uCam.x * 20.0;
  float warp = mix(0.25, 1.5, uParams[0]) * (1.0 + 0.25 * uKickPulse);
  for (int i = 1; i < 5; i++) {
    float fi = float(i);
    p += warp / fi * vec2(sin(fi * p.y + t + 0.3 * fi), cos(fi * p.x - t * 0.8 + 1.7 * fi));
  }
  float v = 0.5 + 0.5 * sin(p.x + p.y + t * 0.5);
  float ridge = pow(1.0 - abs(sin((p.x - p.y) * 0.7 + t * 0.3)), 8.0);
  vec3 col = ramp(v) * (0.35 + 0.5 * v) * (0.7 + 0.5 * uEnergy);
  col += uPalette[3] * ridge * (0.25 + 1.8 * uTension + 0.6 * uBeat);
  outColor = vec4(col, 1.0);
}`;

/**
 * Polar tunnel of lit panels. Travel is locked to the beat (one ring every
 * two beats), tension twists and narrows it. Params: twist, panels.
 */
const TUNNEL = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p += 0.04 * vec2(sin(uBarTime * TAU / 4.0 + uCam.x * TAU), cos(uBarTime * TAU / 8.0));
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x) / TAU;
  float seg = 2.0 * floor(mix(3.0, 9.0, uParams[1]) + 0.5);
  float z = 0.5 / r;
  float twist = (uParams[0] - 0.5) * 1.2 + 0.5 * uTension;
  float travel = uBeatTime * 0.5 + 0.6 * uRise;
  vec2 c = vec2(z * 1.5 - travel, a * seg + twist * z + uCam.y);
  vec2 id = floor(c);
  vec2 f = fract(c);
  float edge = min(min(f.x, 1.0 - f.x) / 1.5, min(f.y, 1.0 - f.y) * r * TAU / seg * 4.0);
  float frame = smoothstep(0.06, 0.0, edge);
  float h = hash21(vec2(id.x, mod(id.y, seg)));
  float lit = step(0.72 - 0.35 * uEnergy, fract(h + floor(uBeatTime) * 0.37));
  vec3 base = pal(id.x * 0.11 + h * 0.2) * (0.16 + 0.7 * lit * (0.4 + 0.6 * uBeat));
  vec3 col = base * (0.4 + 0.6 * smoothstep(0.0, 0.3, edge));
  col += pal(id.x * 0.11 + 0.5) * frame * (0.7 + 1.6 * uKickPulse + 1.2 * uTension);
  float fog = exp(-z * mix(0.12, 0.05, uTension));
  col *= fog;
  col += uPalette[3] * (0.02 + 0.25 * uTension + 0.2 * uKickPulse) / (r * 9.0 + 0.25);
  outColor = vec4(col, 1.0);
}`;

/**
 * Perspective grid plane (and ceiling), one cell per beat towards the camera,
 * anti-aliased by screen-space derivatives. Params: ceiling, density.
 */
const GRID_FLOOR = `${COMMON}
float gridLines(vec2 g) {
  // Lines keep their coverage when they get thinner than a pixel, so the far
  // field fades to an even tone instead of aliasing.
  const float WIDTH = 0.07;
  vec2 w = fwidth(g);
  vec2 draw = clamp(vec2(WIDTH), w, vec2(0.5));
  vec2 aa = w * 1.5;
  vec2 d = abs(fract(g - 0.5) - 0.5) * 2.0;
  vec2 l = smoothstep(draw + aa, draw - aa, d) * clamp(WIDTH / draw, 0.0, 1.0);
  l = mix(l, vec2(WIDTH), clamp(w * 2.0 - 1.0, 0.0, 1.0));
  return mix(l.x, 1.0, l.y);
}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float horizon = 0.06 + 0.02 * sin(uBarTime * TAU / 8.0);
  vec3 rd = normalize(vec3(p.x, p.y - horizon, 0.9));
  float density = mix(0.6, 2.4, uParams[1]);
  float side = rd.y < 0.0 ? 1.0 : uParams[0];
  float depth = 0.5 / max(abs(rd.y), 1e-3);
  vec2 g = rd.xz * depth * density;
  g.x += (uCam.x - 0.5) * 0.6;
  g.y += uBeatTime;
  float fade = exp(-depth * 0.05);
  float line = gridLines(g) * fade;
  float pulse = exp(-8.0 * abs(fract(g.y * 0.25 - uBeatTime * 0.5) - 0.5));
  vec3 col = pal(0.5 + 0.08 * floor(g.y)) * line * (0.7 + 1.6 * uKickPulse * pulse + 0.4 * uEnergy);
  col += uPalette[1] * 0.06 * fade * (0.4 + uMid);
  col *= side;
  float glow = exp(-abs(p.y - horizon) * 14.0);
  col += mix(uPalette[1], uPalette[3], glow * glow) * glow * (0.25 + 0.3 * uEnergy + 0.4 * uBeat);
  outColor = vec4(col, 1.0);
}`;

/**
 * LED bar meter. Bars interpolate the four band envelopes from kick (left or
 * centre) to air, with a floor reflection. Params: mirror, bars.
 */
const SPECTRUM = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float aspect = iResolution.x / iResolution.y;
  float count = floor(mix(8.0, 40.0, uParams[1]) + 0.5);
  float x = uParams[0] > 0.5 ? abs(uv.x * 2.0 - 1.0) : uv.x;
  if (uParams[0] > 0.5) count = floor(count * 0.5 + 0.5);
  float idx = floor(x * count);
  float bx = fract(x * count);
  float u = (idx + 0.5) / count;

  float b = u * 3.0;
  float low = mix(uKickPulse, uMid, smoothstep(0.0, 1.0, b));
  float high = mix(uSnare, uAir, smoothstep(2.0, 3.0, b));
  float level = mix(low, high, smoothstep(1.0, 2.0, b));
  float wobble = 0.7 + 0.3 * sin(idx * 2.4 + uBeatTime * PI + hash11(idx + uCam.x * 9.0) * TAU);
  float height = 0.04 + 0.6 * clamp(level * wobble + 0.3 * uEnergy, 0.0, 1.0);

  const float BASE = 0.3;
  float y = uv.y - BASE;
  float gap = smoothstep(0.5, 0.42, abs(bx - 0.5));
  float rows = 60.0;
  float led = smoothstep(0.5, 0.3, abs(fract(abs(y) * rows) - 0.5));
  float ya = y >= 0.0 ? y : -y * 2.2;
  float on = step(ya, height);
  vec3 tone = ramp(ya / 0.6);
  vec3 col = tone * on * gap * led * (0.75 + 0.5 * level);
  col += uPalette[3] * gap * smoothstep(0.012, 0.0, abs(ya - height)) * 2.0;
  if (y < 0.0) col *= 0.3 * exp(y * 7.0);
  col += pal(u * 0.5) * exp(-abs(y) * 60.0) * (0.25 + 0.6 * uBeat);
  col += uPalette[0] * 0.05 * (1.0 - uv.y);
  col *= 1.0 - 0.3 * abs(uv.x - 0.5) * 2.0 / max(aspect, 1.0);
  outColor = vec4(col, 1.0);
}`;

/**
 * Self-similar rings in log-polar space rushing outwards; with tension they
 * accelerate, thin out, spin and the core lights up. Params: density, segments.
 */
const RISER_RINGS = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p += uTension * uTension * 0.012 * (hash22(vec2(floor(uSceneTime * 30.0), 3.0)) - 0.5);
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x) / TAU;
  float density = mix(1.5, 5.0, uParams[0]);
  float t = uSceneTime * 0.4 + 2.2 * uRise;
  float l = log(r) * density - t;
  float id = floor(l);
  float f = fract(l);
  float width = mix(0.3, 0.07, uTension);
  float ring = smoothstep(width, width * 0.4, abs(f - 0.5));
  float segs = floor(mix(1.0, 12.0, uParams[1]) + 0.5);
  float dir = mod(id, 2.0) * 2.0 - 1.0;
  float sa = fract(a * segs + dir * (uBarTime * 0.25 + 0.3 * uRise) + hash11(id) );
  float dash = segs > 1.5 ? smoothstep(0.0, 0.04, sa) * smoothstep(0.75, 0.71, sa) : 1.0;
  vec3 col = pal(id * 0.13 + 0.2) * ring * dash * (0.4 + 1.1 * uTension + 0.5 * uBeat);
  col += uPalette[0] * 0.1 * (1.0 - ring);
  float core = exp(-r * mix(9.0, 3.0, uTension));
  col += mix(uPalette[2], uPalette[3], uTension) * core * (0.2 + 1.4 * uTension * uTension + 0.4 * uKickPulse);
  col *= smoothstep(0.0, 0.05, r) * 0.9 + 0.1;
  outColor = vec4(col, 1.0);
}`;

/**
 * Radial star streaks from the vanishing point; tension stretches them into
 * warp lines, kicks push the travel. Params: density, streak.
 */
const STARFIELD = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  p -= 0.08 * vec2(sin(uBarTime * TAU / 8.0 + uCam.x * TAU), cos(uBarTime * TAU / 4.0 + uCam.y * TAU));
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x) / TAU + 0.5;
  float travel = uSceneTime * 0.12 + 0.7 * uRise + 0.35 * uFlow + uBeatTime * 0.04;
  float streak = mix(0.02, 0.5, uParams[1]) * (0.25 + 1.6 * uTension + 0.8 * uKickPulse);
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 4; layer++) {
    float fl = float(layer);
    float n = floor(mix(40.0, 140.0, uParams[0])) * (1.0 + 0.5 * fl);
    float cell = floor(a * n);
    float fa = fract(a * n) - 0.5;
    vec2 h = hash22(vec2(cell, fl * 7.0 + uCam.z * 31.0));
    float s = fract(h.x + travel * (0.5 + h.y));
    float head = s * s * 1.1;
    float tail = head * (1.0 - streak) - 0.003;
    float along = smoothstep(tail, head, r) * step(r, head);
    float width = max(0.0015 * (1.0 + 3.0 * head), 1.0 / iResolution.y);
    float across = smoothstep(width, 0.0, abs(fa) * r * TAU / n);
    float bright = (0.3 + 0.7 * h.y) * smoothstep(0.0, 0.15, s) * (0.5 + 2.5 * head);
    col += pal(h.x * 0.6 + fl * 0.2 + 0.4) * along * across * bright;
  }
  col *= 0.9 + 1.2 * uEnergy + 1.5 * uBeat * uTension;
  col += uPalette[3] * exp(-r * 14.0) * (0.15 + 1.5 * uTension + 0.6 * uKickPulse);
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
  float a = atan(p.y, p.x) / TAU;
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
 * Log-polar checker tunnel: bevelled tiles step outwards on the beat, random
 * tiles fire on the kick. Params: rotate (0.5 is still), wedges.
 */
const WEDGES = `${COMMON}
void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x) / TAU;
  float n = 2.0 * floor(mix(3.0, 9.0, uParams[1]) + 0.5);
  float step_ = floor(uBeatTime) + smoothstep(0.0, 0.3, fract(uBeatTime));
  float spin = (uParams[0] - 0.5) * 2.0;
  float z = log(r) * n / TAU;
  vec2 c = vec2(a * n + spin * uBarTime * 2.0 + 0.5 * sin(z * 0.6 + uCam.x * TAU), z - step_ * 0.5);
  vec2 id = floor(c);
  vec2 f = fract(c);
  float checker = mod(id.x + id.y, 2.0);
  float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  float bevel = smoothstep(0.0, 0.18, e);
  float shade = 0.55 + 0.45 * (f.x - f.y);
  vec3 tile = pal(id.y * 0.08 + 0.1 * checker + 0.3);
  vec3 col = mix(uPalette[0] * 0.07, tile * shade, checker) * (0.25 + 0.75 * bevel);
  col += tile * (1.0 - bevel) * checker * 0.5;
  float fire = step(0.78, hash21(vec2(mod(id.x, n), id.y) + floor(uBeatTime * 2.0) * 13.0));
  col += uPalette[3] * fire * bevel * (0.15 + 2.2 * uKickPulse);
  col *= 0.65 + 0.6 * uBeat + 0.4 * uEnergy;
  col *= smoothstep(0.0, 0.22, r);
  col += uPalette[3] * exp(-r * 9.0) * (0.3 + 2.0 * uKickPulse);
  outColor = vec4(col, 1.0);
}`;

export const BUILT_IN_SCENES: SceneSpec[] = [
  {
    id: 'nebula',
    name: 'Nebula',
    tags: ['AMBIENT', 'COOLDOWN'],
    feedback: false,
    enabled: true,
    params: [param('Scale', 0.4), param('Drift', 0.4)],
    source: NEBULA,
  },
  {
    id: 'kaleido-feedback',
    name: 'Kaleido Feedback',
    tags: ['AMBIENT', 'GROOVE'],
    feedback: true,
    enabled: true,
    params: [param('Wedges', 0.5), param('Trail', 0.5)],
    source: KALEIDO,
  },
  {
    id: 'plasma',
    name: 'Plasma',
    tags: ['AMBIENT', 'BUILDUP'],
    feedback: false,
    enabled: true,
    params: [param('Warp', 0.5), param('Scale', 0.4)],
    source: PLASMA,
  },
  {
    id: 'tunnel',
    name: 'Tunnel',
    tags: ['GROOVE', 'BUILDUP', 'PEAK'],
    feedback: false,
    enabled: true,
    params: [param('Twist', 0.6), param('Panels', 0.5)],
    source: TUNNEL,
  },
  {
    id: 'grid-floor',
    name: 'Grid Floor',
    tags: ['GROOVE', 'COOLDOWN'],
    feedback: false,
    enabled: true,
    params: [param('Ceiling', 0.6), param('Density', 0.4)],
    source: GRID_FLOOR,
  },
  {
    id: 'spectrum-bars',
    name: 'Spectrum Bars',
    tags: ['GROOVE', 'COOLDOWN', 'PEAK'],
    feedback: false,
    enabled: true,
    params: [{ label: 'Mirror', min: 0, max: 1, step: 1, default: 1 }, param('Bars', 0.5)],
    source: SPECTRUM,
  },
  {
    id: 'riser-rings',
    name: 'Riser Rings',
    tags: ['BUILDUP'],
    feedback: false,
    enabled: true,
    params: [param('Density', 0.5), param('Segments', 0.4)],
    source: RISER_RINGS,
  },
  {
    id: 'starfield-warp',
    name: 'Starfield Warp',
    tags: ['BUILDUP', 'DROP', 'PEAK'],
    feedback: false,
    enabled: true,
    params: [param('Density', 0.5), param('Streak', 0.5)],
    source: STARFIELD,
  },
  {
    id: 'burst-particles',
    name: 'Burst Particles',
    tags: ['DROP', 'PEAK', 'GROOVE'],
    feedback: false,
    enabled: true,
    params: [param('Count', 0.5), param('Spread', 0.5)],
    source: BURST,
  },
  {
    id: 'strobe-wedges',
    name: 'Strobe Wedges',
    tags: ['DROP', 'PEAK'],
    feedback: false,
    enabled: true,
    params: [param('Rotate', 0.6), param('Wedges', 0.5)],
    source: WEDGES,
  },
  ...EXTRA_SCENES,
];
