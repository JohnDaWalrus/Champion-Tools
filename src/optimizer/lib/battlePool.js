// Port of backend/battle/engine.py BattlePool: runs battle specs in chunks on a pool of workers, with the matchup cache.
// runChunk(specs) -> Promise<results[]> is supplied by the caller (WorkerPool in the browser, in-process runner in tests).
import { BATTLE_CHUNK, stableStringify } from './util.js';

export class Aborted extends Error { constructor() { super('aborted'); this.aborted = true; } }

export class BattlePool {
  constructor(runChunk, size = 2, { version = null, cacheLimit = 200000 } = {}) {
    this.runChunk = runChunk;
    this.size = Math.max(1, size);
    this.version = version;
    this.cache = new Map();
    this.cacheLimit = cacheLimit;
    this.stats = { battles: 0, cached: 0, errors: 0, seconds: 0 };
  }

  static key(spec) {
    return stableStringify([spec.a, spec.b, spec.format, spec.seed, spec.orderA ?? null, spec.orderB ?? null,
      spec.styleA ?? null, spec.styleB ?? null, spec.planA ?? null, spec.planB ?? null]);
  }

  status() {
    return { available: true, problem: null, workers: this.size, showdown_version: this.version, battles_run: this.stats.battles, cache_hits: this.stats.cached };
  }

  /** gate(): async; may wait (pause); returns false to stop -> throws Aborted. */
  async run(specs, gate = null, onProgress = null) {
    const out = new Array(specs.length).fill(null);
    const todo = [];
    const keys = specs.map((s) => (s.log ? null : BattlePool.key(s)));
    keys.forEach((k, i) => {
      if (k !== null && this.cache.has(k)) {
        const v = this.cache.get(k);
        this.cache.delete(k); this.cache.set(k, v);
        out[i] = v; this.stats.cached++;
      } else todo.push(i);
    });
    if (!todo.length) return out;
    const chunks = [];
    for (let i = 0; i < todo.length; i += BATTLE_CHUNK) chunks.push(todo.slice(i, i + BATTLE_CHUNK));
    let next = 0; let stop = false; let firstErr = null; let done = 0;
    const t0 = performance.now();
    const lane = async () => {
      while (!stop && next < chunks.length) {
        const chunk = chunks[next++];
        if (gate && !(await gate())) { stop = true; return; }
        let results;
        try {
          results = await this.runChunk(chunk.map((i) => specs[i]));
          if (!results || results.length !== chunk.length) throw new Error('battle worker returned the wrong number of results');
        } catch (e) {
          try { results = await this.runChunk(chunk.map((i) => specs[i])); } // retry once (fresh worker)
          catch (e2) { firstErr = firstErr || e2; stop = true; return; }
        }
        chunk.forEach((i, j) => {
          const r = results[j];
          out[i] = r;
          if (r && r.error) this.stats.errors++;
          else if (keys[i] !== null) this.cache.set(keys[i], r);
        });
        while (this.cache.size > this.cacheLimit) this.cache.delete(this.cache.keys().next().value);
        done += chunk.length;
        if (onProgress) onProgress(chunk.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(chunks.length, this.size * 2) }, lane));
    this.stats.battles += done;
    this.stats.seconds += (performance.now() - t0) / 1000;
    if (firstErr) throw firstErr;
    if (stop) throw new Aborted();
    return out;
  }
}
