/** Sync offsets, guided soundcheck wizard (Check -> Tap sync -> Projector -> WLED) and venue presets. */

import { useEffect, useState } from 'react';
import type { ControlEngine } from './engine';
import type { AppState } from './store';
import {
  VISUAL_OFFSET_MAX,
  VISUAL_OFFSET_MIN,
  WLED_OFFSET_MAX,
  WLED_OFFSET_MIN,
  nudgeVisualOffset,
  nudgeWledOffset,
  visualLeadWarning,
} from './syncCalibration';
import type { SyncStep } from './syncCalibration';
import { LatencyRows } from './LatencyRows';
import { TapSyncPane } from './TapSyncPane';
import { Row, Slider, Toggle } from './widgets';

const STEPS: { id: SyncStep; label: string }[] = [
  { id: 'preflight', label: '1. Check' },
  { id: 'tap', label: '2. Tap sync' },
  { id: 'projector', label: '3. Projector' },
  { id: 'wled', label: '4. WLED' },
];

export function SyncCard({ engine, state }: { engine: ControlEngine; state: AppState }) {
  const { settings, output, stat, wled, syncPresets, syncClick } = state;
  const [guided, setGuided] = useState(false);
  const [step, setStep] = useState<SyncStep>('preflight');
  const [mode, setMode] = useState<'click' | 'live'>('click');
  const [presetName, setPresetName] = useState('');
  const [liveFlashPrev, setLiveFlashPrev] = useState<boolean | null>(null);

  const wledConnected = wled.target !== null && wled.reachable !== false;
  const leadWarn = visualLeadWarning(settings.visualOffsetMs);

  useEffect(() => {
    if (!guided) return;
    engine.setSyncClickWled(step === 'wled' || wledConnected);
  }, [guided, step, wledConnected, engine]);

  const tapActive = state.tapSync !== null;
  useEffect(() => {
    if (tapActive && (!guided || step !== 'tap')) engine.cancelTapSync();
  }, [tapActive, guided, step, engine]);

  const closeGuided = () => {
    engine.cancelTapSync();
    engine.stopSyncClick();
    if (liveFlashPrev !== null) {
      if (settings.calibrationFlash !== liveFlashPrev) {
        engine.applySettings({ calibrationFlash: liveFlashPrev });
      }
      setLiveFlashPrev(null);
    }
    setGuided(false);
  };

  const openGuided = () => {
    setStep('preflight');
    setGuided(true);
  };

  const enterLiveMode = () => {
    engine.stopSyncClick();
    setMode('live');
    if (liveFlashPrev === null) setLiveFlashPrev(settings.calibrationFlash);
    if (!settings.calibrationFlash) engine.applySettings({ calibrationFlash: true });
  };

  const enterClickMode = () => {
    if (liveFlashPrev !== null) {
      if (settings.calibrationFlash !== liveFlashPrev) engine.applySettings({ calibrationFlash: liveFlashPrev });
      setLiveFlashPrev(null);
    }
    setMode('click');
  };

  const savePreset = () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    engine.saveSyncPreset(trimmed);
    setPresetName('');
  };

  const nudgeVisual = (feeling: 'early' | 'late', delta: number) => {
    engine.applySettings({ visualOffsetMs: nudgeVisualOffset(settings.visualOffsetMs, feeling, delta) });
  };

  const nudgeWled = (feeling: 'early' | 'late', delta: number) => {
    engine.applySettings({ wledOffsetMs: nudgeWledOffset(settings.wledOffsetMs, feeling, delta) });
  };

  return (
    <section className="card" data-testid="sync-card">
      <div className="card-head">
        <h2>Sync</h2>
        <button
          type="button"
          className={guided ? 'chip active' : 'chip'}
          data-testid="sync-guided-toggle"
          aria-expanded={guided}
          onClick={() => (guided ? closeGuided() : openGuided())}
        >
          {guided ? 'Close guided sync' : 'Guided sync'}
        </button>
      </div>

      {guided ? (
        <div className="sync-wizard" data-testid="sync-wizard">
          <div className="sync-steps" role="tablist" aria-label="Sync steps">
            {STEPS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`sync-tab-${s.id}`}
                aria-controls={`sync-pane-${s.id}`}
                aria-selected={step === s.id}
                className={step === s.id ? 'chip active' : 'chip'}
                onClick={() => setStep(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>

          {step === 'preflight' && (
            <div
              className="sync-pane"
              id="sync-pane-preflight"
              role="tabpanel"
              aria-labelledby="sync-tab-preflight"
              data-testid="sync-step-preflight"
            >
              <Row label="Output window">
                <span>
                  {output.connected
                    ? `connected · ${output.fps} fps · ${output.refreshHz ?? '--'} Hz`
                    : 'closed'}
                </span>
              </Row>
              <Row label="Visuals GPU">
                <span>{output.gpuTier ?? (settings.gpuMode === 'dedicated' ? 'dedicated' : 'unknown')}</span>
              </Row>
              <Row label="Control previews">
                <span>{settings.previews ? 'on (uses shared GPU)' : 'off'}</span>
              </Row>
              <Row label="Beat model">
                <span>
                  {stat
                    ? `${stat.stepMsP95.toFixed(1)} ms p95 · backlog ${stat.backlog}`
                    : 'idle'}
                </span>
              </Row>
              <Row label="WLED bar">
                <span>
                  {wled.target
                    ? `${wled.target.host} · ${wled.target.leds} LEDs${wled.reachable === false ? ' (unreachable)' : ''}`
                    : 'not connected'}
                </span>
              </Row>
              <div className="buttons">
                {!output.connected && (
                  <button type="button" onClick={() => engine.openOutput()}>
                    Open output
                  </button>
                )}
                {settings.previews && (
                  <button type="button" onClick={() => engine.applySettings({ previews: false })}>
                    Turn off previews
                  </button>
                )}
                <button type="button" className="primary" onClick={() => setStep('tap')}>
                  Next: Tap sync
                </button>
              </div>
              <p className="hint">
                Enable Game or Low-Latency mode on TVs and projectors, click the output window for fullscreen, and use
                wired audio instead of Bluetooth.
              </p>
            </div>
          )}

          {step === 'tap' && (
            <div
              className="sync-pane"
              id="sync-pane-tap"
              role="tabpanel"
              aria-labelledby="sync-tab-tap"
              data-testid="sync-step-tap"
            >
              <TapSyncPane
                engine={engine}
                state={state}
                wledConnected={wledConnected}
                onFineTune={() => setStep('projector')}
              />
            </div>
          )}

          {step === 'projector' && (
            <div
              className="sync-pane"
              id="sync-pane-projector"
              role="tabpanel"
              aria-labelledby="sync-tab-projector"
              data-testid="sync-step-projector"
            >
              <div className="buttons">
                <button
                  type="button"
                  className={mode === 'click' ? 'chip active' : 'chip'}
                  aria-pressed={mode === 'click'}
                  title="Select, then press Start click"
                  onClick={enterClickMode}
                >
                  Click mode (120 BPM)
                </button>
                <button
                  type="button"
                  className={mode === 'live' ? 'chip active' : 'chip'}
                  aria-pressed={mode === 'live'}
                  onClick={enterLiveMode}
                >
                  Live music
                </button>
                {mode === 'click' && (
                  <button
                    type="button"
                    data-testid="sync-click-toggle"
                    className={syncClick ? 'chip active' : 'primary'}
                    aria-pressed={syncClick}
                    onClick={() => (syncClick ? engine.stopSyncClick() : void engine.startSyncClick(wledConnected))}
                  >
                    {syncClick ? 'Stop click' : 'Start click'}
                  </button>
                )}
              </div>

              <div className="sync-readout">
                <span>Visual offset</span>
                <strong data-testid="sync-visual-value">{settings.visualOffsetMs} ms</strong>
                <button type="button" className="chip" onClick={() => engine.applySettings({ visualOffsetMs: 0 })}>
                  Reset
                </button>
              </div>

              <div className="row" role="group" aria-label="Flash feels late">
                <span>Flash feels late</span>
                <span className="buttons">
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('late', 20)}
                  >
                    -20 ms
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('late', 5)}
                  >
                    -5 ms
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('late', 1)}
                  >
                    -1 ms
                  </button>
                </span>
              </div>
              <div className="row" role="group" aria-label="Flash feels early">
                <span>Flash feels early</span>
                <span className="buttons">
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('early', 1)}
                  >
                    +1 ms
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('early', 5)}
                  >
                    +5 ms
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => nudgeVisual('early', 20)}
                  >
                    +20 ms
                  </button>
                </span>
              </div>

              <div className="buttons">
                <button type="button" onClick={() => setStep('tap')}>
                  Back
                </button>
                <button type="button" className="primary" onClick={() => setStep('wled')}>
                  {wledConnected ? 'Next: WLED' : 'Step 4: WLED'}
                </button>
                <button type="button" onClick={closeGuided}>
                  Done
                </button>
              </div>
            </div>
          )}

          {step === 'wled' && (
            <div
              className="sync-pane"
              id="sync-pane-wled"
              role="tabpanel"
              aria-labelledby="sync-tab-wled"
              data-testid="sync-step-wled"
            >
              {wledConnected ? (
                <>
                  <div className="buttons">
                    <button
                      type="button"
                      className={syncClick ? 'chip active' : 'chip'}
                      onClick={() => (syncClick ? engine.stopSyncClick() : void engine.startSyncClick(true))}
                    >
                      {syncClick ? 'Stop dual flash' : 'Start dual flash'}
                    </button>
                    <span className="hint">Align the WLED pulse directly against the projector border flash.</span>
                  </div>

                  <div className="sync-readout">
                    <span>WLED offset</span>
                    <strong data-testid="sync-wled-value">{settings.wledOffsetMs} ms</strong>
                    <button type="button" className="chip" onClick={() => engine.applySettings({ wledOffsetMs: 0 })}>
                      Reset
                    </button>
                  </div>

                  <div className="row" role="group" aria-label="WLED after projector">
                    <span>WLED after projector</span>
                    <span className="buttons">
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('late', 20)}
                      >
                        -20 ms
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('late', 5)}
                      >
                        -5 ms
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('late', 1)}
                      >
                        -1 ms
                      </button>
                    </span>
                  </div>
                  <div className="row" role="group" aria-label="WLED before projector">
                    <span>WLED before projector</span>
                    <span className="buttons">
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('early', 1)}
                      >
                        +1 ms
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('early', 5)}
                      >
                        +5 ms
                      </button>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => nudgeWled('early', 20)}
                      >
                        +20 ms
                      </button>
                    </span>
                  </div>
                </>
              ) : (
                <p className="hint">
                  No WLED bar connected. Connect one in the WLED panel to align its flash with the projector, or finish
                  here.
                </p>
              )}

              <div className="buttons">
                <button type="button" onClick={() => setStep('projector')}>
                  Back
                </button>
                <button type="button" className="primary" onClick={closeGuided}>
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      <div className="sync-preset-save">
        <input
          type="text"
          value={presetName}
          placeholder="Preset name (e.g. Club)"
          maxLength={48}
          aria-label="Preset name"
          onChange={(e) => setPresetName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') savePreset();
          }}
        />
        <button type="button" disabled={presetName.trim() === ''} onClick={savePreset}>
          Save preset
        </button>
      </div>

      {syncPresets.length > 0 && (
        <div className="sync-presets" data-testid="sync-presets">
          {syncPresets.map((preset) => {
            const active =
              preset.visualOffsetMs === settings.visualOffsetMs && preset.wledOffsetMs === settings.wledOffsetMs;
            return (
              <span key={preset.id} className={active ? 'sync-preset active' : 'sync-preset'}>
                <button
                  type="button"
                  className="sync-preset-apply"
                  title={`Visual ${preset.visualOffsetMs} ms · WLED ${preset.wledOffsetMs} ms`}
                  onClick={() => engine.applySyncPreset(preset.id)}
                >
                  {preset.name} ({preset.visualOffsetMs}/{preset.wledOffsetMs})
                </button>
                <button
                  type="button"
                  className="sync-preset-del"
                  aria-label={`Remove ${preset.name}`}
                  onClick={() => {
                    if (window.confirm(`Remove preset ${preset.name}?`)) engine.deleteSyncPreset(preset.id);
                  }}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      <Slider
        label="Visual offset"
        min={VISUAL_OFFSET_MIN}
        max={VISUAL_OFFSET_MAX}
        step={1}
        value={settings.visualOffsetMs}
        onChange={(v) => engine.applySettings({ visualOffsetMs: v })}
        format={(v) => `${v} ms`}
      />
      {leadWarn && <p className="hint sync-warn">{leadWarn}</p>}
      <Slider
        label="WLED offset"
        min={WLED_OFFSET_MIN}
        max={WLED_OFFSET_MAX}
        step={1}
        value={settings.wledOffsetMs}
        onChange={(v) => engine.applySettings({ wledOffsetMs: v })}
        format={(v) => `${v} ms`}
      />
      <Slider
        label="WLED dimmer"
        min={0}
        max={1}
        step={0.01}
        value={settings.wledBrightness}
        onChange={(v) => engine.applySettings({ wledBrightness: v })}
        format={(v) => `${Math.round(v * 100)}%`}
      />
      <p className="hint">
        Positive delays the bar; negative advances it. Independent of the visual offset. The WLED card's Device
        brightness is the master; this dimmer scales the show on top of it.
      </p>
      <details className="sync-latency">
        <summary>Latency and timing</summary>
        <LatencyRows state={state} />
        <Row label="Beat source">
          <span>{syncClick ? 'Soundcheck click (120 BPM)' : 'Audio analysis'}</span>
        </Row>
        <Row label="Step p95">
          <span data-testid="step">{stat ? stat.stepMsP95.toFixed(1) : '--'} ms</span>
        </Row>
        <Row label="Lead p50">
          <span>{stat ? stat.leadMsP50.toFixed(1) : '--'} ms</span>
        </Row>
        <Row label="Backlog">
          <span>{stat ? stat.backlog : 0}</span>
        </Row>
      </details>
      <Toggle
        label="Beat border flash"
        checked={settings.calibrationFlash}
        onChange={(v) => engine.applySettings({ calibrationFlash: v })}
      />
    </section>
  );
}
