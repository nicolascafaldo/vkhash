import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Cpu, RefreshCw, Server, Wallet } from 'lucide-react';
import { SimpleWalletView } from '../components/SimpleWalletView';

const SimpleNodeView = lazy(() =>
  import('../components/SimpleNodeView').then((m) => ({ default: m.SimpleNodeView })),
);
const BitaxeFleetView = lazy(() =>
  import('../components/BitaxeFleetView').then((m) => ({ default: m.BitaxeFleetView })),
);
const MiningCalculatorView = lazy(() =>
  import('../components/MiningCalculatorView').then((m) => ({ default: m.MiningCalculatorView })),
);
import {
  createDefaultSixBitaxeFleet,
  DEFAULT_NODE_RPC_CONFIG,
  fetchFullNodeSnapshot,
  type BitaxeDevice,
  type BitaxeEdition,
  type NodeRpcConfig,
  type NodeSnapshot,
} from '../engine/bitcoinNodeRpc';
import {
  deriveWalletFromSeed,
  encryptSeedWithPassphrase,
  generateLocalBitcoinWalletWithSeed,
  lockWallet,
  unlockWalletWithPassphrase,
  unlockWalletWithSeed,
  type BitcoinNetwork,
  type EncryptedSeedVault,
  type LocalBitcoinWallet,
} from '../engine/bitcoinWallet';

import {
  DEFAULT_MINING_CALC_INPUTS,
  type MiningCalcInputs,
} from '../engine/miningCalculator';

type AppSection = 'wallet' | 'node' | 'miners' | 'calculator';

const WALLETS_STORAGE_KEY = 'vkhash_local_wallets_v1';
const ACTIVE_WALLET_STORAGE_KEY = 'vkhash_active_payout_wallet_v1';
const NODE_CONFIG_STORAGE_KEY = 'vkhash_node_rpc_config_v1';
const BITAXE_FLEET_STORAGE_KEY = 'vkhash_bitaxe_fleet_v1';
const CALC_INPUTS_STORAGE_KEY = 'vkhash_mining_calc_inputs_v1';

const EMPTY_NODE_SNAPSHOT: NodeSnapshot = {
  connected: false,
  lastSyncedAt: null,
  error: null,
  blockchain: null,
  network: null,
  mempool: null,
  mining: null,
  balances: null,
  transactions: [],
};

const APP_NAV: Array<{
  id: AppSection;
  label: string;
  breadcrumb: string;
  icon: typeof Wallet;
}> = [
  { id: 'wallet', label: 'Wallet', breadcrumb: 'Bitcoin Wallet', icon: Wallet },
  { id: 'node', label: 'Node', breadcrumb: 'Bitcoin Core Node & Stratum', icon: Server },
  { id: 'miners', label: 'Bitaxe Miners', breadcrumb: 'Bitaxe LAN Fleet', icon: Cpu },
  { id: 'calculator', label: 'Odds & Costs', breadcrumb: 'Solo Odds & Power Breakdown', icon: Calculator },
];

function parseStoredVault(raw: unknown): EncryptedSeedVault | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (
    typeof v.saltHex === 'string' &&
    typeof v.ivHex === 'string' &&
    typeof v.ciphertextHex === 'string' &&
    typeof v.iterations === 'number'
  ) {
    return {
      saltHex: v.saltHex,
      ivHex: v.ivHex,
      ciphertextHex: v.ciphertextHex,
      iterations: v.iterations,
    };
  }
  return null;
}

