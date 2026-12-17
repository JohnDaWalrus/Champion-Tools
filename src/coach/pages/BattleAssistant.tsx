import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Candidate } from '../types';
import { api } from '../api';
import { sendToOptimizer } from '../bridge';
import { useCoach } from '../store';
import { useNavigate } from 'react-router-dom';
import { NewBattle, useBattleQueries } from './NewBattle';
import { Battlefield, Bench } from '../components/Battlefield';
import { AnalysisPanel } from '../components/Analysis';
import { RevealBox } from '../components/RecordTurn';
import { QuickField } from '../components/QuickField';
import { WhatHappened } from '../components/WhatHappened';
import { useAnalysis, DoThisCard, RunningCard, AnalyzeBar, useScrollTo, StartErrors } from '../components/SimpleAnalysis';
import { BeliefPanel } from '../components/BeliefPanel';
import { ErrorBox, Spinner } from '../components/ui';
import type { Op } from '../lib/ops';

export function BattleAssistant({ newMode = false }: { newMode?: boolean }) {
  const { battleId, setBattleId } = useCoach();
  const list = useQuery({ queryKey: ['battles'], queryFn: api.battles });
  const nav = useNavigate();
  const creating = !!newMode;
  const setCreating = (v: boolean) => nav(v ? '/coach/new' : '/coach');
  const fileRef = useRef<HTMLInputElement>(null);
  const [impErr, setImpErr] = useState<unknown>(null);

  if (battleId && !creating) return <BattleView id={battleId} onClose={() => setBattleId(null)} />;
  if (creating) return (
    <div className="space-y-2">
      <button className="btn" onClick={() => setCreating(false)}>← Back</button>
      <NewBattle onCreated={s => { setCreating(false); setBattleId(s.id); list.refetch(); }} />
    </div>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <button className="btn btn-primary w-full py-4 font-display text-lg tracking-widest" onClick={() => setCreating(true)}>NEW BATTLE</button>
      <p className="text-center text-xs text-slate-400">Paste both teams, get your best lead, then the best move every turn. Playing on Showdown? Try <button className="text-sky-300 underline" onClick={() => nav('/coach/live')}>Live</button>.</p>
      <ErrorBox error={impErr} />
      <div className="panel">
        <div className="flex items-center gap-2"><h2 className="panel-title mb-0">Your battles</h2>
          <button className="btn ml-auto py-0.5 text-xs" onClick={() => fileRef.current?.click()}>Load battle file…</button>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" aria-label="Battle file" onChange={async e => {
            const f = e.target.files?.[0]; if (!f) return;
            try { const s = await api.importBattle(JSON.parse(await f.text())); setBattleId(s.id); list.refetch(); } catch (er) { setImpErr(er); }
          }} /></div>
        {list.isLoading && <Spinner label="Loading…" />}
        {list.data?.length === 0 && <p className="mt-2 text-sm text-slate-400">No battles yet. Start one with “New battle”.</p>}
        <ul className="mt-1 divide-y divide-ink-700">
          {list.data?.map(b => (
            <li key={b.id}>
              <button className="flex w-full items-center gap-2 py-2.5 text-left text-sm" onClick={() => setBattleId(b.id)}>
                <span className="font-semibold text-sky-300">{b.name}</span>
                <span className="ml-auto text-xs text-slate-400">turn {b.cursor + 1}{b.status !== 'active' ? ` · ${b.status}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function BattleView({ id, onClose }: { id: number; onClose: () => void }) {
  const { battle, inspect, beliefs, refresh } = useBattleQueries(id);
  const [err, setErr] = useState<unknown>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const nav = useNavigate();
  const b = battle.data;
  const st = b?.state;
  const jobKey = `${id}:${b?.cursor ?? 0}:${st?.turn ?? 0}`;
  const a = useAnalysis(jobKey, (settings, useBeliefs) => api.analyze(id, settings, useBeliefs));
  const resultRef = useRef<HTMLDivElement>(null);
  useScrollTo(resultRef, a.running ? `run-${a.jobId}` : a.result ? `res-${a.jobId}` : null);

  const run = async (fn: () => Promise<unknown>) => { setErr(null); try { await fn(); refresh(); } catch (e) { setErr(e); } };
  const onOps = (ops: Op[]) => run(() => api.patchState(id, ops));

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && b?.canUndo) { e.preventDefault(); run(() => api.undo(id)); }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) && b?.canRedo) { e.preventDefault(); run(() => api.redo(id)); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  if (battle.isLoading) return <Spinner label="Loading battle…" />;
  if (battle.error || !b || !st) return <div className="space-y-2"><ErrorBox error={battle.error || 'Battle not found'} /><button className="btn" onClick={onClose}>Back</button></div>;
  const myFainted = st.sides[0].active.some(i => i !== null && st.sides[0].pokemon[i].fainted);
  // the game is over when every brought Pokémon of one side has fainted (also when HP was fixed to 0 by hand)
  const out = (si: number) => st.sides[si].pokemon.length > 0 && st.sides[si].pokemon.every(m => m.fainted);
  const ended = !!st.ended || out(0) || out(1);
  const winner = st.ended ? st.winner : out(0) && out(1) ? 'tie' : out(1) ? 'p1' : out(0) ? 'p2' : null;
  const toWhat = () => setTimeout(() => document.getElementById('what-happened')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  const openCalc = (slot: number, move: string, target: number | undefined) => {
    const ai = st.sides[0].active[slot];
    const di = target && target > 0 ? st.sides[1].active[target - 1] : st.sides[1].active.find(i => i !== null);
    const q = new URLSearchParams({ battle: String(id), a: String(ai ?? 0), d: String(di ?? 0), move });
    nav(`/coach/calc?${q.toString()}`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-3 pb-2">
      <div className="flex items-center gap-2">
        <button className="btn px-3" onClick={onClose} aria-label="Back to battle list">←</button>
        <div className="min-w-0 flex-1"><h1 className="truncate font-display text-lg font-bold leading-tight">{b.name}</h1>
          <div className="text-[11px] text-slate-400">Turn {st.turn}{ended ? ` · ${winner === 'p1' ? 'you won' : winner === 'p2' ? 'they won' : 'tie'}` : ''} · saved</div></div>
        <button className="btn" disabled={!b.canUndo} onClick={() => run(() => api.undo(id))} aria-keyshortcuts="Control+Z">Undo</button>
        <div className="relative">
          <button className="btn px-3" aria-label="Battle menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}>⋯</button>
          {menu && (
            <div className="absolute right-0 z-30 mt-1 w-48 space-y-1 rounded-xl border border-ink-600 bg-ink-900 p-1 shadow-xl" onClick={() => setMenu(false)}>
              <button className="btn w-full justify-start" disabled={!b.canRedo} onClick={() => run(() => api.redo(id))} aria-keyshortcuts="Control+Y">Redo</button>
              <button className="btn w-full justify-start" onClick={async () => download(`battle-${id}.json`, await api.exportBattle(id))}>Save to file</button>
              <button className="btn w-full justify-start" onClick={() => run(async () => {
                const t = b.myTeamId ? (await api.teams()).find(x => x.id === b.myTeamId) : undefined;
                await sendToOptimizer(t?.name || `${b.name} (my team)`, b.regulationId, t ? t.sets : st.sides[0].pokemon.map((m: any) => m.set));
              })}>Send my team to Optimizer</button>
            </div>
          )}
        </div>
      </div>
      <ErrorBox error={err} />
      {inspect.error && <ErrorBox error={inspect.error} />}

      <div ref={resultRef} className="scroll-mt-16 space-y-2" aria-live="polite">
        <StartErrors a={a} />
        {a.running && <RunningCard a={a} onCancel={a.cancel} />}
        {!ended && !a.running && a.result && <DoThisCard result={a.result} state={st} onRetry={a.go} onDid={c => { setPicked(c.key); toWhat(); }} onCalc={openCalc}
          onDetails={() => { const d = document.getElementById('full-results') as HTMLDetailsElement | null; if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth' }); } }} />}
        {!a.running && !a.result && !ended && (
          <div className="rounded-2xl border border-dashed border-ink-600 p-3 text-sm text-slate-300">
            {myFainted ? 'One of yours fainted — pick who comes in below (or ask the coach in “What happened?”).' : <>Check the field below matches your game, then press <b>ANALYZE</b>. The answer shows up here.</>}
          </div>
        )}
        {ended && <div className="rounded-2xl border border-ink-600 p-3 text-center font-display text-xl" data-testid="game-result">{winner === 'p1' ? 'You won!' : winner === 'p2' ? 'They won.' : 'Tie.'}
          <div className="mt-1 font-sans text-xs text-slate-400">{winner === 'p1' ? 'Every Pokémon they brought has fainted.' : winner === 'p2' ? 'All the Pokémon you brought have fainted.' : 'Both sides are out of Pokémon.'} Nothing left to pick — undo if that’s wrong.</div></div>}
      </div>

      <QuickField state={st} onOps={onOps} />
      {!ended && <WhatHappened key={`${b.cursor}-${st.turn}`} battleId={id} state={st} inspect={inspect.data} suggestedKey={picked} regulationId={b.regulationId} onSaved={() => { setPicked(null); refresh(); }} />}

      <div className="space-y-2" aria-label="More details">
        <More title="Their likely sets">
          <Bench state={st} side={1} />
          <BeliefPanel beliefs={beliefs.data} compact />
          <RevealBox battleId={id} state={st} onSaved={refresh} />
        </More>
        <More title="Your team & speed order">
          <Bench state={st} side={0} />
          {inspect.data && (
            <div className="text-xs text-slate-400">
              <div className="label mt-2">Who moves first (speed now)</div>
              {[...inspect.data.speeds].sort((x, y) => y.speed - x.speed).map(s => <div key={s.side + s.position}>{s.side === 'p1' ? 'Yours' : 'Theirs'} {s.species}: <b className="text-slate-200">{s.speed}</b></div>)}
              {st.field.trickRoomTurns > 0 && <div className="text-amber-300">Trick Room: slowest moves first</div>}
            </div>
          )}
        </More>
        <More title="Full results & analysis settings" id="full-results">
          <AnalysisPanel state={st} jobKey={jobKey} title="All options" start={(settings, useBeliefs) => api.analyze(id, settings, useBeliefs)} onPick={(c: Candidate) => { setPicked(c.key); toWhat(); }} />
        </More>
        <More title="Full battlefield editor">
          <Battlefield state={st} onOps={onOps} />
        </More>
        <More title="Turn log">
          <TurnList id={id} turns={b.turns} cursor={b.cursor} onChanged={refresh} />
          {!b.turns.length && <p className="text-xs text-slate-400">No turns recorded yet.</p>}
        </More>
      </div>
      {!ended && <AnalyzeBar a={a} label={myFainted ? 'ANALYZE (after sending in)' : 'ANALYZE'} />}
    </div>
  );
}

function More({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <details id={id} className="panel group">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-display text-sm font-bold tracking-wide text-slate-200">
        <span className="transition group-open:rotate-90">›</span>{title}
      </summary>
      <div className="mt-2 space-y-2">{children}</div>
    </details>
  );
}

function TurnList({ id, turns, cursor, onChanged }: { id: number; turns: any[]; cursor: number; onChanged: () => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [warn, setWarn] = useState<string[]>([]);
  if (!turns.length) return null;
  return (
    <section className="panel" aria-label="Turn history">
      <h2 className="panel-title">Turn log</h2>
      <ol className="space-y-1 text-sm">
        {turns.map(t => (
          <li key={t.index} className={`rounded border border-ink-700 p-2 ${t.applied ? '' : 'opacity-50'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <b>Turn {t.index + 1}</b>
              <span className="text-slate-300">{t.chosenActionLabel || (t.events.some((e: any) => e.type === 'sim') ? 'simulated' : 'manual')}</span>
              {!t.applied && <span className="chip bg-ink-700">undone (redo available)</span>}
              {t.note && <span className="text-xs text-slate-400">“{t.note}”</span>}
              <button className="btn ml-auto py-0.5 text-xs" onClick={() => { setEditing(t.index); setText(JSON.stringify(t.events, null, 2)); setErr(null); }}>Edit turn</button>
            </div>
            {editing === t.index && (
              <div className="mt-2 space-y-1">
                <p className="text-xs text-slate-400">Events for this turn (sim / patch / reveal). Saving rebuilds every later turn from here.</p>
                <textarea className="input h-40 font-mono text-xs" value={text} onChange={e => setText(e.target.value)} aria-label="Turn events JSON" />
                <div className="flex gap-1">
                  <button className="btn btn-primary" onClick={async () => {
                    setErr(null);
                    try { const r = await api.editTurn(id, t.index, { events: JSON.parse(text) }); setWarn(r.warnings || []); setEditing(null); onChanged(); } catch (e) { setErr(e); }
                  }}>Save &amp; rebuild</button>
                  <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                </div>
                <ErrorBox error={err} />
              </div>
            )}
          </li>
        ))}
      </ol>
      {warn.map(w => <div key={w} className="text-xs text-amber-300">⚠ {w}</div>)}
      <div className="mt-1 text-xs text-slate-500">Current position: after {cursor} turn(s).</div>
    </section>
  );
}
