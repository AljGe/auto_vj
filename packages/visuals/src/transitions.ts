/**
 * Transition effects: one fragment program each, mixing the outgoing scene
 * (texA) into the incoming one (texB) at linear progress uProgress. Every body
 * returns exactly A at 0 and exactly B at 1, so the swap is seamless. Values
 * are display-referred HDR like the scenes; edge glows may exceed 1.
 */

const HEADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D texA;
uniform sampler2D texB;
uniform float uProgress;
uniform vec2 uResolution;
uniform vec3 uSeed;
uniform vec3 uPalette[4];

const float PI = 3.14159265359;
float ASP = 1.0;

vec3 getA(vec2 uv) { return texture(texA, uv).rgb; }
vec3 getB(vec2 uv) { return texture(texB, uv).rgb; }
float inside(vec2 uv) {
  vec2 s = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return s.x * s.y;
}
vec2 mirror(vec2 uv) { return 1.0 - abs(1.0 - mod(uv, 2.0)); }
mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c);
}
vec3 rotY(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}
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
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = rot(0.6) * p * 2.03 + 7.1;
    a *= 0.5;
  }
  return s / 0.96875;
}
float smooth01(float t) {
  t = clamp(t, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float ease(float t) {
  t = clamp(t, 0.0, 1.0);
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) * 0.5;
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 accent() {
  vec3 c = max(uPalette[3], uPalette[2]);
  return c / max(max(c.r, max(c.g, c.b)), 0.05);
}
vec2 toQ(vec2 uv) { return (uv - 0.5) * vec2(ASP, 1.0); }
vec2 toUv(vec2 q) { return q / vec2(ASP, 1.0) + 0.5; }

vec3 transition(vec2 uv, float p);

void main() {
  ASP = uResolution.x / max(uResolution.y, 1.0);
  fragColor = vec4(max(transition(vUv, clamp(uProgress, 0.0, 1.0)), 0.0), 1.0);
}
`;

const BODIES: Record<string, string> = {
  dissolve: `
vec3 transition(vec2 uv, float p) {
  return mix(getA(uv), getB(uv), smooth01(p));
}`,

  // Bright parts of B and dark parts of A go first.
  luma: `
vec3 transition(vec2 uv, float p) {
  vec3 a = getA(uv), b = getB(uv);
  float lb = luma(b), la = luma(a);
  float key = 1.0 - 0.8 * clamp(lb / (0.35 + lb), 0.0, 1.0) - 0.2 * (1.0 - clamp(la / (0.35 + la), 0.0, 1.0));
  const float e = 0.18;
  float s = p * (1.0 + 2.0 * e) - e;
  return mix(a, b, smoothstep(key - e, key + e, s));
}`,

  // A burns away from a random point: scorched rim, ember front, B behind it.
  burn: `
vec3 transition(vec2 uv, float p) {
  vec3 a = getA(uv), b = getB(uv);
  vec2 q = toQ(uv);
  vec2 o = toQ(0.2 + 0.6 * uSeed.xy);
  float d = length(q - o) / length(vec2(ASP, 1.0));
  float k = clamp(0.55 * d + 0.45 * fbm(q * 3.0 + uSeed.z * 50.0), 0.0, 1.0);
  const float e = 0.14;
  float x = p * (1.0 + 2.0 * e) - e - k;
  vec3 col = a * (1.0 - 0.85 * smoothstep(-0.12, 0.0, x));
  col = mix(col, b, smoothstep(0.0, 0.025, x));
  vec3 ember = mix(vec3(1.0, 0.42, 0.08), accent(), 0.25);
  col += ember * (3.0 * exp(-abs(x) * 70.0) + 0.6 * exp(-abs(x) * 18.0)) * sin(PI * p);
  return col;
}`,

  // A ring of water spreads from near the centre and leaves B behind it.
  ripple: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.4);
  vec2 dq = q - c;
  float r = length(dq);
  vec2 dir = dq / max(r, 1e-4);
  float maxR = length(vec2(ASP, 1.0)) * 0.5 + length(c);
  float env = sin(PI * p);
  float front = p * (maxR + 0.4) - 0.2;
  float phase = r * 42.0 - p * 30.0;
  float near = exp(-abs(r - front) * 4.0);
  vec2 off = dir * sin(phase) * env * near * 0.025;
  off.x /= ASP;
  vec3 col = mix(getA(uv + off), getB(uv - 0.6 * off), 1.0 - smoothstep(front - 0.18, front + 0.18, r));
  col += accent() * pow(max(0.0, cos(phase)), 12.0) * env * exp(-abs(r - front) * 6.0) * 0.35;
  return col;
}`,

  // Both pictures twist into a vortex; B unwinds out of it.
  swirl: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float env = sin(PI * p);
  float fall = 1.0 - smoothstep(0.0, 0.85, length(q));
  float spin = (uSeed.x < 0.5 ? -1.0 : 1.0) * 7.0 * env * env;
  vec2 w = rot(spin * fall * fall) * q * (1.0 + 0.35 * env * fall);
  vec2 s = mirror(toUv(w));
  return mix(getA(s), getB(s), smooth01((p - 0.25) / 0.5));
}`,

  kaleido: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  vec2 q = toQ(uv);
  float segs = 6.0 + 2.0 * floor(uSeed.y * 3.0);
  float sector = 2.0 * PI / segs;
  float a = atan(q.y, q.x) + env * 1.5 * (uSeed.x < 0.5 ? -1.0 : 1.0);
  float ka = abs(mod(a, sector) - 0.5 * sector);
  vec2 kuv = mirror(toUv(vec2(cos(ka), sin(ka)) * length(q) * (1.0 - 0.4 * env)));
  vec2 s = mix(uv, kuv, smooth01(env * 1.6));
  return mix(getA(s), getB(s), smoothstep(0.42, 0.58, p));
}`,

  // Blocks switch to B at their own moment; tears, RGB split, posterized cells.
  glitch: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float tick = floor(p * 18.0);
  float rows = 6.0 + floor(hash11(tick + uSeed.x * 91.0) * 18.0);
  float band = floor(uv.y * rows);
  float hb = hash21(vec2(band, tick + uSeed.y * 37.0));
  float cols = 3.0 + floor(hash11(band + tick * 7.0) * 6.0);
  float cell = floor(uv.x * cols);
  float hc = hash21(vec2(cell, band + 13.0 * tick));
  float th = 0.2 + 0.6 * hash21(vec2(band, cell + uSeed.z * 17.0));
  float shift = (hb - 0.5) * 0.3 * env * step(0.55, hb);
  vec2 s = mirror(uv + vec2(shift, 0.0));
  vec2 split = vec2(0.012 * env + 0.025 * env * step(0.8, hc), 0.0);
  vec3 col = p > th
    ? vec3(getB(mirror(s + split)).r, getB(s).g, getB(mirror(s - split)).b)
    : vec3(getA(mirror(s + split)).r, getA(s).g, getA(mirror(s - split)).b);
  if (hc > 0.85 && env > 0.3) col = floor(col * 4.0) / 4.0;
  if (hc < 0.05 * env) col = accent() * (0.3 + 1.5 * luma(col));
  col *= 1.0 - 0.15 * env * step(0.5, fract(uv.y * uResolution.y * 0.5));
  return col;
}`,

  // A and B side by side on one strip, thrown across with motion blur.
  whip: `
