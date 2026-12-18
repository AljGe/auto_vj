/**
 * WLED UDP realtime output: renders the show's beat, energy, director palette
 * and scene character to an LED bar. Speaks WLED's DRGB/DNRGB realtime
 * protocols, so the device needs no effect or preset of its own; its global
 * brightness stays the master.
 */

import { createSocket, type Socket } from 'node:dgram';
import { MAX_LEAD_MS, parseBridgeMessage, type BridgeMessage } from './messages.js';
import {
  buildPartyPresets,
  DEFAULT_POWER_CONFIG,
  defaultRigForHardware,
  normalizeRigConfig,
  PARTY_ROD_ROOM_RIG,
  renderRigRgbw,
  type WledBusInfo,
  type WledPowerConfig,
  type WledPresetPayload,
  type WledRigConfig,
  type WledRigMode,
  type WledZoneSpan,
} from './wledRig.js';

export {
  buildPartyPresets,
  compositeWithPowerBudget,
  DEFAULT_POWER_CONFIG,
  defaultRigForHardware,
  estimateRgbwCurrentMa,
  normalizeRigConfig,
  PARTY_ROD_ROOM_RIG,
  renderRigRgbw,
  SINGLE_BAR_RIG,
  type WledBusInfo,
  type WledPowerConfig,
  type WledPresetPayload,
  type WledRigConfig,
  type WledRigMode,
  type WledZoneSpan,
} from './wledRig.js';

export type DirectorState = 'AMBIENT' | 'GROOVE' | 'BUILDUP' | 'DROP' | 'COOLDOWN' | 'PEAK';
export type Rgb = [number, number, number];
/** How the bar moves; picked from the scene's style set on every cut. */
export type PatternFamily = 'chase' | 'wave' | 'bars' | 'sparkle' | 'orbit' | 'confetti';

const DIRECTOR_STATES: Record<DirectorState, true> = {
  AMBIENT: true,
  GROOVE: true,
  BUILDUP: true,
  DROP: true,
  COOLDOWN: true,
  PEAK: true,
};

export interface WledState {
  /** Wall time the last beat was due, on the sink's clock. */
  beatDueMs: number | null;
  periodMs: number;
  /** Beats per bar, from the grid; scales the palette crossfade. */
  meter: number;
  /** Monotonic beat counter from the grid (drives odd/even rail alternation). */
  beatIndex: number;
  /** Monotonic bar counter from the grid (rotates multi-bar room choreographies). */
  barIndex: number;
  downbeatDueMs: number | null;
  bpm: number;
  kick: number;
  snare: number;
  mid: number;
  air: number;
  director: DirectorState;
  tension: number;
  /** Active style set name, when set. */
  style: string;
  /** Duality side (`light` | `dark`), or empty outside Duality mode. */
  world: '' | 'light' | 'dark';
  /** Forecast beats until the next drop (64 when none). */
  dropIn: number;
  /** 0..1 confidence in the drop forecast. */
  dropConf: number;
  /** Wall time of the forecast drop on the sink's clock, or null when none. */
  dropAtMs: number | null;
  /** Wall time the most recent DROP landed, driving the Front->Back shockwave. */
  dropDueMs: number | null;
  blackout: boolean;
  strobe: { on: boolean; subdivision: number; maxHz: number } | null;
  flash: { amp: number; dueMs: number } | null;
  sting: { color: Rgb; dueMs: number } | null;
  /** Four director palette stops (0..1), crossfaded over one bar. */
  paletteFrom: Rgb[];
  paletteTo: Rgb[];
  paletteStartMs: number;
  paletteDurMs: number;
  /** Wall time the last sampled scene palette arrived; null when none has. */
  colorsAt: number | null;
  /** Visual modulators from the director, 1 = neutral. */
  zoom: number;
  contrast: number;
  saturation: number;
  bloom: number;
  pattern: PatternFamily;
  /** The last cut's transition effect, for a short marker on the bar. */
  cut: { fx: string; dueMs: number; cross?: 'light' | 'dark' } | null;
  /** Wall time the zone wiring test started, for a clean 0 -> 1 sweep. */
  zoneTestStartMs: number | null;
  /** Wall time until which the color-coded zone wiring test overrides the show. */
  zoneTestUntilMs: number | null;
}

function defaultPalette(): Rgb[] {
  return [
    [0.0, 0.28, 0.26],
    [0.0, 0.59, 0.55],
    [0.0, 0.78, 0.72],
    [0.25, 0.95, 0.88],
  ];
}

export function initialWledState(): WledState {
  return {
    beatDueMs: null,
    periodMs: 500,
    meter: 4,
    beatIndex: 0,
    barIndex: 0,
    downbeatDueMs: null,
    bpm: 120,
    kick: 0,
    snare: 0,
    mid: 0,
    air: 0,
    director: 'GROOVE',
    tension: 0,
    style: '',
    world: '',
    dropIn: 64,
    dropConf: 0,
    dropAtMs: null,
    dropDueMs: null,
    blackout: false,
    strobe: null,
    flash: null,
    sting: null,
    paletteFrom: defaultPalette(),
    paletteTo: defaultPalette(),
    paletteStartMs: 0,
    paletteDurMs: 0,
    colorsAt: null,
    zoom: 1,
    contrast: 1,
    saturation: 1,
    bloom: 0.7,
    pattern: 'chase',
    cut: null,
    zoneTestStartMs: null,
    zoneTestUntilMs: null,
  };
}

/** WLED's DRGB packet carries at most 490 LEDs (1470 colour bytes). */
export const DRGB_MAX_LEDS = 490;
/** WLED's DRGBW packet carries at most 367 LEDs (1468 RGBW bytes). */
export const DRGBW_MAX_LEDS = 367;
/** Hard ceiling on a bar's LED count, so a bad request cannot allocate gigabytes. */
export const MAX_WLED_LEDS = 4096;
/** Seconds without a packet before WLED returns to its own effect. */
export const REALTIME_TIMEOUT_S = 2;

