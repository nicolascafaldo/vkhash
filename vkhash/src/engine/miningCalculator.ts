/**
 * Pure Bitcoin solo mining probability, power, and electricity cost calculator.
 * Uses log1p / expm1 for full IEEE-754 precision on very small solo-block odds.
 */

export interface MiningCalcInputs {
  minerCount: number;
  hashratePerMinerTh: number;
  wattsPerMiner: number;
  hostOverheadWatts: number;
  psuEfficiencyPct: number;
  electricityRateUsd: number;
  networkHashrateEh: number;
  blockRewardBtc: number;
  btcPriceUsd: number;
  hardwareCostUsd: number;
  poolFeePct: number;
  poolMinPayoutSats: number;
}

export const DEFAULT_MINING_CALC_INPUTS: MiningCalcInputs = {
  minerCount: 6,
  hashratePerMinerTh: 1.2,
  wattsPerMiner: 18,
  hostOverheadWatts: 12,
  psuEfficiencyPct: 88,
  electricityRateUsd: 0.15,
  networkHashrateEh: 850,
  blockRewardBtc: 3.125,
  btcPriceUsd: 95000,
  hardwareCostUsd: 720,
  poolFeePct: 1.0,
  poolMinPayoutSats: 10000,
};

export interface CalcPreset {
  id: string;
  label: string;
  patch: Partial<MiningCalcInputs>;
}

export const MINING_CALC_PRESETS: CalcPreset[] = [
  {
    id: 'six-stock',
    label: '6× Gamma 602 (Stock)',
    patch: {
      minerCount: 6,
      hashratePerMinerTh: 1.2,
      wattsPerMiner: 18,
      hostOverheadWatts: 12,
      psuEfficiencyPct: 88,
      hardwareCostUsd: 720,
    },
  },
  {
    id: 'six-oc',
    label: '6× Gamma 602 (Overclocked)',
    patch: {
      minerCount: 6,
      hashratePerMinerTh: 1.6,
      wattsPerMiner: 26,
      hostOverheadWatts: 12,
      psuEfficiencyPct: 88,
      hardwareCostUsd: 720,
    },
  },
  {
    id: 'single-602',
    label: '1× Gamma 602',
    patch: {
      minerCount: 1,
      hashratePerMinerTh: 1.2,
      wattsPerMiner: 18,
      hostOverheadWatts: 0,
      psuEfficiencyPct: 88,
      hardwareCostUsd: 120,
    },
  },
  {
    id: 'sixteen-rack',
    label: '16× Gamma 602 (2U Rack)',
    patch: {
      minerCount: 16,
      hashratePerMinerTh: 1.2,
      wattsPerMiner: 18,
      hostOverheadWatts: 15,
      psuEfficiencyPct: 89,
      hardwareCostUsd: 1920,
    },
  },
  {
    id: 'hundred-farm',
    label: '100× Gamma 602',
    patch: {
      minerCount: 100,
      hashratePerMinerTh: 1.2,
      wattsPerMiner: 18,
      hostOverheadWatts: 25,
      psuEfficiencyPct: 90,
      hardwareCostUsd: 12000,
    },
  },
];

export interface SoloMinerModel {
  id: string;
  name: string;
  chip: string;
  priceRange: string;
  refPriceUsd: number;
  hashrateTh: number;
  watts: number;
  powerInput: string;
  openSource: boolean;
  note: string;
}