export default function VkHashNodeApp() {
  const [section, setSection] = useState<AppSection>('wallet');

  const [wallets, setWallets] = useState<LocalBitcoinWallet[]>(() => {
    try {
      const saved = localStorage.getItem(WALLETS_STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter(
              (item): item is Record<string, unknown> =>
                typeof item === 'object' &&
                item !== null &&
                typeof (item as Record<string, unknown>).id === 'string' &&
                typeof (item as Record<string, unknown>).label === 'string' &&
                typeof (item as Record<string, unknown>).bech32Address === 'string' &&
                typeof (item as Record<string, unknown>).legacyAddress === 'string' &&
                typeof (item as Record<string, unknown>).publicKeyHex === 'string' &&
                typeof (item as Record<string, unknown>).hash160Hex === 'string' &&
                typeof (item as Record<string, unknown>).scriptPubKeyHex === 'string' &&
                ((item as Record<string, unknown>).network === 'mainnet' ||
                  (item as Record<string, unknown>).network === 'testnet' ||
                  (item as Record<string, unknown>).network === 'regtest'),
            )
            .map((item) => ({
              id: item.id as string,
              label: item.label as string,
              network: item.network as BitcoinNetwork,
              createdAt:
                typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
              locked: true,
              seedHash:
                typeof item.seedHash === 'string' ? item.seedHash : (item.hash160Hex as string),
              seedPhrase: null,
              encryptedVault: parseStoredVault(item.encryptedVault),
              privateKeyHex: null,
              wif: null,
              publicKeyHex: item.publicKeyHex as string,
              hash160Hex: item.hash160Hex as string,
              bech32Address: item.bech32Address as string,
              legacyAddress: item.legacyAddress as string,
              scriptPubKeyHex: item.scriptPubKeyHex as string,
            }));
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  const [activeWalletId, setActiveWalletId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_WALLET_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const [nodeConfig, setNodeConfig] = useState<NodeRpcConfig>(() => {
    try {
      const saved = localStorage.getItem(NODE_CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<NodeRpcConfig>;
        return {
          ...DEFAULT_NODE_RPC_CONFIG,
          ...parsed,
          rpcPassword: '',
        };
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_NODE_RPC_CONFIG;
  });

  const [bitaxeDevices, setBitaxeDevices] = useState<BitaxeDevice[]>(() => {
    try {
      const saved = localStorage.getItem(BITAXE_FLEET_STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter(
              (item): item is { id: string; name: string; host: string; edition?: BitaxeEdition } =>
                typeof item === 'object' &&
                item !== null &&
                typeof (item as Record<string, unknown>).id === 'string' &&
                typeof (item as Record<string, unknown>).name === 'string' &&
                typeof (item as Record<string, unknown>).host === 'string',
            )
            .map((item) => ({
              id: item.id,
              name: item.name,
              edition: item.edition === 'white-602' || item.edition === 'black-602' ? item.edition : undefined,
              host: item.host,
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
            }));
        }
      }
    } catch {
      // Ignore storage errors
    }
    return createDefaultSixBitaxeFleet();
  });

  const [calcInputs, setCalcInputs] = useState<MiningCalcInputs>(() => {
    try {
      const saved = localStorage.getItem(CALC_INPUTS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<MiningCalcInputs>;
        return {
          ...DEFAULT_MINING_CALC_INPUTS,
          ...parsed,
        };
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_MINING_CALC_INPUTS;
  });

  const [nodeSnapshot, setNodeSnapshot] = useState<NodeSnapshot>(EMPTY_NODE_SNAPSHOT);
  const [syncingNode, setSyncingNode] = useState<boolean>(false);
  const mountedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!mountedRef.current) return;
    try {
      const safeRecords = wallets.map((w) => ({
        id: w.id,
        label: w.label,
        network: w.network,
        createdAt: w.createdAt,
        seedHash: w.seedHash,
        encryptedVault: w.encryptedVault,
        publicKeyHex: w.publicKeyHex,
        hash160Hex: w.hash160Hex,
        bech32Address: w.bech32Address,
        legacyAddress: w.legacyAddress,
        scriptPubKeyHex: w.scriptPubKeyHex,
      }));
      localStorage.setItem(WALLETS_STORAGE_KEY, JSON.stringify(safeRecords));
    } catch {
      // Ignore storage errors
    }
  }, [wallets]);

  useEffect(() => {
    if (!mountedRef.current) return;
    try {
      if (activeWalletId) {
        localStorage.setItem(ACTIVE_WALLET_STORAGE_KEY, activeWalletId);
      } else {
        localStorage.removeItem(ACTIVE_WALLET_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeWalletId]);

  useEffect(() => {
    if (!mountedRef.current) return;
    try {
      const safeConfig = {
        protocol: nodeConfig.protocol,
        host: nodeConfig.host,
        port: nodeConfig.port,
        rpcUser: nodeConfig.rpcUser,
        walletName: nodeConfig.walletName,
        network: nodeConfig.network,
        prunedMb: nodeConfig.prunedMb,
        stratumPort: nodeConfig.stratumPort,
      };
      localStorage.setItem(NODE_CONFIG_STORAGE_KEY, JSON.stringify(safeConfig));
    } catch {
      // Ignore storage errors
    }
  }, [nodeConfig]);

  useEffect(() => {
    if (!mountedRef.current) return;
    try {
      const compact = bitaxeDevices.map((d) => ({
        id: d.id,
        name: d.name,
        edition: d.edition,
        host: d.host,
      }));
      localStorage.setItem(BITAXE_FLEET_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage errors
    }
  }, [bitaxeDevices]);

  useEffect(() => {
    if (!mountedRef.current) return;
    try {
      localStorage.setItem(CALC_INPUTS_STORAGE_KEY, JSON.stringify(calcInputs));
    } catch {
      // Ignore storage errors
    }
  }, [calcInputs]);

  useEffect(() => {
    mountedRef.current = true;
  }, []);

  const activeWallet = useMemo(
    () => wallets.find((w) => w.id === activeWalletId) ?? wallets[0] ?? null,
    [wallets, activeWalletId],
  );

  const handleCreateWallet = useCallback(
    async (
      network: BitcoinNetwork,
      label: string,
      passphrase?: string,
    ): Promise<LocalBitcoinWallet> => {
      const created = await generateLocalBitcoinWalletWithSeed(network, label, passphrase);
      setWallets((prev) => [created, ...prev]);
      setActiveWalletId(created.id);
      return created;
    },
    [],
  );

  const handleRestoreWalletFromSeed = useCallback(
    async (
      seedPhrase: string,
      network: BitcoinNetwork,
      label: string,
      passphrase?: string,
    ): Promise<LocalBitcoinWallet> => {
      const vault =
        passphrase && passphrase.trim().length > 0
          ? await encryptSeedWithPassphrase(seedPhrase, passphrase)
          : null;
      const restored = deriveWalletFromSeed(seedPhrase, network, label, vault);
      setWallets((prev) => {
        const existing = prev.find((w) => w.bech32Address === restored.bech32Address);
        if (existing) {
          return prev.map((w) =>
            w.id === existing.id
              ? {
                  ...restored,
                  id: existing.id,
                  label: label.trim() || existing.label,
                  encryptedVault: vault ?? existing.encryptedVault,
                }
              : w,
          );
        }
        return [restored, ...prev];
      });
      setActiveWalletId(restored.id);
      return restored;
    },
    [],
  );

  const handleLockWallet = useCallback((walletId: string) => {
    setWallets((prev) => prev.map((w) => (w.id === walletId ? lockWallet(w) : w)));
  }, []);

  const handleUnlockWalletWithSeed = useCallback(
    (walletId: string, seedPhrase: string) => {
      const target = wallets.find((w) => w.id === walletId);
      if (!target) return { ok: false as const, error: 'Wallet not found.' };
      const res = unlockWalletWithSeed(target, seedPhrase);
      if (!res.ok) {
        return { ok: false as const, error: res.error, computedHash: res.computedHash };
      }
      setWallets((prev) => prev.map((w) => (w.id === walletId ? res.wallet : w)));
      return { ok: true as const };
    },
    [wallets],
  );

  const handleUnlockWalletWithPassphrase = useCallback(
    async (walletId: string, passphrase: string) => {
      const target = wallets.find((w) => w.id === walletId);
      if (!target) return { ok: false as const, error: 'Wallet not found.' };
      const res = await unlockWalletWithPassphrase(target, passphrase);
      if (!res.ok) {
        return { ok: false as const, error: res.error };
      }
      setWallets((prev) => prev.map((w) => (w.id === walletId ? res.wallet : w)));
      return { ok: true as const };
    },
    [wallets],
  );

  const handleDeleteWallet = useCallback((walletId: string) => {
    setWallets((prev) => prev.filter((w) => w.id !== walletId));
    setActiveWalletId((prev) => (prev === walletId ? null : prev));
  }, []);

  const handleSyncNode = useCallback(async () => {
    setSyncingNode(true);
    const snap = await fetchFullNodeSnapshot(nodeConfig);
    setNodeSnapshot(snap);
    setSyncingNode(false);
  }, [nodeConfig]);

  const breadcrumbTitle =
    APP_NAV.find((item) => item.id === section)?.breadcrumb ?? 'Bitcoin Wallet';

  return (
    <div className="min-h-screen flex bg-[#0A0D12] text-slate-100">
      {/* Pure VkHash Wallet & Node Sidebar (Zero CAD UI) */}
      <aside className="hidden md:flex md:flex-col w-[240px] shrink-0 border-r border-slate-800/90 bg-[#0D111A]">
        <div className="h-14 px-5 flex items-center border-b border-slate-800/90">
          <span className="text-base font-bold tracking-tight text-slate-100 whitespace-nowrap">
            VkHash
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="VkHash navigation">
          {APP_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-800/90 text-amber-300'
                    : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/90 space-y-3 text-[11px] text-slate-400">
          <div className="space-y-0.5">
            <div className="font-mono tabular-nums text-slate-300 truncate">
              {nodeConfig.host}:{nodeConfig.port}
            </div>
            <div className="flex items-center gap-1.5 text-slate-500">
              <span className={nodeSnapshot.connected ? 'text-emerald-400' : 'text-slate-400'}>
                {nodeSnapshot.connected ? 'Node Connected' : 'Node Offline'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{nodeConfig.network}</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-5 flex items-center justify-between gap-6 border-b border-slate-800/90 bg-[#0A0D12] sticky top-0 z-20">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="font-semibold text-slate-400 whitespace-nowrap">VkHash</span>
            <span className="text-slate-600" aria-hidden="true">/</span>
            <h1 className="font-semibold text-slate-100 truncate">{breadcrumbTitle}</h1>
          </div>

          <button
            type="button"
            onClick={() => void handleSyncNode()}
            disabled={syncingNode}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingNode ? 'animate-spin' : ''}`} />
            <span>{syncingNode ? 'Syncing...' : 'Sync Node'}</span>
          </button>
        </header>

        {/* Mobile Nav */}
        <div className="flex md:hidden items-center justify-between gap-2 overflow-x-auto px-4 py-2 border-b border-slate-800/90 bg-[#0D111A]">
          <div className="flex items-center gap-1">
            {APP_NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  section === item.id ? 'bg-slate-800 text-amber-300' : 'text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <main className="flex-1 p-5 lg:p-8 overflow-y-auto">
          {section === 'wallet' && (
            <SimpleWalletView
              wallets={wallets}
              activeWalletId={activeWallet?.id ?? null}
              nodeConfig={nodeConfig}
              nodeSnapshot={nodeSnapshot}
              onCreateWallet={handleCreateWallet}
              onRestoreWalletFromSeed={handleRestoreWalletFromSeed}
              onSelectWallet={(id) => setActiveWalletId(id)}
              onLockWallet={handleLockWallet}
              onUnlockWalletWithSeed={handleUnlockWalletWithSeed}
              onUnlockWalletWithPassphrase={handleUnlockWalletWithPassphrase}
              onDeleteWallet={handleDeleteWallet}
              onRefreshNode={() => void handleSyncNode()}
              onOpenNodeSetup={() => setSection('node')}
            />
          )}

          <Suspense
            fallback={
              <div className="max-w-5xl mx-auto py-12 text-xs text-slate-500 font-mono">
                Loading view...
              </div>
            }
          >
            {section === 'node' && (
              <SimpleNodeView
                config={nodeConfig}
                snapshot={nodeSnapshot}
                syncing={syncingNode}
                payoutAddress={activeWallet?.bech32Address ?? null}
                onChangeConfig={setNodeConfig}
                onSyncNow={() => void handleSyncNode()}
              />
            )}

            {section === 'miners' && (
              <BitaxeFleetView
                devices={bitaxeDevices}
                nodeConfig={nodeConfig}
                payoutAddress={activeWallet?.bech32Address ?? null}
                onChangeDevices={setBitaxeDevices}
                onOpenWallet={() => setSection('wallet')}
              />
            )}

            {section === 'calculator' && (
              <MiningCalculatorView
                inputs={calcInputs}
                onChangeInputs={setCalcInputs}
                devices={bitaxeDevices}
                nodeSnapshot={nodeSnapshot}
              />
            )}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
