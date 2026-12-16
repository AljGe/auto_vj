/** Which browser and platform this is, read from the user-agent string, plus the facts no other API reports. */

export type BrowserKind = 'safari' | 'chromium' | 'firefox' | 'other';

export function browserKind(userAgent: string): BrowserKind {
  if (/\bFirefox\//.test(userAgent)) return 'firefox';
  if (/\b(?:Chrome|Chromium|CriOS|Edg|OPR)\//.test(userAgent)) return 'chromium';
  if (/\bSafari\//.test(userAgent)) return 'safari';
  return 'other';
}

export function isMacUserAgent(userAgent: string): boolean {
  return /\bMacintosh\b/.test(userAgent);
}

// Smallest module that needs WebAssembly SIMD: (func (result v128) (v128.const i32x4 0 0 0 0)).
const SIMD_PROBE = Uint8Array.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03, 0x02, 0x01, 0x00,
  0x0a, 0x16, 0x01, 0x14, 0x00, 0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x0b,
]);

/** Whether the engine runs the beat model's wasm, which uses SIMD (Safari 16.4, Chrome 91, Firefox 89). */
export function hasWasmSimd(wasm: Pick<typeof WebAssembly, 'validate'> = WebAssembly): boolean {
  try {
    return wasm.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/** The hint under the source buttons. */
export function systemAudioHint(mac: boolean): string {
  if (!mac) {
    return 'System audio: in the browser picker choose the tab that plays the music and tick "Also share tab audio", or the entire screen and tick "Share system audio" (Windows only). A shared window carries no audio.';
  }
  return 'System audio on a Mac: Chrome 141 or later on macOS 14.2 or later can share the audio of a tab (tick "Also share tab audio") or of the whole screen (tick "Also share system audio"). Safari and Firefox cannot; feed the music into an audio interface and pick it under Input.';
}

/** Why a share carried no audio track. */
export function noAudioTrackMessage(mac: boolean): string {
  if (!mac) {
    return 'the shared surface carried no audio track: in the Chrome/Edge picker choose the tab playing the music and tick \'Also share tab audio\', or the entire screen and tick \'Share system audio\' (Windows only). Sharing a window never carries audio in Chrome.';
  }
  return 'the shared surface carried no audio track: in the Chrome picker tick "Also share tab audio" on the tab that plays the music, or share the entire screen and tick "Also share system audio" (Chrome 141 or later on macOS 14.2 or later). A shared window carries no audio.';
}