const TAU = Math.PI * 2;
/** Length of the cut marker on the bar. */
const CUT_MS = 250;
/** How long a sampled scene palette outranks the director palette, ms. */
const COLORS_HOLD_MS = 2000;

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);
const clamp255 = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));
const clamp = (value: number, min: number, max: number): number => (value < min ? min : value > max ? max : value);

function num(value: unknown, fallback = 0): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function isDirectorState(value: unknown): value is DirectorState {
  return typeof value === 'string' && value in DIRECTOR_STATES;
}

/** Stable 0..1 hash of two integers, for sparkle and glitch patterns. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ 0xc2b2ae35, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (Math.imul(h, 31) + value.charCodeAt(i)) | 0;
  return h >>> 0;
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

function parsePalette(value: unknown): Rgb[] | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const out: Rgb[] = [];
  for (let i = 0; i < 4; i++) {
    const stop = value[i];
    if (!Array.isArray(stop) || stop.length < 3) return null;
    out.push([clamp01(num(stop[0])), clamp01(num(stop[1])), clamp01(num(stop[2]))]);
  }
  return out;
}

function paletteChanged(a: Rgb[], b: Rgb[]): boolean {
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 3; k++) {
      if (Math.abs((a[i]?.[k] ?? 0) - (b[i]?.[k] ?? 0)) > 1e-3) return true;
    }
  }
  return false;
}

function copyPalette(from: Rgb[], into: Rgb[]): void {
  for (let i = 0; i < 4; i++) {
    const c = into[i] ?? (into[i] = [0, 0, 0]);
    const f = from[i] ?? [0, 0, 0];
    c[0] = f[0];
    c[1] = f[1];
    c[2] = f[2];
  }
}

/** Style sets map to a motion family; imported scenes get a stable one. */
function patternFor(style: string, scene: string): PatternFamily {
  switch (style) {
    case 'warehouse':
    case 'rex-extinction':
      return 'bars';
    case 'light-lab':
      return 'wave';
    case 'extinct':
    case 'bloom':
      return 'sparkle';
    case 'inner-landscape':
      return 'orbit';
    case 'fossil-record':
      return 'confetti';
    case 'dog-showroom':
      return 'chase';
    default: {
      const families: PatternFamily[] = ['chase', 'wave', 'bars', 'sparkle', 'orbit', 'confetti'];
      return families[hashString(scene) % families.length];
    }
  }
}

function stingColor(trigger: string): Rgb {
  switch (trigger) {
    case 'drop':
      return [255, 255, 255];
    case 'predrop':
      return [255, 40, 20];
    case 'buildup':
      return [255, 150, 20];
    case 'breakdown':
      return [40, 80, 255];
    case 'peak':
      return [255, 40, 180];
    case 'groove':
      return [0, 200, 160];
    case 'phrase':
      return [180, 180, 255];
    default:
      return [255, 255, 255];
  }
}

function beatPhase(state: WledState, nowMs: number): number {
  if (state.beatDueMs === null || !(state.periodMs > 0)) return 0;
  const beats = (nowMs - state.beatDueMs) / state.periodMs;
  const phase = beats - Math.floor(beats);
  return Number.isFinite(phase) ? phase : 0;
}

/** 1 on the lit half of the strobe cycle, 0 on the dark half, null when off. */
function strobeGate(state: WledState, nowMs: number): number | null {
  const strobe = state.strobe;
  if (!strobe || !strobe.on) return null;
  const bpm = state.bpm > 0 ? state.bpm : 120;
  const rate = Math.min((bpm / 60) * strobe.subdivision, strobe.maxHz > 0 ? strobe.maxHz : 3);
  if (!(rate > 0)) return null;
  const cycles = (nowMs / 1000) * rate;
  return cycles - Math.floor(cycles) < 0.5 ? 1 : 0;
}

/** The moving highlight for one pattern family, 0..1. */
function patternAt(
  pattern: PatternFamily,
  p: number,
  phase: number,
  i: number,
  nowMs: number,
  state: WledState,
): number {
  switch (pattern) {
    case 'wave': {
      const wave = 0.5 + 0.5 * Math.sin(TAU * (p * 2 - phase));
      return Math.pow(wave, 0.6 + 0.8 * Math.max(0.2, state.contrast));
    }
    case 'bars': {
      const segments = 8;
      const seg = Math.floor(p * segments);
      const head = Math.floor(phase * segments) % segments;
      return seg === head ? 1 : 0.12;
    }
    case 'sparkle': {
      const h = hash(i, Math.floor(nowMs / 90));
      const threshold = 0.9 - 0.12 * Math.max(0.1, state.bloom);
      return h > threshold ? (h - threshold) / (1 - threshold) : 0;
    }
    case 'orbit':
      return 0.5 + 0.5 * Math.sin(TAU * (p - phase * 0.25));
    case 'confetti': {
      const h = hash(i, Math.floor(nowMs / 120));
      return h > 0.78 ? 1 : 0;
    }
    case 'chase':
    default: {
      const d = Math.abs(p - phase) * Math.max(0.5, state.zoom);
      const tail = 10 / (0.5 + Math.max(0.1, state.bloom));
      return Math.pow(Math.exp(-d * tail), 0.6 + 0.8 * Math.max(0.2, state.contrast));
    }
  }
}

