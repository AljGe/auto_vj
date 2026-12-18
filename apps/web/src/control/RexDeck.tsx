/** Manual cue deck for the four-act Rex Extinction showpiece set. */

import { REX_SHOWPIECE_ACTS, REX_SHOWPIECE_ID } from '@autovj/core';
import type { ShowpieceState } from '@autovj/core';
import type { ControlEngine } from './engine';
import { Group } from './widgets';

export function RexDeck({ engine, showpiece }: { engine: ControlEngine; showpiece: ShowpieceState | null }) {
  const running = showpiece?.id === REX_SHOWPIECE_ID;
  const activeAct = running ? showpiece.act : -1;
  const autoAdvance = running ? showpiece.autoAdvance : true;

  return (
    <Group label="Rex Extinction">
      <div className="rex-deck" data-testid="rex-deck">
        <div className="buttons">
          <button
            type="button"
            className={running ? 'chip active' : 'chip'}
            data-testid="rex-launch"
            aria-keyshortcuts="R"
            title={running ? 'R: advance to the next act (or return after Comet)' : 'R: start Act I (Virtual Meadow)'}
            onClick={() =>
              running
                ? engine.stepShowpiece('next', false, REX_SHOWPIECE_ID)
                : engine.startShowpiece(REX_SHOWPIECE_ID, true, 0)
            }
          >
            {running ? (activeAct + 1 >= REX_SHOWPIECE_ACTS.length ? 'Finish Rex set' : 'Next act') : 'Launch Rex set'}
            {' '}
            <kbd aria-hidden="true">R</kbd>
          </button>
          {running ? (
            <button
              type="button"
              className="chip"
              data-testid="rex-exit"
              aria-keyshortcuts="Shift+R"
              title="Shift+R: return to the previous style mode"
              onClick={() => engine.stopShowpiece(false)}
            >
              Exit
            </button>
          ) : null}
          {running ? (
            <button
              type="button"
              className={autoAdvance ? 'chip active' : 'chip'}
              aria-pressed={autoAdvance}
              data-testid="rex-auto"
              title="Advance acts automatically on detected drops and phrases"
              onClick={() => engine.setShowpieceAutoAdvance(!autoAdvance)}
            >
              Auto-advance
            </button>
          ) : null}
        </div>
        <div className="buttons">
          {REX_SHOWPIECE_ACTS.map((act, idx) => (
            <button
              key={act.sceneId}
              type="button"
              data-testid={`rex-act-${idx}`}
              aria-pressed={activeAct === idx}
              className={activeAct === idx ? 'chip active' : 'chip'}
              onClick={() =>
                running
                  ? engine.stepShowpiece(idx, false, REX_SHOWPIECE_ID)
                  : engine.startShowpiece(REX_SHOWPIECE_ID, true, idx)
              }
            >
              {idx + 1} {act.label}
            </button>
          ))}
        </div>
      </div>
    </Group>
  );
}
