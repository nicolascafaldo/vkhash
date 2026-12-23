import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, RefreshCw, RotateCcw } from 'lucide-react';
import type { BitaxeDevice, NodeSnapshot } from '../engine/bitcoinNodeRpc';
import {
  buildBreakdownCsv,
  computeMiningBreakdown,
  DEFAULT_MINING_CALC_INPUTS,
  formatChancePercent,
  formatDurationYears,
  formatOneInOdds,
  formatSatsCompact,
  formatUsd,
  MINING_CALC_PRESETS,
  type MiningCalcInputs,
} from '../engine/miningCalculator';

interface MiningCalculatorViewProps {
  inputs: MiningCalcInputs;
  onChangeInputs: (next: MiningCalcInputs) => void;
  devices: BitaxeDevice[];
  nodeSnapshot: NodeSnapshot;
}

type FieldKey = keyof MiningCalcInputs;

interface FieldSpec {
  key: FieldKey;
  label: string;
  unit: string;
  step: string;
  placeholder: string;
  hint: string;
}

const HARDWARE_FIELDS: FieldSpec[] = [
  {
    key: 'minerCount',
    label: 'Miners',
    unit: 'units',
    step: '1',
    placeholder: '6',
    hint: 'e.g. 6 Gamma 602s',
  },
  {
    key: 'hashratePerMinerTh',
    label: 'Hashrate / Miner',
    unit: 'TH/s',
    step: '0.05',
    placeholder: '1.2',
    hint: 'Stock 602 ≈ 1.2 TH/s',
  },
  {
    key: 'wattsPerMiner',
    label: 'Power / Miner',
    unit: 'W DC',
    step: '0.5',
    placeholder: '18',
    hint: 'Stock 602 ≈ 18 W',
  },
  {
    key: 'hostOverheadWatts',
    label: 'Node / Switch Draw',
    unit: 'W wall',
    step: '1',
    placeholder: '12',
    hint: 'M910q idle ≈ 10–12 W',
  },
  {
    key: 'psuEfficiencyPct',
    label: 'PSU Efficiency',
    unit: '%',
    step: '1',
    placeholder: '88',
    hint: 'Mean Well 5V ≈ 88%',
  },
  {
    key: 'hardwareCostUsd',
    label: 'Hardware Cost',
    unit: 'USD',
    step: '10',
    placeholder: '720',
    hint: 'Optional (0 to ignore)',
  },
];

const MARKET_FIELDS: FieldSpec[] = [
  {
    key: 'electricityRateUsd',
    label: 'Electricity Rate',
    unit: '$/kWh',
    step: '0.01',
    placeholder: '0.15',
    hint: 'From utility bill',
  },
  {
    key: 'networkHashrateEh',
    label: 'Bitcoin Network',
    unit: 'EH/s',
    step: '10',
    placeholder: '850',
    hint: 'Global BTC hashrate',
  },
  {
    key: 'blockRewardBtc',
    label: 'Block Reward',
    unit: 'BTC',
    step: '0.01',
    placeholder: '3.125',
    hint: '3.125 subsidy + fees',
  },
  {
    key: 'btcPriceUsd',
    label: 'BTC Price',
    unit: 'USD',
    step: '500',
    placeholder: '95000',
    hint: 'For block & pool USD',
  },
  {
    key: 'poolFeePct',
    label: 'Pool Fee',
    unit: '%',
    step: '0.1',
    placeholder: '1.0',
    hint: 'FPPS/PPLNS ≈ 1–2%',
  },
  {
    key: 'poolMinPayoutSats',
    label: 'Min Pool Payout',
    unit: 'sats',
    step: '1000',
    placeholder: '10000',
    hint: 'LN 10k · On-chain 100k+',
  },
];

