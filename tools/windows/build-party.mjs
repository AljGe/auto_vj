/**
 * Builds @autovj/web and @autovj/bridge and packs a standalone native-Windows
 * party bundle (no WSL, no symlinks, no native C++ addons) into dist-party/
 * or the directory passed via `--out <dir>`.
 */

import { execFileSync } from 'node:child_process';
import { cp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function outArg() {
  const idx = process.argv.indexOf('--out');
  if (idx >= 0 && process.argv[idx + 1]) return path.resolve(process.argv[idx + 1]);
  return path.join(root, 'dist-party');
}

const skipBuild = process.argv.includes('--skip-build');
const outDir = outArg();

if (!skipBuild) {
  execFileSync('pnpm', ['--filter', '@autovj/web', 'build'], { cwd: root, stdio: 'inherit' });
  execFileSync('pnpm', ['--filter', '@autovj/bridge', 'build'], { cwd: root, stdio: 'inherit' });
}

// Pure-JS runtime packages needed by @autovj/bridge (osc.UDPPort + ws).
// serialport is intentionally omitted: osc loads it inside a try/catch only for SerialPort.
const bridgeModulesDir = path.join(root, 'apps/bridge/node_modules');
const oscReal = await realpath(path.join(bridgeModulesDir, 'osc'));
const oscPeerModules = path.dirname(oscReal);
const wsReal = await realpath(path.join(bridgeModulesDir, 'ws'));

const runtimeDeps = [
  { name: 'ws', src: wsReal },
  { name: 'osc', src: oscReal },
  { name: 'long', src: await realpath(path.join(oscPeerModules, 'long')) },
  { name: 'slip', src: await realpath(path.join(oscPeerModules, 'slip')) },
  { name: 'wolfy87-eventemitter', src: await realpath(path.join(oscPeerModules, 'wolfy87-eventemitter')) },
];

await rm(outDir, { recursive: true, force: true });
await mkdir(path.join(outDir, 'bridge', 'node_modules'), { recursive: true });

await cp(path.join(root, 'apps/web/dist'), path.join(outDir, 'web'), { recursive: true });
await cp(path.join(root, 'apps/bridge/dist'), path.join(outDir, 'bridge', 'dist'), { recursive: true });
await writeFile(
  path.join(outDir, 'bridge', 'package.json'),
  `${JSON.stringify({ name: '@autovj/bridge-bundle', private: true, type: 'module' }, null, 2)}\n`,
);

for (const dep of runtimeDeps) {
  await cp(dep.src, path.join(outDir, 'bridge', 'node_modules', dep.name), {
    recursive: true,
    dereference: true,
  });
}

await cp(path.join(root, 'tools/windows/launch.ps1'), path.join(outDir, 'launch.ps1'));
await cp(path.join(root, 'tools/windows/start-party.ps1'), path.join(outDir, 'start-party.ps1'));

await writeFile(
  path.join(outDir, 'README-PARTY.txt'),
  [
    'auto-vj native Windows party bundle',
    '===================================',
    '',
    '1. Copy this folder onto a native Windows drive (e.g. C:\\auto-vj).',
    '2. Close WSL2 to free RAM/CPU:    wsl --shutdown',
    '3. Plug laptop into the flat router via Ethernet; set Ethernet profile to Private',
    '   and allow node.exe on Private networks when Windows Firewall asks.',
    '4. Switch display to projector only (Win+P -> Second screen only).',
    '5. Run in PowerShell:',
    '     powershell -ExecutionPolicy Bypass -File .\\start-party.ps1',
    '   (Add -Wled auto if using a WLED bar.)',
    '   Add -Tunnel for a public guest QR via trycloudflare (needs cloudflared.exe in PATH or beside start-party.ps1).',
    '6. Scan the VJ Phone QR code printed in the terminal; with -Tunnel, scan the Crowd /play QR too.',
    '',
  ].join('\r\n'),
);

console.log(`Party bundle ready -> ${outDir}`);
