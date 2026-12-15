import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useCoach } from '../store';
import { useNavigate } from 'react-router-dom';
import { Results } from '../components/Analysis';
import { Battlefield } from '../components/Battlefield';
import { ErrorBox, Spinner } from '../components/ui';
import { pct } from '../lib/util';

export function History() {
  const list = useQuery({ queryKey: ['battles'], queryFn: api.battles });
  const [sel, setSel] = useState<number | null>(null);
  const { setBattleId } = useCoach();
  const nav = useNavigate();
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl font-bold">Battle History</h1>
      <div className="grid gap-3 lg:grid-cols-[280px_1fr]">
        <aside className="panel">
          {list.isLoading && <Spinner />}
          {list.data?.length === 0 && <p className="text-sm text-slate-400">No battles saved yet.</p>}
          <ul className="space-y-1 text-sm">
            {list.data?.map(b => (
              <li key={b.id}><button className={`w-full rounded px-2 py-1 text-left hover:bg-ink-800 ${sel === b.id ? 'bg-ink-800' : ''}`} onClick={() => setSel(b.id)}>
                <div className="font-semibold">{b.name}</div>
                <div className="text-[11px] text-slate-400">{new Date(b.createdAt).toLocaleString()} · {b.turnCount} turns · <span className={b.status === 'won' ? 'text-emerald-300' : b.status === 'lost' ? 'text-rose-300' : ''}>{b.status}</span></div>
              </button></li>
            ))}
          </ul>
        </aside>
        <main>{sel ? <Review id={sel} onOpen={() => { setBattleId(sel); nav('/coach'); }} /> : <p className="text-sm text-slate-400">Select a battle to review its turns and the analyses you ran.</p>}</main>
      </div>
    </div>
  );
}

function Review({ id, onOpen }: { id: number; onOpen: () => void }) {
  const battle = useQuery({ queryKey: ['battle', id], queryFn: () => api.battle(id) });
  const jobs = useQuery({ queryKey: ['jobs', id], queryFn: () => api.battleJobs(id) });
  const [turn, setTurn] = useState<number>(0);
  const st = useQuery({ queryKey: ['stateAt', id, turn], queryFn: () => api.stateAt(id, turn), enabled: !!battle.data });
  const turnJobs = (jobs.data || []).filter(j => j.turnIndex === turn && j.status !== 'failed');
  const job = useQuery({ queryKey: ['job', turnJobs[0]?.id], queryFn: () => api.job(turnJobs[0].id), enabled: !!turnJobs[0] });
  const b = battle.data;
  if (!b) return <Spinner />;
  const t = b.turns.find(x => x.index === turn);
  const res = job.data?.result;
  const chosen = t?.chosenActionKey && res ? res.candidates.findIndex(c => c.key === t.chosenActionKey) : -1;
  return (
    <div className="space-y-3">
      <div className="panel flex flex-wrap items-center gap-2">
        <h2 className="font-display text-xl font-bold">{b.name}</h2>
        <button className="btn ml-auto" onClick={onOpen}>Open in Battle Assistant</button>
      </div>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Turns">
        {Array.from({ length: b.turns.length + 1 }, (_, i) => (
          <button key={i} role="tab" aria-selected={turn === i} className={`tab ${turn === i ? 'tab-active' : ''}`} onClick={() => setTurn(i)}>{i < b.turns.length ? `Turn ${i + 1}` : 'Now'}</button>
        ))}
      </div>
      {st.data && <div className="panel"><Battlefield state={st.data} readOnly /></div>}
      {t && (
        <div className="panel text-sm">
          <div><b>You chose:</b> {t.chosenActionLabel || 'not recorded'}</div>
          {res && chosen >= 0 && <div>That play ranked <b>#{chosen + 1}</b> of {res.candidates.length} analysed ({pct(res.candidates[chosen].primary.winRate)} vs best {pct(res.candidates[0].primary.winRate)}).</div>}
          {res && t.chosenActionKey && chosen < 0 && <div className="text-slate-400">That play was not among the analysed finalists.</div>}
          {t.note && <div className="text-slate-400">Note: {t.note}</div>}
        </div>
      )}
      {turnJobs.length === 0 && <p className="text-sm text-slate-400">No analysis was run on this turn.</p>}
      {job.error && <ErrorBox error={job.error} />}
      {res && <div className="panel"><h3 className="panel-title">Analysis for this turn</h3><Results result={res} /></div>}
    </div>
  );
}
