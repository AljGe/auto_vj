/**
 * ControlEngine: wires the analysis worker, the audio capture, the preview, the
 * output-window channel, the bridge socket and MIDI into one object the HUD reads.
 */

import { STYLE_IMPORTED } from '@autovj/core';
import type { CueMsg, DirectorCommand, EnvMsg, GridMsg, ModMsg, StatMsg, StrobeSubdivision } from '@autovj/core';
import { BUILT_IN_SCENES, Renderer, ShowState } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import type { WorkerToControl } from '../analysis/protocol';
import { listAudioInputs } from '../audio/inputs';
import { AudioCapture, UnsupportedBrowserError, isSuperseded } from '../audio/source';
import { StingLayer } from '../stings/layer';
import { sanitizeSvg } from '../stings/sanitize';
import type { SanitizeResult } from '../stings/sanitize';
import { nextBeatTime } from '../stings/timing';
import { DEFAULT_STING, STING_LIMITS, normalizeSting } from '../stings/types';
import type { StingDef } from '../stings/types';
import { ControllerGuardrails } from '../gamepad/guardrails';
import { GamepadPoller, summarizePads } from '../gamepad/poller';
import type { ControllerSettings, GameModeId, GamepadDiscreteAction } from '../gamepad/types';
import { ChannelBus, LocalBus } from './bus';
import type { ChannelMessage, OutputSettings, QrOverlayState } from './bus';
import { useDedicatedVisuals } from '../output/gpuProfile';
import type { GpuTier } from '../output/gpuProfile';
import { MidiPorts } from './midi';
import { PerfWatch } from './perfWatch';
import { fileGone, isStaleBuildError, reloadIfStale } from '../shared/staleBuild';
import { HostLink } from '../remote/hostLink';
import { LOCAL_NETWORK_BLOCKED, bridgeBlockReason, localNetworkDenied } from '../shared/bridgeAccess';
import { browserKind } from '../shared/browser';
import { previewBudget } from './previewBudget';
import { ScenePreviews } from './scenePreviews';
import { loadShowroomVideos } from './showroomVideos';
import { SoundcheckClick } from './soundcheck';
import {
  isRecord,
  loadPersisted,
  loadStings,
  paramKey,
  parsePersisted,
  savePersisted,
  storedStings,
  withSavedParams,
} from './settings';
import type { Persisted, SceneParamValues } from './settings';
import { EngineStore, MODEL_FILES, modelOnGpu } from './store';
import type { AppSettings, AppState, TapSyncState, WledRigState, WledTargetState } from './store';
import { removeSyncPreset, upsertSyncPreset } from './syncCalibration';
import { acceptTap, flashEvery, solveTapSync, summarizePhase, tapAsynchrony } from './tapSync';
import type { TapPhase, TapSample } from './tapSync';

/** The output window counts as gone when it has been silent this long (it reports every second). */
const OUTPUT_SILENCE_MS = 4000;
/** An output window that has not reported this long after opening failed to load. */
const OUTPUT_LOAD_MS = 8000;
const PERSIST_DELAY_MS = 300;
/** Forecast confidence from which the HUD counts down to the drop. */
const DROP_HUD_CONF = 0.5;
/** Trailing delay for slider settings pushed to the worker and the output window. */
const SETTINGS_PUSH_MS = 50;
/** Coalescing window for one scene slider's value on the channel. */
const SCENE_PARAM_MS = 33;
/** Delay before the thumbnails are re-keyed after a slider move. */
const PREVIEW_SYNC_MS = 250;
/** Tap sync: how often the live-music offbeat flash pump runs, and how far ahead it posts flashes. */
const TAP_PUMP_MS = 25;
const TAP_FLASH_LEAD_S = 0.2;
/** Strength of the live-music tap flash (a full-frame flash; the border flash would bring the director's on-beat one). */
const TAP_FLASH_AMP = 0.6;
/** Most recent taps kept for the HUD's dot strip. */
const TAP_RECENT = 24;

export type StingPatch = Partial<Omit<StingDef, 'id' | 'svg' | 'builtin'>>;

const OUTPUT_SETTINGS = (settings: AppSettings): OutputSettings => ({
  renderScale: settings.renderScale,
  renderAuto: settings.renderAuto,
  fpsCap: settings.fpsCap,
  calibrationFlash: settings.calibrationFlash,
  visualOffsetMs: settings.visualOffsetMs,
  dedicatedGpu: settings.gpuMode === 'dedicated',
  flashSafety: settings.flashSafety,
});

const NEUTRAL_PALETTE: [number, number, number][] = [
  [0.5, 0.5, 0.5],
  [0.5, 0.5, 0.5],
  [0.5, 0.5, 0.5],
  [0.5, 0.5, 0.5],
];

export class ControlEngine {
  readonly store = new EngineStore();
  readonly capture = new AudioCapture();
  private readonly channel = new ChannelBus();
  private readonly local = new LocalBus();
  /** Shader source last sent per scene id: a full list goes out only when one changes. */
  private readonly sentSceneSources = new Map<string, string>();
  private readonly preview = new ShowState(() => performance.now() / 1000);
  private readonly midi = new MidiPorts();
  private readonly perf = new PerfWatch();
  private readonly soundcheck = new SoundcheckClick();
  private syncClickWithWled = true;
  private syncClickSavedFlash: boolean | null = null;
  private tapSamples: TapSample[] = [];
  private tapPrevSec: number | null = null;
  /** Offsets in force while each phase was measured. */
  private tapMeasuredAt: Partial<Record<TapPhase, { visual: number; wled: number }>> = {};
  private tapPumpTimer: number | null = null;
  private tapLiveSavedFlash: boolean | null = null;
  private tapNextFlash = 0;
  private worker: Worker | null = null;
  private envWorker: Worker | null = null;
  private previewRenderer: Renderer | null = null;
  private previewCanvas: HTMLCanvasElement | null = null;
  private previewTimer: number | null = null;
  private bridge: WebSocket | null = null;
  private bridgeUrl = '';
  private hostLink: HostLink | null = null;
  private bridgeReconnectTimer: number | null = null;
  private bridgeAutoReconnect = false;
  /** Bumped by every Connect and Disconnect, so a permission read that comes back late cannot open a socket. */
  private bridgeSession = 0;
  /** Ephemeral crowd doodles & shoutouts merged onto the output sting layer without persisting to localStorage. */
  private crowdDoodleStings: StingDef[] = [];
  private crowdTextStings: StingDef[] = [];
  private crowdStingWeights: Record<string, number> = {};
  private lastGrid: GridMsg | null = null;
  private lastMod: ModMsg | null = null;
  private lastEnv: EnvMsg | null = null;
  private lastBridgeEnv = 0;
  private pending: Partial<AppState> = {};
  private pendingTimer: number | null = null;
  private started = false;
  private outputSeenAt = 0;
  /** When the output window was opened; a page that never reports is a failed load. */
  private outputOpenedAt = 0;
  private outputFailed: string[] = [];
  private previewFailed: string[] = [];
  private previewLayer: StingLayer | null = null;
  private scenePreviews: ScenePreviews | null = null;
  private previewTicks = 0;
  private sceneParams: SceneParamValues = {};
  private persistTimer: number | null = null;
  private settingsPushTimer: number | null = null;
  private previewSyncTimer: number | null = null;
  private wledBrightnessTimer: number | null = null;
  private wledBrightnessValue = 1;
  private wledPollTimer: number | null = null;
  /** Latest value per `${id}:${index}` waiting for the channel. */
  private readonly sceneParamTimers = new Map<string, number>();
  private readonly sceneParamPending = new Map<string, { id: string; index: number; value: number }>();
  /** Bumped by every source change, so a slow start cannot overwrite a newer choice. */
  private sourceEpoch = 0;
  private readonly padPoller = new GamepadPoller();
  private readonly guardrails = new ControllerGuardrails();
  private detachPadKeys: (() => void) | null = null;
  private padTimer: number | null = null;
  private padSeq = 0;
  private controllerStrobeActive = false;
  private lastControlPadPush = 0;

  /** The sanitiser the importer uses (also handy from the console and in tests). */
  readonly sanitizeSvg: (input: string) => SanitizeResult = sanitizeSvg;

