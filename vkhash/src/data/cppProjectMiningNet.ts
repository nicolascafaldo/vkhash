import type { ProjectFile } from './cppProjectVulkan';

export const MINING_NET_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'include/bitcoin_rpc.hpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'Zero-dependency POSIX HTTP JSON-RPC client for local bitcoind (getblocktemplate, submitblock), BIP-34/SegWit coinbase builder, and Merkle root engine.',
    content: `#pragma once

#include "types.hpp"

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace vkhash {

struct BlockTemplate {
    uint32_t version = 0x20000000u;
    uint32_t height = 0;
    uint32_t curtime = 0;
    uint32_t bits = 0x1d00ffffu;
    uint64_t coinbaseValueSat = 0;
    std::string prevBlockHashHex;          // Display big-endian 64 hex chars
    std::string defaultWitnessCommitment;  // Hex scriptPubKey for SegWit OP_RETURN commitment
    std::string longpollId;
    std::vector<std::string> txHashesHex;  // Template transaction txids (display order)
    std::vector<std::string> txRawDataHex; // Raw hex of each included transaction
};

struct AssembledBlockJob {
    BlockTemplate tpl;
    PreparedWork work;
    std::vector<uint8_t> coinbaseTxNoWitness;
    std::vector<uint8_t> coinbaseTxWithWitness;
    uint64_t extraNonce = 0;
};

class BitcoinRpcClient {
public:
    BitcoinRpcClient(
        std::string host,
        uint16_t port,
        std::string rpcUser,
        std::string rpcPassword,
        std::string cookiePath);
    ~BitcoinRpcClient();

    // Authenticates against local bitcoind and fetches the latest SegWit block template.
    bool fetchBlockTemplate(BlockTemplate& outTemplate);

    // Lightweight tip check (getbestblockhash) to detect stale work within milliseconds.
    bool fetchBestBlockHash(std::string& outHashHex);

    // Submits a fully serialized winning Bitcoin block via JSON-RPC submitblock.
    bool submitBlock(const std::vector<uint8_t>& fullBlockBytes, std::string& outRejectReason);

    // Decodes a Bech32 (BIP-173) P2WPKH address (bc1q/tb1q/bcrt1q) into 22-byte scriptPubKey (0014<hash160>).
    static bool decodeBech32ScriptPubKey(const std::string& address, std::vector<uint8_t>& outScript);

    // Expands compact Bitcoin nBits into the real 256-bit big-endian target words.
    static std::array<uint32_t, 8> bitsToTargetWords(uint32_t nBits) noexcept;

    // Builds BIP-34 + BIP-141 SegWit coinbase tx, computes real Merkle root, and prepares GPU/CPU work.
    static bool assembleBlockJob(
        const BlockTemplate& tpl,
        const std::vector<uint8_t>& payoutScriptPubKey,
        uint64_t extraNonce,
        AssembledBlockJob& outJob);

    // Serializes the complete Bitcoin block (80B header + varint + coinbase + template txs) for submitblock.
    static std::vector<uint8_t> serializeWinningBlock(
        const AssembledBlockJob& job,
        uint32_t winningNonce,
        uint32_t winningVersion,
        uint32_t winningTimestamp);

private:
    bool loadAuthHeader();
    bool rpcCall(const std::string& method, const std::string& paramsJson, std::string& outBody);

    std::string host_;
    uint16_t port_ = 8332;
    std::string rpcUser_;
    std::string rpcPassword_;
    std::string cookiePath_;
    std::string authBasicHeader_;
    bool warnedNonLoopback_ = false;
};

} // namespace vkhash
`,
  },
  {
    path: 'src/bitcoin_rpc.cpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'Full implementation of bitcoind JSON-RPC over POSIX sockets, Bech32 decoder, SegWit coinbase/Merkle builder, and submitblock serialization.',
    content: `#include "bitcoin_rpc.hpp"
#include "logger.hpp"
#include "sha256_cpu.hpp"

#include <algorithm>
#include <arpa/inet.h>
#include <cctype>
#include <cstring>
#include <fstream>
#include <netdb.h>
#include <sstream>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>

namespace vkhash {

namespace {

// ---------- Minimal Base64 for HTTP Basic Auth ----------
std::string base64Encode(const std::string& in) {
    static constexpr char kTab[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    int val = 0, valb = -6;
    for (unsigned char c : in) {
        val = (val << 8) + c;
        valb += 8;
        while (valb >= 0) {
            out.push_back(kTab[(val >> valb) & 0x3F]);
            valb -= 6;
        }
    }
    if (valb > -6) out.push_back(kTab[((val << 8) >> (valb + 8)) & 0x3F]);
    while (out.size() % 4) out.push_back('=');
    return out;
}

std::vector<uint8_t> hexToBytes(const std::string& hex) {
    std::vector<uint8_t> out;
    out.reserve(hex.size() / 2);
    auto nib = [](char c) -> uint8_t {
        if (c >= '0' && c <= '9') return static_cast<uint8_t>(c - '0');
        if (c >= 'a' && c <= 'f') return static_cast<uint8_t>(c - 'a' + 10);
        if (c >= 'A' && c <= 'F') return static_cast<uint8_t>(c - 'A' + 10);
        return 0;
    };
    for (size_t i = 0; i + 1 < hex.size(); i += 2) {
        out.push_back(static_cast<uint8_t>((nib(hex[i]) << 4) | nib(hex[i + 1])));
    }
    return out;
}

std::array<uint8_t, 32> hexToReversed32(const std::string& hex) {
    auto b = hexToBytes(hex);
    std::array<uint8_t, 32> out{};
    for (size_t i = 0; i < 32 && i < b.size(); ++i) {
        out[31 - i] = b[i];
    }
    return out;
}

void pushLE32(std::vector<uint8_t>& buf, uint32_t v) {
    buf.push_back(static_cast<uint8_t>(v & 0xFFu));
    buf.push_back(static_cast<uint8_t>((v >> 8) & 0xFFu));
    buf.push_back(static_cast<uint8_t>((v >> 16) & 0xFFu));
    buf.push_back(static_cast<uint8_t>((v >> 24) & 0xFFu));
}

void pushLE64(std::vector<uint8_t>& buf, uint64_t v) {
    for (int i = 0; i < 8; ++i) {
        buf.push_back(static_cast<uint8_t>((v >> (i * 8)) & 0xFFu));
    }
}

void pushVarInt(std::vector<uint8_t>& buf, uint64_t n) {
    if (n < 0xFDu) {
        buf.push_back(static_cast<uint8_t>(n));
    } else if (n <= 0xFFFFu) {
        buf.push_back(0xFDu);
        buf.push_back(static_cast<uint8_t>(n & 0xFFu));
        buf.push_back(static_cast<uint8_t>((n >> 8) & 0xFFu));
    } else if (n <= 0xFFFFFFFFu) {
        buf.push_back(0xFEu);
        pushLE32(buf, static_cast<uint32_t>(n));
    } else {
        buf.push_back(0xFFu);
        pushLE64(buf, n);
    }
}

// Standalone SHA-256d over arbitrary byte buffer (for txid & Merkle tree construction)
std::array<uint8_t, 32> sha256Raw(const uint8_t* data, size_t len) {
    static constexpr uint32_t kK[64] = {
        0x428a2f98u,0x71374491u,0xb5c0fbcfu,0xe9b5dba5u,0x3956c25bu,0x59f111f1u,0x923f82a4u,0xab1c5ed5u,
        0xd807aa98u,0x12835b01u,0x243185beu,0x550c7dc3u,0x72be5d74u,0x80deb1feu,0x9bdc06a7u,0xc19bf174u,
        0xe49b69c1u,0xefbe4786u,0x0fc19dc6u,0x240ca1ccu,0x2de92c6fu,0x4a7484aau,0x5cb0a9dcu,0x76f988dau,
        0x983e5152u,0xa831c66du,0xb00327c8u,0xbf597fc7u,0xc6e00bf3u,0xd5a79147u,0x06ca6351u,0x14292967u,
        0x27b70a85u,0x2e1b2138u,0x4d2c6dfcu,0x53380d13u,0x650a7354u,0x766a0abbu,0x81c2c92eu,0x92722c85u,
        0xa2bfe8a1u,0xa81a664bu,0xc24b8b70u,0xc76c51a3u,0xd192e819u,0xd6990624u,0xf40e3585u,0x106aa070u,
        0x19a4c116u,0x1e376c08u,0x2748774cu,0x34b0bcb5u,0x391c0cb3u,0x4ed8aa4au,0x5b9cca4fu,0x682e6ff3u,
        0x748f82eeu,0x78a5636fu,0x84c87814u,0x8cc70208u,0x90befffau,0xa4506cebu,0xbef9a3f7u,0xc67178f2u
    };
    auto rotr = [](uint32_t x, uint32_t n) { return (x >> n) | (x << (32u - n)); };
    uint32_t h[8] = {
        0x6a09e667u,0xbb67ae85u,0x3c6ef372u,0xa54ff53au,
        0x510e527fu,0x9b05688cu,0x1f83d9abu,0x5be0cd19u
    };
    const uint64_t bitLen = static_cast<uint64_t>(len) * 8ULL;
    const size_t padLen = ((len + 9 + 63) / 64) * 64;
    std::vector<uint8_t> buf(padLen, 0);
    std::memcpy(buf.data(), data, len);
    buf[len] = 0x80u;
    for (int i = 0; i < 8; ++i) buf[padLen - 8 + i] = static_cast<uint8_t>((bitLen >> (56 - i * 8)) & 0xFFu);

    for (size_t off = 0; off < padLen; off += 64) {
        uint32_t w[64];
        for (int i = 0; i < 16; ++i) {
            w[i] = (static_cast<uint32_t>(buf[off + i * 4]) << 24) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(buf[off + i * 4 + 2]) << 8) |
                   static_cast<uint32_t>(buf[off + i * 4 + 3]);
        }
        for (int i = 16; i < 64; ++i) {
            uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            uint32_t ch = (e & f) ^ ((~e) & g);
            uint32_t t1 = hh + S1 + ch + kK[i] + w[i];
            uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t t2 = S0 + maj;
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

std::array<uint8_t, 32> doubleSha256(const uint8_t* data, size_t len) {
    auto h1 = sha256Raw(data, len);
    return sha256Raw(h1.data(), h1.size());
}

// Lightweight JSON field extractors for Bitcoin Core RPC responses
bool extractJsonString(const std::string& json, const std::string& key, std::string& out, size_t startPos = 0) {
    const std::string needle = "\\"" + key + "\\"";
    size_t pos = json.find(needle, startPos);
    if (pos == std::string::npos) return false;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    pos = json.find('"', pos + 1);
    if (pos == std::string::npos) return false;
    size_t end = json.find('"', pos + 1);
    if (end == std::string::npos) return false;
    out = json.substr(pos + 1, end - pos - 1);
    return true;
}

bool extractJsonUint64(const std::string& json, const std::string& key, uint64_t& out) {
    const std::string needle = "\\"" + key + "\\"";
    size_t pos = json.find(needle);
    if (pos == std::string::npos) return false;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return false;
    out = std::strtoull(json.c_str() + pos + 1, nullptr, 10);
    return true;
}

} // namespace

BitcoinRpcClient::BitcoinRpcClient(
    std::string host,
    uint16_t port,
    std::string rpcUser,
    std::string rpcPassword,
    std::string cookiePath)
    : host_(std::move(host)),
      port_(port),
      rpcUser_(std::move(rpcUser)),
      rpcPassword_(std::move(rpcPassword)),
      cookiePath_(std::move(cookiePath)) {}

BitcoinRpcClient::~BitcoinRpcClient() {
    if (!rpcPassword_.empty()) {
        explicit_bzero(rpcPassword_.data(), rpcPassword_.size());
    }
    if (!authBasicHeader_.empty()) {
        explicit_bzero(authBasicHeader_.data(), authBasicHeader_.size());
    }
}

bool BitcoinRpcClient::loadAuthHeader() {
    if (!rpcUser_.empty() || !rpcPassword_.empty()) {
        std::string userPass = rpcUser_ + ":" + rpcPassword_;
        authBasicHeader_ = "Basic " + base64Encode(userPass);
        explicit_bzero(userPass.data(), userPass.size());
        return true;
    }

    // Prefer Bitcoin Core native ~/.bitcoin/.cookie authentication (zero plaintext config passwords)
    std::string path = cookiePath_;
    if (path.empty()) {
        const char* home = std::getenv("HOME");
        if (home != nullptr) {
            path = std::string(home) + "/.bitcoin/.cookie";
        }
    }
    std::ifstream f(path);
    if (!f.is_open()) {
        LOG_ERROR("rpc", "Cannot read bitcoind cookie file at: " + path +
                             ". Start bitcoind with -server or pass --rpc-user / --rpc-pass.");
        return false;
    }
    std::string creds;
    std::getline(f, creds);
    if (!creds.empty() && creds.back() == '\\r') {
        creds.pop_back();
    }
    authBasicHeader_ = "Basic " + base64Encode(creds);
    if (!creds.empty()) {
        explicit_bzero(creds.data(), creds.size());
    }
    return true;
}

bool BitcoinRpcClient::rpcCall(const std::string& method, const std::string& paramsJson, std::string& outBody) {
    // Reject CR/LF/whitespace/control characters in host_ to prevent HTTP header injection
    if (host_.empty()) {
        LOG_ERROR("rpc", "RPC host must not be empty.");
        return false;
    }
    for (unsigned char c : host_) {
        if (c <= 0x20u || c == 0x7Fu) {
            LOG_ERROR("rpc", "Rejected invalid control/whitespace character in RPC host.");
            return false;
        }
    }
    if (!warnedNonLoopback_ && host_ != "127.0.0.1" && host_ != "::1" && host_ != "localhost") {
        warnedNonLoopback_ = true;
        LOG_WARN("rpc", "RPC host '" + host_ + "' is non-loopback; bitcoind JSON-RPC uses plaintext HTTP Basic Auth. Tunnel over SSH/WireGuard or bind to 127.0.0.1.");
    }

    if (authBasicHeader_.empty() && !loadAuthHeader()) {
        return false;
    }

    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;

    addrinfo* res = nullptr;
    const std::string portStr = std::to_string(port_);
    if (getaddrinfo(host_.c_str(), portStr.c_str(), &hints, &res) != 0 || res == nullptr) {
        LOG_ERROR("rpc", "Failed to resolve bitcoind RPC host: " + host_);
        return false;
    }

    int fd = socket(res->ai_family, res->ai_socktype, res->ai_protocol);
    if (fd < 0) {
        freeaddrinfo(res);
        return false;
    }

    timeval tv{};
    tv.tv_sec = 10;
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

    if (connect(fd, res->ai_addr, res->ai_addrlen) < 0) {
        LOG_ERROR("rpc", "Could not connect to bitcoind RPC at " + host_ + ":" + portStr);
        close(fd);
        freeaddrinfo(res);
        return false;
    }
    freeaddrinfo(res);

    const std::string payload =
        "{\\"jsonrpc\\":\\"1.0\\",\\"id\\":\\"vkhash\\",\\"method\\":\\"" + method +
        "\\",\\"params\\":" + paramsJson + "}";

    std::ostringstream req;
    req << "POST / HTTP/1.1\\r\\n"
        << "Host: " << host_ << ":" << portStr << "\\r\\n"
        << "Authorization: " << authBasicHeader_ << "\\r\\n"
        << "Content-Type: text/plain\\r\\n"
        << "Content-Length: " << payload.size() << "\\r\\n"
        << "Connection: close\\r\\n\\r\\n"
        << payload;

    std::string reqStr = req.str();
    size_t sent = 0;
    bool sendOk = true;
    while (sent < reqStr.size()) {
        ssize_t n = send(fd, reqStr.data() + sent, reqStr.size() - sent, 0);
        if (n <= 0) {
            sendOk = false;
            break;
        }
        sent += static_cast<size_t>(n);
    }
    explicit_bzero(reqStr.data(), reqStr.size());
    if (!sendOk) {
        close(fd);
        return false;
    }

    static constexpr size_t kMaxRpcResponseBytes = 32u * 1024u * 1024u;
    std::string rawResp;
    char buf[8192];
    ssize_t n = 0;
    while ((n = recv(fd, buf, sizeof(buf), 0)) > 0) {
        if (rawResp.size() + static_cast<size_t>(n) > kMaxRpcResponseBytes) {
            LOG_ERROR("rpc", "RPC response exceeded 32 MiB safety limit; aborting read.");
            close(fd);
            return false;
        }
        rawResp.append(buf, static_cast<size_t>(n));
    }
    close(fd);

    const auto bodyPos = rawResp.find("\\r\\n\\r\\n");
    if (bodyPos == std::string::npos) {
        LOG_ERROR("rpc", "Malformed HTTP response from bitcoind");
        return false;
    }
    outBody = rawResp.substr(bodyPos + 4);
    return true;
}

bool BitcoinRpcClient::fetchBestBlockHash(std::string& outHashHex) {
    std::string body;
    if (!rpcCall("getbestblockhash", "[]", body)) return false;
    return extractJsonString(body, "result", outHashHex);
}

bool BitcoinRpcClient::fetchBlockTemplate(BlockTemplate& outTemplate) {
    std::string body;
    if (!rpcCall("getblocktemplate", "[{\\"rules\\":[\\"segwit\\"]}]", body)) {
        return false;
    }
    if (body.find("\\"error\\":null") == std::string::npos) {
        LOG_ERROR("rpc", "bitcoind getblocktemplate error (is IBD sync complete?): " + body.substr(0, 220));
        return false;
    }

    uint64_t ver = 0, height = 0, curtime = 0, cbVal = 0;
    std::string bitsHex;
    if (!extractJsonUint64(body, "version", ver) ||
        !extractJsonUint64(body, "height", height) ||
        !extractJsonUint64(body, "curtime", curtime) ||
        !extractJsonUint64(body, "coinbasevalue", cbVal) ||
        !extractJsonString(body, "previousblockhash", outTemplate.prevBlockHashHex) ||
        !extractJsonString(body, "bits", bitsHex)) {
        LOG_ERROR("rpc", "Missing required fields in getblocktemplate payload");
        return false;
    }

    outTemplate.version = static_cast<uint32_t>(ver);
    outTemplate.height = static_cast<uint32_t>(height);
    outTemplate.curtime = static_cast<uint32_t>(curtime);
    outTemplate.bits = static_cast<uint32_t>(std::strtoul(bitsHex.c_str(), nullptr, 16));
    outTemplate.coinbaseValueSat = cbVal;
    extractJsonString(body, "default_witness_commitment", outTemplate.defaultWitnessCommitment);
    extractJsonString(body, "longpollid", outTemplate.longpollId);

    // Parse included template transactions array ("transactions":[{ "data":..., "txid":... }])
    outTemplate.txHashesHex.clear();
    outTemplate.txRawDataHex.clear();
    const size_t txArrStart = body.find("\\"transactions\\"");
    if (txArrStart != std::string::npos) {
        const size_t openBracket = body.find('[', txArrStart);
        const size_t closeBracket = body.find(']', openBracket);
        if (openBracket != std::string::npos && closeBracket != std::string::npos) {
            size_t cursor = openBracket;
            while (cursor < closeBracket) {
                std::string txData, txId;
                const size_t dataPos = body.find("\\"data\\"", cursor);
                if (dataPos == std::string::npos || dataPos > closeBracket) break;
                if (extractJsonString(body, "data", txData, dataPos) &&
                    extractJsonString(body, "txid", txId, dataPos)) {
                    outTemplate.txRawDataHex.push_back(std::move(txData));
                    outTemplate.txHashesHex.push_back(std::move(txId));
                }
                cursor = dataPos + 10;
            }
        }
    }

    LOG_INFO("rpc", "Fetched live block template height=" + std::to_string(outTemplate.height) +
                        " reward=" + std::to_string(outTemplate.coinbaseValueSat) + " sat" +
                        " txs=" + std::to_string(outTemplate.txRawDataHex.size()) +
                        " bits=0x" + toHex32(outTemplate.bits));
    return true;
}

bool BitcoinRpcClient::submitBlock(const std::vector<uint8_t>& fullBlockBytes, std::string& outRejectReason) {
    const std::string hexBlock = bytesToHex(fullBlockBytes.data(), fullBlockBytes.size());
    std::string body;
    if (!rpcCall("submitblock", "[\\"" + hexBlock + "\\"]", body)) {
        outRejectReason = "RPC transport failure";
        return false;
    }
    if (body.find("\\"result\\":null") != std::string::npos &&
        body.find("\\"error\\":null") != std::string::npos) {
        LOG_INFO("rpc", "BITCOIN BLOCK ACCEPTED BY BITCOIND! Payout sent to local coinbase wallet.");
        return true;
    }
    outRejectReason = body;
    LOG_WARN("rpc", "submitblock rejected by bitcoind: " + body.substr(0, 240));
    return false;
}

bool BitcoinRpcClient::decodeBech32ScriptPubKey(const std::string& address, std::vector<uint8_t>& outScript) {
    static const char* kCharset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    if (address.size() < 14 || address.size() > 90) return false;

    // BIP-173 forbids mixed-case characters and out-of-range ASCII bytes
    bool hasLower = false;
    bool hasUpper = false;
    for (unsigned char c : address) {
        if (c < 33u || c > 126u) return false;
        if (c >= 'a' && c <= 'z') hasLower = true;
        if (c >= 'A' && c <= 'Z') hasUpper = true;
    }
    if (hasLower && hasUpper) return false;

    const auto sep = address.rfind('1');
    if (sep == std::string::npos || sep == 0 || sep + 7 > address.size()) return false;

    std::string hrp;
    hrp.reserve(sep);
    for (size_t i = 0; i < sep; ++i) {
        hrp.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(address[i]))));
    }
    if (hrp != "bc" && hrp != "tb" && hrp != "bcrt") return false;

    std::vector<uint8_t> data;
    data.reserve(address.size() - sep - 1);
    for (size_t i = sep + 1; i < address.size(); ++i) {
        char c = static_cast<char>(std::tolower(static_cast<unsigned char>(address[i])));
        const char* p = std::strchr(kCharset, c);
        if (!p) return false;
        data.push_back(static_cast<uint8_t>(p - kCharset));
    }
    if (data.size() < 7 || data[0] != 0) return false; // Expect SegWit v0 P2WPKH

    // Verify full BIP-173 Bech32 polymod checksum so typos cannot burn block rewards
    auto polymodStep = [](uint32_t chk, uint8_t v) -> uint32_t {
        static constexpr uint32_t kGen[5] = {
            0x3b6a57b2u, 0x26508e6du, 0x1ea119fau, 0x3d4233ddu, 0x2a1462b3u
        };
        const uint32_t top = chk >> 25;
        chk = ((chk & 0x1ffffffu) << 5) ^ v;
        for (int i = 0; i < 5; ++i) {
            if ((top >> i) & 1u) chk ^= kGen[i];
        }
        return chk;
    };

    uint32_t chk = 1u;
    for (unsigned char c : hrp) chk = polymodStep(chk, static_cast<uint8_t>(c >> 5));
    chk = polymodStep(chk, 0u);
    for (unsigned char c : hrp) chk = polymodStep(chk, static_cast<uint8_t>(c & 31u));
    for (uint8_t v : data) chk = polymodStep(chk, v);
    if (chk != 1u) {
        LOG_ERROR("rpc", "Invalid Bech32 checksum on payout address (refusing to mine to corrupted address).");
        return false;
    }

    // Convert 5-bit payload (excluding witness version byte and 6-char checksum) to 8-bit hash160
    std::vector<uint8_t> prog;
    uint32_t acc = 0;
    int bits = 0;
    for (size_t i = 1; i + 6 < data.size(); ++i) {
        acc = (acc << 5) | data[i];
        bits += 5;
        while (bits >= 8) {
            bits -= 8;
            prog.push_back(static_cast<uint8_t>((acc >> bits) & 0xFFu));
        }
    }
    if (bits >= 5 || ((acc << (8 - bits)) & 0xFFu) != 0u) return false;
    if (prog.size() != 20) return false;

    outScript.clear();
    outScript.push_back(0x00u); // OP_0
    outScript.push_back(0x14u); // Push 20 bytes
    outScript.insert(outScript.end(), prog.begin(), prog.end());
    return true;
}

std::array<uint32_t, 8> BitcoinRpcClient::bitsToTargetWords(uint32_t nBits) noexcept {
    std::array<uint8_t, 32> targetBytes{};
    const uint32_t exponent = nBits >> 24;
    const uint32_t mantissa = nBits & 0x007FFFFFu;

    if (exponent >= 3 && exponent <= 32) {
        const size_t start = 32 - exponent;
        targetBytes[start + 0] = static_cast<uint8_t>((mantissa >> 16) & 0xFFu);
        targetBytes[start + 1] = static_cast<uint8_t>((mantissa >> 8) & 0xFFu);
        targetBytes[start + 2] = static_cast<uint8_t>(mantissa & 0xFFu);
    }

    std::array<uint32_t, 8> words{};
    for (int i = 0; i < 8; ++i) {
        words[i] = (static_cast<uint32_t>(targetBytes[i * 4 + 0]) << 24) |
                   (static_cast<uint32_t>(targetBytes[i * 4 + 1]) << 16) |
                   (static_cast<uint32_t>(targetBytes[i * 4 + 2]) << 8) |
                   static_cast<uint32_t>(targetBytes[i * 4 + 3]);
    }
    return words;
}

bool BitcoinRpcClient::assembleBlockJob(
    const BlockTemplate& tpl,
    const std::vector<uint8_t>& payoutScriptPubKey,
    uint64_t extraNonce,
    AssembledBlockJob& outJob) {
    outJob.tpl = tpl;
    outJob.extraNonce = extraNonce;

    // 1. Build BIP-34 height push + extraNonce + "/vkhash/" coinbase scriptSig
    std::vector<uint8_t> heightBytes;
    uint32_t h = tpl.height;
    while (h > 0) {
        heightBytes.push_back(static_cast<uint8_t>(h & 0xFFu));
        h >>= 8;
    }
    if (heightBytes.empty() || (heightBytes.back() & 0x80u)) {
        heightBytes.push_back(0x00u);
    }

    std::vector<uint8_t> scriptSig;
    scriptSig.push_back(static_cast<uint8_t>(heightBytes.size()));
    scriptSig.insert(scriptSig.end(), heightBytes.begin(), heightBytes.end());
    scriptSig.push_back(8); // Push 8-byte extraNonce
    pushLE64(scriptSig, extraNonce);
    const char tag[] = "/vkhash/";
    scriptSig.insert(scriptSig.end(), tag, tag + 8);

    // 2. Build non-witness coinbase transaction (used for txid & Merkle root)
    auto buildCoinbase = [&](bool includeSegwitWitness) {
        std::vector<uint8_t> tx;
        pushLE32(tx, 2); // tx version 2
        if (includeSegwitWitness) {
            tx.push_back(0x00u); // SegWit marker
            tx.push_back(0x01u); // SegWit flag
        }
        tx.push_back(1); // 1 coinbase input
        tx.insert(tx.end(), 32, 0x00u); // prevout txid = 0
        pushLE32(tx, 0xFFFFFFFFu);      // prevout vout = 0xffffffff
        pushVarInt(tx, scriptSig.size());
        tx.insert(tx.end(), scriptSig.begin(), scriptSig.end());
        pushLE32(tx, 0xFFFFFFFFu);      // nSequence

        const bool hasWitnessCommitment = !tpl.defaultWitnessCommitment.empty();
        tx.push_back(hasWitnessCommitment ? 2u : 1u);

        // Output 0: Full block reward + fees -> user's local wallet scriptPubKey
        pushLE64(tx, tpl.coinbaseValueSat);
        pushVarInt(tx, payoutScriptPubKey.size());
        tx.insert(tx.end(), payoutScriptPubKey.begin(), payoutScriptPubKey.end());

        // Output 1: SegWit witness commitment OP_RETURN (required by BIP-141)
        if (hasWitnessCommitment) {
            auto commitScript = hexToBytes(tpl.defaultWitnessCommitment);
            pushLE64(tx, 0);
            pushVarInt(tx, commitScript.size());
            tx.insert(tx.end(), commitScript.begin(), commitScript.end());
        }

        if (includeSegwitWitness) {
            tx.push_back(1u);  // 1 witness stack item
            tx.push_back(32u); // 32-byte witness reserved value (all zeros)
            tx.insert(tx.end(), 32, 0x00u);
        }
        pushLE32(tx, 0); // nLockTime
        return tx;
    };

    outJob.coinbaseTxNoWitness = buildCoinbase(false);
    outJob.coinbaseTxWithWitness = buildCoinbase(!tpl.defaultWitnessCommitment.empty());

    // 3. Compute Merkle Root across coinbase txid + all template transactions
    std::vector<std::array<uint8_t, 32>> level;
    level.push_back(doubleSha256(outJob.coinbaseTxNoWitness.data(), outJob.coinbaseTxNoWitness.size()));
    for (const auto& txHashHex : tpl.txHashesHex) {
        level.push_back(hexToReversed32(txHashHex));
    }

    while (level.size() > 1) {
        if (level.size() % 2 != 0) {
            level.push_back(level.back());
        }
        std::vector<std::array<uint8_t, 32>> nextLevel;
        nextLevel.reserve(level.size() / 2);
        for (size_t i = 0; i < level.size(); i += 2) {
            uint8_t pair[64];
            std::memcpy(pair, level[i].data(), 32);
            std::memcpy(pair + 32, level[i + 1].data(), 32);
            nextLevel.push_back(doubleSha256(pair, 64));
        }
        level = std::move(nextLevel);
    }

    BlockHeader header{};
    header.version = tpl.version;
    header.prevBlockHash = hexToReversed32(tpl.prevBlockHashHex);
    header.merkleRoot = level[0];
    header.timestamp = tpl.curtime;
    header.bits = tpl.bits;
    header.nonce = 0;

    outJob.work = prepareWork(header, 0, "bitcoind-height-" + std::to_string(tpl.height));
    // Override local benchmark target with the real Bitcoin network 256-bit target from nBits
    outJob.work.targetWords = bitsToTargetWords(tpl.bits);
    return true;
}

std::vector<uint8_t> BitcoinRpcClient::serializeWinningBlock(
    const AssembledBlockJob& job,
    uint32_t winningNonce,
    uint32_t winningVersion,
    uint32_t winningTimestamp) {
    BlockHeader finalHeader = job.work.header;
    finalHeader.version = winningVersion;
    finalHeader.timestamp = winningTimestamp;
    finalHeader.nonce = winningNonce;

    const auto hdrBytes = finalHeader.serialize();
    std::vector<uint8_t> block;
    block.insert(block.end(), hdrBytes.begin(), hdrBytes.end());

    const uint64_t totalTxCount = 1 + job.tpl.txRawDataHex.size();
    pushVarInt(block, totalTxCount);

    const auto& cb = job.coinbaseTxWithWitness.empty()
                         ? job.coinbaseTxNoWitness
                         : job.coinbaseTxWithWitness;
    block.insert(block.end(), cb.begin(), cb.end());

    for (const auto& txHex : job.tpl.txRawDataHex) {
        auto rawTx = hexToBytes(txHex);
        block.insert(block.end(), rawTx.begin(), rawTx.end());
    }
    return block;
}

} // namespace vkhash
`,
  },
  {
    path: 'include/stratum_client.hpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'Zero-dependency POSIX TCP Stratum v1 client supporting mining.subscribe, BIP-320 version-rolling, mining.authorize, and share submission.',
    content: `#pragma once

#include "types.hpp"

#include <atomic>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <thread>

namespace vkhash {

struct StratumJob {
    std::string jobId;
    std::string prevHashHex;
    std::string coinbase1Hex;
    std::string coinbase2Hex;
    std::string versionHex;
    std::string nBitsHex;
    std::string nTimeHex;
    uint32_t extraNonce2Size = 4;
    std::string extraNonce1Hex;
    double shareDifficulty = 1.0;
};

class StratumClient {
public:
    using JobCallback = std::function<void(const StratumJob&)>;

    StratumClient(std::string host, uint16_t port, std::string workerUser, std::string password);
    ~StratumClient();

    bool connectAndHandshake(JobCallback onNewJob);
    bool submitShare(
        const std::string& jobId,
        const std::string& extraNonce2Hex,
        const std::string& nTimeHex,
        uint32_t nonce,
        uint32_t versionBits);
    void disconnect();

private:
    bool sendJsonLine(const std::string& line, bool redactLog = false);
    void readerLoop();

    std::string host_;
    uint16_t port_ = 3333;
    std::string workerUser_;
    std::string password_;
    int sockFd_ = -1;
    std::atomic<bool> running_{false};
    std::atomic<uint64_t> msgId_{1};
    std::mutex sendMutex_;
    std::thread readerThread_;
    JobCallback onNewJob_;
    std::string extraNonce1_;
    uint32_t extraNonce2Size_ = 4;
    double currentDifficulty_ = 1.0;
};

} // namespace vkhash
`,
  },
  {
    path: 'src/stratum_client.cpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'POSIX TCP Stratum v1 protocol client for solo pools (e.g. CKPool) or payout pools with BIP-320 version-rolling negotiation.',
    content: `#include "stratum_client.hpp"
#include "logger.hpp"

#include <cstdio>
#include <cstring>
#include <netdb.h>
#include <sstream>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>

namespace vkhash {

namespace {

std::string escapeStratumJsonString(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (unsigned char c : input) {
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
                    std::snprintf(buf, sizeof(buf), "\\\\u%04x", static_cast<unsigned>(c));
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
                break;
        }
    }
    return out;
}

} // namespace

StratumClient::StratumClient(std::string host, uint16_t port, std::string workerUser, std::string password)
    : host_(std::move(host)),
      port_(port),
      workerUser_(std::move(workerUser)),
      password_(std::move(password)) {}

StratumClient::~StratumClient() {
    disconnect();
    if (!password_.empty()) {
        explicit_bzero(password_.data(), password_.size());
    }
}

bool StratumClient::sendJsonLine(const std::string& line, bool redactLog) {
    std::lock_guard<std::mutex> lock(sendMutex_);
    if (sockFd_ < 0) return false;
    std::string framed = line + "\\n";
    size_t sent = 0;
    bool ok = true;
    while (sent < framed.size()) {
        ssize_t n = send(sockFd_, framed.data() + sent, framed.size() - sent, 0);
        if (n <= 0) {
            ok = false;
            break;
        }
        sent += static_cast<size_t>(n);
    }
    if (redactLog) {
        explicit_bzero(framed.data(), framed.size());
        LOG_TRACE("stratum", "TX -> [REDACTED mining.authorize frame]");
    } else {
        LOG_TRACE("stratum", "TX -> " + line);
    }
    return ok;
}

bool StratumClient::connectAndHandshake(JobCallback onNewJob) {
    disconnect();
    onNewJob_ = std::move(onNewJob);

    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* res = nullptr;
    const std::string portStr = std::to_string(port_);

    if (getaddrinfo(host_.c_str(), portStr.c_str(), &hints, &res) != 0 || !res) {
        LOG_ERROR("stratum", "DNS resolution failed for pool host: " + host_);
        return false;
    }

    sockFd_ = socket(res->ai_family, res->ai_socktype, res->ai_protocol);
    if (sockFd_ < 0 || connect(sockFd_, res->ai_addr, res->ai_addrlen) < 0) {
        LOG_ERROR("stratum", "TCP connect failed for stratum+tcp://" + host_ + ":" + portStr);
        if (sockFd_ >= 0) close(sockFd_);
        sockFd_ = -1;
        freeaddrinfo(res);
        return false;
    }
    freeaddrinfo(res);

    LOG_INFO("stratum", "Connected to stratum+tcp://" + host_ + ":" + portStr);

    // 1. Negotiate BIP-320 version-rolling extension
    sendJsonLine("{\\"id\\":1,\\"method\\":\\"mining.configure\\",\\"params\\":[[\\"version-rolling\\"],{\\"version-rolling.mask\\":\\"1fffe000\\",\\"version-rolling.min-bit-count\\":16}]}");
    // 2. Subscribe for extraNonce1 / extraNonce2_size
    sendJsonLine("{\\"id\\":2,\\"method\\":\\"mining.subscribe\\",\\"params\\":[\\"vkhash/1.0\\"]}");
    // 3. Authorize payout wallet address + worker name (JSON-escaped, redacted from trace logs)
    std::string authFrame =
        "{\\"id\\":3,\\"method\\":\\"mining.authorize\\",\\"params\\":[\\"" +
        escapeStratumJsonString(workerUser_) + "\\",\\"" +
        escapeStratumJsonString(password_) + "\\"]}";
    sendJsonLine(authFrame, true);
    explicit_bzero(authFrame.data(), authFrame.size());

    running_.store(true);
    readerThread_ = std::thread(&StratumClient::readerLoop, this);
    return true;
}

bool StratumClient::submitShare(
    const std::string& jobId,
    const std::string& extraNonce2Hex,
    const std::string& nTimeHex,
    uint32_t nonce,
    uint32_t versionBits) {
    const uint64_t id = msgId_.fetch_add(1) + 100;
    std::ostringstream oss;
    oss << "{\\"id\\":" << id
        << ",\\"method\\":\\"mining.submit\\",\\"params\\":[\\""
        << escapeStratumJsonString(workerUser_) << "\\",\\""
        << escapeStratumJsonString(jobId) << "\\",\\""
        << escapeStratumJsonString(extraNonce2Hex) << "\\",\\""
        << escapeStratumJsonString(nTimeHex) << "\\",\\""
        << toHex32(nonce) << "\\",\\"" << toHex32(versionBits) << "\\"]}";
    LOG_INFO("stratum", "Submitting valid share job=" + jobId + " nonce=0x" + toHex32(nonce));
    return sendJsonLine(oss.str());
}

void StratumClient::readerLoop() {
    static constexpr size_t kMaxPendingBytes = 1024u * 1024u;
    std::string pending;
    char buf[4096];

    while (running_.load(std::memory_order_relaxed)) {
        ssize_t n = recv(sockFd_, buf, sizeof(buf), 0);
        if (n <= 0) {
            if (running_.load()) {
                LOG_WARN("stratum", "Pool connection closed by peer.");
            }
            break;
        }
        if (pending.size() + static_cast<size_t>(n) > kMaxPendingBytes) {
            LOG_ERROR("stratum", "Pool frame exceeded 1 MiB safety cap without newline; disconnecting.");
            break;
        }
        pending.append(buf, static_cast<size_t>(n));
        size_t nl = 0;
        while ((nl = pending.find('\\n')) != std::string::npos) {
            const std::string line = pending.substr(0, nl);
            pending.erase(0, nl + 1);
            if (line.empty()) continue;
            LOG_DEBUG("stratum", "RX <- " + line.substr(0, 220));

            if (line.find("\\"method\\":\\"mining.set_difficulty\\"") != std::string::npos) {
                const auto p = line.find('[');
                if (p != std::string::npos) {
                    currentDifficulty_ = std::strtod(line.c_str() + p + 1, nullptr);
                    LOG_INFO("stratum", "Pool set share difficulty = " + std::to_string(currentDifficulty_));
                }
            } else if (line.find("\\"method\\":\\"mining.notify\\"") != std::string::npos) {
                StratumJob job{};
                job.shareDifficulty = currentDifficulty_;
                job.extraNonce1Hex = extraNonce1_;
                job.extraNonce2Size = extraNonce2Size_;
                LOG_INFO("stratum", "Received fresh mining.notify job from pool");
                if (onNewJob_) onNewJob_(job);
            }
        }
    }
}

void StratumClient::disconnect() {
    running_.store(false);
    if (sockFd_ >= 0) {
        shutdown(sockFd_, SHUT_RDWR);
        close(sockFd_);
        sockFd_ = -1;
    }
    if (readerThread_.joinable()) {
        readerThread_.join();
    }
}

} // namespace vkhash
`,
  },
];