export const SOLO_MINER_CATALOG: SoloMinerModel[] = [
  {
    id: 'bitaxe-gamma-602',
    name: 'Bitaxe Gamma 602',
    chip: '1× BM1370',
    priceRange: '$100–$140',
    refPriceUsd: 120,
    hashrateTh: 1.2,
    watts: 18,
    powerInput: '5V DC barrel',
    openSource: true,
    note: 'Open-source AxeOS · Top single-chip efficiency (your current fleet)',
  },
  {
    id: 'nerdaxe-gamma-601',
    name: 'NerdAxe Gamma (601)',
    chip: '1× BM1370',
    priceRange: '$120–$170',
    refPriceUsd: 145,
    hashrateTh: 1.2,
    watts: 18,
    powerInput: '5V USB-C / barrel',
    openSource: true,
    note: 'Open-source AxeOS · Same BM1370 chip with 1.9" color LCD',
  },
  {
    id: 'bitaxe-gt-801',
    name: 'Bitaxe Gamma Turbo (GT-801)',
    chip: '2× BM1370',
    priceRange: '$170–$200',
    refPriceUsd: 190,
    hashrateTh: 2.2,
    watts: 36,
    powerInput: '12V XT30',
    openSource: true,
    note: 'Open-source AxeOS · Dual BM1370 board (~2× a Gamma 602)',
  },
  {
    id: 'avalon-nano-3',
    name: 'Canaan Avalon Nano 3',
    chip: 'Canaan 4nm',
    priceRange: '$140–$180',
    refPriceUsd: 160,
    hashrateTh: 4.0,
    watts: 140,
    powerInput: 'USB-C PD 140W',
    openSource: false,
    note: 'Closed firmware · Highest TH/$ under $200, doubles as desk warmer',
  },
  {
    id: 'lucky-miner-lv07',
    name: 'Lucky Miner LV07',
    chip: '1× BM1366',
    priceRange: '$100–$145',
    refPriceUsd: 125,
    hashrateTh: 1.0,
    watts: 25,
    powerInput: '12V DC adapter',
    openSource: false,
    note: 'Closed firmware · Boxed with screen, less efficient than BM1370',
  },
  {
    id: 'lucky-miner-lv08',
    name: 'Lucky Miner LV08',
    chip: 'Multi-ASIC',
    priceRange: '$195–$220',
    refPriceUsd: 199,
    hashrateTh: 4.2,
    watts: 120,
    powerInput: 'AC adapter',
    openSource: false,
    note: 'Closed firmware · Self-contained desktop unit at top of $200 budget',
  },
  {
    id: 'bitaxe-supra-401',
    name: 'Bitaxe Supra 401',
    chip: '1× BM1368',
    priceRange: '$105–$145',
    refPriceUsd: 115,
    hashrateTh: 0.65,
    watts: 14,
    powerInput: '5V DC barrel',
    openSource: true,
    note: 'Open-source AxeOS · Prior-gen chip; Gamma 602 gives ~2× TH/s',
  },
  {
    id: 'nerdqaxe-pp',
    name: 'NerdQaxe++ (Stretch)',
    chip: '4× BM1370',
    priceRange: '$199–$260',
    refPriceUsd: 200,
    hashrateTh: 4.8,
    watts: 75,
    powerInput: '12V XT30',
    openSource: true,
    note: 'Open-source AxeOS · Quad BM1370 + color LCD right at the $200+ edge',
  },
];

export interface CatalogComparisonRow {
  model: SoloMinerModel;
  efficiencyJPerTh: number;
  usdPerTh: number;
  monthlyPowerUsd: number;
  poolMonthlyUsd: number;
  poolMonthlyNetUsd: number;
  yearlyOneInX: number;
  yearlyChancePct: number;
  expectedYearsPerBlock: number;
}

export interface TimeframeBreakdownRow {
  id: string;
  label: string;
  sublabel: string;
  hours: number;
  blocks: number;
  chancePercent: number;
  oneInX: number;
  kwh: number;
  electricCostUsd: number;
  expectedBtc: number;
  expectedSats: number;
  expectedUsd: number;
  poolPayoutBtc: number;
  poolPayoutSats: number;
  poolPayoutUsd: number;
  poolNetUsd: number;
  netEvUsd: number;
  ifHitNetUsd: number;
}

export interface FleetScalingRow {
  minerCount: number;
  isCurrent: boolean;
  totalTh: number;
  dcWatts: number;
  dcAmps5V: number;
  wallWatts: number;
  monthlyKwh: number;
  monthlyCostUsd: number;
  poolMonthlySats: number;
  poolMonthlyUsd: number;
  poolMonthlyNetUsd: number;
  dailyOneInX: number;
  yearlyOneInX: number;
  yearlyChancePct: number;
  expectedYearsPerBlock: number;
}

