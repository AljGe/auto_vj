/** WebSocket client for the mobile VJ remote (`/ws/vj?token=<pin>`). */

import type {
  BridgeToVjMessage,
  CrowdVjState,
  VjCommandPayload,
  VjCrowdCommandPayload,
  VjResultMessage,
  VjSessionInfo,
  VjStateSnapshot,
  VjTelemetry,
} from '../remote/protocol';

const PIN_STORAGE_KEY = 'autovj.vj.pin.v1';
const RECONNECT_MS = 1800;

export type VjConnectionStatus = 'locked' | 'connecting' | 'connected' | 'auth-error' | 'offline';

export interface VjClientState {
  status: VjConnectionStatus;
  authError: 'invalid' | 'rate-limited' | null;
  pin: string;
  session: VjSessionInfo | null;
  host: VjStateSnapshot | null;
  telemetry: VjTelemetry | null;
  crowd: CrowdVjState | null;
  notice: { ok: boolean; text: string } | null;
}

export class VjClient {
  private state: VjClientState;
  private readonly listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private noticeTimer: number | null = null;
  private reqCounter = 0;
  private readonly pending = new Map<string, (res: VjResultMessage) => void>();
  private disposed = false;

  constructor() {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token')?.trim() ?? '';
    let saved = '';
    try {
      saved = window.localStorage.getItem(PIN_STORAGE_KEY) ?? '';
    } catch {
      /* storage unavailable */
    }
    const pin = urlToken || saved;
    if (urlToken) {
      this.savePin(urlToken);
      // Remove token from the address bar once stored so screenshots/shares don't leak it.
      try {
        const clean = new URL(window.location.href);
        clean.searchParams.delete('token');
        window.history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
      } catch {
        /* ignore */
      }
    }
    this.state = {
      status: pin ? 'connecting' : 'locked',
      authError: null,
      pin,
      session: null,
      host: null,
      telemetry: null,
      crowd: null,
      notice: null,
    };
  }

  get = (): VjClientState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(patch: Partial<VjClientState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private savePin(pin: string): void {
    try {
      if (pin) window.localStorage.setItem(PIN_STORAGE_KEY, pin);
      else window.localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  start(): void {
    if (this.state.pin) this.connect(this.state.pin);
  }

  connect(pin: string): void {
    const trimmed = pin.trim();
    if (!trimmed) {
      this.logout();
      return;
    }
    this.savePin(trimmed);
    this.closeSocket();
    this.disposed = false;
    this.emit({ pin: trimmed, status: 'connecting', authError: null, notice: null });
    this.openSocket(trimmed);
  }

  logout(): void {
    this.closeSocket();
    this.savePin('');
    this.emit({
      status: 'locked',
      authError: null,
      pin: '',
      session: null,
      host: null,
      telemetry: null,
      crowd: null,
      notice: null,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.closeSocket();
  }

  flashNotice(ok: boolean, text: string): void {
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.emit({ notice: { ok, text } });
    this.noticeTimer = window.setTimeout(() => {
      this.noticeTimer = null;
      this.emit({ notice: null });
    }, 3500);
  }

  send(cmd: VjCommandPayload): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.flashNotice(false, 'Not connected to bridge');
      return;
    }
    this.ws.send(JSON.stringify({ t: 'vjCmd', ...cmd }));
  }

  sendCrowd(cmd: VjCrowdCommandPayload): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.flashNotice(false, 'Not connected to bridge');
      return;
    }
    this.ws.send(JSON.stringify({ t: 'vjCrowdCmd', ...cmd }));
  }

  sendWithReply(cmd: VjCommandPayload): Promise<VjResultMessage> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ t: 'vjResult', ok: false, message: 'Not connected to bridge' });
    }
    const reqId = `r${++this.reqCounter}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        if (this.pending.delete(reqId)) {
          resolve({ t: 'vjResult', reqId, ok: false, message: 'Timed out waiting for host' });
        }
      }, 6000);
      this.pending.set(reqId, (res) => {
        window.clearTimeout(timer);
        resolve(res);
      });
      this.ws!.send(JSON.stringify({ t: 'vjCmd', reqId, ...cmd }));
    });
  }

  private closeSocket(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private openSocket(pin: string): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/vj?token=${encodeURIComponent(pin)}`;
    let openedOnce = false;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        openedOnce = true;
        this.emit({ status: 'connected' });
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        this.onMessage(event.data);
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        if (this.disposed) return;
        // If the handshake failed immediately, verify whether the PIN was rejected via /api/session.
        if (!openedOnce) {
          void this.checkAuthFailure(pin);
        } else {
          this.emit({ status: 'offline' });
          this.scheduleReconnect(pin);
        }
      };
      ws.onerror = () => {
        // onclose handles state transition and reconnect.
      };
    } catch {
      this.emit({ status: 'offline' });
      this.scheduleReconnect(pin);
    }
  }

  private async checkAuthFailure(pin: string): Promise<void> {
    try {
      const res = await fetch(`/api/vj/auth?token=${encodeURIComponent(pin)}`);
      if (res.status === 401) {
        this.emit({ status: 'auth-error', authError: 'invalid' });
        return;
      }
      if (res.status === 429) {
        this.emit({ status: 'auth-error', authError: 'rate-limited' });
        return;
      }
    } catch {
      // Network unreachable; retry connection.
    }
    if (!this.disposed && this.state.pin === pin) {
      this.emit({ status: 'offline' });
      this.scheduleReconnect(pin);
    }
  }

  private scheduleReconnect(pin: string): void {
    if (this.disposed || this.state.pin !== pin) return;
    if (this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.state.pin === pin) {
        this.emit({ status: 'connecting' });
        this.openSocket(pin);
      }
    }, RECONNECT_MS);
  }

  private onMessage(raw: string): void {
    let msg: BridgeToVjMessage;
    try {
      msg = JSON.parse(raw) as BridgeToVjMessage;
    } catch {
      return;
    }
    switch (msg.t) {
      case 'session': {
        const { t: _t, ...session } = msg;
        this.emit({ session });
        break;
      }
      case 'vjState':
        this.emit({ host: msg.state });
        break;
      case 'vjTelemetry':
        this.emit({ telemetry: msg.telemetry });
        break;
      case 'vjCrowd':
        this.emit({ crowd: msg.crowd });
        break;
      case 'vjResult': {
        const handler = msg.reqId ? this.pending.get(msg.reqId) : undefined;
        if (msg.reqId) this.pending.delete(msg.reqId);
        if (handler) handler(msg);
        if (msg.message) this.flashNotice(msg.ok, msg.message);
        break;
      }
      case 'vjError':
        this.flashNotice(false, msg.message);
        break;
      default:
        break;
    }
  }
}
