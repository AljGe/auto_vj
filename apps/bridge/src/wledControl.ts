/**
 * Choosing the WLED bar from the HUD: find controllers on the local network
 * (mDNS and a /24 sweep of `/json/info`) and switch the stream to one. A
 * device the HUD names must resolve to a private LAN address and answer as
 * WLED before any frame goes to it, so a page can never aim the bridge's UDP
 * at an arbitrary host.
 */

import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import type { Wled } from './wled.js';
import { MAX_LEDS } from './wled.js';

export interface WledDevice {
  /** IP address the device answered on. */
  host: string;
  name: string;
  leds: number;
  version: string;
  mac: string;
  rgbw: boolean;
}

export interface WledStatus {
  t: 'wled-status';
  /** Address frames go to; null when no device is set. */
  host: string | null;
  name: string;
  port: number;
  leds: number;
  brightness: number;
  gamma: number;
  /** Who chose the device: the bridge's command line or the HUD. */
  source: 'cli' | 'hud' | null;
  sending: boolean;
  scanning: boolean;
  error?: string;
}

export interface WledDevices {
  t: 'wled-devices';
  devices: WledDevice[];
}

const DDP_PORT = 4048;
const MAX_INFO_BYTES = 64 * 1024;
const MAX_DEVICES = 64;
const MAX_HOST_LENGTH = 253;
const SWEEP_TIMEOUT_MS = 700;
const SWEEP_CONCURRENCY = 64;
const MDNS_WAIT_MS = 1500;

/** True for a private, link-local or unique-local address: never loopback, never public. */
export function isLanAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1] : address;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (net.isIPv6(ip)) {
    const first = parseInt(ip.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}

/** Asks `address` for WLED's `/json/info`; the device, or null when it is not WLED or does not answer. */
export function probeWled(address: string, { port = 80, timeoutMs = 1500 } = {}): Promise<WledDevice | null> {
  return new Promise((resolve) => {
    const req = http.get(
      { host: address, port, path: '/json/info', timeout: timeoutMs, headers: { accept: 'application/json' } },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_INFO_BYTES) req.destroy();
          else chunks.push(chunk);
        });
        res.on('end', () => resolve(parseInfo(address, Buffer.concat(chunks).toString('utf8'))));
        res.on('error', () => resolve(null));
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

function parseInfo(host: string, text: string): WledDevice | null {
  let info: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    info = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (info.brand !== 'WLED') return null;
  const leds = (typeof info.leds === 'object' && info.leds !== null ? info.leds : {}) as Record<string, unknown>;
  const str = (v: unknown, max = 64): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, max) : '');
  const count = typeof leds.count === 'number' && Number.isFinite(leds.count) ? Math.round(leds.count) : 0;
  return {
    host,
    name: str(info.name) || 'WLED',
    leds: Math.max(0, Math.min(MAX_LEDS, count)),
    version: str(info.ver, 32),
    mac: str(info.mac, 32),
    rgbw: leds.rgbw === true || (typeof leds.lc === 'number' && (leds.lc & 0x02) !== 0),
  };
}

/** The other hosts of each private IPv4 network this machine is on, at most a /24 around each. */
export function sweepHosts(interfaces = os.networkInterfaces()): string[] {
  const hosts = new Set<string>();
  const own = new Set<string>();
  for (const addresses of Object.values(interfaces)) {
    for (const a of addresses ?? []) {
      if (a.family !== 'IPv4' || a.internal || !isLanAddress(a.address) || a.address.startsWith('169.254.')) continue;
      own.add(a.address);
      const prefix = a.address.split('.').slice(0, 3).join('.');
      for (let i = 1; i < 255; i++) hosts.add(`${prefix}.${i}`);
    }
  }
  for (const a of own) hosts.delete(a);
  return [...hosts];
}

/** An mDNS PTR question for `_wled._tcp.local`, asking for unicast answers. */
export function mdnsQuery(): Buffer {
  const labels = ['_wled', '_tcp', 'local'].map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]));
  const header = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, 12, 0x80, 1])]);
}

/** Senders of mDNS answers that mention `_wled`, collected for `waitMs`. */
function mdnsCandidates(waitMs = MDNS_WAIT_MS): Promise<string[]> {
  return new Promise((resolve) => {
    const found = new Set<string>();
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const done = (): void => {
      try {
        socket.close();
      } catch {
        // already closed
      }
      resolve([...found]);
    };
    socket.on('error', done);
    socket.on('message', (msg, rinfo) => {
      if (msg.includes('_wled') && isLanAddress(rinfo.address)) found.add(rinfo.address);
    });
    socket.bind(0, () => {
      socket.send(mdnsQuery(), 5353, '224.0.0.251', () => undefined);
      setTimeout(done, waitMs).unref?.();
    });
  });
}

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      out.push(await fn(item));
    }
  });
  await Promise.all(workers);
  return out;
}

/** WLED controllers on the local network, found by mDNS and by sweeping the /24 of each interface. */
export async function scanWled(): Promise<WledDevice[]> {
  const [fromMdns, fromSweep] = await Promise.all([
    mdnsCandidates().then((hosts) => Promise.all(hosts.map((h) => probeWled(h)))),
    pool(sweepHosts(), SWEEP_CONCURRENCY, (h) => probeWled(h, { timeoutMs: SWEEP_TIMEOUT_MS })),
  ]);
  const byKey = new Map<string, WledDevice>();
  for (const d of [...fromMdns, ...fromSweep]) if (d) byKey.set(d.mac || d.host, d);
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.host.localeCompare(b.host)).slice(0, MAX_DEVICES);
}

