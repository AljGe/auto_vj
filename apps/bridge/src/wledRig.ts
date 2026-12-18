/**
 * Multi-zone RGBW party lighting engine and ABL-aware power budgeter.
 * Pure and deterministic: maps the show director's state, beat/bar counters,
 * drop forecasts, Duality world and envelopes onto a 1m dual-rail rod plus a
 * 5m Front->Back room strip using dedicated W-channel transients.
 */

import type { DirectorState, PatternFamily, Rgb, WledEnv, WledState } from './wled.js';

export type WledRigMode = 'single' | 'party-rod-room';

export interface WledZoneSpan {
  start: number;
  len: number;
  reverse?: boolean;
}

export interface WledRigConfig {
  mode: WledRigMode;
  rodUpper: WledZoneSpan;
  rodLower: WledZoneSpan;
  room: WledZoneSpan;
}

export interface WledBusInfo {
  start: number;
  len: number;
  reverse?: boolean;
  ledMa?: number;
}

export interface WledPowerConfig {
  /** Total controller ABL ceiling in mA (e.g. 2050 mA on 12V 2.25A PSU). */
  maxPowerMa: number;
  /** Full-RGBW current per pixel in mA (75 mA for 12V WS2814 3-LED/px). */
  ledMa: number;
  /** Baseline ESP8266 + idle strip current reserved from maxPowerMa. */
  baseMa: number;
}

export const DEFAULT_POWER_CONFIG: WledPowerConfig = {
  maxPowerMa: 2050,
  ledMa: 75,
  baseMa: 100,
};

export const PARTY_ROD_ROOM_RIG: WledRigConfig = {
  mode: 'party-rod-room',
  rodUpper: { start: 0, len: 21, reverse: false },
  rodLower: { start: 21, len: 21, reverse: false },
  room: { start: 42, len: 100, reverse: false },
};

export const SINGLE_BAR_RIG: WledRigConfig = {
  mode: 'single',
  rodUpper: { start: 0, len: 21, reverse: false },
  rodLower: { start: 21, len: 21, reverse: false },
  room: { start: 42, len: 100, reverse: false },
};

const TAU = Math.PI * 2;
const CUT_MS = 320;
const MAX_LEDS = 4096;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

function cloneRig(rig: WledRigConfig): WledRigConfig {
  return {
    mode: rig.mode,
    rodUpper: { ...rig.rodUpper },
    rodLower: { ...rig.rodLower },
    room: { ...rig.room },
  };
}

/** Picks the default rig layout from detected WLED bus geometry. */
export function defaultRigForHardware(
  leds: number,
  rgbw = false,
  buses?: WledBusInfo[],
): WledRigConfig {
  if (buses && buses.length >= 2 && buses[0].len === 42 && buses[1].len >= 40) {
    return {
      mode: 'party-rod-room',
      rodUpper: { start: buses[0].start, len: 21, reverse: false },
      rodLower: { start: buses[0].start + 21, len: 21, reverse: false },
      room: { start: buses[1].start, len: buses[1].len, reverse: false },
    };
  }
  if (leds === 142 && rgbw) return cloneRig(PARTY_ROD_ROOM_RIG);
  return cloneRig(SINGLE_BAR_RIG);
}

function parseZoneSpan(value: unknown, fallback: WledZoneSpan, totalLeds: number): WledZoneSpan {
  if (typeof value !== 'object' || value === null) return { ...fallback };
  const raw = value as Record<string, unknown>;
  const start =
    typeof raw.start === 'number' && Number.isFinite(raw.start)
      ? Math.max(0, Math.min(totalLeds, Math.floor(raw.start)))
      : fallback.start;
  const maxLen = Math.max(0, totalLeds - start);
  const len =
    typeof raw.len === 'number' && Number.isFinite(raw.len)
      ? Math.max(0, Math.min(maxLen, Math.floor(raw.len)))
      : Math.min(maxLen, fallback.len);
  const reverse = typeof raw.reverse === 'boolean' ? raw.reverse : Boolean(fallback.reverse);
  return { start, len, reverse };
}

/** Validates and clamps a rig config payload from disk or HTTP API. */
export function normalizeRigConfig(value: unknown, totalLeds: number): WledRigConfig | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const mode: WledRigMode | null =
    raw.mode === 'single' || raw.mode === 'party-rod-room' ? raw.mode : null;
  if (!mode) return null;
  const cap = Math.max(1, Math.min(MAX_LEDS, Math.floor(totalLeds)));
  return {
    mode,
    rodUpper: parseZoneSpan(raw.rodUpper, PARTY_ROD_ROOM_RIG.rodUpper, cap),
    rodLower: parseZoneSpan(raw.rodLower, PARTY_ROD_ROOM_RIG.rodLower, cap),
    room: parseZoneSpan(raw.room, PARTY_ROD_ROOM_RIG.room, cap),
  };
}

/** Stable 0..1 hash of two integers, for sparkle and glitch effects. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ 0xc2b2ae35, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function paletteAt(state: WledState, nowMs: number): Rgb[] {
  const t =
    state.paletteDurMs > 0
      ? Math.min(1, Math.max(0, (nowMs - state.paletteStartMs) / state.paletteDurMs))
      : 1;
  const out: Rgb[] = [];
  for (let i = 0; i < 4; i++) {
    const a = state.paletteFrom[i] ?? state.paletteTo[i] ?? [0, 0, 0];
    const b = state.paletteTo[i] ?? a;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  return out;
}

function saturate(c: Rgb, amount: number): Rgb {
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return [
    clamp01(lum + (c[0] - lum) * amount),
    clamp01(lum + (c[1] - lum) * amount),
    clamp01(lum + (c[2] - lum) * amount),
  ];
}

/**
 * Normalizes a screen-sampled or director RGB stop for LED fixtures: strips
 * excess neutral gray to keep hues saturated on RGBW, then scales the peak
 * channel to `targetPeak` so dark/moody scenes still drive bright, vivid LEDs.
 */
