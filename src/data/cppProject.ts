import { CORE_PROJECT_FILES } from './cppProjectCore';
import { MINING_NET_PROJECT_FILES } from './cppProjectMiningNet';
import { OPTIMIZER_PROJECT_FILES } from './cppProjectOptimizer';
import { VULKAN_PROJECT_FILES, type ProjectFile } from './cppProjectVulkan';
import { WALLET_PROJECT_FILES } from './cppProjectWallet';

export type { ProjectFile };

// Ordered logically for developer exploration: Vulkan GPU & Auto-Tuner, Bitcoin RPC/Stratum, Wallet, Core C++, CLI/Engine, Build & Docs
export const CPP_PROJECT_FILES: ProjectFile[] = [
  ...VULKAN_PROJECT_FILES,
  ...OPTIMIZER_PROJECT_FILES,
  ...MINING_NET_PROJECT_FILES,
  ...WALLET_PROJECT_FILES,
  ...CORE_PROJECT_FILES,
];

export const PROJECT_STATS = {
  totalFiles: CPP_PROJECT_FILES.length,
  totalLines: CPP_PROJECT_FILES.reduce((sum, f) => sum + f.content.split('\n').length, 0),
  externalDeps: 'Vulkan + pthreads only (zero libcurl / OpenSSL)',
};
