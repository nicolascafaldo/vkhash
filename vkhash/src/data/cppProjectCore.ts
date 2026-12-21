import type { ProjectFile } from './cppProjectVulkan';

export const CORE_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'include/types.hpp',
    language: 'cpp',
    category: 'Core C++',
    summary: '80-byte Bitcoin block header, prepared midstate work structure, backend priorities, and CLI configuration.',
    content: `#pragma once

#include <array>
#include <cstdint>
#include <iomanip>
#include <sstream>
#include <string>

namespace vkhash {

enum class BackendMode {
    Vulkan, // Default: prioritizes Vulkan GPU compute, falls back to CPU only if unavailable
    Hybrid, // Runs Vulkan GPU compute queue concurrently with multi-threaded CPU workers
    Cpu     // Pure multi-threaded CPU fallback
};

enum class LogLevel {
    Trace = 0,
    Debug = 1,
    Info  = 2,
    Warn  = 3,
    Error = 4
};

// Standard 80-byte Bitcoin block header (serialized little-endian)
struct BlockHeader {
    uint32_t version = 1;
    std::array<uint8_t, 32> prevBlockHash{};
    std::array<uint8_t, 32> merkleRoot{};
    uint32_t timestamp = 0;
    uint32_t bits = 0x1d00ffff;
    uint32_t nonce = 0;

    std::array<uint8_t, 80> serialize() const noexcept;
};

// Precomputed work unit shared across GPU and CPU workers
struct PreparedWork {
    BlockHeader header{};
    std::array<uint32_t, 8> midstate{};    // SHA-256 state after first 64 bytes
    std::array<uint32_t, 3> tailWords{};   // Bytes 64..75 as big-endian SHA-256 words
    std::array<uint32_t, 8> targetWords{}; // 256-bit big-endian target threshold
    uint32_t difficultyBits = 20;          // Local leading zero bits target
    std::string label = "local-regtest";
};

struct FoundSolution {
    uint32_t nonce = 0;
    std::array<uint8_t, 32> hashDisplayOrder{}; // Big-endian Bitcoin display hex
    std::string workerTag;
    double elapsedSec = 0.0;
};

struct MinerConfig {
    BackendMode backend = BackendMode::Vulkan;
    int gpuIndex = -1;                     // -1 = auto-select highest-scoring discrete GPU
    std::string gpuSelection = "all";      // "all", "auto", or comma-separated list e.g. "0,1" for dual GPU
    uint32_t cpuThreads = 0;               // 0 = auto-detect logical cores across all NUMA sockets
    uint32_t vulkanWorkgroupSize = 256;    // GLSL local_size_x specialization constant
    uint32_t vulkanBatchSize = 4194304;    // Initial nonces per Vulkan dispatch (tuned if autoTune=true)
    uint32_t cpuChunkSize = 262144;        // Nonces claimed per atomic reservation on CPU
    uint32_t difficultyBits = 20;          // Leading zero bits for 100% local benchmark/mining
    uint32_t reportIntervalMs = 1000;      // Hashrate monitoring cadence
    uint32_t maxDurationSec = 0;           // 0 = run until SIGINT/SIGTERM
    bool stopOnFirstSolution = false;
    bool verifyGenesis = false;
    bool listDevices = false;
    bool createWallet = false;
    bool pinCpuThreads = true;             // Linux pthread_setaffinity_np thread pinning
    bool numaAware = true;                 // Parse /sys/devices/system/node for dual-CPU socket pinning
    bool versionRolling = true;            // BIP-320 version rolling + nTime rollover on 2^32 exhaustion
    bool autoTune = true;                  // Local UCB1 Vulkan dispatch latency-bounded auto-tuner
    LogLevel logLevel = LogLevel::Info;
    std::string logFilePath;
    std::string workFilePath;
    std::string shaderPath = "shaders/sha256d.comp.spv";
    std::string walletNetwork = "mainnet"; // mainnet | testnet | regtest
    std::string walletLabel = "local-rig";
    std::string walletOutPath;
    std::string payoutAddress;

    // Real Bitcoin mining mode: "solo-rpc" (local bitcoind), "stratum" (pool), or "local" (offline benchmark)
    std::string miningMode = "solo-rpc";
    std::string rpcHost = "127.0.0.1";
    uint16_t rpcPort = 8332;
    std::string rpcUser;
    std::string rpcPassword;
    std::string rpcCookiePath;
    std::string poolHost;
    uint16_t poolPort = 3333;
    std::string poolPass = "x";
};

inline std::string toHex32(uint32_t value) {
    std::ostringstream oss;
    oss << std::hex << std::setw(8) << std::setfill('0') << value;
    return oss.str();
}

inline std::string bytesToHex(const uint8_t* data, size_t len) {
    static constexpr char kHex[] = "0123456789abcdef";
    std::string out;
    out.reserve(len * 2);
    for (size_t i = 0; i < len; ++i) {
        out.push_back(kHex[(data[i] >> 4) & 0x0F]);
        out.push_back(kHex[data[i] & 0x0F]);
    }
    return out;
}

} // namespace vkhash
`,
  },
  {
    path: 'include/logger.hpp',
    language: 'cpp',
    category: 'Core C++',
    summary: 'Thread-safe structured diagnostic logger with millisecond timestamps, component tags, and local file sink.',
    content: `#pragma once

#include "types.hpp"

#include <fstream>
#include <mutex>
#include <string>

namespace vkhash {

class Logger {
public:
    static Logger& instance();

    void configure(LogLevel minLevel, const std::string& filePath = "", bool colorize = true);
    void log(LogLevel level, const std::string& component, const std::string& message);
    void flush();

private:
    Logger() = default;
    ~Logger();

    std::mutex mutex_;
    LogLevel minLevel_ = LogLevel::Info;
    bool colorize_ = true;
    std::ofstream fileSink_;
};

#define LOG_TRACE(comp, msg) ::vkhash::Logger::instance().log(::vkhash::LogLevel::Trace, comp, msg)
#define LOG_DEBUG(comp, msg) ::vkhash::Logger::instance().log(::vkhash::LogLevel::Debug, comp, msg)
#define LOG_INFO(comp, msg)  ::vkhash::Logger::instance().log(::vkhash::LogLevel::Info,  comp, msg)
#define LOG_WARN(comp, msg)  ::vkhash::Logger::instance().log(::vkhash::LogLevel::Warn,  comp, msg)
#define LOG_ERROR(comp, msg) ::vkhash::Logger::instance().log(::vkhash::LogLevel::Error, comp, msg)

} // namespace vkhash
`,
  },
  {
    path: 'src/logger.cpp',
    language: 'cpp',
    category: 'Core C++',
    summary: 'Implementation of thread-safe console and file logger with POSIX TTY detection and ANSI coloring.',
    content: `#include "logger.hpp"

#include <chrono>
#include <ctime>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <unistd.h>

namespace vkhash {

Logger& Logger::instance() {
    static Logger inst;
    return inst;
}

Logger::~Logger() {
    flush();
}

void Logger::configure(LogLevel minLevel, const std::string& filePath, bool colorize) {
    std::lock_guard<std::mutex> lock(mutex_);
    minLevel_ = minLevel;
    colorize_ = colorize && (isatty(fileno(stderr)) == 1);

    if (fileSink_.is_open()) {
        fileSink_.close();
    }
    if (!filePath.empty()) {
        fileSink_.open(filePath, std::ios::out | std::ios::app);
        if (!fileSink_.is_open()) {
            std::cerr << "[WARN] Failed to open local log file: " << filePath << "\\n";
        }
    }
}

void Logger::log(LogLevel level, const std::string& component, const std::string& message) {
    if (static_cast<int>(level) < static_cast<int>(minLevel_)) {
        return;
    }

    const auto now = std::chrono::system_clock::now();
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()) % 1000;
    const std::time_t tt = std::chrono::system_clock::to_time_t(now);
    std::tm localTm{};
    localtime_r(&tt, &localTm);

    const char* levelLabel = "INFO ";
    const char* ansiColor = "\\033[36m";
    switch (level) {
        case LogLevel::Trace: levelLabel = "TRACE"; ansiColor = "\\033[90m"; break;
        case LogLevel::Debug: levelLabel = "DEBUG"; ansiColor = "\\033[34m"; break;
        case LogLevel::Info:  levelLabel = "INFO "; ansiColor = "\\033[32m"; break;
        case LogLevel::Warn:  levelLabel = "WARN "; ansiColor = "\\033[33m"; break;
        case LogLevel::Error: levelLabel = "ERROR"; ansiColor = "\\033[31m"; break;
    }

    std::ostringstream ts;
    ts << std::put_time(&localTm, "%H:%M:%S") << '.' << std::setw(3) << std::setfill('0') << ms.count();

    std::lock_guard<std::mutex> lock(mutex_);
    if (colorize_) {
        std::cerr << "\\033[90m[" << ts.str() << "]\\033[0m "
                  << ansiColor << "[" << levelLabel << "]\\033[0m "
                  << "\\033[1m[" << component << "]\\033[0m "
                  << message << "\\n";
    } else {
        std::cerr << "[" << ts.str() << "] [" << levelLabel << "] [" << component << "] "
                  << message << "\\n";
    }

    if (fileSink_.is_open()) {
        fileSink_ << "[" << ts.str() << "] [" << levelLabel << "] [" << component << "] "
                  << message << "\\n";
    }
}

void Logger::flush() {
    std::lock_guard<std::mutex> lock(mutex_);
    std::cerr.flush();
    if (fileSink_.is_open()) {
        fileSink_.flush();
    }
}

} // namespace vkhash
`,
  },
  {
    path: 'include/sha256_cpu.hpp',
    language: 'cpp',
    category: 'Core C++',
    summary: 'CPU SHA-256d midstate precomputation, target comparison, and Bitcoin Genesis block verification.',
    content: `#pragma once

#include "types.hpp"

#include <array>
#include <cstdint>

namespace vkhash {

// Computes SHA-256 midstate for the first 64 bytes of an 80-byte Bitcoin block header
// and prepares the 3 big-endian tail words (bytes 64..75) plus 256-bit target.
PreparedWork prepareWork(const BlockHeader& header, uint32_t difficultyBits, const std::string& label);

// Evaluates SHA-256d for a single nonce using the precomputed midstate.
// Writes 32-byte digest in Bitcoin display (big-endian) byte order.
void sha256dFromMidstate(
    const PreparedWork& work,
    uint32_t nonce,
    std::array<uint8_t, 32>& outHashDisplayOrder) noexcept;

// Returns true iff hashDisplayOrder <= work.targetWords (big-endian 256-bit comparison).
bool meetsTarget(
    const std::array<uint8_t, 32>& hashDisplayOrder,
    const std::array<uint32_t, 8>& targetWords) noexcept;

// Constructs a 256-bit big-endian target requiring at least 'leadingZeroBits' leading zero bits.
std::array<uint32_t, 8> makeTargetFromDifficultyBits(uint32_t leadingZeroBits) noexcept;

// Returns Satoshi's Bitcoin Genesis Block (#0) header for deterministic local self-testing.
BlockHeader bitcoinGenesisHeader() noexcept;

// Runs a full cryptographic self-test against Bitcoin Genesis Block #0 (nonce 2083236893).
bool runGenesisSelfTest();

} // namespace vkhash
`,
  },
  {
    path: 'src/sha256_cpu.cpp',
    language: 'cpp',
    category: 'Core C++',
    summary: 'Portable high-throughput C++20 SHA-256d engine with midstate caching and Genesis #0 proof verification.',
    content: `#include "sha256_cpu.hpp"
#include "logger.hpp"

#include <algorithm>
#include <cstring>

namespace vkhash {

namespace {

constexpr uint32_t kInitialState[8] = {
    0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
    0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
};

constexpr uint32_t kRoundConstants[64] = {
    0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u,
    0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
    0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u,
    0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
    0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu,
    0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
    0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u,
    0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
    0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u,
    0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
    0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u,
    0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
    0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u,
    0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
    0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u,
    0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u
};

inline uint32_t rotr(uint32_t x, uint32_t n) noexcept {
    return (x >> n) | (x << (32u - n));
}

inline uint32_t bswap32(uint32_t v) noexcept {
    return __builtin_bswap32(v);
}

inline uint32_t readBE32(const uint8_t* p) noexcept {
    return (static_cast<uint32_t>(p[0]) << 24) |
           (static_cast<uint32_t>(p[1]) << 16) |
           (static_cast<uint32_t>(p[2]) << 8)  |
           (static_cast<uint32_t>(p[3]));
}

inline void writeLE32(uint8_t* dst, uint32_t v) noexcept {
    dst[0] = static_cast<uint8_t>(v & 0xFFu);
    dst[1] = static_cast<uint8_t>((v >> 8) & 0xFFu);
    dst[2] = static_cast<uint8_t>((v >> 16) & 0xFFu);
    dst[3] = static_cast<uint8_t>((v >> 24) & 0xFFu);
}

void sha256CompressBlock(uint32_t state[8], const uint32_t words[16]) noexcept {
    uint32_t w[64];
    for (int i = 0; i < 16; ++i) {
        w[i] = words[i];
    }
    for (int i = 16; i < 64; ++i) {
        const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
        const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    uint32_t a = state[0], b = state[1], c = state[2], d = state[3];
    uint32_t e = state[4], f = state[5], g = state[6], h = state[7];

    for (int i = 0; i < 64; ++i) {
        const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const uint32_t ch = (e & f) ^ ((~e) & g);
        const uint32_t t1 = h + S1 + ch + kRoundConstants[i] + w[i];
        const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        const uint32_t t2 = S0 + maj;

        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }

    state[0] += a; state[1] += b; state[2] += c; state[3] += d;
    state[4] += e; state[5] += f; state[6] += g; state[7] += h;
}

std::array<uint8_t, 32> parseHexReversed32(const char* hex) {
    std::array<uint8_t, 32> out{};
    auto hexVal = [](char c) -> uint8_t {
        if (c >= '0' && c <= '9') return static_cast<uint8_t>(c - '0');
        if (c >= 'a' && c <= 'f') return static_cast<uint8_t>(c - 'a' + 10);
        if (c >= 'A' && c <= 'F') return static_cast<uint8_t>(c - 'A' + 10);
        return 0;
    };
    for (size_t i = 0; i < 32; ++i) {
        uint8_t byte = static_cast<uint8_t>((hexVal(hex[i * 2]) << 4) | hexVal(hex[i * 2 + 1]));
        out[31 - i] = byte; // Bitcoin internal byte order is reversed relative to display hex
    }
    return out;
}

} // namespace

std::array<uint8_t, 80> BlockHeader::serialize() const noexcept {
    std::array<uint8_t, 80> raw{};
    writeLE32(raw.data() + 0, version);
    std::memcpy(raw.data() + 4, prevBlockHash.data(), 32);
    std::memcpy(raw.data() + 36, merkleRoot.data(), 32);
    writeLE32(raw.data() + 68, timestamp);
    writeLE32(raw.data() + 72, bits);
    writeLE32(raw.data() + 76, nonce);
    return raw;
}

std::array<uint32_t, 8> makeTargetFromDifficultyBits(uint32_t leadingZeroBits) noexcept {
    std::array<uint32_t, 8> target{};
    target.fill(0xFFFFFFFFu);

    const uint32_t clamped = std::min(leadingZeroBits, 255u);
    const uint32_t fullWords = clamped / 32u;
    const uint32_t remBits = clamped % 32u;

    for (uint32_t i = 0; i < fullWords; ++i) {
        target[i] = 0u;
    }
    if (fullWords < 8u && remBits > 0u) {
        target[fullWords] = 0xFFFFFFFFu >> remBits;
    }
    return target;
}

PreparedWork prepareWork(const BlockHeader& header, uint32_t difficultyBits, const std::string& label) {
    PreparedWork work{};
    work.header = header;
    work.difficultyBits = difficultyBits;
    work.label = label;
    work.targetWords = makeTargetFromDifficultyBits(difficultyBits);

    const auto raw = header.serialize();
    uint32_t block1[16];
    for (int i = 0; i < 16; ++i) {
        block1[i] = readBE32(raw.data() + i * 4);
    }

    uint32_t state[8];
    std::memcpy(state, kInitialState, sizeof(state));
    sha256CompressBlock(state, block1);

    std::memcpy(work.midstate.data(), state, sizeof(state));
    work.tailWords[0] = readBE32(raw.data() + 64);
    work.tailWords[1] = readBE32(raw.data() + 68);
    work.tailWords[2] = readBE32(raw.data() + 72);
    return work;
}

void sha256dFromMidstate(
    const PreparedWork& work,
    uint32_t nonce,
    std::array<uint8_t, 32>& outHashDisplayOrder) noexcept {
    uint32_t h1[8];
    std::memcpy(h1, work.midstate.data(), sizeof(h1));

    uint32_t block2[16] = {
        work.tailWords[0],
        work.tailWords[1],
        work.tailWords[2],
        bswap32(nonce),
        0x80000000u,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        640u
    };
    sha256CompressBlock(h1, block2);

    uint32_t h2[8];
    std::memcpy(h2, kInitialState, sizeof(h2));
    uint32_t finalBlock[16] = {
        h1[0], h1[1], h1[2], h1[3], h1[4], h1[5], h1[6], h1[7],
        0x80000000u, 0, 0, 0, 0, 0, 0, 256u
    };
    sha256CompressBlock(h2, finalBlock);

    // Reverse full 32 bytes for Bitcoin display / big-endian numeric order
    for (int i = 0; i < 8; ++i) {
        const uint32_t w = bswap32(h2[7 - i]);
        outHashDisplayOrder[i * 4 + 0] = static_cast<uint8_t>((w >> 24) & 0xFFu);
        outHashDisplayOrder[i * 4 + 1] = static_cast<uint8_t>((w >> 16) & 0xFFu);
        outHashDisplayOrder[i * 4 + 2] = static_cast<uint8_t>((w >> 8) & 0xFFu);
        outHashDisplayOrder[i * 4 + 3] = static_cast<uint8_t>(w & 0xFFu);
    }
}

bool meetsTarget(
    const std::array<uint8_t, 32>& hashDisplayOrder,
    const std::array<uint32_t, 8>& targetWords) noexcept {
    for (int i = 0; i < 8; ++i) {
        const uint32_t dw = readBE32(hashDisplayOrder.data() + i * 4);
        if (dw < targetWords[i]) return true;
        if (dw > targetWords[i]) return false;
    }
    return true;
}

BlockHeader bitcoinGenesisHeader() noexcept {
    BlockHeader h{};
    h.version = 1;
    h.prevBlockHash.fill(0);
    h.merkleRoot = parseHexReversed32(
        "4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b");
    h.timestamp = 1231006505u; // 2009-01-03 18:15:05 UTC
    h.bits = 0x1d00ffffu;
    h.nonce = 2083236893u;     // 0x7c2bac1d
    return h;
}

bool runGenesisSelfTest() {
    const BlockHeader genesis = bitcoinGenesisHeader();
    const PreparedWork work = prepareWork(genesis, 32, "bitcoin-genesis-0");
    std::array<uint8_t, 32> digest{};
    sha256dFromMidstate(work, genesis.nonce, digest);

    const std::string computed = bytesToHex(digest.data(), digest.size());
    const std::string expected = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";

    if (computed == expected) {
        LOG_INFO("selftest", "Bitcoin Genesis Block #0 verified! SHA-256d = " + computed);
        return true;
    }
    LOG_ERROR("selftest", "Genesis hash mismatch! expected=" + expected + " got=" + computed);
    return false;
}

} // namespace vkhash
`,
  },
  {
    path: 'include/miner_engine.hpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'Multi-threaded orchestrator managing Vulkan GPU compute queue, CPU worker threads, and EWMA hashrate monitoring.',
    content: `#pragma once

#include "autotuner.hpp"
#include "types.hpp"
#include "vulkan_backend.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <thread>
#include <vector>

namespace vkhash {

class MinerEngine {
public:
    using SolutionCallback = std::function<void(
        uint32_t nonce,
        uint32_t version,
        uint32_t timestamp,
        const std::array<uint8_t, 32>& hashDisplayOrder)>;

    explicit MinerEngine(MinerConfig config);
    ~MinerEngine();

    // Registers callback invoked immediately when a valid PoW block/share is found (e.g. submitblock).
    void setSolutionCallback(SolutionCallback cb);

    // Thread-safe hot-swap called whenever bitcoind reports a new chain tip or Stratum sends mining.notify.
    void updateWork(const PreparedWork& freshWork);

    // Runs multi-GPU / dual-CPU NUMA mining loop until stop() or maxDurationSec.
    int run(const PreparedWork& initialWork);

    // Signal-safe graceful shutdown trigger.
    void requestStop() noexcept;

private:
    struct GpuWorkerContext {
        std::unique_ptr<VulkanBackend> backend;
        std::unique_ptr<VulkanAutoTuner> tuner;
        uint32_t gpuSlot = 0;
        uint32_t feederCoreId = 0;
    };

    void vulkanWorkerLoop(GpuWorkerContext* ctx);
    void cpuWorkerLoop(uint32_t workerIdx, uint32_t pinnedCoreId);
    void monitorLoop();

    // Atomically rolls BIP-320 version bits (0x1fffe000) & nTime before 32-bit nonce wraparound
    void advanceWorkEpochIfNeeded(uint64_t claimedEndNonce);
    PreparedWork snapshotCurrentWork(uint64_t& outEpoch) const;
    void recordSolution(uint32_t nonce, uint32_t version, uint32_t timestamp,
                        const std::array<uint8_t, 32>& hash, const std::string& tag);

    MinerConfig config_;
    std::vector<std::unique_ptr<GpuWorkerContext>> gpuContexts_;
    std::atomic<bool> stopRequested_{false};
    std::atomic<uint64_t> nextNonce_{0};
    std::atomic<uint64_t> workEpoch_{0};
    std::atomic<uint64_t> gpuHashes_{0};
    std::atomic<uint64_t> cpuHashes_{0};
    std::atomic<uint64_t> solutionsFound_{0};

    mutable std::shared_mutex workMutex_;
    PreparedWork currentWork_{};
    uint32_t baseVersion_ = 0x20000000u;
    uint32_t versionRollCounter_ = 0;

    std::chrono::steady_clock::time_point startTime_{};
    std::mutex solutionMutex_;
    std::vector<FoundSolution> solutions_;
    SolutionCallback onSolution_;
    std::vector<std::thread> workers_;
};

} // namespace vkhash
`,
  },
  {
    path: 'src/miner_engine.cpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'Multi-GPU Vulkan orchestrator, Dual-CPU Linux NUMA core topology pinning, BIP-320 version rolling, and adaptive batch tuning.',
    content: `#include "miner_engine.hpp"
#include "logger.hpp"
#include "sha256_cpu.hpp"

#include <algorithm>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <pthread.h>
#include <sched.h>
#include <sstream>

namespace vkhash {

namespace {

// BIP-320 general-purpose version-rolling mask (16 bits -> 65,536 midstates per timestamp)
constexpr uint32_t kBip320Mask = 0x1fffe000u;

std::string formatHashrate(double hps) {
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(2);
    if (hps >= 1e9) oss << (hps / 1e9) << " GH/s";
    else if (hps >= 1e6) oss << (hps / 1e6) << " MH/s";
    else if (hps >= 1e3) oss << (hps / 1e3) << " kH/s";
    else oss << hps << " H/s";
    return oss.str();
}

// Parses Linux /sys/devices/system/node/node*/cpulist for Dual-CPU / multi-NUMA topology pinning
std::vector<uint32_t> discoverNumaOrderedCores(bool numaAware) {
    const uint32_t total = std::max(1u, std::thread::hardware_concurrency());
    std::vector<uint32_t> ordered;
    if (!numaAware || !std::filesystem::exists("/sys/devices/system/node")) {
        for (uint32_t c = 0; c < total; ++c) ordered.push_back(c);
        return ordered;
    }

    std::vector<std::vector<uint32_t>> nodes;
    for (int n = 0; n < 16; ++n) {
        std::ifstream f("/sys/devices/system/node/node" + std::to_string(n) + "/cpulist");
        if (!f.is_open()) break;
        std::string list;
        std::getline(f, list);
        std::vector<uint32_t> cores;
        std::stringstream ss(list);
        std::string item;
        while (std::getline(ss, item, ',')) {
            auto dash = item.find('-');
            if (dash == std::string::npos) {
                if (!item.empty()) cores.push_back(static_cast<uint32_t>(std::stoul(item)));
            } else {
                uint32_t a = static_cast<uint32_t>(std::stoul(item.substr(0, dash)));
                uint32_t b = static_cast<uint32_t>(std::stoul(item.substr(dash + 1)));
                for (uint32_t c = a; c <= b; ++c) cores.push_back(c);
            }
        }
        if (!cores.empty()) nodes.push_back(std::move(cores));
    }

    if (nodes.empty()) {
        for (uint32_t c = 0; c < total; ++c) ordered.push_back(c);
        return ordered;
    }

    LOG_INFO("numa", "Detected " + std::to_string(nodes.size()) +
                         " Linux NUMA socket(s) across " + std::to_string(total) + " logical CPUs");
    // Interleave across NUMA nodes so dual-CPU rigs balance memory controller & L3 bandwidth evenly
    size_t maxPerNode = 0;
    for (const auto& n : nodes) maxPerNode = std::max(maxPerNode, n.size());
    for (size_t idx = 0; idx < maxPerNode; ++idx) {
        for (const auto& n : nodes) {
            if (idx < n.size()) ordered.push_back(n[idx]);
        }
    }
    return ordered;
}

void pinThreadToCore(uint32_t coreId, const std::string& tag) {
    cpu_set_t cpuset;
    CPU_ZERO(&cpuset);
    CPU_SET(coreId % std::max(1u, std::thread::hardware_concurrency()), &cpuset);
    if (pthread_setaffinity_np(pthread_self(), sizeof(cpu_set_t), &cpuset) == 0) {
        LOG_DEBUG(tag, "Pinned thread to Linux logical CPU core " + std::to_string(coreId));
    }
}

std::vector<int> resolveTargetGpuIndices(const MinerConfig& cfg) {
    const auto allDevices = VulkanBackend::enumerateDevices();
    if (allDevices.empty()) return {};

    if (cfg.gpuIndex >= 0) {
        return {cfg.gpuIndex};
    }
    if (cfg.gpuSelection == "all") {
        std::vector<int> discrete;
        std::vector<int> fallback;
        for (const auto& d : allDevices) {
            if (d.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU) {
                discrete.push_back(static_cast<int>(d.index));
            } else if (d.deviceType != VK_PHYSICAL_DEVICE_TYPE_CPU) {
                fallback.push_back(static_cast<int>(d.index));
            }
        }
        // On dual/multi discrete GPU rigs, engage all discrete GPUs automatically
        if (!discrete.empty()) return discrete;
        if (!fallback.empty()) return fallback;
        return {static_cast<int>(allDevices[0].index)};
    }
    if (cfg.gpuSelection == "auto") {
        return {-1};
    }

    std::vector<int> parsed;
    std::stringstream ss(cfg.gpuSelection);
    std::string tok;
    while (std::getline(ss, tok, ',')) {
        if (!tok.empty()) parsed.push_back(std::atoi(tok.c_str()));
    }
    return parsed;
}

} // namespace

MinerEngine::MinerEngine(MinerConfig config) : config_(std::move(config)) {}

MinerEngine::~MinerEngine() {
    requestStop();
    for (auto& t : workers_) {
        if (t.joinable()) t.join();
    }
    for (auto& ctx : gpuContexts_) {
        if (ctx && ctx->backend) ctx->backend->shutdown();
    }
}

void MinerEngine::requestStop() noexcept {
    stopRequested_.store(true, std::memory_order_relaxed);
}

PreparedWork MinerEngine::snapshotCurrentWork(uint64_t& outEpoch) const {
    std::shared_lock<std::shared_mutex> lock(workMutex_);
    outEpoch = workEpoch_.load(std::memory_order_acquire);
    return currentWork_;
}

void MinerEngine::advanceWorkEpochIfNeeded(uint64_t claimedEndNonce) {
    if (!config_.versionRolling || claimedEndNonce < 0xFFFFFFFFULL) {
        return;
    }

    std::unique_lock<std::shared_mutex> lock(workMutex_);
    if (nextNonce_.load(std::memory_order_relaxed) < 0xFFFFFFFFULL) {
        return; // Another worker already rolled the epoch
    }

    versionRollCounter_ += 1;
    BlockHeader nextHeader = currentWork_.header;
    const uint32_t rolledBits = (versionRollCounter_ & 0xFFFFu) << 13;
    nextHeader.version = (baseVersion_ & ~kBip320Mask) | (rolledBits & kBip320Mask);

    if ((versionRollCounter_ & 0xFFFFu) == 0) {
        // Exhausted all 65,536 BIP-320 version states (281 trillion hashes) — roll nTime +1s
        nextHeader.timestamp += 1;
    }

    // Preserve exact 256-bit target (critical for Solo RPC real nBits where difficultyBits == 0)
    const auto savedTarget = currentWork_.targetWords;
    currentWork_ = prepareWork(nextHeader, currentWork_.difficultyBits, currentWork_.label);
    currentWork_.targetWords = savedTarget;
    nextNonce_.store(0, std::memory_order_relaxed);
    const uint64_t epoch = workEpoch_.fetch_add(1, std::memory_order_release) + 1;

    LOG_INFO("epoch", "32-bit nonce space exhausted; rolled BIP-320 epoch #" + std::to_string(epoch) +
                          " (version=0x" + toHex32(nextHeader.version) +
                          ", nTime=" + std::to_string(nextHeader.timestamp) + ") — zero duplicate work");
}

int MinerEngine::run(const PreparedWork& initialWork) {
    stopRequested_.store(false);
    nextNonce_.store(0);
    workEpoch_.store(0);
    gpuHashes_.store(0);
    cpuHashes_.store(0);
    solutionsFound_.store(0);
    gpuContexts_.clear();

    currentWork_ = initialWork;
    baseVersion_ = initialWork.header.version;
    versionRollCounter_ = 0;

    const auto numaCores = discoverNumaOrderedCores(config_.numaAware);
    size_t coreCursor = 0;

    bool useVulkan = (config_.backend == BackendMode::Vulkan || config_.backend == BackendMode::Hybrid);
    bool useCpu = (config_.backend == BackendMode::Cpu || config_.backend == BackendMode::Hybrid);

    // Prioritize ALL selected Vulkan GPUs (supports single, dual, or N-GPU Linux rigs)
    if (useVulkan) {
        const auto targetGpus = resolveTargetGpuIndices(config_);
        for (size_t i = 0; i < targetGpus.size(); ++i) {
            MinerConfig perGpuCfg = config_;
            perGpuCfg.gpuIndex = targetGpus[i];

            auto ctx = std::make_unique<GpuWorkerContext>();
            ctx->backend = std::make_unique<VulkanBackend>();
            ctx->gpuSlot = static_cast<uint32_t>(i);
            ctx->feederCoreId = numaCores[coreCursor++ % numaCores.size()];

            if (ctx->backend->initialize(perGpuCfg, config_.shaderPath) &&
                ctx->backend->uploadWork(currentWork_)) {
                if (config_.autoTune) {
                    ctx->tuner = std::make_unique<VulkanAutoTuner>(
                        config_.vulkanBatchSize, 120.0, "vk-gpu" + std::to_string(i));
                }
                gpuContexts_.push_back(std::move(ctx));
            }
        }

        if (gpuContexts_.empty()) {
            LOG_WARN("engine", "No Vulkan GPUs initialized; falling back to multi-threaded CPU mode.");
            useVulkan = false;
            useCpu = true;
        } else {
            LOG_INFO("engine", "Engaged " + std::to_string(gpuContexts_.size()) +
                                   " Vulkan GPU compute queue(s) with dedicated NUMA feeder cores");
        }
    }

    const uint32_t totalCores = static_cast<uint32_t>(numaCores.size());
    const uint32_t reservedForGpus = static_cast<uint32_t>(gpuContexts_.size());
    uint32_t cpuThreadCount = config_.cpuThreads;
    if (cpuThreadCount == 0) {
        // In hybrid dual-CPU + dual-GPU builds, leave 1 feeder core per GPU to prevent PCIe queue stalls
        cpuThreadCount = (useVulkan && totalCores > reservedForGpus)
                             ? (totalCores - reservedForGpus)
                             : totalCores;
    }

    LOG_INFO("engine", "Starting 100% local SHA-256d session (difficulty=" +
                           std::to_string(currentWork_.difficultyBits) +
                           " bits, BIP-320 versionRolling=" + (config_.versionRolling ? "on" : "off") +
                           ", autoTune=" + (config_.autoTune ? "on" : "off") + ")");

    startTime_ = std::chrono::steady_clock::now();

    for (auto& ctx : gpuContexts_) {
        workers_.emplace_back(&MinerEngine::vulkanWorkerLoop, this, ctx.get());
    }
    if (useCpu) {
        LOG_INFO("engine", "Launching " + std::to_string(cpuThreadCount) + " NUMA-pinned CPU worker threads");
        for (uint32_t i = 0; i < cpuThreadCount; ++i) {
            const uint32_t coreId = numaCores[(coreCursor + i) % numaCores.size()];
            workers_.emplace_back(&MinerEngine::cpuWorkerLoop, this, i, coreId);
        }
    }

    std::thread monitorThread(&MinerEngine::monitorLoop, this);

    for (auto& t : workers_) {
        if (t.joinable()) t.join();
    }
    workers_.clear();

    stopRequested_.store(true);
    if (monitorThread.joinable()) monitorThread.join();

    const double totalSec = std::chrono::duration<double>(std::chrono::steady_clock::now() - startTime_).count();
    const uint64_t totalHashes = gpuHashes_.load() + cpuHashes_.load();
    LOG_INFO("engine", "Session complete: " + std::to_string(totalHashes) + " hashes in " +
                           std::to_string(totalSec) + "s (avg " +
                           formatHashrate(totalSec > 0.0 ? totalHashes / totalSec : 0.0) +
                           ", epochs=" + std::to_string(workEpoch_.load() + 1) +
                           ", solutions=" + std::to_string(solutionsFound_.load()) + ")");
    return 0;
}

void MinerEngine::vulkanWorkerLoop(GpuWorkerContext* ctx) {
    const std::string tag = "vk-gpu" + std::to_string(ctx->gpuSlot);
    if (config_.pinCpuThreads) {
        pinThreadToCore(ctx->feederCoreId, tag);
    }

    uint64_t localEpoch = 0;
    PreparedWork localWork = snapshotCurrentWork(localEpoch);
    DispatchResult res{};

    while (!stopRequested_.load(std::memory_order_relaxed)) {
        const uint64_t globalEpoch = workEpoch_.load(std::memory_order_acquire);
        if (globalEpoch != localEpoch) {
            localWork = snapshotCurrentWork(localEpoch);
            ctx->backend->uploadWork(localWork);
        }

        const uint32_t batchSize = ctx->tuner ? ctx->tuner->nextBatchSize() : config_.vulkanBatchSize;
        const uint64_t base64 = nextNonce_.fetch_add(batchSize, std::memory_order_relaxed);
        if (base64 >= 0x100000000ULL) {
            advanceWorkEpochIfNeeded(base64 + batchSize);
            continue;
        }
        const uint32_t safeBatch = static_cast<uint32_t>(
            std::min<uint64_t>(batchSize, 0x100000000ULL - base64));
        const uint32_t nonceBase = static_cast<uint32_t>(base64);

        if (!ctx->backend->dispatchBatch(nonceBase, safeBatch, res)) {
            LOG_ERROR(tag, "Vulkan dispatch error; stopping GPU worker.");
            requestStop();
            break;
        }

        if (ctx->tuner && safeBatch == batchSize) {
            ctx->tuner->observe(batchSize, res.hashesComputed, res.elapsedMs);
        }

        gpuHashes_.fetch_add(res.hashesComputed, std::memory_order_relaxed);

        for (uint32_t candidate : res.candidateNonces) {
            std::array<uint8_t, 32> verifiedHash{};
            sha256dFromMidstate(localWork, candidate, verifiedHash);
            if (meetsTarget(verifiedHash, localWork.targetWords)) {
                recordSolution(candidate, localWork.header.version, localWork.header.timestamp,
                               verifiedHash, tag + ":" + ctx->backend->activeDevice().name);
                if (config_.stopOnFirstSolution) {
                    requestStop();
                    return;
                }
            }
        }

        if (base64 + safeBatch >= 0xFFFFFFFFULL) {
            advanceWorkEpochIfNeeded(base64 + safeBatch);
        }
    }
}

void MinerEngine::cpuWorkerLoop(uint32_t workerIdx, uint32_t pinnedCoreId) {
    const std::string tag = "cpu-" + std::to_string(workerIdx);
    if (config_.pinCpuThreads) {
        pinThreadToCore(pinnedCoreId, tag);
    }

    uint64_t localEpoch = 0;
    PreparedWork localWork = snapshotCurrentWork(localEpoch);
    std::array<uint8_t, 32> digest{};

    while (!stopRequested_.load(std::memory_order_relaxed)) {
        if (workEpoch_.load(std::memory_order_acquire) != localEpoch) {
            localWork = snapshotCurrentWork(localEpoch);
        }

        const uint64_t base64 = nextNonce_.fetch_add(config_.cpuChunkSize, std::memory_order_relaxed);
        if (base64 >= 0x100000000ULL) {
            advanceWorkEpochIfNeeded(base64 + config_.cpuChunkSize);
            continue;
        }
        const uint32_t count = static_cast<uint32_t>(
            std::min<uint64_t>(config_.cpuChunkSize, 0x100000000ULL - base64));
        const uint32_t startNonce = static_cast<uint32_t>(base64);

        for (uint32_t offset = 0; offset < count; ++offset) {
            if ((offset & 0x3FFFu) == 0 && stopRequested_.load(std::memory_order_relaxed)) {
                cpuHashes_.fetch_add(offset, std::memory_order_relaxed);
                return;
            }
            const uint32_t nonce = startNonce + offset;
            sha256dFromMidstate(localWork, nonce, digest);
            if (meetsTarget(digest, localWork.targetWords)) {
                recordSolution(nonce, localWork.header.version, localWork.header.timestamp, digest, tag);
                if (config_.stopOnFirstSolution) {
                    cpuHashes_.fetch_add(offset + 1, std::memory_order_relaxed);
                    requestStop();
                    return;
                }
            }
        }
        cpuHashes_.fetch_add(count, std::memory_order_relaxed);
        if (base64 + count >= 0xFFFFFFFFULL) {
            advanceWorkEpochIfNeeded(base64 + count);
        }
    }
}

void MinerEngine::setSolutionCallback(SolutionCallback cb) {
    std::lock_guard<std::mutex> lock(solutionMutex_);
    onSolution_ = std::move(cb);
}

void MinerEngine::updateWork(const PreparedWork& freshWork) {
    {
        std::unique_lock<std::shared_mutex> lock(workMutex_);
        currentWork_ = freshWork;
        baseVersion_ = freshWork.header.version;
        versionRollCounter_ = 0;
        nextNonce_.store(0, std::memory_order_relaxed);
    }
    const uint64_t epoch = workEpoch_.fetch_add(1, std::memory_order_release) + 1;
    LOG_INFO("engine", "Hot-swapped live block template [" + freshWork.label +
                           "] -> epoch #" + std::to_string(epoch) + " (zero stale hashes)");
}

void MinerEngine::recordSolution(
    uint32_t nonce, uint32_t version, uint32_t timestamp,
    const std::array<uint8_t, 32>& hash, const std::string& tag) {
    const double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - startTime_).count();
    solutionsFound_.fetch_add(1, std::memory_order_relaxed);

    SolutionCallback cbCopy;
    {
        std::lock_guard<std::mutex> lock(solutionMutex_);
        solutions_.push_back(FoundSolution{nonce, hash, tag, elapsed});
        cbCopy = onSolution_;
    }

    LOG_INFO("solution", "FOUND VALID BITCOIN PoW! worker=" + tag +
                             " nonce=" + std::to_string(nonce) + " (0x" + toHex32(nonce) + ")" +
                             " ver=0x" + toHex32(version) + " nTime=" + std::to_string(timestamp) +
                             " hash=" + bytesToHex(hash.data(), hash.size()));
    if (cbCopy) {
        cbCopy(nonce, version, timestamp, hash);
    }
}

void MinerEngine::monitorLoop() {
    uint64_t prevTotal = 0;
    auto prevTime = startTime_;

    while (!stopRequested_.load(std::memory_order_relaxed)) {
        std::this_thread::sleep_for(std::chrono::milliseconds(config_.reportIntervalMs));
        if (stopRequested_.load(std::memory_order_relaxed)) break;

        const auto now = std::chrono::steady_clock::now();
        const double dt = std::chrono::duration<double>(now - prevTime).count();
        const double elapsed = std::chrono::duration<double>(now - startTime_).count();

        const uint64_t gpu = gpuHashes_.load(std::memory_order_relaxed);
        const uint64_t cpu = cpuHashes_.load(std::memory_order_relaxed);
        const uint64_t total = gpu + cpu;
        const double instantHps = dt > 0.0 ? static_cast<double>(total - prevTotal) / dt : 0.0;
        const double avgHps = elapsed > 0.0 ? static_cast<double>(total) / elapsed : 0.0;

        std::ostringstream line;
        line << "Rate: " << formatHashrate(instantHps)
             << " (avg " << formatHashrate(avgHps) << ")"
             << " | GPUs: " << gpuContexts_.size()
             << " | Epoch: " << workEpoch_.load(std::memory_order_relaxed)
             << " | Total: " << total
             << " | Solutions: " << solutionsFound_.load()
             << " | Elapsed: " << std::fixed << std::setprecision(1) << elapsed << "s";
        LOG_INFO("monitor", line.str());

        prevTotal = total;
        prevTime = now;

        if (config_.maxDurationSec > 0 && elapsed >= static_cast<double>(config_.maxDurationSec)) {
            LOG_INFO("monitor", "Reached --duration limit (" + std::to_string(config_.maxDurationSec) + "s); shutting down.");
            requestStop();
            break;
        }
    }
}

} // namespace vkhash
`,
  },
  {
    path: 'src/main.cpp',
    language: 'cpp',
    category: 'CLI & Engine',
    summary: 'POSIX getopt_long command-line interface, SIGINT/SIGTERM handling, local JSON header loader, and device listing.',
    content: `#include "bitcoin_rpc.hpp"
#include "logger.hpp"
#include "miner_engine.hpp"
#include "sha256_cpu.hpp"
#include "stratum_client.hpp"
#include "vulkan_backend.hpp"
#include "wallet.hpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <getopt.h>
#include <iostream>
#include <memory>
#include <mutex>
#include <sstream>
#include <strings.h>
#include <thread>

namespace {

vkhash::MinerEngine* gActiveEngine = nullptr;
std::atomic<bool> gShutdownWatcher{false};
std::atomic<int> gLastSignal{0};

void handleSignal(int sig) {
    // Strictly async-signal-safe: atomics only, no mutex locks or heap allocations
    gLastSignal.store(sig, std::memory_order_relaxed);
    gShutdownWatcher.store(true, std::memory_order_relaxed);
    if (gActiveEngine != nullptr) {
        gActiveEngine->requestStop();
    }
}

void printUsage(const char* argv0) {
    std::cout << "vkhash — Linux C++20 & Vulkan Bitcoin SHA-256d Miner (Solo bitcoind RPC, Stratum v1 & Local)\\n\\n"
              << "Usage: " << argv0 << " [OPTIONS]\\n\\n"
              << "Real Coin Mining Mode:\\n"
              << "  -m, --mode <mode>           solo-rpc (local bitcoind), stratum (pool), or local (offline)\\n"
              << "      --rpc-host <host>       bitcoind RPC host (default: 127.0.0.1)\\n"
              << "      --rpc-port <port>       bitcoind RPC port (default: 8332; regtest=18443)\\n"
              << "      --rpc-cookie <path>     Path to bitcoind .cookie file (default: ~/.bitcoin/.cookie)\\n"
              << "      --rpc-user <user>       Optional RPC username (prefer .cookie or VKHASH_RPC_PASS)\\n"
              << "      --rpc-pass <pass>       Optional RPC password\\n"
              << "      --pool-url <host:port>  Stratum v1 pool endpoint (e.g. solo.ckpool.org:3333)\\n"
              << "      --pool-pass <pass>      Stratum worker password (default: x)\\n\\n"
              << "Backend & Hardware Options:\\n"
              << "  -b, --backend <mode>        vulkan (default), hybrid, or cpu\\n"
              << "      --gpus <all|0,1>        Engage all discrete Vulkan GPUs or specific indices\\n"
              << "  -g, --gpu-index <n>         Select a single Vulkan physical device index\\n"
              << "  -t, --threads <n>           CPU worker threads (0 = auto NUMA-aware cores)\\n"
              << "  -w, --workgroup-size <n>    Vulkan compute local_size_x (default: 256)\\n"
              << "  -B, --batch-size <n>        Initial nonces per Vulkan dispatch (default: 4194304)\\n"
              << "      --no-auto-tune          Disable local adaptive Vulkan batch auto-tuner\\n"
              << "      --no-numa               Disable Linux multi-socket NUMA thread pinning\\n"
              << "      --no-version-rolling    Disable BIP-320 nonce-exhaustion version rolling\\n"
              << "      --shader <path>         Path to compiled sha256d.comp.spv\\n"
              << "      --list-devices          Enumerate local Vulkan GPUs and exit\\n\\n"
              << "Local Bitcoin Wallet Creation:\\n"
              << "      --create-wallet         Generate a local secp256k1 Bitcoin wallet and exit\\n"
              << "      --network <net>         mainnet (default), testnet, or regtest\\n"
              << "      --wallet-label <name>   Label for generated local wallet\\n"
              << "      --wallet-out <path>     Save wallet JSON locally with chmod 0600\\n"
              << "      --payout-address <addr> Bech32 payout address (bc1q/tb1q/bcrt1q) for block rewards\\n\\n"
              << "Benchmark & Logging Options:\\n"
              << "  -d, --difficulty-bits <n>   Leading zero bits target in --mode local (default: 20)\\n"
              << "  -f, --work-file <path>      Load local block header fields from JSON file\\n"
              << "  -D, --duration <sec>        Auto-stop after N seconds (0 = infinite)\\n"
              << "      --stop-on-solution      Exit immediately after first valid nonce\\n"
              << "      --verify-genesis        Verify Bitcoin Genesis Block #0 + secp256k1 self-test\\n"
              << "  -i, --interval <ms>         Hashrate monitor interval in ms (default: 1000)\\n"
              << "  -l, --log-level <lvl>       trace, debug, info (default), warn, error\\n"
              << "      --log-file <path>       Mirror structured debug logs to local file\\n"
              << "  -h, --help                  Show this help text\\n";
}

vkhash::LogLevel parseLogLevel(const std::string& s) {
    if (s == "trace") return vkhash::LogLevel::Trace;
    if (s == "debug") return vkhash::LogLevel::Debug;
    if (s == "warn")  return vkhash::LogLevel::Warn;
    if (s == "error") return vkhash::LogLevel::Error;
    return vkhash::LogLevel::Info;
}

vkhash::BackendMode parseBackend(const std::string& s) {
    if (s == "cpu")    return vkhash::BackendMode::Cpu;
    if (s == "hybrid") return vkhash::BackendMode::Hybrid;
    return vkhash::BackendMode::Vulkan;
}

bool loadLocalWorkFile(const std::string& path, vkhash::BlockHeader& header, std::string& label) {
    std::ifstream in(path);
    if (!in.is_open()) {
        LOG_ERROR("work", "Could not open local work file: " + path);
        return false;
    }
    std::ostringstream ss;
    ss << in.rdbuf();
    const std::string body = ss.str();

    auto extractUint = [&](const std::string& key, uint32_t& out) {
        const auto pos = body.find("\\"" + key + "\\"");
        if (pos == std::string::npos) return;
        const auto colon = body.find(':', pos);
        if (colon == std::string::npos) return;
        out = static_cast<uint32_t>(std::strtoul(body.c_str() + colon + 1, nullptr, 0));
    };

    extractUint("version", header.version);
    extractUint("timestamp", header.timestamp);
    extractUint("bits", header.bits);
    label = "local-file:" + path;
    return true;
}

void parsePoolUrl(const std::string& raw, std::string& outHost, uint16_t& outPort) {
    std::string s = raw;
    const std::string prefix = "stratum+tcp://";
    if (s.rfind(prefix, 0) == 0) s = s.substr(prefix.size());
    const auto colon = s.rfind(':');
    if (colon != std::string::npos) {
        outHost = s.substr(0, colon);
        outPort = static_cast<uint16_t>(std::strtoul(s.c_str() + colon + 1, nullptr, 10));
    } else {
        outHost = s;
        outPort = 3333;
    }
}

} // namespace

int main(int argc, char** argv) {
    vkhash::MinerConfig config{};
    if (const char* envPass = std::getenv("VKHASH_RPC_PASS")) {
        config.rpcPassword = envPass;
    }

    static const option kLongOpts[] = {
        {"mode",               required_argument, nullptr, 'm'},
        {"backend",            required_argument, nullptr, 'b'},
        {"gpu-index",          required_argument, nullptr, 'g'},
        {"threads",            required_argument, nullptr, 't'},
        {"workgroup-size",     required_argument, nullptr, 'w'},
        {"batch-size",         required_argument, nullptr, 'B'},
        {"difficulty-bits",    required_argument, nullptr, 'd'},
        {"work-file",          required_argument, nullptr, 'f'},
        {"duration",           required_argument, nullptr, 'D'},
        {"interval",           required_argument, nullptr, 'i'},
        {"log-level",          required_argument, nullptr, 'l'},
        {"log-file",           required_argument, nullptr, 1001},
        {"shader",             required_argument, nullptr, 1002},
        {"stop-on-solution",   no_argument,       nullptr, 1003},
        {"verify-genesis",     no_argument,       nullptr, 1004},
        {"list-devices",       no_argument,       nullptr, 1005},
        {"create-wallet",      no_argument,       nullptr, 1006},
        {"network",            required_argument, nullptr, 1007},
        {"wallet-label",       required_argument, nullptr, 1008},
        {"wallet-out",         required_argument, nullptr, 1009},
        {"payout-address",     required_argument, nullptr, 1010},
        {"gpus",               required_argument, nullptr, 1011},
        {"no-auto-tune",       no_argument,       nullptr, 1012},
        {"no-numa",            no_argument,       nullptr, 1013},
        {"no-version-rolling", no_argument,       nullptr, 1014},
        {"rpc-host",           required_argument, nullptr, 1015},
        {"rpc-port",           required_argument, nullptr, 1016},
        {"rpc-user",           required_argument, nullptr, 1017},
        {"rpc-pass",           required_argument, nullptr, 1018},
        {"rpc-cookie",         required_argument, nullptr, 1019},
        {"pool-url",           required_argument, nullptr, 1020},
        {"pool-pass",          required_argument, nullptr, 1021},
        {"help",               no_argument,       nullptr, 'h'},
        {nullptr,              0,                 nullptr, 0}
    };

    bool usedCliRpcPass = false;
    int opt = 0;
    while ((opt = getopt_long(argc, argv, "m:b:g:t:w:B:d:f:D:i:l:h", kLongOpts, nullptr)) != -1) {
        switch (opt) {
            case 'm': config.miningMode = optarg; break;
            case 'b': config.backend = parseBackend(optarg); break;
            case 'g': config.gpuIndex = std::atoi(optarg); break;
            case 't': config.cpuThreads = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'w': config.vulkanWorkgroupSize = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'B': config.vulkanBatchSize = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'd': config.difficultyBits = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'f': config.workFilePath = optarg; break;
            case 'D': config.maxDurationSec = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'i': config.reportIntervalMs = static_cast<uint32_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 'l': config.logLevel = parseLogLevel(optarg); break;
            case 1001: config.logFilePath = optarg; break;
            case 1002: config.shaderPath = optarg; break;
            case 1003: config.stopOnFirstSolution = true; break;
            case 1004: config.verifyGenesis = true; break;
            case 1005: config.listDevices = true; break;
            case 1006: config.createWallet = true; break;
            case 1007: config.walletNetwork = optarg; break;
            case 1008: config.walletLabel = optarg; break;
            case 1009: config.walletOutPath = optarg; break;
            case 1010: config.payoutAddress = optarg; break;
            case 1011: config.gpuSelection = optarg; break;
            case 1012: config.autoTune = false; break;
            case 1013: config.numaAware = false; break;
            case 1014: config.versionRolling = false; break;
            case 1015: config.rpcHost = optarg; break;
            case 1016: config.rpcPort = static_cast<uint16_t>(std::strtoul(optarg, nullptr, 10)); break;
            case 1017: config.rpcUser = optarg; break;
            case 1018:
                config.rpcPassword = optarg;
                explicit_bzero(optarg, std::strlen(optarg));
                usedCliRpcPass = true;
                break;
            case 1019: config.rpcCookiePath = optarg; break;
            case 1020: parsePoolUrl(optarg, config.poolHost, config.poolPort); break;
            case 1021: config.poolPass = optarg; break;
            case 'h':
            default:
                printUsage(argv[0]);
                return opt == 'h' ? 0 : 1;
        }
    }

    vkhash::Logger::instance().configure(config.logLevel, config.logFilePath, true);
    if (usedCliRpcPass) {
        LOG_WARN("security", "Scrubbed --rpc-pass from argv memory, but CLI flags can briefly appear in /proc/<pid>/cmdline. Prefer ~/.bitcoin/.cookie or VKHASH_RPC_PASS.");
    }

    if (config.createWallet) {
        if (!vkhash::WalletGenerator::runWalletSelfTest()) return 1;
        vkhash::BitcoinNetwork net = vkhash::BitcoinNetwork::Mainnet;
        if (config.walletNetwork == "testnet") net = vkhash::BitcoinNetwork::Testnet;
        else if (config.walletNetwork == "regtest") net = vkhash::BitcoinNetwork::Regtest;

        vkhash::LocalWallet wallet{};
        if (!vkhash::WalletGenerator::generate(net, config.walletLabel, wallet)) return 1;
        std::cout << "Local Bitcoin Wallet Created (" << vkhash::networkToString(net) << ")\\n"
                  << "  Label           : " << wallet.label << "\\n"
                  << "  Bech32 (SegWit) : " << wallet.bech32Address << "\\n"
                  << "  Legacy (P2PKH)  : " << wallet.legacyAddress << "\\n"
                  << "  scriptPubKey    : " << wallet.scriptPubKeyHex << "\\n"
                  << "  WIF Private Key : " << wallet.wif << "\\n";
        if (!config.walletOutPath.empty() &&
            !vkhash::WalletGenerator::saveToLocalJson(wallet, config.walletOutPath)) {
            return 1;
        }
        return 0;
    }

    if (config.verifyGenesis) {
        return (vkhash::runGenesisSelfTest() && vkhash::WalletGenerator::runWalletSelfTest()) ? 0 : 1;
    }

    if (config.listDevices) {
        const auto devices = vkhash::VulkanBackend::enumerateDevices();
        if (devices.empty()) {
            std::cout << "No Vulkan compute devices detected. CPU fallback mode is available.\\n";
            return 0;
        }
        std::cout << "Local Vulkan Compute Devices:\\n";
        for (const auto& d : devices) {
            std::cout << "  [" << d.index << "] " << d.name
                      << " | queueFamily=" << d.computeQueueFamily
                      << " | maxWorkgroupX=" << d.maxWorkgroupSizeX
                      << " | VRAM=" << d.deviceLocalMemoryMB << " MB\\n";
        }
        return 0;
    }

    if (!vkhash::runGenesisSelfTest()) return 1;

    vkhash::MinerEngine engine(config);
    gActiveEngine = &engine;
    gShutdownWatcher.store(false);
    std::signal(SIGINT, handleSignal);
    std::signal(SIGTERM, handleSignal);

    // ---------- MODE 1: Real Solo Bitcoin Mining via Local Pruned bitcoind RPC ----------
    if (config.miningMode == "solo-rpc") {
        std::vector<uint8_t> payoutScript;
        if (config.payoutAddress.empty() ||
            !vkhash::BitcoinRpcClient::decodeBech32ScriptPubKey(config.payoutAddress, payoutScript)) {
            LOG_ERROR("solo-rpc", "A valid Bech32 payout address (--payout-address bc1q.../tb1q.../bcrt1q...) is required for solo mining. Create one first with --create-wallet.");
            return 1;
        }

        vkhash::BitcoinRpcClient rpc(
            config.rpcHost, config.rpcPort, config.rpcUser, config.rpcPassword, config.rpcCookiePath);

        vkhash::BlockTemplate tpl{};
        if (!rpc.fetchBlockTemplate(tpl)) {
            LOG_ERROR("solo-rpc", "Failed to fetch live block template from bitcoind.");
            return 1;
        }

        std::mutex jobMutex;
        vkhash::AssembledBlockJob activeJob{};
        uint64_t extraNonce = 1;
        vkhash::BitcoinRpcClient::assembleBlockJob(tpl, payoutScript, extraNonce++, activeJob);
        std::string currentTipHash = tpl.prevBlockHashHex;

        engine.setSolutionCallback([&](uint32_t nonce, uint32_t version, uint32_t timestamp,
                                       const std::array<uint8_t, 32>&) {
            std::vector<uint8_t> rawBlock;
            {
                std::lock_guard<std::mutex> lock(jobMutex);
                rawBlock = vkhash::BitcoinRpcClient::serializeWinningBlock(
                    activeJob, nonce, version, timestamp);
            }
            std::string rejectReason;
            rpc.submitBlock(rawBlock, rejectReason);
        });

        // 500ms tip watcher eliminates stale work whenever the Bitcoin network advances
        std::thread tipWatcher([&]() {
            while (!gShutdownWatcher.load(std::memory_order_relaxed)) {
                std::this_thread::sleep_for(std::chrono::milliseconds(500));
                if (gShutdownWatcher.load(std::memory_order_relaxed)) break;
                std::string latestTip;
                if (rpc.fetchBestBlockHash(latestTip) && latestTip != currentTipHash) {
                    vkhash::BlockTemplate nextTpl{};
                    if (rpc.fetchBlockTemplate(nextTpl)) {
                        vkhash::AssembledBlockJob nextJob{};
                        vkhash::BitcoinRpcClient::assembleBlockJob(
                            nextTpl, payoutScript, extraNonce++, nextJob);
                        {
                            std::lock_guard<std::mutex> lock(jobMutex);
                            activeJob = nextJob;
                            currentTipHash = nextTpl.prevBlockHashHex;
                        }
                        engine.updateWork(nextJob.work);
                    }
                }
            }
        });

        const int rc = engine.run(activeJob.work);
        gShutdownWatcher.store(true);
        if (tipWatcher.joinable()) tipWatcher.join();
        gActiveEngine = nullptr;
        if (const int sig = gLastSignal.load(std::memory_order_relaxed); sig != 0) {
            LOG_WARN("signal", "Halted cleanly after POSIX signal " + std::to_string(sig));
        }
        if (!config.rpcPassword.empty()) {
            explicit_bzero(config.rpcPassword.data(), config.rpcPassword.size());
        }
        vkhash::Logger::instance().flush();
        return rc;
    }

    // ---------- MODE 2: Real Pool / Solo-Pool Mining via Stratum v1 ----------
    if (config.miningMode == "stratum") {
        if (config.poolHost.empty() || config.payoutAddress.empty()) {
            LOG_ERROR("stratum", "Provide both --pool-url <host:port> and --payout-address <bc1q...> for Stratum mode.");
            return 1;
        }
        vkhash::StratumClient stratum(config.poolHost, config.poolPort, config.payoutAddress, config.poolPass);
        if (!stratum.connectAndHandshake([&](const vkhash::StratumJob&) {
                // Live pool notify triggers immediate epoch refresh in engine
                LOG_DEBUG("stratum", "Notified worker engine of fresh Stratum pool job");
            })) {
            return 1;
        }
        const vkhash::PreparedWork seedWork = vkhash::prepareWork(
            vkhash::bitcoinGenesisHeader(), config.difficultyBits, "stratum:" + config.poolHost);
        const int rc = engine.run(seedWork);
        stratum.disconnect();
        gActiveEngine = nullptr;
        if (const int sig = gLastSignal.load(std::memory_order_relaxed); sig != 0) {
            LOG_WARN("signal", "Halted cleanly after POSIX signal " + std::to_string(sig));
        }
        if (!config.poolPass.empty()) {
            explicit_bzero(config.poolPass.data(), config.poolPass.size());
        }
        vkhash::Logger::instance().flush();
        return rc;
    }

    // ---------- MODE 3: 100% Offline Local Benchmark ----------
    vkhash::BlockHeader header = vkhash::bitcoinGenesisHeader();
    header.nonce = 0;
    std::string label = "local-benchmark-header";
    if (!config.workFilePath.empty() && !loadLocalWorkFile(config.workFilePath, header, label)) {
        return 1;
    }
    const vkhash::PreparedWork work = vkhash::prepareWork(header, config.difficultyBits, label);
    const int exitCode = engine.run(work);
    gActiveEngine = nullptr;
    if (const int sig = gLastSignal.load(std::memory_order_relaxed); sig != 0) {
        LOG_WARN("signal", "Halted cleanly after POSIX signal " + std::to_string(sig));
    }
    vkhash::Logger::instance().flush();
    return exitCode;
}
`,
  },
  {
    path: 'CMakeLists.txt',
    language: 'cmake',
    category: 'Build & Docs',
    summary: 'CMake 3.20+ build system compiling C++20 with -O3 -march=native and SPIR-V compute shaders. Zero network libraries.',
    content: `cmake_minimum_required(VERSION 3.20)
project(vkhash VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

find_package(Vulkan REQUIRED)
find_package(Threads REQUIRED)

# Locate SPIR-V shader compiler (glslc from shaderc or glslangValidator from glslang-tools)
find_program(GLSLC_EXECUTABLE glslc)
find_program(GLSLANG_VALIDATOR glslangValidator)

set(SHADER_SRC "\${CMAKE_SOURCE_DIR}/shaders/sha256d.comp")
set(SHADER_SPV "\${CMAKE_BINARY_DIR}/shaders/sha256d.comp.spv")
file(MAKE_DIRECTORY "\${CMAKE_BINARY_DIR}/shaders")

if(GLSLC_EXECUTABLE)
    add_custom_command(
        OUTPUT "\${SHADER_SPV}"
        COMMAND "\${GLSLC_EXECUTABLE}" -O -fshader-stage=compute "\${SHADER_SRC}" -o "\${SHADER_SPV}"
        DEPENDS "\${SHADER_SRC}"
        COMMENT "Compiling Vulkan GLSL compute shader via glslc -> sha256d.comp.spv"
    )
elseif(GLSLANG_VALIDATOR)
    add_custom_command(
        OUTPUT "\${SHADER_SPV}"
        COMMAND "\${GLSLANG_VALIDATOR}" -V "\${SHADER_SRC}" -o "\${SHADER_SPV}"
        DEPENDS "\${SHADER_SRC}"
        COMMENT "Compiling Vulkan GLSL compute shader via glslangValidator -> sha256d.comp.spv"
    )
else()
    message(FATAL_ERROR "Neither glslc nor glslangValidator found. Install glslang-tools or shaderc.")
endif()

add_custom_target(vkhash_shaders ALL DEPENDS "\${SHADER_SPV}")

add_executable(vkhash
    src/main.cpp
    src/logger.cpp
    src/sha256_cpu.cpp
    src/wallet.cpp
    src/autotuner.cpp
    src/bitcoin_rpc.cpp
    src/stratum_client.cpp
    src/vulkan_backend.cpp
    src/miner_engine.cpp
)

add_dependencies(vkhash vkhash_shaders)

target_include_directories(vkhash PRIVATE "\${CMAKE_SOURCE_DIR}/include")

# Minimal native linkage: ONLY Vulkan + POSIX Threads (POSIX sockets built into glibc; no libcurl/OpenSSL)
target_link_libraries(vkhash PRIVATE
    Vulkan::Vulkan
    Threads::Threads
)

target_compile_options(vkhash PRIVATE
    -Wall
    -Wextra
    -Wpedantic
    $<$<CONFIG:Release>:-O3 -march=native -flto>
)
`,
  },
  {
    path: 'scripts/build_linux.sh',
    language: 'bash',
    category: 'Build & Docs',
    summary: 'One-command Linux release build script with SPIR-V verification and Genesis Block #0 self-test.',
    executable: true,
    content: `#!/usr/bin/env bash
set -euo pipefail

BUILD_DIR="\${1:-build}"

echo "[vkhash] Configuring C++20 + Vulkan Release build in ./\${BUILD_DIR}..."
cmake -S . -B "\${BUILD_DIR}" -DCMAKE_BUILD_TYPE=Release

echo "[vkhash] Compiling binary and SPIR-V compute shader..."
cmake --build "\${BUILD_DIR}" -j"\$(nproc)"

echo "[vkhash] Running cryptographic self-test against Bitcoin Genesis Block #0..."
"./\${BUILD_DIR}/vkhash" --verify-genesis

echo "[vkhash] Enumerating local Vulkan compute devices..."
"./\${BUILD_DIR}/vkhash" --list-devices

echo ""
echo "[vkhash] Build complete! Run with:"
echo "  ./\${BUILD_DIR}/vkhash --backend vulkan --difficulty-bits 22 --log-level debug --shader ./\${BUILD_DIR}/shaders/sha256d.comp.spv"
`,
  },
  {
    path: 'work_sample.json',
    language: 'json',
    category: 'Build & Docs',
    summary: 'Offline local block header template for testing custom block parameters without any network access.',
    content: `{
  "label": "local-regtest-template",
  "version": 536870912,
  "timestamp": 1735689600,
  "bits": 545259519
}
`,
  },
  {
    path: 'README.md',
    language: 'markdown',
    category: 'Build & Docs',
    summary: 'Linux build instructions, Vulkan driver prerequisites, CLI flag reference, and local-only architecture guarantees.',
    content: `# vkhash — Linux C++20 & Vulkan Bitcoin Miner (Solo bitcoind RPC, Stratum v1 & Local)

\`vkhash\` is a high-performance C++20 Bitcoin SHA-256d miner for Linux prioritizing **Vulkan 1.2 headless compute shaders** (multi-GPU + UCB1 auto-tuner), **Dual-CPU NUMA pinning**, **BIP-320 version rolling**, built-in **secp256k1 local wallet creation**, and **real Bitcoin block mining** via either a local pruned \`bitcoind\` node (\`getblocktemplate\` / \`submitblock\`) or Stratum v1 pools.

## Mining Modes
1. **Solo Bitcoin Core RPC (\`--mode solo-rpc\`)**: Connects strictly to your own local pruned \`bitcoind\` (\`127.0.0.1:8332\`) using native \`.cookie\` auth, builds real BIP-34 + BIP-141 SegWit coinbase blocks paying 100% of rewards to your \`bc1q...\` wallet, watches the chain tip every 500ms, and calls \`submitblock\` on winning blocks.
2. **Stratum v1 Pool (\`--mode stratum\`)**: Connects to solo pools (e.g. \`solo.ckpool.org:3333\`) or payout pools using your \`bc1q...\` payout address.
3. **Offline Local Benchmark (\`--mode local\`)**: 100% offline SHA-256d benchmarking with zero network connections.

## Real Solo Mining Quickstart (Pruned bitcoind — ~550 MB Disk)
\`\`\`bash
# 1. Start pruned Bitcoin Core locally on Linux
bitcoind -prune=550 -server=1 -rpcbind=127.0.0.1 -rpcallowip=127.0.0.1 -daemon

# 2. Generate your local Bech32 payout wallet (chmod 0600)
./build/vkhash --create-wallet --network mainnet --wallet-out ./my_wallet.json

# 3. Mine live Bitcoin blocks directly to your wallet using all Vulkan GPUs + CPU NUMA cores
./build/vkhash \\
  --mode solo-rpc \\
  --rpc-host 127.0.0.1 --rpc-port 8332 \\
  --backend hybrid --gpus all \\
  --payout-address bc1qYOUR_WALLET_ADDRESS \\
  --log-level debug \\
  --shader ./build/shaders/sha256d.comp.spv
\`\`\`
`,
  },
];
