// Team preview advice: which Pokémon to bring and who to lead with, from real simulated battles.
import { useEffect, useRef, useState } from 'react';
import type { PokemonSet, Regulation } from '../types';
import { api } from '../api';
import { ErrorBox, Sprite } from './ui';
import { pct } from '../lib/util';
import { fmtDuration } from '../backend/estimates';

export interface PreviewPick { bring: number[]; lead: number[]; back: number[]; winRate: number | null; ci95?: { low: number; high: number } | null; completed: number; simulations: number; reason?: string; vsOpp?: { oppLead: number[]; oppBring: number[]; weight: number; winRate: number | null; completed: number }[] }
export interface PreviewResult { top: PreviewPick | null; alternatives: PreviewPick[]; ranked: PreviewPick[]; feared: { oppLead: number[]; winRate: number | null }[]; planned?: (PreviewPick & { rank: number | null }) | null; plannedError?: string | null; mode?: string; totalSimulations: number; elapsedMs: number; partial?: boolean; opponentNote?: string }

const names = (sets: PokemonSet[], idx: number[]) => idx.map(i => sets[i]?.species).filter(Boolean);

function Pick({ sets, p, big, onUse, label }: { sets: PokemonSet[]; p: PreviewPick; big?: boolean; onUse: () => void; label?: string }) {
  return (
    <div className={`rounded-xl border p-2 ${big ? 'border-2 border-neon-cyan/70 bg-gradient-to-br from-cyan-500/10 to-fuchsia-600/10' : 'border-ink-600 bg-ink-900'}`} data-testid={big ? 'lead-top' : 'lead-alt'}>
      <div className="flex items-baseline gap-2">
        {label && <span className="font-display text-[11px] font-bold uppercase tracking-widest text-neon-cyan">{label}</span>}
        <span className={`ml-auto font-display font-extrabold ${big ? 'text-2xl' : 'text-base'}`}>{pct(p.winRate, 0)}</span>
        {big && p.ci95 && <span className="text-[10px] text-slate-400">({pct(p.ci95.low, 0)}–{pct(p.ci95.high, 0)})</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-sm">
        <span className="text-[11px] text-slate-400">Lead</span>
        {p.lead.map(i => <span key={i} className="flex items-center"><Sprite species={sets[i].species} size={big ? 48 : 36} /><b>{sets[i].species}</b></span>)}
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs text-slate-300">
        <span className="text-[11px] text-slate-400">Back</span>
        {p.back.map(i => <span key={i} className="flex items-center"><Sprite species={sets[i].species} size={28} />{sets[i].species}</span>)}
      </div>
      {p.reason && <div className="mt-1 text-xs text-slate-200">{p.reason}</div>}
      <button className={`btn mt-2 w-full ${big ? 'btn-primary' : ''}`} onClick={onUse}>Use this</button>
    </div>
  );
}

export function LeadAdvisor({ reg, mine, opp, plan, onUse }: { reg: Regulation; mine: PokemonSet[]; opp: PokemonSet[]; plan?: { lead?: string[] }; onUse: (bring: number[]) => void }) {
  const [mode, setMode] = useState<'quick' | 'thorough'>('quick');
  const [res, setRes] = useState<PreviewResult | null>(null);
  const [prog, setProg] = useState<{ done: number; planned: number; t0: number } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { setRes(null); }, [mine, opp]);

  const go = async () => {
    abort.current?.abort();
    const ac = new AbortController(); abort.current = ac;
    setErr(null); setRes(null); const t0 = Date.now(); setProg({ done: 0, planned: 1, t0 });
    try {
      const r = await api.teamPreview({ mySets: mine, oppSets: opp, regulationId: reg.id, mode, plan: plan?.lead?.length ? { lead: plan.lead } : undefined, signal: ac.signal, onProgress: (done: number, planned: number) => setProg({ done, planned, t0 }) });
      if (!ac.signal.aborted || r.partial) setRes(r as unknown as PreviewResult);
    } catch (e) { if (!ac.signal.aborted) setErr(e); } finally { setProg(null); }
  };
  const use = (p: PreviewPick) => onUse([...p.lead, ...p.back]);
  const el = prog ? (Date.now() - prog.t0) / 1000 : 0;
  const left = prog && prog.done > 8 ? (el * (prog.planned - prog.done)) / prog.done : null;

  return (
    <section className="panel space-y-2" aria-label="Lead advice">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl font-bold">Best lead vs their team</h2>
        <div className="ml-auto flex overflow-hidden rounded-full border border-ink-600 text-xs" role="radiogroup" aria-label="How long to think">
          {(['quick', 'thorough'] as const).map(m => <button key={m} role="radio" aria-checked={mode === m} className={`px-3 py-1 ${mode === m ? 'bg-cyan-500/20 text-white' : 'text-slate-400'}`} onClick={() => setMode(m)}>{m === 'quick' ? 'Quick' : 'Thorough'}</button>)}
        </div>
      </div>
      {!res && !prog && <button className="btn btn-primary w-full py-3" onClick={go}>Find my best lead</button>}
      {prog && (
        <div data-testid="lead-running">
          <div className="flex items-center gap-2 text-sm"><span className="h-4 w-4 animate-spin rounded-full border-2 border-neon-cyan border-t-transparent" />Simulating battles…
            <button className="btn btn-danger ml-auto py-0.5 text-xs" onClick={() => abort.current?.abort()}>Stop</button></div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-ink-950 ring-1 ring-ink-600"><div className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-500" style={{ width: `${(100 * prog.done) / Math.max(1, prog.planned)}%` }} /></div>
          <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>{prog.done.toLocaleString()} of ~{prog.planned.toLocaleString()} battles</span><span>{left !== null ? `about ${fmtDuration(left)} left` : `${el.toFixed(0)} s`}</span></div>
        </div>
      )}
      <ErrorBox error={err} />
      {res && res.top && (
        <div className="space-y-2" data-testid="lead-result">
          <Pick sets={mine} p={res.top} big label="Bring these" onUse={() => use(res.top!)} />
          {res.alternatives.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{res.alternatives.slice(0, 2).map((p, k) => <Pick key={k} sets={mine} p={p} label={`Option ${k + 2}`} onUse={() => use(p)} />)}</div>}
          {(() => {
            // only leads that actually hurt this pick (you win under 55%, or 10+ points below its average)
            const bad = res.feared.filter((f): f is { oppLead: number[]; winRate: number } => f.winRate !== null && (f.winRate < 0.55 || f.winRate <= (res.top?.winRate ?? 1) - 0.1)).slice(0, 2);
            return bad.length > 0
              ? <div className="text-xs text-slate-300" data-testid="lead-feared">Watch out for their <b>{bad.map(f => `${names(opp, f.oppLead).join(' + ')} (you win ${pct(f.winRate, 0)})`).join(', or ')}</b> lead.</div>
              : <div className="text-xs text-slate-300" data-testid="lead-feared">No lead of theirs beats this pick in the sims.</div>;
          })()}
          {res.planned && (
            <div className="text-xs text-slate-300" data-testid="lead-planned">Your game plan lead <b>{names(mine, res.planned.lead).join(' + ')}</b>: {pct(res.planned.winRate, 0)}{res.planned.rank === 1 ? ' — the best option here.' : res.planned.rank ? ` (#${res.planned.rank} of ${res.ranked.length} checked).` : ' (dropped early by the simulations).'}
              <button className="ml-1 text-sky-300 underline" onClick={() => use(res.planned!)}>use it</button></div>
          )}
          <div className="text-[11px] text-slate-500">From {res.totalSimulations.toLocaleString()} simulated battles in {fmtDuration(res.elapsedMs / 1000)}{res.partial ? ' (stopped early)' : ''}. Their sets are the most-used ones{res.opponentNote ? ` · ${res.opponentNote}` : ''}.</div>
          {res.mode === 'quick' && <div className="text-[11px] text-amber-200">Quick is a rough read (±10 points). For a close call, switch to Thorough and run again.</div>}
          {res.plannedError && <div className="text-[11px] text-amber-300">{res.plannedError}</div>}
          <button className="text-xs text-sky-300 underline" onClick={go}>Run again</button>
        </div>
      )}
    </section>
  );
}
