import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startBridge, type Bridge } from './server';

interface BufferedWs {
  ws: WebSocket;
  next(predicate?: (msg: Record<string, unknown>) => boolean, timeoutMs?: number): Promise<Record<string, unknown>>;
}

function openWs(url: string, origin?: string): Promise<BufferedWs> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, origin ? { headers: { Origin: origin } } : undefined);
    const queue: Record<string, unknown>[] = [];
    const waiters: Array<{ predicate?: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }> = [];
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>;
      const idx = waiters.findIndex((w) => !w.predicate || w.predicate(msg));
      if (idx >= 0) {
        const [w] = waiters.splice(idx, 1);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });
    const next = (predicate?: (msg: Record<string, unknown>) => boolean, timeoutMs = 1500): Promise<Record<string, unknown>> => {
      const idx = queue.findIndex((m) => !predicate || predicate(m));
      if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
      return new Promise((res, rej) => {
        const entry = { predicate, resolve: (m: Record<string, unknown>) => { clearTimeout(timer); res(m); } };
        const timer = setTimeout(() => {
          const pos = waiters.indexOf(entry);
          if (pos >= 0) waiters.splice(pos, 1);
          rej(new Error('timeout waiting for message'));
        }, timeoutMs);
        waiters.push(entry);
      });
    };
    ws.once('open', () => resolve({ ws, next }));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
}

