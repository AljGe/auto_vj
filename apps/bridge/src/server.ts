import { timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import osc from 'osc';
import { WebSocketServer, WebSocket } from 'ws';
import { parseBridgeMessage, type BridgeMessage } from './messages.js';
import { OscMap } from './oscMap.js';
import { detectWled, WledController, type WledTarget } from './wled.js';
import { discoverWled, pickWledDevice, type WledDeviceInfo } from './discover.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.f32': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

const CROSS_ORIGIN_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

export const DEFAULT_HOST = '127.0.0.1';
/** Largest WebSocket message accepted; real messages are a few hundred bytes. */
export const MAX_PAYLOAD_BYTES = 16 * 1024;
const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const DEV_PORTS = [5173, 4173];
const LOG_INTERVAL_MS = 5000;

/** A WLED target; the controller and the CLI share one shape. */
export type WledOptions = WledTarget;

export interface BridgeOptions {
  /** Interface to listen on; loopback unless set. */
  host?: string;
  port?: number;
  oscHost?: string;
  oscPort?: number;
  staticDir?: string | null;
  /** Extra origins allowed to open the WebSocket, e.g. `https://vj.example`. */
  allowedOrigins?: string[];
  /** When set, the WebSocket URL must carry `?token=<value>`. */
  token?: string;
  /** When set, the show is also rendered to a WLED bar over UDP realtime. */
  wled?: WledOptions;
  /** Called when the WLED target changes at runtime, so the caller can persist it. */
  onWledChange?: (target: WledTarget | null) => void;
}

export interface Bridge {
  host: string;
  port: number;
  close(): Promise<void>;
}

export function defaultStaticDir(): string {
  return fileURLToPath(new URL('../../web/dist/', import.meta.url));
}

export function isLoopbackHost(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  return name === 'localhost' || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);
}

/** True when a discovered device is the one a lost target described. */
function sameWledIdentity(device: WledDeviceInfo, lost: WledTarget): boolean {
  if (lost.mac) return device.mac?.toLowerCase() === lost.mac.toLowerCase();
  if (lost.name) return device.name === lost.name;
  return true;
}

/** True when `filePath` is `root` itself or lies below it. */
export function isInside(root: string, filePath: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(filePath));
  // A name that merely begins with two dots ("..notes") is still inside.
  const escapes = relative === '..' || relative.startsWith(`..${path.sep}`);
  return !escapes && !path.isAbsolute(relative);
}

/**
 * Maps a request target to a file below `root`. Returns the HTTP status to
 * answer with when the target is malformed (400) or escapes the root (403).
 */
export function resolveStaticPath(root: string, requestUrl: string): string | 400 | 403 {
  const rawPath = requestUrl.split(/[?#]/, 1)[0];
  if (!rawPath.startsWith('/')) return 400;
  let pathname: string;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return 400;
  }
  if (pathname.includes('\0')) return 400;
  const relative = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  const filePath = path.resolve(root, `.${relative}`);
  return isInside(root, filePath) ? filePath : 403;
}

function normalizeOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    return url.origin === 'null' ? null : url.origin;
  } catch {
    return null;
  }
}

/** The origins a browser page may have when it opens the bridge WebSocket. */
export function allowedOrigins(host: string, port: number, extra: string[] = []): Set<string> {
  const names = new Set(LOOPBACK_NAMES);
  if (!isLoopbackHost(host)) {
    const bare = host.replace(/^\[|\]$/g, '');
    if (bare === '0.0.0.0' || bare === '::') {
      names.add(os.hostname().toLowerCase());
      for (const addresses of Object.values(os.networkInterfaces())) {
        for (const address of addresses ?? []) {
          // Zoned link-local addresses never appear in an Origin header.
          if (address.address.includes('%')) continue;
          names.add(address.family === 'IPv6' ? `[${address.address}]` : address.address);
        }
      }
    } else {
      names.add(bare.includes(':') ? `[${bare}]` : bare.toLowerCase());
    }
  }
  const origins = new Set<string>();
  for (const name of names) {
    for (const p of [port, ...DEV_PORTS]) {
      const origin = normalizeOrigin(`http://${name}:${p}`);
      if (origin) origins.add(origin);
    }
  }
  for (const value of extra) {
    const origin = normalizeOrigin(value);
    if (!origin) throw new Error(`invalid origin: ${value}`);
    origins.add(origin);
  }
  return origins;
}

