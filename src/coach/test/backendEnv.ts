// Test environment for the virtual backend (src/coach/api.ts) in Node/vitest:
// - simulator API answered by a real coach worker (worker_threads running sim/workerCore.js + the Showdown bundle)
// - analyses use a real Node WorkerPool
// - IndexedDB from fake-indexeddb (tests/setup.ts); call resetDb() between suites
// - HTTP (replay fetches) replaced with a stub unless a test installs its own
import { ensureWorkerBundle, nodeSpawn } from './nodeSim';
import { WorkerPool } from '../sim/pool.js';
import { setSim, setPoolFactory, SimError } from '../backend/simClient';
import { setHttpGet } from '../api';
import { db } from '../../shared/db';

let worker: any = null;
let seq = 1;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

export async function installNodeSim(opts: { pool?: boolean } = {}) {
  await ensureWorkerBundle();
  if (!worker) {
    worker = nodeSpawn()();
    worker.onmessage = (ev: any) => {
      const m = ev.data; const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new SimError(m.error, m.status || 500));
    };
    worker.onerror = (e: any) => { for (const p of pending.values()) p.reject(new SimError(e.message, 500)); pending.clear(); };
  }
  const call = (method: string, path: string, query: any, body: any) => new Promise<any>((resolve, reject) => {
    const id = seq++; pending.set(id, { resolve, reject });
    worker.postMessage({ type: 'api', id, method, path, query: query || {}, body: body ?? {} });
  });
  setSim({ get: (p, q) => call('GET', p, q, null), post: (p, b) => call('POST', p, null, b) });
  if (opts.pool !== false) setPoolFactory((size: number) => new WorkerPool({ size, taskTimeoutMs: 120000, spawn: nodeSpawn() }));
  setHttpGet(async (url: string) => { throw new Error(`network disabled in tests (${url})`); });
}

export async function shutdownNodeSim() {
  setSim(null); setPoolFactory(null);
  if (worker) { await worker.terminate(); worker = null; }
}

import { COL } from '../backend/store';
export async function resetDb() { for (const c of Object.values(COL)) await db.clear(c as string); }