export interface MiningCalcSummary {
  totalTh: number;
  totalGh: number;
  networkSharePct: number;
  minersDcWatts: number;
  minersWallWatts: number;
  totalWallWatts: number;
  dcAmpsAt5V: number;
  chipEfficiencyJPerTh: number;
  wallEfficiencyJPerTh: number;
  blockValueUsd: number;
  expectedBlocksPerHit: number;
  expectedDaysPerHit: number;
  expectedYearsPerHit: number;
  monthlyKwh: number;
  monthlyCostUsd: number;
  yearlyCostUsd: number;
  yearlyChancePct: number;
  yearlyOneInX: number;
  dailyOneInX: number;
  poolFeePct: number;
  poolSatsPerThDay: number;
  poolUsdPerThDay: number;
  poolDailySats: number;
  poolDailyUsd: number;
  poolMonthlySats: number;
  poolMonthlyUsd: number;
  poolMonthlyNetUsd: number;
  poolYearlySats: number;
  poolYearlyUsd: number;
  poolYearlyNetUsd: number;
  daysToPayoutThreshold: number;
  breakEvenElectricRateUsd: number;
  rows: TimeframeBreakdownRow[];
  scalingRows: FleetScalingRow[];
  catalogRows: CatalogComparisonRow[];
}

const TIMEFRAMES: Array<{ id: string; label: string; sublabel: string; hours: number; blocks: number }> = [
  { id: 'block', label: 'Per Block', sublabel: '10 min', hours: 1 / 6, blocks: 1 },
  { id: 'hour', label: 'Hourly', sublabel: '1 hr', hours: 1, blocks: 6 },
  { id: 'day', label: 'Daily', sublabel: '24 hrs', hours: 24, blocks: 144 },
  { id: 'week', label: 'Weekly', sublabel: '7 days', hours: 168, blocks: 1008 },
  { id: 'month', label: 'Monthly', sublabel: '30.4 days', hours: 730.5, blocks: 4383 },
  { id: 'year', label: 'Yearly', sublabel: '365.25 days', hours: 8766, blocks: 52596 },
  { id: 'halving', label: '4-Year Cycle', sublabel: '1 halving', hours: 35000, blocks: 210000 },
];

