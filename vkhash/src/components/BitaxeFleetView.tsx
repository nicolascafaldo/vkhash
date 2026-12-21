import React, { useMemo, useState } from 'react';
import { Check, Copy, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import {
  createDefaultSixBitaxeFleet,
  pollBitaxeDevice,
  pushStratumConfigToBitaxe,
  type BitaxeDevice,
  type BitaxeEdition,
  type NodeRpcConfig,
} from '../engine/bitcoinNodeRpc';

interface BitaxeFleetViewProps {
  devices: BitaxeDevice[];
  nodeConfig: NodeRpcConfig;
  payoutAddress: string | null;
  onChangeDevices: (next: BitaxeDevice[]) => void;
  onOpenWallet: () => void;
}

export const BitaxeFleetView: React.FC<BitaxeFleetViewProps> = ({
  devices,
  nodeConfig,
  payoutAddress,
  onChangeDevices,
  onOpenWallet,
}) => {
  const [nameInput, setNameInput] = useState<string>('');
  const [hostInput, setHostInput] = useState<string>('');
  const [editionInput, setEditionInput] = useState<BitaxeEdition>('white-602');
  const [polling, setPolling] = useState<boolean>(false);
  const [pushingId, setPushingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const stratumHost = nodeConfig.host.trim() || '192.168.1.50';
  const stratumPort = nodeConfig.stratumPort || 3333;
  const sampleWorker = `${payoutAddress || '<CREATE_WALLET_ADDRESS>'}.bitaxe-w1`;

  const totals = useMemo(() => {
    let onlineCount = 0;
    let totalGh = 0;
    let totalW = 0;
    let whiteCount = 0;
    let blackCount = 0;
    for (const d of devices) {
      if (d.edition === 'white-602') whiteCount++;
      else if (d.edition === 'black-602') blackCount++;
      if (d.online) {
        onlineCount++;
        if (d.hashRateGh) totalGh += d.hashRateGh;
        if (d.powerW) totalW += d.powerW;
      }
    }
    return { onlineCount, totalGh, totalW, whiteCount, blackCount };
  }, [devices]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleAddDevice = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanHost = hostInput.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!cleanHost) return;
    const label = nameInput.trim() || `bitaxe-${String(devices.length + 1).padStart(2, '0')}`;
    const newDevice: BitaxeDevice = {
      id: `bx_${Date.now().toString(36)}`,
      name: label,
      edition: editionInput,
      host: cleanHost,
      lastSeenAt: null,
      online: false,
      error: null,
      hashRateGh: null,
      tempC: null,
      vrTempC: null,
      powerW: null,
      voltageMv: null,
      fanRpm: null,
      bestDiff: null,
      stratumUrl: null,
      stratumUser: null,
      firmware: null,
    };
    onChangeDevices([...devices, newDevice]);
    setNameInput('');
    setHostInput('');
  };

  const handleUpdateHost = (id: string, nextHost: string) => {
    onChangeDevices(
      devices.map((d) =>
        d.id === id ? { ...d, host: nextHost.replace(/^https?:\/\//i, '').trim() } : d,
      ),
    );
  };

  const handlePollAll = async () => {
    if (devices.length === 0) return;
    setPolling(true);
    setStatusMessage(null);
    const updated = await Promise.all(devices.map((d) => pollBitaxeDevice(d)));
    onChangeDevices(updated);
    setPolling(false);
  };

  const handlePollSingle = async (device: BitaxeDevice) => {
    setPolling(true);
    const updated = await pollBitaxeDevice(device);
    onChangeDevices(devices.map((d) => (d.id === device.id ? updated : d)));
    setPolling(false);
  };

  const handlePushConfig = async (device: BitaxeDevice) => {
    if (!payoutAddress) {
      setStatusMessage({
        ok: false,
        text: 'Create or select an active Bitcoin wallet address first so your Bitaxe knows where to pay solo blocks.',
      });
      return;
    }
    setPushingId(device.id);
    setStatusMessage(null);
    const workerTag = device.name.replace(/[^a-zA-Z0-9_-]/g, '') || 'bitaxe';
    const workerUser = `${payoutAddress}.${workerTag}`;
    const res = await pushStratumConfigToBitaxe(device.host, stratumHost, stratumPort, workerUser, 'x');
    setStatusMessage({ ok: res.ok, text: res.message });
    setPushingId(null);
    if (res.ok) {
      const refreshed = await pollBitaxeDevice(device);
      onChangeDevices(devices.map((d) => (d.id === device.id ? refreshed : d)));
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Node-to-Bitaxe Stratum Connection Card */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Local Solo Stratum Server Details</h2>
            <p className="text-xs text-slate-400 mt-1">
              Point your Bitaxe Gamma 602 miners at your Mini PC&apos;s Stratum port so they hash directly against your local Bitcoin node and pay into your wallet.
            </p>
          </div>
          {!payoutAddress && (
            <button
              type="button"
              onClick={onOpenWallet}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap cursor-pointer"
            >
              Create Payout Wallet
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="rounded-md border border-slate-800 bg-[#0A0D12] p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Stratum URL</span>
              <button
                type="button"
                onClick={() => copyText('stratum-host', stratumHost)}
                className="text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'stratum-host' ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedKey === 'stratum-host' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="text-sm font-mono text-slate-100 truncate">{stratumHost}</div>
            <div className="text-[11px] font-mono text-slate-500">Port {stratumPort} · Password x</div>
          </div>

          <div className="md:col-span-2 rounded-md border border-slate-800 bg-[#0A0D12] p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Stratum User (Payout Address.Worker)</span>
              {payoutAddress && (
                <button
                  type="button"
                  onClick={() => copyText('stratum-user', sampleWorker)}
                  className="text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'stratum-user' ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedKey === 'stratum-user' ? 'Copied' : 'Copy'}</span>
                </button>
              )}
            </div>
            <div className="text-xs sm:text-sm font-mono text-amber-300 break-all">{sampleWorker}</div>
            <div className="text-[11px] text-slate-500">
              100% of any solved block reward goes straight to this Native SegWit address with zero pool fees.
            </div>
          </div>
        </div>
      </section>

      {/* Register & Manage LAN Bitaxe Devices */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">LAN Bitaxe Fleet</h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
              {devices.length} units ({totals.whiteCount} White 602 · {totals.blackCount} Black 602) · {totals.onlineCount} online ·{' '}
              {totals.totalGh > 0 ? `${(totals.totalGh / 1000).toFixed(2)} TH/s` : '0.00 TH/s'} ·{' '}
              {totals.totalW > 0 ? `${totals.totalW.toFixed(1)} W` : '0 W'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handlePollAll()}
            disabled={polling || devices.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-100 hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
            <span>{polling ? 'Polling LAN...' : 'Poll All Bitaxes'}</span>
          </button>
        </div>

        <form onSubmit={handleAddDevice} className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-44">
            <label htmlFor="bx-name" className="block text-xs text-slate-400 mb-1.5">
              Miner Name
            </label>
            <input
              id="bx-name"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder={`bitaxe-${String(devices.length + 1).padStart(2, '0')}`}
              className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <div>
            <span className="block text-xs text-slate-400 mb-1.5">Edition</span>
            <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
              <button
                type="button"
                onClick={() => setEditionInput('white-602')}
                className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                  editionInput === 'white-602' ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400'
                }`}
              >
                White 602
              </button>
              <button
                type="button"
                onClick={() => setEditionInput('black-602')}
                className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                  editionInput === 'black-602' ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400'
                }`}
              >
                Black 602
              </button>
            </div>
          </div>

          <div className="flex-1 min-w-[180px]">
            <label htmlFor="bx-host" className="block text-xs text-slate-400 mb-1.5">
              Bitaxe LAN IP Address
            </label>
            <input
              id="bx-host"
              type="text"
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              placeholder="192.168.1.107"
              className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Bitaxe</span>
          </button>
        </form>

        {statusMessage && (
          <div
            className={`text-xs rounded-md px-3.5 py-2.5 border ${
              statusMessage.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        <div className="rounded-md border border-slate-800 overflow-hidden">
          {devices.length === 0 ? (
            <div className="py-10 px-6 text-center space-y-3 bg-[#0A0D12]">
              <p className="text-xs text-slate-400">
                No Bitaxe miners registered yet. Load your 6-unit fleet (3 White 602 + 3 Black 602) or add one manually above.
              </p>
              <button
                type="button"
                onClick={() => onChangeDevices(createDefaultSixBitaxeFleet())}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                Load 6× Gamma 602 (3 White + 3 Black)
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 bg-[#0D111A]">
                    <th className="py-2.5 px-4 font-medium">Miner &amp; Edition</th>
                    <th className="py-2.5 px-4 font-medium">LAN IP</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Hashrate</th>
                    <th className="py-2.5 px-4 font-medium text-right">ASIC Temp</th>
                    <th className="py-2.5 px-4 font-medium text-right">Power</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
                  {devices.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-800/25">
                      <td className="py-2.5 px-4 font-sans whitespace-nowrap">
                        <div className="font-medium text-slate-100">{d.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {d.edition === 'white-602'
                            ? 'White Gamma 602'
                            : d.edition === 'black-602'
                              ? 'Black Gamma 602'
                              : 'Bitaxe Gamma 602'}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <input
                          type="text"
                          aria-label={`LAN IP for ${d.name}`}
                          value={d.host}
                          onChange={(e) => handleUpdateHost(d.id, e.target.value)}
                          className="w-32 px-2 py-1 text-xs font-mono rounded bg-[#0A0D12] border border-slate-800 text-slate-200 focus:outline-none focus:border-amber-500/70"
                        />
                      </td>
                      <td className="py-2.5 px-4 font-sans whitespace-nowrap">
                        <span className={d.online ? 'text-emerald-400' : 'text-slate-400'}>
                          {d.online ? 'Online' : d.error ? 'Unreachable' : 'Not Polled'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-200">
                        {d.hashRateGh !== null ? `${d.hashRateGh.toFixed(0)} GH/s` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-200">
                        {d.tempC !== null ? `${d.tempC.toFixed(1)} °C` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-200">
                        {d.powerW !== null ? `${d.powerW.toFixed(1)} W` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-sans whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => void handlePushConfig(d)}
                            disabled={pushingId === d.id}
                            className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                            title="Push local node Stratum URL & active wallet address to this Bitaxe via AxeOS API"
                          >
                            <Send className="w-3 h-3" />
                            <span>{pushingId === d.id ? 'Sending...' : 'Point at Node'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePollSingle(d)}
                            className="text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            Poll
                          </button>
                          <button
                            type="button"
                            onClick={() => onChangeDevices(devices.filter((item) => item.id !== d.id))}
                            title="Remove Bitaxe"
                            className="text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
