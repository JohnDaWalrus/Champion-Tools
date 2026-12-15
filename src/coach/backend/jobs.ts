// Module-level analysis job store (port of backend/app/jobs.py). Jobs live outside React so an analysis keeps
// running while you navigate between coach pages or switch to the Optimizer tab. Each job runs the ported
// search (sim/search.js `analyze`) in the page, which farms rollout batches out to the coach worker pool.
// Results are persisted to IndexedDB (coach_jobs) so History can show them after a reload.
import { analysisPool, poolInfo } from './simClient';
import { COL, db, nowIso } from './store';
import { recordRun } from './estimates';

export interface LiveJob {
  id: string; status: string; events: any[]; subscribers: Set<(ev: any) => void>; done: boolean;
  result: any | null; error: string | null; cancelled: boolean; sessionId: number | null; turnIndex: number | null; kind: string; startedAt: number;
}

const jobs = new Map<string, LiveJob>();
const listeners = new Set<() => void>();
const notify = () => { for (const f of listeners) { try { f(); } catch { /* */ } } };
/** Subscribe to "some job started/finished" (for wake lock / running badges). */
export function onJobsChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export function runningJobs(): LiveJob[] { return [...jobs.values()].filter((j) => !j.done); }
export function liveJob(id: string) { return jobs.get(id); }

let analyzeImpl: ((job: any, pool: any, emit: (ev: any) => void, cancelled: () => boolean) => Promise<any>) | null = null;
async function getAnalyze() {
  if (!analyzeImpl) analyzeImpl = (await import('../sim/search.js')).analyze as any;
  return analyzeImpl!;
}

function publish(job: LiveJob, ev: any) {
  job.events.push(ev);
  if (job.events.length > 500) job.events = [job.events[0], ...job.events.slice(-400)];
  for (const f of [...job.subscribers]) { try { f(ev); } catch { /* subscriber errors never break the job */ } }
}

const newJobId = () => {
  const r = (globalThis.crypto && 'randomUUID' in crypto) ? crypto.randomUUID().replace(/-/g, '') : (Math.random().toString(16).slice(2) + Date.now().toString(16));
  return r.slice(0, 16);
};

export async function startJob(request: any, settings: any, sessionId: number | null, turnIndex: number | null, kind: string, regulation: any, workers?: number | null): Promise<string> {
  const id = newJobId();
  const row = { id, sessionId, turnIndex, kind, status: 'queued', regulation, settings, state: request.state,
    hypotheses: request.hypotheses.map((h: any) => ({ label: h.label ?? null, weight: h.weight ?? null })), error: null, completedSims: 0, elapsedMs: null,
    createdAt: nowIso(), finishedAt: null, engine: {}, result: null };
  await db.put(COL.jobs, id, row);
  const job: LiveJob = { id, status: 'queued', events: [], subscribers: new Set(), done: false, result: null, error: null, cancelled: false, sessionId, turnIndex, kind, startedAt: Date.now() };
  jobs.set(id, job);
  notify();
  run(job, { jobId: id, ...request, settings }, row, workers ?? null);
  return id;
}

async function run(job: LiveJob, body: any, row: any, workers: number | null) {
  const t0 = Date.now();
  job.status = 'running';
  let result: any = null; let error: string | null = null;
  try {
    const analyze = await getAnalyze();
    const pool = analysisPool(workers || undefined);
    publish(job, { type: 'started', jobId: job.id, workers: pool.size, engine: null });
    const emit = (ev: any) => publish(job, ev);
    result = await analyze({ ...body }, pool, emit, () => job.cancelled);
    result.beliefModel = body.beliefModel;
    if (result.status === 'completed' || job.kind === 'benchmark') recordRun(result, pool.size, job.kind === 'benchmark' ? 'benchmark' : 'analysis').catch(() => undefined);
    publish(job, { type: 'result', result });
  } catch (e: any) {
    error = e?.message || String(e);
    publish(job, { type: 'error', error, status: e?.status || 500 });
  } finally {
    try { analysisPool(workers || undefined).cancel(job.id); } catch { /* */ }
  }
  if (result === null && error === null) { error = 'The analysis ended without a result.'; publish(job, { type: 'error', error }); }
  job.status = result ? result.status : (job.cancelled ? 'cancelled' : 'failed');
  job.result = result; job.error = result ? null : error;
  try {
    await db.put(COL.jobs, job.id, { ...row, status: job.status, error: job.error, elapsedMs: Date.now() - t0, finishedAt: nowIso(),
      completedSims: result ? Math.trunc(result.totalSimulations || 0) : 0, engine: result?.engine || {}, result });
  } catch (e: any) {
    publish(job, { type: 'message', message: `The result could not be saved in this browser (${e?.message || e}); it is shown but will not be in History after a reload.` });
  }
  publish(job, { type: 'done', status: job.status });
  job.done = true;
  notify();
}

export function cancelJob(id: string): boolean {
  const job = jobs.get(id);
  if (!job || job.done) return false;
  job.cancelled = true;
  try { analysisPool().cancel(id); } catch { /* */ }
  return true;
}

/** Replays past events, then streams new ones. Returns an unsubscribe function. */
export function subscribe(id: string, onEvent: (ev: any) => void): () => void {
  const job = jobs.get(id);
  if (!job) {
    // finished in an earlier page load: synthesize from the stored row
    let stop = false;
    db.get<any>(COL.jobs, id).then((row) => {
      if (stop) return;
      if (!row) { onEvent({ type: 'stream-error', error: 'Job not found' }); return; }
      if (row.result) onEvent({ type: 'result', result: row.result });
      else if (row.error) onEvent({ type: 'error', error: row.error });
      else if (row.status === 'running' || row.status === 'queued') onEvent({ type: 'error', error: 'This analysis was interrupted (the page was closed or reloaded while it ran). Run it again.' });
      onEvent({ type: 'done', status: row.status === 'running' || row.status === 'queued' ? 'interrupted' : row.status });
    });
    return () => { stop = true; };
  }
  for (const ev of [...job.events]) onEvent(ev);
  if (job.done) return () => undefined;
  job.subscribers.add(onEvent);
  return () => { job.subscribers.delete(onEvent); };
}

export function jobRowToDict(row: any, result: any) {
  return { id: row.id, sessionId: row.sessionId, turnIndex: row.turnIndex, kind: row.kind, status: row.status, settings: row.settings, error: row.error,
    completedSims: row.completedSims, elapsedMs: row.elapsedMs, createdAt: row.createdAt, result };
}

export async function getJob(id: string) {
  const row = await db.get<any>(COL.jobs, id);
  if (!row) throw Object.assign(new Error('Job not found'), { status: 404 });
  const d: any = jobRowToDict(row, row.result || null);
  const live = jobs.get(id);
  if (live && !live.done) {
    d.status = live.status;
    const prog = live.events.filter((e) => e.type === 'progress');
    d.progress = prog.length ? prog[prog.length - 1] : null;
  } else if (!live && (row.status === 'running' || row.status === 'queued')) {
    d.status = 'interrupted';
    d.error = d.error || 'This analysis was interrupted (the page was closed or reloaded while it ran).';
  }
  return d;
}

export async function jobsForSession(sessionId: number) {
  const rows = (await db.values<any>(COL.jobs)).filter((r) => r.sessionId === sessionId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return rows.map((r) => {
    const d: any = jobRowToDict(r, null);
    if (!jobs.has(r.id) && (r.status === 'running' || r.status === 'queued')) d.status = 'interrupted';
    return d;
  });
}

export { poolInfo };
