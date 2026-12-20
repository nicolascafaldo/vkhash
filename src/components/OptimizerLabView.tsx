import React, { useMemo, useState } from 'react';
import { Check, Copy, Cpu, Gauge, Info, Layers, Play } from 'lucide-react';
import type { LocalMinerRunConfig } from '../engine/localMinerController';
import { shellEscapeArg } from '../utils/shellEscape';
import type { MiningConnectionSettings } from './CliBuilderView';

export interface RigOptimizationSettings {
  gpuSelection: string; // "all" | "0,1" | "auto"
  numaAware: boolean;
  versionRolling: boolean;
  autoTune: boolean;
}

interface OptimizerLabViewProps {
  config: LocalMinerRunConfig;
  rigSettings: RigOptimizationSettings;
  connection: MiningConnectionSettings;
  payoutAddress: string;
  onChangeConfig: (next: LocalMinerRunConfig) => void;
  onChangeRigSettings: (next: RigOptimizationSettings) => void;
  onLaunchOptimized: (cfg: LocalMinerRunConfig) => void;
}

type RateUnit = 'MH/s' | 'GH/s' | 'TH/s';
type OddsMode = 'local' | 'mainnet';

const RIG_PRESETS = [
  {
    id: 'dual-gpu-dual-cpu',
    name: 'Dual GPU + Dual-CPU NUMA Workstation',
    detail: '2x Discrete Vulkan GPUs + Dual-Socket EPYC/Xeon Hybrid',
    backend: 'hybrid' as const,
    gpuSelection: 'all',
    workgroupSize: 256,
    batchSize: 8388608,
    sampleRate: 950,
    sampleUnit: 'MH/s' as RateUnit,
  },
  {
    id: 'dual-gpu-vulkan',
    name: 'Dual Discrete GPU (Vulkan Only)',
    detail: '2x Vulkan GPUs with 2 dedicated feeder cores, zero CPU heat',
    backend: 'vulkan' as const,
    gpuSelection: '0,1',
    workgroupSize: 256,
    batchSize: 8388608,
    sampleRate: 880,
    sampleUnit: 'MH/s' as RateUnit,
  },
  {
    id: 'single-gpu-hybrid',
    name: 'Single GPU + Multi-Thread CPU Hybrid',
    detail: '1x Vulkan GPU + remaining logical CPU cores',
    backend: 'hybrid' as const,
    gpuSelection: 'auto',
    workgroupSize: 256,
    batchSize: 4194304,
    sampleRate: 460,
    sampleUnit: 'MH/s' as RateUnit,
  },
  {
    id: 'asic-comparison',
    name: 'Reference ASIC Solo Comparison',
    detail: 'Compare against a 200 TH/s SHA-256d ASIC on Bitcoin Mainnet',
    backend: 'vulkan' as const,
    gpuSelection: 'all',
    workgroupSize: 256,
    batchSize: 16777216,
    sampleRate: 200,
    sampleUnit: 'TH/s' as RateUnit,
  },
];

function formatDurationHuman(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 1) return `${(seconds * 1000).toFixed(1)} ms`;
  if (seconds < 60) return `${seconds.toFixed(1)} sec`;
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)} min`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} hours`;
  const days = seconds / 86400;
  if (days < 365.25) return `${days.toFixed(1)} days`;
  const years = days / 365.25;
  if (years < 1000) return `${years.toFixed(1)} years`;
  if (years < 1e6) return `${(years / 1e3).toFixed(1)}k years`;
  return `${years.toExponential(2)} years`;
}

