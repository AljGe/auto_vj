import { memo, useEffect, useRef, useState } from 'react';
import { svgElementFrom } from '../stings/sanitize';
import { STING_BLENDS, STING_LIMITS, STING_PRESETS, STING_TRIGGERS } from '../stings/types';
import type { StingBlend, StingDef, StingPreset } from '../stings/types';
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

function StingRow({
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
  return (
    <li className={selected ? 'selected' : ''} data-sting={sting.id}>
      <div className="scene-head">
        <Thumb svg={countdown ? '' : sting.svg} label={countdown ? '4' : '?'} />
        <strong>{sting.name}</strong>
        <span className="chips">
          {sting.triggers.map((trigger) => (
            <span key={trigger} className="chip small">
              {trigger}
            </span>
          ))}
          <span className="chip small">{sting.preset}</span>
        </span>
        <label>
          <input type="checkbox" checked={sting.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          enabled
        </label>
        <button type="button" title="Play now" onClick={() => engine.fireSting(sting.id, false)}>
          Test
        </button>
        <button type="button" title="Play on the next beat" onClick={() => engine.fireSting(sting.id, true)}>
          Fire
        </button>
        <button
          type="button"
          className={selected ? 'chip active' : 'chip'}
          title="The S key fires the selected sting on the next beat"
          onClick={() => engine.selectSting(sting.id)}
        >
          S
        </button>
        <button type="button" className="chip" aria-expanded={open} onClick={() => setOpen(!open)}>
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
            max={32}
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
          <Row label="Every Nth">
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
              <button type="button" onClick={() => engine.deleteSting(sting.id)}>
                Delete
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Switch a built-in pack (stings whose id starts with `prefix`) on or off together. */
function PackRow({ engine, stings, prefix, name }: { engine: ControlEngine; stings: StingDef[]; prefix: string; name: string }) {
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
}

export function StingsCard({
  engine,
  stings,
  selected,
}: {
  engine: ControlEngine;
  stings: StingDef[];
  selected: string | null;
}) {
  return (
    <section className="card wide">
      <h2>Stings</h2>
      <p className="hint">
        SVG marks that play over the show on section events, locked to the beat. Test plays now, Fire on the
        next beat; S fires the selected one.
      </p>
      <PackRow engine={engine} stings={stings} prefix="ext-" name="Extinct pack" />
      <ul className="scenes stings">
        {stings.map((sting) => (
          <StingRow key={sting.id} engine={engine} sting={sting} selected={sting.id === selected} />
        ))}
      </ul>
      <ImportSting engine={engine} />
    </section>
  );
}
