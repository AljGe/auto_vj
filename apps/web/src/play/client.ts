/** WebSocket client for the guest party page (`/ws/crowd?guest=<uuid>`). */

const GUEST_STORAGE_KEY = 'autovj.guest.id.v1';
const RECONNECT_MS = 2000;

export interface DoodleStroke {
  color: number;
  width: number;
  points: number[];
}

export interface GuestCrowdState {
  settings: {
    enabled: boolean;
    muted: boolean;
    influence: number;
    moderation: 'queue' | 'auto';
    allowSoundboard: boolean;
    allowText: boolean;
    allowDoodles: boolean;
    allowVoting: boolean;
  };
  banned: boolean;
  crowdCount: number;
  show: {
    bpm: number | null;
    state: string | null;
    world: 'light' | 'dark' | '';
    style: string;
    palette: [number, number, number][];
  };
  stings: Array<{ id: string; name: string; world: string; votes: number; voted: boolean }>;
  doodles: Array<{ id: string; svg: string; votes: number; voted: boolean; createdAt: number }>;
  shoutouts: Array<{ id: string; text: string; createdAt: number }>;
  styleVotes: Array<{ id: string; name: string; votes: number; voted: boolean }>;
  transitionVotes: Array<{ id: string; name: string; votes: number; voted: boolean }>;
  cooldowns: { triggerMs: number; textMs: number; doodleMs: number };
}

export interface CrowdClientSnapshot {
  connected: boolean;
  guestId: string;
  data: GuestCrowdState | null;
  receivedAt: number;
  notice: { ok: boolean; text: string } | null;
}

function loadOrCreateGuestId(): string {
  try {
    const existing = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (existing && /^[\w-]{6,64}$/.test(existing)) return existing;
  } catch {
    /* ignore */
  }
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const id = `g-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  try {
    window.localStorage.setItem(GUEST_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

export class CrowdClient {
  private snap: CrowdClientSnapshot;
  private readonly listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private noticeTimer: number | null = null;
  private disposed = false;

  constructor() {
    this.snap = {
      connected: false,
      guestId: loadOrCreateGuestId(),
      data: null,
      receivedAt: 0,
      notice: null,
    };
  }

  get = (): CrowdClientSnapshot => this.snap;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(patch: Partial<CrowdClientSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  start(): void {
    this.disposed = false;
    this.openSocket();
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }

  private flashNotice(ok: boolean, text: string): void {
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.emit({ notice: { ok, text } });
    this.noticeTimer = window.setTimeout(() => {
      this.noticeTimer = null;
      this.emit({ notice: null });
    }, 3000);
  }

  private send(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.flashNotice(false, 'Reconnecting...');
      return;
    }
    this.ws.send(JSON.stringify({ ...payload, guestId: this.snap.guestId }));
  }

  voteSting(stingId: string): void {
    this.send({ t: 'voteSting', stingId });
  }

  triggerSting(stingId: string): void {
    this.send({ t: 'triggerSting', stingId });
  }

  submitText(text: string): void {
    this.send({ t: 'submitText', text });
  }

  submitDoodle(strokes: DoodleStroke[]): void {
    this.send({ t: 'submitDoodle', strokes });
  }

  voteDoodle(doodleId: string): void {
    this.send({ t: 'voteDoodle', doodleId });
  }

  votePhrase(kind: 'style' | 'transition', id: string): void {
    this.send({ t: 'votePhrase', kind, id });
  }

  private openSocket(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/crowd?guest=${encodeURIComponent(this.snap.guestId)}`;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        this.emit({ connected: true });
        this.send({ t: 'hello' });
      };
      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.t === 'crowdState' && msg.state && typeof msg.state === 'object') {
          this.emit({ data: msg.state as GuestCrowdState, receivedAt: Date.now() });
        } else if (msg.t === 'crowdAck') {
          const ok = msg.ok === true;
          if (typeof msg.message === 'string' && msg.message) this.flashNotice(ok, msg.message);
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        this.emit({ connected: false });
        if (!this.disposed && this.reconnectTimer === null) {
          this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.disposed) this.openSocket();
          }, RECONNECT_MS);
        }
      };
      ws.onerror = () => {
        /* onclose handles reconnect */
      };
    } catch {
      this.emit({ connected: false });
    }
  }
}
