// Simple, result-first analysis pieces for the guided Coach flow:
//  - useAnalysis: start/cancel a job and follow it (same jobs as the classic AnalysisPanel)
//  - DoThisCard: the top play in plain words, the next two smaller, best/expected/worst + safest as one row
//  - AnalyzeBar: one big ANALYZE button with a time estimate and progress
import { useEffect, useRef, useState } from 'react';
import type { AnalysisResult, BattleState, Candidate, ActionSlot } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { useJob, settingsPayload } from './Analysis';
import { ErrorBox } from './ui';
import { pct, displayName } from '../lib/util';
import { estimateSeconds, fmtDuration, getThroughput, type Throughput } from '../backend/estimates';

export function useAnalysis(jobKey: string, start: (settings: any, useBeliefs: boolean) => Promise<{ jobId: string; warnings: string[] }>) {
  const { analysis, lastJob, rememberJob } = useCoach();
  const [jobId, setJobId] = useState<string | null>(lastJob[jobKey] ?? null);
  const [startErr, setStartErr] = useState<unknown>(null);
  const [preWarn, setPreWarn] = useState<string[]>([]);
  const [startedAt, setStartedAt] = useState<number>(0);
  useEffect(() => { setJobId(lastJob[jobKey] ?? null); setStartErr(null); }, [jobKey]); // eslint-disable-line
  const job = useJob(jobId);
  const go = async () => {
    setStartErr(null);
    try {
      const r = await start(settingsPayload(analysis), analysis.useBeliefs);
      setPreWarn(r.warnings || []); setStartedAt(Date.now()); setJobId(r.jobId); rememberJob(jobKey, r.jobId);
    } catch (e) { setStartErr(e); }
  };
  const cancel = async () => { if (jobId) await api.cancelJob(jobId); };
  return { ...job, jobId, go, cancel, startErr, preWarn, startedAt };
}
export type AnalysisHandle = ReturnType<typeof useAnalysis>;

/** "Garchomp: Dragon Claw on Gholdengo" style lines for a candidate. */
export function plainSlots(c: { slots: ActionSlot[]; label: string }, state: BattleState): { who: string; what: string }[] {
  const me = state.sides[0], foe = state.sides[1];
  const foeName = (t: 'A' | 'B') => { const i = foe.active[t === 'A' ? 0 : 1]; return i === null || i === undefined ? `foe ${t}` : foe.pokemon[i].set.species; };
  return c.slots.map((s, slot) => {
    const i = me.active[slot];
    const who = i === null || i === undefined ? `Slot ${slot + 1}` : displayName(me.pokemon[i]);
    if (s.kind === 'pass') return { who, what: 'nothing to do' };
    if (s.kind === 'switch') return { who, what: s.label.replace(/^Switch → /, 'switch to ') };
    let what = s.label.replace(/ \(Mega\)$/, '');
    what = what.replace(/ → foe ([AB])$/, (_m, t) => ` on their ${foeName(t)}`);
    what = what.replace(/ → ally$/, () => { const a = me.active[1 - slot]; return a === null || a === undefined ? ' on your partner' : ` on your ${me.pokemon[a].set.species}`; });
    what = what.replace(/ → self$/, ' on itself');
    return { who, what: (s.mega ? 'Mega Evolve, then ' : '') + what };
  });
}

function winText(r: AnalysisResult, c: Candidate) {
  if (r.kind === 'one-turn-heuristic') return c.oneTurnHeuristic !== null ? `score ${c.oneTurnHeuristic.toFixed(2)}` : '—';
  return pct(c.primary.winRate, 0);
}

