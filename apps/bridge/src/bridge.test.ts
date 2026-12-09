import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createSocket } from 'node:dgram';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import osc from 'osc';
import WebSocket from 'ws';
import { MAX_LEAD_MS, OscMap, type OscArg } from './oscMap';
import {
  allowedOrigins,
  isInside,
  MAX_PAYLOAD_BYTES,
  resolveStaticPath,
  startBridge,
  type Bridge,
} from './server';

interface Received {
  address: string;
  args: { type: string; value: number | string }[];
}

describe('bridge', () => {
  let bridge: Bridge;
  let receiver: osc.UDPPort;
  let ws: WebSocket;
  const received: Received[] = [];
  const waiters = new Map<string, () => void>();
  const oscPort = 39000 + Math.floor(Math.random() * 2000);

  beforeAll(async () => {
    receiver = new osc.UDPPort({
      localAddress: '127.0.0.1',
      localPort: oscPort,
      metadata: true,
    });
    receiver.on('message', (...args: never[]) => {
      const message = args[0] as unknown as Received;
      received.push({ address: message.address, args: message.args });
      const waiter = waiters.get(message.address);
      if (waiter) {
        waiters.delete(message.address);
        waiter();
      }
    });
    const ready = Promise.withResolvers<void>();
    receiver.on('ready', () => ready.resolve());
    receiver.open();
    await ready.promise;
    bridge = await startBridge({ port: 0, oscHost: '127.0.0.1', oscPort, staticDir: null });
    ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    const opened = Promise.withResolvers<void>();
    ws.on('open', () => opened.resolve());
    ws.on('error', (err) => opened.reject(err));
    await opened.promise;
  }, 20_000);

  afterAll(async () => {
    ws?.close();
    await bridge?.close();
    receiver?.close();
  }, 20_000);

  function find(address: string): Received | undefined {
    return received.find((m) => m.address === address);
  }

  // A watchdog timer only guards the failure path; success is event-driven.
  function waitFor(address: string, timeoutMs = 1500): Promise<Received | undefined> {
    const existing = find(address);
    if (existing) return Promise.resolve(existing);
    const { promise, resolve } = Promise.withResolvers<Received | undefined>();
    waiters.set(address, () => resolve(find(address)));
    const timer = setTimeout(() => {
      if (waiters.delete(address)) resolve(undefined);
    }, timeoutMs);
    timer.unref?.();
    return promise;
  }

  it('translates a beat and a downbeat to OSC (float args)', async () => {
    ws.send(
      JSON.stringify({
        t: 'beat',
        leadMs: 0,
        beatIndex: 5,
        barIndex: 1,
        downbeat: true,
        bpm: 174,
        meter: 4,
      }),
    );
    const beat = await waitFor('/autovj/beat');
    const down = await waitFor('/autovj/downbeat');
    expect(beat?.args[0]).toEqual({ type: 'f', value: 5 });
    expect(down?.args[0]).toEqual({ type: 'f', value: 1 });
  });

  it('re-exports state and tension as OSC', async () => {
    ws.send(JSON.stringify({ t: 'mod', state: 'BUILDUP', tension: 0.72 }));
    const state = await waitFor('/autovj/state');
    const tension = await waitFor('/autovj/tension');
    expect(state?.args[0]).toEqual({ type: 's', value: 'BUILDUP' });
    expect(tension?.args[0].value).toBeCloseTo(0.72, 4);
  });

  it('re-exports the style set when it changes', async () => {
    ws.send(JSON.stringify({ t: 'mod', state: 'GROOVE', tension: 0.1, style: 'inner-landscape' }));
    const style = await waitFor('/autovj/style');
    expect(style?.args[0]).toEqual({ type: 's', value: 'inner-landscape' });
  });

  it('re-exports the drop forecast', async () => {
    ws.send(JSON.stringify({ t: 'mod', state: 'BUILDUP', tension: 0.9, dropIn: 7.5, dropConf: 0.8 }));
    const forecast = await waitFor('/autovj/forecast');
    expect(forecast?.args[0].value).toBeCloseTo(7.5, 4);
    expect(forecast?.args[1].value).toBeCloseTo(0.8, 4);
  });

  it('sends the four band envelopes', async () => {
    ws.send(JSON.stringify({ t: 'env', kick: 1, snare: 0.5, mid: 0.25, air: 0.125 }));
    const env = await waitFor('/autovj/env');
    expect(env?.args.map((a) => a.value)).toEqual([1, 0.5, 0.25, 0.125]);
  });

  it('maps cues with the lead time', async () => {
    ws.send(JSON.stringify({ t: 'cue', leadMs: 0, name: 'cut', detail: 'tunnel' }));
    const cue = await waitFor('/autovj/cue');
    expect(cue?.args[0]).toEqual({ type: 's', value: 'cut' });
    expect(cue?.args[1]).toEqual({ type: 's', value: 'tunnel' });
  });

  it('passes a sting cue and the PEAK state through unchanged', async () => {
    received.length = 0;
    ws.send(JSON.stringify({ t: 'cue', leadMs: 0, name: 'sting', detail: 'predrop' }));
    ws.send(JSON.stringify({ t: 'mod', state: 'PEAK', tension: 1 }));
    const cue = await waitFor('/autovj/cue');
    const state = await waitFor('/autovj/state');
    expect(cue?.args.map((a) => a.value)).toEqual(['sting', 'predrop']);
    expect(state?.args[0]).toEqual({ type: 's', value: 'PEAK' });
  });

  it('survives junk and oversized messages', async () => {
    received.length = 0;
    for (const junk of ['not json', 'null', '[]', '42', '{"t":7}', '{"t":"beat","leadMs":"x","bpm":null}']) {
      ws.send(junk);
    }
    const big = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    const closed = Promise.withResolvers<number>();
    big.on('open', () => big.send('x'.repeat(MAX_PAYLOAD_BYTES + 1)));
    big.on('close', (code) => closed.resolve(code));
    big.on('error', () => {});
    expect(await closed.promise).toBe(1009);
    ws.send(JSON.stringify({ t: 'env', kick: 0.5, snare: 'loud', mid: null, air: 1e999 }));
    const env = await waitFor('/autovj/env');
    expect(env?.args.map((a) => a.value)).toEqual([0.5, 0, 0, 0]);
  });
});

