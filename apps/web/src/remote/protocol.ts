/** Shared message types for the bidirectional VJ remote control protocol (`/ws/host` <-> `/ws/vj`). */

import type {
  DirectorCommand,
  DirectorState,
  FeelMsg,
  Palette,
  ShowpieceState,
  StatMsg,
  StrobeSubdivision,
  World,
} from '@autovj/core';
import type { SceneParam } from '@autovj/visuals';
import type { AudioInput } from '../audio/inputs';
import type { QrOverlayState } from '../control/bus';
import type { StingPatch } from '../control/engine';
import type { ControllerSettings, ControllerStatus, GameModeId } from '../gamepad/types';
import type { PerfWarning } from '../control/perfWatch';
import type { AppSettings, AppState, MidiDevice, SourceKind } from '../control/store';
import type { SyncPreset } from '../control/syncCalibration';
import type { StingDef } from '../stings/types';

export interface VjSessionInfo {
  lanHost: string | null;
  port: number;
  vjUrl: string;
  crowdUrl: string;
  /** Public Cloudflare quick-tunnel origin when the bridge runs with `--tunnel`. */
  tunnelUrl: string | null;
  vjQrRows: string[];
  crowdQrRows: string[];
  hostConnected: boolean;
  vjCount: number;
  crowdCount: number;
}

export interface RemoteSceneSummary {
  id: string;
  name: string;
  tags: DirectorState[];
  styles?: string[];
  feedback: boolean;
  enabled: boolean;
  custom: boolean;
  params: SceneParam[];
}

export type RemoteStingSummary = Omit<StingDef, 'svg'> & { hasSvg: boolean };

export interface VjStateSnapshot {
  ready: boolean;
  progress: number;
  error: string | null;
  source: SourceKind;
  sourceBusy: boolean;
  fileName: string | null;
  monitorAudio: boolean;
  audioInputs: AudioInput[];
  audioInputId: string | null;
  inputLatency: { ms: number; measured: boolean } | null;
  settings: AppSettings;
  scenes: RemoteSceneSummary[];
  failedScenes: string[];
  liveScene: string | null;
  liveFx: string;
  showpiece: ShowpieceState | null;
  blackout: boolean;
  manualStrobe: boolean;
  qrOverlay: QrOverlayState;
  controller: ControllerStatus;
  stings: RemoteStingSummary[];
  selectedSting: string | null;
  syncPresets: SyncPreset[];
  syncClick: boolean;
  output: AppState['output'];
  analysis: AppState['analysis'];
  stat: StatMsg | null;
  perfWarnings: PerfWarning[];
  wled: AppState['wled'];
  midi: {
    enabled: boolean;
    inputs: MidiDevice[];
    outputs: MidiDevice[];
    inputId: string | null;
    outputId: string | null;
  };
  stageMode: boolean;
}

export interface VjTelemetry {
  bpm: number | null;
  locked: boolean;
  beatIndex: number;
  barIndex: number;
  meter: number;
  phraseBar: number | null;
  phraseLen: number | null;
  state: DirectorState | null;
  tension: number;
  style: string;
  world: World | '';
  palette: Palette[];
  feel: FeelMsg | null;
  dropIn: number | null;
  dropConf: number;
  env: { kick: number; snare: number; mid: number; air: number; energy: number } | null;
  liveScene: string | null;
  liveFx: string;
  showpiece: ShowpieceState | null;
  blackout: boolean;
  outputFps: number;
  outputScale: number | null;
  outputConnected: boolean;
  stepMsP50: number | null;
  stepMsP95: number | null;
  backlog: number;
}

