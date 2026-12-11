/** Audio input list and capture constraints, run in Node by the Playwright runner. */
import { expect, test } from '@playwright/test';
import { listAudioInputs, micConstraints } from '../src/audio/inputs';

test('the input list drops Chrome\'s aliases and numbers unlabelled inputs', () => {
  const devices = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default - MOTU M4' },
    { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Headset' },
    { kind: 'audioinput', deviceId: 'motu', label: 'In 1-2 (MOTU M4)' },
    { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers' },
    { kind: 'audioinput', deviceId: 'mic', label: '' },
  ] as const;
  expect(listAudioInputs(devices)).toEqual([
    { id: 'motu', label: 'In 1-2 (MOTU M4)' },
    { id: 'mic', label: 'Input 2' },
  ]);
});

test('capture asks for a raw signal, both channels, and the chosen device exactly', () => {
  const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
  expect(micConstraints(null)).toEqual(raw);
  expect(micConstraints('motu')).toEqual({ ...raw, deviceId: { exact: 'motu' } });
});
