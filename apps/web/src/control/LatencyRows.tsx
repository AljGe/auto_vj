/** Latency rows for the Sync card: each stage from the input to the picture, and the totals. */

import { useEffect } from 'react';
import { summarizeLatency } from './latency';
import type { AppState } from './store';
import { Row } from './widgets';

const fmt = (v: number | null | undefined): string => (typeof v === 'number' ? `${v.toFixed(1)} ms` : '--');

export function LatencyRows({ state }: { state: AppState }) {
  const { output, settings, inputLatency, source } = state;
  const live = output.connected;
  const summary = summarizeLatency({
    inputMs: inputLatency?.ms ?? null,
    envAgeMs: live ? (output.envAgeMs ?? null) : null,
    frameMs: live ? (output.frameMs ?? null) : null,
    doneMs: live ? (output.doneMs ?? null) : null,
    visualOffsetMs: settings.visualOffsetMs,
    fpsCap: settings.fpsCap,
  });

  useEffect(() => {
    const body = document.body.dataset;
    body.latencyReaction = summary.reactionMs === null ? '' : summary.reactionMs.toFixed(1);
    body.latencyEnvAge = live && typeof output.envAgeMs === 'number' ? output.envAgeMs.toFixed(1) : '';
  }, [summary.reactionMs, live, output.envAgeMs]);

  const captured = source === 'mic' || source === 'system';
  const input = !captured
    ? 'none (no capture)'
    : inputLatency === null
      ? 'not reported by the browser'
      : `${fmt(inputLatency.ms)}${inputLatency.measured ? '' : ' (nominal)'}`;
  const approx = captured && !inputLatency?.measured ? '≈ ' : '';
  return (
    <>
      <Row label="Input (interface + browser)">
        <span data-testid="latency-input">{input}</span>
      </Row>
      <Row label="Analysis to output">
        <span data-testid="latency-env">{live ? fmt(output.envAgeMs) : 'output closed'}</span>
      </Row>
      <Row label="Frame drawn (CPU + GPU)">
        <span>{live ? fmt(output.doneMs) : '--'}</span>
      </Row>
      <Row label="Display refresh">
        <span>{live ? fmt(output.frameMs) : '--'}</span>
      </Row>
      <Row label="Sound to reaction">
        <span data-testid="latency-reaction">
          {summary.reactionMs === null ? '--' : `${approx}${summary.reactionMs.toFixed(0)} ms`}
          {summary.reactionHeld ? ' (held by the visual offset)' : ''}
        </span>
      </Row>
      <Row label="Sound to beat">
        <span>{`${approx}${summary.beatMs.toFixed(0)} ms`}</span>
      </Row>
      <p className="hint">
        Counted from the sound at the input. Reactions (kick, snare, level) follow the audio; beat-locked changes run on
        the predicted beat grid and land at the visual offset. Not counted: the projector or screen's own processing
        and the sound's way from the PA to the audience; the guided soundcheck sets the visual offset for those.
      </p>
    </>
  );
}
