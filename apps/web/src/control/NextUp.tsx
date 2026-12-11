import { useEffect, useState } from 'react';
import type { GridMsg } from '@autovj/core';

/**
 * Countdown to the next phrase boundary (where sections usually change) and,
 * once the director predicts one, to the drop. Both are estimates: a boundary
 * can pass without a section change, and a predicted drop can fail to land.
 */

export interface Countdown {
  /** Whole beats left, at least 1 while counting. */
  beats: number;
  /** Four-beat bars left, rounded up. */
  bars: number;
  /** 0..1 through the phrase. */
  progress: number;
}

/** Beats to the next phrase boundary at control-wall time `now`, or null when untracked. */
export function phraseCountdown(grid: GridMsg | null, now: number): Countdown | null {
  if (!grid || !grid.locked || !(grid.period > 0) || !(grid.meter > 0)) return null;
  if (grid.phraseBar === undefined || !grid.phraseLen || !(grid.phraseLen > 0)) return null;
  const total = grid.phraseLen * grid.meter;
  const done = grid.phraseBar * grid.meter + (now - grid.barAnchorWall) / grid.period;
  const wrapped = ((done % total) + total) % total;
  const left = total - wrapped;
  const beats = Math.max(1, Math.ceil(left - 1e-6));
  return { beats, bars: Math.ceil(beats / 4), progress: wrapped / total };
}

/** Whole beats until `dropAt`, or null once it has passed (or is implausibly far). */
export function dropCountdown(dropAt: number | null, period: number, now: number): number | null {
  if (dropAt === null || !(period > 0)) return null;
  const left = (dropAt - now) / period;
  if (left <= 0 || left > 64) return null;
  return Math.ceil(left - 1e-6);
}

export function NextUp({
  grid,
  dropAt,
  dropConf = 0,
  state,
}: {
  grid: GridMsg | null;
  dropAt: number | null;
  /** The director's current confidence in its forecast, 0..1. */
  dropConf?: number;
  state: string | null;
}) {
  const [now, setNow] = useState(() => performance.now() / 1000);
  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now() / 1000), 100);
    return () => window.clearInterval(id);
  }, []);

  const phrase = phraseCountdown(grid, now);
  const drop = state === 'DROP' ? null : dropCountdown(dropAt, grid?.period ?? 0, now);

  if (drop !== null) {
    return (
      <div className="nextup drop" data-testid="nextup" data-kind="drop">
        <span>drop in</span> <strong data-testid="nextup-beats">{drop}</strong>
        <span>{drop === 1 ? 'beat' : 'beats'}</span>
        {dropConf > 0 && (
          <span
            data-testid="nextup-conf"
            title="Forecast confidence"
            aria-label={`Drop forecast confidence ${Math.round(dropConf * 100)} percent`}
          >
            {Math.round(dropConf * 100)}%
          </span>
        )}
      </div>
    );
  }
  if (!phrase) {
    return (
      <div className="nextup" data-testid="nextup" data-kind="none">
        <span>next phrase</span> <strong>--</strong>
      </div>
    );
  }
  return (
    <div className="nextup" data-testid="nextup" data-kind="phrase">
      <span>next phrase in</span>{' '}
      <strong data-testid="nextup-bars">
        {phrase.bars} {phrase.bars === 1 ? 'bar' : 'bars'}
      </strong>
      <span data-testid="nextup-beats">
        {phrase.beats} {phrase.beats === 1 ? 'beat' : 'beats'}
      </span>
      <div className="bar">
        <i style={{ width: `${(phrase.progress * 100).toFixed(1)}%` }} />
      </div>
    </div>
  );
}
