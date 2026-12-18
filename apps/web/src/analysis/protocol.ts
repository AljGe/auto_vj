import type {
  CueMsg,
  DirectorCommand,
  DirectorState,
  EnvMsg,
  SceneLevel,
  ErrorMsg,
  GridMsg,
  MidiMsg,
  ModMsg,
  ShowSettings,
  StatMsg,
} from '@autovj/core';

export type ControlToWorker =
  | {
      type: 'init';
      port: MessagePort;
      /** Optional second port forwarded to the capture worklet for the low-latency envelope worker. */
      envPort?: MessagePort;
      modelUrl: string;
      manifestUrl: string;
      melUrl: string;
      /**
       * The page's performance.timeOrigin. The worker's performance.now() has
       * its own origin, so without this its "control-wall" times are offset
       * from the page's by the worker's start delay.
       */
      timeOrigin?: number;
      /**
       * Run the model on WebGPU, on the high-performance adapter, with its caches
       * kept on the GPU. Falls back to wasm when WebGPU is unavailable.
       */
      webgpu?: boolean;
      /** Model to load when its manifest is missing: the shipped default. */
      fallbackModelUrl?: string;
      fallbackManifestUrl?: string;
    }
  | { type: 'reset' }
  | (ShowSettings & { type: 'settings' })
  | { type: 'catalog'; scenes: { id: string; tags: DirectorState[]; styles?: string[]; level?: SceneLevel }[] }
  | { type: 'midi'; status: number; data: number[] }
  | { type: 'command'; cmd: DirectorCommand }
  | { type: 'cutTo'; sceneId: string }
  /** Cut to the next scene through one transition, over `beats` beats from now. */
  | { type: 'transition'; fx: string; beats: number }
  | { type: 'showpieceStart'; id: string; autoAdvance?: boolean; initialAct?: number }
  | { type: 'showpieceStep'; target: number | 'next' | 'prev'; quantize?: boolean; id?: string }
  | { type: 'showpieceStop'; smooth?: boolean }
  | { type: 'showpieceAuto'; on: boolean }
  | { type: 'demo'; on: boolean };

export type WorkerToControl =
  | GridMsg
  | EnvMsg
  | ModMsg
  | CueMsg
  | MidiMsg
  | StatMsg
  | ErrorMsg
  | { type: 'progress'; value: number }
  /** What the analysis actually runs on; `note` says why it differs from what was asked. */
  | { type: 'analysis'; backend: 'wasm' | 'webgpu'; model: string; note?: string };
