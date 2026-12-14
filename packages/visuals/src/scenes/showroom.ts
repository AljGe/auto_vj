/**
 * Dog Showroom: five car-commercial shots of a scruffy, brave mixed-breed
 * street dog in a rain-slicked underground parking garage, driven by beat-locked
 * camera choreography, 0.4x -> 1.8x drop speed-ramps and optional dealership
 * spec badges. The footage stays clean: no rim light, colour split, speed blur
 * or scan lines, and half the post bloom.
 */

import type { SceneImage, SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

const HUD_IMAGE: SceneImage = 'showroom/hud-specs.png';
const HUD_PARAM = { ...param('HUD', 0.35), index: 3 };

/**
 * Shared showroom shader body. Define `SR_MODE` (0..4) before including:
 *   0 = 3/4 Reveal (orbital gimbal)
 *   1 = Stance & Paws (low-angle lateral dolly + floor sheen)
 *   2 = Headlights & Grille (85mm macro push-in + eye-glint flare)
 *   3 = Cold Start (slow-mo droplet sparks + gentle shake on drops)
 *   4 = Aero Profile (horizontal side track + aerodynamic flow ribbons)
 */
const SHOWROOM_BODY = `${COMMON}
vec2 srCoverUv(vec2 fragCoord, vec2 imgRes) {
  vec2 img = max(imgRes, vec2(1.0));
  float sa = iResolution.x / max(iResolution.y, 1.0);
  float ia = img.x / img.y;
  vec2 uv = fragCoord / iResolution.xy - 0.5;
  if (sa > ia) uv.y *= ia / sa;
  else uv.x *= sa / ia;
  return uv;
}

vec3 srSample(vec2 uv) {
  return texture(iChannel1, clamp(uv, 0.002, 0.998)).rgb;
}

// 0.4x slow-mo baseline surging to 1.8x for ~200 ms on drops and heavy kicks.
float srRamp() {
  float dropSurge = step(0.0, uSinceDrop) * step(uSinceDrop, 4.0)
    * mix(1.0, exp(-max(uSinceDrop - 0.2, 0.0) * 10.0), step(0.2, uSinceDrop));
  float kickRamp = pow(max(uKickPulse, 1e-6), 2.2) * (0.35 + 0.65 * uEnergy);
  return clamp(max(dropSurge, kickRamp), 0.0, 1.0);
}

// Returns vec4(rgb, alpha) so dark HUD pill backings stay readable over bright reflections.
vec4 srTelemetry(vec2 suv, float ramp, vec3 amber) {
  vec3 hud = vec3(0.0);
  float alpha = 0.0;
  // Dealership spec badges from iChannel2 (hud-specs.png), slightly inset to stay clear of uZoom.
  if (iChannelResolution[2].x > 1.0) {
    vec2 huv = srCoverUv(suv * iResolution.xy, iChannelResolution[2].xy) * 1.06 + 0.5;
    if (huv.x >= 0.0 && huv.x <= 1.0 && huv.y >= 0.0 && huv.y <= 1.0) {
      vec4 tex = texture(iChannel2, huv);
      // Highlight the corner badge tied to the current shot on beats & drops.
      float focus = 0.0;
      if (SR_MODE == 0) focus = step(huv.x, 0.5) * step(0.5, huv.y);
      else if (SR_MODE == 1) focus = step(0.5, huv.x) * step(0.5, huv.y);
      else if (SR_MODE == 2 || SR_MODE == 4) focus = step(0.5, huv.x) * step(huv.y, 0.5);
      else focus = step(huv.x, 0.5) * step(huv.y, 0.5);
      float pulse = 0.92 + 0.32 * focus * (0.4 * uBeat + 0.8 * ramp);
      vec3 badgeCol = mix(tex.rgb, mix(tex.rgb, amber, 0.35), focus * ramp * 0.55);
      hud = mix(hud, badgeCol * pulse, tex.a);
      alpha = max(alpha, tex.a * 0.92);
    }
  }

  return vec4(hud, alpha);
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  vec2 suv = fragCoord / iResolution.xy;
  vec3 cyan = mix(vec3(0.10, 0.78, 0.95), rich(uPalette[1], 0.8), 0.45);
  vec3 amber = mix(vec3(1.00, 0.62, 0.16), rich(uPalette[2], 0.8), 0.45);
  vec3 white = mix(vec3(0.92, 0.96, 1.00), uPalette[3], 0.25);

  if (iChannelResolution[1].x < 2.0) {
    vec3 bg = mix(vec3(0.015, 0.02, 0.03), cyan * 0.08, exp(-length(p) * 2.5));
    outColor = vec4(bg, 1.0);
    return;
  }

  float t = uSceneTime * 0.22 + 0.55 * uFlow + 0.25 * uRise;
  float ramp = srRamp();
  float motion = uParams[0];
  float fxAmt = uParams[1];
  float hudAmt = uParams[3];

  vec2 c = srCoverUv(fragCoord, iChannelResolution[1].xy);
  vec2 pan = vec2(0.0);
  float zoom = 1.05;
  float tilt = 0.0;

  if (SR_MODE == 0) {
    // Shot 1: Hero Reveal (16s seamless loop) — beat-ramped zoom, tension pull & reverse scratch tilt.
    float orbit = uBarTime * TAU / 16.0 + uCam.x * TAU;
    float tensionPull = 0.035 * uTension + 0.05 * uAnticipation;
    pan = vec2(0.012 * sin(orbit), 0.006 * cos(orbit * 2.0)) * (0.3 + 0.7 * motion);
    zoom = 1.02 + tensionPull + 0.04 * ramp + 0.02 * uKickPulse + 0.015 * uSnare;
    tilt = 0.009 * sin(orbit) * motion + 0.008 * sin(uBeatTime * PI) * ramp;
  } else if (SR_MODE == 1) {
    // Shot 2: Alloy Wheels & Stance — low-angle lateral dolly past paws & chest.
    float track = sin(uBarTime * TAU / 6.0 + uCam.x * TAU);
    pan = vec2(0.042 * track, -0.012 + 0.008 * cos(t * 1.3)) * (0.3 + 0.9 * motion);
    zoom = 1.09 + 0.03 * ramp + 0.02 * uKickPulse;
    tilt = 0.01 * track * motion;
  } else if (SR_MODE == 2) {
    // Shot 3: Headlights & Grille — slow dramatic macro push-in toward eyes.
    float push = 0.5 - 0.5 * cos(uBarTime * TAU / 8.0 + uCam.x * TAU);
    zoom = 1.04 + (0.14 * push + 0.04 * uAnticipation) * (0.35 + 0.85 * motion) + 0.03 * ramp;
    pan = vec2(0.012 * sin(t * 0.7 + uCam.y * TAU), 0.018 * push * motion);
    tilt = 0.008 * sin(t * 0.5) * motion;
  } else if (SR_MODE == 3) {
    // Shot 4: Cold Start / Engine Roar — slow-mo shake & drop shutter surge.
    float roar = ramp * (0.4 + 0.9 * fxAmt);
    vec2 micro = (hash22(vec2(floor(uSceneTime * 36.0), uCam.z * 31.0)) - 0.5) * 0.005 * roar;
    pan = vec2(0.022 * sin(t * 1.1), 0.012 * cos(t * 0.9)) * motion + micro;
    zoom = 1.06 + 0.045 * roar + 0.02 * uKickPulse;
    tilt = 0.008 * sin(uBeatTime * PI * 0.5) * roar;
  } else {
    // Shot 5: Aerodynamic Profile — horizontal side tracking glide.
    float glide = sin(uBarTime * TAU / 8.0 + uCam.x * TAU);
    pan = vec2(0.045 * glide, 0.008 * sin(t * 1.2)) * (0.3 + 0.9 * motion);
    zoom = 1.09 + 0.025 * ramp + 0.015 * uKickPulse;
    tilt = -0.012 * glide * motion;
  }

  vec2 uv = rot(tilt) * c / zoom + 0.5 + pan;

  vec3 col = srSample(uv);

  // Natural studio grade without harsh contrast crush.
  col = pow(max(col, vec3(1e-6)), vec3(1.03)) * (0.98 + 0.10 * uEnergy);
  // The clips carry a cyan rim light; pull strongly blue-cyan pixels towards a neutral grey.
  float l = luma(col);
  float cool = smoothstep(0.02, 0.12, col.b - max(col.r, l));
  col = mix(col, vec3(l) * vec3(1.0, 0.99, 0.97), 0.75 * cool);

  // Mode-specific garage lighting touches (restrained to let the dog footage lead):
  float floorMask = smoothstep(0.02, -0.35, c.y);
  if (SR_MODE == 0) {
    float sweep = fract(uBeatTime * 0.08 + 0.15 * uFlow);
    float bar = exp(-sq((c.x + 0.85 - 1.7 * sweep) * 4.0)) * fxAmt;
    col += white * bar * floorMask * 0.14 * (0.3 + 0.7 * ramp);
  } else if (SR_MODE == 1) {
    float streak = 0.5 + 0.5 * sin(c.x * 16.0 - uBeatTime * PI * 0.5 + 2.0 * gnoise(c * 9.0));
    col += cyan * floorMask * pow(max(streak, 1e-6), 4.0) * fxAmt * (0.12 + 0.2 * uKickPulse);
  } else if (SR_MODE == 2) {
    vec2 eyeL = vec2(-0.085, 0.11);
    vec2 eyeR = vec2(0.085, 0.11);
    float gL = exp(-length((c - eyeL) * vec2(1.0, 2.2)) * 22.0);
    float gR = exp(-length((c - eyeR) * vec2(1.0, 2.2)) * 22.0);
    float glint = (gL + gR) * fxAmt * (0.12 + 0.25 * uBeat + 0.35 * ramp);
    col += mix(amber, white, 0.65) * glint;
  } else if (SR_MODE == 3) {
    float density = 0.18 + 0.5 * fxAmt;
    for (int l = 0; l < 2; l++) {
      float fl = float(l);
      vec2 g = (c * rot(0.3 * fl) + vec2(0.0, -0.05 * t * (1.0 + fl))) * (14.0 + 10.0 * fl);
      vec2 id = floor(g);
      vec2 h = hash22(id + fl * 37.0);
      vec2 d = fract(g) - 0.2 - 0.6 * h;
      float radialMask = smoothstep(0.08, 0.28, length(c)) * smoothstep(0.85, 0.35, length(c));
      float spark = exp(-dot(d, d) * (360.0 + 220.0 * fl)) * step(1.0 - density * 0.4, h.x) * radialMask;
      vec3 sc = mix(white, mix(amber, cyan, h.y), 0.55);
      col += sc * spark * (0.16 + 0.35 * uAir + 0.55 * ramp + 0.35 * uKickPulse);
    }
  } else {
    float lines = mix(4.0, 8.0, fxAmt);
    float yBand = c.y * lines;
    float idx = floor(yBand);
    float fy = fract(yBand) - 0.5;
    float curve = 0.12 * exp(-sq(c.x * 2.2)) * (0.5 + 0.5 * sin(idx * 1.7));
    float wave = abs(fy - curve);
    float flowPos = fract(c.x * 0.9 - uBeatTime * 0.35 - 0.4 * uFlow + hash11(idx) * 3.0);
    float dash = smoothstep(0.0, 0.15, flowPos) * smoothstep(0.75, 0.25, flowPos);
    float ribbon = exp(-wave * wave * 90.0) * dash * smoothstep(0.55, 0.1, abs(c.y));
    vec3 aeroCol = mix(cyan, amber, step(0.5, fract(idx * 0.37)));
    col += aeroCol * ribbon * fxAmt * (0.14 + 0.28 * uAir + 0.35 * ramp);
  }

  // Dealership HUD & telemetry overlay.
  if (hudAmt > 0.01) {
    vec4 hud = srTelemetry(suv, ramp, amber);
    col = mix(col, hud.rgb * 1.1, clamp(hud.a * hudAmt, 0.0, 1.0));
  }

  // Subtle commercial lens vignette.
  col *= 1.0 - 0.26 * dot(p, p);
  outColor = vec4(max(col, 0.0), 1.0);
}
`;

function showroomScene(
  id: string,
  name: string,
  mode: number,
  image: string,
  tags: SceneSpec['tags'],
  params: SceneSpec['params'],
): SceneSpec {
  return {
    id,
    name,
    tags,
    styles: ['dog-showroom'],
    feedback: false,
    enabled: true,
    bloom: 0.5,
    params,
    images: [image, HUD_IMAGE],
    source: `#define SR_MODE ${mode}\n${SHOWROOM_BODY}`,
  };
}

export const SHOWROOM_SCENES: SceneSpec[] = [
  showroomScene(
    'dog-reveal',
    '3/4 Reveal',
    0,
    'showroom/dog-reveal.jpg',
    ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'COOLDOWN', 'PEAK'],
    [param('Ramp', 0.8), param('Echo', 0.2), param('Reverse', 0.55), HUD_PARAM],
  ),
  showroomScene(
    'dog-stance',
    'Stance & Paws',
    1,
    'showroom/dog-stance.jpg',
    ['GROOVE', 'BUILDUP', 'PEAK'],
    [param('Dolly', 0.55), param('Sheen', 0.2), HUD_PARAM],
  ),
  showroomScene(
    'dog-headlights',
    'Headlights',
    2,
    'showroom/dog-headlights.jpg',
    ['AMBIENT', 'BUILDUP', 'DROP', 'COOLDOWN'],
    [param('Push', 0.6), param('Glint', 0.2), HUD_PARAM],
  ),
  showroomScene(
    'dog-cold-start',
    'Cold Start',
    3,
    'showroom/dog-cold-start.jpg',
    ['DROP', 'PEAK', 'GROOVE'],
    [param('Sparks', 0.25), param('Shutter', 0.45), HUD_PARAM],
  ),
  showroomScene(
    'dog-profile',
    'Aero Profile',
    4,
    'showroom/dog-profile.jpg',
    ['GROOVE', 'BUILDUP', 'PEAK', 'COOLDOWN'],
    [param('Track', 0.55), param('Lines', 0.2), HUD_PARAM],
  ),
];
