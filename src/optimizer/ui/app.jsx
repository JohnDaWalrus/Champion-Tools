import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, emptyRules, hydrateSettings, load, plainTeam, save } from './api.js';
import { sendTeam, takeTeam } from '../../shared/teamBridge';
import { useWakeLock } from '../../shared/background';
import { Button, Card, ErrorBox, Modal, Spinner } from './ui.jsx';
import { SETTINGS_DEFAULT, Step1, Step2, Step3, Step4, Step5, StepPlan } from './wizard.jsx';
import { GamePlanCard } from './gameplan.jsx';
import { Home, ImportModal, ResultView, RunView } from './screens.jsx';
import { TeamBuilder } from './builder.jsx';
import { AnalysisPanel } from './analysis.jsx';
import { MetaTab } from './meta.jsx';
import { FormatInfo, PlayTab } from './round4.jsx';
import { AutoFillCard } from './autofill.jsx';
import { ToolsTab } from './tools.jsx';

const EMPTY_TEAM = { name: 'My Team', format_id: 'vgc_regmd', pokemon: [] };
const NAV = [['home', 'Evolve'], ['builder', 'Team builder'], ['analysis', 'Analysis'], ['meta', 'Meta'], ['play', 'Play'], ['tools', 'Tools']];
// Old saved format ids from v3 -> the current regulation
const FORMAT_MIGRATE = { champions_doubles: 'vgc_regmd', champions_singles: 'bss_regmd' };
const migrateTeam = (t) => (t && FORMAT_MIGRATE[t.format_id] ? { ...t, format_id: FORMAT_MIGRATE[t.format_id] } : t);
const WIZARD = ['plan', 'step1', 'step2', 'step3', 'step4', 'step5'];

function StatusBanners({ status, onSync }) {
  if (!status) return null;
  const d = status.data || {};
  const out = [];
  if (d.running) {
    out.push(
      <div key="sync" className="rounded-2xl bg-violet-50 border border-violet-200 text-violet-800 text-sm px-4 py-2 flex items-center gap-2">
        <Spinner /> Refreshing Pokémon data and Reg M-D ladder usage in your browser… {d.done}/{d.total} {d.step ? `(${d.step})` : ''}
      </div>,
    );
  } else if (!status.ready) {
    out.push(
      <div key="nodata" className="rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-2 flex items-center gap-2">
        <span className="flex-1">The built-in Pokémon data couldn't be loaded{d.load_error ? ` (${d.load_error})` : ''}. Reload the page; if you refreshed data, try Reset to built-in data.</span>
        <button className="font-semibold underline" onClick={() => location.reload()}>Reload</button>
      </div>,
    );
  } else if (d.have_usage && Object.values(d.have_usage).some((v) => !v)) {
    out.push(
      <div key="nousage" className="rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-2 flex items-center gap-2">
        <span className="flex-1">There's no ladder usage in the data, so meta teams and evolutions are off for: {Object.entries(d.have_usage).filter(([, v]) => !v).map(([k]) => status.formats?.[k]?.name || k).join(', ')}</span>
        <button className="font-semibold underline" onClick={onSync}>Retry</button>
      </div>,
    );
  } else if ((d.errors || []).length) {
    out.push(
      <div key="errs" className="rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-2 flex items-center gap-2">
        <span className="flex-1">Some data couldn't be refreshed, so the previous data is still used for: {d.errors.map((e) => e.key).join(', ')}</span>
        <button className="font-semibold underline" onClick={onSync}>Retry</button>
      </div>,
    );
  }
  if (status.engine && !status.engine.available) {
    out.push(
      <div key="engine" className="rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm px-4 py-2">
        <b>Battles can't run:</b> {status.engine.problem} The team builder and analysis still work.
      </div>,
    );
  }
  return out.length ? <div className="max-w-6xl mx-auto space-y-2 mb-4">{out}</div> : null;
}

