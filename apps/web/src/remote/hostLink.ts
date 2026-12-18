/**
 * Connects a ControlEngine to the bridge's `/ws/host` control plane so remote
 * `/vj` phone clients receive live state/telemetry and can drive the show.
 */

import { STYLE_ALL, STYLE_AUTO, STYLE_DUALITY, TRANSITIONS, isManualOnlyStyle, styleName, styleOrder, worldOf } from '@autovj/core';
import { detectParams } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import type { ControlEngine } from '../control/engine';
import type { AppState } from '../control/store';
import type {
  CrowdHostSyncState,
  VjCmdMessage,
  VjResultMessage,
  VjSessionInfo,
  VjStateSnapshot,
  VjTelemetry,
} from './protocol';

const TELEMETRY_MS = 250;
const STATE_PUSH_MS = 180;
const RECONNECT_MS = 2000;
/** Minimum seconds after a manual VJ cut/style override before soft phrase voting can nudge again. */
const VJ_OVERRIDE_GRACE_MS = 45_000;
/** Curated punch/gag transitions offered for light-touch crowd voting. */
const CROWD_TRANSITION_IDS = ['chomp', 'shatter', 'kaleido', 'portal-veil', 'glitch', 'zoom', 'iris', 'dissolve'];

function toHostWsUrl(bridgeWsUrl: string): string | null {
  try {
    const url = new URL(bridgeWsUrl);
    url.pathname = '/ws/host';
    return url.toString();
  } catch {
    return null;
  }
}

function toSessionHttpUrl(bridgeWsUrl: string): string | null {
  try {
    const url = new URL(bridgeWsUrl);
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    url.pathname = '/api/session';
    return url.toString();
  } catch {
    return null;
  }
}

export function buildVjState(state: AppState, stageMode: boolean): VjStateSnapshot {
  const customIds = new Set(state.customScenes.map((s) => s.id));
  return {
    ready: state.ready,
    progress: state.progress,
    error: state.error,
    source: state.source,
    sourceBusy: state.sourceBusy,
    fileName: state.fileName,
    monitorAudio: state.monitorAudio,
    audioInputs: state.audioInputs,
    audioInputId: state.audioInputId,
    inputLatency: state.inputLatency,
    settings: state.settings,
    scenes: state.scenes.filter((s) => !s.archived).map((s) => ({
      id: s.id,
      name: s.name,
      tags: s.tags,
      styles: s.styles,
      feedback: s.feedback,
      enabled: s.enabled,
      custom: customIds.has(s.id),
      params: s.params,
    })),
    failedScenes: state.failedScenes,
    liveScene: state.liveScene,
    liveFx: state.liveFx,
    showpiece: state.mod?.showpiece ?? null,
    blackout: state.blackout,
    manualStrobe: state.manualStrobe,
    qrOverlay: state.qrOverlay,
    controller: state.controller,
    stings: state.stings.map(({ svg, ...rest }) => ({ ...rest, hasSvg: svg.length > 0 })),
    selectedSting: state.selectedSting,
    syncPresets: state.syncPresets,
    syncClick: state.syncClick,
    output: state.output,
    analysis: state.analysis,
    stat: state.stat,
    perfWarnings: state.perfWarnings,
    wled: state.wled,
    midi: state.midi,
    stageMode,
  };
}

export function buildVjTelemetry(state: AppState, nowSec = performance.now() / 1000): VjTelemetry {
  const grid = state.grid;
  const mod = state.mod;
  const dropAt = mod?.dropAt ?? state.predictedDropAt ?? undefined;
  const dropIn =
    dropAt !== undefined && grid && grid.period > 0 ? Math.max(0, (dropAt - nowSec) / grid.period) : null;
  return {
    bpm: grid && grid.bpm > 0 ? Math.round(grid.bpm * 10) / 10 : null,
    locked: grid?.locked ?? false,
    beatIndex: grid?.beatIndex ?? 0,
    barIndex: grid?.barIndex ?? 0,
    meter: grid?.meter ?? 4,
    phraseBar: grid?.phraseBar ?? null,
    phraseLen: grid?.phraseLen ?? null,
    state: mod?.state ?? null,
    tension: mod?.tension ?? 0,
    style: mod?.style ?? '',
    world: mod?.world ?? '',
    palette: mod?.palette ?? [],
    feel: mod?.feel ?? null,
    dropIn,
    dropConf: mod?.dropConf ?? 0,
    env: state.env
      ? {
          kick: state.env.kick,
          snare: state.env.snare,
          mid: state.env.mid,
          air: state.env.air,
          energy: state.env.energy,
        }
      : null,
    liveScene: state.liveScene,
    liveFx: state.liveFx,
    showpiece: mod?.showpiece ?? null,
    blackout: state.blackout,
    outputFps: state.output.fps,
    outputScale: state.output.scale,
    outputConnected: state.output.connected,
    stepMsP50: state.stat?.stepMsP50 ?? null,
    stepMsP95: state.stat?.stepMsP95 ?? null,
    backlog: state.stat?.backlog ?? 0,
  };
}

