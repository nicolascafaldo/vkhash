import type { ProjectFile } from './cppProjectVulkan';

export const WALLET_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'include/wallet.hpp',
    language: 'cpp',
    category: 'Core C++',
    summary: '100% local Linux CSPRNG (getrandom) secp256k1 Bitcoin wallet generator (Bech32 P2WPKH, Legacy P2PKH, WIF).',
    content: `#pragma once

#include "types.hpp"

#include <array>
#include <cstdint>
#include <string>

namespace vkhash {

enum class BitcoinNetwork {
    Mainnet,
    Testnet,
    Regtest
};

struct LocalWallet {
    BitcoinNetwork network = BitcoinNetwork::Mainnet;
    std::string label = "local-wallet";
    std::array<uint8_t, 32> privateKey{};
    std::array<uint8_t, 33> compressedPubKey{};
    std::array<uint8_t, 20> hash160{};
    std::string wif;
    std::string bech32Address;   // Native SegWit v0 (bc1q... / tb1q... / bcrt1q...)
    std::string legacyAddress;   // Legacy P2PKH (1... / m... / n...)
    std::string scriptPubKeyHex; // 0014 + 20-byte HASH160

    ~LocalWallet();
};

class WalletGenerator {
public:
    // Generates a new 256-bit private key strictly locally via Linux kernel getrandom(2)
    // and derives compressed secp256k1 pubkey, HASH160, Bech32 SegWit, Legacy P2PKH, and WIF.
    static bool generate(BitcoinNetwork network, const std::string& label, LocalWallet& outWallet);

    // Deterministically derives wallet addresses from an existing 32-byte private key (also used for self-test).
    static bool deriveFromPrivateKey(
        const std::array<uint8_t, 32>& privKey,
        BitcoinNetwork network,
        const std::string& label,
        LocalWallet& outWallet);

    // Persists wallet metadata & WIF to a local JSON file with strict POSIX 0600 permissions.
    static bool saveToLocalJson(const LocalWallet& wallet, const std::string& filePath);

    // Verifies secp256k1 + HASH160 + Bech32 + WIF derivation against standard Bitcoin vector (privKey = 1).
    static bool runWalletSelfTest();
};

const char* networkToString(BitcoinNetwork net) noexcept;

} // namespace vkhash
`,
  },
  {
    path: 'src/wallet.cpp',
    language: 'cpp',
    category: 'Core C++',
    summary: 'Zero-dependency C++20 secp256k1 256-bit field math, SHA-256, RIPEMD-160, Bech32 BIP-173, Base58Check, and Linux 0600 file persistence.',
    content: `#include "wallet.hpp"
#include "logger.hpp"

#include <algorithm>
#include <array>
#include <cstdio>
#include <cstring>
#include <fcntl.h>
#include <iomanip>
#include <sstream>
#include <strings.h>
#include <sys/random.h>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>

namespace vkhash {

LocalWallet::~LocalWallet() {
    // Wipe sensitive private key bytes from RAM before releasing
    explicit_bzero(privateKey.data(), privateKey.size());
    if (!wif.empty()) {
        explicit_bzero(wif.data(), wif.size());
    }
}

const char* networkToString(BitcoinNetwork net) noexcept {
    switch (net) {
        case BitcoinNetwork::Mainnet: return "mainnet";
        case BitcoinNetwork::Testnet: return "testnet";
        case BitcoinNetwork::Regtest: return "regtest";
    }
    return "mainnet";
}

namespace {

// ---------- Minimal 256-bit Unsigned Integer (little-endian 4 x 64-bit limbs) ----------
struct u256 {
    uint64_t d[4] = {0, 0, 0, 0};

    bool isZero() const noexcept { return (d[0] | d[1] | d[2] | d[3]) == 0; }
    bool isOdd() const noexcept { return (d[0] & 1ULL) != 0; }
    bool bit(int idx) const noexcept { return ((d[idx >> 6] >> (idx & 63)) & 1ULL) != 0; }

    static u256 fromBEBytes(const uint8_t* p) noexcept {
        u256 r{};
        for (int limb = 0; limb < 4; ++limb) {
            uint64_t v = 0;
            const int off = (3 - limb) * 8;
            for (int b = 0; b < 8; ++b) {
                v = (v << 8) | p[off + b];
            }
            r.d[limb] = v;
        }
        return r;
    }

    void toBEBytes(uint8_t* dst) const noexcept {
        for (int limb = 0; limb < 4; ++limb) {
            const uint64_t v = d[3 - limb];
            for (int b = 0; b < 8; ++b) {
                dst[limb * 8 + b] = static_cast<uint8_t>((v >> (56 - b * 8)) & 0xFFu);
            }
        }
    }
};

// secp256k1 prime p = 2^256 - 2^32 - 977
constexpr u256 kSecpP = {{
    0xFFFFFFFEFFFFFC2FULL, 0xFFFFFFFFFFFFFFFFULL,
    0xFFFFFFFFFFFFFFFFULL, 0xFFFFFFFFFFFFFFFFULL
}};

// secp256k1 group order n
constexpr u256 kSecpN = {{
    0xBFD25E8CD0364141ULL, 0xBAAEDCE6AF48A03BULL,
    0xFFFFFFFFFFFFFFFEULL, 0xFFFFFFFFFFFFFFFFULL
}};

// secp256k1 base generator G(x, y)
constexpr u256 kSecpGx = {{
    0x59F2815B16F81798ULL, 0x029BFCDB2DCE28D9ULL,
    0x55A06295CE870B07ULL, 0x79BE667EF9DCBBACULL
}};
constexpr u256 kSecpGy = {{
    0x9C47D08FFB10D4B8ULL, 0xFD17B448A6855419ULL,
    0x5DA4FBFC0E1108A8ULL, 0x483ADA7726A3C465ULL
}};

int cmp256(const u256& a, const u256& b) noexcept {
    for (int i = 3; i >= 0; --i) {
        if (a.d[i] < b.d[i]) return -1;
        if (a.d[i] > b.d[i]) return 1;
    }
    return 0;
}

uint64_t add256(const u256& a, const u256& b, u256& out) noexcept {
    unsigned __int128 carry = 0;
    for (int i = 0; i < 4; ++i) {
        unsigned __int128 sum = static_cast<unsigned __int128>(a.d[i]) + b.d[i] + carry;
        out.d[i] = static_cast<uint64_t>(sum);
        carry = sum >> 64;
    }
    return static_cast<uint64_t>(carry);
}

uint64_t sub256(const u256& a, const u256& b, u256& out) noexcept {
    unsigned __int128 borrow = 0;
    for (int i = 0; i < 4; ++i) {
        unsigned __int128 diff = static_cast<unsigned __int128>(a.d[i]) - b.d[i] - borrow;
        out.d[i] = static_cast<uint64_t>(diff);
        borrow = (diff >> 127) & 1u;
    }
    return static_cast<uint64_t>(borrow);
}

u256 feAdd(const u256& a, const u256& b) noexcept {
    u256 r{};
    uint64_t carry = add256(a, b, r);
    if (carry || cmp256(r, kSecpP) >= 0) {
        sub256(r, kSecpP, r);
    }
    return r;
}

u256 feSub(const u256& a, const u256& b) noexcept {
    u256 r{};
    if (sub256(a, b, r)) {
        add256(r, kSecpP, r);
    }
    return r;
}

// Fast secp256k1 modular reduction: 2^256 == 2^32 + 977 (0x1000003D1) mod p
u256 feMul(const u256& a, const u256& b) noexcept {
    uint64_t prod[8] = {0};
    for (int i = 0; i < 4; ++i) {
        unsigned __int128 carry = 0;
        for (int j = 0; j < 4; ++j) {
            unsigned __int128 cur = static_cast<unsigned __int128>(a.d[i]) * b.d[j] + prod[i + j] + carry;
            prod[i + j] = static_cast<uint64_t>(cur);
            carry = cur >> 64;
        }
        prod[i + 4] = static_cast<uint64_t>(carry);
    }

    // Reduce high 256 bits using c = 0x1000003D1ULL
    constexpr uint64_t kC = 0x1000003D1ULL;
    uint64_t r[5] = {prod[0], prod[1], prod[2], prod[3], 0};
    unsigned __int128 carry = 0;
    for (int i = 0; i < 4; ++i) {
        unsigned __int128 cur = static_cast<unsigned __int128>(prod[i + 4]) * kC + r[i] + carry;
        r[i] = static_cast<uint64_t>(cur);
        carry = cur >> 64;
    }
    r[4] = static_cast<uint64_t>(carry);

    // Fold remaining top limb r[4]
    unsigned __int128 top = static_cast<unsigned __int128>(r[4]) * kC + r[0];
    r[0] = static_cast<uint64_t>(top);
    carry = top >> 64;
    for (int i = 1; i < 4 && carry; ++i) {
        unsigned __int128 cur = static_cast<unsigned __int128>(r[i]) + carry;
        r[i] = static_cast<uint64_t>(cur);
        carry = cur >> 64;
    }

    u256 out{{r[0], r[1], r[2], r[3]}};
    if (carry || cmp256(out, kSecpP) >= 0) {
        sub256(out, kSecpP, out);
    }
    if (cmp256(out, kSecpP) >= 0) {
        sub256(out, kSecpP, out);
    }
    return out;
}

// Fermat modular inverse: a^(p-2) mod p
u256 feInv(const u256& a) noexcept {
    u256 exp = kSecpP;
    u256 two{{2, 0, 0, 0}};
    sub256(exp, two, exp);

    u256 res{{1, 0, 0, 0}};
    u256 base = a;
    for (int i = 0; i < 256; ++i) {
        if (exp.bit(i)) {
            res = feMul(res, base);
        }
        base = feMul(base, base);
    }
    return res;
}

struct AffinePoint {
    u256 x{};
    u256 y{};
    bool infinity = true;
};

AffinePoint ecDouble(const AffinePoint& p) noexcept {
    if (p.infinity || p.y.isZero()) return {};
    const u256 x2 = feMul(p.x, p.x);
    const u256 num = feAdd(feAdd(x2, x2), x2); // 3*x^2
    const u256 den = feInv(feAdd(p.y, p.y));   // 1/(2*y)
    const u256 lam = feMul(num, den);
    const u256 x3 = feSub(feSub(feMul(lam, lam), p.x), p.x);
    const u256 y3 = feSub(feMul(lam, feSub(p.x, x3)), p.y);
    return AffinePoint{x3, y3, false};
}

AffinePoint ecAdd(const AffinePoint& a, const AffinePoint& b) noexcept {
    if (a.infinity) return b;
    if (b.infinity) return a;
    if (cmp256(a.x, b.x) == 0) {
        if (cmp256(a.y, b.y) == 0) return ecDouble(a);
        return {};
    }
    const u256 lam = feMul(feSub(b.y, a.y), feInv(feSub(b.x, a.x)));
    const u256 x3 = feSub(feSub(feMul(lam, lam), a.x), b.x);
    const u256 y3 = feSub(feMul(lam, feSub(a.x, x3)), a.y);
    return AffinePoint{x3, y3, false};
}

AffinePoint ecScalarMultG(const u256& k) noexcept {
    AffinePoint result{};
    AffinePoint addend{kSecpGx, kSecpGy, false};
    for (int i = 0; i < 256; ++i) {
        if (k.bit(i)) {
            result = ecAdd(result, addend);
        }
        addend = ecDouble(addend);
    }
    return result;
}

// ---------- Standard SHA-256 (arbitrary byte buffer) ----------
std::array<uint8_t, 32> sha256(const uint8_t* data, size_t len) noexcept {
    static constexpr uint32_t kK[64] = {
        0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
        0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
        0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
        0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
        0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
        0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
        0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
        0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
    };
    auto rotr = [](uint32_t x, uint32_t n) noexcept { return (x >> n) | (x << (32u - n)); };

    uint32_t h[8] = {
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    };

    const uint64_t bitLen = static_cast<uint64_t>(len) * 8ULL;
    const size_t paddedLen = ((len + 9 + 63) / 64) * 64;
    std::vector<uint8_t> buf(paddedLen, 0);
    std::memcpy(buf.data(), data, len);
    buf[len] = 0x80u;
    for (int i = 0; i < 8; ++i) {
        buf[paddedLen - 8 + i] = static_cast<uint8_t>((bitLen >> (56 - i * 8)) & 0xFFu);
    }

    for (size_t off = 0; off < paddedLen; off += 64) {
        uint32_t w[64];
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(buf[off + i * 4]) << 24) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 2]) << 8) |
                   static_cast<uint32_t>(buf[off + i * 4 + 3]);
        }
        for (int i = 16; i < 64; ++i) {
            const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
        uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int i = 0; i < 64; ++i) {
            const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const uint32_t ch = (e & f) ^ ((~e) & g);
            const uint32_t t1 = hh + S1 + ch + kK[i] + w[i];
            const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const uint32_t t2 = S0 + maj;
            hh = g; g = f; f = e; e = d + t1;
            d = c; c = b; b = a; a = t1 + t2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d;
        h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }

    std::array<uint8_t, 32> out{};
    for (int i = 0; i < 8; ++i) {
        out[i * 4 + 0] = static_cast<uint8_t>((h[i] >> 24) & 0xFFu);
        out[i * 4 + 1] = static_cast<uint8_t>((h[i] >> 16) & 0xFFu);
        out[i * 4 + 2] = static_cast<uint8_t>((h[i] >> 8) & 0xFFu);
        out[i * 4 + 3] = static_cast<uint8_t>(h[i] & 0xFFu);
    }
    return out;
}

// ---------- Standard RIPEMD-160 ----------
std::array<uint8_t, 20> ripemd160(const uint8_t* data, size_t len) noexcept {
    static constexpr int kRL[80] = {
        0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 7,4,13,1,10,6,15,3,12,0,9,5,2,14,11,8,
        3,10,14,4,9,15,8,1,2,7,0,6,13,11,5,12, 1,9,11,10,0,8,12,4,13,3,7,15,14,5,6,2,
        4,0,5,9,7,12,2,10,14,1,3,8,11,6,15,13
    };
    static constexpr int kRR[80] = {
        5,14,7,0,9,2,11,4,13,6,15,8,1,10,3,12, 6,11,3,7,0,13,5,10,14,15,8,12,4,9,1,2,
        15,5,1,3,7,14,6,9,11,8,12,2,10,0,4,13, 8,6,4,1,3,11,15,0,5,12,2,13,9,7,10,14,
        12,15,10,4,1,5,8,7,6,2,13,14,0,3,9,11
    };
    static constexpr int kSL[80] = {
        11,14,15,12,5,8,7,9,11,13,14,15,6,7,9,8, 7,6,8,13,11,9,7,15,7,12,15,9,11,7,13,12,
        11,13,6,7,14,9,13,15,14,8,13,6,5,12,7,5, 11,12,14,15,14,15,9,8,9,14,5,6,8,6,5,12,
        9,15,5,11,6,8,13,12,5,12,13,14,11,8,5,6
    };
    static constexpr int kSR[80] = {
        8,9,9,11,13,15,15,5,7,7,8,11,14,14,12,6, 9,13,15,7,12,8,9,11,7,7,12,7,6,15,13,11,
        9,7,15,11,8,6,6,14,12,13,5,14,13,13,7,5, 15,5,8,11,14,14,6,14,6,9,12,9,12,5,15,8,
        8,5,12,9,12,5,14,6,8,13,6,5,15,13,11,11
    };
    static constexpr uint32_t kKL[5] = {0x00000000u, 0x5a827999u, 0x6ed9eba1u, 0x8f1bbcdcu, 0xa953fd4eu};
    static constexpr uint32_t kKR[5] = {0x50a28be6u, 0x5c4dd124u, 0x6d703ef3u, 0x7a6d76e9u, 0x00000000u};

    auto rotl = [](uint32_t x, int n) noexcept { return (x << n) | (x >> (32 - n)); };
    auto f = [](int j, uint32_t x, uint32_t y, uint32_t z) noexcept -> uint32_t {
        if (j < 16) return x ^ y ^ z;
        if (j < 32) return (x & y) | ((~x) & z);
        if (j < 48) return (x | (~y)) ^ z;
        if (j < 64) return (x & z) | (y & (~z));
        return x ^ (y | (~z));
    };

    const uint64_t bitLen = static_cast<uint64_t>(len) * 8ULL;
    const size_t paddedLen = ((len + 9 + 63) / 64) * 64;
    std::vector<uint8_t> buf(paddedLen, 0);
    std::memcpy(buf.data(), data, len);
    buf[len] = 0x80u;
    for (int i = 0; i < 8; ++i) {
        buf[paddedLen - 8 + i] = static_cast<uint8_t>((bitLen >> (i * 8)) & 0xFFu);
    }

    uint32_t h0 = 0x67452301u, h1 = 0xefcdab89u, h2 = 0x98badcfeu, h3 = 0x10325476u, h4 = 0xc3d2e1f0u;

    for (size_t off = 0; off < paddedLen; off += 64) {
        uint32_t x[16];
        for (int i = 0; i < 16; ++i) {
            x[i] = static_cast<uint32_t>(buf[off + i * 4]) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 1]) << 8) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 2]) << 16) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 3]) << 24);
        }
        uint32_t al = h0, bl = h1, cl = h2, dl = h3, el = h4;
        uint32_t ar = h0, br = h1, cr = h2, dr = h3, er = h4;
        for (int j = 0; j < 80; ++j) {
            const int r = j / 16;
            const uint32_t tl = rotl(al + f(j, bl, cl, dl) + x[kRL[j]] + kKL[r], kSL[j]) + el;
            al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = tl;

            const uint32_t tr = rotl(ar + f(79 - j, br, cr, dr) + x[kRR[j]] + kKR[r], kSR[j]) + er;
            ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = tr;
        }
        const uint32_t t = h1 + cl + dr;
        h1 = h2 + dl + er;
        h2 = h3 + el + ar;
        h3 = h4 + al + br;
        h4 = h0 + bl + cr;
        h0 = t;
    }

    std::array<uint8_t, 20> out{};
    const uint32_t hs[5] = {h0, h1, h2, h3, h4};
    for (int i = 0; i < 5; ++i) {
        out[i * 4 + 0] = static_cast<uint8_t>(hs[i] & 0xFFu);
        out[i * 4 + 1] = static_cast<uint8_t>((hs[i] >> 8) & 0xFFu);
        out[i * 4 + 2] = static_cast<uint8_t>((hs[i] >> 16) & 0xFFu);
        out[i * 4 + 3] = static_cast<uint8_t>((hs[i] >> 24) & 0xFFu);
    }
    return out;
}

// ---------- Base58Check & Bech32 (BIP-173) ----------
std::string base58CheckEncode(const std::vector<uint8_t>& payload) {
    static constexpr char kAlphabet[] = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    const auto h1 = sha256(payload.data(), payload.size());
    const auto h2 = sha256(h1.data(), h1.size());

    std::vector<uint8_t> data = payload;
    data.insert(data.end(), h2.begin(), h2.begin() + 4);

    size_t leadingZeros = 0;
    while (leadingZeros < data.size() && data[leadingZeros] == 0) {
        ++leadingZeros;
    }

    std::vector<uint8_t> digits;
    for (uint8_t byte : data) {
        int carry = byte;
        for (auto& d : digits) {
            carry += static_cast<int>(d) << 8;
            d = static_cast<uint8_t>(carry % 58);
            carry /= 58;
        }
        while (carry > 0) {
            digits.push_back(static_cast<uint8_t>(carry % 58));
            carry /= 58;
        }
    }

    std::string out(leadingZeros, '1');
    for (auto it = digits.rbegin(); it != digits.rend(); ++it) {
        out.push_back(kAlphabet[*it]);
    }
    return out;
}

std::string encodeBech32SegwitV0(const std::string& hrp, const std::array<uint8_t, 20>& prog) {
    static constexpr char kCharset[] = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    static constexpr uint32_t kGen[5] = {0x3b6a57b2u, 0x26508e6du, 0x1ea119fau, 0x3d4233ddu, 0x2a1462b3u};

    auto polymod = [](const std::vector<uint8_t>& vals) -> uint32_t {
        uint32_t chk = 1;
        for (uint8_t v : vals) {
            const uint32_t top = chk >> 25;
            chk = ((chk & 0x1ffffffu) << 5) ^ v;
            for (int i = 0; i < 5; ++i) {
                if ((top >> i) & 1u) chk ^= kGen[i];
            }
        }
        return chk;
    };

    std::vector<uint8_t> words;
    words.push_back(0); // Witness version 0
    uint32_t acc = 0;
    int bits = 0;
    for (uint8_t b : prog) {
        acc = (acc << 8) | b;
        bits += 8;
        while (bits >= 5) {
            bits -= 5;
            words.push_back(static_cast<uint8_t>((acc >> bits) & 31u));
        }
    }
    if (bits > 0) {
        words.push_back(static_cast<uint8_t>((acc << (5 - bits)) & 31u));
    }

    std::vector<uint8_t> expand;
    for (char c : hrp) expand.push_back(static_cast<uint8_t>(c >> 5));
    expand.push_back(0);
    for (char c : hrp) expand.push_back(static_cast<uint8_t>(c & 31));
    expand.insert(expand.end(), words.begin(), words.end());
    for (int i = 0; i < 6; ++i) expand.push_back(0);

    const uint32_t pm = polymod(expand) ^ 1u;
    std::string out = hrp + "1";
    for (uint8_t w : words) out.push_back(kCharset[w]);
    for (int i = 0; i < 6; ++i) {
        out.push_back(kCharset[(pm >> (5 * (5 - i))) & 31u]);
    }
    return out;
}

} // namespace

bool WalletGenerator::deriveFromPrivateKey(
    const std::array<uint8_t, 32>& privKey,
    BitcoinNetwork network,
    const std::string& label,
    LocalWallet& outWallet) {
    const u256 scalar = u256::fromBEBytes(privKey.data());
    if (scalar.isZero() || cmp256(scalar, kSecpN) >= 0) {
        LOG_ERROR("wallet", "Private key scalar out of valid secp256k1 range [1, n-1]");
        return false;
    }

    const AffinePoint pub = ecScalarMultG(scalar);
    if (pub.infinity) return false;

    outWallet.network = network;
    outWallet.label = label.empty() ? "local-wallet" : label;
    outWallet.privateKey = privKey;

    outWallet.compressedPubKey[0] = pub.y.isOdd() ? 0x03u : 0x02u;
    pub.x.toBEBytes(outWallet.compressedPubKey.data() + 1);

    const auto pubSha = sha256(outWallet.compressedPubKey.data(), outWallet.compressedPubKey.size());
    outWallet.hash160 = ripemd160(pubSha.data(), pubSha.size());

    const std::string hrp =
        (network == BitcoinNetwork::Mainnet) ? "bc" :
        (network == BitcoinNetwork::Testnet) ? "tb" : "bcrt";
    outWallet.bech32Address = encodeBech32SegwitV0(hrp, outWallet.hash160);

    std::vector<uint8_t> p2pkh(21);
    p2pkh[0] = (network == BitcoinNetwork::Mainnet) ? 0x00u : 0x6fu;
    std::memcpy(p2pkh.data() + 1, outWallet.hash160.data(), 20);
    outWallet.legacyAddress = base58CheckEncode(p2pkh);

    std::vector<uint8_t> wifPayload(34);
    wifPayload[0] = (network == BitcoinNetwork::Mainnet) ? 0x80u : 0xefu;
    std::memcpy(wifPayload.data() + 1, privKey.data(), 32);
    wifPayload[33] = 0x01u; // Compressed pubkey flag
    outWallet.wif = base58CheckEncode(wifPayload);
    explicit_bzero(wifPayload.data(), wifPayload.size());

    outWallet.scriptPubKeyHex = "0014" + bytesToHex(outWallet.hash160.data(), outWallet.hash160.size());
    return true;
}

bool WalletGenerator::generate(BitcoinNetwork network, const std::string& label, LocalWallet& outWallet) {
    std::array<uint8_t, 32> entropy{};
    for (int attempt = 0; attempt < 32; ++attempt) {
        ssize_t got = getrandom(entropy.data(), entropy.size(), 0);
        if (got != static_cast<ssize_t>(entropy.size())) {
            LOG_ERROR("wallet", "Linux getrandom(2) failed to supply 32 bytes of CSPRNG entropy");
            return false;
        }
        const u256 candidate = u256::fromBEBytes(entropy.data());
        if (!candidate.isZero() && cmp256(candidate, kSecpN) < 0) {
            const bool ok = deriveFromPrivateKey(entropy, network, label, outWallet);
            explicit_bzero(entropy.data(), entropy.size());
            if (ok) {
                LOG_INFO("wallet", "Generated 100% local Bitcoin wallet [" + outWallet.label +
                                       "] (" + networkToString(network) + ") -> " + outWallet.bech32Address);
            }
            return ok;
        }
    }
    explicit_bzero(entropy.data(), entropy.size());
    return false;
}

static std::string escapeWalletJsonString(const std::string& in) {
    std::string out;
    out.reserve(in.size() + 8);
    for (unsigned char c : in) {
        switch (c) {
            case '"':  out += "\\\\\\""; break;
            case '\\\\': out += "\\\\\\\\"; break;
            case '\\b': out += "\\\\b"; break;
            case '\\f': out += "\\\\f"; break;
            case '\\n': out += "\\\\n"; break;
            case '\\r': out += "\\\\r"; break;
            case '\\t': out += "\\\\t"; break;
            default:
                if (c < 0x20u) {
                    char buf[7];
                    std::snprintf(buf, sizeof(buf), "\\\\u%04x", static_cast<unsigned int>(c));
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
        }
    }
    return out;
}

bool WalletGenerator::saveToLocalJson(const LocalWallet& wallet, const std::string& filePath) {
    // Open with O_NOFOLLOW and strict 0600 permissions to block symlink attacks and restrict access to owner
    const int fd = open(
        filePath.c_str(),
        O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW,
        S_IRUSR | S_IWUSR);
    if (fd < 0) {
        LOG_ERROR("wallet", "Unable to create local wallet file with 0600 permissions: " + filePath);
        return false;
    }
    if (fchmod(fd, S_IRUSR | S_IWUSR) != 0) {
        close(fd);
        LOG_ERROR("wallet", "Failed to enforce 0600 permissions on local wallet file: " + filePath);
        return false;
    }

    std::string privHex = bytesToHex(wallet.privateKey.data(), wallet.privateKey.size());
    std::string content;
    content.reserve(512);
    content += "{\\n";
    content += "  \\"label\\": \\"" + escapeWalletJsonString(wallet.label) + "\\",\\n";
    content += "  \\"network\\": \\"" + std::string(networkToString(wallet.network)) + "\\",\\n";
    content += "  \\"bech32_address\\": \\"" + wallet.bech32Address + "\\",\\n";
    content += "  \\"legacy_address\\": \\"" + wallet.legacyAddress + "\\",\\n";
    content += "  \\"script_pubkey\\": \\"" + wallet.scriptPubKeyHex + "\\",\\n";
    content += "  \\"public_key_compressed\\": \\"" + bytesToHex(wallet.compressedPubKey.data(), wallet.compressedPubKey.size()) + "\\",\\n";
    content += "  \\"hash160\\": \\"" + bytesToHex(wallet.hash160.data(), wallet.hash160.size()) + "\\",\\n";
    content += "  \\"wif_private_key\\": \\"" + wallet.wif + "\\",\\n";
    content += "  \\"private_key_hex\\": \\"" + privHex + "\\"\\n";
    content += "}\\n";

    explicit_bzero(privHex.data(), privHex.size());

    const size_t expectedSize = content.size();
    size_t totalWritten = 0;
    bool writeOk = true;
    while (totalWritten < expectedSize) {
        const ssize_t n = write(fd, content.data() + totalWritten, expectedSize - totalWritten);
        if (n <= 0) {
            writeOk = false;
            break;
        }
        totalWritten += static_cast<size_t>(n);
    }
    if (writeOk) {
        fsync(fd);
    }
    close(fd);
    explicit_bzero(content.data(), content.size());

    if (!writeOk || totalWritten != expectedSize) {
        LOG_ERROR("wallet", "Partial write while saving wallet file: " + filePath);
        return false;
    }

    LOG_INFO("wallet", "Saved local wallet (chmod 0600) -> " + filePath);
    return true;
}

bool WalletGenerator::runWalletSelfTest() {
    std::array<uint8_t, 32> key1{};
    key1[31] = 1;
    LocalWallet w{};
    if (!deriveFromPrivateKey(key1, BitcoinNetwork::Mainnet, "vector-1", w)) {
        return false;
    }
    const bool ok =
        (w.bech32Address == "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4") &&
        (w.legacyAddress == "1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH") &&
        (w.wif == "KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn");
    if (ok) {
        LOG_DEBUG("wallet", "secp256k1 + HASH160 + Bech32/WIF self-test passed");
    } else {
        LOG_ERROR("wallet", "Wallet cryptographic self-test failed!");
    }
    return ok;
}

} // namespace vkhash
`,
  },
];