/** A short marker for the cut's transition effect, 0..1. */
function cutBoost(fx: string, p: number, cutT: number, i: number, nowMs: number): number {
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
      return Math.exp(-Math.abs(p - cutT) * 18) * (1 - cutT);
    case 'petal-unfurl':
    case 'corolla-iris':
    case 'pollen-pulse':
    case 'kaleido-bloom':
    case 'pentimento':
    case 'portal-veil':
    case 'light-veil':
    case 'solarize':
      return Math.exp(-Math.abs(Math.abs(p - 0.5) * 2 - cutT) * 14) * (1 - cutT);
    case 'glitch':
    case 'jelly':
    case 'whip':
    case 'pixelate':
      return hash(i, Math.floor(nowMs / 30)) > 0.5 ? 1 - cutT : 0;
    default:
      return Math.exp(-cutT * 5) * 0.8;
  }
}

export type WledEnv = Pick<WledState, 'kick' | 'snare' | 'mid' | 'air'>;

/**
 * Renders one RGB frame for `leds` LEDs. Pure: the same state and time always
 * produce the same bytes, which keeps the look testable without a device.
 * `env` overrides the envelopes, so the sink can sample them at a shifted time.
 */
export function renderBar(
  state: WledState,
  nowMs: number,
  leds: number,
  env: WledEnv = state,
  brightness = 1,
): Uint8Array {
  const n = Number.isFinite(leds) ? Math.max(0, Math.min(MAX_WLED_LEDS, Math.floor(leds))) : 0;
  const rgb = new Uint8Array(n * 3);
  if (n <= 0 || state.blackout) return rgb;
  const bri = clamp01(brightness);

  const palette = paletteAt(state, nowMs).map((c) => {
    const s = saturate(c, state.saturation);
    return [s[0] * 255, s[1] * 255, s[2] * 255] as Rgb;
  });
  const dark = palette[0];
  const base = palette[1];
  const bright = palette[2];
  const accent = palette[3];
  const tension = clamp01(state.tension);
  // Tension warms the wash toward the accent stop.
  const br = base[0] + (accent[0] - base[0]) * tension * 0.6;
  const bg = base[1] + (accent[1] - base[1]) * tension * 0.6;
  const bb = base[2] + (accent[2] - base[2]) * tension * 0.6;
  const level = clamp01(0.25 + 0.75 * Math.max(env.mid, env.air * 0.9));
  const phase = beatPhase(state, nowMs);
  const downbeat =
    state.downbeatDueMs === null ? 0 : Math.exp(-Math.max(0, nowMs - state.downbeatDueMs) / 160);
  const kick = clamp01(env.kick);
  const snare = clamp01(env.snare);
  const flash = state.flash
    ? clamp01(state.flash.amp) * Math.exp(-Math.max(0, nowMs - state.flash.dueMs) / 120)
    : 0;
  const sting = state.sting ? Math.exp(-Math.max(0, nowMs - state.sting.dueMs) / 250) : 0;
  const sc = state.sting?.color ?? [0, 0, 0];
  const gate = strobeGate(state, nowMs);
  const cutT = state.cut ? (nowMs - state.cut.dueMs) / CUT_MS : 2;
  const cutFx = state.cut?.fx ?? '';

  for (let i = 0; i < n; i++) {
    const p = n === 1 ? 0.5 : i / (n - 1);
    if (gate !== null) {
      const v = gate * 230 * bri;
      rgb[i * 3] = v;
      rgb[i * 3 + 1] = v;
      rgb[i * 3 + 2] = v;
      continue;
    }
    const pattern = patternAt(state.pattern, p, phase, i, nowMs, state);
    // The kick lifts the middle of the bar; the snare accents the ends.
    const pulse = kick * (0.3 + 0.7 * Math.exp(-Math.abs(p - 0.5) * 4));
    const edge = snare * (0.2 + 0.8 * Math.abs(p - 0.5) * 2);
    const cut = cutBoost(cutFx, p, cutT, i, nowMs);
    const white = flash + sting * 0.6 + edge * 0.5 + cut + downbeat * 0.35;
    const washR = dark[0] * (1 - level) * 0.6 + br * level;
    const washG = dark[1] * (1 - level) * 0.6 + bg * level;
    const washB = dark[2] * (1 - level) * 0.6 + bb * level;
    rgb[i * 3] = clamp255((washR + bright[0] * pattern * 1.1 + accent[0] * pulse * 0.45 + 255 * white + sc[0] * sting * 0.4) * bri);
    rgb[i * 3 + 1] = clamp255((washG + bright[1] * pattern * 1.1 + accent[1] * pulse * 0.35 + 255 * white + sc[1] * sting * 0.4) * bri);
    rgb[i * 3 + 2] = clamp255((washB + bright[2] * pattern * 1.1 + accent[2] * pulse * 0.25 + 255 * white + sc[2] * sting * 0.4) * bri);
  }
  return rgb;
}

/** DRGB: `[2, timeout, r, g, b, ...]` for up to 490 LEDs. */
export function encodeDrgb(rgb: Uint8Array, timeoutS = REALTIME_TIMEOUT_S): Buffer {
  const leds = rgb.length / 3;
  if (leds > DRGB_MAX_LEDS) throw new Error(`DRGB carries at most ${DRGB_MAX_LEDS} LEDs`);
  const packet = Buffer.allocUnsafe(2 + rgb.length);
  packet[0] = 2;
  packet[1] = Math.min(255, Math.max(1, Math.round(timeoutS)));
  packet.set(rgb, 2);
  return packet;
}

/** DNRGB: `[4, timeout, startHi, startLo, r, g, b, ...]`, 490 LEDs per packet. */
export function encodeDnrgb(rgb: Uint8Array, timeoutS = REALTIME_TIMEOUT_S): Buffer[] {
  const leds = rgb.length / 3;
  const packets: Buffer[] = [];
  for (let start = 0; start < leds; start += DRGB_MAX_LEDS) {
    const count = Math.min(DRGB_MAX_LEDS, leds - start);
    const packet = Buffer.allocUnsafe(4 + count * 3);
    packet[0] = 4;
    packet[1] = Math.min(255, Math.max(1, Math.round(timeoutS)));
    packet[2] = (start >> 8) & 0xff;
    packet[3] = start & 0xff;
    packet.set(rgb.subarray(start * 3, (start + count) * 3), 4);
    packets.push(packet);
  }
  return packets;
}

