/** What this browser cannot do on this page, decided once at start. Pure, so the texts are checked in Node. */

import { browserKind, hasWasmSimd, isMacUserAgent } from './browser';
import type { BrowserKind } from './browser';

export interface PreflightFacts {
  kind: BrowserKind;
  mac: boolean;
  /** The page is served over HTTPS (a hosted copy, not the bridge's own copy). */
  secure: boolean;
  simd: boolean;
  audioWorklet: boolean;
  decompressionStream: boolean;
}

export interface Preflight {
  /** The show cannot run here. */
  problems: string[];
  /** It runs, with these gaps. */
  notes: string[];
}

const TOO_OLD = 'It needs Safari 16.4 or later, or a current Chrome, Edge or Firefox.';

export function preflight(f: PreflightFacts): Preflight {
  const problems: string[] = [];
  const notes: string[] = [];
  if (!f.simd) problems.push(`This browser cannot run the beat model (no WebAssembly SIMD). ${TOO_OLD}`);
  if (!f.audioWorklet) problems.push(`This browser cannot capture audio (no AudioWorklet). ${TOO_OLD}`);
  if (!f.decompressionStream) problems.push(`This browser cannot load the 3D scenes (no DecompressionStream). ${TOO_OLD}`);
  if (f.kind === 'safari') {
    notes.push('Safari has no Web MIDI: MIDI clock and notes need Chrome or Edge.');
    if (f.secure) {
      notes.push(
        'Safari will not let a page served over HTTPS talk to a bridge over ws:// or http://. For WLED and OSC use Chrome or Edge, or open the app from the bridge itself: http://localhost:8787.',
      );
    }
    notes.push(
      'Safari blocks the output window until pop-ups are allowed: when the address bar shows the blocked pop-up, click it and allow them.',
    );
    notes.push(
      'Safari deletes the saved settings of a site that was not used for seven days. Export them (About card) before a long break.',
    );
  }
  return { problems, notes };
}

export function preflightFacts(): PreflightFacts {
  const userAgent = navigator.userAgent;
  return {
    kind: browserKind(userAgent),
    mac: isMacUserAgent(userAgent),
    secure: window.location.protocol === 'https:',
    simd: hasWasmSimd(),
    audioWorklet: typeof AudioWorkletNode !== 'undefined',
    decompressionStream: typeof DecompressionStream !== 'undefined',
  };
}
