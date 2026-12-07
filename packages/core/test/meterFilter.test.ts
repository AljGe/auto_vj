import { describe, expect, it } from 'vitest';
import { BeatClock } from '../src/clock/beatClock';
import { MeterFilter } from '../src/clock/meterFilter';

const P = 60 / 128;

/** Downbeat logits of a 4/4 groove whose third beat is flagged as strongly as the first for `confusedBars`. */
function fourFour(bars: number, confusedBars: number, start = 0): number[] {
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < 4; i++) {
      if (i === 0) out.push(3);
      else if (i === 2 && b < confusedBars) out.push(b % 2 === 0 ? 4 : 2);
      else out.push(-6);
    }
  }
  return out.slice(start);
}

describe('MeterFilter', () => {
  it('prefers 4/4 over a third beat that is flagged as a downbeat early on', () => {
    const f = new MeterFilter();
    const logits = fourFour(8, 4);
    for (const l of logits.slice(0, 1)) f.observe(l);
    for (const l of logits.slice(1)) f.step(l);
    const post = f.posterior();
    expect(post.meter.get(4)!).toBeGreaterThan(0.9);
    // The last beat fed is beat 4 of its bar.
    expect(post.position(4)).toMatchObject({ pos: 3 });
  });

  it('finds 3/4', () => {
    const f = new MeterFilter();
    f.observe(3);
    for (let i = 1; i < 30; i++) f.step(i % 3 === 0 ? 3 : -5);
    expect(f.posterior().meter.get(3)!).toBeGreaterThan(0.9);
    expect(f.posterior().position(3).pos).toBe(29 % 3);
  });

  it('coasts through beats nobody saw', () => {
    const f = new MeterFilter();
    f.observe(3);
    for (let i = 1; i < 16; i++) f.step(i % 4 === 0 ? 3 : -5);
    for (let i = 16; i < 20; i++) f.step(null);
    expect(f.posterior().position(4).pos).toBe(19 % 4);
  });
});

describe('BeatClock with downbeat logits', () => {
  it('stays in 4/4 on the true phase although beat 3 is flagged for the first bars', () => {
    const clock = new BeatClock();
    // The track starts on beat 2 of a bar.
    const logits = fourFour(12, 4, 1);
    let barStarts = 0;
    logits.forEach((l, i) => {
      const hit = clock.onBeat({ wallTime: 1 + i * P, downbeat: l >= 1, detected: true, downbeatLogit: l });
      if (i >= 16 && hit.barStart) {
        barStarts++;
        expect(mod(i + 1, 4)).toBe(0);
      }
      if (i >= 8) expect(clock.meter).toBe(4);
    });
    expect(barStarts).toBe(7);
  });

  it('keeps the voting path without logits', () => {
    const clock = new BeatClock();
    for (let i = 0; i < 24; i++) clock.onBeat({ wallTime: i * P, downbeat: i % 3 === 0, detected: true });
    expect(clock.meter).toBe(3);
  });
});

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}
