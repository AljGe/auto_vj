/**
 * Four-band envelope followers over the raw stream: kick (HP 35 -> 4th-order
 * LP 120 Hz), mid (HP 120 -> LP 1500), snare (HP 1500 -> LP 6000), air (HP 6000).
 *
 * Each band is a Butterworth biquad chain, rectified and fed through an
 * attack/release follower (3 ms attack). Every band is normalised by its own
 * slow peak tracker, floored at a fraction of the loudest band so a band that
 * only holds leakage or noise floor never reads as loud.
 *
 * `kick` is the transient part of the low band (follower minus its own slow
 * average): it pulses on kicks and fades on a sustained bass note. `snare` is
 * the snare band gated by an onset latch: a short peak-hold envelope has to
 * jump above its own lagged copy, so a held noise floor or a slow swell does
 * not read as a hit; the latch then decays over ~0.12 s. (The first sound out
 * of digital silence has no reference and counts as an onset.)
 */

const ATTACK_S = 0.003;
const PEAK_DECAY_S = 5;
/**
 * Silence and the smallest onset: -60 dBFS, or this far below the input's own
 * loud level when that is lower, so a quiet microphone is not mistaken for
 * silence. Never below SILENCE_FLOOR.
 */
const QUIET_ABS = 0.001;
const QUIET_REL = 10 ** (-50 / 20);
const ONSET_REL = 10 ** (-40 / 20);
const SILENCE_FLOOR = 10 ** (-90 / 20);
/** Decay of the loud-level reference: 6 dB a minute. */
const LOUD_DECAY_DB_PER_S = 0.1;
const BAND_FLOOR = 0.02; // band reference never drops more than 34 dB below the loudest band
const KICK_FLOOR = 0.25; // a kick sits within ~12 dB of the loudest band; less is leakage
const KICK_SLOW_S = 0.25;
const KICK_LEVEL_FLOOR = 0.3; // transient reference relative to the low band's own level peak
const HOLD_BLOCK = 32;

interface OnsetConfig {
  holdS: number;
  lagS: number;
  jump: number; // required rise over the lagged envelope, relative to the band peak
  globalFloor: number; // required level relative to the loudest band
  refractoryS: number;
}

const KICK_ONSET: OnsetConfig = { holdS: 0.0145, lagS: 0.012, jump: 0.22, globalFloor: 0.08, refractoryS: 0.1 };
const SNARE_ONSET: OnsetConfig = { holdS: 0.006, lagS: 0.012, jump: 0.4, globalFloor: 0.04, refractoryS: 0.045 };
/** Decay of the snare onset latch: the audible tail of a hit. */
const SNARE_HIT_DECAY_S = 0.12;

class Biquad {
  b0 = 0;
  b1 = 0;
  b2 = 0;
  a1 = 0;
  a2 = 0;
  x1 = 0;
  x2 = 0;
  y1 = 0;
  y2 = 0;

