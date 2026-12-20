import { prepareLocalWork, type PreparedLocalWork } from './sha256d';

export type LogSeverity = 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
export type BackendModeOption = 'vulkan' | 'hybrid' | 'cpu';

export interface MinerLogEntry {
  id: number;
  timestamp: string;
  severity: LogSeverity;
  component: string;
  message: string;
}

export interface FoundLocalSolution {
  id: number;
  nonce: number;
  hashHex: string;
  workerLabel: string;
  difficultyBits: number;
  foundAtSec: number;
}

export interface WorkerSnapshot {
  workerId: number;
  label: string;
  hashes: number;
  hashrate: number;
  active: boolean;
}

export interface HashratePoint {
  elapsedSec: number;
  instantHps: number;
  avgHps: number;
}

export interface LocalMinerRunConfig {
  backend: BackendModeOption;
  threads: number;
  difficultyBits: number;
  workgroupSize: number;
  batchSize: number;
  logLevel: LogSeverity;
  stopOnSolution: boolean;
}

const LOG_WEIGHT: Record<LogSeverity, number> = {
  TRACE: 0,
  DEBUG: 1,
  INFO: 2,
  WARN: 3,
  ERROR: 4,
};

/**
 * Self-contained pure-JS Web Worker implementing genuine double SHA-256
 * with precomputed midstate — identical math to shaders/sha256d.comp and src/sha256_cpu.cpp.
 */
const WORKER_SCRIPT = `
const IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function bswap32(v) {
  return (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v & 0xff0000) >>> 8) | ((v >>> 24) & 0xff)) >>> 0;
}

const w = new Uint32Array(64);
const h1 = new Uint32Array(8);
const h2 = new Uint32Array(8);

function compress(state, srcW) {
  for (let i = 0; i < 16; i++) w[i] = srcW[i];
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const w2 = w[i - 2];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) >>> 0;
    h = g; g = f; f = e; e = (d + t1) >>> 0;
    d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

let running = false;
let workerId = 0;
let midstate = new Uint32Array(8);
let tail = new Uint32Array(3);
let target = new Uint32Array(8);
let nextNonce = 0;
let stride = 1;
const block2 = new Uint32Array(16);
const finalBlock = new Uint32Array(16);

function hashBatch() {
  if (!running) return;
  const BATCH = 18000;
  const t0 = performance.now();
  const solutions = [];

  block2[0] = tail[0];
  block2[1] = tail[1];
  block2[2] = tail[2];
  block2[4] = 0x80000000;
  block2[15] = 640;
  finalBlock[8] = 0x80000000;
  finalBlock[15] = 256;

  for (let i = 0; i < BATCH; i++) {
    const nonce = (nextNonce + i * stride) >>> 0;
    h1.set(midstate);
    block2[3] = bswap32(nonce);
    compress(h1, block2);

    h2.set(IV);
    for (let j = 0; j < 8; j++) finalBlock[j] = h1[j];
    compress(h2, finalBlock);

    // Quick reject on most-significant big-endian word before full 256-bit comparison
    const msb = bswap32(h2[7]);
    if (msb <= target[0]) {
      let valid = true;
      for (let j = 0; j < 8; j++) {
        const dw = bswap32(h2[7 - j]);
        if (dw < target[j]) { valid = true; break; }
        if (dw > target[j]) { valid = false; break; }
      }
      if (valid) {
        let hex = '';
        for (let j = 0; j < 8; j++) {
          hex += bswap32(h2[7 - j]).toString(16).padStart(8, '0');
        }
        solutions.push({ nonce, hashHex: hex });
      }
    }
  }

  nextNonce = (nextNonce + BATCH * stride) >>> 0;
  const elapsedMs = Math.max(0.01, performance.now() - t0);
  self.postMessage({ type: 'progress', workerId, hashes: BATCH, elapsedMs, nextNonce, solutions });

  if (running) {
    setTimeout(hashBatch, 0);
  }
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === 'start') {
    workerId = msg.workerId;
    midstate = new Uint32Array(msg.work.midstate);
    tail = new Uint32Array(msg.work.tailWords);
    target = new Uint32Array(msg.work.targetWords);
    nextNonce = msg.startNonce >>> 0;
    stride = msg.stride >>> 0;
    running = true;
    hashBatch();
  } else if (msg.type === 'stop') {
    running = false;
  }
};
`;

function formatTimestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const ms = String(now.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function formatHashrate(hps: number): string {
  if (hps >= 1e9) return `${(hps / 1e9).toFixed(2)} GH/s`;
  if (hps >= 1e6) return `${(hps / 1e6).toFixed(2)} MH/s`;
  if (hps >= 1e3) return `${(hps / 1e3).toFixed(2)} kH/s`;
  return `${hps.toFixed(0)} H/s`;
}

export function detectLocalHardwareInfo(): {
  logicalCores: number;
  gpuRenderer: string;
  webGpuSupported: boolean;
} {
  const logicalCores =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  let gpuRenderer = 'Browser sandbox (native Vulkan requires Linux binary)';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        if (typeof renderer === 'string' && renderer.trim().length > 0) {
          gpuRenderer = renderer;
        }
      }
    }
  } catch {
    // Ignore restricted WebGL contexts
  }
  const webGpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;
  return { logicalCores, gpuRenderer, webGpuSupported };
}

export interface MinerCallbacks {
  onLog: (entry: MinerLogEntry) => void;
  onStats: (stats: {
    totalHashes: number;
    instantHps: number;
    avgHps: number;
    elapsedSec: number;
    workers: WorkerSnapshot[];
    point?: HashratePoint;
  }) => void;
  onSolution: (sol: FoundLocalSolution) => void;
  onStateChange: (running: boolean) => void;
}

export class LocalMinerController {
  private workers: Worker[] = [];
  private workerUrl: string | null = null;
  private running = false;
  private logSeq = 1;
  private solSeq = 1;
  private startTimeMs = 0;
  private totalHashes = 0;
  private prevSampleHashes = 0;
  private prevSampleTimeMs = 0;
  private monitorTimer: number | null = null;
  private workerSnapshots: WorkerSnapshot[] = [];
  private activeConfig: LocalMinerRunConfig | null = null;
  private callbacks: MinerCallbacks;

  constructor(callbacks: MinerCallbacks) {
    this.callbacks = callbacks;
  }

  public emitLog(severity: LogSeverity, component: string, message: string): void {
    const minSev = this.activeConfig?.logLevel ?? 'DEBUG';
    if (LOG_WEIGHT[severity] < LOG_WEIGHT[minSev]) return;
    this.callbacks.onLog({
      id: this.logSeq++,
      timestamp: formatTimestamp(),
      severity,
      component,
      message,
    });
  }

