import { Fragment, useEffect, useRef, useState } from 'react';
import type { AnalysisResult, BattleState, Candidate } from '../types';
import { api, subscribeJob } from '../api';
import { useCoach, type AnalysisSettings } from '../store';
import { ErrorBox, Spinner, Unavailable } from './ui';
import { pct } from '../lib/util';
import { ScenarioCards, MctsSummary, ModelCompare } from './Scenarios';
import { backgroundNote } from '../../shared/background';
import { estimateSeconds, fmtDuration, getThroughput, type Throughput } from '../backend/estimates';

/** Time estimate for the chosen preset, from simulations/second measured on this device. */
export function EstimateLine({ settings, state }: { settings: AnalysisSettings; state?: BattleState }) {
  const [tp, setTp] = useState<Throughput | null>(null);
  const [benchJob, setBenchJob] = useState<string | null>(null);
  const [benchErr, setBenchErr] = useState<string | null>(null);
  useEffect(() => { getThroughput().then(setTp); }, []);
  useEffect(() => {
    if (!benchJob) return;
    return subscribeJob(benchJob, (ev) => {
      if (ev.type === 'error') setBenchErr(ev.error);
      if (ev.type === 'done') { setBenchJob(null); setTimeout(() => getThroughput().then(setTp), 50); }
    });
  }, [benchJob]);
  const runBench = async () => {
    if (!state) return;
    setBenchErr(null);
    try { setBenchJob((await api.benchmark(state)).jobId); } catch (e: any) { setBenchErr(e.message || String(e)); }
  };
  const est = estimateSeconds(settingsPayload(settings), tp);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400" data-testid="estimate">
      {est !== null && tp
        ? <span>Estimated time on this device: <b className="text-slate-200">~{fmtDuration(est)}</b> (estimate from {tp.simsPerSec.toFixed(0)} simulations/s measured here with {tp.workers} worker{tp.workers === 1 ? '' : 's'}; long battles take longer)</span>
        : <span>No time estimate yet: run a short benchmark (about 10–30 s) or one analysis to measure this device.</span>}
      {state && <button className="btn py-0.5 text-[11px]" onClick={runBench} disabled={!!benchJob}>{benchJob ? 'Measuring…' : tp ? 'Re-measure' : 'Measure this device'}</button>}
      {benchErr && <span className="text-rose-300">Benchmark failed: {benchErr}</span>}
    </div>
  );
}

const MODELS: { id: string; label: string }[] = [
  { id: 'balanced', label: 'Balanced' }, { id: 'smart', label: 'Smart (near-greedy)' }, { id: 'aggressive', label: 'Aggressive' }, { id: 'defensive', label: 'Defensive' },
  { id: 'random', label: 'Random' }, { id: 'meta', label: 'Meta-informed (usage)' },
];
const BUDGET_LABEL: Record<string, string> = { quick: 'Quick · 100/finalist', standard: 'Standard · 1,000/finalist', deep: 'Deep · 10,000/finalist', custom: 'Custom' };