function get(
  port: number,
  target: string,
  method = 'GET',
): Promise<{ status: number; body: string }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ status: number; body: string }>();
  // http.request sends the path verbatim, so escapes reach the server intact.
  const req = http.request({ host: '127.0.0.1', port, path: target, method }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (body += chunk));
    res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
  });
  req.on('error', reject);
  req.end();
  return promise;
}

describe('static files', () => {
  let bridge: Bridge;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'autovj-bridge-'));
    await mkdir(path.join(root, 'dist'));
    await mkdir(path.join(root, 'dist-secret'));
    await writeFile(path.join(root, 'dist', 'index.html'), '<p>app</p>');
    await writeFile(path.join(root, 'dist-secret', 'secret.txt'), 'secret');
    await writeFile(path.join(root, 'outside.txt'), 'outside');
    bridge = await startBridge({ port: 0, oscPort: 9, staticDir: path.join(root, 'dist') });
  });

  afterAll(async () => {
    await bridge?.close();
    await rm(root, { recursive: true, force: true });
  });

  it('listens on loopback unless told otherwise', () => {
    expect(bridge.host).toBe('127.0.0.1');
  });

  it('serves the index with the isolation headers', async () => {
    const { promise, resolve } = Promise.withResolvers<http.IncomingMessage>();
    http.get({ host: '127.0.0.1', port: bridge.port, path: '/' }, resolve);
    const res = await promise;
    res.resume();
    expect(res.statusCode).toBe(200);
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cross-origin-embedder-policy']).toBe('require-corp');
    expect((await get(bridge.port, '/?x=1')).body).toBe('<p>app</p>');
  });

  it('answers 400 to a malformed escape and keeps running', async () => {
    expect((await get(bridge.port, '/%E0%A4%A')).status).toBe(400);
    expect((await get(bridge.port, '/%00')).status).toBe(400);
    expect((await get(bridge.port, '//')).status).toBeLessThan(500);
    expect((await get(bridge.port, '/')).status).toBe(200);
  });

  it('blocks traversal, including into a sibling that shares the prefix', async () => {
    for (const target of [
      '/..%2Fdist-secret%2Fsecret.txt',
      '/%2e%2e%2fdist-secret/secret.txt',
      '/..%2Foutside.txt',
      '/..%5C..%5Coutside.txt/..%2F..%2Foutside.txt',
    ]) {
      const res = await get(bridge.port, target);
      expect(res.status, target).toBe(403);
      expect(res.body).not.toContain('secret');
    }
    expect((await get(bridge.port, '/missing.js')).status).toBe(404);
  });

  it('refuses methods other than GET and HEAD', async () => {
    expect((await get(bridge.port, '/', 'POST')).status).toBe(405);
    const head = await get(bridge.port, '/', 'HEAD');
    expect(head).toEqual({ status: 200, body: '' });
  });

  it('checks containment by path segment', () => {
    const dist = path.resolve('/srv/dist');
    expect(isInside(dist, path.resolve('/srv/dist/a/b.js'))).toBe(true);
    expect(isInside(dist, dist)).toBe(true);
    expect(isInside(dist, path.resolve('/srv/dist/..notes'))).toBe(true);
    expect(isInside(dist, path.resolve('/srv/dist-secret/x'))).toBe(false);
    expect(isInside(dist, path.resolve('/srv'))).toBe(false);
    expect(resolveStaticPath(dist, 'no-slash')).toBe(400);
    expect(resolveStaticPath(dist, '/a/')).toBe(path.join(dist, 'a', 'index.html'));
  });
});

