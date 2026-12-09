/** Picking the WLED device from the HUD: address rules, the /json/info probe, set/scan over the WebSocket. */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startBridge, type Bridge } from './server';
import { isLanAddress, mdnsQuery, probeWled, sweepHosts, type WledDevice } from './wledControl';

const device = (host: string, leds = 144): WledDevice => ({ host, name: 'Bar', leds, version: '0.15.0', mac: 'aabbccddeeff', rgbw: false });

describe('addresses', () => {
  it('accepts private, link-local and unique-local addresses only', () => {
    for (const a of ['10.1.2.3', '172.16.0.9', '172.31.255.1', '192.168.1.50', '169.254.3.4', 'fd12::1', 'fe80::1', '::ffff:192.168.0.2']) {
      expect(isLanAddress(a), a).toBe(true);
    }
    for (const a of ['127.0.0.1', '::1', '8.8.8.8', '172.32.0.1', '192.169.0.1', '0.0.0.0', '224.0.0.251', '2001:db8::1', 'wled.local', '']) {
      expect(isLanAddress(a), a).toBe(false);
    }
  });

  it('sweeps the /24 of each private interface, never itself or a public network', () => {
    const hosts = sweepHosts({
      eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '', cidr: null }],
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '255.0.0.0', mac: '', cidr: null }],
      wan: [{ address: '81.2.3.4', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '', cidr: null }],
    });
    expect(hosts).toHaveLength(253);
    expect(hosts).toContain('192.168.1.1');
    expect(hosts).not.toContain('192.168.1.20');
    expect(hosts.every((h) => h.startsWith('192.168.1.'))).toBe(true);
  });

  it('asks mDNS for _wled._tcp.local as a unicast PTR question', () => {
    const q = mdnsQuery();
    expect(q.readUInt16BE(4)).toBe(1);
    expect(q.subarray(12).toString('latin1')).toBe('\x05_wled\x04_tcp\x05local\x00\x00\x0c\x80\x01');
  });
});

describe('probeWled', () => {
  let server: http.Server;
  let port: number;
  let reply: { status: number; body: string } = { status: 200, body: '' };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url !== '/json/info') {
        res.statusCode = 404;
        return res.end();
      }
      res.statusCode = reply.status;
      res.end(reply.body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('reads name, LED count, version and RGBW from a WLED', async () => {
    reply = { status: 200, body: JSON.stringify({ brand: 'WLED', name: 'Bar\u0007', ver: '0.15.0', mac: 'aabbcc', leds: { count: 144, lc: 3 } }) };
    expect(await probeWled('127.0.0.1', { port })).toEqual({ host: '127.0.0.1', name: 'Bar', leds: 144, version: '0.15.0', mac: 'aabbcc', rgbw: true });
  });

  it('refuses anything that is not WLED', async () => {
    reply = { status: 200, body: JSON.stringify({ brand: 'Tasmota', leds: { count: 3 } }) };
    expect(await probeWled('127.0.0.1', { port })).toBeNull();
    reply = { status: 200, body: '<html>' };
    expect(await probeWled('127.0.0.1', { port })).toBeNull();
    reply = { status: 500, body: '{}' };
    expect(await probeWled('127.0.0.1', { port })).toBeNull();
    expect(await probeWled('127.0.0.1', { port: 1, timeoutMs: 300 })).toBeNull();
  });
});

