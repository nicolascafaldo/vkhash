import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Play,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  formatHashrate,
  type BackendModeOption,
  type FoundLocalSolution,
  type HashratePoint,
  type LocalMinerRunConfig,
  type LogSeverity,
  type MinerLogEntry,
  type WorkerSnapshot,
} from '../engine/localMinerController';
import { triggerFileDownload } from '../utils/tarBuilder';
import { HashrateChart } from './HashrateChart';

interface LiveConsoleViewProps {
  config: LocalMinerRunConfig;
  maxCores: number;
  gpuRenderer: string;
  activePayoutAddress: string | null;
  running: boolean;
  totalHashes: number;
  instantHps: number;
  avgHps: number;
  elapsedSec: number;
  workers: WorkerSnapshot[];
  history: HashratePoint[];
  solutions: FoundLocalSolution[];
  logs: MinerLogEntry[];
  onChangeConfig: (next: LocalMinerRunConfig) => void;
  onStart: (override?: LocalMinerRunConfig) => void;
  onStop: () => void;
  onVerifyGenesis: () => void;
  onListDevices: () => void;
  onOpenWallets: () => void;
  onClearLogs: () => void;
  onRunCliCommand: (cmd: string) => void;
}

const SEVERITIES: Array<'ALL' | LogSeverity> = [
  'ALL',
  'TRACE',
  'DEBUG',
  'INFO',
  'WARN',
  'ERROR',
];

function severityTextClass(sev: LogSeverity): string {
  switch (sev) {
    case 'TRACE':
      return 'text-slate-500';
    case 'DEBUG':
      return 'text-sky-400';
    case 'INFO':
      return 'text-emerald-400';
    case 'WARN':
      return 'text-amber-400';
    case 'ERROR':
      return 'text-rose-400';
  }
}

