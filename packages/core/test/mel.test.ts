import { describe, expect, it } from 'vitest';
import { HOP, MAX_GAP, MelFrontend, N_BINS, N_MELS } from '../src/mel/frontend';
import { fixturePath, modelPath, readF32, readWav } from './helpers';

describe('MelFrontend', () => {
  it('matches torchaudio LogMelSpect on edm128 (all frames)', () => {
    const fbanks = readF32(modelPath('mel_fbanks.f32'));
    const { samples, sampleRate } = readWav(fixturePath('edm128_22050.wav'));
    expect(sampleRate).toBe(22050);
    const reference = readF32(fixturePath('reference', 'edm128_22050_mel.f32'));
    const frames = reference.length / N_MELS;

    const mel = new MelFrontend(fbanks);
    const produced: Float32Array[] = [];
    for (let pos = 0; pos < samples.length; pos += 128) {
      const block = samples.subarray(pos, Math.min(pos + 128, samples.length));
      produced.push(...mel.push(block, pos));
    }

    // torchaudio pads the right edge for its final frame; a live stream can only
    // emit frames whose whole window has arrived, so one frame less is expected.
    expect(produced.length).toBe(frames - 1);
    let worst = 0;
    let worstFrame = -1;
    for (let k = 0; k < produced.length; k++) {
      const got = produced[k];
      const want = reference.subarray(k * N_MELS, (k + 1) * N_MELS);
      for (let m = 0; m < N_MELS; m++) {
        const diff = Math.abs(got[m] - want[m]);
        if (diff > worst) {
          worst = diff;
          worstFrame = k;
        }
      }
    }
    expect({ worst, worstFrame }).toEqual({ worst: expect.any(Number), worstFrame: expect.any(Number) });
    expect(worst).toBeLessThan(1e-3);
  });

  it('reflect-pads the first frame and reports the magnitude spectrum', () => {
    const fbanks = readF32(modelPath('mel_fbanks.f32'));
    const { samples } = readWav(fixturePath('edm128_22050.wav'));
    const mel = new MelFrontend(fbanks);
    const frames: Float32Array[] = [];
    for (let pos = 0; pos < 640; pos += 128) {
      frames.push(...mel.push(samples.subarray(pos, pos + 128), pos));
    }
    expect(frames.length).toBe(1);
    expect(frames[0].length).toBe(128);
    expect(mel.magnitude.length).toBe(513);
    expect(mel.magnitude.some((v) => v > 0)).toBe(true);
    mel.reset();
    expect(mel.push(samples.subarray(0, 128), 0)).toEqual([]);
  });

  function noise(n: number): Float32Array {
    const out = new Float32Array(n);
    let x = 12345;
    for (let i = 0; i < n; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      out[i] = x / 0x40000000 - 1;
    }
    return out;
  }

  function feed(mel: MelFrontend, signal: Float32Array, from: number, to: number): Map<number, Float32Array> {
    const frames = new Map<number, Float32Array>();
    for (let pos = from; pos < to; pos += 128) {
      const out = mel.push(signal.subarray(pos, Math.min(pos + 128, to)), pos);
      out.forEach((f, i) => frames.set(mel.frameIndex - out.length + i, f));
    }
    return frames;
  }

  it('skips over a large hole instead of computing catch-up frames', () => {
    const fbanks = new Float32Array(N_BINS * N_MELS).fill(0.01);
    const signal = noise(40000);
    const whole = feed(new MelFrontend(fbanks), signal, 0, signal.length);

    const mel = new MelFrontend(fbanks);
    const head = feed(mel, signal, 0, 128 * 40);
    expect(mel.takeSkip()).toBe(false);
    const resume = 128 * 40 + MAX_GAP + 128 * 3;
    const tail = feed(mel, signal, resume, signal.length);
    expect(mel.takeSkip()).toBe(true);
    expect(mel.takeSkip()).toBe(false);
    // Only frames whose window lies wholly after the hole, and all of those.
    const firstAfter = Math.ceil((resume + 512) / HOP);
    expect(Math.min(...tail.keys())).toBe(firstAfter);
    expect(tail.size).toBe(Math.max(...whole.keys()) - firstAfter + 1);
    for (const [k, frame] of tail) expect(Array.from(frame)).toEqual(Array.from(whole.get(k)!));
    for (const [k, frame] of head) expect(Array.from(frame)).toEqual(Array.from(whole.get(k)!));
  });

  it('returns no backlog when the first block sits minutes into the stream', () => {
    const mel = new MelFrontend(new Float32Array(N_BINS * N_MELS).fill(0.01));
    const pos = 5 * 60 * 22050;
    const signal = noise(2048);
    let frames = 0;
    for (let i = 0; i < 2048; i += 128) frames += mel.push(signal.subarray(i, i + 128), pos + i).length;
    expect(frames).toBeLessThanOrEqual(3);
    expect(frames).toBeGreaterThanOrEqual(1);
  });

  it('bridges a short hole with silence and keeps the frame count', () => {
    const mel = new MelFrontend(new Float32Array(N_BINS * N_MELS).fill(0.01));
    const signal = noise(22050);
    const a = feed(mel, signal, 0, 128 * 40);
    const b = feed(mel, signal, 128 * 44, 128 * 160);
    expect(mel.takeSkip()).toBe(false);
    expect(a.size + b.size).toBe(Math.floor((128 * 160 - 512) / HOP) + 1);
  });

  it('starts over when the position goes backwards', () => {
    const fbanks = new Float32Array(N_BINS * N_MELS).fill(0.01);
    const signal = noise(8192);
    const fresh = feed(new MelFrontend(fbanks), signal, 0, 4096);
    const mel = new MelFrontend(fbanks);
    feed(mel, signal, 0, 8192);
    const again = feed(mel, signal, 0, 4096);
    expect(mel.takeSkip()).toBe(true);
    expect([...again.keys()]).toEqual([...fresh.keys()]);
    for (const [k, frame] of again) expect(Array.from(frame)).toEqual(Array.from(fresh.get(k)!));
  });

  it('returns distinct per-frame magnitudes when one block produces multiple frames', () => {
    const fbanks = new Float32Array(N_BINS * N_MELS).fill(0.01);
    const mel = new MelFrontend(fbanks);
    // First 600 samples silent, next 2000 samples a bright 4 kHz tone.
    const block = new Float32Array(2600);
    for (let i = 600; i < block.length; i++) block[i] = Math.sin((2 * Math.PI * 4000 * i) / 22050);
    const frames = mel.push(block, 0);
    expect(frames.length).toBeGreaterThanOrEqual(4);
    expect(mel.magnitudes.length).toBe(frames.length);
    const energy = (m: Float32Array) => m.reduce((s, v) => s + v * v, 0);
    // Frame 0 sits in silence, frame 3 sits in the tone: they must not alias each other.
    expect(energy(mel.magnitudes[0])).toBeLessThan(1e-6);
    expect(energy(mel.magnitudes[frames.length - 1])).toBeGreaterThan(1e-2);
    expect(Array.from(mel.magnitudes[frames.length - 1])).toEqual(Array.from(mel.magnitude));
  });
});