function vividLedColor(c: Rgb, targetPeak: number): Rgb {
  const maxC = Math.max(c[0], c[1], c[2]);
  const minC = Math.min(c[0], c[1], c[2]);
  if (maxC < 0.015) return [0, targetPeak * 0.6, targetPeak];
  const chroma = maxC - minC;
  const strip = chroma > 0.04 ? minC * 0.52 : minC * 0.15;
  const r = Math.max(0, c[0] - strip);
  const g = Math.max(0, c[1] - strip);
  const b = Math.max(0, c[2] - strip);
  const peak = Math.max(r, g, b);
  if (peak < 1e-4) return [targetPeak, targetPeak, targetPeak];
  const scale = targetPeak / peak;
  return [clamp01(r * scale), clamp01(g * scale), clamp01(b * scale)];
}

function beatPhase(state: WledState, nowMs: number): number {
  if (state.beatDueMs === null || !(state.periodMs > 0)) return 0;
  const beats = (nowMs - state.beatDueMs) / state.periodMs;
  const phase = beats - Math.floor(beats);
  return Number.isFinite(phase) ? phase : 0;
}

/** Active strobe state: returns lit gate (0/1) and pulse index, or null when off. */
function strobeInfo(
  state: WledState,
  nowMs: number,
): { gate: number; pulseIndex: number; subdivision: number } | null {
  const strobe = state.strobe;
  if (!strobe || !strobe.on) return null;
  const bpm = state.bpm > 0 ? state.bpm : 120;
  const maxHz = strobe.maxHz > 0 ? strobe.maxHz : 3;
  const rate = Math.min((bpm / 60) * strobe.subdivision, maxHz);
  if (!(rate > 0)) return null;
  const cycles = (nowMs / 1000) * rate;
  const pulseIndex = Math.floor(cycles);
  const gate = cycles - pulseIndex < 0.42 ? 1 : 0;
  return { gate, pulseIndex, subdivision: strobe.subdivision };
}

function patternAt(
  pattern: PatternFamily,
  u: number,
  phase: number,
  k: number,
  nowMs: number,
  state: WledState,
  reversePhase = false,
): number {
  const ph = reversePhase ? 1 - phase : phase;
  switch (pattern) {
    case 'wave': {
      const wave = 0.5 + 0.5 * Math.sin(TAU * (u * 2 - ph));
      return Math.pow(wave, 1.0 + 0.9 * Math.max(0.2, state.contrast));
    }
    case 'bars': {
      const segments = 5;
      const seg = Math.min(segments - 1, Math.floor(u * segments));
      const head = Math.floor(ph * segments) % segments;
      return seg === head ? 1 : 0;
    }
    case 'sparkle': {
      const h = hash(k, Math.floor(nowMs / 85));
      const threshold = 0.87 - 0.1 * Math.max(0.1, state.bloom);
      return h > threshold ? (h - threshold) / (1 - threshold) : 0;
    }
    case 'orbit':
      return Math.pow(0.5 + 0.5 * Math.sin(TAU * (u - ph * 0.25)), 1.6);
    case 'confetti': {
      const h = hash(k, Math.floor(nowMs / 110));
      return h > 0.78 ? 1 : 0;
    }
    case 'chase':
    default: {
      const d = Math.abs(u - ph) * Math.max(0.5, state.zoom);
      const tail = 9 / (0.5 + Math.max(0.1, state.bloom));
      return Math.pow(Math.exp(-d * tail), 0.7 + 0.7 * Math.max(0.2, state.contrast));
    }
  }
}

function cutMarkerAt(fx: string, u: number, cutT: number, idx: number, nowMs: number): number {
  if (cutT < 0 || cutT >= 1) return 0;
  switch (fx) {
    case 'wipe':
    case 'slices':
    case 'blinds':
    case 'checker':
    case 'doors':
    case 'cube':
    case 'flip':
    case 'page-curl':
    case 'crinkle':
    case 'shatter':
    case 'star-wipe':
    case 'heart-wipe':
    case 'newspaper':
    case 'crt-off':
    case 'meteor':
    case 'petal-cascade':
    case 'lotus-fold':
    case 'mist-part':
    case 'ash-drift':
    case 'aero-wipe':
    case 'alegria-wipe':
      return Math.exp(-Math.abs(u - cutT) * 18) * (1 - cutT);
    case 'petal-unfurl':
    case 'corolla-iris':
    case 'pollen-pulse':
    case 'kaleido-bloom':
    case 'pentimento':
    case 'portal-veil':
    case 'light-veil':
    case 'solarize':
    case 'ink-bloom':
      return Math.exp(-Math.abs(Math.abs(u - 0.5) * 2 - cutT) * 14) * (1 - cutT);
    case 'glitch':
    case 'jelly':
    case 'whip':
    case 'pixelate':
      return hash(idx, Math.floor(nowMs / 30)) > 0.55 ? 1 - cutT : 0;
    default:
      return Math.exp(-cutT * 5) * 0.75;
  }
}

/** Light perceptual curve for linear UDP input (`live.no-gc: true` on WLED). */
function gammaRgb(v: number): number {
  if (v <= 0.008) return 0;
  return clamp255(Math.pow(clamp01(v), 1.15) * 255);
}

function gammaW(v: number): number {
  if (v <= 0.008) return 0;
  return clamp255(Math.pow(clamp01(v), 1.1) * 255);
}

/** Estimates total controller + LED draw in mA for a 4-byte-per-pixel RGBW frame. */
export function estimateRgbwCurrentMa(
  rgbw: Uint8Array,
  power: WledPowerConfig = DEFAULT_POWER_CONFIG,
): number {
  let sum = 0;
  for (let i = 0; i < rgbw.length; i++) sum += rgbw[i];
  const leds = Math.floor(rgbw.length / 4);
  const chMa = Math.max(1, power.ledMa) / 4;
  // WLED adds ~1 mA quiescent IC current per pixel on top of the MCU base.
  return power.baseMa + leds + (sum / 255) * chMa;
}

/**
 * Composites elastic `wash` and protected `accent` layers into gamma-shaped
 * RGBW bytes while staying under `power.maxPowerMa` (preventing WLED's global
 * ABL from dimming hero strobes and drop blinders).
 */