  set(type: 'lp' | 'hp', f0: number, sr: number, q = Math.SQRT1_2): void {
    const w0 = (2 * Math.PI * Math.min(f0, sr * 0.49)) / sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    if (type === 'lp') {
      this.b0 = ((1 - cos) / 2) / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = ((1 + cos) / 2) / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  reset(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
}

/**
 * Transient detector on a rectified band signal. A sliding maximum (ripple
 * free for anything with a period shorter than the hold) is compared with a
 * one-pole lagged copy of itself; a hit needs a fast jump, not a level.
 */
class OnsetDetector {
  private readonly blocks: Float32Array;
  private blockMax = 0;
  private blockFill = 0;
  private blockIndex = 0;
  private heldMax = 0;
  private lag = 0;
  private peak = 0;
  private readonly lagCoef: number;
  private readonly peakDecay: number;
  private readonly refractory: number;
  private sinceHit: number;

  constructor(private readonly cfg: OnsetConfig, sampleRate: number) {
    this.blocks = new Float32Array(Math.max(1, Math.round((cfg.holdS * sampleRate) / HOLD_BLOCK)));
    this.lagCoef = 1 - Math.exp(-1 / (cfg.lagS * sampleRate));
    this.peakDecay = Math.exp(-1 / (PEAK_DECAY_S * sampleRate));
    this.refractory = Math.round(cfg.refractoryS * sampleRate);
    this.sinceHit = this.refractory;
  }

  /** Feed one rectified sample; `globalPeak` is the loudest band's peak, `minLevel` the quietest onset. */
  process(rect: number, globalPeak: number, minLevel: number): boolean {
    if (rect > this.blockMax) this.blockMax = rect;
    if (++this.blockFill >= HOLD_BLOCK) {
      this.blocks[this.blockIndex] = this.blockMax;
      this.blockIndex = (this.blockIndex + 1) % this.blocks.length;
      this.blockMax = 0;
      this.blockFill = 0;
      let held = 0;
      for (let i = 0; i < this.blocks.length; i++) if (this.blocks[i] > held) held = this.blocks[i];
      this.heldMax = held;
    }
    const det = this.blockMax > this.heldMax ? this.blockMax : this.heldMax;
    const jump = det - this.lag;
    this.lag += this.lagCoef * jump;
    this.peak = Math.max(this.peak * this.peakDecay, det);
    this.sinceHit++;
    if (
      this.sinceHit >= this.refractory &&
      jump >= this.cfg.jump * this.peak &&
      det >= this.cfg.globalFloor * globalPeak &&
      det > minLevel
    ) {
      this.sinceHit = 0;
      return true;
    }
    return false;
  }

  reset(): void {
    this.blocks.fill(0);
    this.blockMax = 0;
    this.blockFill = 0;
    this.blockIndex = 0;
    this.heldMax = 0;
    this.lag = 0;
    this.peak = 0;
    this.sinceHit = this.refractory;
  }
}

interface Band {
  filters: Biquad[];
  env: number;
  peak: number;
  attack: number;
  release: number;
  value: number;
}

export interface BandValues {
  kick: number;
  snare: number;
  mid: number;
  air: number;
  rms: number;
}

export class BandEnvelopes {
  private readonly bands: Record<'kick' | 'snare' | 'mid' | 'air', Band>;
  private readonly values: BandValues = { kick: 0, snare: 0, mid: 0, air: 0, rms: 0 };
  private readonly peakDecay: number;
  private readonly kickSlowCoef: number;
  private kickSlow = 0;
  private kickPulsePeak = 0;
  private readonly kickDetect: Biquad[];
  private readonly kickOnset: OnsetDetector;
  private readonly snareOnset: OnsetDetector;
  private pendingKick = false;
  private snareHit = 0;
  private readonly snareHitDecay: number;
  private loudRef = 0;
  private readonly loudDecayPerSample: number;

  constructor(sampleRate: number) {
    this.loudDecayPerSample = 10 ** (-LOUD_DECAY_DB_PER_S / 20 / sampleRate);
    const make = (filters: [('lp' | 'hp'), number, number?][], release: number): Band => ({
      filters: filters.map(([type, f, q]) => {
        const b = new Biquad();
        b.set(type, f, sampleRate, q);
        return b;
      }),
      env: 0,
      peak: 0,
      attack: 1 - Math.exp(-1 / (ATTACK_S * sampleRate)),
      release: 1 - Math.exp(-1 / (release * sampleRate)),
      value: 0,
    });
    this.bands = {
      // 4th-order Butterworth low-pass as two biquads (Q 0.5412, 1.3066)
      kick: make([['hp', 35], ['lp', 120, 0.5412], ['lp', 120, 1.3066]], 0.12),
      snare: make([['hp', 1500], ['lp', 6000]], 0.1),
      mid: make([['hp', 120], ['lp', 1500]], 0.15),
      air: make([['hp', 6000]], 0.08),
    };
    this.peakDecay = Math.exp(-1 / (PEAK_DECAY_S * sampleRate));
    this.kickSlowCoef = 1 - Math.exp(-1 / (KICK_SLOW_S * sampleRate));
    // Hits use a 2nd-order copy of the kick band: half the group delay.
    this.kickDetect = [new Biquad(), new Biquad()];
    this.kickDetect[0].set('hp', 35, sampleRate);
    this.kickDetect[1].set('lp', 120, sampleRate);
    this.kickOnset = new OnsetDetector(KICK_ONSET, sampleRate);
    this.snareOnset = new OnsetDetector(SNARE_ONSET, sampleRate);
    this.snareHitDecay = Math.exp(-1 / (SNARE_HIT_DECAY_S * sampleRate));
  }

  /** Peak block RMS of the input, decaying 6 dB a minute: the input's loud level. */
  get loudLevel(): number {
    return this.loudRef;
  }

  get value(): BandValues {
    return this.values;
  }

  push(samples: Float32Array): void {
    let sumSquares = 0;
    const { kick, snare, mid, air } = this.bands;
    const ref = this.loudRef > 0 ? this.loudRef : 1;
    const quiet = Math.max(SILENCE_FLOOR, Math.min(QUIET_ABS, ref * QUIET_REL));
    const onsetMin = Math.max(SILENCE_FLOOR, Math.min(QUIET_ABS, ref * ONSET_REL));
    const decay = this.peakDecay;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      sumSquares += x * x;
      const kf = kick.filters;
      const kickRect = Math.abs(kf[2].process(kf[1].process(kf[0].process(x))));
      const midRect = Math.abs(mid.filters[1].process(mid.filters[0].process(x)));
      const snareRect = Math.abs(snare.filters[1].process(snare.filters[0].process(x)));
      const airRect = Math.abs(air.filters[0].process(x));
      this.follow(kick, kickRect, decay);
      this.follow(mid, midRect, decay);
      this.follow(snare, snareRect, decay);
      this.follow(air, airRect, decay);
      const global = Math.max(kick.peak, snare.peak, mid.peak, air.peak);
      const floor = Math.max(BAND_FLOOR * global, 1e-4);

      this.kickSlow += this.kickSlowCoef * (kick.env - this.kickSlow);
      const pulse = Math.max(0, kick.env - this.kickSlow);
      this.kickPulsePeak = Math.max(this.kickPulsePeak * decay, pulse);
      const kickRef = Math.max(this.kickPulsePeak, KICK_LEVEL_FLOOR * kick.peak, KICK_FLOOR * global, 1e-4);
      kick.value = Math.min(1, pulse / kickRef);
      mid.value = Math.min(1, mid.env / Math.max(mid.peak, floor));
      air.value = Math.min(1, air.env / Math.max(air.peak, floor));

      const kickFast = Math.abs(this.kickDetect[1].process(this.kickDetect[0].process(x)));
      if (this.kickOnset.process(kickFast, global, onsetMin)) this.pendingKick = true;
      if (this.snareOnset.process(snareRect, global, onsetMin)) this.snareHit = 1;
      else this.snareHit *= this.snareHitDecay;
      snare.value = Math.min(1, snare.env / Math.max(snare.peak, floor), this.snareHit);
    }
    const rms = samples.length > 0 ? Math.sqrt(sumSquares / samples.length) : 0;
    this.loudRef = Math.max(rms, this.loudRef * this.loudDecayPerSample ** samples.length);
    if (rms < quiet) {
      kick.value = snare.value = mid.value = air.value = 0;
    }
    this.values.kick = kick.value;
    this.values.snare = snare.value;
    this.values.mid = mid.value;
    this.values.air = air.value;
    this.values.rms = rms;
  }

  takeKickHit(): boolean {
    const hit = this.pendingKick;
    this.pendingKick = false;
    return hit;
  }

  reset(): void {
    for (const band of Object.values(this.bands)) {
      band.filters.forEach((f) => f.reset());
      band.env = 0;
      band.peak = 0;
      band.value = 0;
    }
    this.kickSlow = 0;
    this.kickPulsePeak = 0;
    this.kickDetect.forEach((f) => f.reset());
    this.kickOnset.reset();
    this.snareOnset.reset();
    this.pendingKick = false;
    this.snareHit = 0;
    this.loudRef = 0;
    this.values.kick = this.values.snare = this.values.mid = this.values.air = this.values.rms = 0;
  }

  private follow(band: Band, target: number, peakDecay: number): void {
    const coef = target > band.env ? band.attack : band.release;
    band.env += coef * (target - band.env);
    band.peak = Math.max(band.peak * peakDecay, band.env);
  }
}
