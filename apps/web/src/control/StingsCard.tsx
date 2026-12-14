import { memo, useEffect, useRef, useState } from 'react';
import { STYLE_SETS } from '@autovj/core';
import { STING_FONTS, STING_LOOKS } from '../stings/fonts';
import type { StingFont, StingLook } from '../stings/fonts';
import { svgElementFrom } from '../stings/sanitize';
import { STING_BLENDS, STING_LIMITS, STING_PRESETS, STING_TRIGGERS, STING_WORLDS } from '../stings/types';
import type { StingBlend, StingDef, StingPreset, StingWorld } from '../stings/types';
import type { ControlEngine } from './engine';
import { Row, Slider } from './widgets';

/** Static thumbnail. The markup goes through the sanitiser before it becomes DOM. */
const Thumb = memo(function Thumb({ svg, label }: { svg: string; label: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.replaceChildren();
    const node = svg ? svgElementFrom(svg) : null;
    if (node) host.appendChild(node);
    else host.textContent = label;
  }, [svg, label]);
  return <span ref={ref} className="sting-thumb" aria-hidden="true" />;
});

/** Edits a phrase locally and saves it on Enter or blur (saving trims it, so not on every key). */
function PhraseField({ value, onCommit }: { value: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() && draft !== value) onCommit(draft);
    else setDraft(value);
  };
  return (
    <input
      value={draft}
      maxLength={STING_LIMITS.textChars}
      title="A newline or ' / ' breaks a line"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

function NewTextSting({ engine }: { engine: ControlEngine }) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const add = () => {
    const result = engine.addTextSting(text);
    setMessage(result.error ? `Not added: ${result.error}.` : null);
    if (!result.error) setText('');
  };
  return (
    <div className="buttons">
      <input
        value={text}
        maxLength={STING_LIMITS.textChars}
        placeholder="e.g. DROP IT"
        aria-label="Phrase for a new text sting"
        title="A newline or ' / ' breaks a line"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add();
        }}
      />
      <button type="button" onClick={add} disabled={text.trim().length === 0}>
        New text sting
      </button>
      {message ? <span className="hint">{message}</span> : null}
    </div>
  );
}