export function compositeWithPowerBudget(
  wash: Float32Array,
  accent: Float32Array,
  brightness: number,
  power: WledPowerConfig = DEFAULT_POWER_CONFIG,
): Uint8Array {
  const len = wash.length;
  const out = new Uint8Array(len);
  const bri = clamp01(brightness);
  if (len === 0 || bri <= 0) return out;

  const leds = Math.floor(len / 4);
  const chMa = Math.max(1, power.ledMa) / 4;
  // Reserve MCU base + 1 mA/pixel quiescent draw and a small 3% headroom below ABL.
  const budgetMa = Math.max(0, (power.maxPowerMa - power.baseMa - leds) * 0.97);

  const encode = (washScale: number): number => {
    let byteSum = 0;
    for (let i = 0; i < len; i += 4) {
      const r = gammaRgb((wash[i] * washScale + accent[i]) * bri);
      const g = gammaRgb((wash[i + 1] * washScale + accent[i + 1]) * bri);
      const b = gammaRgb((wash[i + 2] * washScale + accent[i + 2]) * bri);
      const w = gammaW((wash[i + 3] * washScale + accent[i + 3]) * bri);
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = w;
      byteSum += r + g + b + w;
    }
    return (byteSum / 255) * chMa;
  };

  if (!(power.maxPowerMa > 0)) {
    encode(1);
    return out;
  }

  const fullMa = encode(1);
  if (fullMa <= budgetMa) return out;

  const accentOnlyMa = encode(0);
  if (accentOnlyMa >= budgetMa) {
    if (accentOnlyMa > 0) {
      const scale = budgetMa / accentOnlyMa;
      for (let i = 0; i < len; i++) out[i] = Math.floor(out[i] * scale);
    }
    return out;
  }

  // Binary-search elastic wash multiplier while keeping hero accents at 100%.
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 5; iter++) {
    const mid = (lo + hi) * 0.5;
    if (encode(mid) <= budgetMa) lo = mid;
    else hi = mid;
  }
  encode(lo);
  return out;
}

function addPixel(buf: Float32Array, idx: number, r: number, g: number, b: number, w: number): void {
  const o = idx * 4;
  buf[o] += r;
  buf[o + 1] += g;
  buf[o + 2] += b;
  buf[o + 3] += w;
}

function forZone(
  span: WledZoneSpan,
  totalLeds: number,
  fn: (idx: number, k: number, u: number) => void,
): void {
  const len = Math.max(0, Math.floor(span.len));
  for (let k = 0; k < len; k++) {
    const phys = span.start + (span.reverse ? len - 1 - k : k);
    if (phys < 0 || phys >= totalLeds) continue;
    const u = len <= 1 ? 0.5 : k / (len - 1);
    fn(phys, k, u);
  }
}

/**
 * Renders the 6-second zone wiring verification overlay:
 * Upper Rod = Cyan, Lower Rod = Magenta, Room = dim blue full-strip bed with
 * Amber Front anchor (first 5 px), Green Back anchor (last 5 px), and a wide
 * pure-W comet sweeping cleanly from Front (0%) -> Back (100%).
 */
function renderZoneTest(
  leds: number,
  rig: WledRigConfig,
  nowMs: number,
  startMs: number | null,
  brightness: number,
  power: WledPowerConfig,
): Uint8Array {
  const wash = new Float32Array(leds * 4);
  const accent = new Float32Array(leds * 4);
  const elapsed = startMs !== null ? Math.max(0, nowMs - startMs) : nowMs;
  const sweep = ((elapsed % 3000) / 3000) * 1.12 - 0.04;

  if (rig.mode === 'single') {
    for (let i = 0; i < leds; i++) {
      const u = leds <= 1 ? 0.5 : i / (leds - 1);
      const comet = Math.exp(-Math.abs(u - sweep) * 14);
      addPixel(wash, i, 0.0, 0.25, 0.4, 0);
      addPixel(accent, i, 0, 0, 0, comet);
    }
    return compositeWithPowerBudget(wash, accent, brightness, power);
  }

  forZone(rig.rodUpper, leds, (idx) => {
    addPixel(accent, idx, 0, 0.65, 0.75, 0);
  });
  forZone(rig.rodLower, leds, (idx) => {
    addPixel(accent, idx, 0.75, 0, 0.65, 0);
  });
  const roomLen = Math.max(1, Math.floor(rig.room.len));
  forZone(rig.room, leds, (idx, k, u) => {
    // Visible blue bed across the whole 5m strip confirms every pixel is reachable.
    addPixel(wash, idx, 0.0, 0.0, 0.24, 0);
    // Amber Front anchor (first 5 px near DJ booth), Green Back anchor (last 6 px at far end).
    if (k < 5) addPixel(accent, idx, 0.95, 0.42, 0.0, 0);
    else if (k >= roomLen - 6) addPixel(accent, idx, 0.0, 0.95, 0.2, 0);
    const comet = Math.exp(-Math.abs(u - sweep) * 14);
    if (comet > 0.05) addPixel(accent, idx, 0, 0, 0, comet);
  });
  return compositeWithPowerBudget(wash, accent, brightness, power);
}

/**
 * Renders one 4-byte-per-pixel RGBW frame for the party rig (or single RGBW
 * bar) with club/rave state choreography, pure-W transients, and ABL budgeting.
 */
