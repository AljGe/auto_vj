import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseQuickTunnelUrl, startQuickTunnel } from './tunnel';

describe('Cloudflare quick tunnel', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
  });

  it('extracts the public origin from cloudflared output', () => {
    const line =
      '2026-12-18T12:00:00Z INF |  https://bright-otter-1234.trycloudflare.com  |';
    expect(parseQuickTunnelUrl(line)).toBe('https://bright-otter-1234.trycloudflare.com');
    expect(parseQuickTunnelUrl('https://api.trycloudflare.com')).toBeNull();
    expect(parseQuickTunnelUrl('http://bright-otter-1234.trycloudflare.com')).toBeNull();
    expect(parseQuickTunnelUrl('https://bright-otter-1234.trycloudflare.com.evil.example')).toBeNull();
    expect(parseQuickTunnelUrl('https://example.com')).toBeNull();
  });

  it('starts cloudflared, resolves its URL, and closes the child', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'autovj-tunnel-'));
    dirs.push(dir);
    const fake = path.join(dir, 'fake-cloudflared.mjs');
    await writeFile(
      fake,
      "import net from 'node:net';\nconsole.log('https://fake-tunnel-1234.trycloudflare.com');\nnet.createServer().listen(0);\n",
    );
    const tunnel = await startQuickTunnel({
      target: 'http://127.0.0.1:8787',
      command: process.execPath,
      args: [fake],
      timeoutMs: 5000,
    });
    expect(tunnel.url).toBe('https://fake-tunnel-1234.trycloudflare.com');
    await tunnel.close();
  });

  it('reports a missing binary clearly', async () => {
    await expect(
      startQuickTunnel({
        target: 'http://127.0.0.1:8787',
        command: path.join(os.tmpdir(), 'autovj-no-such-cloudflared'),
        timeoutMs: 5000,
      }),
    ).rejects.toThrow(/could not start/);
  });
});
