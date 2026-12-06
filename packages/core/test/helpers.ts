import { readFileSync } from 'node:fs';

export const REPO_ROOT = new URL('../../../', import.meta.url);

export function fixturePath(...parts: string[]): string {
  return new URL(parts.join('/'), new URL('tools/fixtures/', REPO_ROOT)).pathname;
}

export function modelPath(...parts: string[]): string {
  return new URL(parts.join('/'), new URL('apps/web/public/models/', REPO_ROOT)).pathname;
}

/** 16-bit mono PCM WAV reader (the fixtures are always this format). */
export function readWav(path: string): { samples: Float32Array; sampleRate: number } {
  const buf = readFileSync(path);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${path}: not a RIFF/WAVE file`);
  }
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  let data: Buffer | null = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bits = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      data = buf.subarray(body, body + size);
    }
    offset = body + size + (size & 1);
  }
  if (!data) throw new Error(`${path}: no data chunk`);
  if (channels !== 1 || bits !== 16) throw new Error(`${path}: expected mono 16-bit`);
  const samples = new Float32Array(data.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2) / 32767;
  return { samples, sampleRate };
}

export function readF32(path: string): Float32Array {
  const buf = readFileSync(path);
  const copy = new Uint8Array(buf.length);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
