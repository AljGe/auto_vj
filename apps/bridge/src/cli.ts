import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DEFAULT_HOST, defaultStaticDir, isLoopbackHost, startBridge, type WledOptions } from './server.js';
import { encodeQr, renderQrTerminal } from './qr.js';
import {
  defaultRigForHardware,
  detectWled,
  normalizeRigConfig,
  PARTY_ROD_ROOM_RIG,
  SINGLE_BAR_RIG,
  type WledDevice,
  type WledRigConfig,
  type WledTarget,
} from './wled.js';
import { discoverWled, pickWledDevice } from './discover.js';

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

/** Builds a target from a detection, with the CLI overrides applied. */
function buildWledTarget(
  host: string,
  httpPort: number,
  detected: WledDevice | null,
  fallback: Pick<
    WledTarget,
    'leds' | 'port' | 'fps' | 'mac' | 'name' | 'rgbw' | 'autoWhiteMode' | 'maxPowerMa' | 'ledMa' | 'rig'
  > | null,
): WledTarget {
  const leds = parseCount(
    flag('--wled-leds') ?? String(detected?.leds ?? fallback?.leds ?? 30),
    'WLED LED count',
    1,
    4096,
  );
  const port = parsePort(
    flag('--wled-udp') ?? String(detected?.udpPort ?? fallback?.port ?? 21324),
    'WLED UDP port',
    1,
  );
  const fps = flag('--wled-fps') ? parsePort(flag('--wled-fps')!, 'WLED fps', 1) : fallback?.fps;
  const mac = detected?.mac ?? fallback?.mac;
  const name = detected?.name ?? fallback?.name;
  const rgbw = detected?.rgbw ?? fallback?.rgbw;
  const autoWhiteMode = detected?.autoWhiteMode ?? fallback?.autoWhiteMode;
  const maxPowerMa = detected?.maxPowerMa ?? fallback?.maxPowerMa;
  const ledMa = detected?.ledMa ?? fallback?.ledMa;
  const rigFlag = flag('--wled-rig');
  let rig: WledRigConfig | undefined = fallback?.rig;
  if (rigFlag === 'single') rig = { ...SINGLE_BAR_RIG };
  else if (rigFlag === 'party-rod-room') rig = { ...PARTY_ROD_ROOM_RIG };
  else if (rigFlag) throw new Error(`invalid WLED rig: ${rigFlag}`);
  else if (!rig && (rgbw || (detected?.buses && detected.buses.length >= 2))) {
    rig = defaultRigForHardware(leds, Boolean(rgbw), detected?.buses);
  }
  return {
    host,
    httpPort,
    port,
    leds,
    ...(mac ? { mac } : {}),
    ...(name ? { name } : {}),
    ...(fps !== undefined ? { fps } : {}),
    ...(rgbw !== undefined ? { rgbw } : {}),
    ...(autoWhiteMode !== undefined ? { autoWhiteMode } : {}),
    ...(maxPowerMa !== undefined ? { maxPowerMa } : {}),
    ...(ledMa !== undefined ? { ledMa } : {}),
    ...(rig ? { rig } : {}),
  };
}

/** `--wled auto`: reuse the saved device when it still answers, else scan the LAN. */
async function autoWled(saved: WledTarget | null | undefined): Promise<WledOptions | undefined> {
  let savedUnreachable = false;
  if (saved) {
    const detected = await detectWled(saved.host, saved.httpPort ?? 80);
    const sameDevice =
      !saved.mac || !detected?.mac || saved.mac.toLowerCase() === detected.mac.toLowerCase();
    if (detected && sameDevice) {
      const target = buildWledTarget(saved.host, saved.httpPort ?? 80, detected, saved);
      console.log(`WLED -> ${target.host}:${target.port} (${target.leds} LEDs, saved)`);
      return target;
    }
    savedUnreachable = !detected;
    console.log(
      detected
        ? `WLED at ${saved.host} is a different device; scanning`
        : `WLED at ${saved.host} is unreachable; scanning`,
    );
  }
  const devices = await discoverWled({ include: saved ? [saved.host] : [] });
  let picked = pickWledDevice(devices, saved);
  if (!picked && devices.length > 1) {
    console.log(
      `WLED: multiple devices found (${devices.map((device) => `${device.name} ${device.host}`).join(', ')}); using ${devices[0].host}`,
    );
    picked = devices[0];
  }
  if (!picked) {
    if (saved && savedUnreachable) {
      const target = buildWledTarget(saved.host, saved.httpPort ?? 80, null, saved);
      console.log(`WLED: no replacement found; keeping saved ${target.host}`);
      return target;
    }
    console.log('WLED: no device found; pass --wled <host> or start without WLED');
    return undefined;
  }
  const detected = await detectWled(picked.host, 80);
  const target = buildWledTarget(picked.host, 80, detected, {
    leds: picked.leds,
    port: picked.udpPort ?? 21324,
    ...(picked.mac ? { mac: picked.mac } : {}),
    ...(picked.name ? { name: picked.name } : {}),
  });
  console.log(
    `WLED -> ${target.host}:${target.port} (${target.leds} LEDs${detected ? '' : ', device not detected; using defaults'})`,
  );
  return target;
}

