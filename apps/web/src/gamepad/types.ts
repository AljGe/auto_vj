/** Shared types and defaults for guest Bluetooth/USB gamepad control and mini-games. */

export type GameModeId = 'vj' | 'rhythm' | 'pong' | 'blaster' | 'toybox';

export const GAME_MODES: readonly GameModeId[] = ['vj', 'rhythm', 'pong', 'blaster', 'toybox'];

export const GAME_MODE_LABELS: Record<GameModeId, string> = {
  vj: 'VJ FX',
  rhythm: 'Rhythm',
  pong: 'Pong',
  blaster: 'Blaster',
  toybox: 'Toybox',
};

export type GamepadButtonName =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'l1'
  | 'r1'
  | 'l2'
  | 'r2'
  | 'options'
  | 'menu'
  | 'l3'
  | 'r3'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'home'
  | 'assistant'
  | 'capture';

export const GAMEPAD_BUTTONS: readonly GamepadButtonName[] = [
  'a',
  'b',
  'x',
  'y',
  'l1',
  'r1',
  'l2',
  'r2',
  'options',
  'menu',
  'l3',
  'r3',
  'up',
  'down',
  'left',
  'right',
  'home',
  'assistant',
  'capture',
];

export type ButtonFlags = Record<GamepadButtonName, boolean>;

export interface NormalizedPad {
  index: number;
  id: string;
  label: string;
  isStadia: boolean;
  connected: boolean;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  l2: number;
  r2: number;
  buttons: ButtonFlags;
  pressed: ButtonFlags;
  released: ButtonFlags;
  hasActivity: boolean;
}

export type CooldownPreset = 'chill' | 'party' | 'wild';
export type IdleTimeoutSec = 0 | 15 | 30 | 60;

export interface ControllerSettings {
  enabled: boolean;
  allowCuts: boolean;
  allowGames: boolean;
  cooldownPreset: CooldownPreset;
  idleTimeoutSec: IdleTimeoutSec;
  haptics: boolean;
  deadzone: number;
  fxStrength: number;
  showToasts: boolean;
}

export const DEFAULT_CONTROLLER_SETTINGS: ControllerSettings = {
  enabled: true,
  allowCuts: true,
  allowGames: true,
  cooldownPreset: 'party',
  idleTimeoutSec: 30,
  haptics: true,
  deadzone: 0.14,
  fxStrength: 0.85,
  showToasts: true,
};

export const IDLE_TIMEOUT_OPTIONS: readonly IdleTimeoutSec[] = [15, 30, 60, 0];

export interface PadSummary {
  index: number;
  label: string;
  isStadia: boolean;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  l2: number;
  r2: number;
  activeButtons: GamepadButtonName[];
}

export interface ControllerStatus {
  pads: PadSummary[];
  mode: GameModeId;
  switcherOpen: boolean;
  helpOpen: boolean;
  score: number;
  scoreLabel: string;
  highScores: { rhythm: number; blaster: number };
  keyboardTest: boolean;
  lastActiveAt: number;
}

export const EMPTY_CONTROLLER_STATUS: ControllerStatus = {
  pads: [],
  mode: 'vj',
  switcherOpen: false,
  helpOpen: false,
  score: 0,
  scoreLabel: '',
  highScores: { rhythm: 0, blaster: 0 },
  keyboardTest: false,
  lastActiveAt: 0,
};

export type GamepadDiscreteAction =
  | { kind: 'flash'; amp?: number; source?: 'vj' | 'game' }
  | { kind: 'sting'; reason?: 'manual' | 'combo' | 'win' }
  | { kind: 'cut' }
  | { kind: 'style' }
  | { kind: 'strobe'; on: boolean }
  | { kind: 'intensity'; delta: number }
  | { kind: 'hype' }
  | { kind: 'mode'; mode: GameModeId }
  | { kind: 'help'; on: boolean };

export function emptyButtons(): ButtonFlags {
  return {
    a: false,
    b: false,
    x: false,
    y: false,
    l1: false,
    r1: false,
    l2: false,
    r2: false,
    options: false,
    menu: false,
    l3: false,
    r3: false,
    up: false,
    down: false,
    left: false,
    right: false,
    home: false,
    assistant: false,
    capture: false,
  };
}
