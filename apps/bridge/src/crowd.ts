/**
 * Crowd interaction engine for the bridge: handles guest sessions, cooldowns,
 * bans, sting probability voting, kinetic text shoutouts, neon doodle SVG
 * generation + voting, light-touch phrase voting, and JSON session persistence.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type ModerationMode = 'queue' | 'auto';
export type CrowdItemKind = 'text' | 'doodle';

export interface DoodleStroke {
  /** Index into the 4-color neon palette (0..3). */
  color: number;
  /** Stroke width in canvas units (2..12). */
  width: number;
  /** Flat [x0, y0, x1, y1, ...] points in 0..320 canvas space. */
  points: number[];
}

export interface CrowdSubmission {
  id: string;
  kind: CrowdItemKind;
  guestId: string;
  createdAt: number;
  status: 'pending' | 'approved';
  /** Short phrase for `text` items (<= 40 chars). */
  text?: string;
  /** Safe SVG built strictly from validated numeric DoodleStrokes for `doodle` items. */
  svg?: string;
  /** Preset chosen for playback (`draw-on`/`drift` for doodles, `slam`/`chant`/`whisper` for text). */
  preset: string;
  /** Upvotes by unique guestId. */
  votes: string[];
}

export interface CrowdSettings {
  enabled: boolean;
  muted: boolean;
  /** 0..1 master crowd influence on sting weights and phrase nudges. */
  influence: number;
  moderation: ModerationMode;
  allowSoundboard: boolean;
  allowText: boolean;
  allowDoodles: boolean;
  allowVoting: boolean;
}

export interface CrowdCatalogSting {
  id: string;
  name: string;
  world: 'any' | 'light' | 'dark';
  enabled: boolean;
  builtin: boolean;
  preset: string;
  text: string;
}

export interface CrowdCatalogStyle {
  id: string;
  name: string;
  world?: 'light' | 'dark';
}

export interface CrowdCatalogTransition {
  id: string;
  name: string;
}

export interface CrowdShowContext {
  bpm: number | null;
  state: string | null;
  world: 'light' | 'dark' | '';
  style: string;
  palette: [number, number, number][];
  stings: CrowdCatalogSting[];
  styles: CrowdCatalogStyle[];
  transitions: CrowdCatalogTransition[];
}

export interface CrowdPublicDoodle {
  id: string;
  svg: string;
  votes: number;
  voted: boolean;
  createdAt: number;
}

export interface CrowdGuestState {
  settings: CrowdSettings;
  banned: boolean;
  crowdCount: number;
  show: {
    bpm: number | null;
    state: string | null;
    world: 'light' | 'dark' | '';
    style: string;
    palette: [number, number, number][];
  };
  stings: Array<{ id: string; name: string; world: string; votes: number; voted: boolean }>;
  doodles: CrowdPublicDoodle[];
  shoutouts: Array<{ id: string; text: string; createdAt: number }>;
  styleVotes: Array<{ id: string; name: string; votes: number; voted: boolean }>;
  transitionVotes: Array<{ id: string; name: string; votes: number; voted: boolean }>;
  cooldowns: { triggerMs: number; textMs: number; doodleMs: number };
}

export interface CrowdVjState {
  settings: CrowdSettings;
  crowdCount: number;
  bannedCount: number;
  pending: CrowdSubmission[];
  doodles: CrowdSubmission[];
  shoutouts: CrowdSubmission[];
  topStingVotes: Array<{ id: string; name: string; votes: number }>;
  styleVotes: Array<{ id: string; name: string; votes: number }>;
  transitionVotes: Array<{ id: string; name: string; votes: number }>;
}

export interface CrowdHostSync {
  enabled: boolean;
  muted: boolean;
  influence: number;
  /** Bounded sting probability/pick multipliers (1.0 .. 2.5) for built-in and doodle stings. */
  stingWeights: Record<string, number>;
  /** Approved crowd doodles to keep in StingLayer rotation. */
  doodles: Array<{ id: string; svg: string; preset: string; votes: number; weight: number }>;
  /** Leading phrase votes (soft nudge only; host enforces VJ lock + probability cap). */
  phraseVotes: {
    topStyle: { id: string; votes: number; total: number } | null;
    topTransition: { id: string; votes: number; total: number } | null;
  };
}

