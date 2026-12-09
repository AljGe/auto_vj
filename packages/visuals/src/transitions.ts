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
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(max(-2.0 * t + 2.0, 1e-6), 3.0) * 0.5;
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
  col += accent() * pow(max(cos(phase), 1e-6), 12.0) * env * exp(-abs(r - front) * 6.0) * 0.35;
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
  float s = second ? 1.0 - smooth01((p - mid) / (1.0 - mid)) : pow(max(p / mid, 1e-6), 2.0);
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
  float cells = mix(uResolution.y, 10.0, pow(max(s, 1e-6), 0.6));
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
  vec3 ro = vec3(0.0, 0.0, -0.5 * W - F - 0.45 * pow(max(sin(PI * p), 1e-6), 1.5) * W);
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
  vec3 ro = vec3(0.0, 0.0, -F - 0.3 * pow(max(env, 1e-6), 1.5) * W);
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
  float sheen = pow(max(1.0 - abs(pos.x / W * 2.0 - sin(theta) * 1.5), 1e-6), 6.0) * env * 0.25;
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
  return col + accent() * pow(max(1.0 - abs(c), 1e-6), 3.0) * env * 0.15;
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
  // Extinct Futures: a glossy aqua wave and sweeping lens flare refract A into B.
  'aero-wipe': `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float env = sin(PI * p);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  float tilt = (uSeed.y - 0.5) * 0.4;
  float coord = (dir > 0.0 ? uv.x : 1.0 - uv.x) + tilt * (uv.y - 0.5);
  float front = mix(-0.42, 1.42, smooth01(p));
  float swell = 0.055 * sin(uv.y * 8.5 + p * 7.5 + uSeed.z * 12.0) + 0.04 * (vnoise(vec2(uv.y * 6.0, p * 4.0 + uSeed.z * 17.0)) - 0.5);
  float dist = coord - (front + swell);
  float band = exp(-dist * dist * 38.0);
  float wake = smoothstep(0.04, -0.02, dist) * exp(-max(-dist, 0.0) * 6.0);
  float rip = sin(dist * 54.0 - p * 24.0 + uv.y * 5.0) * exp(-abs(dist) * 12.0);
  vec2 nrm = vec2(dir * (-dist * 5.5 * band + rip * 0.35), cos(uv.y * 8.5 + p * 7.5 + uSeed.z * 12.0) * 0.45 * band);
  vec2 off = nrm * 0.044 * env;
  off.x /= ASP;
  float m = 1.0 - smoothstep(-0.03, 0.03, dist);
  vec3 a = getA(mirror(uv + off * 0.7));
  vec3 b = getB(mirror(uv - off));
  vec3 col = mix(a, b, m);
  vec3 aqua = vec3(0.06, 0.74, 1.0);
  vec3 lime = vec3(0.45, 0.98, 0.52);
  float caus = pow(max(0.5 + 0.5 * sin(uv.y * 30.0 + dist * 46.0 - p * 14.0), 1e-6), 5.0);
  float ridge = exp(-abs(dist) * 65.0);
  col = mix(col, col * 0.75 + mix(aqua, lime, 0.35 * uv.y) * 0.72, (band * 0.4 + wake * 0.26) * env);
  col += mix(aqua, vec3(1.0), 0.62) * (ridge * 0.88 + caus * (band + wake * 0.6) * 0.68) * env;
  // Glossy rising bubbles riding the wave crest.
  vec2 bg = vec2(uv.x * ASP, uv.y) * 8.5 + vec2(-dir * p * 2.5, -p * 2.8);
  vec2 bh = hash22(floor(bg) + floor(uSeed.z * 37.0));
  vec2 bd = fract(bg) - 0.5 - (bh - 0.5) * 0.45;
  float br = 0.14 + 0.16 * bh.y;
  float bl = length(bd) / br;
  float bIn = smoothstep(1.0, 0.82, bl) * step(0.42, bh.x) * (band + wake * 0.75) * env;
  float bRim = smoothstep(0.65, 0.98, bl) * bIn;
  float bSpec = exp(-dot(bd / br - vec2(-0.35, 0.38), bd / br - vec2(-0.35, 0.38)) * 12.0) * bIn;
  col += (mix(aqua, vec3(1.0), 0.6) * bRim * 0.6 + vec3(1.0) * bSpec * 1.1);
  // Sweeping Aero sun lens flare and ghosts riding along the wave front.
  float fx = dir > 0.0 ? front : 1.0 - front;
  float fy = 0.56 + 0.22 * sin(p * 3.2 + uSeed.y * 6.0);
  vec2 q = toQ(uv);
  vec2 fc = toQ(vec2(fx, fy));
  vec2 fd = q - fc;
  float fr = length(fd);
  col += vec3(1.0, 0.99, 0.94) * (0.85 * exp(-fr * 12.0) + 0.32 * exp(-fr * 3.5)) * env;
  col += mix(aqua, vec3(1.0), 0.5) * exp(-abs(fd.y) * 95.0) * exp(-abs(fd.x) * 1.8) * 0.88 * env;
  for (int i = 1; i <= 3; i++) {
    float fi = float(i);
    vec2 gc = mix(fc, -fc * 0.85, 0.38 * fi);
    float gr = 0.03 + 0.025 * fi;
    float gd = length(q - gc);
    float ghost = smoothstep(gr, gr * 0.78, gd) * (0.4 + 0.6 * smoothstep(gr * 0.55, gr, gd));
    col += mix(lime, aqua, fi / 3.0) * ghost * 0.22 * env;
  }
  return col;
}`,

  // Extinct Futures: black Vectorhearts swirls and winged motifs grow from the corners,
  // fill the frame, then invert colors to reveal B.
  'ink-bloom': `
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  vec2 q = toQ(uv);
  vec2 hs = vec2(ASP, 1.0) * 0.5;
  float maxR = length(hs);
  // Evaluate all four corners and combine with min() so winged swirls never seam across axes.
  float field = 1e3;
  vec2 bestLoc = vec2(0.0);
  float bestCh = 0.0;
  for (int ci = 0; ci < 4; ci++) {
    vec2 sgn = vec2(ci == 1 || ci == 3 ? 1.0 : -1.0, ci >= 2 ? 1.0 : -1.0);
    vec2 corner = sgn * hs;
    float ch = hash21(sgn * 3.7 + uSeed.xy * 23.0);
    vec2 loc = -sgn * (q - corner);
    float r = length(loc);
    float ang = atan(loc.y, loc.x);
    float wing = 0.14 * sin(ang * 2.0) + 0.095 * sin(ang * 10.0 + ch * 5.0) + 0.042 * sin(ang * 22.0 - r * 7.0);
    float swirl = 0.07 * sin(r * 22.0 - ang * 5.0 + uSeed.z * 11.0) * smoothstep(0.04, 0.35, r);
    float f = r - (wing + swirl);
    if (f < field) {
      field = f;
      bestLoc = loc;
      bestCh = ch;
    }
  }
  bool first = p < 0.5;
  float g = first ? smooth01(p * 2.0) : smooth01((p - 0.5) * 2.0);
  float reach = first ? mix(-0.18, maxR + 0.14, g) : mix(maxR + 0.14, -0.18, g);
  float edge = field - reach;
  float ink = 1.0 - smoothstep(-0.008, 0.008, edge);
  // Crisp ink splatter droplets dancing just ahead of the vector flourish front.
  vec2 sg = bestLoc * 15.0 + vec2(bestCh * 13.0, uSeed.z * 9.0);
  vec2 sh = hash22(floor(sg));
  float dr = (0.09 + 0.2 * sh.x) * smoothstep(0.24, 0.0, max(edge, 0.0)) * step(0.0, edge) * sin(PI * g);
  float splat = smoothstep(dr + 0.03, dr - 0.03, length(fract(sg) - 0.5 - (sh - 0.5) * 0.45)) * step(0.48, sh.y);
  float mask = max(ink, splat);
  float rim = exp(-abs(edge) * 110.0) * sin(PI * g);
  if (first) {
    vec3 base = getA(uv);
    vec3 blackInk = vec3(0.014, 0.012, 0.024);
    vec3 col = mix(base, blackInk, mask);
    col += mix(vec3(1.0), accent(), 0.45) * rim * 0.85;
    return col;
  }
  // Second half: inverted negative cutout retracts cleanly back into the corners.
  vec3 b = getB(uv);
  vec3 invTone = mix(vec3(0.98, 0.97, 1.0), max(vec3(1.0) - b * 0.65, vec3(0.0)) + accent() * 0.25, 0.45);
  vec3 col = mix(b, invTone, mask);
  col = mix(col, vec3(0.02, 0.015, 0.04), rim * 0.85);
  return col;
}`,

  // Extinct Futures: an oversized rubbery Corporate Memphis (Alegria) arm stretches across,
  // morphs into a flat geometric blob covering the frame, then snaps back to reveal B.
  'alegria-wipe': `
float alCap(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float alSmin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
vec3 transition(vec2 uv, float p) {
  if (p <= 0.0) return getA(uv);
  if (p >= 1.0) return getB(uv);
  float dir = uSeed.x < 0.5 ? 1.0 : -1.0;
  vec2 q = toQ(uv);
  q.x *= dir;
  float halfW = ASP * 0.5;
  bool first = p < 0.5;
  // Extend across in [0..0.5], snap elastically back in [0.5..1].
  float t = first ? smooth01(p * 2.0) : 1.0 - smooth01((p - 0.5) * 2.0);
  float recoil = first ? 0.0 : sin((p - 0.5) * 2.0 * PI * 2.0) * 0.07 * (1.0 - (p - 0.5) * 2.0);
  float reach = clamp(t + recoil, 0.0, 1.06);
  float bend = (uSeed.y - 0.5) * 0.28;
  vec2 sh = vec2(-halfW - 0.42, -0.14 + bend);
  vec2 wr = vec2(mix(-halfW - 0.34, halfW * 0.72, reach), 0.04 - bend * 0.4 + 0.08 * sin(reach * PI));
  vec2 el = mix(sh, wr, 0.48) + vec2(0.0, 0.16 * sin(reach * PI) + bend * 0.5);
  // Rubbery Alegria arm (flared forearm, exaggerated giant hand with five chunky fingers).
  float armD = alSmin(alCap(q, sh, el, 0.11, 0.095), alCap(q, el, wr, 0.095, 0.125), 0.08);
  vec2 cuffP = mix(sh, el, 0.62);
  float cuffD = alCap(q, cuffP - vec2(0.05, 0.0), cuffP + vec2(0.05, 0.0), 0.125, 0.125);
  vec2 palm = wr + vec2(0.11, 0.01);
  float handD = length((q - palm) * vec2(0.88, 1.05)) - 0.145;
  for (int i = 0; i < 5; i++) {
    float fi = float(i) - 2.0;
    float fa = fi * 0.34 + 0.15 * sin(p * 2.0 * PI);
    vec2 fdir = vec2(cos(fa), sin(fa));
    float flen = i == 0 ? 0.14 : 0.185 - abs(fi) * 0.018;
    handD = alSmin(handD, alCap(q, palm + fdir * 0.08, palm + fdir * (0.08 + flen), 0.046, 0.036), 0.03);
  }
  // Morph into a giant flat organic geometric blob peaking sharply at p = 0.5.
  float blobPhase = smoothstep(0.32, 0.5, p) * (1.0 - smoothstep(0.5, 0.68, p));
  float fullBlob = smoothstep(0.47, 0.5, p) * (1.0 - smoothstep(0.5, 0.53, p));
  vec2 bc = mix(palm, vec2(0.0), smooth01(blobPhase));
  vec2 bd = q - bc;
  float ba = atan(bd.y, bd.x);
  float lump = 1.0 + 0.14 * sin(ba * 3.0 + uSeed.z * 6.0) + 0.08 * cos(ba * 5.0 - p * 5.0);
  float maxR = length(vec2(halfW, 0.5)) * 1.15;
  float blobR = mix(0.01, maxR, pow(max(blobPhase, 1e-6), 0.85)) + fullBlob * 0.42;
  float blobD = length(bd) / lump - blobR;
  float bodyD = alSmin(armD, blobD, 0.14 * blobPhase + 0.01);
  float allD = min(bodyD, handD);
  float aa = 2.0 / max(uResolution.y, 1.0);
  float bodyM = smoothstep(aa, -aa, bodyD);
  float handM = smoothstep(aa, -aa, handD) * (1.0 - smoothstep(0.45, 0.72, blobPhase));
  float cuffM = smoothstep(aa, -aa, max(cuffD, armD - 0.005)) * (1.0 - smoothstep(0.55, 0.72, blobPhase));
  // Iconic flat matte Alegria colours (cobalt sleeve/blob, warm coral hand, butter-yellow & mint accents).
  vec3 cobalt = vec3(0.18, 0.39, 0.93);
  vec3 coral = vec3(0.98, 0.47, 0.34);
  vec3 butter = vec3(1.0, 0.82, 0.25);
  vec3 mint = vec3(0.46, 0.87, 0.74);
  vec3 fill = cobalt;
  // Playful flat geometric shapes appear cleanly inside the morphing blob.
  float accentPop = smoothstep(0.28, 0.75, blobPhase);
  if (accentPop > 0.01) {
    float dot1 = smoothstep(aa, -aa, length(q - vec2(-0.28, 0.18)) - 0.16 * accentPop);
    float dot2 = smoothstep(aa, -aa, length((q - vec2(0.32, -0.16)) * vec2(0.75, 1.25)) - 0.19 * accentPop);
    float ring = smoothstep(aa, -aa, abs(length(q - vec2(0.05, 0.24)) - 0.11 * accentPop) - 0.022 * accentPop);
    fill = mix(fill, mint, dot1);
    fill = mix(fill, coral, dot2);
    fill = mix(fill, butter, ring);
  }
  vec3 base = first ? getA(uv) : getB(uv);
  vec3 col = mix(base, fill, bodyM);
  col = mix(col, butter, cuffM);
  col = mix(col, coral, handM);
  // Crisp dark-navy flat vector outline around the arm & hand.
  float outline = smoothstep(aa * 2.2, 0.0, abs(allD)) * smoothstep(0.02, 0.1, t) * (1.0 - fullBlob);
  col = mix(col, vec3(0.08, 0.11, 0.26), outline * 0.65);
  return col;
}`,
  // Donk: B inside a five-point star that spins and grows from the middle.
  'star-wipe': `
float star5(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
vec3 transition(vec2 uv, float p) {
  vec2 q = rot(p * PI * (uSeed.x > 0.5 ? 1.5 : -1.5)) * toQ(uv);
  float d = star5(q, smooth01(p) * 2.8, 0.5);
  float m = 1.0 - smoothstep(-0.004, 0.004, d);
  vec3 col = mix(getA(uv), getB(uv), m);
  float env = sin(PI * p);
  return col + mix(vec3(1.0, 0.9, 0.3), accent(), 0.4) * (2.0 * exp(-abs(d) * 90.0) + 0.4 * exp(-abs(d) * 14.0)) * env;
}`,

  // Donk: B inside a pink heart that beats as it grows.
  'heart-wipe': `
float dot2(vec2 v) { return dot(v, v); }
float heart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float beat = 1.0 + 0.12 * env * pow(max(abs(sin(p * 4.0 * PI)), 1e-6), 6.0);
  float s = max(smooth01(p) * 3.4 * beat, 1e-4);
  vec2 q = toQ(uv) / s + vec2(0.0, 0.5);
  float d = heart(q) * s + 0.01 * (1.0 - smoothstep(0.98, 1.0, p));
  float m = 1.0 - smoothstep(-0.004, 0.004, d);
  vec3 col = mix(getA(uv) * (1.0 - 0.35 * env), getB(uv), m);
  vec3 pink = vec3(1.0, 0.25, 0.6);
  return col + pink * (2.2 * exp(-abs(d) * 80.0) + 0.6 * exp(-max(d, 0.0) * 10.0) * (1.0 - m)) * env;
}`,

  // Donk: B spins in from the middle like a newspaper headline, white margin and all.
  newspaper: `
vec3 transition(vec2 uv, float p) {
  float e = 1.0 - pow(max(1.0 - p, 1e-6), 3.0);
  float s = max(e, 1e-4);
  float spins = (3.0 + floor(uSeed.x * 2.0)) * (uSeed.y > 0.5 ? 1.0 : -1.0);
  vec2 q = toQ(uv);
  vec2 lq = rot((1.0 - e) * spins * 2.0 * PI) * q / s;
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  float outer = max(abs(lq.x) - hb.x, abs(lq.y) - hb.y);
  vec3 col = getA(uv) * mix(1.0, 0.35, smooth01(p * 3.0));
  float margin = 0.06 * (1.0 - e);
  if (outer < margin) col = vec3(0.92, 0.9, 0.82) * (0.9 + 0.1 * vnoise(lq * 90.0));
  if (outer < 0.0) col = getB(toUv(lq));
  return col;
}`,

  // Donk: A switches off like a tube set, squeezed to a line and a dot; B switches on the same way.
  'crt-off': `
vec3 transition(vec2 uv, float p) {
  bool first = p < 0.5;
  float t = first ? p * 2.0 : (1.0 - p) * 2.0;
  float sy = mix(1.0, 0.006, smooth01(t / 0.6));
  float sx = mix(1.0, 0.004, smooth01((t - 0.55) / 0.45));
  vec2 q = toQ(uv);
  vec2 hb = vec2(ASP, 1.0) * 0.5;
  vec2 lq = q / vec2(sx, sy);
  float inside = step(abs(lq.x), hb.x) * step(abs(lq.y), hb.y);
  vec3 src = first ? getA(toUv(lq)) : getB(toUv(lq));
  float glow = smoothstep(0.25, 1.0, t);
  vec3 col = src * inside * (1.0 + 2.0 * glow) + vec3(0.85, 0.92, 1.0) * inside * glow * 1.2;
  float over = max(abs(q.x) - hb.x * sx, 0.0);
  col += vec3(0.7, 0.85, 1.0) * glow * exp(-abs(q.y) * 90.0) * exp(-over * 40.0) * 0.8;
  col += vec3(1.0) * smoothstep(0.85, 1.0, t) * exp(-length(q) * 30.0) * 2.0;
  return col;
}`,

  // Donk: B arrives over a slow modem, coarse rows first, then sharper passes top to bottom.
  'dial-up': `
vec3 pixelB(vec2 uv, float b) {
  if (b <= 1.0) return getB(uv);
  vec2 cells = uResolution / b;
  return getB((floor(uv * cells) + 0.5) / cells);
}
vec3 transition(vec2 uv, float p) {
  const float ROWS = 16.0;
  float y = 1.0 - uv.y;
  vec3 col = getA(uv);
  float front = 0.0;
  float scale = max(uResolution.y / 360.0, 0.5);
  for (int k = 0; k < 3; k++) {
    float start = float(k) * 0.27;
    float f = clamp((p - start) / 0.45, 0.0, 1.0);
    float loaded = floor(f * ROWS + 1e-4) / ROWS;
    if (y < loaded) {
      float b = k == 0 ? 28.0 * scale : k == 1 ? 7.0 * scale : 1.0;
      col = pixelB(uv, b);
    }
    if (f > 0.0 && f < 1.0) front = max(front, exp(-abs(y - loaded - 0.5 / ROWS) * ROWS * 4.0));
  }
  return col + accent() * front * 0.35 * sin(PI * p);
}`,

  // Donk: B pours down over A as glossy goo with drips, a tar shadow ahead of it.
  goo: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  float x = uv.x * ASP;
  float n = vnoise(vec2(x * 6.0 + uSeed.x * 40.0, uSeed.y * 10.0));
  float n2 = vnoise(vec2(x * 21.0 + 5.0, uSeed.z * 10.0 + 3.0));
  float drip = pow(max(n, 1e-6), 3.0) * 0.9 + 0.12 * n2;
  float reach = smooth01(p) * 1.3 - 0.02 + drip * 0.5 * env;
  float d = reach - (1.0 - uv.y);
  float m = smoothstep(-0.004, 0.004, d);
  float rim = exp(-max(d, 0.0) * 30.0) * m;
  vec3 b = getB(uv + vec2(0.0, 0.05 * rim * env));
  vec3 a = getA(uv) * (1.0 - 0.7 * exp(-max(-d, 0.0) * 20.0) * env);
  vec3 col = mix(a, b, m);
  col *= 1.0 - 0.45 * exp(-abs(d) * 70.0) * env;
  col += mix(vec3(1.0), accent(), 0.3) * exp(-abs(d - 0.012) * 200.0) * m * env * 1.4;
  return col;
}`,

  // Donk: a fireball falls, hits, and the shock wave rings B outwards from the crater.
  meteor: `
