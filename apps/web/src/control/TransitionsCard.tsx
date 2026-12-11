/** Transitions: fire one by hand, choose which the director may pick, phrase cuts as one-beat transitions. */

import { memo } from 'react';
import { TRANSITIONS, styleName, type TransitionDef } from '@autovj/core';
import type { ControlEngine } from './engine';
import { Group, Toggle } from './widgets';

const LENGTHS = [1, 2, 4, 8];

/** The families in display order, with the hint shown beside each label. */
const FAMILIES: { name: string; hint: string; list: TransitionDef[] }[] = [
  { name: 'Modern', hint: 'Auto-picked in the sets listed on each chip', list: TRANSITIONS.filter((t) => t.family === 'modern') },
  { name: 'Classic', hint: 'Auto-picked in the sets listed on each chip', list: TRANSITIONS.filter((t) => t.family === 'classic') },
  {
    name: 'Inner Landscape',
    hint: 'Auto-picked in Inner Landscape; click to fire anywhere',
    list: TRANSITIONS.filter((t) => t.family === 'inner'),
  },
  {
    name: 'Extinct Futures',
    hint: 'Auto-picked in Extinct Futures; click to fire anywhere',
    list: TRANSITIONS.filter((t) => t.family === 'extinct'),
  },
  {
    name: 'Bloom',
    hint: 'Auto-picked in Bloom; click to fire anywhere',
    list: TRANSITIONS.filter((t) => t.family === 'bloom'),
  },
  {
    name: 'Donk',
    hint: 'Auto-picked in Fossil Record; click to fire anywhere',
    list: TRANSITIONS.filter((t) => t.family === 'donk'),
  },
];

/** Where the director may pick a transition, for the chip and its tooltip. */
function scopeOf(t: TransitionDef): string {
  if (t.crossing) return `kept for the crossing into the ${t.crossing} side`;
  return t.styles ? t.styles.map(styleName).join(', ') : 'every set';
}

const Chip = memo(function Chip({
  engine,
  t,
  on,
  live,
}: {
  engine: ControlEngine;
  t: TransitionDef;
  on: boolean;
  live: boolean;
}) {
  const pace = t.minBeats ? `at least ${t.minBeats} beats` : t.smooth && t.punch ? 'bar or beat' : t.punch ? 'one beat' : 'a bar or more';
  return (
    <span className={['fx', on ? '' : 'off', live ? 'playing' : ''].join(' ').trim()} data-fx={t.id}>
      <button type="button" className="fx-fire" title={`Cut to the next scene through ${t.name} now (${pace})`} onClick={() => engine.fireTransition(t.id)}>
        {t.name}
      </button>
      <span className="fx-sets">{scopeOf(t)}</span>
      <input
        type="checkbox"
        checked={on}
        aria-label={`Let the director use ${t.name}`}
        title={on ? `The director may pick this (${scopeOf(t)})` : 'The director skips this'}
        onChange={(e) => engine.setTransitionEnabled(t.id, e.target.checked)}
      />
    </span>
  );
});

export const TransitionsCard = memo(function TransitionsCard({
  engine,
  transitionsOff,
  manualFxBeats,
  phraseFx,
  liveFx,
}: {
  engine: ControlEngine;
  transitionsOff: readonly string[] | undefined;
  manualFxBeats: number;
  phraseFx: boolean;
  liveFx: string;
}) {
  const off = transitionsOff ?? [];
  return (
    <section className="card transitions">
      <div className="card-head">
        <h2>Transitions</h2>
        <span className="hint" data-testid="fx-now">
          {liveFx ? `On air: ${TRANSITIONS.find((t) => t.id === liveFx)?.name ?? liveFx}` : 'click to fire · tick to let the director use it'}
        </span>
      </div>
      {FAMILIES.map(({ name, hint, list }) => (
        <div key={name} className="fx-family">
          <span className="fx-label" title={hint || undefined}>
            {name}
            <span className="fx-all">
              <button
                type="button"
                aria-label={`Enable all ${name} transitions`}
                title={`Let the director use every ${name.toLowerCase()} transition`}
                onClick={() => engine.setTransitionsEnabled(list.map((t) => t.id), true)}
              >
                all
              </button>
              <button
                type="button"
                aria-label={`Disable all ${name} transitions`}
                title={`Keep the director from every ${name.toLowerCase()} transition`}
                onClick={() => engine.setTransitionsEnabled(list.map((t) => t.id), false)}
              >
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
        <Group label="Fire length">
          <span className="buttons">
            {LENGTHS.map((beats) => (
              <button
                key={beats}
                type="button"
                className={manualFxBeats === beats ? 'chip active' : 'chip'}
                aria-pressed={manualFxBeats === beats}
                onClick={() => engine.applySettings({ manualFxBeats: beats })}
              >
                {beats === 1 ? '1 beat' : beats < 4 ? `${beats} beats` : `${beats / 4} bar${beats > 4 ? 's' : ''}`}
              </button>
            ))}
          </span>
        </Group>
        <Toggle
          label="Beat transitions on phrase cuts"
          checked={phraseFx}
          onChange={(v) => engine.applySettings({ phraseFx: v })}
          title="Groove and peak phrase cuts become one-beat transitions; off keeps them hard cuts. Drops always cut hard."
        />
      </div>
    </section>
  );
});
