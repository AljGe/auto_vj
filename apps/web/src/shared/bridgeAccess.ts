/** Why this page cannot reach a bridge, or what to do when the browser's local-network permission was denied. */

import type { BrowserKind } from './browser';

/** The reason a bridge URL cannot work from this page, or null when it can be tried. */
export function bridgeBlockReason(bridgeUrl: string, page: { kind: BrowserKind; secure: boolean }): string | null {
  let url: URL;
  try {
    url = new URL(bridgeUrl);
  } catch {
    return null;
  }
  // WebKit treats a connection from an HTTPS page to a loopback address as mixed content (WebKit bug 171934).
  if (!page.secure || page.kind !== 'safari' || (url.protocol !== 'ws:' && url.protocol !== 'http:')) return null;
  return 'Safari will not let a page served over HTTPS talk to this bridge. Use Chrome or Edge, or open the app from the bridge itself: http://localhost:8787.';
}

export const LOCAL_NETWORK_BLOCKED =
  'The browser keeps this page from reaching this device or network. Click the icon left of the address bar, open Site settings, allow the local network (and the loopback network, where listed), then press Connect again.';

const LOOPBACK_HOST = /^(?:localhost|\[::1\]|127(?:\.\d{1,3}){3})$/;

/** Chrome 145+, Edge 145+ and Firefox 154+ ask before a public page reaches loopback; a denial outlives the prompt. */
export async function localNetworkDenied(): Promise<boolean> {
  // A page served from loopback (the bridge's own copy) reaches loopback without that permission.
  if (LOOPBACK_HOST.test(window.location.hostname)) return false;
  // 'loopback-network' throws a TypeError where the name is unknown; the older 'local-network-access' crashes the renderer and is never asked for.
  if (!navigator.permissions?.query) return false;
  try {
    const status = await navigator.permissions.query({ name: 'loopback-network' as PermissionName });
    return status.state === 'denied';
  } catch {
    return false;
  }
}