export function AnalysisSettingsForm({ value, onChange }: { value: AnalysisSettings; onChange: (p: Partial<AnalysisSettings>) => void }) {
  const toggleModel = (id: string) => {
    const has = value.opponentModels.includes(id);
    const next = has ? value.opponentModels.filter(m => m !== id) : [...value.opponentModels, id];
    onChange({ opponentModels: next.length ? next : ['balanced'] });
  };
  return (
    <div className="grid gap-2 text-xs md:grid-cols-2">
      <label><span className="label">Budget</span>
        <select className="input" value={value.budget} onChange={e => onChange({ budget: e.target.value as any })} aria-label="Simulation budget">
          {Object.entries(BUDGET_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></label>
      {value.budget === 'custom' && (
        <label><span className="label">Rollouts per finalist</span>
          <input className="input" type="number" min={1} max={100000} value={value.perAction ?? 300} onChange={e => onChange({ perAction: Number(e.target.value) })} /></label>
      )}
      <label><span className="label">Search depth</span>
        <select className="input" value={value.level} onChange={e => onChange({ level: Number(e.target.value) as any })} aria-label="Search level">
          <option value={1}>Level 1 · one-turn heuristic (no win %)</option>
          <option value={2}>Level 2 · full battle rollouts (Monte Carlo)</option>
          <option value={3}>Level 3 · rollouts + forced opponent replies (worst case)</option>
        </select></label>
      <label><span className="label">Search method</span>
        <select className="input" value={value.searchMode} onChange={e => onChange({ searchMode: e.target.value as any })} aria-label="Search method">
          <option value="mc">Monte Carlo · screen every action, then full rollouts</option>
          <option value="mcts">Tree search (MCTS) · looks several turns ahead, then verifies with rollouts</option>
        </select></label>
      <label className="flex items-center gap-1 self-end"><input type="checkbox" checked={value.scenarios} onChange={e => onChange({ scenarios: e.target.checked })} aria-label="Best and worst case" />
        Best / worst case cards (opponent replies + forced luck) for the top plays</label>
      <label><span className="label">My policy in rollouts</span>
        <select className="input" value={value.playerPolicy} onChange={e => onChange({ playerPolicy: e.target.value })}>
          {['balanced', 'smart', 'aggressive', 'defensive', 'random'].map(m => <option key={m} value={m}>{m}</option>)}
        </select></label>
      <label><span className="label">Turn cap per rollout</span>
        <input className="input" type="number" min={1} max={200} value={value.maxTurns} onChange={e => onChange({ maxTurns: Number(e.target.value) })} /></label>
      <fieldset className="md:col-span-2">
        <legend className="label">Opponent models (first = primary ranking)</legend>
        <div className="flex flex-wrap gap-2">
          {MODELS.map(m => (
            <label key={m.id} className="flex items-center gap-1"><input type="checkbox" checked={value.opponentModels.includes(m.id)} onChange={() => toggleModel(m.id)} />{m.label}</label>
          ))}
          <span className="text-slate-400">Adversarial / worst case → choose Level 3</span>
        </div>
      </fieldset>
      <label className="flex items-center gap-1 md:col-span-2"><input type="checkbox" checked={value.useBeliefs} onChange={e => onChange({ useBeliefs: e.target.checked })} />
        Sample unknown opponent sets from the belief model (usage data). Off = use the opponent sets exactly as entered.</label>
    </div>
  );
}

interface Progress { phase?: string; completed?: number; planned?: number; elapsedMs?: number }

export function useJob(jobId: string | null) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    setProgress(null); setResult(null); setError(null); setRunning(!!jobId);
    if (!jobId) return; // e.g. a new turn with no analysis yet: don't keep showing the last turn's answer
    let closed = false;
    const unsub = subscribeJob(jobId, (ev) => {
      if (ev.type === 'progress') setProgress(ev);
      else if (ev.type === 'result') setResult(ev.result);
      else if (ev.type === 'error') setError(ev.error);
      else if (ev.type === 'done' || ev.type === 'stream-error') {
        setRunning(false);
        if (!closed) api.job(jobId).then(j => { if (j.result) setResult(j.result); else if (j.error && j.error !== 'cancelled') setError(j.error); }).catch(() => {});
      }
    });
    return () => { closed = true; unsub(); };
  }, [jobId]);
  return { progress, result, error, running };
}

export function settingsPayload(a: AnalysisSettings) {
  const s: any = { budget: a.budget, level: a.level, opponentModels: a.opponentModels, playerPolicy: a.playerPolicy, maxTurns: a.maxTurns, searchMode: a.searchMode ?? 'mc', scenarios: a.scenarios ?? true };
  if (a.budget === 'custom') s.perAction = a.perAction ?? 300;
  return s;
}

