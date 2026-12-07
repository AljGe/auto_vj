/** Transitions: fire one by hand, choose which the director may pick, phrase cuts as one-beat transitions. */

import { TRANSITIONS, type TransitionDef } from '@autovj/core';
import type { AppSettings } from './store';
import type { ControlEngine } from './engine';
import { Row, Toggle } from './widgets';

const LENGTHS = [1, 2, 4, 8];

function Chip({ engine, t, on, live }: { engine: ControlEngine; t: TransitionDef; on: boolean; live: boolean }) {
  const pace = t.smooth && t.punch ? 'bar or beat' : t.punch ? 'one beat' : 'a bar or more';
  return (
    <span className={['fx', on ? '' : 'off', live ? 'playing' : ''].join(' ').trim()} data-fx={t.id}>
      <button type="button" className="fx-fire" title={`Cut to the next scene through ${t.name} now (${pace})`} onClick={() => engine.fireTransition(t.id)}>
        {t.name}
      </button>
      <input
        type="checkbox"
        checked={on}
        aria-label={`Let the director use ${t.name}`}
        title={on ? 'The director may pick this' : 'The director skips this'}
        onChange={(e) => engine.setTransitionEnabled(t.id, e.target.checked)}
      />
    </span>
  );
}

export function TransitionsCard({ engine, settings, liveFx }: { engine: ControlEngine; settings: AppSettings; liveFx: string }) {
  const off = settings.transitionsOff ?? [];
  const families: [string, TransitionDef[]][] = [
    ['Modern', TRANSITIONS.filter((t) => t.family === 'modern')],
    ['Classic', TRANSITIONS.filter((t) => t.family === 'classic')],
    ['Donk', TRANSITIONS.filter((t) => t.family === 'donk')],
  ];
  return (
    <section className="card transitions">
      <div className="card-head">
        <h2>Transitions</h2>
        <span className="hint" data-testid="fx-now">
          {liveFx ? `On air: ${TRANSITIONS.find((t) => t.id === liveFx)?.name ?? liveFx}` : 'click to fire · tick to let the director use it'}
        </span>
      </div>
      {families.map(([name, list]) => (
        <div key={name} className="fx-family">
          <span className="fx-label">
            {name}
            <span className="fx-all">
              <button type="button" title={`Let the director use every ${name.toLowerCase()} transition`} onClick={() => engine.setTransitionsEnabled(list.map((t) => t.id), true)}>
                all
              </button>
              <button type="button" title={`Keep the director from every ${name.toLowerCase()} transition`} onClick={() => engine.setTransitionsEnabled(list.map((t) => t.id), false)}>
                none
              </button>
            </span>
          </span>
          <span className="fx-list">
            {list.map((t) => (
              <Chip key={t.id} engine={engine} t={t} on={!off.includes(t.id)} live={liveFx === t.id} />
            ))}
          </span>
        </div>
      ))}
      <div className="show-grid">
        <Row label="Fire length">
          <span className="buttons">
            {LENGTHS.map((beats) => (
              <button
                key={beats}
                type="button"
                className={settings.manualFxBeats === beats ? 'chip active' : 'chip'}
                onClick={() => engine.applySettings({ manualFxBeats: beats })}
              >
                {beats === 1 ? '1 beat' : beats < 4 ? `${beats} beats` : `${beats / 4} bar${beats > 4 ? 's' : ''}`}
              </button>
            ))}
          </span>
        </Row>
        <Toggle
          label="Beat transitions on phrase cuts"
          checked={settings.phraseFx !== false}
          onChange={(v) => engine.applySettings({ phraseFx: v })}
          title="Groove and peak phrase cuts become one-beat transitions; off keeps them hard cuts. Drops always cut hard."
        />
      </div>
    </section>
  );
}
