/**
 * Per-beat macro features: loudness relative to the recent range, brightness,
 * onset density and the "tension" the Show Director uses to spot build-ups.
 * All windows are in beats so the features stay tempo independent.
 *
 * Tension is lift x arm. `lift` measures how far the last beats sit above a
 * calm baseline in the build markers of electronic music: snare-roll density,
 * low end filtered away, brightness, noisiness and level. `arm` integrates
 * `rise`, the evidence that those markers are still climbing in stages or as
 * a ramp, so a single step (a groove entering) never reads as a build. The
 * baseline freezes while tension is up, which keeps tension from sagging
 * mid-build; it is released when the low end returns with a kick (a drop) or
 * the music goes quiet.
 */

export interface BeatFrameEnv {
  rms: number;
}

export interface BeatFrameSpectral {
  centroid: number;
  flatness: number;
  onset: boolean;
  /** Linear RMS of the whole analysis frame; preferred over `env.rms`. */
  level?: number;
  /** Share of the frame energy below 150 Hz. */
  lowRatio?: number;
  /** Onset in the snare/noise band. */
  rollOnset?: boolean;
}

export interface BeatFeatures {
  loud: number;
  levelDb: number;
  kickPresent: boolean;
  centroid: number;
  flatness: number;
  onsetRate: number;
  tension: number;
  /** Share of the beat's energy below 150 Hz, 0..1. */
  lowRatio?: number;
  /** Snare/noise-band onsets per beat, mean of the last two beats (2 = 8ths, 4 = 16ths, 8 = 32nds). */
  rollRate?: number;
  /** 0..1 evidence that the build markers are still climbing. */
  rise?: number;
  /** 0..1 how far the build markers sit above the calm baseline. */
  lift?: number;
  /** The low end came back together with a kick on this beat (drop signature). */
  lowReturn?: boolean;

  // Slow feel features, filled by the pipeline when its feel modules run.
  /** 0..1, negative to positive mood. */
  valence?: number;
  /** 0..1, calm to intense. */
  arousal?: number;
  /** 0..1 confidence in valence/arousal. */
  moodConfidence?: number;
  /** Pitch class 0..11 (C = 0), or -1 when unknown. */
  key?: number;
  mode?: 'major' | 'minor' | 'unknown';
  keyConfidence?: number;
  /** 0..1; how unambiguous the pulse is. */
  pulseClarity?: number;
  /** 0..1; off-grid onset activity. */
  syncopation?: number;
  /** -1..1; positive means swung offbeats. */
  swing?: number;
  /** 0..1; spread of beat periods. */
  microtiming?: number;
  /** BPM change over the last few beats, per bar. */
  bpmDrift?: number;
  /** EBU R128 loudness values, LUFS. */
  lufsMomentary?: number;
  lufsShort?: number;
  lufsIntegrated?: number;
  /** Loudness range, LU. */
  lra?: number;
  /** Peak-to-loudness ratio, LU. */
  plr?: number;
  /** 0..1 short-term loudness normalised to the track's own range. */
  energy?: number;
  /** 0..1 bar-level novelty. */
  novelty?: number;
  /** True on a bar that looks like a section change. */
  boundary?: boolean;
}

const HISTORY = 64;
const BASE_ALPHA_CALM = 0.08;
const BASE_ALPHA_TENSE = 0.005;
const BASE_ALPHA_REBASE = 0.5;
const REBASE_BEATS = 4;
const CALM_TENSION = 0.35;
const ARM_GAIN = 0.2;
const ARM_DECAY = 0.04;
const RISE_DEADBAND = 0.2;
const ARM_DECAY_FLAT = 0.1;
const TENSION_ATTACK = 0.6;
const TENSION_RELEASE = 0.6;
const TENSION_HOLD_RELEASE = 0.04;
const LOW_RETURN = 0.1;
/** A returning low end must reach this share of the input's usual low share on kick beats. */
const LOW_PRESENT = 0.4;
/** Kick beats remembered for the input's usual low share. */
const LOW_REF_BEATS = 128;
const LOW_REF_MIN_BEATS = 8;
const LOW_REF_FLOOR = 0.02;
/**
 * Level fall (dB) a low-end return may show against the beats before it. An
 * input that hardly carries the low end (usual share below 0.3) hears little of
 * the bass coming back and much of the build's risers going away.
 */
