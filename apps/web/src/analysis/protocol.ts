import type {
  CueMsg,
  DirectorState,
  EnvMsg,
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
      modelUrl: string;
      manifestUrl: string;
      melUrl: string;
      /**
       * The page's performance.timeOrigin. The worker's performance.now() has
       * its own origin, so without this its "control-wall" times are offset
       * from the page's by the worker's start delay.
       */
      timeOrigin?: number;
    }
  | { type: 'reset' }
  | (ShowSettings & { type: 'settings' })
  | { type: 'catalog'; scenes: { id: string; tags: DirectorState[] }[] }
  | { type: 'midi'; status: number; data: number[] }
  | { type: 'command'; cmd: 'nextScene' | 'blackoutOn' | 'blackoutOff' }
  | { type: 'demo'; on: boolean };

export type WorkerToControl =
  | GridMsg
  | EnvMsg
  | ModMsg
  | CueMsg
  | MidiMsg
  | StatMsg
  | ErrorMsg
  | { type: 'progress'; value: number };
