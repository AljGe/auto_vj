import { describe, expect, it } from 'vitest';
import {
  ShowState,
  createShowroomPlayhead,
  showroomPlayback,
  showroomPlaybackRate,
  stateName,
  stepShowroomPlayhead,
  type SceneSpec,
  type StingEvent,
} from '../src/engine/showState';
import { detectParams } from '../src/importShaders';

const SCENES: SceneSpec[] = [
  { id: 'a', name: 'A', tags: ['GROOVE'], feedback: false, enabled: true, params: [], source: 'void mainImage(out vec4 c, in vec2 p){ c = vec4(1.0); }' },
  { id: 'b', name: 'B', tags: ['DROP'], feedback: false, enabled: true, params: [], source: 'void mainImage(out vec4 c, in vec2 p){ c = vec4(0.5); }' },
];

const GRID = {
  type: 'grid' as const,
  beat: true,
  detected: true,
  downbeat: false,
  beatWall: 10,
  period: 0.5,
  meter: 4,
  barAnchorWall: 10,
  beatIndex: 0,
  barIndex: 0,
  bpm: 120,
  locked: true,
  freeRunning: false,
  confidence: 1,
};

function rig() {
  let now = 0;
  const state = new ShowState(() => now);
  state.onScenes(SCENES);
  state.onSettings({ renderScale: 1, calibrationFlash: false, visualOffsetMs: 0 });
  state.onGrid(GRID);
  return {
    state,
    setNow: (v: number) => {
      now = v;
    },
    frame: (v: number) => {
      now = v;
      return state.frame();
    },
  };
}

