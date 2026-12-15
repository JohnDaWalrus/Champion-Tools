// Browser port of battle-coach/sim-service/src/pool.js (hand-written).
// Bounded worker pool for rollouts with the same interface as the desktop one:
//  - fixed number of workers, each with its own Showdown instance
//  - bounded pending queue (submit() rejects when full)
//  - per-task timeout: a stuck worker is terminated and replaced, the task fails with a timeout error
//  - cancel(jobId): drops queued tasks of that job; running ones finish but results are ignored
//  - per-job context is shipped once per worker and cached there
// The worker transport is injected (`spawn()` returns a Web-Worker-like object: postMessage, onmessage,
// onerror, terminate), so the browser uses real Web Workers and the unit tests use Node worker_threads.
// (The shared src/shared/pool.ts has no per-worker context, per-task timeout or worker replacement, which
// the desktop search relies on, so the coach keeps its own pool.)

export class WorkerPool {
  /** @param {{ size?: number, maxQueue?: number, taskTimeoutMs?: number, spawn?: () => any }} [opts] */
  constructor({ size, maxQueue = 256, taskTimeoutMs = 60000, spawn } = {}) {
    if (!spawn) throw new Error('WorkerPool needs a spawn() function');
    this.spawnWorker = spawn;
    const hc = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
    this.size = Math.max(1, Math.min(size || Math.max(1, hc - 1), 16));
    this.maxQueue = maxQueue;
    this.taskTimeoutMs = taskTimeoutMs;
    this.queue = [];
    this.workers = [];
    this.nextId = 1;
    this.closed = false;
    this.stats = { completed: 0, failed: 0, timeouts: 0, respawns: 0 };
    for (let i = 0; i < this.size; i++) this._spawn();
  }

  _spawn() {
    const w = this.spawnWorker();
    const slot = { worker: w, busy: null, ctxJobs: new Set(), timer: null, dead: false };
    w.onmessage = (ev) => this._onMessage(slot, ev && ev.data !== undefined ? ev.data : ev);
    w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); this._onDeath(slot, new Error((e && e.message) || 'worker crashed')); };
    this.workers.push(slot);
    this._pump();
    return slot;
  }

  _onDeath(slot, e) {
    if (slot.dead) return;
    slot.dead = true;
    clearTimeout(slot.timer);
    this.workers = this.workers.filter(s => s !== slot);
    try { slot.worker.terminate(); } catch (_) { /* already gone */ }
    if (slot.busy) { this.stats.failed++; slot.busy.reject(Object.assign(new Error(`Worker failed: ${e.message}`), { code: 'WORKER_FAILED' })); }
    if (!this.closed) { this.stats.respawns++; this._spawn(); }
  }

  _onMessage(slot, msg) {
    const task = slot.busy;
    if (!msg || !task || msg.id !== task.id) return;
    clearTimeout(slot.timer);
    slot.busy = null;
    if (msg.ok) { this.stats.completed++; task.resolve(msg.result); } else { this.stats.failed++; task.reject(Object.assign(new Error(msg.error), { status: msg.status, code: 'TASK_FAILED' })); }
    this._pump();
  }

  get pending() { return this.queue.length; }
  get busyCount() { return this.workers.filter(w => w.busy).length; }

  submit(jobId, ctx, payload) {
    if (this.closed) return Promise.reject(new Error('pool closed'));
    if (this.queue.length >= this.maxQueue) return Promise.reject(Object.assign(new Error('Worker queue is full'), { code: 'QUEUE_FULL' }));
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, jobId, ctx, payload, resolve, reject });
      this._pump();
    });
  }

  cancel(jobId) {
    const keep = [];
    for (const t of this.queue) {
      if (t.jobId === jobId) t.reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' }));
      else keep.push(t);
    }
    this.queue = keep;
    for (const s of this.workers) if (s.ctxJobs.has(jobId)) { s.worker.postMessage({ type: 'dropctx', jobId }); s.ctxJobs.delete(jobId); }
  }

  _pump() {
    for (const slot of this.workers) {
      if (!this.queue.length) return;
      if (slot.busy || slot.dead) continue;
      const task = this.queue.shift();
      slot.busy = task;
      if (!slot.ctxJobs.has(task.jobId)) { slot.worker.postMessage({ type: 'ctx', jobId: task.jobId, ctx: task.ctx }); slot.ctxJobs.add(task.jobId); }
      slot.timer = setTimeout(() => {
        this.stats.timeouts++;
        const t = slot.busy;
        slot.busy = null;
        if (t) t.reject(Object.assign(new Error(`Task timed out after ${this.taskTimeoutMs} ms`), { code: 'TIMEOUT' }));
        slot.dead = true;
        this.workers = this.workers.filter(s => s !== slot);
        try { const r = slot.worker.terminate(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* ignore */ }
        if (!this.closed) { this.stats.respawns++; this._spawn(); }
      }, this.taskTimeoutMs);
      slot.worker.postMessage({ type: 'task', id: task.id, jobId: task.jobId, payload: task.payload });
    }
  }

  async resize(size) {
    size = Math.max(1, Math.min(16, size | 0));
    while (this.workers.length < size) this._spawn();
    while (this.workers.length > size) {
      const idle = this.workers.find(s => !s.busy);
      if (!idle) break;
      idle.dead = true;
      this.workers = this.workers.filter(s => s !== idle);
      await idle.worker.terminate();
    }
    this.size = size;
  }

  async close() {
    this.closed = true;
    for (const t of this.queue) t.reject(new Error('pool closed'));
    this.queue = [];
    await Promise.all(this.workers.map(s => { s.dead = true; clearTimeout(s.timer); return s.worker.terminate(); }));
    this.workers = [];
  }
}
