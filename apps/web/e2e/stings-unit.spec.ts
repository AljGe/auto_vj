/**
 * Pure sting maths, run in Node by the Playwright runner (no browser): the
 * root vitest config does not include apps/web.
 */
import { expect, test } from '@playwright/test';
import { STING_LIMITS, STING_PRESETS, normalizeSting } from '../src/stings/types';
import type { StingDef } from '../src/stings/types';
import { BUILT_IN_STINGS } from '../src/stings/builtin';
import { EXTINCT_STINGS } from '../src/stings/extinct';
import { MS_PER_BEAT, countdownCount, planSting, toWaapi } from '../src/stings/presets';
import { StingClock, StingPicker, hashUnit, nextBeatTime } from '../src/stings/timing';

const OPTS = { meter: 4, shapes: 3, barCountdown: false };

test('every preset yields well-formed keyframes over its whole length', () => {
  for (const preset of STING_PRESETS) {
    for (const beats of [0.5, 1, 2, 4, 7.5, 16, 64]) {
      const plan = planSting(preset, beats, OPTS);
      expect(plan.beats).toBeGreaterThan(0);
      expect(plan.tracks.length).toBeGreaterThan(0);
      for (const track of plan.tracks) {
        const frames = toWaapi(track, plan.beats);
        expect(frames.length).toBeGreaterThanOrEqual(2);
        expect(frames[0].offset).toBe(0);
        expect(frames[frames.length - 1].offset).toBeCloseTo(1, 9);
        for (let i = 1; i < frames.length; i++) expect(frames[i].offset).toBeGreaterThanOrEqual(frames[i - 1].offset);
        // every keyframe of a track animates the same properties
        const keys = (f: object) => Object.keys(f).filter((k) => k !== 'offset' && k !== 'easing').sort().join();
        for (const frame of frames) expect(keys(frame)).toBe(keys(frames[0]));
      }
      // whatever is visible fades out: the mark is gone at the end
      const fades = plan.tracks.filter((t) => t.keyframes[0].opacity !== undefined);
      if (preset !== 'draw-on' || fades.length > 0) {
        expect(fades.some((t) => t.keyframes[t.keyframes.length - 1].opacity === 0)).toBe(true);
      }
    }
  }
});

test('stamp overshoots 1.4 to 1 within an eighth and fades over two beats', () => {
  const plan = planSting('stamp', 8, OPTS);
  const k = plan.tracks[0].keyframes;
  expect(k[0]).toMatchObject({ t: 0, transform: 'scale(1.4)', opacity: 1 });
  expect(k[1]).toMatchObject({ t: 0.5, transform: 'scale(1)' });
  expect(k[2]).toMatchObject({ t: 6, opacity: 1 });
  expect(k[3]).toMatchObject({ t: 8, opacity: 0 });
});

test('countdown shows one numeral per beat, a bar long for a pre-drop', () => {
  const plan = planSting('countdown', 4, { meter: 4, shapes: 0, barCountdown: true });
  expect(plan.numerals).toEqual(['4', '3', '2', '1']);
  expect(plan.beats).toBe(4);
  plan.tracks.forEach((track, i) => {
    expect(track.target).toBe('numeral');
    const on = track.keyframes.find((f) => f.opacity === 1)!;
    expect(on.t).toBe(i);
    const off = track.keyframes.find((f) => f.t === i + 1)!;
    expect(off.opacity).toBe(0);
  });
  // 3/4: the bar before the drop has three beats
  expect(planSting('countdown', 4, { meter: 3, shapes: 0, barCountdown: true }).numerals).toEqual(['3', '2', '1']);
  // fired by hand, the sting's own length counts
  expect(countdownCount(8, { meter: 4, shapes: 0, barCountdown: false })).toBe(8);
});

test('draw-on staggers shapes and finishes the stroke before the fill', () => {
  const plan = planSting('draw-on', 10, { meter: 4, shapes: 3, barCountdown: false });
  const shapes = plan.tracks.filter((t) => t.target === 'shape');
  expect(shapes.map((t) => t.index)).toEqual([0, 1, 2]);
  const starts = shapes.map((t) => t.keyframes.filter((f) => (f.strokeDashoffset ?? 0) > 1).pop()!.t);
  expect(starts[0]).toBe(0);
  expect(starts[1]).toBeGreaterThan(starts[0]);
  expect(starts[2]).toBeGreaterThan(starts[1]);
  for (const track of shapes) {
    const drawn = track.keyframes.find((f) => f.strokeDashoffset === 0)!;
    const filled = track.keyframes.find((f) => f.fillOpacity === 1)!;
    expect(drawn.t).toBeLessThanOrEqual(6 + 1e-9);
    expect(filled.t).toBeGreaterThan(drawn.t);
  }
  // too many shapes (or none): a whole-mark fade instead of per-shape tracks
  expect(planSting('draw-on', 4, { meter: 4, shapes: 500, barCountdown: false }).tracks).toHaveLength(1);
});

