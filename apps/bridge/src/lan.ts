/** LAN IPv4 detection and session PIN generation for the bridge. */

import { randomInt } from 'node:crypto';
import os from 'node:os';

const VIRTUAL_IFACE = /^(lo|docker|br-|veth|virbr|tun|tap|wg|tailscale|zt|wsl|vethernet|hyper-v|vmware|vbox)/i;
const ETHERNET_IFACE = /^(eth|en[opsx]|ethernet)/i;
const WIFI_IFACE = /^(wl|wlan|wi-?fi)/i;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function ifaceScore(name: string, ip: string): number {
  let score = isPrivateIpv4(ip) ? 100 : 10;
  if (VIRTUAL_IFACE.test(name)) score -= 80;
  else if (ETHERNET_IFACE.test(name)) score += 30;
  else if (WIFI_IFACE.test(name)) score += 15;
  // Standard home router LAN range is the most likely flat-router subnet.
  if (ip.startsWith('192.168.')) score += 10;
  return score;
}

/** Picks the best non-loopback IPv4 address for LAN devices (preferring wired Ethernet). */
export function detectLanIpv4(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): string | null {
  let best: { ip: string; score: number } | null = null;
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const addr of addrs ?? []) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      if (addr.address.startsWith('169.254.')) continue;
      const score = ifaceScore(name, addr.address);
      if (!best || score > best.score) best = { ip: addr.address, score };
    }
  }
  return best?.ip ?? null;
}

/** Generates a cryptographically random numeric session PIN (default 6 digits). */
export function generateSessionPin(digits = 6): string {
  const max = 10 ** digits;
  return String(randomInt(0, max)).padStart(digits, '0');
}
