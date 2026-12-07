/** Exact port of Beat This! Live's shifted causal local max postprocessor. */

export interface SclmOptions {
  fps: number;
  shift: number;
  lookahead: number;
  beatThreshold: number;
  downbeatThreshold: number;
  beatCooldown: number;
  downbeatCooldown: number;
}

export interface SclmEvent {
  /** Label frame the beat is at. */
  labelFrame: number;
  /** Seconds from stream start. */
  time: number;
  downbeat: boolean;
  /** Highest downbeat logit in the peak window: the beat's downbeat evidence. */
  downbeatLogit: number;
}

export class ShiftedCausalLocalMax {
  private winB: number[] = [];
  private winD: number[] = [];
  private lastBeat = -1e9;
  private lastDown = -1e9;

  constructor(private readonly p: SclmOptions) {}

  push(t: number, beatLogit: number, downbeatLogit: number): SclmEvent | null {
    const { fps, shift, lookahead, beatThreshold, downbeatThreshold } = this.p;
    const winLen = 2 * lookahead + 1;
    this.winB.push(beatLogit);
    this.winD.push(downbeatLogit);
    if (this.winB.length > winLen) {
      this.winB.shift();
      this.winD.shift();
    }
    if (this.winB.length < winLen) return null;

    const cB = this.winB[lookahead];
    let neighB = -Infinity;
    for (let i = 0; i < winLen; i++) if (i !== lookahead && this.winB[i] > neighB) neighB = this.winB[i];
    if (!(cB >= beatThreshold && cB >= neighB && t - this.lastBeat >= this.p.beatCooldown)) return null;

    const time = (t + shift - lookahead) / fps;
    const labelFrame = t + shift - lookahead;
    this.lastBeat = t;

    let downbeat = false;
    let maxD = -Infinity;
    for (let i = 0; i < winLen; i++) if (this.winD[i] > maxD) maxD = this.winD[i];
    if (maxD >= downbeatThreshold && t - this.lastDown >= this.p.downbeatCooldown) {
      downbeat = true;
      this.lastDown = t;
    }
    return { labelFrame, time, downbeat, downbeatLogit: maxD };
  }

  reset(): void {
    this.winB = [];
    this.winD = [];
    this.lastBeat = -1e9;
    this.lastDown = -1e9;
  }
}