export function DoThisCard({ result, state, onDid, onDetails, onCalc, onRetry }: { result: AnalysisResult; state: BattleState; onDid?: (c: Candidate) => void; onDetails?: () => void; onCalc?: (attackerSlot: number, move: string, target: number | undefined) => void; onRetry?: () => void }) {
  const heuristic = result.kind === 'one-turn-heuristic';
  // a cancelled/partial job can carry plays with no simulations yet; never headline one of those as "n/a"
  const scored = heuristic ? result.candidates : result.candidates.filter(c => c.primary?.winRate !== null && c.primary?.winRate !== undefined);
  if (!heuristic && result.candidates.length && !scored.length) return (
    <div className="panel space-y-2 text-sm text-slate-300" data-testid="do-this-pending">
      <div>Not enough battles finished for this position yet.</div>
      {onRetry ? <button className="btn btn-primary py-1 text-sm" onClick={onRetry} data-testid="do-this-retry">Try again</button> : <div className="text-xs text-slate-400">Updating…</div>}
    </div>
  );
  result = scored === result.candidates ? result : { ...result, candidates: scored };
  const top = result.candidates[0];
  if (!top) return <div className="panel text-sm text-slate-300">No legal plays were found for this position.</div>;
  const sc = result.scenarios;
  const card = sc?.cards.find(c => c.key === top.key) || top.scenario || null;
  const safest = sc && sc.safestPlayKey ? result.candidates.find(c => c.key === sc.safestPlayKey) : null;
  const safestCard = sc?.cards.find(c => c.key === sc.safestPlayKey);
  return (
    <section aria-label="Do this" data-testid="do-this" className="rounded-2xl border-2 border-neon-cyan/70 bg-gradient-to-br from-cyan-500/15 via-ink-900 to-fuchsia-600/15 p-3 shadow-glow">
      <div className="flex items-baseline gap-2">
        <span className="font-display text-xs font-bold uppercase tracking-[0.2em] text-neon-cyan">Do this · turn {state.turn}</span>
        <span className="ml-auto font-display text-3xl font-extrabold text-white" data-testid="do-this-win">{winText(result, top)}</span>
      </div>
      <ul className="mt-1 space-y-1">
        {plainSlots(top, state).map((l, i) => (
          <li key={i} className="text-lg leading-snug">
            <b className="text-white">{l.who}</b> <span className="text-slate-200">{l.what}</span>
            {onCalc && top.slots[i]?.kind === 'move' && top.slots[i].move && <> <button className="ml-1 align-middle text-[11px] font-semibold text-sky-300 underline" onClick={() => onCalc(i, top.slots[i].move!, top.slots[i].target)}>damage</button></>}
          </li>
        ))}
      </ul>
      <div className="mt-1 text-[11px] text-slate-400">{heuristic ? 'Quick score after one turn (not a win chance).' : `Chance to win if you play this, from ${result.totalSimulations.toLocaleString()} simulated battles.`}</div>
      {card && !heuristic && (
        <div className="mt-2 grid grid-cols-3 gap-1 text-center text-xs" data-testid="case-row">
          <div className="rounded-lg border border-emerald-600/40 p-1"><div className="text-[10px] uppercase text-slate-400">Good luck</div><b className="text-emerald-300">{pct(card.luck.best?.winRate ?? null, 0)}</b></div>
          <div className="rounded-lg border border-cyan-600/40 p-1"><div className="text-[10px] uppercase text-slate-400">Expected</div><b>{pct(card.expected?.winRate ?? top.primary.winRate, 0)}</b></div>
          <div className="rounded-lg border border-rose-600/40 p-1"><div className="text-[10px] uppercase text-slate-400">Bad luck</div><b className="text-rose-300">{pct(card.luck.worst?.winRate ?? null, 0)}</b></div>
        </div>
      )}
      {safest && !heuristic && (
        <div className="mt-1 text-xs text-slate-300" data-testid="safest">
          {safest.key === top.key ? <span className="text-emerald-300">This is also the safest play.</span>
            : <>Safest play: <b className="text-emerald-300">{plainSlots(safest, state).map(l => `${l.who} ${l.what}`).join(' + ')}</b> (worst case {pct(safestCard?.worstFound ?? null, 0)})</>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {onDid && <button className="btn btn-primary" onClick={() => onDid(top)}>I did this → what happened?</button>}
        {onDetails && <button className="btn" onClick={onDetails}>All options</button>}
      </div>
      {result.candidates.length > 1 && (
        <div className="mt-2 space-y-1" aria-label="Other options">
          {result.candidates.slice(1, 3).map((c, k) => (
            <button key={c.key} className="flex w-full items-center gap-2 rounded-lg border border-ink-600 bg-ink-900/70 px-2 py-1.5 text-left text-sm" onClick={() => onDid?.(c)}>
              <span className="font-display text-xs text-slate-400">#{k + 2}</span>
              <span className="min-w-0 flex-1 truncate text-slate-200">{plainSlots(c, state).map(l => `${l.who}: ${l.what}`).join(' · ')}</span>
              <b className="text-slate-100">{winText(result, c)}</b>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** Progress with a plain time estimate, for the result area while a job runs. */
export function RunningCard({ a, onCancel }: { a: AnalysisHandle; onCancel: () => void }) {
  const p = a.progress;
  const done = p?.completed ?? 0, planned = Math.max(p?.planned ?? 0, done, 1);
  const el = (p?.elapsedMs ?? (a.startedAt ? Date.now() - a.startedAt : 0)) / 1000;
  const left = done > 20 && el > 0.5 ? Math.max(0, (el * (planned - done)) / done) : null;
  return (
    <section aria-label="Thinking" data-testid="running" className="rounded-2xl border-2 border-neon-cyan/40 bg-ink-900 p-3">
      <div className="flex items-center gap-2">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-neon-cyan border-t-transparent" />
        <b className="font-display tracking-wide">Simulating battles…</b>
        <button className="btn btn-danger ml-auto py-0.5 text-xs" onClick={onCancel}>Stop</button>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-ink-950 ring-1 ring-ink-600"><div className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all" style={{ width: `${(100 * done) / planned}%` }} /></div>
      <div className="mt-1 flex justify-between text-xs text-slate-400">
        <span>{done.toLocaleString()} of ~{planned.toLocaleString()} battles</span>
        <span>{left !== null ? `about ${fmtDuration(left)} left` : `${el.toFixed(0)} s`}</span>
      </div>
    </section>
  );
}

/** Big ANALYZE button + time estimate. Sticks to the bottom of the screen on phones so it is always visible. */
export function AnalyzeBar({ a, label = 'ANALYZE', hint }: { a: AnalysisHandle; label?: string; hint?: string }) {
  const { analysis } = useCoach();
  const [tp, setTp] = useState<Throughput | null>(null);
  useEffect(() => { getThroughput().then(setTp); }, [a.result]);
  const est = estimateSeconds(settingsPayload(analysis), tp);
  return (
    <div className="sticky bottom-0 z-20 -mx-3 border-t border-ink-700 bg-ink-950/95 px-3 py-2 backdrop-blur" data-testid="analyze-bar">
      <button className="btn btn-primary w-full py-3 font-display text-lg tracking-[0.25em]" onClick={a.running ? a.cancel : a.go} aria-keyshortcuts="Alt+A">
        {a.running ? 'STOP' : label}
      </button>
      <div className="mt-1 text-center text-[11px] text-slate-400">
        {a.running ? 'Working… the answer appears at the top.' : hint || (est !== null && tp ? `Takes about ${fmtDuration(est)} on this device` : 'First run measures this device (usually under a minute)')}
      </div>
    </div>
  );
}

/** Scroll an element into view when `key` changes to a truthy value. */
export function useScrollTo(ref: React.RefObject<HTMLElement>, key: unknown) {
  const last = useRef<unknown>(null);
  useEffect(() => {
    if (key && key !== last.current) {
      last.current = key;
      const el = ref.current;
      if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    }
  }, [key]); // eslint-disable-line
}

export function StartErrors({ a }: { a: AnalysisHandle }) {
  return <><ErrorBox error={a.startErr} />{a.error && <ErrorBox error={a.error} />}</>;
}
