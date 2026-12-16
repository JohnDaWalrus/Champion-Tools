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

export interface LeadAdvice {
  res: PreviewResult | null; mode: 'quick' | 'thorough' | null; prog: { done: number; planned: number; t0: number } | null;
  err: unknown; refining: boolean; rerun: () => void; stop: () => void;
}

/** Team-preview advice that runs by itself as soon as both teams are known: Quick first (shown as soon as it is done),
 *  then Thorough in the background, which replaces the Quick answer when it finishes. */
export function useLeadAdvice(reg: Regulation | undefined, mine: PokemonSet[] | null | undefined, opp: PokemonSet[] | null | undefined, plan?: { lead?: string[] }, enabled = true): LeadAdvice {
  const [res, setRes] = useState<PreviewResult | null>(null);
  const [mode, setMode] = useState<'quick' | 'thorough' | null>(null);
  const [prog, setProg] = useState<{ done: number; planned: number; t0: number } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const key = enabled && reg && mine?.length && opp?.length ? JSON.stringify([reg.id, mine.map(s => [s.species, s.item, s.ability, s.moves]), opp.map(s => [s.species, s.item, s.ability, s.moves]), plan?.lead || null]) : '';
  useEffect(() => {
    abort.current?.abort();
    setRes(null); setMode(null); setErr(null); setProg(null);
    if (!key) return;
    const ac = new AbortController(); abort.current = ac;
    (async () => {
      for (const m of ['quick', 'thorough'] as const) {
        if (ac.signal.aborted) return;
        setMode(m); const t0 = Date.now(); setProg({ done: 0, planned: 1, t0 });
        try {
          const r = await api.teamPreview({ mySets: mine!, oppSets: opp!, regulationId: reg!.id, mode: m, plan: plan?.lead?.length ? { lead: plan.lead } : undefined, signal: ac.signal,
            onProgress: (done: number, planned: number) => { if (!ac.signal.aborted) setProg({ done, planned, t0 }); } });
          // a stopped Thorough run never replaces a finished Quick answer
          if (!ac.signal.aborted && r?.top) setRes(r as unknown as PreviewResult);
          else if (ac.signal.aborted && r?.partial && r.top && m === 'quick') setRes(r as unknown as PreviewResult);
        } catch (e) { if (!ac.signal.aborted) { setErr(e); setProg(null); return; } }
      }
      if (!ac.signal.aborted) setProg(null);
    })();
    return () => ac.abort();
  }, [key, nonce]); // eslint-disable-line
  const stop = () => { abort.current?.abort(); setProg(null); };
  return { res, mode, prog, err, refining: !!res && !!prog && mode === 'thorough', rerun: () => setNonce(n => n + 1), stop };
}

