/**
 * Minimal, 100% offline ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1-8).
 * Produces a boolean module matrix ready for crisp SVG rendering without any external API.
 */

// Version 1..8 ECC Level M parameters: [totalCodewords, ecCodewordsPerBlock, numBlocks, alignmentCenters]
interface QrVersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: Array<{ count: number; dataCw: number }>;
  alignments: number[];
}

const QR_M_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 16, ecPerBlock: 10, blocks: [{ count: 1, dataCw: 16 }], alignments: [] },
  { version: 2, size: 25, dataCodewords: 28, ecPerBlock: 16, blocks: [{ count: 1, dataCw: 28 }], alignments: [6, 18] },
  { version: 3, size: 29, dataCodewords: 44, ecPerBlock: 26, blocks: [{ count: 1, dataCw: 44 }], alignments: [6, 22] },
  { version: 4, size: 33, dataCodewords: 64, ecPerBlock: 18, blocks: [{ count: 2, dataCw: 32 }], alignments: [6, 26] },
  { version: 5, size: 37, dataCodewords: 86, ecPerBlock: 24, blocks: [{ count: 2, dataCw: 43 }], alignments: [6, 30] },
  { version: 6, size: 41, dataCodewords: 108, ecPerBlock: 16, blocks: [{ count: 4, dataCw: 27 }], alignments: [6, 34] },
  {
    version: 7,
    size: 45,
    dataCodewords: 124,
    ecPerBlock: 18,
    blocks: [
      { count: 4, dataCw: 31 },
    ],
    alignments: [6, 22, 38],
  },
  {
    version: 8,
    size: 49,
    dataCodewords: 154,
    ecPerBlock: 22,
    blocks: [
      { count: 2, dataCw: 38 },
      { count: 2, dataCw: 39 },
    ],
    alignments: [6, 24, 42],
  },
];

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

// Precomputed 15-bit format strings for ECC Level M (00) + Masks 0..7
// Format bits = (data5 << 10) | bch10, XOR 0x5412
const FORMAT_M_BITS = [
  0x5412, // mask 0
  0x5125, // mask 1
  0x5e7c, // mask 2
  0x5b4b, // mask 3
  0x45f9, // mask 4
  0x40ce, // mask 5
  0x4f97, // mask 6
  0x4aa0, // mask 7
];

// Version information (18-bit BCH) for Version 7 & 8
const VERSION_INFO_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
};

function makeEmptyMatrix(size: number): { modules: boolean[][]; isFunction: boolean[][] } {
  return {
    modules: Array.from({ length: size }, () => Array<boolean>(size).fill(false)),
    isFunction: Array.from({ length: size }, () => Array<boolean>(size).fill(false)),
  };
}

function setFunctionModule(
  modules: boolean[][],
  isFunction: boolean[][],
  x: number,
  y: number,
  dark: boolean,
) {
  if (x < 0 || y < 0 || y >= modules.length || x >= modules.length) return;
  modules[y][x] = dark;
  isFunction[y][x] = true;
}

function drawFinder(modules: boolean[][], isFunction: boolean[][], cx: number, cy: number) {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      const dark = dist !== 2 && dist !== 4;
      setFunctionModule(modules, isFunction, cx + dx, cy + dy, dark);
    }
  }
}

function drawAlignment(modules: boolean[][], isFunction: boolean[][], cx: number, cy: number) {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunctionModule(modules, isFunction, cx + dx, cy + dy, dist !== 1);
    }
  }
}

function drawFormatBits(modules: boolean[][], isFunction: boolean[][], maskIndex: number) {
  const size = modules.length;
  const bits = FORMAT_M_BITS[maskIndex];
  for (let i = 0; i <= 5; i++) {
    setFunctionModule(modules, isFunction, 8, i, ((bits >>> i) & 1) !== 0);
  }
  setFunctionModule(modules, isFunction, 8, 7, ((bits >>> 6) & 1) !== 0);
  setFunctionModule(modules, isFunction, 8, 8, ((bits >>> 7) & 1) !== 0);
  setFunctionModule(modules, isFunction, 7, 8, ((bits >>> 8) & 1) !== 0);
  for (let i = 9; i < 15; i++) {
    setFunctionModule(modules, isFunction, 14 - i, 8, ((bits >>> i) & 1) !== 0);
  }

  for (let i = 0; i < 8; i++) {
    setFunctionModule(modules, isFunction, size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
  }
  for (let i = 8; i < 15; i++) {
    setFunctionModule(modules, isFunction, 8, size - 15 + i, ((bits >>> i) & 1) !== 0);
  }
  // Fixed dark module
  setFunctionModule(modules, isFunction, 8, size - 8, true);
}

function drawVersionBits(modules: boolean[][], isFunction: boolean[][], version: number) {
  const bits = VERSION_INFO_BITS[version];
  if (!bits) return;
  const size = modules.length;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunctionModule(modules, isFunction, a, b, dark);
    setFunctionModule(modules, isFunction, b, a, dark);
  }
}