vec3 transition(vec2 uv, float p) {
  float pick = floor(uSeed.x * 4.0);
  bool vert = pick >= 2.0;
  float sg = mod(pick, 2.0) < 1.0 ? 1.0 : -1.0;
  const float k = 10.0;
  const float c0 = 0.42;
  float lo = tanh(-c0 * k), hi = tanh((1.0 - c0) * k);
  float th = tanh((p - c0) * k);
  float e = (th - lo) / (hi - lo);
  float vel = k * (1.0 - th * th) / (hi - lo);
  float blur = min(vel * 0.05, 0.4);
  float t = vert ? uv.y : uv.x;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    float o = (float(i) / 15.0 - 0.5) * blur;
    float w = t + sg * (e + o);
    float f = fract(w);
    vec2 s = vert ? vec2(uv.x, f) : vec2(f, uv.y);
    acc += floor(w) == 0.0 ? getA(s) : getB(s);
  }
  return acc / 16.0;
}`,

  // Rush into A with a radial blur, land in B rushing out.
  zoom: `
vec3 transition(vec2 uv, float p) {
  const float mid = 0.4;
  bool second = p >= mid;
  float s = second ? 1.0 - smooth01((p - mid) / (1.0 - mid)) : pow(p / mid, 2.0);
  float zoom = 1.0 + (second ? 1.5 : 2.5) * s;
  vec2 d = uv - 0.5;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    float f = zoom * (1.0 + 0.25 * s * float(i) / 13.0);
    vec2 su = 0.5 + d / f;
    vec2 ca = d * 0.012 * s;
    vec3 c = second
      ? vec3(getB(mirror(su + ca)).r, getB(mirror(su)).g, getB(mirror(su - ca)).b)
      : vec3(getA(mirror(su + ca)).r, getA(mirror(su)).g, getA(mirror(su - ca)).b);
    acc += c;
  }
  return acc / 14.0 * (1.0 + 0.6 * s * s);
}`,

  // Staggered slices push A out and B in, alternating sides.
  slices: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.x > 0.65;
  float n = 5.0 + floor(uSeed.y * 8.0);
  float along = vert ? uv.y : uv.x;
  float across = vert ? uv.x : uv.y;
  float i = floor(across * n);
  float t = clamp((p - hash11(i + uSeed.z * 23.0) * 0.35) / 0.55, 0.0, 1.0);
  float side = mod(i, 2.0) < 1.0 ? 1.0 : -1.0;
  float w = along + side * ease(t);
  float f = fract(w);
  vec2 s = vert ? vec2(uv.x, f) : vec2(f, uv.y);
  vec3 col = floor(w) == 0.0 ? getA(s) : getB(s);
  float moving = sin(PI * t);
  float fr = fract(across * n);
  col *= mix(1.0, smoothstep(0.0, 0.04, fr) * smoothstep(1.0, 0.96, fr), moving);
  col += accent() * exp(-abs(w - floor(w + 0.5)) * 120.0) * moving * 1.5;
  return col;
}`,

  // Mosaic grows, swaps, and resolves; LED gaps and posterization at its coarsest.
  pixelate: `
vec3 transition(vec2 uv, float p) {
  const float mid = 0.4;
  float s = p < mid ? smooth01(p / mid) : 1.0 - smooth01((p - mid) / (1.0 - mid));
  float cells = mix(uResolution.y, 10.0, pow(s, 0.6));
  vec2 grid = vec2(cells * ASP, cells);
  vec2 cuv = s < 0.01 ? uv : (floor(uv * grid) + 0.5) / grid;
  vec3 col = mix(getA(cuv), getB(cuv), smoothstep(mid - 0.04, mid + 0.04, p));
  vec2 f = fract(uv * grid);
  float gap = smoothstep(0.0, 0.12, f.x) * smoothstep(1.0, 0.88, f.x) * smoothstep(0.0, 0.12, f.y) * smoothstep(1.0, 0.88, f.y);
  col *= mix(1.0, 0.35 + 0.65 * gap, smoothstep(0.4, 1.0, s));
  return mix(col, floor(col * 6.0 + 0.5) / 6.0, s);
}`,

  // A glowing ring opens on B, which settles from slightly zoomed.
  iris: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  vec2 c = toQ(0.5 + (uSeed.xy - 0.5) * 0.3);
  float e = ease(p);
  float rad = e * (length(abs(c) + vec2(ASP, 1.0) * 0.5) + 0.05);
  float d = length(q - c) - rad;
  vec3 b = getB(mirror(toUv(c + (q - c) / mix(1.25, 1.0, e))));
  vec3 a = getA(uv) * (1.0 - 0.35 * sin(PI * p) * exp(-max(d, 0.0) * 4.0));
  float px = 1.5 / uResolution.y;
  vec3 col = mix(b, a, smoothstep(-px, px, d));
  col += accent() * (2.5 * exp(-abs(d) * 90.0) + 0.4 * exp(-abs(d) * 20.0)) * sin(PI * p);
  return col;
}`,

  // A soft edge of light crosses at a random angle, refracting a little.
  wipe: `
