/** Dedicated GPU mode and beat model choice; both apply on the next page load. */

import type { ControlEngine } from './engine';
import { MODEL_FILES, modelOnGpu } from './store';
import type { AppSettings, AppState, BeatModelName } from './store';
import { Row, Toggle } from './widgets';

const MODELS: { id: BeatModelName; label: string; hint: string }[] = [
  { id: 'zero', label: 'Zero', hint: 'small, announces beats ~40 ms early (default)' },
  { id: 'live', label: 'Live', hint: 'small, 10 s context; reports beats ~26 ms after they sound' },
  { id: 'large', label: 'Large', hint: '4x wider, most accurate; needs a GPU and `pnpm model:export --variant large`' },
];

/** True when the settings ask for another model or backend than this page load did. */
export function needsReload(settings: AppSettings, analysis: AppState['analysis']): boolean {
  if (!analysis) return false;
  return (
    analysis.requestedModel !== MODEL_FILES[settings.beatModel] ||
    analysis.requestedGpu !== modelOnGpu(settings)
  );
}

export function GpuCard({
  engine,
  settings,
  analysis,
  outputGpuTier,
}: {
  engine: ControlEngine;
  settings: AppSettings;
  analysis: AppState['analysis'];
  outputGpuTier?: AppState['output']['gpuTier'];
}) {
  const dedicated = settings.gpuMode === 'dedicated';
  return (
    <section className="card" data-testid="gpu-card">
      <h2>GPU</h2>
      <Toggle
        label="Dedicated GPU mode"
        checked={dedicated}
        onChange={(on) =>
          engine.applySettings(
            on ? { gpuMode: 'dedicated' } : { gpuMode: 'off', renderScale: Math.min(1, settings.renderScale) },
          )
        }
      />
      <Row label="Beat model">
        <span className="buttons">
          {MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.hint}
              className={settings.beatModel === m.id ? 'chip active' : 'chip'}
              onClick={() => engine.applySettings({ beatModel: m.id })}
            >
              {m.label}
            </button>
          ))}
        </span>
      </Row>
      <Row label="Running">
        <span data-testid="analysis-backend">
          {analysis?.backend ? `${analysis.model} on ${analysis.backend}` : 'loading'}
        </span>
      </Row>
      {outputGpuTier && outputGpuTier !== 'unknown' ? (
        <Row label="Visuals GPU">
          <span>
            {outputGpuTier === 'dedicated'
              ? 'dedicated (full quality)'
              : `${outputGpuTier} (low-power crossfades)`}
          </span>
        </Row>
      ) : null}
      {analysis?.note ? <p className="hint">{analysis.note}</p> : null}
      {!dedicated && settings.beatModel === 'large' ? (
        <p className="hint">Without dedicated GPU mode the Large model runs on the CPU and may fall behind (watch Backlog).</p>
      ) : null}
      {settings.beatModel !== 'large' ? (
        <p className="hint">
          Zero and Live always run on the CPU (wasm), where they are fastest; visuals auto-detect your GPU.
          {dedicated ? '' : ' Dedicated GPU mode adds 1.5x/2x scale and runs Large on WebGPU.'}
        </p>
      ) : null}
      {needsReload(settings, analysis) ? (
        <button type="button" className="chip" onClick={() => window.location.reload()}>
          Reload to apply
        </button>
      ) : null}
    </section>
  );
}