function applyMask(modules: boolean[][], isFunction: boolean[][], maskIndex: number) {
  const size = modules.length;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isFunction[y][x]) continue;
      let invert = false;
      switch (maskIndex) {
        case 0:
          invert = (x + y) % 2 === 0;
          break;
        case 1:
          invert = y % 2 === 0;
          break;
        case 2:
          invert = x % 3 === 0;
          break;
        case 3:
          invert = (x + y) % 3 === 0;
          break;
        case 4:
          invert = (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
          break;
        case 5:
          invert = ((x * y) % 2) + ((x * y) % 3) === 0;
          break;
        case 6:
          invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
        case 7:
          invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
      }
      if (invert) modules[y][x] = !modules[y][x];
    }
  }
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  // Byte mode header: 4 bits mode (0100) + 8 bits length (for versions 1..9) + payload + 4 bits terminator
  const spec = QR_M_SPECS.find((s) => bytes.length <= s.dataCodewords - 2);
  if (!spec) {
    // Truncate safely if an unusually long custom note is passed
    return encodeQrMatrix(text.slice(0, 148));
  }

  // Pack bitstream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    dataCw[i] = byte;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCodewords; i++, p = (p + 1) % 2) {
    dataCw[i] = padBytes[p];
  }

  // Split into RS blocks & interleave
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const grp of spec.blocks) {
    for (let c = 0; c < grp.count; c++) {
      const slice = dataCw.slice(offset, offset + grp.dataCw);
      offset += grp.dataCw;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const finalCodewords: number[] = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCodewords.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      finalCodewords.push(blk[i]);
    }
  }

  // Place function patterns
  const { modules, isFunction } = makeEmptyMatrix(spec.size);
  drawFinder(modules, isFunction, 3, 3);
  drawFinder(modules, isFunction, spec.size - 4, 3);
  drawFinder(modules, isFunction, 3, spec.size - 4);

  // Timing patterns
  for (let i = 8; i < spec.size - 8; i++) {
    const dark = i % 2 === 0;
    setFunctionModule(modules, isFunction, i, 6, dark);
    setFunctionModule(modules, isFunction, 6, i, dark);
  }

  // Alignment patterns
  const coords = spec.alignments;
  for (let i = 0; i < coords.length; i++) {
    for (let j = 0; j < coords.length; j++) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === coords.length - 1) ||
        (i === coords.length - 1 && j === 0);
      if (!isCorner) {
        drawAlignment(modules, isFunction, coords[i], coords[j]);
      }
    }
  }

  // Reserve format & version areas before placing data
  drawFormatBits(modules, isFunction, 0);
  if (spec.version >= 7) drawVersionBits(modules, isFunction, spec.version);

  // Place data bits in zigzag columns
  let bitIdx = 0;
  const totalBits = finalCodewords.length * 8;
  for (let right = spec.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Skip vertical timing column
    for (let vert = 0; vert < spec.size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? spec.size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIdx < totalBits) {
          const byte = finalCodewords[bitIdx >>> 3];
          const bit = (byte >>> (7 - (bitIdx & 7))) & 1;
          modules[y][x] = bit === 1;
          bitIdx++;
        }
      }
    }
  }

  // Apply mask 0 (or pick lowest penalty among masks 0..7)
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let m = 0; m < 8; m++) {
    const clone = modules.map((row) => [...row]);
    applyMask(clone, isFunction, m);
    drawFormatBits(clone, isFunction, m);
    let darkCount = 0;
    for (let y = 0; y < spec.size; y++) {
      for (let x = 0; x < spec.size; x++) {
        if (clone[y][x]) darkCount++;
      }
    }
    const balance = Math.abs(darkCount * 2 - spec.size * spec.size);
    if (balance < bestScore) {
      bestScore = balance;
      bestMask = m;
    }
  }

  applyMask(modules, isFunction, bestMask);
  drawFormatBits(modules, isFunction, bestMask);
  if (spec.version >= 7) drawVersionBits(modules, isFunction, spec.version);

  return modules;
}
