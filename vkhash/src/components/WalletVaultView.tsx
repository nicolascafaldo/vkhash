import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  BitcoinNetwork,
  LocalBitcoinWallet,
} from '../engine/bitcoinWallet';
import { shellEscapeArg } from '../utils/shellEscape';
import { triggerFileDownload } from '../utils/tarBuilder';

interface WalletVaultViewProps {
  wallets: LocalBitcoinWallet[];
  activePayoutWalletId: string | null;
  onCreateWallet: (network: BitcoinNetwork, label: string) => LocalBitcoinWallet;
  onSelectPayoutWallet: (walletId: string | null) => void;
  onDeleteWallet: (walletId: string) => void;
  onClearAllWallets: () => void;
}

const NETWORK_OPTIONS: Array<{ id: BitcoinNetwork; label: string; prefix: string }> = [
  { id: 'mainnet', label: 'Mainnet', prefix: 'bc1q' },
  { id: 'testnet', label: 'Testnet', prefix: 'tb1q' },
  { id: 'regtest', label: 'Regtest', prefix: 'bcrt1q' },
];

export const WalletVaultView: React.FC<WalletVaultViewProps> = ({
  wallets,
  activePayoutWalletId,
  onCreateWallet,
  onSelectPayoutWallet,
  onDeleteWallet,
  onClearAllWallets,
}) => {
  const [network, setNetwork] = useState<BitcoinNetwork>('mainnet');
  const [label, setLabel] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string | null>(
    activePayoutWalletId ?? wallets[0]?.id ?? null,
  );
  const [revealSecret, setRevealSecret] = useState<boolean>(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  const selectedWallet =
    wallets.find((w) => w.id === selectedId) ?? wallets[0] ?? null;

  useEffect(() => {
    setRevealSecret(false);
  }, [selectedWallet?.id]);

  const handleGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    const defaultName = `linux-rig-${String(wallets.length + 1).padStart(2, '0')}`;
    const created = onCreateWallet(network, label.trim() || defaultName);
    setSelectedId(created.id);
    setLabel('');
    setRevealSecret(false);
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleExportWallet = (wallet: LocalBitcoinWallet) => {
    const safeName = wallet.label.replace(/[^a-zA-Z0-9_-]/g, '_') || 'wallet';
    const record: Record<string, string> = {
      label: wallet.label,
      network: wallet.network,
      created_at: wallet.createdAt,
      bech32_address: wallet.bech32Address,
      legacy_address: wallet.legacyAddress,
      script_pubkey: wallet.scriptPubKeyHex,
      public_key_compressed: wallet.publicKeyHex,
      hash160: wallet.hash160Hex,
    };
    if (wallet.wif) record.wif_private_key = wallet.wif;
    if (wallet.privateKeyHex) record.private_key_hex = wallet.privateKeyHex;
    const payload = JSON.stringify(record, null, 2);
    triggerFileDownload(
      `vkhash_wallet_${safeName}.json`,
      payload + '\n',
      'application/json;charset=utf-8',
    );
  };

  const handleExportAll = () => {
    const payload = JSON.stringify(wallets, null, 2);
    triggerFileDownload(
      'vkhash_local_wallets_backup.json',
      payload + '\n',
      'application/json;charset=utf-8',
    );
  };

  const linuxCliSnippet = `./build/vkhash --create-wallet --network ${network} --wallet-label ${shellEscapeArg(
    label.trim() || 'linux-rig-01',
  )} --wallet-out ./wallet_${network}.json`;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header & Local-Only Guarantee */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">
            100% Local Bitcoin Wallet Vault
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Generate real secp256k1 Bitcoin keypairs completely offline using your device CSPRNG. Private keys never leave this browser or your Linux machine.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {wallets.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleExportAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-[#111827] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export All ({wallets.length})</span>
              </button>

              {confirmClearAll ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllWallets();
                      setSelectedId(null);
                      setConfirmClearAll(false);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold rounded-md bg-rose-600 text-white hover:bg-rose-500 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Confirm Wipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(false)}
                    className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-800 bg-[#0D131F] text-slate-400 hover:text-rose-300 hover:border-slate-700 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Vault</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Wallet Creation Bar */}
      <form
        onSubmit={handleGenerate}
        className="border border-slate-800 rounded-lg bg-[#111827] p-4 flex flex-wrap items-end gap-4"
      >
        <div>
          <span className="text-xs font-medium text-slate-300 block mb-1.5">
            Bitcoin Network
          </span>
          <div className="inline-flex items-center gap-0.5 p-1 rounded-md bg-[#0B0F17] border border-slate-800">
            {NETWORK_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setNetwork(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  network === opt.id
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label} ({opt.prefix})
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-w-[200px]">
          <label
            htmlFor="wallet-label-input"
            className="text-xs font-medium text-slate-300 block mb-1.5"
          >
            Wallet Label
          </label>
          <input
            id="wallet-label-input"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={`linux-rig-${String(wallets.length + 1).padStart(2, '0')}`}
            className="w-full px-3 py-2 text-xs font-mono rounded-md bg-[#0B0F17] border border-slate-800 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-500/70"
          />
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Generate Local Wallet</span>
        </button>
      </form>

      {/* Main Split: Wallet List + Inspector */}
      {wallets.length === 0 ? (
        <div className="border border-slate-800 rounded-lg bg-[#111827] py-14 px-6 text-center">
          <KeyRound className="w-7 h-7 text-slate-600 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-slate-200">
            No local wallets created yet
          </h3>
          <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
            Click Generate Local Wallet above to derive a secp256k1 private key, Native SegWit Bech32 address, Legacy P2PKH address, WIF export, and coinbase scriptPubKey completely locally.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Wallet List */}
          <aside className="lg:col-span-4 border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 bg-[#0E1420] flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Stored Local Wallets</span>
              <span className="font-mono tabular-nums text-slate-500">
                {wallets.length} total
              </span>
            </div>

            <div className="divide-y divide-slate-800/80 max-h-[480px] overflow-y-auto">
              {wallets.map((w) => {
                const isSelected = selectedWallet?.id === w.id;
                const isPayout = activePayoutWalletId === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setSelectedId(w.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-slate-800/80' : 'hover:bg-slate-800/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {w.label}
                      </span>
                      {isPayout && (
                        <span className="text-[11px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                          Active Payout
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 font-mono truncate">
                      {w.bech32Address}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      <span>{w.network}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(w.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right Wallet Inspector */}
          {selectedWallet && (
            <section className="lg:col-span-8 border border-slate-800 rounded-lg bg-[#111827] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-800 bg-[#0E1420]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm">
                    <h3 className="font-semibold text-slate-100 truncate">
                      {selectedWallet.label}
                    </h3>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-xs font-mono text-slate-400">
                      {selectedWallet.network}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                    Created {new Date(selectedWallet.createdAt).toLocaleString()}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activePayoutWalletId === selectedWallet.id ? (
                    <button
                      type="button"
                      onClick={() => onSelectPayoutWallet(null)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Active Payout Wallet</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectPayoutWallet(selectedWallet.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Set as Payout Wallet</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleExportWallet(selectedWallet)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export JSON</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = wallets.find((w) => w.id !== selectedWallet.id);
                      onDeleteWallet(selectedWallet.id);
                      setSelectedId(next?.id ?? null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-400 rounded-md border border-slate-800 bg-[#0B0F17] hover:text-rose-300 transition-colors cursor-pointer"
                    title="Delete this local wallet"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              {/* Public Addresses & Scripts */}
              <div className="divide-y divide-slate-800/80 text-xs">
                {[
                  {
                    key: 'bech32',
                    label: 'Native SegWit Address (Bech32 BIP-173)',
                    value: selectedWallet.bech32Address,
                    highlight: true,
                  },
                  {
                    key: 'legacy',
                    label: 'Legacy Address (P2PKH Base58Check)',
                    value: selectedWallet.legacyAddress,
                  },
                  {
                    key: 'script',
                    label: 'Coinbase Output scriptPubKey (P2WPKH)',
                    value: selectedWallet.scriptPubKeyHex,
                  },
                  {
                    key: 'pubkey',
                    label: 'Compressed secp256k1 Public Key (33 bytes)',
                    value: selectedWallet.publicKeyHex,
                  },
                  {
                    key: 'hash160',
                    label: 'HASH160 — RIPEMD160(SHA256(PubKey))',
                    value: selectedWallet.hash160Hex,
                  },
                ].map((field) => (
                  <div
                    key={field.key}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-slate-400">{field.label}</div>
                      <div
                        className={`font-mono mt-1 break-all ${
                          field.highlight ? 'text-amber-300 font-medium' : 'text-slate-200'
                        }`}
                      >
                        {field.value}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(field.key, field.value)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-300 rounded border border-slate-800 bg-[#0B0F17] hover:text-amber-300 transition-colors shrink-0 cursor-pointer"
                    >
                      {copiedField === field.key ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedField === field.key ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                ))}

                {/* Sensitive Private Key Section */}
                <div className="px-5 py-4 bg-[#0D131F] space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="text-xs font-semibold text-slate-200">
                        Private Key Material (Memory-Only Session)
                      </span>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Private keys are never written to browser localStorage. Export JSON right after creating a wallet to keep an offline backup.
                      </p>
                    </div>
                    {selectedWallet.wif && selectedWallet.privateKeyHex && (
                      <button
                        type="button"
                        onClick={() => setRevealSecret((v) => !v)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {revealSecret ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Hide Secrets</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>Reveal Secrets</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {selectedWallet.wif && selectedWallet.privateKeyHex ? (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] text-slate-400">
                            WIF Private Key (Compressed)
                          </div>
                          <div className="font-mono mt-0.5 break-all text-slate-200">
                            {revealSecret
                              ? selectedWallet.wif
                              : '••••••••••••••••••••••••••••••••••••••••••••••••••••'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('wif', selectedWallet.wif!)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 rounded border border-slate-800 bg-[#0B0F17] hover:text-amber-300 transition-colors shrink-0 cursor-pointer"
                        >
                          {copiedField === 'wif' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedField === 'wif' ? 'Copied' : 'Copy WIF'}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] text-slate-400">
                            Raw 256-Bit Scalar (Hex)
                          </div>
                          <div className="font-mono mt-0.5 break-all text-slate-300">
                            {revealSecret
                              ? selectedWallet.privateKeyHex
                              : '••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('privhex', selectedWallet.privateKeyHex!)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 rounded border border-slate-800 bg-[#0B0F17] hover:text-amber-300 transition-colors shrink-0 cursor-pointer"
                        >
                          {copiedField === 'privhex' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedField === 'privhex' ? 'Copied' : 'Copy Hex'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-md px-3.5 py-2.5">
                      Private key material was cleared from memory on page reload for your protection. Public addresses remain saved for payout configuration; use your exported offline JSON backup to import the key into Bitcoin Core.
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Equivalent Native Linux C++ CLI Command */}
      <div className="border border-slate-800 rounded-lg bg-[#0D131F] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-[#111827]">
          <span className="text-xs font-medium text-slate-300">
            Equivalent Native Linux C++20 CLI Command (uses kernel getrandom(2) + chmod 0600)
          </span>
          <button
            type="button"
            onClick={() => handleCopy('linux-cli', linuxCliSnippet)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-300 hover:text-amber-300 transition-colors cursor-pointer"
          >
            {copiedField === 'linux-cli' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedField === 'linux-cli' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="p-4 text-xs font-mono text-amber-200/95 overflow-x-auto">
          {linuxCliSnippet}
        </pre>
      </div>
    </div>
  );
};