export function renderRigRgbw(
  state: WledState,
  nowMs: number,
  leds: number,
  rig: WledRigConfig = PARTY_ROD_ROOM_RIG,
  env: WledEnv = state,
  brightness = 1,
  power: WledPowerConfig = DEFAULT_POWER_CONFIG,
): Uint8Array {
  const n = Number.isFinite(leds) ? Math.max(0, Math.min(MAX_LEDS, Math.floor(leds))) : 0;
  if (n <= 0) return new Uint8Array(0);
  if (state.blackout) return new Uint8Array(n * 4);

  if (state.zoneTestUntilMs !== null && nowMs < state.zoneTestUntilMs) {
    return renderZoneTest(n, rig, nowMs, state.zoneTestStartMs, brightness, power);
  }

  const wash = new Float32Array(n * 4);
  const accent = new Float32Array(n * 4);

  // Strobe override: pure W channel (RGB = 0) at capped flash-safe rate.
  // Alternates odd/even 1m room zones so all-rod + half-room hits 100% under ABL.
  const strobe = strobeInfo(state, nowMs);
  if (strobe !== null) {
    if (strobe.gate === 1) {
      if (rig.mode === 'party-rod-room') {
        forZone(rig.rodUpper, n, (idx) => addPixel(accent, idx, 0, 0, 0, 1));
        forZone(rig.rodLower, n, (idx) => addPixel(accent, idx, 0, 0, 0, 1));
        forZone(rig.room, n, (idx, _k, u) => {
          const zone = Math.min(4, Math.floor(u * 5));
          const zA = (strobe.pulseIndex * 2) % 5;
          const zB = (zA + 2) % 5;
          if (zone === zA || zone === zB) addPixel(accent, idx, 0, 0, 0, 1);
        });
      } else {
        for (let i = 0; i < n; i++) addPixel(accent, i, 0, 0, 0, 0.92);
      }
    }
    return compositeWithPowerBudget(wash, accent, brightness, power);
  }

  // Normalize palette stops for bright, vivid LED output regardless of dark screen scenes.
  const palPeaks = [0.55, 0.9, 1.0, 1.0];
  const rawPal = paletteAt(state, nowMs).map((c, idx) =>
    vividLedColor(saturate(c, Math.max(1.15, state.saturation)), palPeaks[idx] ?? 1.0),
  );
  const dark = rawPal[0];
  const base = rawPal[1];
  const bright = rawPal[2];
  const palAccent = rawPal[3];

  const tension = clamp01(state.tension);
  const br = base[0] + (palAccent[0] - base[0]) * tension * 0.55;
  const bg = base[1] + (palAccent[1] - base[1]) * tension * 0.55;
  const bb = base[2] + (palAccent[2] - base[2]) * tension * 0.55;

  const periodMs = state.periodMs > 0 ? state.periodMs : 500;
  // When no audio beats are arriving yet, animate smoothly across the full rig
  // rather than parking at phase = 0 near the front of the 5m strip.
  const idleNoBeat = state.beatDueMs === null || nowMs - state.beatDueMs > 4000;
  const phase = idleNoBeat ? (nowMs / 1800) % 1 : beatPhase(state, nowMs);
  const beatIdx = Math.max(0, Math.floor(state.beatIndex));
  const barIdx = Math.max(0, Math.floor(state.barIndex));
  const evenBeat = (beatIdx & 1) === 0;
  const slowClock = (nowMs / Math.max(250, periodMs * 4)) % 1;

  const kick = clamp01(env.kick);
  const snare = clamp01(env.snare);
  const mid = clamp01(env.mid);
  const air = clamp01(env.air);
  const downbeat =
    state.downbeatDueMs === null ? 0 : Math.exp(-Math.max(0, nowMs - state.downbeatDueMs) / 150);
  const flash = state.flash
    ? clamp01(state.flash.amp) * Math.exp(-Math.max(0, nowMs - state.flash.dueMs) / 115)
    : 0;
  const sting = state.sting ? Math.exp(-Math.max(0, nowMs - state.sting.dueMs) / 260) : 0;
  const sc: Rgb = state.sting
    ? [state.sting.color[0] / 255, state.sting.color[1] / 255, state.sting.color[2] / 255]
    : [0, 0, 0];

  const cutT = state.cut ? (nowMs - state.cut.dueMs) / CUT_MS : 2;
  const cutFx = state.cut?.fx ?? '';
  const cutCross = state.cut?.cross;
  const crossT = state.cut && cutCross ? (nowMs - state.cut.dueMs) / periodMs : 2;

  const dropInBeats =
    state.dropAtMs !== null ? (state.dropAtMs - nowMs) / periodMs : state.dropIn;
  const dropConf = clamp01(state.dropConf);
  const anticipation =
    dropConf >= 0.45 && dropInBeats > 0 && dropInBeats <= 16
      ? clamp01(1 - dropInBeats / 16) * dropConf
      : 0;
  const preDropVacuum = dropConf >= 0.5 && dropInBeats > 0 && dropInBeats <= 1.0;

  const sinceDropBeats =
    state.dropDueMs !== null && nowMs >= state.dropDueMs ? (nowMs - state.dropDueMs) / periodMs : 99;
  const dropActive = state.director === 'DROP' || (sinceDropBeats >= 0 && sinceDropBeats < 2.0);

  // Duality side modulates dark negative space vs bright transient energy.
  const dualityWash = state.world === 'dark' ? 0.85 : state.world === 'light' ? 1.1 : 1.0;
  const dualityWhite = state.world === 'dark' ? 0.85 : 1.0;
  const dir: DirectorState = idleNoBeat && !dropActive && state.director === 'GROOVE' ? 'AMBIENT' : state.director;

  // Buildup shutter: strictly <= 3 Hz flash-safe cap.
  const buildHz = Math.min(3, (state.bpm > 0 ? state.bpm : 120) / 60 * (tension > 0.65 ? 2 : 1));
  const buildCycle = (nowMs / 1000) * buildHz;
  const buildShutterOn = buildCycle - Math.floor(buildCycle) < 0.35;
  const buildShutterRail = Math.floor(buildCycle) & 1;

  // Single-bar RGBW fallback mode (for generic single-strip RGBW setups).
  if (rig.mode === 'single') {
    const level = clamp01(0.2 + 0.8 * Math.max(mid, air * 0.9));
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0.5 : i / (n - 1);
      const pat = patternAt(state.pattern, u, phase, i, nowMs, state);
      const pulse = kick * (0.25 + 0.75 * Math.exp(-Math.abs(u - 0.5) * 4.5));
      const edge = snare * Math.pow(Math.abs(u - 0.5) * 2, 1.4);
      const cut = cutMarkerAt(cutFx, u, cutT, i, nowMs);
      const wHit = clamp01(flash + edge * 0.65 + cut * 0.75 + downbeat * 0.45) * dualityWhite;
      addPixel(
        wash,
        i,
        (dark[0] * (1 - level) * 0.45 + br * level * 0.65) * dualityWash,
        (dark[1] * (1 - level) * 0.45 + bg * level * 0.65) * dualityWash,
        (dark[2] * (1 - level) * 0.45 + bb * level * 0.65) * dualityWash,
        0,
      );
      addPixel(
        accent,
        i,
        bright[0] * pat * 0.95 + palAccent[0] * pulse * 0.6 + sc[0] * sting * 0.5,
        bright[1] * pat * 0.95 + palAccent[1] * pulse * 0.55 + sc[1] * sting * 0.5,
        bright[2] * pat * 0.95 + palAccent[2] * pulse * 0.5 + sc[2] * sting * 0.5,
        wHit,
      );
    }
    return compositeWithPowerBudget(wash, accent, brightness, power);
  }

  // ── 1m DUAL-RAIL PARALLEL ROD (Upper 0..20, Lower 21..41, both L -> R) ──
  const renderRodRail = (span: WledZoneSpan, isUpper: boolean): void => {
    const railBit = isUpper ? 0 : 1;
    const beatEmphasis = (evenBeat ? 0 : 1) === railBit ? 1.0 : 0.45;

    forZone(span, n, (idx, k, u) => {
      const distCenter = Math.abs(u - 0.5) * 2; // 0 at center, 1 at ends
      const centerEnv = Math.exp(-distCenter * 3.4);
      const edgeEnv = Math.pow(distCenter, 1.8);
      const cut = cutMarkerAt(cutFx, u, cutT, idx, nowMs);
      let wr = 0;
      let wg = 0;
      let wb = 0;
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let aw = 0;

      if (preDropVacuum) {
        // Dramatic 1-beat breath: compress rod to a razor-sharp central white pinpoint.
        const pin = Math.exp(-distCenter * 10);
        ar = palAccent[0] * pin * 0.4;
        ag = palAccent[1] * pin * 0.4;
        ab = palAccent[2] * pin * 0.4;
        aw = pin * 0.95;
      } else if (dropActive && sinceDropBeats < 1.0) {
        // Beat-1 pure-W blinder decaying into alternating rail slam bars.
        const blinder = Math.exp(-sinceDropBeats * 4.2);
        const railAlt = ((Math.floor(sinceDropBeats * 4) + railBit) & 1) === 0 ? 1 : 0.15;
        ar = palAccent[0] * railAlt * 0.85;
        ag = palAccent[1] * railAlt * 0.85;
        ab = palAccent[2] * railAlt * 0.85;
        aw = clamp01(blinder * 1.15 + railAlt * (0.45 * (1 - sinceDropBeats)));
      } else {
        switch (dir) {
          case 'AMBIENT': {
            const drift = isUpper ? slowClock : 1 - slowClock;
            const orb = Math.exp(-Math.pow(Math.sin(Math.PI * (u - drift)), 2) * 7);
            wr = (dark[0] * 0.35 + base[0] * orb * 0.95) * dualityWash;
            wg = (dark[1] * 0.35 + base[1] * orb * 0.95) * dualityWash;
            wb = (dark[2] * 0.35 + base[2] * orb * 0.95) * dualityWash;
            const glint = hash(idx, Math.floor(nowMs / 140)) > 0.88 ? Math.max(0.45, air) * 0.95 : 0;
            aw = glint * dualityWhite;
            break;
          }
          case 'COOLDOWN': {
            const drift = isUpper ? phase * 0.5 : 1 - phase * 0.5;
            const trail = Math.exp(-Math.abs(u - drift) * 5.5);
            wr = (dark[0] * 0.18 + br * trail * 0.55) * dualityWash;
            wg = (dark[1] * 0.18 + bg * trail * 0.55) * dualityWash;
            wb = (dark[2] * 0.18 + bb * trail * 0.55) * dualityWash;
            ar = bright[0] * centerEnv * kick * 0.45;
            ag = bright[1] * centerEnv * kick * 0.45;
            ab = bright[2] * centerEnv * kick * 0.45;
            aw = snare * edgeEnv * 0.4 * dualityWhite;
            break;
          }
          case 'BUILDUP': {
            // Symmetrical reactor fill closing inward from ends toward center.
            const charge = Math.max(tension, anticipation);
            const fill = distCenter >= 1 - charge * 0.92 ? 1 : 0.08;
            wr = (dark[0] * 0.12 + br * fill * 0.45) * dualityWash;
            wg = (dark[1] * 0.12 + bg * fill * 0.45) * dualityWash;
            wb = (dark[2] * 0.12 + bb * fill * 0.45) * dualityWash;
            const shutter = buildShutterOn && buildShutterRail === railBit ? charge : 0;
            ar = palAccent[0] * fill * (0.45 + 0.55 * charge);
            ag = palAccent[1] * fill * (0.45 + 0.55 * charge);
            ab = palAccent[2] * fill * (0.45 + 0.55 * charge);
            aw = clamp01(shutter * 0.85 * centerEnv + snare * edgeEnv * 0.6) * dualityWhite;
            break;
          }
          case 'PEAK':
          case 'DROP': {
            // Counter-scrolling dual beams + hard center kick + alternating snare blinders.
            const pat = patternAt(state.pattern, u, phase, k + railBit * 31, nowMs, state, !isUpper);
            wr = dark[0] * 0.12 * dualityWash;
            wg = dark[1] * 0.12 * dualityWash;
            wb = dark[2] * 0.12 * dualityWash;
            const kickPunch = kick * centerEnv;
            const snareRail = ((beatIdx + railBit) & 1) === 0 ? snare : snare * 0.3;
            ar = bright[0] * pat * 1.05 + palAccent[0] * kickPunch * 0.9;
            ag = bright[1] * pat * 1.05 + palAccent[1] * kickPunch * 0.85;
            ab = bright[2] * pat * 1.05 + palAccent[2] * kickPunch * 0.8;
            aw = clamp01(kickPunch * 0.55 + snareRail * (0.45 + 0.55 * edgeEnv) + downbeat * 0.55) * dualityWhite;
            break;
          }
          case 'GROOVE':
          default: {
            // Punchy dual-rail counter-sweeps + beat kick slam + crisp snare ends.
            const pat = patternAt(state.pattern, u, phase, k + railBit * 17, nowMs, state, !isUpper);
            const beatPulse = Math.exp(-phase * 3.5);
            const lvl = 0.4 + 0.6 * Math.max(mid, beatPulse * 0.7);
            wr = (dark[0] * 0.28 + br * lvl * 0.55 * beatEmphasis) * dualityWash;
            wg = (dark[1] * 0.28 + bg * lvl * 0.55 * beatEmphasis) * dualityWash;
            wb = (dark[2] * 0.28 + bb * lvl * 0.55 * beatEmphasis) * dualityWash;
            const kickPunch = Math.max(kick, beatPulse * 0.65) * centerEnv;
            ar = bright[0] * pat * 1.0 * beatEmphasis + palAccent[0] * kickPunch * 0.9;
            ag = bright[1] * pat * 1.0 * beatEmphasis + palAccent[1] * kickPunch * 0.85;
            ab = bright[2] * pat * 1.0 * beatEmphasis + palAccent[2] * kickPunch * 0.8;
            aw = clamp01(snare * edgeEnv * 0.95 + downbeat * centerEnv * 0.7 + kickPunch * 0.45) * dualityWhite;
            break;
          }
        }
      }

      // Global cue overlays on the hero rod (flash, sting, cut, Duality crossing).
      if (sting > 0.02) {
        ar += sc[0] * sting * 0.6;
        ag += sc[1] * sting * 0.6;
        ab += sc[2] * sting * 0.6;
        aw += sting * 0.35 * dualityWhite;
      }
      if (cut > 0.02) aw += cut * 0.85 * dualityWhite;
      if (flash > 0.01) aw += flash;
      if (crossT >= 0 && crossT < 1) {
        if (cutCross === 'light') aw += Math.exp(-Math.abs(u - crossT) * 10) * (1 - crossT);
        else if (cutCross === 'dark') {
          const drain = clamp01(1 - crossT);
          wr *= drain;
          wg *= drain;
          wb *= drain;
          ar *= drain;
          ag *= drain;
          ab *= drain;
        }
      }

      addPixel(wash, idx, wr, wg, wb, 0);
      addPixel(accent, idx, ar, ag, ab, aw);
    });
  };

  renderRodRail(rig.rodUpper, true);
  renderRodRail(rig.rodLower, false);

  // ── 5m ROOM STRIP (42..141, 100 px, Front -> Back: u=0 near rod, u=1 back) ──
  const peakChoreo = Math.floor(barIdx / 4) % 4;
  const shockFront = sinceDropBeats / 1.4; // 0 -> 1.4 over ~1.5 beats

  forZone(rig.room, n, (idx, k, u) => {
    const zone = Math.min(4, Math.floor(u * 5)); // 5 x 1m architectural zones
    const zoneLocal = (u * 5) - zone;
    const bevel = zoneLocal < 0.06 || zoneLocal > 0.94 ? 0.2 : 1.0; // crisp dark seams
    const cut = cutMarkerAt(cutFx, u, cutT, idx, nowMs);

    let wr = 0;
    let wg = 0;
    let wb = 0;
    let ar = 0;
    let ag = 0;
    let ab = 0;
    let aw = 0;

    if (preDropVacuum) {
      // Room plunges to near-black right before impact; tiny glow pulled to front.
      const frontPull = Math.exp(-u * 6);
      wr = dark[0] * 0.03 + palAccent[0] * frontPull * 0.45;
      wg = dark[1] * 0.03 + palAccent[1] * frontPull * 0.25;
      wb = dark[2] * 0.03 + palAccent[2] * frontPull * 0.25;
    } else if (dropActive && sinceDropBeats < 2.0) {
      // Explosive Front -> Back pure-W + accent shockwave!
      const leadEdge = Math.exp(-Math.abs(u - shockFront) * 20) * Math.exp(-sinceDropBeats * 0.65);
      const wake = u <= shockFront ? Math.exp(-(shockFront - u) * 3.8) * Math.exp(-sinceDropBeats * 0.5) : 0;
      const behind = u < shockFront && ((zone + beatIdx) & 1) === 0 ? 0.45 * bevel : 0;
      wr = dark[0] * 0.08 + br * behind * 0.6;
      wg = dark[1] * 0.08 + bg * behind * 0.6;
      wb = dark[2] * 0.08 + bb * behind * 0.6;
      ar = palAccent[0] * wake * 1.15;
      ag = palAccent[1] * wake * 1.15;
      ab = palAccent[2] * wake * 1.15;
      aw = leadEdge * 1.1;
    } else {
      switch (dir) {
        case 'AMBIENT': {
          // Vivid longitudinal Front->Back waves across the full 5m room strip.
          const waveA = Math.pow(0.5 + 0.5 * Math.sin(TAU * (u * 2.0 - slowClock)), 1.6);
          const waveB = Math.pow(0.5 + 0.5 * Math.sin(TAU * (u * 1.2 + slowClock * 0.6)), 2.2);
          const lobe = waveA * (0.65 + 0.35 * Math.max(mid, air));
          wr = (dark[0] * 0.22 + base[0] * lobe * 0.9 + palAccent[0] * waveB * 0.35) * dualityWash;
          wg = (dark[1] * 0.22 + base[1] * lobe * 0.9 + palAccent[1] * waveB * 0.35) * dualityWash;
          wb = (dark[2] * 0.22 + base[2] * lobe * 0.9 + palAccent[2] * waveB * 0.35) * dualityWash;
          const star = hash(idx, Math.floor(nowMs / 160)) > 0.93 ? Math.max(0.45, air) * 0.9 : 0;
          aw = star * dualityWhite;
          break;
        }
        case 'COOLDOWN': {
          // Smooth receding Front->Back tide dissolving into dark room ambience.
          const tide = Math.pow(0.5 + 0.5 * Math.sin(TAU * (u * 1.5 - slowClock * 1.5)), 1.7);
          wr = (dark[0] * 0.16 + br * tide * (0.48 + 0.4 * mid)) * dualityWash;
          wg = (dark[1] * 0.16 + bg * tide * (0.48 + 0.4 * mid)) * dualityWash;
          wb = (dark[2] * 0.16 + bb * tide * (0.48 + 0.4 * mid)) * dualityWash;
          break;
        }
        case 'BUILDUP': {
          // Reversed Back -> Front vacuum pull sucking energy toward the rod/projector!
          const charge = Math.max(tension, anticipation);
          const speed = 1 + charge * 1.5;
          const pullPhase = ((nowMs / periodMs) * speed) % 1;
          const headA = 1 - pullPhase;
          const headB = 1 - ((pullPhase + 0.5) % 1);
          const beam =
            Math.exp(-Math.abs(u - headA) * 14) + Math.exp(-Math.abs(u - headB) * 14) * charge;
          const frontGlow = Math.exp(-u * 4.5) * charge * 0.65;
          wr = (dark[0] * 0.08 + br * frontGlow * 0.5) * dualityWash;
          wg = (dark[1] * 0.08 + bg * frontGlow * 0.5) * dualityWash;
          wb = (dark[2] * 0.08 + bb * frontGlow * 0.5) * dualityWash;
          ar = palAccent[0] * beam * (0.5 + 0.5 * charge);
          ag = palAccent[1] * beam * (0.5 + 0.5 * charge);
          ab = palAccent[2] * beam * (0.5 + 0.5 * charge);
          aw = clamp01(beam * charge * 0.35 + (u < 0.15 ? snare * 0.5 : 0)) * dualityWhite;
          break;
        }
        case 'PEAK':
        case 'DROP': {
          // 5 virtual 1m room zones cycling 4 choreographies every 4 bars.
          let zoneEnergy = 0;
          let whiteRim = 0;
          if (peakChoreo === 0) {
            // Fast Front->Back 2-zone chase with dark negative space.
            const activeA = Math.floor((beatIdx + phase * 2) % 5);
            const activeB = (activeA + 2) % 5;
            zoneEnergy = (zone === activeA || zone === activeB ? 1 : 0) * bevel;
          } else if (peakChoreo === 1) {
            // Alternating odd/even meter-zone flip on beat.
            const on = ((zone + beatIdx) & 1) === 0;
            zoneEnergy = on ? Math.exp(-phase * 3.0) * bevel : 0;
          } else if (peakChoreo === 2) {
            // Center-out room burst (Z2 -> Z1+Z3 -> Z0+Z4).
            const ring = Math.abs(zone - 2); // 0, 1, 2
            const wavePos = phase * 3;
            zoneEnergy = Math.exp(-Math.abs(ring - wavePos) * 2.4) * bevel;
          } else {
            // Ping-pong Front <-> Back sweeper.
            const ping = (beatIdx & 1) === 0 ? phase : 1 - phase;
            zoneEnergy = Math.exp(-Math.abs(u - ping) * 10);
            if (zone === 0 || zone === 4) whiteRim = snare * 0.7;
          }
          // Traveling kick comet shooting Front -> Back from the rod.
          const kickHead = phase * 1.15;
          const kickWave = kick * Math.exp(-Math.abs(u - kickHead) * 12);
          wr = (dark[0] * 0.12 + br * zoneEnergy * 0.65) * dualityWash;
          wg = (dark[1] * 0.12 + bg * zoneEnergy * 0.65) * dualityWash;
          wb = (dark[2] * 0.12 + bb * zoneEnergy * 0.65) * dualityWash;
          ar = bright[0] * zoneEnergy * 0.85 + palAccent[0] * kickWave * 1.0;
          ag = bright[1] * zoneEnergy * 0.85 + palAccent[1] * kickWave * 0.95;
          ab = bright[2] * zoneEnergy * 0.85 + palAccent[2] * kickWave * 0.9;
          const snareBlock = snare > 0.3 && ((zone + beatIdx) & 1) === 1 ? snare * 0.75 * bevel : 0;
          aw = clamp01(kickWave * 0.55 + snareBlock + whiteRim + (zone === 0 ? downbeat * 0.65 : 0)) * dualityWhite;
          break;
        }
        case 'GROOVE':
        default: {
          // Beat-pumping 1m room zones + blazing Front->Back bass comet on every beat!
          const beatPulse = Math.exp(-phase * 3.0);
          const isLitZone = ((zone + beatIdx) & 1) === 0;
          const zonePump = isLitZone ? (0.45 + 0.55 * beatPulse) * bevel : 0.2 * bevel;
          const pat = patternAt(state.pattern, u, phase, k, nowMs, state);
          const kickHead = phase * 1.15;
          const kickDrive = Math.max(kick, beatPulse * 0.7);
          const kickWave = Math.exp(-Math.abs(u - kickHead) * 10) * kickDrive;
          wr = (dark[0] * 0.22 + br * zonePump * 0.82) * dualityWash;
          wg = (dark[1] * 0.22 + bg * zonePump * 0.82) * dualityWash;
          wb = (dark[2] * 0.22 + bb * zonePump * 0.82) * dualityWash;
          ar = bright[0] * pat * 0.85 * bevel + palAccent[0] * kickWave * 1.0;
          ag = bright[1] * pat * 0.85 * bevel + palAccent[1] * kickWave * 0.95;
          ab = bright[2] * pat * 0.85 * bevel + palAccent[2] * kickWave * 0.9;
          // Crisp pure-W comet tip + snare flashes on outer zones + downbeat front punch.
          const rimSnare = (zone === 0 || zone === 4) ? snare * 0.85 * bevel : 0;
          aw = clamp01(kickWave * 0.45 + rimSnare + (u < 0.2 ? downbeat * 0.7 : 0)) * dualityWhite;
          break;
        }
      }
    }

    // Global cues on the room strip (Front->Back cut sweeps, stings, calibration flash).
    if (cut > 0.02) aw += cut * 0.6 * dualityWhite;
    if (sting > 0.02 && ((zone + beatIdx) & 1) === 0) {
      ar += sc[0] * sting * 0.45;
      ag += sc[1] * sting * 0.45;
      ab += sc[2] * sting * 0.45;
    }
    if (flash > 0.01 && u < 0.35) aw += flash * 0.85;
    if (crossT >= 0 && crossT < 1) {
      if (cutCross === 'light') {
        aw += Math.exp(-Math.abs(u - crossT) * 14) * (1 - crossT) * 0.95;
      } else if (cutCross === 'dark') {
        const drainEdge = 1 - crossT;
        if (u > drainEdge) {
          wr *= 0.15;
          wg *= 0.15;
          wb *= 0.15;
          ar *= 0.15;
          ag *= 0.15;
          ab *= 0.15;
        }
      }
    }

    addPixel(wash, idx, wr, wg, wb, 0);
    addPixel(accent, idx, ar, ag, ab, aw);
  });

  return compositeWithPowerBudget(wash, accent, brightness, power);
}