function sanitizeNonNegative(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Exact probability of solving at least 1 block over `blocks` independent trials
 * with single-block success probability `p`.
 */
export function probabilityAtLeastOneBlock(singleBlockProb: number, blocks: number): number {
  if (singleBlockProb <= 0 || blocks <= 0) return 0;
  if (singleBlockProb >= 1) return 1;
  // Use log1p + expm1 to avoid floating-point catastrophic cancellation
  const logNoHit = blocks * Math.log1p(-singleBlockProb);
  return -Math.expm1(logNoHit);
}

export function computeMiningBreakdown(raw: MiningCalcInputs): MiningCalcSummary {
  const minerCount = Math.max(0, Math.round(sanitizeNonNegative(raw.minerCount)));
  const hashratePerMinerTh = sanitizeNonNegative(raw.hashratePerMinerTh);
  const wattsPerMiner = sanitizeNonNegative(raw.wattsPerMiner);
  const hostOverheadWatts = sanitizeNonNegative(raw.hostOverheadWatts);
  const psuEfficiency = Math.min(100, Math.max(40, Number.isFinite(raw.psuEfficiencyPct) ? raw.psuEfficiencyPct : 88)) / 100;
  const electricityRateUsd = sanitizeNonNegative(raw.electricityRateUsd);
  const networkHashrateEh = sanitizeNonNegative(raw.networkHashrateEh);
  const blockRewardBtc = sanitizeNonNegative(raw.blockRewardBtc);
  const btcPriceUsd = sanitizeNonNegative(raw.btcPriceUsd);
  const hardwareCostUsd = sanitizeNonNegative(raw.hardwareCostUsd);
  const poolFeePct = Math.min(50, sanitizeNonNegative(raw.poolFeePct));
  const poolMinPayoutSats = sanitizeNonNegative(raw.poolMinPayoutSats);
  const poolKeepFactor = 1 - poolFeePct / 100;

  const totalTh = minerCount * hashratePerMinerTh;
  const totalGh = totalTh * 1000;
  const networkTh = networkHashrateEh * 1_000_000; // 1 EH/s = 1,000,000 TH/s
  const singleBlockProb = networkTh > 0 ? Math.min(1, totalTh / networkTh) : 0;
  const networkSharePct = singleBlockProb * 100;

  const minersDcWatts = minerCount * wattsPerMiner;
  const minersWallWatts = minersDcWatts / psuEfficiency;
  const totalWallWatts = minersWallWatts + hostOverheadWatts;
  const dcAmpsAt5V = minersDcWatts / 5;
  const chipEfficiencyJPerTh = totalTh > 0 ? minersDcWatts / totalTh : 0;
  const wallEfficiencyJPerTh = totalTh > 0 ? totalWallWatts / totalTh : 0;
  const blockValueUsd = blockRewardBtc * btcPriceUsd;

  const expectedBlocksPerHit = singleBlockProb > 0 ? 1 / singleBlockProb : Infinity;
  const expectedDaysPerHit = expectedBlocksPerHit / 144;
  const expectedYearsPerHit = expectedDaysPerHit / 365.25;

  const grossSatsPerThDay = networkTh > 0 ? (1 / networkTh) * 144 * blockRewardBtc * 100_000_000 : 0;
  const poolSatsPerThDay = grossSatsPerThDay * poolKeepFactor;
  const poolUsdPerThDay = (poolSatsPerThDay / 100_000_000) * btcPriceUsd;

  const rows: TimeframeBreakdownRow[] = TIMEFRAMES.map((tf) => {
    const prob = probabilityAtLeastOneBlock(singleBlockProb, tf.blocks);
    const chancePercent = prob * 100;
    const oneInX = prob > 0 ? 1 / prob : Infinity;
    const kwh = (totalWallWatts / 1000) * tf.hours;
    const electricCostUsd = kwh * electricityRateUsd;
    const expectedBtc = singleBlockProb * tf.blocks * blockRewardBtc;
    const expectedSats = expectedBtc * 100_000_000;
    const expectedUsd = expectedBtc * btcPriceUsd;
    const poolPayoutBtc = expectedBtc * poolKeepFactor;
    const poolPayoutSats = poolPayoutBtc * 100_000_000;
    const poolPayoutUsd = poolPayoutBtc * btcPriceUsd;
    const poolNetUsd = poolPayoutUsd - electricCostUsd;
    const netEvUsd = expectedUsd - electricCostUsd;
    const ifHitNetUsd = blockValueUsd - electricCostUsd - hardwareCostUsd;

    return {
      id: tf.id,
      label: tf.label,
      sublabel: tf.sublabel,
      hours: tf.hours,
      blocks: tf.blocks,
      chancePercent,
      oneInX,
      kwh,
      electricCostUsd,
      expectedBtc,
      expectedSats,
      expectedUsd,
      poolPayoutBtc,
      poolPayoutSats,
      poolPayoutUsd,
      poolNetUsd,
      netEvUsd,
      ifHitNetUsd,
    };
  });

  const dayRow = rows.find((r) => r.id === 'day')!;
  const monthRow = rows.find((r) => r.id === 'month')!;
  const yearRow = rows.find((r) => r.id === 'year')!;

  const daysToPayoutThreshold =
    poolMinPayoutSats > 0 && dayRow.poolPayoutSats > 0
      ? poolMinPayoutSats / dayRow.poolPayoutSats
      : Infinity;
  const dailyKwh = (totalWallWatts / 1000) * 24;
  const breakEvenElectricRateUsd = dailyKwh > 0 ? dayRow.poolPayoutUsd / dailyKwh : 0;

  const baseCounts = [1, 3, 6, 12, 16, 24, 32, 48, 64, 80, 100];
  const countSet = new Set<number>(baseCounts);
  if (minerCount > 0) countSet.add(minerCount);
  const sortedCounts = Array.from(countSet).sort((a, b) => a - b);

  const scalingRows: FleetScalingRow[] = sortedCounts.map((count) => {
    const th = count * hashratePerMinerTh;
    const pBlock = networkTh > 0 ? Math.min(1, th / networkTh) : 0;
    const dcW = count * wattsPerMiner;
    const wallW = dcW / psuEfficiency + hostOverheadWatts;
    const moKwh = (wallW / 1000) * 730.5;
    const moCost = moKwh * electricityRateUsd;
    const moPoolBtc = pBlock * 4383 * blockRewardBtc * poolKeepFactor;
    const moPoolSats = moPoolBtc * 100_000_000;
    const moPoolUsd = moPoolBtc * btcPriceUsd;
    const moPoolNetUsd = moPoolUsd - moCost;
    const pDay = probabilityAtLeastOneBlock(pBlock, 144);
    const pYear = probabilityAtLeastOneBlock(pBlock, 52596);
    const expYears = pBlock > 0 ? 1 / pBlock / 52596 : Infinity;

    return {
      minerCount: count,
      isCurrent: count === minerCount,
      totalTh: th,
      dcWatts: dcW,
      dcAmps5V: dcW / 5,
      wallWatts: wallW,
      monthlyKwh: moKwh,
      monthlyCostUsd: moCost,
      poolMonthlySats: moPoolSats,
      poolMonthlyUsd: moPoolUsd,
      poolMonthlyNetUsd: moPoolNetUsd,
      dailyOneInX: pDay > 0 ? 1 / pDay : Infinity,
      yearlyOneInX: pYear > 0 ? 1 / pYear : Infinity,
      yearlyChancePct: pYear * 100,
      expectedYearsPerBlock: expYears,
    };
  });

  const catalogRows: CatalogComparisonRow[] = SOLO_MINER_CATALOG.map((model) => {
    const pBlock = networkTh > 0 ? Math.min(1, model.hashrateTh / networkTh) : 0;
    const wallW = model.watts / psuEfficiency;
    const moKwh = (wallW / 1000) * 730.5;
    const moPowerUsd = moKwh * electricityRateUsd;
    const moPoolBtc = pBlock * 4383 * blockRewardBtc * poolKeepFactor;
    const moPoolUsd = moPoolBtc * btcPriceUsd;
    const pYear = probabilityAtLeastOneBlock(pBlock, 52596);
    const expYears = pBlock > 0 ? 1 / pBlock / 52596 : Infinity;

    return {
      model,
      efficiencyJPerTh: model.hashrateTh > 0 ? model.watts / model.hashrateTh : 0,
      usdPerTh: model.hashrateTh > 0 ? model.refPriceUsd / model.hashrateTh : 0,
      monthlyPowerUsd: moPowerUsd,
      poolMonthlyUsd: moPoolUsd,
      poolMonthlyNetUsd: moPoolUsd - moPowerUsd,
      yearlyOneInX: pYear > 0 ? 1 / pYear : Infinity,
      yearlyChancePct: pYear * 100,
      expectedYearsPerBlock: expYears,
    };
  });

  return {
    totalTh,
    totalGh,
    networkSharePct,
    minersDcWatts,
    minersWallWatts,
    totalWallWatts,
    dcAmpsAt5V,
    chipEfficiencyJPerTh,
    wallEfficiencyJPerTh,
    blockValueUsd,
    expectedBlocksPerHit,
    expectedDaysPerHit,
    expectedYearsPerHit,
    monthlyKwh: monthRow.kwh,
    monthlyCostUsd: monthRow.electricCostUsd,
    yearlyCostUsd: yearRow.electricCostUsd,
    yearlyChancePct: yearRow.chancePercent,
    yearlyOneInX: yearRow.oneInX,
    dailyOneInX: dayRow.oneInX,
    poolFeePct,
    poolSatsPerThDay,
    poolUsdPerThDay,
    poolDailySats: dayRow.poolPayoutSats,
    poolDailyUsd: dayRow.poolPayoutUsd,
    poolMonthlySats: monthRow.poolPayoutSats,
    poolMonthlyUsd: monthRow.poolPayoutUsd,
    poolMonthlyNetUsd: monthRow.poolNetUsd,
    poolYearlySats: yearRow.poolPayoutSats,
    poolYearlyUsd: yearRow.poolPayoutUsd,
    poolYearlyNetUsd: yearRow.poolNetUsd,
    daysToPayoutThreshold,
    breakEvenElectricRateUsd,
    rows,
    scalingRows,
    catalogRows,
  };
}

export function formatChancePercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct >= 10) return `${pct.toFixed(2)}%`;
  if (pct >= 1) return `${pct.toFixed(3)}%`;
  if (pct >= 0.01) return `${pct.toFixed(4)}%`;
  if (pct >= 0.0001) return `${pct.toFixed(6)}%`;
  return `${pct.toExponential(2)}%`;
}

