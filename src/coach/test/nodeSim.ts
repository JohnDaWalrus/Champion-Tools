// Test helper: runs the coach worker code in real Node worker_threads (so pool timeouts/parallelism are real).
// The worker entry is bundled once with esbuild (JSON + CommonJS @smogon/calc handled like Vite does).
import { Worker } from 'node:worker_threads';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { WorkerPool } from '../sim/pool.js';

let bundle: string | null = null;
export async function ensureWorkerBundle(): Promise<string> {
  if (bundle && fs.existsSync(bundle)) return bundle;
  const { build } = await import('esbuild');
  const out = path.join(os.tmpdir(), `coach-node-worker-${process.pid}.mjs`);
  await build({
    entryPoints: [path.resolve(__dirname, 'nodeWorkerEntry.js')], bundle: true, format: 'esm', platform: 'node',
    outfile: out, logLevel: 'error', banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  });
  bundle = out;
  return out;
}

export function nodeSpawn(opts: { noFastpath?: boolean } = {}) {
  if (!bundle) throw new Error('call ensureWorkerBundle() first');
  return () => {
    const w = new Worker(bundle!, { workerData: { noFastpath: !!opts.noFastpath } });
    const obj: any = {
      postMessage: (m: any) => w.postMessage(m),
      terminate: () => w.terminate(),
      onmessage: null, onerror: null,
    };
    w.on('message', (d) => obj.onmessage && obj.onmessage({ data: d }));
    w.on('error', (e) => obj.onerror && obj.onerror({ message: e.message }));
    return obj;
  };
}

export async function nodePool(opts: { size?: number; taskTimeoutMs?: number; noFastpath?: boolean } = {}) {
  await ensureWorkerBundle();
  return new WorkerPool({ size: opts.size, taskTimeoutMs: opts.taskTimeoutMs, spawn: nodeSpawn(opts) });
}

/** One-off request to a fresh worker (e.g. fast-path on/off comparisons). */
export async function workerCall(msg: any, opts: { noFastpath?: boolean } = {}): Promise<any> {
  await ensureWorkerBundle();
  const w = nodeSpawn(opts)();
  try {
    return await new Promise((resolve, reject) => {
      w.onmessage = (ev: any) => (ev.data.ok ? resolve(ev.data.result) : reject(new Error(ev.data.error)));
      w.onerror = (e: any) => reject(new Error(e.message));
      w.postMessage({ id: 1, ...msg });
    });
  } finally { await w.terminate(); }
}