/** Resolves with 'open' or the HTTP status the handshake was refused with. */
function connect(url: string, origin?: string): Promise<'open' | number> {
  const { promise, resolve, reject } = Promise.withResolvers<'open' | number>();
  const ws = new WebSocket(url, origin ? { origin } : {});
  ws.on('open', () => {
    ws.close();
    resolve('open');
  });
  ws.on('unexpected-response', (_req, res) => {
    res.resume();
    resolve(res.statusCode ?? 0);
  });
  ws.on('error', reject);
  return promise;
}

describe('WebSocket access', () => {
  const bridges: Bridge[] = [];
  const start = async (options: Parameters<typeof startBridge>[0]): Promise<Bridge> => {
    const bridge = await startBridge({ port: 0, oscPort: 9, staticDir: null, ...options });
    bridges.push(bridge);
    return bridge;
  };

  afterEach(async () => {
    await Promise.all(bridges.splice(0).map((bridge) => bridge.close()));
  });

  it('accepts its own origin, the dev servers and clients without one', async () => {
    const bridge = await start({});
    const url = `ws://127.0.0.1:${bridge.port}/ws`;
    expect(await connect(url)).toBe('open');
    expect(await connect(url, `http://localhost:${bridge.port}`)).toBe('open');
    expect(await connect(url, `http://127.0.0.1:${bridge.port}`)).toBe('open');
    expect(await connect(url, 'http://localhost:5173')).toBe('open');
    expect(await connect(url, 'http://127.0.0.1:4173')).toBe('open');
  });

  it('rejects other origins', async () => {
    const bridge = await start({});
    const url = `ws://127.0.0.1:${bridge.port}/ws`;
    expect(await connect(url, 'http://evil.example')).toBe(403);
    expect(await connect(url, `http://evil.example:${bridge.port}`)).toBe(403);
    expect(await connect(url, 'https://localhost:5173')).toBe(403);
    expect(await connect(url, 'null')).toBe(403);
    expect(await connect(url, 'http://localhost:5173.evil.example')).toBe(403);
  });

  it('accepts extra origins given in the options', async () => {
    const bridge = await start({ allowedOrigins: ['https://vj.example/'] });
    const url = `ws://127.0.0.1:${bridge.port}/ws`;
    expect(await connect(url, 'https://vj.example')).toBe('open');
    expect(await connect(url, 'https://other.example')).toBe(403);
    await expect(start({ allowedOrigins: ['not an origin'] })).rejects.toThrow(/invalid origin/);
  });

  it('requires an origin or the token once exposed to the network', async () => {
    const open = await start({ host: '0.0.0.0' });
    expect(open.host).toBe('0.0.0.0');
    const url = `ws://127.0.0.1:${open.port}/ws`;
    expect(await connect(url)).toBe(403);
    expect(await connect(url, `http://127.0.0.1:${open.port}`)).toBe('open');
    expect(await connect(url, 'http://evil.example')).toBe(403);

    const guarded = await start({ host: '0.0.0.0', token: 's3cret' });
    const guardedUrl = `ws://127.0.0.1:${guarded.port}/ws`;
    expect(await connect(guardedUrl)).toBe(401);
    expect(await connect(`${guardedUrl}?token=wrong!`)).toBe(401);
    expect(await connect(`${guardedUrl}?token=s3cret`)).toBe('open');
    expect(await connect(`${guardedUrl}?token=s3cret`, 'http://evil.example')).toBe(403);
  });

  it('lists a specific host among the allowed origins', () => {
    const origins = allowedOrigins('192.168.1.20', 8787);
    expect(origins.has('http://192.168.1.20:8787')).toBe(true);
    expect(origins.has('http://localhost:8787')).toBe(true);
    expect(allowedOrigins('127.0.0.1', 8787).has('http://192.168.1.20:8787')).toBe(false);
  });

  it('reports a busy port as a rejection', async () => {
    const bridge = await start({});
    await expect(start({ port: bridge.port })).rejects.toThrow(/EADDRINUSE/);
  });
});

