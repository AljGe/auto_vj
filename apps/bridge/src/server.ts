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
import { CrowdEngine, type CrowdHostTrigger, type CrowdSettings } from './crowd.js';
import { detectLanIpv4, generateSessionPin } from './lan.js';
import { parseBridgeMessage, type BridgeMessage } from './messages.js';
import { OscMap } from './oscMap.js';
import { encodeQr } from './qr.js';
import { startQuickTunnel, type QuickTunnel, type QuickTunnelOptions } from './tunnel.js';
import {
  defaultRigForHardware,
  detectWled,
  MAX_WLED_LEDS,
  normalizeRigConfig,
  WledController,
  type WledTarget,
} from './wled.js';
import { discoverWled, pickWledDevice, type WledDeviceInfo } from './discover.js';

/** Tunnel options accepted by the bridge; the local target is derived from the listening port. */
export type BridgeTunnelOptions = Omit<QuickTunnelOptions, 'target'>;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.f32': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.mp4': 'video/mp4',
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
/** Largest WebSocket message accepted on `/ws`; real messages are a few hundred bytes. */
export const MAX_PAYLOAD_BYTES = 16 * 1024;
/** Largest control-plane message on `/ws/host` and `/ws/vj` (scene catalog, SVG/shader import). */
export const MAX_CONTROL_PAYLOAD_BYTES = 512 * 1024;
/** A client that stops reading is dropped once this much is queued for it. */
const MAX_BUFFERED_BYTES = 1 << 20;
/** How often a silent peer is pinged; two missed intervals drop it. */
const HEARTBEAT_MS = 30_000;
const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];
const DEV_PORTS = [5173, 4173];
const LOG_INTERVAL_MS = 5000;

/** A WLED target; the controller and the CLI share one shape. */
export type WledOptions = WledTarget;

export interface SessionInfo {
  lanHost: string | null;
  port: number;
  vjUrl: string;
  crowdUrl: string;
  /** Public tunnel origin when `--tunnel` or `--public-url` is active. */
  tunnelUrl: string | null;
  vjQrRows: string[];
  crowdQrRows: string[];
  hostConnected: boolean;
  vjCount: number;
  crowdCount: number;
}

export interface BridgeOptions {
  /** Interface to listen on; loopback unless set. */
  host?: string;
  port?: number;
  oscHost?: string;
  oscPort?: number;
  staticDir?: string | null;
  /** Extra origins allowed to open the WebSocket, e.g. `https://vj.example`. */
  allowedOrigins?: string[];
  /** When set, `/ws` and `/api/wled` require `?token=<value>`, and it is also used for `/ws/vj`. */
  token?: string;
  /** Explicit PIN/token for `/ws/vj` (defaults to `token`, else an auto-generated 6-digit PIN). */
  vjToken?: string;
  /** Optional JSON file where approved crowd doodles, bans and settings persist across restarts. */
  sessionFile?: string | null;
  /** Start a Cloudflare quick tunnel and point the crowd QR at its public URL. */
  tunnel?: BridgeTunnelOptions;
  /** Fixed public origin for the crowd page (e.g. a named Cloudflare tunnel); skips the quick tunnel. */
  publicUrl?: string;
  /** When set, the show is also rendered to a WLED bar over UDP realtime. */
  wled?: WledOptions;
  /** Called when the WLED target changes at runtime, so the caller can persist it. */
  onWledChange?: (target: WledTarget | null) => void;
  /** Dead-peer ping interval; tests shorten it. */
  heartbeatMs?: number;
}

export interface Bridge {
  host: string;
  port: number;
  vjToken: string;
  lanHost: string | null;
  vjUrl: string;
  crowdUrl: string;
  /** Public tunnel origin when `--tunnel` or `--public-url` is active. */
  tunnelUrl: string | null;
  close(): Promise<void>;
}

export function defaultStaticDir(): string {
  return fileURLToPath(new URL('../../web/dist/', import.meta.url));
}

export function isLoopbackHost(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  return name === 'localhost' || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);
}

export function isLoopbackRemote(req: http.IncomingMessage): boolean {
  const remote = req.socket.remoteAddress ?? '';
  const bare = remote.startsWith('::ffff:') ? remote.slice(7) : remote;
  return isLoopbackHost(bare);
}

/** A DNS name or IPv4 literal: no port, path, credentials or IPv6 brackets. */
const WLED_HOST = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** True when `host` is a bare hostname or IPv4 address the bridge may dial. */
export function validWledHost(host: string): boolean {
  return (
    host.length > 0 &&
    host.length <= 253 &&
    !host.includes(':') &&
    !host.includes('/') &&
    !host.includes('\\') &&
    !host.includes('@') &&
    WLED_HOST.test(host)
  );
}

