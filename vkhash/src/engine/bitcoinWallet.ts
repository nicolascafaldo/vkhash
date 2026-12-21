/**
 * 100% Local-Only Bitcoin Wallet Cryptography (secp256k1, SHA-256, RIPEMD-160, Base58Check, Bech32 BIP-173).
 * Includes deterministic 12-word recovery seed generation, SHA-256 lock verification hash,
 * and optional Web Crypto PBKDF2-SHA256 + AES-256-GCM passphrase vault locking/unlocking.
 * Uses Web Crypto CSPRNG (crypto.getRandomValues) and zero external network calls.
 */

import { SHA256_IV, sha256Compress } from './sha256d';

export type BitcoinNetwork = 'mainnet' | 'testnet' | 'regtest';

export interface EncryptedSeedVault {
  saltHex: string;
  ivHex: string;
  ciphertextHex: string;
  iterations: number;
}

export interface LocalBitcoinWallet {
  id: string;
  label: string;
  network: BitcoinNetwork;
  createdAt: string;
  /** True when privateKeyHex, wif, and seedPhrase are cleared from RAM */
  locked: boolean;
  /** Domain-separated SHA-256 lock/unlock verification hash of the wallet's recovery seed */
  seedHash: string;
  /** 12-word recovery seed phrase — kept in RAM only while unlocked; never persisted in plaintext */
  seedPhrase: string | null;
  /** Optional AES-256-GCM encrypted seed vault if user set a passphrase for quick unlocking */
  encryptedVault: EncryptedSeedVault | null;
  privateKeyHex: string | null; // Kept in RAM only while unlocked; never persisted to localStorage
  wif: string | null;           // Kept in RAM only while unlocked; never persisted to localStorage
  publicKeyHex: string;         // 33-byte compressed secp256k1 public key
  hash160Hex: string;           // RIPEMD160(SHA256(compressedPubKey))
  bech32Address: string;        // Native SegWit P2WPKH (bc1q... / tb1q... / bcrt1q...)
  legacyAddress: string;        // Legacy P2PKH (1... / m... / n...)
  scriptPubKeyHex: string;      // P2WPKH coinbase output script: 0014 + hash160
}

