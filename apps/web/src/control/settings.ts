import { DIRECTOR_STATES } from '@autovj/core';
import type { SceneParam, SceneSpec } from '@autovj/visuals';
import { BUILT_IN_STINGS } from '../stings/builtin';
import { sanitizeSvg } from '../stings/sanitize';
import { STING_LIMITS, normalizeSting } from '../stings/types';
import type { StingDef } from '../stings/types';
import { DEFAULT_SETTINGS, FPS_CAPS, MODEL_FILES } from './store';
import type { AppSettings } from './store';
import { DEFAULT_CONTROLLER_SETTINGS, IDLE_TIMEOUT_OPTIONS } from '../gamepad/types';
import type { ControllerSettings, CooldownPreset, IdleTimeoutSec } from '../gamepad/types';
import { normalizeSyncPresets } from './syncCalibration';
import type { SyncPreset } from './syncCalibration';

/**
 * Persisted settings. v2 adds scene slider values and stings; v1 (settings,
 * devices, custom scenes, scene toggles) is migrated on first load and left
 * in place, so an older build still finds its own data.
 */
const KEY = 'autovj.settings.v2';
const KEY_V1 = 'autovj.settings.v1';

/** Slider values per scene id, keyed by `paramKey` (uParams element + label). */
export type SceneParamValues = Record<string, Record<string, number>>;

export interface Persisted {
  v: 2;
  settings: AppSettings;
  monitorAudio: boolean;
  midiInDeviceId: string | null;
  midiOutDeviceId: string | null;
  /** Audio input for the Microphone source; null: the browser's default. */
  audioInputId?: string | null;
  bridgeUrl: string;
  customScenes: SceneSpec[];
  sceneEnabled: Record<string, boolean>;
  /** Archived built-ins the operator brought back. */
  sceneRestored?: string[];
  sceneParams: SceneParamValues;
  /** Built-in stings are stored without their SVG; it comes from the build. */
  stings: StingDef[];
  /** Saved venue sync presets (visual + WLED offsets). */
  syncPresets?: SyncPreset[];
}

export const DEFAULT_PERSISTED: Persisted = {
  v: 2,
  settings: DEFAULT_SETTINGS,
  monitorAudio: true,
  midiInDeviceId: null,
  midiOutDeviceId: null,
  bridgeUrl: 'ws://127.0.0.1:8787/ws',
  customScenes: [],
  sceneEnabled: {},
  sceneParams: {},
  stings: [],
  syncPresets: [],
};

/**
 * Identity of a slider for persistence: the uParams element it drives and its
 * label. The built-in scenes' parameters change between versions; a value
 * saved for "Speed" on element 0 must not come back as "Twist" on element 0,
 * so a slider that was renamed or moved simply starts from its new default.
 */
export function paramKey(param: SceneParam, position: number): string {
  return `${param.index ?? position}:${param.label}`;
}

