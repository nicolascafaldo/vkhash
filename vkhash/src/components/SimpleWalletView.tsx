import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  callBitcoinRpc,
  formatBtc,
  validateBitcoinAddress,
  type NodeRpcConfig,
  type NodeSnapshot,
} from '../engine/bitcoinNodeRpc';
import {
  computeSeedLockHash,
  type BitcoinNetwork,
  type LocalBitcoinWallet,
} from '../engine/bitcoinWallet';
import { encodeQrMatrix } from '../utils/qrCode';
import { triggerFileDownload } from '../utils/downloadFile';

interface SimpleWalletViewProps {
  wallets: LocalBitcoinWallet[];
  activeWalletId: string | null;
  nodeConfig: NodeRpcConfig;
  nodeSnapshot: NodeSnapshot;
  onCreateWallet: (
    network: BitcoinNetwork,
    label: string,
    passphrase?: string,
  ) => Promise<LocalBitcoinWallet>;
  onRestoreWalletFromSeed: (
    seedPhrase: string,
    network: BitcoinNetwork,
    label: string,
    passphrase?: string,
  ) => Promise<LocalBitcoinWallet>;
  onSelectWallet: (walletId: string) => void;
  onLockWallet: (walletId: string) => void;
  onUnlockWalletWithSeed: (
    walletId: string,
    seedPhrase: string,
  ) => { ok: boolean; error?: string; computedHash?: string };
  onUnlockWalletWithPassphrase: (
    walletId: string,
    passphrase: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteWallet: (walletId: string) => void;
  onRefreshNode: () => void;
  onOpenNodeSetup: () => void;
}

type WalletActionPanel = 'none' | 'receive' | 'send' | 'new-wallet' | 'seed-created' | 'unlock';
type CreateMode = 'generate' | 'restore';
type TxFilter = 'all' | 'receive' | 'send' | 'generate';

const FEE_TIERS = [
  { id: 'economy', label: 'Economy', satPerVb: 4, eta: '~60 min' },
  { id: 'standard', label: 'Standard', satPerVb: 12, eta: '~20 min' },
  { id: 'priority', label: 'Priority', satPerVb: 28, eta: 'Next block' },
] as const;

function OfflineQrSvg({ value, size = 184 }: { value: string; size?: number }) {
  const matrix = useMemo(() => encodeQrMatrix(value), [value]);
  const count = matrix.length;
  const quiet = 3;
  const total = count + quiet * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={`QR code for ${value}`}
      className="rounded bg-white p-1 shrink-0"
      shapeRendering="crispEdges"
    >
      <rect width={total} height={total} fill="#ffffff" />
      {matrix.map((row, y) =>
        row.map((dark, x) =>
          dark ? <rect key={`${x}-${y}`} x={x + quiet} y={y + quiet} width={1} height={1} fill="#0a0d12" /> : null,
        ),
      )}
    </svg>
  );
}