// 512 distinct BIP-39 English words (9 bits/word -> 12 words = 108 bits of CSPRNG entropy)
const SEED_WORDLIST: readonly string[] = [
  'abandon','ability','able','about','above','absent','absorb','abstract','absurd','abuse','access','accident','account','accuse','achieve','acid',
  'acoustic','acquire','across','act','action','actor','actress','actual','adapt','add','addict','address','adjust','admit','adult','advance',
  'advice','aerobic','affair','afford','afraid','again','age','agent','agree','ahead','aim','air','airport','aisle','alarm','album',
  'alcohol','alert','alien','all','alley','allow','almost','alone','alpha','already','also','alter','always','amateur','amazing','among',
  'amount','amused','analyst','anchor','ancient','anger','angle','angry','animal','ankle','announce','annual','another','answer','antenna','antique',
  'anxiety','any','apart','apology','appear','apple','approve','april','arch','arctic','area','arena','argue','arm','armed','armor',
  'army','around','arrange','arrest','arrive','arrow','art','artefact','artist','artwork','ask','aspect','assault','asset','assist','assume',
  'asthma','athlete','atom','attack','attend','attitude','attract','auction','audit','august','aunt','author','auto','autumn','average','avocado',
  'avoid','awake','aware','away','awesome','awful','awkward','axis','baby','bachelor','bacon','badge','bag','balance','balcony','ball',
  'bamboo','banana','banner','bar','barely','bargain','barrel','base','basic','basket','battle','beach','bean','beauty','because','become',
  'beef','before','begin','behave','behind','believe','below','belt','bench','benefit','best','betray','better','between','beyond','bicycle',
  'bid','bike','bind','biology','bird','birth','bitter','black','blade','blame','blanket','blast','bleak','bless','blind','blood',
  'blossom','blouse','blue','blur','blush','board','boat','body','boil','bomb','bone','bonus','book','boost','border','boring',
  'borrow','boss','bottom','bounce','box','boy','bracket','brain','brand','brass','brave','bread','breeze','brick','bridge','brief',
  'bright','bring','brisk','broccoli','broken','bronze','broom','brother','brown','brush','bubble','buddy','budget','buffalo','build','bulb',
  'bulk','bullet','bundle','bunker','burden','burger','burst','bus','business','busy','butter','buyer','buzz','cabbage','cabin','cable',
  'cactus','cage','cake','call','calm','camera','camp','can','canal','cancel','candy','cannon','canoe','canvas','canyon','capable',
  'capital','captain','car','carbon','card','cargo','carpet','carry','cart','case','cash','casino','castle','casual','cat','catalog',
  'catch','category','cattle','caught','cause','caution','cave','ceiling','celery','cement','census','century','cereal','certain','chair','chalk',
  'champion','change','chaos','chapter','charge','chase','chat','cheap','check','cheese','chef','cherry','chest','chicken','chief','child',
  'chimney','choice','choose','chronic','chuckle','chunk','churn','cigar','cinnamon','circle','citizen','city','civil','claim','clap','clarify',
  'claw','clay','clean','clerk','clever','click','client','cliff','climb','clinic','clip','clock','clog','close','cloth','cloud',
  'clown','club','clump','cluster','clutch','coach','coast','coconut','code','coffee','coil','coin','collect','color','column','combine',
  'come','comfort','comic','common','company','concert','conduct','confirm','congress','connect','consider','control','convince','cook','cool','copper',
  'copy','coral','core','corn','correct','cost','cotton','couch','country','couple','course','cousin','cover','coyote','crack','cradle',
  'craft','cram','crane','crash','crater','crawl','crazy','cream','credit','creek','crew','cricket','crime','crisp','critic','crop',
  'cross','crouch','crowd','crucial','cruel','cruise','crumble','crunch','crush','cry','crystal','cube','culture','cup','cupboard','curious',
  'current','curtain','curve','cushion','custom','cute','cycle','dad','damage','damp','dance','danger','daring','dash','daughter','dawn',
  'day','deal','debate','debris','decade','december','decide','decline','decorate','decrease','deer','defense','define','defy','degree','delay',
  'deliver','demand','demise','denial','dentist','deny','depart','depend','deposit','depth','deputy','derive','describe','desert','design','desk',
  'despair','destroy','detail','detect','develop','device','devote','diagram','dial','diamond','diary','dice','diesel','diet','differ','digital',
  'dignity','dilemma','dinner','dinosaur','direct','dirt','disagree','discover','disease','dish','dismiss','disorder','display','distance','divert','divide',
  'divorce','dizzy','doctor','document','dog','doll','dolphin','domain','donate','donkey','donor','door','dose','double','dove','draft',
];

// ---------- secp256k1 Curve Constants ----------
const SECP_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SECP_GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const SECP_GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

interface AffinePoint {
  x: bigint;
  y: bigint;
}

function modP(a: bigint): bigint {
  const r = a % SECP_P;
  return r >= 0n ? r : r + SECP_P;
}

function modInv(a: bigint, m: bigint): bigint {
  let lm = 1n;
  let hm = 0n;
  let low = ((a % m) + m) % m;
  let high = m;
  while (low > 1n) {
    const q = high / low;
    const nm = hm - lm * q;
    const nw = high - low * q;
    hm = lm;
    high = low;
    lm = nm;
    low = nw;
  }
  return ((lm % m) + m) % m;
}

