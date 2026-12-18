/** Google Stadia (Bluetooth LE / USB-C) and standard browser gamepad normalization and haptics. */

import { emptyButtons, GAMEPAD_BUTTONS } from './types';
import type { ButtonFlags, GamepadButtonName, NormalizedPad } from './types';

export interface GamepadButtonLike {
  pressed: boolean;
  value: number;
}

export interface GamepadActuatorLike {
  playEffect?: (
    type: 'dual-rumble',
    params?: { startDelay?: number; duration?: number; strongMagnitude?: number; weakMagnitude?: number },
  ) => Promise<unknown>;
}

export interface GamepadLike {
  index: number;
  id: string;
  connected: boolean;
  mapping: string;
  axes: readonly number[];
  buttons: readonly GamepadButtonLike[];
  vibrationActuator?: GamepadActuatorLike | null;
}

const STANDARD_INDEX: Record<GamepadButtonName, number> = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  options: 8,
  menu: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
  home: 16,
  assistant: 17,
  capture: 18,
};

/** Google vendor 18d1, Stadia product 9400 (USB-C and Bluetooth LE). */
export function isStadiaController(id: string): boolean {
  const lower = id.toLowerCase();
  if (lower.includes('stadia')) return true;
  return lower.includes('18d1') && lower.includes('9400');
}

export function friendlyPadLabel(id: string): string {
  if (isStadiaController(id)) return 'Google Stadia Controller';
  const cleaned = id
    .replace(/\s*\([^)]*vendor:[^)]*\)/gi, '')
    .replace(/\s*\(standard gamepad[^)]*\)/gi, '')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 36) : 'Game Controller';
}

/** Radial deadzone with smooth rescale and gentle precision curve. */
export function applyRadialDeadzone(x: number, y: number, deadzone: number): [number, number] {
  const fx = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
  const fy = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
  const dz = Math.max(0.02, Math.min(0.45, deadzone));
  const mag = Math.hypot(fx, fy);
  if (mag <= dz) return [0, 0];
  const scaled = Math.min(1, (mag - dz) / (1 - dz));
  const curved = 0.65 * scaled + 0.35 * scaled * scaled;
  const k = curved / mag;
  return [fx * k, fy * k];
}

