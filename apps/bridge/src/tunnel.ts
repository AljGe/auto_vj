/** Cloudflare quick tunnel (`cloudflared tunnel --url`) process management. */

import { spawn } from 'node:child_process';

export interface QuickTunnelOptions {
  /** Local origin to expose, e.g. `http://127.0.0.1:8787`. */
  target: string;
  /** cloudflared binary; default `cloudflared`. */
  command?: string;
  /** Extra arguments inserted before `tunnel`. */
  args?: string[];
  /** How long to wait for the public URL. */
  timeoutMs?: number;
  /** Optional log sink for cloudflared warnings and errors. */
  log?: (message: string) => void;
}

export interface QuickTunnel {
  /** Public origin, e.g. `https://foo-bar.trycloudflare.com`. */
  url: string;
  close(): Promise<void>;
}

const QUICK_URL = /https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com(?![a-z0-9.-])/i;

/** Extracts the public origin from cloudflared output, or null when none is present. */
export function parseQuickTunnelUrl(text: string): string | null {
  const match = QUICK_URL.exec(text);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.trycloudflare.com')) return null;
    if (url.hostname === 'api.trycloudflare.com') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Starts a Cloudflare quick tunnel and resolves once cloudflared prints its
 * public `https://*.trycloudflare.com` origin. The child is kept alive until
 * `close()` is called.
 */
export async function startQuickTunnel(options: QuickTunnelOptions): Promise<QuickTunnel> {
  const command = options.command ?? 'cloudflared';
  const args = [...(options.args ?? []), 'tunnel', '--url', options.target, '--no-autoupdate'];
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  let url: string | null = null;
  const ready = Promise.withResolvers<string>();

  const onData = (chunk: Buffer): void => {
    const text = chunk.toString();
    output = `${output}${text}`.slice(-8192);
    if (!url) {
      const found = parseQuickTunnelUrl(text) ?? parseQuickTunnelUrl(output);
      if (found) {
        url = found;
        ready.resolve(found);
      }
    }
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed && /\b(?:ERR|WRN)\b/.test(trimmed)) options.log?.(`tunnel: ${trimmed}`);
    }
  };
  child.stdout?.on('data', onData);
  child.stderr?.on('data', onData);

  child.once('error', (err) => {
    if (!url) ready.reject(new Error(`could not start ${command}: ${err.message}`));
  });
  child.once('exit', (code, signal) => {
    if (!url) {
      const tail = output.trim().split(/\r?\n/).slice(-4).join(' | ');
      ready.reject(
        new Error(
          `${command} exited before a trycloudflare URL (${code ?? signal ?? 'unknown'})${tail ? `: ${tail}` : ''}`,
        ),
      );
    } else {
      options.log?.(`tunnel: cloudflared exited (${code ?? signal ?? 'unknown'})`);
    }
  });

  const timeoutMs = options.timeoutMs ?? 20_000;
  const timer = setTimeout(() => {
    if (!url) ready.reject(new Error(`timed out waiting for a trycloudflare URL after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);
  timer.unref?.();

  try {
    const found = await ready.promise;
    clearTimeout(timer);
    let closing = false;
    const close = async (): Promise<void> => {
      if (closing) return;
      closing = true;
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = Promise.withResolvers<void>();
      const onExit = (): void => exited.resolve();
      child.once('exit', onExit);
      if (child.exitCode !== null || child.signalCode !== null) {
        child.off('exit', onExit);
        exited.resolve();
      }
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 2000);
      killTimer.unref?.();
      await exited.promise;
      clearTimeout(killTimer);
    };
    return { url: found, close };
  } catch (err) {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    throw err;
  }
}
