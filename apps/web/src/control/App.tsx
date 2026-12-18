import { useEffect, useMemo, useRef, useState } from 'react';
import { useSyncExternalStore } from 'react';
import { DIRECTOR_STATES, REX_SHOWPIECE_ID, STYLE_ALL, STYLE_AUTO, STYLE_DUALITY, STYLE_IMPORTED, styleName, styleOrder, styleSetById, worldOf } from '@autovj/core';
import type { DirectorState, FeelMsg } from '@autovj/core';
import { detectParams, wrapScene } from '@autovj/visuals';
import type { SceneSpec } from '@autovj/visuals';
import type { ControlEngine } from './engine';
import { preflight, preflightFacts } from '../shared/preflight';
import { isMacUserAgent, systemAudioHint } from '../shared/browser';
import { StingsCard } from './StingsCard';
import { DEFAULT_SETTINGS, FPS_CAPS } from './store';
import type { AppState } from './store';
import { GpuCard } from './GpuCard';
import { NextUp } from './NextUp';
import { BloomPalettes } from './BloomPalettes';
import { RexDeck } from './RexDeck';
import { ControllerCard } from './ControllerCard';
import { ScenesCard } from './ScenesCard';
import { SyncCard } from './SyncCard';
import { TransitionsCard } from './TransitionsCard';
import { WledCard } from './WledCard';
import { Group, Row, Slider, Toggle } from './widgets';

const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** A hosted copy offers its users its source (GNU AGPL, section 13); a modified version points this at its own. */
const SOURCE_URL = 'https://github.com/AljGe/auto_vj';

const SOURCE_LABELS: Record<string, string> = {
  mic: 'Microphone',
  system: 'System audio',
  file: 'Audio file',
  demo: 'Demo',
  none: 'None',
};

const PREFLIGHT = preflight(preflightFacts());
const SYSTEM_AUDIO_HINT = systemAudioHint(isMacUserAgent(navigator.userAgent));

function feelLabel(feel: FeelMsg | undefined): string {
  if (!feel) return '--';
  const key = feel.key >= 0 ? `${KEY_NAMES[feel.key]} ${feel.mode === 'minor' ? 'min' : 'maj'}` : '--';
  return `${key} · ${Math.round(feel.energy * 100)}%`;
}

