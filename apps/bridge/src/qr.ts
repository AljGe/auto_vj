/**
 * Self-contained ISO/IEC 18004 QR Code encoder (byte mode, ECC level M, versions 1-6).
 * Zero external dependencies so the bridge and output stay 100% local.
 */

interface VersionSpec {
  version: number;
  size: number;
  /** Data codewords per block and number of blocks (ECC level M). */
  dataCodewords: number;
  eccPerBlock: number;
  blocks: number;
  alignments: readonly number[];
}

/** ISO/IEC 18004 Table 9 specs for Error Correction Level M (versions 1..6). */
const VERSIONS: readonly VersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, eccPerBlock: 10, blocks: 1, alignments: [] },
  { version: 2, size: 25, dataCodewords: 28, eccPerBlock: 16, blocks: 1, alignments: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, eccPerBlock: 26, blocks: 1, alignments: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, eccPerBlock: 18, blocks: 2, alignments: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, eccPerBlock: 24, blocks: 2, alignments: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, eccPerBlock: 16, blocks: 4, alignments: [6, 34] },
];

/** Precomputed 15-bit format info for ECC level M (00) and masks 0..7 (already XORed with 0x5412). */
const FORMAT_BITS_M: readonly number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

function gfMul(a: number, b: number): number {
  let res = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i++) {
    if ((y & 1) !== 0) res ^= x;
    const hi = (x & 0x80) !== 0;
    x = (x << 1) & 0xff;
    if (hi) x ^= 0x1d;
    y >>= 1;
  }
  return res;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
    root = gfMul(root, 2);
  }
  return poly;
}

function rsRemainder(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGenerator(eccLen);
  const rem = new Uint8Array(eccLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[eccLen - 1] = 0;
    for (let i = 0; i < eccLen; i++) {
      rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function encodeCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  // Mode indicator: Byte (0100), 8-bit length (versions 1..9).
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.dataCodewords * 8;
  const term = Math.min(4, capacityBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
    data[i >> 3] = byte;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length >> 3, p = 0; i < spec.dataCodewords; i++, p ^= 1) {
    data[i] = pads[p];
  }

  // Split into equal blocks (all V1..V6 Level-M versions have equal block sizes).
  const blockLen = spec.dataCodewords / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.subarray(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    eccBlocks.push(rsRemainder(slice, spec.eccPerBlock));
  }

  const out = new Uint8Array(spec.dataCodewords + spec.blocks * spec.eccPerBlock);
  let pos = 0;
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out[pos++] = dataBlocks[b][i];
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out[pos++] = eccBlocks[b][i];
  }
  return out;
}

function buildFunctionGrid(spec: VersionSpec): { modules: Uint8Array; isFunc: Uint8Array } {
  const n = spec.size;
  const modules = new Uint8Array(n * n);
  const isFunc = new Uint8Array(n * n);

  const setFunc = (x: number, y: number, dark: boolean): void => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    modules[y * n + x] = dark ? 1 : 0;
    isFunc[y * n + x] = 1;
  };

  // Timing patterns.
  for (let i = 0; i < n; i++) {
    setFunc(i, 6, i % 2 === 0);
    setFunc(6, i, i % 2 === 0);
  }

  // Finder patterns + 1-module white separators.
  const drawFinder = (cx: number, cy: number): void => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunc(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(n - 4, 3);
  drawFinder(3, n - 4);

  // Alignment patterns (skip corners occupied by finders).
  const coords = spec.alignments;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      const skip =
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0);
      if (skip) continue;
      const cx = coords[i];
      const cy = coords[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }

  // Reserve format info strips + fixed dark module.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(n - 1 - i, 8, false);
    if (i < 7) setFunc(8, n - 1 - i, false);
  }
  setFunc(8, n - 8, true);

  return { modules, isFunc };
}

