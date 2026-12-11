import { describe, expect, it } from 'vitest';
import { BeatClock } from '../src/clock/beatClock';
import { Timeline } from '../src/clock/timeline';

const BPM128 = 60 / 128;

function feed(clock: BeatClock, times: number[], downbeats: number[] = []) {
  return times.map((t, i) =>
    clock.onBeat({ wallTime: t, downbeat: downbeats.includes(i), detected: true }),
  );
}

describe('BeatClock', () => {
  it('locks at 128 BPM after two detected beats', () => {
    const clock = new BeatClock();
    const t0 = 10;
    const a = clock.onBeat({ wallTime: t0, downbeat: false, detected: true });
    expect(a.locked).toBe(false);
    const b = clock.onBeat({ wallTime: t0 + BPM128, downbeat: false, detected: true });
    expect(b.locked).toBe(true);
    expect(b.advanced).toBe(1);
    expect(clock.period).toBeCloseTo(BPM128, 5);
    expect(clock.snapshot(t0 + BPM128 * 1.5).bpm).toBeCloseTo(128, 1);
    expect(clock.snapshot(t0 + BPM128 * 1.5).beatPhase).toBeCloseTo(0.5, 5);
  });

  it('absorbs +-20 ms jitter without moving the anchor more than 10% of a period', () => {
    const clock = new BeatClock();
    const t0 = 5;
    clock.onBeat({ wallTime: t0, downbeat: true, detected: true });
    clock.onBeat({ wallTime: t0 + BPM128, downbeat: false, detected: true });
    let anchor = clock.lastBeatWall;
    for (let i = 2; i < 20; i++) {
      const jitter = i % 2 === 0 ? 0.02 : -0.02;
      const w = t0 + i * BPM128 + jitter;
      clock.onBeat({ wallTime: w, downbeat: false, detected: true });
      const moved = Math.abs(clock.lastBeatWall - (anchor + BPM128));
      expect(moved).toBeLessThanOrEqual(0.1 * clock.period);
      anchor = clock.lastBeatWall;
    }
    expect(clock.period).toBeGreaterThan(BPM128 * 0.98);
    expect(clock.period).toBeLessThan(BPM128 * 1.02);
  });

  it('ignores one off-grid beat and unlocks after three', () => {
    const clock = new BeatClock();
    const t0 = 1;
    clock.onBeat({ wallTime: t0, downbeat: true, detected: true });
    clock.onBeat({ wallTime: t0 + BPM128, downbeat: false, detected: true });
    const off = clock.onBeat({ wallTime: t0 + 2 * BPM128 + 0.3 * BPM128, downbeat: false, detected: true });
    expect(off.advanced).toBe(0);
    expect(off.locked).toBe(true);
    clock.onBeat({ wallTime: t0 + 3 * BPM128 + 0.3 * BPM128, downbeat: false, detected: true });
    const third = clock.onBeat({ wallTime: t0 + 4 * BPM128 + 0.3 * BPM128, downbeat: false, detected: true });
    expect(third.locked).toBe(false);
  });

  it('drops a lock at 5:3 of the true tempo that the true beats keep grazing, and relocks', () => {
    const clock = new BeatClock();
    const wrong = (3 * BPM128) / 5;
    feed(clock, [1, 1 + wrong]);
    expect(clock.snapshot(1 + wrong).bpm).toBeCloseTo(213.3, 0);
    const start = 1 + 5 * wrong;
    const beats = Array.from({ length: 16 }, (_, i) => start + i * BPM128);
    const out = feed(clock, beats);
    expect(out.some((o) => !o.locked)).toBe(true);
    expect(out[out.length - 1].locked).toBe(true);
    expect(clock.snapshot(beats[beats.length - 1]).bpm).toBeCloseTo(128, 0);
  });

  it('keeps a correct lock through one spurious beat in four', () => {
    const clock = new BeatClock();
    const times: number[] = [];
    for (let i = 0; i < 32; i++) {
      times.push(1 + i * BPM128);
      if (i >= 2 && i % 4 === 2) times.push(1 + (i + 0.4) * BPM128);
    }
    const out = feed(clock, times);
    expect(out.slice(2).every((o) => o.locked)).toBe(true);
    expect(clock.snapshot(times[times.length - 1]).bpm).toBeCloseTo(128, 1);
  });

  it('votes the meter down to 3 after two 3-beat downbeat spacings', () => {
    const clock = new BeatClock();
    const t0 = 2;
    const times: number[] = [];
    for (let i = 0; i < 9; i++) times.push(t0 + i * BPM128);
    const downs = [0, 3, 6];
    feed(clock, times, downs);
    expect(clock.meter).toBe(3);
    expect(clock.snapshot(t0 + 8 * BPM128).meter).toBe(3);
  });

  it('unlocks after four bars of synthetic beats', () => {
    const clock = new BeatClock();
    const t0 = 3;
    clock.onBeat({ wallTime: t0, downbeat: true, detected: true });
    clock.onBeat({ wallTime: t0 + BPM128, downbeat: false, detected: true });
    let wall = t0 + BPM128;
    let last = { advanced: 1, locked: true, barStart: false };
    for (let i = 0; i < 16; i++) {
      wall += clock.period;
      last = clock.onBeat({ wallTime: wall, downbeat: false, detected: false });
      if (i < 15) expect(last.locked).toBe(true);
    }
    expect(last.locked).toBe(false);
    expect(last.advanced).toBe(0);
    expect(clock.snapshot(wall).locked).toBe(false);
  });

  it('reports bar starts from the grid', () => {
    const clock = new BeatClock();
    const t0 = 4;
    const starts: boolean[] = [];
    for (let i = 0; i < 9; i++) {
      const hit = clock.onBeat({ wallTime: t0 + i * BPM128, downbeat: i === 0, detected: true });
      starts.push(hit.barStart);
    }
    expect(starts.filter(Boolean).length).toBeGreaterThan(0);
    expect(clock.snapshot(t0 + 8 * BPM128).barIndex).toBeGreaterThan(0);
  });

  /** Steady beats 0..count-1 from t0, flagged as downbeats at the given indices. */
  function bars(clock: BeatClock, t0: number, count: number, downs: number[]): { starts: number[]; barIndex: number[] } {
    const starts: number[] = [];
    const barIndex: number[] = [];
    for (let i = 0; i < count; i++) {
      const w = t0 + i * BPM128;
      const hit = clock.onBeat({ wallTime: w, downbeat: downs.includes(i), detected: true });
      if (hit.barStart) starts.push(i);
      barIndex.push(clock.snapshot(w).barIndex);
    }
    return { starts, barIndex };
  }

  it('does not re-anchor the bar on a single spurious downbeat', () => {
    const clock = new BeatClock();
    const { starts, barIndex } = bars(clock, 7, 21, [0, 4, 8, 10, 12, 16, 20]);
    expect(starts).toEqual([4, 8, 12, 16, 20]);
    expect(barIndex[20]).toBe(5);
    expect(clock.barAnchorWall).toBeCloseTo(7 + 20 * BPM128, 6);
    expect(clock.meter).toBe(4);
  });

  it('re-anchors once a second downbeat confirms the new phase', () => {
    const clock = new BeatClock();
    const { starts, barIndex } = bars(clock, 7, 23, [0, 4, 8, 10, 14, 18, 22]);
    // 10 is ignored (bar still starts at 12); 14 agrees with 10 and moves the bar.
    expect(starts).toEqual([4, 8, 12, 14, 18, 22]);
    expect(barIndex[13]).toBe(3);
    expect(barIndex[14]).toBe(4);
    expect(barIndex[22]).toBe(6);
    expect(clock.snapshot(7 + 22 * BPM128).beatInBar).toBe(0);
  });

  it('anchors the first downbeat after a lock immediately', () => {
    const clock = new BeatClock();
    const { starts } = bars(clock, 7, 12, [2, 6, 10]);
    expect(starts).toEqual([2, 6, 10]);
  });

  it('counts a bar once when a late detected downbeat corrects a synthetic beat', () => {
    const clock = new BeatClock();
    bars(clock, 7, 8, [0, 4]);
    const expected = 7 + 8 * BPM128;
    const synthetic = clock.onBeat({ wallTime: expected, downbeat: false, detected: false });
    expect(synthetic.barStart).toBe(true);
    expect(clock.snapshot(expected).barIndex).toBe(2);
    const late = clock.onBeat({ wallTime: expected + 0.01, downbeat: true, detected: true });
    expect(late.advanced).toBe(0);
    expect(late.barStart).toBe(false);
    expect(clock.snapshot(expected + 0.01).barIndex).toBe(2);
    expect(clock.barAnchorWall).toBeCloseTo(expected + 0.01, 6);
    const next = clock.onBeat({ wallTime: expected + BPM128, downbeat: false, detected: true });
    expect(next.barStart).toBe(false);
    expect(clock.snapshot(expected + BPM128).beatInBar).toBe(1);
  });

  it('markDownbeat sets the bar phase without counting beats or bars', () => {
    const clock = new BeatClock();
    const t0 = 3;
    const starts: number[] = [];
    for (let i = 0; i < 20; i++) {
      // Downbeats on beats 2, 6, 10, ... are reported a little ahead of the beat.
      if (i % 4 === 2) clock.markDownbeat(t0 + i * BPM128 + 0.01);
      const hit = clock.onBeat({ wallTime: t0 + i * BPM128, downbeat: false, detected: true });
      if (hit.barStart) starts.push(i);
    }
    expect(starts).toEqual([2, 6, 10, 14, 18]);
    const snap = clock.snapshot(t0 + 19 * BPM128);
    expect(snap.beatIndex).toBe(19);
    expect(snap.barIndex).toBe(5);
    expect(snap.beatInBar).toBe(1);
  });

  it('follows the downbeats straight away when the meter vote changes', () => {
    const clock = new BeatClock();
    const { starts } = bars(clock, 2, 16, [0, 3, 6, 9, 12, 15]);
    expect(clock.meter).toBe(3);
    expect(starts.filter((i) => i >= 6)).toEqual([6, 9, 12, 15]);
  });

  it('resets MeterFilter on unlock and on logit-less relock', () => {
    const clock = new BeatClock();
    const t0 = 1;
    // Lock with strong 3/4 downbeat logits so MeterFilter locks onto 3/4.
    for (let i = 0; i < 18; i++) {
      clock.onBeat({
        wallTime: t0 + i * BPM128,
        downbeat: i % 3 === 0,
        downbeatLogit: i % 3 === 0 ? 5 : -5,
        detected: true,
      });
    }
    expect(clock.meter).toBe(3);
    // Unlock via three off-grid beats.
    let res = { advanced: 0, barStart: false, locked: true };
    for (let i = 0; i < 3; i++) {
      res = clock.onBeat({
        wallTime: t0 + (18 + i) * BPM128 + 0.35 * BPM128,
        downbeat: false,
        detected: true,
      });
    }
    expect(res.locked).toBe(false);
    // Relock without downbeatLogit (e.g. MIDI clock / demo), then supply weak 4/4 logits.
    const t1 = t0 + 25 * BPM128;
    clock.onBeat({ wallTime: t1, downbeat: true, detected: true });
    clock.onBeat({ wallTime: t1 + BPM128, downbeat: false, detected: true });
    expect(clock.meter).toBe(4);
    // A single neutral/4/4 logit must not flip back to the stale pre-unlock 3/4 posterior.
    clock.onBeat({ wallTime: t1 + 2 * BPM128, downbeat: false, downbeatLogit: -2, detected: true });
    expect(clock.meter).toBe(4);
  });

  it('keeps the tempo when a synthetic beat fills a gap', () => {
    const clock = new BeatClock();
    for (const t of [1.0, 1.5, 2.0, 2.5, 3.0]) clock.onBeat({ wallTime: t, downbeat: false, detected: true });
    clock.onBeat({ wallTime: 3.5, downbeat: false, detected: false });
    clock.onBeat({ wallTime: 4.0, downbeat: false, detected: true });
    expect(clock.period).toBeCloseTo(0.5, 6);
  });

  it('keeps the tempo when a late detection corrects a synthetic beat', () => {
    const clock = new BeatClock();
    for (const t of [1.0, 1.5, 2.0, 2.5, 3.0]) clock.onBeat({ wallTime: t, downbeat: false, detected: true });
    clock.onBeat({ wallTime: 3.5, downbeat: false, detected: false });
    clock.onBeat({ wallTime: 3.52, downbeat: false, detected: true });
    // The correction is the new reference: the next beat measures 0.48 s, not 1 s.
    clock.onBeat({ wallTime: 4.0, downbeat: false, detected: true });
    expect(Math.abs(clock.period - 0.5)).toBeLessThan(0.02);
  });
});

