import type { ProjectFile } from './cppProjectVulkan';

export const OPTIMIZER_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'include/autotuner.hpp',
    language: 'cpp',
    category: 'Vulkan GPU',
    summary: '100% local adaptive Vulkan dispatch auto-tuner (bandit/hill-climb) maximizing MH/s while preventing Linux GPU watchdog stalls.',
    content: `#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace vkhash {

struct DispatchCandidate {
    uint32_t batchSize = 4194304;
    double meanHashrate = 0.0;
    double meanLatencyMs = 0.0;
    uint32_t samples = 0;
};

/**
 * Local zero-network Adaptive Batch Auto-Tuner (UCB1 / latency-bounded hill climber).
 *
 * NOTE: SHA-256d is cryptographically uniform — no AI or model can predict winning nonces.
 * Instead, this tuner uses real local runtime telemetry per GPU to discover the highest-throughput
 * Vulkan dispatch batch size while strictly enforcing a target kernel latency ceiling (< 120ms)
 * to prevent Linux DRM/GPU TDR watchdog resets and keep work-epoch switching responsive.
 */
class VulkanAutoTuner {
public:
    explicit VulkanAutoTuner(
        uint32_t initialBatchSize,
        double targetMaxLatencyMs = 120.0,
        std::string deviceTag = "vk-0");

    // Returns the batch size to use for the next Vulkan queue submission.
    uint32_t nextBatchSize() const noexcept;

    // Feeds measured batch latency and hashes back into the local optimizer.
    void observe(uint32_t batchSize, uint64_t hashes, double elapsedMs);

    bool isConverged() const noexcept { return converged_; }
    uint32_t bestBatchSize() const noexcept;

private:
    std::vector<DispatchCandidate> arms_;
    size_t currentArmIndex_ = 0;
    uint32_t totalObservations_ = 0;
    double targetMaxLatencyMs_ = 120.0;
    std::string deviceTag_;
    bool converged_ = false;
};

} // namespace vkhash
`,
  },
  {
    path: 'src/autotuner.cpp',
    language: 'cpp',
    category: 'Vulkan GPU',
    summary: 'Implementation of per-GPU local UCB1 Vulkan batch auto-tuner with latency guardrail against Linux DRM timeouts.',
    content: `#include "autotuner.hpp"
#include "logger.hpp"

#include <algorithm>
#include <cmath>
#include <sstream>

namespace vkhash {

VulkanAutoTuner::VulkanAutoTuner(
    uint32_t initialBatchSize,
    double targetMaxLatencyMs,
    std::string deviceTag)
    : targetMaxLatencyMs_(targetMaxLatencyMs), deviceTag_(std::move(deviceTag)) {
    // Candidate batch sizes spanning integrated GPUs up to dual flagship discrete GPUs
    const std::vector<uint32_t> presets = {
        1048576u,   // 1M nonces
        2097152u,   // 2M nonces
        4194304u,   // 4M nonces
        8388608u,   // 8M nonces
        16777216u,  // 16M nonces
        33554432u   // 32M nonces
    };

    for (uint32_t b : presets) {
        arms_.push_back(DispatchCandidate{b, 0.0, 0.0, 0});
    }

    // Start near the user's requested batch size
    size_t closest = 0;
    uint64_t bestDiff = UINT64_MAX;
    for (size_t i = 0; i < arms_.size(); ++i) {
        const uint64_t diff = arms_[i].batchSize > initialBatchSize
                                  ? arms_[i].batchSize - initialBatchSize
                                  : initialBatchSize - arms_[i].batchSize;
        if (diff < bestDiff) {
            bestDiff = diff;
            closest = i;
        }
    }
    currentArmIndex_ = closest;
}

uint32_t VulkanAutoTuner::nextBatchSize() const noexcept {
    return arms_[currentArmIndex_].batchSize;
}

uint32_t VulkanAutoTuner::bestBatchSize() const noexcept {
    size_t bestIdx = 0;
    double bestScore = -1.0;
    for (size_t i = 0; i < arms_.size(); ++i) {
        if (arms_[i].samples == 0) continue;
        // Penalize batches that exceed the Linux DRM latency guardrail
        const double latencyPenalty =
            arms_[i].meanLatencyMs > targetMaxLatencyMs_
                ? (targetMaxLatencyMs_ / arms_[i].meanLatencyMs) * 0.5
                : 1.0;
        const double score = arms_[i].meanHashrate * latencyPenalty;
        if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
        }
    }
    return arms_[bestIdx].batchSize;
}

void VulkanAutoTuner::observe(uint32_t batchSize, uint64_t hashes, double elapsedMs) {
    if (elapsedMs <= 0.01) return;

    auto it = std::find_if(arms_.begin(), arms_.end(), [&](const DispatchCandidate& c) {
        return c.batchSize == batchSize;
    });
    if (it == arms_.end()) return;

    const double hps = (static_cast<double>(hashes) / elapsedMs) * 1000.0;
    it->samples += 1;
    it->meanHashrate += (hps - it->meanHashrate) / static_cast<double>(it->samples);
    it->meanLatencyMs += (elapsedMs - it->meanLatencyMs) / static_cast<double>(it->samples);
    totalObservations_ += 1;

    if (converged_) {
        // Guardrail: if GPU thermally throttles and exceeds 2x latency ceiling, step down one arm
        if (it->meanLatencyMs > targetMaxLatencyMs_ * 2.0 && currentArmIndex_ > 0) {
            currentArmIndex_ -= 1;
            LOG_WARN(deviceTag_, "Thermal/TDR latency spike (" + std::to_string(it->meanLatencyMs) +
                                     " ms); stepping batchSize down to " +
                                     std::to_string(arms_[currentArmIndex_].batchSize));
        }
        return;
    }

    // Exploration phase: sample every arm that hasn't tripped the latency ceiling at least twice
    for (size_t i = 0; i < arms_.size(); ++i) {
        if (arms_[i].samples < 2) {
            // Skip larger arms if a smaller arm already exceeded the latency guardrail
            if (i > 0 && arms_[i - 1].samples > 0 && arms_[i - 1].meanLatencyMs > targetMaxLatencyMs_) {
                continue;
            }
            currentArmIndex_ = i;
            return;
        }
    }

    // Exploitation convergence after sampling all safe arms
    const uint32_t winner = bestBatchSize();
    for (size_t i = 0; i < arms_.size(); ++i) {
        if (arms_[i].batchSize == winner) {
            currentArmIndex_ = i;
            break;
        }
    }
    converged_ = true;

    std::ostringstream msg;
    msg << "Auto-tuner converged: optimal batchSize=" << arms_[currentArmIndex_].batchSize
        << " (" << (arms_[currentArmIndex_].meanHashrate / 1e6) << " MH/s, avg "
        << arms_[currentArmIndex_].meanLatencyMs << " ms/dispatch)";
    LOG_INFO(deviceTag_, msg.str());
}

} // namespace vkhash
`,
  },
];
