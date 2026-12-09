import { describe, expect, it } from 'vitest';
import { fixturePath, readJson } from './helpers';
import { simulateMic, type MicCondition } from './micSim';
import { fMeasure, runTrack, type Truth } from './pipelineRun';

const LAPTOP: MicCondition = { peakDb: -20, highPassHz: 150, lowPassHz: 8000, reverb: 0.3, snrDb: 15, drive: 1 };
const CONDITIONS: Record<string, MicCondition> = {
  bandLimited: { peakDb: -20, highPassHz: 150, lowPassHz: 8000, reverb: 0, snrDb: Infinity, drive: 1 },
  laptop: LAPTOP,
  laptopQuiet: { ...LAPTOP, peakDb: -40 },
  laptopBad: { peakDb: -35, highPassHz: 250, lowPassHz: 6000, reverb: 0.5, snrDb: 6, drive: 1 },
};

async function run(track: string, name: string) {
  const truth = readJson<Record<string, Truth>>(fixturePath('truth.json'))[track];
  const res = await runTrack(`${track}_22050`, { degrade: (x) => simulateMic(x, CONDITIONS[name]) });
  const barSec = (truth.meter * 60) / truth.bpm;
  const detected = res.beats.filter((b) => b.detected && b.locked).map((b) => b.beatWall);
  const lastTruth = truth.beats[truth.beats.length - 1];
  const atEnd = res.beats.filter((b) => b.beatWall <= lastTruth).pop()!;
  const states = res.states.map((e) => ({ state: e.state, bar: e.now / barSec }));
  console.log(
    `${track} ${name}: F ${fMeasure(truth.beats, detected).f.toFixed(3)} bpm ${atEnd.bpm.toFixed(1)} | ` +
      states.map((e) => `${e.state}@${e.bar.toFixed(2)}`).join(' '),
  );
  return { ...res, truth, barSec, f: fMeasure(truth.beats, detected).f, atEnd, stateBars: states };
}

/** The edm128 drop: entered once, on the kick of bar 24, after a build. */
function expectDrop(r: Awaited<ReturnType<typeof run>>, buildBy: number): void {
  const music = r.stateBars.filter((e) => e.bar < 34);
  const drops = music.filter((e) => e.state === 'DROP');
  expect(drops.length).toBe(1);
  expect(drops[0].bar).toBeGreaterThan(24);
  expect(drops[0].bar).toBeLessThan(24.05);
  const build = music.filter((e) => e.state === 'BUILDUP' && e.bar < drops[0].bar).pop();
  expect(build).toBeDefined();
  expect(build!.bar).toBeLessThan(buildBy);
  expect(music.filter((e) => e.bar > drops[0].bar).map((e) => e.state)).toEqual(['PEAK']);
}

function expectTempo(r: Awaited<ReturnType<typeof run>>, minF: number): void {
  expect(r.f).toBeGreaterThanOrEqual(minF);
  expect(Math.abs(r.atEnd.bpm - r.truth.bpm)).toBeLessThan(0.6);
  expect(r.atEnd.meter).toBe(r.truth.meter);
}

describe('ShowPipeline through a simulated laptop microphone', () => {
  it('edm128 without the low end keeps the whole state timeline', async () => {
    const r = await run('edm128', 'bandLimited');
    expectTempo(r, 0.95);
    const music = r.stateBars.filter((e) => e.bar < 34);
    expect(music.map((e) => e.state)).toEqual(['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK']);
    // Without the low end the level hardly falls: the breakdown waits for two kickless bars.
    expect(music[0].bar).toBeLessThan(10.1);
    expectDrop(r, 20);
  }, 300_000);

  it('edm128 through a laptop in a talking crowd still drops on bar 24', async () => {
    const r = await run('edm128', 'laptop');
    expectTempo(r, 0.85);
    expectDrop(r, 23);
  }, 300_000);

  it('edm128 at -40 dBFS peak: the model input is trimmed, the drop holds', async () => {
    const r = await run('edm128', 'laptopQuiet');
    expectTempo(r, 0.85);
    expectDrop(r, 23);
  }, 300_000);

  it('a noisy, quiet, thin input keeps the tempo once the music is back (edm128, dnb174)', async () => {
    // The drop is missed at 6 dB SNR (KNOWN_ISSUES.md); the clock must not stay on a wrong tempo.
    expectTempo(await run('edm128', 'laptopBad'), 0.8);
    expectTempo(await run('dnb174', 'laptopBad'), 0.85);
  }, 300_000);

  it('dnb174 and waltz90 through a laptop: tempo, meter, no sections', async () => {
    for (const track of ['dnb174', 'waltz90'] as const) {
      const r = await run(track, 'laptop');
      expectTempo(r, 0.85);
      const musicEnd = (track === 'dnb174' ? 19 : 12) * r.barSec;
      expect(r.states.filter((e) => e.now < musicEnd)).toEqual([]);
    }
  }, 300_000);
});
