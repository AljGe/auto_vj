/** Live performance deck tab for the mobile VJ remote. */

import { REX_SHOWPIECE_ACTS, REX_SHOWPIECE_ID, STYLE_ALL, STYLE_AUTO, STYLE_DUALITY, STYLE_IMPORTED, styleName, styleOrder } from '@autovj/core';
import type { VjStateSnapshot, VjTelemetry } from '../remote/protocol';
import type { VjClient } from './client';

const CUT_RATES: readonly (0.5 | 1 | 2)[] = [0.5, 1, 2];

export function LiveTab({
  client,
  host,
  telemetry,
}: {
  client: VjClient;
  host: VjStateSnapshot;
  telemetry: VjTelemetry | null;
}) {
  const s = host.settings;
  const activeSceneId = telemetry?.liveScene ?? host.liveScene;
  const activeScene = host.scenes.find((sc) => sc.id === activeSceneId) ?? null;
  const blackout = telemetry?.blackout ?? host.blackout;
  const styleSet = s.styleSet ?? STYLE_DUALITY;
  const activeStyles = styleOrder(
    host.scenes.filter((sc) => sc.enabled).flatMap((sc) => (sc.styles?.length ? sc.styles : [STYLE_IMPORTED])),
  );
  const styleChoices = [STYLE_DUALITY, STYLE_AUTO, STYLE_ALL, ...activeStyles];
  const selectedSting = host.stings.find((st) => st.id === host.selectedSting);
  const env = telemetry?.env;
  const showpiece = telemetry?.showpiece ?? host.showpiece ?? null;
  const rexRunning = showpiece?.id === REX_SHOWPIECE_ID;
  const rexAct = rexRunning ? showpiece.act : -1;
  const rexAuto = rexRunning ? showpiece.autoAdvance : true;

  const setParam = (index: number, value: number) => {
    if (!activeScene) return;
    client.send({ action: 'setSceneParam', id: activeScene.id, index, value });
  };

  return (
    <>
      <div className="vj-meters" aria-label="Audio envelopes and tension">
        {(
          [
            ['Kick', env?.kick ?? 0, false],
            ['Snare', env?.snare ?? 0, false],
            ['Mid', env?.mid ?? 0, false],
            ['Air', env?.air ?? 0, false],
            ['Tens', telemetry?.tension ?? 0, true],
          ] as const
        ).map(([label, val, warn]) => (
          <div key={label} className="vj-meter">
            <span>{label}</span>
            <div className="vj-meter-track">
              <div
                className={warn ? 'vj-meter-fill warn' : 'vj-meter-fill'}
                style={{ width: `${Math.min(100, Math.max(0, Math.round(val * 100)))}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="vj-pads">
        <button
          type="button"
          className="vj-pad"
          onClick={() => client.send({ action: 'command', cmd: 'nextScene' })}
        >
          Next scene
          <small>{activeScene?.name ?? '--'}</small>
        </button>

        <button
          type="button"
          className="vj-pad"
          onClick={() => client.send({ action: 'command', cmd: 'nextStyle' })}
        >
          Next style
          <small>{telemetry?.style ? styleName(telemetry.style) : styleName(styleSet)}</small>
        </button>

        <button
          type="button"
          className={s.autoDirector ? 'vj-pad' : 'vj-pad warn'}
          aria-pressed={!s.autoDirector}
          onClick={() => client.send({ action: 'applySettings', patch: { autoDirector: !s.autoDirector } })}
        >
          Hold scene
          <small>{s.autoDirector ? 'Auto director on' : 'Auto director paused'}</small>
        </button>

        <button
          type="button"
          className={blackout ? 'vj-pad danger' : 'vj-pad'}
          aria-pressed={blackout}
          onClick={() => client.send({ action: 'command', cmd: blackout ? 'blackoutOff' : 'blackoutOn' })}
        >
          Blackout
          <small>{blackout ? 'On · tap to resume' : 'Toggle dark'}</small>
        </button>

        <button
          type="button"
          className="vj-pad"
          onClick={() => client.send({ action: 'flash', amp: 1 })}
        >
          Flash
          <small>Instant pulse</small>
        </button>

        <button
          type="button"
          className={host.manualStrobe ? 'vj-pad warn' : 'vj-pad'}
          aria-pressed={host.manualStrobe}
          onClick={() => client.send({ action: 'strobe', on: !host.manualStrobe, subdivision: 1 })}
        >
          Strobe
          <small>{s.flashSafety ? 'Capped 3 Hz' : 'Capped 8 Hz'}</small>
        </button>

        <button
          type="button"
          className="vj-pad"
          disabled={!selectedSting}
          onClick={() => client.send({ action: 'fireSting', id: host.selectedSting, quantise: true })}
        >
          Fire sting
          <small>{selectedSting ? selectedSting.name : 'None selected'}</small>
        </button>

        <button
          type="button"
          className={host.qrOverlay.on ? 'vj-pad active' : 'vj-pad'}
          aria-pressed={host.qrOverlay.on}
          onClick={() => client.send({ action: 'setQrOverlay', on: !host.qrOverlay.on })}
        >
          Projector QR
          <small>{host.qrOverlay.on ? 'On screen · tap to hide' : 'Show join code'}</small>
        </button>
      </div>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Rex Extinction</h2>
          {rexRunning ? (
            <button
              type="button"
              className="vj-mini"
              onClick={() => client.send({ action: 'showpieceStop', smooth: false })}
            >
              Exit
            </button>
          ) : null}
        </div>
        <div className="vj-chips">
          <button
            type="button"
            className={rexRunning ? 'vj-chip active' : 'vj-chip'}
            onClick={() =>
              rexRunning
                ? client.send({ action: 'showpieceStep', target: 'next', id: REX_SHOWPIECE_ID })
                : client.send({ action: 'showpieceStart', id: REX_SHOWPIECE_ID, autoAdvance: true, initialAct: 0 })
            }
          >
            {rexRunning ? (rexAct + 1 >= REX_SHOWPIECE_ACTS.length ? 'Finish set' : 'Next act') : 'Launch Rex set'}
          </button>
          {rexRunning ? (
            <button
              type="button"
              className={rexAuto ? 'vj-chip active' : 'vj-chip'}
              aria-pressed={rexAuto}
              onClick={() => client.send({ action: 'showpieceAuto', on: !rexAuto })}
            >
              Auto-advance
            </button>
          ) : null}
          {REX_SHOWPIECE_ACTS.map((act, idx) => (
            <button
              key={act.sceneId}
              type="button"
              aria-pressed={rexAct === idx}
              className={rexAct === idx ? 'vj-chip active' : 'vj-chip'}
              onClick={() =>
                rexRunning
                  ? client.send({ action: 'showpieceStep', target: idx, id: REX_SHOWPIECE_ID })
                  : client.send({ action: 'showpieceStart', id: REX_SHOWPIECE_ID, autoAdvance: true, initialAct: idx })
              }
            >
              {idx + 1} {act.label}
            </button>
          ))}
        </div>
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Style mode</h2>
          {telemetry?.world ? <span className="vj-item-meta">{telemetry.world} side</span> : null}
        </div>
        <div className="vj-chips">
          {styleChoices.map((id) => (
            <button
              key={id}
              type="button"
              className={styleSet === id ? 'vj-chip active' : 'vj-chip'}
              onClick={() => client.send({ action: 'applySettings', patch: { styleSet: id } })}
            >
              {styleName(id)}
            </button>
          ))}
        </div>
      </section>

      <section className="vj-section">
        <h2>Show drive</h2>
        <div className="vj-slider-row">
          <div className="vj-slider-head">
            <span>Intensity</span>
            <span>{Math.round(s.intensity * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={s.intensity}
            onChange={(e) => client.send({ action: 'applySettings', patch: { intensity: Number(e.target.value) } })}
          />
        </div>
        <div className="vj-row">
          <span>Cut rate</span>
          <div className="vj-chips">
            {CUT_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                className={s.cutRate === rate ? 'vj-chip active' : 'vj-chip'}
                onClick={() => client.send({ action: 'applySettings', patch: { cutRate: rate } })}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      </section>

      {activeScene && activeScene.params.length > 0 ? (
        <section className="vj-section">
          <div className="vj-section-head">
            <h2>{activeScene.name} params</h2>
            <button
              type="button"
              className="vj-mini"
              onClick={() => client.send({ action: 'resetSceneParams', id: activeScene.id })}
            >
              Reset
            </button>
          </div>
          {activeScene.params.map((p, idx) => (
            <div key={`${activeScene.id}-${idx}`} className="vj-slider-row">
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
                onChange={(e) => setParam(idx, Number(e.target.value))}
              />
            </div>
          ))}
        </section>
      ) : null}
    </>
  );
}
