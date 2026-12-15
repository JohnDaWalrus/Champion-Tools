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
import { RecordTurn, RevealBox } from '../components/RecordTurn';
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
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-display text-2xl font-bold tracking-wide">Battle Assistant</h1>
        <button className="btn btn-primary ml-auto" onClick={() => setCreating(true)}>New battle</button>
        <button className="btn" onClick={() => fileRef.current?.click()}>Load battle file…</button>
        <input ref={fileRef} type="file" accept="application/json" className="hidden" aria-label="Battle file" onChange={async e => {
          const f = e.target.files?.[0]; if (!f) return;
          try { const s = await api.importBattle(JSON.parse(await f.text())); setBattleId(s.id); list.refetch(); } catch (er) { setImpErr(er); }
        }} />
      </div>
      <ErrorBox error={impErr} />
      {creating ? (
        <>
          <button className="btn" onClick={() => setCreating(false)}>← Back</button>
          <NewBattle onCreated={s => { setCreating(false); setBattleId(s.id); list.refetch(); }} />
        </>
      ) : (
        <div className="panel">
          <h2 className="panel-title">Saved battles</h2>
          {list.isLoading && <Spinner label="Loading…" />}
          {list.data?.length === 0 && <p className="text-sm text-slate-400">No battles yet. Start one with “New battle”.</p>}
          <ul className="divide-y divide-ink-700">
            {list.data?.map(b => (
              <li key={b.id} className="flex items-center gap-2 py-2 text-sm">
                <button className="font-semibold text-sky-300 hover:underline" onClick={() => setBattleId(b.id)}>{b.name}</button>
                <span className="text-xs text-slate-400">{b.regulationId} · turn {b.cursor + 1} · {b.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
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
  const b = battle.data;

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
  if (battle.error || !b) return <div className="space-y-2"><ErrorBox error={battle.error || 'Battle not found'} /><button className="btn" onClick={onClose}>Back</button></div>;
  const st = b.state;

  return (
    <div className="space-y-3">
      <div className="panel flex flex-wrap items-center gap-2">
        <button className="btn" onClick={onClose} aria-label="Back to battle list">←</button>
        <h1 className="font-display text-xl font-bold">{b.name}</h1>
        <span className="text-xs text-slate-400">{b.regulationId} · turn {st.turn} · {b.status}{st.ended ? ` · winner: ${st.winner === 'p1' ? 'you' : st.winner === 'p2' ? 'opponent' : 'tie'}` : ''}</span>
        <div className="ml-auto flex flex-wrap gap-1">
          <button className="btn" disabled={!b.canUndo} onClick={() => run(() => api.undo(id))} aria-keyshortcuts="Control+Z">Undo</button>
          <button className="btn" disabled={!b.canRedo} onClick={() => run(() => api.redo(id))} aria-keyshortcuts="Control+Y">Redo</button>
          <button className="btn" onClick={async () => download(`battle-${id}.json`, await api.exportBattle(id))}>Save to file</button>
          <span className="self-center text-[11px] text-emerald-300">auto-saved</span>
        </div>
      </div>
      <ErrorBox error={err} />
      {inspect.error && <ErrorBox error={inspect.error} />}
      <div className="grid gap-3 xl:grid-cols-[260px_minmax(0,1fr)_300px]">
        <aside className="panel space-y-2" aria-label="My team">
          <h2 className="panel-title">My team</h2>
          <Bench state={st} side={0} />
          <button className="btn w-full text-xs" onClick={() => run(async () => {
            const t = b.myTeamId ? (await api.teams()).find(x => x.id === b.myTeamId) : undefined;
            await sendToOptimizer(t?.name || `${b.name} (my team)`, b.regulationId, t ? t.sets : st.sides[0].pokemon.map((m: any) => m.set));
          })}>Send my team to Optimizer</button>
          {inspect.data && (
            <div className="text-[11px] text-slate-400">
              <div className="label mt-2">Speed now (incl. modifiers)</div>
              {[...inspect.data.speeds].sort((a, b) => b.speed - a.speed).map(s => <div key={s.side + s.position}>{s.side === 'p1' ? 'Mine' : 'Foe'} {s.species}: <b className="text-slate-200">{s.speed}</b></div>)}
              {st.field.trickRoomTurns > 0 && <div className="text-amber-300">Trick Room: slowest moves first</div>}
            </div>
          )}
        </aside>
        <main className="space-y-3">
          <section className="panel" aria-label="Battlefield"><Battlefield state={st} onOps={onOps} /></section>
          <RecordTurn key={`${b.cursor}-${st.turn}`} battleId={id} state={st} inspect={inspect.data} suggestedKey={picked} onSaved={() => { setPicked(null); refresh(); }} />
        </main>
        <aside className="panel space-y-3" aria-label="Opponent team">
          <h2 className="panel-title">Opponent</h2>
          <Bench state={st} side={1} />
          <BeliefPanel beliefs={beliefs.data} compact />
          <RevealBox battleId={id} state={st} onSaved={refresh} />
        </aside>
      </div>
      <AnalysisPanel state={st} jobKey={`${id}:${b.cursor}:${st.turn}`} start={(settings, useBeliefs) => api.analyze(id, settings, useBeliefs)} onPick={(c: Candidate) => { setPicked(c.key); document.getElementById('rt-p1')?.focus(); }} />
      <TurnList id={id} turns={b.turns} cursor={b.cursor} onChanged={refresh} />
    </div>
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
