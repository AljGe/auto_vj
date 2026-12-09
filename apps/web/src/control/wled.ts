/** WLED device picker: the bridge's replies, read defensively, and the saved choice. */

export interface WledDevice {
  host: string;
  name: string;
  leds: number;
  version: string;
  mac: string;
  rgbw: boolean;
}

export interface WledStatus {
  host: string | null;
  name: string;
  leds: number;
  brightness: number;
  gamma: number;
  source: 'cli' | 'hud' | null;
  sending: boolean;
  scanning: boolean;
  error: string;
}

/** What the HUD remembers and asks a bridge for when it has no device. */
export interface WledChoice {
  host: string;
  leds: number;
  brightness: number;
  gamma: number;
}

export type WledReply = { t: 'wled-status'; status: WledStatus } | { t: 'wled-devices'; devices: WledDevice[] };

export const WLED_MAX_LEDS = 2048;
export const DEFAULT_WLED: WledChoice = { host: '', leds: 60, brightness: 1, gamma: 2.2 };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 64): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

function device(v: unknown): WledDevice | null {
  if (!isRecord(v) || typeof v.host !== 'string' || v.host === '') return null;
  return {
    host: str(v.host, 64),
    name: str(v.name) || 'WLED',
    leds: Math.round(num(v.leds, 0, WLED_MAX_LEDS, 0)),
    version: str(v.version, 32),
    mac: str(v.mac, 32),
    rgbw: v.rgbw === true,
  };
}

/** A reply from the bridge, or null for anything else (show data relayed from other clients). */
export function parseWledReply(text: string): WledReply | null {
  if (!text.includes('"wled-')) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(msg)) return null;
  if (msg.t === 'wled-devices') {
    const list = Array.isArray(msg.devices) ? msg.devices : [];
    return { t: 'wled-devices', devices: list.slice(0, 64).map(device).filter((d): d is WledDevice => d !== null) };
  }
  if (msg.t !== 'wled-status') return null;
  return {
    t: 'wled-status',
    status: {
      host: typeof msg.host === 'string' && msg.host ? str(msg.host) : null,
      name: str(msg.name),
      leds: Math.round(num(msg.leds, 1, WLED_MAX_LEDS, 60)),
      brightness: num(msg.brightness, 0, 1, 1),
      gamma: num(msg.gamma, 1, 3, 2.2),
      source: msg.source === 'cli' || msg.source === 'hud' ? msg.source : null,
      sending: msg.sending === true,
      scanning: msg.scanning === true,
      error: str(msg.error, 200),
    },
  };
}

/** The saved choice, repaired. */
export function loadWledChoice(v: unknown): WledChoice {
  if (!isRecord(v)) return DEFAULT_WLED;
  return {
    host: str(v.host, 253).trim(),
    leds: Math.round(num(v.leds, 1, WLED_MAX_LEDS, DEFAULT_WLED.leds)),
    brightness: num(v.brightness, 0, 1, DEFAULT_WLED.brightness),
    gamma: num(v.gamma, 1, 3, DEFAULT_WLED.gamma),
  };
}

/**
 * The request to send after the bridge reports its state on connect: restore
 * the saved device when the bridge has none; a device it already has (from its
 * command line or another HUD) is kept.
 */
export function restoreRequest(status: WledStatus, saved: WledChoice): Record<string, unknown> | null {
  if (status.host !== null || saved.host === '') return null;
  return { t: 'wled', op: 'set', host: saved.host, leds: saved.leds, brightness: saved.brightness, gamma: saved.gamma };
}
