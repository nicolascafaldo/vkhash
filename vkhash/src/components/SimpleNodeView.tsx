import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, RefreshCw, Terminal } from 'lucide-react';
import {
  callBitcoinRpc,
  formatBytesCompact,
  formatHashrateHps,
  generateBitcoinConf,
  generateNativeLinuxSetupScript,
  generateNativeServicesBundle,
  type NodeRpcConfig,
  type NodeSnapshot,
} from '../engine/bitcoinNodeRpc';
import type { BitcoinNetwork } from '../engine/bitcoinWallet';
import { triggerFileDownload } from '../utils/downloadFile';

interface SimpleNodeViewProps {
  config: NodeRpcConfig;
  snapshot: NodeSnapshot;
  syncing: boolean;
  payoutAddress: string | null;
  onChangeConfig: (next: NodeRpcConfig) => void;
  onSyncNow: () => void;
}

const QUICK_RPC_COMMANDS = [
  'getblockchaininfo',
  'getmininginfo',
  'getnetworkinfo',
  'getmempoolinfo',
  'getpeerinfo',
] as const;

export const SimpleNodeView: React.FC<SimpleNodeViewProps> = ({
  config,
  snapshot,
  syncing,
  payoutAddress,
  onChangeConfig,
  onSyncNow,
}) => {
  const [configTab, setConfigTab] = useState<'install-sh' | 'bitcoin-conf' | 'services'>('install-sh');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rpcInput, setRpcInput] = useState<string>('getblockchaininfo');
  const [rpcOutput, setRpcOutput] = useState<string>('');
  const [rpcRunning, setRpcRunning] = useState<boolean>(false);

  const installScript = useMemo(
    () => generateNativeLinuxSetupScript(config, payoutAddress),
    [config, payoutAddress],
  );
  const bitcoinConf = useMemo(
    () => generateBitcoinConf(config, payoutAddress),
    [config, payoutAddress],
  );
  const servicesBundle = useMemo(
    () => generateNativeServicesBundle(config),
    [config],
  );

  const activeConfigText =
    configTab === 'install-sh'
      ? installScript
      : configTab === 'bitcoin-conf'
        ? bitcoinConf
        : servicesBundle;
  const activeConfigFilename =
    configTab === 'install-sh'
      ? 'install-m910q.sh'
      : configTab === 'bitcoin-conf'
        ? 'bitcoin.conf'
        : 'vkhash-systemd-nginx.conf';

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const runRpcCommand = async (raw: string) => {
    const tokens = raw.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return;
    const [method, ...rawArgs] = tokens;
    const parsedArgs = rawArgs.map((arg) => {
      if (arg === 'true') return true;
      if (arg === 'false') return false;
      if (/^-?\d+(\.\d+)?$/.test(arg)) return Number(arg);
      return arg;
    });

    setRpcRunning(true);
    try {
      const result = await callBitcoinRpc(config, method, parsedArgs);
      setRpcOutput(JSON.stringify(result, null, 2));
    } catch (err) {
      setRpcOutput(err instanceof Error ? err.message : 'RPC call failed.');
    } finally {
      setRpcRunning(false);
    }
  };

  const handleRpcSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runRpcCommand(rpcInput);
  };

  const bc = snapshot.blockchain;
  const net = snapshot.network;
  const mp = snapshot.mempool;
  const mining = snapshot.mining;

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Node Status Overview Strip */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <span>Bitcoin Core Node</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className={snapshot.connected ? 'text-emerald-400 font-medium' : 'text-slate-400 font-normal'}>
                {snapshot.connected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
            <div className="text-xs text-slate-400 font-mono">
              RPC {config.protocol}://{config.host}:{config.port}
              <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
              Bitaxe Stratum {config.host}:{config.stratumPort}
              {snapshot.lastSyncedAt && (
                <>
                  <span aria-hidden="true" className="mx-2 text-slate-600">·</span>
                  Synced {new Date(snapshot.lastSyncedAt).toLocaleTimeString()}
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onSyncNow}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Connecting...' : snapshot.connected ? 'Refresh Node' : 'Connect & Sync'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-800">
          <div className="p-5">
            <div className="text-xs text-slate-400">Block Height</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
              {bc ? bc.blocks.toLocaleString() : '—'}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
              {bc ? `${(bc.verificationprogress * 100).toFixed(2)}% verified` : 'Waiting for RPC'}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">Peers &amp; Client</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
              {net ? `${net.connections} peers` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 font-mono mt-1 truncate">
              {net ? net.subversion.replaceAll('/', '') : `${config.network} network`}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">Mempool &amp; Templates</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
              {mp ? `${mp.size.toLocaleString()} txs` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-1">
              {mining ? `Net ${formatHashrateHps(mining.networkhashps)}` : 'getblocktemplate ready'}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs text-slate-400">Disk Footprint</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
              {bc
                ? formatBytesCompact(bc.size_on_disk)
                : config.prunedMb === 0
                  ? '~700+ GB'
                  : `≤ ${(config.prunedMb / 1000).toFixed(0)} GB`}
            </div>
            <div className="text-[11px] text-slate-500 font-mono mt-1">
              {bc
                ? bc.pruned
                  ? 'Pruned node'
                  : 'Full archival'
                : config.prunedMb === 0
                  ? 'Full unpruned chain'
                  : `Prune target ${config.prunedMb} MB`}
            </div>
          </div>
        </div>

        {snapshot.error && (
          <div className="px-6 py-3 border-t border-slate-800 bg-rose-500/5 text-xs text-rose-300">
            {snapshot.error}
          </div>
        )}
      </section>

      {/* Node Connection Settings */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Mini PC Node &amp; Stratum Settings</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Enter the LAN IP of your Mini PC running Bitcoin Core and your local Bitaxe Stratum server.
            </p>
          </div>

          <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
            {(['mainnet', 'testnet', 'regtest'] as BitcoinNetwork[]).map((netId) => (
              <button
                key={netId}
                type="button"
                onClick={() =>
                  onChangeConfig({
                    ...config,
                    network: netId,
                    port: netId === 'mainnet' ? 8332 : netId === 'testnet' ? 18332 : 18443,
                  })
                }
                className={`px-3 py-1 text-xs capitalize rounded transition-colors cursor-pointer ${
                  config.network === netId ? 'bg-slate-800 text-amber-300 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {netId}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label htmlFor="node-host" className="block text-slate-400 mb-1.5">
              Node Host / Mini PC LAN IP
            </label>
            <input
              id="node-host"
              type="text"
              value={config.host}
              onChange={(e) => onChangeConfig({ ...config, host: e.target.value })}
              placeholder="192.168.1.50"
              className="w-full px-3 py-2 font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="node-port" className="block text-slate-400 mb-1.5">
              Bitcoin RPC Port
            </label>
            <input
              id="node-port"
              type="number"
              value={config.port}
              onChange={(e) => onChangeConfig({ ...config, port: Number(e.target.value) || 8332 })}
              className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="stratum-port" className="block text-slate-400 mb-1.5">
              Bitaxe Stratum Port
            </label>
            <input
              id="stratum-port"
              type="number"
              value={config.stratumPort}
              onChange={(e) => onChangeConfig({ ...config, stratumPort: Number(e.target.value) || 3333 })}
              className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="prune-mb" className="block text-slate-400 mb-1.5">
              Prune Limit (MB · 0 = Full Chain)
            </label>
            <input
              id="prune-mb"
              type="number"
              min={0}
              step={500}
              value={config.prunedMb}
              onChange={(e) => {
                const rawVal = Number(e.target.value);
                const next = !Number.isFinite(rawVal) || rawVal <= 0 ? 0 : Math.max(550, rawVal);
                onChangeConfig({ ...config, prunedMb: next });
              }}
              className="w-full px-3 py-2 font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="rpc-user" className="block text-slate-400 mb-1.5">
              RPC Username
            </label>
            <input
              id="rpc-user"
              type="text"
              value={config.rpcUser}
              onChange={(e) => onChangeConfig({ ...config, rpcUser: e.target.value })}
              placeholder="vkhash"
              className="w-full px-3 py-2 font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <label htmlFor="rpc-pass" className="block text-slate-400 mb-1.5">
              RPC Password (Session Only)
            </label>
            <input
              id="rpc-pass"
              type="password"
              value={config.rpcPassword}
              onChange={(e) => onChangeConfig({ ...config, rpcPassword: e.target.value })}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="rpc-wallet" className="block text-slate-400 mb-1.5">
              Bitcoin Core Wallet Name (Optional)
            </label>
            <input
              id="rpc-wallet"
              type="text"
              value={config.walletName}
              onChange={(e) => onChangeConfig({ ...config, walletName: e.target.value })}
              placeholder="Leave blank for default loaded wallet"
              className="w-full px-3 py-2 font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>
        </div>
      </section>

      {/* Ready-to-Deploy Native Linux M910q Config (No Docker) */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Native Linux M910q Setup (No Docker)</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Install native Bitcoin Core + ckpool-solo + VkHash directly on Linux so your Bitaxes mine solo and VkHash opens right in your compositor or over LAN.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
              <button
                type="button"
                onClick={() => setConfigTab('install-sh')}
                className={`px-3 py-1 text-xs rounded transition-colors whitespace-nowrap cursor-pointer ${
                  configTab === 'install-sh' ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                install-m910q.sh
              </button>
              <button
                type="button"
                onClick={() => setConfigTab('bitcoin-conf')}
                className={`px-3 py-1 text-xs rounded transition-colors whitespace-nowrap cursor-pointer ${
                  configTab === 'bitcoin-conf' ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                bitcoin.conf
              </button>
              <button
                type="button"
                onClick={() => setConfigTab('services')}
                className={`px-3 py-1 text-xs rounded transition-colors whitespace-nowrap cursor-pointer ${
                  configTab === 'services' ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                systemd + nginx
              </button>
            </div>

            <button
              type="button"
              onClick={() => copyText('node-cfg', activeConfigText)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:border-slate-500 whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'node-cfg' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'node-cfg' ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  activeConfigFilename,
                  activeConfigText,
                  'text/plain;charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:border-slate-500 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        <pre className="p-5 text-xs font-mono text-slate-300 bg-[#0A0D12] overflow-x-auto leading-relaxed max-h-[360px]">
          {activeConfigText}
        </pre>
      </section>

      {/* Simple Bitcoin Core RPC Console */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-slate-400" />
            <h2 className="text-sm font-semibold text-slate-100">Node RPC Console</h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_RPC_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => {
                  setRpcInput(cmd);
                  void runRpcCommand(cmd);
                }}
                className="px-2.5 py-1 text-[11px] font-mono rounded border border-slate-800 bg-[#0A0D12] text-slate-300 hover:text-amber-300 hover:border-slate-700 transition-colors cursor-pointer"
              >
                {cmd}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleRpcSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={rpcInput}
            onChange={(e) => setRpcInput(e.target.value)}
            placeholder="getblockchaininfo"
            className="flex-1 px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
          />
          <button
            type="submit"
            disabled={rpcRunning}
            className="px-4 py-2 text-xs font-semibold rounded-md bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            {rpcRunning ? 'Running...' : 'Run RPC'}
          </button>
        </form>

        {rpcOutput && (
          <pre className="p-4 rounded-md border border-slate-800 bg-[#0A0D12] text-xs font-mono text-slate-300 overflow-x-auto max-h-[260px]">
            {rpcOutput}
          </pre>
        )}
      </section>
    </div>
  );
};