vec3 transition(vec2 uv, float p) {
  const float HIT = 0.3;
  vec2 q = toQ(uv);
  vec2 impact = toQ(0.3 + 0.4 * uSeed.xy);
  float side = uSeed.z > 0.5 ? 1.0 : -1.0;
  vec2 start = impact + vec2(-side * (ASP * 0.5 + 0.6), 1.4);
  vec2 v = normalize(impact - start);
  float t = clamp((p - HIT) / (1.0 - HIT), 0.0, 1.0);
  float after = step(HIT, p) * (1.0 - t);
  float maxR = length(vec2(ASP, 1.0)) * 0.5 + length(impact) + 0.1;
  float R = p < HIT ? -1.0 : (1.0 - (1.0 - t) * (1.0 - t)) * maxR * 1.1;
  float r = length(q - impact);
  float ring = r - R;
  vec2 dir = (q - impact) / max(r, 1e-4);
  vec2 warp = dir * 0.035 * exp(-abs(ring) * 25.0) * after;
  warp.x /= ASP;
  vec2 shake = vec2(sin(p * 173.0), cos(p * 211.0)) * 0.012 * exp(-t * 5.0) * after;
  float inside = 1.0 - smoothstep(-0.01, 0.01, ring);
  vec3 col = mix(getA(uv + shake + warp), getB(uv - warp), inside);
  vec3 fire = mix(vec3(1.0, 0.42, 0.08), accent(), 0.3);
  col += fire * (2.2 * exp(-abs(ring) * 60.0) + 0.5 * exp(-abs(ring) * 12.0)) * after;
  col += vec3(1.0, 0.85, 0.6) * exp(-r * 9.0) * exp(-t * 5.0) * after * 2.0;
  if (p < HIT) {
    vec2 pos = mix(start, impact, pow(max(p / HIT, 1e-6), 1.6));
    vec2 d = q - pos;
    float along = dot(d, -v);
    float across = abs(dot(d, vec2(-v.y, v.x)));
    float trail = step(0.0, along) * exp(-along * 3.0) * exp(-across * across * 900.0 / (1.0 + along * 6.0));
    float head = exp(-length(d) * 28.0);
    col = col * (1.0 - 0.3 * smooth01(p / HIT)) + (fire * trail * 1.6 + vec3(1.0, 0.9, 0.7) * head * 3.0) * smoothstep(0.0, 0.05, p);
  }
  return col;
}`,

  // Donk: a hypnotic spiral opens onto B, rainbow along its leading edge.
  hypno: `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  float env = sin(PI * p);
  float r = length(q);
  float arms = 2.0 + floor(uSeed.x * 3.0);
  float a = atan(q.y, q.x);
  float s = fract(a / (2.0 * PI) * arms + log(max(r, 1e-3)) * 1.6 - p * 3.0);
  float w = p * 1.25 - 0.12;
  float m = 1.0 - smoothstep(w - 0.025, w + 0.025, s);
  vec2 tw = toUv(rot(env * 0.5 / (r + 0.3)) * q);
  vec3 col = mix(getA(tw), getB(tw), m);
  vec3 rainbow = 0.5 + 0.5 * cos(2.0 * PI * (s * 2.0 + p + vec3(0.0, 0.33, 0.67)));
  return col + rainbow * exp(-abs(s - w) * 70.0) * env * 1.2;
}`,

  // Donk: the picture wobbles like jelly while B sets in.
  jelly: `