export interface WledControlOptions {
  /** True when the device came from `--wled`. */
  fromCli: boolean;
  probe?: (address: string) => Promise<WledDevice | null>;
  scan?: () => Promise<WledDevice[]>;
  resolve?: (host: string) => Promise<string[]>;
  allow?: (address: string) => boolean;
}

const lookupAll = async (host: string): Promise<string[]> =>
  (await dns.lookup(host, { all: true, verbatim: true })).map((r) => r.address);

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** True for a `{ t: 'wled', ... }` control message; any other text is show data. */
export function isWledControl(msg: unknown): msg is Record<string, unknown> {
  return typeof msg === 'object' && msg !== null && !Array.isArray(msg) && (msg as Record<string, unknown>).t === 'wled';
}

/** Answers the HUD's `{ t: 'wled', op: 'get' | 'scan' | 'set' }` messages. */
export class WledControl {
  private source: 'cli' | 'hud' | null;
  private name = '';
  /** The host as the operator typed it; `wled.target.host` is the resolved address. */
  private requested = '';
  private brightness: number;
  private gamma: number;
  private scanning: Promise<WledDevice[]> | null = null;
  private readonly probe: (address: string) => Promise<WledDevice | null>;
  private readonly scan: () => Promise<WledDevice[]>;
  private readonly resolve: (host: string) => Promise<string[]>;
  private readonly allow: (address: string) => boolean;

  constructor(
    private readonly wled: Wled,
    options: WledControlOptions & { brightness?: number; gamma?: number },
  ) {
    this.source = options.fromCli && wled.target ? 'cli' : null;
    this.name = wled.target?.host ?? '';
    this.requested = wled.target?.host ?? '';
    this.brightness = options.brightness ?? 1;
    this.gamma = options.gamma ?? 2.2;
    this.probe = options.probe ?? ((a) => probeWled(a));
    this.scan = options.scan ?? scanWled;
    this.resolve = options.resolve ?? lookupAll;
    this.allow = options.allow ?? isLanAddress;
  }

  status(error?: string): WledStatus {
    const target = this.wled.target;
    return {
      t: 'wled-status',
      host: target?.host ?? null,
      name: target ? this.name : '',
      port: target?.port ?? DDP_PORT,
      leds: this.wled.show.leds,
      brightness: this.brightness,
      gamma: this.gamma,
      source: target ? this.source : null,
      sending: this.wled.sending(),
      scanning: this.scanning !== null,
      ...(error ? { error } : {}),
    };
  }

  /** The replies to send back to the client that asked. */
  async handle(msg: Record<string, unknown>): Promise<(WledStatus | WledDevices)[]> {
    switch (msg.op) {
      case 'get':
        return [this.status()];
      case 'scan': {
        this.scanning ??= this.scan().finally(() => {
          this.scanning = null;
        });
        const devices = await this.scanning;
        return [{ t: 'wled-devices', devices }, this.status()];
      }
      case 'set':
        return [await this.set(msg)];
      default:
        return [this.status('unknown request')];
    }
  }

  private async set(msg: Record<string, unknown>): Promise<WledStatus> {
    const leds = num(msg.leds);
    const brightness = num(msg.brightness);
    const gamma = num(msg.gamma);
    if (leds !== undefined && (leds < 1 || leds > MAX_LEDS)) return this.status(`LED count must be 1 to ${MAX_LEDS}`);
    if (brightness !== undefined && (brightness < 0 || brightness > 1)) return this.status('brightness must be 0 to 1');
    if (gamma !== undefined && (gamma < 1 || gamma > 3)) return this.status('gamma must be 1 to 3');

    let device: WledDevice | null = null;
    if (typeof msg.host === 'string') {
      const wanted = msg.host.trim().replace(/^\[|\]$/g, '');
      if (wanted === '') {
        this.wled.target = null;
        this.source = null;
        this.name = '';
        this.requested = '';
      } else if (wanted !== this.requested && wanted !== this.wled.target?.host) {
        if (wanted.length > MAX_HOST_LENGTH || /[\s/@?#]/.test(wanted)) return this.status('not a host name or address');
        let addresses: string[];
        try {
          addresses = net.isIP(wanted) ? [wanted] : await this.resolve(wanted);
        } catch {
          return this.status(`cannot resolve ${wanted}`);
        }
        const lan = addresses.filter((a) => this.allow(a));
        if (lan.length === 0) return this.status(`${wanted} is not on the local network`);
        for (const address of lan) {
          device = await this.probe(address);
          if (device) break;
        }
        if (!device) return this.status(`no WLED answers at ${wanted}`);
        this.wled.target = { host: device.host, port: DDP_PORT };
        this.source = 'hud';
        this.name = device.name;
        this.requested = wanted;
      }
    }
    if (brightness !== undefined) this.brightness = brightness;
    if (gamma !== undefined) this.gamma = gamma;
    const count = leds ?? (device && device.leds > 0 && msg.leds === undefined ? device.leds : this.wled.show.leds);
    this.wled.show.configure(count, this.brightness, this.gamma);
    return this.status();
  }
}
