/** Stings tab for the mobile VJ remote (fire, edit, create text stings, import SVG). */

import { useState } from 'react';
import { STING_FONTS, STING_LOOKS } from '../stings/fonts';
import {
  STING_BLENDS,
  STING_LIMITS,
  STING_PRESETS,
  STING_TRIGGERS,
  STING_WORLDS,
} from '../stings/types';
import type { StingFont, StingLook } from '../stings/fonts';
import type { StingBlend, StingPreset, StingWorld } from '../stings/types';
import type { VjStateSnapshot } from '../remote/protocol';
import type { VjClient } from './client';

export function StingsTab({ client, host }: { client: VjClient; host: VjStateSnapshot }) {
  const [filter, setFilter] = useState<'all' | 'light' | 'dark' | 'custom' | 'enabled'>('all');
  const [newText, setNewText] = useState('');
  const [svgOpen, setSvgOpen] = useState(false);
  const [svgName, setSvgName] = useState('Custom mark');
  const [svgBody, setSvgBody] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const extinctIds = host.stings.filter((s) => s.id.startsWith('ext-')).map((s) => s.id);
  const filtered = host.stings.filter((s) => {
    if (filter === 'light') return s.world === 'light';
    if (filter === 'dark') return s.world === 'dark';
    if (filter === 'custom') return !s.builtin;
    if (filter === 'enabled') return s.enabled;
    return true;
  });

  const addText = async (fireNow: boolean) => {
    const phrase = newText.trim();
    if (!phrase) return;
    const res = await client.sendWithReply({ action: 'addTextSting', text: phrase });
    if (res.ok) {
      setNewText('');
      if (fireNow && res.id) client.send({ action: 'fireSting', id: res.id, quantise: true });
    }
  };

  const addSvg = async () => {
    if (!svgBody.trim()) return;
    const res = await client.sendWithReply({ action: 'importSting', name: svgName.trim() || 'Imported', svg: svgBody });
    if (res.ok) {
      setSvgBody('');
      setSvgOpen(false);
    }
  };

  return (
    <>
      <section className="vj-section">
        <h2>New text sting</h2>
        <div className="vj-inline">
          <input
            className="vj-input"
            maxLength={STING_LIMITS.textChars}
            placeholder="Phrase (use / for line break)"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
          />
          <button type="button" className="vj-btn primary" onClick={() => void addText(true)}>
            Fire
          </button>
          <button type="button" className="vj-btn" onClick={() => void addText(false)}>
            Add
          </button>
        </div>
        <div className="vj-inline">
          <button type="button" className="vj-mini" onClick={() => setSvgOpen((v) => !v)}>
            {svgOpen ? 'Close SVG import' : 'Import SVG'}
          </button>
          {extinctIds.length > 0 ? (
            <>
              <button
                type="button"
                className="vj-mini"
                onClick={() => client.send({ action: 'updateStings', ids: extinctIds, patch: { enabled: true } })}
              >
                Extinct on
              </button>
              <button
                type="button"
                className="vj-mini"
                onClick={() => client.send({ action: 'updateStings', ids: extinctIds, patch: { enabled: false } })}
              >
                Extinct off
              </button>
            </>
          ) : null}
        </div>
        {svgOpen ? (
          <div className="vj-item">
            <input
              className="vj-input"
              placeholder="SVG name"
              value={svgName}
              onChange={(e) => setSvgName(e.target.value)}
            />
            <textarea
              className="vj-textarea"
              placeholder="Paste <svg ...>...</svg>"
              spellCheck={false}
              value={svgBody}
              onChange={(e) => setSvgBody(e.target.value)}
            />
            <button type="button" className="vj-btn primary" onClick={() => void addSvg()}>
              Sanitize and import
            </button>
          </div>
        ) : null}
      </section>

      <div className="vj-chips">
        {(['all', 'enabled', 'light', 'dark', 'custom'] as const).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? 'vj-chip active' : 'vj-chip'}
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="vj-list">
        {filtered.map((s) => {
          const isOpen = editing === s.id;
          const isSelected = host.selectedSting === s.id;
          return (
            <div key={s.id} className={['vj-item', isSelected ? 'selected' : '', s.enabled ? '' : 'off'].filter(Boolean).join(' ')}>
              <div className="vj-item-head">
                <button
                  type="button"
                  className="vj-item-title"
                  onClick={() => client.send({ action: 'fireSting', id: s.id, quantise: true })}
                >
                  {s.name}
                </button>
                <div className="vj-item-actions">
                  <button
                    type="button"
                    className="vj-mini"
                    onClick={() => client.send({ action: 'fireSting', id: s.id, quantise: false })}
                  >
                    Now
                  </button>
                  <button
                    type="button"
                    className={isSelected ? 'vj-mini active' : 'vj-mini'}
                    onClick={() => client.send({ action: 'selectSting', id: s.id })}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={isOpen ? 'vj-mini active' : 'vj-mini'}
                    onClick={() => setEditing(isOpen ? null : s.id)}
                  >
                    Edit
                  </button>
                  <input
                    type="checkbox"
                    checked={s.enabled}
                    aria-label={`Enable ${s.name}`}
                    onChange={(e) => client.send({ action: 'updateSting', id: s.id, patch: { enabled: e.target.checked } })}
                  />
                </div>
              </div>
              <div className="vj-item-meta">
                {s.preset} · {s.durBeats}b · {s.world} · {s.triggers.join(', ') || 'none'}
              </div>

              {isOpen ? (
                <div className="vj-expand">
                  {s.text ? (
                    <input
                      className="vj-input"
                      maxLength={STING_LIMITS.textChars}
                      value={s.text}
                      onChange={(e) => client.send({ action: 'updateSting', id: s.id, patch: { text: e.target.value } })}
                    />
                  ) : null}

                  <div className="vj-chips">
                    {STING_TRIGGERS.map((tr) => {
                      const on = s.triggers.includes(tr);
                      return (
                        <button
                          key={tr}
                          type="button"
                          className={on ? 'vj-chip active' : 'vj-chip'}
                          onClick={() =>
                            client.send({
                              action: 'updateSting',
                              id: s.id,
                              patch: { triggers: on ? s.triggers.filter((t) => t !== tr) : [...s.triggers, tr] },
                            })
                          }
                        >
                          {tr}
                        </button>
                      );
                    })}
                  </div>

                  <div className="vj-grid-2">
                    <label>
                      <span className="vj-item-meta">Preset</span>
                      <select
                        className="vj-select"
                        value={s.preset}
                        onChange={(e) =>
                          client.send({ action: 'updateSting', id: s.id, patch: { preset: e.target.value as StingPreset } })
                        }
                      >
                        {STING_PRESETS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <span className="vj-item-meta">Side</span>
                      <select
                        className="vj-select"
                        value={s.world}
                        onChange={(e) =>
                          client.send({ action: 'updateSting', id: s.id, patch: { world: e.target.value as StingWorld } })
                        }
                      >
                        {STING_WORLDS.map((w) => (
                          <option key={w} value={w}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <span className="vj-item-meta">Blend</span>
                      <select
                        className="vj-select"
                        value={s.blend}
                        onChange={(e) =>
                          client.send({ action: 'updateSting', id: s.id, patch: { blend: e.target.value as StingBlend } })
                        }
                      >
                        {STING_BLENDS.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </label>

                    {s.text || s.preset === 'countdown' ? (
                      <label>
                        <span className="vj-item-meta">Look</span>
                        <select
                          className="vj-select"
                          value={s.look}
                          onChange={(e) =>
                            client.send({ action: 'updateSting', id: s.id, patch: { look: e.target.value as StingLook } })
                          }
                        >
                          {STING_LOOKS.map((l) => (
                            <option key={l} value={l}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}

                    {s.text || s.preset === 'countdown' ? (
                      <label>
                        <span className="vj-item-meta">Font</span>
                        <select
                          className="vj-select"
                          value={s.font}
                          onChange={(e) =>
                            client.send({ action: 'updateSting', id: s.id, patch: { font: e.target.value as StingFont } })
                          }
                        >
                          {STING_FONTS.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>

                  <div className="vj-slider-row">
                    <div className="vj-slider-head">
                      <span>Beats</span>
                      <span>{s.durBeats}</span>
                    </div>
                    <input
                      type="range"
                      min={STING_LIMITS.minBeats}
                      max={STING_LIMITS.maxBeats}
                      step={0.5}
                      value={s.durBeats}
                      onChange={(e) =>
                        client.send({ action: 'updateSting', id: s.id, patch: { durBeats: Number(e.target.value) } })
                      }
                    />
                  </div>

                  <div className="vj-slider-row">
                    <div className="vj-slider-head">
                      <span>Scale</span>
                      <span>{s.scale.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={1.5}
                      step={0.05}
                      value={s.scale}
                      onChange={(e) =>
                        client.send({ action: 'updateSting', id: s.id, patch: { scale: Number(e.target.value) } })
                      }
                    />
                  </div>

                  <div className="vj-slider-row">
                    <div className="vj-slider-head">
                      <span>Probability</span>
                      <span>{Math.round(s.probability * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={s.probability}
                      onChange={(e) =>
                        client.send({ action: 'updateSting', id: s.id, patch: { probability: Number(e.target.value) } })
                      }
                    />
                  </div>

                  <div className="vj-slider-row">
                    <div className="vj-slider-head">
                      <span>Kick pulse</span>
                      <span>{Math.round(s.react * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={s.react}
                      onChange={(e) =>
                        client.send({ action: 'updateSting', id: s.id, patch: { react: Number(e.target.value) } })
                      }
                    />
                  </div>

                  {!s.builtin ? (
                    <button
                      type="button"
                      className="vj-btn danger"
                      onClick={() => {
                        if (window.confirm(`Delete ${s.name}?`)) {
                          client.send({ action: 'deleteSting', id: s.id });
                          setEditing(null);
                        }
                      }}
                    >
                      Delete sting
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}