async function wledOptions(
  value: string,
  saved?: WledTarget | null,
): Promise<WledOptions | undefined> {
  if (value === 'auto') return autoWled(saved);
  const { host, httpPort } = parseWledTarget(value);
  const detected = await detectWled(host, httpPort);
  const target = buildWledTarget(host, httpPort, detected, null);
  console.log(
    `WLED -> ${target.host}:${target.port} (${target.leds} LEDs${detected ? '' : ', device not detected; using defaults'})`,
  );
  return target;
}

/** Upgrades an older saved target that predates RGBW / multi-zone rig detection. */
async function enrichSavedWled(saved: WledTarget): Promise<{ target: WledTarget; upgraded: boolean }> {
  if (saved.rgbw !== undefined && saved.rig !== undefined && (!saved.rgbw || saved.autoWhiteMode !== undefined)) {
    return { target: saved, upgraded: false };
  }
  const detected = await detectWled(saved.host, saved.httpPort ?? 80);
  if (!detected) return { target: saved, upgraded: false };
  const sameDevice = !saved.mac || !detected.mac || saved.mac.toLowerCase() === detected.mac.toLowerCase();
  if (!sameDevice) return { target: saved, upgraded: false };
  return {
    target: buildWledTarget(saved.host, saved.httpPort ?? 80, detected, saved),
    upgraded: true,
  };
}

function describeWled(target: WledTarget): string {
  const parts = [`${target.leds} LEDs`];
  if (target.rgbw) parts.push('RGBW');
  if (target.rig && target.rig.mode !== 'single') parts.push(target.rig.mode);
  return parts.join(', ');
}

interface BridgeConfig {
  wled?: WledTarget;
}

async function loadConfig(path: string): Promise<BridgeConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || !('wled' in parsed)) return {};
    const wled = parsed.wled;
    if (typeof wled !== 'object' || wled === null) return {};
    if (!('host' in wled) || typeof wled.host !== 'string') return {};
    if (!('port' in wled) || typeof wled.port !== 'number') return {};
    if (!('leds' in wled) || typeof wled.leds !== 'number') return {};
    const fps = 'fps' in wled && typeof wled.fps === 'number' ? wled.fps : undefined;
    const httpPort = 'httpPort' in wled && typeof wled.httpPort === 'number' ? wled.httpPort : undefined;
    const mac = 'mac' in wled && typeof wled.mac === 'string' && wled.mac !== '' ? wled.mac : undefined;
    const name = 'name' in wled && typeof wled.name === 'string' && wled.name !== '' ? wled.name : undefined;
    const rgbw = 'rgbw' in wled && typeof wled.rgbw === 'boolean' ? wled.rgbw : undefined;
    const autoWhiteMode =
      'autoWhiteMode' in wled && typeof wled.autoWhiteMode === 'number' && Number.isInteger(wled.autoWhiteMode)
        ? wled.autoWhiteMode
        : undefined;
    const maxPowerMa =
      'maxPowerMa' in wled && typeof wled.maxPowerMa === 'number' && wled.maxPowerMa > 0
        ? Math.floor(wled.maxPowerMa)
        : undefined;
    const ledMa =
      'ledMa' in wled && typeof wled.ledMa === 'number' && wled.ledMa > 0
        ? Math.floor(wled.ledMa)
        : undefined;
    const rig = 'rig' in wled ? normalizeRigConfig(wled.rig, wled.leds) ?? undefined : undefined;
    return {
      wled: {
        host: wled.host,
        port: wled.port,
        leds: wled.leds,
        ...(httpPort !== undefined ? { httpPort } : {}),
        ...(fps !== undefined ? { fps } : {}),
        ...(mac !== undefined ? { mac } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(rgbw !== undefined ? { rgbw } : {}),
        ...(autoWhiteMode !== undefined ? { autoWhiteMode } : {}),
        ...(maxPowerMa !== undefined ? { maxPowerMa } : {}),
        ...(ledMa !== undefined ? { ledMa } : {}),
        ...(rig !== undefined ? { rig } : {}),
      },
    };
  } catch {
    return {};
  }
}