export type VjCommandPayload =
  | { action: 'command'; cmd: DirectorCommand }
  | { action: 'flash'; amp?: number }
  | { action: 'strobe'; on: boolean; subdivision?: StrobeSubdivision }
  | { action: 'setQrOverlay'; on: boolean; url?: string; label?: string }
  | { action: 'setControllerSettings'; patch: Partial<ControllerSettings> }
  | { action: 'setControllerMode'; mode: GameModeId }
  | { action: 'setControllerHelp'; on: boolean }
  | { action: 'applySettings'; patch: Partial<AppSettings> }
  | { action: 'cutToScene'; id: string }
  | { action: 'setSceneEnabled'; id: string; enabled: boolean }
  | { action: 'setSceneParam'; id: string; index: number; value: number }
  | { action: 'resetSceneParams'; id: string }
  | { action: 'importShader'; name: string; tags: DirectorState[]; source: string }
  | { action: 'removeCustomScene'; id: string }
  | { action: 'fireTransition'; fx: string }
  | { action: 'showpieceStart'; id: string; autoAdvance?: boolean; initialAct?: number }
  | { action: 'showpieceStep'; target: number | 'next' | 'prev'; quantize?: boolean; id?: string }
  | { action: 'showpieceStop'; smooth?: boolean }
  | { action: 'showpieceAuto'; on: boolean }
  | { action: 'setTransitionEnabled'; id: string; on: boolean }
  | { action: 'setTransitionsEnabled'; ids: string[]; on: boolean }
  | { action: 'fireSting'; id: string | null; quantise?: boolean }
  | { action: 'selectSting'; id: string | null }
  | { action: 'updateSting'; id: string; patch: StingPatch }
  | { action: 'updateStings'; ids: string[]; patch: StingPatch }
  | { action: 'addTextSting'; text: string }
  | { action: 'importSting'; name: string; svg: string }
  | { action: 'deleteSting'; id: string }
  | { action: 'startMic' }
  | { action: 'startDemo' }
  | { action: 'stopSource' }
  | { action: 'selectAudioInput'; id: string | null }
  | { action: 'refreshAudioInputs' }
  | { action: 'openOutput' }
  | { action: 'startSyncClick'; withWled?: boolean }
  | { action: 'stopSyncClick' }
  | { action: 'setSyncClickWled'; withWled: boolean }
  | { action: 'saveSyncPreset'; name: string }
  | { action: 'applySyncPreset'; id: string }
  | { action: 'deleteSyncPreset'; id: string }
  | { action: 'scanWled' }
  | { action: 'connectWled'; host: string }
  | { action: 'disconnectWled' }
  | { action: 'setWledBrightness'; value: number }
  | { action: 'refreshWled' }
  | { action: 'enableMidi' }
  | { action: 'selectMidiInput'; id: string | null }
  | { action: 'selectMidiOutput'; id: string | null }
  | { action: 'reloadHost' };

export type VjCmdMessage = VjCommandPayload & { t: 'vjCmd'; reqId?: string };

export interface VjResultMessage {
  t: 'vjResult';
  reqId?: string;
  ok: boolean;
  message?: string;
  id?: string | null;
}

export type CrowdModerationMode = 'queue' | 'auto';

export interface CrowdSettingsState {
  enabled: boolean;
  muted: boolean;
  influence: number;
  moderation: CrowdModerationMode;
  allowSoundboard: boolean;
  allowText: boolean;
  allowDoodles: boolean;
  allowVoting: boolean;
}

export interface CrowdSubmissionItem {
  id: string;
  kind: 'text' | 'doodle';
  guestId: string;
  createdAt: number;
  status: 'pending' | 'approved';
  text?: string;
  svg?: string;
  preset: string;
  votes: string[];
}

export interface CrowdVjState {
  settings: CrowdSettingsState;
  crowdCount: number;
  bannedCount: number;
  pending: CrowdSubmissionItem[];
  doodles: CrowdSubmissionItem[];
  shoutouts: CrowdSubmissionItem[];
  topStingVotes: Array<{ id: string; name: string; votes: number }>;
  styleVotes: Array<{ id: string; name: string; votes: number }>;
  transitionVotes: Array<{ id: string; name: string; votes: number }>;
}

export interface CrowdHostSyncState {
  enabled: boolean;
  muted: boolean;
  influence: number;
  stingWeights: Record<string, number>;
  doodles: Array<{ id: string; svg: string; preset: string; votes: number; weight: number }>;
  phraseVotes: {
    topStyle: { id: string; votes: number; total: number } | null;
    topTransition: { id: string; votes: number; total: number } | null;
  };
}

export type VjCrowdCommandPayload =
  | { action: 'updateSettings'; patch: Partial<CrowdSettingsState> }
  | { action: 'approve'; id: string }
  | { action: 'fire'; id: string }
  | { action: 'delete'; id: string }
  | { action: 'ban'; guestId: string }
  | { action: 'clearVotes'; kind?: 'all' | 'style' | 'transition' | 'stings' }
  | { action: 'resetSession' };

export type BridgeToVjMessage =
  | ({ t: 'session' } & VjSessionInfo)
  | { t: 'vjState'; state: VjStateSnapshot }
  | { t: 'vjTelemetry'; telemetry: VjTelemetry }
  | { t: 'vjCrowd'; crowd: CrowdVjState }
  | VjResultMessage
  | { t: 'vjError'; message: string }
  | { t: 'pong'; now: number };