const RETURN_FALL_DB = 1;
const RETURN_FALL_BANDLIMITED_DB = 6;
const KICK_GAP_BEATS = 6;
const LOW_RETURN_REFRACTORY = 4;
const QUIET_DROP_DB = 15;
/** A beat this far below the loudest recent beat is silence (never louder than SILENCE_FLOOR_DB). */
const SILENCE_REL_DB = -50;
const SILENCE_FLOOR_DB = -90;
const LOUD_DECAY_DB_PER_BEAT = 0.1;
const KICK_CARRY_FRAMES = 2;

function mean(values: number[], from = 0, to = values.length): number {
  const a = Math.max(0, from);
  const b = Math.min(values.length, to);
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += values[i];
  return sum / (b - a);
}

function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[idx];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** One build marker: per-beat history, calm baseline, lift above it and staged rise. */
class Marker {
  private values: number[] = [];
  private base = 0;
  private primed = false;
  lift = 0;
  rise = 0;

  constructor(
    private readonly liftScale: number,
    private readonly riseScale: number,
  ) {}

  push(value: number, baseAlpha: number): void {
    this.values.push(value);
    if (this.values.length > 12) this.values.shift();
    const n = this.values.length;
    if (!this.primed) {
      this.base = value;
      this.primed = true;
    }
    // Four-beat blocks cancel the kick/snare alternation inside a bar. A rise
    // only counts when the block before it already sat above the baseline.
    const recent = mean(this.values, n - 4);
    const before = mean(this.values, n - 8, n - 4);
    this.lift = clamp01((recent - this.base) / this.liftScale);
    this.rise = n >= 8 ? clamp01(Math.min(recent - before, before - this.base) / this.riseScale) : 0;
    this.base += baseAlpha * (recent - this.base);
  }

  reset(): void {
    this.values = [];
    this.base = 0;
    this.primed = false;
    this.lift = 0;
    this.rise = 0;
  }
}

export class StructureFeatures {
  private rmsSum = 0;
  private energySum = 0;
  private lowSum = 0;
  private levelFrames = 0;
  private centroidSum = 0;
  private flatnessSum = 0;
  private frameCount = 0;
  private onsets = 0;
  private rollOnsets = 0;
  private kickFirst = -1;
  private kickLast = -1;
  private firstFrameT = NaN;
  private lastFrameT = NaN;

  private levels: number[] = [];
  private onsetCounts: number[] = [];
  private lowRatios: number[] = [];
  private kickLows: number[] = [];
  private loudDb = -Infinity;
  private rollRates: number[] = [];
  private kickless = 0;
  private sinceLowReturn = LOW_RETURN_REFRACTORY;
  private quietBeats = 0;
  private rebase = 0;
  private arm = 0;
  private tension = 0;

  // Roll density in octaves, low-end loss, brightness, noisiness, level in dB.
  private readonly roll = new Marker(2, 0.5);
  private readonly lowLoss = new Marker(0.5, 0.1);
  private readonly bright = new Marker(0.25, 0.06);
  private readonly noise = new Marker(0.3, 0.08);
  private readonly level = new Marker(6, 0.75);

  onFrame(t: number, env: BeatFrameEnv, spectral: BeatFrameSpectral): void {
    if (spectral.level !== undefined) {
      const e = spectral.level * spectral.level;
      this.energySum += e;
      this.lowSum += e * (spectral.lowRatio ?? 0);
      this.levelFrames++;
    }
    this.rmsSum += env.rms;
    this.centroidSum += spectral.centroid;
    this.flatnessSum += spectral.flatness;
    this.frameCount++;
    if (spectral.onset) this.onsets++;
    if (spectral.rollOnset) this.rollOnsets++;
    if (Number.isNaN(this.firstFrameT)) this.firstFrameT = t;
    this.lastFrameT = t;
  }

  /** Record a kick hit for the beat being accumulated. */
  noteKick(): void {
    if (this.kickFirst < 0) this.kickFirst = this.frameCount;
    this.kickLast = this.frameCount;
  }

