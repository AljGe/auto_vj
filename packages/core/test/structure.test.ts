import { describe, expect, it } from 'vitest';
import { StructureFeatures, type BeatFeatures } from '../src/features/structure';

const FPS = 50;
const BEAT_FRAMES = 23; // ~128 BPM at 50 fps
const PERIOD = BEAT_FRAMES / FPS;

interface BeatSpec {
  level: number; // linear RMS
  lowRatio: number;
  centroid: number;
  flatness: number;
  roll: number; // snare-band onsets in the beat
  kick: boolean;
}

function runBeats(structure: StructureFeatures, beats: BeatSpec[], startBeat = 0): BeatFeatures[] {
  const out: BeatFeatures[] = [];
  let t = startBeat * BEAT_FRAMES;
  for (const b of beats) {
    for (let f = 0; f < BEAT_FRAMES; f++) {
      const rollOnset = b.roll > 0 && f % Math.max(1, Math.floor(BEAT_FRAMES / b.roll)) === 0 && f / Math.floor(BEAT_FRAMES / b.roll) < b.roll;
      structure.onFrame(
        t / FPS,
        { rms: 0 },
        { centroid: b.centroid, flatness: b.flatness, onset: f === 0, level: b.level, lowRatio: b.lowRatio, rollOnset },
      );
      if (b.kick && f === 0) structure.noteKick();
      t++;
    }
    out.push(structure.onBeat(t / FPS, PERIOD));
  }
  return out;
}

const groove = (n: number): BeatSpec[] =>
  Array.from({ length: n }, (_, i) => ({
    level: 0.1,
    lowRatio: 0.8,
    centroid: i % 2 === 1 ? 0.5 : 0.3,
    flatness: 0.4,
    roll: i % 2 === 1 ? 2 : 1,
    kick: true,
  }));

/** Eight-bar build: kick out, low end swept away, riser and a snare roll doubling every two bars. */
const build = (n = 32): BeatSpec[] =>
  Array.from({ length: n }, (_, i) => {
    const p = i / n;
    return {
      level: 0.05 * 10 ** ((6 * p) / 20),
      lowRatio: 0.8 * (1 - p) ** 2,
      centroid: 0.35 + 0.5 * p,
      flatness: 0.4 + 0.4 * p,
      roll: [1, 2, 4, 8][Math.min(3, Math.floor(i / 8))],
      kick: false,
    };
  });

const drop = (n: number): BeatSpec[] =>
  Array.from({ length: n }, () => ({ level: 0.2, lowRatio: 0.85, centroid: 0.4, flatness: 0.5, roll: 2, kick: true }));