function compileCheck(source: string): string | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return 'WebGL2 is not available';
  const shader = gl.createShader(gl.FRAGMENT_SHADER);
  if (!shader) return 'could not create a shader';
  try {
    gl.shaderSource(shader, wrapScene(source));
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      return (gl.getShaderInfoLog(shader) ?? 'compile failed').split('\n').slice(0, 3).join('\n');
    }
    return null;
  } finally {
    gl.deleteShader(shader);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
  }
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
    const error = compileCheck(source);
    if (error) {
      setMessage(`Compile error:\n${error}`);
      return;
    }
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
      <textarea
        value={source}
        onChange={(e) => setSource(e.target.value)}
        spellCheck={false}
        rows={10}
        aria-label="Shader source"
      />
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
      if (engine.store.get().controller.keyboardTest) return;
      const target = event.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Space on a focused control belongs to that control, not to the director.
      if (event.key === ' ' && target?.closest('button, a, summary, [role="button"]')) return;
      const settings = engine.store.get().settings;
      if (event.key === 't' || event.key === 'T') {
        if (!event.repeat && engine.store.get().tapSync) {
          event.preventDefault();
          engine.tap(event.timeStamp);
        }
        return;
      }
      switch (event.key) {
        case 'n':
        case 'N':
          engine.command('nextScene');
          break;
        case 'y':
        case 'Y':
          engine.command('nextStyle');
          break;
        case 'b':
        case 'B':
          engine.command(engine.store.get().blackout ? 'blackoutOff' : 'blackoutOn');
          break;
        case 'x':
        case 'X':
          engine.stopSource();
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
        case 'h':
        case 'H':
          engine.toggleHud();
          break;
        case 'r':
        case 'R': {
          const sp = engine.store.get().mod?.showpiece;
          if (event.shiftKey) {
            if (sp) engine.stopShowpiece(false);
          } else if (sp?.id === REX_SHOWPIECE_ID) {
            engine.stepShowpiece('next', false, REX_SHOWPIECE_ID);
          } else {
            engine.startShowpiece(REX_SHOWPIECE_ID, true, 0);
          }
          break;
        }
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
  const styleIds = useMemo(
    () => styleOrder(state.scenes.filter((s) => s.enabled).flatMap((s) => (s.styles?.length ? s.styles : [STYLE_IMPORTED]))),
    [state.scenes],
  );
  const styleChoice = settings.styleSet ?? STYLE_AUTO;
  // A pin to a set that no longer exists falls back to Auto in the director; show that.
  const knownChoice =
    styleChoice === STYLE_DUALITY || styleChoice === STYLE_AUTO || styleChoice === STYLE_ALL || styleIds.includes(styleChoice)
      ? styleChoice
      : STYLE_AUTO;
  const activeStyle = state.mod?.style ?? null;
  const activeWorld = state.mod?.world ?? null;
  const styleSteps = knownChoice === STYLE_AUTO || knownChoice === STYLE_DUALITY;
  const sideStyles = activeWorld ? styleIds.filter((id) => worldOf(id) === activeWorld) : styleIds;
  const canStepStyle =
    knownChoice === STYLE_AUTO ? styleIds.length >= 2 : knownChoice === STYLE_DUALITY ? sideStyles.length >= 2 : false;
  const liveScene = state.scenes.find((s) => s.id === state.liveScene) ?? null;
  const outputStatus = state.output.connected ? 'connected' : state.output.open ? 'open' : 'closed';
  const blackout = state.blackout;
  const importShader = useMemo(() => <ImportShader engine={engine} />, [engine]);

  return (
    <div className={state.hudHidden ? 'app hud-hidden' : 'app'}>
      <aside className="monitor" data-testid="monitor">
        <div className="brand">
          <h1>auto-vj</h1>
          <span className={`pill ${state.source === 'none' ? '' : 'on'}`} title="Audio source">
            {state.source === 'none' ? 'no source' : state.source}
          </span>
          <button
            type="button"
            className={`pill ${state.output.connected ? 'on' : 'warn'}`}
            aria-label="Open output window"
            aria-keyshortcuts="O"
            title="O: open or focus the output window"
            onClick={() => engine.openOutput()}
          >
            output {outputStatus}
          </button>
        </div>
        {state.error ? (
          <p className="error" role="alert">
            {state.error}
          </p>
        ) : null}
        {state.perfWarnings.map((w) => (
          <p key={w.id} className="error" role="alert" data-testid={`perf-${w.id}`}>
            {w.text}
          </p>
        ))}
        {state.hudHidden ? (
          <button type="button" className="button" onClick={() => engine.toggleHud()}>
            Show panels (H)
          </button>
        ) : null}
        <div className={blackout ? 'preview-wrap blackout' : 'preview-wrap'}>
          <canvas
            ref={previewRef}
            className={settings.previews ? 'preview' : 'preview off'}
            width={480}
            height={270}
            role="img"
            aria-label="Live preview"
          />
          {settings.previews ? null : (
            <div className="preview-off" data-testid="preview-off">
              Preview off
            </div>
          )}
          <div ref={overlayRef} className="preview-stings" data-testid="preview-stings" />
          <div className="preview-label">
            <span className={`dot ${state.output.connected ? '' : 'off'}`} /> {liveScene ? liveScene.name : '--'}
            {activeStyle ? <em>{styleName(activeStyle)}</em> : null}
            {activeWorld ? <em data-testid="world-now">{activeWorld} side</em> : null}
          </div>
        </div>
        <div className="readout">
          <div className="metric">
            <span>tempo</span>
            <strong data-testid="bpm">{state.grid ? state.grid.bpm.toFixed(1) : '--'}</strong>
            <small>{state.grid ? `${state.grid.meter}/4 ${state.grid.locked ? 'locked' : 'free'}` : '--'}</small>
          </div>
          <div className="metric">
            <span>state</span>
            <strong className={activeState ? `state-${activeState.toLowerCase()}` : ''}>{activeState ?? '--'}</strong>
            <small>{settings.autoDirector ? 'auto' : 'manual'}</small>
          </div>
          <div className="wide">
            <NextUp grid={state.source === 'none' ? null : state.grid} dropAt={state.predictedDropAt} dropConf={state.mod?.dropConf ?? 0} state={activeState} />
          </div>
          <div className="tension wide">
            <span>tension</span>
            <div className="bar">
              <i style={{ width: `${Math.round((state.mod?.tension ?? 0) * 100)}%` }} />
            </div>
          </div>
          <div className="feel wide">
            <span>valence</span>
            <div
              className="bar"
              role="img"
              aria-label={`Valence ${Math.round((state.mod?.feel?.valence ?? 0.5) * 100)} percent`}
            >
              <i style={{ width: `${Math.round((state.mod?.feel?.valence ?? 0.5) * 100)}%` }} />
            </div>
            <small>{feelLabel(state.mod?.feel)}</small>
          </div>
          <div className="feel wide">
            <span>arousal</span>
            <div
              className="bar"
              role="img"
              aria-label={`Arousal ${Math.round((state.mod?.feel?.arousal ?? 0.5) * 100)} percent`}
            >
              <i style={{ width: `${Math.round((state.mod?.feel?.arousal ?? 0.5) * 100)}%` }} />
            </div>
          </div>
        </div>
        <div className="transport">
          <button type="button" title="N" aria-keyshortcuts="N" onClick={() => engine.command('nextScene')}>
            Next scene <kbd aria-hidden="true">N</kbd>
          </button>
          <button
            type="button"
            disabled={!canStepStyle}
            aria-keyshortcuts="Y"
            title={
              canStepStyle
                ? 'Y: move on to the next style set (Duality: within the side on screen; Auto)'
                : knownChoice === STYLE_DUALITY && activeWorld
                  ? `Only one set on the ${activeWorld} side`
                  : knownChoice === STYLE_AUTO
                    ? 'Only one style set'
                    : 'Style is fixed by the current choice'
            }
            onClick={() => engine.command('nextStyle')}
          >
            Next style <kbd aria-hidden="true">Y</kbd>
          </button>
          <button
            type="button"
            className={settings.autoDirector ? 'active' : ''}
            aria-pressed={settings.autoDirector}
            aria-keyshortcuts="Space"
            title="Space: let the director cut on its own"
            onClick={() => engine.applySettings({ autoDirector: !settings.autoDirector })}
          >
            Auto director <kbd aria-hidden="true">␣</kbd>
          </button>
          <button
            type="button"
            className={blackout ? 'danger active' : 'danger'}
            aria-pressed={blackout}
            aria-keyshortcuts="B"
            onClick={() => engine.command(blackout ? 'blackoutOff' : 'blackoutOn')}
          >
            Blackout <kbd aria-hidden="true">B</kbd>
          </button>
          <button
            type="button"
            className="danger wide"
            disabled={state.source === 'none' && !state.sourceBusy}
            aria-keyshortcuts="X"
            onClick={() => engine.stopSource()}
          >
            Stop <kbd aria-hidden="true">X</kbd>
          </button>
        </div>
        <Slider
          label="Intensity"
          min={0}
          max={1}
          step={0.01}
          value={settings.intensity}
          onChange={(v) => engine.applySettings({ intensity: v })}
        />
      </aside>

      <main className="panels">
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
            <Row label="Input">
              <select
                data-testid="audio-input"
                value={state.audioInputId ?? ''}
                onChange={(e) => engine.selectAudioInput(e.target.value || null)}
              >
                <option value="">System default</option>
                {state.audioInputs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
                {state.audioInputId && !state.audioInputs.some((d) => d.id === state.audioInputId) ? (
                  <option value={state.audioInputId}>Saved input (not connected)</option>
                ) : null}
              </select>
            </Row>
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
            </div>
            <div className="buttons secondary">
              <button type="button" onClick={() => engine.openOutput()}>
                Open output window
              </button>
            </div>
            <p className="hint">{SYSTEM_AUDIO_HINT}</p>
            {PREFLIGHT.problems.map((text) => (
              <p key={text} className="error" role="alert" data-testid="browser-problem">
                {text}
              </p>
            ))}
            {PREFLIGHT.notes.map((text) => (
              <p key={text} className="hint" data-testid="browser-notes">
                {text}
              </p>
            ))}
            <p className="hint">
              Input is what Microphone captures: a line feed from the mixer or controller through
              an audio interface tracks best (set the interface to 48 kHz). Device names appear
              after the first start.
            </p>
            <p className="hint">Drag an audio file anywhere on this card to play it.</p>
          </section>
        ) : null}

        <section className="card">
          <div className="card-head">
            <h2>Show</h2>
            <span className="hint" data-testid="style-now">
              Now: {!state.mod ? '--' : activeStyle ? styleName(activeStyle) : 'all scenes'}
              {activeWorld ? ` · ${activeWorld} side` : ''}
            </span>
          </div>
          <div className="show-grid">
            <div>
              <Group label="Style">
                <span className="buttons styles">
                  {[STYLE_DUALITY, STYLE_AUTO, STYLE_ALL, ...styleIds].map((id) => (
                    <button
                      key={id}
                      type="button"
                      data-style={id}
                      aria-pressed={knownChoice === id}
                      className={[
                        'chip',
                        knownChoice === id ? 'active' : '',
                        id === activeStyle && styleSteps ? 'playing' : '',
                      ].join(' ').trim()}
                      title={id === STYLE_DUALITY ? 'Light side on grooves and drops, dark side (Inner Landscape) on breakdowns' : id === STYLE_AUTO ? 'Cycle the sets at breakdowns and long phrases' : id === STYLE_ALL ? 'Pick from every enabled scene' : styleSetById(id)?.blurb ?? 'Imported scenes'}
                      onClick={() => engine.applySettings({ styleSet: id })}
                    >
                      {id === STYLE_DUALITY ? 'Duality' : id === STYLE_AUTO ? 'Auto' : id === STYLE_ALL ? 'All' : styleName(id)}
                    </button>
                  ))}
                </span>
              </Group>
              <BloomPalettes
                engine={engine}
                picks={settings.bloomPalettes ?? DEFAULT_SETTINGS.bloomPalettes ?? []}
                custom={settings.bloomCustom ?? DEFAULT_SETTINGS.bloomCustom ?? []}
              />
              <RexDeck engine={engine} showpiece={state.mod?.showpiece ?? null} />
            </div>
            <div>
              <Group label="Cut rate">
                <span className="buttons">
                  {[0.5, 1, 2].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      aria-pressed={settings.cutRate === rate}
                      className={settings.cutRate === rate ? 'chip active' : 'chip'}
                      onClick={() => engine.applySettings({ cutRate: rate as 0.5 | 1 | 2 })}
                    >
                      {rate}x
                    </button>
                  ))}
                </span>
              </Group>
              <Toggle
                label="Flash safety"
                checked={settings.flashSafety}
                onChange={(v) => engine.applySettings({ flashSafety: v })}
                title="Off allows strobe rates above 3 Hz"
              />
              <p className="hint">Off allows strobe rates above 3 Hz.</p>
            </div>
          </div>
        </section>

        <ScenesCard
          engine={engine}
          scenes={state.scenes}
          liveScene={state.liveScene}
          failedScenes={state.failedScenes}
          restored={state.sceneRestored}
          previews={settings.previews}
        >
          {importShader}
        </ScenesCard>

        <StingsCard engine={engine} stings={state.stings} selected={state.selectedSting} />

        <TransitionsCard
          engine={engine}
          transitionsOff={settings.transitionsOff}
          manualFxBeats={settings.manualFxBeats}
          phraseFx={settings.phraseFx !== false}
          liveFx={state.liveFx}
        />

        <div className="grid">
          <section className="card">
            <h2>Source</h2>
            <Row label="Source">
              <span data-testid="source">{SOURCE_LABELS[state.source] ?? state.source}</span>
            </Row>
            {state.source === 'file' ? <Row label="File">{state.fileName ?? ''}</Row> : null}
            {state.source === 'file' ? (
              <Toggle
                label="Monitor audio"
                checked={state.monitorAudio}
                onChange={(v) => engine.setMonitor(v)}
              />
            ) : null}
          </section>

          <section className="card">
            <h2>Output</h2>
            <div className="buttons">
              <button type="button" onClick={() => engine.openOutput()}>
                Open output window
              </button>
              <span className="hint" data-testid="output">
                {outputStatus}
              </span>
            </div>
            <Row label="Output fps">
              <span data-testid="output-fps">
                {state.output.connected ? state.output.fps.toFixed(0) : '--'}
                {state.output.connected && state.output.refreshHz !== null ? ` / ${state.output.refreshHz} Hz display` : ''}
              </span>
            </Row>
            {state.output.connected && state.output.scale !== null ? (
              <Row label="Scene scale">
                <span data-testid="scene-scale" title={state.output.gpuTimed ? 'from GPU timings' : 'from frame times'}>
                  {state.output.scale.toFixed(2)}
                  {settings.renderAuto ? (state.output.gpuTimed ? ' (GPU timed)' : ' (frame times)') : ''}
                </span>
              </Row>
            ) : null}
            {state.output.connected && !state.output.webgl ? (
              <p className="error">WebGL2 is not available in the output window.</p>
            ) : null}
            <Toggle
              label="Previews"
              title="Live preview and scene thumbnails here. Off leaves the GPU to the output window."
              checked={settings.previews}
              onChange={(v) => engine.applySettings({ previews: v })}
            />
            <Toggle
              label="Adaptive resolution"
              checked={settings.renderAuto}
              onChange={(v) => engine.applySettings({ renderAuto: v })}
            />
            <Group label={settings.renderAuto ? 'Max render scale' : 'Render scale'}>
              <span className="buttons">
                {[0.5, 0.75, 1, ...(settings.gpuMode === 'dedicated' ? [1.5, 2] : [])].map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    aria-pressed={settings.renderScale === scale}
                    className={settings.renderScale === scale ? 'chip active' : 'chip'}
                    onClick={() => engine.applySettings({ renderScale: scale })}
                  >
                    {scale}
                  </button>
                ))}
              </span>
            </Group>
            <Group label="Frame-rate cap">
              <span className="buttons">
                {FPS_CAPS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    aria-label={cap === 0 ? 'No frame-rate cap' : `Cap at ${cap} fps`}
                    aria-pressed={settings.fpsCap === cap}
                    className={settings.fpsCap === cap ? 'chip active' : 'chip'}
                    onClick={() => engine.applySettings({ fpsCap: cap })}
                  >
                    {cap === 0 ? 'off' : cap}
                  </button>
                ))}
              </span>
            </Group>
            <p className="hint">
              A cap saves GPU and battery and leaves each frame more time, so scenes stay sharper. 30 or 60 divide a
              60 Hz screen evenly; 24 on 60 Hz alternates two and three refreshes. On a 240 Hz screen, 120 keeps heavy
              scenes sharp while the fast refresh still shortens the wait for the screen.
            </p>
            <p className="hint">Click the output window for fullscreen. Closing it is noticed here.</p>
          </section>

          <SyncCard engine={engine} state={state} />

          <GpuCard engine={engine} settings={settings} analysis={state.analysis} outputGpuTier={state.output.gpuTier} />

          <ControllerCard engine={engine} state={state} />

          <section className="card">
            <h2>MIDI</h2>
            <div className="buttons">
              <button type="button" disabled={state.midi.enabled} onClick={() => void engine.enableMidi()}>
                {state.midi.enabled ? 'MIDI enabled' : 'Enable MIDI'}
              </button>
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
              disabled={!state.midi.enabled}
              onChange={(v) => engine.applySettings({ midiClockOut: v })}
            />
            <Toggle
              label="Downbeat note"
              checked={settings.downbeatNote}
              disabled={!state.midi.enabled}
              onChange={(v) => engine.applySettings({ downbeatNote: v })}
            />
          </section>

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

          <WledCard engine={engine} state={state} />

          <section className="card wide">
            <h2>About</h2>
            <div className="buttons">
              <button type="button" onClick={() => engine.exportSettings()}>
                Export settings
              </button>
              <label className="button">
                Import settings
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void engine.importSettings(file);
                  }}
                />
              </label>
            </div>
            <p>
              Beat This! Live (Juhasz, Widmer, Schluter, ISMIR 2026), MIT. Some upstream training files are
              under restricted licences; the shipped weights are MIT.
            </p>
            <p className="hint">
              auto-vj is free software under the GNU Affero General Public License, version 3 or later.{' '}
              <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
                Source code
              </a>
            </p>
            <p className="hint">
              Hotkeys: N next scene, Y next style, R rex set / next act (Shift exit), B blackout, X stop source, S fire the selected sting,
              Space auto director, Left/Right visual offset (Shift fine), Up/Down intensity, O output,
              F fullscreen, H hide panels, T tap (during tap sync).
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}

export type { AppState };