/** DRGBW: `[3, timeout, r, g, b, w, ...]` for up to 367 RGBW LEDs. */
export function encodeDrgbw(rgbw: Uint8Array, timeoutS = REALTIME_TIMEOUT_S): Buffer {
  const leds = rgbw.length / 4;
  if (leds > DRGBW_MAX_LEDS) throw new Error(`DRGBW carries at most ${DRGBW_MAX_LEDS} LEDs`);
  const packet = Buffer.allocUnsafe(2 + rgbw.length);
  packet[0] = 3;
  packet[1] = Math.min(255, Math.max(1, Math.round(timeoutS)));
  packet.set(rgbw, 2);
  return packet;
}

/** Folds a 4-byte RGBW buffer into 3-byte RGB for non-RGBW strips or >367 LEDs. */
export function foldRgbwToRgb(rgbw: Uint8Array): Uint8Array {
  const leds = Math.floor(rgbw.length / 4);
  const rgb = new Uint8Array(leds * 3);
  for (let i = 0; i < leds; i++) {
    const o4 = i * 4;
    const o3 = i * 3;
    const w = rgbw[o4 + 3];
    rgb[o3] = Math.min(255, rgbw[o4] + w);
    rgb[o3 + 1] = Math.min(255, rgbw[o4 + 1] + w);
    rgb[o3 + 2] = Math.min(255, rgbw[o4 + 2] + w);
  }
  return rgb;
}

/** Picks the smallest realtime protocol that carries the whole bar. */
export function encodeRealtime(rgb: Uint8Array, timeoutS = REALTIME_TIMEOUT_S): Buffer[] {
  return rgb.length / 3 <= DRGB_MAX_LEDS ? [encodeDrgb(rgb, timeoutS)] : encodeDnrgb(rgb, timeoutS);
}

/** Encodes a 4-byte RGBW frame using DRGBW (<= 367 LEDs) or DNRGB fallback. */
export function encodeRealtimeRgbw(rgbw: Uint8Array, timeoutS = REALTIME_TIMEOUT_S): Buffer[] {
  return rgbw.length / 4 <= DRGBW_MAX_LEDS
    ? [encodeDrgbw(rgbw, timeoutS)]
    : encodeDnrgb(foldRgbwToRgb(rgbw), timeoutS);
}

export interface WledSinkOptions {
  leds: number;
  /** Frames per second; WLED's own limit is about 43. */
  fps?: number;
  /** Whether the target strip has a dedicated W channel. */
  rgbw?: boolean;
  /**
   * WLED bus auto-white mode (`hw.led.ins[].rgbwm`): 0 = Manual/None (raw
   * DRGBW drives W directly), 2 = Accurate (DRGB equal-RGB is extracted by
   * WLED onto the pure W diode; raw DRGBW W=255 with RGB=0 gets wiped to 0).
   */
  autoWhiteMode?: number;
  /** Spatial fixture layout; defaults to single bar unless specified. */
  rig?: WledRigConfig;
  /** ABL power ceiling parameters for RGBW rendering. */
  power?: Partial<WledPowerConfig>;
  send: (packet: Buffer) => void;
  now?: () => number;
  log?: (message: string) => void;
}

const MAX_PENDING_CUES = 256;

/**
 * Turns the bridge's messages into WLED realtime packets. Cues are held until
 * their lead time, so a cut, blackout or strobe lands on the beat it was
 * scheduled for rather than when the message arrived.
 */
export class WledSink {
  readonly state: WledState = initialWledState();
  /** Render-clock shift in milliseconds; positive delays the bar. */
  offsetMs = 0;
  /** Software brightness, 0..1; the device's own brightness still applies. */
  brightness = 1;
  private readonly leds: number;
  private readonly fps: number;
  private readonly rgbw: boolean;
  private readonly autoWhiteMode: number;
  private rig: WledRigConfig;
  private readonly power: WledPowerConfig;
  private readonly send: (packet: Buffer) => void;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly pending: { dueMs: number; apply: () => void }[] = [];
  private readonly envHistory: { time: number; kick: number; snare: number; mid: number; air: number }[] = [];
  private timer: NodeJS.Timeout | undefined = undefined;

  constructor(options: WledSinkOptions) {
    this.leds = Math.min(
      MAX_WLED_LEDS,
      Math.max(1, Math.floor(Number.isFinite(options.leds) ? options.leds : 1)),
    );
    this.fps = Math.min(60, Math.max(1, options.fps ?? 40));
    this.rgbw = Boolean(options.rgbw);
    this.autoWhiteMode =
      typeof options.autoWhiteMode === 'number' && Number.isFinite(options.autoWhiteMode)
        ? Math.floor(options.autoWhiteMode)
        : 2;
    this.rig = options.rig
      ? normalizeRigConfig(options.rig, this.leds) ?? defaultRigForHardware(this.leds, this.rgbw)
      : defaultRigForHardware(this.leds, false);
    this.power = {
      maxPowerMa:
        typeof options.power?.maxPowerMa === 'number' && options.power.maxPowerMa > 0
          ? options.power.maxPowerMa
          : DEFAULT_POWER_CONFIG.maxPowerMa,
      ledMa:
        typeof options.power?.ledMa === 'number' && options.power.ledMa > 0
          ? options.power.ledMa
          : DEFAULT_POWER_CONFIG.ledMa,
      baseMa:
        typeof options.power?.baseMa === 'number' && options.power.baseMa >= 0
          ? options.power.baseMa
          : DEFAULT_POWER_CONFIG.baseMa,
    };
    this.send = options.send;
    this.now = options.now ?? (() => performance.now());
    this.log = options.log ?? (() => {});
  }