vec3 transition(vec2 uv, float p) {
  float ang = uSeed.x * 2.0 * PI;
  vec2 dir = vec2(cos(ang), sin(ang));
  vec2 q = toQ(uv);
  float ext = 0.5 * (abs(dir.x) * ASP + abs(dir.y));
  const float soft = 0.06;
  float x = mix(-ext - 2.0 * soft, ext + 2.0 * soft, ease(p)) - dot(q, dir);
  float env = sin(PI * p);
  vec2 off = dir * 0.02 * exp(-abs(x) * 20.0) * env;
  off.x /= ASP;
  vec3 col = mix(getA(uv + off), getB(uv - off), smoothstep(-soft, soft, x));
  col += accent() * (2.0 * exp(-abs(x) * 40.0) + 0.35 * exp(-abs(x) * 8.0)) * env;
  return col;
}`,

  // A box with A on its front and B on its side turns a quarter, with a floor reflection.
  cube: `
vec4 traceBox(vec3 ro, vec3 rd, float theta, float W, float H, float sgn) {
  vec3 o = rotY(ro, -theta), d = rotY(rd, -theta);
  d = mix(d, vec3(1e-5), vec3(lessThan(abs(d), vec3(1e-5))));
  vec3 hb = vec3(0.5 * W, 0.5 * H, 0.5 * W);
  vec3 t0 = (-hb - o) / d, t1 = (hb - o) / d;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z);
  float tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tf <= max(tn, 0.0)) return vec4(0.0);
  vec3 pos = o + d * tn;
  vec3 n = tn == tmin.x ? vec3(-sign(d.x), 0.0, 0.0) : tn == tmin.y ? vec3(0.0, -sign(d.y), 0.0) : vec3(0.0, 0.0, -sign(d.z));
  vec3 L = normalize(vec3(-0.35, 0.3, -1.0));
  float shade = (0.3 + 0.7 * max(dot(rotY(n, theta), L), 0.0)) / (0.3 + 0.7 * -L.z);
  vec3 face;
  if (n.z < -0.5) face = vec3(pos.x / W + 0.5, pos.y / H + 0.5, 0.0);
  else if (n.x * sgn > 0.5) face = vec3(sgn * pos.z / W + 0.5, pos.y / H + 0.5, 1.0);
  else return vec4(vec3(0.03) * shade, 1.0);
  return vec4(face, 2.0 + shade);
}
vec3 cubeSample(vec4 h, bool vert) {
  if (h.w < 1.5) return h.rgb;
  vec2 f = vert ? h.yx : h.xy;
  return (h.z > 0.5 ? getB(f) : getA(f)) * (h.w - 2.0);
}
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.y > 0.6;
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  float W = ASP, H = 1.0;
  if (vert) {
    q = q.yx;
    W = 1.0;
    H = ASP;
  }
  float theta = ease(p) * 0.5 * PI * sgn;
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -0.5 * W - F - 0.45 * pow(max(sin(PI * p), 0.0), 1.5) * W);
  vec3 rd = normalize(vec3(q, F));
  vec4 h = traceBox(ro, rd, theta, W, H, sgn);
  if (h.w > 0.5) return cubeSample(h, vert);
  vec3 col = vec3(0.012, 0.012, 0.018) * (1.0 - q.y);
  if (!vert && rd.y < 0.0) {
    float t = (-0.5 * H - ro.y) / rd.y;
    vec3 hit = ro + rd * t;
    vec4 r = traceBox(hit, rd * vec3(1.0, -1.0, 1.0), theta, W, H, sgn);
    if (r.w > 0.5) col += cubeSample(r, vert) * 0.22 * smoothstep(-0.5 * H, -0.5 * H + 0.2, q.y);
  }
  return col;
}`,

  // A card with A on its face and B on its back turns over.
  flip: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.y > 0.6;
  float sgn = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  float W = ASP, H = 1.0;
  if (vert) {
    q = q.yx;
    W = 1.0;
    H = ASP;
  }
  float env = sin(PI * p);
  float theta = ease(p) * PI * sgn;
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -F - 0.3 * pow(max(env, 0.0), 1.5) * W);
  vec3 rd = normalize(vec3(q, F));
  vec3 o = rotY(ro, -theta), d = rotY(rd, -theta);
  vec3 col = vec3(0.012, 0.012, 0.018);
  if (abs(d.z) < 1e-5) return col;
  float t = -o.z / d.z;
  vec3 pos = o + d * t;
  if (t <= 0.0 || abs(pos.x) > 0.5 * W || abs(pos.y) > 0.5 * H) return col;
  bool front = d.z > 0.0;
  vec2 f = vec2((front ? pos.x : -pos.x) / W + 0.5, pos.y / H + 0.5);
  if (vert) f = f.yx;
  float c = abs(cos(theta));
  float sheen = pow(max(0.0, 1.0 - abs(pos.x / W * 2.0 - sin(theta) * 1.5)), 6.0) * env * 0.25;
  return (front ? getA(f) : getB(f)) * mix(1.0, 0.45 + 0.55 * c, env) + accent() * sheen;
}`,

  // A splits down the middle and both halves swing open towards the viewer.
  doors: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float e = ease(p);
  const float F = 1.6;
  vec3 ro = vec3(0.0, 0.0, -F);
  vec3 rd = normalize(vec3(q, F));
  vec2 bu = toUv(q / mix(0.82, 1.0, e));
  vec3 col = getB(bu) * inside(bu) * mix(0.4, 1.0, e);
  float hw = 0.5 * ASP;
  float a = e * 0.62 * PI;
  float best = 1e9;
  for (int k = 0; k < 2; k++) {
    float side = k == 0 ? -1.0 : 1.0;
    vec3 hinge = vec3(side * hw, 0.0, 0.0);
    vec3 along = vec3(-side * cos(a), 0.0, -sin(a));
    vec3 n = normalize(cross(along, vec3(0.0, 1.0, 0.0)));
    float dn = dot(rd, n);
    if (abs(dn) < 1e-5) continue;
    float t = dot(hinge - ro, n) / dn;
    vec3 pos = ro + rd * t;
    float u = dot(pos - hinge, along);
    if (t <= 0.0 || t >= best || u < 0.0 || u > hw || abs(pos.y) > 0.5) continue;
    best = t;
    vec2 f = vec2((side * hw - side * u) / ASP + 0.5, pos.y + 0.5);
    float rim = smoothstep(hw - 0.006, hw, u) * sin(PI * p);
    col = getA(f) * (0.45 + 0.55 * cos(a)) * (1.0 - 0.6 * rim);
  }
  return col;
}`,

  // A peels off a corner, rolling over a cylinder; its paper back shows on top.
  'page-curl': `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float pick = floor(uSeed.x * 4.0);
  vec2 d = normalize(vec2(pick < 2.0 ? 1.0 : -1.0, mod(pick, 2.0) < 1.0 ? 0.45 : -0.45));
  const float R = 0.13;
  float smax = dot(abs(d), vec2(ASP, 1.0) * 0.5);
  float L = mix(smax, -smax - R - 0.35, smooth01(p));
  float s = dot(q, d);
  float x = s - L;
  if (x > R) return getB(uv) * (1.0 - 0.55 * exp(-(x - R) * 14.0));
  float aBack = x < 0.0 ? PI : PI - asin(clamp(x / R, 0.0, 1.0));
  float uBack = x < 0.0 ? PI * R - x : R * aBack;
  vec2 src = toUv(q + d * (L + uBack - s));
  if (inside(src) > 0.5) {
    vec3 a = getA(src);
    vec3 paper = mix(vec3(0.78, 0.76, 0.72), vec3(luma(a)), 0.25);
    return paper * (0.5 + 0.5 * -cos(aBack));
  }
  if (x >= 0.0) {
    float a1 = asin(clamp(x / R, 0.0, 1.0));
    src = toUv(q + d * (L + R * a1 - s));
    if (inside(src) > 0.5) return getA(src) * (0.4 + 0.6 * cos(a1));
    return getB(uv) * 0.45;
  }
  return getA(uv);
}`,

  // A crumples into faceted paper, balls up and is tossed away, revealing B.
  crinkle: `
