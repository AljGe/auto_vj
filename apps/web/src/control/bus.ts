import type { CueMsg, EnvMsg, GridMsg, ModMsg, Palette } from '@autovj/core';
import type { SceneSpec, VisualRestore } from '@autovj/visuals';
import type { GpuTier } from '../output/gpuProfile';
import type { StingCounts } from '../stings/timing';
import type { StingDef } from '../stings/types';

/** Channel protocol between the control window and the output window. */

export interface OutputSettings {
  /** Scene resolution, or its ceiling when `renderAuto` is on. */
  renderScale: number;
  /** Lower the scene resolution when frames would miss the display refresh. */
  renderAuto: boolean;
  /** Most frames a second the output draws; 0 or missing: every refresh. */
  fpsCap?: number;
  calibrationFlash: boolean;
  visualOffsetMs: number;
  /** A dedicated GPU: full-size photos and a larger image cache. Missing: integrated. */
  dedicatedGpu?: boolean;
}

export type ChannelMessage =
  | (GridMsg & { t: 'grid' })
  | (EnvMsg & { t: 'env' })
  | (ModMsg & { t: 'mod' })
  /** Four palette stops sampled from the output's last rendered frame. */
  | { t: 'colors'; palette: Palette[] }
  | (CueMsg & { t: 'cue' })
  | { t: 'scenes'; scenes: SceneSpec[] }
  /**
   * The scene list without shader sources: a toggle or a slider reset. The
   * output keeps its copy of every other field and merges these in.
   */
  | { t: 'scenePatch'; scenes: Array<Pick<SceneSpec, 'id' | 'enabled' | 'params'>> }
  /** One slider moved: `index` is the position in the scene's `params`. */
  | { t: 'sceneParam'; id: string; index: number; value: number }
  | (OutputSettings & { t: 'settings' })
  /** The whole sting list (import, delete, start-up). */
  | { t: 'stings'; stings: StingDef[] }
  /** Fields of one sting changed; never carries the SVG. */
  | { t: 'stingPatch'; id: string; patch: Partial<Omit<StingDef, 'id' | 'svg' | 'builtin'>> }
  /** Manual trigger: play sting `id` at control-wall time `at` (visual offset included). */
  | { t: 'stingFire'; id: string; at: number; period: number; meter: number }
  | {
      t: 'snapshot';
      /** The control page's performance.timeOrigin: the shared clock reference. */
      timeOrigin: number;
      grid: GridMsg | null;
      mod: ModMsg;
      env: EnvMsg;
      scenes: SceneSpec[];
      settings: OutputSettings;
      visual: VisualRestore;
      stings: StingDef[];
      stingCounts: StingCounts;
    }
  | { t: 'ping'; t1: number }
  | { t: 'pong'; t1: number; t2: number; timeOrigin: number }
  | { t: 'hello' }
  | { t: 'ready' }
  /**
   * Output status, once a second: frame rate, WebGL health, scenes whose shader
   * failed, the scene scale in use and whether the GPU reports its frame time.
   */
  | {
      t: 'fps';
      value: number;
      ok?: boolean;
      failed?: string[];
      scale?: number;
      gpuTimed?: boolean;
      refreshHz?: number;
      /** Every enabled scene has compiled; missing from older output pages. */
      warm?: boolean;
      /** Auto-detected output GPU tier from the WebGL2 renderer string. */
      gpuTier?: GpuTier;
      /** Age of the audio envelopes on arrival (control clock), p50 over the second; ms. */
      envAgeMs?: number;
      /** Frame start to GPU completion, p50 over the second; ms. */
      doneMs?: number;
      /** One display refresh, as measured; ms. */
      frameMs?: number;
    }
  /** The output window is closing. */
  | { t: 'bye' }
  /** Ask a connected output window to bring itself to the front, or (`close`) to close. */
  | { t: 'raise'; close?: boolean }
  | { t: 'shutdown' };

export interface Bus {
  post(msg: ChannelMessage): void;
  onMessage(cb: (msg: ChannelMessage) => void): () => void;
  close(): void;
}

export class LocalBus implements Bus {
  private readonly listeners = new Set<(msg: ChannelMessage) => void>();

  post(msg: ChannelMessage): void {
    for (const listener of this.listeners) listener(msg);
  }

  onMessage(cb: (msg: ChannelMessage) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close(): void {
    this.listeners.clear();
  }
}

export class ChannelBus implements Bus {
  private readonly channel: BroadcastChannel;
  private readonly listeners = new Set<(msg: ChannelMessage) => void>();
  private readonly handle = (event: MessageEvent<ChannelMessage>): void => {
    for (const listener of this.listeners) listener(event.data);
  };

  constructor(name = 'autovj') {
    this.channel = new BroadcastChannel(name);
    this.channel.onmessage = this.handle;
  }

  post(msg: ChannelMessage): void {
    this.channel.postMessage(msg);
  }

  onMessage(cb: (msg: ChannelMessage) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  close(): void {
    this.listeners.clear();
    this.channel.close();
  }
}
