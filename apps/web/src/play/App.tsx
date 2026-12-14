/** Guest party web app (`/play`): world-aware stings, neon doodles, shoutouts, and soft voting. */

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CrowdClient } from './client';
import { DoodlePad } from './DoodlePad';
import { SafeSvg } from './SafeSvg';

type PlayTab = 'stings' | 'doodles' | 'text' | 'vote';

function accentFromPalette(palette: [number, number, number][] | undefined): string {
  const stop = palette?.[2] ?? palette?.[1] ?? palette?.[0];
  if (!stop) return '#7be0c0';
  const peak = Math.max(stop[0], stop[1], stop[2], 0.15);
  // Lift brightness gently so accents stay readable on dark surfaces without flashing.
  const ch = (v: number) => Math.round(90 + 165 * Math.min(1, Math.max(0, v / peak)));
  return `rgb(${ch(stop[0])}, ${ch(stop[1])}, ${ch(stop[2])})`;
}

export function PlayApp({ client }: { client: CrowdClient }) {
  const snap = useSyncExternalStore(client.subscribe, client.get);
  const [tab, setTab] = useState<PlayTab>('stings');
  const [textInput, setTextInput] = useState('');
  const [now, setNow] = useState(() => Date.now());

  // Tick once a second so cooldown buttons count down smoothly.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const data = snap.data;
  const elapsed = Math.max(0, now - snap.receivedAt);
  const remainSec = (ms: number | undefined): number => Math.max(0, Math.ceil(((ms ?? 0) - elapsed) / 1000));
  const triggerCd = remainSec(data?.cooldowns.triggerMs);
  const textCd = remainSec(data?.cooldowns.textMs);
  const doodleCd = remainSec(data?.cooldowns.doodleMs);

  const paused = !data || !data.settings.enabled || data.settings.muted;
  const blocked = Boolean(data?.banned) || paused || !snap.connected;
  const accent = accentFromPalette(data?.show.palette);
  const world = data?.show.world ?? '';

  const submitShoutout = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = textInput.trim();
    if (!cleaned || blocked || textCd > 0) return;
    client.submitText(cleaned);
    setTextInput('');
  };

  return (
    <div
      className="play-shell"
      data-world={world || undefined}
      data-accent=""
      style={{ '--accent': accent } as React.CSSProperties}
    >
      <header className="play-top">
        <span className="play-bpm">{data?.show.bpm ? `${Math.round(data.show.bpm)} BPM` : 'auto-vj'}</span>
        {data?.show.state ? (
          <span className="play-pill" data-state={data.show.state.toLowerCase()}>
            {data.show.state}
          </span>
        ) : null}
        {world ? <span className="play-pill">{world}</span> : null}
        <span className="play-room">{data ? `${data.crowdCount} in room` : 'connecting...'}</span>
      </header>

      {!snap.connected ? (
        <div className="play-banner" role="status">
          Reconnecting to party server...
        </div>
      ) : null}
      {data?.banned ? (
        <div className="play-banner" role="alert">
          Your device was muted by the VJ.
        </div>
      ) : null}
      {data && (!data.settings.enabled || data.settings.muted) ? (
        <div className="play-banner" role="alert">
          Crowd interaction is paused by the VJ.
        </div>
      ) : null}

      <main className="play-body">
        {!data ? (
          <p className="play-meta">Waiting for the show to start. Keep this page open.</p>
        ) : tab === 'stings' ? (
          <section className="play-section">
            <h2>{world ? `${world} side stings` : 'Sting soundboard'}</h2>
            {!data.settings.allowSoundboard ? (
              <p className="play-meta">Sting triggers are turned off right now.</p>
            ) : data.stings.length === 0 ? (
              <p className="play-meta">No stings available for this section yet.</p>
            ) : (
              <div className="play-list">
                {data.stings.map((s) => (
                  <div key={s.id} className="play-card">
                    <span className="play-card-name">{s.name}</span>
                    <div className="play-inline">
                      <button
                        type="button"
                        className={s.voted ? 'play-mini active' : 'play-mini'}
                        disabled={blocked}
                        onClick={() => client.voteSting(s.id)}
                      >
                        Boost {s.votes > 0 ? `(${s.votes})` : ''}
                      </button>
                      <button
                        type="button"
                        className="play-mini"
                        disabled={blocked || triggerCd > 0}
                        onClick={() => client.triggerSting(s.id)}
                      >
                        {triggerCd > 0 ? `${triggerCd}s` : 'Fire'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : tab === 'doodles' ? (
          <>
            <section className="play-section">
              <h2>Draw a neon doodle</h2>
              {!data.settings.allowDoodles ? (
                <p className="play-meta">Doodles are turned off right now.</p>
              ) : (
                <DoodlePad
                  disabled={blocked}
                  cooldownSec={doodleCd}
                  moderation={data.settings.moderation}
                  onSubmit={(strokes) => client.submitDoodle(strokes)}
                />
              )}
            </section>

            <section className="play-section">
              <h2>Crowd doodles ({data.doodles.length})</h2>
              {data.doodles.length === 0 ? (
                <p className="play-meta">No doodles yet. Draw one above and upvote favorites to play them more often.</p>
              ) : (
                <div className="play-doodle-grid">
                  {data.doodles.map((d) => (
                    <div key={d.id} className="play-doodle-card">
                      <SafeSvg svg={d.svg} className="play-doodle-preview" />
                      <button
                        type="button"
                        className={d.voted ? 'play-mini active' : 'play-mini'}
                        disabled={blocked}
                        onClick={() => client.voteDoodle(d.id)}
                      >
                        {d.voted ? 'Upvoted' : 'Upvote'} ({d.votes})
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : tab === 'text' ? (
          <>
            <section className="play-section">
              <h2>Text shoutout</h2>
              {!data.settings.allowText ? (
                <p className="play-meta">Text shoutouts are turned off right now.</p>
              ) : (
                <form className="play-section" onSubmit={submitShoutout}>
                  <input
                    className="play-input"
                    maxLength={40}
                    placeholder="Short message for the screen..."
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    disabled={blocked}
                  />
                  <div className="play-toolbar">
                    <span className="play-meta">
                      {textInput.length}/40 · {data.settings.moderation === 'queue' ? 'VJ moderated' : 'Live'}
                    </span>
                    <button
                      type="submit"
                      className="play-btn primary"
                      disabled={blocked || textCd > 0 || textInput.trim().length < 2}
                    >
                      {textCd > 0 ? `Wait ${textCd}s` : 'Send'}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {data.shoutouts.length > 0 ? (
              <section className="play-section">
                <h2>Recent on screen</h2>
                <div className="play-list">
                  {data.shoutouts.map((s) => (
                    <div key={s.id} className="play-card">
                      <span className="play-card-name">{s.text}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : (
          <>
            <section className="play-section">
              <h2>Next style nudge</h2>
              {!data.settings.allowVoting ? (
                <p className="play-meta">Voting is turned off right now.</p>
              ) : (
                <>
                  <p className="play-meta">Votes gently nudge upcoming phrase cuts while the VJ stays in control.</p>
                  <div className="play-chips">
                    {data.styleVotes.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className={st.voted ? 'play-chip active' : 'play-chip'}
                        disabled={blocked}
                        onClick={() => client.votePhrase('style', st.id)}
                      >
                        <span>{st.name}</span>
                        {st.votes > 0 ? <span className="play-count">{st.votes}</span> : null}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>

            {data.settings.allowVoting && data.transitionVotes.length > 0 ? (
              <section className="play-section">
                <h2>Next transition</h2>
                <div className="play-chips">
                  {data.transitionVotes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={t.voted ? 'play-chip active' : 'play-chip'}
                      disabled={blocked}
                      onClick={() => client.votePhrase('transition', t.id)}
                    >
                      <span>{t.name}</span>
                      {t.votes > 0 ? <span className="play-count">{t.votes}</span> : null}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </main>

      {snap.notice ? (
        <div className={snap.notice.ok ? 'play-notice' : 'play-notice err'} role={snap.notice.ok ? 'status' : 'alert'}>
          {snap.notice.text}
        </div>
      ) : null}

      <nav className="play-tabs" aria-label="Party sections">
        {(
          [
            ['stings', 'Stings'],
            ['doodles', 'Doodles'],
            ['text', 'Shout'],
            ['vote', 'Vote'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? 'play-tab active' : 'play-tab'}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
