import { describe, expect, it } from 'vitest';
import { StreamResampler } from '../src/mel/resampler';

function run(r: StreamResampler, input: Float32Array, chunk = 128): { out: Float32Array; starts: number[] } {
  const parts: Float32Array[] = [];
  const starts: number[] = [];
  for (let i = 0; i < input.length; i += chunk) {
    r.push(input.subarray(i, Math.min(i + chunk, input.length)), (block, at) => {
      parts.push(block.slice());
      starts.push(at);
    });
  }
  const out = new Float32Array(parts.length * 128);
  parts.forEach((p, i) => out.set(p, i * 128));
  return { out, starts };
}

function tone(rate: number, hz: number, seconds: number): Float32Array {
  const x = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * hz * i) / rate);
  return x;
}

describe('StreamResampler', () => {
  it('keeps a pass-band tone in phase and level at its output time', () => {
    for (const inRate of [48000, 44100, 96000]) {
      const r = new StreamResampler(inRate, 22050);
      const hz = 3000;
      const { out, starts } = run(r, tone(inRate, hz, 1));
      expect(starts[0]).toBe(0);
      let err = 0;
      for (let n = 200; n < out.length - 200; n++) err = Math.max(err, Math.abs(out[n] - Math.sin((2 * Math.PI * hz * n) / 22050)));
      expect(err).toBeLessThan(2e-3);
    }
  });

  it('removes content above the output Nyquist', () => {
    const r = new StreamResampler(48000, 22050);
    const { out } = run(r, tone(48000, 15000, 1));
    let peak = 0;
    for (let n = 200; n < out.length - 200; n++) peak = Math.max(peak, Math.abs(out[n]));
    expect(peak).toBeLessThan(1e-3);
  });

  it('emits blocks at consecutive output indices whatever the input chunking', () => {
    const x = tone(48000, 440, 0.5);
    const a = run(new StreamResampler(48000, 22050), x, 128);
    const b = run(new StreamResampler(48000, 22050), x, 480);
    expect(a.starts).toEqual(a.starts.map((_, i) => i * 128));
    expect(Array.from(b.out.subarray(0, a.out.length))).toEqual(Array.from(a.out.subarray(0, b.out.length)));
  });

  it('a reset after a gap keeps output indices on the input timeline', () => {
    const r = new StreamResampler(48000, 22050);
    const starts: number[] = [];
    r.reset(48000);
    r.push(tone(48000, 440, 0.1), (_, at) => starts.push(at));
    expect(starts[0]).toBe(22050);
  });
});
