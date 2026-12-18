/**
 * Output window: renders only. The control window owns all analysis and show
 * timing; this page puts the control page's clock on its own.
 *
 * Clock: both windows are same-origin documents of one browser, so
 * `performance.timeOrigin + performance.now()` is one shared clock and the
 * difference of the two time origins is the exact offset, with no message
 * round trip in it. Browsers derive timeOrigin from the wall clock when a
 * process starts, though, so two renderer processes can disagree if the
 * system clock was stepped in between. Ping/pong samples therefore stay as a
 * check: the true offset lies within half a round trip of a sample, and when
 * the timeOrigin offset falls outside the best sample's bound, that sample is
 * used instead.
 *
 * A frame drawn now reaches the screen about one refresh later (42 ms on a
 * 24 Hz projector), so the show is evaluated that far ahead; the Visual offset
 * covers the rest (display processing, audio path). With a frame-rate cap the
 * loop still wakes on every refresh and draws only when the next frame is due.
 */

import { ChannelBus } from '../control/bus';
import type { ChannelMessage, OutputSettings, QrOverlayState } from '../control/bus';
import { GamepadPoller } from '../gamepad/poller';
import { DEFAULT_CONTROLLER_SETTINGS, GAMEPAD_BUTTONS, emptyButtons } from '../gamepad/types';
import type { ButtonFlags, ControllerSettings, NormalizedPad } from '../gamepad/types';
import { GameOverlay } from '../games/overlay';
import { loadShowroomVideos } from '../control/showroomVideos';
import { canvasDpr, classifyGpuRenderer, defaultFpsCap, gpuFramesInFlight, useDedicatedVisuals } from './gpuProfile';
import { imageLimits, preloadScenes } from './imageCache';
import { paletteDelta, RenderScaleController, Renderer, ShowState } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import type { ModMsg, Palette } from '@autovj/core';
import { StingLayer } from '../stings/layer';
import { median } from '../control/latency';

const stage = document.getElementById('stage') as HTMLDivElement;
const canvas = document.getElementById('show') as HTMLCanvasElement;
const gameCanvas = document.getElementById('game') as HTMLCanvasElement | null;
const overlay = document.getElementById('stings') as HTMLDivElement;
const idle = document.getElementById('idle') as HTMLDivElement;
const hint = document.getElementById('hint') as HTMLDivElement;
const qrOverlay = document.getElementById('qr-overlay') as HTMLDivElement | null;
const qrBox = document.getElementById('qr-box') as HTMLDivElement | null;
const qrLabel = document.getElementById('qr-label') as HTMLDivElement | null;
const qrUrl = document.getElementById('qr-url') as HTMLDivElement | null;

let lastQrKey = '';

