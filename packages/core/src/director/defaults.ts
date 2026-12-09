import type { DirectorState } from './types';

export interface DirectorConfig {
  /** Level fall below the groove (dB) that, without kicks, reads as a breakdown at once. */
  clearBreakDb: number;
  /** Level step (dB) over the loudest build beat that makes a bar-line kick a drop when the build had no gap. */
  dropStepDb: number;
  buildEnterTension: number;
  buildExitTension: number;
  /** Bars COOLDOWN lasts before it settles into GROOVE. */
  cooldownMinBars: number;
  dropLockoutBars: number;
  /** Bars after a build during which a kick return still counts as its drop. */
  buildMemoryBars: number;
  /** Tension the build strobe needs before it starts (it stops below buildExitTension). */
  buildStrobeTension: number;
  /** Bars between automatic cuts per state (0: never), aligned to the phrase anchor. */
  phraseBars: Record<DirectorState, number>;
  /** Default phrase length in bars; 16 is used when the last section was a multiple of 16. */
  phraseLen: number;
  /** A breakdown shorter than this never ends in a DROP. */
  breakdownMinBars: number;
  /** A kick return after a breakdown is a DROP when its beat is this far above the breakdown (dB)... */
  returnStepDb: number;
  /** ...and no further than this below the groove that preceded it (dB). Decided one beat late. */
  returnMarginDb: number;
  /**
   * On the fast path the returning kick itself must be this much harder than
   * the groove's kicks (dB, short window after the onset) to be a DROP at once.
   */
  returnFastStepDb: number;
  /** A kickless build drops on a kick no softer than this below the groove's kicks (dB). */
  buildKickMarginDb: number;
  /**
   * A build's drop is confirmed when its beat is no softer than this below the
   * groove's kicks (dB); also the floor a fast-path drop is retracted under.
   */
  buildConfirmDb: number;
  /** Length of the level measurement after a kick onset (ms). */
  probeMs: number;
  /** PEAK winds down once two bars sit this far below its first bars (dB). */
  peakExitDb: number;
  /** PEAK winds down at the first phrase boundary after this many bars. */
  peakMaxBars: number;
  /** Bars of build after which the strobe reaches its fastest stage on its own. */
  buildStrobeBars: number;
  /** Tension and roll density (onsets/beat) that make the next phrase boundary an expected drop. */
  predropTension: number;
  predropRoll: number;
  /** An armed beat becomes a drop when a kick onset lands no later than this after it (ms). */
  dropConfirmMs: number;
  /** Typical delay of the kick onset detector (ms), subtracted from the time it reports. */
  kickLatencyMs: number;
  /** In auto style mode a breakdown moves to the next style set once the set has run this many bars. */
  styleMinBars: number;
  /** ...and a groove, cooldown or ambient phrase cut does once it has run this many. */
  styleMaxBars: number;
}

export const DEFAULT_DIRECTOR_CONFIG: DirectorConfig = {
  clearBreakDb: 10,
  dropStepDb: 3,
  buildEnterTension: 0.6,
  buildExitTension: 0.4,
  cooldownMinBars: 4,
  dropLockoutBars: 8,
  buildMemoryBars: 2,
  buildStrobeTension: 0.7,
  phraseBars: { AMBIENT: 16, GROOVE: 8, BUILDUP: 0, DROP: 0, COOLDOWN: 8, PEAK: 4 },
  phraseLen: 8,
  breakdownMinBars: 4,
  returnStepDb: 6,
  returnMarginDb: 1.5,
  returnFastStepDb: 1,
  buildKickMarginDb: 3,
  buildConfirmDb: 6,
  probeMs: 16,
  peakExitDb: 4,
  peakMaxBars: 32,
  buildStrobeBars: 8,
  predropTension: 0.8,
  predropRoll: 5,
  dropConfirmMs: 100,
  kickLatencyMs: 7,
  styleMinBars: 32,
  styleMaxBars: 64,
};