  /** Updates the spatial rig mapping live without interrupting packet output. */
  setRig(rig: WledRigConfig): void {
    const normalized = normalizeRigConfig(rig, this.leds);
    if (normalized) this.rig = normalized;
  }

  /** Triggers a 6-second color-coded zone verification overlay starting cleanly at 0%. */
  triggerZoneTest(durationMs = 6000, nowMs = this.now()): void {
    const dur = Math.max(1000, Math.min(15_000, Number.isFinite(durationMs) ? durationMs : 6000));
    const t = nowMs - this.offsetMs;
    this.state.zoneTestStartMs = t;
    this.state.zoneTestUntilMs = t + dur;
  }

  start(): void {
    if (this.timer !== undefined) return;
    const interval = Math.max(10, Math.round(1000 / this.fps));
    this.timer = setInterval(() => this.tick(), interval);
    this.timer.unref?.();
  }

  tick(): void {
    const now = this.now();
    for (const packet of this.packets(now)) this.send(packet);
  }

  packets(nowMs: number): Buffer[] {
    if (this.rgbw || this.rig.mode === 'party-rod-room') {
      const rgbw = this.frameRgbw(nowMs);
      // In WLED's Accurate/Auto-white modes (rgbwm != 0), WLED computes
      // w = min(r,g,b) and strips RGB, so sending DRGB with W folded into
      // equal RGB drives the dedicated W diode at 100% while keeping saturated
      // hues at W=0. Only send raw DRGBW when autoWhiteMode === 0 (Manual).
      if (this.rgbw && this.autoWhiteMode === 0) return encodeRealtimeRgbw(rgbw);
      return encodeRealtime(foldRgbwToRgb(rgbw));
    }
    return encodeRealtime(this.frame(nowMs));
  }

  /** Renders one 3-byte RGB frame, applying any cues that are due. */
  frame(nowMs: number): Uint8Array {
    const t = nowMs - this.offsetMs;
    this.flush(t);
    return renderBar(this.state, t, this.leds, this.envAt(t), this.brightness);
  }

  /** Renders one 4-byte RGBW frame for the configured rig, applying due cues. */
  frameRgbw(nowMs: number): Uint8Array {
    const t = nowMs - this.offsetMs;
    this.flush(t);
    return renderRigRgbw(this.state, t, this.leds, this.rig, this.envAt(t), this.brightness, this.power);
  }

  onMessage(text: string, nowMs: number): void {
    this.handle(parseBridgeMessage(text), nowMs);
  }

