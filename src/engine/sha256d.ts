/**
 * Pure local SHA-256d (Bitcoin Proof-of-Work) reference implementation matching
 * shaders/sha256d.comp and src/sha256_cpu.cpp byte-for-byte.
 */

export const SHA256_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

export const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export interface PreparedLocalWork {
  midstate: number[];
  tailWords: number[];
  targetWords: number[];
  difficultyBits: number;
  label: string;
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function bswap32(v: number): number {
  return (
    ((v & 0x000000ff) << 24) |
    ((v & 0x0000ff00) << 8) |
    ((v & 0x00ff0000) >>> 8) |
    ((v & 0xff000000) >>> 24)
  ) >>> 0;
}

function readBE32(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>>
    0
  );
}

function writeLE32(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function hexToReversedBytes32(hex: string): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[31 - i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function sha256Compress(state: Uint32Array, blockWords: Uint32Array): void {
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) {
    w[i] = blockWords[i];
  }
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const w2 = w[i - 2];
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }

  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

export function makeTargetWords(leadingZeroBits: number): number[] {
  const target = [
    0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff,
    0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff,
  ];
  const clamped = Math.max(0, Math.min(255, Math.floor(leadingZeroBits)));
  const fullWords = Math.floor(clamped / 32);
  const remBits = clamped % 32;
  for (let i = 0; i < fullWords; i++) {
    target[i] = 0;
  }
  if (fullWords < 8 && remBits > 0) {
    target[fullWords] = 0xffffffff >>> remBits;
  }
  return target;
}

export function buildGenesisHeaderBytes(customTimestamp?: number): Uint8Array {
  const header = new Uint8Array(80);
  writeLE32(header, 0, 1); // version
  // prevBlockHash = 32 zero bytes at [4..35]
  const merkle = hexToReversedBytes32(
    '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
  );
  header.set(merkle, 36);
  writeLE32(header, 68, customTimestamp ?? 1231006505);
  writeLE32(header, 72, 0x1d00ffff);
  writeLE32(header, 76, 2083236893);
  return header;
}

export function prepareLocalWork(
  difficultyBits: number,
  label = 'local-regtest-header',
  customTimestamp?: number,
): PreparedLocalWork {
  const raw = buildGenesisHeaderBytes(customTimestamp);
  const block1 = new Uint32Array(16);
  for (let i = 0; i < 16; i++) {
    block1[i] = readBE32(raw, i * 4);
  }
  const state = new Uint32Array(SHA256_IV);
  sha256Compress(state, block1);

  return {
    midstate: Array.from(state),
    tailWords: [readBE32(raw, 64), readBE32(raw, 68), readBE32(raw, 72)],
    targetWords: makeTargetWords(difficultyBits),
    difficultyBits,
    label,
  };
}

export function computeSha256dHex(work: PreparedLocalWork, nonce: number): string {
  const h1 = new Uint32Array(work.midstate);
  const block2 = new Uint32Array(16);
  block2[0] = work.tailWords[0];
  block2[1] = work.tailWords[1];
  block2[2] = work.tailWords[2];
  block2[3] = bswap32(nonce >>> 0);
  block2[4] = 0x80000000;
  block2[15] = 640;
  sha256Compress(h1, block2);

  const h2 = new Uint32Array(SHA256_IV);
  const finalBlock = new Uint32Array(16);
  for (let i = 0; i < 8; i++) {
    finalBlock[i] = h1[i];
  }
  finalBlock[8] = 0x80000000;
  finalBlock[15] = 256;
  sha256Compress(h2, finalBlock);

  let hex = '';
  for (let i = 0; i < 8; i++) {
    const displayWord = bswap32(h2[7 - i]);
    hex += displayWord.toString(16).padStart(8, '0');
  }
  return hex;
}

export function verifyBitcoinGenesisBlock(): {
  ok: boolean;
  nonce: number;
  computedHash: string;
  expectedHash: string;
  elapsedMs: number;
} {
  const t0 = performance.now();
  const work = prepareLocalWork(32, 'bitcoin-genesis-0');
  const nonce = 2083236893;
  const computedHash = computeSha256dHex(work, nonce);
  const expectedHash = '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
  const elapsedMs = performance.now() - t0;
  return {
    ok: computedHash === expectedHash,
    nonce,
    computedHash,
    expectedHash,
    elapsedMs,
  };
}
