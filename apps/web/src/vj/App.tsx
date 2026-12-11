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
            <div className="vj-alert err">Invalid PIN. Check the bridge terminal.</div>
          ) : null}
          <button type="submit" className="vj-btn primary">
            Connect
          </button>
        </form>
      </div>
    );
  }

  const host = state.host;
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
      <header className="vj-topbar">
        <div className="vj-top-row">
          <span className="vj-bpm">{bpmText} BPM</span>
          <span className="vj-state">{stateText}</span>
          {tel?.world ? <span className="vj-world">{tel.world}</span> : null}
          <span className="vj-scene-name">{sceneName}</span>
        </div>
        <div className="vj-sub-row">
          <span>{phraseText}</span>
          <span>{outputText}</span>
          {tel?.backlog ? <span style={{ color: 'var(--warn)' }}>backlog {tel.backlog}</span> : null}
          {host && host.source !== 'none' ? <span>{host.source}</span> : <span style={{ color: 'var(--warn)' }}>no audio</span>}
        </div>
      </header>

      {state.status === 'offline' || state.status === 'connecting' ? (
        <div className="vj-alert">
          {state.status === 'connecting' ? 'Connecting to bridge...' : 'Connection lost. Reconnecting...'}
        </div>
      ) : null}

      {hostDown ? (
        <div className="vj-alert err">Host laptop is not connected. Open /stage on the laptop.</div>
      ) : null}

      {host?.error ? <div className="vj-alert err">{host.error}</div> : null}

      {host && host.perfWarnings.length > 0 ? (
        <div className="vj-alert">{host.perfWarnings[0].text}</div>
      ) : null}

      <main className="vj-body">
        {tab === 'crowd' ? (
          <CrowdTab client={client} crowd={state.crowd} />
        ) : !host ? (
          <div className="vj-item">
            <span className="vj-item-meta">Waiting for host state...</span>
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