function clampUnit(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

function readBtn(buttons: readonly GamepadButtonLike[], idx: number): boolean {
  const b = buttons[idx];
  return Boolean(b && (b.pressed || b.value > 0.5));
}

function readTriggerBtn(buttons: readonly GamepadButtonLike[], idx: number): number {
  const b = buttons[idx];
  if (!b) return 0;
  if (b.value > 0) return clampUnit(b.value);
  return b.pressed ? 1 : 0;
}

function axisTrigger(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  // Raw HID analog triggers rest at -1 and rise to +1.
  return clampUnit((v + 1) * 0.5);
}

/**
 * Normalize a browser Gamepad snapshot into a uniform Stadia-aware pad state,
 * computing rising/falling edges against `prevButtons`.
 */
export function normalizeGamepad(
  gp: GamepadLike,
  deadzone: number,
  prevButtons?: ButtonFlags | null,
): NormalizedPad {
  const stadia = isStadiaController(gp.id);
  const standard = gp.mapping === 'standard';
  const axes = gp.axes;
  const rawBtns = gp.buttons;
  const buttons = emptyButtons();

  let rawLx = axes[0] ?? 0;
  let rawLy = axes[1] ?? 0;
  let rawRx = axes[2] ?? 0;
  let rawRy = axes[3] ?? 0;
  let l2 = 0;
  let r2 = 0;

  if (standard) {
    for (const name of GAMEPAD_BUTTONS) {
      buttons[name] = readBtn(rawBtns, STANDARD_INDEX[name]);
    }
    l2 = readTriggerBtn(rawBtns, STANDARD_INDEX.l2);
    r2 = readTriggerBtn(rawBtns, STANDARD_INDEX.r2);
    if (l2 < 0.05 && axes.length >= 6 && stadia) {
      // Some Chrome/Linux BT builds expose analog triggers on axes 4/5 even when standard.
      const altL = axisTrigger(axes[4]);
      const altR = axisTrigger(axes[5]);
      if (altL > 0.05 && altL < 0.999) l2 = altL;
      if (altR > 0.05 && altR < 0.999) r2 = altR;
    }
  } else {
    // Raw Linux/Windows HID layout (e.g. Stadia BT without standard mapping):
    // axes 0/1 = L-stick, 2/3 = R-stick (or 3/4 when axis 2 is L2), 4/5 = L2/R2, 6/7 = D-pad hat.
    rawLx = axes[0] ?? 0;
    rawLy = axes[1] ?? 0;
    if (axes.length >= 6) {
      rawRx = axes[2] ?? 0;
      rawRy = axes[3] ?? 0;
      l2 = Math.max(readTriggerBtn(rawBtns, 6), axisTrigger(axes[4]));
      r2 = Math.max(readTriggerBtn(rawBtns, 7), axisTrigger(axes[5]));
    } else {
      rawRx = axes[2] ?? 0;
      rawRy = axes[3] ?? 0;
      l2 = readTriggerBtn(rawBtns, 6);
      r2 = readTriggerBtn(rawBtns, 7);
    }
    buttons.a = readBtn(rawBtns, 0);
    buttons.b = readBtn(rawBtns, 1);
    buttons.x = readBtn(rawBtns, 2);
    buttons.y = readBtn(rawBtns, 3);
    buttons.l1 = readBtn(rawBtns, 4);
    buttons.r1 = readBtn(rawBtns, 5);
    if (stadia) {
      // Stadia raw Linux HID: 0=A, 1=B, 2=X, 3=Y, 4=L1, 5=R1, 6=L2, 7=R2, 8=Options, 9=Menu, 10=Home, 11=L3, 12=R3, 13=Capture, 14=Assistant
      buttons.options = readBtn(rawBtns, 8);
      buttons.menu = readBtn(rawBtns, 9);
      buttons.home = readBtn(rawBtns, 10);
      buttons.l3 = readBtn(rawBtns, 11);
      buttons.r3 = readBtn(rawBtns, 12);
      buttons.capture = readBtn(rawBtns, 13);
      buttons.assistant = readBtn(rawBtns, 14);
    } else {
      buttons.options = readBtn(rawBtns, 8);
      buttons.menu = readBtn(rawBtns, 9);
      buttons.l3 = readBtn(rawBtns, 10);
      buttons.r3 = readBtn(rawBtns, 11);
      buttons.home = readBtn(rawBtns, 12);
    }
    // D-pad via hat axes 6/7 (or buttons 12..15 if present).
    const hatX = axes.length >= 8 ? (axes[6] ?? 0) : 0;
    const hatY = axes.length >= 8 ? (axes[7] ?? 0) : 0;
    buttons.left = hatX < -0.5 || (!stadia && readBtn(rawBtns, 14));
    buttons.right = hatX > 0.5 || (!stadia && readBtn(rawBtns, 15));
    buttons.up = hatY < -0.5 || (!stadia && readBtn(rawBtns, 12));
    buttons.down = hatY > 0.5 || (!stadia && readBtn(rawBtns, 13));
  }

  // Trigger deadzone & digital mirror.
  l2 = l2 > 0.06 ? (l2 - 0.06) / 0.94 : 0;
  r2 = r2 > 0.06 ? (r2 - 0.06) / 0.94 : 0;
  if (l2 > 0.35) buttons.l2 = true;
  if (r2 > 0.35) buttons.r2 = true;

  const [lx, ly] = applyRadialDeadzone(rawLx, rawLy, deadzone);
  const [rx, ry] = applyRadialDeadzone(rawRx, rawRy, deadzone);

  const pressed = emptyButtons();
  const released = emptyButtons();
  let anyBtn = false;
  for (const name of GAMEPAD_BUTTONS) {
    const cur = buttons[name];
    const prev = prevButtons ? prevButtons[name] : false;
    pressed[name] = cur && !prev;
    released[name] = !cur && prev;
    if (cur) anyBtn = true;
  }

  const hasActivity = anyBtn || lx !== 0 || ly !== 0 || rx !== 0 || ry !== 0 || l2 > 0.02 || r2 > 0.02;

  return {
    index: gp.index,
    id: gp.id,
    label: friendlyPadLabel(gp.id),
    isStadia: stadia,
    connected: gp.connected,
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

const lastRumbleByPad = new Map<number, number>();

/** Rate-limited dual-rumble haptic pulse; silently no-ops when unsupported. */
export function triggerPadRumble(
  gp: GamepadLike | null | undefined,
  enabled: boolean,
  strong: number,
  weak: number,
  durationMs: number,
  nowMs = performance.now(),
): void {
  if (!enabled || !gp?.vibrationActuator?.playEffect) return;
  const last = lastRumbleByPad.get(gp.index);
  if (last !== undefined && nowMs - last < 80) return;
  lastRumbleByPad.set(gp.index, nowMs);
  try {
    void gp.vibrationActuator.playEffect('dual-rumble', {
      startDelay: 0,
      duration: Math.max(20, Math.min(400, Math.round(durationMs))),
      strongMagnitude: Math.max(0, Math.min(1, strong)),
      weakMagnitude: Math.max(0, Math.min(1, weak)),
    });
  } catch {
    // Some Chromium/OS combinations reject dual-rumble; ignore cleanly.
  }
}
