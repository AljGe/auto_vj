import { useState } from 'react';
import type { ControlEngine } from './engine';
import type { AppState } from './store';
import { Row, Slider } from './widgets';

/** WLED target and LAN discovery, driven by the bridge's HTTP API. */
export function WledCard({ engine, state }: { engine: ControlEngine; state: AppState }) {
  const [host, setHost] = useState('');
  const target = state.wled.target;
  return (
    <section className="card">
      <h2>WLED</h2>
      <Row label="Device">
        <input
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="192.168.1.141 or wled.local"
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
          ? `${target.host} · ${target.leds} LEDs${state.wled.reachable === false ? ' · unreachable' : ''}`
          : 'No WLED device connected.'}
      </p>
      {state.wled.reachable === false && (
        <p className="hint">Unreachable; the bridge is rescanning the LAN.</p>
      )}
      {target && state.wled.reachable !== false ? (
        <Slider
          label="Device brightness"
          min={0}
          max={1}
          step={0.01}
          value={state.wled.deviceBrightness ?? 1}
          onChange={(v) => engine.setWledBrightness(v)}
          format={(v) => `${Math.round(v * 100)}%`}
        />
      ) : null}
      {target && state.wled.reachable === false ? (
        <p className="hint">Brightness unknown while the bar is unreachable.</p>
      ) : null}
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
