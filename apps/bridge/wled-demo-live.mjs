#!/usr/bin/env node
/**
 * Drives a WLED bar with the same 124 BPM arrangement as wled-demo.html.
 * Usage: node apps/bridge/wled-demo-live.mjs [host]
 */
import { createSocket } from 'node:dgram';
import { WledSink, detectWled } from './dist/wled.js';

const host = process.argv[2] ?? '192.168.1.141';
const BPM = 124;
const PERIOD = 60000 / BPM;
const METER = 4;
const BARS_PER_SECTION = 2;
const BEATS_PER_SECTION = BARS_PER_SECTION * METER;

const SECTIONS = [
  { state: 'GROOVE', style: 'warehouse', scene: 'tunnel', fx: 'wipe',
    tension: 0.3, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7,
    palette: [[0.5, 0.02, 0.05], [0.9, 0.05, 0.1], [1.0, 0.2, 0.1], [1.0, 0.6, 0.2]] },
  { state: 'BUILDUP', style: 'extinct', scene: 'horizon', fx: 'glitch',
    tension: 0.8, zoom: 1.05, contrast: 1.1, saturation: 0.9, bloom: 1.1,
    palette: [[0.02, 0.1, 0.4], [0.05, 0.4, 0.9], [0.2, 0.8, 1.0], [0.8, 0.95, 1.0]] },
  { state: 'DROP', style: 'warehouse', scene: 'laser-fans', fx: 'flash',
    tension: 0.5, zoom: 1.1, contrast: 1.25, saturation: 1.3, bloom: 1.5,
    palette: [[0.4, 0.0, 0.0], [0.9, 0.1, 0.05], [1.0, 0.5, 0.1], [1.0, 0.95, 0.8]] },
  { state: 'PEAK', style: 'fossil-record', scene: 'memphis', fx: 'slices',
    tension: 0.4, zoom: 1.03, contrast: 1.15, saturation: 1.2, bloom: 1.15,
    palette: [[0.4, 0.0, 0.3], [0.9, 0.1, 0.6], [1.0, 0.4, 0.8], [1.0, 0.8, 0.95]] },
  { state: 'COOLDOWN', style: 'light-lab', scene: 'deep', fx: 'dissolve',
    tension: 0.2, zoom: 1, contrast: 1, saturation: 0.9, bloom: 0.8,
    palette: [[0.02, 0.05, 0.2], [0.05, 0.2, 0.5], [0.2, 0.5, 0.9], [0.7, 0.9, 1.0]] },
];

const device = await detectWled(host);
if (!device) {
  console.error(`WLED not reachable at ${host}`);
  process.exit(1);
}
console.log(`WLED ${host}: ${device.leds} LEDs, UDP ${device.udpPort}`);

const socket = createSocket('udp4');
socket.on('error', (err) => console.error('socket:', err.message));
const sink = new WledSink({
  leds: device.leds,
  fps: 40,
  send: (packet) =>
    socket.send(packet, device.udpPort, host, (err) => {
      if (err) console.error('send:', err.message);
    }),
});
sink.start();

let beatIndex = 0;
let nextBeat = 0;
let sectionIndex = 0;
let sectionBeat = 0;
let kick = 0;
let snare = 0;
let last = performance.now();
const start = last;

function applySection(index) {
  const s = SECTIONS[index % SECTIONS.length];
  const now = performance.now();
  sink.handle({
    t: 'mod', state: s.state, tension: s.tension, palette: s.palette,
    zoom: s.zoom, contrast: s.contrast, saturation: s.saturation, bloom: s.bloom,
  }, now);
  sink.handle({
    t: 'cue', leadMs: 0, name: 'cut', detail: s.scene, scene: s.scene,
    style: s.style, fx: s.fx, transition: 'xfade',
  }, now);
  console.log(`${s.state} / ${s.style} / ${s.fx}`);
}

function beat(now) {
  const inBar = beatIndex % METER;
  sink.handle({
    t: 'beat', leadMs: 0, bpm: BPM, beatIndex,
    barIndex: Math.floor(beatIndex / METER), downbeat: inBar === 0, meter: METER,
  }, now);
  kick = inBar === 0 || inBar === 2 ? 1 : 0;
  snare = inBar === 1 || inBar === 3 ? 0.8 : 0;
  beatIndex += 1;
  sectionBeat += 1;
  if (sectionBeat >= BEATS_PER_SECTION) {
    sectionBeat = 0;
    sectionIndex += 1;
    applySection(sectionIndex);
  }
}

applySection(0);
const timer = setInterval(() => {
  const now = performance.now();
  while (now - start >= nextBeat) {
    beat(now);
    nextBeat += PERIOD;
  }
  const dt = Math.min(100, now - last);
  last = now;
  const decay = Math.exp(-dt / 120);
  kick *= decay;
  snare *= decay;
  const mid = 0.45 + 0.15 * Math.sin(now / 900);
  const air = 0.25 + 0.15 * Math.sin(now / 1300 + 1);
  sink.handle({ t: 'env', kick, snare, mid, air }, now);
}, 10);

function shutdown() {
  clearInterval(timer);
  sink.close();
  socket.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
