/**
 * Pure sting maths, run in Node by the Playwright runner (no browser): the
 * root vitest config does not include apps/web.
 */
import { expect, test } from '@playwright/test';
import { STING_LIMITS, STING_PRESETS, normalizeSting } from '../src/stings/types';
import type { StingDef } from '../src/stings/types';
import { BUILT_IN_STINGS } from '../src/stings/builtin';
import { EXTINCT_STINGS } from '../src/stings/extinct';
import { DRAW_HIDDEN, MS_PER_BEAT, countdownCount, planSting, toWaapi } from '../src/stings/presets';
import type { StingKeyframe, WordInfo } from '../src/stings/presets';
import { lookCss, splitPhrase, STING_LOOKS } from '../src/stings/fonts';
import { loadStings, storedStings } from '../src/control/settings';
import { StingClock, StingPicker, hashUnit, nextBeatTime } from '../src/stings/timing';

const OPTS = { meter: 4, shapes: 3, barCountdown: false };
/** Three words laid out on one line, two letters each. */
const WORDS: WordInfo[] = [
  { dx: 3, dy: 0, solo: 2, letters: 2 },
  { dx: 0, dy: 0, solo: 2.2, letters: 2 },
  { dx: -3, dy: 0, solo: 1.8, letters: 2 },
];

/** Value of a keyframed property at beat `t` (the last keyframe at or before it). */
function at(frames: StingKeyframe[], t: number): StingKeyframe {
  let hit = frames[0];
  for (const f of frames) if (f.t <= t + 1e-9) hit = f;
  return hit;
}

