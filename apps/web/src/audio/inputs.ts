/** Audio input devices for the Microphone / line source: the list the HUD offers and the capture constraints. */

export interface AudioInput {
  id: string;
  label: string;
}

/**
 * The browser's audio inputs, without Chrome's `default` and `communications`
 * aliases (they duplicate a real device). Labels are empty until the page has
 * microphone permission; those inputs are numbered.
 */
export function listAudioInputs(devices: ReadonlyArray<Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>>): AudioInput[] {
  const out: AudioInput[] = [];
  for (const d of devices) {
    if (d.kind !== 'audioinput' || !d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications') continue;
    out.push({ id: d.deviceId, label: d.label || `Input ${out.length + 1}` });
  }
  return out;
}

/**
 * Capture constraints: raw signal (no echo cancellation, noise suppression or
 * gain control) and up to two channels, so a stereo line feed arrives as both
 * channels and is mixed to mono by the capture node rather than cut to the
 * left one. A chosen device is required exactly: a missing interface is an
 * error, not a silent switch to the laptop microphone.
 */
export function micConstraints(deviceId: string | null): MediaTrackConstraints {
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
  };
}

/**
 * Capture latency from a track, in ms: Chrome's `track.stats` (ms; the
 * average since the last read, which restarts the average) or else the
 * `latency` setting (seconds, a nominal value: `measured` false). Null when
 * the browser reports neither.
 */
export function trackInputLatency(
  track: { stats?: unknown; getSettings?: () => unknown } | null,
): { ms: number; measured: boolean } | null {
  if (!track) return null;
  const stats = track.stats as { averageLatency?: unknown; latency?: unknown; resetLatency?: () => void } | undefined;
  for (const v of [stats?.averageLatency, stats?.latency]) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 2000) {
      stats?.resetLatency?.();
      return { ms: v, measured: true };
    }
  }
  const settings = track.getSettings?.() as { latency?: unknown } | undefined;
  const v = settings?.latency;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 2) return { ms: v * 1000, measured: false };
  return null;
}