function tokenMatches(expected: string, given: string | null): boolean {
  if (given === null) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Logs at most once per interval so a noisy peer cannot flood the terminal. */
function throttledLog(): (message: string) => void {
  let last = -Infinity;
  let skipped = 0;
  return (message) => {
    const now = performance.now();
    if (now - last < LOG_INTERVAL_MS) {
      skipped += 1;
      return;
    }
    console.log(skipped > 0 ? `${message} (+${skipped} similar)` : message);
    last = now;
    skipped = 0;
  };
}

export async function startBridge(options: BridgeOptions = {}): Promise<Bridge> {
  const staticDir = options.staticDir === undefined ? defaultStaticDir() : options.staticDir;
  const host = options.host ?? DEFAULT_HOST;
  const target = { host: options.oscHost ?? '127.0.0.1', port: options.oscPort ?? 9000 };
  const token = options.token || null;
  const log = throttledLog();

  const udp = new osc.UDPPort({
    // A socket bound to loopback cannot reach another machine.
    localAddress: isLoopbackHost(target.host) ? '127.0.0.1' : '0.0.0.0',
    localPort: 0,
    remoteAddress: target.host,
    remotePort: target.port,
    metadata: true,
  });
  let udpReady = false;
  const udpOpened = Promise.withResolvers<void>();
  // Without a listener an 'error' from the port (unreachable target, a send
  // while closed, a stray malformed packet) would be thrown and end the show.
  udp.on('error', (...args: never[]) => {
    const err = args[0] as unknown;
    const message = err instanceof Error ? err.message : String(err);
    if (!udpReady) udpOpened.reject(new Error(`OSC socket: ${message}`));
    else log(`bridge: OSC error: ${message}`);
  });
  udp.on('ready', () => {
    udpReady = true;
    udpOpened.resolve();
  });
  udp.open();
  await udpOpened.promise;

  const sendOsc = (address: string, args: { type: string; value: number | string }[]): void => {
    if (!udpReady) return;
    try {
      udp.send({ address, args });
    } catch (err) {
      log(`bridge: OSC send failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const oscMap = new OscMap({ send: sendOsc });
  let recovering = false;
  const wled = new WledController({
    log,
    onUnreachable: (lost) => void recoverWled(lost),
  });
  if (options.wled) wled.setTarget(options.wled);

  /** Re-discovers a bar that stopped answering, matching it by MAC or name. */
  async function recoverWled(lost: WledTarget): Promise<void> {
    if (recovering) return;
    recovering = true;
    try {
      const devices = await discoverWled({ include: [lost.host] });
      const picked = pickWledDevice(devices, lost);
      if (!picked || !sameWledIdentity(picked, lost)) {
        log(`bridge: WLED ${lost.host} unreachable; no replacement found`);
        return;
      }
      const detected = await detectWled(picked.host, 80);
      if (!detected) return;
      const target: WledTarget = {
        host: picked.host,
        httpPort: 80,
        port: detected.udpPort,
        leds: detected.leds,
        ...(detected.mac ? { mac: detected.mac } : {}),
        ...(detected.name ? { name: detected.name } : {}),
        ...(lost.fps !== undefined ? { fps: lost.fps } : {}),
      };
      wled.setTarget(target);
      options.onWledChange?.(target);
      log(`bridge: WLED recovered at ${target.host} (${target.leds} LEDs)`);
    } finally {
      recovering = false;
    }
  }

  let origins = new Set<string>();

  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.end(JSON.stringify(body));
  };

  const readJson = async (req: http.IncomingMessage): Promise<Record<string, unknown>> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > 4096) throw new Error('body too large');
      chunks.push(buf);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('body must be an object');
    }
    return parsed as Record<string, unknown>;
  };

  const handleWledApi = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
  ): Promise<void> => {
    if (url.pathname === '/api/wled' && req.method === 'GET') {
      const health = wled.health;
      const deviceBrightness = health.reachable === false ? null : await wled.deviceBrightness();
      return json(res, 200, {
        target: wled.current,
        packets: wled.packets,
        deviceBrightness,
        reachable: health.reachable,
        lastSeenAt: health.lastSeenAt,
      });
    }
    if (url.pathname === '/api/wled' && req.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = await readJson(req);
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'bad body' });
      }
      const host = typeof body.host === 'string' ? body.host.trim() : '';
      if (!host) return json(res, 400, { error: 'host required' });
      const httpPort = typeof body.httpPort === 'number' && body.httpPort > 0 ? Math.floor(body.httpPort) : 80;
      const detected = await detectWled(host, httpPort);
      const leds =
        typeof body.leds === 'number' && body.leds > 0 ? Math.floor(body.leds) : (detected?.leds ?? 30);
      const port =
        typeof body.udpPort === 'number' && body.udpPort > 0
          ? Math.floor(body.udpPort)
          : (detected?.udpPort ?? 21324);
      const fps = typeof body.fps === 'number' && body.fps > 0 ? Math.floor(body.fps) : undefined;
      const target: WledTarget = {
        host,
        httpPort,
        port,
        leds,
        ...(detected?.mac ? { mac: detected.mac } : {}),
        ...(detected?.name ? { name: detected.name } : {}),
        ...(fps !== undefined ? { fps } : {}),
      };
      wled.setTarget(target);
      options.onWledChange?.(target);
      return json(res, 200, { target, detected: detected !== null });
    }
    if (url.pathname === '/api/wled' && req.method === 'DELETE') {
      wled.setTarget(null);
      options.onWledChange?.(null);
      return json(res, 200, { target: null });
    }
    if (url.pathname === '/api/wled/brightness' && req.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = await readJson(req);
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'bad body' });
      }
      const brightness = typeof body.brightness === 'number' ? body.brightness : NaN;
      if (!Number.isFinite(brightness)) return json(res, 400, { error: 'brightness required' });
      const value = Math.min(1, Math.max(0, brightness));
      const ok = await wled.setDeviceBrightness(value);
      return json(res, ok ? 200 : 502, { brightness: value, ok });
    }
    if (url.pathname === '/api/wled/discover' && req.method === 'GET') {
      const devices = await discoverWled({ include: wled.current ? [wled.current.host] : [] });
      return json(res, 200, { devices });
    }
    return json(res, 404, { error: 'not found' });
  };

  const serve = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    for (const [key, value] of Object.entries(CROSS_ORIGIN_HEADERS)) res.setHeader(key, value);
    const origin = req.headers.origin;
    if (origin && origins.has(normalizeOrigin(origin) ?? '')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    const pathname = (req.url ?? '/').split(/[?#]/, 1)[0];
    if (pathname.startsWith('/api/wled')) {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        return json(res, 400, { error: 'bad request' });
      }
      if (token && !tokenMatches(token, url.searchParams.get('token'))) {
        return json(res, 401, { error: 'unauthorized' });
      }
      return handleWledApi(req, res, url);
    }
    const reply = (status: number, body: string): void => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return reply(405, 'method not allowed');
    }
    if (!staticDir) return reply(404, 'static files disabled');
    const filePath = resolveStaticPath(staticDir, req.url ?? '/');
    if (filePath === 400) return reply(400, 'bad request');
    if (filePath === 403) return reply(403, 'forbidden');
    let st: Stats;
    try {
      st = await stat(filePath);
    } catch {
      return reply(404, 'not found');
    }
    if (!st.isFile()) return reply(404, 'not found');
    const etag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
    // Vite content-hashes everything under assets/, so those never change.
    const relative = path.relative(staticDir, filePath);
    const cacheControl = path.extname(filePath) === '.html'
      ? 'no-cache'
      : relative.startsWith(`assets${path.sep}`)
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', cacheControl);
    const inm = req.headers['if-none-match'];
    if (inm !== undefined) {
      const tags = inm.split(',').map((tag) => tag.trim());
      if (tags.includes('*') || tags.includes(etag)) {
        res.statusCode = 304;
        res.end();
        return;
      }
    }
    res.setHeader('Content-Type', MIME[path.extname(filePath)] ?? 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    // One byte range, as a media element or a resumable download asks for it.
    // Multi-range requests fall back to the whole file, which is legal.
    const range = req.headers.range;
    let start = 0;
    let end = st.size - 1;
    let partial = false;
    if (range !== undefined && st.size > 0) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m && (m[1] !== '' || m[2] !== '')) {
        if (m[1] === '') {
          const suffix = Number(m[2]);
          if (suffix > 0) {
            start = Math.max(0, st.size - suffix);
            partial = true;
          }
        } else {
          start = Number(m[1]);
          end = m[2] === '' ? st.size - 1 : Math.min(Number(m[2]), st.size - 1);
          partial = start <= end;
        }
        if (!partial || start >= st.size) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${st.size}`);
          res.end();
          return;
        }
      }
    }
    const length = end - start + 1;
    res.setHeader('Content-Length', String(length));
    if (partial) {
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`);
    }
    if (req.method === 'HEAD') {
      if (!partial) res.statusCode = 200;
      res.end();
      return;
    }
    const stream = createReadStream(filePath, partial ? { start, end } : undefined);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) {
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.removeHeader('Cache-Control');
        reply(404, 'not found');
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  };

  const server = http.createServer((req, res) => {
    serve(req, res).catch((err: unknown) => {
      log(`bridge: request failed: ${err instanceof Error ? err.message : String(err)}`);
      try {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      } catch {
        res.destroy();
      }
    });
  });

  const listening = Promise.withResolvers<void>();
  let isListening = false;
  server.on('error', (err) => {
    if (!isListening) listening.reject(err);
    else log(`bridge: server error: ${err.message}`);
  });
  server.listen(options.port ?? 8787, host, () => {
    isListening = true;
    listening.resolve();
  });
  let port: number;
  try {
    await listening.promise;
    port = (server.address() as AddressInfo).port;
    origins = allowedOrigins(host, port, options.allowedOrigins);
  } catch (err) {
    udpReady = false;
    udp.close();
    wled.close();
    if (isListening) server.close();
    throw err;
  }
  const loopbackOnly = isLoopbackHost(host);

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_PAYLOAD_BYTES,
    verifyClient: (info, done) => {
      let given: string | null = null;
      try {
        given = new URL(info.req.url ?? '/', 'http://localhost').searchParams.get('token');
      } catch {
        // An unparsable target carries no token.
      }
      if (token && !tokenMatches(token, given)) {
        log(`bridge: rejected WebSocket without a valid token from ${info.req.socket.remoteAddress}`);
        return done(false, 401, 'Unauthorized');
      }
      // Browsers always send Origin; other clients are trusted only when the
      // bridge is unreachable from the network or they hold the token.
      const allowed = info.origin
        ? origins.has(normalizeOrigin(info.origin) ?? '')
        : loopbackOnly || token !== null;
      if (!allowed) {
        log(`bridge: rejected WebSocket from origin ${JSON.stringify(info.origin ?? null)}`);
        return done(false, 403, 'Forbidden');
      }
      done(true);
    },
  });
  // The WebSocket server re-emits the HTTP server's errors.
  wss.on('error', (err) => log(`bridge: WebSocket server error: ${err.message}`));
  wss.on('connection', (ws) => {
    // Oversized or malformed frames surface here; unhandled they would throw.
    ws.on('error', (err) => log(`bridge: WebSocket error: ${err.message}`));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = data.toString();
      let msg: BridgeMessage;
      try {
        msg = parseBridgeMessage(text);
      } catch {
        log('bridge: ignoring invalid message');
        return;
      }
      const now = performance.now();
      try {
        oscMap.handle(msg, now);
        wled.handle(msg, now);
      } catch (err) {
        log(`bridge: message failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      for (const client of wss.clients) {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(text, (err) => {
            if (err) log(`bridge: relay failed: ${err.message}`);
          });
        }
      }
    });
  });

  const phaseTimer = setInterval(() => {
    const phase = oscMap.phase(performance.now());
    if (phase !== null) sendOsc('/autovj/phase', [{ type: 'f', value: phase }]);
  }, 20);
  phaseTimer.unref?.();

  return {
    host,
    port,
    async close() {
      clearInterval(phaseTimer);
      oscMap.close();
      wled.close();
      for (const client of wss.clients) client.terminate();
      const wssClosed = Promise.withResolvers<void>();
      wss.close(() => wssClosed.resolve());
      await wssClosed.promise;
      const serverClosed = Promise.withResolvers<void>();
      server.close(() => serverClosed.resolve());
      server.closeAllConnections();
      await serverClosed.promise;
      udpReady = false;
      udp.close();
    },
  };
}