function pointAdd(p1: AffinePoint | null, p2: AffinePoint | null): AffinePoint | null {
  if (!p1) return p2;
  if (!p2) return p1;
  if (p1.x === p2.x) {
    if (modP(p1.y + p2.y) === 0n) return null;
    const num = modP(3n * p1.x * p1.x);
    const den = modInv(modP(2n * p1.y), SECP_P);
    const lam = modP(num * den);
    const x3 = modP(lam * lam - 2n * p1.x);
    const y3 = modP(lam * (p1.x - x3) - p1.y);
    return { x: x3, y: y3 };
  }
  const num = modP(p2.y - p1.y);
  const den = modInv(modP(p2.x - p1.x), SECP_P);
  const lam = modP(num * den);
  const x3 = modP(lam * lam - p1.x - p2.x);
  const y3 = modP(lam * (p1.x - x3) - p1.y);
  return { x: x3, y: y3 };
}

function scalarMultG(privKey: bigint): AffinePoint {
  let result: AffinePoint | null = null;
  let addend: AffinePoint | null = { x: SECP_GX, y: SECP_GY };
  let k = privKey;
  while (k > 0n) {
    if ((k & 1n) === 1n) {
      result = pointAdd(result, addend);
    }
    addend = pointAdd(addend, addend);
    k >>= 1n;
  }
  if (!result) {
    throw new Error('Invalid scalar resulted in point at infinity');
  }
  return result;
}

// ---------- Byte & Hex Utilities ----------
function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  return BigInt('0x' + bytesToHex(bytes));
}

function bigIntToBytes32(val: bigint): Uint8Array {
  const hex = val.toString(16).padStart(64, '0');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ---------- Standard SHA-256 (arbitrary byte length) ----------
export function sha256Bytes(data: Uint8Array): Uint8Array {
  const bitLen = BigInt(data.length) * 8n;
  const totalLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  view.setUint32(totalLen - 4, Number(bitLen & 0xffffffffn), false);

  const state = new Uint32Array(SHA256_IV);
  const words = new Uint32Array(16);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      words[i] = view.getUint32(offset + i * 4, false);
    }
    sha256Compress(state, words);
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, state[i], false);
  }
  return out;
}

// ---------- Standard RIPEMD-160 ----------
const RMD_RL = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
  3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
  1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
  4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13,
];
const RMD_RR = [
  5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
  6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
  15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
  8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
  12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11,
];
const RMD_SL = [
  11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
  7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
  11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
  11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
  9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6,
];
const RMD_SR = [
  8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
  9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
  9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
  15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
  8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11,
];
const RMD_KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
const RMD_KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];

function rotl(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function rmdF(j: number, x: number, y: number, z: number): number {
  if (j < 16) return (x ^ y ^ z) >>> 0;
  if (j < 32) return ((x & y) | (~x & z)) >>> 0;
  if (j < 48) return ((x | ~y) ^ z) >>> 0;
  if (j < 64) return ((x & z) | (y & ~z)) >>> 0;
  return (x ^ (y | ~z)) >>> 0;
}

export function ripemd160Bytes(data: Uint8Array): Uint8Array {
  const bitLen = BigInt(data.length) * 8n;
  const totalLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Number(bitLen & 0xffffffffn), true);
  view.setUint32(totalLen - 4, Number((bitLen >> 32n) & 0xffffffffn), true);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  const x = new Uint32Array(16);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      x[i] = view.getUint32(offset + i * 4, true);
    }

    let al = h0, bl = h1, cl = h2, dl = h3, el = h4;
    let ar = h0, br = h1, cr = h2, dr = h3, er = h4;

    for (let j = 0; j < 80; j++) {
      const round = Math.floor(j / 16);
      const tl = (rotl((al + rmdF(j, bl, cl, dl) + x[RMD_RL[j]] + RMD_KL[round]) >>> 0, RMD_SL[j]) + el) >>> 0;
      al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = tl;

      const tr = (rotl((ar + rmdF(79 - j, br, cr, dr) + x[RMD_RR[j]] + RMD_KR[round]) >>> 0, RMD_SR[j]) + er) >>> 0;
      ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = tr;
    }

    const t = (h1 + cl + dr) >>> 0;
    h1 = (h2 + dl + er) >>> 0;
    h2 = (h3 + el + ar) >>> 0;
    h3 = (h4 + al + br) >>> 0;
    h4 = (h0 + bl + cr) >>> 0;
    h0 = t;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, true);
  outView.setUint32(4, h1, true);
  outView.setUint32(8, h2, true);
  outView.setUint32(12, h3, true);
  outView.setUint32(16, h4, true);
  return out;
}