export const SimpleWalletView: React.FC<SimpleWalletViewProps> = ({
  wallets,
  activeWalletId,
  nodeConfig,
  nodeSnapshot,
  onCreateWallet,
  onRestoreWalletFromSeed,
  onSelectWallet,
  onLockWallet,
  onUnlockWalletWithSeed,
  onUnlockWalletWithPassphrase,
  onDeleteWallet,
  onRefreshNode,
  onOpenNodeSetup,
}) => {
  const [unit, setUnit] = useState<'btc' | 'sats'>('btc');
  const [panel, setPanel] = useState<WalletActionPanel>('none');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Receive form
  const [receiveAmountBtc, setReceiveAmountBtc] = useState<string>('');
  const [receiveMemo, setReceiveMemo] = useState<string>('');

  // Send form
  const [sendTo, setSendTo] = useState<string>('');
  const [sendAmountBtc, setSendAmountBtc] = useState<string>('');
  const [feeTierId, setFeeTierId] = useState<(typeof FEE_TIERS)[number]['id']>('standard');
  const [sendBusy, setSendBusy] = useState<boolean>(false);
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Create / Restore wallet form
  const [createMode, setCreateMode] = useState<CreateMode>('generate');
  const [newLabel, setNewLabel] = useState<string>('');
  const [newNetwork, setNewNetwork] = useState<BitcoinNetwork>(nodeConfig.network);
  const [newPassphrase, setNewPassphrase] = useState<string>('');
  const [restoreSeedInput, setRestoreSeedInput] = useState<string>('');
  const [createBusy, setCreateBusy] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newlyCreatedId, setNewlyCreatedId] = useState<string | null>(null);

  // Unlock drawer
  const [unlockTargetId, setUnlockTargetId] = useState<string | null>(null);
  const [unlockMethod, setUnlockMethod] = useState<'seed' | 'passphrase'>('seed');
  const [unlockSeedInput, setUnlockSeedInput] = useState<string>('');
  const [unlockPassInput, setUnlockPassInput] = useState<string>('');
  const [unlockBusy, setUnlockBusy] = useState<boolean>(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Key backup inspector
  const [inspectWalletId, setInspectWalletId] = useState<string | null>(null);
  const [revealSecret, setRevealSecret] = useState<boolean>(false);

  // Transactions filter
  const [txFilter, setTxFilter] = useState<TxFilter>('all');
  const [txSearch, setTxSearch] = useState<string>('');

  const activeWallet = wallets.find((w) => w.id === activeWalletId) ?? wallets[0] ?? null;
  const newlyCreatedWallet = wallets.find((w) => w.id === newlyCreatedId) ?? null;
  const unlockTargetWallet = wallets.find((w) => w.id === unlockTargetId) ?? activeWallet;
  const inspectedWallet = wallets.find((w) => w.id === inspectWalletId) ?? null;

  const confirmedBtc = nodeSnapshot.balances?.mine.trusted ?? 0;
  const pendingBtc = nodeSnapshot.balances?.mine.untrusted_pending ?? 0;
  const immatureBtc = nodeSnapshot.balances?.mine.immature ?? 0;

  const bip21Uri = useMemo(() => {
    if (!activeWallet) return '';
    const params = new URLSearchParams();
    const amt = parseFloat(receiveAmountBtc);
    if (Number.isFinite(amt) && amt > 0) params.set('amount', amt.toFixed(8).replace(/\.?0+$/, ''));
    if (receiveMemo.trim()) params.set('label', receiveMemo.trim());
    const qs = params.toString();
    return qs ? `bitcoin:${activeWallet.bech32Address}?${qs}` : activeWallet.bech32Address;
  }, [activeWallet, receiveAmountBtc, receiveMemo]);

  const sendValidation = useMemo(
    () => validateBitcoinAddress(sendTo, activeWallet?.network ?? nodeConfig.network),
    [sendTo, activeWallet?.network, nodeConfig.network],
  );
  const activeFeeTier = FEE_TIERS.find((f) => f.id === feeTierId) ?? FEE_TIERS[1];
  const estimatedVbytes = 141;
  const estimatedFeeSats = activeFeeTier.satPerVb * estimatedVbytes;

  const liveUnlockSeedHash = useMemo(() => {
    const trimmed = unlockSeedInput.trim();
    return trimmed ? computeSeedLockHash(trimmed) : null;
  }, [unlockSeedInput]);

  const liveRestoreSeedHash = useMemo(() => {
    const trimmed = restoreSeedInput.trim();
    return trimmed ? computeSeedLockHash(trimmed) : null;
  }, [restoreSeedInput]);

  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return nodeSnapshot.transactions.filter((tx) => {
      if (txFilter !== 'all' && tx.category !== txFilter) return false;
      if (!q) return true;
      return (
        tx.txid.toLowerCase().includes(q) ||
        tx.address.toLowerCase().includes(q) ||
        (tx.label ?? '').toLowerCase().includes(q)
      );
    });
  }, [nodeSnapshot.transactions, txFilter, txSearch]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const openUnlockFor = (wallet: LocalBitcoinWallet) => {
    setUnlockTargetId(wallet.id);
    setUnlockMethod(wallet.encryptedVault ? 'passphrase' : 'seed');
    setUnlockSeedInput('');
    setUnlockPassInput('');
    setUnlockError(null);
    setPanel('unlock');
  };

  const handleCreateOrRestoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreateBusy(true);
    try {
      const label = newLabel.trim() || `Solo Vault ${wallets.length + 1}`;
      let wallet: LocalBitcoinWallet;
      if (createMode === 'restore') {
        wallet = await onRestoreWalletFromSeed(
          restoreSeedInput,
          newNetwork,
          label,
          newPassphrase.trim() || undefined,
        );
      } else {
        wallet = await onCreateWallet(newNetwork, label, newPassphrase.trim() || undefined);
      }
      setNewlyCreatedId(wallet.id);
      setNewLabel('');
      setNewPassphrase('');
      setRestoreSeedInput('');
      setPanel('seed-created');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create wallet.');
    } finally {
      setCreateBusy(false);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTargetWallet) return;
    setUnlockError(null);
    setUnlockBusy(true);
    try {
      if (unlockMethod === 'passphrase') {
        const res = await onUnlockWalletWithPassphrase(unlockTargetWallet.id, unlockPassInput);
        if (!res.ok) {
          setUnlockError(res.error ?? 'Incorrect lock passphrase.');
          return;
        }
      } else {
        const res = onUnlockWalletWithSeed(unlockTargetWallet.id, unlockSeedInput);
        if (!res.ok) {
          setUnlockError(res.error ?? 'Seed does not match this wallet’s SHA-256 lock hash.');
          return;
        }
      }
      setUnlockSeedInput('');
      setUnlockPassInput('');
      setPanel('none');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendResult(null);
    if (activeWallet?.locked) {
      setSendResult({
        ok: false,
        text: 'Wallet is locked. Unlock it with your recovery seed or passphrase before sending.',
      });
      return;
    }
    if (!sendValidation.valid) {
      setSendResult({ ok: false, text: sendValidation.reason ?? 'Invalid Bitcoin address.' });
      return;
    }
    const amt = parseFloat(sendAmountBtc);
    if (!Number.isFinite(amt) || amt <= 0) {
      setSendResult({ ok: false, text: 'Enter a valid BTC amount greater than 0.' });
      return;
    }
    if (!nodeSnapshot.connected) {
      setSendResult({
        ok: false,
        text: 'Connect to your local Bitcoin Core node on the Node tab before broadcasting a transaction.',
      });
      return;
    }

    setSendBusy(true);
    try {
      const txid = await callBitcoinRpc<string>(nodeConfig, 'sendtoaddress', [
        sendTo.trim(),
        Number(amt.toFixed(8)),
        '',
        '',
        false,
        true,
        null,
        'unset',
        null,
        activeFeeTier.satPerVb,
      ]);
      setSendResult({ ok: true, text: `Broadcast succeeded. TXID: ${txid}` });
      setSendTo('');
      setSendAmountBtc('');
      onRefreshNode();
    } catch (err) {
      setSendResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Transaction broadcast failed.',
      });
    } finally {
      setSendBusy(false);
    }
  };

  const handleExportWalletJson = (wallet: LocalBitcoinWallet) => {
    const safeName = wallet.label.replace(/[^a-zA-Z0-9_-]/g, '_') || 'wallet';
    const record: Record<string, unknown> = {
      label: wallet.label,
      network: wallet.network,
      created_at: wallet.createdAt,
      seed_lock_hash_sha256: wallet.seedHash,
      bech32_address: wallet.bech32Address,
      legacy_address: wallet.legacyAddress,
      script_pubkey: wallet.scriptPubKeyHex,
      public_key_compressed: wallet.publicKeyHex,
    };
    if (wallet.seedPhrase) record.recovery_seed_12_words = wallet.seedPhrase;
    if (wallet.wif) record.wif_private_key = wallet.wif;
    if (wallet.privateKeyHex) record.private_key_hex = wallet.privateKeyHex;
    if (wallet.encryptedVault) record.encrypted_seed_vault = wallet.encryptedVault;
    triggerFileDownload(
      `vkhash-wallet-${safeName}.json`,
      JSON.stringify(record, null, 2) + '\n',
      'application/json;charset=utf-8',
    );
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Primary Balance Anchor */}
      <section className="rounded-lg border border-slate-800 bg-[#111620] p-6">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{activeWallet ? activeWallet.label : 'No Wallet Selected'}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{activeWallet?.network ?? nodeConfig.network}</span>
              <span aria-hidden="true">·</span>
              <span>Native SegWit</span>
              {activeWallet && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={activeWallet.locked ? 'text-amber-300' : 'text-emerald-400'}>
                    {activeWallet.locked ? 'Locked' : 'Unlocked'}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className={nodeSnapshot.connected ? 'text-emerald-400' : 'text-slate-400'}>
                {nodeSnapshot.connected ? 'Node Synced' : 'Local Offline Mode'}
              </span>
            </div>

            <div className="flex items-baseline gap-3">
              <div className="text-3xl sm:text-4xl font-semibold tracking-tight font-mono tabular-nums text-slate-50">
                {nodeSnapshot.connected ? formatBtc(confirmedBtc, unit) : unit === 'btc' ? '0.00000000 BTC' : '0 sats'}
              </div>
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#0A0D12] border border-slate-800">
                {(['btc', 'sats'] as const).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnit(u)}
                    className={`px-2 py-1 text-[11px] font-mono uppercase rounded transition-colors cursor-pointer ${
                      unit === u ? 'bg-slate-800 text-slate-100' : 'text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 font-mono tabular-nums pt-1">
              <span>Pending: {formatBtc(pendingBtc, unit)}</span>
              <span aria-hidden="true" className="text-slate-700">·</span>
              <span>Coinbase Immature: {formatBtc(immatureBtc, unit)}</span>
              {!nodeSnapshot.connected && (
                <>
                  <span aria-hidden="true" className="text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={onOpenNodeSetup}
                    className="font-sans text-amber-400 hover:text-amber-300 underline underline-offset-4 cursor-pointer"
                  >
                    Connect local node to sync balance
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPanel((p) => (p === 'receive' ? 'none' : 'receive'))}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>Receive</span>
            </button>
            <button
              type="button"
              onClick={() => setPanel((p) => (p === 'send' ? 'none' : 'send'))}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-100 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>Send</span>
            </button>
            {activeWallet && (
              <button
                type="button"
                onClick={() => {
                  if (activeWallet.locked) {
                    openUnlockFor(activeWallet);
                  } else {
                    onLockWallet(activeWallet.id);
                    if (panel === 'seed-created') setPanel('none');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                {activeWallet.locked ? <Unlock className="w-3.5 h-3.5 text-amber-400" /> : <Lock className="w-3.5 h-3.5" />}
                <span>{activeWallet.locked ? 'Unlock' : 'Lock'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setPanel((p) => (p === 'new-wallet' ? 'none' : 'new-wallet'));
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-800 bg-[#0A0D12] text-slate-300 hover:text-slate-100 hover:border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Wallet</span>
            </button>
          </div>
        </div>

        {/* Active Mining Payout Address & Lock Hash Strip */}
        {activeWallet && (
          <div className="mt-5 pt-4 border-t border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="text-xs text-slate-400">Active Receive &amp; Bitaxe Solo Payout Address</div>
              <div className="text-xs sm:text-sm font-mono text-slate-100 break-all">
                {activeWallet.bech32Address}
              </div>
              <div className="text-[11px] font-mono text-slate-500 break-all">
                Lock Hash (SHA-256): {activeWallet.seedHash}
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyText('active-addr', activeWallet.bech32Address)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-800 bg-[#0A0D12] text-slate-200 hover:border-slate-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedKey === 'active-addr' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedKey === 'active-addr' ? 'Copied' : 'Copy Address'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Post-Creation Recovery Seed & SHA-256 Lock Hash Card */}
      {panel === 'seed-created' && newlyCreatedWallet && newlyCreatedWallet.seedPhrase && (
        <section className="rounded-lg border border-amber-500/40 bg-[#111620] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Save Your Recovery Seed &amp; Lock Hash — {newlyCreatedWallet.label}
              </h2>
              <p className="text-xs text-slate-400 mt-1 max-w-2xl">
                Write down these 12 words offline. Locking the wallet wipes the seed and private key from memory; you unlock it by entering this seed (verified against the SHA-256 lock hash below)
                {newlyCreatedWallet.encryptedVault ? ' or your vault passphrase.' : '.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleExportWalletJson(newlyCreatedWallet)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:border-slate-500 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Backup</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onLockWallet(newlyCreatedWallet.id);
                  setPanel('none');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Lock Wallet Now</span>
              </button>
            </div>
          </div>

          {/* 12-Word Numbered Seed Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-medium">12-Word Recovery Seed</span>
              <button
                type="button"
                onClick={() => copyText('new-seed', newlyCreatedWallet.seedPhrase!)}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 cursor-pointer"
              >
                {copiedKey === 'new-seed' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'new-seed' ? 'Seed Copied' : 'Copy 12 Words'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {newlyCreatedWallet.seedPhrase.split(' ').map((word, idx) => (
                <div
                  key={`${idx}-${word}`}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-md border border-slate-800 bg-[#0A0D12] font-mono text-xs"
                >
                  <span className="text-slate-500 tabular-nums w-5 text-right">{idx + 1}.</span>
                  <span className="text-slate-100">{word}</span>
                </div>
              ))}
            </div>
          </div>

          {/* SHA-256 Lock Verification Hash */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-medium">SHA-256 Lock Verification Hash</span>
              <button
                type="button"
                onClick={() => copyText('new-hash', newlyCreatedWallet.seedHash)}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 cursor-pointer"
              >
                {copiedKey === 'new-hash' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'new-hash' ? 'Hash Copied' : 'Copy Hash'}</span>
              </button>
            </div>
            <div className="px-3.5 py-2.5 rounded-md border border-slate-800 bg-[#0A0D12] font-mono text-xs text-emerald-300 break-all">
              {newlyCreatedWallet.seedHash}
            </div>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              I have saved my seed — keep unlocked for this session
            </button>
          </div>
        </section>
      )}

      {/* Unlock Wallet Drawer */}
      {panel === 'unlock' && unlockTargetWallet && (
        <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Unlock Wallet · {unlockTargetWallet.label}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 font-mono break-all">
                Expected Lock Hash: {unlockTargetWallet.seedHash}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Close
            </button>
          </div>

          {unlockTargetWallet.encryptedVault && (
            <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setUnlockMethod('passphrase');
                  setUnlockError(null);
                }}
                className={`px-3 py-1.5 text-xs rounded transition-colors cursor-pointer ${
                  unlockMethod === 'passphrase'
                    ? 'bg-slate-800 text-amber-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Unlock with Passphrase
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnlockMethod('seed');
                  setUnlockError(null);
                }}
                className={`px-3 py-1.5 text-xs rounded transition-colors cursor-pointer ${
                  unlockMethod === 'seed'
                    ? 'bg-slate-800 text-amber-300 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Unlock with 12-Word Seed
              </button>
            </div>
          )}

          <form onSubmit={handleUnlockSubmit} className="space-y-4">
            {unlockMethod === 'passphrase' && unlockTargetWallet.encryptedVault ? (
              <div>
                <label htmlFor="unlock-pass" className="block text-xs text-slate-300 mb-1.5">
                  Vault Lock Passphrase (decrypts local AES-256-GCM seed vault)
                </label>
                <input
                  id="unlock-pass"
                  type="password"
                  value={unlockPassInput}
                  onChange={(e) => setUnlockPassInput(e.target.value)}
                  placeholder="Enter your lock passphrase"
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="unlock-seed" className="block text-xs text-slate-300">
                  12-Word Recovery Seed Phrase
                </label>
                <textarea
                  id="unlock-seed"
                  rows={2}
                  value={unlockSeedInput}
                  onChange={(e) => setUnlockSeedInput(e.target.value)}
                  placeholder="Enter your 12 recovery seed words separated by spaces..."
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                />
                {liveUnlockSeedHash && (
                  <div className="text-[11px] font-mono break-all">
                    <span className="text-slate-500">Computed SHA-256: </span>
                    <span
                      className={
                        liveUnlockSeedHash === unlockTargetWallet.seedHash
                          ? 'text-emerald-400'
                          : 'text-slate-400'
                      }
                    >
                      {liveUnlockSeedHash}
                    </span>
                    {liveUnlockSeedHash === unlockTargetWallet.seedHash && (
                      <span className="ml-2 font-sans text-emerald-400 font-medium">· Lock Hash Match</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {unlockError && (
              <div className="text-xs rounded-md px-3.5 py-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-300">
                {unlockError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPanel('none')}
                className="px-3.5 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={unlockBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{unlockBusy ? 'Verifying...' : 'Unlock Wallet'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Expandable Receive Drawer */}
      {panel === 'receive' && (
        <section className="rounded-lg border border-slate-800 bg-[#111620] p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Receive Bitcoin</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Scan this locally generated QR code or copy the Bech32 address. Works even while the wallet is locked.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Close
            </button>
          </div>

          {!activeWallet ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-sm text-slate-300">Create a local wallet first to generate a receive address.</p>
              <button
                type="button"
                onClick={() => setPanel('new-wallet')}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                Create Local Wallet
              </button>
            </div>
          ) : (
            <div className="mt-5 flex flex-col md:flex-row items-start gap-6">
              <OfflineQrSvg value={bip21Uri} size={184} />

              <div className="flex-1 min-w-0 space-y-4 w-full">
                <div>
                  <div className="text-xs text-slate-400">Bech32 Address ({activeWallet.network})</div>
                  <div className="mt-1 flex items-center gap-2">
                    <code className="flex-1 text-xs sm:text-sm font-mono text-amber-300 break-all bg-[#0A0D12] border border-slate-800 rounded-md px-3 py-2">
                      {activeWallet.bech32Address}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('recv-addr', activeWallet.bech32Address)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-700 bg-[#0A0D12] text-slate-200 hover:border-slate-500 whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === 'recv-addr' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'recv-addr' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="recv-amt" className="block text-xs text-slate-400 mb-1">
                      Optional Request Amount (BTC)
                    </label>
                    <input
                      id="recv-amt"
                      type="number"
                      step="0.00000001"
                      min="0"
                      value={receiveAmountBtc}
                      onChange={(e) => setReceiveAmountBtc(e.target.value)}
                      placeholder="0.00100000"
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                    />
                  </div>
                  <div>
                    <label htmlFor="recv-memo" className="block text-xs text-slate-400 mb-1">
                      Optional Label
                    </label>
                    <input
                      id="recv-memo"
                      type="text"
                      value={receiveMemo}
                      onChange={(e) => setReceiveMemo(e.target.value)}
                      placeholder="Home node deposit"
                      className="w-full px-3 py-2 text-xs rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Expandable Send Drawer */}
      {panel === 'send' && (
        <section className="rounded-lg border border-slate-800 bg-[#111620] p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Send Bitcoin</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Broadcasts directly through your connected local Bitcoin Core node wallet.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Close
            </button>
          </div>

          {activeWallet?.locked ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-sm text-slate-200">
                {activeWallet.label} is currently locked.
              </p>
              <p className="text-xs text-slate-400">
                Unlock this wallet with its 12-word recovery seed or passphrase before sending funds.
              </p>
              <button
                type="button"
                onClick={() => openUnlockFor(activeWallet)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Unlock Wallet</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSendSubmit} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label htmlFor="send-to" className="block text-xs text-slate-300 mb-1.5">
                    Recipient Address
                  </label>
                  <input
                    id="send-to"
                    type="text"
                    value={sendTo}
                    onChange={(e) => setSendTo(e.target.value)}
                    placeholder="bc1q..."
                    className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                  {sendTo.trim() && (
                    <p className={`text-[11px] mt-1 ${sendValidation.valid ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {sendValidation.valid ? `Valid ${sendValidation.type}` : sendValidation.reason}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="send-amt" className="block text-xs text-slate-300 mb-1.5">
                    Amount (BTC)
                  </label>
                  <input
                    id="send-amt"
                    type="number"
                    step="0.00000001"
                    min="0"
                    value={sendAmountBtc}
                    onChange={(e) => setSendAmountBtc(e.target.value)}
                    placeholder="0.00050000"
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400 block">Network Fee Rate</span>
                  <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
                    {FEE_TIERS.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => setFeeTierId(tier.id)}
                        className={`px-3 py-1.5 text-xs rounded transition-colors whitespace-nowrap cursor-pointer ${
                          feeTierId === tier.id
                            ? 'bg-slate-800 text-amber-300 font-medium'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tier.label} · {tier.satPerVb} sat/vB
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-right text-xs font-mono tabular-nums text-slate-400">
                  <div>Est. fee (~{estimatedVbytes} vB): {estimatedFeeSats.toLocaleString()} sats</div>
                  <div className="text-slate-500 mt-0.5">Target: {activeFeeTier.eta}</div>
                </div>
              </div>

              {sendResult && (
                <div
                  className={`text-xs rounded-md px-3.5 py-2.5 border ${
                    sendResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {sendResult.text}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPanel('none')}
                  className="px-3.5 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendBusy}
                  className="px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {sendBusy ? 'Broadcasting...' : 'Broadcast via Local Node'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Expandable Create or Restore Wallet Drawer */}
      {panel === 'new-wallet' && (
        <section className="rounded-lg border border-slate-800 bg-[#111620] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                {createMode === 'generate' ? 'Create Local Bitcoin Wallet' : 'Restore Wallet from Seed'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Generates a 12-word recovery seed, a SHA-256 lock verification hash, and a Native SegWit address completely offline.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('generate');
                    setCreateError(null);
                  }}
                  className={`px-3 py-1 text-xs rounded transition-colors cursor-pointer ${
                    createMode === 'generate'
                      ? 'bg-slate-800 text-slate-100 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  New Seed
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateMode('restore');
                    setCreateError(null);
                  }}
                  className={`px-3 py-1 text-xs rounded transition-colors cursor-pointer ${
                    createMode === 'restore'
                      ? 'bg-slate-800 text-slate-100 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Restore Seed
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPanel('none')}
                className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          <form onSubmit={handleCreateOrRestoreSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <span className="block text-xs text-slate-300 mb-1.5">Network</span>
                <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0A0D12] border border-slate-800">
                  {(['mainnet', 'testnet', 'regtest'] as BitcoinNetwork[]).map((net) => (
                    <button
                      key={net}
                      type="button"
                      onClick={() => setNewNetwork(net)}
                      className={`px-3 py-1.5 text-xs capitalize rounded transition-colors cursor-pointer ${
                        newNetwork === net ? 'bg-slate-800 text-amber-300 font-medium' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {net}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="new-wallet-name" className="block text-xs text-slate-300 mb-1.5">
                  Wallet Label
                </label>
                <input
                  id="new-wallet-name"
                  type="text"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder={`Solo Vault ${wallets.length + 1}`}
                  className="w-full px-3 py-2 text-xs rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                />
              </div>

              <div>
                <label htmlFor="new-wallet-pass" className="block text-xs text-slate-300 mb-1.5">
                  Optional Lock Passphrase (AES-256-GCM)
                </label>
                <input
                  id="new-wallet-pass"
                  type="password"
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="Optional quick-unlock password"
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                />
              </div>
            </div>

            {createMode === 'restore' && (
              <div className="space-y-1.5">
                <label htmlFor="restore-seed" className="block text-xs text-slate-300">
                  12-Word Recovery Seed Phrase
                </label>
                <textarea
                  id="restore-seed"
                  rows={2}
                  value={restoreSeedInput}
                  onChange={(e) => setRestoreSeedInput(e.target.value)}
                  placeholder="Paste your 12 seed words separated by spaces..."
                  className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0A0D12] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
                />
                {liveRestoreSeedHash && (
                  <div className="text-[11px] font-mono text-slate-400 break-all">
                    Derived Lock Hash (SHA-256): {liveRestoreSeedHash}
                  </div>
                )}
              </div>
            )}

            {createError && (
              <div className="text-xs rounded-md px-3.5 py-2.5 border border-rose-500/40 bg-rose-500/10 text-rose-300">
                {createError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPanel('none')}
                className="px-3.5 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createBusy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {createBusy
                    ? 'Generating...'
                    : createMode === 'generate'
                      ? 'Generate Seed, Hash & Address'
                      : 'Restore & Unlock Wallet'}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Local Wallets & Solo Payout Addresses */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-100">Addresses &amp; Local Keys</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {wallets.length} {wallets.length === 1 ? 'wallet' : 'wallets'}
          </span>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
          {wallets.length === 0 ? (
            <div className="py-10 px-6 text-center space-y-2.5">
              <p className="text-sm text-slate-200 font-medium">No Bitcoin wallets created yet</p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Create a local wallet to generate a 12-word recovery seed, a SHA-256 lock verification hash, and your Native SegWit Bitaxe payout address.
              </p>
              <button
                type="button"
                onClick={() => setPanel('new-wallet')}
                className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Wallet</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 bg-[#0D111A]">
                    <th className="py-2.5 px-4 font-medium">Label</th>
                    <th className="py-2.5 px-4 font-medium">Native SegWit Address</th>
                    <th className="py-2.5 px-4 font-medium">Vault</th>
                    <th className="py-2.5 px-4 font-medium">Network</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {wallets.map((w) => {
                    const isActive = activeWallet?.id === w.id;
                    return (
                      <tr key={w.id} className="hover:bg-slate-800/25 transition-colors">
                        <td className="py-3 px-4 font-medium text-slate-100 whitespace-nowrap">
                          <span>{w.label}</span>
                          {isActive && (
                            <span className="ml-2 text-[11px] font-normal text-emerald-400">· Active Payout</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-300 max-w-[260px] truncate">
                          {w.bech32Address}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={w.locked ? 'text-amber-300' : 'text-emerald-400'}>
                            {w.locked ? 'Locked' : 'Unlocked'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 capitalize whitespace-nowrap">{w.network}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2.5">
                            {w.locked ? (
                              <button
                                type="button"
                                onClick={() => openUnlockFor(w)}
                                className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                              >
                                Unlock
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onLockWallet(w.id)}
                                className="text-slate-300 hover:text-amber-300 font-medium cursor-pointer"
                              >
                                Lock
                              </button>
                            )}
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => onSelectWallet(w.id)}
                                className="text-slate-300 hover:text-white cursor-pointer"
                              >
                                Use for Node
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => copyText(w.id, w.bech32Address)}
                              className="text-slate-400 hover:text-white cursor-pointer"
                            >
                              {copiedKey === w.id ? 'Copied' : 'Copy'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInspectWalletId((cur) => (cur === w.id ? null : w.id));
                                setRevealSecret(false);
                              }}
                              className="text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              {inspectWalletId === w.id ? 'Hide' : 'Seed & Hash'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportWalletJson(w)}
                              title="Download wallet backup JSON"
                              className="text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 inline" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteWallet(w.id)}
                              title="Remove wallet from browser"
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {inspectedWallet && (
            <div className="p-4 border-t border-slate-800 bg-[#0D111A] space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-medium text-slate-200">
                  Seed &amp; Lock Hash · {inspectedWallet.label}{' '}
                  <span className={inspectedWallet.locked ? 'text-amber-300 font-normal' : 'text-emerald-400 font-normal'}>
                    ({inspectedWallet.locked ? 'Locked' : 'Unlocked'})
                  </span>
                </span>
                <div className="flex items-center gap-3">
                  {inspectedWallet.locked ? (
                    <button
                      type="button"
                      onClick={() => openUnlockFor(inspectedWallet)}
                      className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>Unlock to View Seed &amp; WIF</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRevealSecret((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white cursor-pointer"
                    >
                      {revealSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{revealSecret ? 'Hide Secrets' : 'Reveal Seed & WIF'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
                <div className="md:col-span-2">
                  <span className="text-slate-500 block font-sans">SHA-256 Lock Verification Hash</span>
                  <span className="text-emerald-300 break-all">{inspectedWallet.seedHash}</span>
                </div>
                <div>
                  <span className="text-slate-500 block font-sans">12-Word Recovery Seed</span>
                  <span className="text-slate-200 break-all">
                    {inspectedWallet.seedPhrase
                      ? revealSecret
                        ? inspectedWallet.seedPhrase
                        : '•••• •••• •••• •••• •••• •••• •••• •••• •••• •••• •••• ••••'
                      : 'Locked — cleared from memory until unlocked'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block font-sans">WIF Private Key (Compressed)</span>
                  <span className="text-slate-300 break-all">
                    {inspectedWallet.wif
                      ? revealSecret
                        ? inspectedWallet.wif
                        : '••••••••••••••••••••••••••••••••••••••••••••••••••••'
                      : 'Locked — cleared from memory until unlocked'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Activity / Transactions Table */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-100">Transactions</h2>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md bg-[#111620] border border-slate-800">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'receive', label: 'Received' },
                  { id: 'send', label: 'Sent' },
                  { id: 'generate', label: 'Mined' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTxFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                    txFilter === tab.id ? 'bg-slate-800 text-slate-100 font-medium' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={txSearch}
              onChange={(e) => setTxSearch(e.target.value)}
              placeholder="Filter address or txid..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md bg-[#111620] border border-slate-800 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-slate-600"
            />
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#111620] overflow-hidden">
          {filteredTxs.length === 0 ? (
            <div className="py-10 px-6 text-center text-xs text-slate-400">
              {nodeSnapshot.connected
                ? 'No matching transactions reported by your Bitcoin Core wallet yet.'
                : 'Connect your local Bitcoin Core node on the Node tab to view incoming deposits, outgoing transfers, and solo-mined coinbase rewards.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 bg-[#0D111A]">
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium">Address</th>
                    <th className="py-2.5 px-4 font-medium">Confirmations</th>
                    <th className="py-2.5 px-4 font-medium">Date</th>
                    <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 font-mono tabular-nums">
                  {filteredTxs.map((tx) => {
                    const positive = tx.amount >= 0;
                    return (
                      <tr key={`${tx.txid}-${tx.category}`} className="hover:bg-slate-800/25">
                        <td className="py-3 px-4 font-sans capitalize text-slate-200">{tx.category}</td>
                        <td className="py-3 px-4 text-slate-300 max-w-[260px] truncate">{tx.address}</td>
                        <td className="py-3 px-4 text-slate-400">{tx.confirmations}</td>
                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                          {new Date(tx.time * 1000).toLocaleString()}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-medium whitespace-nowrap ${
                            positive ? 'text-emerald-400' : 'text-slate-200'
                          }`}
                        >
                          {positive ? '+' : ''}
                          {formatBtc(tx.amount, unit)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