function ImportSting({ engine }: { engine: ControlEngine }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('My sting');
  const [source, setSource] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const add = (text: string, label: string) => {
    const result = engine.importSting(label.trim() || 'Sting', text);
    if (result.error) {
      setMessage(`Not imported: ${result.error}.`);
      return;
    }
    setMessage(result.removed.length > 0 ? `Imported. Removed for safety: ${result.removed.join(' ')}` : 'Imported.');
    setSource('');
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > STING_LIMITS.svgBytes) {
      setMessage(`Not imported: the file is ${Math.ceil(file.size / 1000)} kB; the limit is ${STING_LIMITS.svgBytes / 1000} kB.`);
      return;
    }
    file
      .text()
      .then((text) => add(text, file.name.replace(/\.svg$/i, '').slice(0, 48)))
      .catch(() => setMessage('Not imported: the file could not be read.'));
  };

  if (!open) {
    return (
      <div className="buttons">
        <button type="button" onClick={() => setOpen(true)}>
          Import SVG
        </button>
        {message ? <span className="hint">{message}</span> : null}
      </div>
    );
  }
  return (
    <div className="import">
      <Row label="Name">
        <input value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
      </Row>
      <textarea
        value={source}
        onChange={(e) => setSource(e.target.value)}
        spellCheck={false}
        rows={6}
        placeholder={'Paste SVG markup: <svg viewBox="0 0 100 100">...</svg>'}
        aria-label="SVG markup"
      />
      <p className="hint">
        Shapes, gradients, clip paths and plain text are kept; scripts, style sheets, links, external
        references, filters and animations are removed. Up to {STING_LIMITS.svgBytes / 1000} kB. Draw in
        currentColor or use Tint to take the palette colour.
      </p>
      {message ? <pre className="hint">{message}</pre> : null}
      <div className="buttons">
        <button type="button" onClick={() => add(source, name)} disabled={source.trim().length === 0}>
          Add sting
        </button>
        <label className="button">
          SVG file
          <input
            type="file"
            accept=".svg,image/svg+xml"
            onChange={(e) => {
              onFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <button type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
    </div>
  );
}

const StingRow = memo(function StingRow({
  engine,
  sting,
  selected,
}: {
  engine: ControlEngine;
  sting: StingDef;
  selected: boolean;
}) {
  const [open, setOpen] = useState(false);
  const set = (patch: Parameters<ControlEngine['updateSting']>[1]) => engine.updateSting(sting.id, patch);
  const countdown = sting.preset === 'countdown';
  const typed = sting.text.length > 0;
  const firstWord = sting.text.split(/\s+/)[0]?.slice(0, 6) ?? '';
  return (
    <li className={selected ? 'selected' : ''} data-sting={sting.id}>
      <div className="scene-head">
        <Thumb svg={countdown || typed ? '' : sting.svg} label={countdown ? '4' : typed ? firstWord : '?'} />
        <strong>{sting.name}</strong>
        <span className="chips">
          {sting.triggers.map((trigger) => (
            <span key={trigger} className="chip small static">
              {trigger}
            </span>
          ))}
          <span className="chip small static">{sting.preset}</span>
        </span>
        <label>
          <input
            type="checkbox"
            checked={sting.enabled}
            aria-label={`Enable ${sting.name}`}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          enabled
        </label>
        <button
          type="button"
          title="Play now"
          aria-label={`Test ${sting.name} now`}
          onClick={() => engine.fireSting(sting.id, false)}
        >
          Test
        </button>
        <button
          type="button"
          className="primary"
          title="Play on the next beat"
          aria-label={`Fire ${sting.name} on the next beat`}
          onClick={() => engine.fireSting(sting.id, true)}
        >
          Fire
        </button>
        <button
          type="button"
          className={selected ? 'chip active' : 'chip'}
          aria-pressed={selected}
          aria-label={`Select ${sting.name} for the S key`}
          title="Select this sting for the S key; S fires it on the next beat"
          onClick={() => engine.selectSting(sting.id)}
        >
          S
        </button>
        <button
          type="button"
          className="chip"
          aria-expanded={open}
          aria-label={`Edit ${sting.name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? 'close' : 'edit'}
        </button>
      </div>
      {open ? (
        <div className="sting-body">
          <div className="row span">
            <span>Triggers</span>
            <span className="chips">
              {STING_TRIGGERS.map((trigger) => {
                const on = sting.triggers.includes(trigger);
                return (
                  <button
                    key={trigger}
                    type="button"
                    className={on ? 'chip small active' : 'chip small'}
                    aria-pressed={on}
                    onClick={() =>
                      set({ triggers: on ? sting.triggers.filter((t) => t !== trigger) : [...sting.triggers, trigger] })
                    }
                  >
                    {trigger}
                  </button>
                );
              })}
            </span>
          </div>
          <div className="row span">
            <span title="Style sets this sting plays in; none selected plays in every set">Sets</span>
            <span className="chips">
              {STYLE_SETS.map((set_) => {
                const on = sting.styles.includes(set_.id);
                return (
                  <button
                    key={set_.id}
                    type="button"
                    className={on ? 'chip small active' : 'chip small'}
                    aria-pressed={on}
                    onClick={() => set({ styles: on ? sting.styles.filter((id) => id !== set_.id) : [...sting.styles, set_.id] })}
                  >
                    {set_.name}
                  </button>
                );
              })}
              {sting.styles.length === 0 ? <em>every set</em> : null}
            </span>
          </div>
          {typed && !sting.builtin ? (
            <Row label="Text">
              <PhraseField value={sting.text} onCommit={(text) => set({ text })} />
            </Row>
          ) : null}
          {typed || countdown ? (
            <>
              <Row label="Font">
                <select value={sting.font} onChange={(e) => set({ font: e.target.value as StingFont })}>
                  {STING_FONTS.map((font) => (
                    <option key={font} value={font}>
                      {font}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Look">
                <select value={sting.look} onChange={(e) => set({ look: e.target.value as StingLook })}>
                  {STING_LOOKS.map((look) => (
                    <option key={look} value={look}>
                      {look}
                    </option>
                  ))}
                </select>
              </Row>
            </>
          ) : null}
          <Row label="Preset">
            <select value={sting.preset} onChange={(e) => set({ preset: e.target.value as StingPreset })}>
              {STING_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {preset}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Blend">
            <select value={sting.blend} onChange={(e) => set({ blend: e.target.value as StingBlend })}>
              {STING_BLENDS.map((blend) => (
                <option key={blend} value={blend}>
                  {blend}
                </option>
              ))}
            </select>
          </Row>
          <Slider
            label="Beats"
            min={STING_LIMITS.minBeats}
            max={STING_LIMITS.maxBeats}
            step={0.5}
            value={sting.durBeats}
            onChange={(v) => set({ durBeats: v })}
            format={(v) => v.toFixed(1)}
          />
          <Slider label="Size" min={0.05} max={1.5} step={0.01} value={sting.scale} onChange={(v) => set({ scale: v })} />
          <Slider label="X" min={0} max={1} step={0.01} value={sting.x} onChange={(v) => set({ x: v })} />
          <Slider label="Y" min={0} max={1} step={0.01} value={sting.y} onChange={(v) => set({ y: v })} />
          <Slider label="Glow" min={0} max={1} step={0.01} value={sting.glow} onChange={(v) => set({ glow: v })} />
          <Slider label="Kick pulse" min={0} max={1} step={0.01} value={sting.react} onChange={(v) => set({ react: v })} />
          <Row label="Colour">
            <select
              value={sting.colour === 'tint' ? String(sting.tintSlot) : 'original'}
              onChange={(e) =>
                set(e.target.value === 'original' ? { colour: 'original' } : { colour: 'tint', tintSlot: Number(e.target.value) })
              }
            >
              <option value="original">original</option>
              {[0, 1, 2, 3].map((slot) => (
                <option key={slot} value={slot}>
                  tint: palette {slot + 1}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Side">
            <select
              value={sting.world}
              title="In Duality mode, play only on this side of the show"
              onChange={(e) => set({ world: e.target.value as StingWorld })}
            >
              {STING_WORLDS.map((world) => (
                <option key={world} value={world}>
                  {world === 'any' ? 'both sides' : `${world} side`}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Play every Nth">
            <input
              type="number"
              min={1}
              max={16}
              step={1}
              value={sting.every}
              onChange={(e) => set({ every: Number(e.target.value) || 1 })}
            />
          </Row>
          <Slider
            label="Probability"
            min={0}
            max={1}
            step={0.05}
            value={sting.probability}
            onChange={(v) => set({ probability: v })}
            format={(v) => `${Math.round(v * 100)}%`}
          />
          {!sting.builtin ? (
            <div className="buttons">
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Delete ${sting.name}?`)) engine.deleteSting(sting.id);
                }}
              >
                Delete
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
});