describe('OscMap', () => {
  let sent: { address: string; args: OscArg[] }[];
  let map: OscMap;

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    map = new OscMap({ send: (address, args) => sent.push({ address, args }) });
  });

  afterEach(() => {
    map.close();
    vi.useRealTimers();
  });

  const beat = (fields: Record<string, unknown>): string => JSON.stringify({ t: 'beat', ...fields });

  it('holds a beat for its lead and counts the phase from the beat itself', () => {
    expect(map.phase(0)).toBeNull();
    map.onMessage(beat({ leadMs: 100, beatIndex: 3, bpm: 120 }), 1000);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(sent.map((m) => m.address)).toEqual(['/autovj/beat', '/autovj/bpm']);
    expect(map.phase(1100)).toBeCloseTo(0, 6);
    expect(map.phase(1225)).toBeCloseTo(0.25, 6);
    expect(map.phase(1600)).toBeCloseTo(0, 6);
  });

  it('dates a late beat back to when it was due', () => {
    map.onMessage(beat({ leadMs: -125, bpm: 120 }), 1000);
    expect(sent[0].address).toBe('/autovj/beat');
    expect(map.phase(1000)).toBeCloseTo(0.25, 6);
  });

  it('bounds the lead time', () => {
    map.onMessage(beat({ leadMs: 1e12, beatIndex: 1, bpm: 120 }), 0);
    map.onMessage(JSON.stringify({ t: 'cue', leadMs: 1e12, name: 'cut', detail: 'x' }), 0);
    vi.advanceTimersByTime(MAX_LEAD_MS);
    expect(sent.map((m) => m.address)).toEqual(['/autovj/beat', '/autovj/bpm', '/autovj/cue']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never lets a non-finite number out', () => {
    for (const fields of [
      { leadMs: 'soon', beatIndex: 'x', barIndex: {}, downbeat: true, bpm: 'fast' },
      { leadMs: null, bpm: 1e999 },
      { bpm: 0 },
      { bpm: -120 },
      { bpm: 1e-300 },
    ]) {
      map.onMessage(beat(fields), 1000);
    }
    vi.runAllTimers();
    const values = sent.flatMap((m) => m.args.map((a) => a.value));
    expect(values.length).toBeGreaterThan(0);
    expect(values.every((v) => typeof v === 'number' && Number.isFinite(v))).toBe(true);
    expect(sent.some((m) => m.address === '/autovj/bpm')).toBe(false);
    const phase = map.phase(1234);
    expect(phase).not.toBeNull();
    expect(phase).toBeGreaterThanOrEqual(0);
    expect(phase).toBeLessThan(1);
  });

  it('limits strings and forwards any cue kind', () => {
    map.onMessage(JSON.stringify({ t: 'cue', name: 'sting', detail: 'drop' }), 0);
    map.onMessage(JSON.stringify({ t: 'cue', name: 'n'.repeat(5000), detail: 'a\u0000b' }), 0);
    map.onMessage(JSON.stringify({ t: 'cue', name: 7, detail: ['x'] }), 0);
    expect(sent[0].args.map((a) => a.value)).toEqual(['sting', 'drop']);
    expect(String(sent[1].args[0].value)).toHaveLength(64);
    expect(sent[1].args[1].value).toBe('ab');
    expect(sent[2].args.map((a) => a.value)).toEqual(['', '']);
  });

  it('re-exports the palette and visual modulators', () => {
    map.onMessage(
      JSON.stringify({
        t: 'mod',
        state: 'GROOVE',
        tension: 0.2,
        palette: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        zoom: 1.1,
        contrast: 1.2,
        saturation: 0.9,
        bloom: 1.3,
      }),
      0,
    );
    const palette = sent.find((m) => m.address === '/autovj/palette');
    expect(palette?.args).toHaveLength(12);
    expect(palette?.args[3].value).toBe(1);
    const mod = sent.find((m) => m.address === '/autovj/mod');
    expect(mod?.args.map((a) => a.value)).toEqual([1.1, 1.2, 0.9, 1.3]);
  });

  it('rejects anything that is not a message object', () => {
    for (const text of ['', 'null', '[]', '"beat"', '{"t":1}', '{']) {
      expect(() => map.onMessage(text, 0), text).toThrow();
    }
    expect(() => map.onMessage('{"t":"future-kind"}', 0)).not.toThrow();
    expect(sent).toEqual([]);
  });
});

