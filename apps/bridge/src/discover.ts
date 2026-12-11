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
  /** Device MAC from `/json/info`, for matching after a DHCP move. */
  mac?: string;
  /** Realtime UDP port from `/json/info`; 21324 when the device omits it. */
  udpPort?: number;
}

/** Reads one device's `/json/info`; null when it is not a reachable WLED. */
export async function probeWled(host: string, httpPort = 80, timeoutMs = 600): Promise<WledDeviceInfo | null> {
  try {
    const response = await fetch(`http://${host}:${httpPort}/json/info`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const info = (await response.json()) as {
      name?: unknown;
      leds?: { count?: unknown };
      ver?: unknown;
      mac?: unknown;
      udpport?: unknown;
    };
    const leds = typeof info.leds?.count === 'number' ? info.leds.count : NaN;
    if (!Number.isFinite(leds) || leds < 1) return null;
    const udpPort =
      typeof info.udpport === 'number' && info.udpport > 0 ? Math.floor(info.udpport) : undefined;
    return {
      host,
      name: typeof info.name === 'string' && info.name !== '' ? info.name : host,
      leds: Math.floor(leds),
      version: typeof info.ver === 'string' ? info.ver : '',
      ...(typeof info.mac === 'string' && info.mac !== '' ? { mac: info.mac } : {}),
      ...(udpPort !== undefined ? { udpPort } : {}),
    };
  } catch {
    return null;
  }
}

/** The fields a saved target shares with a discovered device. */
export interface WledIdentity {
  host?: string;
  mac?: string;
  name?: string;
}

/**
 * Picks the device a saved target refers to: MAC first, then name, then host.
 * Returns null when nothing matches and the scan found more than one device.
 */
export function pickWledDevice(
  devices: WledDeviceInfo[],
  saved?: WledIdentity | null,
): WledDeviceInfo | null {
  if (devices.length === 0) return null;
  const mac = saved?.mac?.toLowerCase();
  if (mac) {
    const match = devices.find((device) => device.mac?.toLowerCase() === mac);
    if (match) return match;
  }
  if (saved?.name) {
    const match = devices.find((device) => device.name === saved.name);
    if (match) return match;
  }
  if (saved?.host) {
    const match = devices.find((device) => device.host === saved.host);
    if (match) return match;
  }
  return devices.length === 1 ? devices[0] : null;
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
  /** /24 prefixes to scan; defaults to this host's private IPv4 subnets. */
  subnets?: string[];
  timeoutMs?: number;
  concurrency?: number;
}

/** Probes `wled.local`, the local /24s and any included hosts; returns what answers. */
export async function discoverWled(options: DiscoverOptions = {}): Promise<WledDeviceInfo[]> {
  const probe = options.probe ?? ((host: string) => probeWled(host, 80, options.timeoutMs ?? 500));
  const hosts = new Set<string>(['wled.local', ...(options.include ?? [])]);
  for (const prefix of options.subnets ?? localSubnets()) {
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
