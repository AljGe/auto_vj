import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { discoverWled, probeWled } from './discover';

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

  it('returns null for a response that is not WLED', async () => {
    const server = await serveInfo({ hello: 'world' });
    try {
      expect(await probeWled('127.0.0.1', server.port)).toBeNull();
    } finally {
      server.close();
    }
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
      concurrency: 8,
    });
    expect(seen).toContain('wled.local');
    expect(seen).toContain('10.0.0.9');
    expect(seen.some((host) => /^\d+\.\d+\.\d+\.\d+$/.test(host))).toBe(true);
    expect(devices.map((device) => device.host)).toEqual(['10.0.0.9', 'wled.local']);
  });
});
