import { useEffect, useMemo, useRef, useState } from 'react';
import { useSyncExternalStore } from 'react';
import { DIRECTOR_STATES } from '@autovj/core';
import type { DirectorState } from '@autovj/core';
import { detectParams, wrapScene } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import type { ControlEngine } from './engine';
import { StingsCard } from './StingsCard';
import type { AppState } from './store';
import { NextUp } from './NextUp';
import { Row, Slider, Toggle } from './widgets';

function compileCheck(source: string): string | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return 'WebGL2 is not available';
  const shader = gl.createShader(gl.FRAGMENT_SHADER);
  if (!shader) return 'could not create a shader';
  gl.shaderSource(shader, wrapScene(source));
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return (gl.getShaderInfoLog(shader) ?? 'compile failed').split('\n').slice(0, 3).join('\n');
  }
  gl.deleteShader(shader);
  return null;
}

function ImportShader({ engine }: { engine: ControlEngine }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('My scene');
  const [tags, setTags] = useState<DirectorState[]>(['GROOVE']);
  const [source, setSource] = useState(
    'void mainImage(out vec4 outColor, in vec2 fragCoord) {\n  vec2 uv = fragCoord / iResolution.xy;\n  outColor = vec4(uv, 0.5 + 0.5 * uBeat, 1.0);\n}\n',
  );
  const [message, setMessage] = useState<string | null>(null);

  const check = () => {
    const error = compileCheck(source);
    setMessage(error ? `Compile error:\n${error}` : 'Compiles cleanly.');
  };

  const add = () => {
    const scene: SceneSpec = {
      id: `custom-${Date.now().toString(36)}`,
      name: name.trim() || 'Custom scene',
      tags: tags.length > 0 ? tags : ['GROOVE'],
      feedback: false,
      enabled: true,
      params: detectParams(source),
      source,
    };
    engine.setCustomScenes([...engine.store.get().customScenes, scene]);
    setOpen(false);
    setMessage(null);
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Import shader
      </button>
    );
  }
  return (
    <div className="import">
      <Row label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Row>
      <div className="tags">
        {DIRECTOR_STATES.map((state) => (
          <label key={state}>
            <input
              type="checkbox"
              checked={tags.includes(state)}
              onChange={(e) =>
                setTags(e.target.checked ? [...tags, state] : tags.filter((s) => s !== state))
              }
            />
            {state}
          </label>
        ))}
      </div>
      <textarea value={source} onChange={(e) => setSource(e.target.value)} spellCheck={false} rows={10} />
      {message ? <pre className="hint">{message}</pre> : null}
      <div className="buttons">
        <button type="button" onClick={check}>
          Compile check
        </button>
        <button type="button" onClick={add}>
          Add scene
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function App({ engine }: { engine: ControlEngine }) {
  const state = useSyncExternalStore(engine.store.subscribe, engine.store.get);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [blackout, setBlackout] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (previewRef.current) engine.attachPreview(previewRef.current, overlayRef.current);
  }, [engine]);

  useEffect(() => {
    const body = document.body;
    body.dataset.bpm = state.grid ? state.grid.bpm.toFixed(1) : '';
    body.dataset.state = state.mod?.state ?? '';
    body.dataset.locked = state.grid ? String(state.grid.locked) : 'false';
    body.dataset.stepP95 = state.stat ? state.stat.stepMsP95.toFixed(1) : '';
    body.dataset.leadP50 = state.stat ? state.stat.leadMsP50.toFixed(1) : '';
    body.dataset.backlog = state.stat ? String(state.stat.backlog) : '';
    body.dataset.source = state.source;
    body.dataset.beat = state.grid ? String(state.grid.beatIndex) : '';
    body.dataset.output = state.output.connected ? 'connected' : state.output.open ? 'open' : 'closed';
  }, [state]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const settings = engine.store.get().settings;
      switch (event.key) {
        case 'n':
        case 'N':
          engine.command('nextScene');
          break;
        case 'b':
        case 'B':
          setBlackout((prev) => {
            engine.command(prev ? 'blackoutOff' : 'blackoutOn');
            return !prev;
          });
          break;
        case ' ':
          event.preventDefault();
          engine.applySettings({ autoDirector: !settings.autoDirector });
          break;
        case 'ArrowLeft':
          event.preventDefault();
          engine.applySettings({
            visualOffsetMs: Math.max(-150, settings.visualOffsetMs - (event.shiftKey ? 1 : 5)),
          });
          break;
        case 'ArrowRight':
          event.preventDefault();
          engine.applySettings({
            visualOffsetMs: Math.min(400, settings.visualOffsetMs + (event.shiftKey ? 1 : 5)),
          });
          break;
        case 'ArrowUp':
          event.preventDefault();
          engine.applySettings({ intensity: Math.min(1, settings.intensity + 0.05) });
          break;
        case 'ArrowDown':
          event.preventDefault();
          engine.applySettings({ intensity: Math.max(0, settings.intensity - 0.05) });
          break;
        case 's':
        case 'S':
          // The selected sting, on the next beat.
          engine.fireSting();
          break;
        case 'o':
        case 'O':
          engine.openOutput();
          break;
        case 'f':
        case 'F':
          if (document.fullscreenElement) void document.exitFullscreen();
          else void document.documentElement.requestFullscreen();
          break;
        case 'Tab':
          event.preventDefault();
          engine.toggleHud();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine]);

  const settings = state.settings;
  const activeState = state.mod?.state ?? null;
  const sourcesDisabled = !state.ready || state.sourceBusy;
  const sceneList = useMemo(() => state.scenes, [state.scenes]);

  return (
    <div className={state.hudHidden ? 'app hud-hidden' : 'app'}>
      <header>
        <h1>auto-vj</h1>
        <div className="preview-wrap">
          <canvas ref={previewRef} className="preview" width={480} height={270} />
          <div ref={overlayRef} className="preview-stings" data-testid="preview-stings" />
        </div>
        <div className="readout">
          <div>
            <strong data-testid="bpm">{state.grid ? state.grid.bpm.toFixed(1) : '--'} BPM</strong>
            <span>
              {state.grid ? `${state.grid.meter}/4` : '--'} {state.grid?.locked ? 'locked' : 'free'}
            </span>
          </div>
          <div>
            <span>state</span> <strong>{activeState ?? '--'}</strong>
          </div>
          <NextUp grid={state.source === 'none' ? null : state.grid} dropAt={state.predictedDropAt} state={activeState} />
          <div className="tension">
            <span>tension</span>
            <div className="bar">
              <i style={{ width: `${Math.round((state.mod?.tension ?? 0) * 100)}%` }} />
            </div>
          </div>
        </div>
      </header>

      {state.error ? <p className="error">{state.error}</p> : null}

      {state.source === 'none' ? (
        <section
          className={dragging ? 'card start dragging' : 'card start'}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files[0];
            if (file) void engine.startFile(file);
          }}
        >
          <h2>Pick a source</h2>
          {!state.ready ? (
            <div className="progress">
              <span>Loading model {Math.round(state.progress * 100)}%</span>
              <div className="bar">
                <i style={{ width: `${Math.round(state.progress * 100)}%` }} />
              </div>
            </div>
          ) : (
            <p className="hint">Everything runs locally. No audio leaves this machine.</p>
          )}
          <div className="buttons">
            <button type="button" disabled={sourcesDisabled} onClick={() => void engine.startMic()}>
              Microphone
            </button>
            <button type="button" disabled={sourcesDisabled} onClick={() => void engine.startSystemAudio()}>
              System audio
            </button>
            <label className={sourcesDisabled ? 'button disabled' : 'button'}>
              Audio file
              <input
                type="file"
                accept="audio/*"
                disabled={sourcesDisabled}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void engine.startFile(file);
                }}
              />
            </label>
            <button type="button" disabled={sourcesDisabled} onClick={() => engine.startDemo()}>
              Demo
            </button>
            <button type="button" onClick={() => engine.openOutput()}>
              Open output window
            </button>
          </div>
          <p className="hint">
            System audio: in the browser picker choose the tab that plays the music and tick
            &ldquo;Also share tab audio&rdquo;, or the entire screen and tick &ldquo;Share system
            audio&rdquo; (Windows only). A shared window carries no audio.
          </p>
          <p className="hint">Drag an audio file anywhere on this card to play it.</p>
        </section>
      ) : null}

      <div className="grid">
        <section className="card">
          <h2>Source</h2>
          <Row label="Source">
            <span data-testid="source">{state.source === 'none' ? 'none' : state.source}</span>
          </Row>
          {state.source === 'file' ? <Row label="File">{state.fileName ?? ''}</Row> : null}
          <div className="buttons">
            <button type="button" onClick={() => engine.stopSource()} disabled={state.source === 'none' && !state.sourceBusy}>
              Stop
            </button>
            {state.source === 'file' ? (
              <Toggle
                label="Monitor audio"
                checked={state.monitorAudio}
                onChange={(v) => engine.setMonitor(v)}
              />
            ) : null}
          </div>
        </section>

        <section className="card">
          <h2>Sync</h2>
          <Slider
            label="Visual offset"
            min={-150}
            max={400}
            step={1}
            value={settings.visualOffsetMs}
            onChange={(v) => engine.applySettings({ visualOffsetMs: v })}
            format={(v) => `${v} ms`}
          />
          <Row label="Beat source">
            <span>Audio analysis</span>
          </Row>
          <Row label="Step p95">
            <span data-testid="step">{state.stat ? state.stat.stepMsP95.toFixed(1) : '--'} ms</span>
          </Row>
          <Row label="Lead p50">
            <span>{state.stat ? state.stat.leadMsP50.toFixed(1) : '--'} ms</span>
          </Row>
          <Row label="Backlog">
            <span>{state.stat ? state.stat.backlog : 0}</span>
          </Row>
          <Toggle
            label="Beat border flash"
            checked={settings.calibrationFlash}
            onChange={(v) => engine.applySettings({ calibrationFlash: v })}
          />
        </section>

        <section className="card">
          <h2>MIDI</h2>
          <div className="buttons">
            <button type="button" onClick={() => void engine.enableMidi()}>
              Enable MIDI
            </button>
            <span className="hint">{state.midi.enabled ? 'enabled' : 'not enabled'}</span>
          </div>
          <Row label="Input">
            <select
              value={state.midi.inputId ?? ''}
              onChange={(e) => engine.selectMidiInput(e.target.value || null)}
              disabled={!state.midi.enabled}
            >
              <option value="">None</option>
              {state.midi.inputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Output">
            <select
              value={state.midi.outputId ?? ''}
              onChange={(e) => engine.selectMidiOutput(e.target.value || null)}
              disabled={!state.midi.enabled}
            >
              <option value="">None</option>
              {state.midi.outputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Row>
          <Toggle
            label="Send MIDI clock"
            checked={settings.midiClockOut}
            onChange={(v) => engine.applySettings({ midiClockOut: v })}
          />
          <Toggle
            label="Downbeat note"
            checked={settings.downbeatNote}
            onChange={(v) => engine.applySettings({ downbeatNote: v })}
          />
        </section>

        <section className="card">
          <h2>Show</h2>
          <Toggle
            label="Auto director"
            checked={settings.autoDirector}
            onChange={(v) => engine.applySettings({ autoDirector: v })}
          />
          <Row label="Cut rate">
            <span className="buttons">
              {[0.5, 1, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  className={settings.cutRate === rate ? 'chip active' : 'chip'}
                  onClick={() => engine.applySettings({ cutRate: rate as 0.5 | 1 | 2 })}
                >
                  {rate}x
                </button>
              ))}
            </span>
          </Row>
          <Slider
            label="Intensity"
            min={0}
            max={1}
            step={0.01}
            value={settings.intensity}
            onChange={(v) => engine.applySettings({ intensity: v })}
          />
          <Toggle
            label="Flash safety"
            checked={settings.flashSafety}
            onChange={(v) => engine.applySettings({ flashSafety: v })}
            title="Off allows strobe rates above 3 Hz"
          />
          <p className="hint">Off allows strobe rates above 3 Hz.</p>
          <div className="chips">
            {DIRECTOR_STATES.map((s) => (
              <span key={s} className={activeState === s ? 'chip active' : 'chip'} data-state={s}>
                {s}
              </span>
            ))}
          </div>
          <div className="buttons">
            <button type="button" onClick={() => engine.command('nextScene')}>
              Next scene
            </button>
            <button
              type="button"
              className={blackout ? 'chip active' : ''}
              onClick={() => {
                setBlackout((prev) => {
                  engine.command(prev ? 'blackoutOff' : 'blackoutOn');
                  return !prev;
                });
              }}
            >
              Blackout
            </button>
          </div>
        </section>

        <section className="card wide">
          <h2>Scenes</h2>
          <ul className="scenes">
            {sceneList.map((scene) => (
              <li key={scene.id}>
                <div className="scene-head">
                  <strong>{scene.name}</strong>
                  {state.failedScenes.includes(scene.id) ? (
                    <span className="chip small warn" title="This scene's shader did not compile; it renders black.">
                      shader failed
                    </span>
                  ) : null}
                  <span className="chips">
                    {scene.tags.map((tag) => (
                      <span key={tag} className="chip small">
                        {tag}
                      </span>
                    ))}
                  </span>
                  <label>
                    <input
                      type="checkbox"
                      checked={scene.enabled}
                      onChange={(e) => engine.setSceneEnabled(scene.id, e.target.checked)}
                    />
                    enabled
                  </label>
                  {scene.id.startsWith('custom-') ? (
                    <button type="button" className="chip small" onClick={() => engine.removeCustomScene(scene.id)}>
                      delete
                    </button>
                  ) : null}
                </div>
                {scene.params.map((param, index) => (
                  <Slider
                    key={`${scene.id}-${param.label}`}
                    label={param.label}
                    min={param.min}
                    max={param.max}
                    step={param.step}
                    value={param.default}
                    onChange={(v) => engine.setSceneParam(scene.id, index, v)}
                  />
                ))}
              </li>
            ))}
          </ul>
          <ImportShader engine={engine} />
          <Row label="Render scale">
            <span className="buttons">
              {[0.5, 0.75, 1].map((scale) => (
                <button
                  key={scale}
                  type="button"
                  className={settings.renderScale === scale ? 'chip active' : 'chip'}
                  onClick={() => engine.applySettings({ renderScale: scale })}
                >
                  {scale}
                </button>
              ))}
            </span>
          </Row>
        </section>

        <StingsCard engine={engine} stings={state.stings} selected={state.selectedSting} />

        <section className="card">
          <h2>Bridge</h2>
          <Row label="URL">
            <input
              value={state.bridge.url}
              onChange={(e) => engine.setBridgeUrl(e.target.value)}
              spellCheck={false}
            />
          </Row>
          <div className="buttons">
            <button
              type="button"
              onClick={() => (state.bridge.connected ? engine.disconnectBridge() : engine.connectBridge())}
            >
              {state.bridge.connected ? 'Disconnect' : 'Connect'}
            </button>
            <span className="hint">{state.bridge.connected ? 'connected' : 'offline'}</span>
          </div>
        </section>

        <section className="card">
          <h2>Output</h2>
          <div className="buttons">
            <button type="button" onClick={() => engine.openOutput()}>
              Open output window
            </button>
            <span className="hint" data-testid="output">
              {state.output.connected ? 'connected' : state.output.open ? 'open' : 'closed'}
            </span>
          </div>
          <Row label="Output fps">
            <span>{state.output.fps.toFixed(0)}</span>
          </Row>
          {state.output.connected && !state.output.webgl ? (
            <p className="error">WebGL2 is not available in the output window.</p>
          ) : null}
          <p className="hint">Click the output window for fullscreen. Closing it is noticed here.</p>
        </section>

        <section className="card wide">
          <h2>About</h2>
          <p>
            Beat This! Live (Juhasz, Widmer, Schluter, ISMIR 2026), MIT. Some upstream training files are
            under restricted licences; the shipped weights are MIT.
          </p>
          <p className="hint">
            Hotkeys: N next scene, B blackout, S fire the selected sting, Space auto director, arrows
            offset/intensity, O output, F fullscreen, Tab hide HUD.
          </p>
        </section>
      </div>
    </div>
  );
}

export type { AppState };