/** Analyze button + progress + ranked recommendations. `start` creates the job and returns its id. */
export function AnalysisPanel({ start, onPick, jobKey, title = 'Recommendations', state }: { start: (settings: any, useBeliefs: boolean) => Promise<{ jobId: string; warnings: string[] }>; onPick?: (c: Candidate) => void; jobKey?: string; title?: string; state?: BattleState }) {
  const { analysis, setAnalysis, lastJob, rememberJob } = useCoach();
  const [jobId, setJobId] = useState<string | null>(jobKey ? lastJob[jobKey] ?? null : null);
  const [startErr, setStartErr] = useState<unknown>(null);
  const [preWarn, setPreWarn] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const { progress, result, error, running } = useJob(jobId);
  const t0 = useRef<number>(0);

  useEffect(() => { setJobId(jobKey ? lastJob[jobKey] ?? null : null); }, [jobKey]); // eslint-disable-line

  const go = async () => {
    setStartErr(null);
    try {
      const r = await start(settingsPayload(analysis), analysis.useBeliefs);
      t0.current = Date.now();
      setPreWarn(r.warnings || []);
      setJobId(r.jobId);
      if (jobKey) rememberJob(jobKey, r.jobId);
    } catch (e) { setStartErr(e); }
  };
  const cancel = async () => { if (jobId) await api.cancelJob(jobId); };

  return (
    <section className="panel" aria-label={title}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="panel-title mb-0">{title}</h2>
        <button className="btn btn-primary px-5 py-2 font-display text-base tracking-widest" onClick={go} disabled={running} aria-keyshortcuts="Alt+A">ANALYZE TURN</button>
        {running && <button className="btn btn-danger" onClick={cancel}>Cancel</button>}
        <button className="btn" onClick={() => setShowSettings(v => !v)} aria-expanded={showSettings}>Settings</button>
        <span className="text-xs text-slate-400">{BUDGET_LABEL[analysis.budget]} · L{analysis.level} · {analysis.searchMode === 'mcts' ? 'MCTS · ' : ''}{analysis.opponentModels.join(', ')}{analysis.scenarios ? ' · best/worst' : ''}</span>
      </div>
      {showSettings && <div className="mb-3 rounded-lg border border-ink-600 p-2"><AnalysisSettingsForm value={analysis} onChange={setAnalysis} /></div>}
      {!running && <EstimateLine settings={analysis} state={state} />}
      <ErrorBox error={startErr} />
      {running && <ProgressBar p={progress} />}
      {running && <p className="text-[11px] text-slate-400">{backgroundNote()}</p>}
      {error && <ErrorBox error={error} />}
      {!result && !running && !error && <p className="text-sm text-slate-400">Press ANALYZE TURN to rank every legal action by simulated win probability.</p>}
      {result && <Results result={result} onPick={onPick} extraWarnings={preWarn} />}
    </section>
  );
}

function ProgressBar({ p }: { p: Progress | null }) {
  const done = p?.completed ?? 0, planned = Math.max(p?.planned ?? 0, done, 1);
  return (
    <div className="my-2 space-y-1" aria-live="polite">
      <div className="h-2 overflow-hidden rounded-full bg-ink-950 ring-1 ring-ink-600"><div className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all" style={{ width: `${(100 * done) / planned}%` }} /></div>
      <div className="flex justify-between text-xs text-slate-400"><Spinner label={`${p?.phase ?? 'starting'}…`} /><span>{done.toLocaleString()} / ~{planned.toLocaleString()} simulations · {((p?.elapsedMs ?? 0) / 1000).toFixed(1)} s</span></div>
    </div>
  );
}

function CIBar({ c }: { c: Candidate }) {
  const p = c.primary;
  if (p.winRate === null || !p.ci95) return <span className="text-xs text-slate-500">no completed sims</span>;
  return (
    <div className="relative h-3 w-full rounded bg-ink-950 ring-1 ring-ink-600" aria-label={`win ${pct(p.winRate)} (95% CI ${pct(p.ci95.low)} to ${pct(p.ci95.high)})`}>
      <div className="absolute inset-y-0 rounded bg-cyan-500/30" style={{ left: `${p.ci95.low * 100}%`, width: `${(p.ci95.high - p.ci95.low) * 100}%` }} />
      <div className="absolute inset-y-0 w-0.5 bg-neon-cyan" style={{ left: `${p.winRate * 100}%` }} />
      <div className="absolute inset-y-0 left-1/2 w-px bg-slate-500/50" />
    </div>
  );
}