test('glitch-in steps on sixteenths', () => {
  const plan = planSting('glitch-in', 4, OPTS);
  const stepped = plan.tracks[0].keyframes.filter((f) => f.easing === 'steps(1, end)');
  expect(stepped.length).toBe(8);
  stepped.forEach((f, j) => expect(f.t).toBeCloseTo(j / 4, 9));
});

test('StingClock counts beats from the show beat clock and stays tempo-locked', () => {
  // 120 BPM: the sting is due at t=10 and the first frame is 20 ms late
  const clock = new StingClock(10.02, 10, 0.5, 100.04);
  expect(clock.value).toBeCloseTo(0.04, 9);
  // one second later the grid counted two beats
  expect(clock.advance(11.02, 102.04, true)).toBeCloseTo(2.04, 9);
  // the tempo doubles: the same wall second is now four beats
  expect(clock.advance(12.02, 106.04, true)).toBeCloseTo(6.04, 9);
  expect(clock.value * MS_PER_BEAT).toBeCloseTo(6040, 6);
  // a beat count that jumps (renumbered grid) is not musical time
  expect(clock.advance(12.52, 400, true)).toBeCloseTo(7.04, 9);
  // nor one that runs backwards
  expect(clock.advance(13.02, 399, true)).toBeCloseTo(8.04, 9);
});

test('StingClock falls back to seconds without a tempo', () => {
  const clock = new StingClock(5, 5, 0, 0);
  expect(clock.advance(6, 0, false)).toBeCloseTo(2, 9); // 0.5 s per beat
  const known = new StingClock(5, 5, 0.4, 0);
  expect(known.advance(5.8, 0, false)).toBeCloseTo(2, 9);
  // time never runs backwards
  expect(known.advance(5.7, 0, false)).toBeCloseTo(2, 9);
});

test('nextBeatTime lands on the grid, visual offset included', () => {
  const grid = { beatWall: 100, period: 0.5, meter: 4 };
  expect(nextBeatTime(100.1, grid, 0).at).toBeCloseTo(100.5, 9);
  expect(nextBeatTime(100.49, grid, 0).at).toBeCloseTo(101, 9); // inside the margin: the beat after
  expect(nextBeatTime(100.1, grid, 60).at).toBeCloseTo(100.56, 9);
  expect(nextBeatTime(100.52, grid, 60).at).toBeCloseTo(100.56, 9);
  expect(nextBeatTime(107.3, grid, 0)).toMatchObject({ period: 0.5, meter: 4 });
  expect(nextBeatTime(107.3, grid, 0).at).toBeCloseTo(107.5, 9);
  // no grid, or a stale one: now
  expect(nextBeatTime(42, null, 60)).toEqual({ at: 42, period: 0.5, meter: 4 });
  expect(nextBeatTime(200, grid, 0).at).toBe(200);
});

function sting(id: string, patch: Partial<StingDef>): StingDef {
  return normalizeSting({ id, name: id, svg: '<svg/>', triggers: ['drop'], ...patch })!;
}

test('StingPicker rotates, thins and rolls deterministically', () => {
  const a = sting('a', {});
  const b = sting('b', {});
  const off = sting('off', { enabled: false });
  const other = sting('other', { triggers: ['peak'] });
  const picker = new StingPicker();
  const picks = [1, 2, 3, 4].map((at) => picker.pick([a, b, off, other], 'drop', at)?.id);
  expect(picks).toEqual(['a', 'b', 'a', 'b']);
  expect(picker.pick([a, b], 'phrase', 1)).toBeNull();
  expect(picker.counts).toMatchObject({ drop: 4, phrase: 1 });

  const third = new StingPicker();
  const every = sting('e', { every: 3 });
  expect([1, 2, 3, 4, 5, 6, 7].map((at) => third.pick([every], 'drop', at)?.id ?? null)).toEqual([
    'e', null, null, 'e', null, null, 'e',
  ]);

  // probability: same event time, same answer in both windows; about half over many
  const half = sting('h', { probability: 0.5 });
  const one = new StingPicker();
  const two = new StingPicker();
  let played = 0;
  for (let i = 0; i < 400; i++) {
    const at = 10 + i * 1.875;
    const x = one.pick([half], 'drop', at);
    expect(two.pick([half], 'drop', at)).toBe(x);
    if (x) played++;
  }
  expect(played).toBeGreaterThan(150);
  expect(played).toBeLessThan(250);
  expect(hashUnit(1.5, 'a')).toBe(hashUnit(1.5, 'a'));
  expect(new StingPicker().pick([sting('never', { probability: 0 })], 'drop', 3)).toBeNull();
});

