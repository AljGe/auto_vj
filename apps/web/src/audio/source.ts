import { StreamResampler } from '@autovj/core';
import processorSource from './capture-processor.js?raw';
import { micConstraints, trackInputLatency } from './inputs';
import { browserKind, isMacUserAgent, noAudioTrackMessage } from '../shared/browser';

export class UnsupportedBrowserError extends Error {}

export type SourceKind = 'mic' | 'system' | 'file' | 'demo';

/** Lead between scheduling a file and its first sample, so both contexts can start on it. */
const FILE_START_LEAD = 0.15;
/** Monitor/analysis disagreement (seconds) that triggers a re-sync of the monitor. */
const MONITOR_TOLERANCE = 0.04;
const MONITOR_CHECK_MS = 2000;
/** Half the worklet resampler's kernel at 44.1-48 kHz. */
const RESAMPLER_DELAY_MS = 0.75;

/** Thrown inside a source start that was overtaken by a newer start or a stop. */
class Superseded extends Error {}

interface FilePlayback {
  buffer: AudioBuffer;
  source: AudioBufferSourceNode;
  /** Analysis-context time of the file's first sample. */
  startAt: number;
  monitorBuffer: AudioBuffer | null;
  monitorSource: AudioBufferSourceNode | null;
  strikes: number;
}

/**
 * Output-device time of a context position, on the page's performance clock
 * (ms). Null while the context has not reported a usable timestamp yet.
 */
function outputClock(ctx: AudioContext): { contextTime: number; performanceTime: number } | null {
  if (typeof ctx.getOutputTimestamp !== 'function') return null;
  const stamp = ctx.getOutputTimestamp();
  const contextTime = stamp.contextTime ?? 0;
  const performanceTime = stamp.performanceTime ?? 0;
  if (!(performanceTime > 0) || !(contextTime > 0)) return null;
  return { contextTime, performanceTime };
}

/**
 * Owns the analysis AudioContext and the capture worklet. Every source feeds
 * the same worklet node, whose port is handed to the analysis worker (so this
 * class never talks to the worklet itself). The context runs at the device
 * rate and the worklet downsamples to 22.05 kHz: a 22.05 kHz context would
 * make the browser resample the microphone stream, which costs about 10 ms of
 * latency and as much jitter.
 *
 * The analysis context is suspended whenever no source is connected: the
 * worklet then stops posting and the model does not run on silence.
 *
 * Files are monitored through a second device-rate context: both copies are
 * started for the same output-device instant (AudioContext.getOutputTimestamp),
 * so the audience hears the file at exactly the time the silent analysis copy
 * "plays". Sync calibration therefore means what it always did: the offset
 * between the analysis context's output and the picture.
 */
export class AudioCapture {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private mediaStream: MediaStream | null = null;
  private mediaSource: MediaStreamAudioSourceNode | null = null;
  private file: FilePlayback | null = null;
  private monitorCtx: AudioContext | null = null;
  private monitorGain: GainNode | null = null;
  private monitorOn = true;
  private monitorTimer: number | null = null;
  private workletUrl: string | null = null;
  /** Bumped by every start and stop; an async start that finds it changed backs out. */
  private session = 0;
  /** The worklet node being built, shared by concurrent callers of the same session. */
  private creating: Promise<AudioWorkletNode> | null = null;
  private creatingSession = 0;

  /** The current source ended by itself (file played out, share stopped, device unplugged). */
  onEnded: () => void = () => {};

  async create(): Promise<AudioWorkletNode> {
    if (this.node) return this.node;
    if (this.creating && this.creatingSession === this.session) return this.creating;
    const session = this.session;
    this.creatingSession = session;
    this.creating = this.createOnce(session);
    try {
      return await this.creating;
    } finally {
      this.creating = null;
    }
  }