export const LiveConsoleView: React.FC<LiveConsoleViewProps> = ({
  config,
  maxCores,
  gpuRenderer,
  activePayoutAddress,
  running,
  totalHashes,
  instantHps,
  avgHps,
  elapsedSec,
  workers,
  history,
  solutions,
  logs,
  onChangeConfig,
  onStart,
  onStop,
  onVerifyGenesis,
  onListDevices,
  onOpenWallets,
  onClearLogs,
  onRunCliCommand,
}) => {
  const buildCliPreview = () =>
    `vkhash --backend ${config.backend} --threads ${config.threads} --difficulty-bits ${config.difficultyBits} --log-level ${config.logLevel.toLowerCase()}${
      activePayoutAddress ? ` --payout-address ${activePayoutAddress}` : ''
    }`;

  const [cliInput, setCliInput] = useState<string>(buildCliPreview);
  const [logFilter, setLogFilter] = useState<'ALL' | LogSeverity>('ALL');
  const [logSearch, setLogSearch] = useState<string>('');
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCliInput(
      `vkhash --backend ${config.backend} --threads ${config.threads} --difficulty-bits ${config.difficultyBits} --log-level ${config.logLevel.toLowerCase()}${
        activePayoutAddress ? ` --payout-address ${activePayoutAddress}` : ''
      }`,
    );
  }, [config.backend, config.threads, config.difficultyBits, config.logLevel, activePayoutAddress]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((entry) => {
      if (logFilter !== 'ALL' && entry.severity !== logFilter) return false;
      if (
        q &&
        !entry.message.toLowerCase().includes(q) &&
        !entry.component.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, logFilter, logSearch]);

  useEffect(() => {
    if (autoScroll && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [filteredLogs, autoScroll]);

  const handleCliSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliInput.trim()) return;
    onRunCliCommand(cliInput.trim());
  };

  const handleExportLogs = () => {
    const body = logs
      .map(
        (l) =>
          `[${l.timestamp}] [${l.severity.padEnd(5, ' ')}] [${l.component}] ${l.message}`,
      )
      .join('\n');
    triggerFileDownload('vkhash_debug.log', body + '\n', 'text/plain;charset=utf-8');
  };

  return (
    <div className="space-y-5">
      {/* Interactive CLI Bar & Primary Controls */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
        <form
          onSubmit={handleCliSubmit}
          className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-slate-800 bg-[#0D131F]"
        >
          <span className="inline-flex items-center gap-2 font-mono text-xs text-amber-400 shrink-0">
            <Terminal className="w-3.5 h-3.5" />
            <span>$</span>
          </span>
          <input
            type="text"
            value={cliInput}
            onChange={(e) => setCliInput(e.target.value)}
            aria-label="Command line input"
            placeholder="vkhash --backend vulkan --threads 4 --difficulty-bits 18 --log-level debug"
            className="flex-1 min-w-[260px] bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              Execute CLI
            </button>
            {running ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-rose-600 text-white hover:bg-rose-500 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Miner</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onStart()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Start Local Miner</span>
              </button>
            )}
          </div>
        </form>

        {/* Inline parameter controls */}
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">Backend</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-slate-800">
                {(['vulkan', 'hybrid', 'cpu'] as BackendModeOption[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={running}
                    onClick={() => onChangeConfig({ ...config, backend: mode })}
                    className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                      config.backend === mode
                        ? 'bg-slate-800 text-amber-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode === 'vulkan' ? 'Vulkan' : mode === 'hybrid' ? 'Hybrid' : 'CPU'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="threads-select" className="text-slate-400">
                Threads
              </label>
              <select
                id="threads-select"
                disabled={running}
                value={config.threads}
                onChange={(e) =>
                  onChangeConfig({ ...config, threads: Number(e.target.value) })
                }
                className="px-2.5 py-1 rounded-md bg-[#0B0F17] border border-slate-800 font-mono tabular-nums text-slate-200 disabled:opacity-50"
              >
                {Array.from({ length: Math.min(16, Math.max(4, maxCores)) }, (_, i) => i + 1).map(
                  (n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? 'thread' : 'threads'}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="diff-select" className="text-slate-400">
                Target
              </label>
              <select
                id="diff-select"
                disabled={running}
                value={config.difficultyBits}
                onChange={(e) =>
                  onChangeConfig({ ...config, difficultyBits: Number(e.target.value) })
                }
                className="px-2.5 py-1 rounded-md bg-[#0B0F17] border border-slate-800 font-mono tabular-nums text-slate-200 disabled:opacity-50"
              >
                <option value={16}>16 zero bits (fast)</option>
                <option value={18}>18 zero bits (balanced)</option>
                <option value={20}>20 zero bits (moderate)</option>
                <option value={22}>22 zero bits (hard)</option>
                <option value={24}>24 zero bits (stress)</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="log-lvl-select" className="text-slate-400">
                Log Level
              </label>
              <select
                id="log-lvl-select"
                value={config.logLevel}
                onChange={(e) =>
                  onChangeConfig({ ...config, logLevel: e.target.value as LogSeverity })
                }
                className="px-2.5 py-1 rounded-md bg-[#0B0F17] border border-slate-800 font-mono text-slate-200"
              >
                <option value="TRACE">TRACE</option>
                <option value="DEBUG">DEBUG</option>
                <option value="INFO">INFO</option>
                <option value="WARN">WARN</option>
                <option value="ERROR">ERROR</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenWallets}
              className="px-3 py-1.5 rounded-md border border-slate-700/80 bg-[#0B0F17] text-slate-300 hover:text-amber-300 hover:border-slate-600 transition-colors whitespace-nowrap cursor-pointer max-w-[220px] truncate font-mono"
              title={activePayoutAddress ?? 'Create or select a local Bitcoin wallet'}
            >
              {activePayoutAddress
                ? `Payout: ${activePayoutAddress.slice(0, 12)}...${activePayoutAddress.slice(-6)}`
                : 'Create Wallet'}
            </button>
            <button
              type="button"
              onClick={onVerifyGenesis}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700/80 bg-[#0B0F17] text-slate-300 hover:text-emerald-300 hover:border-slate-600 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verify Genesis #0</span>
            </button>
            <button
              type="button"
              onClick={onListDevices}
              className="px-3 py-1.5 rounded-md border border-slate-700/80 bg-[#0B0F17] text-slate-300 hover:text-slate-100 hover:border-slate-600 transition-colors whitespace-nowrap cursor-pointer"
            >
              List Devices
            </button>
          </div>
        </div>
      </div>

      {/* 4-Column Flat KPI Strip with Hairline Vertical Dividers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-slate-800 rounded-lg bg-[#111827] divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        <div className="p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Current Hashrate</span>
            <span className={running ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
              {running ? 'Running' : 'Idle'}
            </span>
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-100">
            {formatHashrate(instantHps)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Rolling avg {formatHashrate(avgHps)}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Total SHA-256d Hashes</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-100">
            {totalHashes.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Elapsed {elapsedSec.toFixed(1)}s
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Local Solutions Found</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-300">
            {solutions.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Target ≥ {config.difficultyBits} leading zero bits
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Host Hardware Scope</div>
          <div className="mt-2 text-sm font-semibold text-slate-100 truncate" title={gpuRenderer}>
            {config.threads} / {maxCores} Logical Threads
          </div>
          <div className="mt-1.5 text-xs text-slate-500 truncate" title={gpuRenderer}>
            {gpuRenderer}
          </div>
        </div>
      </div>

      {/* Main Split: Hashrate Chart + Worker Table (Left) & Solutions (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 border border-slate-800 rounded-lg bg-[#111827] p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Real-Time Hashrate Monitor
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                100% local midstate-accelerated double SHA-256 across active worker threads
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              1000ms cadence
            </span>
          </div>

          <HashrateChart points={history} running={running} />

          {/* Per-Worker Breakdown Table */}
          <div className="border-t border-slate-800 pt-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-300">
                Worker Thread Breakdown
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {workers.filter((w) => w.active).length} active
              </span>
            </div>
            {workers.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No worker threads launched yet. Click Start Local Miner or execute a CLI command above.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-40 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-500">
                      <th className="py-1.5 text-left font-medium">Worker</th>
                      <th className="py-1.5 text-left font-medium">State</th>
                      <th className="py-1.5 text-right font-medium">Hashes</th>
                      <th className="py-1.5 text-right font-medium">Throughput</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {workers.map((w) => (
                      <tr key={w.workerId} className="hover:bg-slate-800/30">
                        <td className="py-1.5 text-slate-200">{w.label}</td>
                        <td className={`py-1.5 ${w.active ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {w.active ? 'Hashing' : 'Stopped'}
                        </td>
                        <td className="py-1.5 text-right text-slate-300">
                          {w.hashes.toLocaleString()}
                        </td>
                        <td className="py-1.5 text-right text-amber-300">
                          {formatHashrate(w.hashrate)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Discovered Valid Local Solutions */}
        <div className="lg:col-span-5 border border-slate-800 rounded-lg bg-[#111827] p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">
                Discovered Local PoW Nonces
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Verified Bitcoin-order SHA-256d digests meeting local target
              </p>
            </div>
          </div>

          {solutions.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4">
              <CheckCircle2 className="w-6 h-6 text-slate-600 mb-2" />
              <p className="text-xs font-medium text-slate-300">
                No solutions discovered in this session yet
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                At 16–18 leading zero bits, local Web Workers typically find valid proofs every few seconds.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800 overflow-y-auto max-h-[380px] mt-1">
              {solutions.map((sol) => (
                <div key={sol.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-emerald-400 font-medium">
                      Nonce {sol.nonce.toLocaleString()} (0x{sol.nonce.toString(16).padStart(8, '0')})
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {sol.workerLabel} · {sol.foundAtSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-300 break-all bg-[#0B0F17] px-2.5 py-1.5 rounded border border-slate-800/80">
                    <span className="text-amber-400 font-semibold">
                      {sol.hashHex.slice(0, Math.ceil(sol.difficultyBits / 4))}
                    </span>
                    <span>{sol.hashHex.slice(Math.ceil(sol.difficultyBits / 4))}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Structured Debug Log Output */}
      <div className="border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0E1420]">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-semibold text-slate-100">
              Detailed Debug Log Output
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {filteredLogs.length} / {logs.length} lines
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Severity filter segmented buttons */}
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#0B0F17] border border-slate-800">
              {SEVERITIES.map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setLogFilter(sev)}
                  className={`px-2 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                    logFilter === sev
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sev}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter logs..."
              className="w-40 px-2.5 py-1 text-xs rounded-md bg-[#0B0F17] border border-slate-800 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
            />

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="rounded border-slate-700 bg-[#0B0F17] accent-amber-500"
              />
              <span>Follow</span>
            </label>

            <button
              type="button"
              onClick={handleExportLogs}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-300 rounded-md border border-slate-700/80 bg-[#0B0F17] hover:text-slate-100 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .log</span>
            </button>

            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-400 rounded-md border border-slate-800 bg-[#0B0F17] hover:text-rose-300 transition-colors cursor-pointer"
              title="Clear console log buffer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div
          ref={logContainerRef}
          className="h-64 overflow-y-auto bg-[#090D15] p-3 font-mono text-[12px] leading-relaxed"
        >
          {filteredLogs.length === 0 ? (
            <div className="text-slate-500 text-xs py-6 text-center">
              No log lines match the current filter.
            </div>
          ) : (
            filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 py-0.5 hover:bg-slate-800/30 px-1.5 rounded"
              >
                <span className="text-slate-600 tabular-nums shrink-0">
                  [{entry.timestamp}]
                </span>
                <span
                  className={`font-semibold shrink-0 w-12 ${severityTextClass(entry.severity)}`}
                >
                  {entry.severity}
                </span>
                <span className="text-slate-400 shrink-0">[{entry.component}]</span>
                <span className="text-slate-200 break-all">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
