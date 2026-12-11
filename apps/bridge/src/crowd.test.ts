import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDoodleSvg, CROWD_LIMITS, CrowdEngine, sanitizeGuestText } from './crowd';

describe('crowd sanitizers', () => {
  it('sanitizes guest text, clamps to 40 chars, and blocks slurs', () => {
    expect(sanitizeGuestText('  Hello   <script>  world!  ')).toEqual({ ok: true, text: 'Hello script world!' });
    const long = sanitizeGuestText('a'.repeat(80));
    expect(long.ok).toBe(true);
    if (long.ok) expect(long.text.length).toBe(CROWD_LIMITS.textMaxChars);
    expect(sanitizeGuestText('x').ok).toBe(false);
    expect(sanitizeGuestText('you are a nazi').ok).toBe(false);
  });

  it('builds safe SVG strictly from numeric strokes and enforces limits', () => {
    const res = buildDoodleSvg([{ color: 1, width: 8, points: [10, 20, 100, 150, 200, 220] }]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">');
      expect(res.svg).toContain('M10 20 L100 150 L200 220');
      expect(res.svg).not.toContain('script');
    }
    expect(buildDoodleSvg([]).ok).toBe(false);
    expect(buildDoodleSvg([{ color: 0, width: 4, points: [NaN, 10] }]).ok).toBe(false);
    const tooMany = Array.from({ length: CROWD_LIMITS.maxStrokes + 1 }, () => ({ color: 0, width: 4, points: [10, 10, 20, 20] }));
    expect(buildDoodleSvg(tooMany).ok).toBe(false);
  });
});