function applyQrOverlay(qr: QrOverlayState | undefined): void {
  if (!qrOverlay || !qrBox || !qrLabel || !qrUrl) return;
  if (!qr || !qr.on) {
    qrOverlay.classList.remove('visible');
    qrOverlay.setAttribute('aria-hidden', 'true');
    return;
  }
  const key = `${qr.url}|${qr.label ?? ''}|${qr.rows?.length ?? 0}`;
  if (key !== lastQrKey) {
    lastQrKey = key;
    qrLabel.textContent = qr.label || 'Join visuals';
    qrUrl.textContent = qr.url.replace(/^https?:\/\//, '');
    qrBox.replaceChildren();
    if (qr.rows && qr.rows.length > 0) {
      const n = qr.rows.length;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', qr.url);
      let d = '';
      for (let y = 0; y < n; y++) {
        const row = qr.rows[y];
        for (let x = 0; x < row.length; x++) {
          if (row[x] === '1') d += `M${x},${y}h1v1h-1z`;
        }
      }
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', '#000');
      svg.appendChild(path);
      qrBox.appendChild(svg);
    }
  }
  qrOverlay.classList.add('visible');
  qrOverlay.setAttribute('aria-hidden', 'false');
}

/** Slack on top of half a round trip before the timeOrigin offset is distrusted (ms). */
const CLOCK_SLACK_MS = 2;
/** A capped frame is drawn on the refresh that comes within this of its due time (ms). */
const CAP_SLACK_MS = 4;
/** Refresh ticks the display interval is measured over. */
const TICK_WINDOW = 60;
/** How often the bar's palette is resampled from the rendered frame, ms. */
const SAMPLE_MS = 500;
/** Smallest per-channel change worth sending to the bridge. */
const SAMPLE_EPSILON = 0.02;

const bus = new ChannelBus();
/** Direct worker -> output channel for low-latency audio envelopes, beats and cues. */
const liveBus = new ChannelBus('autovj-live');
/** Control-page performance.now() minus this page's, in ms. */
let offsetMs = 0;
let originOffsetMs: number | null = null;
let bestSample: { rtt: number; offset: number } | null = null;
let scenes: SceneSpec[] = [];
let renderScale = 1;
let renderAuto = true;
let fpsCap = 0;
/** When the next capped frame is due (performance.now ms). */
let capDueAt = 0;
let lastTickAt = 0;
const tickDts: number[] = [];
/** Scratch for the percentile sort: reused so the frame loop allocates nothing. */
const tickScratch: number[] = [];
/** The display's refresh interval: the short ticks of recent history, ms. */
let displayMs = 1000 / 60;
let lastFrameAt = 0;
/** Viewport the renderer was last sized to; the loop only resizes on change. */
let viewW = 0;
let viewH = 0;
let viewDpr = 0;
/** How far ahead of now the frame being drawn is shown: one display refresh, ms. */
let presentLeadMs = 0;
let lastGridAt = Number.NEGATIVE_INFINITY;
let snapshotSeen = false;
let fpsFrames = 0;
let fpsSince = performance.now();
/** Envelope ages and frame start to GPU completion times since the last status message (ms). */
const envAges: number[] = [];
const doneTimes: number[] = [];
const LATENCY_SAMPLES = 512;
/** Frames timed to GPU completion: one every PROBE_MS, polled every PROBE_POLL_MS. */
const PROBE_MS = 100;
const PROBE_POLL_MS = 2;
let probeAt = 0;
let helloAt = 0;
let pingAt = 0;
let lastSampleAt = 0;
let lastPalette: Palette[] | null = null;
const startedAt = performance.now();
let dedicatedGpu: boolean | null = null;
/** Style set whose images are loaded ahead; null until the first mod message. */
let preloadStyle: string | undefined | null = null;
let controllerSettings: ControllerSettings = { ...DEFAULT_CONTROLLER_SETTINGS };
let remotePads: NormalizedPad[] = [];
let remotePadsAt = 0;
let remotePadsSeq = -1;
let remotePadsConsumedSeq = -1;
let remoteKeyboardTest = false;
let lastLocalPadCount = 0;
const remotePendingEdges = new Map<number, { pressed: ButtonFlags; released: ButtonFlags }>();
let lastControllerStatusAt = 0;
let lastControllerStatusKey = '';

const state = new ShowState(() => (performance.now() + offsetMs + presentLeadMs) / 1000);
const renderer = new Renderer(canvas);
const detectedGpuTier = classifyGpuRenderer(renderer.rendererName);
document.body.dataset.gpuTier = detectedGpuTier;
void loadShowroomVideos(renderer);
const scaler = new RenderScaleController();
const stings = new StingLayer(overlay);
state.onSting((event) => stings.onEvent(event));

const padPoller = new GamepadPoller();
const gameOverlay = gameCanvas
  ? new GameOverlay(gameCanvas, {
      onLiveFx: (fx) => state.setLiveFx(fx),
      onClearLiveFx: (immediate) => state.clearLiveFx(immediate),
      onBurst: (amp) => state.triggerLiveBurst(amp),
      onAction: (action) => bus.post({ t: 'gamepadAction', action }),
      onRumble: (strong, weak, durationMs, padIndex) => {
        if (!controllerSettings.haptics) return;
        if (lastLocalPadCount === 0) {
          bus.post({ t: 'gamepadRumble', strong, weak, durationMs, padIndex });
        } else {
          padPoller.rumble(controllerSettings.haptics, strong, weak, durationMs, padIndex);
        }
      },
    })
  : null;
padPoller.setOnDisconnect(() => gameOverlay?.onDisconnect());

function chooseClock(): void {
  if (originOffsetMs === null) {
    if (bestSample) offsetMs = bestSample.offset;
    return;
  }
  const trusted = !bestSample || Math.abs(originOffsetMs - bestSample.offset) <= bestSample.rtt / 2 + CLOCK_SLACK_MS;
  offsetMs = trusted ? originOffsetMs : bestSample!.offset;
  document.body.dataset.clock = trusted ? 'origin' : 'ping';
}

function controlOrigin(timeOrigin: unknown): void {
  if (typeof timeOrigin !== 'number' || !Number.isFinite(timeOrigin)) return;
  const next = performance.timeOrigin - timeOrigin;
  // A reloaded control page has a new time origin: old samples are void.
  if (originOffsetMs !== null && Math.abs(next - originOffsetMs) > 0.5) bestSample = null;
  originOffsetMs = next;
  chooseClock();
}

function setScenes(next: SceneSpec[]): void {
  scenes = next;
  state.onScenes(next);
  if (preloadStyle !== null) {
    renderer.setPreload(preloadScenes(next, preloadStyle));
    renderer.prioritizeScenes(
      preloadStyle ? next.filter((s) => s.enabled && (s.styles ?? []).includes(preloadStyle!)).map((s) => s.id) : [],
    );
  }
  // Start compiling now so the first cut to each scene does not wait.
  renderer.prepare(next);
}

/** Merge a source-free patch (toggle, slider reset) into the scene list. */
function patchScenes(patch: Array<Pick<SceneSpec, 'id' | 'enabled' | 'params'>>): void {
  const byId = new Map(patch.map((p) => [p.id, p]));
  const next: SceneSpec[] = [];
  for (const scene of scenes) {
    const p = byId.get(scene.id);
    next.push(p ? { ...scene, enabled: p.enabled, params: p.params } : scene);
  }
  setScenes(next);
}

function applyOutputSettings(s: OutputSettings): void {
  renderScale = s.renderScale;
  renderAuto = s.renderAuto !== false;
  fpsCap = typeof s.fpsCap === 'number' && s.fpsCap > 0 && Number.isFinite(s.fpsCap) ? s.fpsCap : defaultFpsCap(detectedGpuTier);
  const dedicated = useDedicatedVisuals(detectedGpuTier, s.dedicatedGpu === true);
  if (dedicated !== dedicatedGpu) {
    dedicatedGpu = dedicated;
    viewDpr = 0;
    renderer.lowPower = !dedicated;
    const limits = imageLimits(dedicated);
    renderer.setImageLimits(limits.maxBytes, limits.maxDim);
  }
}

function applyMod(msg: ModMsg): void {
  state.onMod(msg);
  const style = typeof msg.style === 'string' ? msg.style : undefined;
  if (style === preloadStyle) return;
  preloadStyle = style;
  renderer.setPreload(preloadScenes(scenes, style));
  renderer.prioritizeScenes(
    style ? scenes.filter((s) => s.enabled && (s.styles ?? []).includes(style)).map((s) => s.id) : [],
  );
}

function applySnapshot(msg: Extract<ChannelMessage, { t: 'snapshot' }>): void {
  controlOrigin(msg.timeOrigin);
  applyOutputSettings(msg.settings);
  if (!Array.isArray(msg.scenes)) return;
  setScenes(msg.scenes);
  state.onSettings({ ...msg.settings, flashSafety: msg.settings.flashSafety });
  if (msg.grid) {
    state.onGrid(msg.grid);
    lastGridAt = performance.now();
  }
  applyMod(msg.mod);
  state.onEnv(msg.env);
  state.restore(msg.visual);
  stings.setStings(Array.isArray(msg.stings) ? msg.stings : []);
  if (msg.stingCounts && typeof msg.stingCounts === 'object') stings.counts = msg.stingCounts;
  stings.setWeights(msg.stingWeights ?? {});
  applyQrOverlay(msg.qr);
  if (msg.controllerSettings) {
    controllerSettings = { ...msg.controllerSettings };
    gameOverlay?.setSettings(controllerSettings);
  }
  if (msg.controllerMode && gameOverlay && gameOverlay.activeMode !== msg.controllerMode) {
    gameOverlay.setMode(msg.controllerMode, false);
  }
  if (typeof msg.controllerHelp === 'boolean') {
    gameOverlay?.setHelpOpen(msg.controllerHelp, false);
  }
  snapshotSeen = true;
}

function onBusMessage(msg: ChannelMessage): void {
  switch (msg.t) {
    case 'pong': {
      if (
        typeof msg.t1 !== 'number' ||
        typeof msg.t2 !== 'number' ||
        !Number.isFinite(msg.t1) ||
        !Number.isFinite(msg.t2)
      ) {
        break;
      }
      const t3 = performance.now();
      const sample = { rtt: t3 - msg.t1, offset: msg.t2 - (msg.t1 + t3) / 2 };
      controlOrigin(msg.timeOrigin);
      if (!bestSample || sample.rtt <= bestSample.rtt) bestSample = sample;
      chooseClock();
      break;
    }
    case 'snapshot':
      applySnapshot(msg);
      break;
    case 'grid':
      state.onGrid(msg);
      lastGridAt = performance.now();
      break;
    case 'env':
      if (envAges.length < LATENCY_SAMPLES) envAges.push(performance.now() + offsetMs - msg.wallTime * 1000);
      state.onEnv(msg);
      break;
    case 'mod':
      applyMod(msg);
      break;
    case 'cue':
      state.onCue(msg);
      if (msg.cue.kind === 'cut') renderer.prepareCue(msg.cue.sceneId, msg.cue.fx);
      break;
    case 'scenes':
      setScenes(msg.scenes);
      break;
    case 'scenePatch':
      if (Array.isArray(msg.scenes)) patchScenes(msg.scenes);
      break;
    case 'sceneParam': {
      // Keep this window's copy of the default in step, so the next cut to
      // the scene starts from the slider too.
      const param = scenes.find((s) => s.id === msg.id)?.params[msg.index];
      if (param && Number.isFinite(msg.value)) param.default = msg.value;
      state.setSceneParam(msg.id, msg.index, msg.value);
      break;
    }
    case 'settings':
      applyOutputSettings(msg);
      state.onSettings({ ...msg, flashSafety: msg.flashSafety });
      break;
    case 'stings':
      stings.setStings(Array.isArray(msg.stings) ? msg.stings : []);
      break;
    case 'stingPatch':
      if (msg.patch && typeof msg.patch === 'object') stings.patch(msg.id, msg.patch);
      break;
    case 'stingFire':
      stings.fire(msg.id, msg.at, msg.period, msg.meter);
      break;
    case 'stingWeights':
      stings.setWeights(msg.weights ?? {});
      break;
    case 'qrOverlay':
      applyQrOverlay(msg.qr);
      break;
    case 'controllerSettings':
      controllerSettings = { ...msg.settings };
      gameOverlay?.setSettings(controllerSettings);
      break;
    case 'controllerMode':
      gameOverlay?.setMode(msg.mode, true);
      break;
    case 'controllerHelp':
      gameOverlay?.setHelpOpen(msg.on, false);
      if (msg.on) hideHint();
      break;
    case 'gamepadInput':
      if (msg.seq > remotePadsSeq) {
        remotePadsSeq = msg.seq;
        remotePads = Array.isArray(msg.pads) ? msg.pads : [];
        remotePadsAt = performance.now();
        remoteKeyboardTest = msg.keyboardTest === true;
        for (const pad of remotePads) {
          let pending = remotePendingEdges.get(pad.index);
          for (const btn of GAMEPAD_BUTTONS) {
            if (pad.pressed?.[btn]) {
              if (!pending) {
                pending = { pressed: emptyButtons(), released: emptyButtons() };
                remotePendingEdges.set(pad.index, pending);
              }
              pending.pressed[btn] = true;
            }
            if (pad.released?.[btn]) {
              if (!pending) {
                pending = { pressed: emptyButtons(), released: emptyButtons() };
                remotePendingEdges.set(pad.index, pending);
              }
              pending.released[btn] = true;
            }
          }
        }
      }
      break;
    case 'raise':
      if (msg.close && !snapshotSeen) window.close();
      else window.focus();
      break;
    case 'shutdown':
      // The control window went away: go dark and ask again until a new one answers.
      lastGridAt = Number.NEGATIVE_INFINITY;
      snapshotSeen = false;
      remotePads = [];
      remotePadsSeq = -1;
      remotePadsConsumedSeq = -1;
      remotePendingEdges.clear();
      lastLocalPadCount = 0;
      stings.clear();
      applyQrOverlay(undefined);
      gameOverlay?.reset();
      state.restore({ sceneId: 'nebula', blackout: true, strobe: null });
      break;
    default:
      break;
  }
}

bus.onMessage(onBusMessage);
liveBus.onMessage(onBusMessage);

let hintGone = false;
function hideHint(): void {
  if (hintGone) return;
  hintGone = true;
  hint.classList.add('gone');
}
window.setTimeout(hideHint, 6000);

bus.post({ t: 'ready' });
bus.post({ t: 'hello' });
window.addEventListener('pagehide', (event) => {
  // A page going into the back/forward cache comes back as it was.
  if (event.persisted) return;
  bus.post({ t: 'bye' });
  liveBus.close();
  renderer.dispose(true);
});

// The stage, not the canvas: the sting overlay has to come along.
stage.addEventListener('click', () => {
  hideHint();
  if (!document.fullscreenElement) void stage.requestFullscreen().catch(() => undefined);
});

if (!renderer.ok) {
  idle.textContent = 'auto vj - WebGL2 is not available in this window';
  idle.classList.add('visible');
}

function measureTick(now: number): void {
  const dt = lastTickAt > 0 ? now - lastTickAt : 0;
  lastTickAt = now;
  if (!(dt > 0) || dt > 250) return;
  tickDts.push(dt);
  if (tickDts.length > TICK_WINDOW) tickDts.shift();
  if (tickDts.length < 10) return;
  tickScratch.length = tickDts.length;
  for (let i = 0; i < tickDts.length; i++) tickScratch[i] = tickDts[i];
  tickScratch.sort((a, b) => a - b);
  displayMs = Math.min(50, Math.max(4, tickScratch[Math.floor(tickScratch.length * 0.1)]));
}

/** Whether a capped frame is due on this refresh; keeps an even cadence (3:2 for 24 on 60 Hz). */
function capAllows(now: number): boolean {
  if (fpsCap <= 0) return true;
  const interval = 1000 / fpsCap;
  if (now < capDueAt - CAP_SLACK_MS) return false;
  capDueAt = now - capDueAt > interval ? now + interval : capDueAt + interval;
  return true;
}

function loop(): void {
  const now = performance.now();
  measureTick(now);
  if (!capAllows(now)) {
    requestAnimationFrame(loop);
    return;
  }
  // Integrated GPUs otherwise queue 50-150 ms of frames; see gpuFramesInFlight.
  if (renderer.gpuInFlight(now) >= gpuFramesInFlight(dedicatedGpu === true)) {
    requestAnimationFrame(loop);
    return;
  }
  const dt = lastFrameAt > 0 ? now - lastFrameAt : 0;
  lastFrameAt = now;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = canvasDpr(detectedGpuTier, dedicatedGpu === true, w, h, window.devicePixelRatio || 1);
  if (w !== viewW || h !== viewH || dpr !== viewDpr) {
    viewW = w;
    viewH = h;
    viewDpr = dpr;
    renderer.resize(w, h, dpr);
    gameOverlay?.resize(w, h, dpr);
  }
  presentLeadMs = displayMs;
  const frame = state.frame();
  if (gameOverlay) {
    const localPads = padPoller.poll(controllerSettings.deadzone);
    lastLocalPadCount = localPads.length;
    const remoteFresh = now - remotePadsAt < 350 && remotePads.length > 0;
    if (!remoteFresh) remotePendingEdges.clear();
    let activePads: readonly NormalizedPad[] = localPads;
    if (
      remoteFresh &&
      (remoteKeyboardTest ||
        localPads.length === 0 ||
        (!document.hasFocus() && (remotePads.some((p) => p.hasActivity) || remotePendingEdges.size > 0)))
    ) {
      if (remotePadsConsumedSeq === remotePadsSeq && remotePendingEdges.size === 0) {
        activePads = remotePads.map((p) => ({ ...p, pressed: emptyButtons(), released: emptyButtons() }));
      } else {
        remotePadsConsumedSeq = remotePadsSeq;
        activePads = remotePads.map((p) => {
          const pending = remotePendingEdges.get(p.index);
          if (!pending) return { ...p, pressed: emptyButtons(), released: emptyButtons() };
          return { ...p, pressed: pending.pressed, released: pending.released, hasActivity: true };
        });
        remotePendingEdges.clear();
      }
    }
    gameOverlay.update(frame, activePads, now);
    if (gameOverlay.activeMode !== 'vj' || gameOverlay.isHelpOpen || activePads.some((p) => p.hasActivity)) hideHint();
    document.body.dataset.gameMode = gameOverlay.activeMode;
    document.body.dataset.helpOverlay = String(gameOverlay.isHelpOpen);
    document.body.dataset.pads = String(activePads.length);
  }
  scaler.configure(renderScale, renderAuto, fpsCap > 0 ? 1000 / fpsCap : 0);
  renderer.setSceneScale(
    scaler.update(
      { dtMs: dt, gpu: renderer.takeGpuTiming(), busy: frame.slotB !== null, scene: frame.slotB ? undefined : frame.slotA.id },
      now,
    ),
  );
  stings.update(frame);
  if (stings.activeCount > 0) hideHint();
  renderer.render(frame, scenes);
  gameOverlay?.draw(frame);
  if (gameOverlay) {
    const status = gameOverlay.getStatus(remoteKeyboardTest);
    const key = `${status.mode}|${status.switcherOpen}|${status.helpOpen}|${status.pads.length}|${status.score}|${status.keyboardTest}`;
    if (key !== lastControllerStatusKey || now - lastControllerStatusAt >= 250) {
      lastControllerStatusKey = key;
      lastControllerStatusAt = now;
      bus.post({ t: 'controllerStatus', status });
    }
  }
  // The read is asynchronous: a blocking one would stall the CPU on the GPU every sample.
  const palette = renderer.takeColors();
  if (palette && (!lastPalette || paletteDelta(palette, lastPalette) > SAMPLE_EPSILON)) {
    lastPalette = palette;
    bus.post({ t: 'colors', palette });
    document.body.dataset.colors = palette.map((c) => c.map((v) => v.toFixed(2)).join(',')).join(';');
  }
  if (now - lastSampleAt >= SAMPLE_MS) {
    lastSampleAt = now;
    renderer.requestColors();
  }
  renderer.flushFrame(now);
  if (now - probeAt >= PROBE_MS && !renderer.probing) {
    probeAt = now;
    renderer.probeFrameDone(now);
    window.setTimeout(pollProbe, PROBE_POLL_MS);
  }
  if (renderer.ok) idle.classList.toggle('visible', now - lastGridAt > 5000);
  fpsFrames++;
  if (now - fpsSince >= 1000) {
    bus.post({
      t: 'fps',
      value: Math.round((fpsFrames * 1000) / (now - fpsSince)),
      ok: renderer.ok,
      failed: renderer.failedScenes,
      scale: scaler.scale,
      gpuTimed: renderer.gpuTimed,
      refreshHz: Math.round(1000 / displayMs),
      warm: renderer.warm,
      gpuTier: detectedGpuTier,
      envAgeMs: median(envAges) ?? undefined,
      doneMs: median(doneTimes) ?? undefined,
      frameMs: displayMs,
    });
    envAges.length = 0;
    doneTimes.length = 0;
    fpsFrames = 0;
    fpsSince = now;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

function pollProbe(): void {
  const ms = renderer.pollFrameDone();
  if (ms !== null && doneTimes.length < LATENCY_SAMPLES) doneTimes.push(ms);
  if (renderer.probing) window.setTimeout(pollProbe, PROBE_POLL_MS);
}

function tick(): void {
  const now = performance.now();
  if (now - pingAt >= (now - startedAt < 4000 ? 250 : 5000)) {
    pingAt = now;
    bus.post({ t: 'ping', t1: now });
  }
  if (!snapshotSeen && now - helloAt >= 2000) {
    helloAt = now;
    bus.post({ t: 'hello' });
  }
  window.setTimeout(tick, 100);
}
tick();
