import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { discoverWled, pickWledDevice, probeWled } from './discover';

async function serveInfo(body: unknown): Promise<{ port: number; close: () => void }> {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', () => listening.resolve());
  await listening.promise;
  return { port: (server.address() as AddressInfo).port, close: () => server.close() };
}

describe('probeWled', () => {
  it('reads a WLED /json/info', async () => {
    const server = await serveInfo({ name: 'Bar', leds: { count: 42 }, ver: '0.14.0' });
    try {
      expect(await probeWled('127.0.0.1', server.port)).toEqual({
        host: '127.0.0.1',
        name: 'Bar',
        leds: 42,
        version: '0.14.0',
      });
    } finally {
      server.close();
    }
  });

  it('reads the MAC and UDP port for identity matching', async () => {
    const server = await serveInfo({
      name: 'Bar',
      leds: { count: 42 },
      ver: '0.14.0',
      mac: 'AA:BB:CC:DD:EE:FF',
      udpport: 21324,
    });
    try {
      expect(await probeWled('127.0.0.1', server.port)).toEqual({
        host: '127.0.0.1',
        name: 'Bar',
        leds: 42,
        version: '0.14.0',
        mac: 'AA:BB:CC:DD:EE:FF',
        udpPort: 21324,
      });
    } finally {
      server.close();
    }
  });

  it('returns null for a response that is not WLED', async () => {
    const server = await serveInfo({ hello: 'world' });
    try {
      expect(await probeWled('127.0.0.1', server.port)).toBeNull();
    } finally {
      server.close();
    }
  });
});

describe('pickWledDevice', () => {
  const bar = {
    host: '192.168.1.50',
    name: 'Bar',
    leds: 42,
    version: '',
    mac: 'AA:BB:CC:DD:EE:FF',
  };
  const other = {
    host: '192.168.1.51',
    name: 'Other',
    leds: 30,
    version: '',
    mac: '11:22:33:44:55:66',
  };

  it('matches the saved MAC after a DHCP move', () => {
    expect(pickWledDevice([other, bar], { host: '192.168.1.99', mac: 'aa:bb:cc:dd:ee:ff' })).toBe(bar);
  });

  it('falls back to the name, then the host', () => {
    expect(pickWledDevice([other, bar], { name: 'Bar' })).toBe(bar);
    expect(pickWledDevice([other, bar], { host: '192.168.1.51' })).toBe(other);
  });

  it('returns the only device, and null when several match nothing', () => {
    expect(pickWledDevice([bar], null)).toBe(bar);
    expect(pickWledDevice([bar, other], null)).toBeNull();
  });
});

describe('discoverWled', () => {
  it('probes wled.local, the local subnets and included hosts, and sorts the hits', async () => {
    const seen: string[] = [];
    const devices = await discoverWled({
      probe: async (host) => {
        seen.push(host);
        return host === 'wled.local' || host === '10.0.0.9'
          ? { host, name: host, leds: 42, version: '' }
          : null;
      },
      include: ['10.0.0.9'],
      subnets: ['10.0.0'],
      concurrency: 8,
    });
    expect(seen).toContain('wled.local');
    expect(seen).toContain('10.0.0.9');
    expect(seen).toContain('10.0.0.1');
    expect(seen).toContain('10.0.0.254');
    expect(devices.map((device) => device.host)).toEqual(['10.0.0.9', 'wled.local']);
  });
});
