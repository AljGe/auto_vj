/** Setup tab for the mobile VJ remote (Audio, Output/GPU, Sync, WLED, MIDI, Session QR). */

import { useState } from 'react';
import { VISUAL_OFFSET_MAX, VISUAL_OFFSET_MIN, WLED_OFFSET_MAX, WLED_OFFSET_MIN } from '../control/syncCalibration';
import { FPS_CAPS } from '../control/store';
import type { BeatModelName, GpuMode } from '../control/store';
import type { VjSessionInfo, VjStateSnapshot } from '../remote/protocol';
import type { VjClient } from './client';
import { QrSvg } from './QrSvg';

const SCALES = [0.5, 0.75, 1, 1.5, 2];

export function SetupTab({
  client,
  host,
  session,
}: {
  client: VjClient;
  host: VjStateSnapshot;
  session: VjSessionInfo | null;
}) {
  const [presetName, setPresetName] = useState('');
  const [wledHost, setWledHost] = useState('');
  const [syncWithWled, setSyncWithWled] = useState(true);
  const s = host.settings;

  const nudgeOffset = (delta: number) => {
    const next = Math.max(VISUAL_OFFSET_MIN, Math.min(VISUAL_OFFSET_MAX, Math.round(s.visualOffsetMs + delta)));
    client.send({ action: 'applySettings', patch: { visualOffsetMs: next } });
  };

  const reloadHost = () => client.send({ action: 'reloadHost' });

  return (
    <>
      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Audio source</h2>
          <span className="vj-item-meta">
            {host.source}
            {host.inputLatency ? ` · ${host.inputLatency.ms.toFixed(1)} ms` : ''}
          </span>
        </div>
        <div className="vj-inline">
          <select
            className="vj-select"
            value={host.audioInputId ?? ''}
            onChange={(e) => client.send({ action: 'selectAudioInput', id: e.target.value || null })}
          >
            <option value="">Default input</option>
            {host.audioInputs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
          <button type="button" className="vj-btn" onClick={() => client.send({ action: 'refreshAudioInputs' })}>
            Scan
          </button>
        </div>
        <div className="vj-chips">
          <button
            type="button"
            className={host.source === 'mic' ? 'vj-chip active' : 'vj-chip'}
            disabled={!host.ready || host.sourceBusy}
            onClick={() => client.send({ action: 'startMic' })}
          >
            Mic / line-in
          </button>
          <button
            type="button"
            className={host.source === 'demo' ? 'vj-chip active' : 'vj-chip'}
            disabled={!host.ready}
            onClick={() => client.send({ action: 'startDemo' })}
          >
            Demo
          </button>
          <button
            type="button"
            className="vj-chip"
            disabled={host.source === 'none'}
            onClick={() => client.send({ action: 'stopSource' })}
          >
            Stop
          </button>
        </div>
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Output &amp; GPU</h2>
          <span className="vj-item-meta">
            {host.output.connected
              ? `${host.output.fps} fps${host.output.scale ? ` · ${host.output.scale.toFixed(2)}x` : ''}${host.output.gpuTier ? ` · ${host.output.gpuTier}` : ''}`
              : 'closed'}
          </span>
        </div>
        <div className="vj-inline">
          <button type="button" className="vj-btn primary" onClick={() => client.send({ action: 'openOutput' })}>
            {host.output.connected ? 'Focus output' : 'Open output'}
          </button>
        </div>

        <div className="vj-row">
          <span>Render scale</span>
          <div className="vj-chips">
            {SCALES.filter((v) => v <= 1 || s.gpuMode === 'dedicated').map((scale) => (
              <button
                key={scale}
                type="button"
                className={s.renderScale === scale ? 'vj-chip active' : 'vj-chip'}
                onClick={() => client.send({ action: 'applySettings', patch: { renderScale: scale } })}
              >
                {scale}x
              </button>
            ))}
          </div>
        </div>

        <div className="vj-row">
          <span>FPS cap</span>
          <div className="vj-chips">
            {FPS_CAPS.map((cap) => (
              <button
                key={cap}
                type="button"
                className={s.fpsCap === cap ? 'vj-chip active' : 'vj-chip'}
                onClick={() => client.send({ action: 'applySettings', patch: { fpsCap: cap } })}
              >
                {cap === 0 ? 'Off' : cap}
              </button>
            ))}
          </div>
        </div>

        <label className="vj-toggle">
          <span>Adaptive resolution</span>
          <input
            type="checkbox"
            checked={s.renderAuto}
            onChange={(e) => client.send({ action: 'applySettings', patch: { renderAuto: e.target.checked } })}
          />
        </label>

        <div className="vj-grid-2">
          <label>
            <span className="vj-item-meta">GPU mode (reload)</span>
            <select
              className="vj-select"
              value={s.gpuMode}
              onChange={(e) =>
                client.send({ action: 'applySettings', patch: { gpuMode: e.target.value as GpuMode } })
              }
            >
              <option value="off">Standard</option>
              <option value="dedicated">Dedicated</option>
            </select>
          </label>
          <label>
            <span className="vj-item-meta">Beat model (reload)</span>
            <select
              className="vj-select"
              value={s.beatModel}
              onChange={(e) =>
                client.send({ action: 'applySettings', patch: { beatModel: e.target.value as BeatModelName } })
              }
            >
              <option value="zero">Zero</option>
              <option value="live">Live</option>
              <option value="large">Large</option>
            </select>
          </label>
        </div>
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Sync &amp; offset</h2>
          <span className="vj-item-meta">{s.visualOffsetMs} ms</span>
        </div>

        <div className="vj-slider-row">
          <input
            type="range"
            min={VISUAL_OFFSET_MIN}
            max={VISUAL_OFFSET_MAX}
            step={1}
            value={s.visualOffsetMs}
            onChange={(e) =>
              client.send({ action: 'applySettings', patch: { visualOffsetMs: Number(e.target.value) } })
            }
          />
        </div>
        <div className="vj-chips">
          {[-10, -1, 1, 10].map((d) => (
            <button key={d} type="button" className="vj-chip" onClick={() => nudgeOffset(d)}>
              {d > 0 ? `+${d}` : d} ms
            </button>
          ))}
          <button
            type="button"
            className="vj-chip"
            onClick={() => client.send({ action: 'applySettings', patch: { visualOffsetMs: 0 } })}
          >
            0
          </button>
        </div>

        <div className="vj-inline">
          <button
            type="button"
            className={host.syncClick ? 'vj-btn primary' : 'vj-btn'}
            onClick={() =>
              host.syncClick
                ? client.send({ action: 'stopSyncClick' })
                : client.send({ action: 'startSyncClick', withWled: syncWithWled })
            }
          >
            {host.syncClick ? 'Stop 120 BPM click' : 'Start 120 BPM click'}
          </button>
          <label className="vj-inline small">
            <input
              type="checkbox"
              checked={syncWithWled}
              onChange={(e) => {
                setSyncWithWled(e.target.checked);
                client.send({ action: 'setSyncClickWled', withWled: e.target.checked });
              }}
            />
            WLED
          </label>
        </div>

        <label className="vj-toggle">
          <span>Beat border flash</span>
          <input
            type="checkbox"
            checked={s.calibrationFlash}
            onChange={(e) =>
              client.send({ action: 'applySettings', patch: { calibrationFlash: e.target.checked } })
            }
          />
        </label>

        <div className="vj-inline">
          <input
            className="vj-input"
            placeholder="Save venue preset..."
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
          />
          <button
            type="button"
            className="vj-btn"
            onClick={() => {
              if (!presetName.trim()) return;
              client.send({ action: 'saveSyncPreset', name: presetName.trim() });
              setPresetName('');
            }}
          >
            Save
          </button>
        </div>

        {host.syncPresets.length > 0 ? (
          <div className="vj-list">
            {host.syncPresets.map((p) => (
              <div key={p.id} className="vj-item">
                <div className="vj-item-head">
                  <button
                    type="button"
                    className="vj-item-title"
                    onClick={() => client.send({ action: 'applySyncPreset', id: p.id })}
                  >
                    {p.name} ({p.visualOffsetMs} / {p.wledOffsetMs} ms)
                  </button>
                  <button
                    type="button"
                    className="vj-mini danger"
                    onClick={() => client.send({ action: 'deleteSyncPreset', id: p.id })}
                  >
                    Del
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>WLED</h2>
          <span className="vj-item-meta">
            {host.wled.target
              ? `${host.wled.target.name ?? host.wled.target.host} (${host.wled.target.leds} LEDs)${host.wled.reachable === false ? ' · unreachable' : ''}`
              : 'not connected'}
          </span>
        </div>

        <div className="vj-inline">
          <button
            type="button"
            className="vj-btn"
            disabled={host.wled.scanning}
            onClick={() => client.send({ action: 'scanWled' })}
          >
            {host.wled.scanning ? 'Scanning...' : 'Scan LAN'}
          </button>
          {host.wled.target ? (
            <button type="button" className="vj-btn danger" onClick={() => client.send({ action: 'disconnectWled' })}>
              Disconnect
            </button>
          ) : null}
        </div>

        <div className="vj-inline">
          <input
            className="vj-input"
            placeholder="WLED IP (e.g. 192.168.1.141)"
            value={wledHost}
            onChange={(e) => setWledHost(e.target.value)}
          />
          <button
            type="button"
            className="vj-btn"
            onClick={() => {
              if (!wledHost.trim()) return;
              client.send({ action: 'connectWled', host: wledHost.trim() });
              setWledHost('');
            }}
          >
            Connect
          </button>
        </div>

        {host.wled.devices.length > 0 ? (
          <div className="vj-chips">
            {host.wled.devices.map((d) => (
              <button
                key={d.host}
                type="button"
                className={host.wled.target?.host === d.host ? 'vj-chip active' : 'vj-chip'}
                onClick={() => client.send({ action: 'connectWled', host: d.host })}
              >
                {d.name} ({d.host})
              </button>
            ))}
          </div>
        ) : null}

        {host.wled.deviceBrightness !== null ? (
          <div className="vj-slider-row">
            <div className="vj-slider-head">
              <span>Device brightness</span>
              <span>{Math.round(host.wled.deviceBrightness * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={host.wled.deviceBrightness}
              onChange={(e) => client.send({ action: 'setWledBrightness', value: Number(e.target.value) })}
            />
          </div>
        ) : null}

        <div className="vj-slider-row">
          <div className="vj-slider-head">
            <span>WLED dimmer</span>
            <span>{Math.round(s.wledBrightness * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={s.wledBrightness}
            onChange={(e) =>
              client.send({ action: 'applySettings', patch: { wledBrightness: Number(e.target.value) } })
            }
          />
        </div>

        <div className="vj-slider-row">
          <div className="vj-slider-head">
            <span>WLED offset</span>
            <span>{s.wledOffsetMs} ms</span>
          </div>
          <input
            type="range"
            min={WLED_OFFSET_MIN}
            max={WLED_OFFSET_MAX}
            step={1}
            value={s.wledOffsetMs}
            onChange={(e) =>
              client.send({ action: 'applySettings', patch: { wledOffsetMs: Number(e.target.value) } })
            }
          />
        </div>
      </section>

      <section className="vj-section">
        <h2>Safety &amp; MIDI</h2>
        <label className="vj-toggle">
          <span>Flash safety (3 Hz cap)</span>
          <input
            type="checkbox"
            checked={s.flashSafety}
            onChange={(e) => client.send({ action: 'applySettings', patch: { flashSafety: e.target.checked } })}
          />
        </label>
        <label className="vj-toggle">
          <span>MIDI clock out</span>
          <input
            type="checkbox"
            checked={s.midiClockOut}
            onChange={(e) => client.send({ action: 'applySettings', patch: { midiClockOut: e.target.checked } })}
          />
        </label>
        {!host.midi.enabled ? (
          <button type="button" className="vj-btn" onClick={() => client.send({ action: 'enableMidi' })}>
            Enable Web MIDI on host
          </button>
        ) : (
          <div className="vj-grid-2">
            <label>
              <span className="vj-item-meta">MIDI in</span>
              <select
                className="vj-select"
                value={host.midi.inputId ?? ''}
                onChange={(e) => client.send({ action: 'selectMidiInput', id: e.target.value || null })}
              >
                <option value="">None</option>
                {host.midi.inputs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="vj-item-meta">MIDI out</span>
              <select
                className="vj-select"
                value={host.midi.outputId ?? ''}
                onChange={(e) => client.send({ action: 'selectMidiOutput', id: e.target.value || null })}
              >
                <option value="">None</option>
                {host.midi.outputs.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </section>

      <section className="vj-section">
        <h2>Session &amp; QR</h2>
        {session && session.crowdQrRows.length > 0 ? (
          <div className="vj-qr-card">
            <div className="vj-qr-frame">
              <QrSvg rows={session.crowdQrRows} label={session.crowdUrl} />
            </div>
            <span className="vj-item-meta">{session.crowdUrl}</span>
            {session.tunnelUrl ? <span className="vj-item-meta">Public via trycloudflare</span> : null}
            <button
              type="button"
              className={host.qrOverlay.on ? 'vj-btn primary' : 'vj-btn'}
              onClick={() => client.send({ action: 'setQrOverlay', on: !host.qrOverlay.on })}
            >
              {host.qrOverlay.on ? 'Hide QR on projector' : 'Show QR on projector'}
            </button>
          </div>
        ) : null}
        <button type="button" className="vj-btn danger" onClick={() => client.logout()}>
          Disconnect &amp; clear PIN
        </button>
      </section>

      <section className="vj-section">
        <h2>Restart</h2>
        <button
          type="button"
          className="vj-btn"
          onClick={() => {
            if (window.confirm('Reload the host page? The show will restart.')) void reloadHost();
          }}
        >
          Reload host
        </button>
      </section>
    </>
  );
}