  public start(config: LocalMinerRunConfig): void {
    this.stop(true);
    this.activeConfig = config;
    this.running = true;
    this.totalHashes = 0;
    this.prevSampleHashes = 0;
    this.startTimeMs = performance.now();
    this.prevSampleTimeMs = this.startTimeMs;

    const work: PreparedLocalWork = prepareLocalWork(
      config.difficultyBits,
      'local-benchmark-header',
      Math.floor(Date.now() / 1000),
    );

    this.callbacks.onStateChange(true);

    this.emitLog(
      'INFO',
      'engine',
      `100% local-only session starting (difficulty=${config.difficultyBits} zero bits, target=0x${work.targetWords[0].toString(16).padStart(8, '0')}...)`,
    );

    if (config.backend === 'vulkan' || config.backend === 'hybrid') {
      this.emitLog(
        'DEBUG',
        'vk',
        `Backend priority set to "${config.backend}" (workgroupSize=${config.workgroupSize}, batchSize=${config.batchSize.toLocaleString()}).`,
      );
      this.emitLog(
        'WARN',
        'vk',
        'Browser sandbox cannot invoke native Linux libvulkan.so directly; executing real multi-threaded local SHA-256d Web Workers. Download the Linux C++20 tar bundle to run native Vulkan GPU compute.',
      );
    } else {
      this.emitLog('DEBUG', 'cpu', `Selected pure multi-threaded CPU mode (${config.threads} workers).`);
    }

    const threadCount = Math.max(1, Math.min(16, config.threads));
    this.workerSnapshots = Array.from({ length: threadCount }, (_, idx) => ({
      workerId: idx,
      label: `worker-${idx}`,
      hashes: 0,
      hashrate: 0,
      active: true,
    }));

    const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
    this.workerUrl = URL.createObjectURL(blob);

    for (let i = 0; i < threadCount; i++) {
      const worker = new Worker(this.workerUrl);
      worker.onmessage = (ev: MessageEvent) => {
        if (!this.running) return;
        const msg = ev.data as {
          type: string;
          workerId: number;
          hashes: number;
          elapsedMs: number;
          nextNonce: number;
          solutions: Array<{ nonce: number; hashHex: string }>;
        };
        if (msg.type !== 'progress') return;

        this.totalHashes += msg.hashes;
        const snap = this.workerSnapshots[msg.workerId];
        if (snap) {
          snap.hashes += msg.hashes;
          snap.hashrate = (msg.hashes / msg.elapsedMs) * 1000;
        }

        if (config.logLevel === 'TRACE') {
          this.emitLog(
            'TRACE',
            `cpu-${msg.workerId}`,
            `Completed 18,000 nonces in ${msg.elapsedMs.toFixed(1)} ms (cursor=0x${msg.nextNonce.toString(16).padStart(8, '0')})`,
          );
        }

        for (const sol of msg.solutions) {
          const foundAtSec = (performance.now() - this.startTimeMs) / 1000;
          const record: FoundLocalSolution = {
            id: this.solSeq++,
            nonce: sol.nonce,
            hashHex: sol.hashHex,
            workerLabel: `cpu-${msg.workerId}`,
            difficultyBits: config.difficultyBits,
            foundAtSec,
          };
          this.callbacks.onSolution(record);
          this.emitLog(
            'INFO',
            'solution',
            `FOUND valid local PoW! worker=cpu-${msg.workerId} nonce=${sol.nonce} (0x${sol.nonce.toString(16).padStart(8, '0')}) hash=${sol.hashHex}`,
          );
          if (config.stopOnSolution) {
            this.emitLog('INFO', 'engine', '--stop-on-solution triggered; halting workers cleanly.');
            this.stop(false);
            return;
          }
        }
      };

      worker.postMessage({
        type: 'start',
        workerId: i,
        work,
        startNonce: i,
        stride: threadCount,
      });
      this.workers.push(worker);
    }

    this.emitLog(
      'INFO',
      'engine',
      `Launched ${threadCount} local Web Worker thread${threadCount === 1 ? '' : 's'} with midstate=${work.midstate[0].toString(16).padStart(8, '0')}...`,
    );

    this.monitorTimer = window.setInterval(() => {
      if (!this.running) return;
      const now = performance.now();
      const dt = Math.max(0.05, (now - this.prevSampleTimeMs) / 1000);
      const elapsedSec = Math.max(0.05, (now - this.startTimeMs) / 1000);
      const deltaHashes = this.totalHashes - this.prevSampleHashes;
      const instantHps = deltaHashes / dt;
      const avgHps = this.totalHashes / elapsedSec;

      this.prevSampleHashes = this.totalHashes;
      this.prevSampleTimeMs = now;

      this.callbacks.onStats({
        totalHashes: this.totalHashes,
        instantHps,
        avgHps,
        elapsedSec,
        workers: this.workerSnapshots.map((w) => ({ ...w })),
        point: { elapsedSec, instantHps, avgHps },
      });

      this.emitLog(
        'DEBUG',
        'monitor',
        `Rate: ${formatHashrate(instantHps)} (avg ${formatHashrate(avgHps)}) | Total: ${this.totalHashes.toLocaleString()} | Elapsed: ${elapsedSec.toFixed(1)}s`,
      );
    }, 1000);
  }

  public stop(silent = false): void {
    const wasRunning = this.running;
    this.running = false;

    if (this.monitorTimer !== null) {
      window.clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }

    for (const w of this.workers) {
      try {
        w.postMessage({ type: 'stop' });
        w.terminate();
      } catch {
        // Ignore terminated worker errors
      }
    }
    this.workers = [];

    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }

    this.workerSnapshots = this.workerSnapshots.map((w) => ({
      ...w,
      active: false,
      hashrate: 0,
    }));

    if (wasRunning && !silent) {
      const elapsedSec = Math.max(0.01, (performance.now() - this.startTimeMs) / 1000);
      const avgHps = this.totalHashes / elapsedSec;
      this.emitLog(
        'INFO',
        'engine',
        `Stopped local miner: ${this.totalHashes.toLocaleString()} hashes in ${elapsedSec.toFixed(2)}s (avg ${formatHashrate(avgHps)})`,
      );
      this.callbacks.onStats({
        totalHashes: this.totalHashes,
        instantHps: 0,
        avgHps,
        elapsedSec,
        workers: this.workerSnapshots.map((w) => ({ ...w })),
      });
    }

    this.callbacks.onStateChange(false);
  }
}