describe('StructureFeatures', () => {
  it('keeps loudness relative to the recent range', () => {
    const structure = new StructureFeatures();
    const quiet = { level: 0.002, lowRatio: 0.5, centroid: 0.3, flatness: 0.2, roll: 0, kick: false };
    const beats = runBeats(structure, [...Array(16).fill(quiet), ...Array(8).fill({ ...quiet, level: 0.02 })]);
    expect(beats[7].levelDb).toBeCloseTo(-54, 0);
    expect(beats[7].loud).toBeLessThan(0.2);
    expect(beats[23].levelDb).toBeCloseTo(-34, 0);
    expect(beats[23].loud).toBeGreaterThan(0.9);
  });

  it('prefers the spectral frame level and falls back to the envelope RMS', () => {
    const structure = new StructureFeatures();
    for (let f = 0; f < BEAT_FRAMES; f++) {
      structure.onFrame(f / FPS, { rms: 0.001 }, { centroid: 0.3, flatness: 0.2, onset: false, level: 0.1, lowRatio: 0.25 });
    }
    const withLevel = structure.onBeat(1, PERIOD);
    expect(withLevel.levelDb).toBeCloseTo(-20, 1);
    expect(withLevel.lowRatio).toBeCloseTo(0.25, 5);
    for (let f = 0; f < BEAT_FRAMES; f++) {
      structure.onFrame(1 + f / FPS, { rms: 0.01 }, { centroid: 0.3, flatness: 0.2, onset: false });
    }
    expect(structure.onBeat(2, PERIOD).levelDb).toBeCloseTo(-40, 1);
  });

  it('reports kick presence per beat', () => {
    const structure = new StructureFeatures();
    const [a, b] = runBeats(structure, [groove(1)[0], { ...groove(1)[0], kick: false }]);
    expect(a.kickPresent).toBe(true);
    expect(b.kickPresent).toBe(false);
  });

  it('carries a kick that lands just before the beat call into the next beat', () => {
    const structure = new StructureFeatures();
    const frame = { centroid: 0.3, flatness: 0.2, onset: false, level: 0.1, lowRatio: 0.5 };
    for (let f = 0; f < BEAT_FRAMES; f++) {
      if (f === BEAT_FRAMES - 1) structure.noteKick();
      structure.onFrame(f / FPS, { rms: 0 }, frame);
    }
    expect(structure.onBeat(PERIOD, PERIOD).kickPresent).toBe(false);
    for (let f = 0; f < BEAT_FRAMES; f++) structure.onFrame(PERIOD + f / FPS, { rms: 0 }, frame);
    expect(structure.onBeat(2 * PERIOD, PERIOD).kickPresent).toBe(true);
    for (let f = 0; f < BEAT_FRAMES; f++) structure.onFrame(2 * PERIOD + f / FPS, { rms: 0 }, frame);
    expect(structure.onBeat(3 * PERIOD, PERIOD).kickPresent).toBe(false);
  });

  it('reports the roll rate in onsets per beat', () => {
    const structure = new StructureFeatures();
    const beats = runBeats(structure, Array(4).fill({ ...groove(1)[0], roll: 4 }));
    expect(beats[3].rollRate).toBeCloseTo(4, 1);
  });

  it('stays calm through a steady groove and when a denser groove enters', () => {
    const structure = new StructureFeatures();
    const sparse = groove(32);
    const dense = groove(48).map((b) => ({ ...b, level: 0.16, centroid: b.centroid + 0.25, flatness: 0.7, roll: 4 }));
    const beats = runBeats(structure, [...sparse, ...dense]);
    expect(Math.max(...beats.map((b) => b.tension))).toBeLessThan(0.4);
  });

  it('raises tension early in a build, never lets it sag and releases on the drop', () => {
    const structure = new StructureFeatures();
    runBeats(structure, groove(32));
    const beats = runBeats(structure, build(), 32);
    const tension = beats.map((b) => b.tension);
    const first = tension.findIndex((t) => t >= 0.6);
    expect(first).toBeGreaterThanOrEqual(0);
    // The staged-rise guard needs two four-beat blocks above the baseline first.
    expect(first).toBeLessThanOrEqual(16);
    for (let i = first + 1; i < tension.length; i++) {
      expect(tension[i]).toBeGreaterThanOrEqual(tension[i - 1] - 0.02);
    }
    expect(tension[tension.length - 1]).toBeGreaterThan(0.9);
    expect(beats[31].lift).toBeGreaterThan(0.8);
    expect(beats[20].rise).toBeGreaterThan(0.5);
    expect(beats.some((b) => b.lowReturn)).toBe(false);

    const after = runBeats(structure, drop(8), 64);
    expect(after[0].lowReturn).toBe(true);
    expect(after[1].tension).toBeLessThan(0.4);
    expect(after[3].tension).toBeLessThan(0.15);
    expect(after.slice(1).some((b) => b.lowReturn)).toBe(false);
  });

  it('holds tension through a short pre-drop gap but lets go when the music stops', () => {
    const structure = new StructureFeatures();
    runBeats(structure, groove(32));
    runBeats(structure, build(), 32);
    const gap = { level: 0.02, lowRatio: 0.02, centroid: 0.9, flatness: 0.8, roll: 0, kick: false };
    const held = runBeats(structure, [gap, gap], 64);
    expect(held[1].tension).toBeGreaterThan(0.8);

    const silent = { level: 0, lowRatio: 0, centroid: 0, flatness: 0, roll: 0, kick: false };
    const stopped = runBeats(structure, Array(3).fill(silent), 66);
    expect(stopped[1].tension).toBeLessThan(0.4);
    expect(stopped[2].tension).toBeLessThan(0.2);
  });

  it('does not take a sparse kick pattern for the low end returning', () => {
    const structure = new StructureFeatures();
    const halfTime = Array.from({ length: 32 }, (_, i) => ({
      level: 0.1,
      lowRatio: i % 4 === 0 ? 0.9 : 0.4,
      centroid: 0.4,
      flatness: 0.5,
      roll: 2,
      kick: i % 4 === 0,
    }));
    const beats = runBeats(structure, halfTime);
    expect(beats.slice(8).some((b) => b.lowReturn)).toBe(false);
  });
});