export type CrowdHostTrigger =
  | { t: 'crowdTriggerSting'; stingId: string }
  | { t: 'crowdFireText'; id: string; text: string; preset: string }
  | { t: 'crowdFireDoodle'; id: string; svg: string; preset: string };

interface PersistedSession {
  v: 1;
  settings: CrowdSettings;
  banned: string[];
  items: CrowdSubmission[];
}

export const CROWD_LIMITS = {
  textMaxChars: 40,
  maxStrokes: 24,
  maxPoints: 400,
  maxDoodles: 24,
  maxShoutouts: 16,
  maxPending: 40,
  triggerCooldownMs: 12_000,
  globalTriggerCooldownMs: 4_000,
  textCooldownMs: 25_000,
  doodleCooldownMs: 30_000,
  maxWeight: 2.5,
  /** Ceiling on per-guest maps and voter sets, so a flood cannot grow them without bound. */
  maxGuests: 4096,
} as const;

const NEON_COLORS = ['#7be0c0', '#ff6ad5', '#ffd166', '#6ec6ff'] as const;

/** Minimal word-boundary profanity/slur filter for auto-allow mode. */
const BLOCKED_WORDS =
  /\b(nigg(?:er|a)s?|fagg?ot?s?|kike|chink|spic|wetback|cunt|retard(?:ed)?|hitler|nazi|kill\s+your\s*self|kys)\b/i;

export const DEFAULT_CROWD_SETTINGS: CrowdSettings = {
  enabled: true,
  muted: false,
  influence: 0.6,
  moderation: 'queue',
  allowSoundboard: true,
  allowText: true,
  allowDoodles: true,
  allowVoting: true,
};

