/** Node-side unit tests for Stadia gamepad normalization, party guardrails, settings, and mini-game logic. */

import { expect, test } from '@playwright/test';
import { neutralLiveFx } from '@autovj/visuals';
import type { FrameState } from '@autovj/visuals';
import { parsePersisted } from '../src/control/settings';
import { ControllerGuardrails } from '../src/gamepad/guardrails';
import { GamepadPoller } from '../src/gamepad/poller';
import { applyRadialDeadzone, friendlyPadLabel, isStadiaController, normalizeGamepad, triggerPadRumble } from '../src/gamepad/stadia';
import type { GamepadLike } from '../src/gamepad/stadia';
import { DEFAULT_CONTROLLER_SETTINGS, emptyButtons } from '../src/gamepad/types';
import type { NormalizedPad } from '../src/gamepad/types';
import { BlasterGame } from '../src/games/blaster';
import { PongGame } from '../src/games/pong';
import { RhythmGame } from '../src/games/rhythm';
import { ToyboxGame } from '../src/games/toybox';
import { createAspectSpace, resolveShowThemeKind } from '../src/games/types';

function makeButtons(pressedIndices: number[] = [], values: Record<number, number> = {}): Array<{ pressed: boolean; value: number }> {
  return Array.from({ length: 19 }, (_, i) => {
    const val = values[i] ?? (pressedIndices.includes(i) ? 1 : 0);
    return { pressed: pressedIndices.includes(i) || val > 0.5, value: val };
  });
}

function makeFrame(overrides: Partial<FrameState> = {}): FrameState {
  return {
    now: 10,
    dt: 1 / 60,
    frame: 60,
    slotA: { id: 'horizon', time: 5, params: [0.5], rateParams: [0.5], flow: 2, rise: 1, cam: [0, 0, 0], serial: 1 },
    slotB: null,
    mix: 1,
    fx: '',
    xfadeBeats: 0,
    beatPhase: 0.05,
    barPhase: 0.01,
    beat: 0.9,
    downbeat: 0.9,
    kick: 0.9,
    snare: 0.2,
    mid: 0.5,
    air: 0.3,
    energy: 0.75,
    tension: 0.3,
    state: 1,
    bpm: 120,
    bar: 4,
    palette: [
      [0.05, 0.05, 0.1],
      [0.2, 0.5, 0.9],
      [0.3, 0.9, 0.7],
      [1, 0.4, 0.7],
    ],
    cam: [0, 0, 0],
    flash: 0,
    flashBorder: false,
    blackout: 0,
    strobe: 1,
    zoom: 1,
    contrast: 1,
    saturation: 1,
    bloom: 0.7,
    exposure: 1,
    beatTime: 16,
    barTime: 4,
    phrasePhase: 0.5,
    sinceDrop: 10,
    section: 5,
    kickPulse: 0.85,
    period: 0.5,
    meter: 4,
    strobeHz: 0,
    lastSting: null,
    dropIn: 64,
    dropConf: 0,
    anticipation: 0,
    whiteout: 0,
    style: 'extinct',
    world: 'light',
    flashSafety: true,
    liveFx: neutralLiveFx(),
    ...overrides,
  };
}

function makePad(overrides: Partial<NormalizedPad> = {}): NormalizedPad {
  return {
    index: 0,
    id: 'Google Stadia Controller (Vendor: 18d1 Product: 9400)',
    label: 'Google Stadia Controller',
    isStadia: true,
    connected: true,
    lx: 0,
    ly: 0,
    rx: 0,
    ry: 0,
    l2: 0,
    r2: 0,
    buttons: emptyButtons(),
    pressed: emptyButtons(),
    released: emptyButtons(),
    hasActivity: false,
    ...overrides,
  };
}

