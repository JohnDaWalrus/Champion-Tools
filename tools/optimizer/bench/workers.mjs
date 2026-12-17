// Runner factory for BattlePool backed by N worker_threads (Node benchmark only).
import { Worker } from 'node:worker_threads';
export function workerRunner(n = 2) {
  const ws = []; const free = []; const waiting = []; let seq = 0; const pending = new Map();
  for (let i = 0; i < n; i++) {
    const w = new Worker(new URL('./worker.mjs', import.meta.url));
    const ready = new Promise((res) => w.once('message', res));
    w.on('message', (m) => { if (m.id === undefined) return; const p = pending.get(m.id); pending.delete(m.id); free.push(w); if (waiting.length) waiting.shift()(); m.error ? p.rej(new Error(m.error)) : p.res(m.results); });
    ws.push(w); ready.then(() => { free.push(w); if (waiting.length) waiting.shift()(); });
  }
  const acquire = async () => { while (!free.length) await new Promise((r) => waiting.push(r)); return free.shift(); };
  return () => ({
    size: n, version: 'bench',
    runChunk: async (specs) => { const w = await acquire(); const id = seq++; return new Promise((res, rej) => { pending.set(id, { res, rej }); w.postMessage({ id, specs }); }); },
    close: () => ws.forEach((w) => w.terminate()),
  });
}
