import { useState } from 'react';
import type { ControlEngine } from './engine';
import type { AppState, WledRigState } from './store';
import { Row, Slider } from './widgets';

function defaultRigForTarget(leds: number): WledRigState {
  const roomLen = Math.max(0, leds - 42);
  return {
    mode: leds === 142 ? 'party-rod-room' : 'single',
    rodUpper: { start: 0, len: Math.min(21, leds), reverse: false },
    rodLower: { start: Math.min(21, leds), len: Math.max(0, Math.min(21, leds - 21)), reverse: false },
    room: { start: Math.min(42, leds), len: roomLen, reverse: false },
  };
}

/** WLED target, rig layout and LAN discovery, driven by the bridge's HTTP API. */
export function WledCard({ engine, state }: { engine: ControlEngine; state: AppState }) {
  const [host, setHost] = useState('');
  const target = state.wled.target;
  const rig: WledRigState | null = target ? (target.rig ?? defaultRigForTarget(target.leds)) : null;

  const updateRig = (next: WledRigState) => {
    void engine.setWledRig(next);
  };

  return (
    <section className="card">
      <h2>WLED</h2>
      <Row label="Device">
        <input
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="192.168.178.54 or wled.local"
          spellCheck={false}
        />
      </Row>
      <div className="buttons">
        <button
          type="button"
          onClick={() => void engine.connectWled(host)}
          disabled={host.trim() === '' || state.wled.connecting}
        >
          {state.wled.connecting ? 'Connecting...' : 'Connect'}
        </button>
        <button type="button" onClick={() => void engine.disconnectWled()} disabled={!target}>
          Disconnect
        </button>
        <button type="button" onClick={() => void engine.scanWled()} disabled={state.wled.scanning}>
          {state.wled.scanning ? 'Scanning...' : 'Scan LAN'}
        </button>
      </div>
      {state.wled.scanned && state.wled.devices.length === 0 && !state.wled.scanning ? (
        <p className="hint">No WLED devices found.</p>
      ) : null}
      <p className="hint">
        {target
          ? [
              target.host,
              `${target.leds} LEDs`,
              target.rgbw ? 'RGBW' : null,
              target.maxPowerMa ? `${target.maxPowerMa} mA` : null,
              state.wled.reachable === false ? 'unreachable' : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : 'No WLED device connected.'}
      </p>
      {state.wled.reachable === false && (
        <p className="hint">Unreachable; the bridge is rescanning the LAN.</p>
      )}
      {target && state.wled.reachable !== false ? (
        <>
          <Slider
            label="Device brightness"
            min={0}
            max={1}
            step={0.01}
            value={state.wled.deviceBrightness ?? 1}
            onChange={(v) => engine.setWledBrightness(v)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          {rig ? (
            <>
              <Row label="Layout">
                <select
                  value={rig.mode}
                  onChange={(e) =>
                    updateRig({
                      ...rig,
                      mode: e.target.value === 'party-rod-room' ? 'party-rod-room' : 'single',
                    })
                  }
                >
                  <option value="single">Single bar</option>
                  <option value="party-rod-room">Rod + 5m room</option>
                </select>
              </Row>
              {rig.mode === 'party-rod-room' ? (
                <>
                  <Row label="Lower rod">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={Boolean(rig.rodLower.reverse)}
                        onChange={(e) =>
                          updateRig({ ...rig, rodLower: { ...rig.rodLower, reverse: e.target.checked } })
                        }
                      />
                      Reverse (serpentine)
                    </label>
                  </Row>
                  <Row label="Room strip">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={Boolean(rig.room.reverse)}
                        onChange={(e) =>
                          updateRig({ ...rig, room: { ...rig.room, reverse: e.target.checked } })
                        }
                      />
                      Reverse (Back -&gt; Front)
                    </label>
                  </Row>
                </>
              ) : null}
              <div className="buttons">
                <button type="button" onClick={() => void engine.testWledZones()}>
                  Test zones
                </button>
                {rig.mode === 'party-rod-room' ? (
                  <button type="button" onClick={() => void engine.installWledPresets()}>
                    Save presets
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      ) : null}
      {target && state.wled.reachable === false ? (
        <p className="hint">Brightness unknown while the bar is unreachable.</p>
      ) : null}
      {state.wled.notice && <p className="hint">{state.wled.notice}</p>}
      {state.wled.devices.length > 0 && (
        <ul className="wled-devices">
          {state.wled.devices.map((device) => (
            <li key={device.host}>
              <button
                type="button"
                className={device.host === target?.host ? 'active' : undefined}
                aria-current={device.host === target?.host ? 'true' : undefined}
                onClick={() => {
                  setHost(device.host);
                  void engine.connectWled(device.host);
                }}
              >
                {device.name} · {device.host} · {device.leds} LEDs
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.wled.error && <p className="error">{state.wled.error}</p>}
    </section>
  );
}