export function Results({ result, onPick, extraWarnings = [] }: { result: AnalysisResult; onPick?: (c: Candidate) => void; extraWarnings?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const heuristic = result.kind === 'one-turn-heuristic';
  const s = result.settings || {};
  const warnings = Array.from(new Set([...(extraWarnings || []), ...(result.warnings || [])]));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-[11px]">
        <span className={`chip ${result.status === 'completed' ? 'bg-emerald-700/50' : 'bg-amber-600/50'}`}>{result.status}</span>
        <span className="chip bg-ink-700">{result.totalSimulations.toLocaleString()} sims run</span>
        <span className="chip bg-ink-700">{(result.elapsedMs / 1000).toFixed(1)} s</span>
        <span className="chip bg-ink-700">{result.legalActionCount} legal actions</span>
        <span className="chip bg-ink-700">depth: {result.depthEvaluated}</span>
        <span className="chip bg-ink-700">opponent: {(s.opponentModels || []).join(' / ')}{result.adversarial ? ' + forced replies' : ''}</span>
        <span className="chip bg-ink-700">my policy: {s.playerPolicy}</span>
        <span className="chip bg-ink-700">{result.beliefModel?.type === 'belief' ? `belief model · ${result.hypotheses.length} opponent hypotheses` : 'opponent sets as entered'}</span>
        <span className="chip bg-ink-700">seed {s.baseSeed}</span>
        {result.positionScore && <span className="chip bg-ink-700" title={result.positionScore.usedFor}>capped rollouts: {result.positionScore.label}</span>}
      </div>
      {warnings.length > 0 && <ul className="space-y-0.5 text-xs text-amber-200">{warnings.map(w => <li key={w}>⚠ {w}</li>)}</ul>}
      {heuristic && <p className="text-xs text-amber-200">Level 1 scores positions after one simulated turn with a heuristic. These are NOT win probabilities.</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-400">
            <th className="p-1">#</th><th className="p-1">Action</th><th className="p-1 w-40">{heuristic ? 'Heuristic' : 'Win % (95% CI)'}</th><th className="p-1">Sims</th><th className="p-1">Turn-1</th><th className="p-1"></th>
          </tr></thead>
          <tbody>
            {result.candidates.map((c, i) => {
              const p = c.primary;
              return (
                <Fragment key={c.key}>
                  <tr className={`border-t border-ink-700 ${i === 0 ? 'bg-cyan-500/5' : ''}`}>
                    <td className="p-1 font-display text-lg font-bold text-slate-400">{i + 1}</td>
                    <td className="p-1">
                      <div className="font-semibold">{c.label}
                        {result.scenarios?.highestWinRateKey === c.key && <span className="chip ml-1 bg-cyan-700/50 text-[10px]">highest win %</span>}
                        {result.scenarios?.safestPlayKey === c.key && <span className="chip ml-1 bg-emerald-700/60 text-[10px]">safest play</span>}
                      </div>
                      {c.vsLeader && i > 0 && <div className={`text-[11px] ${c.vsLeader.distinguishable ? 'text-rose-300' : 'text-slate-400'}`}>{c.vsLeader.distinguishable ? 'significantly worse than #1' : 'not distinguishable from #1 at this budget'}</div>}
                      {c.droppedByRacingAfter !== null && c.droppedByRacingAfter !== undefined && <div className="text-[11px] text-slate-500">stopped early after {c.droppedByRacingAfter} sims (clearly behind)</div>}
                    </td>
                    <td className="p-1">
                      {heuristic ? <span>{c.oneTurnHeuristic !== null ? c.oneTurnHeuristic.toFixed(3) : 'n/a'}</span> : (<>
                        <div className="font-display text-lg font-bold text-neon-cyan">{pct(p.winRate)}</div>
                        <CIBar c={c} />
                        {p.ci95 && <div className="text-[10px] text-slate-400">{pct(p.ci95.low)}–{pct(p.ci95.high)}</div>}
                      </>)}
                    </td>
                    <td className="p-1 text-xs"><div>{p.completed}/{p.simulations} completed</div>{p.truncated > 0 && <div className="text-amber-300">{p.truncated} capped (not counted)</div>}{p.errors > 0 && <div className="text-rose-300">{p.errors} errors</div>}</td>
                    <td className="p-1 text-xs">{p.firstTurn ? (<><div>dmg Σ {Math.round(p.firstTurn.expectedFoeDamagePct)}%</div><div>KO {pct(p.firstTurn.koProbability, 0)} · lose {pct(p.firstTurn.ownFaintProbability, 0)}</div></>) : '—'}</td>
                    <td className="p-1 text-right">
                      <div className="flex flex-col gap-1">
                        <button className="btn py-0.5 text-xs" onClick={() => setOpen(open === c.key ? null : c.key)} aria-expanded={open === c.key}>Why</button>
                        {onPick && <button className="btn py-0.5 text-xs" onClick={() => onPick(c)}>Use</button>}
                      </div>
                    </td>
                  </tr>
                  {open === c.key && (
                    <tr><td /><td colSpan={5} className="pb-3 text-xs text-slate-300">
                      <p className="mb-1">{c.explanation}</p>
                      {c.byModel && Object.keys(c.byModel).length > 1 && (
                        <div className="mb-1">By opponent model: {Object.entries(c.byModel).map(([m, sm]) => <span key={m} className="mr-2">{m}: <b>{pct(sm.winRate)}</b> (n={sm.completed})</span>)}</div>
                      )}
                      {p.likelyReplies && p.likelyReplies.length > 0 && (
                        <div className="mb-1">Opponent replies seen: {p.likelyReplies.slice(0, 4).map(r => <span key={r.key} className="mr-2">{r.label} {pct(r.share, 0)} → {pct(r.winRateGivenReply)}</span>)}</div>
                      )}
                      {c.adversarial?.worstCase && <div className="text-rose-200">Worst forced reply: {c.adversarial.worstCase.replyLabel} → {pct(c.adversarial.worstCase.winRate)} (n={c.adversarial.worstCase.completed})</div>}
                      {p.ciAdjusted && <div className="text-slate-400">{p.ciAdjusted.note}: {pct(p.ciAdjusted.low)}–{pct(p.ciAdjusted.high)}</div>}
                      {p.heuristicMean !== null && p.truncated > 0 && <div className="text-amber-200">Heuristic score of capped rollouts (separate, not a win rate): {p.heuristicMean.toFixed(3)}</div>}
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {result.scenarios && <ScenarioCards sc={result.scenarios} />}
      <ModelCompare result={result} />
      {result.mcts && <MctsSummary m={result.mcts} />}
      {result.screenedOut?.length > 0 && (
        <details className="text-xs text-slate-400"><summary className="cursor-pointer">{result.screenedOut.length} actions {result.mcts ? 'not among the most-visited tree-search moves' : 'screened out by the one-turn heuristic'} (not simulated to the end)</summary>
          <ul className="mt-1 columns-2">{result.screenedOut.map(a => <li key={a.key}>{a.label} <span className="text-slate-500">({result.mcts ? `${a.treeVisits ?? 0} visits` : a.oneTurnHeuristic?.toFixed(2) ?? 'n/a'})</span></li>)}</ul>
        </details>
      )}
      <details className="text-xs text-slate-400"><summary className="cursor-pointer">State the simulator could not reproduce exactly</summary>
        <ul className="mt-1 list-disc pl-5">{result.unsupportedState.map(u => <li key={u}>{u}</li>)}</ul>
      </details>
      <div className="flex flex-wrap gap-2 pt-1"><Unavailable feature="Equilibrium (CFR) search" reason="Tree search is MCTS with sampled opponent sets; it does not compute a game-theoretic equilibrium." /></div>
    </div>
  );
}