  handle(msg: BridgeMessage, nowMs: number): void {
    switch (msg.t) {
      case 'beat': {
        const bpm = num(msg.bpm);
        if (bpm > 0 && bpm <= 1000) {
          this.state.bpm = bpm;
          this.state.periodMs = 60000 / bpm;
        }
        const meter = num(msg.meter, 4);
        if (meter >= 1 && meter <= 16) this.state.meter = meter;
        if (typeof msg.beatIndex === 'number' && Number.isFinite(msg.beatIndex)) {
          this.state.beatIndex = Math.max(0, Math.floor(msg.beatIndex));
        }
        if (typeof msg.barIndex === 'number' && Number.isFinite(msg.barIndex)) {
          this.state.barIndex = Math.max(0, Math.floor(msg.barIndex));
        }
        const due = nowMs + Math.min(MAX_LEAD_MS, Math.max(-MAX_LEAD_MS, num(msg.leadMs)));
        this.state.beatDueMs = due;
        if (msg.downbeat === true) this.state.downbeatDueMs = due;
        break;
      }
      case 'env': {
        const kick = clamp01(num(msg.kick));
        const snare = clamp01(num(msg.snare));
        const mid = clamp01(num(msg.mid));
        const air = clamp01(num(msg.air));
        this.state.kick = kick;
        this.state.snare = snare;
        this.state.mid = mid;
        this.state.air = air;
        this.envHistory.push({ time: nowMs, kick, snare, mid, air });
        if (this.envHistory.length > 512) this.envHistory.shift();
        break;
      }
      case 'mod': {
        const prevDir = this.state.director;
        if (isDirectorState(msg.state)) {
          this.state.director = msg.state;
          if (msg.state === 'DROP' && prevDir !== 'DROP') {
            this.state.dropDueMs = nowMs;
          }
        }
        this.state.tension = clamp01(num(msg.tension));
        if (typeof msg.style === 'string') this.state.style = msg.style;
        if (msg.world === 'light' || msg.world === 'dark' || msg.world === '') {
          this.state.world = msg.world;
        }
        if (msg.dropConf !== undefined || msg.dropIn !== undefined) {
          const dropConf = clamp01(num(msg.dropConf, 0));
          const dropIn = clamp(num(msg.dropIn, 64), -4, 64);
          this.state.dropConf = dropConf;
          this.state.dropIn = dropIn;
          this.state.dropAtMs =
            dropConf > 0 && dropIn < 64 && this.state.periodMs > 0
              ? nowMs + dropIn * this.state.periodMs
              : null;
        }
        const palette = parsePalette(msg.palette);
        const colorsFresh = this.state.colorsAt !== null && nowMs - this.state.colorsAt <= COLORS_HOLD_MS;
        if (palette && !colorsFresh && paletteChanged(this.state.paletteTo, palette)) {
          copyPalette(paletteAt(this.state, nowMs), this.state.paletteFrom);
          copyPalette(palette, this.state.paletteTo);
          this.state.paletteStartMs = nowMs;
          this.state.paletteDurMs = Math.max(200, this.state.periodMs * this.state.meter);
        }
        this.state.zoom = clamp(num(msg.zoom, 1), 0.5, 2);
        this.state.contrast = clamp(num(msg.contrast, 1), 0.2, 2);
        this.state.saturation = clamp(num(msg.saturation, 1), 0.2, 2);
        this.state.bloom = clamp(num(msg.bloom, 0.7), 0.1, 2);
        break;
      }
      case 'colors': {
        const palette = parsePalette(msg.palette);
        if (palette && paletteChanged(this.state.paletteTo, palette)) {
          copyPalette(paletteAt(this.state, nowMs), this.state.paletteFrom);
          copyPalette(palette, this.state.paletteTo);
          this.state.paletteStartMs = nowMs;
          this.state.paletteDurMs = Math.max(200, this.state.periodMs * this.state.meter);
        }
        this.state.colorsAt = nowMs;
        break;
      }
      case 'wled':
        this.offsetMs = clamp(num(msg.offsetMs, this.offsetMs), -500, 500);
        this.brightness = clamp01(num(msg.brightness, this.brightness));
        break;
      case 'cue': {
        const name = typeof msg.name === 'string' ? msg.name : '';
        const detail = typeof msg.detail === 'string' ? msg.detail : '';
        const due = nowMs + Math.min(MAX_LEAD_MS, Math.max(-MAX_LEAD_MS, num(msg.leadMs)));
        this.schedule(due, () => this.applyCue(name, detail, due, msg));
        break;
      }
      default:
        break;
    }
  }

  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.pending.length = 0;
    this.envHistory.length = 0;
  }

  /** The envelopes as they were at `t`, from the recorded history. */
  private envAt(t: number): WledEnv {
    const history = this.envHistory;
    if (history.length === 0) return this.state;
    if (t <= history[0].time) return history[0];
    const last = history[history.length - 1];
    if (t >= last.time) return last;
    let lo = 0;
    let hi = history.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (history[mid].time <= t) lo = mid;
      else hi = mid - 1;
    }
    return history[lo];
  }

  private applyCue(name: string, detail: string, dueMs: number, msg: BridgeMessage): void {
    switch (name) {
      case 'cut': {
        const style = typeof msg.style === 'string' ? msg.style : '';
        const scene = typeof msg.scene === 'string' ? msg.scene : detail;
        const cross = msg.cross === 'light' || msg.cross === 'dark' ? msg.cross : undefined;
        this.state.pattern = patternFor(style, scene);
        this.state.cut = {
          fx: typeof msg.fx === 'string' ? msg.fx : '',
          dueMs,
          ...(cross ? { cross } : {}),
        };
        break;
      }
      case 'blackout':
        this.state.blackout = detail === 'on';
        break;
      case 'strobe': {
        const [on, subdivision, maxHz] = detail.split(':');
        this.state.strobe = {
          on: on === 'on',
          subdivision: Math.max(0.25, num(subdivision, 1)),
          maxHz: Math.max(0, num(maxHz, 3)),
        };
        break;
      }
      case 'flash':
        this.state.flash = { amp: clamp01(num(detail, 0.5)), dueMs };
        break;
      case 'sting':
        this.state.sting = { color: stingColor(detail), dueMs };
        if (detail === 'drop') this.state.dropDueMs = dueMs;
        break;
      default:
        break;
    }
  }

  private schedule(dueMs: number, apply: () => void): void {
    if (this.pending.length >= MAX_PENDING_CUES) {
      this.pending.shift();
      this.log('wled: cue queue full, dropping the oldest');
    }
    this.pending.push({ dueMs, apply });
  }

  private flush(nowMs: number): void {
    if (this.pending.length === 0) return;
    let kept = 0;
    for (const cue of this.pending) {
      if (cue.dueMs <= nowMs) cue.apply();
      else this.pending[kept++] = cue;
    }
    this.pending.length = kept;
  }
}

/** A WLED device the bridge renders to. */
export interface WledTarget {
  /** Device address for the realtime UDP packets. */
  host: string;
  /** Device HTTP port for the JSON API (80 by default). */
  httpPort?: number;
  /** WLED realtime UDP port (`udpport`, 21324 by default). */
  port: number;
  /** LEDs to drive; the device ignores indices past its own count. */
  leds: number;
  /** Frames per second; WLED's own limit is about 43. */
  fps?: number;
  /** Device MAC from `/json/info`, for matching after a DHCP move. */
  mac?: string;
  /** Device name from `/json/info`. */
  name?: string;
  /** True when the strip exposes a dedicated W channel. */
  rgbw?: boolean;
  /** WLED auto-white mode (`0` Manual DRGBW, `2` Accurate DRGB->W extraction). */
  autoWhiteMode?: number;
  /** Automatic Brightness Limiter ceiling in mA, from `/json/info`. */
  maxPowerMa?: number;
  /** Per-pixel full-RGBW draw in mA, from `/json/cfg`. */
  ledMa?: number;
  /** Spatial fixture mapping for multi-zone party setups. */
  rig?: WledRigConfig;
}

export interface WledControllerOptions {
  log?: (message: string) => void;
  /** How often to check the device's `/json/info`; 0 disables the check. */
  healthIntervalMs?: number;
  /** Consecutive failed checks before the target is reported unreachable. */
  healthFailures?: number;
  /** Called when the target becomes unreachable, and again while it stays so. */
  onUnreachable?: (target: WledTarget) => void;
}

export interface WledHealth {
  /** null until the first check completes. */
  reachable: boolean | null;
  /** Wall time of the last successful check. */
  lastSeenAt: number | null;
}

/**
 * Owns the WLED socket and sink so the target can change at runtime without
 * restarting the bridge. `setTarget(null)` stops the output.
 */
export class WledController {
  private sink: WledSink | null = null;
  private socket: Socket | null = null;
  private target: WledTarget | null = null;
  private sent = 0;
  private readonly log: (message: string) => void;
  private readonly healthIntervalMs: number;
  private readonly healthFailures: number;
  private readonly onUnreachable?: (target: WledTarget) => void;
  private healthTimer: NodeJS.Timeout | null = null;
  private checking = false;
  private failures = 0;
  private reachable: boolean | null = null;
  private lastSeenAt: number | null = null;
  private lostNotified = false;

