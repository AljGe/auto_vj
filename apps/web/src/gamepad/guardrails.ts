/** Party-safe cooldown and action guardrails for guest controller input. */

import type { ControllerSettings, CooldownPreset, GamepadDiscreteAction } from './types';

export interface CooldownTable {
  flash: number;
  sting: number;
  cut: number;
  style: number;
  hype: number;
  intensity: number;
}

const COOLDOWNS: Record<CooldownPreset, CooldownTable> = {
  chill: { flash: 1.0, sting: 4.0, cut: 8.0, style: 16.0, hype: 12.0, intensity: 0.25 },
  party: { flash: 0.5, sting: 2.0, cut: 4.0, style: 8.0, hype: 6.0, intensity: 0.2 },
  wild: { flash: 0.35, sting: 1.0, cut: 2.0, style: 4.0, hype: 3.0, intensity: 0.15 },
};

/** Strictly below 3 Hz when flash safety is enabled. */
const FLASH_SAFETY_MIN_INTERVAL = 0.34;

/** Crowd-pleasing punchy transitions picked by the X button. */
export const PARTY_PUNCH_TRANSITIONS: readonly string[] = [
  'chomp',
  'shatter',
  'kaleido',
  'glitch',
  'zoom',
  'iris',
  'swirl',
  'portal-veil',
  'aero-wipe',
  'kaleido-bloom',
  'whip',
  'slices',
];

const INNER_LANDSCAPE_TRANSITIONS: readonly string[] = [
  'portal-veil',
  'mist-part',
  'solarize',
  'light-veil',
  'pentimento',
  'ripple',
  'swirl',
  'iris',
  'luma',
];

const BLOOM_TRANSITIONS: readonly string[] = [
  'kaleido-bloom',
  'petal-unfurl',
  'corolla-iris',
  'petal-cascade',
  'pollen-pulse',
  'lotus-fold',
  'zoom',
  'iris',
];

const EXTINCT_TRANSITIONS: readonly string[] = [
  'chomp',
  'aero-wipe',
  'ink-bloom',
  'alegria-wipe',
  'glitch',
  'shatter',
  'kaleido',
  'zoom',
  'slices',
  'whip',
];

const DOG_SHOWROOM_TRANSITIONS: readonly string[] = ['whip', 'zoom', 'iris', 'wipe', 'slices', 'glitch'];

function transitionPoolFor(style?: string, world?: 'light' | 'dark'): readonly string[] {
  if (style === 'inner-landscape' || world === 'dark') return INNER_LANDSCAPE_TRANSITIONS;
  switch (style) {
    case 'bloom':
      return BLOOM_TRANSITIONS;
    case 'extinct':
    case 'fossil-record':
      return EXTINCT_TRANSITIONS;
    case 'dog-showroom':
      return DOG_SHOWROOM_TRANSITIONS;
    default:
      return PARTY_PUNCH_TRANSITIONS;
  }
}

export interface StingCandidate {
  id: string;
  enabled: boolean;
  styles?: string[];
  side?: 'both' | 'light' | 'dark';
  world?: 'any' | 'light' | 'dark';
  preset?: string;
}

export class ControllerGuardrails {
  private readonly lastAt = new Map<string, number>();
  private readonly recentFx: string[] = [];
  private readonly recentStings: string[] = [];

  reset(): void {
    this.lastAt.clear();
    this.recentFx.length = 0;
    this.recentStings.length = 0;
  }

  private cooldownFor(kind: GamepadDiscreteAction['kind'], settings: ControllerSettings, flashSafety: boolean): number {
    if (kind === 'strobe' || kind === 'help' || kind === 'mode') return 0;
    const table = COOLDOWNS[settings.cooldownPreset] ?? COOLDOWNS.party;
    let cd = table[kind as keyof CooldownTable] ?? 0.5;
    if (kind === 'flash' && flashSafety) {
      cd = Math.max(cd, FLASH_SAFETY_MIN_INTERVAL);
    }
    return cd;
  }

