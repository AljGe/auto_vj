/** Tap sync step of the Sync wizard: tap along to sound, projector and WLED, then apply the measured offsets. */

import { useEffect, useState } from 'react';
import type { ControlEngine } from './engine';
import type { AppState } from './store';
import { TAP_SETTLE, TAP_TARGET } from './tapSync';
import type { PhaseSummary, TapPhase } from './tapSync';
import { Row } from './widgets';

const PHASE_LABEL: Record<TapPhase, string> = {
  audio: 'Sound',
  projector: 'Projector',
  wled: 'WLED',
};

function instruction(phase: TapPhase, source: 'click' | 'live'): string {
  if (phase === 'audio') return 'Close your eyes and tap T with the beat you hear.';
  if (phase === 'projector') {
    return source === 'click'
      ? 'The click is muted. Watch the projector and tap T with the border flash.'
      : 'Watch the projector and tap T with the flash. It falls between the beats on purpose: follow the light, not the music.';
  }
  return 'The click is muted. Watch the LED bar and tap T with the pulse.';
}

function describe(s: PhaseSummary | undefined): string {
  if (!s || s.kept === 0) return '--';
  return `${s.meanMs >= 0 ? '+' : ''}${s.meanMs.toFixed(0)} ms · spread ${s.sdMs.toFixed(0)} ms · ${s.quality}`;
}

function signed(ms: number): string {
  const r = Math.round(ms);
  return `${r > 0 ? '+' : ''}${r}`;
}

/** Where each recent tap landed against the beat; the centre line is the beat. */
function TapStrip({ recent, periodMs }: { recent: number[]; periodMs: number }) {
  const half = periodMs > 0 ? periodMs / 2 : 250;
  const x = (ms: number) => 50 + (Math.max(-half, Math.min(half, ms)) / half) * 50;
  return (
    <svg className="tap-strip" viewBox="0 0 100 12" preserveAspectRatio="none" role="img" aria-label="Tap timing">
      <line x1="50" x2="50" y1="0" y2="12" className="tap-strip-beat" />
      {recent.map((ms, i) => (
        <line
          key={i}
          x1={x(ms)}
          x2={x(ms)}
          y1="2"
          y2="10"
          className="tap-strip-dot"
          style={{ opacity: 0.25 + (0.75 * (i + 1)) / recent.length }}
        />
      ))}
    </svg>
  );
}

