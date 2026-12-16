/** Start-card browser notes, run in Node by the Playwright runner: what Safari and an old browser are told. */
import { expect, test } from '@playwright/test';
import { preflight } from '../src/shared/preflight';

const CAPABLE = { simd: true, audioWorklet: true, decompressionStream: true };

test('Safari on a Mac is told what it cannot do', () => {
  const { problems, notes } = preflight({ kind: 'safari', mac: true, secure: true, ...CAPABLE });
  expect(problems).toEqual([]);
  expect(notes).toHaveLength(4);
  const text = notes.join('\n');
  expect(text).toContain('Web MIDI');
  expect(text).toContain('http://localhost:8787');
  expect(text).toContain('pop-ups');
  expect(text).toContain('seven days');
});

test('Safari on a page that is not served over HTTPS gets no mixed-content note', () => {
  const { problems, notes } = preflight({ kind: 'safari', mac: true, secure: false, ...CAPABLE });
  expect(problems).toEqual([]);
  expect(notes).toHaveLength(3);
  expect(notes.join('\n')).not.toContain('HTTPS');
});

test('Chrome on a Mac has nothing to explain', () => {
  expect(preflight({ kind: 'chromium', mac: true, secure: true, ...CAPABLE })).toEqual({ problems: [], notes: [] });
});

test('a browser without SIMD or DecompressionStream is told what is missing', () => {
  expect(preflight({ kind: 'chromium', mac: false, secure: false, ...CAPABLE, simd: false }).problems).toEqual([
    expect.stringContaining('Safari 16.4'),
  ]);
  expect(
    preflight({ kind: 'chromium', mac: false, secure: false, ...CAPABLE, decompressionStream: false }).problems,
  ).toEqual([expect.stringContaining('3D scenes')]);
});
