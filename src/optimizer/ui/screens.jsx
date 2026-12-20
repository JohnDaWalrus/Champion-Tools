import React, { useEffect, useState } from 'react';
import { natureImpact, natureWithEffect } from '../lib/natureInfo.js';
import { api, fmtDate, fmtDuration, pct } from './api.js';
import { Button, Card, Empty, ErrorBox, Modal, Spinner, Sparkline, Sprite, StarIcon, TeamSprites } from './ui.jsx';
import { BringSummary, ChangeReview, SupportUsage } from './round4.jsx';
import { PlanStats } from './gameplan.jsx';
import { TierRates } from './autofill.jsx';
import { backgroundNote } from '../../shared/background';

// ---------------------------------------------------------------- home
export function Home({ team, onImport, onSetup, runs, onOpenRun, onDeleteRun, active, onOpenActive, onEditTeam, runsError, onReloadRuns, planCard = null, fillCard = null, onSendCoach = null }) {
  const has = team.pokemon.length > 0;
  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <div className="text-center pt-4">
        <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-lav-950">
          <span className="text-fuchsia-600">Evolve</span> Your Team
        </h1>
        <p className="mt-2 text-lav-700">Real Pokémon Showdown battles against the current Champions meta find the version of your team that wins most.</p>
      </div>

      {active && (
        <button onClick={onOpenActive} className="w-full rounded-3xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white p-4 flex items-center gap-4 text-left shadow-lg">
          <Spinner className="w-5 h-5" />
          <div className="flex-1">
            <div className="font-bold">An evolution is {active.status === 'paused' ? 'paused' : 'running'}</div>
            <div className="text-sm text-white/80">Generation {active.progress?.generation || 0} of {active.settings?.generations} · tap to watch</div>
          </div>
        </button>
      )}

      <div className="rounded-[2rem] bg-white/90 border border-lav-100 shadow-sm p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-lav-500">Current team</div>
            <div className="text-lg font-bold text-lav-950">{has ? team.name : 'No team yet'}</div>
          </div>
          <div className="flex gap-2">
            <Button kind="white" onClick={onImport}>Import</Button>
            {has && <Button kind="soft" onClick={onEditTeam}>Edit</Button>}
            {has && onSendCoach && <Button kind="white" onClick={onSendCoach} data-testid="send-coach">Send to Coach</Button>}
          </div>
        </div>
        {has ? (
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {team.pokemon.map((m, i) => (
              <div key={i} className="rounded-2xl bg-lav-50 p-2 flex flex-col items-center">
                <Sprite species={m.species} size={72} />
                <div className="text-xs font-semibold text-lav-900 truncate w-full text-center">{m.species}</div>
                {m.auto && <span className="mt-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold px-2" data-testid="added-badge">Added</span>}
              </div>
            ))}
          </div>
        ) : (
          <Empty>Import your team from Pokémon Showdown (paste the export text) or build one in the Team builder.</Empty>
        )}
        <Button className="w-full mt-5 !py-3.5 text-base" onClick={onSetup} disabled={!has}>Set up the evolution</Button>
      </div>
      {has && fillCard}
      {has && planCard}

      <div>
        <h2 className="text-xl font-extrabold text-lav-950 mb-3">Past evolutions</h2>
        <ErrorBox error={runsError} onRetry={onReloadRuns} />
        {!runs?.length && !runsError && <Empty>Your finished evolutions show up here.</Empty>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(runs || []).map((r) => <PastCard key={r.id} run={r} onOpen={() => onOpenRun(r.id)} onDelete={() => onDeleteRun(r.id)} />)}
        </div>
      </div>
    </div>
  );
}