export interface HostLinkOptions {
  stageMode?: boolean;
  autoReconnect?: boolean;
  onStatus?: (connected: boolean, session: VjSessionInfo | null) => void;
}

export class HostLink {
  private readonly engine: ControlEngine;
  private readonly stageMode: boolean;
  private readonly autoReconnect: boolean;
  private readonly onStatus?: (connected: boolean, session: VjSessionInfo | null) => void;
  private bridgeUrl = '';
  private ws: WebSocket | null = null;
  private session: VjSessionInfo | null = null;
  private unsubStore: (() => void) | null = null;
  private stateTimer: number | null = null;
  private telemetryTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private lastStateJson = '';
  private lastContextJson = '';
  private crowdSync: CrowdHostSyncState | null = null;
  private lastVjOverrideAt = 0;
  private lastPhraseBarIndex = -1;
  private disposed = false;

  constructor(engine: ControlEngine, options: HostLinkOptions = {}) {
    this.engine = engine;
    this.stageMode = options.stageMode === true;
    this.autoReconnect = options.autoReconnect === true;
    this.onStatus = options.onStatus;
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  get currentSession(): VjSessionInfo | null {
    return this.session;
  }

  connect(bridgeWsUrl: string): void {
    this.disconnect();
    this.disposed = false;
    this.bridgeUrl = bridgeWsUrl;
    const hostUrl = toHostWsUrl(bridgeWsUrl);
    if (!hostUrl) return;
    this.openSocket(hostUrl);
  }

  disconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopLoops();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.close();
      this.ws = null;
    }
    this.lastStateJson = '';
    this.onStatus?.(false, this.session);
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect();
  }

  private openSocket(hostUrl: string): void {
    try {
      const ws = new WebSocket(hostUrl);
      this.ws = ws;
      ws.onopen = () => {
        this.lastStateJson = '';
        this.lastContextJson = '';
        void this.fetchSession();
        this.pushState(true);
        this.pushCrowdContext(true);
        this.startLoops();
        this.onStatus?.(true, this.session);
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        this.handleMessage(event.data);
      };
      ws.onclose = () => {
        this.stopLoops();
        if (this.ws === ws) this.ws = null;
        this.onStatus?.(false, this.session);
        this.scheduleReconnect();
      };
      ws.onerror = () => {
        // onclose fires right after onerror and handles cleanup/reconnect.
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.autoReconnect || !this.bridgeUrl) return;
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      const hostUrl = toHostWsUrl(this.bridgeUrl);
      if (hostUrl && !this.disposed) this.openSocket(hostUrl);
    }, RECONNECT_MS);
  }

  private async fetchSession(): Promise<void> {
    const url = toSessionHttpUrl(this.bridgeUrl);
    if (!url) return;
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      this.session = (await res.json()) as VjSessionInfo;
      this.onStatus?.(this.connected, this.session);
    } catch {
      // Session metadata is best-effort.
    }
  }

  private startLoops(): void {
    this.stopLoops();
    this.unsubStore = this.engine.store.subscribe(() => {
      this.checkPhraseVoteNudge();
      if (this.stateTimer !== null) return;
      this.stateTimer = window.setTimeout(() => {
        this.stateTimer = null;
        this.pushState(false);
        this.pushCrowdContext(false);
      }, STATE_PUSH_MS);
    });
    this.telemetryTimer = window.setInterval(() => {
      this.send({ t: 'vjTelemetry', telemetry: buildVjTelemetry(this.engine.store.get()) });
    }, TELEMETRY_MS);
  }

  private stopLoops(): void {
    this.unsubStore?.();
    this.unsubStore = null;
    if (this.stateTimer !== null) {
      window.clearTimeout(this.stateTimer);
      this.stateTimer = null;
    }
    if (this.telemetryTimer !== null) {
      window.clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
  }

  private pushState(force: boolean): void {
    const payload = JSON.stringify({ t: 'vjState', state: buildVjState(this.engine.store.get(), this.stageMode) });
    if (!force && payload === this.lastStateJson) return;
    this.lastStateJson = payload;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(payload);
  }

  private send(obj: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  private reply(reqId: string | undefined, ok: boolean, message?: string, id?: string | null): void {
    if (!reqId && ok) return;
    const msg: VjResultMessage = { t: 'vjResult', ...(reqId ? { reqId } : {}), ok, ...(message ? { message } : {}), ...(id !== undefined ? { id } : {}) };
    this.send(msg as unknown as Record<string, unknown>);
  }

  private pushCrowdContext(force: boolean): void {
    const state = this.engine.store.get();
    const off = new Set(state.settings.transitionsOff ?? []);
    const activeStyleIds = styleOrder(
      state.scenes.filter((s) => s.enabled).flatMap((s) => s.styles ?? []),
    ).filter((id) => !isManualOnlyStyle(id));
    const context = {
      stings: state.stings
        .filter((s) => s.builtin && s.enabled)
        .map((s) => ({
          id: s.id,
          name: s.name,
          world: s.world,
          enabled: s.enabled,
          builtin: s.builtin,
          preset: s.preset,
          text: s.text,
        })),
      styles: activeStyleIds.map((id) => ({ id, name: styleName(id), world: worldOf(id) })),
      transitions: TRANSITIONS.filter((t) => CROWD_TRANSITION_IDS.includes(t.id) && !off.has(t.id)).map((t) => ({
        id: t.id,
        name: t.name,
      })),
    };
    const payload = JSON.stringify({ t: 'crowdContext', context });
    if (!force && payload === this.lastContextJson) return;
    this.lastContextJson = payload;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(payload);
  }

  /**
   * Minimal, bounded phrase-synced crowd nudge: fires only on a phrase start,
   * never when Auto Director is off, never when style is pinned, never during
   * the VJ override grace period, and capped at 45% probability even at full influence.
   */
  private checkPhraseVoteNudge(): void {
    const sync = this.crowdSync;
    if (!sync || !sync.enabled || sync.muted || !(sync.influence > 0)) return;
    const state = this.engine.store.get();
    const grid = state.grid;
    if (!grid || grid.phraseBar !== 0 || grid.barIndex === this.lastPhraseBarIndex) return;
    this.lastPhraseBarIndex = grid.barIndex;

    if (!state.settings.autoDirector) return;
    if (state.mod?.showpiece) return;
    if (Date.now() - this.lastVjOverrideAt < VJ_OVERRIDE_GRACE_MS) return;
    const mode = state.settings.styleSet ?? STYLE_DUALITY;
    if (mode !== STYLE_DUALITY && mode !== STYLE_AUTO && mode !== STYLE_ALL) return;

    const { topTransition, topStyle } = sync.phraseVotes;
    if (!topTransition && !topStyle) return;
    if (Math.random() >= sync.influence * 0.45) return;

    const off = new Set(state.settings.transitionsOff ?? []);
    if (topTransition && !off.has(topTransition.id)) {
      this.engine.fireTransition(topTransition.id);
      this.send({ t: 'crowdConsumeVote', kind: 'transition' });
      return;
    }

    if (topStyle) {
      const world = state.mod?.world;
      if (mode === STYLE_DUALITY && world && worldOf(topStyle.id) !== world) return;
      const candidates = state.scenes.filter(
        (s) => s.enabled && (s.styles ?? []).includes(topStyle.id) && s.id !== state.liveScene,
      );
      if (candidates.length === 0) return;
      const picked = candidates[Math.floor(Math.random() * candidates.length)];
      this.engine.cutToScene(picked.id);
      this.send({ t: 'crowdConsumeVote', kind: 'style' });
    }
  }

  private handleMessage(raw: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null) return;
    const msg = parsed as Record<string, unknown>;
    if (msg.t === 'vjSync') {
      this.pushState(true);
      this.pushCrowdContext(true);
      this.send({ t: 'vjTelemetry', telemetry: buildVjTelemetry(this.engine.store.get()) });
      return;
    }
    if (msg.t === 'crowdSync' && typeof msg.sync === 'object' && msg.sync !== null) {
      this.crowdSync = msg.sync as CrowdHostSyncState;
      const doodles = Array.isArray(this.crowdSync.doodles) ? this.crowdSync.doodles : [];
      const weights =
        this.crowdSync.stingWeights && typeof this.crowdSync.stingWeights === 'object'
          ? this.crowdSync.stingWeights
          : {};
      this.engine.setCrowdSync(doodles, weights);
      return;
    }
    if (msg.t === 'crowdTriggerSting' && typeof msg.stingId === 'string') {
      this.engine.fireSting(msg.stingId, true);
      return;
    }
    if (
      msg.t === 'crowdFireText' &&
      typeof msg.id === 'string' &&
      typeof msg.text === 'string' &&
      typeof msg.preset === 'string'
    ) {
      this.engine.fireCrowdText(msg.id, msg.text, msg.preset);
      return;
    }
    if (
      msg.t === 'crowdFireDoodle' &&
      typeof msg.id === 'string' &&
      typeof msg.svg === 'string' &&
      typeof msg.preset === 'string'
    ) {
      this.engine.fireCrowdDoodle(msg.id, msg.svg, msg.preset);
      return;
    }
    if (msg.t === 'vjCmd') {
      void this.executeCommand(parsed as VjCmdMessage);
    }
  }

  private async executeCommand(cmd: VjCmdMessage): Promise<void> {
    const e = this.engine;
    const reqId = cmd.reqId;
    try {
      switch (cmd.action) {
        case 'command':
          if (cmd.cmd === 'nextScene' || cmd.cmd === 'nextStyle') this.lastVjOverrideAt = Date.now();
          e.command(cmd.cmd);
          break;
        case 'flash':
          e.triggerFlash(cmd.amp);
          break;
        case 'strobe':
          e.setManualStrobe(cmd.on, cmd.subdivision);
          break;
        case 'setQrOverlay': {
          if (cmd.on && !this.session) await this.fetchSession();
          const url = cmd.url || this.session?.crowdUrl || '';
          const rows =
            url && this.session && url === this.session.crowdUrl
              ? this.session.crowdQrRows
              : url && this.session && url === this.session.vjUrl
                ? this.session.vjQrRows
                : undefined;
          e.setQrOverlay({ on: cmd.on, url, label: cmd.label ?? 'Join visuals', rows });
          break;
        }
        case 'setControllerSettings':
          e.setControllerSettings(cmd.patch);
          break;
        case 'setControllerMode':
          e.setControllerMode(cmd.mode);
          break;
        case 'setControllerHelp':
          e.setControllerHelp(cmd.on);
          break;
        case 'applySettings':
          if (cmd.patch.styleSet !== undefined || cmd.patch.autoDirector !== undefined) {
            this.lastVjOverrideAt = Date.now();
          }
          e.applySettings(cmd.patch);
          break;
        case 'cutToScene':
          this.lastVjOverrideAt = Date.now();
          e.cutToScene(cmd.id);
          break;
        case 'setSceneEnabled':
          e.setSceneEnabled(cmd.id, cmd.enabled);
          break;
        case 'setSceneParam':
          e.setSceneParam(cmd.id, cmd.index, cmd.value);
          break;
        case 'resetSceneParams':
          e.resetSceneParams(cmd.id);
          break;
        case 'importShader': {
          const source = String(cmd.source ?? '');
          if (!source.trim()) {
            this.reply(cmd.reqId, false, 'Shader source is empty');
            return;
          }
          const scene: SceneSpec = {
            id: `custom-${Date.now().toString(36)}`,
            name: String(cmd.name || 'Custom scene').trim() || 'Custom scene',
            tags: Array.isArray(cmd.tags) && cmd.tags.length > 0 ? cmd.tags : ['GROOVE'],
            feedback: false,
            enabled: true,
            params: detectParams(source),
            source,
          };
          e.setCustomScenes([...e.store.get().customScenes, scene]);
          this.reply(cmd.reqId, true, `Added scene ${scene.name}`, scene.id);
          return;
        }
        case 'removeCustomScene':
          e.removeCustomScene(cmd.id);
          break;
        case 'fireTransition':
          this.lastVjOverrideAt = Date.now();
          e.fireTransition(cmd.fx);
          break;
        case 'showpieceStart':
          this.lastVjOverrideAt = Date.now();
          e.startShowpiece(cmd.id, cmd.autoAdvance ?? true, cmd.initialAct ?? 0);
          break;
        case 'showpieceStep':
          this.lastVjOverrideAt = Date.now();
          e.stepShowpiece(cmd.target, cmd.quantize ?? false, cmd.id ?? 'rex-extinction');
          break;
        case 'showpieceStop':
          this.lastVjOverrideAt = Date.now();
          e.stopShowpiece(cmd.smooth ?? false);
          break;
        case 'showpieceAuto':
          e.setShowpieceAutoAdvance(cmd.on);
          break;
        case 'setTransitionEnabled':
          e.setTransitionEnabled(cmd.id, cmd.on);
          break;
        case 'setTransitionsEnabled':
          e.setTransitionsEnabled(cmd.ids, cmd.on);
          break;
        case 'fireSting':
          e.fireSting(cmd.id, cmd.quantise ?? true);
          break;
        case 'selectSting':
          e.selectSting(cmd.id);
          break;
        case 'updateSting':
          e.updateSting(cmd.id, cmd.patch);
          break;
        case 'updateStings':
          e.updateStings(cmd.ids, cmd.patch);
          break;
        case 'addTextSting': {
          const res = e.addTextSting(cmd.text);
          this.reply(cmd.reqId, !res.error, res.error ?? 'Added text sting', res.id);
          return;
        }
        case 'importSting': {
          const res = e.importSting(cmd.name, cmd.svg);
          this.reply(cmd.reqId, !res.error, res.error ?? 'Imported SVG sting', res.id);
          return;
        }
        case 'deleteSting':
          e.deleteSting(cmd.id);
          break;
        case 'startMic':
          await e.startMic();
          break;
        case 'startDemo':
          e.startDemo();
          break;
        case 'stopSource':
          e.stopSource();
          break;
        case 'selectAudioInput':
          e.selectAudioInput(cmd.id);
          break;
        case 'refreshAudioInputs':
          await e.refreshAudioInputs();
          break;
        case 'openOutput':
          e.openOutput();
          break;
        case 'startSyncClick':
          await e.startSyncClick(cmd.withWled ?? true);
          break;
        case 'stopSyncClick':
          e.stopSyncClick();
          break;
        case 'setSyncClickWled':
          e.setSyncClickWled(cmd.withWled);
          break;
        case 'saveSyncPreset':
          e.saveSyncPreset(cmd.name);
          break;
        case 'applySyncPreset':
          e.applySyncPreset(cmd.id);
          break;
        case 'deleteSyncPreset':
          e.deleteSyncPreset(cmd.id);
          break;
        case 'scanWled':
          await e.scanWled();
          break;
        case 'connectWled':
          await e.connectWled(cmd.host);
          break;
        case 'disconnectWled':
          await e.disconnectWled();
          break;
        case 'setWledBrightness':
          e.setWledBrightness(cmd.value);
          break;
        case 'refreshWled':
          await e.refreshWled();
          break;
        case 'enableMidi':
          await e.enableMidi();
          break;
        case 'selectMidiInput':
          e.selectMidiInput(cmd.id);
          break;
        case 'selectMidiOutput':
          e.selectMidiOutput(cmd.id);
          break;
        case 'reloadHost':
          this.reply(cmd.reqId, true, 'Reloading host');
          window.setTimeout(() => window.location.reload(), 120);
          return;
        default:
          this.reply(reqId, false, 'Unknown command');
          return;
      }
      this.reply(reqId, true);
    } catch (err) {
      this.reply(reqId, false, err instanceof Error ? err.message : String(err));
    }
  }
}
