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
 */

import { ChannelBus } from '../control/bus';
import type { ChannelMessage } from '../control/bus';
import { RenderScaleController, Renderer, ShowState } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import { StingLayer } from '../stings/layer';

const stage = document.getElementById('stage') as HTMLDivElement;
const canvas = document.getElementById('show') as HTMLCanvasElement;
const overlay = document.getElementById('stings') as HTMLDivElement;
const idle = document.getElementById('idle') as HTMLDivElement;
const hint = document.getElementById('hint') as HTMLDivElement;

/** Slack on top of half a round trip before the timeOrigin offset is distrusted (ms). */
const CLOCK_SLACK_MS = 2;

const bus = new ChannelBus();
/** Control-page performance.now() minus this page's, in ms. */
let offsetMs = 0;
let originOffsetMs: number | null = null;
let bestSample: { rtt: number; offset: number } | null = null;
let scenes: SceneSpec[] = [];
let renderScale = 1;
let renderAuto = true;
let lastFrameAt = 0;
let lastGridAt = Number.NEGATIVE_INFINITY;
let snapshotSeen = false;
let fpsFrames = 0;
let fpsSince = performance.now();
let helloAt = 0;
let pingAt = 0;
const startedAt = performance.now();

const state = new ShowState(() => (performance.now() + offsetMs) / 1000);
const renderer = new Renderer(canvas);
const scaler = new RenderScaleController();
const stings = new StingLayer(overlay);
state.onSting((event) => stings.onEvent(event));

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
  // Start compiling now so the first cut to each scene does not wait.
  renderer.prepare(next);
}

function applySnapshot(msg: Extract<ChannelMessage, { t: 'snapshot' }>): void {
  controlOrigin(msg.timeOrigin);
  renderScale = msg.settings.renderScale;
  renderAuto = msg.settings.renderAuto !== false;
  setScenes(msg.scenes);
  state.onSettings(msg.settings);
  if (msg.grid) {
    state.onGrid(msg.grid);
    lastGridAt = performance.now();
  }
  state.onMod(msg.mod);
  state.onEnv(msg.env);
  state.restore(msg.visual);
  stings.setStings(Array.isArray(msg.stings) ? msg.stings : []);
  if (msg.stingCounts && typeof msg.stingCounts === 'object') stings.counts = msg.stingCounts;
  snapshotSeen = true;
}

bus.onMessage((msg) => {
  switch (msg.t) {
    case 'pong': {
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
      state.onEnv(msg);
      break;
    case 'mod':
      state.onMod(msg);
      break;
    case 'cue':
      state.onCue(msg);
      break;
    case 'scenes':
      setScenes(msg.scenes);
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
      renderScale = msg.renderScale;
      renderAuto = msg.renderAuto !== false;
      state.onSettings(msg);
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
    case 'shutdown':
      // The control window went away: go dark and ask again until a new one answers.
      lastGridAt = Number.NEGATIVE_INFINITY;
      snapshotSeen = false;
      stings.clear();
      state.restore({ sceneId: 'nebula', blackout: true, strobe: null });
      break;
    default:
      break;
  }
});

bus.post({ t: 'ready' });
bus.post({ t: 'hello' });
window.addEventListener('pagehide', () => bus.post({ t: 'bye' }));

// The stage, not the canvas: the sting overlay has to come along.
stage.addEventListener('click', () => {
  hint.classList.add('gone');
  if (!document.fullscreenElement) void stage.requestFullscreen().catch(() => undefined);
});

if (!renderer.ok) {
  idle.textContent = 'auto vj - WebGL2 is not available in this window';
  idle.classList.add('visible');
}

function loop(): void {
  const now = performance.now();
  const dt = lastFrameAt > 0 ? now - lastFrameAt : 0;
  lastFrameAt = now;
  renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  const frame = state.frame();
  scaler.configure(renderScale, renderAuto);
  renderer.setSceneScale(scaler.update({ dtMs: dt, gpu: renderer.takeGpuTiming(), busy: frame.slotB !== null }, now));
  stings.update(frame);
  renderer.render(frame, scenes);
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
    });
    fpsFrames = 0;
    fpsSince = now;
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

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
