/** Scenes, shader import, and transitions tab for the mobile VJ remote. */

import { useState } from 'react';
import { DIRECTOR_STATES, STYLE_IMPORTED, TRANSITIONS, styleName, styleOrder } from '@autovj/core';
import type { DirectorState, TransitionDef } from '@autovj/core';
import type { VjStateSnapshot, VjTelemetry } from '../remote/protocol';
import type { VjClient } from './client';

const FX_LENGTHS = [1, 2, 4, 8];

const FX_FAMILIES: { name: string; list: TransitionDef[] }[] = [
  { name: 'Modern', list: TRANSITIONS.filter((t) => t.family === 'modern') },
  { name: 'Classic', list: TRANSITIONS.filter((t) => t.family === 'classic') },
  { name: 'Inner Landscape', list: TRANSITIONS.filter((t) => t.family === 'inner') },
  { name: 'Extinct Futures', list: TRANSITIONS.filter((t) => t.family === 'extinct') },
  { name: 'Bloom', list: TRANSITIONS.filter((t) => t.family === 'bloom') },
  { name: 'Donk', list: TRANSITIONS.filter((t) => t.family === 'donk') },
];

export function ScenesTab({
  client,
  host,
  telemetry,
}: {
  client: VjClient;
  host: VjStateSnapshot;
  telemetry: VjTelemetry | null;
}) {
  const [subTab, setSubTab] = useState<'scenes' | 'transitions'>('scenes');
  const [styleFilter, setStyleFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [shaderName, setShaderName] = useState('Custom scene');
  const [shaderTags, setShaderTags] = useState<DirectorState[]>(['GROOVE']);
  const [shaderSrc, setShaderSrc] = useState(
    'void mainImage(out vec4 outColor, in vec2 fragCoord) {\n  vec2 uv = fragCoord / iResolution.xy;\n  outColor = vec4(uv, 0.5 + 0.5 * uBeat, 1.0);\n}\n',
  );

  const liveScene = telemetry?.liveScene ?? host.liveScene;
  const liveFx = telemetry?.liveFx ?? host.liveFx;
  const failed = new Set(host.failedScenes);
  const off = host.settings.transitionsOff ?? [];

  const filteredScenes = host.scenes.filter((scene) => {
    if (styleFilter === STYLE_IMPORTED) {
      if (!scene.custom) return false;
    } else if (styleFilter !== 'all') {
      if (!(scene.styles ?? []).includes(styleFilter)) return false;
    }
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      if (!scene.name.toLowerCase().includes(q) && !scene.id.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const submitShader = async () => {
    const res = await client.sendWithReply({
      action: 'importShader',
      name: shaderName,
      tags: shaderTags,
      source: shaderSrc,
    });
    if (res.ok) setImportOpen(false);
  };

  return (
    <>
      <div className="vj-chips">
        <button
          type="button"
          className={subTab === 'scenes' ? 'vj-chip active' : 'vj-chip'}
          onClick={() => setSubTab('scenes')}
        >
          Scenes ({host.scenes.filter((s) => s.enabled).length}/{host.scenes.length})
        </button>
        <button
          type="button"
          className={subTab === 'transitions' ? 'vj-chip active' : 'vj-chip'}
          onClick={() => setSubTab('transitions')}
        >
          Transitions
        </button>
      </div>

      {subTab === 'scenes' ? (
        <>
          <div className="vj-inline">
            <input
              className="vj-input"
              placeholder="Filter scenes..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="button" className="vj-btn" onClick={() => setImportOpen((v) => !v)}>
              {importOpen ? 'Close' : 'Import'}
            </button>
          </div>

          {importOpen ? (
            <div className="vj-item">
              <input
                className="vj-input"
                value={shaderName}
                onChange={(e) => setShaderName(e.target.value)}
                placeholder="Scene name"
              />
              <div className="vj-chips">
                {DIRECTOR_STATES.map((st) => {
                  const active = shaderTags.includes(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      className={active ? 'vj-chip active' : 'vj-chip'}
                      onClick={() =>
                        setShaderTags(active ? shaderTags.filter((t) => t !== st) : [...shaderTags, st])
                      }
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
              <textarea
                className="vj-textarea"
                spellCheck={false}
                value={shaderSrc}
                onChange={(e) => setShaderSrc(e.target.value)}
              />
              <button type="button" className="vj-btn primary" onClick={() => void submitShader()}>
                Add shader scene
              </button>
            </div>
          ) : null}

          <div className="vj-chips">
            <button
              type="button"
              className={styleFilter === 'all' ? 'vj-chip active' : 'vj-chip'}
              onClick={() => setStyleFilter('all')}
            >
              All
            </button>
            {styleOrder(host.scenes.flatMap((sc) => sc.styles ?? [])).map((id) => (
              <button
                key={id}
                type="button"
                className={styleFilter === id ? 'vj-chip active' : 'vj-chip'}
                onClick={() => setStyleFilter(id)}
              >
                {styleName(id)}
              </button>
            ))}
            {host.scenes.some((s) => s.custom) ? (
              <button
                type="button"
                className={styleFilter === STYLE_IMPORTED ? 'vj-chip active' : 'vj-chip'}
                onClick={() => setStyleFilter(STYLE_IMPORTED)}
              >
                Imported
              </button>
            ) : null}
          </div>

          <div className="vj-list">
            {filteredScenes.map((scene) => {
              const isLive = liveScene === scene.id;
              const isOpen = expanded === scene.id;
              return (
                <div
                  key={scene.id}
                  className={['vj-item', isLive ? 'live' : '', scene.enabled ? '' : 'off'].filter(Boolean).join(' ')}
                >
                  <div className="vj-item-head">
                    <button
                      type="button"
                      className="vj-item-title"
                      onClick={() => client.send({ action: 'cutToScene', id: scene.id })}
                    >
                      {scene.name}
                      {failed.has(scene.id) ? ' (failed)' : ''}
                    </button>
                    <div className="vj-item-actions">
                      {scene.params.length > 0 ? (
                        <button
                          type="button"
                          className={isOpen ? 'vj-mini active' : 'vj-mini'}
                          onClick={() => setExpanded(isOpen ? null : scene.id)}
                        >
                          Params
                        </button>
                      ) : null}
                      {scene.custom ? (
                        <button
                          type="button"
                          className="vj-mini danger"
                          onClick={() => {
                            if (window.confirm(`Delete ${scene.name}?`))
                              client.send({ action: 'removeCustomScene', id: scene.id });
                          }}
                        >
                          Del
                        </button>
                      ) : null}
                      <input
                        type="checkbox"
                        checked={scene.enabled}
                        aria-label={`Enable ${scene.name}`}
                        onChange={(e) => client.send({ action: 'setSceneEnabled', id: scene.id, enabled: e.target.checked })}
                      />
                    </div>
                  </div>
                  <div className="vj-item-meta">
                    {(scene.styles ?? []).map(styleName).join(', ') || 'Imported'} · {scene.tags.join(' ')}
                  </div>
                  {isOpen ? (
                    <div className="vj-expand">
                      {scene.params.map((p, idx) => (
                        <div key={`${scene.id}-${idx}`} className="vj-slider-row">
                          <div className="vj-slider-head">
                            <span>{p.label}</span>
                            <span>{p.default.toFixed(2)}</span>
                          </div>
                          <input
                            type="range"
                            min={p.min}
                            max={p.max}
                            step={p.step}
                            value={p.default}
                            onChange={(e) =>
                              client.send({
                                action: 'setSceneParam',
                                id: scene.id,
                                index: idx,
                                value: Number(e.target.value),
                              })
                            }
                          />
                        </div>
                      ))}
                      <button
                        type="button"
                        className="vj-mini"
                        onClick={() => client.send({ action: 'resetSceneParams', id: scene.id })}
                      >
                        Reset defaults
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <section className="vj-section">
            <div className="vj-row">
              <span>Fire length</span>
              <div className="vj-chips">
                {FX_LENGTHS.map((beats) => (
                  <button
                    key={beats}
                    type="button"
                    className={host.settings.manualFxBeats === beats ? 'vj-chip active' : 'vj-chip'}
                    onClick={() => client.send({ action: 'applySettings', patch: { manualFxBeats: beats } })}
                  >
                    {beats === 1 ? '1 beat' : beats < 4 ? `${beats} beats` : `${beats / 4} bar${beats > 4 ? 's' : ''}`}
                  </button>
                ))}
              </div>
            </div>
            <label className="vj-toggle">
              <span>Beat transitions on phrase cuts</span>
              <input
                type="checkbox"
                checked={host.settings.phraseFx !== false}
                onChange={(e) => client.send({ action: 'applySettings', patch: { phraseFx: e.target.checked } })}
              />
            </label>
          </section>

          {FX_FAMILIES.map(({ name, list }) => (
            <section key={name} className="vj-section">
              <div className="vj-section-head">
                <h2>{name}</h2>
                <div className="vj-item-actions">
                  <button
                    type="button"
                    className="vj-mini"
                    onClick={() => client.send({ action: 'setTransitionsEnabled', ids: list.map((t) => t.id), on: true })}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className="vj-mini"
                    onClick={() => client.send({ action: 'setTransitionsEnabled', ids: list.map((t) => t.id), on: false })}
                  >
                    None
                  </button>
                </div>
              </div>
              <div className="vj-list">
                {list.map((t) => {
                  const enabled = !off.includes(t.id);
                  return (
                    <div
                      key={t.id}
                      className={['vj-item', liveFx === t.id ? 'live' : '', enabled ? '' : 'off']
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className="vj-item-head">
                        <button
                          type="button"
                          className="vj-item-title"
                          onClick={() => client.send({ action: 'fireTransition', fx: t.id })}
                        >
                          {t.name}
                        </button>
                        <input
                          type="checkbox"
                          checked={enabled}
                          aria-label={`Allow ${t.name}`}
                          onChange={(e) =>
                            client.send({ action: 'setTransitionEnabled', id: t.id, on: e.target.checked })
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}
    </>
  );
}