describe('Timeline', () => {
  it('does not fire an alarm that an earlier one cancelled in the same poll', () => {
    const timeline = new Timeline();
    const fired: string[] = [];
    timeline.schedule(1, 'a');
    timeline.schedule(2, 'b');
    timeline.schedule(3, 'c');
    timeline.poll(5, (tag) => {
      fired.push(tag);
      if (tag === 'a') {
        timeline.cancelTag('b');
        timeline.schedule(4, 'd');
      }
    });
    expect(fired).toEqual(['a', 'c', 'd']);
  });

  it('fires due alarms in time order and cancels by tag', () => {
    const timeline = new Timeline();
    const fired: string[] = [];
    timeline.schedule(10.5, 'late', 1);
    timeline.schedule(10.1, 'early', 2);
    const cancelled = timeline.schedule(10.2, 'gone');
    timeline.schedule(10.3, 'gone');
    timeline.schedule(10.2, 'kept');
    timeline.cancel(cancelled);
    timeline.cancelTag('gone');
    timeline.poll(10.0, (tag) => fired.push(tag));
    expect(fired).toEqual([]);
    timeline.poll(10.6, (tag) => fired.push(tag));
    expect(fired).toEqual(['early', 'kept', 'late']);
    expect(timeline.size).toBe(0);
  });
});