async function saveConfig(path: string, config: BridgeConfig): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
  } catch (err) {
    console.error(`bridge: could not save ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main(): Promise<void> {
  const port = parsePort(flag('--port') ?? '8787', 'port', 0);
  const host = flag('--host') ?? DEFAULT_HOST;
  const target = parseTarget(flag('--osc'));
  const token = flag('--token');
  const vjToken = flag('--vj-pin');
  const noQr = process.argv.includes('--no-qr');
  const tunnel = process.argv.includes('--tunnel');
  const publicUrl = flag('--public-url');
  if (tunnel && publicUrl) throw new Error('use either --tunnel (quick tunnel) or --public-url (named tunnel), not both');
  const tunnelBin = flag('--tunnel-bin') ?? process.env.AUTOVJ_CLOUDFLARED;
  const requestedStatic = flag('--static');
  const staticDir = requestedStatic ?? defaultStaticDir();
  const haveStatic = existsSync(staticDir);
  if (!haveStatic) console.log('Static folder not found; run pnpm build');
  const configFile = process.env.AUTOVJ_CONFIG ?? join(homedir(), '.config', 'autovj', 'bridge.json');
  const sessionFile = flag('--session-file') ?? join(homedir(), '.config', 'autovj', 'party-session.json');
  let config = await loadConfig(configFile);
  const wledFlag = flag('--wled');
  let wled = wledFlag ? await wledOptions(wledFlag, config.wled) : config.wled;
  if (wledFlag && wled) {
    config = { ...config, wled };
    void saveConfig(configFile, config);
  } else if (wled) {
    const enriched = await enrichSavedWled(wled);
    wled = enriched.target;
    if (enriched.upgraded) {
      config = { ...config, wled };
      void saveConfig(configFile, config);
    }
    console.log(`WLED -> ${wled.host}:${wled.port} (${describeWled(wled)}, saved)`);
  }

  const bridge = await startBridge({
    host,
    port,
    oscHost: target.host,
    oscPort: target.port,
    staticDir: haveStatic ? staticDir : null,
    allowedOrigins: flags('--allow-origin'),
    token,
    vjToken,
    sessionFile,
    ...(tunnel ? { tunnel: { ...(tunnelBin ? { command: tunnelBin } : {}) } } : {}),
    ...(publicUrl ? { publicUrl } : {}),
    wled,
    onWledChange: (next) => {
      config = { ...config, wled: next ?? undefined };
      void saveConfig(configFile, config);
    },
  });

  // From here on nothing may end the process but a signal: a fault in one
  // request or message must not take the show down with it.
  process.on('uncaughtException', (err) => console.error('bridge: uncaught exception:', err));
  process.on('unhandledRejection', (err) => console.error('bridge: unhandled rejection:', err));

  console.log(`HUD    -> http://localhost:${bridge.port}`);
  console.log(`Stage  -> http://localhost:${bridge.port}/stage`);
  console.log(`VJ     -> ${bridge.vjUrl}  (PIN: ${bridge.vjToken})`);
  const publicVia = bridge.tunnelUrl ? new URL(bridge.tunnelUrl).hostname : null;
  console.log(`Crowd  -> ${bridge.crowdUrl}${publicVia ? `  (public via ${publicVia})` : ''}`);
  console.log(`OSC    -> ${target.host}:${target.port}`);
  if (!isLoopbackHost(host)) {
    console.log(
      token
        ? `listening on ${host}: reachable from the network, WebSocket requires ?token=...`
        : `listening on ${host}: reachable from the network (VJ remote protected by PIN ${bridge.vjToken})`,
    );
  }
  if (!noQr) {
    if (!isLoopbackHost(host)) {
      try {
        console.log('\nScan for VJ Phone:');
        console.log(renderQrTerminal(encodeQr(bridge.vjUrl)));
      } catch {
        // URL exceeded QR v6 length; printed above as text.
      }
    }
    if (bridge.tunnelUrl || !isLoopbackHost(host)) {
      try {
        console.log('\nScan for Crowd /play:');
        console.log(renderQrTerminal(encodeQr(bridge.crowdUrl)));
      } catch {
        // URL exceeded QR v6 length; printed above as text.
      }
    }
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