vec3 transition(vec2 uv, float p) {
  float env = sin(PI * p);
  vec2 q = toQ(uv);
  vec2 base = vec2(0.0, -0.5);
  float k = env * 0.22 * sin(p * 6.0 * PI);
  vec2 lq = q - base;
  lq *= vec2(1.0 + k, 1.0 / (1.0 + k));
  lq += vec2(sin(q.y * 9.0 + p * 20.0), sin(q.x * 7.0 - p * 17.0)) * 0.025 * env;
  vec2 s = mirror(toUv(lq + base));
  vec3 col = mix(getA(s), getB(s), smoothstep(0.35, 0.65, p));
  float sheen = pow(max(sin((q.x + q.y) * 3.0 - p * 9.0), 1e-6), 24.0);
  return col * (1.0 + 0.1 * env) + accent() * sheen * env * 0.35;
}`,

  // Light -> dark. A's glass cracks from an impact near the top and its shards
  // drain off the bottom, dragging wet streaks; behind is black mist that a
  // single white beam cuts through while B fades up out of the dark.
  'glass-drain': `
vec3 transition(vec2 uv, float p) {
  vec2 q = toQ(uv);
  const float N = 6.0;
  // The shard grid is tilted so the cracks do not run along the screen's axes.
  mat2 tilt = rot(0.38 + 0.3 * uSeed.y);
  mat2 untilt = rot(-0.38 - 0.3 * uSeed.y);
  vec2 g = tilt * q;
  vec2 impact = tilt * toQ(vec2(0.35 + 0.3 * uSeed.x, 0.62 + 0.2 * uSeed.y));
  vec2 down = tilt * vec2(0.0, -1.0);
  vec2 side = tilt * vec2(1.0, 0.0);
  float reveal = smooth01((p - 0.3) / 0.7);
  float mist = fbm(q * 2.5 + vec2(0.0, -p * 0.6) + uSeed.z * 17.0);
  vec3 col = getB(uv) * mix(0.06, 1.0, reveal) + vec3(0.55, 0.6, 0.66) * mist * 0.22 * (1.0 - p) * smoothstep(0.1, 0.3, p);
  // Water drains: thin streaks of A sliding down in the gaps, gone by the end.
  float streak = smoothstep(0.62, 0.9, vnoise(vec2(q.x * 46.0, 3.0 + uSeed.z)));
  float wet = streak * smoothstep(0.08, 0.2, p) * (1.0 - smoothstep(0.45, 0.85, p));
  col = mix(col, getA(vec2(uv.x, uv.y + 0.7 * p * p)) * vec3(0.75, 0.95, 1.1), wet * 0.7);
  float bestT = -1.0;
  vec2 base = floor(g * N);
  for (int j = -1; j <= 3; j++) {
    for (int i = -2; i <= 2; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      float h = hash21(cell + uSeed.z * 31.0);
      bool flipped = h > 0.5;
      vec2 c0 = (cell + 0.5) / N;
      float delay = 0.05 + clamp(length(c0 - impact) * 0.22, 0.0, 0.3) + hash11(h * 91.0) * 0.08;
      float t = clamp((p - delay) / 0.55, 0.0, 1.0);
      float crack = smoothstep(0.0, 0.05, p) * smoothstep(delay - 0.12, delay, p);
      for (int k = 0; k < 2; k++) {
        vec2 cl = flipped ? (k == 0 ? vec2(2.0, 1.0) : vec2(1.0, 2.0)) / 3.0 : (k == 0 ? vec2(1.0) : vec2(2.0)) / 3.0;
        vec2 pc = (cell + cl) / N;
        float hk = hash21(cell * 1.7 + float(k) + 3.1);
        float sc = 1.0 - 0.6 * t * t;
        if (t >= 1.0 || t <= bestT) continue;
        vec2 move = side * (hk - 0.5) * 0.06 * t + down * 0.62 * t * t;
        float ang = (hk - 0.5) * 1.4 * t;
        vec2 lp = rot(-ang) * (g - pc - move) / sc + pc;
        vec2 l = lp * N - cell;
        if (any(lessThan(l, vec2(0.0))) || any(greaterThan(l, vec2(1.0)))) continue;
        bool first = flipped ? l.x > l.y : l.x + l.y < 1.0;
        if (first != (k == 0)) continue;
        bestT = t;
        float diag = flipped ? abs(l.x - l.y) : abs(l.x + l.y - 1.0);
        float edge = min(min(min(l.x, l.y), min(1.0 - l.x, 1.0 - l.y)), diag * 0.7071) / sc;
        float fade = 1.0 - smoothstep(0.6, 1.0, t);
        vec3 shard = getA(toUv(untilt * lp)) * (1.0 + 0.5 * pow(max(sin(ang * 3.0 + l.y * 2.0), 1e-6), 6.0) * t);
        shard += vec3(0.9, 0.97, 1.0) * (exp(-edge * 70.0) * 1.6 + exp(-edge * 14.0) * 0.15) * crack;
        col = mix(col, shard, fade);
      }
    }
  }
  // The beam: a hairline core and a soft halo down the middle, there only while the dark opens.
  float bx = (uSeed.x - 0.5) * 0.12;
  float beam = smoothstep(0.12, 0.32, p) * (1.0 - smoothstep(0.68, 1.0, p));
  float dx = abs(q.x - bx);
  col += vec3(1.0, 0.98, 0.95) * beam * (2.4 * exp(-dx * 260.0) + 0.35 * exp(-dx * 16.0)) * (0.8 + 0.2 * mist);
  return col;
}`,

  // Dark -> light. A overexposes to white in the first moment; the white then
  // recedes into B through a hyper-saturated sunbeam and a lens flare.
  blowout: `