function toDraftMap(inputs: MiningCalcInputs): Record<FieldKey, string> {
  return {
    minerCount: String(inputs.minerCount ?? DEFAULT_MINING_CALC_INPUTS.minerCount),
    hashratePerMinerTh: String(inputs.hashratePerMinerTh ?? DEFAULT_MINING_CALC_INPUTS.hashratePerMinerTh),
    wattsPerMiner: String(inputs.wattsPerMiner ?? DEFAULT_MINING_CALC_INPUTS.wattsPerMiner),
    hostOverheadWatts: String(inputs.hostOverheadWatts ?? DEFAULT_MINING_CALC_INPUTS.hostOverheadWatts),
    psuEfficiencyPct: String(inputs.psuEfficiencyPct ?? DEFAULT_MINING_CALC_INPUTS.psuEfficiencyPct),
    electricityRateUsd: String(inputs.electricityRateUsd ?? DEFAULT_MINING_CALC_INPUTS.electricityRateUsd),
    networkHashrateEh: String(inputs.networkHashrateEh ?? DEFAULT_MINING_CALC_INPUTS.networkHashrateEh),
    blockRewardBtc: String(inputs.blockRewardBtc ?? DEFAULT_MINING_CALC_INPUTS.blockRewardBtc),
    btcPriceUsd: String(inputs.btcPriceUsd ?? DEFAULT_MINING_CALC_INPUTS.btcPriceUsd),
    hardwareCostUsd: String(inputs.hardwareCostUsd ?? DEFAULT_MINING_CALC_INPUTS.hardwareCostUsd),
    poolFeePct: String(inputs.poolFeePct ?? DEFAULT_MINING_CALC_INPUTS.poolFeePct),
    poolMinPayoutSats: String(inputs.poolMinPayoutSats ?? DEFAULT_MINING_CALC_INPUTS.poolMinPayoutSats),
  };
}

