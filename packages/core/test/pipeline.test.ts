import { describe, expect, it } from 'vitest';
import { type CueMsg } from '../src/director/types';
import { fixturePath, readJson } from './helpers';
import { fMeasure, ofKind, runTrack, type BeatRecord, type StateEntry, type Truth } from './pipelineRun';

function stateAt(beats: BeatRecord[], time: number): string {
  let state = 'GROOVE';
  for (const b of beats) {
    if (b.beatWall > time) break;
    state = b.state;
  }
  return state;
}

/** A steady groove is one section: no build, drop or peak ever, and no state change while it plays. */
function expectSteadyGroove(states: StateEntry[], cues: CueMsg[], musicEnd: number): void {
  for (const e of states) expect(['BUILDUP', 'DROP', 'PEAK', 'COOLDOWN']).not.toContain(e.state);
  expect(states.filter((e) => e.now < musicEnd)).toEqual([]);
  expect(ofKind(cues, 'flash')).toEqual([]);
  expect(ofKind(cues, 'strobe')).toEqual([]);
  const triggers = ofKind(cues, 'sting').filter((c) => c.at < musicEnd).map((c) => c.trigger);
  expect(triggers.filter((t) => t !== 'phrase')).toEqual([]);
}

describe('ShowPipeline', () => {
  it(
    'tracks edm128 at 128 BPM, 4/4, with the scripted state timeline',
    async () => {
      const truth = readJson<Truth>(fixturePath('truth.json')) as unknown as Record<string, Truth>;
      const edm = truth['edm128'];
      const { beats, cues, grids, states, forecasts } = await runTrack('edm128_22050', { offsetMs: 120 });
      const detected = beats.filter((b) => b.detected && b.locked).map((b) => b.beatWall);
      const matched = fMeasure(edm.beats, detected);
      expect(matched.f).toBeGreaterThanOrEqual(0.95);

      const last = beats[beats.length - 1];
      expect(last.bpm).toBeGreaterThan(127.5);
      expect(last.bpm).toBeLessThan(128.5);
      expect(last.meter).toBe(4);

      const barSec = (4 * 60) / 128;
      const downbeats = beats.filter((b) => b.detected && b.downbeat).map((b) => b.beatWall);
      const truthDowns = edm.downbeats.filter((d) => d >= 8 * barSec);
      const matchedDowns = fMeasure(truthDowns, downbeats).matched;
      expect(matchedDowns.length / truthDowns.length).toBeGreaterThanOrEqual(0.9);

      const checks: [number, string][] = [
        [6, 'GROOVE'],
        [12, 'AMBIENT'],
        [20, 'BUILDUP'],
        [24.5, 'DROP'],
        [27, 'PEAK'],
        [33, 'PEAK'],
      ];
      for (const [bar, expected] of checks) {
        expect(stateAt(beats, bar * barSec + 0.46875)).toBe(expected);
      }

      // The whole timeline, each state entered once: no flapping. (The silence
      // after the last bar reads as a breakdown; that is past the music.)
      const music = states.filter((e) => e.now < 34 * barSec);
      expect(music.map((e) => e.state)).toEqual(['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK']);
      const entered = (state: string): number => music.find((e) => e.state === state)!.now / barSec;
      expect(entered('AMBIENT')).toBeGreaterThan(8);
      expect(entered('AMBIENT')).toBeLessThan(9.05);
      // The kick returns at bar 16 into a build, softer than the groove: not a drop.
      expect(entered('GROOVE')).toBeGreaterThan(16);
      expect(entered('GROOVE')).toBeLessThan(16.6);
      expect(entered('BUILDUP')).toBeGreaterThan(17);
      expect(entered('BUILDUP')).toBeLessThan(19.5);
      // DROP is entered on the kick of bar 24 itself, PEAK one bar later.
      const dropAt = 24 * barSec;
      expect(entered('DROP') * barSec).toBeGreaterThan(dropAt);
      expect(entered('DROP') * barSec).toBeLessThan(dropAt + 0.03);
      expect(Math.abs(entered('PEAK') - 25)).toBeLessThan(0.05);

      // The drop's cut, flash, strobe and sting carry the downbeat's time.
      const offset = 0.12;
      const flashes = ofKind(cues, 'flash');
      const dropFlash = flashes.find((c) => c.amp === 1);
      expect(flashes.filter((c) => c.amp === 1).length).toBe(1);
      expect(Math.abs(dropFlash!.at - offset - dropAt)).toBeLessThan(0.06);
      const dropCut = ofKind(cues, 'cut').find((c) => c.sceneId === 'drp');
      expect(dropCut!.transition).toBe('hard');
      expect(dropCut!.at).toBe(dropFlash!.at);
      // Nothing flashed before the drop, and no hard cut landed in the build.
      expect(flashes.filter((c) => c.at < dropFlash!.at)).toEqual([]);
      const hardCuts = ofKind(cues, 'cut').filter((c) => c.transition === 'hard');
      expect(hardCuts.filter((c) => c.at > 16 * barSec && c.at < dropFlash!.at)).toEqual([]);

      // Stings: every section event once, the pre-drop one bar ahead of the drop.
      const stings = ofKind(cues, 'sting').filter((c) => c.at - offset < 34 * barSec);
      expect(stings.filter((c) => c.trigger !== 'phrase').map((c) => c.trigger)).toEqual([
        'breakdown',
        'groove',
        'buildup',
        'predrop',
        'drop',
        'peak',
      ]);
      const stingAt = (trigger: string): number => stings.find((c) => c.trigger === trigger)!.at - offset;
      expect(Math.abs(stingAt('predrop') - 23 * barSec)).toBeLessThan(0.06);
      expect(stingAt('drop')).toBe(dropFlash!.at - offset);
      expect(Math.abs(stingAt('peak') - 25 * barSec)).toBeLessThan(0.06);
      const phraseStings = stings.filter((c) => c.trigger === 'phrase' && c.at - offset > dropAt);
      expect(phraseStings.length).toBe(1);
      expect(Math.abs(phraseStings[0].at - offset - 32 * barSec)).toBeLessThan(0.06);

      // Strobe: a few clean steps that only get faster through the build, dark
      // in the gap, on for the impact bar, and off from PEAK on.
      const strobes = ofKind(cues, 'strobe');
      expect(strobes.length).toBeLessThanOrEqual(7);
      for (const c of strobes) {
        expect(c.maxHz).toBe(c.on ? 3 : 0);
        if (c.on) expect(c.subdivision / 0.46875).toBeLessThanOrEqual(3.05);
      }
      const buildSteps = strobes.filter((c) => c.on && c.at < dropFlash!.at).map((c) => c.subdivision);
      expect(buildSteps).toEqual([0.25, 0.5, 1]);
      const gapOff = strobes.find((c) => !c.on);
      expect(gapOff!.at).toBeGreaterThan(dropFlash!.at - 2 * 0.46875 - 0.06);
      expect(gapOff!.at).toBeLessThan(dropFlash!.at);
      expect(strobes.find((c) => c.on && c.at === dropFlash!.at)).toBeDefined();
      const lastStrobe = strobes[strobes.length - 1];
      expect(lastStrobe.on).toBe(false);
      expect(Math.abs(lastStrobe.at - offset - 25 * barSec)).toBeLessThan(0.06);

      // The grid carries the phrase position, re-anchored at the drop.
      const after = grids.filter((g) => g.beat && g.beatWall > 25.9 * barSec && g.beatWall < 33.5 * barSec);
      expect(after.length).toBeGreaterThan(24);
      for (const g of after) {
        expect(g.phraseLen).toBe(8);
        const bar = Math.floor((g.beatWall - dropAt) / barSec + 0.05);
        expect(g.phraseBar).toBe(bar % 8);
      }

      // The forecast points at the drop's downbeat through the last half of the
      // build, and stays unsure while the breakdown has not built at all.
      const late = forecasts.filter((m) => m.now > 20 * barSec && m.now < dropAt - 0.05);
      expect(late.length).toBeGreaterThan(10);
      for (const m of late) {
        expect(Math.abs(m.dropAt! - offset - dropAt)).toBeLessThan(0.06);
        expect(m.conf).toBeGreaterThanOrEqual(0.5);
      }
      for (const m of forecasts.filter((e) => e.now < 16 * barSec)) expect(m.conf).toBeLessThanOrEqual(0.3);
      expect(forecasts.filter((m) => m.now > dropAt + 0.05 && m.now < 34 * barSec).every((m) => m.conf === 0)).toBe(true);

      // PEAK cuts on its phrase grid (every 4 bars from the drop), each a one-beat punch transition.
      const peakCuts = ofKind(cues, 'cut').filter((c) => c.at > dropFlash!.at);
      expect(peakCuts.map((c) => Math.round((c.at - offset - dropAt) / barSec))).toEqual([4, 8]);
      for (const c of peakCuts) {
        expect(c.transition).toBe('xfade');
        expect(c.fx).toBeTruthy();
        expect(c.xfadeMs).toBeLessThan(barSec * 1000 / 2);
      }

      expect(cues.length).toBeGreaterThan(4);
      for (const cue of cues) {
        const beat = beats.find((b) => Math.abs(cue.at - 0.12 - b.beatWall) < 1e-6);
        expect(beat, `cue at ${cue.at} matches no beat`).toBeDefined();
      }
    },
    300_000,
  );

  it(
    'tracks dnb174 at 174 BPM, 4/4',
    async () => {
      const truth = readJson<Record<string, Truth>>(fixturePath('truth.json'));
      const { beats, cues, states } = await runTrack('dnb174_22050', { collect: true });
      const detected = beats.filter((b) => b.detected && b.locked).map((b) => b.beatWall);
      const { f } = fMeasure(truth['dnb174'].beats, detected);
      expect(f).toBeGreaterThanOrEqual(0.9);
      const last = beats[beats.length - 1];
      expect(last.bpm).toBeGreaterThan(173.3);
      expect(last.bpm).toBeLessThan(174.7);
      expect(last.meter).toBe(4);
      expectSteadyGroove(states, cues, 19 * (240 / 174));
    },
    300_000,
  );

  it(
    'tracks waltz90 at 90 BPM in 3/4',
    async () => {
      const truth = readJson<Record<string, Truth>>(fixturePath('truth.json'));
      const { beats, cues, states } = await runTrack('waltz90_22050', { collect: true });
      const detected = beats.filter((b) => b.detected && b.locked).map((b) => b.beatWall);
      const { f } = fMeasure(truth['waltz90'].beats, detected);
      expect(f).toBeGreaterThanOrEqual(0.9);
      const last = beats[beats.length - 1];
      expect(last.bpm).toBeGreaterThan(89.5);
      expect(last.bpm).toBeLessThan(90.5);
      expect(last.meter).toBe(3);
      expectSteadyGroove(states, cues, 12 * 2);
    },
    300_000,
  );
});
