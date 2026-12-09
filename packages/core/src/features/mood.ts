/**
 * Mood proxy: valence and arousal from the features the pipeline already has.
 *
 * Arousal follows energy, onset density, brightness, bass share and tempo.
 * Valence follows mode, brightness, noisiness and syncopation, weighted by the
 * key confidence. Both are heavily smoothed: mood is a slow prior for palette
 * and scene choice, never a beat-locked control. Confidence drops when the key
 * is unknown or the signal is very quiet.
 */

import type { KeyMode } from './chroma';

export interface MoodInput {
  loud: number;
  levelDb: number;
  centroid: number;
  flatness: number;
  onsetRate: number;
  lowRatio: number;
  mode: KeyMode;
  keyConfidence: number;
  pulseClarity: number;
  syncopation: number;
  bpm: number;
}

export interface MoodValues {
  /** 0..1; negative to positive. */
  valence: number;
  /** 0..1; calm to intense. */
  arousal: number;
  /** 0..1; how much to trust the two values. */
  confidence: number;
}

export class MoodFeatures {
  private valence = 0.5;
  private arousal = 0.5;
  private confidence = 0;

  onBeat(input: MoodInput): MoodValues {
    const energy = Math.min(1, Math.max(0, input.loud));
    const tempo = Math.min(1, Math.max(0, (input.bpm - 60) / 120));
    const onsets = Math.min(1, Math.max(0, input.onsetRate / 8));
    const brightness = Math.min(1, Math.max(0, input.centroid));
    const noise = Math.min(1, Math.max(0, input.flatness));
    const bass = Math.min(1, Math.max(0, input.lowRatio));
    const keyConf = Math.min(1, Math.max(0, input.keyConfidence));
    const pulse = Math.min(1, Math.max(0, input.pulseClarity));
    const sync = Math.min(1, Math.max(0, input.syncopation));
    const modeSign = input.mode === 'major' ? 1 : input.mode === 'minor' ? -1 : 0;

    const arousalRaw = Math.min(
      1,
      Math.max(0, 0.35 * energy + 0.2 * onsets + 0.15 * brightness + 0.15 * bass + 0.15 * tempo),
    );
    const valenceRaw = Math.min(
      1,
      Math.max(
        0,
        0.5 +
          0.2 * modeSign * keyConf +
          0.15 * (brightness - 0.5) -
          0.1 * noise +
          0.1 * (1 - noise) -
          0.1 * Math.abs(sync - 0.5) * 2,
      ),
    );
    const confidenceRaw =
      Math.min(1, Math.max(0, 0.35 + 0.4 * keyConf + 0.25 * pulse)) * (input.levelDb > -55 ? 1 : 0.5);

    this.valence += 0.08 * (valenceRaw - this.valence);
    this.arousal += 0.12 * (arousalRaw - this.arousal);
    this.confidence += 0.1 * (confidenceRaw - this.confidence);
    return { valence: this.valence, arousal: this.arousal, confidence: this.confidence };
  }

  reset(): void {
    this.valence = 0.5;
    this.arousal = 0.5;
    this.confidence = 0;
  }
}
