/** A deploy to a host that caches its pages (GitHub Pages: ten minutes) replaces the hashed files; a page still on the old build gets the new one once. */

const KEY = 'autovj.stale-reload';
/** Reloads at most once per this interval, so a broken deploy does not loop. */
export const STALE_RELOAD_MS = 15_000;

/** True for what a browser says when a script of this build is no longer on the server. */
export function isStaleBuildError(message: string): boolean {
  return /dynamically imported module|Importing a module script failed|Failed to load module script|\b404\b/.test(message);
}

/** Whether the server no longer has a file of this build. HEAD, and never from the cache. */
export async function fileGone(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { method: 'HEAD', cache: 'no-store' })).status === 404;
  } catch {
    return false;
  }
}

/** Reloads through `reload` unless that happened within STALE_RELOAD_MS; true when it did. */
export function reloadForStaleBuild(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  now: number,
  reload: () => void,
): boolean {
  let last = 0;
  try {
    last = Number(storage.getItem(KEY) || 0);
  } catch {
    return false;
  }
  if (!Number.isFinite(last) || now - last < STALE_RELOAD_MS) return false;
  try {
    storage.setItem(KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}

/** `reloadForStaleBuild` on this page's session storage; false when storage is unavailable. */
export function reloadIfStale(): boolean {
  let storage: Storage | null = null;
  try {
    storage = sessionStorage;
  } catch {
    storage = null;
  }
  return storage !== null && reloadForStaleBuild(storage, Date.now(), () => window.location.reload());
}
