/**
 * Low-latency envelope worker: receives raw 22.05 kHz audio quanta straight from
 * the AudioWorklet over a dedicated MessagePort, runs BandEnvelopes (~0.02 ms)
 * without ever blocking on ONNX model inference, and posts `env` messages
 * directly to the output window over BroadcastChannel('autovj-live').
 */

import { BandEnvelopes, ContextWallClock } from '@autovj/core';

const SAMPLE_RATE = 22050;
const MAX_GAP = Math.round(0.2 * SAMPLE_RATE);
const ENERGY_TAU = 0.25;

type ControlToEnvWorker =
  | { type: 'init'; port: MessagePort; timeOrigin?: number }
  | { type: 'reset' }
  | { type: 'demo'; on: boolean };

const scope = self as unknown as { onmessage: ((e: MessageEvent) => void) | null };
const liveChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('autovj-live') : null;
const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('autovj-env-sync') : null;

const envelopes = new BandEnvelopes(SAMPLE_RATE);
const wall = new ContextWallClock();

let clockSkewMs = 0;
let origin = 0;
let basePos = 0;
let nextPos = 0;
let streamOpen = false;
let demoOn = false;
let energy = 0;
let energyTarget = 0;
let hasEnergySync = false;

function nowMs(): number {
  return performance.now() + clockSkewMs;
}

function resetStream(clearOrigin = false): void {
  envelopes.reset();
  wall.reset();
  streamOpen = false;
  basePos = 0;
  nextPos = 0;
  energy = 0;
  energyTarget = 0;
  hasEnergySync = false;
  if (clearOrigin) origin = 0;
}

if (syncChannel) {
  syncChannel.onmessage = (event: MessageEvent) => {
    const d = event.data as { type?: string; value?: number } | null;
    if (d && d.type === 'energy' && typeof d.value === 'number' && Number.isFinite(d.value)) {
      energyTarget = d.value;
      hasEnergySync = true;
    }
  };
}

function onQuantum(samples: Float32Array, samplePos: number): void {
  if (demoOn) return;
  if (streamOpen && (samplePos < nextPos || samplePos - nextPos > MAX_GAP)) {
    resetStream(false);
  }
  if (!streamOpen) {
    streamOpen = true;
    basePos = samplePos;
  }
  nextPos = samplePos + samples.length;
  const local = samplePos - basePos;
  const endContext = origin + (local + samples.length) / SAMPLE_RATE;
  wall.onQuantum(endContext, nowMs());
  envelopes.push(samples);
  const v = envelopes.value;
  const target = hasEnergySync ? energyTarget : Math.min(1, v.rms * 3.5);
  energy += (target - energy) * (1 - Math.exp(-samples.length / SAMPLE_RATE / ENERGY_TAU));
  liveChannel?.postMessage({
    t: 'env',
    type: 'env',
    wallTime: wall.wall(endContext),
    kick: v.kick,
    snare: v.snare,
    mid: v.mid,
    air: v.air,
    energy,
  });
}

scope.onmessage = (event: MessageEvent<ControlToEnvWorker>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'init': {
      if (typeof msg.timeOrigin === 'number') clockSkewMs = performance.timeOrigin - msg.timeOrigin;
      const port = msg.port;
      port.onmessage = (ev: MessageEvent) => {
        const data = ev.data as { type: string; samples?: Float32Array; pos?: number; contextTime?: number };
        if (data.type === 'origin' && typeof data.contextTime === 'number') {
          if (streamOpen) resetStream(false);
          origin = data.contextTime;
          return;
        }
        if (data.type === 'q' && data.samples && typeof data.pos === 'number') {
          onQuantum(data.samples, data.pos);
        }
      };
      port.start();
      break;
    }
    case 'reset':
      resetStream(false);
      break;
    case 'demo':
      demoOn = msg.on;
      if (demoOn) resetStream(false);
      break;
    default:
      break;
  }
};
