import React, { useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import { shellEscapeArg } from '../utils/shellEscape';

interface LinuxBuildGuideViewProps {
  payoutAddress: string;
  onDownloadArchive: () => void;
}

type DistroKey = 'ubuntu' | 'arch' | 'fedora';

const DISTROS: Record<
  DistroKey,
  {
    label: string;
    installCmd: string;
    icdNote: string;
  }
> = {
  ubuntu: {
    label: 'Ubuntu / Debian',
    installCmd:
      'sudo apt update && sudo apt install -y build-essential cmake libvulkan-dev glslang-tools vulkan-tools',
    icdNote:
      'For AMD/Intel GPUs also install mesa-vulkan-drivers. For NVIDIA GPUs ensure nvidia-driver-550+ is active.',
  },
  arch: {
    label: 'Arch Linux',
    installCmd:
      'sudo pacman -S --needed base-devel cmake vulkan-headers vulkan-icd-loader glslang vulkan-tools',
    icdNote:
      'Install vulkan-radeon (AMD), vulkan-intel (Intel), or nvidia-utils (NVIDIA) for your local GPU ICD.',
  },
  fedora: {
    label: 'Fedora / RHEL',
    installCmd:
      'sudo dnf install -y gcc-c++ cmake vulkan-loader-devel vulkan-headers glslang vulkan-tools',
    icdNote:
      'Install mesa-vulkan-drivers for AMD/Intel GPUs or akmod-nvidia from RPM Fusion for NVIDIA GPUs.',
  },
};

export const LinuxBuildGuideView: React.FC<LinuxBuildGuideViewProps> = ({
  payoutAddress,
  onDownloadArchive,
}) => {
  const [distro, setDistro] = useState<DistroKey>('ubuntu');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const addr = payoutAddress.trim()
    ? shellEscapeArg(payoutAddress.trim())
    : 'bc1qYOUR_LOCAL_VKHASH_WALLET_ADDRESS';

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  };

  const extractAndBuild = `tar -xvf vkhash-linux-cpp.tar
cd vkhash
chmod +x scripts/build_linux.sh
./scripts/build_linux.sh`;

  const verifyVulkan = `# Confirm Linux Vulkan compute ICD sees your local GPUs
vulkaninfo --summary

# Verify Bitcoin Genesis Block #0 digest and enumerate Vulkan compute queues
./build/vkhash --verify-genesis
./build/vkhash --list-devices

# Generate your own 100% local Bitcoin Mainnet Bech32 payout wallet (chmod 0600)
./build/vkhash --create-wallet --network mainnet --wallet-out ./wallet.json`;

  const prunedBitcoindSetup = `# Start Bitcoin Core in pruned mode (~550 MB disk, keeps active UTXO set & chain tip)
bitcoind -prune=550 -server=1 -rpcbind=127.0.0.1 -rpcallowip=127.0.0.1 -daemon

# Wait until verificationprogress reaches ~1.0 (synced to live chain tip)
bitcoin-cli getblockchaininfo | grep -E "blocks|headers|verificationprogress"

# Launch vkhash in real Solo Bitcoin Core RPC mode (auto-reads ~/.bitcoin/.cookie)
./build/vkhash \\
  --mode solo-rpc \\
  --backend hybrid \\
  --gpus all \\
  --rpc-host 127.0.0.1 \\
  --rpc-port 8332 \\
  --payout-address ${addr} \\
  --log-level debug \\
  --log-file ./vkhash_solo.log \\
  --shader ./build/shaders/sha256d.comp.spv`;

  const stratumPoolLaunch = `# Or mine real Bitcoin via any Stratum v1 pool (Solo CKPool or pooled payout)
./build/vkhash \\
  --mode stratum \\
  --backend hybrid \\
  --gpus all \\
  --pool-url solo.ckpool.org:3333 \\
  --payout-address ${addr} \\
  --log-level debug \\
  --shader ./build/shaders/sha256d.comp.spv`;

  const renderCommandBlock = (id: string, title: string, cmd: string) => (
    <div className="border border-slate-800 rounded-lg bg-[#0D131F] overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-800 bg-[#111827]">
        <span className="text-xs font-medium text-slate-300">{title}</span>
        <button
          type="button"
          onClick={() => copyText(id, cmd)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 hover:text-amber-300 transition-colors cursor-pointer"
        >
          {copiedId === id ? (
            <Check className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
          <span>{copiedId === id ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
        {cmd}
      </pre>
    </div>
  );

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            Native Linux Build &amp; Real Bitcoin Mining Setup
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Compile the C++20 binary and SPIR-V compute shader on Linux with zero third-party network or crypto libraries, then mine live Bitcoin blocks via pruned <code className="text-slate-300">bitcoind</code> or Stratum v1.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadArchive}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Download vkhash-linux-cpp.tar</span>
        </button>
      </div>

      {/* Step 1: Distro dependencies */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              01. Install Linux C++20 Toolchain &amp; Vulkan SDK Headers
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">{DISTROS[distro].icdNote}</p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0E1420] border border-slate-800">
            {(Object.keys(DISTROS) as DistroKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setDistro(key)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  distro === key
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {DISTROS[key].label}
              </button>
            ))}
          </div>
        </div>

        {renderCommandBlock(
          'deps',
          `${DISTROS[distro].label} packages`,
          DISTROS[distro].installCmd,
        )}
      </section>

      {/* Step 2: Extract & compile */}
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            02. Extract Archive, Compile SPIR-V Shader &amp; Build Release Binary
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            CMake compiles <code className="text-slate-300">shaders/sha256d.comp</code> into SPIR-V via <code className="text-slate-300">glslc</code> or <code className="text-slate-300">glslangValidator</code> and builds C++20 with <code className="text-slate-300">-O3 -march=native -flto</code>.
          </p>
        </div>
        {renderCommandBlock('build', 'Extract and build on Linux', extractAndBuild)}
      </section>

      {/* Step 3: Verify Vulkan, Genesis & Wallet */}
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            03. Verify Vulkan GPUs, Genesis #0 Digest &amp; Create Payout Wallet
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Confirms your headless Vulkan compute queues are active, checks SHA-256d against Bitcoin Block #0, and generates a local Bech32 <code className="text-slate-300">bc1q...</code> payout wallet via Linux <code className="text-slate-300">getrandom(2)</code>.
          </p>
        </div>
        {renderCommandBlock('verify', 'Hardware self-test & wallet creation', verifyVulkan)}
      </section>

      {/* Step 4: Solo Bitcoin Core RPC */}
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            04. Mine Real Bitcoin Solo via Pruned Bitcoin Core (bitcoind -prune=550)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Keeps only ~550 MB of recent blocks on disk while validating the live chain tip. <code className="text-slate-300">vkhash</code> fetches live <code className="text-slate-300">getblocktemplate</code> (SegWit), builds your BIP-34/BIP-141 coinbase paying 100% of the reward to your wallet, polls for new tips every 500ms, and calls <code className="text-slate-300">submitblock</code> immediately on a hit.
          </p>
        </div>
        {renderCommandBlock('solo', 'Pruned bitcoind + vkhash Solo RPC', prunedBitcoindSetup)}
      </section>

      {/* Step 5: Stratum v1 Pool */}
      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            05. Alternative: Mine Real Bitcoin via Stratum v1 Pool (Zero Node Sync)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Skip syncing <code className="text-slate-300">bitcoind</code> and connect directly to a Solo Stratum host (like <code className="text-slate-300">solo.ckpool.org:3333</code>) or a pooled-payout Stratum v1 server with automatic BIP-320 version-rolling negotiation.
          </p>
        </div>
        {renderCommandBlock('stratum', 'Stratum v1 live pool mining', stratumPoolLaunch)}
      </section>

      {/* Headless server note */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] p-4">
        <div className="flex items-start gap-3">
          <Terminal className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
          <div className="text-xs text-slate-300 space-y-1">
            <p className="font-semibold text-slate-100">
              Headless Linux &amp; Zero-Bloat Binary Footprint
            </p>
            <p className="text-slate-400 leading-relaxed">
              <code className="text-slate-200">VulkanBackend</code> creates a pure compute <code className="text-slate-200">VkInstance</code> with zero windowing extensions (<code className="text-slate-200">VK_KHR_surface</code> is never requested), allowing execution over SSH or headless compute servers. Both <code className="text-slate-200">bitcoin_rpc.cpp</code> and <code className="text-slate-200">stratum_client.cpp</code> use raw Linux POSIX sockets, so <code className="text-slate-200">ldd ./build/vkhash</code> links only <code className="text-slate-200">libvulkan.so.1</code>, <code className="text-slate-200">libstdc++</code>, and <code className="text-slate-200">libc</code>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
