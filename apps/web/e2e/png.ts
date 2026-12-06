import { inflateSync } from 'node:zlib';

export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Minimal 8-bit non-interlaced PNG decoder (RGB/RGBA), enough for screenshots. */
export function decodePng(buffer: Buffer): Image {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
      if (data[12] !== 0) throw new Error('interlaced png is not supported');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (channels === 0) throw new Error(`unsupported color type ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const previous = new Uint8Array(stride);
  const current = new Uint8Array(stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    current.set(raw.subarray(pos, pos + stride));
    pos += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? current[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      if (filter === 1) current[x] = (current[x] + a) & 0xff;
      else if (filter === 2) current[x] = (current[x] + b) & 0xff;
      else if (filter === 3) current[x] = (current[x] + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        current[x] = (current[x] + predictor) & 0xff;
      } else if (filter !== 0) throw new Error(`bad filter ${filter}`);
    }
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      const src = x * channels;
      out[dst] = current[src];
      out[dst + 1] = current[src + 1];
      out[dst + 2] = current[src + 2];
      out[dst + 3] = channels === 4 ? current[src + 3] : 255;
    }
    previous.set(current);
  }
  return { width, height, data: out };
}

export function luminanceStats(image: Image): { mean: number; std: number } {
  const count = image.width * image.height;
  let sum = 0;
  let sumSquares = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const luma = 0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2];
    sum += luma;
    sumSquares += luma * luma;
  }
  const mean = sum / count;
  return { mean, std: Math.sqrt(Math.max(0, sumSquares / count - mean * mean)) };
}

export function changedRatio(a: Image, b: Image, threshold = 8): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  const count = a.width * a.height;
  let changed = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (
      Math.abs(a.data[p] - b.data[p]) > threshold ||
      Math.abs(a.data[p + 1] - b.data[p + 1]) > threshold ||
      Math.abs(a.data[p + 2] - b.data[p + 2]) > threshold
    ) {
      changed++;
    }
  }
  return changed / count;
}