  constructor(options: WledControllerOptions = {}) {
    this.log = options.log ?? (() => {});
    this.healthIntervalMs = options.healthIntervalMs ?? 10_000;
    this.healthFailures = Math.max(1, options.healthFailures ?? 2);
    this.onUnreachable = options.onUnreachable;
  }

  get current(): WledTarget | null {
    return this.target;
  }

  /** Packets sent since the current target was set. */
  get packets(): number {
    return this.sent;
  }

  /** Whether the device answered its last health check. */
  get health(): WledHealth {
    return { reachable: this.reachable, lastSeenAt: this.lastSeenAt };
  }

  setTarget(target: WledTarget | null): void {
    this.close();
    if (!target) return;
    const socket = createSocket('udp4');
    socket.on('error', (err) => this.log(`bridge: WLED socket error: ${err.message}`));
    const sink = new WledSink({
      leds: target.leds,
      fps: target.fps,
      rgbw: target.rgbw,
      autoWhiteMode: target.autoWhiteMode,
      rig: target.rig,
      power:
        target.maxPowerMa !== undefined || target.ledMa !== undefined
          ? {
              ...(target.maxPowerMa !== undefined ? { maxPowerMa: target.maxPowerMa } : {}),
              ...(target.ledMa !== undefined ? { ledMa: target.ledMa } : {}),
            }
          : undefined,
      send: (packet) => {
        try {
          socket.send(packet, target.port, target.host, (err) => {
            if (err) this.log(`bridge: WLED send failed: ${err.message}`);
          });
          this.sent++;
        } catch (err) {
          this.log(`bridge: WLED send failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      },
      log: this.log,
    });
    sink.start();
    this.socket = socket;
    this.sink = sink;
    this.target = target;
    this.sent = 0;
    this.failures = 0;
    this.reachable = null;
    this.lastSeenAt = null;
    this.lostNotified = false;
    if (this.healthIntervalMs > 0) {
      this.healthTimer = setInterval(() => void this.checkHealth(), this.healthIntervalMs);
      this.healthTimer.unref?.();
    }
  }

  handle(msg: BridgeMessage, nowMs: number): void {
    this.sink?.handle(msg, nowMs);
  }

  /** Updates the spatial rig mapping on the live target without reconnecting. */
  setRig(rig: WledRigConfig): WledTarget | null {
    if (!this.target || !this.sink) return null;
    const normalized = normalizeRigConfig(rig, this.target.leds);
    if (!normalized) return null;
    this.sink.setRig(normalized);
    this.target = { ...this.target, rig: normalized };
    return this.target;
  }

  /** Fires a 6-second zone wiring verification pattern on the active rig. */
  triggerZoneTest(durationMs = 6000): boolean {
    if (!this.sink) return false;
    this.sink.triggerZoneTest(durationMs);
    return true;
  }

  /** Installs ABL-safe 3-segment fallback presets (slots 2..6) on the WLED device. */
  async pushPartyPresets(activatePreset = 2): Promise<{ ok: boolean; saved: number[] }> {
    const target = this.target;
    if (!target) return { ok: false, saved: [] };
    const presets: WledPresetPayload[] = buildPartyPresets(target.rig ?? PARTY_ROD_ROOM_RIG);
    const url = `http://${target.host}:${target.httpPort ?? 80}/json`;
    const stateUrl = `http://${target.host}:${target.httpPort ?? 80}/json/state`;
    const saved: number[] = [];
    for (const preset of presets) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(preset),
          signal: AbortSignal.timeout(2500),
        });
        if (!res.ok) return { ok: false, saved };
        saved.push(preset.psave);
        // Brief yield so ESP8266 LittleFS finishes committing each preset slot.
        await new Promise((r) => setTimeout(r, 120));
      } catch {
        return { ok: false, saved };
      }
    }
    if (activatePreset > 0 && saved.includes(activatePreset)) {
      try {
        await fetch(stateUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ps: activatePreset }),
          signal: AbortSignal.timeout(2000),
        });
      } catch {
        // Presets are already saved; activating the fallback is best-effort.
      }
    }
    return { ok: saved.length === presets.length, saved };
  }

  /** Sets the device's master brightness (0..1) through its JSON API. */
  async setDeviceBrightness(value: number): Promise<boolean> {
    const target = this.target;
    if (!target) return false;
    try {
      const response = await fetch(`http://${target.host}:${target.httpPort ?? 80}/json/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bri: Math.round(clamp01(value) * 255) }),
        signal: AbortSignal.timeout(1500),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Reads the device's master brightness (0..1), or null when unreachable. */
  async deviceBrightness(): Promise<number | null> {
    const target = this.target;
    if (!target) return null;
    try {
      const response = await fetch(`http://${target.host}:${target.httpPort ?? 80}/json/state`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) return null;
      const state = (await response.json()) as { bri?: unknown };
      return typeof state.bri === 'number' ? clamp01(state.bri / 255) : null;
    } catch {
      return null;
    }
  }

  close(): void {
    if (this.healthTimer !== null) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.sink?.close();
    this.socket?.close();
    this.sink = null;
    this.socket = null;
    this.target = null;
    this.failures = 0;
    this.reachable = null;
    this.lastSeenAt = null;
    this.lostNotified = false;
  }

  private async checkHealth(): Promise<void> {
    const target = this.target;
    if (!target || this.checking) return;
    this.checking = true;
    try {
      const detected = await detectWled(target.host, target.httpPort ?? 80, 1500);
      if (this.target !== target) return;
      if (detected) {
        this.failures = 0;
        this.reachable = true;
        this.lastSeenAt = Date.now();
        this.lostNotified = false;
        return;
      }
      this.failures++;
      if (this.failures < this.healthFailures) return;
      this.reachable = false;
      // Notify once per outage, then retry every few checks so a device that
      // moved to a new address is picked up without restarting the bridge.
      const retryEvery = this.healthFailures * 3;
      if (!this.lostNotified || this.failures % retryEvery === 0) {
        this.lostNotified = true;
        this.log(`bridge: WLED ${target.host} unreachable`);
        this.onUnreachable?.(target);
      }
    } finally {
      this.checking = false;
    }
  }
}