/** Apply saved slider values to a scene's defaults, clamped to the slider's range. */
export function withSavedParams(scene: SceneSpec, saved: Record<string, number> | undefined): SceneSpec {
  if (!saved) return scene;
  let changed = false;
  const params = scene.params.map((param, i) => {
    const value = saved[paramKey(param, i)];
    if (typeof value !== 'number' || !Number.isFinite(value)) return param;
    const clamped = Math.min(param.max, Math.max(param.min, value));
    if (clamped === param.default) return param;
    changed = true;
    return { ...param, default: clamped };
  });
  return changed ? { ...scene, params } : scene;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Known keys only, and only values of the type the default has. */
function loadSettings(raw: unknown): AppSettings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  if (isRecord(raw)) {
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const value = raw[key];
      if (typeof value !== typeof fallback) continue;
      if (typeof value === 'number' && !Number.isFinite(value)) continue;
      out[key] = value;
    }
  }
  const settings = out as unknown as AppSettings;
  if (![0.5, 1, 2].includes(settings.cutRate)) settings.cutRate = DEFAULT_SETTINGS.cutRate;
  // A pinned set that no longer exists simply falls back to auto in the director.
  if (typeof settings.styleSet !== 'string' || settings.styleSet === '') settings.styleSet = DEFAULT_SETTINGS.styleSet;
  settings.visualOffsetMs = Math.min(400, Math.max(-150, settings.visualOffsetMs));
  settings.wledOffsetMs = Math.min(500, Math.max(-500, settings.wledOffsetMs));
  settings.wledBrightness = Math.min(1, Math.max(0, settings.wledBrightness));
  settings.intensity = Math.min(1, Math.max(0, settings.intensity));
  settings.transitionsOff = Array.isArray(settings.transitionsOff)
    ? settings.transitionsOff.filter((id): id is string => typeof id === 'string').slice(0, 64)
    : [];
  const picks = Array.isArray(settings.bloomPalettes)
    ? settings.bloomPalettes.filter((id): id is string => typeof id === 'string').slice(0, 8)
    : [];
  settings.bloomPalettes = picks.length > 0 ? picks : DEFAULT_SETTINGS.bloomPalettes;
  const custom = settings.bloomCustom as unknown;
  const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  if (!Array.isArray(custom) || custom.length !== 4 || !custom.every((c) => Array.isArray(c) && c.length === 3 && c.every(unit))) {
    settings.bloomCustom = DEFAULT_SETTINGS.bloomCustom;
  }
  if (![1, 2, 4, 8].includes(settings.manualFxBeats)) settings.manualFxBeats = DEFAULT_SETTINGS.manualFxBeats;
  if (!FPS_CAPS.includes(settings.fpsCap)) settings.fpsCap = DEFAULT_SETTINGS.fpsCap;
  if (!['off', 'dedicated'].includes(settings.gpuMode)) settings.gpuMode = DEFAULT_SETTINGS.gpuMode;
  if (!(settings.beatModel in MODEL_FILES)) settings.beatModel = DEFAULT_SETTINGS.beatModel;
  // Supersampling is for a dedicated GPU only.
  settings.renderScale = Math.min(settings.gpuMode === 'dedicated' ? 2 : 1, Math.max(0.25, settings.renderScale));
  settings.controller = loadControllerSettings(isRecord(raw) ? raw.controller : undefined);
  return settings;
}

function loadControllerSettings(raw: unknown): ControllerSettings {
  const d = DEFAULT_CONTROLLER_SETTINGS;
  if (!isRecord(raw)) return { ...d };
  const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);
  const num = (v: unknown, fb: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb;
  const preset: CooldownPreset =
    raw.cooldownPreset === 'chill' || raw.cooldownPreset === 'party' || raw.cooldownPreset === 'wild'
      ? raw.cooldownPreset
      : d.cooldownPreset;
  const idle: IdleTimeoutSec = IDLE_TIMEOUT_OPTIONS.includes(raw.idleTimeoutSec as IdleTimeoutSec)
    ? (raw.idleTimeoutSec as IdleTimeoutSec)
    : d.idleTimeoutSec;
  return {
    enabled: bool(raw.enabled, d.enabled),
    allowCuts: bool(raw.allowCuts, d.allowCuts),
    allowGames: bool(raw.allowGames, d.allowGames),
    cooldownPreset: preset,
    idleTimeoutSec: idle,
    haptics: bool(raw.haptics, d.haptics),
    deadzone: num(raw.deadzone, d.deadzone, 0.05, 0.3),
    fxStrength: num(raw.fxStrength, d.fxStrength, 0, 1),
    showToasts: bool(raw.showToasts, d.showToasts),
  };
}

function loadScenes(raw: unknown): SceneSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneSpec[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.source !== 'string') continue;
    const tags = Array.isArray(item.tags) ? DIRECTOR_STATES.filter((s) => (item.tags as unknown[]).includes(s)) : [];
    const params: SceneParam[] = [];
    for (const p of Array.isArray(item.params) ? item.params : []) {
      if (!isRecord(p) || typeof p.label !== 'string') continue;
      const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
      const param: SceneParam = { label: p.label, min: n(p.min, 0), max: n(p.max, 1), step: n(p.step, 0.01), default: n(p.default, 0.5) };
      if (typeof p.index === 'number' && p.index >= 0 && p.index < 8) param.index = Math.floor(p.index);
      params.push(param);
    }
    out.push({
      id: item.id,
      name: typeof item.name === 'string' ? item.name : 'Custom scene',
      tags: tags.length > 0 ? tags : ['GROOVE'],
      feedback: item.feedback === true,
      enabled: item.enabled !== false,
      params: params.slice(0, 8),
      source: item.source,
    });
  }
  return out;
}