describe('WLED output', () => {
  it('sends realtime packets for the show messages', async () => {
    const receiver = createSocket('udp4');
    const first = Promise.withResolvers<Buffer>();
    receiver.once('message', (msg) => first.resolve(Buffer.from(msg)));
    const bound = Promise.withResolvers<void>();
    receiver.bind(0, '127.0.0.1', () => bound.resolve());
    await bound.promise;
    const port = (receiver.address() as AddressInfo).port;
    const bridge = await startBridge({
      port: 0,
      staticDir: null,
      wled: { host: '127.0.0.1', port, leds: 8 },
    });
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    // A watchdog only guards the failure path; success is event-driven.
    const watchdog = setTimeout(() => first.reject(new Error('no WLED packet')), 1500);
    watchdog.unref?.();
    try {
      const opened = Promise.withResolvers<void>();
      ws.on('open', () => opened.resolve());
      ws.on('error', (err) => opened.reject(err));
      await opened.promise;
      ws.send(JSON.stringify({ t: 'beat', leadMs: 0, beatIndex: 1, bpm: 120, downbeat: true }));
      ws.send(JSON.stringify({ t: 'env', kick: 1, snare: 0, mid: 0.5, air: 0.2 }));
      const packet = await first.promise;
      expect(packet[0]).toBe(2);
      expect(packet.length).toBe(2 + 8 * 3);
    } finally {
      clearTimeout(watchdog);
      ws.close();
      await bridge.close();
      receiver.close();
    }
  }, 10_000);

  it('applies the WLED brightness message', async () => {
    const receiver = createSocket('udp4');
    const zero = Promise.withResolvers<Buffer>();
    receiver.on('message', (msg) => {
      const packet = Buffer.from(msg);
      if (packet.subarray(2).every((value) => value === 0)) zero.resolve(packet);
    });
    const bound = Promise.withResolvers<void>();
    receiver.bind(0, '127.0.0.1', () => bound.resolve());
    await bound.promise;
    const port = (receiver.address() as AddressInfo).port;
    const bridge = await startBridge({
      port: 0,
      staticDir: null,
      wled: { host: '127.0.0.1', port, leds: 8 },
    });
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    // A watchdog only guards the failure path; success is event-driven.
    const watchdog = setTimeout(() => zero.reject(new Error('no dark WLED packet')), 1500);
    watchdog.unref?.();
    try {
      const opened = Promise.withResolvers<void>();
      ws.on('open', () => opened.resolve());
      ws.on('error', (err) => opened.reject(err));
      await opened.promise;
      ws.send(JSON.stringify({ t: 'wled', brightness: 0 }));
      const packet = await zero.promise;
      expect(packet[0]).toBe(2);
      expect(packet.subarray(2).every((value) => value === 0)).toBe(true);
    } finally {
      clearTimeout(watchdog);
      ws.close();
      await bridge.close();
      receiver.close();
    }
  }, 10_000);
});