test('detects Google Stadia controllers and normalizes standard + raw BT HID layouts', () => {
  expect(isStadiaController('Stadia Controller rev. A (STANDARD GAMEPAD Vendor: 18d1 Product: 9400)')).toBe(true);
  expect(isStadiaController('Wireless Controller (18d1:9400)')).toBe(true);
  expect(isStadiaController('Xbox Wireless Controller')).toBe(false);
  expect(friendlyPadLabel('Stadia Controller rev. A')).toBe('Google Stadia Controller');

  // Radial deadzone absorbs drift inside threshold and rescales cleanly above it.
  expect(applyRadialDeadzone(0.08, -0.09, 0.14)).toEqual([0, 0]);
  const [sx, sy] = applyRadialDeadzone(1, 0, 0.14);
  expect(sx).toBeCloseTo(1, 5);
  expect(sy).toBeCloseTo(0, 5);

  // Standard mapping: A, Menu, Capture (18), analog L2/R2.
  const stdPad: GamepadLike = {
    index: 0,
    id: 'Google Stadia Controller (18d1:9400)',
    connected: true,
    mapping: 'standard',
    axes: [0.6, -0.5, 0, 0],
    buttons: makeButtons([0, 9, 18], { 6: 0.8, 7: 0.4 }),
  };
  const normStd = normalizeGamepad(stdPad, 0.14);
  expect(normStd.isStadia).toBe(true);
  expect(normStd.buttons.a).toBe(true);
  expect(normStd.buttons.menu).toBe(true);
  expect(normStd.buttons.capture).toBe(true);
  expect(normStd.pressed.a).toBe(true);
  expect(normStd.l2).toBeGreaterThan(0.7);
  expect(normStd.r2).toBeGreaterThan(0.3);

  // Raw Linux HID fallback: axes 4/5 triggers (-1..+1), axes 6/7 D-pad hat, button 13 capture.
  const rawPad: GamepadLike = {
    index: 0,
    id: 'Google LLC Stadia Controller rev. A',
    connected: true,
    mapping: '',
    axes: [0, 0, 0.5, 0, 1, -1, -1, 1],
    buttons: makeButtons([2, 13]),
  };
  const normRaw = normalizeGamepad(rawPad, 0.14);
  expect(normRaw.buttons.x).toBe(true);
  expect(normRaw.buttons.capture).toBe(true);
  expect(normRaw.buttons.left).toBe(true);
  expect(normRaw.buttons.down).toBe(true);
  expect(normRaw.l2).toBeCloseTo(1, 3);
  expect(normRaw.r2).toBeCloseTo(0, 3);
});

test('GamepadPoller computes rising/falling button edges and fires disconnect callback', () => {
  let current: GamepadLike[] = [
    {
      index: 0,
      id: 'Stadia Controller',
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: makeButtons([0]),
    },
  ];
  let disconnected = 0;
  const poller = new GamepadPoller(() => current);
  poller.setOnDisconnect(() => disconnected++);

  const f1 = poller.poll(0.14);
  expect(f1).toHaveLength(1);
  expect(f1[0].pressed.a).toBe(true);
  expect(f1[0].released.a).toBe(false);

  const f2 = poller.poll(0.14);
  expect(f2[0].pressed.a).toBe(false);
  expect(f2[0].buttons.a).toBe(true);

  current = [{ ...current[0], buttons: makeButtons([]) }];
  const f3 = poller.poll(0.14);
  expect(f3[0].released.a).toBe(true);

  current = [];
  expect(poller.poll(0.14)).toHaveLength(0);
  expect(disconnected).toBe(1);
});

test('ControllerGuardrails enforces cooldowns, flash safety, cut locks, and strobe-off escape', () => {
  const g = new ControllerGuardrails();
  const party = { ...DEFAULT_CONTROLLER_SETTINGS, cooldownPreset: 'party' as const };

  // Party cut cooldown is 4s.
  expect(g.allow({ kind: 'cut' }, party, true, 10)).toBe(true);
  expect(g.allow({ kind: 'cut' }, party, true, 12)).toBe(false);
  expect(g.allow({ kind: 'cut' }, party, true, 14.1)).toBe(true);

  // Locked cuts blocks cut and style, still permits flash.
  expect(g.allow({ kind: 'cut' }, { ...party, allowCuts: false }, true, 20)).toBe(false);
  expect(g.allow({ kind: 'style' }, { ...party, allowCuts: false }, true, 20)).toBe(false);
  expect(g.allow({ kind: 'flash' }, { ...party, allowCuts: false }, true, 20)).toBe(true);

  // Flash safety enforces >= 0.34s (< 3 Hz) even in wild mode.
  const wild = { ...party, cooldownPreset: 'wild' as const };
  expect(g.allow({ kind: 'flash' }, wild, true, 30)).toBe(true);
  expect(g.allow({ kind: 'flash' }, wild, true, 30.2)).toBe(false);
  expect(g.allow({ kind: 'flash' }, wild, true, 30.4)).toBe(true);

  // Disabled controller blocks actions EXCEPT turning strobe off!
  const muted = { ...party, enabled: false };
  expect(g.allow({ kind: 'flash' }, muted, true, 40)).toBe(false);
  expect(g.allow({ kind: 'strobe', on: true }, muted, true, 40)).toBe(false);
  expect(g.allow({ kind: 'strobe', on: false }, muted, true, 40)).toBe(true);

  // Transition picker respects disabled list and avoids immediate repeat.
  const fx1 = g.pickTransition(['chomp'], () => 0);
  const fx2 = g.pickTransition(['chomp'], () => 0);
  expect(fx1).not.toBe('chomp');
  expect(fx2).not.toBe(fx1);

  // Sting picker respects active style.
  const stings = [
    { id: 's1', enabled: true, styles: ['bloom'] },
    { id: 's2', enabled: true, styles: ['extinct'] },
  ];
  expect(g.pickSting(stings, 'bloom', () => 0)).toBe('s1');
});