// ---------- Base58Check Encoding (P2PKH & WIF) ----------
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58Encode(bytes: Uint8Array): string {
  let num = bytesToBigInt(bytes);
  let encoded = '';
  while (num > 0n) {
    const rem = Number(num % 58n);
    encoded = BASE58_ALPHABET[rem] + encoded;
    num /= 58n;
  }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) {
    encoded = '1' + encoded;
  }
  return encoded;
}

function base58CheckEncode(payload: Uint8Array): string {
  const checksum = sha256Bytes(sha256Bytes(payload)).slice(0, 4);
  const full = new Uint8Array(payload.length + 4);
  full.set(payload, 0);
  full.set(checksum, payload.length);
  return base58Encode(full);
}

// ---------- Bech32 Encoding (BIP-173 Native SegWit v0 P2WPKH) ----------
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function bech32Polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) {
        chk ^= BECH32_GEN[i];
      }
    }
  }
  return chk >>> 0;
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = [];
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >>> 5);
  ret.push(0);
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31);
  return ret;
}

function convertBits(data: Uint8Array, fromBits: number, toBits: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const ret: number[] = [];
  const maxv = (1 << toBits) - 1;
  for (const value of data) {
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      ret.push((acc >>> bits) & maxv);
    }
  }
  if (pad && bits > 0) {
    ret.push((acc << (toBits - bits)) & maxv);
  }
  return ret;
}

function encodeSegwitV0Address(hrp: string, witnessProgram20: Uint8Array): string {
  const words = [0, ...convertBits(witnessProgram20, 8, 5, true)];
  const values = [...bech32HrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0];
  const polymod = bech32Polymod(values) ^ 1;
  const checksum: number[] = [];
  for (let i = 0; i < 6; i++) {
    checksum.push((polymod >>> (5 * (5 - i))) & 31);
  }
  const combined = [...words, ...checksum];
  return `${hrp}1${combined.map((d) => BECH32_CHARSET[d]).join('')}`;
}

// ---------- Seed Phrase, Lock Verification Hash & AES-256-GCM Vault ----------
export function normalizeSeedPhrase(seed: string): string {
  return seed
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

export function generateSeedPhrase(wordCount = 12): string {
  const rand = new Uint16Array(wordCount);
  crypto.getRandomValues(rand);
  const words: string[] = [];
  for (let i = 0; i < wordCount; i++) {
    words.push(SEED_WORDLIST[rand[i] % SEED_WORDLIST.length]);
  }
  return words.join(' ');
}

/**
 * Domain-separated SHA-256 verification hash of the wallet's recovery seed.
 * Stored safely alongside public wallet metadata to verify lock/unlock without saving the seed.
 */
export function computeSeedLockHash(seedPhrase: string): string {
  const normalized = normalizeSeedPhrase(seedPhrase);
  const payload = new TextEncoder().encode(`vkhash-lock-hash-v1:${normalized}`);
  return bytesToHex(sha256Bytes(sha256Bytes(payload)));
}

function derivePrivateKeyBytesFromSeed(seedPhrase: string): Uint8Array {
  const normalized = normalizeSeedPhrase(seedPhrase);
  for (let counter = 0; counter < 16; counter++) {
    const suffix = counter === 0 ? '' : `:${counter}`;
    const digest = sha256Bytes(new TextEncoder().encode(`vkhash-privkey-v1:${normalized}${suffix}`));
    const scalar = bytesToBigInt(digest);
    if (scalar > 0n && scalar < SECP_N) {
      return digest;
    }
  }
  throw new Error('Failed to derive valid secp256k1 scalar from seed');
}

async function deriveAesKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSeedWithPassphrase(
  seedPhrase: string,
  passphrase: string,
): Promise<EncryptedSeedVault> {
  const iterations = 210_000;
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(normalizeSeedPhrase(seedPhrase)),
  );

  return {
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(ciphertext)),
    iterations,
  };
}

