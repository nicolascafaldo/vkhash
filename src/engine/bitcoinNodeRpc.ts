/**
 * Local Bitcoin Core (bitcoind) JSON-RPC 1.1 client, address validation,
 * bitcoin.conf generator, and Bitaxe AxeOS LAN HTTP poller.
 * Strictly communicates only with user-specified local/LAN endpoints.
 */

import type { BitcoinNetwork } from './bitcoinWallet';

export interface NodeRpcConfig {
  protocol: 'http' | 'https';
  host: string;
  port: number;
  rpcUser: string;
  rpcPassword: string;
  walletName: string;
  network: BitcoinNetwork;
  prunedMb: number;
  stratumPort: number;
}

export const DEFAULT_NODE_RPC_CONFIG: NodeRpcConfig = {
  protocol: 'http',
  host: '127.0.0.1',
  port: 8332,
  rpcUser: 'vkhash',
  rpcPassword: '',
  walletName: '',
  network: 'mainnet',
  prunedMb: 10000,
  stratumPort: 3333,
};

export interface BlockchainInfo {
  chain: string;
  blocks: number;
  headers: number;
  bestblockhash: string;
  difficulty: number;
  verificationprogress: number;
  initialblockdownload: boolean;
  size_on_disk: number;
  pruned: boolean;
  pruneheight?: number;
}

export interface NetworkInfo {
  version: number;
  subversion: string;
  connections: number;
  connections_in?: number;
  connections_out?: number;
  networkactive: boolean;
  relayfee: number;
}

export interface MempoolInfo {
  loaded: boolean;
  size: number;
  bytes: number;
  usage: number;
  mempoolminfee: number;
}

export interface MiningInfo {
  blocks: number;
  difficulty: number;
  networkhashps: number;
  pooledtx: number;
  chain: string;
}

export interface NodeWalletBalances {
  mine: {
    trusted: number;
    untrusted_pending: number;
    immature: number;
  };
}

export interface NodeTransactionItem {
  txid: string;
  category: 'receive' | 'send' | 'generate' | 'immature';
  address: string;
  amount: number;
  fee?: number;
  confirmations: number;
  time: number;
  label?: string;
}

export interface NodeSnapshot {
  connected: boolean;
  lastSyncedAt: string | null;
  error: string | null;
  blockchain: BlockchainInfo | null;
  network: NetworkInfo | null;
  mempool: MempoolInfo | null;
  mining: MiningInfo | null;
  balances: NodeWalletBalances | null;
  transactions: NodeTransactionItem[];
}

export type BitaxeEdition = 'white-602' | 'black-602';

export interface BitaxeDevice {
  id: string;
  name: string;
  edition?: BitaxeEdition;
  host: string;
  lastSeenAt: string | null;
  online: boolean;
  error: string | null;
  hashRateGh: number | null;
  tempC: number | null;
  vrTempC: number | null;
  powerW: number | null;
  voltageMv: number | null;
  fanRpm: number | null;
  bestDiff: string | null;
  stratumUrl: string | null;
  stratumUser: string | null;
  firmware: string | null;
}

