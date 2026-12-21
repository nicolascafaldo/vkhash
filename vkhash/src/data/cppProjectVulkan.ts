export interface ProjectFile {
  path: string;
  language: 'cpp' | 'glsl' | 'cmake' | 'bash' | 'json' | 'markdown';
  category: 'Build & Docs' | 'Vulkan GPU' | 'Core C++' | 'CLI & Engine';
  summary: string;
  executable?: boolean;
  content: string;
}

export const VULKAN_PROJECT_FILES: ProjectFile[] = [
  {
    path: 'shaders/sha256d.comp',
    language: 'glsl',
    category: 'Vulkan GPU',
    summary: 'GLSL 4.50 compute shader performing midstate-accelerated Bitcoin SHA-256d and target comparison.',
    content: `#version 450

// Local workgroup size — overridden at pipeline creation via specialization constant
layout(local_size_x_id = 0, local_size_y = 1, local_size_z = 1) in;

layout(push_constant) uniform PushConstants {
    uint nonceBase;
    uint batchSize;
} pc;

// Binding 0: Precomputed SHA-256 midstate (bytes 0..63), header tail (bytes 64..75), and 256-bit target
layout(std430, set = 0, binding = 0) readonly buffer WorkBuffer {
    uint midstate[8];
    uint tail[3];       // Word 0: merkle tail, Word 1: timestamp, Word 2: nBits (big-endian SHA words)
    uint target[8];     // 256-bit big-endian target threshold (word 0 is most significant)
} work;

// Binding 1: Compact GPU -> Host result buffer for winning nonces
layout(std430, set = 0, binding = 1) buffer ResultBuffer {
    uint foundCount;
    uint foundNonces[64];
} results;

const uint K[64] = uint[64](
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
);

uint rotr(uint x, uint n) {
    return (x >> n) | (x << (32u - n));
}

uint bswap32(uint v) {
    return ((v & 0x000000FFu) << 24u) |
           ((v & 0x0000FF00u) << 8u)  |
           ((v & 0x00FF0000u) >> 8u)  |
           ((v & 0xFF000000u) >> 24u);
}

void sha256Compress(inout uint state[8], uint w[16]) {
    uint schedule[64];
    for (int i = 0; i < 16; ++i) {
        schedule[i] = w[i];
    }
    for (int i = 16; i < 64; ++i) {
        uint s0 = rotr(schedule[i - 15], 7u) ^ rotr(schedule[i - 15], 18u) ^ (schedule[i - 15] >> 3u);
        uint s1 = rotr(schedule[i - 2], 17u) ^ rotr(schedule[i - 2], 19u) ^ (schedule[i - 2] >> 10u);
        schedule[i] = schedule[i - 16] + s0 + schedule[i - 7] + s1;
    }

    uint a = state[0];
    uint b = state[1];
    uint c = state[2];
    uint d = state[3];
    uint e = state[4];
    uint f = state[5];
    uint g = state[6];
    uint h = state[7];

    for (int i = 0; i < 64; ++i) {
        uint S1 = rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u);
        uint ch = (e & f) ^ ((~e) & g);
        uint temp1 = h + S1 + ch + K[i] + schedule[i];
        uint S0 = rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u);
        uint maj = (a & b) ^ (a & c) ^ (b & c);
        uint temp2 = S0 + maj;

        h = g;
        g = f;
        f = e;
        e = d + temp1;
        d = c;
        c = b;
        b = a;
        a = temp1 + temp2;
    }

    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
}

void main() {
    uint gid = gl_GlobalInvocationID.x;
    if (gid >= pc.batchSize) {
        return;
    }

    uint nonce = pc.nonceBase + gid;

    // Pass 1: Resume SHA-256 from precomputed midstate over bytes 64..79 + padding (640 bits total)
    uint h1[8];
    for (int i = 0; i < 8; ++i) {
        h1[i] = work.midstate[i];
    }

    uint block2[16];
    block2[0] = work.tail[0];
    block2[1] = work.tail[1];
    block2[2] = work.tail[2];
    // Bitcoin block header stores nonce in little-endian bytes; SHA-256 reads big-endian words
    block2[3] = bswap32(nonce);
    block2[4] = 0x80000000u;
    for (int i = 5; i < 15; ++i) {
        block2[i] = 0u;
    }
    block2[15] = 640u; // 80 bytes * 8 bits

    sha256Compress(h1, block2);

    // Pass 2: SHA-256 over the 32-byte digest from Pass 1 (256 bits total)
    uint h2[8] = uint[8](
        0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u
    );

    uint finalBlock[16];
    for (int i = 0; i < 8; ++i) {
        finalBlock[i] = h1[i];
    }
    finalBlock[8] = 0x80000000u;
    for (int i = 9; i < 15; ++i) {
        finalBlock[i] = 0u;
    }
    finalBlock[15] = 256u; // 32 bytes * 8 bits

    sha256Compress(h2, finalBlock);

    // Fast-reject on most-significant 32-bit word (eliminates >99.999% of non-solutions in 1 check)
    uint msbWord = bswap32(h2[7]);
    if (msbWord > work.target[0]) {
        return;
    }

    // Full 256-bit big-endian Bitcoin target comparison when MSB passes
    bool valid = true;
    if (msbWord == work.target[0]) {
        for (int i = 1; i < 8; ++i) {
            uint digestWord = bswap32(h2[7 - i]);
            uint targetWord = work.target[i];
            if (digestWord < targetWord) {
                valid = true;
                break;
            }
            if (digestWord > targetWord) {
                valid = false;
                break;
            }
        }
    }

    if (valid) {
        uint slot = atomicAdd(results.foundCount, 1u);
        if (slot < 64u) {
            results.foundNonces[slot] = nonce;
        }
    }
}
`,
  },
  {
    path: 'include/vulkan_backend.hpp',
    language: 'cpp',
    category: 'Vulkan GPU',
    summary: 'Headless Vulkan 1.2 compute backend interface for GPU-accelerated SHA-256d nonce scanning.',
    content: `#pragma once

#include "types.hpp"

#include <vulkan/vulkan.h>

#include <cstdint>
#include <string>
#include <vector>

namespace vkhash {

struct VulkanDeviceInfo {
    uint32_t index = 0;
    std::string name;
    VkPhysicalDeviceType deviceType = VK_PHYSICAL_DEVICE_TYPE_OTHER;
    uint32_t computeQueueFamily = UINT32_MAX;
    uint32_t maxWorkgroupSizeX = 256;
    uint32_t maxComputeWorkGroupCountX = 65535;
    uint64_t deviceLocalMemoryMB = 0;
};

struct DispatchResult {
    uint64_t hashesComputed = 0;
    double elapsedMs = 0.0;
    std::vector<uint32_t> candidateNonces;
};

class VulkanBackend {
public:
    VulkanBackend() = default;
    ~VulkanBackend();

    VulkanBackend(const VulkanBackend&) = delete;
    VulkanBackend& operator=(const VulkanBackend&) = delete;

    // Enumerates all Vulkan compute-capable devices, scoring discrete GPUs highest.
    static std::vector<VulkanDeviceInfo> enumerateDevices();

    // Initializes headless Vulkan instance, compute queue, pipeline, and double-buffered fences.
    bool initialize(const MinerConfig& config, const std::string& shaderSpvPath);

    // Uploads precomputed midstate, header tail, and 256-bit target to GPU WorkBuffer.
    bool uploadWork(const PreparedWork& work);

    // Dispatches [nonceBase, nonceBase + batchSize) on the compute queue and reads back hits.
    bool dispatchBatch(uint32_t nonceBase, uint32_t batchSize, DispatchResult& outResult);

    void shutdown();

    const VulkanDeviceInfo& activeDevice() const noexcept { return deviceInfo_; }
    bool isInitialized() const noexcept { return initialized_; }

private:
    struct BufferAllocation {
        VkBuffer buffer = VK_NULL_HANDLE;
        VkDeviceMemory memory = VK_NULL_HANDLE;
        void* mapped = nullptr;
        VkDeviceSize size = 0;
    };

    struct PushConstants {
        uint32_t nonceBase;
        uint32_t batchSize;
    };

    struct alignas(16) GpuWorkParams {
        uint32_t midstate[8];
        uint32_t tail[3];
        uint32_t target[8];
    };

    struct alignas(16) GpuResultBuffer {
        uint32_t foundCount;
        uint32_t foundNonces[64];
    };

    bool createInstance(bool enableValidation);
    bool selectPhysicalDevice(int requestedIndex);
    bool createLogicalDevice();
    bool createBuffers();
    bool createComputePipeline(const std::string& shaderSpvPath, uint32_t workgroupSize);
    bool createCommandResources();
    uint32_t findMemoryType(uint32_t typeFilter, VkMemoryPropertyFlags properties) const;
    bool allocateHostBuffer(VkDeviceSize size, VkBufferUsageFlags usage, BufferAllocation& out);
    void destroyBuffer(BufferAllocation& alloc);

    VkInstance instance_ = VK_NULL_HANDLE;
    VkPhysicalDevice physicalDevice_ = VK_NULL_HANDLE;
    VkDevice device_ = VK_NULL_HANDLE;
    VkQueue computeQueue_ = VK_NULL_HANDLE;

    VkDescriptorSetLayout descriptorSetLayout_ = VK_NULL_HANDLE;
    VkDescriptorPool descriptorPool_ = VK_NULL_HANDLE;
    VkDescriptorSet descriptorSet_ = VK_NULL_HANDLE;

    VkPipelineLayout pipelineLayout_ = VK_NULL_HANDLE;
    VkPipeline computePipeline_ = VK_NULL_HANDLE;
    VkShaderModule shaderModule_ = VK_NULL_HANDLE;

    VkCommandPool commandPool_ = VK_NULL_HANDLE;
    VkCommandBuffer commandBuffers_[2] = {VK_NULL_HANDLE, VK_NULL_HANDLE};
    VkFence fences_[2] = {VK_NULL_HANDLE, VK_NULL_HANDLE};
    uint32_t activeSlot_ = 0;

    BufferAllocation workBuffer_{};
    BufferAllocation resultBuffer_{};

    VulkanDeviceInfo deviceInfo_{};
    uint32_t workgroupSize_ = 256;
    bool initialized_ = false;
};

} // namespace vkhash
`,
  },
  {
    path: 'src/vulkan_backend.cpp',
    language: 'cpp',
    category: 'Vulkan GPU',
    summary: 'Complete Vulkan 1.2 headless compute pipeline, discrete GPU prioritization, SPIR-V loading, and fence-synced dispatch.',
    content: `#include "vulkan_backend.hpp"
#include "logger.hpp"

#include <algorithm>
#include <chrono>
#include <cstring>
#include <fstream>
#include <sstream>

namespace vkhash {

namespace {

const char* deviceTypeToString(VkPhysicalDeviceType type) {
    switch (type) {
        case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU:   return "Discrete GPU";
        case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: return "Integrated GPU";
        case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU:    return "Virtual GPU";
        case VK_PHYSICAL_DEVICE_TYPE_CPU:            return "Software Vulkan (CPU)";
        default:                                     return "Other";
    }
}

int scoreDeviceType(VkPhysicalDeviceType type) {
    switch (type) {
        case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU:   return 1000;
        case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: return 400;
        case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU:    return 200;
        case VK_PHYSICAL_DEVICE_TYPE_CPU:            return 50;
        default:                                     return 10;
    }
}

uint32_t findBestComputeQueueFamily(VkPhysicalDevice phys) {
    uint32_t count = 0;
    vkGetPhysicalDeviceQueueFamilyProperties(phys, &count, nullptr);
    std::vector<VkQueueFamilyProperties> families(count);
    vkGetPhysicalDeviceQueueFamilyProperties(phys, &count, families.data());

    // First preference: dedicated async compute queue (COMPUTE without GRAPHICS)
    for (uint32_t i = 0; i < count; ++i) {
        if ((families[i].queueFlags & VK_QUEUE_COMPUTE_BIT) &&
            !(families[i].queueFlags & VK_QUEUE_GRAPHICS_BIT)) {
            return i;
        }
    }
    // Second preference: any queue supporting VK_QUEUE_COMPUTE_BIT
    for (uint32_t i = 0; i < count; ++i) {
        if (families[i].queueFlags & VK_QUEUE_COMPUTE_BIT) {
            return i;
        }
    }
    return UINT32_MAX;
}

std::vector<uint32_t> readSpirvFile(const std::string& path) {
    std::ifstream file(path, std::ios::ate | std::ios::binary);
    if (!file.is_open()) {
        return {};
    }
    const std::streamsize byteSize = file.tellg();
    if (byteSize <= 0 || (byteSize % 4) != 0) {
        return {};
    }
    file.seekg(0, std::ios::beg);
    std::vector<uint32_t> words(static_cast<size_t>(byteSize / 4));
    file.read(reinterpret_cast<char*>(words.data()), byteSize);
    return words;
}

} // namespace

VulkanBackend::~VulkanBackend() {
    shutdown();
}

std::vector<VulkanDeviceInfo> VulkanBackend::enumerateDevices() {
    std::vector<VulkanDeviceInfo> devices;

    VkApplicationInfo appInfo{};
    appInfo.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    appInfo.pApplicationName = "vkhash";
    appInfo.applicationVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.pEngineName = "vkhash-compute";
    appInfo.engineVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.apiVersion = VK_API_VERSION_1_2;

    VkInstanceCreateInfo createInfo{};
    createInfo.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    createInfo.pApplicationInfo = &appInfo;

    VkInstance tempInstance = VK_NULL_HANDLE;
    if (vkCreateInstance(&createInfo, nullptr, &tempInstance) != VK_SUCCESS) {
        return devices;
    }

    uint32_t count = 0;
    vkEnumeratePhysicalDevices(tempInstance, &count, nullptr);
    std::vector<VkPhysicalDevice> physList(count);
    if (count > 0) {
        vkEnumeratePhysicalDevices(tempInstance, &count, physList.data());
    }

    for (uint32_t i = 0; i < count; ++i) {
        uint32_t qFamily = findBestComputeQueueFamily(physList[i]);
        if (qFamily == UINT32_MAX) continue;

        VkPhysicalDeviceProperties props{};
        vkGetPhysicalDeviceProperties(physList[i], &props);

        VkPhysicalDeviceMemoryProperties memProps{};
        vkGetPhysicalDeviceMemoryProperties(physList[i], &memProps);
        uint64_t vramBytes = 0;
        for (uint32_t h = 0; h < memProps.memoryHeapCount; ++h) {
            if (memProps.memoryHeaps[h].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) {
                vramBytes += memProps.memoryHeaps[h].size;
            }
        }

        VulkanDeviceInfo info{};
        info.index = i;
        info.name = props.deviceName;
        info.deviceType = props.deviceType;
        info.computeQueueFamily = qFamily;
        info.maxWorkgroupSizeX = props.limits.maxComputeWorkGroupSize[0];
        info.maxComputeWorkGroupCountX = props.limits.maxComputeWorkGroupCount[0];
        info.deviceLocalMemoryMB = vramBytes / (1024ULL * 1024ULL);
        devices.push_back(std::move(info));
    }

    vkDestroyInstance(tempInstance, nullptr);
    return devices;
}

bool VulkanBackend::initialize(const MinerConfig& config, const std::string& shaderSpvPath) {
    shutdown();
    workgroupSize_ = config.vulkanWorkgroupSize;
    const bool enableValidation = (config.logLevel == LogLevel::Trace);

    LOG_INFO("vk", "Initializing headless Vulkan 1.2 compute backend...");

    if (!createInstance(enableValidation)) return false;
    if (!selectPhysicalDevice(config.gpuIndex)) return false;

    workgroupSize_ = std::min(workgroupSize_, deviceInfo_.maxWorkgroupSizeX);
    if (workgroupSize_ == 0) workgroupSize_ = 256;

    if (!createLogicalDevice()) return false;
    if (!createBuffers()) return false;
    if (!createComputePipeline(shaderSpvPath, workgroupSize_)) return false;
    if (!createCommandResources()) return false;

    initialized_ = true;
    LOG_INFO("vk", "Vulkan compute pipeline ready on [" + deviceInfo_.name + "] (" +
                       deviceTypeToString(deviceInfo_.deviceType) + ", queueFamily=" +
                       std::to_string(deviceInfo_.computeQueueFamily) + ", workgroupSize=" +
                       std::to_string(workgroupSize_) + ")");
    return true;
}

bool VulkanBackend::createInstance(bool enableValidation) {
    VkApplicationInfo appInfo{};
    appInfo.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    appInfo.pApplicationName = "vkhash";
    appInfo.applicationVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.pEngineName = "vkhash-compute";
    appInfo.engineVersion = VK_MAKE_VERSION(1, 0, 0);
    appInfo.apiVersion = VK_API_VERSION_1_2;

    std::vector<const char*> layers;
    if (enableValidation) {
        uint32_t layerCount = 0;
        vkEnumerateInstanceLayerProperties(&layerCount, nullptr);
        std::vector<VkLayerProperties> available(layerCount);
        vkEnumerateInstanceLayerProperties(&layerCount, available.data());
        for (const auto& l : available) {
            if (std::strcmp(l.layerName, "VK_LAYER_KHRONOS_validation") == 0) {
                layers.push_back("VK_LAYER_KHRONOS_validation");
                LOG_DEBUG("vk", "Enabled VK_LAYER_KHRONOS_validation for trace diagnostics");
                break;
            }
        }
    }

    VkInstanceCreateInfo ci{};
    ci.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    ci.pApplicationInfo = &appInfo;
    ci.enabledLayerCount = static_cast<uint32_t>(layers.size());
    ci.ppEnabledLayerNames = layers.empty() ? nullptr : layers.data();

    VkResult res = vkCreateInstance(&ci, nullptr, &instance_);
    if (res != VK_SUCCESS) {
        LOG_ERROR("vk", "vkCreateInstance failed (VkResult=" + std::to_string(res) +
                            "). Ensure Linux Vulkan ICD drivers are installed.");
        return false;
    }
    return true;
}

bool VulkanBackend::selectPhysicalDevice(int requestedIndex) {
    uint32_t count = 0;
    vkEnumeratePhysicalDevices(instance_, &count, nullptr);
    if (count == 0) {
        LOG_ERROR("vk", "No Vulkan-capable physical GPUs found on this Linux host.");
        return false;
    }

    std::vector<VkPhysicalDevice> candidates(count);
    vkEnumeratePhysicalDevices(instance_, &count, candidates.data());

    int bestScore = -1;
    uint32_t chosenIdx = UINT32_MAX;

    for (uint32_t i = 0; i < count; ++i) {
        uint32_t qFamily = findBestComputeQueueFamily(candidates[i]);
        VkPhysicalDeviceProperties props{};
        vkGetPhysicalDeviceProperties(candidates[i], &props);

        LOG_DEBUG("vk", "Detected GPU #" + std::to_string(i) + ": " + props.deviceName +
                            " [" + deviceTypeToString(props.deviceType) + "] computeQueue=" +
                            (qFamily == UINT32_MAX ? "none" : std::to_string(qFamily)));

        if (qFamily == UINT32_MAX) continue;

        if (requestedIndex >= 0) {
            if (static_cast<uint32_t>(requestedIndex) == i) {
                chosenIdx = i;
                break;
            }
        } else {
            int score = scoreDeviceType(props.deviceType);
            if (score > bestScore) {
                bestScore = score;
                chosenIdx = i;
            }
        }
    }

    if (chosenIdx == UINT32_MAX) {
        LOG_ERROR("vk", "Requested Vulkan GPU index is unavailable or lacks compute queues.");
        return false;
    }

    physicalDevice_ = candidates[chosenIdx];
    VkPhysicalDeviceProperties props{};
    vkGetPhysicalDeviceProperties(physicalDevice_, &props);

    VkPhysicalDeviceMemoryProperties memProps{};
    vkGetPhysicalDeviceMemoryProperties(physicalDevice_, &memProps);
    uint64_t vramBytes = 0;
    for (uint32_t h = 0; h < memProps.memoryHeapCount; ++h) {
        if (memProps.memoryHeaps[h].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT) {
            vramBytes += memProps.memoryHeaps[h].size;
        }
    }

    deviceInfo_.index = chosenIdx;
    deviceInfo_.name = props.deviceName;
    deviceInfo_.deviceType = props.deviceType;
    deviceInfo_.computeQueueFamily = findBestComputeQueueFamily(physicalDevice_);
    deviceInfo_.maxWorkgroupSizeX = props.limits.maxComputeWorkGroupSize[0];
    deviceInfo_.maxComputeWorkGroupCountX = props.limits.maxComputeWorkGroupCount[0];
    deviceInfo_.deviceLocalMemoryMB = vramBytes / (1024ULL * 1024ULL);
    return true;
}

bool VulkanBackend::createLogicalDevice() {
    const float priority = 1.0f;
    VkDeviceQueueCreateInfo queueCi{};
    queueCi.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
    queueCi.queueFamilyIndex = deviceInfo_.computeQueueFamily;
    queueCi.queueCount = 1;
    queueCi.pQueuePriorities = &priority;

    VkDeviceCreateInfo devCi{};
    devCi.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
    devCi.queueCreateInfoCount = 1;
    devCi.pQueueCreateInfos = &queueCi;

    VkResult res = vkCreateDevice(physicalDevice_, &devCi, nullptr, &device_);
    if (res != VK_SUCCESS) {
        LOG_ERROR("vk", "vkCreateDevice failed (VkResult=" + std::to_string(res) + ")");
        return false;
    }

    vkGetDeviceQueue(device_, deviceInfo_.computeQueueFamily, 0, &computeQueue_);
    return true;
}

uint32_t VulkanBackend::findMemoryType(uint32_t typeFilter, VkMemoryPropertyFlags properties) const {
    VkPhysicalDeviceMemoryProperties memProps{};
    vkGetPhysicalDeviceMemoryProperties(physicalDevice_, &memProps);
    for (uint32_t i = 0; i < memProps.memoryTypeCount; ++i) {
        if ((typeFilter & (1u << i)) &&
            (memProps.memoryTypes[i].propertyFlags & properties) == properties) {
            return i;
        }
    }
    return UINT32_MAX;
}

bool VulkanBackend::allocateHostBuffer(VkDeviceSize size, VkBufferUsageFlags usage, BufferAllocation& out) {
    VkBufferCreateInfo bufCi{};
    bufCi.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
    bufCi.size = size;
    bufCi.usage = usage;
    bufCi.sharingMode = VK_SHARING_MODE_EXCLUSIVE;

    if (vkCreateBuffer(device_, &bufCi, nullptr, &out.buffer) != VK_SUCCESS) {
        LOG_ERROR("vk", "vkCreateBuffer failed");
        return false;
    }

    VkMemoryRequirements req{};
    vkGetBufferMemoryRequirements(device_, out.buffer, &req);

    uint32_t memType = findMemoryType(
        req.memoryTypeBits,
        VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
    if (memType == UINT32_MAX) {
        LOG_ERROR("vk", "Failed to locate host-visible coherent Vulkan memory type");
        return false;
    }

    VkMemoryAllocateInfo allocInfo{};
    allocInfo.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    allocInfo.allocationSize = req.size;
    allocInfo.memoryTypeIndex = memType;

    if (vkAllocateMemory(device_, &allocInfo, nullptr, &out.memory) != VK_SUCCESS) {
        LOG_ERROR("vk", "vkAllocateMemory failed");
        return false;
    }

    if (vkBindBufferMemory(device_, out.buffer, out.memory, 0) != VK_SUCCESS) {
        LOG_ERROR("vk", "vkBindBufferMemory failed");
        destroyBuffer(out);
        return false;
    }
    if (vkMapMemory(device_, out.memory, 0, size, 0, &out.mapped) != VK_SUCCESS || out.mapped == nullptr) {
        LOG_ERROR("vk", "vkMapMemory failed");
        destroyBuffer(out);
        return false;
    }
    out.size = size;
    return true;
}

bool VulkanBackend::createBuffers() {
    if (!allocateHostBuffer(sizeof(GpuWorkParams), VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, workBuffer_)) {
        return false;
    }
    if (!allocateHostBuffer(sizeof(GpuResultBuffer), VK_BUFFER_USAGE_STORAGE_BUFFER_BIT, resultBuffer_)) {
        return false;
    }
    std::memset(workBuffer_.mapped, 0, sizeof(GpuWorkParams));
    std::memset(resultBuffer_.mapped, 0, sizeof(GpuResultBuffer));
    LOG_DEBUG("vk", "Allocated storage buffers: work=" + std::to_string(sizeof(GpuWorkParams)) +
                        "B, result=" + std::to_string(sizeof(GpuResultBuffer)) + "B");
    return true;
}

bool VulkanBackend::createComputePipeline(const std::string& shaderSpvPath, uint32_t workgroupSize) {
    auto spirv = readSpirvFile(shaderSpvPath);
    if (spirv.empty()) {
        LOG_ERROR("vk", "Unable to load SPIR-V compute shader from: " + shaderSpvPath);
        return false;
    }

    VkShaderModuleCreateInfo smCi{};
    smCi.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
    smCi.codeSize = spirv.size() * sizeof(uint32_t);
    smCi.pCode = spirv.data();

    if (vkCreateShaderModule(device_, &smCi, nullptr, &shaderModule_) != VK_SUCCESS) {
        LOG_ERROR("vk", "vkCreateShaderModule failed for " + shaderSpvPath);
        return false;
    }

    VkDescriptorSetLayoutBinding bindings[2]{};
    bindings[0].binding = 0;
    bindings[0].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    bindings[0].descriptorCount = 1;
    bindings[0].stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;

    bindings[1].binding = 1;
    bindings[1].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    bindings[1].descriptorCount = 1;
    bindings[1].stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;

    VkDescriptorSetLayoutCreateInfo dslCi{};
    dslCi.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
    dslCi.bindingCount = 2;
    dslCi.pBindings = bindings;

    if (vkCreateDescriptorSetLayout(device_, &dslCi, nullptr, &descriptorSetLayout_) != VK_SUCCESS) {
        return false;
    }

    VkDescriptorPoolSize poolSize{};
    poolSize.type = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    poolSize.descriptorCount = 2;

    VkDescriptorPoolCreateInfo dpCi{};
    dpCi.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dpCi.maxSets = 1;
    dpCi.poolSizeCount = 1;
    dpCi.pPoolSizes = &poolSize;

    if (vkCreateDescriptorPool(device_, &dpCi, nullptr, &descriptorPool_) != VK_SUCCESS) {
        return false;
    }

    VkDescriptorSetAllocateInfo dsAi{};
    dsAi.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    dsAi.descriptorPool = descriptorPool_;
    dsAi.descriptorSetCount = 1;
    dsAi.pSetLayouts = &descriptorSetLayout_;

    if (vkAllocateDescriptorSets(device_, &dsAi, &descriptorSet_) != VK_SUCCESS) {
        return false;
    }

    VkDescriptorBufferInfo workInfo{workBuffer_.buffer, 0, sizeof(GpuWorkParams)};
    VkDescriptorBufferInfo resultInfo{resultBuffer_.buffer, 0, sizeof(GpuResultBuffer)};

    VkWriteDescriptorSet writes[2]{};
    writes[0].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[0].dstSet = descriptorSet_;
    writes[0].dstBinding = 0;
    writes[0].descriptorCount = 1;
    writes[0].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    writes[0].pBufferInfo = &workInfo;

    writes[1].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[1].dstSet = descriptorSet_;
    writes[1].dstBinding = 1;
    writes[1].descriptorCount = 1;
    writes[1].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    writes[1].pBufferInfo = &resultInfo;

    vkUpdateDescriptorSets(device_, 2, writes, 0, nullptr);

    VkPushConstantRange pushRange{};
    pushRange.stageFlags = VK_SHADER_STAGE_COMPUTE_BIT;
    pushRange.offset = 0;
    pushRange.size = sizeof(PushConstants);

    VkPipelineLayoutCreateInfo plCi{};
    plCi.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
    plCi.setLayoutCount = 1;
    plCi.pSetLayouts = &descriptorSetLayout_;
    plCi.pushConstantRangeCount = 1;
    plCi.pPushConstantRanges = &pushRange;

    if (vkCreatePipelineLayout(device_, &plCi, nullptr, &pipelineLayout_) != VK_SUCCESS) {
        return false;
    }

    // Bind specialization constant ID 0 to local_size_x
    VkSpecializationMapEntry specEntry{};
    specEntry.constantID = 0;
    specEntry.offset = 0;
    specEntry.size = sizeof(uint32_t);

    VkSpecializationInfo specInfo{};
    specInfo.mapEntryCount = 1;
    specInfo.pMapEntries = &specEntry;
    specInfo.dataSize = sizeof(uint32_t);
    specInfo.pData = &workgroupSize;

    VkPipelineShaderStageCreateInfo stageCi{};
    stageCi.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
    stageCi.stage = VK_SHADER_STAGE_COMPUTE_BIT;
    stageCi.module = shaderModule_;
    stageCi.pName = "main";
    stageCi.pSpecializationInfo = &specInfo;

    VkComputePipelineCreateInfo pipeCi{};
    pipeCi.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
    pipeCi.stage = stageCi;
    pipeCi.layout = pipelineLayout_;

    if (vkCreateComputePipelines(device_, VK_NULL_HANDLE, 1, &pipeCi, nullptr, &computePipeline_) != VK_SUCCESS) {
        LOG_ERROR("vk", "vkCreateComputePipelines failed");
        return false;
    }

    LOG_DEBUG("vk", "Loaded SPIR-V (" + std::to_string(spirv.size() * 4) +
                        " bytes) and compiled Vulkan compute pipeline");
    return true;
}

bool VulkanBackend::createCommandResources() {
    VkCommandPoolCreateInfo poolCi{};
    poolCi.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    poolCi.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT;
    poolCi.queueFamilyIndex = deviceInfo_.computeQueueFamily;

    if (vkCreateCommandPool(device_, &poolCi, nullptr, &commandPool_) != VK_SUCCESS) {
        return false;
    }

    VkCommandBufferAllocateInfo cbAi{};
    cbAi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    cbAi.commandPool = commandPool_;
    cbAi.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    cbAi.commandBufferCount = 2;

    if (vkAllocateCommandBuffers(device_, &cbAi, commandBuffers_) != VK_SUCCESS) {
        return false;
    }

    VkFenceCreateInfo fenceCi{};
    fenceCi.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
    fenceCi.flags = VK_FENCE_CREATE_SIGNALED_BIT;

    for (int i = 0; i < 2; ++i) {
        if (vkCreateFence(device_, &fenceCi, nullptr, &fences_[i]) != VK_SUCCESS) {
            return false;
        }
    }
    return true;
}

bool VulkanBackend::uploadWork(const PreparedWork& work) {
    if (!initialized_) return false;
    auto* dst = static_cast<GpuWorkParams*>(workBuffer_.mapped);
    std::memcpy(dst->midstate, work.midstate.data(), sizeof(dst->midstate));
    std::memcpy(dst->tail, work.tailWords.data(), sizeof(dst->tail));
    std::memcpy(dst->target, work.targetWords.data(), sizeof(dst->target));
    LOG_DEBUG("vk", "Uploaded midstate and 256-bit target to GPU WorkBuffer");
    return true;
}

bool VulkanBackend::dispatchBatch(uint32_t nonceBase, uint32_t batchSize, DispatchResult& outResult) {
    if (!initialized_ || batchSize == 0) return false;

    const auto t0 = std::chrono::steady_clock::now();

    auto* resBuf = static_cast<GpuResultBuffer*>(resultBuffer_.mapped);
    resBuf->foundCount = 0;

    VkCommandBuffer cmd = commandBuffers_[activeSlot_];
    VkFence fence = fences_[activeSlot_];
    activeSlot_ ^= 1u;

    vkWaitForFences(device_, 1, &fence, VK_TRUE, UINT64_MAX);
    vkResetFences(device_, 1, &fence);
    vkResetCommandBuffer(cmd, 0);

    VkCommandBufferBeginInfo beginInfo{};
    beginInfo.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    beginInfo.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vkBeginCommandBuffer(cmd, &beginInfo);

    vkCmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, computePipeline_);
    vkCmdBindDescriptorSets(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipelineLayout_, 0, 1, &descriptorSet_, 0, nullptr);

    const uint64_t maxNoncesByDevice =
        static_cast<uint64_t>(deviceInfo_.maxComputeWorkGroupCountX) * workgroupSize_;
    const uint32_t clampedBatch = static_cast<uint32_t>(
        std::min<uint64_t>(batchSize, std::min<uint64_t>(maxNoncesByDevice, UINT32_MAX)));

    PushConstants pc{nonceBase, clampedBatch};
    vkCmdPushConstants(cmd, pipelineLayout_, VK_SHADER_STAGE_COMPUTE_BIT, 0, sizeof(PushConstants), &pc);

    const uint32_t groupCountX = (clampedBatch + workgroupSize_ - 1u) / workgroupSize_;
    vkCmdDispatch(cmd, groupCountX, 1, 1);

    // Ensure shader writes to ResultBuffer are visible to the host after fence completion
    VkMemoryBarrier barrier{};
    barrier.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
    barrier.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
    barrier.dstAccessMask = VK_ACCESS_HOST_READ_BIT;
    vkCmdPipelineBarrier(
        cmd,
        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
        VK_PIPELINE_STAGE_HOST_BIT,
        0, 1, &barrier, 0, nullptr, 0, nullptr);

    vkEndCommandBuffer(cmd);

    VkSubmitInfo submit{};
    submit.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    submit.commandBufferCount = 1;
    submit.pCommandBuffers = &cmd;

    VkResult submitRes = vkQueueSubmit(computeQueue_, 1, &submit, fence);
    if (submitRes != VK_SUCCESS) {
        LOG_ERROR("vk", "vkQueueSubmit failed (VkResult=" + std::to_string(submitRes) + ")");
        return false;
    }

    vkWaitForFences(device_, 1, &fence, VK_TRUE, UINT64_MAX);

    const auto t1 = std::chrono::steady_clock::now();
    outResult.hashesComputed = clampedBatch;
    outResult.elapsedMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
    outResult.candidateNonces.clear();

    const uint32_t count = std::min(resBuf->foundCount, 64u);
    for (uint32_t i = 0; i < count; ++i) {
        outResult.candidateNonces.push_back(resBuf->foundNonces[i]);
    }

    LOG_TRACE("vk", "Dispatched " + std::to_string(groupCountX) + "x" + std::to_string(workgroupSize_) +
                        " threads (nonceBase=0x" + toHex32(nonceBase) + ") in " +
                        std::to_string(outResult.elapsedMs) + " ms");
    return true;
}

void VulkanBackend::destroyBuffer(BufferAllocation& alloc) {
    if (alloc.mapped && device_ != VK_NULL_HANDLE) {
        vkUnmapMemory(device_, alloc.memory);
        alloc.mapped = nullptr;
    }
    if (alloc.buffer != VK_NULL_HANDLE) {
        vkDestroyBuffer(device_, alloc.buffer, nullptr);
        alloc.buffer = VK_NULL_HANDLE;
    }
    if (alloc.memory != VK_NULL_HANDLE) {
        vkFreeMemory(device_, alloc.memory, nullptr);
        alloc.memory = VK_NULL_HANDLE;
    }
}

void VulkanBackend::shutdown() {
    if (device_ != VK_NULL_HANDLE) {
        vkDeviceWaitIdle(device_);
        for (int i = 0; i < 2; ++i) {
            if (fences_[i] != VK_NULL_HANDLE) {
                vkDestroyFence(device_, fences_[i], nullptr);
                fences_[i] = VK_NULL_HANDLE;
            }
        }
        if (commandPool_ != VK_NULL_HANDLE) {
            vkDestroyCommandPool(device_, commandPool_, nullptr);
            commandPool_ = VK_NULL_HANDLE;
        }
        if (computePipeline_ != VK_NULL_HANDLE) {
            vkDestroyPipeline(device_, computePipeline_, nullptr);
            computePipeline_ = VK_NULL_HANDLE;
        }
        if (pipelineLayout_ != VK_NULL_HANDLE) {
            vkDestroyPipelineLayout(device_, pipelineLayout_, nullptr);
            pipelineLayout_ = VK_NULL_HANDLE;
        }
        if (descriptorPool_ != VK_NULL_HANDLE) {
            vkDestroyDescriptorPool(device_, descriptorPool_, nullptr);
            descriptorPool_ = VK_NULL_HANDLE;
        }
        if (descriptorSetLayout_ != VK_NULL_HANDLE) {
            vkDestroyDescriptorSetLayout(device_, descriptorSetLayout_, nullptr);
            descriptorSetLayout_ = VK_NULL_HANDLE;
        }
        if (shaderModule_ != VK_NULL_HANDLE) {
            vkDestroyShaderModule(device_, shaderModule_, nullptr);
            shaderModule_ = VK_NULL_HANDLE;
        }
        destroyBuffer(workBuffer_);
        destroyBuffer(resultBuffer_);
        vkDestroyDevice(device_, nullptr);
        device_ = VK_NULL_HANDLE;
    }
    if (instance_ != VK_NULL_HANDLE) {
        vkDestroyInstance(instance_, nullptr);
        instance_ = VK_NULL_HANDLE;
    }
    initialized_ = false;
}

} // namespace vkhash
`,
  },
];