test('persisted controller settings validate and clamp cleanly', () => {
  const parsed = parsePersisted({
    v: 2,
    settings: {
      controller: {
        enabled: false,
        allowCuts: false,
        allowGames: true,
        cooldownPreset: 'wild',
        idleTimeoutSec: 60,
        haptics: false,
        deadzone: 0.99,
        fxStrength: -2,
        showToasts: false,
      },
    },
  });
  expect(parsed?.settings.controller).toEqual({
    enabled: false,
    allowCuts: false,
    allowGames: true,
    cooldownPreset: 'wild',
    idleTimeoutSec: 60,
    haptics: false,
    deadzone: 0.3,
    fxStrength: 0,
    showToasts: false,
  });
});

test('mini-games step cleanly and respond to Stadia inputs', () => {
  let bursts = 0;
  const callbacks = {
    onBurst: () => bursts++,
    onFlash: () => undefined,
    onSting: () => undefined,
    onRumble: () => undefined,
  };

  // Rhythm Hit spawns on beats and scores hits.
  const rhythm = new RhythmGame();
  rhythm.reset();
  for (let i = 0; i < 120; i++) {
    const bt = 16 + i / 30;
    const pressed = emptyButtons();
    if (Math.abs(bt - Math.round(bt)) < 0.04) {
      pressed.a = true;
      pressed.b = true;
      pressed.x = true;
      pressed.y = true;
    }
    rhythm.update({
      width: 1280,
      height: 720,
      dt: 1 / 60,
      now: 10 + i / 60,
      frame: makeFrame({ beatTime: bt }),
      pads: [makePad({ pressed, hasActivity: true })],
      callbacks,
    });
  }
  expect(rhythm.getSummary().score).toBeGreaterThan(0);

  // Pong switches to 2P shared controller when R-stick moves.
  const pong = new PongGame();
  pong.reset();
  pong.update({
    width: 1280,
    height: 720,
    dt: 0.016,
    now: 10,
    frame: makeFrame(),
    pads: [makePad({ ly: -0.8, ry: 0.8, hasActivity: true })],
    callbacks,
  });
  expect(pong.getSummary().label).toContain('2P');

  // Beat Blaster fires bullets and triggers shockwave on L2.
  const blaster = new BlasterGame();
  blaster.reset();
  for (let i = 0; i < 60; i++) {
    blaster.update({
      width: 1280,
      height: 720,
      dt: 1 / 60,
      now: 10 + i / 60,
      frame: makeFrame({ beatTime: 16 + i / 30 }),
      pads: [makePad({ lx: 0.4, rx: 1, ry: 0, l2: i === 50 ? 1 : 0, hasActivity: true })],
      callbacks,
    });
  }
  expect(bursts).toBeGreaterThan(0);

  // Toybox spawns kick orbs up to cap and clears on Y.
  const toybox = new ToyboxGame();
  toybox.reset();
  for (let i = 0; i < 50; i++) {
    const pressed = emptyButtons();
    pressed.a = true;
    toybox.update({
      width: 1280,
      height: 720,
      dt: 1 / 60,
      now: 10 + i / 60,
      frame: makeFrame(),
      pads: [makePad({ lx: 0.5, ly: 0.2, pressed, hasActivity: true })],
      callbacks,
    });
  }
  expect(toybox.getSummary().score).toBe(40);
  const clearPressed = emptyButtons();
  clearPressed.y = true;
  toybox.update({
    width: 1280,
    height: 720,
    dt: 1 / 60,
    now: 12,
    frame: makeFrame(),
    pads: [makePad({ pressed: clearPressed, hasActivity: true })],
    callbacks,
  });
  expect(toybox.getSummary().score).toBe(0);
});