describe('ShowState', () => {
  it('applies cues in time order, once each', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10.3, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0 } });
    r.state.onCue({ type: 'cue', at: 10.7, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    const f1 = r.frame(10.2);
    expect(f1.slotA.id).toBe('b');
    const f2 = r.frame(10.4);
    expect(f2.slotA.id).toBe('a');
    const timeAfter = f2.slotA.time;
    const f3 = r.frame(10.5);
    expect(f3.slotA.id).toBe('a');
    expect(f3.slotA.time).toBeGreaterThan(timeAfter);
    const f4 = r.frame(10.8);
    expect(f4.slotA.id).toBe('a');
  });

  it('applies a late flash with its decay already advanced, and still cuts', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10.0, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0 } });
    r.state.onCue({ type: 'cue', at: 10.0, cue: { kind: 'flash', amp: 1 } });
    const f = r.frame(10.04);
    expect(f.slotA.id).toBe('b');
    expect(f.flash).toBeCloseTo(Math.exp(-0.04 / 0.12), 5);
    expect(f.flashBorder).toBe(false);
  });

  it('drops a flash only once it has decayed away', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10.0, cue: { kind: 'flash', amp: 1 } });
    expect(r.frame(10.7).flash).toBe(0);
    expect(r.frame(10.71).flash).toBe(0);
  });

  it('keeps a drop flash when a calibration border flash follows it', () => {
    const r = rig();
    r.state.onSettings({ renderScale: 1, calibrationFlash: true, visualOffsetMs: 0 });
    r.state.onCue({ type: 'cue', at: 10.0, cue: { kind: 'flash', amp: 1 } });
    r.state.onCue({ type: 'cue', at: 10.0, cue: { kind: 'flash', amp: 0.5, border: true } });
    const f = r.frame(10.01);
    expect(f.flashBorder).toBe(false);
    expect(f.flash).toBeGreaterThan(0.9);
    const later = r.frame(10.9);
    expect(later.flash).toBeLessThan(0.001);
    r.state.onCue({ type: 'cue', at: 11.0, cue: { kind: 'flash', amp: 0.5, border: true } });
    const border = r.frame(11.0);
    expect(border.flashBorder).toBe(true);
    expect(border.flash).toBeCloseTo(0.5, 5);
  });

  it('fires uBeat on the beat frame and decays below 0.1 within 300 ms', () => {
    const r = rig();
    const onBeat = r.frame(10.0);
    expect(onBeat.beat).toBeCloseTo(1, 5);
    const later = r.frame(10.3);
    expect(later.beat).toBeLessThan(0.1);
  });

  it('wraps the beat and bar phase exactly on the grid', () => {
    const r = rig();
    const at = r.frame(10 + 5 * 0.5);
    expect(at.beatPhase).toBeCloseTo(0, 6);
    const justBefore = r.frame(10 + 5 * 0.5 - 1e-6);
    expect(justBefore.beatPhase).toBeGreaterThan(0.9999);
    const bar = r.frame(10 + 4 * 0.5);
    expect(bar.barPhase).toBeCloseTo(0, 6);
  });

  function strobeEdges(r: ReturnType<typeof rig>, start: number, end: number) {
    let previous = r.frame(start).strobe;
    const rising: number[] = [];
    const all: number[] = [];
    for (let t = start + 0.001; t <= end; t += 0.001) {
      const value = r.frame(t).strobe;
      if (value !== previous) {
        all.push(t);
        if (value === 1) rising.push(t);
      }
      previous = value;
    }
    return { rising, all };
  }

  it('quantises the strobe to a power-of-two subdivision at or below maxHz', () => {
    const r = rig();
    // Applied although it is a second late: a strobe is a state, not a one-shot.
    r.state.onCue({ type: 'cue', at: 9, cue: { kind: 'strobe', on: true, subdivision: 16, maxHz: 3 } });
    expect(r.frame(10).strobeHz).toBeCloseTo(2, 6);
    const { rising, all } = strobeEdges(r, 10.2, 14.2);
    expect(rising.length).toBe(8);
    // An even pattern straight through the beat wraps: no short cycles.
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThan(0.24);
    for (let i = 1; i < rising.length; i++) expect(rising[i] - rising[i - 1]).toBeCloseTo(0.5, 2);
  });

  it('picks the fastest allowed subdivision when flash safety is off', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'strobe', on: true, subdivision: 8, maxHz: 8 } });
    expect(r.frame(10).strobeHz).toBeCloseTo(8, 6);
    const { rising } = strobeEdges(r, 10.2, 12.2);
    expect(rising.length).toBe(16);
  });

  it('strobes every second or fourth beat when one per beat is too fast', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'strobe', on: true, subdivision: 4, maxHz: 1.5 } });
    expect(r.frame(10).strobeHz).toBeCloseTo(1, 6);
    const two = strobeEdges(r, 10.2, 14.2).rising;
    expect(two.length).toBe(4);
    for (let i = 1; i < two.length; i++) expect(two[i] - two[i - 1]).toBeCloseTo(1, 2);

    r.state.onCue({ type: 'cue', at: 14.3, cue: { kind: 'strobe', on: true, subdivision: 4, maxHz: 0.6 } });
    expect(r.frame(14.3).strobeHz).toBeCloseTo(0.5, 6);
    const four = strobeEdges(r, 14.4, 22.4).rising;
    expect(four.length).toBe(4);

    r.state.onCue({ type: 'cue', at: 22.5, cue: { kind: 'strobe', on: true, subdivision: 4, maxHz: 0.1 } });
    const none = r.frame(22.5);
    expect(none.strobeHz).toBe(0);
    expect(none.strobe).toBe(1);
  });

  it('honours a musical rate below one flash per beat', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'strobe', on: true, subdivision: 0.5, maxHz: 3 } });
    // The rig runs at 120 BPM: every second beat is 1 Hz, every fourth 0.5 Hz.
    expect(r.frame(10).strobeHz).toBeCloseTo(1, 6);
    expect(strobeEdges(r, 10.2, 14.2).rising.length).toBe(4);
    r.state.onCue({ type: 'cue', at: 14.3, cue: { kind: 'strobe', on: true, subdivision: 0.25, maxHz: 3 } });
    expect(r.frame(14.3).strobeHz).toBeCloseTo(0.5, 6);
  });

  it('survives a non-finite subdivision', () => {
    const r = rig();
    r.state.onCue({
      type: 'cue',
      at: 10,
      cue: { kind: 'strobe', on: true, subdivision: Number.POSITIVE_INFINITY as never, maxHz: 3 },
    });
    expect(r.frame(10).strobeHz).toBeLessThanOrEqual(3);
  });

  it('never exceeds maxHz when the tempo jumps mid-strobe', () => {
    const r = rig();
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'strobe', on: true, subdivision: 2, maxHz: 3 } });
    let previous = r.frame(10).strobe;
    const rising: number[] = [];
    for (let t = 10.001; t <= 14; t += 0.001) {
      // Hostile grid: re-anchored every 130 ms so a naive phase would retrigger.
      const k = Math.floor((t - 10) / 0.13);
      r.state.onGrid({ ...GRID, beatWall: 10 + k * 0.13, barAnchorWall: 10 + k * 0.13, beatIndex: k });
      const value = r.frame(t).strobe;
      if (value === 1 && previous === 0) rising.push(t);
      previous = value;
    }
    for (let i = 1; i < rising.length; i++) expect(rising[i] - rising[i - 1]).toBeGreaterThanOrEqual(0.9 / 3 - 1e-6);
  });

  it('completes a crossfade and promotes slot B', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    r.frame(10.01);
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'b', transition: 'xfade', xfadeMs: 400 } });
    const start = r.frame(10.1);
    expect(start.slotB?.id).toBe('b');
    expect(start.mix).toBeCloseTo(0, 5);
    const middle = r.frame(10.3);
    expect(middle.mix).toBeGreaterThan(0.4);
    expect(middle.mix).toBeLessThan(0.6);
    const done = r.frame(10.55);
    expect(done.slotB).toBeNull();
    expect(done.slotA.id).toBe('b');
    expect(done.mix).toBe(1);
  });

  it('scales post bloom by the scene, blending across a crossfade', () => {
    const r = rig();
    r.state.onScenes([...SCENES, { ...SCENES[1], id: 'flat', bloom: 0 }]);
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    const full = r.frame(10.01).bloom;
    expect(full).toBeGreaterThan(0.1);
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'flat', transition: 'xfade', xfadeMs: 400 } });
    r.frame(10.1);
    const middle = r.frame(10.3);
    expect(middle.bloom).toBeGreaterThan(0.2 * full);
    expect(middle.bloom).toBeLessThan(0.8 * full);
    expect(r.frame(10.55).bloom).toBe(0);
  });

  it('trims exposure by the scene, blending across a crossfade', () => {
    const r = rig();
    r.state.onScenes([...SCENES, { ...SCENES[1], id: 'bright', exposure: 2 }]);
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    expect(r.frame(10.01).exposure).toBe(1);
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'bright', transition: 'xfade', xfadeMs: 400 } });
    r.frame(10.1);
    const middle = r.frame(10.3).exposure;
    expect(middle).toBeGreaterThan(1.2);
    expect(middle).toBeLessThan(1.8);
    expect(r.frame(10.55).exposure).toBe(2);
  });

  it('carries the transition effect while slot B runs, and none after', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    r.frame(10.01);
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'b', transition: 'xfade', xfadeMs: 400, fx: 'cube' } });
    expect(r.frame(10.2).fx).toBe('cube');
    expect(r.frame(10.6).fx).toBe('');
    r.state.onCue({ type: 'cue', at: 10.7, cue: { kind: 'cut', sceneId: 'a', transition: 'xfade', xfadeMs: 400 } });
    expect(r.frame(10.8).fx).toBe('');
  });

  it('ramps blackout and restores visual state', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10, cue: { kind: 'blackout', on: true } });
    const halfway = r.frame(10.075);
    expect(halfway.blackout).toBeGreaterThan(0);
    expect(halfway.blackout).toBeLessThan(1);
    const full = r.frame(10.2);
    expect(full.blackout).toBe(1);
    r.state.restore({ sceneId: 'b', blackout: false, strobe: null });
    const restored = r.frame(10.3);
    expect(restored.slotA.id).toBe('b');
    expect(restored.blackout).toBe(0);
  });

  it('freezes the rate params at scene start', () => {
    const r = rig();
    const withParams = (a: number): SceneSpec[] => [
      { ...SCENES[0], params: [{ label: 'A', min: 0, max: 1, step: 0.01, default: a }] },
      SCENES[1],
    ];
    r.state.onScenes(withParams(0.2));
    r.state.restore({ sceneId: 'a', blackout: false, strobe: null });
    expect(r.frame(10).slotA.rateParams[0]).toBe(0.2);

    r.state.setSceneParam('a', 0, 0.9);
    const live = r.frame(10.1).slotA;
    expect(live.params[0]).toBe(0.9);
    expect(live.rateParams[0]).toBe(0.2);

    // The control persists the slider as the scene's default; the frozen copy waits for a cut.
    r.state.onScenes(withParams(0.9));
    expect(r.frame(10.2).slotA.rateParams[0]).toBe(0.2);

    r.state.onCue({ type: 'cue', at: 10.3, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0 } });
    r.frame(10.4);
    r.state.onCue({ type: 'cue', at: 10.5, cue: { kind: 'cut', sceneId: 'a', transition: 'hard', xfadeMs: 0 } });
    const back = r.frame(10.6).slotA;
    expect(back.params[0]).toBe(0.9);
    expect(back.rateParams[0]).toBe(0.9);
  });

  it('drops queued cues and envelopes on restore', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10.5, cue: { kind: 'flash', amp: 1 } });
    r.state.onEnv({ type: 'env', wallTime: 10.5, kick: 1, snare: 0, mid: 0, air: 0, energy: 1 });
    r.state.restore({ sceneId: 'b', blackout: false, strobe: null });
    const f = r.frame(10.6);
    expect(f.flash).toBe(0);
    expect(f.kick).toBe(0);
    expect(f.section).toBe(0);
    expect(f.sinceDrop).toBe(1e4);
  });

  it('holds envelopes until their wall time plus the visual offset', () => {
    const r = rig();
    r.state.onSettings({ renderScale: 1, calibrationFlash: false, visualOffsetMs: 100 });
    r.frame(10);
    r.setNow(10.0);
    r.state.onEnv({ type: 'env', wallTime: 10.02, kick: 1, snare: 0, mid: 0, air: 0, energy: 1 });
    expect(r.frame(10.05).kick).toBe(0);
    expect(r.frame(10.11).kick).toBe(0);
    expect(r.frame(10.125).kick).toBeGreaterThan(0);
    expect(r.frame(10.2).kick).toBeGreaterThan(0.99);
  });

  it('keeps a transient peak that falls between two frames at 24 fps', () => {
    const r = rig();
    r.frame(10);
    r.setNow(10.0);
    // ~172 Hz envelopes: a kick peaks at 10.012 and has decayed by the next 24 fps frame at 10.042.
    for (let i = 1; i <= 7; i++) {
      const t = 10 + i * 0.0058;
      const peak = Math.exp(-(((t - 10.012) / 0.006) ** 2));
      r.state.onEnv({ type: 'env', wallTime: t, kick: peak, snare: peak, mid: peak, air: peak, energy: 0 });
    }
    const f = r.frame(10.042);
    expect(f.kick).toBeGreaterThan(0.9);
    expect(f.snare).toBeGreaterThan(0.9);
    expect(f.air).toBeGreaterThan(0.9);
    // Sustained bands follow the newest sample.
    expect(f.mid).toBeLessThan(0.01);
  });

  it('applies an envelope immediately when its wall time is missing, stale or implausible', () => {
    for (const wallTime of [0, Number.NaN, 9.5, 500]) {
      const r = rig();
      r.frame(10);
      r.state.onEnv({ type: 'env', wallTime, kick: 1, snare: 0, mid: 0, air: 0, energy: 1 });
      expect(r.frame(10.05).kick).toBeGreaterThan(0.99);
    }
  });

  it('bounds the envelope queue', () => {
    const r = rig();
    r.frame(10);
    for (let i = 0; i < 2000; i++) {
      r.state.onEnv({ type: 'env', wallTime: 10.5 + i * 1e-4, kick: i / 2000, snare: 0, mid: 0, air: 0, energy: 0 });
    }
    const queue = (r.state as unknown as { envQueue: unknown[] }).envQueue;
    expect(queue.length).toBeLessThanOrEqual(256);
    expect(r.frame(11).kick).toBeGreaterThan(0.9);
  });

  it('bounds the cue queue and keeps the newest cues', () => {
    const r = rig();
    r.frame(10);
    for (let i = 0; i < 2000; i++) {
      r.state.onCue({ type: 'cue', at: 10.5 + i * 1e-4, cue: { kind: 'flash', amp: i / 2000 } });
    }
    const queue = (r.state as unknown as { cues: { cue: { amp: number } }[] }).cues;
    expect(queue.length).toBeLessThanOrEqual(512);
    // The oldest go first: the newest cue is still queued, the first one is gone.
    expect(queue[queue.length - 1].cue.amp).toBeCloseTo(1999 / 2000, 6);
    expect(queue[0].cue.amp).toBeGreaterThan(1000 / 2000);
  });

  it('smooths energy over ~0.2 s and peak-holds the kick', () => {
    const r = rig();
    r.frame(10);
    r.state.onEnv({ type: 'env', wallTime: 0, kick: 1, snare: 0, mid: 0, air: 0, energy: 1 });
    const early = r.frame(10.016);
    expect(early.energy).toBeLessThan(0.1);
    expect(early.kick).toBeGreaterThan(0.8);
    expect(r.frame(10.2).energy).toBeCloseTo(1 - Math.exp(-1), 1);
    r.state.onEnv({ type: 'env', wallTime: 0, kick: 0, snare: 0, mid: 0, air: 0, energy: 1 });
    const released = r.frame(10.3);
    expect(released.kick).toBeLessThan(0.01);
    expect(released.kickPulse).toBeGreaterThan(0.5);
    for (let t = 10.4; t < 11.5; t += 0.1) r.frame(t);
    expect(r.frame(11.5).kickPulse).toBeLessThan(0.01);
  });

  it('integrates flow and rise so a changing rate never makes motion jump', () => {
    const r = rig();
    r.frame(10);
    r.state.onEnv({ type: 'env', wallTime: 0, kick: 0, snare: 0, mid: 0, air: 0, energy: 0.2 });
    let previous = r.frame(10.01);
    let prevPhase = previous.slotA.time + 3 * previous.slotA.flow;
    for (let i = 2; i <= 3000; i++) {
      if (i === 1500) {
        r.state.onEnv({ type: 'env', wallTime: 0, kick: 0, snare: 0, mid: 0, air: 0, energy: 1 });
        r.state.onMod({ type: 'mod', state: 'BUILDUP', tension: 1, zoom: 1, contrast: 1, saturation: 1, bloom: 1, palette: [] });
      }
      const f = r.frame(10 + i * 0.01);
      const phase = f.slotA.time + 3 * f.slotA.flow;
      // Speed is 1 + 3 * energy <= 4, so one 10 ms frame moves at most 0.04.
      expect(phase - prevPhase).toBeGreaterThan(0);
      expect(phase - prevPhase).toBeLessThanOrEqual(0.04 + 1e-9);
      prevPhase = phase;
      previous = f;
    }
    expect(previous.slotA.flow).toBeGreaterThan(0.2 * 15 + 1 * 14);
    expect(previous.slotA.rise).toBeGreaterThan(14);
    expect(previous.slotA.rise).toBeLessThan(15);
  });

  it('restarts the integrals with the scene', () => {
    const r = rig();
    r.frame(10);
    r.state.onEnv({ type: 'env', wallTime: 0, kick: 0, snare: 0, mid: 0, air: 0, energy: 1 });
    r.frame(12);
    const before = r.frame(12.1);
    const serial = before.slotA.serial;
    expect(before.slotA.flow).toBeGreaterThan(0);
    r.state.onCue({ type: 'cue', at: 12.1, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0 } });
    const after = r.frame(12.11);
    expect(after.slotA.flow).toBeLessThan(0.02);
    expect(after.slotA.time).toBeCloseTo(0.01, 6);
    expect(after.slotA.serial).not.toBe(serial);
  });

  it('counts beats and bars continuously and never backwards', () => {
    const r = rig();
    let last = r.frame(10);
    expect(last.beatTime).toBeCloseTo(0, 6);
    for (let i = 1; i <= 4000; i++) {
      const t = 10 + i * 0.004;
      const beat = Math.floor((t + 0.03 - 10) / 0.5);
      // Each beat's grid message lands 30 ms early, like the real tracker.
      r.state.onGrid({
        ...GRID,
        beatWall: 10 + beat * 0.5,
        beatIndex: beat,
        barIndex: Math.floor(beat / 4),
        barAnchorWall: 10 + Math.floor(beat / 4) * 2,
      });
      const f = r.frame(t);
      const beatTime = f.beatTime;
      expect(beatTime).toBeGreaterThanOrEqual(last.beatTime);
      expect(beatTime - (t - 10) / 0.5).toBeCloseTo(0, 6);
      expect(f.barTime - (t - 10) / 2).toBeCloseTo(0, 6);
      expect(f.bar).toBe(Math.floor((t - 10) / 2 + 1e-9));
      last = { ...f };
    }
  });

  it('absorbs a renumbered or nudged grid without stepping back', () => {
    const r = rig();
    r.frame(10);
    const before = r.frame(13.2).beatTime;
    expect(before).toBeCloseTo(6.4, 6);
    // Tracker re-locks: index restarts and the phase moves 40 ms.
    r.state.onGrid({ ...GRID, beatWall: 13.04, barAnchorWall: 13.04, beatIndex: 0, barIndex: 0 });
    let previous = before;
    for (let i = 1; i <= 200; i++) {
      const f = r.frame(13.2 + i * 0.005);
      expect(f.beatTime).toBeGreaterThanOrEqual(previous);
      expect(f.beatTime - previous).toBeLessThan(0.02);
      previous = f.beatTime;
    }
    // The phase has converged on the new grid; the count kept its integer run.
    const f = r.frame(14.2);
    expect(f.beatTime - Math.floor(f.beatTime)).toBeCloseTo(f.beatPhase, 3);
    expect(f.beatTime).toBeGreaterThan(8);
  });

  it('derives the phrase phase from the grid, or from eight bars without it', () => {
    const r = rig();
    expect(r.frame(10 + 2 * 3).phrasePhase).toBeCloseTo(3 / 8, 6);
    r.state.onGrid({ ...GRID, beatWall: 16, barAnchorWall: 16, beatIndex: 12, barIndex: 3, phraseBar: 5, phraseLen: 16 });
    expect(r.frame(16).phrasePhase).toBeCloseTo(5 / 16, 6);
    expect(r.frame(17).phrasePhase).toBeCloseTo(5.5 / 16, 6);
  });

  it('tracks PEAK, the time in the section and the time since the drop', () => {
    const r = rig();
    const mod = { type: 'mod' as const, tension: 0, zoom: 1, contrast: 1, saturation: 1, bloom: 1, palette: [] };
    expect(r.frame(10).sinceDrop).toBeGreaterThanOrEqual(1e4);
    r.state.onMod({ ...mod, state: 'DROP' });
    expect(r.frame(10.5).state).toBe(3);
    r.state.onMod({ ...mod, state: 'PEAK' });
    const peak = r.frame(12);
    expect(peak.state).toBe(5);
    expect(stateName(peak.state)).toBe('PEAK');
    expect(peak.sinceDrop).toBeCloseTo(2, 6);
    expect(peak.section).toBeCloseTo(1.5, 6);
    r.state.onMod({ ...mod, state: 'PEAK' });
    expect(r.frame(13).section).toBeCloseTo(2.5, 6);
  });

  it('delivers stings on time to listeners and in the frame', () => {
    const r = rig();
    const seen: StingEvent[] = [];
    const off = r.state.onSting((e) => seen.push(e));
    r.state.onCue({ type: 'cue', at: 10.5, cue: { kind: 'sting', trigger: 'drop', period: 0.5, meter: 4 } });
    expect(r.frame(10.4).lastSting).toBeNull();
    expect(seen).toHaveLength(0);
    const f = r.frame(10.52);
    expect(seen).toEqual([{ trigger: 'drop', at: 10.5, period: 0.5, meter: 4 }]);
    expect(f.lastSting).toEqual(seen[0]);
    r.frame(10.6);
    expect(seen).toHaveLength(1);
    off();
    r.state.onCue({ type: 'cue', at: 10.7, cue: { kind: 'sting', trigger: 'phrase', period: 0.5, meter: 4 } });
    expect(r.frame(10.8).lastSting?.trigger).toBe('phrase');
    expect(seen).toHaveLength(1);
  });

  it('follows a changed slider default on the live slot but keeps untouched live values', () => {
    const r = rig();
    const withParams = (a: number, b: number): SceneSpec[] => [
      {
        ...SCENES[0],
        params: [
          { label: 'A', min: 0, max: 1, step: 0.01, default: a },
          { label: 'B', min: 0, max: 1, step: 0.01, default: b },
        ],
      },
      SCENES[1],
    ];
    r.state.onScenes(withParams(0.2, 0.3));
    r.state.restore({ sceneId: 'a', blackout: false, strobe: null });
    expect(r.frame(10).slotA.params.slice(0, 2)).toEqual([0.2, 0.3]);
    r.state.setSceneParam('a', 1, 0.9);
    r.state.onScenes(withParams(0.7, 0.3));
    expect(r.frame(10.1).slotA.params.slice(0, 2)).toEqual([0.7, 0.9]);
    r.state.onScenes(withParams(0.7, 0.3));
    expect(r.frame(10.2).slotA.params.slice(0, 2)).toEqual([0.7, 0.9]);
  });

  it('routes sliders to uParams[N] when a param carries an index', () => {
    const r = rig();
    const scenes: SceneSpec[] = [
      { ...SCENES[0], params: detectParams('uniform float uParam5;\nuniform float uParam2;') },
      SCENES[1],
    ];
    scenes[0].params[1].default = 0.8;
    r.state.onScenes(scenes);
    r.state.restore({ sceneId: 'a', blackout: false, strobe: null });
    const f = r.frame(10);
    expect(f.slotA.params[2]).toBe(0.5);
    expect(f.slotA.params[5]).toBe(0.8);
    r.state.setSceneParam('a', 0, 0.1);
    expect(r.frame(10.1).slotA.params[2]).toBe(0.1);
    expect(r.frame(10.1).slotA.params[0]).toBe(0.5);
  });

  it('keeps the slot identity through a crossfade and gives each slot its own seed', () => {
    const r = rig();
    r.frame(10);
    const oldCam = [...r.frame(10.05).slotA.cam];
    r.state.onCue({ type: 'cue', at: 10.1, cue: { kind: 'cut', sceneId: 'b', transition: 'xfade', xfadeMs: 400 } });
    const fading = r.frame(10.2);
    expect(fading.slotA.cam).toEqual(oldCam);
    expect(fading.cam).toEqual(oldCam);
    const serial = fading.slotB!.serial;
    expect(serial).not.toBe(fading.slotA.serial);
    r.frame(10.4);
    const done = r.frame(10.6);
    expect(done.slotA.serial).toBe(serial);
    expect(done.slotA.time).toBeCloseTo(0.5, 6);
    expect(r.state.visual.sceneId).toBe('b');
  });

  it('does not allocate a new palette per frame', () => {
    const r = rig();
    const a = r.frame(10).palette;
    r.state.onMod({
      type: 'mod',
      state: 'GROOVE',
      tension: 0,
      zoom: 1,
      contrast: 1,
      saturation: 1,
      bloom: 1,
      palette: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1, 1, 1],
      ],
    });
    const b = r.frame(13).palette;
    expect(b).toBe(a);
    expect(b[0]).toEqual([1, 0, 0]);
  });

  it('counts down to a forecast drop and ramps the anticipation up to it', () => {
    const r = rig();
    const MOD = { type: 'mod' as const, state: 'BUILDUP' as const, tension: 0.8, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7, palette: [] };
    r.frame(10);
    expect(r.frame(10.01).anticipation).toBe(0);
    // The drop is forecast 16 beats (4 bars) after t = 10.
    r.state.onMod({ ...MOD, dropAt: 18, dropConf: 0.9 });
    let previous = -1;
    for (let t = 10.05; t < 18; t += 0.05) {
      const f = r.frame(t);
      expect(f.dropIn).toBeCloseTo((18 - t) / 0.5, 5);
      expect(f.anticipation).toBeGreaterThanOrEqual(previous);
      previous = f.anticipation;
    }
    expect(previous).toBeGreaterThan(0.85);
    const after = r.frame(18.05);
    expect(after.anticipation).toBe(0);
    expect(after.dropConf).toBe(0);
  });

  it('lets go of a withdrawn forecast at once', () => {
    const r = rig();
    const MOD = { type: 'mod' as const, state: 'BUILDUP' as const, tension: 0.8, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7, palette: [] };
    r.frame(10);
    r.state.onMod({ ...MOD, dropAt: 12, dropConf: 0.9 });
    for (let t = 10.05; t < 11.5; t += 0.05) r.frame(t);
    expect(r.frame(11.5).anticipation).toBeGreaterThan(0.3);
    r.state.onMod({ ...MOD, dropConf: 0 });
    const f = r.frame(11.55);
    expect(f.anticipation).toBe(0);
    expect(f.dropIn).toBe(64);
  });
  it('raises one countin two bars before a confident forecast drop', () => {
    const r = rig();
    const MOD = { type: 'mod' as const, state: 'BUILDUP' as const, tension: 0.8, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7, palette: [] };
    const events: StingEvent[] = [];
    r.state.onSting((e) => events.push(e));
    r.state.onSettings({ renderScale: 1, calibrationFlash: false, visualOffsetMs: 40 });
    r.frame(10);
    r.state.onMod({ ...MOD, dropAt: 26, dropConf: 0.9, world: 'dark' });
    for (let t = 10.02; t < 22; t += 0.02) r.frame(t);
    expect(events).toEqual([]);
    // 2 bars = 8 beats = 4 s before the drop, visual offset included
    for (let t = 22; t < 26.04; t += 0.02) r.frame(t);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ trigger: 'countin', period: 0.5, meter: 4, world: 'dark' });
    expect(events[0].at).toBeCloseTo(22.04, 6);
    // a forecast nudged by less than a beat is the same drop; one a bar later is a new one
    r.state.onMod({ ...MOD, dropAt: 30.2, dropConf: 0.9 });
    for (let t = 26.06; t < 27; t += 0.02) r.frame(t);
    expect(events).toHaveLength(2);
    expect(events[1].world).toBeUndefined();
    r.state.onMod({ ...MOD, dropAt: 30.4, dropConf: 0.9 });
    for (let t = 27; t < 28; t += 0.02) r.frame(t);
    expect(events).toHaveLength(2);
  });

  it('raises no countin on a weak forecast', () => {
    const r = rig();
    const MOD = { type: 'mod' as const, state: 'BUILDUP' as const, tension: 0.3, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7, palette: [] };
    const events: StingEvent[] = [];
    r.state.onSting((e) => events.push(e));
    r.frame(10);
    r.state.onMod({ ...MOD, dropAt: 14, dropConf: 0.3 });
    for (let t = 10.02; t < 14.2; t += 0.02) r.frame(t);
    expect(events).toEqual([]);
  });
  it('plays the effect of a dressed hard cut over the beat after it', () => {
    const r = rig();
    r.frame(10);
    r.state.onCue({ type: 'cue', at: 10.2, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0, fx: 'blowout', cross: 'light' } });
    const f = r.frame(10.25);
    expect(f.slotB?.id).toBe('b');
    expect(f.fx).toBe('blowout');
    expect(f.mix).toBeCloseTo(0.1, 6); // 0.05 s of a 0.5 s beat
    expect(r.frame(10.71).slotA.id).toBe('b');
    expect(r.frame(10.72).slotB).toBeNull();
  });

  it('whites out towards a forecast drop on the dark side only, and lets go gently', () => {
    const MOD = { type: 'mod' as const, state: 'BUILDUP' as const, tension: 0.8, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7, palette: [] };
    const run = (world?: 'light' | 'dark') => {
      const r = rig();
      r.frame(10);
      r.state.onMod({ ...MOD, dropAt: 18, dropConf: 0.9, world });
      let f = r.frame(10);
      for (let t = 10.02; t < 17.99; t += 0.02) f = r.frame(t);
      return { r, f };
    };
    expect(run('light').f.whiteout).toBe(0);
    expect(run().f.whiteout).toBe(0);
    const { r, f } = run('dark');
    expect(f.whiteout).toBeGreaterThan(0.7);
    // the drop: the light side and no forecast; the white falls away over frames, not at once
    r.state.onMod({ ...MOD, state: 'DROP', world: 'light' });
    const after = r.frame(18.01).whiteout;
    expect(after).toBeGreaterThan(0.6 * f.whiteout);
    let t = 18.01;
    while (r.frame((t += 0.02)).whiteout > 0.05) expect(t).toBeLessThan(19.5);
  });

  it('derives identical cam seeds across two ShowState instances and restores cam and sinceDrop', () => {
    const preview = rig();
    const output = rig();
    preview.frame(10);
    output.frame(10);
    const cut = { type: 'cue' as const, at: 12.345, cue: { kind: 'cut' as const, sceneId: 'b', transition: 'hard' as const, xfadeMs: 0 } };
    preview.state.onCue(cut);
    output.state.onCue(cut);
    const pf = preview.frame(12.4);
    const of = output.frame(12.4);
    expect(pf.slotA.cam).toEqual(of.slotA.cam);
    expect(pf.cam).toEqual(of.cam);

    // Cutting to the same scene at a later time yields a fresh seed.
    preview.state.onCue({ type: 'cue', at: 20.5, cue: { kind: 'cut', sceneId: 'b', transition: 'hard', xfadeMs: 0 } });
    const later = preview.frame(20.6);
    expect(later.slotA.cam).not.toEqual(of.slotA.cam);

    // Mid-scene output open via restore(visual) preserves both cam and sinceDrop.
    preview.state.onMod({ type: 'mod', state: 'DROP', tension: 0, zoom: 1, contrast: 1, saturation: 1, bloom: 1, palette: [] });
    preview.frame(21.0);
    preview.frame(23.5);
    const pfDrop = preview.frame(23.5);
    const lateOutput = rig();
    lateOutput.state.restore(preview.state.visual);
    const lf = lateOutput.frame(23.5);
    expect(lf.slotA.cam).toEqual(pfDrop.slotA.cam);
    expect(lf.sinceDrop).toBeCloseTo(pfDrop.sinceDrop, 6);
    expect(lf.sinceDrop).toBeGreaterThan(2);
    expect(lf.sinceDrop).toBeLessThan(4);
  });

  it('speed-ramps showroom playback: slows down in calm sections and surges to 1.8x+ on drops and kicks', () => {
    expect(showroomPlaybackRate({ sinceDrop: 10, kickPulse: 0, energy: 0, tension: 0 })).toBeCloseTo(0.4, 5);
    expect(showroomPlaybackRate({ sinceDrop: 10, kickPulse: 0, energy: 0, tension: 0, state: 0 })).toBeCloseTo(0.25, 5);
    expect(showroomPlaybackRate({ sinceDrop: 0.05, kickPulse: 0, energy: 0.5, tension: 0 })).toBeCloseTo(1.8, 5);
    expect(showroomPlaybackRate({ sinceDrop: 0.19, kickPulse: 0, energy: 0.5, tension: 0 })).toBeCloseTo(1.8, 5);
    expect(showroomPlaybackRate({ sinceDrop: 0.5, kickPulse: 0, energy: 0.5, tension: 0 })).toBeLessThan(0.55);
    expect(showroomPlaybackRate({ sinceDrop: 10, kickPulse: 1, energy: 1, tension: 0 })).toBeCloseTo(1.8, 5);
    expect(showroomPlaybackRate({ sinceDrop: 0.05, kickPulse: 0, energy: 1, tension: 0, state: 3 })).toBeCloseTo(2.05, 5);
  });

  it('triggers beat slow-downs, speed-ups, and musical reverse play via showroomPlayback', () => {
    const base = { sinceDrop: 10, kickPulse: 0, energy: 0.7, tension: 0.2, snare: 0 };
    // Smooth fast -> slow -> fast -> slow wave across beatTime.
    const fast0 = showroomPlayback({ ...base, beatTime: 0.0 }, 0.8, 0);
    const slow1 = showroomPlayback({ ...base, beatTime: 1.0 }, 0.8, 0);
    const fast2 = showroomPlayback({ ...base, beatTime: 2.0 }, 0.8, 0);
    const slow3 = showroomPlayback({ ...base, beatTime: 3.0 }, 0.8, 0);
    expect(fast0.rate).toBeGreaterThan(2.4);
    expect(slow1.rate).toBeLessThan(0.22);
    expect(fast2.rate).toBeGreaterThan(2.4);
    expect(slow3.rate).toBeLessThan(0.22);
    // Reverse=0 stays strictly forward; Reverse=0.55 reverses on phrase turnarounds, snares, and cooldowns, never on the drop.
    expect(showroomPlayback({ ...base, state: 4 }, 0.75, 0).reverse).toBe(false);
    expect(showroomPlayback({ ...base, state: 4 }, 0.75, 0.55).rate).toBeLessThan(0);
    expect(showroomPlayback({ ...base, bar: 3, barPhase: 0.6 }, 0.75, 0.55).rate).toBeLessThan(0);
    expect(showroomPlayback({ ...base, snare: 0.8 }, 0.75, 0.55).rate).toBeLessThan(0);
    expect(showroomPlayback({ ...base, sinceDrop: 0.08, state: 3 }, 0.75, 0.95).rate).toBeGreaterThan(1.5);
  });

  it('executes the pickup-whip to beat-1-landing Velocity Zoom cycle in wrap (360°) and bounce (180°) modes', () => {
    const duration = 8;
    const barSec = 2.0; // 120 BPM (period 0.5, meter 4)
    const dt = 1 / 60;
    const ph = createShowroomPlayhead(0.16);

    const stepAtBarPos = (
      stateObj: ReturnType<typeof createShowroomPlayhead>,
      barPos: number,
      mode: 'wrap' | 'bounce',
      opts: { sinceDrop?: number; state?: number; energy?: number; tension?: number; rev?: number } = {},
    ) => {
      const bar = Math.floor(barPos);
      const barPhase = barPos - bar;
      const now = barPos * barSec;
      stepShowroomPlayhead(
        stateObj,
        dt,
        duration,
        {
          now,
          sinceDrop: opts.sinceDrop ?? 5,
          kickPulse: 0,
          energy: opts.energy ?? 0.75,
          tension: opts.tension ?? 0.2,
          snare: 0,
          state: opts.state ?? 1,
          bar,
          barPhase,
          beatTime: now / 0.5,
          period: 0.5,
          meter: 4,
        },
        0.8,
        opts.rev ?? 0.55,
        mode,
      );
    };

    // Bar 0 Beats 1..3 (0.00..0.70 bars): Hero Front ultra-slow-mo valley.
    for (let s = 1; s <= 80; s++) stepAtBarPos(ph, s / 120, 'bounce');
    expect(ph.landmark).toBe(0);
    expect(Math.abs(ph.rate)).toBeLessThan(0.3);

    // Pickup 1 (0.70..1.00 bars): sharp Bezier forward whip Front -> 180° Rear, landing ON Bar 1 Beat 1.
    let peakFwd = 0;
    for (let s = 81; s <= 120; s++) {
      stepAtBarPos(ph, s / 120, 'bounce');
      peakFwd = Math.max(peakFwd, ph.rate);
    }
    expect(peakFwd).toBeGreaterThan(8.0);
    expect(ph.time).toBeGreaterThan(duration * 0.8);

    // Bar 1 Beats 1..3 (1.00..1.70 bars): instant slow-mo valley ON Bar 1 Beat 1.
    for (let s = 121; s <= 190; s++) stepAtBarPos(ph, s / 120, 'bounce');
    expect(ph.landmark).toBe(2);
    expect(Math.abs(ph.rate)).toBeLessThan(0.3);

    // Pickup 2 (1.70..2.00 bars): boomerang reverse whip Rear -> Hero Front, landing ON Bar 2 Beat 1.
    let peakRev = 0;
    for (let s = 191; s <= 240; s++) {
      stepAtBarPos(ph, s / 120, 'bounce');
      peakRev = Math.min(peakRev, ph.rate);
    }
    expect(peakRev).toBeLessThan(-8.0);
    expect(ph.time).toBeLessThan(duration * 0.2);

    // Pickup 3 (2.70..3.00 bars): whip onto 90° side profile, landing ON Bar 3 Beat 1.
    for (let s = 241; s <= 360; s++) stepAtBarPos(ph, s / 120, 'bounce');
    expect(Math.abs(ph.time - duration * 0.5)).toBeLessThan(1.0);

    // Pickup 4 (3.68..4.00 bars): turnaround whip back to Hero Front for next Bar 0 Beat 1.
    for (let s = 361; s <= 479; s++) stepAtBarPos(ph, s / 120, 'bounce');
    expect(ph.time).toBeLessThan(duration * 0.2);

    // Drop immediately fires a hyper-velocity drop whip on bar 0.
    const dropPh = createShowroomPlayhead(0.2);
    let peakDrop = 0;
    for (let s = 1; s <= 42; s++) {
      stepAtBarPos(dropPh, s / 120, 'bounce', { sinceDrop: s < 6 ? 0.05 : 5, state: 3 });
      peakDrop = Math.max(peakDrop, dropPh.rate);
    }
    expect(peakDrop).toBeGreaterThan(10.0);

    // Calm AMBIENT stays in smooth slow-mo glide without whipping.
    const calm = createShowroomPlayhead(1.0);
    for (let i = 0; i < 120; i++) {
      stepAtBarPos(calm, i / 120, 'bounce', { state: 0, energy: 0.15 });
      expect(Math.abs(calm.rate)).toBeLessThan(0.5);
      expect(calm.time).toBeGreaterThanOrEqual(0);
      expect(calm.time).toBeLessThanOrEqual(duration);
    }

    // Wrap mode with Rewind=0 stays strictly non-negative throughout the entire 4-bar cycle.
    const fwd = createShowroomPlayhead(0.25);
    for (let i = 0; i < 480; i++) {
      stepAtBarPos(fwd, i / 120, 'wrap', { rev: 0 });
      expect(fwd.rate).toBeGreaterThanOrEqual(0);
    }

    // Snout mode (C-infinity smooth pendulum on the real 16.043s Flow clip):
    // Zero sudden velocity jumps: silky slow-mo right across the 0.5x Snout (~8.0s) on Beat 1,
    // accelerating smoothly along a bell curve out to Side #2 (~15.5s), reversing weightlessly through 0,
    // sweeping smoothly back into the Snout on Bar 2 Beat 1, and alternating to Side #1 (~0.5s).
    const snoutDur = 16.043;
    const sn = createShowroomPlayhead(snoutDur * 0.5);
    const stepSnout = (barPos: number) => {
      const bar = Math.floor(barPos);
      const barPhase = barPos - bar;
      const now = barPos * barSec;
      stepShowroomPlayhead(
        sn,
        dt,
        snoutDur,
        { now, sinceDrop: 5, kickPulse: 0, energy: 0.75, tension: 0.2, snare: 0, state: 1, bar, barPhase, beatTime: now / 0.5, period: 0.5, meter: 4 },
        0.85,
        0.5,
        'snout',
      );
    };
    let maxRateJump = 0;
    let prevRate = 0;
    let maxTime = 0;
    let minTime = snoutDur;
    let snPeakFwd = 0;
    let snPeakRev = 0;
    let snoutSlowRate = 99;
    for (let s = 1; s <= 480; s++) {
      stepSnout(s / 120);
      if (s > 10) maxRateJump = Math.max(maxRateJump, Math.abs(sn.rate - prevRate));
      prevRate = sn.rate;
      maxTime = Math.max(maxTime, sn.time);
      minTime = Math.min(minTime, sn.time);
      snPeakFwd = Math.max(snPeakFwd, sn.rate);
      snPeakRev = Math.min(snPeakRev, sn.rate);
      if (Math.abs(sn.time - snoutDur * 0.5) < 0.25) snoutSlowRate = Math.min(snoutSlowRate, Math.abs(sn.rate));
    }
    // Smooth acceleration with zero harsh jumps between 60Hz frames.
    expect(maxRateJump).toBeLessThan(1.5);
    // Reaches both side profiles cleanly (~0.5s and ~15.5s).
    expect(maxTime).toBeGreaterThan(snoutDur * 0.92);
    expect(minTime).toBeLessThan(snoutDur * 0.08);
    // Clear speed-ramp contrast: silky slow-mo on the snout (<0.8x) vs fast liquid sweeps (>5x both ways).
    expect(snoutSlowRate).toBeLessThan(0.8);
    expect(snPeakFwd).toBeGreaterThan(5.0);
    expect(snPeakRev).toBeLessThan(-5.0);
  });

  it('keeps inter-frame kick/snare/air peaks on the immediate (zero-offset) envelope path', () => {
    const r = rig();
    r.frame(10);
    // Three 5.8 ms quanta arrive before the next frame with visualOffsetMs = 0 (lead <= 0):
    // middle quantum carries the transient peak, last quantum has decayed.
    r.state.onEnv({ type: 'env', wallTime: 9.985, kick: 0.1, snare: 0.05, mid: 0.2, air: 0.1, energy: 0.4 });
    r.state.onEnv({ type: 'env', wallTime: 9.991, kick: 0.95, snare: 0.85, mid: 0.3, air: 0.9, energy: 0.5 });
    r.state.onEnv({ type: 'env', wallTime: 9.997, kick: 0.2, snare: 0.1, mid: 0.6, air: 0.15, energy: 0.7 });
    const f = r.frame(10.016);
    expect(f.kick).toBeGreaterThan(0.75);
    expect(f.snare).toBeGreaterThan(0.65);
    expect(f.air).toBeGreaterThan(0.7);
    // Subsequent quiet frame decays cleanly once the peak is consumed.
    r.state.onEnv({ type: 'env', wallTime: 10.02, kick: 0.05, snare: 0.05, mid: 0.2, air: 0.05, energy: 0.3 });
    const next = r.frame(10.04);
    expect(next.kick).toBeLessThan(0.25);
  });

  it('eases liveFx smoothly toward targets, decays bursts, and auto-zeros after disconnect timeout', () => {
    const r = rig();
    const initial = r.frame(10);
    expect(initial.liveFx.active).toBe(false);
    expect(initial.liveFx.kaleido).toBe(0);

    r.setNow(10);
    r.state.onSettings({ renderScale: 1, calibrationFlash: false, visualOffsetMs: 0, flashSafety: true });
    r.state.setLiveFx({
      panX: 0.8,
      kaleido: 1,
      kaleidoSides: 8,
      hueShift: -0.5,
      glitch: 0.9,
      bloomBoost: 0.7,
      gameDim: 0.8,
    });
    r.state.triggerLiveBurst(0.8);
    const active = r.frame(10.1);
    expect(active.liveFx.active).toBe(true);
    expect(active.liveFx.panX).toBeGreaterThan(0.5);
    expect(active.liveFx.kaleido).toBeGreaterThan(0.7);
    expect(active.liveFx.kaleidoSides).toBe(8);
    expect(active.liveFx.gameDim).toBeGreaterThan(0.5);
    expect(active.liveFx.burst).toBeGreaterThan(0.3);
    expect(active.liveFx.burst).toBeLessThan(0.8);
    expect(active.flashSafety).toBe(true);

    // Without further setLiveFx heartbeats, timeout clears targets and springs back to neutral.
    for (let t = 10.2; t <= 13.0; t += 0.1) r.frame(t);
    const settled = r.frame(13.1);
    expect(settled.liveFx.active).toBe(false);
    expect(settled.liveFx.panX).toBe(0);
    expect(settled.liveFx.kaleido).toBe(0);
    expect(settled.liveFx.gameDim).toBe(0);
    expect(settled.liveFx.burst).toBe(0);
  });
});