vec3 transition(vec2 uv, float p) {
  const float PEAK = 0.06;
  float rise = smoothstep(0.0, PEAK, p);
  float fall = 1.0 - smoothstep(PEAK, 0.55, p);
  float w = rise * fall * fall;
  vec3 base = p < PEAK ? getA(uv) : getB(uv);
  vec3 col = base * (1.0 + 4.0 * w) + vec3(1.0, 0.98, 0.92) * 3.0 * w;
  // Sunbeam and flare as the white recedes.
  float env = sin(PI * smoothstep(PEAK, 1.0, p)) * rise;
  vec2 q = toQ(uv);
  vec2 sun = toQ(vec2(0.62 + 0.2 * uSeed.x, 0.78 + 0.12 * uSeed.y));
  vec2 d = q - sun;
  float r = length(d);
  float ang = atan(d.y, d.x);
  float rays = pow(max(sin(ang * 9.0 + uSeed.z * 20.0), 1e-6), 10.0) + 0.6 * pow(max(sin(ang * 23.0 - uSeed.z * 13.0), 1e-6), 16.0);
  vec3 aero = mix(vec3(0.55, 0.95, 1.0), vec3(0.75, 1.0, 0.45), smoothstep(-0.4, 0.4, d.x));
  col += vec3(1.0, 0.97, 0.88) * env * (1.6 * exp(-r * 9.0) + 0.5 * exp(-r * 2.5));
  col += aero * env * rays * exp(-r * 1.4) * 0.9;
  col += vec3(0.4, 0.85, 1.0) * env * exp(-abs(d.y) * 120.0) * exp(-abs(d.x) * 1.8) * 1.2;
  // Ghosts along the line through the centre.
  for (int i = 1; i <= 3; i++) {
    vec2 g = -sun * (0.4 * float(i));
    float gr = length(q - g);
    col += aero * env * 0.25 * smoothstep(0.06 + 0.03 * float(i), 0.0, gr) / float(i);
  }
  return col;
}`,
};

/** Transition ids that have a shader. */
export const TRANSITION_IDS: readonly string[] = Object.keys(BODIES);

/** The full fragment shader of a transition; the dissolve for an unknown id. */
export function transitionSource(id: string): string {
  return HEADER + (BODIES[id] ?? BODIES.dissolve);
}
