/** LED bar picker: scan for WLED controllers or type an address; the bridge checks and streams. */
import { useEffect, useRef, useState } from 'react';
import type { ControlEngine } from './engine';
import type { AppState } from './store';
import { WLED_MAX_LEDS } from './wled';
import { Row, Slider } from './widgets';

export function WledCard({ engine, state }: { engine: ControlEngine; state: AppState }) {
  const { status, devices, scanning, choice } = state.wled;
  const connected = state.bridge.connected;
  const [address, setAddress] = useState(choice.host);
  const [leds, setLeds] = useState(String(choice.leds));
  // A status reply lands while the field is being typed into: keep the text.
  const addressDirty = useRef(false);
  const ledsDirty = useRef(false);
  useEffect(() => {
    if (!addressDirty.current) setAddress(choice.host);
  }, [choice.host]);
  useEffect(() => {
    if (!ledsDirty.current) setLeds(String(choice.leds));
  }, [choice.leds]);

  const use = () => {
    const host = address.trim();
    addressDirty.current = false;
    if (host && host !== status?.host) engine.wledSet({ host });
  };
  const commitLeds = () => {
    ledsDirty.current = false;
    const n = Math.round(Number(leds));
    if (Number.isFinite(n) && n >= 1 && n <= WLED_MAX_LEDS) engine.wledSet({ leds: n });
    else setLeds(String(choice.leds));
  };

  let line = 'Connect the bridge to drive a WLED bar.';
  if (connected && !status) line = 'Asking the bridge…';
  else if (status?.host) {
    const from = status.source === 'cli' ? ', from the bridge command line' : '';
    line = `${status.name || 'WLED'} at ${status.host}, ${status.leds} LEDs, ${status.sending ? 'sending' : 'idle until the show runs'}${from}`;
  } else if (status) line = 'No bar set.';

  return (
    <section className="card wled-card">
      <h2>LED bar (WLED)</h2>
      <p className="hint" data-testid="wled-status">
        {line}
      </p>
      {status?.error ? (
        <p className="error" role="alert">
          {status.error}
        </p>
      ) : null}
      <Row label="Address">
        <input
          value={address}
          placeholder="192.168.1.50 or wled-bar.local"
          spellCheck={false}
          disabled={!connected}
          onChange={(e) => {
            addressDirty.current = true;
            setAddress(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') use();
          }}
        />
      </Row>
      <div className="buttons">
        <button type="button" disabled={!connected || !address.trim()} onClick={use}>
          Use
        </button>
        <button type="button" disabled={!connected || scanning} onClick={() => engine.wledScan()}>
          {scanning ? 'Scanning…' : 'Scan network'}
        </button>
        <button type="button" disabled={!connected || !status?.host} onClick={() => {
          addressDirty.current = false;
          engine.wledSet({ host: '' });
        }}>
          Off
        </button>
      </div>
      {devices ? (
        devices.length > 0 ? (
          <ul className="wled-devices">
            {devices.map((d) => (
              <li key={d.mac || d.host}>
                <button
                  type="button"
                  className={status?.host === d.host ? 'active' : undefined}
                  disabled={!connected}
                  onClick={() => {
                    addressDirty.current = false;
                    engine.wledSet({ host: d.host });
                  }}
                >
                  <strong>{d.name}</strong> {d.host} · {d.leds} LEDs{d.rgbw ? ' · RGBW' : ''}
                  {d.version ? ` · ${d.version}` : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No WLED found. Type its address instead.</p>
        )
      ) : null}
      <Row label="LEDs">
        <input
          type="number"
          min={1}
          max={WLED_MAX_LEDS}
          value={leds}
          disabled={!connected}
          onChange={(e) => {
            ledsDirty.current = true;
            setLeds(e.target.value);
          }}
          onBlur={commitLeds}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitLeds();
          }}
        />
      </Row>
      <Slider
        label="Brightness"
        min={0}
        max={1}
        step={0.01}
        value={choice.brightness}
        onChange={(v) => engine.wledSet({ brightness: v })}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <Slider label="Gamma" min={1} max={3} step={0.1} value={choice.gamma} onChange={(v) => engine.wledSet({ gamma: v })} format={(v) => v.toFixed(1)} />
    </section>
  );
}