// "Refresh data": re-download Showdown master Champions data + rebuild Reg M-D usage from public replays, in the browser.
function DataControls({ status, onChanged, notify }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  const d = status.data || {};
  const info = status.data_info || {};
  const ref = info.refreshed;
  const built = info.built_in || {};
  const refresh = async () => { setBusy(true); try { await api.sync(); await onChanged(); } catch (e) { notify(e.message, 'error'); } setBusy(false); };
  const reset = async () => {
    setBusy(true);
    try { await api.resetData(); await onChanged(); notify('Back to the built-in data'); } catch (e) { notify(e.message, 'error'); }
    setBusy(false);
  };
  const when = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch (e) { return iso; } };
  return (
    <div className="max-w-6xl mx-auto mb-3 text-xs text-lav-600" data-testid="data-controls">
      <button className="font-semibold text-violet-700 underline" onClick={() => setOpen(!open)}>
        {ref ? `Data refreshed ${when(ref.at * 1000)}` : `Built-in data${built.built ? ` from ${when(built.built)}` : ''}`} · {open ? 'hide' : 'refresh'}
      </button>
      {open && (
        <div className="mt-2 rounded-2xl bg-white border border-lav-100 p-3 space-y-2 text-sm text-lav-800">
          <div>Refresh downloads the latest Pokémon Champions data from Pokémon Showdown and rebuilds Reg M-D usage from recent public Showdown replays (a few hundred battles). It takes a minute or two and is saved on this device.</div>
          <div className="text-xs text-lav-600">Smogon's monthly usage stats (used for Reg M-C) can't be refreshed from a web page: smogon.com doesn't allow it (no CORS), so the built-in Reg M-C month stays.</div>
          {ref && (ref.errors || []).length > 0 && <div className="text-xs text-amber-700">Last refresh couldn't get: {ref.errors.map((e) => e.key).join(', ')}</div>}
          <div className="flex flex-wrap gap-2">
            <Button kind="soft" onClick={refresh} disabled={busy || d.running}>{(busy || d.running) && <Spinner />}Refresh data</Button>
            {ref && <Button kind="white" onClick={reset} disabled={busy || d.running}>Reset to built-in data</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

export function App({ initial = {}, active: tabActive = true }) {
  const [view, setView] = useState(initial.view || 'home');
  const [team, setTeamState] = useState(() => migrateTeam(initial.team || load('pco.team', EMPTY_TEAM)));
  const [rules, setRules] = useState(() => initial.rules || load('pco.rules', null) || emptyRules((initial.team || load('pco.team', EMPTY_TEAM)).pokemon.length));
  const [star, setStar] = useState(initial.star ?? load('pco.star', null));
  const [settings, setSettings] = useState(() => load('pco.settings', SETTINGS_DEFAULT));
  const [status, setStatus] = useState(initial.status || null);
  const [runs, setRuns] = useState(initial.runs || null);
  const [runsError, setRunsError] = useState(null);
  const [job, setJob] = useState(initial.job || null);
  const [result, setResult] = useState(initial.result || null);
  const [analysis, setAnalysis] = useState(initial.analysis || null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [copyText, setCopyText] = useState(null);
  const formatId = team.format_id || 'vgc_regmd';

  const notify = (msg, kind = 'info') => { setToast({ msg, kind }); setTimeout(() => setToast(null), 4500); };
  // Settings live in localStorage (sync first render) mirrored to IndexedDB; restore from IndexedDB if localStorage was wiped.
  useEffect(() => {
    hydrateSettings().then((h) => {
      if (h['pco.team'] && !team.pokemon.length) setTeamState(migrateTeam(h['pco.team']));
      if (h['pco.rules']) setRules(h['pco.rules']);
      if (h['pco.star'] !== undefined && h['pco.star'] !== null) setStar(h['pco.star']);
      if (h['pco.settings']) setSettings(h['pco.settings']);
    });
  }, []);
  // ---- team bridge: teams sent from the Coach tab
  const teamRef = useRef(team); teamRef.current = team;
  const importFillRef = useRef(null);
  const pickUp = useCallback(async () => {
    let t;
    try { t = await takeTeam('optimizer'); } catch (e) { return; }
    if (!t || !t.showdown) return;
    const reg = String(t.regulation || '').toLowerCase();
    const singles = t.format === 'singles';
    const fmt = reg.includes('regmc') ? (singles ? 'bss_regmc' : 'vgc_regmc') : (singles ? 'bss_regmd' : 'vgc_regmd');
    try {
      const r = await api.importText(t.showdown, fmt, t.name || 'Team from the Coach');
      setTeamRef.current({ ...r.team, format_id: fmt }, true);
      setView('home');
      importFillRef.current({ ...r.team, format_id: fmt });
      notify(`Got "${r.team.name}" from the Battle Coach${(r.warnings || []).length ? ` (${r.warnings.length} note${r.warnings.length === 1 ? '' : 's'}: ${r.warnings[0]})` : ''}`);
    } catch (e) { notify(`Couldn't read the team from the Coach: ${e.message}`, 'error'); }
  }, []);
  useEffect(() => {
    pickUp();
    const onHash = () => { if (location.hash.includes('from=coach')) pickUp(); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const sendToCoach = async (t, name) => {
    try {
      const pt = plainTeam({ ...t, name });
      if (!pt.pokemon.length) return;
      const { text } = await api.exportText(pt);
      const fmt = pt.format_id || formatId;
      const regulation = status?.formats?.[fmt]?.showdown_format || undefined;
      // the game plan's leads/bring travel along so the Coach's lead advice can compare against them
      const gp = t.game_plan;
      const sp = (ids) => (ids || []).map((x) => { const id = String(x).toLowerCase().replace(/[^a-z0-9]/g, ''); const m = pt.pokemon.find((p) => String(p.species).toLowerCase().replace(/[^a-z0-9]/g, '') === id || String(p.id || '').toLowerCase() === id); return m ? m.species : null; }).filter(Boolean);
      const plan = gp && sp(gp.leads).length ? { lead: sp(gp.leads), bring: sp(gp.bring) } : undefined;
      await sendTeam('coach', { name, format: fmt.startsWith('bss') ? 'singles' : 'doubles', regulation, showdown: text, from: 'optimizer', plan });
    } catch (e) { notify(`Couldn't send to the Coach: ${e.message}`, 'error'); }
  };
  // Game plan edits (and its quick fixes, which can change a move or item) keep the wizard rules unless the species change
  const setPlanTeam = (t) => {
    const sameSpecies = t.pokemon.length === team.pokemon.length && t.pokemon.every((m, i) => m.species === team.pokemon[i].species);
    if (sameSpecies) { setTeamState(t); save('pco.team', t); setAnalysis(null); } else setTeam(t);
  };
  const setTeam = (t, resetRules = false) => {
    setTeamState(t); save('pco.team', t);
    const sameSpecies = t.pokemon.length === team.pokemon.length && t.pokemon.every((m, i) => m.species === team.pokemon[i].species);
    if (resetRules || t.pokemon.length !== rules.length || !sameSpecies) {
      const r = emptyRules(t.pokemon.length); setRules(r); save('pco.rules', r); setStar(null); save('pco.star', null);
    }
    setAnalysis(null);
  };
  const setTeamRef = useRef(null); setTeamRef.current = setTeam;
  // ---- auto-fill teams with 1–5 Pokémon (after an import, a team from the Coach, or leaving the Team builder)
  const [fill, setFillState] = useState(() => initial.fill ?? load('pco.fill', null));
  const [fillBusy, setFillBusy] = useState(false);
  const setFill = (f) => { setFillState(f); save('pco.fill', f); };
  const fillRef = useRef(fill); fillRef.current = fill;
  const [fillTest, setFillTest] = useState(null); // {done, total} while picks are battle-checked
  const autoFill = async (t, skip = (fillRef.current && fillRef.current.skip) || [], quiet = false) => {
    const n = t.pokemon.length;
    if (n < 1 || n > 5) return;
    setFillBusy(true);
    let filled = null;
    try {
      const r = await api.autofill(plainTeam(t), t.format_id || formatId, skip, settings.niche || 0);
      if (!r.added.length) { if (!quiet) notify('No legal teammates left to add', 'error'); return; }
      setTeamRef.current({ ...t, pokemon: r.team.pokemon }, true);
      const keep = ((fillRef.current && fillRef.current.added) || []).filter((a) => t.pokemon.some((m) => m.species === a.species && m.auto));
      setFill({ added: [...keep, ...r.added], skip });
      filled = { team: { ...t, pokemon: r.team.pokemon }, added: r.added, keep };
    } catch (e) { notify(`Couldn't fill the team: ${e.message}`, 'error'); } finally { setFillBusy(false); }
    // Niche Off uses the original ladder-pairing picks with no battle check (John's choice, Dec 16, 2026)
    if (filled && (settings.niche || 0) > 0) await testFill(filled);
  };
  // Step 2: check the picks in real battles vs the meta (same seeds for every option), keep the best per slot.
  const testFill = async ({ team: ft, added, keep }) => {
    const speciesKey = (tm) => tm.pokemon.map((m) => m.species).join('|');
    const before = speciesKey(ft);
    setFillTest({ done: 0, total: 0 });
    const poll = setInterval(() => { api.autofillProgress().then((p) => setFillTest({ done: p.done, total: p.total })).catch(() => {}); }, 700);
    try {
      const r = await api.autofillTest(plainTeam(ft), ft.format_id || formatId, added, !!settings.quickFill, settings.niche || 0);
      if (speciesKey(teamRef.current) !== before) return; // the user changed the team meanwhile: keep their edits
      setTeamRef.current({ ...ft, pokemon: r.team.pokemon }, true);
      setFill({ ...(fillRef.current || {}), added: [...keep, ...r.added], tested: { seconds: r.seconds, battles: r.battles } });
      const swapped = r.added.filter((a) => a.replaced);
      notify(swapped.length ? `Battle check swapped ${swapped.map((a) => `${a.replaced} → ${a.species}`).join(', ')}` : 'Battle check done: the picks held up');
    } catch (e) { notify(`Couldn't battle-check the picks: ${e.message}`, 'error'); } finally { clearInterval(poll); setFillTest(null); }
  };
  const removeAdded = (a) => {
    const t = teamRef.current;
    const skip = [...new Set([...((fillRef.current && fillRef.current.skip) || []), a.species])];
    setTeamRef.current({ ...t, pokemon: t.pokemon.filter((m) => !(m.species === a.species && m.auto)) }, true);
    setFill({ added: ((fillRef.current && fillRef.current.added) || []).filter((x) => x.species !== a.species), skip });
  };
  const swapAdded = async (a, alt) => {
    const t = teamRef.current;
    const slot = t.pokemon.findIndex((m) => m.species === a.species && m.auto);
    if (slot < 0) return;
    setFillBusy(true);
    try {
      const r = await api.autofillSwap(plainTeam(t), t.format_id || formatId, slot, alt.key || alt.species, settings.niche || 0);
      setTeamRef.current({ ...t, pokemon: r.team.pokemon }, true);
      const why = alt.why || [];
      const entry = { ...a, species: r.team.pokemon[slot].species, key: alt.key, why, score: alt.score, win_rate: alt.win_rate ?? null, games: alt.games ?? null, replaced: null,
        reason: `Added ${r.team.pokemon[slot].species}${alt.win_rate != null ? ` (won ${alt.win_rate}% of ${alt.games} test battles)` : ''}: ${why.length ? why.join('; ') : 'best overall fit for your team'}`,
        alternatives: [{ species: a.species, key: a.key, score: a.score, why: a.why, win_rate: a.win_rate ?? null, games: a.games ?? null }, ...a.alternatives.filter((x) => x.species !== alt.species)] };
      setFill({ ...(fillRef.current || {}), added: ((fillRef.current && fillRef.current.added) || []).map((x) => (x.species === a.species ? entry : x)) });
    } catch (e) { notify(e.message, 'error'); } finally { setFillBusy(false); }
  };
  importFillRef.current = (t) => { setFill({ added: [], skip: [] }); autoFill(t, [], true); };
  const importAndFill = (t) => { setFill({ added: [], skip: [] }); setTeam(t, true); autoFill(t, [], true); };
  const prevView = useRef(view);
  useEffect(() => {
    if (prevView.current === 'builder' && view !== 'builder') { const t = teamRef.current; if (t.pokemon.length >= 1 && t.pokemon.length < 6) autoFill(t); }
    prevView.current = view;
  }, [view]);
  useEffect(() => { save('pco.rules', rules); }, [rules]);
  useEffect(() => { api.setVariety(settings.variety || 'meta').catch(() => {}); }, [settings.variety]);
  useEffect(() => { save('pco.star', star); }, [star]);
  useEffect(() => { save('pco.settings', settings); }, [settings]);

  // ---- status polling (fast while data syncs)
  const refreshStatus = useCallback(() => api.status().then(setStatus).catch(() => setStatus((s) => s)), []);
  useEffect(() => {
    if (!tabActive) return undefined;
    refreshStatus();
    const t = setInterval(refreshStatus, status?.data?.running ? 1000 : 15000);
    return () => clearInterval(t);
  }, [status?.data?.running, tabActive]);

  const loadRuns = () => { setRunsError(null); api.runs().then((r) => setRuns(r.runs)).catch(setRunsError); };
  useEffect(() => {
    loadRuns();
    api.activeEvolve().then((r) => r.job && setJob(r.job)).catch(() => {});
  }, []);

  // ---- live run polling
  const pollRef = useRef(null);
  useEffect(() => {
    if (!job || !['starting', 'running', 'paused', 'finishing'].includes(job.status)) return undefined;
    pollRef.current = setInterval(async () => {
      try {
        const j = await api.evolve(job.id);
        setJob(j);
        if (j.status === 'completed' || j.status === 'stopped') {
          setResult(j.result); loadRuns();
          setView((v) => (v === 'run' ? 'result' : v));
          notify(`Evolution finished: ${j.result.before_win_rate}% → ${j.result.after_win_rate}%`);
        } else if (j.status === 'failed') {
          setStartError(new Error(`The evolution failed: ${j.error}`));
          setView((v) => (v === 'run' ? (j.origin === 'tools' ? 'tools' : 'step5') : v));
        }
      } catch (e) {
        if (e.status === 404) { setJob(null); }
      }
    }, 1000);
    return () => clearInterval(pollRef.current);
  }, [job?.id, job?.status]);

  // ---- actions
  const openWizard = async () => {
    if (!team.pokemon.length) return;
    try { const v = await api.teamView(plainTeam(team)); setTeamState({ ...team, ...v }); save('pco.team', { ...team, ...v }); } catch (e) { notify(e.message, 'error'); }
    if (rules.length !== team.pokemon.length) setRules(emptyRules(team.pokemon.length));
    setStartError(null);
    setView('plan');
  };
  const start = async () => {
    setStarting(true); setStartError(null);
    try {
      const { quickFill: _qf, ...evoSettings } = settings;
      const j = await api.startEvolve({ team: plainTeam(team), rules, star, ...evoSettings, use_game_plan: settings.use_game_plan !== false });
      setJob(j); setView('run');
    } catch (e) { setStartError(e); }
    setStarting(false);
  };
  // Tools tab: evolve a given team (from scratch / gimmick / nemesis) without changing the current team first
  const startTools = async (t, cfg, nemesis = null, opts = {}) => {
    setStarting(true); setStartError(null);
    try {
      const { quickFill: _qf, ...evoSettings } = settings;
      const pt = plainTeam(t);
      const name = nemesis ? `${pt.name || 'Team'} vs ${nemesis.name}` : pt.name;
      const rules = emptyRules(pt.pokemon.length);
      // Favorite Pokémon mode: slot 0 is the favorite, kept (never swapped) and the star (brought every battle)
      if (opts.favorite && rules[0]) rules[0].keep = true;
      const j = await api.startEvolve({ team: { ...pt, name }, rules, star: opts.favorite ? 0 : null, ...evoSettings, ...cfg, use_game_plan: true, origin: opts.favorite ? 'favorite' : 'tools', favorite: opts.favorite || null, nemesis });
      setJob(j); setView('run');
    } catch (e) { setStartError(e); }
    setStarting(false);
  };
  const useToolTeam = (t) => {
    setFill({ added: [], skip: [] });
    setTeam({ ...t, format_id: t.format_id || formatId }, true);
    notify(`"${t.name}" is now your current team`);
  };
  const coachOpponent = async (text, name) => {
    try {
      const fmt = formatId;
      const regulation = status?.formats?.[fmt]?.showdown_format || undefined;
      let mine = '';
      if (team.pokemon.length) { try { mine = (await api.exportText(plainTeam(team))).text; } catch (e) { mine = ''; } }
      await sendTeam('coach', { name: team.name || 'My team', format: fmt.startsWith('bss') ? 'singles' : 'doubles', regulation, showdown: mine, from: 'optimizer', opponent: text, opponentName: name });
    } catch (e) { notify(`Couldn't send to the Coach: ${e.message}`, 'error'); }
  };
  const act = async (fn) => {
    setActionBusy(true);
    try { setJob(await fn(job.id)); } catch (e) { notify(e.message, 'error'); }
    setActionBusy(false);
  };
  const openRun = async (id) => {
    try { setResult(await api.run(id)); setView('result'); } catch (e) { notify(e.message, 'error'); }
  };
  const deleteRun = async (id) => {
    try { await api.deleteRun(id); loadRuns(); } catch (e) { notify(e.message, 'error'); }
  };
  const useMixedTeam = (applied) => {
    setTeam({ ...team, name: `${team.name} (your picks)`, format_id: applied.format_id || formatId, pokemon: applied.team_view || applied.team }, true);
    notify('Your mix of changes is now your current team');
    setView('home');
  };
  const applyResult = (r) => {
    const mons = r.best_team_view || r.best_team;
    setTeam({ ...team, name: `${r.team_name || team.name} (evolved)`, format_id: r.format_id || formatId, pokemon: mons }, true);
    notify('The evolved team is now your current team');
    setView('home');
  };
  const copyShowdown = async (t) => {
    try {
      const { text } = await api.exportText(plainTeam(t));
      try { await navigator.clipboard.writeText(text); notify('Copied. Paste it into Showdown\'s Import/Export.'); } catch (e) { setCopyText(text); }
    } catch (e) { notify(e.message, 'error'); }
  };
  const runAnalysis = async () => {
    setAnalysisBusy(true); setAnalysisError(null);
    try { setAnalysis(await api.analyze(plainTeam(team))); } catch (e) { setAnalysisError(e); }
    setAnalysisBusy(false);
  };
  useEffect(() => { if (view === 'analysis' && !analysis && team.pokemon.length && status?.ready) runAnalysis(); }, [view, status?.ready]);

  const active = job && ['starting', 'running', 'paused', 'finishing'].includes(job.status) ? job : null;
  const wake = useWakeLock(!!active && active.status !== 'paused');
  const navKey = WIZARD.includes(view) || view === 'run' || view === 'result' ? 'home' : view;
  const wizardBack = (i) => () => setView(i === 0 ? 'home' : WIZARD[i - 1]);
  const wizardNext = (i) => () => setView(WIZARD[i + 1]);

  let body;
  if (view === 'plan') body = <StepPlan team={team} setTeam={setPlanTeam} onBack={wizardBack(0)} onNext={wizardNext(0)} />;
  else if (view === 'step1') body = <Step1 team={team} rules={rules} setRules={setRules} setTeam={setPlanTeam} onBack={wizardBack(1)} onNext={wizardNext(1)} />;
  else if (view === 'step2') body = <Step2 team={team} rules={rules} setRules={setRules} setTeam={setPlanTeam} onBack={wizardBack(2)} onNext={wizardNext(2)} />;
  else if (view === 'step3') body = <Step3 team={team} rules={rules} setRules={setRules} onBack={wizardBack(3)} onNext={wizardNext(3)} formatId={formatId} initialOptions={initial.options} />;
  else if (view === 'step4') body = <Step4 team={team} star={star} setStar={setStar} onBack={wizardBack(4)} onNext={wizardNext(4)} />;
  else if (view === 'step5') body = <Step5 team={team} rules={rules} star={star} settings={settings} setSettings={setSettings} onBack={wizardBack(5)} onStart={start} engine={status?.engine} starting={starting} startError={startError} initialEstimate={initial.estimate} initialPlaystyle={initial.playstyle} />;
  else if (view === 'run' && job) body = <RunView job={job} wake={wake} busy={actionBusy} onPause={() => act(api.pause)} onResume={() => act(api.resume)} onStop={() => act(api.stop)} onBack={() => setView('home')} />;
  else if (view === 'result' && result) body = <ResultView result={result} onApply={applyResult} onCopy={(r) => copyShowdown({ ...team, pokemon: r.best_team })}
    onSendCoach={(r) => sendToCoach({ ...team, format_id: r.format_id || formatId, pokemon: r.best_team, game_plan: null }, `${r.team_name || team.name} (evolved)`)} onBack={() => setView('home')}
    onUseMix={useMixedTeam} onCopyText={(t) => { try { navigator.clipboard.writeText(t).then(() => notify('Copied for Showdown'), () => setCopyText(t)); } catch (e) { setCopyText(t); } }} initialApplied={initial.applied} />;
  else if (view === 'tools') body = <ToolsTab team={team} formatId={formatId} settings={settings} onEvolve={startTools} onUseTeam={useToolTeam} startBusy={starting} startError={startError}
    onSendCoach={(t) => sendToCoach({ ...t, format_id: t.format_id || formatId }, t.name)} onCoachOpp={coachOpponent} />;
  else if (view === 'builder') body = <TeamBuilder team={team} setTeam={(t) => setTeam(t)} formatId={formatId} onImport={() => setImportOpen(true)} onExport={() => copyShowdown(team)} />;
  else if (view === 'analysis') {
    body = (
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-2xl font-extrabold text-lav-950">Team analysis</h2>
          <Button kind="soft" onClick={runAnalysis} disabled={analysisBusy || !team.pokemon.length}>{analysisBusy && <Spinner />}Refresh</Button></div>
        <ErrorBox error={analysisError} onRetry={runAnalysis} />
        {!team.pokemon.length && <Card>Import or build a team first.</Card>}
        {analysisBusy && !analysis && <Card><Spinner /> Analysing…</Card>}
        {analysis && <AnalysisPanel a={analysis} />}
      </div>
    );
  } else if (view === 'play') body = <PlayTab team={team} formatId={formatId} engine={status?.engine} initialTeams={initial.metaTeams} initialState={initial.playState} initialPlaystyle={initial.playstyle} />;
  else if (view === 'meta') body = <MetaTab team={team} formatId={formatId} engine={status?.engine} initialUsage={initial.metaUsage} initialTeams={null} variety={settings.variety || 'meta'} onVariety={(v) => setSettings({ ...settings, variety: v })} />;
  else {
    body = <Home team={team} onImport={() => setImportOpen(true)} onSetup={openWizard} runs={runs} runsError={runsError} onReloadRuns={loadRuns}
      onOpenRun={openRun} onDeleteRun={deleteRun} active={active} onOpenActive={() => setView('run')} onEditTeam={() => setView('builder')}
      onSendCoach={() => sendToCoach(team, team.name)}
      fillCard={<AutoFillCard team={team} fill={fill} busy={fillBusy || !!fillTest} testing={fillTest} quick={!!settings.quickFill} onQuick={(v) => setSettings({ ...settings, quickFill: v })} niche={settings.niche || 0} onNiche={(v) => setSettings({ ...settings, niche: v })} onSwap={swapAdded} onRemove={removeAdded} onFill={() => autoFill(team)} />}
      planCard={<GamePlanCard team={team} setTeam={setPlanTeam} />} />;
  }

  return (
    <div className="opt-root">
      <header className="relative z-10 bg-lav-50/80 border-b border-lav-100">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
          <button onClick={() => setView('home')} className="flex items-center gap-2 font-black text-lav-950">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-500 text-white flex items-center justify-center text-sm">PC</span>
            <span className="hidden sm:inline">Champions Optimizer</span>
          </button>
          <nav className="order-last basis-full sm:order-none sm:basis-auto flex flex-nowrap gap-1 flex-1 min-w-0 overflow-x-auto" data-testid="opt-nav">
            {NAV.map(([k, label]) => (
              <button key={k} onClick={() => setView(k)} className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-semibold transition ${navKey === k ? 'bg-white text-violet-700 shadow-sm' : 'text-lav-700 hover:bg-white/70'}`}>{label}</button>
            ))}
          </nav>
          <select value={formatId} onChange={(e) => setTeam({ ...team, format_id: e.target.value })} disabled={!!active}
            className="ml-auto max-w-full min-w-0 rounded-full border border-lav-200 bg-white px-3 py-1.5 text-sm">
            {Object.entries(status?.formats || { vgc_regmd: { name: 'VGC Reg M-D (Doubles)' }, bss_regmd: { name: 'BSS Reg M-D (Singles)' } })
              .map(([k, f]) => <option key={k} value={k}>{f.name}{f.current ? ' · current' : ''}</option>)}
          </select>
        </div>
      </header>
      <main className="px-3 sm:px-4 py-6">
        <FormatInfo status={status} formatId={formatId} />
        <DataControls status={status} onChanged={refreshStatus} notify={notify} />
        <StatusBanners status={status} onSync={() => api.sync(true).then(refreshStatus).catch((e) => notify(e.message, 'error'))} />
        {body}
      </main>
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} formatId={formatId}
        onImported={(t) => { importAndFill({ ...t, format_id: formatId }); notify(`Imported ${t.pokemon.length} Pokémon`); }} />
      <Modal open={!!copyText} onClose={() => setCopyText(null)} title="Copy for Showdown">
        <textarea readOnly value={copyText || ''} rows={14} className="w-full font-mono text-xs rounded-2xl border border-lav-200 p-3" onFocus={(e) => e.target.select()} />
      </Modal>
      {toast && (
        <div className={`toast-lift fixed bottom-5 left-1/2 -translate-x-1/2 z-50 rounded-full px-5 py-2.5 text-sm font-semibold shadow-lg ${toast.kind === 'error' ? 'bg-rose-600 text-white' : 'bg-lav-950 text-white'}`}>{toast.msg}</div>
      )}
    </div>
  );
}
