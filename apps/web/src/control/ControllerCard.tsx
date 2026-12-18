/** Control HUD card for guest Bluetooth/USB gamepad status, guardrails, and mini-game mode selection. */

import { GAME_MODE_LABELS, GAME_MODES, IDLE_TIMEOUT_OPTIONS } from '../gamepad/types';
import type { CooldownPreset, IdleTimeoutSec, PadSummary } from '../gamepad/types';
import type { ControlEngine } from './engine';
import type { AppState } from './store';
import { Group, Row, Slider, Toggle } from './widgets';

function StickDial({ x, y, label, size = 36 }: { x: number; y: number; label: string; size?: number }) {
  const half = size * 0.5;
  const travel = size * (11 / 36);
  const cx = half + x * travel;
  const cy = half + y * travel;
  return (
    <div className="pad-dial" title={`${label}: ${x.toFixed(2)}, ${y.toFixed(2)}`}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle
          cx={half}
          cy={half}
          r={size * (14 / 36)}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.24"
          strokeWidth="1.5"
        />
        <line
          x1={half}
          y1={size * (6 / 36)}
          x2={half}
          y2={size - size * (6 / 36)}
          stroke="currentColor"
          strokeOpacity="0.12"
          strokeWidth="1"
        />
        <line
          x1={size * (6 / 36)}
          y1={half}
          x2={size - size * (6 / 36)}
          y2={half}
          stroke="currentColor"
          strokeOpacity="0.12"
          strokeWidth="1"
        />
        <circle cx={cx} cy={cy} r={size * (4.5 / 36)} fill="var(--accent)" />
      </svg>
      <span>{label}</span>
    </div>
  );
}

function PadMonitor({ pad, slot, compact = false }: { pad: PadSummary; slot?: string; compact?: boolean }) {
  const dialSize = compact ? 28 : 36;
  return (
    <div
      className="pad-monitor"
      style={compact ? { padding: '6px 8px', gap: 8 } : undefined}
    >
      {slot ? (
        <span className="chip small static" title={pad.label}>
          {slot}
        </span>
      ) : null}
      <StickDial x={pad.lx} y={pad.ly} label="L" size={dialSize} />
      <StickDial x={pad.rx} y={pad.ry} label="R" size={dialSize} />
      <div className="pad-triggers">
        <div className="pad-trig">
          <span>L2</span>
          <div className="pad-bar">
            <div style={{ width: `${Math.round(pad.l2 * 100)}%` }} />
          </div>
        </div>
        <div className="pad-trig">
          <span>R2</span>
          <div className="pad-bar">
            <div style={{ width: `${Math.round(pad.r2 * 100)}%` }} />
          </div>
        </div>
        {pad.activeButtons.length > 0 ? (
          <div className="pad-btns">{pad.activeButtons.join(' · ').toUpperCase()}</div>
        ) : null}
      </div>
    </div>
  );
}

export function ControllerCard({ engine, state }: { engine: ControlEngine; state: AppState }) {
  const cs = state.settings.controller;
  const status = state.controller;
  const primary = status.pads[0] ?? null;
  const secondary = status.pads[1] ?? null;

  return (
    <section className="card">
      <h2>Controller</h2>
      <p className="hint">
        {status.pads.length > 0
          ? status.pads
              .map((p, i) => `${p.label} · Slot ${i + 1}`)
              .join('  /  ')
          : 'No controller detected. Pair via Bluetooth or USB and press any button to wake.'}
      </p>

      {primary ? <PadMonitor pad={primary} slot={secondary ? 'P1' : undefined} /> : null}
      {secondary ? <PadMonitor pad={secondary} slot="P2" compact /> : null}

      <Group label="Mode">
        <div className="buttons">
          {GAME_MODES.map((id) => {
            const active = status.mode === id;
            const disabled = id !== 'vj' && !cs.allowGames;
            return (
              <button
                key={id}
                type="button"
                className={active ? 'active' : undefined}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => engine.setControllerMode(id)}
              >
                {GAME_MODE_LABELS[id]}
              </button>
            );
          })}
        </div>
      </Group>

      {status.mode !== 'vj' && status.scoreLabel ? (
        <p className="hint">
          {GAME_MODE_LABELS[status.mode]}: {status.scoreLabel}
          {status.highScores.rhythm > 0 || status.highScores.blaster > 0
            ? ` · Session best: Rhythm ${status.highScores.rhythm} / Blaster ${status.highScores.blaster}`
            : ''}
        </p>
      ) : null}

      <Toggle
        label="Enabled"
        checked={cs.enabled}
        onChange={(v) => engine.setControllerSettings({ enabled: v })}
      />
      <Toggle
        label="Allow scene cuts"
        checked={cs.allowCuts}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ allowCuts: v })}
      />
      <Toggle
        label="Allow mini-games"
        checked={cs.allowGames}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ allowGames: v })}
      />
      <Row label="Cooldowns">
        <select
          value={cs.cooldownPreset}
          disabled={!cs.enabled}
          onChange={(e) => engine.setControllerSettings({ cooldownPreset: e.target.value as CooldownPreset })}
        >
          <option value="chill">Chill (8s cut / 4s sting)</option>
          <option value="party">Party (4s cut / 2s sting)</option>
          <option value="wild">Wild (2s cut / 1s sting)</option>
        </select>
      </Row>
      <Row label="Idle return">
        <select
          value={String(cs.idleTimeoutSec)}
          disabled={!cs.enabled}
          onChange={(e) => engine.setControllerSettings({ idleTimeoutSec: Number(e.target.value) as IdleTimeoutSec })}
        >
          {IDLE_TIMEOUT_OPTIONS.map((sec) => (
            <option key={sec} value={String(sec)}>
              {sec === 0 ? 'Off' : `${sec} s`}
            </option>
          ))}
        </select>
      </Row>
      <Slider
        label="FX strength"
        min={0}
        max={1}
        step={0.05}
        value={cs.fxStrength}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ fxStrength: v })}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider
        label="Stick deadzone"
        min={0.05}
        max={0.3}
        step={0.01}
        value={cs.deadzone}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ deadzone: v })}
        format={(v) => v.toFixed(2)}
      />
      <Toggle
        label="Haptics (rumble)"
        checked={cs.haptics}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ haptics: v })}
      />
      <Toggle
        label="On-screen action toasts"
        checked={cs.showToasts}
        disabled={!cs.enabled}
        onChange={(v) => engine.setControllerSettings({ showToasts: v })}
      />
      <Toggle
        label="Button map overlay"
        checked={status.helpOpen}
        onChange={(v) => engine.setControllerHelp(v)}
      />
      <Toggle
        label="Keyboard test pad"
        checked={status.keyboardTest}
        onChange={(v) => engine.setControllerKeyboardTest(v)}
      />
      {status.keyboardTest ? (
        <p className="hint">
          WASD left stick, Arrows right stick, Shift+Arrows D-pad, Q/E L2/R2, J/K/U/I A/B/X/Y, 1/2 L1/R1, Tab mode switcher, H button map.
        </p>
      ) : (
        <p className="hint">
          Sticks steer and warp, L2 glitch, R2 bloom, A flash, B sting, X punch cut, Y next style, L1 safe strobe,
          R1 mandala, Menu or Stadia opens mini-games, Options or Assistant toggles the button map.
        </p>
      )}
    </section>
  );
}
