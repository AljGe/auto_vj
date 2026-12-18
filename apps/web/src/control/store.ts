import { DEFAULT_SHOW_SETTINGS } from '@autovj/core';
import type { EnvMsg, GridMsg, ModMsg, ShowSettings, StatMsg } from '@autovj/core';
import type { AudioInput } from '../audio/inputs';
import type { QrOverlayState } from './bus';
import { DEFAULT_CONTROLLER_SETTINGS, EMPTY_CONTROLLER_STATUS } from '../gamepad/types';
import type { ControllerSettings, ControllerStatus } from '../gamepad/types';
import type { SceneSpec } from '@autovj/visuals';
import type { GpuTier } from '../output/gpuProfile';
import type { PerfWarning } from './perfWatch';
import type { SyncPreset } from './syncCalibration';
import type { PhaseSummary, TapPhase, TapSyncResult } from './tapSync';
import type { StingDef } from '../stings/types';

export type SourceKind = 'none' | 'mic' | 'system' | 'file' | 'demo';

export interface MidiDevice {
  id: string;
  name: string;
}

export type GpuMode = 'off' | 'dedicated';
export type BeatModelName = 'zero' | 'live' | 'large';

export interface AppSettings extends ShowSettings {
  /** Scene resolution, or its ceiling when `renderAuto` is on. */
  renderScale: number;
  /** Lower the scene resolution when the output window would miss frames. */
  renderAuto: boolean;
  /** Most frames a second the output draws (0: every display refresh). */
  fpsCap: number;
  /** Live preview and scene thumbnails in this window; off leaves the GPU to the output. */
  previews: boolean;
  /**
   * `dedicated`: run the beat model on WebGPU (high-performance adapter) and
   * offer supersampled render scales. Takes effect on reload.
   */
  gpuMode: GpuMode;
  /** Beat This! Live checkpoint; `live` and `large` are meant for dedicated GPU mode. Takes effect on reload. */
  beatModel: BeatModelName;
  /** Length in beats of a transition fired by hand from the HUD. */
  manualFxBeats: number;
  /**
   * Shifts only the WLED bar, in milliseconds: positive delays it, negative
   * advances it. Independent of `visualOffsetMs`, which shifts the projection.
   */
  wledOffsetMs: number;
  /** Software brightness of the WLED bar, 0..1; the device's own brightness still applies. */
  wledBrightness: number;
  /** Guest Bluetooth/USB controller guardrails, FX strength and mini-game settings. */
  controller: ControllerSettings;
}

/** Served name of each model's files under /models/. */
export const MODEL_FILES: Record<BeatModelName, string> = {
  zero: 'beat_this_live_zero',
  live: 'beat_this_live',
  large: 'beat_this_live_large',
};

export interface TapSyncState {
  /** `click`: the soundcheck click is the beat; `live`: the music playing and its detected beat. */
  source: 'click' | 'live';
  phase: TapPhase | 'result';
  withWled: boolean;
  /** Accepted taps in the current phase. */
  taps: number;
  /** Where the latest taps of the current phase landed against the beat (ms). */
  recent: number[];
  periodMs: number;
  summaries: Partial<Record<TapPhase, PhaseSummary>>;
  result: TapSyncResult | null;
  /** The result has been written to the offsets. */
  applied: boolean;
}

export interface WledZoneSpanState {
  start: number;
  len: number;
  reverse?: boolean;
}

export interface WledRigState {
  mode: 'single' | 'party-rod-room';
  rodUpper: WledZoneSpanState;
  rodLower: WledZoneSpanState;
  room: WledZoneSpanState;
}

export interface WledTargetState {
  host: string;
  leds: number;
  mac?: string;
  name?: string;
  rgbw?: boolean;
  maxPowerMa?: number;
  rig?: WledRigState;
}