export const MiningCalculatorView: React.FC<MiningCalculatorViewProps> = ({
  inputs,
  onChangeInputs,
  devices,
  nodeSnapshot,
}) => {
  const [drafts, setDrafts] = useState<Record<FieldKey, string>>(() => toDraftMap(inputs));
  const [copiedCsv, setCopiedCsv] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'open-source' | 'closed'>('all');

  const summary = useMemo(() => computeMiningBreakdown(inputs), [inputs]);

  const liveStats = useMemo(() => {
    const online = devices.filter((d) => d.online);
    const ghValues = online
      .map((d) => d.hashRateGh)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const wattValues = online
      .map((d) => d.powerW)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const liveNetworkEh =
      nodeSnapshot.connected && nodeSnapshot.mining?.networkhashps
        ? nodeSnapshot.mining.networkhashps / 1e18
        : null;
    return {
      onlineCount: online.length,
      avgTh:
        ghValues.length > 0
          ? ghValues.reduce((acc, v) => acc + v, 0) / ghValues.length / 1000
          : null,
      avgWatts:
        wattValues.length > 0
          ? wattValues.reduce((acc, v) => acc + v, 0) / wattValues.length
          : null,
      liveNetworkEh,
      hasAnyLive: online.length > 0 || liveNetworkEh !== null,
    };
  }, [devices, nodeSnapshot]);

  const applyInputs = (next: MiningCalcInputs) => {
    onChangeInputs(next);
    setDrafts(toDraftMap(next));
  };

  const handleFieldChange = (key: FieldKey, rawValue: string) => {
    setDrafts((prev) => ({ ...prev, [key]: rawValue }));
    setSyncNotice(null);
    const parsed = Number(rawValue);
    if (rawValue.trim() === '') {
      onChangeInputs({ ...inputs, [key]: 0 });
    } else if (Number.isFinite(parsed) && parsed >= 0) {
      onChangeInputs({ ...inputs, [key]: parsed });
    }
  };

  const handleFieldBlur = (key: FieldKey) => {
    setDrafts((prev) => ({ ...prev, [key]: String(inputs[key]) }));
  };

  const handleApplyPreset = (patch: Partial<MiningCalcInputs>) => {
    setSyncNotice(null);
    applyInputs({ ...inputs, ...patch });
  };

  const handleSyncLive = () => {
    const patch: Partial<MiningCalcInputs> = {};
    const notes: string[] = [];

    if (liveStats.onlineCount > 0) {
      patch.minerCount = liveStats.onlineCount;
      notes.push(`${liveStats.onlineCount} online Bitaxe${liveStats.onlineCount === 1 ? '' : 's'}`);
    }
    if (liveStats.avgTh !== null) {
      patch.hashratePerMinerTh = Number(liveStats.avgTh.toFixed(3));
      notes.push(`${liveStats.avgTh.toFixed(2)} TH/s avg`);
    }
    if (liveStats.avgWatts !== null) {
      patch.wattsPerMiner = Number(liveStats.avgWatts.toFixed(1));
      notes.push(`${liveStats.avgWatts.toFixed(1)} W avg`);
    }
    if (liveStats.liveNetworkEh !== null) {
      patch.networkHashrateEh = Number(liveStats.liveNetworkEh.toFixed(1));
      notes.push(`${liveStats.liveNetworkEh.toFixed(1)} EH/s from local node`);
    }

    if (notes.length === 0) {
      setSyncNotice('No live node or polled Bitaxe metrics yet. Poll your fleet or sync your node first, or fill in the blanks below.');
      return;
    }

    applyInputs({ ...inputs, ...patch });
    setSyncNotice(`Filled from live telemetry: ${notes.join(' · ')}.`);
  };

  const handleCopyCsv = async () => {
    try {
      await navigator.clipboard.writeText(buildBreakdownCsv(inputs, summary));
      setCopiedCsv(true);
      window.setTimeout(() => setCopiedCsv(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadCsv = () => {
    const csv = buildBreakdownCsv(inputs, summary);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vkhash-odds-pool-${inputs.minerCount}x-${summary.totalTh.toFixed(1)}TH.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderField = (field: FieldSpec) => (
    <div key={field.key} className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={`calc-${field.key}`} className="text-xs font-medium text-slate-300 truncate">
          {field.label}
        </label>
        <span className="text-[11px] font-mono text-slate-500 shrink-0">{field.unit}</span>
      </div>
      <input
        id={`calc-${field.key}`}
        type="number"
        inputMode="decimal"
        min="0"
        step={field.step}
        value={drafts[field.key]}
        onChange={(e) => handleFieldChange(field.key, e.target.value)}
        onBlur={() => handleFieldBlur(field.key)}
        placeholder={field.placeholder}
        className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/80 transition-colors"
      />
      <p className="text-[11px] text-slate-500 truncate">{field.hint}</p>
    </div>
  );

  const payoutWaitLabel = !Number.isFinite(summary.daysToPayoutThreshold)
    ? '—'
    : summary.daysToPayoutThreshold < 1
      ? `${(summary.daysToPayoutThreshold * 24).toFixed(1)} hrs`
      : summary.daysToPayoutThreshold < 365
        ? `${summary.daysToPayoutThreshold.toFixed(1)} days`
        : `${(summary.daysToPayoutThreshold / 365.25).toFixed(1)} yrs`;

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      {/* Fill-in-the-Blanks Input Panel */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-100">
              Solo Odds, Pool Payouts &amp; Power Calculator
            </h2>
            <p className="text-xs text-slate-400">
              Fill in your miners, wattage, utility rate, and pool fee below. Every solo probability, pool payout rate, and electricity cost updates automatically.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncLive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Pull average hashrate/watts from polled Bitaxe miners and network hashrate from your synced Bitcoin node"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>{liveStats.hasAnyLive ? 'Fill from Live Fleet / Node' : 'Pull Live Stats'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSyncNotice(null);
                applyInputs(DEFAULT_MINING_CALC_INPUTS);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Quick Hardware Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500 mr-1">Quick Fill:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {MINING_CALC_PRESETS.map((preset) => {
              const isSelected =
                inputs.minerCount === preset.patch.minerCount &&
                inputs.hashratePerMinerTh === preset.patch.hashratePerMinerTh &&
                inputs.wattsPerMiner === preset.patch.wattsPerMiner;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.patch)}
                  className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'bg-[#0A0D12] border border-slate-800 text-slate-300 hover:border-slate-700 hover:text-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {syncNotice && (
          <div className="text-xs rounded-md px-3.5 py-2.5 border border-slate-700 bg-[#0A0D12] text-slate-300">
            {syncNotice}
          </div>
        )}

        {/* Balanced 2 x 6 Fill-in-the-Blanks Grid */}
        <div className="space-y-5 pt-2 border-t border-slate-800/80">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {HARDWARE_FIELDS.map(renderField)}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-4 border-t border-slate-800/60">
            {MARKET_FIELDS.map(renderField)}
          </div>
        </div>
      </section>

      {/* Auto-Populated 4-Column Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-800 rounded-lg bg-[#111620] divide-y sm:divide-y-0 sm:divide-x divide-slate-800">
        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-400">Total Fleet Hashrate</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100">
            {summary.totalTh >= 1000
              ? `${(summary.totalTh / 1000).toFixed(2)} PH/s`
              : `${summary.totalTh.toFixed(2)} TH/s`}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400">
            {summary.totalGh.toLocaleString(undefined, { maximumFractionDigits: 0 })} GH/s ·{' '}
            {formatChancePercent(summary.networkSharePct)} share
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-400">Wall Power &amp; Electric Cost</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-300">
            {formatUsd(summary.monthlyCostUsd)}
            <span className="text-xs font-normal text-slate-400"> / mo</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400">
            {summary.totalWallWatts.toFixed(1)} W wall ({summary.dcAmpsAt5V.toFixed(1)} A @ 5V) ·{' '}
            {summary.chipEfficiencyJPerTh > 0 ? `${summary.chipEfficiencyJPerTh.toFixed(1)} J/TH` : '—'}
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-400">Pool Payout Rate ({summary.poolFeePct}% Fee)</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-sky-300">
            {formatUsd(summary.poolMonthlyUsd)}
            <span className="text-xs font-normal text-slate-400"> / mo</span>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400">
            {formatSatsCompact(summary.poolDailySats)}/day · ${summary.poolUsdPerThDay.toFixed(3)}/TH/d
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-400">Solo Block Odds (1 Year)</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400">
            {formatOneInOdds(summary.yearlyOneInX)}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-400">
            {formatChancePercent(summary.yearlyChancePct)} · Avg {formatDurationYears(summary.expectedYearsPerHit)}
          </div>
        </div>
      </section>

      {/* Primary Table: Timeframe Breakdown */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-100">
              Timeframe Breakdown — Solo Chances, Pool Payouts &amp; Power Costs
            </h3>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              Hashprice: {summary.poolSatsPerThDay.toFixed(1)} sats/TH/d (${summary.poolUsdPerThDay.toFixed(4)}/TH/d) · Min Payout ({inputs.poolMinPayoutSats.toLocaleString()} sats): {payoutWaitLabel} · Pool Break-even: ${summary.breakEvenElectricRateUsd.toFixed(3)}/kWh
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCsv ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCsv ? 'Copied CSV' : 'Copy CSV'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0D111A] text-slate-400">
                <th className="py-3 px-4 font-medium whitespace-nowrap">Timeframe</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Blocks</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Solo Chance</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Solo Odds</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Pool Payout</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Energy (kWh)</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Electric Cost</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Pool Net</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">If 1 Solo Block</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
              {summary.rows.map((row) => {
                const highlightRow = row.id === 'day' || row.id === 'month' || row.id === 'year';
                return (
                  <tr
                    key={row.id}
                    className={`transition-colors hover:bg-slate-800/35 ${
                      highlightRow ? 'bg-slate-900/35' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-sans whitespace-nowrap">
                      <span className="font-medium text-slate-100">{row.label}</span>
                      <span className="text-slate-500 ml-2 text-[11px]">{row.sublabel}</span>
                    </td>
                    <td className="py-3 px-4 text-right text-slate-300">
                      {row.blocks.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right text-emerald-400 font-medium">
                      {formatChancePercent(row.chancePercent)}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-100 whitespace-nowrap">
                      {formatOneInOdds(row.oneInX)}
                    </td>
                    <td className="py-3 px-4 text-right text-sky-300 whitespace-nowrap">
                      <span>{formatSatsCompact(row.poolPayoutSats)}</span>
                      <span className="text-slate-400 ml-1.5">({formatUsd(row.poolPayoutUsd)})</span>
                    </td>
                    <td className="py-3 px-4 text-right text-slate-300">
                      {row.kwh >= 100
                        ? row.kwh.toLocaleString(undefined, { maximumFractionDigits: 1 })
                        : row.kwh.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-right text-amber-300">
                      {formatUsd(row.electricCostUsd)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-medium ${
                        row.poolNetUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatUsd(row.poolNetUsd)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-medium ${
                        row.ifHitNetUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatUsd(row.ifHitNetUsd)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Secondary Table: Fleet Scale Comparison (1 to 100 Miners) */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Fleet Scaling Comparison (1 to 100 Miners)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Auto-populated using {inputs.hashratePerMinerTh} TH/s and {inputs.wattsPerMiner} W per miner, ${inputs.electricityRateUsd}/kWh power, and {inputs.poolFeePct}% pool fee. Click any row to set that fleet size.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0D111A] text-slate-400">
                <th className="py-3 px-4 font-medium whitespace-nowrap">Fleet Size</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Total Hashrate</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">5V DC Load</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Wall Power</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Pool / Mo</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Power / Mo</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Pool Net / Mo</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Yearly Solo Odds</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Yearly Chance</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Avg Block Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
              {summary.scalingRows.map((row) => (
                <tr
                  key={row.minerCount}
                  onClick={() => applyInputs({ ...inputs, minerCount: row.minerCount })}
                  className={`cursor-pointer transition-colors ${
                    row.isCurrent
                      ? 'bg-amber-500/10 hover:bg-amber-500/15'
                      : 'hover:bg-slate-800/35'
                  }`}
                >
                  <td className="py-3 px-4 font-sans whitespace-nowrap">
                    <span className={row.isCurrent ? 'font-semibold text-amber-300' : 'font-medium text-slate-100'}>
                      {row.minerCount} {row.minerCount === 1 ? 'Miner' : 'Miners'}
                    </span>
                    {row.isCurrent && (
                      <span className="ml-2 text-[11px] text-amber-400/90">· Active</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-100 whitespace-nowrap">
                    {row.totalTh.toFixed(2)} TH/s
                  </td>
                  <td className="py-3 px-4 text-right text-slate-300 whitespace-nowrap">
                    {row.dcWatts.toLocaleString(undefined, { maximumFractionDigits: 0 })} W · {row.dcAmps5V.toFixed(1)} A
                  </td>
                  <td className="py-3 px-4 text-right text-slate-300 whitespace-nowrap">
                    {row.wallWatts >= 1000
                      ? `${(row.wallWatts / 1000).toFixed(2)} kW`
                      : `${row.wallWatts.toFixed(1)} W`}
                  </td>
                  <td className="py-3 px-4 text-right text-sky-300 whitespace-nowrap">
                    {formatUsd(row.poolMonthlyUsd)}
                    <span className="text-slate-500 ml-1">({formatSatsCompact(row.poolMonthlySats)})</span>
                  </td>
                  <td className="py-3 px-4 text-right text-amber-300 whitespace-nowrap">
                    {formatUsd(row.monthlyCostUsd)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-medium whitespace-nowrap ${
                      row.poolMonthlyNetUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatUsd(row.poolMonthlyNetUsd)}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-100 whitespace-nowrap">
                    {formatOneInOdds(row.yearlyOneInX)}
                  </td>
                  <td className="py-3 px-4 text-right text-emerald-400 whitespace-nowrap">
                    {formatChancePercent(row.yearlyChancePct)}
                  </td>
                  <td className="py-3 px-4 text-right text-slate-400 whitespace-nowrap">
                    {formatDurationYears(row.expectedYearsPerBlock)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Third Table: Other $100 - $200 Solo Miners Comparison */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              $100 – $200 Solo Miners Comparison (Single Unit)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Live comparison at your ${inputs.electricityRateUsd}/kWh electric rate, {inputs.networkHashrateEh} EH/s network, and {inputs.poolFeePct}% pool fee. Click <span className="text-slate-200">Load Specs</span> to plug any miner into the calculator and 1–100 scaling table above.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0A0D12] border border-slate-800 shrink-0">
            {(
              [
                { id: 'all', label: 'All Models' },
                { id: 'open-source', label: 'Open-Source' },
                { id: 'closed', label: 'Plug & Play' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCatalogFilter(tab.id)}
                className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  catalogFilter === tab.id
                    ? 'bg-slate-800 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0D111A] text-slate-400">
                <th className="py-3 px-4 font-medium whitespace-nowrap">Miner &amp; Hardware</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Price · $/TH</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Hashrate</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Power · Eff.</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Power / Mo</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Pool / Mo</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Yearly Solo Odds</th>
                <th className="py-3 px-4 font-medium text-right whitespace-nowrap">Calculator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
              {summary.catalogRows
                .filter((item) => {
                  if (catalogFilter === 'open-source') return item.model.openSource;
                  if (catalogFilter === 'closed') return !item.model.openSource;
                  return true;
                })
                .map(({ model, efficiencyJPerTh, usdPerTh, monthlyPowerUsd, poolMonthlyUsd, yearlyOneInX, yearlyChancePct }) => {
                  const isLoaded =
                    Math.abs(inputs.hashratePerMinerTh - model.hashrateTh) < 0.01 &&
                    Math.abs(inputs.wattsPerMiner - model.watts) < 0.5;
                  return (
                    <tr
                      key={model.id}
                      className={`transition-colors ${
                        isLoaded ? 'bg-amber-500/10 hover:bg-amber-500/15' : 'hover:bg-slate-800/35'
                      }`}
                    >
                      <td className="py-3 px-4 font-sans min-w-[240px]">
                        <div className="flex items-center gap-2">
                          <span className={isLoaded ? 'font-semibold text-amber-300' : 'font-medium text-slate-100'}>
                            {model.name}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            · {model.chip}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {model.powerInput} · {model.note}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="text-slate-100">{model.priceRange}</div>
                        <div className="text-[11px] text-slate-500">~${Math.round(usdPerTh)}/TH</div>
                      </td>
                      <td className="py-3 px-4 text-right text-slate-100 whitespace-nowrap">
                        {model.hashrateTh.toFixed(2)} TH/s
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="text-slate-200">{model.watts} W</div>
                        <div className="text-[11px] text-slate-500">{efficiencyJPerTh.toFixed(1)} J/TH</div>
                      </td>
                      <td className="py-3 px-4 text-right text-amber-300 whitespace-nowrap">
                        {formatUsd(monthlyPowerUsd)}
                      </td>
                      <td className="py-3 px-4 text-right text-sky-300 whitespace-nowrap">
                        {formatUsd(poolMonthlyUsd)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="text-slate-100">{formatOneInOdds(yearlyOneInX)}</div>
                        <div className="text-[11px] text-emerald-400">{formatChancePercent(yearlyChancePct)}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-sans whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            const count = Math.max(1, inputs.minerCount);
                            applyInputs({
                              ...inputs,
                              hashratePerMinerTh: model.hashrateTh,
                              wattsPerMiner: model.watts,
                              hardwareCostUsd: model.refPriceUsd * count,
                            });
                            setSyncNotice(
                              `Loaded ${model.name} (${model.hashrateTh} TH/s · ${model.watts} W · ~$${model.refPriceUsd}/unit) across ${count} ${count === 1 ? 'miner' : 'miners'}.`,
                            );
                          }}
                          className={`px-2.5 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            isLoaded
                              ? 'bg-amber-500/20 text-amber-300 font-medium'
                              : 'border border-slate-700 bg-[#0A0D12] text-slate-200 hover:border-amber-500/60 hover:text-amber-300'
                          }`}
                        >
                          {isLoaded ? 'Loaded' : 'Load Specs'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