describe('bridge remote hub', () => {
  const bridges: Bridge[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    while (bridges.length) await bridges.pop()!.close();
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  it('auto-generates a 6-digit VJ PIN, guards /ws/vj, and relays state & commands between host and VJ', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null });
    bridges.push(bridge);
    expect(bridge.vjToken).toMatch(/^\d{6}$/);

    // /ws/vj rejects missing or wrong PIN.
    await expect(openWs(`ws://127.0.0.1:${bridge.port}/ws/vj`)).rejects.toThrow(/401/);
    await expect(openWs(`ws://127.0.0.1:${bridge.port}/ws/vj?token=000000`)).rejects.toThrow(/401/);

    // /api/session succeeds on loopback and returns QR rows + URLs.
    const sessRes = await fetch(`http://127.0.0.1:${bridge.port}/api/session`);
    expect(sessRes.status).toBe(200);
    const sess = (await sessRes.json()) as {
      vjUrl: string;
      crowdUrl: string;
      tunnelUrl: string | null;
      vjQrRows: string[];
      crowdQrRows: string[];
    };
    expect(sess.vjUrl).toContain(bridge.vjToken);
    expect(sess.crowdUrl).toContain('/play');
    expect(sess.tunnelUrl).toBeNull();
    expect(sess.vjQrRows.length).toBeGreaterThanOrEqual(21);
    expect(sess.crowdQrRows.length).toBeGreaterThanOrEqual(21);

    // Host connects on loopback and publishes vjState.
    const host = await openWs(`ws://127.0.0.1:${bridge.port}/ws/host`);
    host.ws.send(JSON.stringify({ t: 'vjState', state: { liveScene: 'plasma', blackout: false } }));

    // VJ connects with PIN, receives session + cached vjState, and host receives vjSync.
    const vj = await openWs(`ws://127.0.0.1:${bridge.port}/ws/vj?token=${bridge.vjToken}`);
    await host.next((m) => m.t === 'vjSync');
    // Re-send in case initial send raced connection; bridge relays it to VJ either way.
    host.ws.send(JSON.stringify({ t: 'vjState', state: { liveScene: 'plasma', blackout: false } }));
    const vjState = await vj.next((m) => m.t === 'vjState');
    expect((vjState.state as { liveScene: string }).liveScene).toBe('plasma');

    // VJ sends a command and host receives it.
    vj.ws.send(JSON.stringify({ t: 'vjCmd', action: 'nextScene' }));
    const receivedCmd = await host.next((m) => m.t === 'vjCmd');
    expect(receivedCmd.action).toBe('nextScene');

    // Host sends vjResult back to VJ.
    host.ws.send(JSON.stringify({ t: 'vjResult', reqId: 'r1', ok: true }));
    expect((await vj.next((m) => m.t === 'vjResult')).ok).toBe(true);

    host.ws.close();
    vj.ws.close();
  });

  it('serves /vj and /stage pretty route aliases from staticDir', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'autovj-hub-'));
    dirs.push(dir);
    await writeFile(path.join(dir, 'vj.html'), '<h1>vj</h1>');
    await writeFile(path.join(dir, 'stage.html'), '<h1>stage</h1>');

    const bridge = await startBridge({ port: 0, staticDir: dir });
    bridges.push(bridge);

    const vjRes = await fetch(`http://127.0.0.1:${bridge.port}/vj`);
    expect(vjRes.status).toBe(200);
    expect(await vjRes.text()).toBe('<h1>vj</h1>');

    const stageRes = await fetch(`http://127.0.0.1:${bridge.port}/stage/`);
    expect(stageRes.status).toBe(200);
    expect(await stageRes.text()).toBe('<h1>stage</h1>');
  });

  it('returns an error to VJ when no host is connected', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '123456' });
    bridges.push(bridge);
    const vj = await openWs(`ws://127.0.0.1:${bridge.port}/ws/vj?token=123456`);
    vj.ws.send(JSON.stringify({ t: 'vjCmd', action: 'nextScene' }));
    const err = await vj.next((m) => m.t === 'vjError');
    expect(String(err.message)).toMatch(/not connected/i);
    vj.ws.close();
  });

  it('routes crowd doodle submission -> VJ approval -> host trigger & weighted sync', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '654321' });
    bridges.push(bridge);

    const host = await openWs(`ws://127.0.0.1:${bridge.port}/ws/host`);
    await host.next((m) => m.t === 'crowdSync');
    const vj = await openWs(`ws://127.0.0.1:${bridge.port}/ws/vj?token=654321`);
    await vj.next((m) => m.t === 'vjCrowd');
    const guest = await openWs(`ws://127.0.0.1:${bridge.port}/ws/crowd?guest=guest-abc123`);
    await guest.next((m) => m.t === 'crowdState');

    // Guest submits a neon doodle -> queued for VJ approval by default.
    guest.ws.send(
      JSON.stringify({
        t: 'submitDoodle',
        guestId: 'guest-abc123',
        strokes: [{ color: 0, width: 6, points: [20, 20, 120, 160, 220, 80] }],
      }),
    );
    const ack = await guest.next((m) => m.t === 'crowdAck');
    expect(ack.ok).toBe(true);
    expect(String(ack.message)).toMatch(/approval/i);

    const vjCrowd = await vj.next(
      (m) => m.t === 'vjCrowd' && Array.isArray((m.crowd as { pending: unknown[] }).pending) && (m.crowd as { pending: unknown[] }).pending.length === 1,
    );
    const pendingId = ((vjCrowd.crowd as { pending: Array<{ id: string }> }).pending)[0].id;

    // VJ approves the doodle -> host receives crowdFireDoodle + updated crowdSync with doodle in rotation.
    vj.ws.send(JSON.stringify({ t: 'vjCrowdCmd', action: 'approve', id: pendingId }));
    const fired = await host.next((m) => m.t === 'crowdFireDoodle');
    expect(String(fired.svg)).toContain('<svg');
    const synced = await host.next(
      (m) => m.t === 'crowdSync' && Array.isArray((m.sync as { doodles: unknown[] }).doodles) && (m.sync as { doodles: unknown[] }).doodles.length === 1,
    );
    expect(((synced.sync as { doodles: Array<{ id: string }> }).doodles)[0].id).toBe(pendingId);

    host.ws.close();
    vj.ws.close();
    guest.ws.close();
  });
});