/** The big "Lead: A + B · Bring: A B C D" headline (top of the screen, no tap needed). */
export function LeadHeadline({ advice, mine, onUse, chosen }: { advice: LeadAdvice; mine: PokemonSet[]; onUse: (bring: number[]) => void; chosen?: number[] }) {
  const { res, prog, err, refining } = advice;
  const top = res?.top;
  const using = !!top && !!chosen && chosen.length === top.lead.length + top.back.length && [...top.lead, ...top.back].every((i, k) => chosen[k] === i);
  if (!top) {
    return (
      <section className="rounded-2xl border-2 border-neon-cyan/50 bg-cyan-500/5 p-3" aria-label="Lead advice" data-testid="lead-headline">
        <div className="font-display text-sm font-bold uppercase tracking-widest text-neon-cyan">Best lead vs their team</div>
        {prog ? <div className="mt-1 flex items-center gap-2 text-sm" data-testid="lead-running"><span className="h-4 w-4 animate-spin rounded-full border-2 border-neon-cyan border-t-transparent" />Simulating battles… {prog.done > 0 ? `${prog.done.toLocaleString()} of ~${prog.planned.toLocaleString()}` : ''}</div>
          : err ? <ErrorBox error={err} /> : <div className="mt-1 text-sm text-slate-400">Starts as soon as both teams are in.</div>}
        {err ? <button className="btn mt-1 py-0.5 text-xs" onClick={advice.rerun}>Try again</button> : null}
      </section>
    );
  }
  return (
    <section className="rounded-2xl border-2 border-neon-cyan/70 bg-gradient-to-br from-cyan-500/15 to-fuchsia-600/10 p-3" aria-label="Lead advice" data-testid="lead-headline">
      <div className="flex items-baseline gap-2">
        <span className="font-display text-sm font-bold uppercase tracking-widest text-neon-cyan">Best lead vs their team</span>
        <span className="ml-auto font-display text-2xl font-extrabold">{pct(top.winRate, 0)}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 font-display text-lg font-bold" data-testid="lead-headline-lead">
        <span className="text-xs font-normal text-slate-400">Lead:</span>
        {top.lead.map((i, k) => <span key={i} className="flex items-center">{k > 0 && <span className="mx-1 text-slate-400">+</span>}<Sprite species={mine[i].species} size={44} />{mine[i].species}</span>)}
      </div>
      <div className="flex flex-wrap items-center gap-1 text-sm" data-testid="lead-headline-bring">
        <span className="text-xs text-slate-400">Bring:</span>
        {[...top.lead, ...top.back].map(i => <span key={i} className="flex items-center"><Sprite species={mine[i].species} size={28} />{mine[i].species}</span>)}
      </div>
      <div className="mt-1 text-[11px] text-slate-400">
        {refining ? <>Quick read from {res!.totalSimulations.toLocaleString()} battles · refining (Thorough) in the background… <button className="underline" onClick={advice.stop}>stop</button></>
          : <>From {res!.totalSimulations.toLocaleString()} simulated battles ({res!.mode === 'thorough' ? 'Thorough' : 'Quick'}).</>}
      </div>
      <button className={`btn mt-2 w-full py-2 ${using ? '' : 'btn-primary'}`} onClick={() => onUse([...top.lead, ...top.back])} aria-label="Use this lead and bring">{using ? '✓ Using this' : 'Use this'}</button>
    </section>
  );
}

export function LeadAdvisor({ mine, opp, onUse, advice }: { reg: Regulation; mine: PokemonSet[]; opp: PokemonSet[]; plan?: { lead?: string[] }; onUse: (bring: number[]) => void; advice: LeadAdvice }) {
  const { res } = advice;
  const use = (p: PreviewPick) => onUse([...p.lead, ...p.back]);
  if (!res || !res.top) return null;
  return (
    <section className="panel space-y-2" aria-label="More lead options">
      <div className="space-y-2" data-testid="lead-result">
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
        {res.top.reason && <div className="text-xs text-slate-300">{res.top.reason}</div>}
        <div className="text-[11px] text-slate-500">From {res.totalSimulations.toLocaleString()} simulated battles in {fmtDuration(res.elapsedMs / 1000)}{res.partial ? ' (stopped early)' : ''}. Their sets are the most-used ones{res.opponentNote ? ` · ${res.opponentNote}` : ''}.</div>
        {res.mode === 'quick' && !advice.refining && <div className="text-[11px] text-amber-200">Quick is a rough read (±10 points).</div>}
        {res.plannedError && <div className="text-[11px] text-amber-300">{res.plannedError}</div>}
        <button className="text-xs text-sky-300 underline" onClick={advice.rerun}>Run again</button>
      </div>
    </section>
  );
}

/** Most likely back Pokémon of theirs for a given lead, from the lead advice's opponent model (null if unknown). */
export function likelyOppBring(res: PreviewResult | null, oppLead: number[]): number[] | null {
  const vs = res?.top?.vsOpp || [];
  const same = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x));
  const m = vs.filter(v => same(v.oppLead, oppLead)).sort((a, b) => b.weight - a.weight)[0];
  return m ? m.oppBring : null;
}