describe('device picker over the WebSocket', () => {
  let bridge: Bridge;
  let ws: WebSocket;
  const inbox: Record<string, unknown>[] = [];
  const probed: string[] = [];
  let scans = 0;

  beforeAll(async () => {
    bridge = await startBridge({
      port: 0,
      oscPort: 9,
      staticDir: null,
      wledControl: {
        resolve: async (host) => (host === 'bar.local' ? ['192.168.1.77'] : host === 'evil.example' ? ['93.184.216.34'] : []),
        probe: async (address) => {
          probed.push(address);
          return address === '192.168.1.77' || address === '192.168.1.78' ? device(address, address.endsWith('8') ? 30 : 144) : null;
        },
        scan: async () => {
          scans += 1;
          await new Promise((r) => setTimeout(r, 100));
          return [device('192.168.1.77')];
        },
      },
    });
    ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    ws.on('message', (data) => inbox.push(JSON.parse(data.toString()) as Record<string, unknown>));
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
  });
  afterAll(async () => {
    ws.close();
    await bridge.close();
  });

  async function ask(msg: Record<string, unknown>, replies = 1): Promise<Record<string, unknown>[]> {
    const start = inbox.length;
    ws.send(JSON.stringify({ t: 'wled', ...msg }));
    for (let i = 0; i < 200 && inbox.length < start + replies; i++) await new Promise((r) => setTimeout(r, 10));
    return inbox.slice(start);
  }

  it('starts with no device and reports it', async () => {
    const [status] = await ask({ op: 'get' });
    expect(status).toMatchObject({ t: 'wled-status', host: null, source: null, sending: false });
  });

  it('refuses public, loopback and silent hosts without sending anywhere', async () => {
    for (const [host, error] of [
      ['evil.example', 'not on the local network'],
      ['8.8.8.8', 'not on the local network'],
      ['127.0.0.1', 'not on the local network'],
      ['192.168.1.9', 'no WLED answers'],
      ['nowhere.local', 'not on the local network'],
      ['a/b', 'not a host'],
    ]) {
      const [status] = await ask({ op: 'set', host });
      expect(status.host, host).toBeNull();
      expect(String(status.error), host).toContain(error);
    }
    expect(probed).toEqual(['192.168.1.9']);
  });

  it('takes a name that resolves to a WLED on the LAN, with its LED count', async () => {
    const [status] = await ask({ op: 'set', host: 'bar.local' });
    expect(status).toMatchObject({ host: '192.168.1.77', name: 'Bar', leds: 144, source: 'hud', port: 4048 });
    expect(status.error).toBeUndefined();
  });

  it('changes LEDs, brightness and gamma without probing again, and checks their range', async () => {
    const before = probed.length;
    const [status] = await ask({ op: 'set', host: '192.168.1.77', leds: 60, brightness: 0.5, gamma: 1 });
    expect(status).toMatchObject({ host: '192.168.1.77', leds: 60, brightness: 0.5, gamma: 1 });
    expect(probed.length).toBe(before);
    const [bad] = await ask({ op: 'set', leds: 5000 });
    expect(bad).toMatchObject({ leds: 60 });
    expect(String(bad.error)).toContain('LED count');
  });

  it('switches device and turns off with an empty host', async () => {
    const [other] = await ask({ op: 'set', host: '192.168.1.78' });
    expect(other).toMatchObject({ host: '192.168.1.78', leds: 30 });
    const [off] = await ask({ op: 'set', host: '' });
    expect(off).toMatchObject({ host: null, source: null });
  });

  it('scans once for two requests at a time and lists the devices', async () => {
    const start = inbox.length;
    ws.send(JSON.stringify({ t: 'wled', op: 'scan' }));
    ws.send(JSON.stringify({ t: 'wled', op: 'scan' }));
    for (let i = 0; i < 200 && inbox.length < start + 4; i++) await new Promise((r) => setTimeout(r, 10));
    const lists = inbox.slice(start).filter((m) => m.t === 'wled-devices');
    expect(lists).toHaveLength(2);
    expect(lists[0].devices).toEqual([device('192.168.1.77')]);
    expect(scans).toBe(1);
  });

  it('never relays control messages to other clients', async () => {
    const other = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
    const seen: string[] = [];
    other.on('message', (d) => seen.push(d.toString()));
    await new Promise<void>((r) => other.on('open', () => r()));
    await ask({ op: 'get' });
    ws.send(JSON.stringify({ t: 'env', kick: 0.5 }));
    await new Promise((r) => setTimeout(r, 100));
    other.close();
    expect(seen).toEqual([JSON.stringify({ t: 'env', kick: 0.5 })]);
  });
});