export function TapSyncPane({
  engine,
  state,
  wledConnected,
  onFineTune,
}: {
  engine: ControlEngine;
  state: AppState;
  wledConnected: boolean;
  onFineTune: () => void;
}) {
  const { tapSync, settings, source } = state;
  const [pick, setPick] = useState<'click' | 'live'>('click');
  const liveReady = source !== 'none' && source !== 'demo' && state.grid !== null && state.grid.locked;

  useEffect(() => {
    const body = document.body;
    body.dataset.tapPhase = tapSync?.phase ?? '';
    body.dataset.tapKept = tapSync && tapSync.phase !== 'result' ? String(tapSync.summaries[tapSync.phase]?.kept ?? 0) : '';
    return () => {
      body.dataset.tapPhase = '';
      body.dataset.tapKept = '';
    };
  }, [tapSync]);

  if (!tapSync) {
    return (
      <>
        <p className="hint">
          Tap T in time with the sound, then with the projector flash{wledConnected ? ', then with the LED bar' : ''}.
          Your own timing is the same in every step, so comparing the steps measures each output&apos;s delay.
        </p>
        <div className="buttons" role="group" aria-label="Beat to tap to">
          <button
            type="button"
            className={pick === 'click' ? 'chip active' : 'chip'}
            aria-pressed={pick === 'click'}
            onClick={() => setPick('click')}
          >
            Click (120 BPM)
          </button>
          <button
            type="button"
            className={pick === 'live' ? 'chip active' : 'chip'}
            aria-pressed={pick === 'live'}
            disabled={!liveReady}
            title={liveReady ? undefined : 'Needs a playing source with a locked beat'}
            onClick={() => setPick('live')}
          >
            Live music
          </button>
        </div>
        {pick === 'click' && source !== 'none' && (
          <p className="hint">The click stops the current source. Live music keeps it but is less precise.</p>
        )}
        <div className="buttons">
          <button
            type="button"
            className="primary"
            data-testid="tapsync-start"
            onClick={() => void engine.startTapSync(pick === 'live' && liveReady ? 'live' : 'click', wledConnected)}
          >
            Start tap sync
          </button>
          <button type="button" onClick={onFineTune}>
            Skip to fine-tune
          </button>
        </div>
      </>
    );
  }

  const phases: TapPhase[] = tapSync.withWled ? ['audio', 'projector', 'wled'] : ['audio', 'projector'];

  if (tapSync.phase === 'result' && tapSync.result) {
    const r = tapSync.result;
    return (
      <div data-testid="tapsync-result">
        {phases.map((p) => (
          <Row key={p} label={PHASE_LABEL[p]}>
            <span>{describe(tapSync.summaries[p])}</span>
          </Row>
        ))}
        <div className="sync-readout">
          <span>Visual offset</span>
          <strong data-testid="tapsync-visual">{r.visualOffsetMs} ms</strong>
        </div>
        <p className="hint">
          Now {settings.visualOffsetMs} ms. The projector landed {signed(r.projectorLagMs)} ms after the sound.
        </p>
        {r.wledOffsetMs !== null && r.wledLagMs !== null && (
          <>
            <div className="sync-readout">
              <span>WLED offset</span>
              <strong data-testid="tapsync-wled">{r.wledOffsetMs} ms</strong>
            </div>
            <p className="hint">
              Now {settings.wledOffsetMs} ms. The LED bar landed {signed(r.wledLagMs)} ms after the sound.
            </p>
          </>
        )}
        {r.warnings.map((w) => (
          <p key={w} className="hint sync-warn">
            {w}
          </p>
        ))}
        <div className="buttons">
          <button
            type="button"
            className="primary"
            data-testid="tapsync-apply"
            disabled={tapSync.applied}
            onClick={() => engine.applyTapSync()}
          >
            {tapSync.applied ? 'Applied' : 'Apply'}
          </button>
          {phases.map((p) => (
            <button key={p} type="button" onClick={() => engine.setTapPhase(p)}>
              Redo {PHASE_LABEL[p].toLowerCase()}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              engine.cancelTapSync();
              onFineTune();
            }}
          >
            Fine-tune
          </button>
          <button type="button" onClick={() => engine.cancelTapSync()}>
            Close
          </button>
        </div>
        {tapSync.applied && (
          <p className="hint">
            {tapSync.source === 'click' ? 'The click and flashes are running again: ' : ''}
            check that they land together, then save a preset below.
          </p>
        )}
      </div>
    );
  }

  const phase = tapSync.phase as TapPhase;
  const summary = tapSync.summaries[phase];
  const settling = tapSync.taps < TAP_SETTLE;
  const kept = summary?.kept ?? 0;

  return (
    <div data-testid="tapsync-session">
      <p className="hint" data-testid="tapsync-step">
        Step {phases.indexOf(phase) + 1} of {phases.length}: {PHASE_LABEL[phase]}
      </p>
      <p>{instruction(phase, tapSync.source)}</p>
      <button
        type="button"
        className="tap-pad"
        data-testid="tapsync-pad"
        onPointerDown={(e) => {
          e.preventDefault();
          engine.tap(e.timeStamp);
        }}
      >
        Tap
      </button>
      <TapStrip recent={tapSync.recent} periodMs={tapSync.periodMs} />
      <Row label="Taps">
        <span data-testid="tapsync-count">
          {settling ? `warming up ${tapSync.taps}/${TAP_SETTLE}` : `${kept}/${TAP_TARGET}`}
        </span>
      </Row>
      <Row label="Timing">
        <span>{describe(summary)}</span>
      </Row>
      <div className="buttons">
        {summary && summary.ready && summary.quality === 'poor' && (
          <button type="button" onClick={() => engine.nextTapPhase()}>
            Use anyway
          </button>
        )}
        <button type="button" onClick={() => engine.setTapPhase(phase)} disabled={tapSync.taps === 0}>
          Restart step
        </button>
        <button type="button" onClick={() => engine.cancelTapSync()}>
          Cancel
        </button>
      </div>
    </div>
  );
}