export function PastCard({ run, onOpen, onDelete }) {
  const gain = run.gain ?? (run.after_win_rate - run.before_win_rate);
  return (
    <div className="group rounded-3xl bg-white border border-lav-100 shadow-sm p-4 hover:shadow-md transition cursor-pointer" onClick={onOpen} data-testid="past-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold text-lav-950 truncate">Team of {run.sprites?.[0]?.species || run.team_name}</div>
          <div className="text-xs text-lav-600">{fmtDate(run.created_at)}{run.status === 'stopped' ? ' · stopped early' : run.status === 'interrupted' ? ` · interrupted at generation ${run.generations_run} (page closed)` : ''} · {run.changes} change{run.changes === 1 ? '' : 's'}{run.game_plan ? ` · game plan${run.plan_executed_pct != null ? ` (${run.plan_executed_pct}% executed)` : ''}` : ''}{run.niche ? ` · niche picks: ${run.niche >= 2 ? 'Lots' : 'Some'}` : ''}{run.variety ? ` · opponents: ${({ meta: 'meta only', balanced: 'balanced', wild: 'wild' })[run.variety] || run.variety}` : ''}</div>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-sm font-extrabold ${gain >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
          {gain >= 0 ? '+' : ''}{gain.toFixed(1)} pts
        </span>
      </div>
      <TeamSprites mons={run.sprites} size={48} className="my-3" />
      <div className="flex items-center justify-between text-sm">
        <span className="text-lav-700">Win rate vs the current meta</span>
        <span className="font-bold text-lav-950">{run.before_win_rate ?? '—'}% → <span className="text-fuchsia-600">{run.after_win_rate ?? '—'}%</span>{run.partial ? <span className="text-[10px] font-normal text-lav-500"> live</span> : null}</span>
      </div>
      {onDelete && (
        <button className="mt-2 text-xs text-lav-400 hover:text-rose-500 opacity-0 group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); onDelete(); }}>Delete</button>
      )}
    </div>
  );
}

export function ImportModal({ open, onClose, onImported, formatId }) {
  const [text, setText] = useState('');
  const [name, setName] = useState('My Team');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [review, setReview] = useState(null); // species-list imports: the guessed sets to look over
  const go = async () => {
    setBusy(true); setError(null); setReview(null);
    try {
      const r = await api.importText(text, formatId, name);
      setWarnings(r.warnings || []);
      onImported(r.team, r.warnings || []);
      if (r.guessed) setReview({ team: r.team, guessed: r.guessed });
      else if (!(r.warnings || []).length) onClose();
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const editSets = async () => {
    if (!review) return;
    const { text: full } = await api.exportText(review.team);
    setText(full); setReview(null); setWarnings([]);
  };
  return (
    <Modal open={open} onClose={onClose} title="Import a team">
      <p className="text-sm text-lav-700 mb-3">In Pokémon Showdown open the teambuilder, choose your team, click <b>Import/Export</b> and paste the text here. Champions Stat Points (e.g. <code>EVs: 2 HP / 32 Atk / 32 Spe</code>) and classic EVs both work. You can also paste just the names, like the team preview line <code>Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine</code>, and each one gets its most-used set.</p>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Team name" className="w-full rounded-full border border-lav-200 px-4 py-2 mb-2 outline-none focus:ring-2 focus:ring-violet-300" />
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} placeholder={'Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine\n\nor a full export:\nSneasler @ White Herb\nAbility: Unburden\nEVs: 2 HP / 32 Atk / 32 Spe\nJolly Nature\n- Fake Out\n- Close Combat\n- Dire Claw\n- Protect'}
        className="w-full rounded-2xl border border-lav-200 p-3 font-mono text-xs outline-none focus:ring-2 focus:ring-violet-300" />
      <ErrorBox error={error} />
      {review && (
        <div className="mt-2 rounded-2xl bg-lav-50 border border-lav-200 p-3 text-sm" data-testid="species-review">
          <div className="font-semibold text-lav-900 mb-1">Filled in from the names. Look these over:</div>
          <div className="space-y-1.5">
            {review.team.pokemon.map((m, i) => (
              <div key={i} className="flex items-start gap-2 rounded-xl bg-white p-2 border border-lav-100">
                <Sprite species={m.species} size={40} />
                <div className="min-w-0 text-xs text-lav-800">
                  <div className="font-bold text-lav-950">{m.species}{m.item ? ` @ ${m.item}` : ''}</div>
                  <div>{m.ability} · {m.nature}{m.sp ? ' · ' + Object.entries(m.sp).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' / ') : ''}</div>
                  <div>{(m.moves || []).join(' · ')}</div>
                  <div className="text-amber-700">{review.guessed[i]?.source === 'basic legal set' ? 'Guessed set (no usage data)' : `Most-used set${review.guessed[i]?.itemPct ? ` (${review.guessed[i].itemPct}% run ${review.guessed[i].item})` : ''} · ${review.guessed[i]?.source || ''}`}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            <Button kind="soft" onClick={editSets} data-testid="edit-guessed">Edit these sets</Button>
            <Button onClick={onClose}>Use this team</Button>
          </div>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="mt-2 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3">
          <div className="font-semibold mb-1">Imported, with notes:</div>
          {warnings.map((w, i) => <div key={i}>• {w}</div>)}
        </div>
      )}
      <div className="flex justify-end gap-2 mt-4">
        <Button kind="ghost" onClick={onClose}>{warnings.length ? 'Done' : 'Cancel'}</Button>
        <Button onClick={go} disabled={busy || !text.trim()}>{busy && <Spinner />}Import</Button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- live run
export function RunView({ job, onPause, onResume, onStop, onBack, busy, wake = null }) {
  const p = job.progress || {};
  const g = p.generation || 0; const G = job.settings?.generations || p.generations || 1;
  const phase = job.status === 'paused' ? 'Paused' : job.status === 'finishing' ? 'Finishing up: measuring before and after on the same battles' : job.status === 'starting' ? 'Starting the battle engine' : 'Evolving';
  const best = p.best_team || [];
  const pctDone = job.status === 'finishing' ? 100 : Math.round((g / G) * 100);
  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <button onClick={onBack} className="text-sm font-semibold text-violet-700">← Home</button>
      </div>
      <div className="rounded-[2rem] bg-white border border-lav-100 shadow-sm p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-lav-500">{phase}</div>
            <div className="text-2xl font-extrabold text-lav-950">Generation {g} of {G}</div>
          </div>
          <div className="flex gap-2">
            {job.status === 'paused'
              ? <Button onClick={onResume} disabled={busy}>Resume</Button>
              : <Button kind="soft" onClick={onPause} disabled={busy || job.status === 'starting'}>Pause</Button>}
            <Button kind="danger" onClick={onStop} disabled={busy || job.status === 'finishing'}>Stop</Button>
          </div>
        </div>
        <div className="mt-4 h-3 rounded-full bg-lav-100 overflow-hidden">
          <div className={`h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-all ${job.status === 'finishing' ? 'animate-pulse' : ''}`} style={{ width: `${pctDone}%` }} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
          <Stat label="Best team" value={p.best_win_rate != null ? `${p.best_win_rate}%` : '—'} accent />
          <Stat label="Your original" value={p.baseline_win_rate != null ? `${p.baseline_win_rate}%` : '—'} />
          <Stat label="Battles" value={(p.battles_done || 0).toLocaleString()} sub={p.battles_per_second ? `${p.battles_per_second}/s` : ''} />
          <Stat label="Time left" value={p.eta_seconds ? `~${fmtDuration(p.eta_seconds)}` : '—'} sub={`${fmtDuration(p.elapsed_seconds || 0)} so far`} />
        </div>
        <div className="mt-3 rounded-2xl bg-lav-50 px-3 py-2 text-[11px] text-lav-600" data-testid="background-note">{backgroundNote()}{wake?.held ? ' The screen is being kept awake while this runs.' : ''}</div>
        <div className="text-[11px] text-lav-500 mt-2">Live numbers are win rates on this generation's battles, smoothed toward 50% until a team has played enough games. The final before/after is measured fairly at the end.</div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="Win rate per generation" right={<Legend />}>
          <Sparkline history={p.history} />
        </Card>
        <Card title="Current best team">
          {best.length ? <TeamSprites mons={best} size={56} names /> : <Empty>Waiting for the first generation…</Empty>}
          <div className="mt-4 text-xs font-bold uppercase tracking-wider text-lav-500">Latest changes</div>
          <div className="mt-1 max-h-48 overflow-y-auto text-sm text-lav-800 space-y-1 font-mono">
            {(p.log || []).slice().reverse().map((l, i) => <div key={i}>{l}</div>)}
            {!(p.log || []).length && <div className="text-lav-500 font-sans">No improvements found yet.</div>}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex gap-3 text-[11px] text-lav-600">
      <span className="flex items-center gap-1"><span className="w-3 h-1 bg-fuchsia-600 rounded" />best</span>
      <span className="flex items-center gap-1"><span className="w-3 h-1 bg-slate-400 rounded" />original</span>
      <span className="flex items-center gap-1"><span className="w-3 h-1 bg-violet-300 rounded" />average</span>
    </div>
  );
}

function Stat({ label, value, sub, accent }) {
  return (
    <div className="rounded-2xl bg-lav-50 p-3">
      <div className="text-xs text-lav-600">{label}</div>
      <div className={`text-2xl font-extrabold ${accent ? 'text-fuchsia-600' : 'text-lav-950'}`}>{value}</div>
      {sub && <div className="text-[11px] text-lav-500">{sub}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- results
const pts = (d) => { const v = Math.round(d * 10) / 10; return `${v >= 0 ? '+' : ''}${v} pts`; };
export function ResultView({ result, onApply, onBack, onCopy, onUseMix, onCopyText, initialApplied = null, onSendCoach = null }) {
  const [replay, setReplay] = useState(null);
  const before = result.original_team_view || result.original_team;
  const after = result.best_team_view || result.best_team;
  const gain = result.gain;
  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <button onClick={onBack} className="text-sm font-semibold text-violet-700">← Home</button>
      <div className="rounded-[2rem] bg-white border border-lav-100 shadow-sm p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-lav-500">{result.status === 'interrupted' ? `Interrupted after ${result.generations_run} generations (the page was closed)` : result.stopped_early ? `Stopped after ${result.generations_run} generations` : `Finished ${result.generations_run} generations`}</div>
            {result.favorite && !result.nemesis && result.after_win_rate != null && (() => {
              const evoBetter = (result.after_win_rate ?? 0) >= (result.before_win_rate ?? 0);
              const best = evoBetter ? result.after_win_rate : result.before_win_rate;
              return (
                <div className="mb-1 rounded-2xl bg-fuchsia-50 border border-fuchsia-200 px-3 py-2 text-fuchsia-900" data-testid="favorite-result">
                  <div className="text-lg font-black">Best we found with {result.favorite}: {best}% vs the meta</div>
                  <div className="text-xs">{evoBetter ? 'The evolved team' : 'The starting team (evolving didn\'t beat it)'}, {result.partial ? 'unfinished run, so these are live numbers, not the fair end test.' : `on the same ${result.validation_games || ''} fair-test battles for both.`} {best < 40 ? 'Honest take: it struggles against the meta.' : best < 55 ? 'Honest take: playable, around even with the meta.' : 'Honest take: it holds up well against the meta.'}</div>
                </div>
              );
            })()}
            {result.nemesis && result.nemesis.vs_team ? (
              <div data-testid="nemesis-result">
                <div className="text-2xl sm:text-3xl font-black text-lav-950">
                  Win rate vs {result.nemesis.name} {result.nemesis.vs_team.before}% → <span className="text-fuchsia-600">{result.nemesis.vs_team.after}%</span>
                </div>
                <div className="text-sm text-lav-700 mt-1">{result.nemesis.vs_meta.after < result.nemesis.vs_meta.before ? "Cost vs the meta" : "Vs the meta"}: <b>{result.nemesis.vs_meta.before}% → {result.nemesis.vs_meta.after}%</b> ({pts(result.nemesis.vs_meta.after - result.nemesis.vs_meta.before)})</div>
                <div className="text-xs text-lav-500 mt-1">Same {result.nemesis.vs_team.games} battles vs that exact team and {result.nemesis.vs_meta.games} vs the 8 meta teams for both versions. Trained against it + 3 variants{result.nemesis.keep_meta ? ' + the meta teams' : ''}.</div>
              </div>
            ) : (
            <div className="text-2xl sm:text-3xl font-black text-lav-950">
              {result.nemesis ? 'Win rate in training' : 'Win rate vs the current meta'} {result.before_win_rate}% → <span className="text-fuchsia-600">{result.after_win_rate}%</span>
            </div>
            )}
            {result.nemesis && result.nemesis.error && <div className="text-sm text-amber-700 mt-1">The final check vs that team failed: {result.nemesis.error}</div>}
            {result.nemesis ? null : result.partial ? <div className="text-sm text-amber-700 mt-1">This run didn't finish, so these are the live numbers from its last saved generation (not the fair end-of-run test). Re-test the evolved team below or run a new evolution.</div> : <div className="text-sm text-lav-600 mt-1">Measured on the same {result.validation_games} battles for both teams (fresh battles, not the ones used to evolve).</div>}
          </div>
          {(() => { const ng = result.nemesis && result.nemesis.vs_team ? Math.round((result.nemesis.vs_team.after - result.nemesis.vs_team.before) * 10) / 10 : null; return ng === null ? null : (
            <div className={`rounded-3xl px-5 py-3 text-center ${ng >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
              <div className="text-3xl font-black">{ng >= 0 ? '+' : ''}{ng} pts</div>
              <div className="text-xs font-semibold">vs that team</div>
            </div>); })()}
          {!(result.nemesis && result.nemesis.vs_team) && <div className={`rounded-3xl px-5 py-3 text-center ${gain >= 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
            <div className="text-3xl font-black">{gain >= 0 ? '+' : ''}{gain ?? 0} pts</div>
            <div className="text-xs font-semibold">{gain > 0 ? 'better' : gain === 0 ? 'no change' : 'your original was better'}</div>
          </div>}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3 mt-6">
          <div className="rounded-2xl bg-lav-50 p-3"><div className="text-xs font-semibold text-lav-600 mb-1">Before</div><TeamSprites mons={before} size={52} names /></div>
          <div className="text-center text-2xl text-lav-400">→</div>
          <div className="rounded-2xl bg-fuchsia-50 p-3"><div className="text-xs font-semibold text-fuchsia-700 mb-1">After</div><TeamSprites mons={after} size={52} names /></div>
        </div>
        <div className="flex flex-wrap gap-2 mt-5">
          {onApply && <Button onClick={() => onApply(result)}>Use the whole evolved team</Button>}
          {onCopy && <Button kind="white" onClick={() => onCopy(result)}>Copy for Showdown</Button>}
          {onSendCoach && <Button kind="white" onClick={() => onSendCoach(result)} data-testid="send-coach-evolved">Send to Coach</Button>}
        </div>
        {result.niche_report && (
          <div className="mt-3 rounded-2xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900" data-testid="niche-report">
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 mr-2">Niche picks {(result.settings?.niche ?? result.niche) >= 2 ? 'Lots' : 'Some'}</span>
            {result.niche_report.text}
          </div>
        )}
        {gain < 0 && !result.nemesis && <div className="mt-3 text-sm text-rose-600">The evolved team did worse on the fair test, so keeping your original is the better call. Try more generations or fewer limits.</div>}
      </div>

      {(result.per_tier || []).length > 0 && <TierRates tiers={result.per_tier} worst={result.worst_matchups} testid="result-tiers" />}
      <Card title="What changed">
        {result.set_checks && !(result.slot_changes || []).some((c) => (c.warnings || []).length) && <div className="text-xs text-lav-600 mb-2" data-testid="set-checks">Set checks: {result.set_checks.sets_repaired.toLocaleString()} nonsense sets were repaired during evolution (e.g. Choice items with status moves, two moves doing the same job, wrong nature). Nothing in the final team breaks those rules{(result.set_checks.locked_warnings || []).length ? ' except your locked choices' : ''}.</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(result.slot_changes || []).map((c, i) => <ChangeCard key={i} c={c} after={after[i]} star={result.star === i} />)}
        </div>
      </Card>

      {result.game_plan && (
        <div className="space-y-3" data-testid="result-plan">
          <PlanStats stats={result.plan_stats?.after} before={result.plan_stats?.before} title="Your game plan in battle (evolved team)" />
          <Card title="Game plan used">
            <ul className="list-disc pl-5 text-sm text-lav-800">{(result.game_plan.rules || []).filter((r) => r.enabled !== false).map((r) => <li key={r.id}>{r.label}</li>)}</ul>
            {(result.plan_locked || []).length > 0 && <div className="text-xs text-lav-600 mt-2">Locked by your game plan: {result.plan_locked.map((p) => p.species).join(', ')}</div>}
          </Card>
        </div>
      )}

      {result.change_list && <ChangeReview result={result} onUseTeam={onUseMix} onCopyText={onCopyText} initialApplied={initialApplied} />}

      <Card title="Against each meta team" right={<span className="text-[11px] text-lav-500">before → after win rate</span>}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(result.per_meta || []).map((m, i) => {
            const sample = (result.samples || [])[i];
            const d = m.after - m.before;
            return (
              <div key={i} className="rounded-2xl bg-lav-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-sm text-lav-950 truncate">{m.name}</div>
                  <div className="text-sm font-bold shrink-0">{m.before}% → <span className={d >= 0 ? 'text-emerald-600' : 'text-rose-600'}>{m.after}%</span></div>
                </div>
                <TeamSprites mons={m.pokemon} size={40} names className="mt-2" />
                <BringSummary bring={m.bring} doubles={(m.bring?.your_leads?.[0]?.pokemon?.length || 2) > 1} />
                {sample && sample.log?.length > 0 && (
                  <button className="mt-2 text-xs font-semibold text-violet-700" onClick={() => setReplay(sample)}>▶ Watch a battle ({sample.won ? 'won' : 'lost'}, {sample.turns} turns)</button>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <SupportUsage usage={result.support_usage} />

      <Card title="How each Pokémon did" right={<span className="text-[11px] text-lav-500">evolved team, fair test battles</span>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-lav-500"><th className="py-1">Pokémon</th><th>Brought</th><th>Win % when brought</th><th>KOs / game</th><th>Fainted</th><th>Damage / game</th></tr></thead>
            <tbody>
              {(result.pokemon_stats || []).map((s) => (
                <tr key={s.species} className="border-t border-lav-100">
                  <td className="py-1.5"><div className="flex items-center gap-2"><Sprite species={s.species} size={32} /><span className="font-semibold">{s.species}</span>{result.star != null && after[result.star]?.species === s.species && <StarIcon className="w-4 h-4 text-fuchsia-600" />}</div></td>
                  <td>{s.brought_pct}%</td><td>{s.win_rate_when_brought ?? '—'}{s.win_rate_when_brought != null ? '%' : ''}</td>
                  <td>{s.kos_per_game}</td><td>{s.faint_rate}%</td><td>{s.damage_per_game}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Evolution history" right={<Legend />}>
        <Sparkline history={result.history} />
        <div className="text-xs text-lav-600 mt-2">{(result.battles || 0).toLocaleString()} battles{result.seconds != null ? ` in ${fmtDuration(result.seconds)}` : ''}.</div>
      </Card>
      <ReplayModal battle={replay} onClose={() => setReplay(null)} />
    </div>
  );
}

export function ChangeCard({ c, after, star }) {
  const rows = [];
  if (c.species_changed) rows.push(['Pokémon', c.from, c.to]);
  ['item', 'ability'].forEach((k) => c[k] && rows.push([k[0].toUpperCase() + k.slice(1), c[k][0] || 'none', c[k][1] || 'none']));
  if (c.nature) rows.push(['Nature', natureWithEffect(c.nature[0]), natureWithEffect(c.nature[1]), c.nature[0] && c.nature[1] && !c.species_changed ? natureImpact(c.nature[0], c.nature[1]) : '']);
  if (c.sp) rows.push(['Stat Points', c.sp[0], c.sp[1]]);
  return (
    <div className={`rounded-2xl p-3 ${c.changed ? 'bg-fuchsia-50/60 border border-fuchsia-100' : 'bg-lav-50'}`}>
      <div className="flex items-center gap-2">
        <Sprite species={c.to} size={44} />
        <div className="flex-1 min-w-0">
          <div className="font-bold text-lav-950 flex items-center gap-1">{c.to}{star && <StarIcon className="w-4 h-4 text-fuchsia-600" />}</div>
          <div className="text-xs text-lav-600">{c.changed ? (c.species_changed ? `replaces ${c.from}` : 'tuned') : 'unchanged'}</div>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="mt-2 space-y-0.5 text-xs">
          {rows.map(([k, a, b, note]) => <div key={k} data-testid={k === 'Nature' ? 'nature-effect' : undefined}><span className="text-lav-500">{k}:</span> {k === 'Nature' ? <span className="text-lav-500">{a}</span> : <s className="text-lav-400">{a}</s>} → <b className="text-lav-950">{b}</b>{note ? <span className="text-lav-600"> — {note}</span> : null}</div>)}
        </div>
      )}
      {c.moves && (
        <div className="mt-1 text-xs">
          {c.moves.added.map((m) => <span key={m} className="inline-block mr-1 mb-1 rounded-full bg-emerald-100 text-emerald-700 px-2">+ {m}</span>)}
          {c.moves.removed.map((m) => <span key={m} className="inline-block mr-1 mb-1 rounded-full bg-rose-100 text-rose-600 px-2">− {m}</span>)}
        </div>
      )}
      {(c.repaired || []).length > 0 && (
        <div className="mt-1 text-[11px] text-emerald-700" data-testid="repaired">Fixed a nonsense combo: {c.repaired.join('; ')}</div>
      )}
      {(c.warnings || []).length > 0 && (
        <div className="mt-1 text-[11px] text-amber-700" data-testid="set-warning">Check: {c.warnings.join('; ')} (your locked choice, kept)</div>
      )}
      {c.species_changed && after && (
        <div className="mt-2 text-xs text-lav-700">{after.item || 'No item'} · {after.ability} · {after.nature} · {(after.moves || []).join(', ')}</div>
      )}
    </div>
  );
}

export function ReplayModal({ battle, onClose }) {
  return (
    <Modal open={!!battle} onClose={onClose} title={battle ? `Battle vs ${battle.opponent || 'meta team'}: ${battle.won ? 'won' : 'lost'}` : ''} wide>
      {battle?.error && <ErrorBox error={battle.error} />}
      <div className="font-mono text-xs leading-relaxed max-h-[65vh] overflow-y-auto bg-lav-50 rounded-2xl p-4">
        {(battle?.log || []).map((l, i) => (
          <div key={i} className={l.startsWith('---') ? 'mt-2 font-bold text-violet-700' : l.startsWith('Your') ? 'text-lav-950' : l.startsWith('  ') ? 'text-lav-600 pl-3' : 'text-fuchsia-800'}>{l}</div>
        ))}
      </div>
    </Modal>
  );
}
