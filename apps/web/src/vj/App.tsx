/** Mobile VJ remote application shell: PIN auth gate, live status bar, and 4 touch tabs. */

import { useState, useSyncExternalStore } from 'react';
import type { VjClient } from './client';
import { LiveTab } from './LiveTab';
import { ScenesTab } from './ScenesTab';
import { StingsTab } from './StingsTab';
import { CrowdTab } from './CrowdTab';
import { SetupTab } from './SetupTab';

type Tab = 'live' | 'scenes' | 'stings' | 'crowd' | 'setup';

export function VjApp({ client }: { client: VjClient }) {
  const state = useSyncExternalStore(client.subscribe, client.get);
  const [tab, setTab] = useState<Tab>('live');
  const [pinInput, setPinInput] = useState('');

  if (state.status === 'locked' || state.status === 'auth-error') {
    return (
      <div className="vj-auth">
        <form
          className="vj-auth-card"
          onSubmit={(e) => {
            e.preventDefault();
            client.connect(pinInput);
          }}
        >
          <h1>AUTO-VJ REMOTE</h1>
          <p className="vj-auth-hint">Enter the PIN shown on the host laptop.</p>
          <input
            className="vj-pin-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="PIN"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            autoFocus
          />
          {state.status === 'auth-error' ? (
            <div className="vj-alert err" role="alert">
              {state.authError === 'rate-limited'
                ? 'Too many attempts. Wait a minute, then try again.'
                : 'Invalid PIN. Check the PIN on the host laptop.'}
            </div>
          ) : null}
          <button type="submit" className="vj-btn primary">
            Connect
          </button>
        </form>
      </div>
    );
  }

  const host = state.host;
  const blackout = host?.blackout ?? false;
  const tel = state.telemetry;
  const bpmText = tel?.bpm ? `${tel.bpm.toFixed(1)}` : '--';
  const stateText = tel?.state ?? '--';
  const sceneId = tel?.liveScene ?? host?.liveScene ?? null;
  const sceneName = host?.scenes.find((s) => s.id === sceneId)?.name ?? sceneId ?? '--';

  const phraseText =
    tel && tel.dropIn !== null && tel.dropConf >= 0.5
      ? `drop in ${Math.max(0, Math.ceil(tel.dropIn))}b`
      : tel && tel.phraseBar !== null && tel.phraseLen
        ? `bar ${Math.floor(tel.phraseBar) + 1}/${tel.phraseLen}`
        : '--';

  const outputText = tel
    ? tel.outputConnected
      ? `${tel.outputFps} fps${tel.outputScale ? ` · ${tel.outputScale.toFixed(2)}x` : ''}`
      : 'output off'
    : host
      ? host.output.connected
        ? `${host.output.fps} fps`
        : 'output off'
      : '--';

  const hostDown = state.status === 'connected' && state.session !== null && !state.session.hostConnected;

  return (
    <div className="vj-shell">
      <header className={state.status === 'connected' ? 'vj-topbar' : 'vj-topbar stale'}>
        <div className="vj-top-row">
          <span className="vj-bpm">{bpmText} BPM</span>
          <span className="vj-state">{stateText}</span>
          {tel?.world ? <span className="vj-world">{tel.world}</span> : null}
          <span className="vj-scene-name">{sceneName}</span>
          <span className={`vj-conn ${state.status}`}>
            {state.status === 'connected' ? 'live' : state.status === 'connecting' ? 'connecting' : 'offline'}
          </span>
        </div>
        <div className="vj-sub-row">
          <span>{phraseText}</span>
          <span>{outputText}</span>
          {tel?.backlog ? <span style={{ color: 'var(--warn)' }}>backlog {tel.backlog}</span> : null}
          {host && host.source !== 'none' ? <span>{host.source}</span> : <span style={{ color: 'var(--warn)' }}>no audio</span>}
        </div>
      </header>

      {state.status === 'offline' || state.status === 'connecting' ? (
        <div className="vj-alert" role="status">
          {state.status === 'connecting' ? 'Connecting to bridge...' : 'Connection lost. Reconnecting...'}
        </div>
      ) : null}

      {hostDown ? (
        <div className="vj-alert err" role="alert">
          Host laptop is not connected. Open the stage window on the host.
        </div>
      ) : null}

      {host?.error ? (
        <div className="vj-alert err" role="alert">
          {host.error}
        </div>
      ) : null}

      {host && host.perfWarnings.length > 0 ? (
        <div className="vj-alert">{host.perfWarnings[0].text}</div>
      ) : null}

      <main className="vj-body">
        {tab === 'crowd' ? (
          <CrowdTab client={client} crowd={state.crowd} />
        ) : !host || state.status !== 'connected' ? (
          <div className="vj-item vj-offline">
            <span className="vj-item-meta">{host ? 'Connection lost.' : 'Waiting for host state...'}</span>
            <button type="button" className="vj-btn" onClick={() => client.logout()}>
              Change PIN
            </button>
          </div>
        ) : tab === 'live' ? (
          <LiveTab client={client} host={host} telemetry={tel} />
        ) : tab === 'scenes' ? (
          <ScenesTab client={client} host={host} telemetry={tel} />
        ) : tab === 'stings' ? (
          <StingsTab client={client} host={host} />
        ) : (
          <SetupTab client={client} host={host} session={state.session} />
        )}
      </main>

      {state.notice ? (
        <div className={state.notice.ok ? 'vj-notice' : 'vj-notice err'}>{state.notice.text}</div>
      ) : null}

      {host ? (
        <div className="vj-transport" aria-label="Transport">
          <button
            type="button"
            className="vj-transport-btn"
            onClick={() => client.send({ action: 'command', cmd: 'nextScene' })}
          >
            Next Scene
          </button>
          <button
            type="button"
            className={blackout ? 'vj-transport-btn danger active' : 'vj-transport-btn danger'}
            aria-pressed={blackout}
            onClick={() => client.send({ action: 'command', cmd: blackout ? 'blackoutOff' : 'blackoutOn' })}
          >
            {blackout ? 'Blackout On' : 'Blackout'}
          </button>
          <button
            type="button"
            className={host.manualStrobe ? 'vj-transport-btn warn active' : 'vj-transport-btn warn'}
            aria-pressed={host.manualStrobe}
            onClick={() => client.send({ action: 'strobe', on: !host.manualStrobe, subdivision: 1 })}
          >
            {host.manualStrobe ? 'Strobe On' : 'Strobe'}
          </button>
        </div>
      ) : null}

      <nav className="vj-tabs" aria-label="VJ remote sections">
        {(
          [
            ['live', 'Live'],
            ['scenes', 'Scenes'],
            ['stings', 'Stings'],
            ['crowd', state.crowd && state.crowd.pending.length > 0 ? `Crowd (${state.crowd.pending.length})` : 'Crowd'],
            ['setup', 'Setup'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? 'vj-tab active' : 'vj-tab'}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