export interface AppState {
  ready: boolean;
  progress: number;
  error: string | null;
  source: SourceKind;
  /** A source is being started (permission prompt, decoding). */
  sourceBusy: boolean;
  fileName: string | null;
  monitorAudio: boolean;
  /** Audio inputs the Microphone source can use, and the chosen one (null: the browser's default). */
  audioInputs: AudioInput[];
  audioInputId: string | null;
  grid: GridMsg | null;
  mod: ModMsg | null;
  /** Control-wall time of the drop the director predicts, from its forecast or its `predrop` sting. */
  predictedDropAt: number | null;
  env: EnvMsg | null;
  stat: StatMsg | null;
  /** Output or analysis too slow for long enough to tell the operator. */
  perfWarnings: PerfWarning[];
  settings: AppSettings;
  scenes: SceneSpec[];
  customScenes: SceneSpec[];
  sceneEnabled: Record<string, boolean>;
  /** Archived built-ins the operator brought back. */
  sceneRestored: string[];
  /** Ids of scenes whose shader failed to compile, in the preview or the output window. */
  failedScenes: string[];
  /** The scene the preview shows (the incoming one during a crossfade). */
  liveScene: string | null;
  /** Transition running on air ('' between cuts). */
  liveFx: string;
  stings: StingDef[];
  /** The sting the `S` hotkey fires. */
  selectedSting: string | null;
  /** Saved venue sync presets (visual + WLED offsets). */
  syncPresets: SyncPreset[];
  /** True while the guided sync soundcheck click is running. */
  syncClick: boolean;
  /** A tap-sync session in progress; null when none runs. */
  tapSync: TapSyncState | null;
  bridge: { url: string; connected: boolean };
  /** WLED target and discovery, from the bridge's HTTP API. */
  wled: {
    target: WledTargetState | null;
    /** Device master brightness (0..1), read from WLED's JSON API. */
    deviceBrightness: number | null;
    /** Whether the bridge's last health check reached the device; null before the first. */
    reachable: boolean | null;
    devices: Array<{ host: string; name: string; leds: number; version: string }>;
    scanning: boolean;
    /** A LAN scan has finished at least once, so an empty list is meaningful. */
    scanned: boolean;
    /** A connect request is in flight. */
    connecting: boolean;
    /** Brief status line for one-shot actions like zone test or saving presets. */
    notice: string | null;
    error: string | null;
  };
  /** `scale`: scene resolution the output window renders at (null before it reports). */
  output: {
    open: boolean;
    connected: boolean;
    fps: number;
    webgl: boolean;
    scale: number | null;
    gpuTimed: boolean;
    /** Display refresh the output window measured. */
    refreshHz: number | null;
    /** Auto-detected GPU tier reported by the output window. */
    gpuTier?: GpuTier;
    /** Envelope age on arrival, frame start to GPU completion and display refresh (ms, p50); missing from older output pages. */
    envAgeMs?: number | null;
    doneMs?: number | null;
    frameMs?: number | null;
  };
  /** Capture latency before the analysis (ms), measured by the browser or its nominal figure; null when unknown. */
  inputLatency: { ms: number; measured: boolean } | null;
  midi: {
    enabled: boolean;
    inputs: MidiDevice[];
    outputs: MidiDevice[];
    inputId: string | null;
    outputId: string | null;
  };
  hudHidden: boolean;
  /** The show is blacked out (the HUD's own toggle or a director cue). */
  blackout: boolean;
  /** Manual strobe override currently active (still capped by flash safety). */
  manualStrobe: boolean;
  /** Corner QR code overlay on the output window. */
  qrOverlay: QrOverlayState;
  /** Live connected gamepad and mini-game status from output/control. */
  controller: ControllerStatus;
  /**
   * What this page load asked the analysis worker for, and (once loaded) what
   * it actually runs, with the reason when the two differ.
   */
  analysis: {
    requestedModel: string;
    requestedGpu: boolean;
    backend?: 'wasm' | 'webgpu';
    model?: string;
    note?: string;
  } | null;
}

/**
 * Whether the beat model runs on WebGPU. Only Large does, in Dedicated GPU mode:
 * Zero and Live are dispatch-bound on WebGPU (on native Windows they fell 33
 * steps behind on an RTX 3080 and reported beats 200-460 ms late, against
 * 6-8 ms steps on wasm), so they stay on the CPU in every mode.
 */
export function modelOnGpu(settings: Pick<AppSettings, 'gpuMode' | 'beatModel'>): boolean {
  return settings.gpuMode === 'dedicated' && settings.beatModel === 'large';
}

/** Output frame-rate caps offered in the HUD (0: off). */
export const FPS_CAPS = [0, 120, 60, 30, 24];

/** Core's defaults plus the web-only settings, so a field core adds is picked up. */
export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_SHOW_SETTINGS,
  renderScale: 1,
  renderAuto: true,
  fpsCap: 0,
  previews: true,
  gpuMode: 'off',
  beatModel: 'zero',
  manualFxBeats: 4,
  wledOffsetMs: 0,
  wledBrightness: 1,
  controller: { ...DEFAULT_CONTROLLER_SETTINGS },
};

export const INITIAL_STATE: AppState = {
  ready: false,
  progress: 0,
  error: null,
  source: 'none',
  sourceBusy: false,
  fileName: null,
  monitorAudio: true,
  audioInputs: [],
  audioInputId: null,
  grid: null,
  mod: null,
  predictedDropAt: null,
  env: null,
  stat: null,
  perfWarnings: [],
  settings: DEFAULT_SETTINGS,
  scenes: [],
  customScenes: [],
  sceneEnabled: {},
  sceneRestored: [],
  failedScenes: [],
  liveScene: null,
  liveFx: '',
  stings: [],
  selectedSting: null,
  syncPresets: [],
  syncClick: false,
  tapSync: null,
  bridge: { url: 'ws://127.0.0.1:8787/ws', connected: false },
  wled: {
    target: null,
    deviceBrightness: null,
    reachable: null,
    devices: [],
    scanning: false,
    scanned: false,
    connecting: false,
    notice: null,
    error: null,
  },
  output: { open: false, connected: false, fps: 0, webgl: true, scale: null, gpuTimed: false, refreshHz: null },
  inputLatency: null,
  midi: { enabled: false, inputs: [], outputs: [], inputId: null, outputId: null },
  hudHidden: false,
  blackout: false,
  manualStrobe: false,
  qrOverlay: { on: false, url: '' },
  controller: { ...EMPTY_CONTROLLER_STATUS },
  analysis: null,
};

/** Plain object + subscribe: read from React with useSyncExternalStore. */
export class EngineStore {
  private state: AppState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();

  get = (): AppState => this.state;

  set = (patch: Partial<AppState>): void => {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
