/**
 * Installs the Windows launcher from WSL: copies the scripts into
 * %LOCALAPPDATA%\auto-vj and creates the Desktop/Start Menu shortcuts.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const distro = process.env.WSL_DISTRO_NAME;
if (!distro) {
  console.error('Run this from WSL: pnpm windows:install');
  process.exit(1);
}

const powershell = [
  '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
  'powershell.exe',
].find((candidate) => candidate === 'powershell.exe' || existsSync(candidate));
if (!powershell) {
  console.error('powershell.exe not found. Is this WSL with Windows interop enabled?');
  process.exit(1);
}

const script = path.join(root, 'tools/windows/install.ps1');
const winScript = execFileSync('wslpath', ['-w', script], { encoding: 'utf8' }).trim();
const args = [
  '-NoProfile',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  winScript,
  '-Distro',
  distro,
  '-Repo',
  root,
];
if (process.argv.includes('--startup')) args.push('-Startup');
if (process.argv.includes('--no-shortcuts')) args.push('-NoShortcuts');
execFileSync(powershell, args, { stdio: 'inherit' });