  onBeat(_t: number, period: number): BeatFeatures {
    const frames = this.frameCount;
    const meanRms =
      this.levelFrames > 0 ? Math.sqrt(this.energySum / this.levelFrames) : frames > 0 ? this.rmsSum / frames : 0;
    const levelDb = 20 * Math.log10(meanRms + 1e-9);
    const centroid = frames > 0 ? this.centroidSum / frames : 0;
    const flatness = frames > 0 ? this.flatnessSum / frames : 0;
    const lowRatio = this.energySum > 1e-12 ? this.lowSum / this.energySum : 0;
    const beatOnsets = this.onsets;
    // Beats are announced a few milliseconds before they sound, with frame
    // jitter. A kick noted right before this call is the downbeat of the next
    // interval arriving early, so it is carried over instead of counted here.
    const carryKick = this.kickLast >= 0 && frames - this.kickLast < KICK_CARRY_FRAMES;
    const kickPresent = this.kickFirst >= 0 && (!carryKick || frames - this.kickFirst >= KICK_CARRY_FRAMES);

    // Onsets per beat: scale by the span actually covered so a late or early
    // beat call does not distort the density.
    let span = 1;
    if (frames > 1 && period > 0) {
      const covered = ((this.lastFrameT - this.firstFrameT) * frames) / (frames - 1);
      if (covered > 0) span = Math.min(2, Math.max(0.5, covered / period));
    }
    const rollNow = this.rollOnsets / span;

    this.levels.push(levelDb);
    this.onsetCounts.push(beatOnsets);
    this.lowRatios.push(lowRatio);
    this.rollRates.push(rollNow);
    if (this.levels.length > HISTORY) {
      this.levels.shift();
      this.onsetCounts.shift();
      this.lowRatios.shift();
      this.rollRates.shift();
    }
    const n = this.levels.length;

    const hi = percentile(this.levels, 0.95);
    const lo = percentile(this.levels, 0.2);
    const loud = clamp01((levelDb - lo) / Math.max(6, hi - lo));

    this.loudDb = Math.max(levelDb, this.loudDb - LOUD_DECAY_DB_PER_BEAT);
    const audible = levelDb > Math.max(SILENCE_FLOOR_DB, this.loudDb + SILENCE_REL_DB);
    const recentMax = Math.max(...this.levels.slice(Math.max(0, n - 9), Math.max(1, n - 1)));
    const quiet = !audible || levelDb < recentMax - QUIET_DROP_DB;
    this.quietBeats = quiet ? this.quietBeats + 1 : 0;

    // Compared with the highest low share of the last two bars, so a sparse
    // kick pattern (half-time, 3/4) does not look like the bass coming back.
    // Shares are scaled by the input's usual low share on kick beats: a
    // band-limited input (laptop microphone) carries a fraction of the low end.
    const lowRef = this.kickLows.length >= LOW_REF_MIN_BEATS ? Math.max(LOW_REF_FLOOR, percentile(this.kickLows, 0.5)) : 1;
    const lowBefore = n > 1 ? Math.max(...this.lowRatios.slice(Math.max(0, n - 9), n - 1)) : lowRatio;
    const levelBefore = n > 1 ? mean(this.levels, n - 5, n - 1) : levelDb;
    const lowPresent = lowRef === 1 || lowRatio >= LOW_PRESENT * lowRef;
    const limited = clamp01((0.6 - lowRef) / 0.3);
    const allowedFall = RETURN_FALL_DB + limited * (RETURN_FALL_BANDLIMITED_DB - RETURN_FALL_DB);
    const lowReturn =
      kickPresent &&
      n > 4 &&
      lowPresent &&
      this.sinceLowReturn >= LOW_RETURN_REFRACTORY &&
      levelDb >= levelBefore - allowedFall &&
      ((lowRatio - lowBefore) / Math.min(1, lowRef) >= LOW_RETURN || this.kickless >= KICK_GAP_BEATS);
    if (kickPresent && audible) {
      this.kickLows.push(lowRatio);
      if (this.kickLows.length > LOW_REF_BEATS) this.kickLows.shift();
    }
    this.kickless = kickPresent ? 0 : this.kickless + 1;
    this.sinceLowReturn = lowReturn ? 0 : this.sinceLowReturn + 1;

    if (lowReturn && this.tension >= CALM_TENSION) this.rebase = REBASE_BEATS;
    const baseAlpha =
      this.rebase > 0 ? BASE_ALPHA_REBASE : this.tension < CALM_TENSION ? BASE_ALPHA_CALM : BASE_ALPHA_TENSE;

    if (audible) {
      this.roll.push(Math.log2(Math.max(1, rollNow)), baseAlpha);
      this.lowLoss.push(-lowRatio, baseAlpha);
      this.bright.push(centroid, baseAlpha);
      this.noise.push(flatness, baseAlpha);
      this.level.push(levelDb, baseAlpha);
    }
    const { roll, lowLoss, bright, noise, level } = this;
    const lift =
      1 -
      (1 - 0.6 * roll.lift) *
        (1 - 0.4 * lowLoss.lift) *
        (1 - 0.45 * bright.lift) *
        (1 - 0.3 * noise.lift) *
        (1 - 0.4 * level.lift);
    const riseRaw =
      1 -
      (1 - roll.rise) *
        (1 - 0.7 * lowLoss.rise) *
        (1 - 0.7 * bright.rise) *
        (1 - 0.5 * noise.rise) *
        (1 - 0.7 * level.rise);
    const rise = clamp01((riseRaw - RISE_DEADBAND) / (1 - RISE_DEADBAND));

    const release = this.rebase > 0 || this.quietBeats >= 3 || !audible;
    if (release) {
      this.arm *= 0.3;
    } else if (rise > 0) {
      this.arm = Math.min(1, this.arm + ARM_GAIN * rise);
    } else {
      this.arm = Math.max(0, this.arm - (lift < 0.15 ? ARM_DECAY_FLAT : ARM_DECAY));
    }
    const raw = clamp01(1.25 * lift * this.arm);
    if (raw >= this.tension) {
      this.tension += TENSION_ATTACK * (raw - this.tension);
    } else if (release) {
      this.tension += TENSION_RELEASE * (raw - this.tension);
    } else {
      this.tension = Math.max(raw, this.tension - TENSION_HOLD_RELEASE);
    }
    if (this.rebase > 0) this.rebase--;

    const onsetRate = mean(this.onsetCounts, n - 2);
    const rollRate = mean(this.rollRates, n - 2);

    this.rmsSum = 0;
    this.energySum = 0;
    this.lowSum = 0;
    this.levelFrames = 0;
    this.centroidSum = 0;
    this.flatnessSum = 0;
    this.frameCount = 0;
    this.onsets = 0;
    this.rollOnsets = 0;
    this.kickFirst = this.kickLast = carryKick ? 0 : -1;
    this.firstFrameT = NaN;
    this.lastFrameT = NaN;

    return {
      loud,
      levelDb,
      kickPresent,
      centroid,
      flatness,
      onsetRate,
      tension: this.tension,
      lowRatio,
      rollRate,
      rise,
      lift,
      lowReturn,
    };
  }

  reset(): void {
    this.rmsSum = 0;
    this.energySum = 0;
    this.lowSum = 0;
    this.levelFrames = 0;
    this.centroidSum = 0;
    this.flatnessSum = 0;
    this.frameCount = 0;
    this.onsets = 0;
    this.rollOnsets = 0;
    this.kickFirst = this.kickLast = -1;
    this.firstFrameT = NaN;
    this.lastFrameT = NaN;
    this.levels = [];
    this.onsetCounts = [];
    this.lowRatios = [];
    this.kickLows = [];
    this.loudDb = -Infinity;
    this.rollRates = [];
    this.kickless = 0;
    this.sinceLowReturn = LOW_RETURN_REFRACTORY;
    this.quietBeats = 0;
    this.rebase = 0;
    this.arm = 0;
    this.tension = 0;
    this.roll.reset();
    this.lowLoss.reset();
    this.bright.reset();
    this.noise.reset();
    this.level.reset();
  }
}