test('every preset yields well-formed keyframes over its whole length', () => {
  const variants = [
    OPTS,
    { ...OPTS, parts: 4 },
    { ...OPTS, parts: 6 },
    { ...OPTS, words: WORDS },
    { ...OPTS, words: WORDS.slice(0, 1) },
    { ...OPTS, countIn: true },
  ];
  for (const preset of STING_PRESETS) {
    for (const beats of [0.5, 1, 2, 4, 7.5, 16, 64]) for (const opts of variants) {
      const plan = planSting(preset, beats, opts);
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
  expect(plan.dropBeat).toBe(4);
  expect(planSting('countdown', 8, { meter: 4, shapes: 0, barCountdown: false }).dropBeat).toBeUndefined();
});

test('a count-in counts two bars, quiet then hot, and the last numeral hits twice and flies into the drop', () => {
  const plan = planSting('countdown', 4, { meter: 4, shapes: 0, barCountdown: false, countIn: true });
  expect(plan.numerals).toEqual(['8', '7', '6', '5', '4', '3', '2', '1']);
  expect(plan).toMatchObject({ beats: 8, dropBeat: 8 });
  const scaleAt = (i: number) => Number(/scale\(([\d.]+)\)/.exec(at(plan.tracks[i].keyframes, i + 0.4).transform!)![1]);
  const peak = (i: number) => Math.max(...plan.tracks[i].keyframes.map((k) => k.opacity ?? 0));
  // the first bar is quieter and smaller, and every numeral is bigger than the last
  for (let i = 0; i < 4; i++) expect(peak(i)).toBeLessThan(1);
  for (let i = 4; i < 8; i++) expect(peak(i)).toBe(1);
  for (let i = 1; i < 8; i++) expect(scaleAt(i)).toBeGreaterThan(scaleAt(i - 1));
  // hot numerals shake on the sixteenths and split wider beat by beat
  const split = (i: number) => Number(/drop-shadow\(([\d.]+)em/.exec(at(plan.tracks[i].keyframes, i + 0.2).filter!.split(') ')[2] + ')')?.[1] ?? 0);
  expect(split(7)).toBeGreaterThan(split(4));
  expect(plan.tracks[5].keyframes.filter((k) => k.t > 5 && k.t < 6).length).toBeGreaterThanOrEqual(3);
  // "1" re-hits on the off-beat and is gone, blown up, on the drop
  const last = plan.tracks[7].keyframes;
  expect(last.some((k) => k.t === 7.5 && k.opacity === 1)).toBe(true);
  expect(last[last.length - 1]).toMatchObject({ t: 8, opacity: 0 });
  expect(last[last.length - 1].transform).toContain('scale(4.2)');
  // one numeral at a time
  for (let t = 0; t < 8; t += 0.125) {
    const lit = plan.tracks.filter((track) => (at(track.keyframes, t).opacity ?? 0) > 0);
    expect(lit.length, `beat ${t}`).toBe(1);
  }
});

test('slam: each word alone on its own beat, then the phrase together, bouncing, whipped out', () => {
  const plan = planSting('slam', 8, { ...OPTS, words: WORDS });
  const words = plan.tracks.filter((t) => t.target === 'word');
  expect(words.map((t) => t.index)).toEqual([0, 1, 2]);
  for (let i = 0; i < 3; i++) {
    // on its beat the word is alone, at the centre, at its solo size
    const solo = at(words[i].keyframes, i + 0.5);
    expect(solo.opacity).toBe(1);
    expect(solo.transform).toContain(`translate(${WORDS[i].dx}em, 0em) scale(${WORDS[i].solo})`);
    for (let j = 0; j < 3; j++) if (j !== i) expect(at(words[j].keyframes, i + 0.5).opacity, `word ${j} on beat ${i}`).toBe(0);
  }
  // beat 3: everything in place
  for (const w of words) expect(at(w.keyframes, 3.5).transform).toBe('translate(0em, 0em) scale(1) rotate(0deg)');
  const root = plan.tracks.find((t) => t.target === 'root')!.keyframes;
  for (const beat of [4, 5, 6, 7]) expect(root.find((k) => k.t === beat)?.transform).toContain('scale(1.07, 0.93)');
  expect(root[root.length - 1]).toMatchObject({ t: 8, opacity: 0 });
  expect(root[root.length - 1].transform).toContain('translateX(-150%)');
  // many words: half beats
  const many = Array.from({ length: 6 }, () => WORDS[1]);
  const fast = planSting('slam', 8, { ...OPTS, words: many }).tracks.filter((t) => t.target === 'word');
  expect(fast[3].keyframes.find((k) => k.opacity === 1)!.t).toBe(1.5);
});

test('chant punches one word a beat; type-on lands a letter a sixteenth; breathe surfaces words slowly', () => {
  const chant = planSting('chant', 8, { ...OPTS, words: WORDS }).tracks.filter((t) => t.target === 'word');
  for (let b = 0; b < 8; b++) {
    const loud = chant.filter((t) => at(t.keyframes, b + 0.1).opacity === 1);
    expect(loud.map((t) => t.index)).toEqual([b % 3]);
  }
  const type = planSting('type-on', 8, { ...OPTS, words: WORDS }).tracks.filter((t) => t.target === 'letter');
  expect(type).toHaveLength(6);
  type.forEach((t, i) => expect(t.keyframes.find((k) => k.opacity === 1)!.t).toBeCloseTo(i * 0.25, 9));
  for (const t of type) expect(t.keyframes[t.keyframes.length - 1].opacity).toBe(0);

  const quiet = planSting('breathe', 24, { ...OPTS, words: WORDS });
  const starts = quiet.tracks.filter((t) => t.target === 'word').map((t) => t.keyframes.find((k) => k.opacity === 1)!.t);
  for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
  for (const k of quiet.tracks.flatMap((t) => t.keyframes)) expect(k.transform ?? '').not.toMatch(/rotate\([1-9]|scale\((?!1\))/);
  const spacing = quiet.tracks.find((t) => t.target === 'root')!.keyframes;
  expect(spacing.map((k) => k.letterSpacing)).toEqual(['0.04em', '0.22em']);
});

test('StingClock.steer follows a moving forecast without running backwards or jumping', () => {
  const clock = new StingClock(0, 0, 0.5, 0);
  clock.advance(1, 2, true); // 2 beats
  // the drop moved half a beat later: hold still rather than run back
  expect(clock.steer(1.5, 1.9)).toBe(1.9);
  // earlier: catch up, at most twice the frame's step
  const from = clock.value;
  clock.advance(1.05, 2.1, true);
  expect(clock.steer(3, from)).toBeCloseTo(from + 0.2, 9);
  // a target far away is another drop
  expect(clock.steer(40, clock.value)).toBe(clock.value);
});

test('text stings: phrases split into lines and words; every look is plain CSS', () => {
  expect(splitPhrase('Live Laugh Love')).toEqual([['Live', 'Laugh', 'Love']]);
  expect(splitPhrase('Gag me / with a spoon')).toEqual([['Gag', 'me'], ['with', 'a', 'spoon']]);
  expect(splitPhrase('a\n\n  b ')).toEqual([['a'], ['b']]);
  for (const look of STING_LOOKS) expect(lookCss(look)).not.toMatch(/url\(|@|expression|</);
  const s = normalizeSting({ id: 't', text: '  <b>hi</b>\u0007 there\n', font: 'wingdings', look: 'lava' })!;
  expect(s).toMatchObject({ text: '<b>hi</b> there', font: 'impact', look: 'plain', rev: 0 });
  expect(normalizeSting({ id: 't', text: 'x'.repeat(500) })!.text.length).toBe(STING_LIMITS.textChars);
});

test('saved built-ins of an older revision are dropped, all but enabled; text stings survive a reload', () => {
  const live = BUILT_IN_STINGS.find((s) => s.id === 'ext-live-laugh')!;
  expect(live.rev).toBeGreaterThan(0);
  const loaded = loadStings([
    { ...live, rev: 0, preset: 'wordart', triggers: ['breakdown'], enabled: false, text: 'hacked' },
    { id: 'burst', durBeats: 32 },
    { id: 'sting-x', name: 'Mine', svg: '', text: 'my phrase', preset: 'chant' },
  ]);
  expect(loaded.find((s) => s.id === live.id)).toEqual({ ...live, enabled: false });
  expect(loaded.find((s) => s.id === 'burst')!.durBeats).toBe(32);
  expect(loaded.find((s) => s.id === 'sting-x')).toMatchObject({ text: 'my phrase', preset: 'chant', builtin: false });
  const stored = storedStings(loaded);
  expect(stored.find((s) => s.id === live.id)!.text).toBe('');
  expect(loadStings(stored).find((s) => s.id === live.id)!.text).toBe('Live Laugh Love');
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
    expect(s.preset === 'countdown' || s.text.length > 0 || s.svg.startsWith('<svg')).toBe(true);
  }
  // default bindings of the original marks (the Extinct pack is checked on its own)
  const bound = (trigger: string) =>
    BUILT_IN_STINGS.filter((s) => !s.id.startsWith('ext-') && s.enabled && s.triggers.includes(trigger as never)).map((s) => s.preset);
  expect(bound('drop')).toEqual(['stamp']);
  expect(bound('predrop')).toEqual(['countdown']);
  expect(bound('countin')).toEqual(['countdown']);
  expect(bound('buildup')).toEqual(['draw-on']);
  expect(bound('breakdown')).toEqual(['drift', ...Array(10).fill('breathe')]);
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

test('widen scales the last part huge after a hold; single-part falls back to root', () => {
  const two = planSting('widen', 6, { ...OPTS, parts: 2 });
  const part = two.tracks.find((t) => t.target === 'part');
  expect(part?.index).toBe(1);
  expect(part!.keyframes[0].transform).toBe('scale(1, 1)');
  expect(part!.keyframes.some((f) => f.transform?.startsWith('scale(13'))).toBe(true);
  const one = planSting('widen', 6, { ...OPTS, parts: 1 });
  expect(one.tracks.length).toBe(1);
  expect(one.tracks[0].target).toBe('root');
  expect(one.tracks[0].keyframes.some((f) => f.transform?.startsWith('scale(6'))).toBe(true);
  const twee = EXTINCT_STINGS.find((s) => s.id === 'ext-twee')!;
  const bean = EXTINCT_STINGS.find((s) => s.id === 'ext-bean-mouth')!;
  expect(twee).toMatchObject({ preset: 'stamp', triggers: ['peak'], world: 'light' });
  expect(bean).toMatchObject({ preset: 'widen', world: 'light' });
  expect(bean.svg.match(/<g[\s>]/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
});

test('deflate waves articulated parts then collapses into part 5; fewer than 6 parts falls back to root', () => {
  const rig = planSting('deflate', 6, { ...OPTS, parts: 6 });
  const parts = rig.tracks.filter((t) => t.target === 'part');
  expect(parts.map((t) => t.index)).toEqual([0, 1, 2, 3, 4, 5]);
  const arm = parts.find((t) => t.index === 3)!;
  expect(arm.origin).toBe('10% 86%');
  expect(arm.keyframes.some((f) => f.transform?.includes('rotate(18deg)'))).toBe(true);
  expect(arm.keyframes[arm.keyframes.length - 1].opacity).toBe(0);
  const puddle = parts.find((t) => t.index === 5)!;
  expect(puddle.keyframes[0].opacity).toBe(0);
  expect(puddle.keyframes[puddle.keyframes.length - 1].opacity).toBe(1);
  // standing limbs vanish at the same beat the deflated puddle snaps in
  const revealAt = puddle.keyframes.find((f) => f.opacity === 1)!.t;
  const vanishAt = arm.keyframes.find((f) => f.opacity === 0)!.t;
  expect(revealAt).toBeCloseTo(vanishAt, 6);

  const fallback = planSting('deflate', 6, { ...OPTS, parts: 2 });
  expect(fallback.tracks.length).toBe(1);
  expect(fallback.tracks[0].target).toBe('root');
  expect(fallback.tracks[0].keyframes.some((f) => f.transform?.includes('scale(1.45, 0.14)'))).toBe(true);

  const corp = EXTINCT_STINGS.find((s) => s.id === 'ext-memphis-subvert')!;
  expect(corp).toMatchObject({ preset: 'deflate', world: 'light' });
  expect(corp.svg.match(/<g>/g)?.length).toBe(6);
});

test('streak zips left-to-right and steps sprite parts one at a time; single part zips root only', () => {
  const multi = planSting('streak', 6, { ...OPTS, parts: 4 });
  const root = multi.tracks.find((t) => t.target === 'root' && t.keyframes[0].transform)!;
  expect(root.keyframes[0].transform).toMatch(/^translate\(-170%/);
  expect(root.keyframes[root.keyframes.length - 1].transform).toMatch(/^translate\(170%/);
  const parts = multi.tracks.filter((t) => t.target === 'part');
  expect(parts.map((t) => t.index)).toEqual([0, 1, 2, 3]);
  // at every stepped tick before the end, exactly one sprite frame is visible
  for (const t of [0, 0.25, 0.5, 0.75, 1.5, 3.25]) {
    const visible = parts.filter((p) => at(p.keyframes, t).opacity === 1).map((p) => p.index);
    expect(visible.length).toBe(1);
  }

  const single = planSting('streak', 6, { ...OPTS, parts: 1 });
  expect(single.tracks.every((t) => t.target === 'root')).toBe(true);

  const comet = EXTINCT_STINGS.find((s) => s.id === 'ext-comet-dino')!;
  expect(comet).toMatchObject({ preset: 'streak', world: 'light' });
  expect(comet.svg.match(/<g>/g)?.length).toBe(4);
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

test('progress fills in steps and stalls at 99 % on the drop; whisper only fades and rises', () => {
  const plan = planSting('progress', 6, { meter: 4, shapes: 1, barCountdown: true });
  const bar = plan.tracks.find((t) => t.target === 'shape')!;
  expect(bar.index).toBe(0);
  const offsets = bar.keyframes.map((k) => k.strokeDashoffset!);
  for (let i = 1; i < offsets.length; i++) expect(offsets[i]).toBeLessThanOrEqual(offsets[i - 1]);
  const atDrop = bar.keyframes.find((k) => k.t === 4)!;
  expect(atDrop.strokeDashoffset).toBeCloseTo(DRAW_HIDDEN * 0.01, 9);
  expect(bar.keyframes[bar.keyframes.length - 1]).toMatchObject({ t: 6 });
  // 3/4: the bar before the drop has three beats
  const waltz = planSting('progress', 6, { meter: 3, shapes: 1, barCountdown: true });
  expect(waltz.tracks[1].keyframes.some((k) => k.t === 3 && k.strokeDashoffset! < 0.02)).toBe(true);

  const quiet = planSting('whisper', 24, OPTS);
  for (const k of quiet.tracks.flatMap((t) => t.keyframes)) {
    expect(k.transform ?? '').not.toMatch(/rotate|scale|skew/);
  }
});

test('in Duality mode the picker plays only stings of the side on screen', () => {
  const light = sting('light', { world: 'light' });
  const dark = sting('dark', { world: 'dark' });
  const both = sting('both', {});
  const picker = new StingPicker();
  const darkPicks = [1, 2, 3, 4].map((at) => picker.pick([light, dark, both], 'drop', at, 'dark')?.id);
  expect(new Set(darkPicks)).toEqual(new Set(['dark', 'both']));
  const lightPicks = [5, 6, 7, 8].map((at) => picker.pick([light, dark, both], 'drop', at, 'light')?.id);
  expect(new Set(lightPicks)).toEqual(new Set(['light', 'both']));
  // Outside Duality mode the side is ignored.
  const all = new Set([9, 10, 11, 12, 13, 14].map((at) => picker.pick([light, dark, both], 'drop', at)?.id));
  expect(all).toEqual(new Set(['light', 'dark', 'both']));
  expect(normalizeSting({ id: 'x', world: 'sideways' })!.world).toBe('any');
});

test('the picker plays only stings of the set on screen; unscoped stings play everywhere', () => {
  const joke = sting('joke', { styles: ['extinct', 'fossil-record'] });
  const soft = sting('soft', { styles: ['bloom'] });
  const any = sting('any', {});
  const picker = new StingPicker();
  const bloom = new Set([1, 2, 3, 4].map((at) => picker.pick([joke, soft, any], 'drop', at, undefined, 'bloom')?.id));
  expect(bloom).toEqual(new Set(['soft', 'any']));
  const fossil = new Set([5, 6, 7, 8].map((at) => picker.pick([joke, soft, any], 'drop', at, undefined, 'fossil-record')?.id));
  expect(fossil).toEqual(new Set(['joke', 'any']));
  // An imported set no sting names: only unscoped stings.
  expect(new Set([9, 10, 11].map((at) => picker.pick([joke, soft, any], 'drop', at, undefined, 'imported')?.id))).toEqual(new Set(['any']));
  // No set (All): everything.
  expect(new Set([12, 13, 14, 15].map((at) => picker.pick([joke, soft, any], 'drop', at)?.id))).toEqual(new Set(['joke', 'soft', 'any']));
  expect(normalizeSting({ id: 'x', styles: ['bloom', 7, '', 'bloom', 'extinct'] })!.styles).toEqual(['bloom', 'extinct']);
  expect(normalizeSting({ id: 'y' })!.styles).toEqual([]);
});

test('section stings play at most once every 8 bars; drops and countdowns are not budgeted', () => {
  const groove = sting('g', { triggers: ['groove', 'phrase', 'peak'] });
  const drop = sting('d', { triggers: ['drop'] });
  const picker = new StingPicker();
  const period = 0.5;
  const bar = 4 * period;
  expect(picker.pick([groove, drop], 'phrase', 100, undefined, undefined, period, 4)?.id).toBe('g');
  // Two bars later a peak is held back; a drop is not.
  expect(picker.pick([groove, drop], 'peak', 100 + 2 * bar, undefined, undefined, period, 4)).toBeNull();
  expect(picker.pick([groove, drop], 'drop', 100 + 2 * bar, undefined, undefined, period, 4)?.id).toBe('d');
  expect(picker.pick([groove, drop], 'groove', 100 + 7 * bar, undefined, undefined, period, 4)).toBeNull();
  // The next phrase boundary, 8 bars on, plays.
  expect(picker.pick([groove, drop], 'phrase', 100 + 8 * bar, undefined, undefined, period, 4)?.id).toBe('g');
  // A show reset (time going back) does not block.
  expect(picker.pick([groove, drop], 'phrase', 3, undefined, undefined, period, 4)?.id).toBe('g');
});

test('jokes stay in Extinct Futures and Fossil Record and never land on the drop', () => {
  const punchlines = ['ext-hand', 'ext-epic-fail', 'ext-not', 'ext-da-bomb', 'ext-twee'];
  for (const s of EXTINCT_STINGS) {
    expect(s.styles, s.id).toEqual(['extinct', 'fossil-record']);
    if (punchlines.includes(s.id)) expect(s.triggers, s.id).not.toContain('drop');
  }
  for (const s of BUILT_IN_STINGS.filter((d) => d.id.startsWith('mantra-'))) expect(s.styles).toEqual(['inner-landscape']);
  expect(BUILT_IN_STINGS.every((s) => s.rev === 2)).toBe(true);
});

test('the dark side gets lowercase mantras only; the Extinct pack and the loud marks stay light', () => {
  for (const s of EXTINCT_STINGS) expect(s.world, s.id).toBe('light');
  const mantras = BUILT_IN_STINGS.filter((s) => s.id.startsWith('mantra-'));
  expect(mantras.length).toBe(10);
  for (const s of mantras) {
    expect(s).toMatchObject({ world: 'dark', enabled: true, preset: 'breathe', look: 'whisper', font: 'serif', triggers: ['breakdown'] });
    expect(s.y).toBeGreaterThan(2 / 3);
    expect(s.text).toBe(s.text.toLowerCase());
  }
  expect(mantras.map((s) => s.text)).toContain('i protect my inner landscape from all harm');
  const darkBreakdown = BUILT_IN_STINGS.filter((s) => s.enabled && s.triggers.includes('breakdown') && s.world !== 'light');
  for (const s of darkBreakdown) expect(['whisper', 'drift', 'breathe']).toContain(s.preset);
  const installer = EXTINCT_STINGS.find((s) => s.id === 'ext-installer')!;
  expect(installer).toMatchObject({ preset: 'progress', triggers: ['predrop', 'countin'], enabled: true });
  // a count-in fills the bar over two bars, to 99 % on the drop
  const fill = planSting('progress', 6, { meter: 4, shapes: 1, barCountdown: false, countIn: true });
  expect(fill.dropBeat).toBe(8);
  expect(fill.beats).toBeGreaterThanOrEqual(10);
  // the light side's phrases move word by word
  const live = EXTINCT_STINGS.find((s) => s.id === 'ext-live-laugh')!;
  expect(live).toMatchObject({ text: 'Live Laugh Love', preset: 'slam', world: 'light' });
  expect(EXTINCT_STINGS.filter((s) => s.text && ['slam', 'chant', 'type-on'].includes(s.preset)).length).toBeGreaterThanOrEqual(10);
  // the progress bar is the mark's last shape
  expect(installer.svg.trimEnd().endsWith('stroke-linecap="butt"/></svg>')).toBe(true);
});
