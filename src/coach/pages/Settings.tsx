import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, defaultWorkers } from '../api';
import { useCoach } from '../store';
import { AnalysisSettingsForm } from '../components/Analysis';
import { ErrorBox, Spinner, Unavailable } from '../components/ui';

export function Settings() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 10000 });
  const caps = useQuery({ queryKey: ['caps'], queryFn: api.capabilities });
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  const unsupported = useQuery({ queryKey: ['unsupported'], queryFn: api.unsupported });
  const { analysis, setAnalysis } = useCoach();
  const [workers, setWorkers] = useState<number>(0);
  const [err, setErr] = useState<unknown>(null);
  const [busyReg, setBusyReg] = useState<string | null>(null);
  const [sources, setSources] = useState<Record<string, any>>({});
  const [progress, setProgress] = useState<string>('');
  const loadSources = () => regs.data?.regulations.forEach(r => api.usageSources(r.id).then(u => setSources(x => ({ ...x, [r.id]: u }))).catch(() => {}));

  useEffect(() => { const w = settings.data?.workers || health.data?.simService?.pool?.workers || defaultWorkers(); setWorkers(w); }, [settings.data?.workers, health.data?.simService?.pool?.workers]);
  useEffect(() => { loadSources(); }, [regs.data]);

  const sim = health.data?.simService;
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl font-bold">Settings</h1>
      <ErrorBox error={err} />
      <section className="panel space-y-2">
        <h2 className="panel-title">Engine</h2>
        {health.isLoading ? <Spinner /> : (
          <div className="text-sm">
            <div>Simulator (in this browser, Web Workers): {sim?.ok ? <span className="text-emerald-300">running</span> : <span className="text-rose-300">not reachable — {sim?.error}</span>}</div>
            {sim?.engine && <div className="text-xs text-slate-400">Pokémon Showdown {sim.engine.simulatorCommit} · @smogon/calc {sim.engine.damageCalcVersion}</div>}
            {sim?.pool && <div className="text-xs text-slate-400">Workers: {sim.pool.workers} (busy {sim.pool.busy}, queued {sim.pool.queued})</div>}
          </div>
        )}
        <div className="flex items-end gap-2">
          <label className="text-xs"><span className="label">Worker threads</span><input className="input w-24" type="number" min={1} max={32} value={workers} onChange={e => setWorkers(Number(e.target.value))} /></label>
          <button className="btn" onClick={async () => { try { await api.saveSettings({ workers }); qc.invalidateQueries({ queryKey: ['health'] }); qc.invalidateQueries({ queryKey: ['settings'] }); } catch (e) { setErr(e); } }}>Apply</button>
          <span className="text-xs text-slate-400">Web Workers used for analysis. More workers = faster analysis, more CPU and battery. Default = CPU cores − 1 (max 8) = {defaultWorkers()}.</span>
        </div>
      </section>
      <section className="panel">
        <h2 className="panel-title">Default analysis settings</h2>
        <AnalysisSettingsForm value={analysis} onChange={setAnalysis} />
        <button className="btn mt-2" onClick={async () => { try { await api.saveSettings({ budget: analysis.budget === 'custom' ? 'quick' : analysis.budget, level: analysis.level, opponentModels: analysis.opponentModels, playerPolicy: analysis.playerPolicy, maxTurns: analysis.maxTurns, useBeliefs: analysis.useBeliefs, searchMode: analysis.searchMode, scenarios: analysis.scenarios }); qc.invalidateQueries({ queryKey: ['settings'] }); } catch (e) { setErr(e); } }}>Save as defaults</button>
        {settings.data && <div className="mt-1 text-[11px] text-slate-500">Saved defaults: {settings.data.budget}, L{settings.data.level}, {(settings.data.opponentModels || []).join('/')}</div>}
      </section>
      <section className="panel space-y-2">
        <h2 className="panel-title">Usage data (opponent belief model)</h2>
        <label className="flex items-center gap-2 text-xs"><span className="label mb-0">Usage source</span>
          <select className="input w-auto" aria-label="Usage source" value={settings.data?.usageSource ?? 'auto'} onChange={async e => {
            try { await api.saveSettings({ usageSource: e.target.value }); qc.invalidateQueries({ queryKey: ['settings'] }); loadSources(); } catch (er) { setErr(er); } }}>
            <option value="auto">auto (newest real data for the regulation)</option>
            <option value="replays">Showdown replays (full sets from open team sheets)</option>
            <option value="smogon">Smogon usage stats</option>
          </select></label>
        {regs.data?.regulations.map(r => {
          const src = sources[r.id];
          return (
            <div key={r.id} className="space-y-1 border-t border-ink-700 pt-2 text-xs">
              <b>{r.name}</b>
              {!src ? <Spinner /> : src.sources.map((x: any) => (
                <div key={x.kind} className="flex flex-wrap items-center gap-2 pl-2">
                  <span className={`chip text-[10px] ${x.active ? 'bg-emerald-700/50' : 'bg-ink-700'}`}>{x.active ? 'in use' : 'not used'}</span>
                  <span className="w-40">{x.kind === 'replays' ? 'Showdown replays' : 'Smogon stats'}</span>
                  {x.available ? (x.kind === 'replays'
                    ? <span>{x.replays} replays · {x.teamSheets} team sheets · {(x.dateRange || []).map((d: string) => String(d).slice(0, 10)).join(' to ')}{x.bundledSnapshot ? ' · bundled snapshot' : ''}</span>
                    : <span>{x.file} · {x.month} · {x.speciesCount} species{x.bundledSnapshot ? ' · bundled snapshot' : ''}{x.isFallback ? <span className="text-amber-300"> · fallback from previous regulation</span> : null}</span>)
                    : <span className="text-slate-500">no data{x.refreshable ? '' : ' (not available for this regulation)'}</span>}
                  {!x.refreshable && x.refreshNote && <span className="basis-full pl-1 text-[11px] text-slate-500">{x.kind === 'smogon' ? "Can't be refreshed in the browser: Smogon's site doesn't allow downloads from web pages (no CORS), so this is the snapshot bundled with the site." : x.refreshNote}</span>}
                  {x.refreshable && (
                    <button className="btn ml-auto py-0.5 text-xs" disabled={busyReg !== null} onClick={async () => {
                      setBusyReg(`${r.id}:${x.kind}`); setErr(null);
                      setProgress(''); try { await api.refreshUsage(r.id, x.kind, { progress: setProgress }); loadSources(); qc.invalidateQueries(); } catch (e) { setErr(e); } finally { setBusyReg(null); } }}>
                      {busyReg === `${r.id}:${x.kind}` ? (x.kind === 'replays' ? 'Reading replays… (3–4 min)' : 'Downloading…') : x.kind === 'replays' ? 'Rebuild from replays' : 'Refresh from Smogon'}</button>
                  )}
                </div>
              ))}
            </div>
          );
        })}
        {busyReg && progress && <p className="text-xs text-sky-300" role="status">{progress}</p>}
        <p className="text-[11px] text-slate-400">Rebuilding from replays reads up to 200 high-rated Showdown replays straight from replay.pokemonshowdown.com (it stops at once if the site rate-limits) and takes a few minutes. Keep this tab open until it finishes. Smogon stats can't be refreshed from a web page.</p>
      </section>
      <section className="panel space-y-2">
        <h2 className="panel-title">What works / what doesn't</h2>
        <ul className="list-disc pl-5 text-sm text-slate-300">{caps.data?.available.map(a => <li key={a}>{a}</li>)}</ul>
        <div className="grid gap-2 md:grid-cols-2">{caps.data?.unavailable.map(u => <Unavailable key={u.feature} feature={u.feature} reason={u.reason} />)}</div>
        <details className="text-xs text-slate-400"><summary className="cursor-pointer">Battle state the simulator cannot inject exactly</summary>
          <ul className="mt-1 list-disc pl-5">{(unsupported.data || []).map((u: string) => <li key={u}>{u}</li>)}</ul></details>
      </section>
    </div>
  );
}