export function createDefaultSixBitaxeFleet(): BitaxeDevice[] {
  const entries: Array<{ id: string; name: string; edition: BitaxeEdition; host: string }> = [
    { id: 'bx_w1', name: 'bitaxe-w1', edition: 'white-602', host: '192.168.1.101' },
    { id: 'bx_w2', name: 'bitaxe-w2', edition: 'white-602', host: '192.168.1.102' },
    { id: 'bx_w3', name: 'bitaxe-w3', edition: 'white-602', host: '192.168.1.103' },
    { id: 'bx_b1', name: 'bitaxe-b1', edition: 'black-602', host: '192.168.1.104' },
    { id: 'bx_b2', name: 'bitaxe-b2', edition: 'black-602', host: '192.168.1.105' },
    { id: 'bx_b3', name: 'bitaxe-b3', edition: 'black-602', host: '192.168.1.106' },
  ];
  return entries.map((e) => ({
    ...e,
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

export function getRpcEndpointUrl(cfg: NodeRpcConfig): string {
  const host = cfg.host.trim() || '127.0.0.1';
  const base = `${cfg.protocol}://${host}:${cfg.port}`;
  if (cfg.walletName.trim()) {
    return `${base}/wallet/${encodeURIComponent(cfg.walletName.trim())}`;
  }
  return base;
}

export async function callBitcoinRpc<T = unknown>(
  cfg: NodeRpcConfig,
  method: string,
  params: unknown[] = [],
  timeoutMs = 5000,
): Promise<T> {
  const url = getRpcEndpointUrl(cfg);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.rpcUser || cfg.rpcPassword) {
    headers.Authorization = `Basic ${btoa(`${cfg.rpcUser}:${cfg.rpcPassword}`)}`;
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        jsonrpc: '1.0',
        id: `vkhash_${Date.now()}`,
        method,
        params,
      }),
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status} ${response.statusText}`;
      try {
        const errJson = (await response.json()) as { error?: { message?: string } };
        if (errJson.error?.message) detail = errJson.error.message;
      } catch {
        // Ignore non-JSON error body
      }
      throw new Error(detail);
    }

    const data = (await response.json()) as {
      result?: T;
      error?: { code?: number; message?: string } | null;
    };
    if (data.error) {
      throw new Error(data.error.message || `RPC error ${data.error.code ?? ''}`);
    }
    return data.result as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Timed out connecting to ${url}`);
    }
    if (err instanceof TypeError) {
      throw new Error(
        `Cannot reach ${url}. Verify bitcoind is running on your LAN and accessible from this browser (or served through a local reverse proxy with CORS enabled).`,
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchFullNodeSnapshot(cfg: NodeRpcConfig): Promise<NodeSnapshot> {
  try {
    const [blockchain, network, mempool, mining] = await Promise.all([
      callBitcoinRpc<BlockchainInfo>(cfg, 'getblockchaininfo'),
      callBitcoinRpc<NetworkInfo>(cfg, 'getnetworkinfo'),
      callBitcoinRpc<MempoolInfo>(cfg, 'getmempoolinfo'),
      callBitcoinRpc<MiningInfo>(cfg, 'getmininginfo'),
    ]);

    let balances: NodeWalletBalances | null = null;
    let transactions: NodeTransactionItem[] = [];

    try {
      balances = await callBitcoinRpc<NodeWalletBalances>(cfg, 'getbalances');
    } catch {
      // Node may not have a wallet loaded
    }

    try {
      const rawTxs = await callBitcoinRpc<NodeTransactionItem[]>(cfg, 'listtransactions', ['*', 50, 0, true]);
      if (Array.isArray(rawTxs)) {
        transactions = [...rawTxs].reverse();
      }
    } catch {
      // Node may not have a wallet loaded
    }

    return {
      connected: true,
      lastSyncedAt: new Date().toISOString(),
      error: null,
      blockchain,
      network,
      mempool,
      mining,
      balances,
      transactions,
    };
  } catch (err) {
    return {
      connected: false,
      lastSyncedAt: null,
      error: err instanceof Error ? err.message : 'Unable to reach local bitcoind RPC',
      blockchain: null,
      network: null,
      mempool: null,
      mining: null,
      balances: null,
      transactions: [],
    };
  }
}

export async function pollBitaxeDevice(device: BitaxeDevice, timeoutMs = 4000): Promise<BitaxeDevice> {
  const cleanHost = device.host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const url = `http://${cleanHost}/api/system/info`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const info = (await resp.json()) as Record<string, unknown>;
    return {
      ...device,
      online: true,
      error: null,
      lastSeenAt: new Date().toISOString(),
      hashRateGh: typeof info.hashRate === 'number' ? info.hashRate : null,
      tempC: typeof info.temp === 'number' ? info.temp : null,
      vrTempC: typeof info.vrTemp === 'number' ? info.vrTemp : null,
      powerW: typeof info.power === 'number' ? info.power : null,
      voltageMv: typeof info.coreVoltageActual === 'number' ? info.coreVoltageActual : null,
      fanRpm: typeof info.fanrpm === 'number' ? info.fanrpm : null,
      bestDiff: typeof info.bestDiff === 'string' || typeof info.bestDiff === 'number' ? String(info.bestDiff) : null,
      stratumUrl: typeof info.stratumURL === 'string' ? info.stratumURL : null,
      stratumUser: typeof info.stratumUser === 'string' ? info.stratumUser : null,
      firmware: typeof info.version === 'string' ? info.version : null,
    };
  } catch (err) {
    return {
      ...device,
      online: false,
      error:
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Timed out'
          : 'Unreachable on LAN (check IP or browser HTTP/LAN access)',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function validateBitcoinAddress(
  address: string,
  network?: BitcoinNetwork,
): { valid: boolean; type: string | null; reason?: string } {
  const trimmed = address.trim();
  if (!trimmed) return { valid: false, type: null, reason: 'Enter a Bitcoin address' };

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('bc1q') || lower.startsWith('tb1q') || lower.startsWith('bcrt1q')) {
    if (network === 'mainnet' && !lower.startsWith('bc1q')) {
      return { valid: false, type: null, reason: 'Expected mainnet bc1q... address' };
    }
    if (network === 'testnet' && !lower.startsWith('tb1q')) {
      return { valid: false, type: null, reason: 'Expected testnet tb1q... address' };
    }
    if (network === 'regtest' && !lower.startsWith('bcrt1q')) {
      return { valid: false, type: null, reason: 'Expected regtest bcrt1q... address' };
    }
    const validChars = /^[a-z0-9]{26,74}$/.test(lower);
    return validChars
      ? { valid: true, type: 'Native SegWit (P2WPKH)' }
      : { valid: false, type: null, reason: 'Invalid Bech32 characters or length' };
  }

  if (lower.startsWith('bc1p') || lower.startsWith('tb1p') || lower.startsWith('bcrt1p')) {
    const validChars = /^[a-z0-9]{42,74}$/.test(lower);
    return validChars
      ? { valid: true, type: 'Taproot (P2TR)' }
      : { valid: false, type: null, reason: 'Invalid Taproot Bech32m format' };
  }

  if (/^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(trimmed)) {
    if (network && network !== 'mainnet') {
      return { valid: false, type: null, reason: 'Mainnet Base58 address on non-mainnet network' };
    }
    return { valid: true, type: trimmed.startsWith('3') ? 'Nested SegWit (P2SH)' : 'Legacy (P2PKH)' };
  }

  if (/^[mn2][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(trimmed)) {
    if (network === 'mainnet') {
      return { valid: false, type: null, reason: 'Testnet address on mainnet' };
    }
    return { valid: true, type: 'Testnet Base58' };
  }

  return { valid: false, type: null, reason: 'Unrecognized Bitcoin address format' };
}

export function generateBitcoinConf(cfg: NodeRpcConfig, payoutAddress?: string | null): string {
  const netSection = cfg.network === 'testnet' ? '[test]\n' : cfg.network === 'regtest' ? '[regtest]\n' : '[main]\n';
  const lines = [
    '# VkHash Local Bitcoin Core Head Node Configuration',
    '# Place at ~/.bitcoin/bitcoin.conf on your Linux Mini PC and restart bitcoind',
    '',
    'server=1',
    'daemon=1',
    'txindex=0',
    `prune=${Math.max(550, Math.round(cfg.prunedMb))}`,
    'dbcache=1024',
    'maxconnections=40',
    'listen=1',
    '',
    '# Local LAN RPC access (replace rpcpassword with a strong generated secret or use rpcauth)',
    `rpcuser=${cfg.rpcUser.trim() || 'vkhash'}`,
    `rpcpassword=${cfg.rpcPassword.trim() || 'CHANGE_ME_LOCAL_STRONG_SECRET'}`,
    '',
    netSection.trimEnd(),
    `rpcport=${cfg.port}`,
    'rpcbind=127.0.0.1',
    'rpcbind=0.0.0.0',
    'rpcallowip=127.0.0.1',
    'rpcallowip=192.168.0.0/16',
    'rpcallowip=10.0.0.0/8',
    '',
    '# Solo Stratum / Bitaxe block template notifications',
    `# Point your local Public Pool or ckpool-solo bridge at 127.0.0.1:${cfg.port}`,
    `# Active coinbase payout address: ${payoutAddress || '(create or select a wallet in VkHash)'}`,
  ];
  return lines.join('\n') + '\n';
}

export async function pushStratumConfigToBitaxe(
  host: string,
  stratumHost: string,
  stratumPort: number,
  stratumUser: string,
  stratumPassword = 'x',
): Promise<{ ok: boolean; message: string }> {
  const cleanHost = host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const url = `http://${cleanHost}/api/system`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);

  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        stratumURL: stratumHost.trim(),
        stratumPort,
        stratumUser: stratumUser.trim(),
        stratumPassword,
      }),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }
    return {
      ok: true,
      message: `Updated ${cleanHost} to mine at ${stratumHost}:${stratumPort}. Restart the Bitaxe in AxeOS if it does not reconnect automatically.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof DOMException && err.name === 'AbortError'
          ? `Timed out sending config to ${cleanHost}`
          : `Could not reach http://${cleanHost}/api/system from this browser. Copy the Stratum URL & Worker string above into AxeOS manually.`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function generateMiniPcStratumCompose(cfg: NodeRpcConfig, payoutAddress?: string | null): string {
  const user = cfg.rpcUser.trim() || 'vkhash';
  const pass = cfg.rpcPassword.trim() || 'CHANGE_ME_LOCAL_STRONG_SECRET';
  const prune = Math.max(550, Math.round(cfg.prunedMb));
  const netFlag =
    cfg.network === 'testnet' ? '      - -testnet=1\n' : cfg.network === 'regtest' ? '      - -regtest=1\n' : '';
  return `# VkHash Mini PC Head — Pruned Bitcoin Core + Local Bitaxe Solo Stratum Server
# 1. Save as docker-compose.yml on your Linux Mini PC
# 2. Run: docker compose up -d
# 3. Point every Bitaxe Gamma 602 at: stratum+tcp://<MINI_PC_LAN_IP>:${cfg.stratumPort}
#    Stratum User: ${payoutAddress || '<YOUR_BC1Q_ADDRESS>'}.bitaxe-01

services:
  bitcoind:
    image: lncm/bitcoind:v27.0
    container_name: vkhash-bitcoind
    restart: unless-stopped
    command:
      - -server=1
      - -prune=${prune}
      - -dbcache=1024
      - -txindex=0
${netFlag}      - -rpcuser=${user}
      - -rpcpassword=${pass}
      - -rpcbind=0.0.0.0
      - -rpcallowip=0.0.0.0/0
      - -rpcport=${cfg.port}
      - -zmqpubhashblock=tcp://0.0.0.0:28332
    ports:
      - "8333:8333"
      - "${cfg.port}:${cfg.port}"
      - "28332:28332"
    volumes:
      - bitcoin_data:/data/.bitcoin

  solo-stratum:
    image: sethforprivacy/public-pool:latest
    container_name: vkhash-stratum
    restart: unless-stopped
    depends_on:
      - bitcoind
    environment:
      - BITCOIN_RPC_URL=http://bitcoind
      - BITCOIN_RPC_USER=${user}
      - BITCOIN_RPC_PASSWORD=${pass}
      - BITCOIN_RPC_PORT=${cfg.port}
      - BITCOIN_RPC_TIMEOUT=10000
      - BITCOIN_ZMQ_HOST=tcp://bitcoind:28332
      - API_PORT=3334
      - STRATUM_PORT=${cfg.stratumPort}
      - NETWORK=${cfg.network}
    ports:
      - "${cfg.stratumPort}:${cfg.stratumPort}"
      - "3334:3334"

volumes:
  bitcoin_data:
`;
}

export function formatBtc(btc: number, unit: 'btc' | 'sats'): string {
  if (unit === 'sats') {
    const sats = Math.round(btc * 100_000_000);
    return `${sats.toLocaleString()} sats`;
  }
  return `${btc.toFixed(8)} BTC`;
}

export function formatHashrateHps(hps: number): string {
  if (!Number.isFinite(hps) || hps <= 0) return '—';
  const units = ['H/s', 'KH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s', 'EH/s', 'ZH/s'];
  let val = hps;
  let idx = 0;
  while (val >= 1000 && idx < units.length - 1) {
    val /= 1000;
    idx++;
  }
  return `${val.toFixed(2)} ${units[idx]}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 2)} ${units[idx]}`;
}