function drawFormat(modules: Uint8Array, n: number, mask: number): void {
  const bits = FORMAT_BITS_M[mask];
  const bit = (i: number): number => (bits >> i) & 1;

  for (let i = 0; i <= 5; i++) modules[i * n + 8] = bit(i);
  modules[7 * n + 8] = bit(6);
  modules[8 * n + 8] = bit(7);
  modules[8 * n + 7] = bit(8);
  for (let i = 9; i < 15; i++) modules[8 * n + (14 - i)] = bit(i);

  for (let i = 0; i < 8; i++) modules[8 * n + (n - 1 - i)] = bit(i);
  for (let i = 8; i < 15; i++) modules[(n - 15 + i) * n + 8] = bit(i);
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function penaltyScore(modules: Uint8Array, n: number): number {
  let score = 0;

  // Rule 1: adjacent runs of 5+ same-colored modules.
  for (let y = 0; y < n; y++) {
    let runColor = modules[y * n];
    let runLen = 1;
    for (let x = 1; x < n; x++) {
      const c = modules[y * n + x];
      if (c === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = c;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let x = 0; x < n; x++) {
    let runColor = modules[x];
    let runLen = 1;
    for (let y = 1; y < n; y++) {
      const c = modules[y * n + x];
      if (c === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = c;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color.
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const c = modules[y * n + x];
      if (c === modules[y * n + x + 1] && c === modules[(y + 1) * n + x] && c === modules[(y + 1) * n + x + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side.
  const matchFinder = (arr: Uint8Array, offset: number, step: number): boolean => {
    const a = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const b = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    let okA = true;
    let okB = true;
    for (let k = 0; k < 11; k++) {
      const v = arr[offset + k * step];
      if (v !== a[k]) okA = false;
      if (v !== b[k]) okB = false;
      if (!okA && !okB) return false;
    }
    return true;
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x <= n - 11; x++) {
      if (matchFinder(modules, y * n + x, 1)) score += 40;
    }
  }
  for (let x = 0; x < n; x++) {
    for (let y = 0; y <= n - 11; y++) {
      if (matchFinder(modules, y * n + x, n)) score += 40;
    }
  }

  // Rule 4: dark/light balance.
  let dark = 0;
  for (let i = 0; i < modules.length; i++) dark += modules[i];
  const k = Math.floor(Math.abs((dark * 100) / modules.length - 50) / 5);
  score += k * 10;

  return score;
}

/**
 * Encodes `text` (up to 106 UTF-8 bytes) as an N x N array of `'1'` (dark) / `'0'` (light) strings.
 */
export function encodeQr(text: string): string[] {
  const bytes = new TextEncoder().encode(text);
  // Byte mode overhead is 12 bits (4 mode + 8 length) = 2 bytes worst-case before padding.
  const spec = VERSIONS.find((v) => bytes.length + 2 <= v.dataCodewords);
  if (!spec) {
    throw new Error(`QR payload too long (${bytes.length} bytes; max 106)`);
  }

  const codewords = encodeCodewords(bytes, spec);
  const { modules: base, isFunc } = buildFunctionGrid(spec);
  const n = spec.size;

  // Place data bits in upward/downward 2-column zigzag skipping vertical timing column 6.
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      const y = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (isFunc[y * n + x]) continue;
        const dark = bitIdx < totalBits ? ((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) : 0;
        base[y * n + x] = dark;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid: Uint8Array | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(base);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!isFunc[y * n + x] && maskBit(mask, x, y)) {
          candidate[y * n + x] ^= 1;
        }
      }
    }
    drawFormat(candidate, n, mask);
    const score = penaltyScore(candidate, n);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  const grid = bestGrid!;
  void bestMask;
  const rows: string[] = [];
  for (let y = 0; y < n; y++) {
    let row = '';
    for (let x = 0; x < n; x++) row += grid[y * n + x] ? '1' : '0';
    rows.push(row);
  }
  return rows;
}

/**
 * Renders a QR matrix into compact Unicode half-block lines suitable for dark terminals.
 * Uses inverted polarity (light blocks on dark terminal) with a 2-module quiet border.
 */
export function renderQrTerminal(rows: readonly string[], quiet = 2): string {
  const n = rows.length;
  const total = n + quiet * 2;
  const isLight = (x: number, y: number): boolean => {
    const rx = x - quiet;
    const ry = y - quiet;
    if (rx < 0 || ry < 0 || rx >= n || ry >= n) return true;
    return rows[ry][rx] === '0';
  };
  const lines: string[] = [];
  for (let y = 0; y < total; y += 2) {
    let line = '';
    for (let x = 0; x < total; x++) {
      const top = isLight(x, y);
      const bot = y + 1 < total ? isLight(x, y + 1) : true;
      line += top && bot ? '█' : top ? '▀' : bot ? '▄' : ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
