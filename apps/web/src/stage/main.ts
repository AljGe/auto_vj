/**
 * Headless-ish laptop Stage Mode host: runs audio capture, analysis worker,
 * Show Director, and bridge link with zero React HUD and zero preview WebGL.
 */

import { ControlEngine } from '../control/engine';
import './styles.css';

const engine = new ControlEngine();

// Never spin up live preview or thumbnail WebGL contexts in Stage Mode.
if (engine.store.get().settings.previews) {
  engine.applySettings({ previews: false });
}

const params = new URLSearchParams(window.location.search);
const tokenParam = params.get('token');
const sourceParam = params.get('source'); // 'mic' (default) | 'demo' | 'none'

function defaultBridgeUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host || '127.0.0.1:8787';
  const url = new URL(`${proto}//${host}/ws`);
  if (tokenParam) url.searchParams.set('token', tokenParam);
  return url.toString();
}

const elReady = document.getElementById('s-ready')!;
const elAudio = document.getElementById('s-audio')!;
const elOutput = document.getElementById('s-output')!;
const elBridge = document.getElementById('s-bridge')!;
const elScene = document.getElementById('s-scene')!;
const elVj = document.getElementById('s-vj')!;
const elError = document.getElementById('error')!;

let hostConnected = false;
let autoStarted = false;

async function refreshSessionDisplay(): Promise<void> {
  try {
    const url = new URL('/api/session', window.location.origin);
    if (tokenParam) url.searchParams.set('token', tokenParam);
    const res = await fetch(url);
    if (!res.ok) return;
    const data = (await res.json()) as { vjUrl?: string; vjCount?: number };
    if (data.vjUrl) elVj.textContent = data.vjUrl;
  } catch {
    // Bridge might still be starting; retried on next host connect.
  }
}

function renderStatus(): void {
  const s = engine.store.get();
  elReady.textContent = s.ready ? 'ready' : `loading ${Math.round(s.progress * 100)}%`;
  elReady.className = s.ready ? 'v ok' : 'v';

  const inputName = s.audioInputs.find((i) => i.id === s.audioInputId)?.label;
  elAudio.textContent =
    s.source === 'mic'
      ? `mic (${inputName || 'default'})`
      : s.source === 'none'
        ? s.sourceBusy
          ? 'starting...'
          : 'stopped'
        : s.source;
  elAudio.className = s.source !== 'none' ? 'v ok' : 'v warn';

  elOutput.textContent = s.output.connected
    ? `${s.output.fps} fps${s.output.scale ? ` · scale ${s.output.scale.toFixed(2)}` : ''}`
    : s.output.open
      ? 'opening...'
      : 'not open';
  elOutput.className = s.output.connected ? 'v ok' : 'v warn';

  elBridge.textContent = hostConnected ? 'connected (VJ remote ready)' : s.bridge.connected ? 'data only' : 'reconnecting...';
  elBridge.className = hostConnected ? 'v ok' : 'v warn';

  const bpm = s.grid && s.grid.bpm > 0 ? `${Math.round(s.grid.bpm)} BPM` : '-- BPM';
  const state = s.mod?.state ?? '--';
  elScene.textContent = `${s.liveScene ?? '--'} · ${state} · ${bpm}${s.blackout ? ' · BLACKOUT' : ''}`;

  if (s.error) {
    elError.textContent = s.error;
    elError.classList.add('visible');
  } else {
    elError.textContent = '';
    elError.classList.remove('visible');
  }
}

document.getElementById('btn-output')?.addEventListener('click', () => engine.openOutput());
document.getElementById('btn-mic')?.addEventListener('click', () => void engine.startMic());
document.getElementById('btn-demo')?.addEventListener('click', () => engine.startDemo());

engine.store.subscribe(() => {
  const s = engine.store.get();
  if (!autoStarted && s.ready) {
    autoStarted = true;
    if (sourceParam === 'demo') engine.startDemo();
    else if (sourceParam !== 'none') void engine.startMic();
  }
});

engine.setBridgeUrl(defaultBridgeUrl());
engine.connectBridge({
  autoReconnect: true,
  stageMode: true,
  onHostStatus: (connected) => {
    hostConnected = connected;
    if (connected) void refreshSessionDisplay();
    renderStatus();
  },
});

void engine.start().then(() => {
  if (params.get('noOutput') !== '1') engine.openOutput();
  void refreshSessionDisplay();
  renderStatus();
});

window.setInterval(renderStatus, 1000);
renderStatus();

(window as unknown as { __autovj?: ControlEngine }).__autovj = engine;
