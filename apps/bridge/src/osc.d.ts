declare module 'osc' {
  export interface OscArg {
    type: string;
    value: number | string | boolean | Uint8Array;
  }
  export interface UDPPortOptions {
    localAddress?: string;
    localPort?: number;
    remoteAddress?: string;
    remotePort?: number;
    metadata?: boolean;
    broadcast?: boolean;
  }
  export class UDPPort {
    constructor(options: UDPPortOptions);
    open(): void;
    close(): void;
    send(message: { address: string; args: OscArg[] }): void;
    on(event: string, listener: (...args: never[]) => void): void;
    removeAllListeners(): void;
  }
  const osc: { UDPPort: typeof UDPPort };
  export = osc;
}
