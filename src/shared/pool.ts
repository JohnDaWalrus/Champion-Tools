// Generic Web Worker pool. Each app writes its own worker script and uses serveWorker() inside it.
//   const pool = new WorkerPool(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
//   const result = await pool.run({ op: 'battles', battles }, (p) => onProgress(p));
import { appBase } from './data';

type Pending = { resolve: (v: any) => void; reject: (e: any) => void; onProgress?: (p: any) => void; worker: Worker };

export function defaultPoolSize(): number {
  const hc = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
  const mobile = isMobile();
  // leave one core for the page; phones get at most 4 workers (heat / battery)
  return Math.max(1, Math.min(hc - 1, mobile ? 4 : 12));
}

export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || ((navigator as any).maxTouchPoints > 1 && /Macintosh/.test(ua));
}

export class WorkerPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: { msg: any; transfer?: Transferable[]; p: Omit<Pending, 'worker'> }[] = [];
  private pending = new Map<number, Pending>();
  private nextId = 1;
  readonly size: number;
  private factory: () => Worker;
  private dead = false;

  constructor(factory: () => Worker, size = defaultPoolSize()) {
    this.factory = factory;
    this.size = Math.max(1, size);
    for (let i = 0; i < this.size; i++) this.spawn();
  }

  private spawn() {
    const w = this.factory();
    w.onmessage = (ev) => this.onMessage(w, ev.data);
    w.onerror = (ev) => this.onCrash(w, ev.message || 'worker crashed');
    (w as any).onmessageerror = () => this.onCrash(w, 'worker message error');
    w.postMessage({ __init: true, base: appBase() });
    this.workers.push(w);
    this.idle.push(w);
  }

  private onMessage(w: Worker, data: any) {
    if (!data || typeof data.id !== 'number') return;
    const p = this.pending.get(data.id);
    if (!p) return;
    if ('progress' in data) { p.onProgress?.(data.progress); return; }
    this.pending.delete(data.id);
    if (data.error) p.reject(new Error(data.error)); else p.resolve(data.result);
    this.idle.push(w);
    this.pump();
  }

  private onCrash(w: Worker, msg: string) {
    for (const [id, p] of this.pending) if (p.worker === w) { this.pending.delete(id); p.reject(new Error(msg)); }
    this.workers = this.workers.filter((x) => x !== w);
    this.idle = this.idle.filter((x) => x !== w);
    try { w.terminate(); } catch { /* */ }
    if (!this.dead) { this.spawn(); this.pump(); }
  }

  private pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.shift()!;
      const job = this.queue.shift()!;
      const id = this.nextId++;
      this.pending.set(id, { ...job.p, worker: w });
      w.postMessage({ ...job.msg, id }, job.transfer || []);
    }
  }

  run<T = any>(msg: any, onProgress?: (p: any) => void, transfer?: Transferable[]): Promise<T> {
    if (this.dead) return Promise.reject(new Error('pool terminated'));
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ msg, transfer, p: { resolve, reject, onProgress } });
      this.pump();
    });
  }

  /** Send the same message to every worker (e.g. to warm them up / load data). */
  broadcast<T = any>(msg: any): Promise<T[]> {
    return Promise.all(this.workers.map((w) => new Promise<T>((resolve, reject) => {
      const id = this.nextId++;
      // bypass the queue: broadcast goes straight to each worker
      this.pending.set(id, { resolve, reject, worker: w });
      this.idle = this.idle.filter((x) => x !== w);
      w.postMessage({ ...msg, id });
    })));
  }

  get busy(): number { return this.pending.size; }
  get queued(): number { return this.queue.length; }

  /** Drop queued (not yet started) jobs, rejecting them. */
  cancelQueued(reason = 'cancelled') {
    const q = this.queue; this.queue = [];
    for (const j of q) j.p.reject(new Error(reason));
  }

  terminate() {
    this.dead = true;
    this.cancelQueued('pool terminated');
    for (const [, p] of this.pending) p.reject(new Error('pool terminated'));
    this.pending.clear();
    for (const w of this.workers) w.terminate();
    this.workers = []; this.idle = [];
  }
}

/** Inside a worker: answer {id, ...msg} with {id, result} / {id, error}; `progress(p)` streams updates. */
export function serveWorker(handler: (msg: any, progress: (p: any) => void) => any | Promise<any>) {
  const ctx: any = globalThis;
  ctx.onmessage = async (ev: MessageEvent) => {
    const msg = ev.data;
    if (msg && msg.__init) { ctx.__APP_BASE = msg.base; return; }
    const id = msg?.id;
    try {
      const result = await handler(msg, (p) => ctx.postMessage({ id, progress: p }));
      ctx.postMessage({ id, result });
    } catch (e: any) {
      ctx.postMessage({ id, error: String((e && (e.stack || e.message)) || e).slice(0, 2000) });
    }
  };
}