test('normalizeSting clamps and the built-ins are consistent', () => {
  const wild = normalizeSting({ id: 'x', durBeats: 1e9, scale: -4, blend: 'nope', preset: 'evil', triggers: ['drop', 'bogus'], every: 0 })!;
  expect(wild).toMatchObject({ durBeats: 64, scale: 0.05, blend: 'plus-lighter', preset: 'stamp', triggers: ['drop'], every: 1 });
  expect(normalizeSting({ name: 'no id' })).toBeNull();
  expect(normalizeSting(null)).toBeNull();
  const ids = new Set(BUILT_IN_STINGS.map((s) => s.id));
  expect(ids.size).toBe(BUILT_IN_STINGS.length);
  for (const s of BUILT_IN_STINGS) {
    expect(normalizeSting(s)).toEqual(s);
    expect(s.preset === 'countdown' || s.svg.startsWith('<svg')).toBe(true);
  }
  // default bindings of the original marks (the Extinct pack is checked on its own)
  const bound = (trigger: string) =>
    BUILT_IN_STINGS.filter((s) => !s.id.startsWith('ext-') && s.enabled && s.triggers.includes(trigger as never)).map((s) => s.preset);
  expect(bound('drop')).toEqual(['stamp']);
  expect(bound('predrop')).toEqual(['countdown']);
  expect(bound('buildup')).toEqual(['draw-on']);
  expect(bound('breakdown')).toEqual(['drift']);
  expect(bound('phrase')).toEqual([]);
});

test('the Extinct pack is built in, local-only and covers every section event', () => {
  expect(EXTINCT_STINGS.length).toBeGreaterThanOrEqual(30);
  expect(BUILT_IN_STINGS.length).toBeLessThan(STING_LIMITS.count - 20);
  for (const s of EXTINCT_STINGS) {
    expect(BUILT_IN_STINGS).toContain(s);
    expect(s.id.startsWith('ext-') && s.name.startsWith('Extinct: ')).toBe(true);
    // no remote fonts or images: only same-document url(#id) references
    expect(s.svg.replace(/url\(#\w+\)/g, '').replace('xmlns="http://www.w3.org/2000/svg"', '')).not.toMatch(/url\(|href|@font-face|https?:/);
    expect(new TextEncoder().encode(s.svg).length).toBeLessThan(STING_LIMITS.svgBytes);
  }
  const fonts = EXTINCT_STINGS.map((s) => s.svg).join('');
  for (const family of ['Comic Sans MS', 'Papyrus', 'Impact', 'Courier New', 'Brush Script MT', 'Times New Roman']) {
    expect(fonts).toContain(family);
  }
  for (const trigger of ['drop', 'buildup', 'breakdown', 'peak', 'groove', 'phrase']) {
    expect(EXTINCT_STINGS.some((s) => s.enabled && s.triggers.includes(trigger as never)), trigger).toBe(true);
  }
  for (const preset of ['wordart', 'marquee', 'bounce', 'pop-in', 'newspaper']) {
    expect(EXTINCT_STINGS.some((s) => s.preset === preset), preset).toBe(true);
  }
  // pop-in marks have one top-level group per word
  for (const s of EXTINCT_STINGS.filter((d) => d.preset === 'pop-in')) {
    expect(s.svg.match(/<g>/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  }
});

test('pop-in staggers parts with an overshoot; one part or none is a stamp', () => {
  const plan = planSting('pop-in', 8, { ...OPTS, parts: 5 });
  const parts = plan.tracks.filter((t) => t.target === 'part');
  expect(parts.map((t) => t.index)).toEqual([0, 1, 2, 3, 4]);
  const starts = parts.map((t) => t.keyframes.find((f) => f.opacity === 1)!.t);
  for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
  expect(starts[4]).toBeLessThanOrEqual(4);
  for (const t of parts) expect(t.keyframes.some((f) => f.transform?.startsWith('scale(1.3)'))).toBe(true);
  expect(planSting('pop-in', 4, { ...OPTS, parts: 1 })).toEqual(planSting('stamp', 4, OPTS));
  expect(planSting('pop-in', 4, OPTS)).toEqual(planSting('stamp', 4, OPTS));
});

test('bounce squashes on every beat; marquee crosses the frame; newspaper spins in and lands', () => {
  const bounce = planSting('bounce', 4, OPTS).tracks[0].keyframes;
  for (const beat of [0, 1, 2, 3]) expect(bounce.find((f) => f.t === beat)?.transform).toContain('scale(1.18, 0.8)');
  const marquee = planSting('marquee', 16, OPTS).tracks[0].keyframes;
  expect(marquee[0].transform).toBe('translateX(175%)');
  expect(marquee[marquee.length - 1]).toMatchObject({ t: 16, transform: 'translateX(-175%)' });
  const paper = planSting('newspaper', 8, OPTS).tracks[0].keyframes;
  expect(paper[0].transform).toContain('rotate(-1080deg)');
  expect(paper[1]).toMatchObject({ t: 2, transform: 'rotate(0deg) scale(1)' });
  const art = planSting('wordart', 8, OPTS).tracks[0].keyframes;
  // every keyframe uses the same transform functions, so the browser interpolates them
  const shape = (t: string) => t.replace(/-?[\d.]+/g, '#');
  for (const f of art) expect(shape(f.transform!)).toBe(shape(art[0].transform!));
});
