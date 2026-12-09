/**
 * Finds WLED devices on the local network: the mDNS name `wled.local` plus a
 * bounded scan of this host's private IPv4 /24 subnets. The bridge must run on
 * the same LAN as the devices; a hosted bridge cannot see them.
 */

import os from 'node:os';

export interface WledDeviceInfo {
  host: string;
  name: string;
  leds: number;
  version: string;
}

/** Reads one device's `/json/info`; null when it is not a reachable WLED. */
export async function probeWled(host: string, httpPort = 80, timeoutMs = 600): Promise<WledDeviceInfo | null> {
  try {
    const response = await fetch(`http://${host}:${httpPort}/json/info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const info = (await response.json()) as { name?: unknown; leds?: { count?: unknown }; ver?: unknown };
    const leds = typeof info.leds?.count === 'number' ? info.leds.count : NaN;
    if (!Number.isFinite(leds) || leds < 1) return null;
    return {
      host,
      name: typeof info.name === 'string' && info.name !== '' ? info.name : host,
      leds: Math.floor(leds),
      version: typeof info.ver === 'string' ? info.ver : '',
    };
  } catch {
    return null;
  }
}

/** Private IPv4 /24 prefixes of this host, e.g. `192.168.1`. */
function localSubnets(): string[] {
  const out = new Set<string>();
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      const parts = address.address.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n))) continue;
      const [a, b, c] = parts;
      const privateNet = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
      if (privateNet) out.add(`${a}.${b}.${c}`);
    }
  }
  return [...out];
}

export interface DiscoverOptions {
  /** Probe one host; defaults to `probeWled` with `timeoutMs`. */
  probe?: (host: string) => Promise<WledDeviceInfo | null>;
  /** Extra hosts to probe, e.g. the current target on a NATed host. */
  include?: string[];
  timeoutMs?: number;
  concurrency?: number;
}

/** Probes `wled.local`, the local /24s and any included hosts; returns what answers. */
export async function discoverWled(options: DiscoverOptions = {}): Promise<WledDeviceInfo[]> {
  const probe = options.probe ?? ((host: string) => probeWled(host, 80, options.timeoutMs ?? 500));
  const hosts = new Set<string>(['wled.local', ...(options.include ?? [])]);
  for (const prefix of localSubnets()) {
    for (let i = 1; i <= 254; i++) hosts.add(`${prefix}.${i}`);
  }
  const list = [...hosts];
  const found: WledDeviceInfo[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(options.concurrency ?? 64, list.length) }, async () => {
    while (next < list.length) {
      const host = list[next++];
      const device = await probe(host);
      if (device) found.push(device);
    }
  });
  await Promise.all(workers);
  return found.sort((a, b) => a.host.localeCompare(b.host));
}