function loadSceneParams(raw: unknown): SceneParamValues {
  const out: SceneParamValues = {};
  if (!isRecord(raw)) return out;
  for (const [id, values] of Object.entries(raw)) {
    if (!isRecord(values)) continue;
    const scene: Record<string, number> = {};
    for (const [key, value] of Object.entries(values)) {
      if (typeof value === 'number' && Number.isFinite(value)) scene[key] = value;
    }
    out[id] = scene;
  }
  return out;
}

/**
 * The live sting list: every built-in (with the saved settings laid over it)
 * followed by the saved imports, whose SVG goes through the sanitiser again.
 */
export function loadStings(raw: unknown): StingDef[] {
  const saved = Array.isArray(raw) ? raw : [];
  const byId = new Map<string, unknown>();
  for (const item of saved) if (isRecord(item) && typeof item.id === 'string') byId.set(item.id, item);
  const out: StingDef[] = BUILT_IN_STINGS.map((sting) => {
    const stored = byId.get(sting.id);
    const merged = stored ? normalizeSting({ ...(stored as object), id: sting.id }, sting) : null;
    // Saved settings of an older revision of a built-in describe a sting that no longer exists.
    if (merged && merged.rev !== sting.rev) return { ...sting, enabled: merged.enabled };
    return merged ? { ...merged, name: sting.name, svg: sting.svg, text: sting.text, builtin: true } : { ...sting };
  });
  let bytes = 0;
  for (const item of saved) {
    if (out.length >= STING_LIMITS.count) break;
    const def = normalizeSting(item);
    if (!def || out.some((s) => s.id === def.id)) continue;
    const clean = def.text && !def.svg ? { ok: true, svg: '' } : sanitizeSvg(def.svg);
    if (!clean.ok) continue;
    bytes += clean.svg.length;
    if (bytes > STING_LIMITS.totalBytes) break;
    out.push({ ...def, svg: clean.svg, builtin: false });
  }
  return out;
}

/** What is written for a sting: built-ins without their SVG or text. */
export function storedStings(stings: readonly StingDef[]): StingDef[] {
  return stings.map((s) => (s.builtin ? { ...s, svg: '', text: '' } : s));
}

/** The settings in a saved blob or an exported file; null when it is not one. */
export function parsePersisted(parsed: unknown): Persisted | null {
  if (!isRecord(parsed)) return null;
  try {
    const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
    const sceneEnabled: Record<string, boolean> = {};
    if (isRecord(parsed.sceneEnabled)) {
      for (const [id, on] of Object.entries(parsed.sceneEnabled)) if (typeof on === 'boolean') sceneEnabled[id] = on;
    }
    return {
      v: 2,
      settings: loadSettings(parsed.settings),
      monitorAudio: typeof parsed.monitorAudio === 'boolean' ? parsed.monitorAudio : true,
      midiInDeviceId: str(parsed.midiInDeviceId),
      midiOutDeviceId: str(parsed.midiOutDeviceId),
      audioInputId: str(parsed.audioInputId),
      bridgeUrl: str(parsed.bridgeUrl) ?? DEFAULT_PERSISTED.bridgeUrl,
      customScenes: loadScenes(parsed.customScenes),
      sceneEnabled,
      sceneRestored: Array.isArray(parsed.sceneRestored)
        ? parsed.sceneRestored.filter((id): id is string => typeof id === 'string')
        : [],
      // v1 never stored slider values or stings.
      sceneParams: loadSceneParams(parsed.sceneParams),
      stings: Array.isArray(parsed.stings) ? (parsed.stings as StingDef[]) : [],
      syncPresets: normalizeSyncPresets(parsed.syncPresets),
    };
  } catch {
    return null;
  }
}

export function loadPersisted(): Persisted {
  const read = (key: string): unknown => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  // A corrupt v2 blob must not hide the v1 settings it replaced.
  const parsed = read(KEY) ?? read(KEY_V1);
  return parsePersisted(parsed) ?? DEFAULT_PERSISTED;
}

/** False when the browser refused the write (storage full or unavailable). */
export function savePersisted(value: Persisted): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
