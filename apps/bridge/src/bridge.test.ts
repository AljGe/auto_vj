import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createSocket } from 'node:dgram';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import osc from 'osc';
import WebSocket from 'ws';
import { MAX_LEAD_MS, OscMap, PHASE_IDLE_MS, type OscArg } from './oscMap';
import {
  allowedOrigins,
  isInside,
  isLoopbackRemote,
  MAX_PAYLOAD_BYTES,
  resolveStaticPath,
  sameWledIdentity,
  startBridge,
  validWledHost,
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

  it('re-exports the Duality side when it changes', async () => {
    ws.send(JSON.stringify({ t: 'mod', state: 'AMBIENT', tension: 0.1, style: 'inner-landscape', world: 'dark' }));
    const world = await waitFor('/autovj/world');
    expect(world?.args[0]).toEqual({ type: 's', value: 'dark' });
  });

  it('names the transition of a crossfading cut', async () => {
    received.length = 0;
    ws.send(JSON.stringify({ t: 'cue', leadMs: 0, name: 'cut', detail: 'portal', fx: 'luma', ms: 3750 }));
    const fx = await waitFor('/autovj/transition');
    expect(fx?.args[0]).toEqual({ type: 's', value: 'luma' });
    expect(fx?.args[1].value).toBeCloseTo(3750, 3);
    received.length = 0;
  });

  it('names the side a crossing cut enters, and ignores anything else', async () => {
    received.length = 0;
    ws.send(JSON.stringify({ t: 'cue', leadMs: 0, name: 'cut', detail: 'aero', fx: 'blowout', ms: 469, cross: 'light' }));
    const cross = await waitFor('/autovj/cross');
    expect(cross?.args[0]).toEqual({ type: 's', value: 'light' });
    received.length = 0;
    ws.send(JSON.stringify({ t: 'cue', leadMs: 0, name: 'cut', detail: 'x', cross: 'sideways' }));
    await waitFor('/autovj/cue');
    expect(received.some((m) => m.address === '/autovj/cross')).toBe(false);
    received.length = 0;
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

function request(
  port: number,
  target: string,
  method = 'GET',
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const { promise, resolve, reject } = Promise.withResolvers<{
    status: number;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
  }>();
  const req = http.request({ host: '127.0.0.1', port, path: target, method, headers }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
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
    await writeFile(path.join(root, 'dist', 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    await writeFile(path.join(root, 'dist', 'clip.mp4'), Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]));
    await mkdir(path.join(root, 'dist', 'assets'));
    await writeFile(path.join(root, 'dist', 'assets', 'app-abc123.js'), 'console.log(1);');
    await writeFile(path.join(root, 'dist', 'notes.txt'), 'plain');
    await mkdir(path.join(root, 'dist', 'folder'));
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

  it('tags static files with an ETag and a cache policy', async () => {
    const html = await request(bridge.port, '/');
    expect(html.status).toBe(200);
    expect(html.headers.etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    expect(html.headers['cache-control']).toBe('no-cache');
    expect(html.headers['content-length']).toBe(String(html.body.length));

    const asset = await request(bridge.port, '/assets/app-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(asset.body.toString()).toBe('console.log(1);');

    const other = await request(bridge.port, '/notes.txt');
    expect(other.headers['cache-control']).toBe('public, max-age=3600');
    expect(other.body.toString()).toBe('plain');
  });

  it('answers 304 to a matching If-None-Match and 200 to a stale one', async () => {
    const first = await request(bridge.port, '/notes.txt');
    const etag = String(first.headers.etag);
    const cached = await request(bridge.port, '/notes.txt', 'GET', { 'If-None-Match': etag });
    expect(cached.status).toBe(304);
    expect(cached.body).toHaveLength(0);
    expect(cached.headers.etag).toBe(etag);
    expect(cached.headers['cache-control']).toBe('public, max-age=3600');
    expect(cached.headers['cross-origin-opener-policy']).toBe('same-origin');

    const list = await request(bridge.port, '/notes.txt', 'GET', { 'If-None-Match': `"nope", ${etag}` });
    expect(list.status).toBe(304);
    const star = await request(bridge.port, '/notes.txt', 'GET', { 'If-None-Match': '*' });
    expect(star.status).toBe(304);
    const stale = await request(bridge.port, '/notes.txt', 'GET', { 'If-None-Match': 'W/"0-0"' });
    expect(stale.status).toBe(200);
    expect(stale.body.toString()).toBe('plain');
  });

  it('serves a jpeg with its type and streams the body', async () => {
    const res = await request(bridge.port, '/photo.jpg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-length']).toBe('6');
    expect([...res.body]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  });

  it('answers a clip with its video type', async () => {
    const res = await request(bridge.port, '/clip.mp4');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('video/mp4');
  });

  it('answers a byte range with 206 and the requested slice', async () => {
    const whole = await request(bridge.port, '/photo.jpg');
    expect(whole.headers['accept-ranges']).toBe('bytes');
    const part = await request(bridge.port, '/photo.jpg', 'GET', { Range: 'bytes=2-3' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-3/6');
    expect(part.headers['content-length']).toBe('2');
    expect([...part.body]).toEqual([0xff, 0xe0]);
    const tail = await request(bridge.port, '/photo.jpg', 'GET', { Range: 'bytes=-2' });
    expect(tail.status).toBe(206);
    expect([...tail.body]).toEqual([0x00, 0x10]);
    const open = await request(bridge.port, '/photo.jpg', 'GET', { Range: 'bytes=4-' });
    expect(open.status).toBe(206);
    expect([...open.body]).toEqual([0x00, 0x10]);
    const past = await request(bridge.port, '/photo.jpg', 'GET', { Range: 'bytes=9-' });
    expect(past.status).toBe(416);
    expect(past.headers['content-range']).toBe('bytes */6');
    // A range the server does not parse is answered with the whole file.
    const multi = await request(bridge.port, '/photo.jpg', 'GET', { Range: 'bytes=0-1,3-4' });
    expect(multi.status).toBe(200);
    expect(multi.body).toHaveLength(6);
  });

  it('answers 404 for directories and missing files', async () => {
    expect((await request(bridge.port, '/folder')).status).toBe(404);
    expect((await request(bridge.port, '/folder/')).status).toBe(404);
    expect((await request(bridge.port, '/nope.jpg')).status).toBe(404);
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
function connect(url: string, origin?: string, headers?: Record<string, string>): Promise<'open' | number> {
  const { promise, resolve, reject } = Promise.withResolvers<'open' | number>();
  const options: { origin?: string; headers?: Record<string, string> } = {};
  if (origin) options.origin = origin;
  if (headers) options.headers = headers;
  const ws = new WebSocket(url, options);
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

describe('Cloudflare quick tunnel', () => {
  const bridges: Bridge[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(bridges.splice(0).map((bridge) => bridge.close()));
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  async function startTunnelBridge(): Promise<Bridge> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'autovj-tunnel-bridge-'));
    dirs.push(dir);
    await mkdir(path.join(dir, 'assets'), { recursive: true });
    await writeFile(path.join(dir, 'play.html'), '<!doctype html><title>play</title>');
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>hud</title>');
    await writeFile(path.join(dir, 'assets', 'app.js'), 'console.log(1);');
    const fake = path.join(dir, 'fake-cloudflared.mjs');
    await writeFile(
      fake,
      "import net from 'node:net';\nconsole.log('https://fake-tunnel-1234.trycloudflare.com');\nnet.createServer().listen(0);\n",
    );
    const bridge = await startBridge({
      port: 0,
      staticDir: dir,
      tunnel: { command: process.execPath, args: [fake], timeoutMs: 5000 },
    });
    bridges.push(bridge);
    return bridge;
  }

  it('points the crowd QR at the public URL and keeps host APIs off the tunnel', async () => {
    const bridge = await startTunnelBridge();
    const base = `http://127.0.0.1:${bridge.port}`;
    expect(bridge.tunnelUrl).toBe('https://fake-tunnel-1234.trycloudflare.com');
    expect(bridge.crowdUrl).toBe('https://fake-tunnel-1234.trycloudflare.com/play');

    const sess = (await fetch(`${base}/api/session`).then((r) => r.json())) as {
      crowdUrl: string;
      tunnelUrl: string | null;
      crowdQrRows: string[];
    };
    expect(sess.crowdUrl).toBe('https://fake-tunnel-1234.trycloudflare.com/play');
    expect(sess.tunnelUrl).toBe('https://fake-tunnel-1234.trycloudflare.com');
    expect(sess.crowdQrRows.length).toBeGreaterThanOrEqual(21);

    const tunnelHeaders = { 'cf-ray': 'abc123' };
    expect((await fetch(`${base}/api/session`, { headers: tunnelHeaders })).status).toBe(404);
    expect((await fetch(`${base}/api/wled`, { headers: tunnelHeaders })).status).toBe(404);
    expect((await fetch(`${base}/api/vj/auth?token=000000`, { headers: tunnelHeaders })).status).toBe(404);
    expect((await fetch(`${base}/`, { headers: tunnelHeaders })).status).toBe(404);
    expect((await request(bridge.port, '/assets/../index.html', 'GET', tunnelHeaders)).status).toBe(404);

    const play = await fetch(`${base}/play`, { headers: tunnelHeaders });
    expect(play.status).toBe(200);
    expect(await play.text()).toContain('play');
    expect((await fetch(`${base}/assets/app.js`, { headers: tunnelHeaders })).status).toBe(200);

    // Local host access still works.
    expect((await fetch(`${base}/api/session`)).status).toBe(200);
  });

  it('allows only the tunnel origin on /ws/crowd and blocks other sockets', async () => {
    const bridge = await startTunnelBridge();
    const base = `ws://127.0.0.1:${bridge.port}`;
    const tunnelOrigin = 'https://fake-tunnel-1234.trycloudflare.com';
    const tunnelHeaders = { 'cf-ray': 'abc123' };
    expect(await connect(`${base}/ws/crowd`, tunnelOrigin, tunnelHeaders)).toBe('open');
    expect(await connect(`${base}/ws/crowd`, 'https://evil.example', tunnelHeaders)).toBe(403);
    expect(await connect(`${base}/ws`, tunnelOrigin, tunnelHeaders)).toBe(404);
    expect(await connect(`${base}/ws/host`, tunnelOrigin, tunnelHeaders)).toBe(404);
    expect(await connect(`${base}/ws/vj?token=000000`, tunnelOrigin, tunnelHeaders)).toBe(404);
    expect(await connect(`${base}/ws/crowd`, `http://localhost:${bridge.port}`)).toBe('open');
  });

  it('uses a fixed public URL without starting cloudflared', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'autovj-public-bridge-'));
    dirs.push(dir);
    await mkdir(path.join(dir, 'assets'), { recursive: true });
    await writeFile(path.join(dir, 'play.html'), '<!doctype html><title>play</title>');
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>hud</title>');
    await writeFile(path.join(dir, 'assets', 'app.js'), 'console.log(1);');
    const bridge = await startBridge({ port: 0, staticDir: dir, publicUrl: 'https://party.example.test' });
    bridges.push(bridge);
    const base = `http://127.0.0.1:${bridge.port}`;
    expect(bridge.tunnelUrl).toBe('https://party.example.test');
    expect(bridge.crowdUrl).toBe('https://party.example.test/play');

    const sess = (await fetch(`${base}/api/session`).then((r) => r.json())) as {
      crowdUrl: string;
      tunnelUrl: string | null;
      crowdQrRows: string[];
    };
    expect(sess.crowdUrl).toBe('https://party.example.test/play');
    expect(sess.tunnelUrl).toBe('https://party.example.test');
    expect(sess.crowdQrRows.length).toBeGreaterThanOrEqual(21);

    const tunnelHeaders = { 'cf-ray': 'abc123' };
    expect((await fetch(`${base}/api/session`, { headers: tunnelHeaders })).status).toBe(404);
    expect((await fetch(`${base}/play`, { headers: tunnelHeaders })).status).toBe(200);
    expect((await request(bridge.port, '/api/session', 'GET', { host: 'party.example.test' })).status).toBe(404);
    expect((await request(bridge.port, '/play', 'GET', { host: 'party.example.test' })).status).toBe(200);
  });

  it('rejects a non-http public URL', async () => {
    await expect(startBridge({ port: 0, publicUrl: 'ftp://party.example.test' })).rejects.toThrow('invalid publicUrl');
  });
});

describe('WebSocket liveness', () => {
  const bridges: Bridge[] = [];
  const start = async (options: Parameters<typeof startBridge>[0]): Promise<Bridge> => {
    const bridge = await startBridge({ port: 0, oscPort: 9, staticDir: null, ...options });
    bridges.push(bridge);
    return bridge;
  };

  afterEach(async () => {
    await Promise.all(bridges.splice(0).map((bridge) => bridge.close()));
  });

  it('drops a client that stops reading', async () => {
    const bridge = await start({ heartbeatMs: 60_000 });
    const url = `ws://127.0.0.1:${bridge.port}/ws`;
    const stalled = new WebSocket(url);
    const sender = new WebSocket(url);
    const opened = Promise.withResolvers<void>();
    let count = 0;
    const ready = (): void => {
      count += 1;
      if (count === 2) opened.resolve();
    };
    stalled.on('open', ready);
    sender.on('open', ready);
    await opened.promise;

    const closed = Promise.withResolvers<void>();
    stalled.on('close', () => closed.resolve());
    stalled.on('error', () => closed.resolve());
    // `ws` keeps its net.Socket on `_socket`; pausing it simulates a stalled reader.
    const stalledSocket = (stalled as unknown as { _socket: net.Socket })._socket;
    stalledSocket.pause();

    const payload = JSON.stringify({ t: 'env', kick: 0, snare: 0, mid: 0, air: 0, pad: 'x'.repeat(15_000) });
    for (let i = 0; i < 1000; i++) sender.send(payload);
    // Real TCP backpressure: the server only sees a full buffer once the kernel
    // buffers fill, so this waits on the platform clock rather than a fake one.
    await new Promise((resolve) => setTimeout(resolve, 400));
    stalledSocket.resume();
    await closed.promise;
    sender.close();
  }, 15_000);

  it('drops a peer that never answers a ping', async () => {
    const bridge = await start({ heartbeatMs: 50 });
    const socket = net.connect(bridge.port, '127.0.0.1');
    const upgraded = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      upgraded.resolve();
    });
    socket.on('close', () => closed.resolve());
    socket.on('error', () => closed.resolve());
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    socket.write(
      `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${bridge.port}\r\nUpgrade: websocket\r\n` +
        'Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
    );
    await upgraded.promise;
    await closed.promise;
    // The server pinged (0x89) before dropping the peer that never ponged.
    expect(Buffer.concat(chunks).includes(0x89)).toBe(true);
  }, 10_000);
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

  it('stops the phase after PHASE_IDLE_MS of silence and recovers on the next beat', () => {
    map.onMessage(beat({ leadMs: 0, beatIndex: 1, bpm: 120 }), 1000);
    expect(map.phase(1000)).toBeCloseTo(0, 6);
    expect(map.phase(1000 + PHASE_IDLE_MS)).not.toBeNull();
    expect(map.phase(1000 + PHASE_IDLE_MS + 1)).toBeNull();
    // The idle state sticks until a beat arrives.
    expect(map.phase(1000 + PHASE_IDLE_MS + 2)).toBeNull();
    map.onMessage(beat({ leadMs: 0, beatIndex: 2, bpm: 120 }), 10_000);
    expect(map.phase(10_000)).toBeCloseTo(0, 6);
    expect(map.phase(10_000 + 250)).toBeCloseTo(0.5, 6);
  });

  it('does not let a delayed older beat rewind the clock', () => {
    map.onMessage(beat({ leadMs: 0, beatIndex: 5, bpm: 120 }), 2000);
    expect(map.phase(2000)).toBeCloseTo(0, 6);
    // A beat due at 1000 arrives late, after the one at 2000.
    map.onMessage(beat({ leadMs: -1000, beatIndex: 4, bpm: 60 }), 2000);
    expect(sent.filter((m) => m.address === '/autovj/beat')).toHaveLength(2);
    expect(map.phase(2000)).toBeCloseTo(0, 6);
    expect(map.phase(2250)).toBeCloseTo(0.5, 6);
  });

  it('forwards feel, key, groove and section', () => {
    map.onMessage(
      JSON.stringify({
        t: 'mod',
        state: 'GROOVE',
        tension: 0.2,
        feel: {
          valence: 0.7,
          arousal: 0.4,
          energy: 0.6,
          confidence: 0.8,
          key: 9,
          mode: 'minor',
          keyConfidence: 0.5,
          pulseClarity: 0.9,
          syncopation: 0.3,
          novelty: 0.1,
        },
      }),
      0,
    );
    const byAddress = new Map(sent.map((m) => [m.address, m.args.map((a) => a.value)]));
    expect(byAddress.get('/autovj/feel')).toEqual([0.7, 0.4, 0.6, 0.8]);
    expect(byAddress.get('/autovj/key')).toEqual([9, 'minor', 0.5]);
    expect(byAddress.get('/autovj/groove')).toEqual([0.9, 0.3]);
    expect(byAddress.get('/autovj/section')).toEqual([0.1]);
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

describe('WLED identity matching', () => {
  const lost = { host: '192.168.1.40', port: 21324, leds: 42, mac: 'AA:BB:CC:DD:EE:FF', name: 'Bar' };
  const device = { host: '192.168.1.41', name: 'Bar', leds: 42, version: '0.14.0' };

  it('matches a device that omits its MAC by name', () => {
    expect(sameWledIdentity(device, lost)).toBe(true);
  });

  it('rejects a device with a different name and address', () => {
    expect(sameWledIdentity({ ...device, host: '192.168.1.99', name: 'Other' }, lost)).toBe(false);
  });

  it('matches a nameless device that omits its MAC by the address it answered on', () => {
    expect(sameWledIdentity({ ...device, host: lost.host, name: '' }, lost)).toBe(true);
    expect(sameWledIdentity({ ...device, host: '192.168.1.99', name: '' }, lost)).toBe(false);
  });
});

describe('WLED host validation', () => {
  it('accepts a bare hostname or IPv4 literal', () => {
    expect(validWledHost('127.0.0.1')).toBe(true);
    expect(validWledHost('wled-bar.local')).toBe(true);
    expect(validWledHost('attacker.example')).toBe(true);
  });

  it('rejects a port, path, credentials or empty host', () => {
    expect(validWledHost('127.0.0.1:1234/x')).toBe(false);
    expect(validWledHost('127.0.0.1:80')).toBe(false);
    expect(validWledHost('http://127.0.0.1')).toBe(false);
    expect(validWledHost('user@127.0.0.1')).toBe(false);
    expect(validWledHost('')).toBe(false);
  });

  it('treats a non-loopback peer as remote', () => {
    // Only `socket.remoteAddress` is read, so a minimal stand-in is enough.
    const remote = { socket: { remoteAddress: '192.168.1.5' } } as unknown as http.IncomingMessage;
    expect(isLoopbackRemote(remote)).toBe(false);
    const local = { socket: { remoteAddress: '::ffff:127.0.0.1' } } as unknown as http.IncomingMessage;
    expect(isLoopbackRemote(local)).toBe(true);
  });
});

describe('VJ PIN rate limit', () => {
  /** Status of a rejected `/ws/vj` upgrade; only the upgrade counts a failure. */
  const upgradeStatus = (port: number, token: string): Promise<number> => {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/vj?token=${token}`);
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    ws.on('open', () => {
      ws.close();
      reject(new Error('the upgrade should have been rejected'));
    });
    ws.on('error', () => {
      /* the unexpected-response path resolves first */
    });
    return promise;
  };

  it('locks out a peer after ten wrong PINs', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '123456' });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      for (let i = 0; i < 10; i++) expect(await upgradeStatus(bridge.port, '000000')).toBe(401);
      expect(await upgradeStatus(bridge.port, '000000')).toBe(429);
      // The lockout outranks a correct PIN until the window expires.
      expect(await upgradeStatus(bridge.port, '123456')).toBe(429);
      // The client's probe reports the lockout but never counts or extends it.
      expect((await fetch(`${base}/api/vj/auth?token=123456`)).status).toBe(429);
    } finally {
      await bridge.close();
    }
  }, 10_000);

  it('does not count the auth probe as a failed attempt', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '123456' });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      for (let i = 0; i < 20; i++) {
        expect((await fetch(`${base}/api/vj/auth?token=000000`)).status).toBe(401);
      }
      // Twenty probes leave the peer unblocked: only the WebSocket upgrade counts.
      expect(await upgradeStatus(bridge.port, '000000')).toBe(401);
    } finally {
      await bridge.close();
    }
  }, 10_000);

  it('accepts the right PIN on a fresh bridge', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '123456' });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      expect((await fetch(`${base}/api/vj/auth?token=123456`)).status).toBe(200);
    } finally {
      await bridge.close();
    }
  }, 10_000);
});

describe('WLED API', () => {
  interface WledStatus {
    target: { host: string; port: number; leds: number; mac?: string; name?: string } | null;
    packets: number;
    deviceBrightness: number | null;
    reachable: boolean | null;
    lastSeenAt: number | null;
  }

  it('reports, sets and clears the target', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      const initial = (await fetch(`${base}/api/wled`).then((r) => r.json())) as WledStatus;
      expect(initial).toEqual({
        target: null,
        packets: 0,
        deviceBrightness: null,
        reachable: null,
        lastSeenAt: null,
      });

      const set = (await fetch(`${base}/api/wled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', leds: 8, udpPort: 21324 }),
      }).then((r) => r.json())) as WledStatus;
      expect(set.target).toMatchObject({ host: '127.0.0.1', port: 21324, leds: 8 });

      const status = (await fetch(`${base}/api/wled`).then((r) => r.json())) as WledStatus;
      expect(status.target).toMatchObject({ host: '127.0.0.1', leds: 8 });

      const cleared = (await fetch(`${base}/api/wled`, { method: 'DELETE' }).then((r) => r.json())) as WledStatus;
      expect(cleared).toEqual({ target: null });
    } finally {
      await bridge.close();
    }
  }, 10_000);

  it('stores the detected MAC and name on the target', async () => {
    const server = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          leds: { count: 42 },
          udpport: 21324,
          mac: 'AA:BB:CC:DD:EE:FF',
          name: 'Bar',
        }),
      );
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const httpPort = (server.address() as AddressInfo).port;
    const bridge = await startBridge({ port: 0, staticDir: null });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      const set = (await fetch(`${base}/api/wled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', httpPort }),
      }).then((r) => r.json())) as WledStatus;
      expect(set.target).toMatchObject({
        host: '127.0.0.1',
        port: 21324,
        leds: 42,
        mac: 'AA:BB:CC:DD:EE:FF',
        name: 'Bar',
      });
    } finally {
      await bridge.close();
      server.close();
    }
  }, 10_000);

  it('requires the bridge token on the WLED API', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, token: 'secret' });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      expect((await fetch(`${base}/api/wled`)).status).toBe(401);
      expect((await fetch(`${base}/api/wled?token=secret`)).status).toBe(200);
    } finally {
      await bridge.close();
    }
  }, 10_000);

  it('rejects an out-of-range LED count, port or host', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null });
    const base = `http://127.0.0.1:${bridge.port}`;
    const post = (body: unknown): Promise<Response> =>
      fetch(`${base}/api/wled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      expect((await post({ host: '127.0.0.1', leds: 1e9 })).status).toBe(400);
      expect((await post({ host: '127.0.0.1', leds: 0 })).status).toBe(400);
      expect((await post({ host: '127.0.0.1', udpPort: 70000 })).status).toBe(400);
      expect((await post({ host: '127.0.0.1', httpPort: 1.5 })).status).toBe(400);
      expect((await post({ host: '127.0.0.1', fps: 61 })).status).toBe(400);
      expect((await post({ host: '127.0.0.1:1234/x' })).status).toBe(400);
    } finally {
      await bridge.close();
    }
  }, 10_000);

  it('sets the device brightness through the JSON API', async () => {
    const received: unknown[] = [];
    const server = http.createServer((req, res) => {
      if (req.method === 'POST' && (req.url === '/json' || req.url === '/json/state')) {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          received.push(JSON.parse(body));
          res.setHeader('Content-Type', 'application/json');
          res.end('{"bri":128}');
        });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end('{"bri":128}');
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const httpPort = (server.address() as AddressInfo).port;
    const bridge = await startBridge({ port: 0, staticDir: null });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      await fetch(`${base}/api/wled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', httpPort, leds: 8, udpPort: 21324 }),
      });
      const response = await fetch(`${base}/api/wled/brightness`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brightness: 0.5 }),
      });
      expect(response.status).toBe(200);
      expect(received).toEqual([{ bri: 128 }]);
    } finally {
      await bridge.close();
      server.close();
    }
  }, 10_000);

  it('updates rig layout, triggers zone test, and pushes party presets via HTTP API', async () => {
    const received: unknown[] = [];
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && (req.url === '/json' || req.url === '/json/state')) {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          received.push(JSON.parse(body));
          res.end('{"success":true}');
        });
        return;
      }
      if (req.url === '/json/cfg') {
        res.end(
          JSON.stringify({
            hw: {
              led: {
                ins: [
                  { start: 0, len: 42, rev: false, ledma: 75 },
                  { start: 42, len: 100, rev: false, ledma: 75 },
                ],
              },
            },
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          leds: { count: 142, rgbw: true, maxpwr: 2050, fps: 42 },
          udpport: 21324,
          mac: 'd48c4934f08c',
          name: 'WLED',
        }),
      );
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const httpPort = (server.address() as AddressInfo).port;
    const bridge = await startBridge({ port: 0, staticDir: null });
    const base = `http://127.0.0.1:${bridge.port}`;
    try {
      const conn = (await fetch(`${base}/api/wled`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: '127.0.0.1', httpPort }),
      }).then((r) => r.json())) as { target: { leds: number; rgbw: boolean; rig: { mode: string } } };
      expect(conn.target.leds).toBe(142);
      expect(conn.target.rgbw).toBe(true);
      expect(conn.target.rig.mode).toBe('party-rod-room');

      const rigRes = await fetch(`${base}/api/wled/rig`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rig: {
            mode: 'party-rod-room',
            rodUpper: { start: 0, len: 21, reverse: false },
            rodLower: { start: 21, len: 21, reverse: true },
            room: { start: 42, len: 100, reverse: false },
          },
        }),
      });
      expect(rigRes.status).toBe(200);
      const rigBody = (await rigRes.json()) as { target: { rig: { rodLower: { reverse: boolean } } } };
      expect(rigBody.target.rig.rodLower.reverse).toBe(true);

      const testRes = await fetch(`${base}/api/wled/test`, { method: 'POST' });
      expect(testRes.status).toBe(200);

      const presetsRes = await fetch(`${base}/api/wled/presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activatePreset: 2 }),
      });
      expect(presetsRes.status).toBe(200);
      const presetsBody = (await presetsRes.json()) as { ok: boolean; saved: number[] };
      expect(presetsBody).toEqual({ ok: true, saved: [2, 3, 4, 5, 6] });
      expect(received).toHaveLength(6); // 5 psave calls + 1 ps:2 activation
    } finally {
      await bridge.close();
      server.close();
    }
  }, 10_000);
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

describe('crowd guest binding', () => {
  const open = (url: string): Promise<WebSocket> => {
    const ws = new WebSocket(url);
    const { promise, resolve, reject } = Promise.withResolvers<WebSocket>();
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
    return promise;
  };

  it('rejects a second guest id on one connection', async () => {
    const bridge = await startBridge({ port: 0, staticDir: null, vjToken: '123456' });
    const base = `ws://127.0.0.1:${bridge.port}`;
    const sockets: WebSocket[] = [];
    try {
      const host = await open(`${base}/ws/host`);
      sockets.push(host);
      host.send(JSON.stringify({ t: 'crowdContext', context: { styles: [{ id: 'bloom', name: 'Bloom' }] } }));

      const vj = await open(`${base}/ws/vj?token=123456`);
      sockets.push(vj);
      const vjCrowd: { styleVotes: { id: string; votes: number }[] }[] = [];
      vj.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as {
          t: string;
          crowd?: { styleVotes: { id: string; votes: number }[] };
        };
        if (msg.t === 'vjCrowd' && msg.crowd) vjCrowd.push(msg.crowd);
      });

      const guest = await open(`${base}/ws/crowd`);
      sockets.push(guest);
      const acks: { ok: boolean }[] = [];
      guest.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { t: string; ok?: boolean };
        if (msg.t === 'crowdAck') acks.push({ ok: msg.ok === true });
      });

      await vi.waitFor(() =>
        expect(vjCrowd.some((c) => c.styleVotes.some((v) => v.id === 'bloom'))).toBe(true),
      );

      guest.send(JSON.stringify({ t: 'votePhrase', guestId: 'guest-alpha1', kind: 'style', id: 'bloom' }));
      await vi.waitFor(() => expect(acks).toHaveLength(1));
      expect(acks[0].ok).toBe(true);

      guest.send(JSON.stringify({ t: 'votePhrase', guestId: 'guest-beta22', kind: 'style', id: 'bloom' }));
      await vi.waitFor(() => expect(acks).toHaveLength(2));
      expect(acks[1].ok).toBe(false);

      // The first vote stands: one vote, not two.
      await vi.waitFor(() =>
        expect(vjCrowd.some((c) => c.styleVotes.some((v) => v.id === 'bloom' && v.votes === 1))).toBe(true),
      );
      const last = vjCrowd[vjCrowd.length - 1];
      expect(last.styleVotes.find((v) => v.id === 'bloom')?.votes).toBe(1);
    } finally {
      for (const ws of sockets) ws.close();
      await bridge.close();
    }
  }, 15_000);
});