export const OptimizerLabView: React.FC<OptimizerLabViewProps> = ({
  config,
  rigSettings,
  connection,
  payoutAddress,
  onChangeConfig,
  onChangeRigSettings,
  onLaunchOptimized,
}) => {
  const [rateValue, setRateValue] = useState<number>(950);
  const [rateUnit, setRateUnit] = useState<RateUnit>('MH/s');
  const [oddsMode, setOddsMode] = useState<OddsMode>('mainnet');
  const [networkEhps, setNetworkEhps] = useState<number>(800); // ~800 EH/s Bitcoin Mainnet reference
  const [customBits, setCustomBits] = useState<number>(config.difficultyBits);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const hashesPerSecond = useMemo(() => {
    const mult = rateUnit === 'TH/s' ? 1e12 : rateUnit === 'GH/s' ? 1e9 : 1e6;
    return Math.max(1, rateValue) * mult;
  }, [rateValue, rateUnit]);

  const oddsStats = useMemo(() => {
    const nonceExhaustSec = 4294967296 / hashesPerSecond;
    if (oddsMode === 'local') {
      const expectedHashes = Math.pow(2, customBits);
      const expectedSec = expectedHashes / hashesPerSecond;
      const dailyExpected = 86400 / expectedSec;
      const dailyProbPct = (1 - Math.exp(-dailyExpected)) * 100;
      return {
        nonceExhaustSec,
        expectedSec,
        dailyProbLabel:
          dailyExpected >= 1
            ? `${dailyExpected.toFixed(1)} blocks / day`
            : `${dailyProbPct.toPrecision(3)}% / day`,
        shareNote: `Local target: 2^${customBits} expected hashes per valid solution`,
      };
    }

    // Bitcoin Mainnet: ~144 blocks/day split proportionally by (rigHps / networkHps)
    const networkHps = Math.max(1, networkEhps) * 1e18;
    const shareOfNetwork = hashesPerSecond / networkHps;
    const expectedBlocksPerDay = 144 * shareOfNetwork;
    const expectedSec = expectedBlocksPerDay > 0 ? 86400 / expectedBlocksPerDay : Infinity;
    const dailyProb = 1 - Math.exp(-expectedBlocksPerDay);
    return {
      nonceExhaustSec,
      expectedSec,
      dailyProbLabel:
        dailyProb >= 0.0001
          ? `${(dailyProb * 100).toFixed(4)}% / day`
          : `1 in ${Math.round(1 / Math.max(1e-18, dailyProb)).toLocaleString()} / day`,
      shareNote: `Mainnet reference: ${networkEhps} EH/s total network hashrate (~144 blocks/day)`,
    };
  }, [hashesPerSecond, oddsMode, customBits, networkEhps]);

  const linuxRigCmd = useMemo(() => {
    const parts = ['./build/vkhash'];
    parts.push(`--mode ${connection.miningMode}`);
    parts.push(`--backend ${config.backend}`);
    if (config.backend !== 'cpu') {
      parts.push(`--gpus ${shellEscapeArg(rigSettings.gpuSelection)}`);
      parts.push(`--workgroup-size ${config.workgroupSize}`);
      parts.push(`--batch-size ${config.batchSize}`);
      parts.push('--shader ./build/shaders/sha256d.comp.spv');
      if (!rigSettings.autoTune) parts.push('--no-auto-tune');
    }
    if (!rigSettings.numaAware) parts.push('--no-numa');
    if (!rigSettings.versionRolling) parts.push('--no-version-rolling');
    if (connection.miningMode === 'solo-rpc') {
      parts.push(`--rpc-host ${shellEscapeArg(connection.rpcHost.trim() || '127.0.0.1')}`);
      parts.push(`--rpc-port ${connection.rpcPort || 8332}`);
      parts.push(
        `--payout-address ${
          payoutAddress.trim() ? shellEscapeArg(payoutAddress.trim()) : '<YOUR_BC1Q_ADDRESS>'
        }`,
      );
    } else if (connection.miningMode === 'stratum') {
      parts.push(
        `--pool-url ${shellEscapeArg(connection.poolUrl.trim() || 'solo.ckpool.org:3333')}`,
      );
      parts.push(
        `--payout-address ${
          payoutAddress.trim() ? shellEscapeArg(payoutAddress.trim()) : '<YOUR_BC1Q_ADDRESS>'
        }`,
      );
    } else {
      parts.push(`--difficulty-bits ${config.difficultyBits}`);
      if (payoutAddress.trim()) parts.push(`--payout-address ${shellEscapeArg(payoutAddress.trim())}`);
    }
    parts.push(`--log-level ${config.logLevel.toLowerCase()}`);
    return parts.join(' \\\n  ');
  }, [config, rigSettings, connection, payoutAddress]);

  const linuxTuningCommands = `# 1. Lock Linux CPU governor to maximum clock across all NUMA sockets
sudo cpupower frequency-set -g performance

# 2. Keep NVIDIA GPUs initialized in headless persistence mode (if using NVIDIA)
sudo nvidia-smi -pm 1

# 3. Lock AMD GPU compute clocks to high profile (if using AMD RADV/AMDGPU)
echo high | sudo tee /sys/class/drm/card*/device/power_dpm_force_performance_level

# 4. Verify dual-CPU NUMA topology & PCIe GPU locality before launching vkhash
lscpu | grep -E "Model name|Socket|NUMA|Flags" | head -n 6
vulkaninfo --summary`;

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard errors
    }
  };

  const edgeCases = [
    {
      title: '32-Bit Nonce Exhaustion (Duplicate Work Trap)',
      problem:
        'A dual-GPU rig at 900 MH/s scans all 4.29 billion 32-bit nonces in 4.8 seconds. Simply wrapping nonce back to 0 re-hashes identical inputs forever.',
      solution:
        'vkhash automatically rolls BIP-320 version bits (0x1fffe000, 65,536 states = 281 trillion unique hashes per second) and increments nTime on full wrap.',
      active: rigSettings.versionRolling,
    },
    {
      title: 'Dual / Multi-GPU Scaling Without PCIe Contention',
      problem:
        'Sharing a single host thread across 2+ GPUs starves one GPU while waiting on another VkFence.',
      solution:
        'Engaging --gpus all spawns an independent VkDevice, double-buffered fences, and a dedicated NUMA-pinned host feeder thread for every discrete GPU.',
      active: rigSettings.gpuSelection !== 'auto',
    },
    {
      title: 'Dual-CPU NUMA Cross-Socket Cache Stalls',
      problem:
        'Default OS scheduling migrates worker threads across CPU sockets on dual EPYC/Xeon motherboards, thrashing L3 caches and hurting SHA-256 throughput.',
      solution:
        'vkhash parses /sys/devices/system/node/node*/cpulist, interleaves workers evenly across NUMA nodes, and isolates GPU feeder cores from CPU hashers.',
      active: rigSettings.numaAware,
    },
    {
      title: 'Linux GPU Watchdog (DRM TDR) Resets & Thermal Throttling',
      problem:
        'Dispatching huge static Vulkan batches (>500ms) triggers Linux kernel GPU hang recovery or drops efficiency when cards heat up.',
      solution:
        'Embedded local UCB1 VulkanAutoTuner profiles batch sizes per GPU, locks onto peak MH/s under a 120ms latency ceiling, and steps down automatically if thermals spike.',
      active: rigSettings.autoTune,
    },
    {
      title: 'Inner-Loop Waste & CPU Verification Safety',
      problem:
        'Re-hashing bytes 0..63 on every nonce doubles SHA-256 work, while unverified GPU memory reads can produce false-positive shares.',
      solution:
        'Precomputed 64-byte midstate cuts Pass 1 in half; GLSL uses 1-branch MSB fast-reject; every GPU candidate nonce is independently re-verified on CPU before submitblock.',
      active: true,
    },
    {
      title: 'Stale Chain Tip Race (Orphaned Block Prevention)',
      problem:
        'Continuing to hash an old block template after another miner publishes a new Bitcoin block wastes 100% of subsequent hashes.',
      solution:
        'In --mode solo-rpc, a background tip watcher polls getbestblockhash every 500ms and atomically hot-swaps GPU/CPU work mid-run via updateWork().',
      active: connection.miningMode !== 'local',
    },
  ];

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Honest Cryptographic Reality Panel */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] p-5">
        <div className="flex items-start gap-3">
          <Info className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-2">
            <h2 className="text-base font-semibold text-slate-100">
              Honest Cryptographic Reality: Can AI Predict or Crack Bitcoin Blocks?
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-4xl">
              <strong className="text-slate-100">No — and any tool claiming an AI can pinpoint where a winning Bitcoin nonce lives is misleading you.</strong>{' '}
              Bitcoin uses double SHA-256 (SHA-256d), which exhibits strict cryptographic avalanche: flipping a single bit in the nonce randomizes all 256 output bits uniformly. Every untried nonce has the exact same independent probability of meeting target difficulty, regardless of neural networks or search order.
            </p>
            <p className="text-xs text-slate-400 leading-relaxed max-w-4xl">
              <strong className="text-slate-200">Where real advantage actually lives:</strong> maximizing true verified hashes per second per watt with zero wasted/duplicate nonces. That is why <code className="text-amber-300">vkhash</code> embeds a <strong className="text-slate-200">local UCB1 Vulkan Auto-Tuner</strong> (real runtime hardware optimization, zero network calls), <strong className="text-slate-200">Multi-GPU dispatch</strong>, <strong className="text-slate-200">Dual-CPU Linux NUMA pinning</strong>, <strong className="text-slate-200">BIP-320 version rolling</strong>, and <strong className="text-slate-200">64-byte midstate + MSB fast-reject</strong>.
            </p>
          </div>
        </div>
      </div>

      {/* Rig Presets */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">
            01. Hardware Topology Profiles (Dual-GPU / Dual-CPU Builds)
          </h3>
          <span className="text-xs text-slate-500">
            Click a profile to tune flags and simulate odds
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {RIG_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                onChangeConfig({
                  ...config,
                  backend: preset.backend,
                  workgroupSize: preset.workgroupSize,
                  batchSize: preset.batchSize,
                });
                onChangeRigSettings({
                  ...rigSettings,
                  gpuSelection: preset.gpuSelection,
                  numaAware: true,
                  versionRolling: true,
                  autoTune: true,
                });
                setRateValue(preset.sampleRate);
                setRateUnit(preset.sampleUnit);
              }}
              className="text-left p-4 rounded-lg border border-slate-800 bg-[#111827] hover:border-amber-500/50 hover:bg-[#151D2E] transition-colors cursor-pointer"
            >
              <div className="text-xs font-semibold text-slate-100">{preset.name}</div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{preset.detail}</p>
              <div className="mt-2.5 text-[11px] font-mono tabular-nums text-amber-300">
                ~{preset.sampleRate} {preset.sampleUnit} · --gpus {preset.gpuSelection}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Split: Rig Edge-Case Controls + Live Odds & Nonce-Exhaustion Calculator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Rig Optimization Toggles & Generated Command */}
        <div className="lg:col-span-6 border border-slate-800 rounded-lg bg-[#111827] divide-y divide-slate-800">
          <div className="px-4 py-3 bg-[#0E1420] flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Layers className="w-3.5 h-3.5 text-amber-400" />
              <span>Multi-GPU &amp; Dual-CPU Engine Controls</span>
            </span>
          </div>

          <div className="p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-medium text-slate-200">Vulkan GPU Selection (--gpus)</div>
                <div className="text-[11px] text-slate-500">
                  Engage all discrete GPUs concurrently or specify comma-separated indices
                </div>
              </div>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-slate-800">
                {[
                  { id: 'all', label: 'All GPUs' },
                  { id: '0,1', label: 'Dual (0,1)' },
                  { id: 'auto', label: 'Single Best' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onChangeRigSettings({ ...rigSettings, gpuSelection: opt.id })
                    }
                    className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                      rigSettings.gpuSelection === opt.id
                        ? 'bg-slate-800 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-slate-200">
                  BIP-320 Version Rolling + nTime Rollover
                </div>
                <div className="text-[11px] text-slate-500">
                  Automatically mutates header version bits before 2^32 wraparound so zero hashes are duplicated
                </div>
              </div>
              <input
                type="checkbox"
                checked={rigSettings.versionRolling}
                onChange={(e) =>
                  onChangeRigSettings({ ...rigSettings, versionRolling: e.target.checked })
                }
                className="mt-1 accent-amber-500"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-slate-200">
                  Local UCB1 Vulkan Auto-Tuner
                </div>
                <div className="text-[11px] text-slate-500">
                  Finds optimal batchSize per GPU under a 120ms latency cap to prevent Linux TDR timeouts
                </div>
              </div>
              <input
                type="checkbox"
                checked={rigSettings.autoTune}
                onChange={(e) =>
                  onChangeRigSettings({ ...rigSettings, autoTune: e.target.checked })
                }
                className="mt-1 accent-amber-500"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <div className="font-medium text-slate-200">
                  Dual-CPU Linux NUMA Topology Pinning
                </div>
                <div className="text-[11px] text-slate-500">
                  Interleaves CPU workers across /sys/devices/system/node sockets and isolates GPU feeder cores
                </div>
              </div>
              <input
                type="checkbox"
                checked={rigSettings.numaAware}
                onChange={(e) =>
                  onChangeRigSettings({ ...rigSettings, numaAware: e.target.checked })
                }
                className="mt-1 accent-amber-500"
              />
            </label>
          </div>

          <div className="p-4 bg-[#0D131F] space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Optimized Linux Invocation</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyText('rig-cmd', linuxRigCmd)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-slate-300 hover:text-amber-300 cursor-pointer"
                >
                  {copiedId === 'rig-cmd' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedId === 'rig-cmd' ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onLaunchOptimized(config)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 font-semibold rounded bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Test in Console</span>
                </button>
              </div>
            </div>
            <pre className="text-[11.5px] font-mono text-amber-200/95 overflow-x-auto leading-relaxed">
              {linuxRigCmd}
            </pre>
          </div>
        </div>

        {/* Right: Real Solo Probability & Nonce-Exhaustion Calculator */}
        <div className="lg:col-span-6 border border-slate-800 rounded-lg bg-[#111827] divide-y divide-slate-800">
          <div className="px-4 py-3 bg-[#0E1420] flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Gauge className="w-3.5 h-3.5 text-amber-400" />
              <span>Exact SHA-256d Block Odds &amp; Nonce Wrap Calculator</span>
            </span>

            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-slate-800">
              <button
                type="button"
                onClick={() => setOddsMode('mainnet')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  oddsMode === 'mainnet'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Bitcoin Mainnet
              </button>
              <button
                type="button"
                onClick={() => setOddsMode('local')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  oddsMode === 'local'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Local Regtest Bits
              </button>
            </div>
          </div>

          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="text-slate-300 font-medium block mb-1.5">
                Combined Rig Hashrate
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  step="any"
                  value={rateValue}
                  onChange={(e) => setRateValue(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
                />
                <select
                  value={rateUnit}
                  onChange={(e) => setRateUnit(e.target.value as RateUnit)}
                  className="px-2.5 py-2 font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200"
                >
                  <option value="MH/s">MH/s</option>
                  <option value="GH/s">GH/s</option>
                  <option value="TH/s">TH/s</option>
                </select>
              </div>
            </div>

            {oddsMode === 'mainnet' ? (
              <div>
                <label className="text-slate-300 font-medium block mb-1.5">
                  Bitcoin Network Hashrate (EH/s)
                </label>
                <input
                  type="number"
                  min={1}
                  value={networkEhps}
                  onChange={(e) => setNetworkEhps(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
                />
              </div>
            ) : (
              <div>
                <label className="text-slate-300 font-medium block mb-1.5">
                  Target Leading Zero Bits (12–48)
                </label>
                <input
                  type="number"
                  min={12}
                  max={48}
                  value={customBits}
                  onChange={(e) =>
                    setCustomBits(Math.max(12, Math.min(48, Number(e.target.value) || 20)))
                  }
                  className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
                />
              </div>
            )}
          </div>

          {/* Computed Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 text-xs">
            <div className="p-4">
              <div className="text-slate-400">32-Bit Nonce Wrap</div>
              <div className="mt-1.5 text-base font-semibold font-mono tabular-nums text-amber-300">
                {formatDurationHuman(oddsStats.nonceExhaustSec)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                BIP-320 rolls automatically
              </div>
            </div>

            <div className="p-4">
              <div className="text-slate-400">Daily Block Odds</div>
              <div className="mt-1.5 text-sm font-semibold font-mono tabular-nums text-slate-100 break-words">
                {oddsStats.dailyProbLabel}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Independent Poisson trials
              </div>
            </div>

            <div className="p-4">
              <div className="text-slate-400">Mean Time to Block</div>
              <div className="mt-1.5 text-base font-semibold font-mono tabular-nums text-slate-100">
                {formatDurationHuman(oddsStats.expectedSec)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Average expectation
              </div>
            </div>
          </div>

          <div className="px-4 py-3 text-[11px] text-slate-400 bg-[#0D131F]">
            {oddsStats.shareNote}. Because SHA-256d is memoryless, running a 100% local solo miner on Mainnet with GPUs/CPUs is strictly a statistical lottery; on local regtest or private difficulty benchmarks, hitting blocks takes seconds to minutes.
          </div>
        </div>
      </div>

      {/* Edge-Case Audit Table */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 bg-[#0E1420] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            02. Real Mining Edge Cases &amp; Mitigations Built Into vkhash
          </h3>
          <span className="text-xs text-slate-500">Verified in C++20 + GLSL 4.50 source</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0D131F] text-slate-400">
                <th className="py-2.5 px-5 font-medium">Edge Case</th>
                <th className="py-2.5 px-5 font-medium">Failure Mode</th>
                <th className="py-2.5 px-5 font-medium">vkhash Implementation</th>
                <th className="py-2.5 px-5 font-medium text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {edgeCases.map((ec) => (
                <tr key={ec.title} className="hover:bg-slate-800/25 align-top">
                  <td className="py-3 px-5 font-semibold text-slate-200 whitespace-nowrap">
                    {ec.title}
                  </td>
                  <td className="py-3 px-5 text-slate-400 leading-relaxed">{ec.problem}</td>
                  <td className="py-3 px-5 text-slate-300 leading-relaxed">{ec.solution}</td>
                  <td
                    className={`py-3 px-5 text-right font-mono whitespace-nowrap ${
                      ec.active ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {ec.active ? 'Enabled' : 'Disabled'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Linux OS Host Tuning Commands */}
      <div className="border border-slate-800 rounded-lg bg-[#0D131F] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-[#111827]">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
            <Cpu className="w-3.5 h-3.5 text-amber-400" />
            <span>03. Linux Host OS Tuning for Dual-GPU / Dual-CPU Builds</span>
          </span>
          <button
            type="button"
            onClick={() => copyText('os-tune', linuxTuningCommands)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 hover:text-amber-300 cursor-pointer"
          >
            {copiedId === 'os-tune' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedId === 'os-tune' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
          {linuxTuningCommands}
        </pre>
      </div>
    </div>
  );
};
