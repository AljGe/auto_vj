/** Dedicated GPU mode and beat model choice; both apply on the next page load. */

import type { ControlEngine } from './engine';
import { MODEL_FILES, modelOnGpu } from './store';
import type { AppSettings, AppState, BeatModelName } from './store';
import { Group, Row, Toggle } from './widgets';

const MODELS: { id: BeatModelName; label: string; hint: string }[] = [
  { id: 'zero', label: 'Zero', hint: 'small, announces beats ~40 ms early (default)' },
  { id: 'live', label: 'Live', hint: 'small, 10 s context; reports beats ~26 ms after they sound' },
  { id: 'large', label: 'Large', hint: '4x wider, most accurate; needs a GPU. Export it with the model tool.' },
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
      {needsReload(settings, analysis) ? (
        <>
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Reload to apply
          </button>
          <span className="hint">Reloads the HUD; beat analysis restarts.</span>
        </>
      ) : null}
      <Toggle
        label="Dedicated GPU mode"
        checked={dedicated}
        onChange={(on) =>
          engine.applySettings(
            on ? { gpuMode: 'dedicated' } : { gpuMode: 'off', renderScale: Math.min(1, settings.renderScale) },
          )
        }
      />
      <Group label="Beat model">
        <span className="buttons">
          {MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.hint}
              className={settings.beatModel === m.id ? 'chip active' : 'chip'}
              aria-pressed={settings.beatModel === m.id}
              onClick={() => engine.applySettings({ beatModel: m.id })}
            >
              {m.label}
            </button>
          ))}
        </span>
      </Group>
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
      <p className="hint">
        Large runs on WebGPU in dedicated mode; on the CPU it is borderline. Zero and Live run on the CPU;
        dedicated mode adds 1.5x/2x scale and runs Large on WebGPU. Scale and previews are in the Output card.
      </p>
    </section>
  );
}