/** Switch a built-in pack (stings whose id starts with `prefix`) on or off together. */
const PackRow = memo(function PackRow({
  engine,
  stings,
  prefix,
  name,
}: {
  engine: ControlEngine;
  stings: StingDef[];
  prefix: string;
  name: string;
}) {
  const pack = stings.filter((s) => s.builtin && s.id.startsWith(prefix));
  if (pack.length === 0) return null;
  const on = pack.filter((s) => s.enabled).length;
  const ids = pack.map((s) => s.id);
  return (
    <div className="buttons" data-testid={`pack-${prefix}`}>
      <span className="hint">
        {name}: {on}/{pack.length} on
      </span>
      <button type="button" onClick={() => engine.updateStings(ids, { enabled: true })} disabled={on === pack.length}>
        All on
      </button>
      <button type="button" onClick={() => engine.updateStings(ids, { enabled: false })} disabled={on === 0}>
        All off
      </button>
    </div>
  );
});

/** One collapsible group of stings: a header with the pack controls and the rows below it. */
function StingPack({
  engine,
  stings,
  selected,
  title,
  hint,
  open,
  onToggle,
  pack,
}: {
  engine: ControlEngine;
  stings: StingDef[];
  selected: string | null;
  title: string;
  hint: string;
  open: boolean;
  onToggle: () => void;
  pack?: { prefix: string; name: string };
}) {
  if (stings.length === 0) return null;
  return (
    <div className="sting-pack">
      <div className="sting-pack-head">
        <button type="button" className="sting-pack-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="sting-pack-caret" aria-hidden="true">
            {open ? '\u25be' : '\u25b8'}
          </span>
          {title}
          <span className="hint">{hint}</span>
        </button>
        {pack ? <PackRow engine={engine} stings={stings} prefix={pack.prefix} name={pack.name} /> : null}
      </div>
      {open ? (
        <ul className="scenes stings">
          {stings.map((sting) => (
            <StingRow key={sting.id} engine={engine} sting={sting} selected={sting.id === selected} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export const StingsCard = memo(function StingsCard({
  engine,
  stings,
  selected,
}: {
  engine: ControlEngine;
  stings: StingDef[];
  selected: string | null;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (id: string, fallback: boolean) => open[id] ?? fallback;
  const toggle = (id: string, fallback: boolean) =>
    setOpen((current) => ({ ...current, [id]: !(current[id] ?? fallback) }));
  const core = stings.filter((s) => s.builtin && !s.id.startsWith('ext-') && !s.id.startsWith('mantra-'));
  const mantras = stings.filter((s) => s.builtin && s.id.startsWith('mantra-'));
  const extinct = stings.filter((s) => s.builtin && s.id.startsWith('ext-'));
  const custom = stings.filter((s) => !s.builtin);
  return (
    <section className="card wide">
      <h2>Stings</h2>
      <p className="hint">
        Marks that play over the show on section events, locked to the beat. Test plays now, Fire on the next
        beat; S fires the selected one.
      </p>
      <StingPack
        engine={engine}
        stings={core}
        selected={selected}
        title="Core"
        hint={`${core.length} marks`}
        open={isOpen('core', true)}
        onToggle={() => toggle('core', true)}
      />
      <StingPack
        engine={engine}
        stings={mantras}
        selected={selected}
        title="Mantras (dark side)"
        hint={`${mantras.length} marks`}
        open={isOpen('mantra', false)}
        onToggle={() => toggle('mantra', false)}
        pack={{ prefix: 'mantra-', name: 'Mantras' }}
      />
      <StingPack
        engine={engine}
        stings={extinct}
        selected={selected}
        title="Extinct pack"
        hint={`${extinct.length} marks`}
        open={isOpen('ext', false)}
        onToggle={() => toggle('ext', false)}
        pack={{ prefix: 'ext-', name: 'Extinct pack' }}
      />
      <StingPack
        engine={engine}
        stings={custom}
        selected={selected}
        title="Custom"
        hint={`${custom.length} imported`}
        open={isOpen('custom', true)}
        onToggle={() => toggle('custom', true)}
      />
      <NewTextSting engine={engine} />
      <ImportSting engine={engine} />
    </section>
  );
});