export async function decryptSeedWithPassphrase(
  vault: EncryptedSeedVault,
  passphrase: string,
): Promise<string> {
  const salt = hexToBytes(vault.saltHex);
  const iv = hexToBytes(vault.ivHex);
  const ciphertext = hexToBytes(vault.ciphertextHex);
  const key = await deriveAesKeyFromPassphrase(passphrase, salt, vault.iterations);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource,
  );
  return normalizeSeedPhrase(new TextDecoder().decode(plaintext));
}

// ---------- Wallet Derivation, Creation, Lock & Unlock ----------
export function deriveWalletFromPrivateKey(
  privKeyBytes: Uint8Array,
  network: BitcoinNetwork,
  label: string,
  seedPhrase: string | null = null,
  seedHashOverride?: string,
  encryptedVault: EncryptedSeedVault | null = null,
): LocalBitcoinWallet {
  const privInt = bytesToBigInt(privKeyBytes);
  if (privInt <= 0n || privInt >= SECP_N) {
    throw new Error('Private key outside valid secp256k1 scalar range [1, n-1]');
  }

  const pubPoint = scalarMultG(privInt);
  const pubKeyCompressed = new Uint8Array(33);
  pubKeyCompressed[0] = (pubPoint.y & 1n) === 0n ? 0x02 : 0x03;
  pubKeyCompressed.set(bigIntToBytes32(pubPoint.x), 1);

  const hash160 = ripemd160Bytes(sha256Bytes(pubKeyCompressed));

  const hrp = network === 'mainnet' ? 'bc' : network === 'testnet' ? 'tb' : 'bcrt';
  const bech32Address = encodeSegwitV0Address(hrp, hash160);

  const p2pkhPayload = new Uint8Array(21);
  p2pkhPayload[0] = network === 'mainnet' ? 0x00 : 0x6f;
  p2pkhPayload.set(hash160, 1);
  const legacyAddress = base58CheckEncode(p2pkhPayload);

  // Compressed WIF: [version][32-byte privKey][0x01]
  const wifPayload = new Uint8Array(34);
  wifPayload[0] = network === 'mainnet' ? 0x80 : 0xef;
  wifPayload.set(privKeyBytes, 1);
  wifPayload[33] = 0x01;
  const wif = base58CheckEncode(wifPayload);

  const hash160Hex = bytesToHex(hash160);
  const normalizedSeed = seedPhrase ? normalizeSeedPhrase(seedPhrase) : null;
  const seedHash =
    seedHashOverride ??
    (normalizedSeed ? computeSeedLockHash(normalizedSeed) : bytesToHex(sha256Bytes(pubKeyCompressed)));

  return {
    id: `w_${Date.now().toString(36)}_${bytesToHex(hash160.slice(0, 4))}`,
    label: label.trim() || `${network}-wallet`,
    network,
    createdAt: new Date().toISOString(),
    locked: false,
    seedHash,
    seedPhrase: normalizedSeed,
    encryptedVault,
    privateKeyHex: bytesToHex(privKeyBytes),
    wif,
    publicKeyHex: bytesToHex(pubKeyCompressed),
    hash160Hex,
    bech32Address,
    legacyAddress,
    scriptPubKeyHex: `0014${hash160Hex}`,
  };
}

