import { describe, expect, it } from 'vitest';
import { ShiftedCausalLocalMax } from '../src/model/sclm';
import { fixturePath, readJson } from './helpers';

interface ReferenceLogits {
  n: number;
  logits: number[][];
}
interface ReferenceBeats {
  beats: number[];
  downbeats: number[];
}

const FPS = 50;

function run(name: string) {
  const ref = readJson<ReferenceLogits>(fixturePath('reference', `${name}_logits.json`));
  const expected = readJson<ReferenceBeats>(fixturePath('reference', `${name}_beats.json`));
  const sclm = new ShiftedCausalLocalMax({
    fps: FPS,
    shift: 3,
    lookahead: 1,
    beatThreshold: 1,
    downbeatThreshold: 1,
    beatCooldown: 5,
    downbeatCooldown: 10,
  });
  const beats: { time: number; t: number; downbeat: boolean }[] = [];
  for (let t = 0; t < ref.n; t++) {
    const ev = sclm.push(t, ref.logits[t][0], ref.logits[t][1]);
    if (ev) beats.push({ time: ev.time, t, downbeat: ev.downbeat });
  }
  return { beats, expected, sclm };
}

describe('ShiftedCausalLocalMax', () => {
  for (const name of ['edm128_22050', 'dnb174_22050', 'waltz90_22050']) {
    it(`emits the upstream beat and downbeat times on ${name}`, () => {
      const { beats, expected } = run(name);
      expect(beats.length).toBe(expected.beats.length);
      for (let i = 0; i < beats.length; i++) {
        expect(Math.round(beats[i].time * FPS)).toBe(Math.round(expected.beats[i] * FPS));
        expect(Math.abs(beats[i].time - expected.beats[i])).toBeLessThan(1e-4);
        // decision arrives `lookahead` frames before the label frame, shifted by `shift`
        expect(beats[i].time * FPS - beats[i].t).toBeCloseTo(2, 6);
      }
      const downs = beats.filter((b) => b.downbeat).map((b) => b.time);
      expect(downs.length).toBe(expected.downbeats.length);
      for (let i = 0; i < downs.length; i++) {
        expect(Math.round(downs[i] * FPS)).toBe(Math.round(expected.downbeats[i] * FPS));
      }
    });
  }

  it('needs a full window before deciding', () => {
    const sclm = new ShiftedCausalLocalMax({
      fps: FPS,
      shift: 3,
      lookahead: 1,
      beatThreshold: 1,
      downbeatThreshold: 1,
      beatCooldown: 5,
      downbeatCooldown: 10,
    });
    expect(sclm.push(0, 2, 2)).toBeNull();
    expect(sclm.push(1, 2, 2)).toBeNull();
    const ev = sclm.push(2, 2, 2);
    expect(ev).not.toBeNull();
    expect(ev!.labelFrame).toBe(4);
    expect(ev!.downbeat).toBe(true);
  });
});