/** Curated ABL-safe 3-segment onboard fallback presets (slots 2..6; preserves Preset 1). */
export interface WledPresetPayload {
  psave: number;
  /** Required by WLED JSON API to overwrite the slot directly with this payload. */
  o: true;
  n: string;
  on: boolean;
  bri: number;
  transition: number;
  mainseg: number;
  seg: Record<string, unknown>[];
}

export function buildPartyPresets(rig: WledRigConfig = PARTY_ROD_ROOM_RIG): WledPresetPayload[] {
  const uStart = rig.rodUpper.start;
  const uStop = rig.rodUpper.start + rig.rodUpper.len;
  const uRev = Boolean(rig.rodUpper.reverse);
  const lStart = rig.rodLower.start;
  const lStop = rig.rodLower.start + rig.rodLower.len;
  const lRev = Boolean(rig.rodLower.reverse);
  const rStart = rig.room.start;
  const rStop = rig.room.start + rig.room.len;
  const rRev = Boolean(rig.room.reverse);
  const clearRest = { id: 3, stop: 0 };

  return [
    {
      psave: 2,
      o: true,
      n: 'Party Idle',
      on: true,
      bri: 220,
      transition: 7,
      mainseg: 0,
      seg: [
        {
          id: 0,
          start: uStart,
          stop: uStop,
          on: true,
          bri: 255,
          rev: uRev,
          mi: false,
          fx: 93, // Sinelon Dual
          sx: 96,
          ix: 145,
          pal: 36, // Cyane
          col: [[0, 210, 255, 0], [190, 0, 255, 0], [0, 0, 0, 0]],
        },
        {
          id: 1,
          start: lStart,
          stop: lStop,
          on: true,
          bri: 255,
          rev: !lRev, // counter-glide vs Upper
          mi: false,
          fx: 93,
          sx: 96,
          ix: 145,
          pal: 36,
          col: [[190, 0, 255, 0], [0, 210, 255, 0], [0, 0, 0, 0]],
        },
        {
          id: 2,
          start: rStart,
          stop: rStop,
          on: true,
          bri: 200,
          rev: rRev,
          mi: false,
          fx: 38, // Aurora
          sx: 72,
          ix: 115,
          pal: 50, // Aurora
          col: [[0, 120, 255, 0], [140, 0, 220, 0], [0, 0, 0, 0]],
        },
        clearRest,
      ],
    },
    {
      psave: 3,
      o: true,
      n: 'Warm Lounge',
      on: true,
      bri: 185,
      transition: 7,
      mainseg: 0,
      seg: [
        {
          id: 0,
          start: uStart,
          stop: uStop,
          on: true,
          bri: 235,
          rev: uRev,
          mi: false,
          fx: 2, // Breathe
          sx: 75,
          ix: 128,
          pal: 0,
          col: [[255, 110, 18, 35], [40, 10, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 1,
          start: lStart,
          stop: lStop,
          on: true,
          bri: 235,
          rev: lRev,
          mi: false,
          fx: 2,
          sx: 75,
          ix: 128,
          pal: 0,
          col: [[255, 80, 10, 25], [30, 8, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 2,
          start: rStart,
          stop: rStop,
          on: true,
          bri: 210,
          rev: rRev,
          mi: false,
          fx: 80, // Twinklefox (sparse, low current)
          sx: 85,
          ix: 130,
          pal: 21, // Sunset 2
          col: [[255, 120, 20, 20], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        clearRest,
      ],
    },
    {
      psave: 4,
      o: true,
      n: 'Rave Fallback',
      on: true,
      bri: 255,
      transition: 4,
      mainseg: 0,
      seg: [
        {
          id: 0,
          start: uStart,
          stop: uStop,
          on: true,
          bri: 255,
          rev: uRev,
          mi: false,
          fx: 60, // Scanner Dual
          sx: 175,
          ix: 150,
          pal: 0,
          col: [[0, 235, 255, 0], [0, 0, 0, 0], [0, 0, 0, 255]],
        },
        {
          id: 1,
          start: lStart,
          stop: lStop,
          on: true,
          bri: 255,
          rev: !lRev,
          mi: false,
          fx: 60,
          sx: 175,
          ix: 150,
          pal: 0,
          col: [[255, 0, 190, 0], [0, 0, 0, 0], [0, 0, 0, 255]],
        },
        {
          id: 2,
          start: rStart,
          stop: rStop,
          on: true,
          bri: 255,
          rev: rRev,
          mi: false,
          fx: 59, // Multi Comet (sparse high-contrast comets, stays under ABL)
          sx: 180,
          ix: 155,
          pal: 6, // Party
          col: [[0, 220, 255, 0], [255, 0, 180, 0], [0, 0, 0, 0]],
        },
        clearRest,
      ],
    },
    {
      psave: 5,
      o: true,
      n: 'Clean White',
      on: true,
      bri: 180,
      transition: 5,
      mainseg: 0,
      seg: [
        {
          id: 0,
          start: uStart,
          stop: uStop,
          on: true,
          bri: 255,
          rev: uRev,
          mi: false,
          fx: 0, // Solid pure W diode
          col: [[0, 0, 0, 225], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 1,
          start: lStart,
          stop: lStop,
          on: true,
          bri: 255,
          rev: lRev,
          mi: false,
          fx: 0,
          col: [[0, 0, 0, 225], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 2,
          start: rStart,
          stop: rStop,
          on: true,
          bri: 230,
          rev: rRev,
          mi: false,
          fx: 0,
          col: [[0, 0, 0, 200], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        clearRest,
      ],
    },
    {
      psave: 6,
      o: true,
      n: 'Blackout Ready',
      on: true,
      bri: 255,
      transition: 2,
      mainseg: 0,
      seg: [
        {
          id: 0,
          start: uStart,
          stop: uStop,
          on: true,
          bri: 255,
          rev: uRev,
          mi: false,
          fx: 0,
          col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 1,
          start: lStart,
          stop: lStop,
          on: true,
          bri: 255,
          rev: lRev,
          mi: false,
          fx: 0,
          col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        {
          id: 2,
          start: rStart,
          stop: rStop,
          on: true,
          bri: 255,
          rev: rRev,
          mi: false,
          fx: 0,
          col: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]],
        },
        clearRest,
      ],
    },
  ];
}