  private async createOnce(session: number): Promise<AudioWorkletNode> {
    const AudioContextCtor = window.AudioContext;
    if (!AudioContextCtor || typeof AudioWorkletNode === 'undefined') {
      throw new UnsupportedBrowserError('this browser has no AudioWorklet support');
    }
    // Device rate: the worklet downsamples to the analysis rate itself.
    const ctx = new AudioContextCtor({ latencyHint: 'interactive' });
    try {
      const resampler = `const StreamResampler = (${StreamResampler.toString()});\n`;
      this.workletUrl = URL.createObjectURL(new Blob([resampler, processorSource], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(this.workletUrl);
    } catch (err) {
      if (this.workletUrl) URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
      await ctx.close();
      throw new UnsupportedBrowserError(`could not load the capture worklet: ${String(err)}`);
    }
    if (session !== this.session) {
      await ctx.close();
      throw new Superseded('superseded by another source');
    }
    const node = new AudioWorkletNode(ctx, 'autovj-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    // The worklet must reach the destination to be pulled; muted, so the
    // analysis copy is never heard.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink);
    sink.connect(ctx.destination);
    this.ctx = ctx;
    this.node = node;
    this.sink = sink;
    // Idle until a source is connected.
    void ctx.suspend().catch(() => undefined);
    return node;
  }

  /** Capture an input device (null: the browser's default), e.g. a line feed through an audio interface. */
  async useMic(deviceId: string | null = null, deviceLabel = ''): Promise<void> {
    const session = this.begin();
    await this.create();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('microphone capture needs a secure context (https or localhost)');
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(deviceId) });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
        throw new Error(
          `The audio input ${deviceLabel ? `"${deviceLabel}" ` : ''}is not connected. Plug it in or pick another input, then press Microphone again.`,
        );
      }
      throw err;
    }
    await this.attachStream(stream, session);
  }

  async useSystemAudio(): Promise<void> {
    const kind = browserKind(navigator.userAgent);
    if (kind === 'firefox') {
      throw new Error(
        'Firefox cannot capture audio from a screen or tab share (its picker has no audio option). ' +
          'Use Chrome or Edge for system audio, or feed a loopback device into Microphone.',
      );
    }
    if (kind === 'safari') {
      throw new Error(
        'Safari cannot capture audio from a screen or tab share. Feed the music into an audio interface and pick it under Input, or use Chrome 141 or later on macOS 14.2 or later.',
      );
    }
    const session = this.begin();
    await this.create();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('system audio capture needs a secure context (https or localhost)');
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    for (const track of stream.getVideoTracks()) {
      track.stop();
      stream.removeTrack(track);
    }
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error(noAudioTrackMessage(isMacUserAgent(navigator.userAgent)));
    }
    await this.attachStream(stream, session);
  }

  async useFile(file: File, monitor: boolean): Promise<void> {
    const session = this.begin();
    this.monitorOn = monitor;
    const node = await this.create();
    const ctx = this.ctx!;
    const bytes = await file.arrayBuffer();
    this.check(session);

    // The monitor context is optional: without it the show still runs, silent.
    const monitorCtx = this.ensureMonitor();
    const [buffer, monitorBuffer] = await Promise.all([
      ctx.decodeAudioData(bytes.slice(0)),
      monitorCtx ? monitorCtx.decodeAudioData(bytes).catch(() => null) : Promise.resolve(null),
    ]);
    this.check(session);

    await ctx.resume();
    if (monitorCtx) await monitorCtx.resume().catch(() => undefined);
    this.check(session);
    if (monitorCtx && monitorBuffer) await this.outputClocksReady(ctx, monitorCtx);
    this.check(session);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(node);
    const startAt = ctx.currentTime + FILE_START_LEAD;
    source.onended = () => {
      if (this.file?.source === source) this.endedByItself(session);
    };
    source.start(startAt);
    this.file = { buffer, source, startAt, monitorBuffer, monitorSource: null, strikes: 0 };
    this.startMonitor();
    this.monitorTimer = window.setInterval(() => this.checkMonitor(), MONITOR_CHECK_MS);
  }

  /** Monitor on/off for the file source. Takes effect at once, in sync. */
  setMonitor(on: boolean): void {
    this.monitorOn = on;
    if (this.monitorGain && this.monitorCtx) {
      this.monitorGain.gain.setTargetAtTime(on ? 1 : 0, this.monitorCtx.currentTime, 0.015);
    }
  }

  /**
   * Capture latency before the analysis sees the audio (ms): what the browser
   * reports for the input track (`measured`: from track stats, not the nominal
   * setting) plus the worklet resampler. Null with no captured stream: a file
   * goes straight into the analysis.
   */
  inputLatency(): { ms: number; measured: boolean } | null {
    const ctx = this.ctx;
    const track = this.mediaStream?.getAudioTracks()[0] ?? null;
    if (!ctx || !track) return null;
    const reported = trackInputLatency(track);
    if (!reported) return null;
    const resampler = ctx.sampleRate === 22050 ? 0 : RESAMPLER_DELAY_MS;
    return { ms: reported.ms + resampler, measured: reported.measured };
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  /** Stop whatever is playing or captured and idle the analysis context. */
  stop(): void {
    this.session++;
    this.stopSources();
    void this.ctx?.suspend().catch(() => undefined);
    void this.monitorCtx?.suspend().catch(() => undefined);
  }

  async destroy(): Promise<void> {
    this.session++;
    this.stopSources();
    if (this.workletUrl) URL.revokeObjectURL(this.workletUrl);
    this.workletUrl = null;
    this.node?.disconnect();
    this.node = null;
    this.sink?.disconnect();
    this.sink = null;
    this.monitorGain?.disconnect();
    this.monitorGain = null;
    const closing = [this.ctx, this.monitorCtx].map((ctx) => ctx?.close().catch(() => undefined));
    this.ctx = null;
    this.monitorCtx = null;
    await Promise.all(closing);
  }

  /** A new source start: whatever ran before is stopped first. */
  private begin(): number {
    this.session++;
    this.stopSources();
    return this.session;
  }

  private check(session: number): void {
    if (session !== this.session) throw new Superseded('superseded by another source');
  }

  private async attachStream(stream: MediaStream, session: number): Promise<void> {
    if (session !== this.session || !this.ctx || !this.node) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Superseded('superseded by another source');
    }
    this.mediaStream = stream;
    this.mediaSource = this.ctx.createMediaStreamSource(stream);
    this.mediaSource.connect(this.node);
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (this.mediaStream === stream) this.endedByItself(session);
      });
    }
    await this.ctx.resume();
  }

  private endedByItself(session: number): void {
    if (session !== this.session) return;
    this.stop();
    this.onEnded();
  }

  private ensureMonitor(): AudioContext | null {
    if (this.monitorCtx) return this.monitorCtx;
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const gain = ctx.createGain();
      gain.gain.value = this.monitorOn ? 1 : 0;
      gain.connect(ctx.destination);
      this.monitorCtx = ctx;
      this.monitorGain = gain;
      return ctx;
    } catch {
      return null;
    }
  }

  /** Wait (briefly) until both contexts report output timestamps. */
  private async outputClocksReady(a: AudioContext, b: AudioContext): Promise<void> {
    const deadline = performance.now() + 400;
    while (performance.now() < deadline) {
      if (outputClock(a) && outputClock(b)) return;
      await new Promise((resolve) => window.setTimeout(resolve, 20));
    }
  }

  /**
   * Monitor-context time at which the file position that the analysis context
   * outputs at `analysisTime` reaches the output device, or null when either
   * context cannot say.
   */
  private monitorTimeFor(analysisTime: number): number | null {
    if (!this.ctx || !this.monitorCtx) return null;
    const a = outputClock(this.ctx);
    const m = outputClock(this.monitorCtx);
    if (!a || !m) return null;
    const performanceTime = a.performanceTime + (analysisTime - a.contextTime) * 1000;
    return m.contextTime + (performanceTime - m.performanceTime) / 1000;
  }

  /** (Re)start the monitor copy so it lines up with the analysis copy. */
  private startMonitor(): void {
    const file = this.file;
    const ctx = this.ctx;
    const monitorCtx = this.monitorCtx;
    if (!file || !ctx || !monitorCtx || !this.monitorGain || !file.monitorBuffer) return;
    if (file.monitorSource) {
      file.monitorSource.onended = null;
      try {
        file.monitorSource.stop();
      } catch {
        /* never started */
      }
      file.monitorSource.disconnect();
      file.monitorSource = null;
    }
    this.monitorGain.gain.cancelScheduledValues(monitorCtx.currentTime);
    this.monitorGain.gain.value = this.monitorOn ? 1 : 0;
    // Pick a moment a little ahead on the analysis timeline and start the
    // monitor there, at the file position the analysis copy will have reached.
    const anchor = Math.max(file.startAt, ctx.currentTime + 0.08);
    const offset = anchor - file.startAt;
    if (offset >= file.monitorBuffer.duration) return;
    // Without output timestamps both contexts simply start the same lead ahead.
    const when = this.monitorTimeFor(anchor) ?? monitorCtx.currentTime + (anchor - ctx.currentTime);
    const source = monitorCtx.createBufferSource();
    source.buffer = file.monitorBuffer;
    source.connect(this.monitorGain);
    const late = Math.max(0, monitorCtx.currentTime - when);
    source.start(Math.max(when, monitorCtx.currentTime), offset + late);
    file.monitorSource = source;
    file.strikes = 0;
    this.monitorAnchor = { when, offset };
  }

  private monitorAnchor: { when: number; offset: number } | null = null;

  /**
   * Both contexts run off the same output device, so they should not drift;
   * if they do (a device change, an underrun), re-sync the monitor. Two
   * consecutive readings are needed: output timestamps jitter.
   */
  private checkMonitor(): void {
    const file = this.file;
    const ctx = this.ctx;
    if (!file || !ctx || !file.monitorSource || !this.monitorAnchor) return;
    const now = ctx.currentTime;
    if (now < file.startAt + 0.5) return;
    const expected = this.monitorTimeFor(now);
    if (expected === null) return;
    // File position the monitor would be at when the analysis copy is at `now`.
    const monitorPosition = this.monitorAnchor.offset + (expected - this.monitorAnchor.when);
    const error = monitorPosition - (now - file.startAt);
    if (Math.abs(error) <= MONITOR_TOLERANCE) {
      file.strikes = 0;
      return;
    }
    if (++file.strikes >= 2) this.startMonitor();
  }

  private stopSources(): void {
    if (this.monitorTimer !== null) {
      window.clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    this.monitorAnchor = null;
    if (this.file) {
      for (const source of [this.file.source, this.file.monitorSource]) {
        if (!source) continue;
        source.onended = null;
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
        source.disconnect();
      }
      this.file = null;
    }
    if (this.mediaSource) {
      this.mediaSource.disconnect();
      this.mediaSource = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) track.stop();
      this.mediaStream = null;
    }
  }
}

/** True for the error a start throws when a newer start or a stop overtook it. */
export function isSuperseded(err: unknown): boolean {
  return err instanceof Superseded;
}