function rejectUpgrade(socket: import('node:stream').Duplex, status: number, message: string): void {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** True when a discovered device is the one a lost target described. */
export function sameWledIdentity(device: WledDeviceInfo, lost: WledTarget): boolean {
  if (lost.mac) {
    if (device.mac !== undefined) return device.mac.toLowerCase() === lost.mac.toLowerCase();
    // A device that omits its MAC is matched by name, then by the address it answered on.
    if (lost.name && device.name) return device.name === lost.name;
    return device.host === lost.host;
  }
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
  const vjToken = options.vjToken || token || generateSessionPin();
  const crowd = new CrowdEngine({ sessionFile: options.sessionFile ?? null });
  await crowd.load();
  const log = throttledLog();
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  let publicTunnelUrl: string | null = null;
  if (options.publicUrl) {
    try {
      const parsed = new URL(options.publicUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('must be http(s)');
      publicTunnelUrl = parsed.origin;
    } catch (err) {
      throw new Error(`invalid publicUrl: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Sends unless the peer is gone or has stopped reading; a stalled peer is dropped. */
  const sendSafe = (client: WebSocket, text: string): void => {
    if (client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.terminate();
      return;
    }
    client.send(text, (err) => {
      if (err) log(`bridge: relay failed: ${err.message}`);
    });
  };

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
      const detected = await detectWled(picked.host, lost.httpPort);
      if (!detected) return;
      const autoRig =
        lost.rig ??
        (detected.rgbw || (detected.buses && detected.buses.length >= 2)
          ? defaultRigForHardware(detected.leds, Boolean(detected.rgbw), detected.buses)
          : undefined);
      const target: WledTarget = {
        host: picked.host,
        httpPort: lost.httpPort ?? 80,
        port: detected.udpPort,
        leds: detected.leds,
        ...(detected.mac ? { mac: detected.mac } : {}),
        ...(detected.name ? { name: detected.name } : {}),
        ...(lost.fps !== undefined ? { fps: lost.fps } : {}),
        ...(detected.rgbw !== undefined ? { rgbw: detected.rgbw } : lost.rgbw !== undefined ? { rgbw: lost.rgbw } : {}),
        ...(detected.autoWhiteMode !== undefined
          ? { autoWhiteMode: detected.autoWhiteMode }
          : lost.autoWhiteMode !== undefined
            ? { autoWhiteMode: lost.autoWhiteMode }
            : {}),
        ...(detected.maxPowerMa !== undefined
          ? { maxPowerMa: detected.maxPowerMa }
          : lost.maxPowerMa !== undefined
            ? { maxPowerMa: lost.maxPowerMa }
            : {}),
        ...(detected.ledMa !== undefined
          ? { ledMa: detected.ledMa }
          : lost.ledMa !== undefined
            ? { ledMa: lost.ledMa }
            : {}),
        ...(autoRig ? { rig: autoRig } : {}),
      };
      wled.setTarget(target);
      options.onWledChange?.(target);
      log(`bridge: WLED recovered at ${target.host} (${target.leds} LEDs)`);
    } finally {
      recovering = false;
    }
  }

  let origins = new Set<string>();
  let port = 0;
  let lanHost: string | null = null;
  let vjUrl = '';
  let crowdUrl = '';
  let tunnelUrl: string | null = null;
  let tunnel: QuickTunnel | null = null;
  let vjQrRows: string[] = [];
  let crowdQrRows: string[] = [];
  let lastHostState: string | null = null;
  let hostWss!: WebSocketServer;
  let vjWss!: WebSocketServer;
  let crowdWss!: WebSocketServer;

  const sessionInfo = (): SessionInfo => ({
    lanHost,
    port,
    vjUrl,
    crowdUrl,
    tunnelUrl,
    vjQrRows,
    crowdQrRows,
    hostConnected: hostWss ? hostWss.clients.size > 0 : false,
    vjCount: vjWss ? vjWss.clients.size : 0,
    crowdCount: crowdWss ? crowdWss.clients.size : 0,
  });

  const tunnelHostname = (): string | null => {
    if (!tunnelUrl) return null;
    try {
      return new URL(tunnelUrl).hostname.toLowerCase();
    } catch {
      return null;
    }
  };

  /** True when a request arrived through the public tunnel. */
  function isTunnelRequest(req: http.IncomingMessage): boolean {
    if (!tunnelUrl) return false;
    if (req.headers['cf-ray'] || req.headers['cf-connecting-ip'] || req.headers['cf-visitor']) return true;
    const hostname = tunnelHostname();
    if (!hostname) return false;
    const hostHeader = req.headers.host?.toLowerCase().replace(/:\d+$/, '') ?? '';
    if (hostHeader === hostname) return true;
    const forwarded = req.headers['x-forwarded-host'];
    if (typeof forwarded === 'string') {
      const first = forwarded.split(',')[0]?.trim().toLowerCase().replace(/:\d+$/, '') ?? '';
      if (first === hostname) return true;
    }
    return false;
  }

  /** Client address for rate limits; Cloudflare's connecting IP when behind the tunnel. */
  function clientIp(req: http.IncomingMessage): string {
    if (isTunnelRequest(req)) {
      const cf = req.headers['cf-connecting-ip'];
      if (typeof cf === 'string' && cf.trim()) return cf.trim();
    }
    return req.socket.remoteAddress ?? '';
  }

  /** Normalized pathname for tunnel allow-listing (decodes and resolves dot segments). */
  function tunnelPathname(rawUrl: string): string | null {
    const raw = rawUrl.split(/[?#]/, 1)[0];
    if (!raw.startsWith('/')) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (decoded.includes('\0')) return null;
    const normalized = path.posix.normalize(decoded);
    return normalized.startsWith('/') ? normalized : `/${normalized}`;
  }

  /** The only HTTP routes the public tunnel may reach: the guest pad and its assets. */
  function tunnelAllowedHttp(pathname: string, method: string | undefined): boolean {
    if (method !== 'GET' && method !== 'HEAD') return false;
    if (pathname === '/play' || pathname === '/play/' || pathname === '/play.html') return true;
    if (pathname.startsWith('/assets/')) return true;
    return pathname === '/favicon.ico';
  }

  const STATIC_ALIASES: Record<string, string> = {
    '/vj': '/vj.html',
    '/vj/': '/vj.html',
    '/stage': '/stage.html',
    '/stage/': '/stage.html',
    '/play': '/play.html',
    '/play/': '/play.html',
  };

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
      if (!validWledHost(host)) return json(res, 400, { error: 'invalid host' });
      if (
        body.leds !== undefined &&
        (typeof body.leds !== 'number' || !Number.isFinite(body.leds) || body.leds < 1 || body.leds > MAX_WLED_LEDS)
      ) {
        return json(res, 400, { error: `leds must be 1..${MAX_WLED_LEDS}` });
      }
      if (
        body.httpPort !== undefined &&
        (typeof body.httpPort !== 'number' ||
          !Number.isInteger(body.httpPort) ||
          body.httpPort < 1 ||
          body.httpPort > 65535)
      ) {
        return json(res, 400, { error: 'httpPort must be an integer 1..65535' });
      }
      if (
        body.udpPort !== undefined &&
        (typeof body.udpPort !== 'number' ||
          !Number.isInteger(body.udpPort) ||
          body.udpPort < 1 ||
          body.udpPort > 65535)
      ) {
        return json(res, 400, { error: 'udpPort must be an integer 1..65535' });
      }
      if (
        body.fps !== undefined &&
        (typeof body.fps !== 'number' || !Number.isInteger(body.fps) || body.fps < 1 || body.fps > 60)
      ) {
        return json(res, 400, { error: 'fps must be an integer 1..60' });
      }
      const httpPort = typeof body.httpPort === 'number' ? body.httpPort : 80;
      const detected = await detectWled(host, httpPort);
      const leds =
        typeof body.leds === 'number'
          ? Math.floor(body.leds)
          : Math.min(MAX_WLED_LEDS, Math.max(1, detected?.leds ?? 30));
      const port = typeof body.udpPort === 'number' ? body.udpPort : (detected?.udpPort ?? 21324);
      const fps = typeof body.fps === 'number' ? body.fps : undefined;
      const rgbw = typeof body.rgbw === 'boolean' ? body.rgbw : detected?.rgbw;
      const autoWhiteMode =
        typeof body.autoWhiteMode === 'number' && Number.isInteger(body.autoWhiteMode)
          ? body.autoWhiteMode
          : detected?.autoWhiteMode;
      const maxPowerMa =
        typeof body.maxPowerMa === 'number' && Number.isFinite(body.maxPowerMa) && body.maxPowerMa > 0
          ? Math.floor(body.maxPowerMa)
          : detected?.maxPowerMa;
      const ledMa =
        typeof body.ledMa === 'number' && Number.isFinite(body.ledMa) && body.ledMa > 0
          ? Math.floor(body.ledMa)
          : detected?.ledMa;
      const requestedRig = body.rig !== undefined ? normalizeRigConfig(body.rig, leds) : null;
      const autoRig =
        requestedRig ??
        (rgbw || (detected?.buses && detected.buses.length >= 2)
          ? defaultRigForHardware(leds, Boolean(rgbw), detected?.buses)
          : undefined);
      const target: WledTarget = {
        host,
        httpPort,
        port,
        leds,
        ...(detected?.mac ? { mac: detected.mac } : {}),
        ...(detected?.name ? { name: detected.name } : {}),
        ...(fps !== undefined ? { fps } : {}),
        ...(rgbw !== undefined ? { rgbw } : {}),
        ...(autoWhiteMode !== undefined ? { autoWhiteMode } : {}),
        ...(maxPowerMa !== undefined ? { maxPowerMa } : {}),
        ...(ledMa !== undefined ? { ledMa } : {}),
        ...(autoRig ? { rig: autoRig } : {}),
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
    if (url.pathname === '/api/wled/rig' && req.method === 'POST') {
      if (!wled.current) return json(res, 404, { error: 'no WLED target connected' });
      let body: Record<string, unknown>;
      try {
        body = await readJson(req);
      } catch (err) {
        return json(res, 400, { error: err instanceof Error ? err.message : 'bad body' });
      }
      const rig = normalizeRigConfig(body.rig ?? body, wled.current.leds);
      if (!rig) return json(res, 400, { error: 'invalid rig config' });
      const updated = wled.setRig(rig);
      if (!updated) return json(res, 500, { error: 'could not update rig' });
      options.onWledChange?.(updated);
      return json(res, 200, { target: updated });
    }
    if (url.pathname === '/api/wled/test' && req.method === 'POST') {
      if (!wled.current) return json(res, 404, { error: 'no WLED target connected' });
      let durationMs = 6000;
      try {
        const body = await readJson(req);
        if (typeof body.durationMs === 'number' && Number.isFinite(body.durationMs)) {
          durationMs = body.durationMs;
        }
      } catch {
        // Empty body defaults to 6000 ms.
      }
      const ok = wled.triggerZoneTest(durationMs);
      return json(res, ok ? 200 : 500, { ok });
    }
    if (url.pathname === '/api/wled/presets' && req.method === 'POST') {
      if (!wled.current) return json(res, 404, { error: 'no WLED target connected' });
      let activatePreset = 2;
      try {
        const body = await readJson(req);
        if (typeof body.activatePreset === 'number' && Number.isInteger(body.activatePreset)) {
          activatePreset = body.activatePreset;
        }
      } catch {
        // Empty body defaults to activating Preset 2 (Party Idle).
      }
      const result = await wled.pushPartyPresets(activatePreset);
      return json(res, result.ok ? 200 : 502, result);
    }
    if (url.pathname === '/api/wled/discover' && req.method === 'GET') {
      const devices = await discoverWled({ include: wled.current ? [wled.current.host] : [] });
      return json(res, 200, { devices });
    }
    return json(res, 404, { error: 'not found' });
  };

  // A 6-digit PIN is guessable, so a peer that keeps failing is locked out for
  // a minute. The map is per bridge and pruned once it grows past a page of IPs.
  const AUTH_WINDOW_MS = 60_000;
  const AUTH_MAX_FAILURES = 10;
  const authFailures = new Map<string, { count: number; resetAt: number }>();
  const authBlocked = (ip: string, now = Date.now()): boolean => {
    const entry = authFailures.get(ip);
    return entry !== undefined && now < entry.resetAt && entry.count >= AUTH_MAX_FAILURES;
  };
  const noteAuthFailure = (ip: string, now = Date.now()): void => {
    const entry = authFailures.get(ip);
    if (!entry || now >= entry.resetAt) authFailures.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    else entry.count += 1;
    if (authFailures.size > 1024) {
      for (const [key, value] of authFailures) if (now >= value.resetAt) authFailures.delete(key);
    }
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
    if (isTunnelRequest(req)) {
      const publicPath = tunnelPathname(req.url ?? '/');
      if (!publicPath || !tunnelAllowedHttp(publicPath, req.method)) {
        return json(res, 404, { error: 'not found' });
      }
    }
    if (pathname === '/api/vj/auth' && req.method === 'GET') {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        return json(res, 400, { error: 'bad request' });
      }
      const ip = clientIp(req);
      if (authBlocked(ip)) return json(res, 429, { error: 'too many attempts' });
      const ok = tokenMatches(vjToken, url.searchParams.get('token'));
      if (ok) authFailures.delete(ip);
      return json(res, ok ? 200 : 401, { ok });
    }
    if (pathname === '/api/session' && req.method === 'GET') {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        return json(res, 400, { error: 'bad request' });
      }
      const given = url.searchParams.get('token');
      const tokenOk = token
        ? tokenMatches(token, given) || tokenMatches(vjToken, given)
        : tokenMatches(vjToken, given);
      const authorized = given !== null ? tokenOk : !token && isLoopbackRemote(req);
      if (!authorized) return json(res, 401, { error: 'unauthorized' });
      return json(res, 200, sessionInfo());
    }
    if (pathname.startsWith('/api/wled')) {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        return json(res, 400, { error: 'bad request' });
      }
      const given = url.searchParams.get('token');
      if (token && !tokenMatches(token, given) && !tokenMatches(vjToken, given)) {
        return json(res, 401, { error: 'unauthorized' });
      }
      if (!token && !isLoopbackRemote(req)) return json(res, 401, { error: 'unauthorized' });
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
    const aliasedUrl = STATIC_ALIASES[pathname] ?? (req.url ?? '/');
    const filePath = resolveStaticPath(staticDir, aliasedUrl);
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
  const bareHost = host.replace(/^\[|\]$/g, '');
  lanHost = loopbackOnly
    ? detectLanIpv4()
    : bareHost === '0.0.0.0' || bareHost === '::'
      ? detectLanIpv4()
      : bareHost;
  const publicHost = loopbackOnly
    ? 'localhost'
    : lanHost
      ? (lanHost.includes(':') ? `[${lanHost}]` : lanHost)
      : 'localhost';
  if (publicTunnelUrl) {
    tunnelUrl = publicTunnelUrl;
    log(`bridge: public crowd tunnel ${tunnelUrl}`);
  } else if (options.tunnel) {
    const tunnelTargetHost = loopbackOnly
      ? '127.0.0.1'
      : bareHost === '0.0.0.0'
        ? '127.0.0.1'
        : bareHost === '::'
          ? '[::1]'
          : bareHost.includes(':')
            ? `[${bareHost}]`
            : bareHost;
    try {
      tunnel = await startQuickTunnel({
        target: `http://${tunnelTargetHost}:${port}`,
        ...options.tunnel,
        log: options.tunnel.log ?? log,
      });
      tunnelUrl = tunnel.url;
      log(`bridge: public crowd tunnel ${tunnelUrl}`);
    } catch (err) {
      udpReady = false;
      udp.close();
      wled.close();
      server.close();
      server.closeAllConnections();
      throw err;
    }
  }
  vjUrl = `http://${publicHost}:${port}/vj/?token=${encodeURIComponent(vjToken)}`;
  crowdUrl = tunnelUrl ? `${tunnelUrl}/play` : `http://${publicHost}:${port}/play`;
  try {
    vjQrRows = encodeQr(vjUrl);
    crowdQrRows = encodeQr(crowdUrl);
  } catch {
    vjQrRows = [];
    crowdQrRows = [];
  }

  const broadcast = (clients: Set<WebSocket>, text: string, exclude?: WebSocket): void => {
    for (const client of clients) {
      if (client !== exclude) sendSafe(client, text);
    }
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  hostWss = new WebSocketServer({ noServer: true, maxPayload: MAX_CONTROL_PAYLOAD_BYTES });
  vjWss = new WebSocketServer({ noServer: true, maxPayload: MAX_CONTROL_PAYLOAD_BYTES });
  crowdWss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

  for (const s of [wss, hostWss, vjWss, crowdWss]) {
    s.on('error', (err) => log(`bridge: WebSocket server error: ${err.message}`));
  }

  // A peer that never answers a ping, or that stops reading, is dropped so a
  // dead tab cannot pin memory or stall the relay.
  const alive = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => {
    for (const s of [wss, hostWss, vjWss, crowdWss]) {
      for (const client of s.clients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        if (client.bufferedAmount > MAX_BUFFERED_BYTES || !alive.has(client)) {
          client.terminate();
          continue;
        }
        alive.delete(client);
        client.ping();
      }
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  server.on('upgrade', (req, socket, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return rejectUpgrade(socket, 400, 'Bad Request');
    }
    const given = url.searchParams.get('token');
    const originHeader = req.headers.origin;
    const originOk = !originHeader || origins.has(normalizeOrigin(originHeader) ?? '');

    if (isTunnelRequest(req)) {
      if (url.pathname === '/ws/crowd') {
        const tunnelOrigin = tunnelUrl ? new URL(tunnelUrl).origin : null;
        const tunnelOriginOk = !originHeader || (tunnelOrigin !== null && normalizeOrigin(originHeader) === tunnelOrigin);
        if (!tunnelOriginOk) return rejectUpgrade(socket, 403, 'Forbidden');
        return crowdWss.handleUpgrade(req, socket, head, (ws) => crowdWss.emit('connection', ws, req));
      }
      return rejectUpgrade(socket, 404, 'Not Found');
    }

    if (url.pathname === '/ws') {
      if (token && !tokenMatches(token, given)) {
        log(`bridge: rejected WebSocket without a valid token from ${req.socket.remoteAddress}`);
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }
      const allowed = originHeader ? originOk : loopbackOnly || token !== null;
      if (!allowed) {
        log(`bridge: rejected WebSocket from origin ${JSON.stringify(originHeader ?? null)}`);
        return rejectUpgrade(socket, 403, 'Forbidden');
      }
      return wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    }

    if (url.pathname === '/ws/host') {
      const hasToken = token ? tokenMatches(token, given) || tokenMatches(vjToken, given) : tokenMatches(vjToken, given);
      const local = isLoopbackRemote(req);
      if (token && !hasToken) return rejectUpgrade(socket, 401, 'Unauthorized');
      if (!local && !hasToken) {
        noteAuthFailure(clientIp(req));
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }
      if (originHeader && !originOk) return rejectUpgrade(socket, 403, 'Forbidden');
      return hostWss.handleUpgrade(req, socket, head, (ws) => hostWss.emit('connection', ws, req));
    }

    if (url.pathname === '/ws/vj') {
      const ip = clientIp(req);
      if (authBlocked(ip)) return rejectUpgrade(socket, 429, 'Too Many Requests');
      if (!tokenMatches(vjToken, given)) {
        noteAuthFailure(ip);
        log(`bridge: rejected /ws/vj without valid PIN from ${ip}`);
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }
      authFailures.delete(ip);
      if (originHeader && !originOk) {
        log(`bridge: rejected /ws/vj from origin ${JSON.stringify(originHeader)}`);
        return rejectUpgrade(socket, 403, 'Forbidden');
      }
      return vjWss.handleUpgrade(req, socket, head, (ws) => vjWss.emit('connection', ws, req));
    }

    if (url.pathname === '/ws/crowd') {
      if (originHeader && !originOk) return rejectUpgrade(socket, 403, 'Forbidden');
      return crowdWss.handleUpgrade(req, socket, head, (ws) => crowdWss.emit('connection', ws, req));
    }

    return rejectUpgrade(socket, 404, 'Not Found');
  });

  wss.on('connection', (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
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
      broadcast(wss.clients, text, ws);
    });
  });

  const broadcastSession = (): void => {
    const payload = JSON.stringify({ t: 'session', ...sessionInfo() });
    broadcast(vjWss.clients, payload);
  };

  const crowdGuests = new Map<WebSocket, string | null>();
  let crowdPushTimer: ReturnType<typeof setTimeout> | null = null;

  const pushCrowdToHost = (): void => {
    broadcast(hostWss.clients, JSON.stringify({ t: 'crowdSync', sync: crowd.buildHostSync() }));
  };

  const pushCrowdToVj = (): void => {
    broadcast(vjWss.clients, JSON.stringify({ t: 'vjCrowd', crowd: crowd.buildVjState(crowdWss.clients.size) }));
  };

  const pushCrowdToGuests = (): void => {
    const count = crowdWss.clients.size;
    for (const client of crowdWss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const guestId = crowdGuests.get(client) ?? null;
      sendSafe(client, JSON.stringify({ t: 'crowdState', state: crowd.buildGuestState(guestId, count) }));
    }
  };

  const scheduleCrowdGuestPush = (): void => {
    if (crowdPushTimer || crowdWss.clients.size === 0) return;
    crowdPushTimer = setTimeout(() => {
      crowdPushTimer = null;
      pushCrowdToGuests();
    }, 350);
    crowdPushTimer.unref?.();
  };

  const broadcastCrowdAll = (trigger?: CrowdHostTrigger): void => {
    if (trigger) broadcast(hostWss.clients, JSON.stringify(trigger));
    pushCrowdToHost();
    pushCrowdToVj();
    pushCrowdToGuests();
  };

  hostWss.on('connection', (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', (err) => log(`bridge: host socket error: ${err.message}`));
    broadcastSession();
    sendSafe(ws, JSON.stringify({ t: 'crowdSync', sync: crowd.buildHostSync() }));
    if (vjWss.clients.size > 0) sendSafe(ws, JSON.stringify({ t: 'vjSync' }));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = data.toString();
      let msg: BridgeMessage;
      try {
        msg = parseBridgeMessage(text);
      } catch {
        log('bridge: ignoring invalid host message');
        return;
      }
      if (msg.t === 'vjState') {
        lastHostState = text;
        broadcast(vjWss.clients, text);
      } else if (msg.t === 'vjTelemetry' || msg.t === 'vjResult') {
        broadcast(vjWss.clients, text);
        if (msg.t === 'vjTelemetry' && typeof msg.telemetry === 'object' && msg.telemetry !== null) {
          const tel = msg.telemetry as Record<string, unknown>;
          crowd.updateShowContext({
            bpm: typeof tel.bpm === 'number' ? tel.bpm : null,
            state: typeof tel.state === 'string' ? tel.state : null,
            world: tel.world === 'light' || tel.world === 'dark' ? tel.world : '',
            style: typeof tel.style === 'string' ? tel.style : '',
            palette: Array.isArray(tel.palette) ? (tel.palette as [number, number, number][]) : [],
          });
          scheduleCrowdGuestPush();
        }
      } else if (msg.t === 'crowdContext' && typeof msg.context === 'object' && msg.context !== null) {
        const ctx = msg.context as Record<string, unknown>;
        crowd.updateShowContext({
          ...(Array.isArray(ctx.stings) ? { stings: ctx.stings as Parameters<CrowdEngine['updateShowContext']>[0]['stings'] } : {}),
          ...(Array.isArray(ctx.styles) ? { styles: ctx.styles as Parameters<CrowdEngine['updateShowContext']>[0]['styles'] } : {}),
          ...(Array.isArray(ctx.transitions)
            ? { transitions: ctx.transitions as Parameters<CrowdEngine['updateShowContext']>[0]['transitions'] }
            : {}),
        });
        pushCrowdToVj();
        pushCrowdToGuests();
      } else if (msg.t === 'crowdConsumeVote') {
        const kind = msg.kind === 'style' || msg.kind === 'transition' ? msg.kind : 'all';
        crowd.clearVotes(kind);
        broadcastCrowdAll();
      }
    });
    ws.on('close', () => {
      if (hostWss.clients.size === 0) lastHostState = null;
      broadcastSession();
    });
  });

  vjWss.on('connection', (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', (err) => log(`bridge: VJ socket error: ${err.message}`));
    sendSafe(ws, JSON.stringify({ t: 'session', ...sessionInfo() }));
    sendSafe(ws, JSON.stringify({ t: 'vjCrowd', crowd: crowd.buildVjState(crowdWss.clients.size) }));
    if (lastHostState) sendSafe(ws, lastHostState);
    broadcast(hostWss.clients, JSON.stringify({ t: 'vjSync' }));
    broadcastSession();
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = data.toString();
      let msg: BridgeMessage;
      try {
        msg = parseBridgeMessage(text);
      } catch {
        return;
      }
      if (msg.t === 'ping') {
        sendSafe(ws, JSON.stringify({ t: 'pong', now: Date.now() }));
        return;
      }
      if (msg.t === 'vjCrowdCmd') {
        const action = typeof msg.action === 'string' ? msg.action : '';
        let trigger: CrowdHostTrigger | undefined;
        if (action === 'updateSettings' && typeof msg.patch === 'object' && msg.patch !== null) {
          crowd.updateSettings(msg.patch as Partial<CrowdSettings>);
        } else if (action === 'approve' && typeof msg.id === 'string') {
          trigger = crowd.approveItem(msg.id).trigger;
        } else if (action === 'fire' && typeof msg.id === 'string') {
          trigger = crowd.fireItem(msg.id).trigger;
        } else if (action === 'delete' && typeof msg.id === 'string') {
          crowd.deleteItem(msg.id);
        } else if (action === 'ban' && typeof msg.guestId === 'string') {
          crowd.banGuest(msg.guestId);
        } else if (action === 'clearVotes') {
          const kind =
            msg.kind === 'style' || msg.kind === 'transition' || msg.kind === 'stings' ? msg.kind : 'all';
          crowd.clearVotes(kind);
        } else if (action === 'resetSession') {
          crowd.resetSession();
        } else {
          return;
        }
        broadcastCrowdAll(trigger);
        return;
      }
      if (msg.t === 'vjCmd') {
        if (hostWss.clients.size === 0) {
          sendSafe(ws, JSON.stringify({ t: 'vjError', message: 'Host laptop is not connected' }));
          return;
        }
        broadcast(hostWss.clients, text);
      }
    });
    ws.on('close', () => broadcastSession());
  });

  crowdWss.on('connection', (ws, req) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', (err) => log(`bridge: crowd socket error: ${err.message}`));
    let initialGuest: string | null = null;
    try {
      initialGuest = new URL(req.url ?? '/', 'http://localhost').searchParams.get('guest');
    } catch {
      /* ignore */
    }
    crowdGuests.set(ws, initialGuest);
    sendSafe(ws, JSON.stringify({ t: 'crowdState', state: crowd.buildGuestState(initialGuest, crowdWss.clients.size) }));
    broadcastSession();
    pushCrowdToVj();
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg: BridgeMessage;
      try {
        msg = parseBridgeMessage(data.toString());
      } catch {
        return;
      }
      const ack = (ok: boolean, message?: string): void => {
        if (ws.readyState === WebSocket.OPEN) {
          sendSafe(ws, JSON.stringify({ t: 'crowdAck', ok, ...(message ? { message } : {}) }));
        }
      };
      // A connection keeps the guest it first announced: a second id would let
      // one socket vote as several guests.
      const bound = crowdGuests.get(ws) ?? null;
      const given = typeof msg.guestId === 'string' ? msg.guestId : null;
      if (given !== null && bound !== null && given !== bound) {
        ack(false, 'Session changed; reload the page');
        return;
      }
      const guestId = given ?? bound;
      if (given !== null && bound === null) crowdGuests.set(ws, given);

      switch (msg.t) {
        case 'hello':
          sendSafe(ws, JSON.stringify({ t: 'crowdState', state: crowd.buildGuestState(guestId, crowdWss.clients.size) }));
          break;
        case 'voteSting': {
          const res = crowd.voteSting(guestId, msg.stingId);
          ack(res.ok, res.error);
          if (res.ok) broadcastCrowdAll();
          break;
        }
        case 'triggerSting': {
          const res = crowd.triggerSting(guestId, msg.stingId);
          if (!res.ok) return ack(false, res.error);
          ack(true, 'Queued for next beat');
          broadcastCrowdAll(res.trigger);
          break;
        }
        case 'submitText': {
          const res = crowd.submitText(guestId, msg.text);
          if (!res.ok) return ack(false, res.error);
          ack(true, res.item.status === 'approved' ? 'Sent to screen' : 'Queued for VJ approval');
          broadcastCrowdAll(res.trigger);
          break;
        }
        case 'submitDoodle': {
          const res = crowd.submitDoodle(guestId, msg.strokes);
          if (!res.ok) return ack(false, res.error);
          ack(true, res.item.status === 'approved' ? 'Doodle live' : 'Doodle queued for VJ approval');
          broadcastCrowdAll(res.trigger);
          break;
        }
        case 'voteDoodle': {
          const res = crowd.voteDoodle(guestId, msg.doodleId);
          ack(res.ok, res.error);
          if (res.ok) broadcastCrowdAll();
          break;
        }
        case 'votePhrase': {
          const kind = msg.kind === 'transition' ? 'transition' : 'style';
          const res = crowd.votePhrase(guestId, kind, msg.id);
          ack(res.ok, res.error);
          if (res.ok) broadcastCrowdAll();
          break;
        }
        default:
          break;
      }
    });
    ws.on('close', () => {
      crowdGuests.delete(ws);
      broadcastSession();
      pushCrowdToVj();
    });
  });

  const phaseTimer = setInterval(() => {
    const phase = oscMap.phase(performance.now());
    if (phase !== null) sendOsc('/autovj/phase', [{ type: 'f', value: phase }]);
  }, 20);
  phaseTimer.unref?.();

  const closeWss = (s: WebSocketServer): Promise<void> => {
    for (const client of s.clients) client.terminate();
    const done = Promise.withResolvers<void>();
    s.close(() => done.resolve());
    return done.promise;
  };

  return {
    host,
    port,
    vjToken,
    lanHost,
    vjUrl,
    crowdUrl,
    tunnelUrl,
    async close() {
      clearInterval(phaseTimer);
      clearInterval(heartbeat);
      if (crowdPushTimer) clearTimeout(crowdPushTimer);
      await crowd.flushSave();
      oscMap.close();
      wled.close();
      await tunnel?.close();
      await Promise.all([closeWss(wss), closeWss(hostWss), closeWss(vjWss), closeWss(crowdWss)]);
      const serverClosed = Promise.withResolvers<void>();
      server.close(() => serverClosed.resolve());
      server.closeAllConnections();
      await serverClosed.promise;
      udpReady = false;
      udp.close();
    },
  };
}
