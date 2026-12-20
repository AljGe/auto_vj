/**
 * Dog Showroom: silky beat-locked Speed-Ramp Orbit / Velocity Zoom animal
 * portraits in a sunlit brutalist concrete courtyard. Pure smooth optical
 * camera physics (temporal frame crossfade, continuous velocity-coupled zoom
 * breath, level 3-axis gimbal horizon, smooth 11-tap directional/radial motion
 * blur, and subtle lens breathing) with zero jitter, HUD, or artificial overlays.
 */

import type { SceneSpec } from '../engine/showState';
import { COMMON, param } from './lib';

const VELOCITY_ORBIT_SHADER = `${COMMON}
vec2 vzCoverUv(vec2 fragCoord, vec2 imgRes) {
  vec2 img = max(imgRes, vec2(1.0));
  float sa = iResolution.x / max(iResolution.y, 1.0);
  float ia = img.x / img.y;
  vec2 uv = fragCoord / iResolution.xy - 0.5;
  if (sa > ia) uv.y *= ia / sa;
  else uv.x *= sa / ia;
  return uv;
}

vec2 vzMirrorUv(vec2 uv) {
  vec2 m = abs(mod(uv, 2.0) - 1.0);
  return clamp(1.0 - m, 0.0015, 0.9985);
}

// Smoothly crossfades the two neighboring GPU timeline frames for liquid slow-mo.
vec3 vzSampleFrame(vec2 uv) {
  vec2 muv = vzMirrorUv(uv);
  vec3 c0 = texture(iChannel1, muv).rgb;
  float blend = iChannelTime[3];
  if (blend > 0.001 && iChannelResolution[3].x > 2.0) {
    vec3 c1 = texture(iChannel3, muv).rgb;
    return mix(c0, c1, smoothstep(0.0, 1.0, clamp(blend, 0.0, 1.0)));
  }
  return c0;
}

void mainImage(out vec4 outColor, in vec2 fragCoord) {
  vec2 p = centered(fragCoord);
  if (iChannelResolution[1].x < 2.0) {
    vec3 bg = vec3(0.03, 0.03, 0.032) * (1.0 - 0.3 * dot(p, p));
    outColor = vec4(bg, 1.0);
    return;
  }

  float velAmt = uParams[0];
  float zoomAmt = uParams[1];
  float rollAmt = uParams[2];
  float rewindAmt = uParams[3];

  // Instantaneous signed playhead speed & normalized orbit position (0.5 = 0.5x snout center).
  float orbitPos = iChannelTime[0];
  float rate = iChannelTime[2];
  bool hasVideo = abs(rate) > 1e-4 || iChannelTime[1] > 1e-4;
  if (!hasVideo) {
    float beatWave = pow(max(0.5 + 0.5 * cos(uBeatTime * PI * 0.5), 1e-5), 2.5);
    rate = (0.2 + 6.5 * beatWave * (0.4 + 0.6 * uEnergy)) * (0.2 + 0.8 * velAmt);
    orbitPos = 0.5;
  }

  float absRate = abs(rate);
  float dir = rate < 0.0 ? -1.0 : 1.0;
  float revBoost = rate < -0.25 ? (1.0 + 0.18 * rewindAmt) : 1.0;
  // Continuous smooth motion-blur curve: 0 during slow-mo snout glide, rising silky to 1 at sweep peak.
  float whip = smoothstep(1.3, 6.8, absRate) * (0.25 + 0.75 * velAmt);
  float signedWhip = dir * whip;

  // Smooth drop swell & optional 360-degree twist only when Roll > 0.5.
  float inDrop = step(0.0, uSinceDrop) * step(uSinceDrop, 0.85);
  float dropPhase = clamp(uSinceDrop / 0.85, 0.0, 1.0);
  float dropBell = sin(dropPhase * PI);
  float dropSmooth = inDrop * dropBell * dropBell;
  float spinEnable = step(0.5, rollAmt);
  float spinEase = smoothstep(0.0, 1.0, smoothstep(0.0, 1.0, dropPhase));
  float spin360 = inDrop * spinEnable * TAU * spinEase;
  float spinVel = inDrop * spinEnable * dropBell * dropBell;

  // Level 3-axis gimbal horizon during all sweeps (no awkward sideways tilt).
  float rollAngle = spin360;

  // Smooth Velocity Zoom:
  //   - Gently pushes IN as the camera glides into the 0.5x snout (orbitPos ~ 0.5)
  //   - Smoothly breathes wide during the fast side sweeps
  //   - Soft, fluid beat/kick breath (no jarring jump or shake)
  float snoutFocus = exp(-sq((orbitPos - 0.5) * 3.2));
  float kickSmooth = smoothstep(0.0, 1.0, clamp(uKickPulse, 0.0, 1.0));
  float snoutZoom = 0.11 * snoutFocus * zoomAmt;
  float beatBreath = (0.075 * kickSmooth + 0.03 * uBeat) * zoomAmt;
  float dropZoom = 0.16 * dropSmooth * zoomAmt;
  float buildPull = (0.14 * uAnticipation + 0.04 * uTension) * zoomAmt;
  float whipWide = -0.05 * whip * zoomAmt;
  float rollComp = 0.36 * abs(sin(rollAngle));
  float zoom = max(1.01, 1.03 + rollComp + snoutZoom + beatBreath + dropZoom + buildPull + whipWide);

  vec2 c = vzCoverUv(fragCoord, iChannelResolution[1].xy);

  // Refined wide-angle lens breath at peak sweep speed; optically rectilinear in slow-mo.
  float barrel = (0.13 * whip + 0.22 * spinVel) * (0.3 + 0.7 * zoomAmt);
  vec2 cb = c * (1.0 + barrel * dot(c, c));

  vec2 uv = rot(rollAngle) * cb / zoom + 0.5;

  // Silky 11-tap RSMB-style directional sweep + soft radial zoom motion blur (zero blur in slow-mo).
  float subjectProtect = smoothstep(0.08, 0.36, length(c * vec2(1.0, 0.85)));
  vec2 orbitVec = vec2(signedWhip * 0.048 * (0.20 + 0.80 * subjectProtect), 0.0) * revBoost;
  vec2 radialVec = c * (0.030 * whip * zoomAmt + 0.035 * dropSmooth * zoomAmt);
  vec2 tangent = vec2(-c.y, c.x);
  vec2 spinVec = tangent * (0.095 * spinVel * rollAmt);

  vec2 blurVec = rot(rollAngle) * (orbitVec + radialVec + spinVec) / zoom;
  float blurMag = length(blurVec);
  if (blurMag > 0.095) {
    blurVec *= 0.095 / blurMag;
    blurMag = 0.095;
  }

  vec3 col;
  if (blurMag > 0.0012) {
    col = vec3(0.0);
    float wSum = 0.0;
    for (int i = -5; i <= 5; i++) {
      float fi = float(i) / 5.0 * 0.5;
      float w = exp(-fi * fi * 4.5);
      col += vzSampleFrame(uv + blurVec * fi) * w;
      wSum += w;
    }
    col /= wSum;
  } else {
    col = vzSampleFrame(uv);
  }

  // Subtle optical outer-corner chromatic dispersion only at peak sweep velocity.
  float caDrive = max(whip, spinVel);
  float caAmt = 0.0028 * caDrive * dot(c, c) * (0.35 + 0.65 * zoomAmt);
  if (caAmt > 0.0002) {
    vec2 caDir = rot(rollAngle) * normalize(c + vec2(1e-5)) * caAmt;
    float rTap = vzSampleFrame(uv + caDir).r;
    float bTap = vzSampleFrame(uv - caDir).b;
    col.r = mix(col.r, rTap, 0.6);
    col.b = mix(col.b, bTap, 0.6);
  }

  // Clean natural filmic contrast & subtle drop shutter lift.
  col = pow(max(col, vec3(1e-6)), vec3(1.025)) * (1.0 + 0.08 * dropSmooth + 0.025 * kickSmooth);

  // Whisper of 35mm grain + gentle 24mm lens vignette.
  float grain = (hash21(fragCoord + fract(uSceneTime * 24.0) * 193.0) - 0.5) * 0.01;
  col += grain;
  col *= 1.0 - (0.15 + 0.07 * whip) * dot(p, p);
  outColor = vec4(max(col, 0.0), 1.0);
}
`;

function orbitShowroomScene(
  id: string,
  name: string,
  image: string,
  tags: SceneSpec['tags'],
): SceneSpec {
  return {
    id,
    name,
    tags,
    styles: ['dog-showroom'],
    feedback: false,
    enabled: true,
    orbitVideo: true,
    bloom: 0.22,
    params: [
      param('Velocity', 0.82),
      param('Zoom', 0.78),
      param('Roll', 0.2),
      param('Rewind', 0.5),
    ],
    images: [image],
    source: VELOCITY_ORBIT_SHADER,
  };
}

export const SHOWROOM_SCENES: SceneSpec[] = [
  orbitShowroomScene(
    'orbit-dog',
    'Orbit: Street Dog',
    'showroom/orbit-dog.jpg',
    ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN'],
  ),
  orbitShowroomScene(
    'orbit-cow',
    'Orbit: Cow',
    'showroom/orbit-cow.jpg',
    ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN'],
  ),
  orbitShowroomScene(
    'orbit-trex',
    'Orbit: T-Rex',
    'showroom/orbit-trex.jpg',
    ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN'],
  ),
];