export function deriveWalletFromSeed(
  seedPhrase: string,
  network: BitcoinNetwork,
  label: string,
  encryptedVault: EncryptedSeedVault | null = null,
): LocalBitcoinWallet {
  const normalized = normalizeSeedPhrase(seedPhrase);
  const words = normalized.split(' ').filter(Boolean);
  if (words.length < 6) {
    throw new Error('Recovery seed must contain at least 6 words.');
  }
  const privBytes = derivePrivateKeyBytesFromSeed(normalized);
  const seedHash = computeSeedLockHash(normalized);
  return deriveWalletFromPrivateKey(privBytes, network, label, normalized, seedHash, encryptedVault);
}

export async function generateLocalBitcoinWalletWithSeed(
  network: BitcoinNetwork,
  label: string,
  passphrase?: string,
): Promise<LocalBitcoinWallet> {
  const seedPhrase = generateSeedPhrase(12);
  const encryptedVault =
    passphrase && passphrase.trim().length > 0
      ? await encryptSeedWithPassphrase(seedPhrase, passphrase)
      : null;
  return deriveWalletFromSeed(seedPhrase, network, label, encryptedVault);
}

export function generateLocalBitcoinWallet(
  network: BitcoinNetwork,
  label: string,
): LocalBitcoinWallet {
  const seedPhrase = generateSeedPhrase(12);
  return deriveWalletFromSeed(seedPhrase, network, label, null);
}

/** Immediately wipes seed phrase, private key hex, and WIF from memory while keeping public address & lock hash */
export function lockWallet(wallet: LocalBitcoinWallet): LocalBitcoinWallet {
  return {
    ...wallet,
    locked: true,
    seedPhrase: null,
    privateKeyHex: null,
    wif: null,
  };
}

/** Verifies the SHA-256 lock hash of the provided seed phrase and restores keys into RAM */
export function unlockWalletWithSeed(
  wallet: LocalBitcoinWallet,
  seedPhrase: string,
): { ok: true; wallet: LocalBitcoinWallet } | { ok: false; error: string; computedHash: string } {
  const normalized = normalizeSeedPhrase(seedPhrase);
  const computedHash = computeSeedLockHash(normalized);
  if (computedHash !== wallet.seedHash) {
    return {
      ok: false,
      error: 'Seed phrase does not match this wallet’s SHA-256 lock hash.',
      computedHash,
    };
  }
  const derived = deriveWalletFromSeed(normalized, wallet.network, wallet.label, wallet.encryptedVault);
  if (derived.bech32Address !== wallet.bech32Address) {
    return {
      ok: false,
      error: 'Derived address mismatch — verify the recovery seed words.',
      computedHash,
    };
  }
  return {
    ok: true,
    wallet: {
      ...wallet,
      locked: false,
      seedPhrase: derived.seedPhrase,
      privateKeyHex: derived.privateKeyHex,
      wif: derived.wif,
    },
  };
}

/** Decrypts the stored AES-256-GCM seed vault using the wallet's lock passphrase and verifies the SHA-256 lock hash */
export async function unlockWalletWithPassphrase(
  wallet: LocalBitcoinWallet,
  passphrase: string,
): Promise<{ ok: true; wallet: LocalBitcoinWallet } | { ok: false; error: string }> {
  if (!wallet.encryptedVault) {
    return {
      ok: false,
      error: 'No passphrase lock was configured for this wallet. Unlock using its 12-word recovery seed.',
    };
  }
  try {
    const recoveredSeed = await decryptSeedWithPassphrase(wallet.encryptedVault, passphrase);
    const verified = unlockWalletWithSeed(wallet, recoveredSeed);
    if (!verified.ok) {
      return { ok: false, error: verified.error };
    }
    return { ok: true, wallet: verified.wallet };
  } catch {
    return { ok: false, error: 'Incorrect lock passphrase.' };
  }
}