test('per-pad rumble throttling, raw HID button separation, style/world guardrails, and show fusion', () => {
  // Per-pad rumble throttle: pad 0 and pad 1 rumble independently within 80 ms.
  let p0Rumbles = 0;
  let p1Rumbles = 0;
  const gp0: GamepadLike = {
    index: 0,
    id: 'Stadia 0',
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: makeButtons([]),
    vibrationActuator: { playEffect: async () => { p0Rumbles++; } },
  };
  const gp1: GamepadLike = {
    index: 1,
    id: 'Stadia 1',
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: makeButtons([]),
    vibrationActuator: { playEffect: async () => { p1Rumbles++; } },
  };
  triggerPadRumble(gp0, true, 0.5, 0.5, 40, 1000);
  triggerPadRumble(gp1, true, 0.5, 0.5, 40, 1010);
  triggerPadRumble(gp0, true, 0.5, 0.5, 40, 1020);
  expect(p0Rumbles).toBe(1);
  expect(p1Rumbles).toBe(1);

  // Non-Stadia raw HID button 4 maps to l1 only, never colliding with y.
  const genericRaw: GamepadLike = {
    index: 0,
    id: 'Generic USB Gamepad',
    connected: true,
    mapping: '',
    axes: [0, 0, 0, 0],
    buttons: makeButtons([4]),
  };
  const normGeneric = normalizeGamepad(genericRaw, 0.14);
  expect(normGeneric.buttons.l1).toBe(true);
  expect(normGeneric.buttons.y).toBe(false);

  // Style/world-aware transitions, preset/side sting filtering, and remainingCooldown.
  const g = new ControllerGuardrails();
  const party = { ...DEFAULT_CONTROLLER_SETTINGS, cooldownPreset: 'party' as const };
  expect(g.pickTransition([], () => 0, 'inner-landscape', 'dark')).toBe('portal-veil');
  expect(g.pickTransition([], () => 0, 'bloom', 'light')).toBe('kaleido-bloom');
  const stings = [
    { id: 'cd', enabled: true, preset: 'countdown', side: 'both' as const },
    { id: 'dark-only', enabled: true, preset: 'breathe', side: 'dark' as const },
    { id: 'light-only', enabled: true, preset: 'slam', side: 'light' as const },
  ];
  expect(g.pickSting(stings, undefined, () => 0, 'light')).toBe('light-only');
  expect(g.pickSting(stings, undefined, () => 0, 'dark')).toBe('dark-only');
  expect(g.allow({ kind: 'cut' }, party, true, 50)).toBe(true);
  expect(g.remainingCooldown('cut', party, true, 51)).toBeCloseTo(3, 1);

  // Show theme resolution & isotropic aspect space.
  expect(resolveShowThemeKind({ style: 'inner-landscape', world: 'dark' })).toBe('inner');
  expect(resolveShowThemeKind({ style: 'bloom', world: 'light' })).toBe('bloom');
  expect(resolveShowThemeKind({ style: 'dog-showroom', world: 'light' })).toBe('showroom');
  expect(resolveShowThemeKind({ style: 'extinct', world: 'light' })).toBe('extinct');
  const space = createAspectSpace(1280, 720);
  expect(space.aspect).toBeCloseTo(16 / 9, 3);
  expect(space.toPxR(0.1)).toBeCloseTo(72, 3);

  // Two-way LiveFx fusion: Toybox vortex & Blaster ship emit LiveFx updates.
  const liveFxUpdates: Array<Record<string, unknown>> = [];
  const toasts: string[] = [];
  const fusionCbs = {
    onBurst: () => undefined,
    onFlash: () => undefined,
    onSting: () => undefined,
    onRumble: () => undefined,
    onLiveFx: (fx: Record<string, unknown>) => liveFxUpdates.push(fx),
    onToast: (t: string) => toasts.push(t),
  };
  const toybox = new ToyboxGame();
  toybox.reset();
  const dpadRight = emptyButtons();
  dpadRight.right = true;
  toybox.update({
    width: 1280,
    height: 720,
    dt: 1 / 60,
    now: 20,
    frame: makeFrame({ style: 'bloom' }),
    pads: [makePad({ l2: 0.9, pressed: dpadRight, hasActivity: true })],
    callbacks: fusionCbs,
  });
  expect(toasts.length).toBeGreaterThan(0);
  expect(liveFxUpdates.some((u) => typeof u.zoom === 'number' && u.zoom > 0)).toBe(true);
});
