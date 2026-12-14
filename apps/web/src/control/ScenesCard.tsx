/** Scene browser: rendered thumbnails (live on hover), click to cut, per-scene sliders. */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { STYLE_IMPORTED, styleName, styleOrder } from '@autovj/core';
import type { SceneSpec } from '@autovj/visuals';
import type { ControlEngine } from './engine';
import { Slider } from './widgets';

const ALL = '*';

function stylesOf(scene: SceneSpec): string[] {
  return scene.styles?.length ? scene.styles : [STYLE_IMPORTED];
}

const SceneTile = memo(function SceneTile({
  engine,
  scene,
  live,
  failed,
  open,
  onOpen,
}: {
  engine: ControlEngine;
  scene: SceneSpec;
  live: boolean;
  failed: boolean;
  open: boolean;
  onOpen: (id: string) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const previews = engine.previews;
    previews.attach(scene.id, canvas);
    return () => {
      previews.detach(scene.id, canvas);
      previews.endHover(scene.id);
    };
  }, [engine, scene.id]);

  const classes = ['tile', live ? 'live' : '', scene.enabled ? '' : 'off', open ? 'open' : ''].filter(Boolean);
  return (
    <li className={classes.join(' ')} data-scene={scene.id}>
      <button
        type="button"
        className="thumb"
        title={failed ? 'Shader failed; this scene renders black' : `Cut to ${scene.name} now`}
        aria-label={`Cut to ${scene.name}${live ? ' (on air)' : ''}${failed ? ' (shader failed)' : ''}`}
        disabled={failed}
        onClick={() => engine.cutToScene(scene.id)}
        onPointerEnter={() => engine.previews.setHover(scene.id)}
        onPointerLeave={() => engine.previews.endHover(scene.id)}
        onFocus={() => engine.previews.setHover(scene.id)}
        onBlur={() => engine.previews.endHover(scene.id)}
      >
        <canvas ref={ref} />
        {live ? <span className="badge live">on air</span> : null}
        {failed ? (
          <span className="badge warn" title="This scene's shader did not compile; it renders black.">
            shader failed
          </span>
        ) : null}
        <span className="tile-tags" title={scene.tags.join(', ')}>
          {scene.tags.map((tag) => (
            <span key={tag} className={`tag tag-${tag.toLowerCase()}`} title={tag}>
              {tag.slice(0, 3)}
            </span>
          ))}
        </span>
      </button>
      <div className="tile-foot">
        <label className="tile-enable">
          <input
            type="checkbox"
            checked={scene.enabled}
            disabled={failed}
            title={failed ? 'Shader failed; the director skips this scene' : scene.enabled ? 'The director may pick this scene' : 'The director skips this scene'}
            onChange={(e) => engine.setSceneEnabled(scene.id, e.target.checked)}
          />
          <strong>{scene.name}</strong>
        </label>
        {scene.params.length > 0 || scene.id.startsWith('custom-') ? (
          <button
            type="button"
            className={open ? 'chip small active' : 'chip small'}
            aria-expanded={open}
            title="Sliders"
            onClick={() => onOpen(scene.id)}
          >
            {open ? 'close' : 'edit'}
          </button>
        ) : null}
      </div>
    </li>
  );
});

export const ScenesCard = memo(function ScenesCard({
  engine,
  scenes,
  liveScene,
  failedScenes,
  restored,
  previews,
  children,
}: {
  engine: ControlEngine;
  scenes: SceneSpec[];
  liveScene: string | null;
  failedScenes: string[];
  /** Archived built-ins the operator brought back. */
  restored: string[];
  previews: boolean;
  children?: ReactNode;
}) {
  const [filter, setFilter] = useState(ALL);
  const [editing, setEditing] = useState<string | null>(null);
  const onToggleEdit = useCallback(
    (id: string) => setEditing((current) => (current === id ? null : id)),
    [],
  );
  const active = useMemo(() => scenes.filter((s) => !s.archived), [scenes]);
  const archived = useMemo(() => scenes.filter((s) => s.archived), [scenes]);
  const styles = useMemo(() => styleOrder(active.flatMap(stylesOf)), [active]);
  const shown = filter === ALL ? active : active.filter((s) => stylesOf(s).includes(filter));
  const editScene = active.find((s) => s.id === editing) ?? null;
  const enabled = active.filter((s) => s.enabled).length;

  const editor = editScene ? (
    <li className="scene-edit" key="edit">
      <div className="card-head">
        <h2>{editScene.name}</h2>
        <span className="buttons">
          {editScene.params.length > 0 ? (
            <button type="button" className="chip small" onClick={() => engine.resetSceneParams(editScene.id)}>
              reset sliders
            </button>
          ) : null}
          {restored.includes(editScene.id) ? (
            <button
              type="button"
              className="chip small"
              title="Hide this scene again; the director stops picking it"
              onClick={() => {
                setEditing(null);
                engine.setSceneRestored(editScene.id, false);
              }}
            >
              archive
            </button>
          ) : null}
          {editScene.id.startsWith('custom-') ? (
            <button
              type="button"
              className="chip small warn"
              onClick={() => {
                setEditing(null);
                engine.removeCustomScene(editScene.id);
              }}
            >
              delete
            </button>
          ) : null}
          <button type="button" className="chip small" onClick={() => setEditing(null)}>
            close
          </button>
        </span>
      </div>
      {editScene.params.length === 0 ? <p className="hint">This scene has no sliders.</p> : null}
      <div className="scene-sliders">
        {editScene.params.map((param, index) => (
          <Slider
            key={`${editScene.id}-${param.label}`}
            label={param.label}
            min={param.min}
            max={param.max}
            step={param.step}
            value={param.default}
            onChange={(v) => engine.setSceneParam(editScene.id, index, v)}
          />
        ))}
      </div>
    </li>
  ) : null;

  return (
    <section className="card scenes-card" data-testid="scenes">
      <div className="card-head">
        <h2>Scenes</h2>
        <span className="hint">
          {enabled}/{active.length} enabled · {previews ? 'hover to preview live · click to cut' : 'click to cut'}
        </span>
      </div>
      <div className="chips filter">
        <span className="hint">Filter</span>
        {[ALL, ...styles].map((id) => (
          <button
            key={id}
            type="button"
            className={filter === id ? 'chip active' : 'chip'}
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {id === ALL ? 'All' : styleName(id)}
          </button>
        ))}
      </div>
      <ul className="tiles">
        {shown.flatMap((scene) => [
          <SceneTile
            key={scene.id}
            engine={engine}
            scene={scene}
            live={scene.id === liveScene}
            failed={failedScenes.includes(scene.id)}
            open={editing === scene.id}
            onOpen={onToggleEdit}
          />,
          ...(editor && scene.id === editScene?.id ? [editor] : []),
        ])}
      </ul>
      {archived.length > 0 ? (
        <details className="archived" data-testid="archived-scenes">
          <summary>Archived ({archived.length})</summary>
          <p className="hint">Retired scenes. The director never picks them; restore one to bring it back.</p>
          <ul className="archived-list">
            {archived.map((scene) => (
              <li key={scene.id} data-scene={scene.id}>
                <span>{scene.name}</span>
                <span className="hint">{stylesOf(scene).map(styleName).join(', ')}</span>
                <button type="button" className="chip small" onClick={() => engine.setSceneRestored(scene.id, true)}>
                  restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {children}
    </section>
  );
});