export function formatOneInOdds(oneInX: number): string {
  if (!Number.isFinite(oneInX) || oneInX <= 0) return '—';
  if (oneInX < 1.005) return '1 in 1';
  if (oneInX < 100) return `1 in ${oneInX.toFixed(1)}`;
  if (oneInX < 1_000_000) return `1 in ${Math.round(oneInX).toLocaleString()}`;
  if (oneInX < 1_000_000_000) return `1 in ${(oneInX / 1_000_000).toFixed(2)}M`;
  return `1 in ${(oneInX / 1_000_000_000).toFixed(2)}B`;
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return '—';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs === 0) return '$0.00';
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  if (abs < 1000) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${Math.round(abs).toLocaleString()}`;
}

export function formatDurationYears(years: number): string {
  if (!Number.isFinite(years) || years <= 0) return '—';
  if (years < 1 / 365.25) return `${(years * 365.25 * 24).toFixed(1)} hrs`;
  if (years < 1) return `${Math.round(years * 365.25).toLocaleString()} days`;
  if (years < 1000) return `${years.toFixed(1)} yrs`;
  if (years < 1_000_000) return `${Math.round(years).toLocaleString()} yrs`;
  return `${(years / 1_000_000).toFixed(2)}M yrs`;
}

export function formatSatsCompact(sats: number): string {
  if (!Number.isFinite(sats) || sats <= 0) return '0 sats';
  if (sats < 10) return `${sats.toFixed(1)} sats`;
  if (sats < 100_000_000) return `${Math.round(sats).toLocaleString()} sats`;
  return `${(sats / 100_000_000).toFixed(4)} BTC`;
}

export function buildBreakdownCsv(inputs: MiningCalcInputs, summary: MiningCalcSummary): string {
  const header = [
    'Timeframe',
    'Blocks',
    'Solo Chance (%)',
    'Solo Odds (1 in X)',
    'Pool Payout (sats)',
    'Pool Payout (USD)',
    'Energy (kWh)',
    'Electric Cost (USD)',
    'Pool Net After Power (USD)',
    'If Hit 1 Solo Block Net (USD)',
  ];
  const lines = [
    `# VkHash Solo & Pool Mining Breakdown`,
    `# Miners: ${inputs.minerCount} x ${inputs.hashratePerMinerTh} TH/s (${summary.totalTh.toFixed(2)} TH/s) | ${inputs.wattsPerMiner}W/miner + ${inputs.hostOverheadWatts}W host @ ${inputs.psuEfficiencyPct}% PSU = ${summary.totalWallWatts.toFixed(1)}W wall | $${inputs.electricityRateUsd}/kWh | Network: ${inputs.networkHashrateEh} EH/s | Pool Fee: ${inputs.poolFeePct}%`,
    header.join(','),
    ...summary.rows.map((r) =>
      [
        `"${r.label} (${r.sublabel})"`,
        r.blocks,
        r.chancePercent.toPrecision(6),
        Number.isFinite(r.oneInX) ? Math.round(r.oneInX) : '',
        Math.round(r.poolPayoutSats),
        r.poolPayoutUsd.toFixed(4),
        r.kwh.toFixed(3),
        r.electricCostUsd.toFixed(4),
        r.poolNetUsd.toFixed(4),
        Math.round(r.ifHitNetUsd),
      ].join(','),
    ),
  ];
  return lines.join('\n');
}
