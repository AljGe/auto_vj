/** Crowd moderation, influence, voting override, and session control tab for the VJ phone. */

import { GAME_MODE_LABELS, GAME_MODES } from '../gamepad/types';
import type { CrowdVjState, VjStateSnapshot } from '../remote/protocol';
import { SafeSvg } from '../play/SafeSvg';
import type { VjClient } from './client';

export function CrowdTab({
  client,
  crowd,
  host,
}: {
  client: VjClient;
  crowd: CrowdVjState | null;
  host: VjStateSnapshot | null;
}) {
  const cs = host?.settings.controller;
  const ctl = host?.controller;
  const controllerSection =
    cs && ctl ? (
      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Guest controller</h2>
          <span className="vj-item-meta">
            {ctl.pads.length > 0 ? `${ctl.pads[0].label} (${ctl.pads.length})` : 'No pad'}
          </span>
        </div>
        <div className="vj-pads">
          <button
            type="button"
            className={cs.enabled ? 'vj-pad active' : 'vj-pad danger'}
            aria-pressed={cs.enabled}
            onClick={() => client.send({ action: 'setControllerSettings', patch: { enabled: !cs.enabled } })}
          >
            {cs.enabled ? 'Controller live' : 'Controller locked'}
            <small>{cs.enabled ? GAME_MODE_LABELS[ctl.mode] : 'Tap to unlock'}</small>
          </button>
          <button
            type="button"
            className={cs.allowGames ? 'vj-pad active' : 'vj-pad'}
            aria-pressed={cs.allowGames}
            onClick={() => client.send({ action: 'setControllerSettings', patch: { allowGames: !cs.allowGames } })}
          >
            Mini-games
            <small>{cs.allowGames ? 'Allowed on screen' : 'Locked'}</small>
          </button>
        </div>
        <div className="vj-chips">
          {GAME_MODES.map((id) => (
            <button
              key={id}
              type="button"
              disabled={id !== 'vj' && !cs.allowGames}
              className={ctl.mode === id ? 'vj-chip active' : 'vj-chip off'}
              onClick={() => client.send({ action: 'setControllerMode', mode: id })}
            >
              {GAME_MODE_LABELS[id]}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={ctl.helpOpen}
            className={ctl.helpOpen ? 'vj-chip active' : 'vj-chip off'}
            onClick={() => client.send({ action: 'setControllerHelp', on: !ctl.helpOpen })}
          >
            Button map
          </button>
        </div>
      </section>
    ) : null;

  if (!crowd) {
    return (
      <>
        {controllerSection}
        <div className="vj-item">
          <span className="vj-item-meta">Waiting for crowd state from bridge...</span>
        </div>
      </>
    );
  }

  const s = crowd.settings;
  const activeStyleVotes = crowd.styleVotes.filter((v) => v.votes > 0);
  const activeTransVotes = crowd.transitionVotes.filter((v) => v.votes > 0);

  return (
    <>
      {controllerSection}
      <div className="vj-pads">
        <button
          type="button"
          className={s.muted ? 'vj-pad danger' : 'vj-pad active'}
          onClick={() => client.sendCrowd({ action: 'updateSettings', patch: { muted: !s.muted } })}
        >
          {s.muted ? 'Crowd muted' : 'Crowd live'}
          <small>{s.muted ? 'Tap to unmute' : `${crowd.crowdCount} connected`}</small>
        </button>

        <button
          type="button"
          className={s.moderation === 'queue' ? 'vj-pad' : 'vj-pad warn'}
          onClick={() =>
            client.sendCrowd({
              action: 'updateSettings',
              patch: { moderation: s.moderation === 'queue' ? 'auto' : 'queue' },
            })
          }
        >
          {s.moderation === 'queue' ? 'Queue mode' : 'Auto-allow'}
          <small>{s.moderation === 'queue' ? 'Approve before screen' : 'Posts go live at once'}</small>
        </button>
      </div>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Crowd influence</h2>
          <span className="vj-item-meta">{Math.round(s.influence * 100)}%</span>
        </div>
        <div className="vj-slider-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={s.influence}
            onChange={(e) =>
              client.sendCrowd({ action: 'updateSettings', patch: { influence: Number(e.target.value) } })
            }
          />
        </div>
        <div className="vj-chips">
          {(
            [
              ['allowSoundboard', 'Stings'],
              ['allowDoodles', 'Doodles'],
              ['allowText', 'Shoutouts'],
              ['allowVoting', 'Phrase vote'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={s[key] ? 'vj-chip active' : 'vj-chip off'}
              onClick={() => client.sendCrowd({ action: 'updateSettings', patch: { [key]: !s[key] } })}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Pending approval ({crowd.pending.length})</h2>
        </div>
        {crowd.pending.length === 0 ? (
          <span className="vj-item-meta">No pending guest submissions.</span>
        ) : (
          <div className="vj-list">
            {crowd.pending.map((item) => (
              <div key={item.id} className="vj-item pending">
                <div className="vj-item-head">
                  {item.kind === 'doodle' && item.svg ? (
                    <SafeSvg svg={item.svg} className="vj-doodle-thumb" />
                  ) : null}
                  <div className="vj-item-body">
                    <div className="vj-item-title static">
                      {item.kind === 'text' ? item.text : `Neon doodle (${item.preset})`}
                    </div>
                    <div className="vj-item-meta">{item.guestId}</div>
                  </div>
                </div>
                <div className="vj-inline">
                  <button
                    type="button"
                    className="vj-btn primary"
                    onClick={() => client.sendCrowd({ action: 'approve', id: item.id })}
                  >
                    Approve &amp; fire
                  </button>
                  <button
                    type="button"
                    className="vj-btn"
                    onClick={() => client.sendCrowd({ action: 'delete', id: item.id })}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="vj-btn danger"
                    onClick={() => {
                      if (window.confirm('Ban this guest?')) client.sendCrowd({ action: 'ban', guestId: item.guestId });
                    }}
                  >
                    Ban
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Active doodles ({crowd.doodles.length})</h2>
        </div>
        {crowd.doodles.length === 0 ? (
          <span className="vj-item-meta">No approved doodles in rotation.</span>
        ) : (
          <div className="vj-list">
            {crowd.doodles.map((d) => (
              <div key={d.id} className="vj-item">
                <div className="vj-item-head">
                  {d.svg ? <SafeSvg svg={d.svg} className="vj-doodle-thumb" /> : null}
                  <div className="vj-item-body">
                    <div className="vj-item-meta">
                      {d.votes.length} vote{d.votes.length === 1 ? '' : 's'} · {d.guestId}
                    </div>
                  </div>
                  <div className="vj-item-actions">
                    <button
                      type="button"
                      className="vj-mini active"
                      onClick={() => client.sendCrowd({ action: 'fire', id: d.id })}
                    >
                      Fire
                    </button>
                    <button
                      type="button"
                      className="vj-mini danger"
                      onClick={() => client.sendCrowd({ action: 'delete', id: d.id })}
                    >
                      Del
                    </button>
                    <button
                      type="button"
                      className="vj-mini danger"
                      onClick={() => {
                        if (window.confirm('Ban this guest?')) client.sendCrowd({ action: 'ban', guestId: d.guestId });
                      }}
                    >
                      Ban
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {crowd.shoutouts.length > 0 ? (
        <section className="vj-section">
          <h2>Recent shoutouts ({crowd.shoutouts.length})</h2>
          <div className="vj-list">
            {crowd.shoutouts.map((item) => (
              <div key={item.id} className="vj-item">
                <div className="vj-item-head">
                  <span className="vj-item-title static">
                    {item.text}
                  </span>
                  <div className="vj-item-actions">
                    <button
                      type="button"
                      className="vj-mini"
                      onClick={() => client.sendCrowd({ action: 'fire', id: item.id })}
                    >
                      Fire
                    </button>
                    <button
                      type="button"
                      className="vj-mini danger"
                      onClick={() => client.sendCrowd({ action: 'delete', id: item.id })}
                    >
                      Del
                    </button>
                    <button
                      type="button"
                      className="vj-mini danger"
                      onClick={() => {
                        if (window.confirm('Ban this guest?')) client.sendCrowd({ action: 'ban', guestId: item.guestId });
                      }}
                    >
                      Ban
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Live votes</h2>
          <button
            type="button"
            className="vj-mini"
            onClick={() => client.sendCrowd({ action: 'clearVotes', kind: 'all' })}
          >
            Clear votes
          </button>
        </div>
        {crowd.topStingVotes.length === 0 && activeStyleVotes.length === 0 && activeTransVotes.length === 0 ? (
          <span className="vj-item-meta">No active votes.</span>
        ) : (
          <div className="vj-list">
            {activeStyleVotes.length > 0 ? (
              <div className="vj-item">
                <span className="vj-item-meta">
                  Styles: {activeStyleVotes.map((v) => `${v.name} (${v.votes})`).join(' · ')}
                </span>
              </div>
            ) : null}
            {activeTransVotes.length > 0 ? (
              <div className="vj-item">
                <span className="vj-item-meta">
                  Transitions: {activeTransVotes.map((v) => `${v.name} (${v.votes})`).join(' · ')}
                </span>
              </div>
            ) : null}
            {crowd.topStingVotes.length > 0 ? (
              <div className="vj-item">
                <span className="vj-item-meta">
                  Sting boosts: {crowd.topStingVotes.slice(0, 6).map((v) => `${v.name} (${v.votes})`).join(' · ')}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </section>

      <section className="vj-section">
        <div className="vj-section-head">
          <h2>Party session</h2>
          <span className="vj-item-meta">{crowd.bannedCount} banned</span>
        </div>
        <button
          type="button"
          className="vj-btn danger"
          onClick={() => {
            if (window.confirm('Reset the party session? Doodles, shoutouts, votes and bans are cleared.'))
              client.sendCrowd({ action: 'resetSession' });
          }}
        >
          Reset party session (doodles, shoutouts, votes, bans)
        </button>
      </section>
    </>
  );
}
