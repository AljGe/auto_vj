/**
 * Internal passes of the renderer. Scene targets hold display-referred colour
 * (as scenes write it); bloom and grading work in linear light.
 */

export const VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = (p + 1.0) * 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

/**
 * First bloom downsample (full -> half resolution) of the (transitioned), zoomed
 * image: four bilinear taps cover a 4x4 texel footprint, weighted by inverse
 * luminance (Karis average) so single hot pixels cannot flicker, then a
 * soft-knee threshold.
 */
export const BLOOM_PREFILTER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D texA;
uniform vec2 texel;
uniform float uZoom;
uniform float uThreshold;
uniform float uKnee;

vec3 fetch(vec2 uv) {
  vec3 c = clamp(texture(texA, uv).rgb, 0.0, 64.0);
  vec3 lo = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
  vec3 hi = 1.0 + (c - 1.0) * 2.292783133;
  return mix(lo, hi, step(1.0, c));
}

void main() {
  vec2 uv = (vUv - 0.5) / uZoom + 0.5;
  vec2 d = texel / uZoom;
  vec3 c0 = fetch(uv + vec2(-d.x, -d.y));
  vec3 c1 = fetch(uv + vec2(d.x, -d.y));
  vec3 c2 = fetch(uv + vec2(-d.x, d.y));
  vec3 c3 = fetch(uv + vec2(d.x, d.y));
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float w0 = 1.0 / (1.0 + dot(c0, W));
  float w1 = 1.0 / (1.0 + dot(c1, W));
  float w2 = 1.0 / (1.0 + dot(c2, W));
  float w3 = 1.0 / (1.0 + dot(c3, W));
  vec3 c = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / (w0 + w1 + w2 + w3);
  float peak = max(c.r, max(c.g, c.b));
  float soft = clamp(peak - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float gain = max(soft, peak - uThreshold) / max(peak, 1e-4);
  fragColor = vec4(c * gain, 1.0);
}`;

export const BLOOM_DOWN = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D src;
uniform vec2 texel;
void main() {
  vec3 c = texture(src, vUv).rgb * 4.0;
  c += texture(src, vUv + vec2(-texel.x, -texel.y)).rgb;
  c += texture(src, vUv + vec2(texel.x, -texel.y)).rgb;
  c += texture(src, vUv + vec2(-texel.x, texel.y)).rgb;
  c += texture(src, vUv + vec2(texel.x, texel.y)).rgb;
  fragColor = vec4(c / 8.0, 1.0);
}`;

/** 4-tap bilinear offset tent upsample (exact 3x3 tent kernel via hardware LINEAR filtering), blended additively. */
export const BLOOM_UP = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D src;
uniform vec2 texel;
uniform float uGain;
void main() {
  vec2 h = texel * 0.5;
  vec3 c = texture(src, vUv + vec2(-h.x, -h.y)).rgb;
  c += texture(src, vUv + vec2(h.x, -h.y)).rgb;
  c += texture(src, vUv + vec2(-h.x, h.y)).rgb;
  c += texture(src, vUv + vec2(h.x, h.y)).rgb;
  fragColor = vec4(c * (uGain * 0.25), 1.0);
}`;

/**
 * Zoom + chromatic offset of the (transitioned) scene image, then in linear light: bloom, vignette
 * (tightened by the drop anticipation), exposure, the dark side's pre-drop whiteout (a central beam
 * that widens to white), palette tint, saturation, contrast; filmic tonemap (ACES fit);
 * sRGB encode; display-space strobe, flash and blackout; triangular dither.
 */
export const COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D texA;
uniform sampler2D texBloom;
uniform float uZoom;
uniform float uChroma;
uniform float uBloom;
uniform float uExposure;
uniform float uSaturation;
uniform float uContrast;
uniform float uStrobe;
uniform float uFlash;
uniform float uBlackout;
uniform float uPaletteMix;
uniform float uSeed;
uniform float uAnticipation;
uniform float uWhiteout;
uniform vec2 uPan;
uniform float uHueShift;
uniform float uKaleido;
uniform float uKaleidoSides;
uniform float uKaleidoAngle;
uniform float uGlitch;
uniform float uGlitchTime;
uniform float uGlitchRate;
uniform float uGameDim;
uniform vec3 uPalette[4];

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 toLinear(vec3 c) {
  c = clamp(c, 0.0, 64.0);
  vec3 lo = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
  vec3 hi = 1.0 + (c - 1.0) * 2.292783133;
  return mix(lo, hi, step(1.0, c));
}

vec3 sampleScene(sampler2D tex, vec2 uv, vec2 dir) {
  if (uChroma <= 1e-4) return texture(tex, uv).rgb;
  return vec3(texture(tex, uv + dir).r, texture(tex, uv).g, texture(tex, uv - dir).b);
}

vec3 paletteAt(float t) {
  float x = clamp(t, 0.0, 1.0) * 3.0;
  if (x < 1.0) return mix(uPalette[0], uPalette[1], x);
  if (x < 2.0) return mix(uPalette[1], uPalette[2], x - 1.0);
  return mix(uPalette[2], uPalette[3], x - 2.0);
}

// ACES filmic fit (Stephen Hill): RRT + ODT, sRGB primaries in and out.
const mat3 ACES_IN = mat3(
  0.59719, 0.07600, 0.02840,
  0.35458, 0.90834, 0.13383,
  0.04823, 0.01566, 0.83777);
const mat3 ACES_OUT = mat3(
  1.60475, -0.10208, -0.00327,
  -0.53108, 1.10813, -0.07276,
  -0.07367, -0.00605, 1.07602);

vec3 tonemap(vec3 c) {
  c = ACES_IN * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(ACES_OUT * (a / b), 0.0, 1.0);
}

vec3 toSrgb(vec3 c) {
  vec3 s1 = sqrt(max(c, vec3(0.0)));
  vec3 s2 = sqrt(s1);
  vec3 s3 = sqrt(s2);
  vec3 hi = 0.585122381 * s1 + 0.783140355 * s2 - 0.368262736 * s3;
  return mix(c * 12.92, hi, step(0.0031308, c));
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 mirrorUv(vec2 uv) {
  vec2 m = mod(uv, 2.0);
  return 1.0 - abs(m - 1.0);
}

vec3 hueRotate(vec3 c, float angle) {
  const vec3 k = vec3(0.57735027);
  float cs = cos(angle);
  float sn = sin(angle);
  return max(c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs), vec3(0.0));
}

void main() {
  vec2 cuv = (vUv - 0.5) / uZoom + 0.5;
  if (dot(uPan, uPan) > 1e-6) {
    cuv = mirrorUv(cuv + uPan * 0.14);
  }
  if (uKaleido > 1e-4) {
    vec2 kp = cuv - 0.5;
    float kr = length(kp);
    float ka = atan(kp.y, kp.x) + uKaleidoAngle;
    float seg = 6.28318530718 / max(uKaleidoSides, 2.0);
    float folded = abs(mod(ka, seg) - 0.5 * seg);
    vec2 kUv = vec2(cos(folded), sin(folded)) * kr + 0.5;
    cuv = mix(cuv, mirrorUv(kUv), uKaleido);
  }
  if (uGlitch > 1e-4) {
    float row = floor(cuv.y * 28.0);
    float gh = fract(sin(row * 127.1 + floor(uGlitchTime * max(uGlitchRate, 1.0)) * 311.7) * 43758.5453);
    float tear = step(1.0 - 0.55 * uGlitch, gh) * (fract(gh * 17.3) - 0.5) * 0.16 * uGlitch;
    cuv.x = mirrorUv(vec2(cuv.x + tear, 0.5)).x;
  }
  vec2 dir = (cuv - 0.5) * uChroma;
  vec3 col = toLinear(sampleScene(texA, cuv, dir));
  if (uBloom > 1e-4) col += texture(texBloom, cuv).rgb * uBloom;

  vec2 v = vUv - 0.5;
  col *= max(1.0 - (0.7 + 1.5 * uAnticipation + 0.65 * uGameDim) * dot(v, v), 0.0);
  col *= uExposure * mix(1.0, 0.58, uGameDim);
  float wo = uWhiteout;
  if (wo > 1e-4) {
    col += vec3(1.0, 0.98, 0.94) * (3.0 * wo) * exp(-abs(v.x) * mix(40.0, 0.5, wo * wo)) * (0.5 + 0.5 * wo);
    col *= 1.0 + 2.0 * wo * wo;
  }

  float luma = dot(col, LUMA);
  if (uPaletteMix > 1e-4) {
    vec3 tint = paletteAt(luma / (0.6 + luma));
    tint *= tint;
    tint *= luma * min(1.0 / max(dot(tint, LUMA), 1e-3), 3.0);
    col = mix(col, tint, uPaletteMix);
  }
  if (abs(uHueShift) > 1e-4) {
    col = hueRotate(col, uHueShift);
  }
  col = max(mix(vec3(luma), col, uSaturation), 0.0);
  if (abs(uContrast - 1.0) > 1e-3) {
    col = 0.18 * pow(max(col / 0.18, vec3(1e-6)), vec3(uContrast));
  }

  col = toSrgb(tonemap(col));
  col *= mix(0.15, 1.0, uStrobe);
  col += uFlash;
  col *= 1.0 - uBlackout;

  float n = ign(gl_FragCoord.xy + uSeed) - 0.5;
  fragColor = vec4(col + n / 255.0, 1.0);
}`;

/** Plain resample: carries a scene's feedback history into targets of a new size. */
export const COPY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D src;
void main() {
  fragColor = texture(src, vUv);
}`;

export const BORDER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 iResolution;
uniform float uFlash;
void main() {
  float d = min(min(vUv.x, 1.0 - vUv.x) * iResolution.x, min(vUv.y, 1.0 - vUv.y) * iResolution.y);
  float a = step(d, 6.0) * uFlash;
  fragColor = vec4(vec3(1.0), a);
}`;

/**
 * Conservative 8x8 reduction of a packed `depth16` texture: R = max photo near,
 * G = max plate near, B = min photo near, A = min plate near. Uses exact
 * texelFetch over the 8x8 tile so 1-texel wires and twigs are never missed.
 */
export const DEPTH_HIZ_BASE = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform sampler2D src;
uniform ivec2 srcSize;
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * 8;
  float maxP = 0.0, maxB = 0.0;
  float minP = 1.0, minB = 1.0;
  for (int dy = 0; dy < 8; dy++) {
    int y = min(base.y + dy, srcSize.y - 1);
    for (int dx = 0; dx < 8; dx++) {
      int x = min(base.x + dx, srcSize.x - 1);
      vec4 t = texelFetch(src, ivec2(x, y), 0);
      float p = dot(t.rg, vec2(65280.0, 255.0) / 65535.0);
      maxP = max(maxP, p);
      minP = min(minP, p);
      maxB = max(maxB, t.b);
      minB = min(minB, t.b);
    }
  }
  fragColor = vec4(maxP, maxB, minP, minB);
}`;

/** Conservative 2x2 Hi-Z mip downsample: max(R, G), min(B, A). */
export const DEPTH_HIZ_DOWN = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform sampler2D src;
uniform ivec2 srcSize;
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * 2;
  vec4 a = texelFetch(src, min(base + ivec2(0, 0), srcSize - 1), 0);
  vec4 b = texelFetch(src, min(base + ivec2(1, 0), srcSize - 1), 0);
  vec4 c = texelFetch(src, min(base + ivec2(0, 1), srcSize - 1), 0);
  vec4 d = texelFetch(src, min(base + ivec2(1, 1), srcSize - 1), 0);
  fragColor = vec4(
    max(max(a.rg, b.rg), max(c.rg, d.rg)),
    min(min(a.ba, b.ba), min(c.ba, d.ba))
  );
}`;
