// Client for the ported simulator API (sim/workerCore.js `api`).
// Browser: one dedicated Web Worker answers API calls (team validation, dex, state inspect, simulate turn,
// damage) so the page never blocks on Showdown. Analyses use a separate pool of workers (see analysisPool).
// Tests (Node) install an in-process implementation with setSim().
import { WorkerPool } from '../sim/pool.js';

export class SimError extends Error {
  status: number;
  constructor(message: string, status = 500) { super(message); this.status = status; }
}

export interface Sim {
  get(path: string, query?: Record<string, any>): Promise<any>;
  post(path: string, body?: any): Promise<any>;
}

let impl: Sim | null = null;
export function setSim(s: Sim | null) { impl = s; }

function spawnWorker(): Worker {
  return new Worker(new URL('../sim.worker.ts', import.meta.url), { type: 'module', name: 'coach-sim' });
}

function browserSim(): Sim {
  let w: Worker | null = null;
  let seq = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  const boot = () => {
    w = spawnWorker();
    w.onmessage = (ev) => {
      const m = ev.data; const p = m && pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new SimError(m.error, m.status || 500));
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      const err = new SimError(`The simulator worker crashed: ${e.message || 'unknown error'}. It has been restarted; try again.`, 500);
      for (const p of pending.values()) p.reject(err);
      pending.clear();
      try { w?.terminate(); } catch { /* */ }
      w = null;
    };
  };
  const call = (method: string, path: string, query: any, body: any) => new Promise<any>((resolve, reject) => {
    if (!w) boot();
    const id = seq++;
    pending.set(id, { resolve, reject });
    w!.postMessage({ type: 'api', id, method, path, query: query || {}, body: body ?? {} });
  });
  return { get: (p, q) => call('GET', p, q, null), post: (p, b) => call('POST', p, null, b) };
}

export function sim(): Sim {
  if (!impl) impl = browserSim();
  return impl;
}

// ------------------------------------------------------------------ analysis pool
let pool: any = null;
let poolFactory: ((size: number) => any) | null = null;
/** Tests inject a Node worker_threads pool factory. */
export function setPoolFactory(f: ((size: number) => any) | null) { poolFactory = f; if (pool) { pool.close?.(); pool = null; } }

export function defaultWorkers(): number {
  const hc = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
  return Math.max(1, Math.min(8, hc - 1));
}

export function analysisPool(size?: number): any {
  const want = Math.max(1, Math.min(16, size || defaultWorkers()));
  if (pool && pool.size !== want) { pool.close(); pool = null; }
  if (!pool) {
    pool = poolFactory ? poolFactory(want) : new WorkerPool({ size: want, maxQueue: 512, taskTimeoutMs: 120000, spawn: spawnWorker });
  }
  return pool;
}

export function poolInfo() { return pool ? { workers: pool.size, busy: pool.busyCount, queued: pool.pending, stats: pool.stats } : null; }
