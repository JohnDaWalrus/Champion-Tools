import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BattleState, Inspect } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { Battlefield, Bench } from '../components/Battlefield';
import { AnalysisPanel } from '../components/Analysis';
import { ActionSelect } from '../components/RecordTurn';
import { ErrorBox } from '../components/ui';
import { applyOpsLocal, type Op } from '../lib/ops';
import { cloneState } from '../lib/util';

/** What-If: a private copy of the battle state. Nothing here is ever written back to the saved battle. */
export function Scenario() {
  const { battleId } = useCoach();
  const battle = useQuery({ queryKey: ['battle', battleId], queryFn: () => api.battle(battleId!), enabled: !!battleId });
  const [state, setState] = useState<BattleState | null>(null);
  const [history, setHistory] = useState<BattleState[]>([]);
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const [seed, setSeed] = useState(1);
  const [log, setLog] = useState<string[]>([]);
  const [json, setJson] = useState('');

  useEffect(() => { if (!state && battle.data) setState(cloneState(battle.data.state)); }, [battle.data]); // eslint-disable-line
  useEffect(() => {
    if (!state) return;
    let live = true;
    api.scenarioInspect(state).then(r => { if (live) { setInspect(r); setErr(null); } }).catch(e => { if (live) { setInspect(null); setErr(e); } });
    return () => { live = false; };
  }, [state]);

  const push = (s: BattleState) => { if (state) setHistory(h => [...h.slice(-30), state]); setState(s); };
  const onOps = (ops: Op[]) => state && push(applyOpsLocal(state, ops));

  if (!battleId && !state) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-2xl font-bold">What-If Scenarios</h1>
        <p className="text-sm text-slate-400">Open a battle in the Battle Assistant first (its current state is copied here), or paste a state JSON:</p>
        <textarea className="input h-40 font-mono text-xs" value={json} onChange={e => setJson(e.target.value)} aria-label="State JSON" />
        <button className="btn" onClick={() => { try { setState(JSON.parse(json)); } catch (e) { setErr(e); } }}>Load state</button>
        <ErrorBox error={err} />
      </div>
    );
  }
  if (!state) return <p className="text-sm text-slate-400">Loading…</p>;

  const k1 = inspect?.p1Actions.some(a => a.key === p1) ? p1 : inspect?.p1Actions[0]?.key || '';
  const k2 = inspect?.p2Actions.some(a => a.key === p2) ? p2 : inspect?.p2Actions[0]?.key || '';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-display text-2xl font-bold">What-If Scenarios</h1>
        <span className="chip bg-amber-500/20 text-amber-200">Sandbox — never saved to the battle</span>
        <div className="ml-auto flex gap-1">
          <button className="btn" disabled={!history.length} onClick={() => { setState(history[history.length - 1]); setHistory(h => h.slice(0, -1)); }}>Undo</button>
          {battle.data && <button className="btn" onClick={() => { setState(cloneState(battle.data!.state)); setHistory([]); setLog([]); }}>Reset to saved battle</button>}
          <button className="btn" onClick={() => navigator.clipboard?.writeText(JSON.stringify(state))}>Copy state JSON</button>
        </div>
      </div>
      <ErrorBox error={err} />
      <div className="grid gap-3 xl:grid-cols-[240px_minmax(0,1fr)_240px]">
        <aside className="panel"><h2 className="panel-title">Mine</h2><Bench state={state} side={0} /></aside>
        <main className="space-y-3">
          <section className="panel"><Battlefield state={state} onOps={onOps} /></section>
          {inspect && (
            <section className="panel space-y-2">
              <h2 className="panel-title">Play out a turn</h2>
              <div className="grid gap-2 md:grid-cols-2">
                <ActionSelect id="wi-p1" label="My action" actions={inspect.p1Actions} value={k1} onChange={setP1} />
                <ActionSelect id="wi-p2" label="Opponent action" actions={inspect.p2Actions} value={k2} onChange={setP2} />
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs"><span className="label">Seed</span><input className="input w-28" type="number" value={seed} onChange={e => setSeed(Number(e.target.value))} /></label>
                <button className="btn btn-primary" onClick={async () => { try { const r = await api.scenarioTurn({ state, p1Key: k1, p2Key: k2, seed }); setLog(r.log); push(r.state); setSeed(seed + 1); } catch (e) { setErr(e); } }}>Simulate turn</button>
                <button className="btn" onClick={async () => { try { const r = await api.scenarioBattle({ state, p1Key: k1, p2Key: k2, seed, p1Policy: 'balanced', p2Policy: 'balanced', maxTurns: 60 }); setLog([...(r.log || []), `Result: ${r.completed ? `winner ${r.winner}` : 'turn cap reached (no winner)'} after ${r.turns} turns`]); } catch (e) { setErr(e); } }}>Play to the end once (log only)</button>
              </div>
              {log.length > 0 && <pre className="max-h-64 overflow-auto rounded bg-ink-950 p-2 text-[11px] text-slate-300">{log.filter(l => !l.startsWith('|t:|') && l !== '|').join('\n')}</pre>}
            </section>
          )}
        </main>
        <aside className="panel"><h2 className="panel-title">Opponent</h2><Bench state={state} side={1} /></aside>
      </div>
      <AnalysisPanel title="Analyze this scenario" jobKey="scenario" state={state} start={(settings, useBeliefs) => api.analyzeScenario(state, settings, useBeliefs)} />
    </div>
  );
}