vec3 facets(vec2 x) {
  vec2 n = floor(x), f = fract(x);
  float md = 8.0;
  vec2 mc = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + hash22(n + g) - f;
      float dd = dot(r, r);
      if (dd < md) {
        md = dd;
        mc = n + g;
      }
    }
  }
  return vec3(mc, sqrt(md));
}
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float c = smooth01(p / 0.55);
  float f = smooth01((p - 0.3) / 0.7);
  float sgn = uSeed.x < 0.5 ? -1.0 : 1.0;
  vec2 cen = vec2(sgn, -0.3 - 0.4 * uSeed.y) * f * f * 1.6;
  float scale = 1.0 - 0.97 * f;
  vec2 lq = rot(-f * 2.5 * sgn) * (q - cen) / scale;
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  float ang = atan(lq.y, lq.x);
  float rr = 1.0 / max(abs(cos(ang)) / hb.x, abs(sin(ang)) / hb.y);
  float rd = 0.55 * (1.0 + 0.24 * (vnoise(vec2(ang * 2.5 + 10.0, uSeed.z * 20.0)) - 0.5));
  vec2 sq = lq * mix(1.0, rr / rd, c);
  float shape = max(abs(sq.x) / hb.x, abs(sq.y) / hb.y);
  vec3 cell = facets(sq * (4.0 + 7.0 * c) + uSeed.xy * 40.0);
  vec2 tilt = (hash22(cell.xy) - 0.5) * 1.8 * c;
  vec3 nrm = normalize(vec3(tilt, 1.0));
  vec3 L = normalize(vec3(-0.4, 0.5, 0.9));
  float wrinkle = (vnoise(sq * 40.0) - 0.5) * 0.25 * c;
  float shade = (0.25 + 0.75 * max(dot(nrm, L), 0.0)) / (0.25 + 0.75 * L.z) + wrinkle;
  shade *= 1.0 - 0.35 * c * smoothstep(0.08, 0.0, cell.z);
  vec3 paper = getA(toUv(sq + tilt * 0.02)) * shade;
  float m = 1.0 - smoothstep(1.0 - 0.03 * c - 1e-4, 1.0, shape);
  return mix(getB(uv) * mix(0.55, 1.0, f), paper, m);
}`,

  // A cracks from an impact point into triangles that tumble and shrink away.
  shatter: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  const float N = 9.0;
  vec2 impact = toQ(0.3 + 0.4 * uSeed.xy);
  vec3 col = getB(uv) * mix(0.35, 1.0, smooth01(p * 1.4 - 0.2));
  float bestT = -1.0;
  vec2 base = floor(q * N);
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      float h = hash21(cell + uSeed.z * 31.0);
      bool flipped = h > 0.5;
      float delay = clamp(length((cell + 0.5) / N - impact) * 0.4, 0.0, 0.4) + hash11(h * 91.0) * 0.1;
      float t = clamp((p - delay) / 0.45, 0.0, 1.0);
      float crack = smoothstep(delay - 0.1, delay, p) * smoothstep(0.0, 0.05, p);
      for (int k = 0; k < 2; k++) {
        vec2 cl = flipped ? (k == 0 ? vec2(2.0, 1.0) : vec2(1.0, 2.0)) / 3.0 : (k == 0 ? vec2(1.0) : vec2(2.0)) / 3.0;
        vec2 pc = (cell + cl) / N;
        float hk = hash21(cell * 1.7 + float(k) + 3.1);
        float sc = (1.0 - t) * (1.0 + 0.6 * t);
        if (sc <= 0.01 || t <= bestT) continue;
        vec2 dir = normalize(pc - impact + 1e-4);
        vec2 move = dir * t * (0.1 + 0.08 * hk) + vec2(0.0, -0.08 * t * t);
        float ang = (hk - 0.5) * 6.0 * t;
        vec2 lp = rot(-ang) * (q - pc - move) / sc + pc;
        vec2 l = lp * N - cell;
        if (any(lessThan(l, vec2(0.0))) || any(greaterThan(l, vec2(1.0)))) continue;
        bool first = flipped ? l.x > l.y : l.x + l.y < 1.0;
        if (first != (k == 0)) continue;
        bestT = t;
        float diag = flipped ? abs(l.x - l.y) : abs(l.x + l.y - 1.0);
        float edge = min(min(min(l.x, l.y), min(1.0 - l.x, 1.0 - l.y)), diag * 0.7071) / sc;
        col = getA(toUv(lp)) * (1.0 + 0.4 * sin(ang * 1.3) * t);
        col += accent() * exp(-edge * 60.0) * crack * (1.5 - t);
      }
    }
  }
  return col;
}`,

  // Slats turn over one after another, A on one side and B on the other.
  blinds: `
vec3 transition(vec2 uv, float p) {
  bool vert = uSeed.x > 0.7;
  float n = 8.0 + floor(uSeed.y * 5.0);
  float across = vert ? uv.x : uv.y;
  float i = floor(across * n);
  float v = fract(across * n) - 0.5;
  float delay = (vert ? i : n - 1.0 - i) / n * 0.3;
  float t = clamp((p - delay) / 0.7, 0.0, 1.0);
  float c = cos(ease(t) * PI);
  if (abs(v) > 0.5 * abs(c)) return getB(uv) * 0.25;
  float src = (i + 0.5 + v / max(abs(c), 1e-3)) / n;
  vec2 s = vert ? vec2(src, uv.y) : vec2(uv.x, src);
  float env = sin(PI * t);
  vec3 col = (c > 0.0 ? getA(s) : getB(s)) * mix(1.0, 0.5 + 0.5 * abs(c), env);
  return col + accent() * pow(1.0 - abs(c), 3.0) * env * 0.15;
}`,

  // Squares wipe to B across the frame, alternate rows half a square ahead.
  checker: `
vec3 transition(vec2 uv, float p) {
  vec2 u = uSeed.x < 0.5 ? uv : vec2(1.0 - uv.x, uv.y);
  float cols = 8.0;
  float rows = max(2.0, floor(cols / ASP + 0.5));
  vec2 g = u * vec2(cols, rows);
  vec2 cell = floor(g), l = fract(g);
  float delay = (cell.x + mod(cell.y, 2.0) * 0.5) / (cols + 0.5) * 0.6;
  float t = clamp((p - delay) / 0.4, 0.0, 1.0);
  float edge = smooth01(t);
  float m = edge >= 1.0 ? 1.0 : edge <= 0.0 ? 0.0 : 1.0 - smoothstep(edge - 0.01, edge + 0.01, l.x);
  vec3 col = mix(getA(uv), getB(uv), m);
  return col + accent() * exp(-abs(l.x - edge) * cols * 30.0) * sin(PI * t) * 0.8;
}`,
};

/** Transition ids that have a shader. */
export const TRANSITION_IDS: readonly string[] = Object.keys(BODIES);

/** The full fragment shader of a transition; the dissolve for an unknown id. */
export function transitionSource(id: string): string {
  return HEADER + (BODIES[id] ?? BODIES.dissolve);
}
