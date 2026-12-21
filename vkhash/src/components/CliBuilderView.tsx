import React, { useMemo, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import type {
  BackendModeOption,
  LocalMinerRunConfig,
  LogSeverity,
} from '../engine/localMinerController';

import { shellEscapeArg } from '../utils/shellEscape';
import type { RigOptimizationSettings } from './OptimizerLabView';

export type MiningModeOption = 'solo-rpc' | 'stratum' | 'local';

export interface MiningConnectionSettings {
  miningMode: MiningModeOption;
  rpcHost: string;
  rpcPort: number;
  rpcCookiePath: string;
  poolUrl: string;
  poolPass: string;
}

interface CliBuilderViewProps {
  config: LocalMinerRunConfig;
  rigSettings: RigOptimizationSettings;
  connection: MiningConnectionSettings;
  maxCores: number;
  payoutAddress: string;
  onChangeConfig: (next: LocalMinerRunConfig) => void;
  onChangeConnection: (next: MiningConnectionSettings) => void;
  onLaunchInConsole: (cfg: LocalMinerRunConfig) => void;
}

export const CliBuilderView: React.FC<CliBuilderViewProps> = ({
  config,
  rigSettings,
  connection,
  maxCores,
  payoutAddress,
  onChangeConfig,
  onChangeConnection,
  onLaunchInConsole,
}) => {
  const [gpuIndex, setGpuIndex] = useState<string>('-1');
  const [durationSec, setDurationSec] = useState<number>(0);
  const [intervalMs, setIntervalMs] = useState<number>(1000);
  const [logFile, setLogFile] = useState<string>('./vkhash_debug.log');
  const [workFile, setWorkFile] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

  const generatedCommand = useMemo(() => {
    const args: string[] = ['./build/vkhash'];
    args.push(`--mode ${connection.miningMode}`);
    args.push(`--backend ${config.backend}`);
    if (config.backend !== 'cpu') {
      if (gpuIndex !== '-1') {
        args.push(`--gpu-index ${gpuIndex}`);
      } else {
        args.push(`--gpus ${rigSettings.gpuSelection}`);
      }
    }
    if (config.backend !== 'vulkan') {
      args.push(`--threads ${config.threads}`);
    }
    if (config.backend !== 'cpu') {
      args.push(`--workgroup-size ${config.workgroupSize}`);
      args.push(`--batch-size ${config.batchSize}`);
      args.push('--shader ./build/shaders/sha256d.comp.spv');
      if (!rigSettings.autoTune) {
        args.push('--no-auto-tune');
      }
    }
    if (!rigSettings.numaAware) {
      args.push('--no-numa');
    }
    if (!rigSettings.versionRolling) {
      args.push('--no-version-rolling');
    }

    if (connection.miningMode === 'solo-rpc') {
      args.push(`--rpc-host ${shellEscapeArg(connection.rpcHost.trim() || '127.0.0.1')}`);
      args.push(`--rpc-port ${connection.rpcPort || 8332}`);
      if (connection.rpcCookiePath.trim()) {
        args.push(`--rpc-cookie ${shellEscapeArg(connection.rpcCookiePath.trim())}`);
      }
      args.push(
        `--payout-address ${
          payoutAddress.trim() ? shellEscapeArg(payoutAddress.trim()) : '<YOUR_BC1Q_ADDRESS>'
        }`,
      );
    } else if (connection.miningMode === 'stratum') {
      args.push(
        `--pool-url ${shellEscapeArg(connection.poolUrl.trim() || 'solo.ckpool.org:3333')}`,
      );
      if (connection.poolPass.trim() && connection.poolPass.trim() !== 'x') {
        args.push(`--pool-pass ${shellEscapeArg(connection.poolPass.trim())}`);
      }
      args.push(
        `--payout-address ${
          payoutAddress.trim() ? shellEscapeArg(payoutAddress.trim()) : '<YOUR_BC1Q_ADDRESS>'
        }`,
      );
    } else {
      args.push(`--difficulty-bits ${config.difficultyBits}`);
      if (workFile.trim()) {
        args.push(`--work-file ${shellEscapeArg(workFile.trim())}`);
      }
      if (payoutAddress.trim()) {
        args.push(`--payout-address ${shellEscapeArg(payoutAddress.trim())}`);
      }
    }

    if (durationSec > 0) {
      args.push(`--duration ${durationSec}`);
    }
    if (config.stopOnSolution) {
      args.push('--stop-on-solution');
    }
    if (intervalMs !== 1000) {
      args.push(`--interval ${intervalMs}`);
    }
    args.push(`--log-level ${config.logLevel.toLowerCase()}`);
    if (logFile.trim()) {
      args.push(`--log-file ${shellEscapeArg(logFile.trim())}`);
    }
    return args.join(' \\\n  ');
  }, [
    config,
    rigSettings,
    connection,
    gpuIndex,
    durationSec,
    intervalMs,
    logFile,
    workFile,
    payoutAddress,
  ]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const auditRows = [
    {
      symbol: '<sys/socket.h> / <netdb.h>',
      purpose: 'Standard glibc POSIX sockets (Solo bitcoind RPC & Stratum v1)',
      status: 'Built-in OS ABI (0 third-party deps)',
    },
    {
      symbol: 'libcurl / libuv / Boost.Asio',
      purpose: 'Third-party HTTP / async network libraries',
      status: 'Not linked in CMakeLists.txt',
    },
    {
      symbol: 'OpenSSL / libsecp256k1',
      purpose: 'External cryptography / wallet libraries',
      status: 'Not linked (pure C++20 secp256k1)',
    },
    {
      symbol: 'Vulkan::Vulkan + Threads::Threads',
      purpose: 'Multi-GPU Vulkan compute & NUMA POSIX threads',
      status: 'Only external libraries linked',
    },
  ];

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="pb-4 border-b border-slate-800">
        <h2 className="text-lg font-semibold text-slate-100">
          CLI Command Builder &amp; Real Coin Pipeline Architecture
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Configure Solo Bitcoin Core RPC (<code className="text-slate-300">bitcoind</code>), Stratum v1 pool mining, or offline local benchmarking alongside Vulkan GPU dispatch sizing.
        </p>
      </div>

      {/* Builder Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls */}
        <div className="lg:col-span-7 border border-slate-800 rounded-lg bg-[#111827] divide-y divide-slate-800">
          {/* Mining Mode Selector */}
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-200 block">
                  Real Coin Mining Mode (--mode)
                </label>
                <p className="text-xs text-slate-400 mt-0.5">
                  Mine real BTC blocks via your local pruned Bitcoin Core node, join a Stratum v1 pool, or benchmark offline.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0B0F17] border border-slate-800">
                {(
                  [
                    { id: 'solo-rpc', label: 'Solo bitcoind RPC' },
                    { id: 'stratum', label: 'Stratum v1 Pool' },
                    { id: 'local', label: 'Local Benchmark' },
                  ] as Array<{ id: MiningModeOption; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      onChangeConnection({ ...connection, miningMode: item.id })
                    }
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      connection.miningMode === item.id
                        ? 'bg-slate-800 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {connection.miningMode === 'solo-rpc' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    bitcoind RPC Host
                  </label>
                  <input
                    type="text"
                    value={connection.rpcHost}
                    onChange={(e) =>
                      onChangeConnection({ ...connection, rpcHost: e.target.value })
                    }
                    placeholder="127.0.0.1"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    RPC Port (8332 Mainnet)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={connection.rpcPort}
                    onChange={(e) =>
                      onChangeConnection({
                        ...connection,
                        rpcPort: Math.max(1, Math.min(65535, Number(e.target.value) || 8332)),
                      })
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    .cookie Path (optional)
                  </label>
                  <input
                    type="text"
                    value={connection.rpcCookiePath}
                    onChange={(e) =>
                      onChangeConnection({
                        ...connection,
                        rpcCookiePath: e.target.value,
                      })
                    }
                    placeholder="~/.bitcoin/.cookie (auto)"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
              </div>
            )}

            {connection.miningMode === 'stratum' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Stratum v1 Pool Host:Port
                  </label>
                  <input
                    type="text"
                    value={connection.poolUrl}
                    onChange={(e) =>
                      onChangeConnection({ ...connection, poolUrl: e.target.value })
                    }
                    placeholder="solo.ckpool.org:3333"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Pool Password
                  </label>
                  <input
                    type="text"
                    value={connection.poolPass}
                    onChange={(e) =>
                      onChangeConnection({ ...connection, poolPass: e.target.value })
                    }
                    placeholder="x"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Backend priority */}
          <div className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-200 block">
                Compute Backend Priority
              </label>
              <p className="text-xs text-slate-400 mt-0.5">
                Vulkan GPU compute is prioritized by default with automatic CPU fallback.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0B0F17] border border-slate-800">
              {(['vulkan', 'hybrid', 'cpu'] as BackendModeOption[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeConfig({ ...config, backend: mode })}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    config.backend === mode
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'vulkan' ? 'Vulkan GPU' : mode === 'hybrid' ? 'Hybrid GPU+CPU' : 'CPU Only'}
                </button>
              ))}
            </div>
          </div>

          {/* Vulkan Tuning */}
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Workgroup Size (local_size_x)
              </label>
              <select
                value={config.workgroupSize}
                onChange={(e) =>
                  onChangeConfig({ ...config, workgroupSize: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              >
                <option value={64}>64 threads</option>
                <option value={128}>128 threads</option>
                <option value={256}>256 threads (recommended)</option>
                <option value={512}>512 threads</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                GPU Batch Size (nonces)
              </label>
              <select
                value={config.batchSize}
                onChange={(e) =>
                  onChangeConfig({ ...config, batchSize: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              >
                <option value={1048576}>1,048,576 (1M)</option>
                <option value={4194304}>4,194,304 (4M)</option>
                <option value={8388608}>8,388,608 (8M)</option>
                <option value={16777216}>16,777,216 (16M)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Vulkan GPU Index
              </label>
              <select
                value={gpuIndex}
                onChange={(e) => setGpuIndex(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              >
                <option value="-1">Auto ({rigSettings.gpuSelection})</option>
                <option value="0">GPU #0</option>
                <option value="1">GPU #1</option>
              </select>
            </div>
          </div>

          {/* CPU & Difficulty */}
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                CPU Worker Threads (1–{maxCores})
              </label>
              <input
                type="number"
                min={1}
                max={Math.max(16, maxCores)}
                value={config.threads}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    threads: Math.max(1, Math.min(32, Number(e.target.value) || 1)),
                  })
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                {connection.miningMode === 'local'
                  ? 'Local Difficulty Bits'
                  : 'Benchmark Difficulty Bits'}
              </label>
              <input
                type="number"
                min={12}
                max={32}
                value={config.difficultyBits}
                disabled={connection.miningMode !== 'local'}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    difficultyBits: Math.max(12, Math.min(32, Number(e.target.value) || 18)),
                  })
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 disabled:opacity-50 focus:outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Log Verbosity
              </label>
              <select
                value={config.logLevel}
                onChange={(e) =>
                  onChangeConfig({ ...config, logLevel: e.target.value as LogSeverity })
                }
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              >
                <option value="TRACE">TRACE (Validation + Per-Dispatch)</option>
                <option value="DEBUG">DEBUG (Detailed Diagnostics)</option>
                <option value="INFO">INFO (Monitor &amp; Solutions)</option>
                <option value="WARN">WARN</option>
                <option value="ERROR">ERROR</option>
              </select>
            </div>
          </div>

          {/* Optional files & timers */}
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Local Log File Sink
              </label>
              <input
                type="text"
                value={logFile}
                onChange={(e) => setLogFile(e.target.value)}
                placeholder="./vkhash_debug.log"
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Offline Work JSON (local mode)
              </label>
              <input
                type="text"
                value={workFile}
                disabled={connection.miningMode !== 'local'}
                onChange={(e) => setWorkFile(e.target.value)}
                placeholder="./work_sample.json"
                className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 disabled:opacity-50 focus:outline-none focus:border-amber-500/70"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1.5">
                Duration / Interval (sec / ms)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Math.max(0, Number(e.target.value) || 0))}
                  title="Duration in seconds (0 = infinite)"
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                />
                <input
                  type="number"
                  min={250}
                  step={250}
                  value={intervalMs}
                  onChange={(e) => setIntervalMs(Math.max(250, Number(e.target.value) || 1000))}
                  title="Hashrate report interval in milliseconds"
                  className="w-full px-2.5 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                />
              </div>
            </div>
          </div>

          <div className="px-4 py-3 flex items-center justify-between gap-4">
            <label className="inline-flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.stopOnSolution}
                onChange={(e) =>
                  onChangeConfig({ ...config, stopOnSolution: e.target.checked })
                }
                className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
              />
              <span>Exit cleanly after discovering the first valid solution (--stop-on-solution)</span>
            </label>
          </div>
        </div>

        {/* Generated Command Output */}
        <div className="lg:col-span-5 border border-slate-800 rounded-lg bg-[#0D131F] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#111827]">
            <span className="text-xs font-semibold text-slate-200">
              Generated Linux CLI Invocation
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 hover:text-amber-300 transition-colors cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <pre className="p-4 text-xs font-mono text-amber-200/95 leading-relaxed overflow-x-auto">
            {generatedCommand}
          </pre>

          <div className="px-4 py-3.5 border-t border-slate-800 bg-[#111827] flex items-center justify-between gap-3">
            <span className="text-xs text-slate-400">
              {connection.miningMode === 'local'
                ? 'Test these exact flags locally in the browser workbench.'
                : 'Run on native Linux for TCP/RPC sockets, or benchmark SHA-256d in browser.'}
            </span>
            <button
              type="button"
              onClick={() => onLaunchInConsole(config)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Benchmark</span>
            </button>
          </div>
        </div>
      </div>

      {/* Custom SVG Architecture Diagram */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-semibold text-slate-100">
            Real-Block Bitcoin &amp; Vulkan Multi-GPU Compute Architecture
          </h3>
          <span className="text-xs text-slate-400">
            Pruned bitcoind RPC / Stratum v1 · SegWit coinbase · 64B midstate · Live tip hot-swap
          </span>
        </div>

        <div className="overflow-x-auto">
          <svg
            viewBox="0 0 920 230"
            className="w-full min-w-[720px] h-auto block"
            role="img"
            aria-label="VkHash real Bitcoin RPC, Stratum v1, and Vulkan compute pipeline diagram"
          >
            <defs>
              <marker
                id="arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
              </marker>
            </defs>

            {/* Stage 1: Real Coin Work Source */}
            <rect x="12" y="65" width="172" height="96" rx="6" fill="#0B0F17" stroke="#334155" />
            <text x="24" y="90" className="fill-slate-100 text-[12px] font-semibold">1. Live Chain Work</text>
            <text x="24" y="110" className="fill-emerald-400 text-[10.5px] font-mono">bitcoind 127.0.0.1:8332</text>
            <text x="24" y="126" className="fill-slate-400 text-[10.5px] font-mono">Stratum v1 mining.notify</text>
            <text x="24" y="142" className="fill-slate-400 text-[10.5px] font-mono">500ms tip watcher</text>

            {/* Arrow 1 -> 2 */}
            <line x1="184" y1="113" x2="215" y2="113" stroke="#64748B" strokeWidth="1.5" markerEnd="url(#arrow)" />

            {/* Stage 2: SegWit Coinbase, Merkle & Midstate */}
            <rect x="220" y="65" width="180" height="96" rx="6" fill="#0B0F17" stroke="#334155" />
            <text x="232" y="90" className="fill-slate-100 text-[12px] font-semibold">2. Block &amp; Midstate</text>
            <text x="232" y="110" className="fill-slate-400 text-[10.5px] font-mono">BIP-34 + SegWit coinbase</text>
            <text x="232" y="126" className="fill-slate-400 text-[10.5px] font-mono">bc1q... payout + Merkle</text>
            <text x="232" y="142" className="fill-slate-400 text-[10.5px] font-mono">BIP-320 version rolling</text>

            {/* Arrows 2 -> 3A (Vulkan Primary) & 3B (CPU Workers) */}
            <path d="M 400 96 L 442 62" stroke="#F59E0B" strokeWidth="1.75" fill="none" markerEnd="url(#arrow)" />
            <path d="M 400 130 L 442 164" stroke="#64748B" strokeWidth="1.5" fill="none" markerEnd="url(#arrow)" />

            {/* Stage 3A: Vulkan Compute Pipeline (Primary) */}
            <rect x="448" y="18" width="230" height="90" rx="6" fill="#171C28" stroke="#F59E0B" strokeWidth="1.5" />
            <text x="462" y="42" className="fill-amber-300 text-[12px] font-semibold">3A. Multi-GPU Vulkan (Primary)</text>
            <text x="462" y="61" className="fill-slate-300 text-[10.5px] font-mono">SPIR-V sha256d.comp + MSB cut</text>
            <text x="462" y="77" className="fill-slate-400 text-[10.5px] font-mono">UCB1 local batch auto-tuner</text>
            <text x="462" y="93" className="fill-slate-400 text-[10.5px] font-mono">Double-buffered VkFence sync</text>

            {/* Stage 3B: Multi-Threaded CPU Workers */}
            <rect x="448" y="124" width="230" height="86" rx="6" fill="#0B0F17" stroke="#334155" />
            <text x="462" y="148" className="fill-slate-200 text-[12px] font-semibold">3B. Dual-CPU NUMA Workers</text>
            <text x="462" y="167" className="fill-slate-400 text-[10.5px] font-mono">Linux /sys/devices/system/node</text>
            <text x="462" y="183" className="fill-slate-400 text-[10.5px] font-mono">pthread_setaffinity_np pinning</text>
            <text x="462" y="199" className="fill-slate-400 text-[10.5px] font-mono">Atomic live work hot-swap</text>

            {/* Arrows 3 -> 4 */}
            <path d="M 678 62 L 722 96" stroke="#F59E0B" strokeWidth="1.5" fill="none" markerEnd="url(#arrow)" />
            <path d="M 678 164 L 722 130" stroke="#64748B" strokeWidth="1.5" fill="none" markerEnd="url(#arrow)" />

            {/* Stage 4: Verifier & Block Submission */}
            <rect x="728" y="65" width="180" height="96" rx="6" fill="#0B0F17" stroke="#334155" />
            <text x="740" y="90" className="fill-slate-100 text-[12px] font-semibold">4. Verify &amp; Submit</text>
            <text x="740" y="110" className="fill-slate-400 text-[10.5px] font-mono">CPU double-check vs nBits</text>
            <text x="740" y="126" className="fill-emerald-400 text-[10.5px] font-mono">submitblock / mining.submit</text>
            <text x="740" y="142" className="fill-slate-400 text-[10.5px] font-mono">1s EWMA H/s + debug .log</text>
          </svg>
        </div>
      </div>

      {/* Zero-Third-Party-Dependency Linkage Audit Table */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-slate-100">
            Zero-Bloat Native Linux Linkage Audit
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0E1420] text-slate-400">
                <th className="py-2.5 px-5 font-medium">Header / Library</th>
                <th className="py-2.5 px-5 font-medium">Capability</th>
                <th className="py-2.5 px-5 font-medium text-right">Status in vkhash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditRows.map((row) => (
                <tr key={row.symbol} className="hover:bg-slate-800/30">
                  <td className="py-3 px-5 font-mono text-slate-200">{row.symbol}</td>
                  <td className="py-3 px-5 text-slate-400">{row.purpose}</td>
                  <td className="py-3 px-5 text-right font-mono text-emerald-400">
                    {row.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