export interface WledDevice {
  leds: number;
  udpPort: number;
  /** Device MAC from `/json/info`, for matching after a DHCP move. */
  mac?: string;
  /** Device name from `/json/info`. */
  name?: string;
  /** True when WLED reports an RGBW bus (`leds.rgbw`). */
  rgbw?: boolean;
  /** Bus auto-white mode from `/json/cfg` (`hw.led.ins[].rgbwm`). */
  autoWhiteMode?: number;
  /** Automatic Brightness Limiter ceiling in mA (`leds.maxpwr`). */
  maxPowerMa?: number;
  /** Per-pixel full-RGBW draw in mA (`hw.led.ins[].ledma`). */
  ledMa?: number;
  /** Device-reported FPS ceiling (`leds.fps`). */
  fps?: number;
  /** Hardware LED output buses from `/json/cfg` (`hw.led.ins`). */
  buses?: WledBusInfo[];
}

/**
 * Reads the LED count, realtime UDP port, RGBW capability, power limit and
 * hardware bus layout from a WLED device's `/json/info` (and `/json/cfg`).
 * Returns null when the device is unreachable or answers something unexpected;
 * the caller then falls back to explicit flags.
 */
export async function detectWled(host: string, httpPort = 80, timeoutMs = 1500): Promise<WledDevice | null> {
  try {
    const response = await fetch(`http://${host}:${httpPort}/json/info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const info = (await response.json()) as {
      leds?: { count?: unknown; rgbw?: unknown; maxpwr?: unknown; fps?: unknown };
      udpport?: unknown;
      mac?: unknown;
      name?: unknown;
    };
    const leds = typeof info.leds?.count === 'number' ? info.leds.count : NaN;
    if (!Number.isFinite(leds) || leds < 1) return null;
    const udpPort =
      typeof info.udpport === 'number' && Number.isFinite(info.udpport) && info.udpport > 0
        ? Math.min(65535, Math.floor(info.udpport))
        : 21324;
    const rgbw = typeof info.leds?.rgbw === 'boolean' ? info.leds.rgbw : undefined;
    const maxPowerMa =
      typeof info.leds?.maxpwr === 'number' && Number.isFinite(info.leds.maxpwr) && info.leds.maxpwr > 0
        ? Math.floor(info.leds.maxpwr)
        : undefined;
    const fps =
      typeof info.leds?.fps === 'number' && Number.isFinite(info.leds.fps) && info.leds.fps >= 10
        ? Math.min(60, Math.floor(info.leds.fps))
        : undefined;

    // Best-effort hardware bus readout from `/json/cfg` for auto-selecting multi-zone rigs.
    let buses: WledBusInfo[] | undefined;
    let ledMa: number | undefined;
    let autoWhiteMode: number | undefined;
    if (rgbw !== undefined || maxPowerMa !== undefined) {
      try {
        const cfgRes = await fetch(`http://${host}:${httpPort}/json/cfg`, {
          signal: AbortSignal.timeout(Math.min(timeoutMs, 1200)),
        });
        if (cfgRes.ok) {
          const cfg = (await cfgRes.json()) as {
            hw?: { led?: { ins?: unknown } };
          };
          const ins = cfg.hw?.led?.ins;
          if (Array.isArray(ins) && ins.length > 0) {
            const parsed: WledBusInfo[] = [];
            for (const entry of ins) {
              if (typeof entry !== 'object' || entry === null) continue;
              const bus = entry as {
                start?: unknown;
                len?: unknown;
                rev?: unknown;
                ledma?: unknown;
                rgbwm?: unknown;
              };
              if (typeof bus.start === 'number' && typeof bus.len === 'number' && bus.len > 0) {
                const busMa =
                  typeof bus.ledma === 'number' && Number.isFinite(bus.ledma) && bus.ledma > 0
                    ? Math.floor(bus.ledma)
                    : undefined;
                if (busMa !== undefined && ledMa === undefined) ledMa = busMa;
                if (
                  autoWhiteMode === undefined &&
                  typeof bus.rgbwm === 'number' &&
                  Number.isFinite(bus.rgbwm) &&
                  bus.rgbwm >= 0 &&
                  bus.rgbwm <= 10
                ) {
                  autoWhiteMode = Math.floor(bus.rgbwm);
                }
                parsed.push({
                  start: Math.max(0, Math.floor(bus.start)),
                  len: Math.floor(bus.len),
                  ...(typeof bus.rev === 'boolean' ? { reverse: bus.rev } : {}),
                  ...(busMa !== undefined ? { ledMa: busMa } : {}),
                });
              }
            }
            if (parsed.length > 0) buses = parsed;
          }
        }
      } catch {
        // Older firmware or proxies without `/json/cfg` still work cleanly.
      }
    }

    return {
      leds: Math.floor(leds),
      udpPort,
      ...(typeof info.mac === 'string' && info.mac !== '' ? { mac: info.mac } : {}),
      ...(typeof info.name === 'string' && info.name !== '' ? { name: info.name } : {}),
      ...(rgbw !== undefined ? { rgbw } : {}),
      ...(autoWhiteMode !== undefined ? { autoWhiteMode } : {}),
      ...(maxPowerMa !== undefined ? { maxPowerMa } : {}),
      ...(ledMa !== undefined ? { ledMa } : {}),
      ...(fps !== undefined ? { fps } : {}),
      ...(buses !== undefined ? { buses } : {}),
    };
  } catch {
    return null;
  }
}