  /** Seconds remaining on `kind`'s cooldown at `nowSec` (0 if ready), without mutating state. */
  remainingCooldown(
    kind: GamepadDiscreteAction['kind'],
    settings: ControllerSettings,
    flashSafety: boolean,
    nowSec: number,
  ): number {
    const cd = this.cooldownFor(kind, settings, flashSafety);
    if (cd <= 0) return 0;
    const prev = this.lastAt.get(kind);
    if (prev === undefined) return 0;
    return Math.max(0, cd - (nowSec - prev));
  }

  /**
   * Returns true if `action` is allowed under `settings`, `flashSafety`, and
   * per-action cooldowns at `nowSec`. Records the trigger time when allowed.
   */
  allow(
    action: GamepadDiscreteAction,
    settings: ControllerSettings,
    flashSafety: boolean,
    nowSec: number,
  ): boolean {
    if (!settings.enabled) {
      // Always permit turning a held strobe OFF even when muted/locked.
      return action.kind === 'strobe' && !action.on;
    }
    if (action.kind === 'strobe') return true;
    if (action.kind === 'help') return true;
    if (action.kind === 'mode') {
      return action.mode === 'vj' || settings.allowGames;
    }
    if ((action.kind === 'cut' || action.kind === 'style') && !settings.allowCuts) {
      return false;
    }

    if (this.remainingCooldown(action.kind, settings, flashSafety, nowSec) > 0) {
      return false;
    }
    if (this.cooldownFor(action.kind, settings, flashSafety) > 0) {
      this.lastAt.set(action.kind, nowSec);
    }
    return true;
  }

  /** Pick a fun punch transition not disabled by `transitionsOff`, avoiding recent repeats. */
  pickTransition(
    transitionsOff: readonly string[] = [],
    rand = Math.random,
    style?: string,
    world?: 'light' | 'dark',
  ): string {
    const off = new Set(transitionsOff);
    const base = transitionPoolFor(style, world);
    const pool = base.filter((id) => !off.has(id));
    const list = pool.length > 0 ? pool : ['dissolve'];
    const fresh = list.filter((id) => !this.recentFx.includes(id));
    const choices = fresh.length > 0 ? fresh : list;
    const pick = choices[Math.floor(rand() * choices.length) % choices.length];
    this.recentFx.push(pick);
    if (this.recentFx.length > 3) this.recentFx.shift();
    return pick;
  }

  /** Pick an enabled sting suited to `activeStyle` and Duality `world`, avoiding recent repeats. */
  pickSting(
    stings: readonly StingCandidate[],
    activeStyle: string | undefined,
    rand = Math.random,
    world?: 'light' | 'dark',
  ): string | null {
    const enabled = stings.filter((s) => s.enabled);
    if (enabled.length === 0) return null;
    const nonSystem = enabled.filter((s) => s.preset !== 'countdown' && s.preset !== 'progress');
    const base = nonSystem.length > 0 ? nonSystem : enabled;
    const opposite = world === 'light' ? 'dark' : world === 'dark' ? 'light' : null;
    const sided = opposite ? base.filter((s) => (s.side ?? s.world) !== opposite) : base;
    const worldPool = sided.length > 0 ? sided : base;
    const styled = activeStyle
      ? worldPool.filter((s) => !s.styles || s.styles.length === 0 || s.styles.includes(activeStyle))
      : worldPool;
    const pool = styled.length > 0 ? styled : worldPool;
    const fresh = pool.filter((s) => !this.recentStings.includes(s.id));
    const choices = fresh.length > 0 ? fresh : pool;
    const pick = choices[Math.floor(rand() * choices.length) % choices.length];
    this.recentStings.push(pick.id);
    if (this.recentStings.length > 4) this.recentStings.shift();
    return pick.id;
  }
}

export function cooldownsFor(preset: CooldownPreset): CooldownTable {
  return COOLDOWNS[preset] ?? COOLDOWNS.party;
}