describe('CrowdEngine', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  function setupEngine(sessionFile?: string): CrowdEngine {
    const engine = new CrowdEngine({ sessionFile });
    engine.updateShowContext({
      bpm: 128,
      state: 'GROOVE',
      world: 'light',
      style: 'extinct-futures',
      stings: [
        { id: 'ext-rofl', name: 'ROFLCOPTER', world: 'light', enabled: true, builtin: true, preset: 'slam', text: 'ROFL' },
        { id: 'mantra-1', name: 'Mantra', world: 'dark', enabled: true, builtin: true, preset: 'breathe', text: 'ash' },
      ],
      styles: [
        { id: 'bloom', name: 'Bloom', world: 'light' },
        { id: 'fossil-record', name: 'Fossil Record', world: 'light' },
      ],
      transitions: [
        { id: 'chomp', name: 'Rex Chomp' },
        { id: 'shatter', name: 'Shatter' },
      ],
    });
    return engine;
  }

  it('queues submissions by default, approves with trigger, and removes all content on ban', () => {
    const engine = setupEngine();
    const t0 = 1_000_000;
    const sub = engine.submitText('guest-alpha1', 'LET IT RIP', t0);
    expect(sub.ok).toBe(true);
    if (!sub.ok) return;
    expect(sub.item.status).toBe('pending');
    expect(sub.trigger).toBeUndefined();

    const approved = engine.approveItem(sub.item.id);
    expect(approved.ok).toBe(true);
    expect(approved.trigger?.t).toBe('crowdFireText');

    // Cooldown prevents immediate second text from same guest.
    expect(engine.submitText('guest-alpha1', 'SPAM', t0 + 1000).ok).toBe(false);

    // Auto-allow fires immediately.
    engine.updateSettings({ moderation: 'auto' });
    const doodle = engine.submitDoodle('guest-beta22', [{ color: 0, width: 6, points: [10, 10, 50, 80] }], t0);
    expect(doodle.ok).toBe(true);
    if (!doodle.ok) return;
    expect(doodle.item.status).toBe('approved');
    expect(doodle.trigger?.t).toBe('crowdFireDoodle');

    // Another guest upvotes the doodle.
    expect(engine.voteDoodle('guest-gamma3', doodle.item.id).ok).toBe(true);
    const sync = engine.buildHostSync();
    expect(sync.doodles.length).toBe(1);
    expect(sync.doodles[0].votes).toBe(2);
    expect(sync.doodles[0].weight).toBeGreaterThan(1);
    expect(sync.doodles[0].weight).toBeLessThanOrEqual(CROWD_LIMITS.maxWeight);

    // Banning removes the guest's doodles and blocks future actions.
    engine.banGuest('guest-beta22');
    expect(engine.buildHostSync().doodles.length).toBe(0);
    expect(engine.submitText('guest-beta22', 'HELLO AGAIN', t0 + 60_000).ok).toBe(false);
  });

  it('computes bounded sting weights, enforces world visibility & cooldowns, and zeroes weights when muted', () => {
    const engine = setupEngine();
    const guestState = engine.buildGuestState('guest-111111', 3);
    // Only light-side sting is visible while on light side.
    expect(guestState.stings.map((s) => s.id)).toEqual(['ext-rofl']);

    expect(engine.voteSting('guest-111111', 'ext-rofl').ok).toBe(true);
    expect(engine.votePhrase('guest-111111', 'style', 'bloom').ok).toBe(true);
    expect(engine.votePhrase('guest-111111', 'transition', 'chomp').ok).toBe(true);

    const sync = engine.buildHostSync();
    expect(sync.stingWeights['ext-rofl']).toBeGreaterThan(1);
    expect(sync.stingWeights['ext-rofl']).toBeLessThanOrEqual(CROWD_LIMITS.maxWeight);
    expect(sync.phraseVotes.topStyle).toEqual({ id: 'bloom', votes: 1, total: 1 });
    expect(sync.phraseVotes.topTransition).toEqual({ id: 'chomp', votes: 1, total: 1 });

    // Triggering works once then hits cooldown.
    expect(engine.triggerSting('guest-111111', 'ext-rofl', 100_000).ok).toBe(true);
    expect(engine.triggerSting('guest-111111', 'ext-rofl', 101_000).ok).toBe(false);
    // Global cooldown blocks another guest immediately after.
    expect(engine.triggerSting('guest-222222', 'ext-rofl', 101_000).ok).toBe(false);
    expect(engine.triggerSting('guest-222222', 'ext-rofl', 105_000).ok).toBe(true);

    // Muting clears influence, doodles, weights, and phrase votes on host sync.
    engine.updateSettings({ muted: true });
    const muted = engine.buildHostSync();
    expect(muted.influence).toBe(0);
    expect(muted.stingWeights).toEqual({});
    expect(muted.phraseVotes.topStyle).toBeNull();
  });

  it('persists approved doodles and bans across restarts and resets cleanly', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'autovj-crowd-'));
    dirs.push(dir);
    const file = path.join(dir, 'party-session.json');

    const a = setupEngine(file);
    a.updateSettings({ moderation: 'auto', influence: 0.8 });
    a.submitDoodle('guest-one111', [{ color: 2, width: 5, points: [20, 20, 120, 120] }], 50_000);
    a.banGuest('guest-bad999');
    await a.flushSave();

    const b = setupEngine(file);
    await b.load();
    expect(b.getSettings().influence).toBeCloseTo(0.8, 3);
    expect(b.buildVjState(0).doodles.length).toBe(1);
    expect(b.buildVjState(0).bannedCount).toBe(1);

    b.resetSession();
    expect(b.buildVjState(0).doodles.length).toBe(0);
    expect(b.buildVjState(0).bannedCount).toBe(0);
  });
  it('caps the per-guest maps and voter sets', () => {
    const engine = setupEngine();
    engine.updateSettings({ moderation: 'auto' });
    const internals = engine as unknown as { cooldowns: Map<string, unknown> };
    const guest = (i: number): string => `guest-${i.toString().padStart(6, '0')}`;
    for (let i = 0; i < CROWD_LIMITS.maxGuests + 1; i++) {
      expect(engine.submitText(guest(i), 'HELLO', 1_000_000).ok).toBe(true);
    }
    expect(internals.cooldowns.size).toBe(CROWD_LIMITS.maxGuests);

    // One sting, one vote per guest: the guest past the cap is refused.
    let last: { ok: boolean } = { ok: true };
    for (let i = 0; i < CROWD_LIMITS.maxGuests + 1; i++) last = engine.voteSting(guest(i), 'ext-rofl');
    expect(last.ok).toBe(false);
  });
  it('refuses a vote for a sting the current world cannot show', () => {
    const engine = setupEngine();
    // The show is in the light world; mantra-1 is a dark-world sting.
    expect(engine.voteSting('guest-alpha1', 'mantra-1').ok).toBe(false);
    expect(engine.voteSting('guest-alpha1', 'ext-rofl').ok).toBe(true);
  });
  it('keeps the newest approved shoutout at the cap', () => {
    const engine = setupEngine();
    const ids: string[] = [];
    for (let i = 0; i < CROWD_LIMITS.maxShoutouts + 1; i++) {
      const res = engine.submitText(`guest-${i.toString().padStart(6, '0')}`, `HELLO ${i}`, 1_000_000 + i * 1000);
      expect(res.ok).toBe(true);
      if (res.ok) ids.push(res.item.id);
    }
    for (const id of ids) engine.approveItem(id);
    const shoutouts = engine.buildVjState(0).shoutouts.map((s) => s.id);
    expect(shoutouts).toContain(ids[ids.length - 1]);
    expect(shoutouts).not.toContain(ids[0]);
  });
});
