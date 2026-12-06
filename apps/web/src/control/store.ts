import { DEFAULT_SHOW_SETTINGS } from '@autovj/core';
import type { EnvMsg, GridMsg, ModMsg, ShowSettings, StatMsg } from '@autovj/core';
import type { SceneSpec } from '@autovj/visuals';
import type { StingDef } from '../stings/types';

export type SourceKind = 'none' | 'mic' | 'system' | 'file' | 'demo';

export interface MidiDevice {
  id: string;
  name: string;
}

export interface AppSettings extends ShowSettings {
  renderScale: number;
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
  grid: GridMsg | null;
  mod: ModMsg | null;
  /** Control-wall time of the drop the director predicts, from its `predrop` sting. */
  predictedDropAt: number | null;
  env: EnvMsg | null;
  stat: StatMsg | null;
  settings: AppSettings;
  scenes: SceneSpec[];
  customScenes: SceneSpec[];
  sceneEnabled: Record<string, boolean>;
  /** Ids of scenes whose shader failed to compile, in the preview or the output window. */
  failedScenes: string[];
  stings: StingDef[];
  /** The sting the `S` hotkey fires. */
  selectedSting: string | null;
  bridge: { url: string; connected: boolean };
  output: { open: boolean; connected: boolean; fps: number; webgl: boolean };
  midi: {
    enabled: boolean;
    inputs: MidiDevice[];
    outputs: MidiDevice[];
    inputId: string | null;
    outputId: string | null;
  };
  hudHidden: boolean;
}

/** Core's defaults plus the web-only settings, so a field core adds is picked up. */
export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_SHOW_SETTINGS,
  renderScale: 1,
};

export const INITIAL_STATE: AppState = {
  ready: false,
  progress: 0,
  error: null,
  source: 'none',
  sourceBusy: false,
  fileName: null,
  monitorAudio: true,
  grid: null,
  mod: null,
  predictedDropAt: null,
  env: null,
  stat: null,
  settings: DEFAULT_SETTINGS,
  scenes: [],
  customScenes: [],
  sceneEnabled: {},
  failedScenes: [],
  stings: [],
  selectedSting: null,
  bridge: { url: 'ws://127.0.0.1:8787/ws', connected: false },
  output: { open: false, connected: false, fps: 0, webgl: true },
  midi: { enabled: false, inputs: [], outputs: [], inputId: null, outputId: null },
  hudHidden: false,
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