export function sanitizeGuestText(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Text is required' };
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f<>`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CROWD_LIMITS.textMaxChars);
  if (cleaned.length < 2) return { ok: false, error: 'Message is too short' };
  if (BLOCKED_WORDS.test(cleaned)) return { ok: false, error: 'Message blocked by filter' };
  return { ok: true, text: cleaned };
}

/**
 * Builds a strict, self-contained SVG string from validated numeric polyline
 * strokes. No guest markup ever crosses the wire.
 */
export function buildDoodleSvg(rawStrokes: unknown): { ok: true; svg: string } | { ok: false; error: string } {
  if (!Array.isArray(rawStrokes) || rawStrokes.length === 0) {
    return { ok: false, error: 'Draw at least one stroke first' };
  }
  if (rawStrokes.length > CROWD_LIMITS.maxStrokes) {
    return { ok: false, error: `Too many strokes (max ${CROWD_LIMITS.maxStrokes})` };
  }
  let totalPoints = 0;
  const paths: string[] = [];

  for (const item of rawStrokes) {
    if (!item || typeof item !== 'object') return { ok: false, error: 'Invalid stroke' };
    const s = item as Partial<DoodleStroke>;
    const colorIdx = typeof s.color === 'number' && Number.isInteger(s.color) ? Math.max(0, Math.min(NEON_COLORS.length - 1, s.color)) : 0;
    const width = typeof s.width === 'number' && Number.isFinite(s.width) ? Math.max(2, Math.min(14, Math.round(s.width))) : 6;
    if (!Array.isArray(s.points) || s.points.length < 2 || s.points.length % 2 !== 0) {
      return { ok: false, error: 'Invalid stroke points' };
    }
    const pts = s.points.length / 2;
    totalPoints += pts;
    if (totalPoints > CROWD_LIMITS.maxPoints) {
      return { ok: false, error: `Doodle too complex (max ${CROWD_LIMITS.maxPoints} points)` };
    }
    const coords: string[] = [];
    for (let i = 0; i < s.points.length; i += 2) {
      const x = Number(s.points[i]);
      const y = Number(s.points[i + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'Non-finite coordinate' };
      const cx = Math.max(4, Math.min(316, Math.round(x * 10) / 10));
      const cy = Math.max(4, Math.min(316, Math.round(y * 10) / 10));
      coords.push(i === 0 ? `M${cx} ${cy}` : `L${cx} ${cy}`);
    }
    // Single-point tap becomes a short dot segment so round linecap renders cleanly.
    if (pts === 1) {
      const x = Math.max(4, Math.min(316, Math.round(Number(s.points[0]) * 10) / 10));
      const y = Math.max(4, Math.min(316, Math.round(Number(s.points[1]) * 10) / 10));
      coords.push(`L${(x + 0.5).toFixed(1)} ${y}`);
    }
    const strokeColor = NEON_COLORS[colorIdx];
    paths.push(
      `<path d="${coords.join(' ')}" fill="none" stroke="${strokeColor}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">${paths.join('')}</svg>`;
  return { ok: true, svg };
}

function validGuestId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (trimmed.length < 6 || trimmed.length > 64 || !/^[\w-]+$/.test(trimmed)) return null;
  return trimmed;
}

export class CrowdEngine {
  private settings: CrowdSettings = { ...DEFAULT_CROWD_SETTINGS };
  private readonly banned = new Set<string>();
  private items: CrowdSubmission[] = [];
  /** stingId -> set of guestIds */
  private readonly stingVotes = new Map<string, Set<string>>();
  /** guestId -> voted styleId */
  private readonly styleVotes = new Map<string, string>();
  /** guestId -> voted transitionId */
  private readonly transitionVotes = new Map<string, string>();
  /** guestId -> last action timestamps (ms) */
  private readonly cooldowns = new Map<string, { trigger: number; text: number; doodle: number }>();
  private lastGlobalTrigger = 0;
  private seq = 0;
  private show: CrowdShowContext = {
    bpm: null,
    state: null,
    world: '',
    style: '',
    palette: [],
    stings: [],
    styles: [],
    transitions: [],
  };
  private readonly sessionFile: string | null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: { sessionFile?: string | null } = {}) {
    this.sessionFile = options.sessionFile ?? null;
  }

  async load(): Promise<void> {
    if (!this.sessionFile) return;
    try {
      const raw = JSON.parse(await readFile(this.sessionFile, 'utf8')) as Partial<PersistedSession>;
      if (raw.v !== 1) return;
      if (raw.settings && typeof raw.settings === 'object') {
        this.settings = {
          ...DEFAULT_CROWD_SETTINGS,
          enabled: typeof raw.settings.enabled === 'boolean' ? raw.settings.enabled : DEFAULT_CROWD_SETTINGS.enabled,
          muted: typeof raw.settings.muted === 'boolean' ? raw.settings.muted : DEFAULT_CROWD_SETTINGS.muted,
          influence:
            typeof raw.settings.influence === 'number' && Number.isFinite(raw.settings.influence)
              ? Math.max(0, Math.min(1, raw.settings.influence))
              : DEFAULT_CROWD_SETTINGS.influence,
          moderation: raw.settings.moderation === 'auto' ? 'auto' : 'queue',
          allowSoundboard: raw.settings.allowSoundboard !== false,
          allowText: raw.settings.allowText !== false,
          allowDoodles: raw.settings.allowDoodles !== false,
          allowVoting: raw.settings.allowVoting !== false,
        };
      }
      if (Array.isArray(raw.banned)) {
        for (const id of raw.banned) {
          const valid = validGuestId(id);
          if (valid) this.banned.add(valid);
        }
      }
      if (Array.isArray(raw.items)) {
        this.items = raw.items
          .filter(
            (i): i is CrowdSubmission =>
              Boolean(i) &&
              typeof i.id === 'string' &&
              (i.kind === 'text' || i.kind === 'doodle') &&
              typeof i.guestId === 'string' &&
              (i.status === 'pending' || i.status === 'approved') &&
              Array.isArray(i.votes),
          )
          .slice(-60);
      }
    } catch {
      // Fresh session file on first start or corrupt file.
    }
  }

  private scheduleSave(): void {
    if (!this.sessionFile) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushSave();
    }, 300);
    this.saveTimer.unref?.();
  }

  async flushSave(): Promise<void> {
    if (!this.sessionFile) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const data: PersistedSession = {
      v: 1,
      settings: this.settings,
      banned: [...this.banned],
      items: this.items,
    };
    try {
      await mkdir(dirname(this.sessionFile), { recursive: true });
      const tmp = `${this.sessionFile}.tmp`;
      await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      await rename(tmp, this.sessionFile);
    } catch {
      // Persistence failure never breaks the live show.
    }
  }

  updateShowContext(patch: Partial<CrowdShowContext>): void {
    this.show = { ...this.show, ...patch };
  }

  getSettings(): CrowdSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<CrowdSettings>): void {
    this.settings = {
      ...this.settings,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(typeof patch.muted === 'boolean' ? { muted: patch.muted } : {}),
      ...(typeof patch.influence === 'number' && Number.isFinite(patch.influence)
        ? { influence: Math.max(0, Math.min(1, patch.influence)) }
        : {}),
      ...(patch.moderation === 'queue' || patch.moderation === 'auto' ? { moderation: patch.moderation } : {}),
      ...(typeof patch.allowSoundboard === 'boolean' ? { allowSoundboard: patch.allowSoundboard } : {}),
      ...(typeof patch.allowText === 'boolean' ? { allowText: patch.allowText } : {}),
      ...(typeof patch.allowDoodles === 'boolean' ? { allowDoodles: patch.allowDoodles } : {}),
      ...(typeof patch.allowVoting === 'boolean' ? { allowVoting: patch.allowVoting } : {}),
    };
    this.scheduleSave();
  }

  private canInteract(guestId: string): { ok: true } | { ok: false; error: string } {
    if (!this.settings.enabled || this.settings.muted) {
      return { ok: false, error: 'Crowd interaction is paused by the VJ' };
    }
    if (this.banned.has(guestId)) {
      return { ok: false, error: 'Your device is muted by the VJ' };
    }
    return { ok: true };
  }

  private guestCooldowns(guestId: string): { trigger: number; text: number; doodle: number } {
    let entry = this.cooldowns.get(guestId);
    if (!entry) {
      entry = { trigger: 0, text: 0, doodle: 0 };
      this.cooldowns.set(guestId, entry);
      this.capMap(this.cooldowns);
    }
    return entry;
  }

  /** Drops the oldest entry once a per-guest map is full. */
  private capMap<K, V>(map: Map<K, V>): void {
    if (map.size <= CROWD_LIMITS.maxGuests) return;
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }

  /** Curated world-aware stings shown on the soundboard. */
  private visibleStings(): CrowdCatalogSting[] {
    const world = this.show.world;
    return this.show.stings.filter((s) => {
      if (!s.enabled || !s.builtin) return false;
      if (s.preset === 'countdown' || s.preset === 'progress') return false;
      if (world && s.world !== 'any' && s.world !== world) return false;
      return true;
    });
  }

  /** Guest upvotes or toggles their vote on a built-in sting (influences probability softly). */
  voteSting(rawGuestId: unknown, stingId: unknown): { ok: boolean; error?: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowSoundboard) return { ok: false, error: 'Soundboard is off' };
    if (typeof stingId !== 'string' || !this.visibleStings().some((s) => s.id === stingId)) {
      return { ok: false, error: 'Unknown sting' };
    }
    let voters = this.stingVotes.get(stingId);
    if (!voters) {
      voters = new Set();
      this.stingVotes.set(stingId, voters);
    }
    if (voters.has(guestId)) voters.delete(guestId);
    else {
      if (voters.size >= CROWD_LIMITS.maxGuests) return { ok: false, error: 'Vote limit reached' };
      voters.add(guestId);
    }
    return { ok: true };
  }

  /** Guest triggers a beat-quantized built-in sting (subject to personal + global cooldown). */
  triggerSting(
    rawGuestId: unknown,
    stingId: unknown,
    now = Date.now(),
  ): { ok: true; trigger: CrowdHostTrigger } | { ok: false; error: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowSoundboard) return { ok: false, error: 'Soundboard is off' };
    if (typeof stingId !== 'string' || !this.visibleStings().some((s) => s.id === stingId)) {
      return { ok: false, error: 'Sting is not available right now' };
    }
    const cd = this.guestCooldowns(guestId);
    const remainUser = CROWD_LIMITS.triggerCooldownMs - (now - cd.trigger);
    if (remainUser > 0) return { ok: false, error: `Wait ${Math.ceil(remainUser / 1000)}s before triggering again` };
    const remainGlobal = CROWD_LIMITS.globalTriggerCooldownMs - (now - this.lastGlobalTrigger);
    if (remainGlobal > 0) return { ok: false, error: `Room cooldown (${Math.ceil(remainGlobal / 1000)}s)` };

    cd.trigger = now;
    this.lastGlobalTrigger = now;
    return { ok: true, trigger: { t: 'crowdTriggerSting', stingId } };
  }

  /** Guest submits a kinetic text shoutout. */
  submitText(
    rawGuestId: unknown,
    rawText: unknown,
    now = Date.now(),
  ): { ok: true; item: CrowdSubmission; trigger?: CrowdHostTrigger } | { ok: false; error: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowText) return { ok: false, error: 'Text shoutouts are off' };

    const cd = this.guestCooldowns(guestId);
    const remain = CROWD_LIMITS.textCooldownMs - (now - cd.text);
    if (remain > 0) return { ok: false, error: `Wait ${Math.ceil(remain / 1000)}s before sending another shoutout` };

    const clean = sanitizeGuestText(rawText);
    if (!clean.ok) return clean;

    const pendingCount = this.items.filter((i) => i.status === 'pending').length;
    if (this.settings.moderation === 'queue' && pendingCount >= CROWD_LIMITS.maxPending) {
      return { ok: false, error: 'Moderation queue is full; try again shortly' };
    }

    cd.text = now;
    const preset = this.show.world === 'dark' ? 'whisper' : 'slam';
    const status = this.settings.moderation === 'auto' ? 'approved' : 'pending';
    const item: CrowdSubmission = {
      id: `txt-${now.toString(36)}-${(++this.seq).toString(36)}`,
      kind: 'text',
      guestId,
      createdAt: now,
      status,
      text: clean.text,
      preset,
      votes: [guestId],
    };
    this.items.push(item);
    this.trimItems();
    this.scheduleSave();

    const trigger: CrowdHostTrigger | undefined =
      status === 'approved' ? { t: 'crowdFireText', id: item.id, text: clean.text, preset } : undefined;
    return { ok: true, item, trigger };
  }

  /** Guest submits a neon doodle drawn on the phone canvas. */
  submitDoodle(
    rawGuestId: unknown,
    rawStrokes: unknown,
    now = Date.now(),
  ): { ok: true; item: CrowdSubmission; trigger?: CrowdHostTrigger } | { ok: false; error: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowDoodles) return { ok: false, error: 'Doodles are off' };

    const cd = this.guestCooldowns(guestId);
    const remain = CROWD_LIMITS.doodleCooldownMs - (now - cd.doodle);
    if (remain > 0) return { ok: false, error: `Wait ${Math.ceil(remain / 1000)}s before drawing another doodle` };

    const built = buildDoodleSvg(rawStrokes);
    if (!built.ok) return built;

    const pendingCount = this.items.filter((i) => i.status === 'pending').length;
    if (this.settings.moderation === 'queue' && pendingCount >= CROWD_LIMITS.maxPending) {
      return { ok: false, error: 'Moderation queue is full; try again shortly' };
    }

    cd.doodle = now;
    const status = this.settings.moderation === 'auto' ? 'approved' : 'pending';
    const preset = this.show.world === 'dark' ? 'drift' : 'draw-on';
    const item: CrowdSubmission = {
      id: `ddl-${now.toString(36)}-${(++this.seq).toString(36)}`,
      kind: 'doodle',
      guestId,
      createdAt: now,
      status,
      svg: built.svg,
      preset,
      votes: [guestId],
    };
    this.items.push(item);
    this.trimItems();
    this.scheduleSave();

    const trigger: CrowdHostTrigger | undefined =
      status === 'approved' ? { t: 'crowdFireDoodle', id: item.id, svg: built.svg, preset } : undefined;
    return { ok: true, item, trigger };
  }

  /** Guest toggles their upvote on an approved neon doodle. */
  voteDoodle(rawGuestId: unknown, doodleId: unknown): { ok: boolean; error?: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowDoodles) return { ok: false, error: 'Doodles are off' };
    const item = this.items.find((i) => i.id === doodleId && i.kind === 'doodle' && i.status === 'approved');
    if (!item) return { ok: false, error: 'Doodle not found' };
    const idx = item.votes.indexOf(guestId);
    if (idx >= 0) item.votes.splice(idx, 1);
    else {
      if (item.votes.length >= CROWD_LIMITS.maxGuests) return { ok: false, error: 'Vote limit reached' };
      item.votes.push(guestId);
    }
    this.scheduleSave();
    return { ok: true };
  }

  /** Guest casts or changes their soft vote for next style set or transition. */
  votePhrase(rawGuestId: unknown, kind: 'style' | 'transition', id: unknown): { ok: boolean; error?: string } {
    const guestId = validGuestId(rawGuestId);
    if (!guestId) return { ok: false, error: 'Invalid session' };
    const guard = this.canInteract(guestId);
    if (!guard.ok) return guard;
    if (!this.settings.allowVoting) return { ok: false, error: 'Voting is off' };
    if (typeof id !== 'string') return { ok: false, error: 'Invalid choice' };

    if (kind === 'style') {
      if (!this.show.styles.some((s) => s.id === id)) return { ok: false, error: 'Unknown style' };
      if (this.styleVotes.get(guestId) === id) this.styleVotes.delete(guestId);
      else this.styleVotes.set(guestId, id);
      this.capMap(this.styleVotes);
      return { ok: true };
    }
    if (!this.show.transitions.some((t) => t.id === id)) return { ok: false, error: 'Unknown transition' };
    if (this.transitionVotes.get(guestId) === id) this.transitionVotes.delete(guestId);
    else this.transitionVotes.set(guestId, id);
    this.capMap(this.transitionVotes);
    return { ok: true };
  }

  // --- VJ moderation actions ------------------------------------------------

  approveItem(id: string): { ok: boolean; trigger?: CrowdHostTrigger } {
    const item = this.items.find((i) => i.id === id);
    if (!item) return { ok: false };
    item.status = 'approved';
    this.trimItems();
    this.scheduleSave();
    if (item.kind === 'text' && item.text) {
      return { ok: true, trigger: { t: 'crowdFireText', id: item.id, text: item.text, preset: item.preset } };
    }
    if (item.kind === 'doodle' && item.svg) {
      return { ok: true, trigger: { t: 'crowdFireDoodle', id: item.id, svg: item.svg, preset: item.preset } };
    }
    return { ok: true };
  }

  fireItem(id: string): { ok: boolean; trigger?: CrowdHostTrigger } {
    const item = this.items.find((i) => i.id === id && i.status === 'approved');
    if (!item) return { ok: false };
    if (item.kind === 'text' && item.text) {
      return { ok: true, trigger: { t: 'crowdFireText', id: item.id, text: item.text, preset: item.preset } };
    }
    if (item.kind === 'doodle' && item.svg) {
      return { ok: true, trigger: { t: 'crowdFireDoodle', id: item.id, svg: item.svg, preset: item.preset } };
    }
    return { ok: false };
  }

  deleteItem(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    if (this.items.length !== before) {
      this.scheduleSave();
      return true;
    }
    return false;
  }

  banGuest(guestId: string): void {
    const valid = validGuestId(guestId);
    if (!valid) return;
    this.banned.add(valid);
    // Remove all submissions and votes from the banned guest immediately.
    this.items = this.items.filter((i) => i.guestId !== valid);
    for (const item of this.items) {
      item.votes = item.votes.filter((v) => v !== valid);
    }
    for (const voters of this.stingVotes.values()) voters.delete(valid);
    this.styleVotes.delete(valid);
    this.transitionVotes.delete(valid);
    this.scheduleSave();
  }

  clearVotes(kind: 'all' | 'style' | 'transition' | 'stings' = 'all'): void {
    if (kind === 'all' || kind === 'style') this.styleVotes.clear();
    if (kind === 'all' || kind === 'transition') this.transitionVotes.clear();
    if (kind === 'all' || kind === 'stings') this.stingVotes.clear();
  }

  resetSession(): void {
    this.items = [];
    this.banned.clear();
    this.stingVotes.clear();
    this.styleVotes.clear();
    this.transitionVotes.clear();
    this.cooldowns.clear();
    this.scheduleSave();
  }

  private trimItems(): void {
    const pending = this.items.filter((i) => i.status === 'pending').slice(-CROWD_LIMITS.maxPending);
    const shoutouts = this.items
      .filter((i) => i.status === 'approved' && i.kind === 'text')
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-CROWD_LIMITS.maxShoutouts);
    // Keep doodles with highest votes (tie-break newest) so popular doodles stay in rotation longer.
    const doodles = this.items
      .filter((i) => i.status === 'approved' && i.kind === 'doodle')
      .sort((a, b) => b.votes.length - a.votes.length || b.createdAt - a.createdAt)
      .slice(0, CROWD_LIMITS.maxDoodles);
    this.items = [...pending, ...shoutouts, ...doodles];
  }

  // --- Views ----------------------------------------------------------------

  private tallyMap(votes: Map<string, string>): Map<string, number> {
    const counts = new Map<string, number>();
    for (const choice of votes.values()) counts.set(choice, (counts.get(choice) ?? 0) + 1);
    return counts;
  }

  buildHostSync(): CrowdHostSync {
    const active = this.settings.enabled && !this.settings.muted;
    const influence = active ? this.settings.influence : 0;
    const weights: Record<string, number> = {};

    // Built-in sting soft probability weights (1.0 .. 2.5).
    let maxStingVotes = 0;
    for (const set of this.stingVotes.values()) {
      if (set.size > maxStingVotes) maxStingVotes = set.size;
    }
    if (active && influence > 0 && maxStingVotes > 0) {
      for (const [id, set] of this.stingVotes.entries()) {
        if (set.size <= 0) continue;
        const norm = set.size / maxStingVotes;
        const w = 1 + (CROWD_LIMITS.maxWeight - 1) * influence * norm;
        weights[id] = Math.round(w * 100) / 100;
      }
    }

    const approvedDoodles = this.items
      .filter((i) => i.status === 'approved' && i.kind === 'doodle' && i.svg)
      .sort((a, b) => b.votes.length - a.votes.length || b.createdAt - a.createdAt);
    const maxDoodleVotes = Math.max(1, ...approvedDoodles.map((d) => d.votes.length));
    const doodles = active
      ? approvedDoodles.map((d) => {
          const norm = d.votes.length / maxDoodleVotes;
          const weight = Math.round((1 + (CROWD_LIMITS.maxWeight - 1) * Math.max(0.25, influence) * norm) * 100) / 100;
          const stingId = `crowd-${d.id}`;
          weights[stingId] = weight;
          return { id: d.id, svg: d.svg!, preset: d.preset, votes: d.votes.length, weight };
        })
      : [];

    const pickTop = (votes: Map<string, string>): { id: string; votes: number; total: number } | null => {
      if (!active || !this.settings.allowVoting || votes.size === 0) return null;
      const counts = this.tallyMap(votes);
      let bestId = '';
      let bestVotes = 0;
      for (const [id, count] of counts.entries()) {
        if (count > bestVotes) {
          bestId = id;
          bestVotes = count;
        }
      }
      return bestVotes > 0 ? { id: bestId, votes: bestVotes, total: votes.size } : null;
    };

    return {
      enabled: this.settings.enabled,
      muted: this.settings.muted,
      influence,
      stingWeights: weights,
      doodles,
      phraseVotes: {
        topStyle: pickTop(this.styleVotes),
        topTransition: pickTop(this.transitionVotes),
      },
    };
  }

  buildVjState(crowdCount: number): CrowdVjState {
    const nameOfSting = new Map(this.show.stings.map((s) => [s.id, s.name]));
    const topStingVotes = [...this.stingVotes.entries()]
      .filter(([, set]) => set.size > 0)
      .map(([id, set]) => ({ id, name: nameOfSting.get(id) ?? id, votes: set.size }))
      .sort((a, b) => b.votes - a.votes)
      .slice(0, 12);

    const styleCounts = this.tallyMap(this.styleVotes);
    const transCounts = this.tallyMap(this.transitionVotes);

    return {
      settings: this.getSettings(),
      crowdCount,
      bannedCount: this.banned.size,
      pending: this.items.filter((i) => i.status === 'pending').sort((a, b) => a.createdAt - b.createdAt),
      doodles: this.items
        .filter((i) => i.status === 'approved' && i.kind === 'doodle')
        .sort((a, b) => b.votes.length - a.votes.length || b.createdAt - a.createdAt),
      shoutouts: this.items
        .filter((i) => i.status === 'approved' && i.kind === 'text')
        .sort((a, b) => b.createdAt - a.createdAt),
      topStingVotes,
      styleVotes: this.show.styles.map((s) => ({ id: s.id, name: s.name, votes: styleCounts.get(s.id) ?? 0 })),
      transitionVotes: this.show.transitions.map((t) => ({ id: t.id, name: t.name, votes: transCounts.get(t.id) ?? 0 })),
    };
  }

  buildGuestState(rawGuestId: string | null, crowdCount: number, now = Date.now()): CrowdGuestState {
    const guestId = rawGuestId ? validGuestId(rawGuestId) : null;
    const cd = guestId ? this.cooldowns.get(guestId) : undefined;
    const styleCounts = this.tallyMap(this.styleVotes);
    const transCounts = this.tallyMap(this.transitionVotes);
    const myStyle = guestId ? this.styleVotes.get(guestId) : undefined;
    const myTrans = guestId ? this.transitionVotes.get(guestId) : undefined;

    return {
      settings: this.getSettings(),
      banned: guestId ? this.banned.has(guestId) : false,
      crowdCount,
      show: {
        bpm: this.show.bpm,
        state: this.show.state,
        world: this.show.world,
        style: this.show.style,
        palette: this.show.palette,
      },
      stings: this.visibleStings().map((s) => {
        const voters = this.stingVotes.get(s.id);
        return {
          id: s.id,
          name: s.name,
          world: s.world,
          votes: voters?.size ?? 0,
          voted: guestId ? Boolean(voters?.has(guestId)) : false,
        };
      }),
      doodles: this.items
        .filter((i) => i.status === 'approved' && i.kind === 'doodle' && i.svg)
        .sort((a, b) => b.votes.length - a.votes.length || b.createdAt - a.createdAt)
        .map((d) => ({
          id: d.id,
          svg: d.svg!,
          votes: d.votes.length,
          voted: guestId ? d.votes.includes(guestId) : false,
          createdAt: d.createdAt,
        })),
      shoutouts: this.items
        .filter((i) => i.status === 'approved' && i.kind === 'text' && i.text)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 8)
        .map((s) => ({ id: s.id, text: s.text!, createdAt: s.createdAt })),
      styleVotes: this.show.styles.map((s) => ({
        id: s.id,
        name: s.name,
        votes: styleCounts.get(s.id) ?? 0,
        voted: myStyle === s.id,
      })),
      transitionVotes: this.show.transitions.map((t) => ({
        id: t.id,
        name: t.name,
        votes: transCounts.get(t.id) ?? 0,
        voted: myTrans === t.id,
      })),
      cooldowns: {
        triggerMs: Math.max(
          0,
          CROWD_LIMITS.globalTriggerCooldownMs - (now - this.lastGlobalTrigger),
          cd ? CROWD_LIMITS.triggerCooldownMs - (now - cd.trigger) : 0,
        ),
        textMs: cd ? Math.max(0, CROWD_LIMITS.textCooldownMs - (now - cd.text)) : 0,
        doodleMs: cd ? Math.max(0, CROWD_LIMITS.doodleCooldownMs - (now - cd.doodle)) : 0,
      },
    };
  }
}
