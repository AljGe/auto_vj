import { existsSync } from 'node:fs';
import { DEFAULT_HOST, defaultStaticDir, isLoopbackHost, startBridge, type WledOptions } from './server.js';
import { detectWled } from './wled.js';

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

/** Every value of a repeatable flag; each may also be a comma-separated list. */
function flags(name: string): string[] {
  const values: string[] = [];
  process.argv.forEach((arg, index) => {
    if (arg === name) values.push(...(process.argv[index + 1] ?? '').split(','));
  });
  return values.map((value) => value.trim()).filter(Boolean);
}

function parsePort(value: string, what: string, min: number): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < min || port > 65535) {
    throw new Error(`invalid ${what}: ${value}`);
  }
  return port;
}

function parseTarget(value: string | undefined): { host: string; port: number } {
  const fallback = { host: '127.0.0.1', port: 9000 };
  if (!value) return fallback;
  // The port follows the last colon, so a bracketed IPv6 host keeps its own.
  const split = value.lastIndexOf(':');
  const host = (split >= 0 ? value.slice(0, split) : value).replace(/^\[|\]$/g, '');
  const port = split >= 0 ? value.slice(split + 1) : '';
  return {
    host: host || fallback.host,
    port: port ? parsePort(port, 'OSC port', 1) : fallback.port,
  };
}

/** `--wled host[:httpPort]`; the port is the device's HTTP port for detection. */
function parseWledTarget(value: string): { host: string; httpPort: number } {
  const split = value.lastIndexOf(':');
  const host = (split >= 0 ? value.slice(0, split) : value).replace(/^\[|\]$/g, '');
  const port = split >= 0 ? value.slice(split + 1) : '';
  return {
    host: host || '127.0.0.1',
    httpPort: port ? parsePort(port, 'WLED HTTP port', 1) : 80,
  };
}

function parseCount(value: string, what: string, min: number, max: number): number {
  const count = Number(value);
  if (!Number.isInteger(count) || count < min || count > max) {
    throw new Error(`invalid ${what}: ${value}`);
  }
  return count;
}

async function wledOptions(value: string | undefined): Promise<WledOptions | undefined> {
  if (!value) return undefined;
  const { host, httpPort } = parseWledTarget(value);
  const detected = await detectWled(host, httpPort);
  const leds = parseCount(flag('--wled-leds') ?? String(detected?.leds ?? 30), 'WLED LED count', 1, 4096);
  const port = parsePort(flag('--wled-udp') ?? String(detected?.udpPort ?? 21324), 'WLED UDP port', 1);
  const fps = flag('--wled-fps') ? parsePort(flag('--wled-fps')!, 'WLED fps', 1) : undefined;
  console.log(
    `WLED -> ${host}:${port} (${leds} LEDs${detected ? '' : ', device not detected; using defaults'})`,
  );
  return { host, port, leds, fps };
}

async function main(): Promise<void> {
  const port = parsePort(flag('--port') ?? '8787', 'port', 0);
  const host = flag('--host') ?? DEFAULT_HOST;
  const target = parseTarget(flag('--osc'));
  const token = flag('--token');
  const requestedStatic = flag('--static');
  const staticDir = requestedStatic ?? defaultStaticDir();
  const haveStatic = existsSync(staticDir);
  if (!haveStatic) console.log('Static folder not found; run pnpm build');
  const wled = await wledOptions(flag('--wled'));

  const bridge = await startBridge({
    host,
    port,
    oscHost: target.host,
    oscPort: target.port,
    staticDir: haveStatic ? staticDir : null,
    allowedOrigins: flags('--allow-origin'),
    token,
    wled,
  });

  // From here on nothing may end the process but a signal: a fault in one
  // request or message must not take the show down with it.
  process.on('uncaughtException', (err) => console.error('bridge: uncaught exception:', err));
  process.on('unhandledRejection', (err) => console.error('bridge: unhandled rejection:', err));

  const shown = host.includes(':') ? `[${host}]` : host;
  console.log(`http://${isLoopbackHost(host) ? 'localhost' : shown}:${bridge.port}`);
  console.log(`OSC -> ${target.host}:${target.port}`);
  if (!isLoopbackHost(host)) {
    console.log(
      token
        ? `listening on ${host}: reachable from the network, WebSocket requires ?token=...`
        : `listening on ${host}: reachable from the network; consider --token <secret>`,
    );
  }
  if (!haveStatic) console.log('relay only: serve the app with pnpm dev and point this at its WebSocket');

  const shutdown = async (): Promise<void> => {
    // A second signal, or a close that hangs, still ends the process.
    setTimeout(() => process.exit(0), 2000).unref();
    try {
      await bridge.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((err: unknown) => {
  console.error(`bridge: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
