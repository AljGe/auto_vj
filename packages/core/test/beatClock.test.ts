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