  constructor() {
    const persisted = loadPersisted();
    this.bridgeUrl = persisted.bridgeUrl;
    this.sceneParams = persisted.sceneParams;
    const stings = loadStings(persisted.stings);
    this.store.set({
      settings: persisted.settings,
      customScenes: persisted.customScenes,
      sceneEnabled: persisted.sceneEnabled,
      sceneRestored: persisted.sceneRestored ?? [],
      stings,
      selectedSting: stings[0]?.id ?? null,
      syncPresets: persisted.syncPresets ?? [],
      monitorAudio: persisted.monitorAudio,
      audioInputId: persisted.audioInputId ?? null,
      bridge: { url: persisted.bridgeUrl, connected: false },
      midi: {
        enabled: false,
        inputs: [],
        outputs: [],
        inputId: persisted.midiInDeviceId,
        outputId: persisted.midiOutDeviceId,
      },
    });
    this.refreshScenes();
    this.preview.onSettings(OUTPUT_SETTINGS(this.store.get().settings));
    this.preview.onSting((event) => this.previewLayer?.onEvent(event));
    this.local.onMessage((msg) => this.applyToPreview(msg));
    this.channel.onMessage((msg) => this.onChannelMessage(msg));
    this.capture.onEnded = () => this.sourceEnded();
    void this.refreshAudioInputs();
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.refreshAudioInputs());
    window.addEventListener('pagehide', () => {
      this.flushPersist();
      this.channel.post({ t: 'shutdown' });
    });
    this.midi.onDevices = (inputs, outputs) => {
      const midi = this.store.get().midi;
      this.store.set({ midi: { ...midi, inputs, outputs } });
    };
    this.detachPadKeys = this.padPoller.attachKeyboard(window);
    this.padTimer = window.setInterval(() => this.pollControlGamepad(), 16);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    let port: MessagePort;
    let captureOk = false;
    try {
      port = (await this.capture.create()).port;
      captureOk = true;
    } catch (err) {
      // Without audio capture the demo source still works: give the worker a
      // port that never delivers.
      const reason = err instanceof UnsupportedBrowserError ? err.message : String(err);
      this.store.set({ error: `Audio capture is unavailable (${reason}). The demo source still works.` });
      port = new MessageChannel().port1;
    }
    try {
      this.worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      this.store.set({ error: `could not start the analysis worker: ${String(err)}` });
      return;
    }
    let envPort: MessagePort | undefined;
    if (captureOk) {
      try {
        const ch = new MessageChannel();
        this.envWorker = new Worker(new URL('../analysis/envWorker.ts', import.meta.url), { type: 'module' });
        this.envWorker.postMessage({ type: 'init', port: ch.port2, timeOrigin: performance.timeOrigin }, [ch.port2]);
        envPort = ch.port1;
      } catch {
        this.envWorker = null;
      }
    }
    this.worker.onmessage = (event: MessageEvent<WorkerToControl>) => this.onWorkerMessage(event.data);
    this.worker.onerror = (event) => void this.workerFailed(event.message);
    // Model and backend are chosen once per page load.
    const settings = this.store.get().settings;
    this.store.set({
      analysis: { requestedModel: MODEL_FILES[settings.beatModel], requestedGpu: modelOnGpu(settings) },
    });
    const base = import.meta.env.BASE_URL;
    const transfer: Transferable[] = envPort ? [port, envPort] : [port];
    this.worker.postMessage(
      {
        type: 'init',
        port,
        ...(envPort ? { envPort } : {}),
        modelUrl: `${base}models/${MODEL_FILES[settings.beatModel]}.onnx`,
        manifestUrl: `${base}models/${MODEL_FILES[settings.beatModel]}.json`,
        fallbackModelUrl: `${base}models/${MODEL_FILES.zero}.onnx`,
        fallbackManifestUrl: `${base}models/${MODEL_FILES.zero}.json`,
        webgpu: modelOnGpu(settings),
        melUrl: `${base}models/mel_fbanks.f32`,
        // Worker times then are control-wall times (its own clock starts later).
        timeOrigin: performance.timeOrigin,
      },
      transfer,
    );
    // An output window that outlived a reload of this page picks up from here.
    this.channel.post(this.snapshot());
    this.pushSettings();
    this.sendCatalog();
    this.startPreviewLoop();
  }

  /** `overlay` is the element stacked on the preview canvas that shows the stings. */
  attachPreview(canvas: HTMLCanvasElement, overlay?: HTMLElement | null): void {
    this.previewRenderer?.dispose(true);
    this.previewRenderer = null;
    this.previewCanvas = canvas;
    this.syncPreviews();
    if (overlay) {
      this.previewLayer?.destroy();
      this.previewLayer = new StingLayer(overlay);
      this.previewLayer.setStings(this.allOutputStings());
      this.previewLayer.setWeights(this.crowdStingWeights);
    }
  }

  /**
   * Create or release the live preview renderer to match the Previews setting. It
   * compiles only the scenes that go on air: the output compiles the catalog.
   */
  private syncPreviews(): void {
    const on = this.store.get().settings.previews;
    this.scenePreviews?.setEnabled(on);
    if (!on) {
      // Released, not lost: the canvas keeps its context for when previews come back.
      this.previewRenderer?.dispose(false);
      this.previewRenderer = null;
      return;
    }
    if (this.previewRenderer || !this.previewCanvas) return;
    this.previewRenderer = new Renderer(this.previewCanvas, { maxImageBytes: 64 * 1024 * 1024, maxImageDim: 1024, eager: false });
    this.previewRenderer.resize(480, 270, window.devicePixelRatio || 1);
    this.previewRenderer.prepare(this.store.get().scenes);
    void loadShowroomVideos(this.previewRenderer);
  }

  /** Scene thumbnails; created on first use, shares the preview loop. */
  get previews(): ScenePreviews {
    if (!this.scenePreviews) {
      this.scenePreviews = new ScenePreviews();
      this.scenePreviews.setEnabled(this.store.get().settings.previews);
      this.scenePreviews.setScenes(this.store.get().scenes);
    }
    return this.scenePreviews;
  }

  /** Put one scene on air now, as a hard cut; the director carries on from it. */
  cutToScene(id: string): void {
    this.worker?.postMessage({ type: 'cutTo', sceneId: id });
  }

  /** Cut to the next scene now through one transition, over the HUD's manual length. */
  fireTransition(fx: string): void {
    this.worker?.postMessage({ type: 'transition', fx, beats: this.store.get().settings.manualFxBeats });
  }

  /** Launch a manually-triggered multi-act showpiece (default: Act I). */
  startShowpiece(id: string, autoAdvance = true, initialAct = 0): void {
    this.worker?.postMessage({ type: 'showpieceStart', id, autoAdvance, initialAct });
  }

  /** Step a running showpiece (or launch directly at a numbered act). */
  stepShowpiece(target: number | 'next' | 'prev', quantize = false, id = 'rex-extinction'): void {
    this.worker?.postMessage({ type: 'showpieceStep', target, quantize, id });
  }

  /** Exit the active showpiece and restore the prior style mode. */
  stopShowpiece(smooth = false): void {
    this.worker?.postMessage({ type: 'showpieceStop', smooth });
  }

  /** Toggle musical auto-advance for the running showpiece. */
  setShowpieceAutoAdvance(on: boolean): void {
    this.worker?.postMessage({ type: 'showpieceAuto', on });
  }

  /** Let the director pick a transition, or keep it from picking it. */
  setTransitionEnabled(id: string, on: boolean): void {
    const off = (this.store.get().settings.transitionsOff ?? []).filter((t) => t !== id);
    this.applySettings({ transitionsOff: on ? off : [...off, id] });
  }

  setTransitionsEnabled(ids: readonly string[], on: boolean): void {
    const off = (this.store.get().settings.transitionsOff ?? []).filter((t) => !ids.includes(t));
    this.applySettings({ transitionsOff: on ? off : [...off, ...ids] });
  }

  get previewOk(): boolean {
    return this.previewRenderer?.ok ?? false;
  }

  startMic(): Promise<void> {
    const { audioInputId, audioInputs } = this.store.get();
    const label = audioInputs.find((d) => d.id === audioInputId)?.label ?? '';
    return this.startCapture('mic', null, async () => {
      await this.capture.useMic(audioInputId, label);
      // Labels appear once the page may use the microphone.
      void this.refreshAudioInputs();
    });
  }

  /** Re-read the audio inputs (on start, after permission, when a device is plugged in or out). */
  async refreshAudioInputs(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const inputs = listAudioInputs(await navigator.mediaDevices.enumerateDevices());
      const current = this.store.get().audioInputs;
      const same = inputs.length === current.length && inputs.every((d, i) => d.id === current[i].id && d.label === current[i].label);
      if (!same) this.store.set({ audioInputs: inputs });
    } catch {
      /* the list stays as it was */
    }
  }

  /** Choose the Microphone source's input; a running microphone moves to it. */
  selectAudioInput(id: string | null): void {
    if (id === this.store.get().audioInputId) return;
    this.store.set({ audioInputId: id });
    this.persist();
    if (this.store.get().source === 'mic') void this.startMic();
  }

  startSystemAudio(): Promise<void> {
    return this.startCapture('system', null, () => this.capture.useSystemAudio());
  }

  startFile(file: File): Promise<void> {
    return this.startCapture('file', file.name, () => this.capture.useFile(file, this.store.get().monitorAudio));
  }

  startDemo(): void {
    if (!this.store.get().ready) return;
    this.stopSyncClick();
    this.sourceEpoch++;
    // Release the microphone / stop the file; the worker also ignores live
    // audio while the demo runs.
    this.capture.stop();
    if (this.store.get().inputLatency !== null) this.store.set({ inputLatency: null });
    this.envWorker?.postMessage({ type: 'demo', on: true });
    this.worker?.postMessage({ type: 'demo', on: true });
    this.store.set({ source: 'demo', sourceBusy: false, fileName: null, error: null });
  }

  stopSource(): void {
    this.sourceEpoch++;
    this.leaveSource();
    this.store.set({ source: 'none', sourceBusy: false, fileName: null, predictedDropAt: null });
  }

  /**
   * Stop the running source and leave the worker clean: the demo off, the
   * capture released, the pipeline reset (through its audio queue, so quanta
   * still in flight are dropped).
   */
  private leaveSource(): void {
    if (this.store.get().tapSync?.source === 'live') this.endTapSync();
    if (this.store.get().source === 'demo') {
      this.envWorker?.postMessage({ type: 'demo', on: false });
      this.worker?.postMessage({ type: 'demo', on: false });
    }
    this.capture.stop();
    this.envWorker?.postMessage({ type: 'reset' });
    this.worker?.postMessage({ type: 'reset' });
    if (this.store.get().predictedDropAt !== null) this.store.set({ predictedDropAt: null });
    if (this.store.get().inputLatency !== null) this.store.set({ inputLatency: null });
  }

  private async startCapture(kind: 'mic' | 'system' | 'file', fileName: string | null, begin: () => Promise<void>): Promise<void> {
    if (!this.store.get().ready) return;
    this.stopSyncClick();
    const epoch = ++this.sourceEpoch;
    this.leaveSource();
    this.store.set({ source: 'none', sourceBusy: true, fileName: null, error: null });
    try {
      await begin();
    } catch (err) {
      if (epoch !== this.sourceEpoch || isSuperseded(err)) return;
      this.capture.stop();
      this.store.set({ sourceBusy: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (epoch !== this.sourceEpoch) return;
    // Anything the worklet posted while the source was being set up is stale.
    this.envWorker?.postMessage({ type: 'reset' });
    this.worker?.postMessage({ type: 'reset' });
    this.store.set({ source: kind, sourceBusy: false, fileName, error: null });
  }

  /** The capture ended by itself: file played out, share stopped, device gone. */
  private sourceEnded(): void {
    const source = this.store.get().source;
    if (source === 'none' || source === 'demo') return;
    this.sourceEpoch++;
    this.envWorker?.postMessage({ type: 'reset' });
    this.worker?.postMessage({ type: 'reset' });
    this.store.set({ source: 'none', sourceBusy: false, fileName: null });
  }

  setMonitor(on: boolean): void {
    this.capture.setMonitor(on);
    this.store.set({ monitorAudio: on });
    this.persist();
  }

  applySettings(patch: Partial<AppSettings>): void {
    const before = this.store.get().settings;
    const settings = { ...before, ...patch };
    this.store.set({ settings });
    if (settings.visualOffsetMs !== before.visualOffsetMs || settings.wledOffsetMs !== before.wledOffsetMs) {
      this.tapOffsetsMoved();
    }
    // A slider drag only moves continuous values: push those at most every
    // SETTINGS_PUSH_MS. Anything else (a toggle, a choice) goes out at once.
    const keys = Object.keys(patch);
    const continuous = keys.length > 0 && keys.every((k) => k === 'intensity' || k === 'visualOffsetMs');
    if (continuous) {
      if (this.settingsPushTimer === null) {
        this.settingsPushTimer = window.setTimeout(() => {
          this.settingsPushTimer = null;
          this.pushSettings();
        }, SETTINGS_PUSH_MS);
      }
    } else {
      if (this.settingsPushTimer !== null) {
        window.clearTimeout(this.settingsPushTimer);
        this.settingsPushTimer = null;
      }
      this.pushSettings();
    }
    this.persist();
  }

  setCustomScenes(customScenes: SceneSpec[]): void {
    this.store.set({ customScenes });
    this.refreshScenes();
    this.persist();
  }

  /** Move slider `index` (position in the scene's `params`). The value is kept and persisted. */
  setSceneParam(id: string, index: number, value: number): void {
    let key: string | null = null;
    const scenes = this.store.get().scenes.map((scene) => {
      if (scene.id !== id || !scene.params[index]) return scene;
      key = paramKey(scene.params[index], index);
      return { ...scene, params: scene.params.map((p, i) => (i === index ? { ...p, default: value } : p)) };
    });
    if (key === null) return;
    this.sceneParams = { ...this.sceneParams, [id]: { ...this.sceneParams[id], [key]: value } };
    this.store.set({ scenes });
    // The preview follows the slider at once; the output window gets one
    // number per SCENE_PARAM_MS, not one per pointer event.
    this.preview.setSceneParam(id, index, value);
    const paramId = `${id}:${index}`;
    this.sceneParamPending.set(paramId, { id, index, value });
    if (!this.sceneParamTimers.has(paramId)) {
      this.sceneParamTimers.set(
        paramId,
        window.setTimeout(() => {
          this.sceneParamTimers.delete(paramId);
          const msg = this.sceneParamPending.get(paramId);
          this.sceneParamPending.delete(paramId);
          if (msg) this.channel.post({ t: 'sceneParam', ...msg });
        }, SCENE_PARAM_MS),
      );
    }
    // Re-keying the thumbnails re-renders every still: wait for the drag to settle.
    if (this.previewSyncTimer !== null) window.clearTimeout(this.previewSyncTimer);
    this.previewSyncTimer = window.setTimeout(() => {
      this.previewSyncTimer = null;
      this.scenePreviews?.setScenes(this.store.get().scenes);
    }, PREVIEW_SYNC_MS);
    this.persist();
  }

  /** Back to the scene's own slider defaults. */
  resetSceneParams(id: string): void {
    const { [id]: _dropped, ...rest } = this.sceneParams;
    this.sceneParams = rest;
    this.refreshScenes();
    this.persist();
  }

  setSceneEnabled(id: string, enabled: boolean): void {
    const sceneEnabled = { ...this.store.get().sceneEnabled, [id]: enabled };
    this.store.set({ sceneEnabled });
    this.refreshScenes();
    this.persist();
  }

  /** Bring an archived built-in back (false: archive it again). */
  setSceneRestored(id: string, restored: boolean): void {
    const rest = this.store.get().sceneRestored.filter((s) => s !== id);
    this.store.set({ sceneRestored: restored ? [...rest, id] : rest });
    this.refreshScenes();
    this.persist();
  }

  removeCustomScene(id: string): void {
    const state = this.store.get();
    const { [id]: _params, ...sceneParams } = this.sceneParams;
    const { [id]: _enabled, ...sceneEnabled } = state.sceneEnabled;
    this.sceneParams = sceneParams;
    this.store.set({ customScenes: state.customScenes.filter((s) => s.id !== id), sceneEnabled });
    this.refreshScenes();
    this.persist();
  }

  command(cmd: DirectorCommand): void {
    if (cmd === 'blackoutOn' || cmd === 'blackoutOff') this.store.set({ blackout: cmd === 'blackoutOn' });
    this.worker?.postMessage({ type: 'command', cmd });
  }

  /** Fire a manual flash cue on output, preview and bridge. */
  triggerFlash(amp = 1): void {
    const clamped = Math.min(1, Math.max(0.1, Number.isFinite(amp) ? amp : 1));
    const now = performance.now() / 1000;
    const at = now + this.store.get().settings.visualOffsetMs / 1000;
    const msg: ChannelMessage = { t: 'cue', type: 'cue', at, cue: { kind: 'flash', amp: clamped } };
    this.channel.post(msg);
    this.local.post(msg);
    this.sendBridge({ t: 'cue', leadMs: Math.round((at - now) * 1000), name: 'flash', detail: clamped.toFixed(2) });
  }

  /** Toggle a manual tempo-locked strobe override; always respects the flash-safety cap. */
  setManualStrobe(on: boolean, subdivision: StrobeSubdivision = 1): void {
    const settings = this.store.get().settings;
    const maxHz = on ? (settings.flashSafety ? 3 : 8) : 0;
    const now = performance.now() / 1000;
    const at = now + settings.visualOffsetMs / 1000;
    // A remote or a stale caller can send anything; only the union's rates are real.
    const sub: StrobeSubdivision =
      subdivision === 16 ||
      subdivision === 8 ||
      subdivision === 4 ||
      subdivision === 2 ||
      subdivision === 1 ||
      subdivision === 0.5 ||
      subdivision === 0.25
        ? subdivision
        : 1;
    const cue = { kind: 'strobe' as const, on, subdivision: sub, maxHz };
    const msg: ChannelMessage = { t: 'cue', type: 'cue', at, cue };
    this.store.set({ manualStrobe: on });
    this.channel.post(msg);
    this.local.post(msg);
    this.sendBridge({
      t: 'cue',
      leadMs: Math.round((at - now) * 1000),
      name: 'strobe',
      detail: `${on ? 'on' : 'off'}:${sub}:${maxHz.toFixed(2)}`,
    });
  }

  /** Show or hide the corner QR code overlay on the output window. */
  setQrOverlay(qr: QrOverlayState): void {
    this.store.set({ qrOverlay: qr });
    this.channel.post({ t: 'qrOverlay', qr });
  }

  // --- guest controller -----------------------------------------------------

  setControllerSettings(patch: Partial<ControllerSettings>): void {
    const prev = this.store.get().settings;
    const next: ControllerSettings = { ...prev.controller, ...patch };
    next.deadzone = Math.min(0.3, Math.max(0.05, next.deadzone));
    next.fxStrength = Math.min(1, Math.max(0, next.fxStrength));
    this.store.set({ settings: { ...prev, controller: next } });
    if (!next.enabled && this.controllerStrobeActive) {
      this.controllerStrobeActive = false;
      this.setManualStrobe(false);
    }
    if (!next.allowGames && this.store.get().controller.mode !== 'vj') {
      this.store.set({ controller: { ...this.store.get().controller, mode: 'vj', switcherOpen: false } });
    }
    this.channel.post({ t: 'controllerSettings', settings: next });
    this.persist();
  }

  setControllerMode(mode: GameModeId): void {
    const settings = this.store.get().settings.controller;
    if (mode !== 'vj' && !settings.allowGames) return;
    if (this.controllerStrobeActive) {
      this.controllerStrobeActive = false;
      this.setManualStrobe(false);
    }
    this.store.set({ controller: { ...this.store.get().controller, mode, switcherOpen: false } });
    this.channel.post({ t: 'controllerMode', mode });
  }

  setControllerHelp(on: boolean): void {
    this.store.set({ controller: { ...this.store.get().controller, helpOpen: on } });
    this.channel.post({ t: 'controllerHelp', on });
  }

  setControllerKeyboardTest(on: boolean): void {
    this.padPoller.setKeyboardTest(on);
    const cur = this.store.get().controller;
    this.store.set({ controller: { ...cur, keyboardTest: on } });
    if (!on) {
      this.padSeq++;
      this.channel.post({ t: 'gamepadInput', seq: this.padSeq, pads: [], keyboardTest: false });
    }
  }

  private pollControlGamepad(): void {
    const state = this.store.get();
    const kb = this.padPoller.isKeyboardTest;
    const focused = typeof document !== 'undefined' && document.hasFocus();
    const outputUp = state.output.connected;
    const now = performance.now();
    // Skip high-frequency polling when output is running and this window is unfocused (unless keyboard test is on).
    if (outputUp && !focused && !kb) {
      if (now - this.lastControlPadPush < 500) return;
      this.lastControlPadPush = now;
      return;
    }
    const pads = this.padPoller.poll(state.settings.controller.deadzone);
    if (outputUp && (pads.length > 0 || kb)) {
      this.padSeq++;
      this.channel.post({ t: 'gamepadInput', seq: this.padSeq, pads, keyboardTest: kb });
    }
    if (!outputUp && now - this.lastControlPadPush >= 120) {
      this.lastControlPadPush = now;
      const summary = summarizePads(pads);
      const cur = state.controller;
      if (summary.length > 0 || cur.pads.length > 0) {
        this.store.set({ controller: { ...cur, pads: summary, keyboardTest: kb } });
      }
    }
  }

  private handleGamepadAction(action: GamepadDiscreteAction): void {
    if (action.kind === 'cut' && this.lastMod?.state === 'DROP') return;
    const state = this.store.get();
    const settings = state.settings;
    const nowSec = performance.now() / 1000;
    if (!this.guardrails.allow(action, settings.controller, settings.flashSafety, nowSec)) return;

    switch (action.kind) {
      case 'flash':
        this.triggerFlash(action.amp ?? 0.85);
        break;
      case 'sting': {
        const picked = this.guardrails.pickSting(state.stings, this.lastMod?.style, Math.random, this.lastMod?.world);
        if (picked) this.fireSting(picked, true);
        break;
      }
      case 'cut': {
        const fx = this.guardrails.pickTransition(
          settings.transitionsOff ?? [],
          Math.random,
          this.lastMod?.style,
          this.lastMod?.world,
        );
        this.fireTransition(fx);
        break;
      }
      case 'style':
        this.command('nextStyle');
        break;
      case 'strobe':
        this.controllerStrobeActive = action.on;
        this.setManualStrobe(action.on, 2);
        break;
      case 'intensity': {
        const nextIntensity = Math.round(Math.min(1, Math.max(0.4, settings.intensity + action.delta)) * 100) / 100;
        if (nextIntensity !== settings.intensity) this.applySettings({ intensity: nextIntensity });
        break;
      }
      case 'hype': {
        this.triggerFlash(0.95);
        const picked = this.guardrails.pickSting(state.stings, this.lastMod?.style, Math.random, this.lastMod?.world);
        if (picked) this.fireSting(picked, true);
        break;
      }
      case 'mode': {
        const cur = this.store.get().controller;
        if (cur.mode !== action.mode) {
          this.store.set({ controller: { ...cur, mode: action.mode } });
        }
        break;
      }
      case 'help': {
        const cur = this.store.get().controller;
        if (cur.helpOpen !== action.on) {
          this.store.set({ controller: { ...cur, helpOpen: action.on } });
        }
        break;
      }
    }
  }

  // --- stings ---------------------------------------------------------------

  selectSting(id: string | null): void {
    this.store.set({ selectedSting: id });
  }

  /** One patch to several stings, persisted once (pack on/off). */
  updateStings(ids: readonly string[], patch: StingPatch): void {
    const stings = this.store.get().stings;
    const next = stings.map((s) => {
      if (!ids.includes(s.id)) return s;
      return normalizeSting({ ...s, ...patch, id: s.id, svg: s.svg, builtin: s.builtin }, s) ?? s;
    });
    this.store.set({ stings: next });
    for (const id of ids) {
      if (!stings.some((s) => s.id === id)) continue;
      this.channel.post({ t: 'stingPatch', id, patch });
      this.previewLayer?.patch(id, patch);
    }
    this.persist();
  }

  updateSting(id: string, patch: StingPatch): void {
    const stings = this.store.get().stings;
    const current = stings.find((s) => s.id === id);
    if (!current) return;
    const next = normalizeSting({ ...current, ...patch, id, svg: current.svg, builtin: current.builtin }, current);
    if (!next) return;
    this.store.set({ stings: stings.map((s) => (s.id === id ? next : s)) });
    this.channel.post({ t: 'stingPatch', id, patch });
    this.previewLayer?.patch(id, patch);
    this.persist();
  }

  /**
   * Add a sting from SVG text. The text is sanitised first; returns an error
   * message when it is refused, else null (plus what the sanitiser removed).
   */
  importSting(name: string, svgText: string): { error: string | null; removed: string[]; id: string | null } {
    const stings = this.store.get().stings;
    if (stings.length >= STING_LIMITS.count) {
      return { error: `the list is full (${STING_LIMITS.count} stings); delete one first`, removed: [], id: null };
    }
    const clean = sanitizeSvg(svgText);
    if (!clean.ok) return { error: clean.error, removed: [], id: null };
    const stored = stings.reduce((sum, s) => sum + (s.builtin ? 0 : s.svg.length), 0);
    if (stored + clean.svg.length > STING_LIMITS.totalBytes) {
      return { error: 'imported stings would exceed the storage budget; delete one first', removed: clean.removed, id: null };
    }
    const id = `sting-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const def = normalizeSting({ ...DEFAULT_STING, id, name, svg: clean.svg });
    if (!def) return { error: 'could not create the sting', removed: [], id: null };
    this.setStings([...stings, def]);
    this.store.set({ selectedSting: id });
    return { error: null, removed: clean.removed, id };
  }

  /** Add a text sting: the phrase is shown as live text (never parsed as markup), moved word by word. */
  addTextSting(text: string): { error: string | null; id: string | null } {
    const stings = this.store.get().stings;
    if (stings.length >= STING_LIMITS.count) return { error: `the list is full (${STING_LIMITS.count} stings); delete one first`, id: null };
    const id = `sting-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const def = normalizeSting({ ...DEFAULT_STING, id, name: text.replace(/\s+/g, ' ').slice(0, 48), svg: '', text, preset: 'slam', durBeats: 8 });
    if (!def || !def.text) return { error: 'type a phrase first', id: null };
    this.setStings([...stings, def]);
    this.store.set({ selectedSting: id });
    return { error: null, id };
  }

  deleteSting(id: string): void {
    const state = this.store.get();
    const target = state.stings.find((s) => s.id === id);
    if (!target || target.builtin) return;
    this.setStings(state.stings.filter((s) => s.id !== id));
    if (state.selectedSting === id) this.store.set({ selectedSting: this.store.get().stings[0]?.id ?? null });
  }

  private allOutputStings(): StingDef[] {
    return [...this.store.get().stings, ...this.crowdDoodleStings, ...this.crowdTextStings];
  }

  private pushOutputStings(): void {
    const all = this.allOutputStings();
    this.channel.post({ t: 'stings', stings: all });
    this.previewLayer?.setStings(all);
  }

  /** Update active crowd doodles in StingLayer rotation and bounded sting probability weights. */
  setCrowdSync(
    doodles: ReadonlyArray<{ id: string; svg: string; preset: string }>,
    weights: Record<string, number>,
  ): void {
    const nextDoodles: StingDef[] = [];
    for (const d of doodles) {
      const clean = sanitizeSvg(d.svg);
      if (!clean.ok) continue;
      const def = normalizeSting({
        ...DEFAULT_STING,
        id: `crowd-${d.id}`,
        name: `Doodle ${d.id.slice(-4)}`,
        svg: clean.svg,
        preset: d.preset === 'drift' ? 'drift' : 'draw-on',
        triggers: ['phrase', 'groove', 'peak'],
        durBeats: 8,
        scale: 0.45,
        colour: 'original',
        blend: 'plus-lighter',
        glow: 0.35,
        probability: 0.55,
        world: 'any',
      });
      if (def) nextDoodles.push(def);
    }
    this.crowdDoodleStings = nextDoodles;
    this.crowdStingWeights = weights;
    this.pushOutputStings();
    this.channel.post({ t: 'stingWeights', weights });
    this.previewLayer?.setWeights(weights);
  }

  /** Fire an approved crowd kinetic text shoutout quantized to the next beat. */
  fireCrowdText(id: string, text: string, preset: string): void {
    const stingId = `crowd-${id}`;
    const isWhisper = preset === 'whisper' || preset === 'breathe';
    const def = normalizeSting({
      ...DEFAULT_STING,
      id: stingId,
      name: text.slice(0, 32),
      svg: '',
      text,
      preset: isWhisper ? 'whisper' : 'slam',
      look: isWhisper ? 'whisper' : 'chrome',
      font: isWhisper ? 'serif' : 'impact',
      triggers: ['manual'],
      durBeats: 8,
      scale: isWhisper ? 0.5 : 0.65,
      glow: 0,
      world: 'any',
    });
    if (!def || !def.text) return;
    this.crowdTextStings = [...this.crowdTextStings.filter((s) => s.id !== stingId), def].slice(-6);
    this.pushOutputStings();
    this.fireAnySting(stingId, true);
  }

  /** Fire an approved crowd neon doodle quantized to the next beat. */
  fireCrowdDoodle(id: string, svg: string, preset: string): void {
    const stingId = `crowd-${id}`;
    if (!this.crowdDoodleStings.some((s) => s.id === stingId)) {
      const clean = sanitizeSvg(svg);
      if (!clean.ok) return;
      const def = normalizeSting({
        ...DEFAULT_STING,
        id: stingId,
        name: `Doodle ${id.slice(-4)}`,
        svg: clean.svg,
        preset: preset === 'drift' ? 'drift' : 'draw-on',
        triggers: ['phrase', 'groove', 'peak'],
        durBeats: 8,
        scale: 0.45,
        colour: 'original',
        blend: 'plus-lighter',
        glow: 0.35,
        probability: 0.55,
        world: 'any',
      });
      if (!def) return;
      this.crowdDoodleStings = [...this.crowdDoodleStings, def];
      this.pushOutputStings();
    }
    this.fireAnySting(stingId, true);
  }

  private fireAnySting(id: string, quantise: boolean): void {
    const now = performance.now() / 1000;
    const offsetMs = this.store.get().settings.visualOffsetMs;
    const next = nextBeatTime(now, this.lastGrid, offsetMs);
    const at = quantise ? next.at : now;
    const msg: ChannelMessage = { t: 'stingFire', id, at, period: next.period, meter: next.meter };
    this.channel.post(msg);
    this.local.post(msg);
    this.sendBridge({ t: 'cue', leadMs: Math.round((at - now) * 1000), name: 'sting', detail: 'manual' });
  }

  /**
   * Play a sting by hand in the preview and the output window. Quantised, it
   * starts on the next beat of the grid (computed here: the last grid message
   * is all it takes); otherwise, or without a grid, now.
   */
  fireSting(id: string | null = this.store.get().selectedSting, quantise = true): void {
    if (!id || !this.allOutputStings().some((s) => s.id === id)) return;
    this.fireAnySting(id, quantise);
  }

  private setStings(stings: StingDef[]): void {
    this.store.set({ stings });
    this.pushOutputStings();
    this.persist();
  }

  // --- output window --------------------------------------------------------

  /**
   * The output opens without an opener: Chromium then gives it its own
   * renderer process, so this page's HUD, previews and thumbnail compiles no
   * longer share a main thread with the output's frame loop. Without a window
   * handle a blocked pop-up is only noticed when no output reports in time.
   */
  openOutput(): void {
    if (this.store.get().output.connected) {
      this.channel.post({ t: 'raise' });
      return;
    }
    try {
      window.open('output.html', 'autovj-output', 'noopener,width=1280,height=720');
    } catch {
      /* reported below when no output connects */
    }
    this.outputOpenedAt = performance.now();
    if (this.store.get().error?.startsWith('The browser blocked')) this.store.set({ error: null });
    this.store.set({ output: { ...this.store.get().output, open: true } });
  }

  private outputGone(): void {
    this.outputSeenAt = 0;
    this.outputOpenedAt = 0;
    this.outputFailed = [];
    if (this.controllerStrobeActive) {
      this.controllerStrobeActive = false;
      this.setManualStrobe(false);
    }
    this.scenePreviews?.holdStills(false);
    this.store.set({
      output: { open: false, connected: false, fps: 0, webgl: true, scale: null, gpuTimed: false, refreshHz: null },
    });
    this.publishFailed();
  }

  /** Once a second: notice an output window that was closed or stopped reporting. */
  private watchOutput(): void {
    const output = this.store.get().output;
    if (!output.open && !output.connected) return;
    // A window that never reported is a blocked pop-up or a failed load.
    if (!output.connected && this.outputOpenedAt > 0 && performance.now() - this.outputOpenedAt > OUTPUT_LOAD_MS) {
      this.channel.post({ t: 'raise', close: true });
      this.outputGone();
      this.store.set({
        error:
          'The output window did not connect. If the browser blocked the pop-up, allow pop-ups for this page, then press "Open output window" again.',
      });
      return;
    }
    // A hidden output window does not render, so it does not report either.
    if (output.connected && performance.now() - this.outputSeenAt > OUTPUT_SILENCE_MS) {
      this.store.set({ output: { ...output, connected: false, fps: 0 } });
    }
  }

  private publishFailed(): void {
    const failed = [...new Set([...this.previewFailed, ...this.outputFailed])].sort();
    const current = this.store.get().failedScenes;
    if (failed.length === current.length && failed.every((id, i) => id === current[i])) return;
    this.store.set({ failedScenes: failed });
    this.refreshScenes();
  }

  toggleHud(): void {
    this.store.set({ hudHidden: !this.store.get().hudHidden });
  }

  async enableMidi(): Promise<void> {
    try {
      await this.midi.requestAccess();
      this.midi.onMessage = (status, data) => this.worker?.postMessage({ type: 'midi', status, data });
      const state = this.store.get();
      const { inputs, outputs } = this.midi.list();
      this.store.set({
        midi: {
          ...state.midi,
          enabled: true,
          inputs: inputs.map((i) => ({ id: i.id, name: i.name ?? i.id })),
          outputs: outputs.map((o) => ({ id: o.id, name: o.name ?? o.id })),
        },
      });
      this.midi.selectInput(state.midi.inputId);
      this.midi.selectOutput(state.midi.outputId);
    } catch (err) {
      this.store.set({ error: String(err) });
    }
  }

  selectMidiInput(id: string | null): void {
    this.midi.selectInput(id);
    const midi = this.store.get().midi;
    this.store.set({ midi: { ...midi, inputId: id } });
    this.persist();
  }

  selectMidiOutput(id: string | null): void {
    this.midi.selectOutput(id);
    const midi = this.store.get().midi;
    this.store.set({ midi: { ...midi, outputId: id } });
    this.persist();
  }

  setBridgeUrl(url: string): void {
    this.bridgeUrl = url;
    const bridge = this.store.get().bridge;
    this.store.set({ bridge: { ...bridge, url } });
    this.persist();
  }

  connectBridge(options: { autoReconnect?: boolean; stageMode?: boolean; onHostStatus?: (connected: boolean) => void } = {}): void {
    this.disconnectBridge();
    const url = this.bridgeUrl;
    const blocked = bridgeBlockReason(url, { kind: browserKind(navigator.userAgent), secure: window.location.protocol === 'https:' });
    if (blocked) {
      this.store.set({ bridge: { url, connected: false }, error: blocked });
      return;
    }
    const session = this.bridgeSession;
    void localNetworkDenied().then((denied) => {
      // Disconnect or a newer Connect ran while the permission was being read.
      if (session !== this.bridgeSession) return;
      if (denied) {
        this.store.set({ bridge: { url, connected: false }, error: LOCAL_NETWORK_BLOCKED });
        return;
      }
      this.openBridge(options);
    });
  }

  private openBridge(options: { autoReconnect?: boolean; stageMode?: boolean; onHostStatus?: (connected: boolean) => void }): void {
    this.bridgeAutoReconnect = options.autoReconnect === true;
    const openDataSocket = (): void => {
      try {
        const ws = new WebSocket(this.bridgeUrl);
        this.bridge = ws;
        ws.onopen = () => {
          if (this.store.get().error === LOCAL_NETWORK_BLOCKED) this.store.set({ error: null });
          this.store.set({ bridge: { url: this.bridgeUrl, connected: true } });
          const settings = this.store.get().settings;
          this.sendBridge({
            t: 'wled',
            offsetMs: settings.wledOffsetMs,
            brightness: settings.wledBrightness,
          });
          void this.refreshWled();
          this.startWledPoll();
        };
        ws.onclose = () => {
          this.stopWledPoll();
          if (this.bridge === ws) this.bridge = null;
          this.store.set({ bridge: { url: this.bridgeUrl, connected: false } });
          if (this.bridgeAutoReconnect && this.bridgeReconnectTimer === null) {
            this.bridgeReconnectTimer = window.setTimeout(() => {
              this.bridgeReconnectTimer = null;
              if (this.bridgeAutoReconnect) openDataSocket();
            }, 2000);
          }
        };
        ws.onerror = () => {
          this.stopWledPoll();
          this.store.set({ bridge: { url: this.bridgeUrl, connected: false } });
        };
      } catch {
        this.store.set({ bridge: { url: this.bridgeUrl, connected: false } });
      }
    };
    openDataSocket();
    this.hostLink = new HostLink(this, {
      stageMode: options.stageMode,
      autoReconnect: options.autoReconnect,
      onStatus: (connected) => options.onHostStatus?.(connected),
    });
    this.hostLink.connect(this.bridgeUrl);
  }

  disconnectBridge(): void {
    this.bridgeSession++;
    this.bridgeAutoReconnect = false;
    if (this.bridgeReconnectTimer !== null) {
      window.clearTimeout(this.bridgeReconnectTimer);
      this.bridgeReconnectTimer = null;
    }
    this.stopWledPoll();
    this.hostLink?.dispose();
    this.hostLink = null;
    if (this.bridge) {
      this.bridge.onclose = null;
      this.bridge.onerror = null;
      this.bridge.close();
      this.bridge = null;
    }
    this.store.set({ bridge: { url: this.bridgeUrl, connected: false } });
  }

  private bridgeHttp(): string | null {
    try {
      const url = new URL(this.bridgeUrl);
      url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
      url.pathname = '';
      url.search = '';
      url.hash = '';
      return url.toString().replace(/\/$/, '');
    } catch {
      return null;
    }
  }

  private async wledRequest(path: string, init?: RequestInit): Promise<unknown> {
    const base = this.bridgeHttp();
    if (!base) throw new Error('bridge URL is not valid');
    const url = new URL(`${base}${path}`);
    const token = new URL(this.bridgeUrl).searchParams.get('token');
    if (token) url.searchParams.set('token', token);
    const response = await fetch(url, init);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(text || `HTTP ${response.status}`);
    }
    return response.json();
  }

  async refreshWled(): Promise<void> {
    try {
      const data = (await this.wledRequest('/api/wled')) as {
        target?: WledTargetState | null;
        deviceBrightness?: number | null;
        reachable?: boolean | null;
      };
      this.store.set({
        wled: {
          ...this.store.get().wled,
          target: data.target ?? null,
          deviceBrightness: data.deviceBrightness ?? null,
          reachable: data.reachable ?? null,
          error: null,
        },
      });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  private startWledPoll(): void {
    this.stopWledPoll();
    this.wledPollTimer = window.setInterval(() => void this.refreshWled(), 10_000);
  }

  private stopWledPoll(): void {
    if (this.wledPollTimer !== null) {
      window.clearInterval(this.wledPollTimer);
      this.wledPollTimer = null;
    }
  }

  async scanWled(): Promise<void> {
    this.store.set({ wled: { ...this.store.get().wled, scanning: true, scanned: false, error: null } });
    try {
      const data = (await this.wledRequest('/api/wled/discover')) as {
        devices?: Array<{ host: string; name: string; leds: number; version: string }>;
      };
      this.store.set({
        wled: { ...this.store.get().wled, devices: data.devices ?? [], scanning: false, scanned: true },
      });
    } catch (err) {
      this.store.set({
        wled: {
          ...this.store.get().wled,
          scanning: false,
          scanned: true,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  async connectWled(host: string): Promise<void> {
    this.store.set({ wled: { ...this.store.get().wled, connecting: true, notice: null, error: null } });
    try {
      const data = (await this.wledRequest('/api/wled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host }),
      })) as {
        target?: WledTargetState | null;
        detected?: boolean;
      };
      this.store.set({
        wled: {
          ...this.store.get().wled,
          target: data.target ?? null,
          reachable: data.detected ?? null,
          notice: null,
          error: null,
          connecting: false,
        },
      });
    } catch (err) {
      this.store.set({
        wled: {
          ...this.store.get().wled,
          error: err instanceof Error ? err.message : String(err),
          connecting: false,
        },
      });
    }
  }

  async disconnectWled(): Promise<void> {
    try {
      await this.wledRequest('/api/wled', { method: 'DELETE' });
      this.store.set({
        wled: {
          ...this.store.get().wled,
          target: null,
          reachable: null,
          notice: null,
          error: null,
          connecting: false,
        },
      });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  async setWledRig(rig: WledRigState): Promise<void> {
    try {
      const data = (await this.wledRequest('/api/wled/rig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rig }),
      })) as { target?: WledTargetState | null };
      this.store.set({
        wled: {
          ...this.store.get().wled,
          target: data.target ?? this.store.get().wled.target,
          notice: null,
          error: null,
        },
      });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  async testWledZones(): Promise<void> {
    try {
      await this.wledRequest('/api/wled/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMs: 6000 }),
      });
      this.store.set({
        wled: {
          ...this.store.get().wled,
          notice: 'Zone test (6 s): upper cyan, lower magenta, room blue with amber front -> green back white sweep.',
          error: null,
        },
      });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  async installWledPresets(): Promise<void> {
    try {
      const data = (await this.wledRequest('/api/wled/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activatePreset: 2 }),
      })) as { ok?: boolean; saved?: number[] };
      const saved = data.saved ?? [];
      this.store.set({
        wled: {
          ...this.store.get().wled,
          notice: saved.length > 0 ? `Saved WLED fallback presets ${saved.join(', ')}.` : 'No presets saved.',
          error: null,
        },
      });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  setWledBrightness(value: number): void {
    this.wledBrightnessValue = value;
    this.store.set({ wled: { ...this.store.get().wled, deviceBrightness: value } });
    if (this.wledBrightnessTimer !== null) return;
    this.wledBrightnessTimer = window.setTimeout(() => {
      this.wledBrightnessTimer = null;
      void this.pushWledBrightness(this.wledBrightnessValue);
    }, 100);
  }

  private async pushWledBrightness(value: number): Promise<void> {
    try {
      await this.wledRequest('/api/wled/brightness', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brightness: value }),
      });
      this.store.set({ wled: { ...this.store.get().wled, error: null } });
    } catch (err) {
      this.store.set({ wled: { ...this.store.get().wled, error: err instanceof Error ? err.message : String(err) } });
    }
  }

  /** Save current visual + WLED offsets as a named venue preset. */
  saveSyncPreset(name: string): void {
    const { settings, syncPresets } = this.store.get();
    const next = upsertSyncPreset(syncPresets, name, settings.visualOffsetMs, settings.wledOffsetMs);
    this.store.set({ syncPresets: next });
    this.persist();
  }

  /** Apply a saved venue sync preset. */
  applySyncPreset(id: string): void {
    const preset = this.store.get().syncPresets.find((p) => p.id === id);
    if (!preset) return;
    this.applySettings({ visualOffsetMs: preset.visualOffsetMs, wledOffsetMs: preset.wledOffsetMs });
  }

  /** Remove a saved venue sync preset. */
  deleteSyncPreset(id: string): void {
    const next = removeSyncPreset(this.store.get().syncPresets, id);
    this.store.set({ syncPresets: next });
    this.persist();
  }

  /**
   * Start a 120 BPM Web Audio soundcheck click that fires synchronized border
   * flashes on the output window (and white pulses on WLED when `withWled` is true).
   */
  async startSyncClick(withWled = true): Promise<void> {
    this.syncClickWithWled = withWled;
    if (this.soundcheck.active) return;
    if (this.store.get().source !== 'none' || this.store.get().sourceBusy) {
      this.sourceEpoch++;
      this.leaveSource();
      this.store.set({ source: 'none', sourceBusy: false, fileName: null });
    }
    const prevFlash = this.store.get().settings.calibrationFlash;
    this.syncClickSavedFlash = prevFlash;
    if (!prevFlash) this.applySettings({ calibrationFlash: true });
    try {
      await this.soundcheck.start((beat) => {
        const settings = this.store.get().settings;
        const gridMsg: GridMsg = {
          type: 'grid',
          beat: true,
          detected: true,
          downbeat: beat.downbeat,
          beatWall: beat.wallSec,
          period: beat.periodSec,
          meter: 4,
          barAnchorWall: beat.wallSec - (beat.beatIndex % 4) * beat.periodSec,
          beatIndex: beat.beatIndex,
          barIndex: Math.floor(beat.beatIndex / 4),
          bpm: 120,
          locked: true,
          freeRunning: false,
          confidence: 1,
        };
        const cueMsg: CueMsg = {
          type: 'cue',
          at: beat.wallSec + settings.visualOffsetMs / 1000,
          cue: { kind: 'flash', amp: beat.downbeat ? 1 : 0.75, border: true },
        };
        const tapPhase = this.store.get().tapSync?.phase ?? 'result';
        this.lastGrid = gridMsg;
        this.local.post({ ...gridMsg, t: 'grid' });
        this.channel.post({ ...gridMsg, t: 'grid' });
        if (tapPhase === 'projector' || tapPhase === 'result') {
          this.local.post({ ...cueMsg, t: 'cue' });
          this.channel.post({ ...cueMsg, t: 'cue' });
        }
        if (this.syncClickWithWled && (tapPhase === 'wled' || tapPhase === 'result')) {
          const leadMs = Math.max(0, Math.round((beat.wallSec - performance.now() / 1000) * 1000));
          this.sendBridge({ t: 'beat', leadMs, bpm: 120, downbeat: beat.downbeat });
          this.sendBridge({ t: 'cue', name: 'flash', detail: (beat.downbeat ? 1 : 0.75).toFixed(2), leadMs });
        }
      });
      if (this.soundcheck.active) this.store.set({ syncClick: true });
    } catch (err) {
      this.restoreSyncFlash();
      this.store.set({ syncClick: false, error: `Could not start sync click: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  /** Update whether the active soundcheck click also flashes the WLED bar. */
  setSyncClickWled(withWled: boolean): void {
    this.syncClickWithWled = withWled;
  }

  /** Stop the soundcheck click and restore the previous Beat border flash setting. */
  stopSyncClick(): void {
    if (this.store.get().tapSync?.source === 'click') this.endTapSync();
    const wasActive = this.soundcheck.active || this.store.get().syncClick;
    this.soundcheck.stop();
    this.restoreSyncFlash();
    if (wasActive) this.store.set({ syncClick: false });
  }

  private restoreSyncFlash(): void {
    if (this.syncClickSavedFlash === null) return;
    const prev = this.syncClickSavedFlash;
    this.syncClickSavedFlash = null;
    if (this.store.get().settings.calibrationFlash !== prev) {
      this.applySettings({ calibrationFlash: prev });
    }
  }

  /**
   * Start tap sync. `click` runs the soundcheck click as the beat (stopping any
   * source); `live` uses the music playing now and its detected beat.
   */
  async startTapSync(source: 'click' | 'live', withWled: boolean): Promise<void> {
    this.endTapSync();
    if (source === 'live') {
      const s = this.store.get();
      if (s.source === 'none' || !this.lastGrid || !(this.lastGrid.period > 0)) {
        this.store.set({ error: 'Tap sync on live music needs a playing source with a detected beat.' });
        return;
      }
      this.stopSyncClick();
    }
    this.store.set({
      tapSync: {
        source,
        phase: 'audio',
        withWled: source === 'click' && withWled,
        taps: 0,
        recent: [],
        periodMs: 0,
        summaries: {},
        result: null,
        applied: false,
      },
    });
    this.resetTapPhase();
    if (source === 'click') {
      await this.startSyncClick(withWled);
      if (!this.soundcheck.active) this.endTapSync();
    } else {
      this.tapPumpTimer = window.setInterval(() => this.pumpTapFlash(), TAP_PUMP_MS);
    }
  }

  /** One tap, at `timeMs` on the control page's `performance.now()` clock (an event's `timeStamp`). */
  tap(timeMs: number): void {
    const tap = this.store.get().tapSync;
    const grid = this.lastGrid;
    if (!tap || tap.phase === 'result' || !grid || !(grid.period > 0)) return;
    const sec = timeMs / 1000;
    if (!acceptTap(this.tapPrevSec, sec, grid.period)) return;
    this.tapPrevSec = sec;
    const shift = tap.source === 'live' && tap.phase === 'projector' ? grid.period / 2 : 0;
    const async = tapAsynchrony(sec, grid, shift);
    if (async === null) return;
    this.tapSamples.push({ async, period: grid.period });
    const summary = summarizePhase(this.tapSamples);
    const next: TapSyncState = {
      ...tap,
      taps: this.tapSamples.length,
      recent: [...tap.recent, async * 1000].slice(-TAP_RECENT),
      periodMs: grid.period * 1000,
      summaries: { ...tap.summaries, [tap.phase]: summary },
    };
    this.store.set({ tapSync: next });
    if (summary.ready && summary.quality !== 'poor') this.nextTapPhase();
  }

  /** Move on from the current phase (also when its taps are uneven, at the operator's call). */
  nextTapPhase(): void {
    const tap = this.store.get().tapSync;
    if (!tap || tap.phase === 'result') return;
    const order: TapPhase[] = tap.withWled ? ['audio', 'projector', 'wled'] : ['audio', 'projector'];
    const i = order.indexOf(tap.phase);
    if (i + 1 < order.length) this.setTapPhase(order[i + 1]);
    else this.finishTapSync();
  }

  /** Measure `phase` again from scratch. */
  setTapPhase(phase: TapPhase): void {
    const tap = this.store.get().tapSync;
    if (!tap) return;
    if (phase === 'wled' && !tap.withWled) return;
    const summaries = { ...tap.summaries };
    delete summaries[phase];
    this.store.set({ tapSync: { ...tap, phase, taps: 0, recent: [], summaries, result: null, applied: false } });
    this.resetTapPhase();
  }

  /** Write the measured offsets; the session stays open on the result so the dual flash can be checked. */
  applyTapSync(): void {
    const tap = this.store.get().tapSync;
    if (!tap?.result || tap.applied) return;
    const patch: Partial<AppSettings> = { visualOffsetMs: tap.result.visualOffsetMs };
    if (tap.result.wledOffsetMs !== null) patch.wledOffsetMs = tap.result.wledOffsetMs;
    this.applySettings(patch);
    this.store.set({ tapSync: { ...tap, applied: true } });
  }

  /** Close tap sync, stopping its click and restoring the flash settings. */
  cancelTapSync(): void {
    const click = this.store.get().tapSync?.source === 'click';
    this.endTapSync();
    if (click) this.stopSyncClick();
  }

  private finishTapSync(): void {
    const tap = this.store.get().tapSync;
    const audio = tap?.summaries.audio;
    const projector = tap?.summaries.projector;
    if (!tap || !audio || !projector) return;
    const at = this.tapMeasuredAt;
    const settings = this.store.get().settings;
    const result = solveTapSync({
      audio,
      projector,
      wled: tap.withWled ? tap.summaries.wled ?? null : null,
      visualAtMeasure: at.projector?.visual ?? settings.visualOffsetMs,
      wledAtMeasure: at.wled?.wled ?? settings.wledOffsetMs,
      projectorShiftMs: tap.source === 'live' ? tap.periodMs / 2 : 0,
      periodMs: tap.periodMs,
    });
    this.store.set({ tapSync: { ...tap, phase: 'result', result, applied: false } });
    this.applyTapOutputs('result', tap.source);
  }

  /** Fresh taps for the phase now in the store, and the outputs it needs. */
  private resetTapPhase(): void {
    this.tapSamples = [];
    this.tapPrevSec = null;
    const tap = this.store.get().tapSync;
    if (!tap) return;
    if (tap.phase !== 'result') {
      const s = this.store.get().settings;
      this.tapMeasuredAt = { ...this.tapMeasuredAt, [tap.phase]: { visual: s.visualOffsetMs, wled: s.wledOffsetMs } };
    }
    this.applyTapOutputs(tap.phase, tap.source);
  }

  /**
   * Click: audible only while listening. Live: the director's on-beat border
   * flash is off while the projector is tapped, so only the offbeat flash shows.
   */
  private applyTapOutputs(phase: TapPhase | 'result', source: 'click' | 'live'): void {
    this.soundcheck.muted = source === 'click' && (phase === 'projector' || phase === 'wled');
    if (source !== 'live') return;
    if (phase === 'projector') {
      if (this.tapLiveSavedFlash === null) this.tapLiveSavedFlash = this.store.get().settings.calibrationFlash;
      if (this.store.get().settings.calibrationFlash) this.applySettings({ calibrationFlash: false });
      this.tapNextFlash = 0;
    } else {
      this.restoreTapLiveFlash();
    }
  }

  private restoreTapLiveFlash(): void {
    if (this.tapLiveSavedFlash === null) return;
    const prev = this.tapLiveSavedFlash;
    this.tapLiveSavedFlash = null;
    if (this.store.get().settings.calibrationFlash !== prev) this.applySettings({ calibrationFlash: prev });
  }

  /** Live music, projector step: full-frame flashes half a beat after each beat, within the flash-safety rate. */
  private pumpTapFlash(): void {
    const tap = this.store.get().tapSync;
    const grid = this.lastGrid;
    if (!tap || tap.source !== 'live' || tap.phase !== 'projector' || !grid || !(grid.period > 0)) return;
    const settings = this.store.get().settings;
    const now = performance.now() / 1000;
    const offset = settings.visualOffsetMs / 1000;
    const every = flashEvery(grid.period, settings.flashSafety ? 3 : 8);
    const step = grid.period * every;
    const horizon = now + TAP_FLASH_LEAD_S - offset;
    const first = grid.beatWall + grid.period / 2;
    // The grid moves with every beat; the 0.75-step guard keeps one flash per step across those updates.
    let k = Math.ceil((Math.max(now - offset, this.tapNextFlash) - first) / step - 1e-6);
    for (let at = first + k * step; at <= horizon; at = first + ++k * step) {
      this.tapNextFlash = at + step * 0.75;
      const msg: ChannelMessage = { t: 'cue', type: 'cue', at: at + offset, cue: { kind: 'flash', amp: TAP_FLASH_AMP } };
      this.channel.post(msg);
      this.local.post(msg);
    }
  }

  /** An offset moved mid-phase: what was measured no longer matches, so the phase starts over. */
  private tapOffsetsMoved(): void {
    const tap = this.store.get().tapSync;
    if (!tap || tap.phase === 'result' || tap.taps === 0) return;
    this.setTapPhase(tap.phase);
  }

  private endTapSync(): void {
    if (this.tapPumpTimer !== null) {
      window.clearInterval(this.tapPumpTimer);
      this.tapPumpTimer = null;
    }
    this.restoreTapLiveFlash();
    this.soundcheck.muted = false;
    this.tapSamples = [];
    this.tapPrevSec = null;
    this.tapMeasuredAt = {};
    if (this.store.get().tapSync !== null) this.store.set({ tapSync: null });
  }

  dispose(): void {
    this.stopSyncClick();
    this.endTapSync();
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.settingsPushTimer !== null) window.clearTimeout(this.settingsPushTimer);
    if (this.previewSyncTimer !== null) window.clearTimeout(this.previewSyncTimer);
    if (this.wledBrightnessTimer !== null) window.clearTimeout(this.wledBrightnessTimer);
    for (const timer of this.sceneParamTimers.values()) window.clearTimeout(timer);
    this.sceneParamTimers.clear();
    this.sceneParamPending.clear();
    this.flushPersist();
    this.previewLayer?.destroy();
    this.previewRenderer?.dispose(true);
    this.previewRenderer = null;
    this.scenePreviews?.dispose();
    this.scenePreviews = null;
    void this.capture.destroy();
    this.envWorker?.terminate();
    this.worker?.terminate();
    this.channel.close();
    this.local.close();
    if (this.previewTimer !== null) window.clearInterval(this.previewTimer);
    if (this.padTimer !== null) window.clearInterval(this.padTimer);
    this.detachPadKeys?.();
    this.disconnectBridge();
  }

  private onWorkerMessage(msg: WorkerToControl): void {
    switch (msg.type) {
      case 'grid':
        this.lastGrid = msg;
        this.local.post({ ...msg, t: 'grid' });
        this.queueState({ grid: msg });
        this.sendBridge({
          t: 'beat',
          leadMs: Math.round((msg.beatWall - performance.now() / 1000) * 1000),
          beatIndex: msg.beatIndex,
          barIndex: msg.barIndex,
          downbeat: msg.downbeat,
          bpm: msg.bpm,
          meter: msg.meter,
        });
        break;
      case 'env':
        this.lastEnv = msg;
        this.local.post({ ...msg, t: 'env' });
        this.queueState({ env: msg });
        if (performance.now() - this.lastBridgeEnv >= 20) {
          this.lastBridgeEnv = performance.now();
          this.sendBridge({ t: 'env', kick: msg.kick, snare: msg.snare, mid: msg.mid, air: msg.air });
        }
        break;
      case 'mod':
        this.lastMod = msg;
        this.local.post({ ...msg, t: 'mod' });
        this.queueState({ mod: msg });
        if (msg.dropAt !== undefined && (msg.dropConf ?? 0) >= DROP_HUD_CONF && msg.state !== 'DROP') {
          this.store.set({ predictedDropAt: msg.dropAt });
        } else if (this.store.get().predictedDropAt !== null) {
          this.store.set({ predictedDropAt: null });
        }
        this.sendBridge({
          t: 'mod',
          state: msg.state,
          tension: msg.tension,
          style: msg.style ?? '',
          world: msg.world ?? '',
          feel: msg.feel,
          dropConf: msg.dropConf ?? 0,
          dropIn:
            msg.dropAt !== undefined && this.lastGrid && this.lastGrid.period > 0
              ? (msg.dropAt - performance.now() / 1000) / this.lastGrid.period
              : 64,
          palette: msg.palette,
          zoom: msg.zoom,
          contrast: msg.contrast,
          saturation: msg.saturation,
          bloom: msg.bloom,
        });
        break;
      case 'cue':
        if (msg.cue.kind === 'sting' && msg.cue.trigger === 'predrop') {
          // One bar ahead of the predicted drop.
          this.store.set({ predictedDropAt: msg.at + msg.cue.period * msg.cue.meter });
        } else if (msg.cue.kind === 'cut') {
          this.queueState({ liveScene: msg.cue.sceneId, liveFx: msg.cue.fx ?? '' });
        } else if (msg.cue.kind === 'blackout') {
          this.queueState({ blackout: msg.cue.on });
        }
        this.local.post({ ...msg, t: 'cue' });
        this.sendBridge(this.cueForBridge(msg));
        break;
      case 'midi':
        // Scheduled by the worker a little ahead: the port sends it on time.
        this.midi.send(msg.bytes, msg.at !== undefined ? msg.at * 1000 : undefined);
        break;
      case 'stat': {
        const input = this.capture.inputLatency();
        const prev = this.store.get().inputLatency;
        const changed =
          (input === null) !== (prev === null) ||
          (input !== null && prev !== null && (Math.abs(input.ms - prev.ms) >= 0.1 || input.measured !== prev.measured));
        this.queueState(changed ? { stat: msg, ready: msg.ready, inputLatency: input } : { stat: msg, ready: msg.ready });
        this.checkPerf(msg);
        break;
      }
      case 'progress':
        this.queueState({ progress: msg.value });
        break;
      case 'analysis': {
        // What this page load asked for stays; only what actually runs changes.
        const prev = this.store.get().analysis;
        const settings = this.store.get().settings;
        this.store.set({
          analysis: {
            requestedModel: prev?.requestedModel ?? MODEL_FILES[settings.beatModel],
            requestedGpu: prev?.requestedGpu ?? modelOnGpu(settings),
            backend: msg.backend,
            model: msg.model,
            ...(msg.note ? { note: msg.note } : {}),
          },
        });
        break;
      }
      case 'error':
        void this.workerFailed(msg.message);
        break;
      default:
        break;
    }
  }

  /**
   * A worker failure caused by a replaced build moves this page onto the new build once. A worker
   * script that failed to load reports no message, so the chunk this code is in is asked for instead:
   * its hashed name embeds the worker chunk's, so it is gone whenever that one is.
   */
  private async workerFailed(message: string): Promise<void> {
    const gone = isStaleBuildError(message) || (await fileGone(import.meta.url));
    if (gone && reloadIfStale()) return;
    this.store.set({ error: message || 'worker error' });
  }

  private cueForBridge(msg: CueMsg): Record<string, unknown> {
    const cue = msg.cue;
    const base = {
      t: 'cue',
      leadMs: Math.round((msg.at - performance.now() / 1000) * 1000),
      name: String(cue.kind).slice(0, 64),
    };
    if (cue.kind === 'cut') {
      // The scene's own style set picks the bar's motion family; the cut's
      // transition effect becomes a short marker on the bar.
      const scene = this.store.get().scenes.find((s) => s.id === cue.sceneId);
      return {
        ...base,
        detail: cue.sceneId.slice(0, 256),
        scene: cue.sceneId.slice(0, 64),
        style: (this.lastMod?.style || scene?.styles?.[0] || '').slice(0, 64),
        fx: (cue.fx ?? '').slice(0, 64),
        transition: cue.transition,
        ms:
          cue.transition === 'xfade'
            ? cue.xfadeMs
            : Math.round((this.lastGrid && this.lastGrid.period > 0 ? this.lastGrid.period : 0.5) * 1000),
        ...(cue.cross ? { cross: cue.cross } : {}),
      };
    }
    // Not exhaustive on purpose: a cue kind core adds later goes out by name.
    let detail = '';
    if (cue.kind === 'strobe') detail = `${cue.on ? 'on' : 'off'}:${cue.subdivision}:${cue.maxHz.toFixed(2)}`;
    else if (cue.kind === 'flash') detail = cue.amp.toFixed(2);
    else if (cue.kind === 'blackout') detail = cue.on ? 'on' : 'off';
    else if (cue.kind === 'sting') detail = cue.trigger;
    return { ...base, detail: detail.slice(0, 256) };
  }

  private sendBridge(payload: Record<string, unknown>): void {
    if (this.bridge && this.bridge.readyState === WebSocket.OPEN) {
      this.bridge.send(JSON.stringify(payload));
    }
  }

  private onChannelMessage(msg: ChannelMessage): void {
    switch (msg.t) {
      case 'hello':
        this.channel.post(this.snapshot());
        break;
      case 'ready':
        this.outputSeenAt = performance.now();
        this.outputOpenedAt = 0;
        this.scenePreviews?.holdStills(true);
        this.store.set({ output: { ...this.store.get().output, open: true, connected: true } });
        this.channel.post(this.snapshot());
        break;
      case 'ping':
        if (typeof msg.t1 !== 'number' || !Number.isFinite(msg.t1)) break;
        this.channel.post({ t: 'pong', t1: msg.t1, t2: performance.now(), timeOrigin: performance.timeOrigin });
        break;
      case 'colors':
        this.sendBridge({ t: 'colors', palette: msg.palette });
        break;
      case 'fps': {
        this.outputSeenAt = performance.now();
        this.outputOpenedAt = 0;
        const output = this.store.get().output;
        const fps = typeof msg.value === 'number' && Number.isFinite(msg.value) ? msg.value : 0;
        const webgl = msg.ok !== false;
        const scale = typeof msg.scale === 'number' && Number.isFinite(msg.scale) ? msg.scale : null;
        const gpuTimed = msg.gpuTimed === true;
        const refreshHz = typeof msg.refreshHz === 'number' && Number.isFinite(msg.refreshHz) ? msg.refreshHz : null;
        const gpuTier: GpuTier | undefined = msg.gpuTier ?? output.gpuTier;
        const ms = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
        const envAgeMs = ms(msg.envAgeMs);
        const doneMs = ms(msg.doneMs);
        const frameMs = ms(msg.frameMs);
        if (
          !output.open ||
          !output.connected ||
          output.fps !== fps ||
          output.webgl !== webgl ||
          output.scale !== scale ||
          output.gpuTimed !== gpuTimed ||
          output.refreshHz !== refreshHz ||
          output.gpuTier !== gpuTier ||
          output.envAgeMs !== envAgeMs ||
          output.doneMs !== doneMs ||
          output.frameMs !== frameMs
        ) {
          this.store.set({
            output: { open: true, connected: true, fps, webgl, scale, gpuTimed, refreshHz, gpuTier, envAgeMs, doneMs, frameMs },
          });
        }
        this.checkPerf();
        this.outputFailed = Array.isArray(msg.failed) ? msg.failed.filter((id) => typeof id === 'string') : [];
        this.publishFailed();
        // Background thumbnail compiles stall the shared GPU process; keep them paused while output is live.
        this.scenePreviews?.holdStills(true);
        break;
      }
      case 'bye':
        this.outputGone();
        break;
      case 'gamepadAction':
        this.handleGamepadAction(msg.action);
        break;
      case 'gamepadRumble':
        this.padPoller.rumble(
          this.store.get().settings.controller.haptics,
          msg.strong,
          msg.weak,
          msg.durationMs,
          msg.padIndex,
        );
        break;
      case 'controllerStatus': {
        const cur = this.store.get().controller;
        this.store.set({
          controller: {
            ...msg.status,
            keyboardTest: this.padPoller.isKeyboardTest,
            highScores: {
              rhythm: Math.max(cur.highScores.rhythm, msg.status.highScores.rhythm),
              blaster: Math.max(cur.highScores.blaster, msg.status.highScores.blaster),
            },
          },
        });
        break;
      }
      default:
        break;
    }
  }

  private snapshot(): ChannelMessage {
    const state = this.store.get();
    const visual = this.preview.visual;
    const mod: ModMsg =
      this.lastMod ?? {
        type: 'mod',
        state: 'GROOVE',
        tension: 0,
        zoom: 1,
        contrast: 1,
        saturation: 1,
        bloom: 0.7,
        palette: NEUTRAL_PALETTE,
      };
    const env: EnvMsg =
      this.lastEnv ?? { type: 'env', wallTime: 0, kick: 0, snare: 0, mid: 0, air: 0, energy: 0 };
    return {
      t: 'snapshot',
      timeOrigin: performance.timeOrigin,
      stings: this.allOutputStings(),
      stingCounts: this.previewLayer?.counts ?? {},
      stingWeights: this.crowdStingWeights,
      grid: this.lastGrid,
      mod,
      env,
      scenes: state.scenes,
      settings: OUTPUT_SETTINGS(state.settings),
      visual,
      qr: state.qrOverlay,
      controllerSettings: state.settings.controller,
      controllerMode: state.controller.mode,
      controllerHelp: state.controller.helpOpen,
    };
  }

  private applyToPreview(msg: ChannelMessage): void {
    switch (msg.t) {
      case 'grid':
        this.preview.onGrid(msg);
        break;
      case 'env':
        this.preview.onEnv(msg);
        break;
      case 'mod':
        this.preview.onMod(msg);
        break;
      case 'cue':
        this.preview.onCue(msg);
        break;
      case 'stingFire':
        this.previewLayer?.fire(msg.id, msg.at, msg.period, msg.meter);
        break;
      default:
        break;
    }
  }

  private startPreviewLoop(): void {
    if (this.previewTimer !== null) return;
    this.previewTimer = window.setInterval(() => {
      // Every tick: a background tab throttles this timer to ~1 Hz, and a
      // closed output window must still be noticed within seconds.
      this.watchOutput();
      if (++this.previewTicks % 30 === 0) {
        this.previewFailed = [...(this.previewRenderer?.failedScenes ?? []), ...(this.scenePreviews?.failedScenes ?? [])];
        this.publishFailed();
      }
      if (!this.previewRenderer) {
        // Still keep liveScene/liveFx accurate in Stage Mode or with Previews off.
        if (this.previewTicks % 8 === 0) {
          const frame = this.preview.frame();
          const onAir = frame.slotB ? frame.slotB.id : frame.slotA.id;
          if (onAir !== this.store.get().liveScene) this.store.set({ liveScene: onAir });
          if (frame.fx !== this.store.get().liveFx) this.store.set({ liveFx: frame.fx });
        }
        return;
      }
      if (document.visibilityState !== 'visible') return;
      // The same frame drives the picture and the stings above it, as in the
      // output window.
      const frame = this.preview.frame();
      this.previewLayer?.update(frame);
      const { output, settings } = this.store.get();
      const dedicatedVisuals = useDedicatedVisuals(output.gpuTier ?? 'unknown', settings.gpuMode === 'dedicated');
      const budget = previewBudget(output, settings.renderScale, settings.fpsCap, !dedicatedVisuals);
      if (this.previewTicks % budget.every === 0) {
        this.previewRenderer.setSceneScale(budget.scale);
        this.previewRenderer.render(frame, this.store.get().scenes);
      }
      const onAir = frame.slotB ? frame.slotB.id : frame.slotA.id;
      if (onAir !== this.store.get().liveScene) this.store.set({ liveScene: onAir });
      if (frame.fx !== this.store.get().liveFx) this.store.set({ liveFx: frame.fx });
      this.scenePreviews?.tick(frame);
    }, 33);
  }

  private pushSettings(): void {
    const settings = this.store.get().settings;
    this.worker?.postMessage({ type: 'settings', ...settings });
    this.channel.post({ t: 'settings', ...OUTPUT_SETTINGS(settings) });
    this.preview.onSettings(OUTPUT_SETTINGS(settings));
    this.syncPreviews();
    this.sendBridge({
      t: 'wled',
      offsetMs: settings.wledOffsetMs,
      brightness: settings.wledBrightness,
    });
  }

  private sendCatalog(): void {
    const scenes = this.store.get().scenes.filter((s) => s.enabled);
    this.worker?.postMessage({
      type: 'catalog',
      // Imported scenes without a set of their own cycle as one set.
      scenes: scenes.map((s) => ({
        id: s.id,
        tags: s.tags,
        styles: s.styles?.length ? s.styles : [STYLE_IMPORTED],
        ...(s.level !== undefined ? { level: s.level } : {}),
      })),
    });
  }

  /**
   * Rebuild the scene list from the built-ins and the imports. Slider values
   * the user set are laid over the scenes' own defaults, so toggling or adding
   * a scene never resets a slider.
   */
  private refreshScenes(): void {
    const state = this.store.get();
    const all = [...BUILT_IN_SCENES, ...state.customScenes];
    const scenes: SceneSpec[] = all.map((scene) => {
      // A saved toggle from before a scene was archived must not bring it back.
      const archived = scene.archived === true && !state.sceneRestored.includes(scene.id);
      return withSavedParams(
        {
          ...scene,
          archived,
          enabled: !archived && !state.failedScenes.includes(scene.id) && (state.sceneEnabled[scene.id] ?? scene.enabled),
        },
        this.sceneParams[scene.id],
      );
    });
    this.store.set({ scenes });
    this.preview.onScenes(scenes);
    this.previewRenderer?.prepare(scenes);
    this.scenePreviews?.setScenes(scenes);
    this.postScenes(scenes);
    this.sendCatalog();
  }

  /**
   * Hand the scene list to the output window. Shader sources are ~400 KB, so a
   * full list goes out only when a scene is new or its source changed; a
   * toggle or a slider reset sends the enabled flags and slider defaults only.
   */
  private postScenes(scenes: SceneSpec[]): void {
    let full = scenes.length !== this.sentSceneSources.size;
    for (const scene of scenes) {
      if (this.sentSceneSources.get(scene.id) !== (scene.source ?? scene.splat?.url ?? '')) {
        full = true;
        break;
      }
    }
    if (full) {
      this.sentSceneSources.clear();
      for (const scene of scenes) this.sentSceneSources.set(scene.id, scene.source ?? scene.splat?.url ?? '');
      this.channel.post({ t: 'scenes', scenes });
      return;
    }
    this.channel.post({
      t: 'scenePatch',
      scenes: scenes.map((s) => ({ id: s.id, enabled: s.enabled, params: s.params })),
    });
  }

  private checkPerf(stat?: StatMsg): void {
    const s = this.store.get();
    const st = stat ?? s.stat;
    const warnings = this.perf.update(
      {
        output: s.output,
        stat: st && st.ready ? st : null,
        analysing: s.source === 'mic' || s.source === 'system' || s.source === 'file',
        fpsCap: s.settings.fpsCap,
        renderAuto: s.settings.renderAuto,
        beatModel: s.settings.beatModel,
        gpuMode: s.settings.gpuMode,
      },
      performance.now() / 1000,
    );
    const same =
      warnings.length === s.perfWarnings.length && warnings.every((w, i) => w.text === s.perfWarnings[i].text);
    if (!same) this.store.set({ perfWarnings: warnings });
  }

  private queueState(patch: Partial<AppState>): void {
    this.pending = { ...this.pending, ...patch };
    if (this.pendingTimer !== null) return;
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null;
      const next = this.pending;
      this.pending = {};
      this.store.set(next);
    }, 100);
  }

  /** Save soon: sliders call this many times a second. */
  private persist(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = window.setTimeout(() => this.flushPersist(), PERSIST_DELAY_MS);
  }

  private flushPersist(): void {
    if (this.persistTimer === null) return;
    window.clearTimeout(this.persistTimer);
    this.persistTimer = null;
    const saved = savePersisted(this.persisted());
    if (!saved) {
      this.store.set({
        error: 'Settings could not be saved (browser storage is full or disabled). They apply until this page is closed.',
      });
    }
  }

  private persisted(): Persisted {
    const state = this.store.get();
    return {
      v: 2,
      settings: state.settings,
      monitorAudio: state.monitorAudio,
      midiInDeviceId: state.midi.inputId,
      midiOutDeviceId: state.midi.outputId,
      audioInputId: state.audioInputId,
      bridgeUrl: this.bridgeUrl,
      customScenes: state.customScenes,
      sceneEnabled: state.sceneEnabled,
      sceneRestored: state.sceneRestored,
      sceneParams: this.sceneParams,
      stings: storedStings(state.stings),
      syncPresets: state.syncPresets,
    };
  }

  /** Everything this browser remembers, as a file (About card). Safari deletes saved settings after seven unused days. */
  exportSettings(): void {
    const url = URL.createObjectURL(new Blob([JSON.stringify(this.persisted(), null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'autovj-settings.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Replaces this browser's settings with a file from Export settings, then reloads. */
  async importSettings(file: File): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      this.store.set({ error: 'That file is not an auto-vj settings file.' });
      return;
    }
    const value = isRecord(parsed) && parsed.v === 2 ? parsePersisted(parsed) : null;
    if (!value) {
      this.store.set({ error: 'That file is not an auto-vj settings file.' });
      return;
    }
    if (!window.confirm('Importing replaces the settings of this browser and reloads the page. Continue?')) return;
    // A save still waiting would write the old settings over the file on the way out (pagehide).
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!savePersisted(value)) {
      this.store.set({
        error: 'Settings could not be saved (browser storage is full or disabled). They apply until this page is closed.',
      });
      return;
    }
    window.location.reload();
  }
}
