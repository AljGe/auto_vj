/**
 * One GLSL ES 3.00 wrapper for every scene, built-in or imported. Scene sources
 * contain only `void mainImage(out vec4 fragColor, in vec2 fragCoord)`, the
 * Shadertoy body convention, so pasted Shadertoy code works unchanged.
 *
 * Scene output is display-referred (sRGB-like, as on Shadertoy) and may exceed
 * 1.0: the composite linearises it, blooms, tonemaps and dithers.
 *
 * auto-vj uniforms:
 *
 * | Uniform | Meaning |
 * |---|---|
 * | `uPhase`, `uBarPhase` | beat and bar phase, 0..1 |
 * | `uBeat`, `uDownbeat` | decaying pulse, 1 on the beat / bar line |
 * | `uKick`, `uSnare`, `uMid`, `uAir` | band envelopes 0..1 (fast) |
 * | `uKickPulse` | peak-held kick, instant attack, ~0.2 s release |
 * | `uEnergy` | overall energy 0..1, smoothed (~0.2 s) |
 * | `uTension` | build-up tension 0..1 |
 * | `uState` | 0 AMBIENT, 1 GROOVE, 2 BUILDUP, 3 DROP, 4 COOLDOWN, 5 PEAK |
 * | `uSceneTime` | seconds in this scene |
 * | `uFlow` | integral of `uEnergy` dt in this scene (seconds) |
 * | `uRise` | integral of `uTension` dt in this scene (seconds) |
 * | `uBeatTime` | continuous beat count (index + phase), never runs backwards |
 * | `uBarTime` | continuous bar count (index + phase), never runs backwards |
 * | `uPhrasePhase` | 0..1 over the current phrase (8/16 bars) |
 * | `uSinceDrop` | seconds since the last entry into DROP (1e4 when none) |
 * | `uSection` | seconds since the director state last changed |
 * | `uDropIn` | beats until the forecast drop, counting down continuously (64 when none) |
 * | `uDropConf` | 0..1 confidence in that forecast |
 * | `uAnticipation` | 0..1 ramp over the last 4 bars before a forecast drop, scaled by its confidence; 0 after it |
 * | `uBpm`, `uBar` | tempo, bar index |
 * | `uPalette[4]` | director palette |
 * | `uParams[8]` | scene sliders 0..1 (`uParam0`..`uParam7` are aliases) |
 * | `uRateParams` | the same sliders frozen when the scene started: use for any rate |
 * | `uCam` | per-cut random seed |
 *
 * Never multiply a clock by a changing rate (`uSceneTime * (1.0 + uEnergy)`
 * jumps whenever the rate moves). Use the integrals instead:
 * `uSceneTime + 3.0 * uFlow` is the phase of a motion running at
 * `1.0 + 3.0 * uEnergy`, `uSceneTime + 4.0 * uRise` one at `1.0 + 4.0 * uTension`.
 */

export const SHADER_HEADER = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 iResolution;
uniform float iTime;
uniform int iFrame;
uniform vec4 iMouse;
uniform float iTimeDelta;
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
uniform sampler2D uDepthHiZ;
uniform sampler2D uPrepass;
uniform sampler2D uNoise;
uniform vec2 uDepthHiZRes;
uniform vec3 iChannelResolution[4];
uniform float iChannelTime[4];
uniform float uPhase;
uniform float uBarPhase;
uniform float uBeat;
uniform float uDownbeat;
uniform float uKick;
uniform float uSnare;
uniform float uMid;
uniform float uAir;
uniform float uEnergy;
uniform float uTension;
uniform int uState;
uniform float uSceneTime;
uniform float uBpm;
uniform float uBar;
uniform float uFlow;
uniform float uRise;
uniform float uBeatTime;
uniform float uBarTime;
uniform float uPhrasePhase;
uniform float uSinceDrop;
uniform float uSection;
uniform float uKickPulse;
uniform float uDropIn;
uniform float uDropConf;
uniform float uAnticipation;
uniform vec3 uPalette[4];
uniform float uParams[8];
uniform vec4 uRateParams;
uniform vec3 uCam;
#define uParam0 uParams[0]
#define uParam1 uParams[1]
#define uParam2 uParams[2]
#define uParam3 uParams[3]
#define uParam4 uParams[4]
#define uParam5 uParams[5]
#define uParam6 uParams[6]
#define uParam7 uParams[7]
#define texture2D texture
`;

export const SHADER_SUFFIX = `
void main() {
  mainImage(fragColor, gl_FragCoord.xy);
}
`;

export const SCENE_UNIFORMS = [
  'iResolution',
  'iTime',
  'iFrame',
  'iMouse',
  'iTimeDelta',
  'iChannel0',
  'iChannel1',
  'iChannel2',
  'iChannel3',
  'uDepthHiZ',
  'uPrepass',
  'uNoise',
  'uDepthHiZRes',
  'iChannelResolution',
  'iChannelTime',
  'uPhase',
  'uBarPhase',
  'uBeat',
  'uDownbeat',
  'uKick',
  'uSnare',
  'uMid',
  'uAir',
  'uEnergy',
  'uTension',
  'uState',
  'uSceneTime',
  'uBpm',
  'uBar',
  'uFlow',
  'uRise',
  'uBeatTime',
  'uBarTime',
  'uPhrasePhase',
  'uSinceDrop',
  'uSection',
  'uKickPulse',
  'uDropIn',
  'uDropConf',
  'uAnticipation',
  'uPalette',
  'uParams',
  'uRateParams',
  'uCam',
] as const;

export type SceneUniform = (typeof SCENE_UNIFORMS)[number];
