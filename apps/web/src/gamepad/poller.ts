/** Polls browser Gamepad API and optional keyboard test emulation into NormalizedPad frames. */

import { normalizeGamepad, triggerPadRumble } from './stadia';
import type { GamepadLike } from './stadia';
import { emptyButtons, GAMEPAD_BUTTONS } from './types';
import type { ButtonFlags, GamepadButtonName, NormalizedPad, PadSummary } from './types';

export type GamepadSource = () => readonly (GamepadLike | null | undefined)[];

function browserGamepadSource(): readonly (GamepadLike | null | undefined)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  try {
    return navigator.getGamepads() ?? [];
  } catch {
    return [];
  }
}

export class GamepadPoller {
  private readonly prevButtons = new Map<number, ButtonFlags>();
  private readonly rawByIndex = new Map<number, GamepadLike>();
  private readonly keys = new Set<string>();
  private keyboardTest = false;
  private prevKbButtons: ButtonFlags = emptyButtons();
  private lastConnectedCount = 0;
  private onDisconnect?: () => void;

  constructor(private readonly source: GamepadSource = browserGamepadSource) {}

  setOnDisconnect(cb: () => void): void {
    this.onDisconnect = cb;
  }

  setKeyboardTest(on: boolean): void {
    this.keyboardTest = on;
    if (!on) {
      this.keys.clear();
      this.prevKbButtons = emptyButtons();
    }
  }

  get isKeyboardTest(): boolean {
    return this.keyboardTest;
  }

  /** Attach window keydown/keyup listeners for keyboard test mode; returns cleanup. */
  attachKeyboard(win: Window = window): () => void {
    const down = (e: KeyboardEvent) => {
      if (!this.keyboardTest) return;
      const target = e.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      const code = e.code;
      if (KB_CODES.has(code)) {
        if (code !== 'ShiftLeft' && code !== 'ShiftRight') e.preventDefault();
        this.keys.add(code);
      }
    };
    const up = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    const blur = () => this.keys.clear();
    win.addEventListener('keydown', down);
    win.addEventListener('keyup', up);
    win.addEventListener('blur', blur);
    return () => {
      win.removeEventListener('keydown', down);
      win.removeEventListener('keyup', up);
      win.removeEventListener('blur', blur);
    };
  }

  poll(deadzone: number): NormalizedPad[] {
    const raw = this.source();
    const out: NormalizedPad[] = [];
    const seen = new Set<number>();
    this.rawByIndex.clear();

    for (const gp of raw) {
      if (!gp || !gp.connected) continue;
      if (out.length >= 2) break;
      seen.add(gp.index);
      this.rawByIndex.set(gp.index, gp);
      const prev = this.prevButtons.get(gp.index) ?? null;
      const norm = normalizeGamepad(gp, deadzone, prev);
      this.prevButtons.set(gp.index, { ...norm.buttons });
      out.push(norm);
    }

    for (const idx of Array.from(this.prevButtons.keys())) {
      if (!seen.has(idx)) this.prevButtons.delete(idx);
    }

    if (out.length === 0 && this.keyboardTest) {
      out.push(this.pollKeyboard());
    }

    if (this.lastConnectedCount > 0 && out.length === 0) {
      this.onDisconnect?.();
    }
    this.lastConnectedCount = out.length;
    return out;
  }

  rumble(enabled: boolean, strong: number, weak: number, durationMs: number, padIndex = 0): void {
    const gp = this.rawByIndex.get(padIndex) ?? this.rawByIndex.values().next().value;
    triggerPadRumble(gp, enabled, strong, weak, durationMs);
  }

  private pollKeyboard(): NormalizedPad {
    const k = this.keys;
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    const lx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0);
    const ly = (k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0);
    const rx = shift ? 0 : (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0);
    const ry = shift ? 0 : (k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0);
    const l2 = k.has('KeyQ') ? 1 : 0;
    const r2 = k.has('KeyE') ? 1 : 0;

    const buttons = emptyButtons();
    buttons.a = k.has('KeyJ') || k.has('Enter');
    buttons.b = k.has('KeyK') || k.has('Escape');
    buttons.x = k.has('KeyU');
    buttons.y = k.has('KeyI');
    buttons.l1 = k.has('Digit1');
    buttons.r1 = k.has('Digit2');
    buttons.l2 = l2 > 0.5;
    buttons.r2 = r2 > 0.5;
    buttons.menu = k.has('Tab');
    buttons.options = k.has('Slash') || k.has('KeyH');
    buttons.capture = k.has('KeyC');
    buttons.up = shift && k.has('ArrowUp');
    buttons.down = shift && k.has('ArrowDown');
    buttons.left = shift && k.has('ArrowLeft');
    buttons.right = shift && k.has('ArrowRight');

    const pressed = emptyButtons();
    const released = emptyButtons();
    let any = false;
    for (const name of GAMEPAD_BUTTONS) {
      const cur = buttons[name];
      const prev = this.prevKbButtons[name];
      pressed[name] = cur && !prev;
      released[name] = !cur && prev;
      if (cur) any = true;
    }
    this.prevKbButtons = { ...buttons };
    const hasActivity = any || lx !== 0 || ly !== 0 || rx !== 0 || ry !== 0 || l2 > 0 || r2 > 0;

    return {
      index: 99,
      id: 'keyboard-test',
      label: 'Keyboard Test Pad',
      isStadia: false,
      connected: true,
      lx,
      ly,
      rx,
      ry,
      l2,
      r2,
      buttons,
      pressed,
      released,
      hasActivity,
    };
  }
}

const KB_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'KeyJ',
  'KeyK',
  'KeyU',
  'KeyI',
  'KeyQ',
  'KeyE',
  'KeyC',
  'KeyH',
  'Slash',
  'Digit1',
  'Digit2',
  'Tab',
  'Enter',
  'Escape',
]);

export function summarizePads(pads: readonly NormalizedPad[]): PadSummary[] {
  return pads.map((p) => {
    const activeButtons: GamepadButtonName[] = [];
    for (const name of GAMEPAD_BUTTONS) {
      if (p.buttons[name]) activeButtons.push(name);
    }
    return {
      index: p.index,
      label: p.label,
      isStadia: p.isStadia,
      lx: Math.round(p.lx * 100) / 100,
      ly: Math.round(p.ly * 100) / 100,
      rx: Math.round(p.rx * 100) / 100,
      ry: Math.round(p.ry * 100) / 100,
      l2: Math.round(p.l2 * 100) / 100,
      r2: Math.round(p.r2 * 100) / 100,
      activeButtons,
    };
  });
}
