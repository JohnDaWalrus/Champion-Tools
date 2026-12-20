// Tools tab (Dec 20, 2026): Build from scratch, Gimmick finder, Beat a team (Counter my nemesis), Scout a player,
// Meta trends day by day, Team card. Every number shown comes from real Showdown battles run here or from real public
// replays that were downloaded and read; nothing is estimated.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, plainTeam } from './api.js';
import { Button, Card, ErrorBox, Sprite, Spinner, TeamSprites } from './ui.jsx';

export const TOOLS = [
  ['favorite', 'Favorite Pokémon', 'Best team around the one you love'],
  ['scratch', 'Build from scratch', 'Pick a style, get a legal team, evolve it'],
  ['gimmick', 'Gimmick finder', 'Who can pull off a combo, battle-tested'],
  ['nemesis', 'Beat a team', 'Paste the team that beat you'],
  ['scout', 'Scout a player', 'Their recent public Showdown teams'],
  ['trends', 'Meta trends', 'Usage day by day (Reg M-D)'],
  ['card', 'Team card', 'Shareable picture of your team'],
];

// evolution size presets (Quick is for a first look; Normal = your Evolve settings)
const PRESETS = {
  quick: { label: 'Quick', generations: 15, population_size: 16, battles_per_eval: 12 },
  normal: { label: 'Normal', generations: 40, population_size: 24, battles_per_eval: 16 },
};

function Progress({ p, label }) {
  if (!p) return null;
  const pct = p.total ? Math.min(100, Math.round(100 * p.done / p.total)) : null;
  return (
    <div className="rounded-2xl bg-violet-50 border border-violet-200 p-3 text-sm text-violet-900" data-testid="tool-progress">
      <div className="flex items-center gap-2"><Spinner /> {label || p.step || 'Working'}{pct !== null ? ` · ${p.done}/${p.total}` : ''}</div>
      {pct !== null && <div className="mt-2 h-2 rounded-full bg-violet-100 overflow-hidden"><div className="h-full bg-violet-500" style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

/** Run a long backend call while polling labProgress(). */
function useLabCall() {
  const [prog, setProg] = useState(null);
  const run = async (fn) => {
    setProg({ done: 0, total: 0 });
    const t = setInterval(() => { api.labProgress().then((p) => setProg(p.running ? p : null)).catch(() => {}); }, 600);
    try { return await fn(); } finally { clearInterval(t); setProg(null); }
  };
  return [prog, run];
}

function EvolveControls({ onStart, busy, label = 'Evolve it', settings }) {
  const [preset, setPreset] = useState('quick');
  const [est, setEst] = useState(null);
  const cfg = preset === 'mine' ? { generations: settings.generations, population_size: settings.population_size, battles_per_eval: settings.battles_per_eval } : PRESETS[preset];
  useEffect(() => { let on = true; api.estimate(cfg).then((e) => on && setEst(e)).catch(() => {}); return () => { on = false; }; }, [preset]); // eslint-disable-line
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="text-lav-600 mr-1">Size:</span>
        {[['quick', 'Quick'], ['normal', 'Normal'], ['mine', 'My Evolve settings']].map(([k, l]) => (
          <button key={k} onClick={() => setPreset(k)} className={`rounded-full px-3 py-1 font-semibold ${preset === k ? 'bg-violet-600 text-white' : 'bg-lav-100 text-lav-800'}`}>{l}</button>
        ))}
      </div>
      {est && <div className="text-xs text-lav-600">About {est.battles?.toLocaleString()} battles{est.text ? ` · ${est.text} on this device` : ''}</div>}
      <Button onClick={() => onStart(cfg)} disabled={busy} data-testid="tool-evolve">{busy && <Spinner />}{label}</Button>
    </div>
  );
}

function SetList({ mons }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {(mons || []).map((m, i) => (
        <div key={i} className="flex items-center gap-2 rounded-2xl bg-lav-50 p-2 min-w-0">
          <Sprite species={m.species} size={40} />
          <div className="min-w-0 text-xs">
            <div className="font-bold text-lav-950 truncate">{m.species}{m.item ? <span className="font-normal text-lav-600"> @ {m.item}</span> : null}</div>
            <div className="text-lav-600 truncate">{m.ability}</div>
            <div className="text-lav-800 truncate">{(m.moves || []).join(' · ')}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

const pct = (x) => (x === null || x === undefined ? '–' : `${x}%`);

// ---------------------------------------------------------------- 11. Favorite Pokémon mode
const normName = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function Favorite({ formatId, settings, onEvolve, onUseTeam, startBusy }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(null);
  const [variant, setVariant] = useState(0);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { api.favoriteList(formatId).then(setList).catch(setErr); }, [formatId]);
  const nq = normName(q);
  const matches = useMemo(() => {
    if (!list) return [];
    if (!nq) return list.legal.slice(0, 12);
    return list.legal.filter((x) => normName(x.key).includes(nq) || normName(x.key.replace(/-Mega(-[XY])?$/, '')).includes(nq)).slice(0, 24);
  }, [list, nq]);
  const notIn = useMemo(() => (!list || nq.length < 3 ? [] : list.others.filter((n) => normName(n).startsWith(nq)).slice(0, 3)), [list, nq]);
  const build = async (key, v = 0) => {
    setPick(key); setVariant(v); setBusy(true); setErr(null);
    try { setRes(await api.favoriteBuild(key, formatId, v)); } catch (e) { setErr(e); setRes(null); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      {!res && (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a Pokémon (e.g. Garchomp)" data-testid="fav-search"
            className="w-full rounded-2xl border border-lav-200 bg-white px-4 py-3 text-base text-lav-950" />
          {!list && !err && <div className="text-sm text-lav-600"><Spinner /> Loading the Pokémon list…</div>}
          {notIn.length > 0 && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900" data-testid="fav-not-in">
              {notIn.join(', ')} {notIn.length > 1 ? "aren't" : "isn't"} in Pokémon Champions yet, so {notIn.length > 1 ? 'they' : 'it'} can't be used in this regulation. If {notIn.length > 1 ? 'they get' : 'it gets'} added, this will work for {notIn.length > 1 ? 'them' : 'it'} too.
            </div>
          )}
          {list && nq && !matches.length && !notIn.length && <div className="text-sm text-lav-600">No legal Pokémon match “{q}”.</div>}
          <div className="grid grid-cols-2 gap-2" data-testid="fav-list">
            {matches.map((x) => (
              <button key={x.key} onClick={() => build(x.key, 0)} disabled={busy}
                className="flex items-center gap-2 rounded-2xl border border-lav-200 bg-white p-2 text-left min-h-[52px] min-w-0">
                <Sprite species={x.key} size={36} />
                <div className="min-w-0"><div className="text-sm font-bold text-lav-950 truncate">{x.key}</div><div className="text-[11px] text-lav-600">{x.mega ? `Mega · species on ${x.usage}% of teams` : x.usage ? `on ${x.usage}% of teams` : 'rarely used'}</div></div>
              </button>
            ))}
          </div>
          {!nq && list && <div className="text-xs text-lav-500">Showing the most-used first. {list.legal.length} Pokémon are legal in this regulation.</div>}
        </>
      )}
      {busy && <Progress p={{ done: 0, total: 0 }} label={`Building a team around ${pick}`} />}
      <ErrorBox error={err} />
      {res && (
        <Card data-testid="fav-result">
          <div className="text-xs font-bold uppercase tracking-wider text-lav-500">Starting team around {res.favorite}</div>
          <TeamSprites mons={res.team.pokemon} size={48} names className="mt-1" />
          {(res.errors || []).length > 0 && <div className="text-sm text-rose-600 mt-2">{res.errors.join(' ')}</div>}
          <div className="mt-3">
            <EvolveControls settings={settings} busy={startBusy} label={`Find the best ${res.favorite} team`} onStart={(cfg) => onEvolve(res.team, cfg, null, { favorite: res.favorite })} />
          </div>
          <div className="text-xs text-lav-600 mt-2">{res.favorite} stays on the team and is brought to every battle. Everything else can change. The result shows the real win rate vs the meta.</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button kind="white" onClick={() => build(pick, variant + 1)} disabled={busy}>Try another start</Button>
            <Button kind="white" onClick={() => onUseTeam(res.team)}>Use as my team</Button>
            <Button kind="white" onClick={() => { setRes(null); setPick(null); }}>Pick a different Pokémon</Button>
          </div>
          <div className="mt-3 text-sm text-lav-800 space-y-1">
            {res.core.map((c, i) => <div key={i}><b>{c.species}</b>: {c.why}</div>)}
            {(res.added || []).length > 0 && <div className="text-xs text-lav-600">Rest filled with what ladder players pair with them: {res.added.map((a) => a.species).join(', ')}.</div>}
            {res.plan_text && <div className="text-xs text-lav-600">Game plan used in battles: “{res.plan_text}”</div>}
          </div>
          <div className="text-xs text-lav-500 mt-2">No win rate yet: it hasn't battled.</div>
          <details className="mt-2"><summary className="text-xs font-semibold text-violet-700">Sets</summary><div className="mt-2"><SetList mons={res.team.pokemon} /></div></details>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 1. Build from scratch
function Scratch({ formatId, settings, onEvolve, onUseTeam, startBusy }) {
  const [styles, setStyles] = useState([]);
  const [style, setStyle] = useState(null);
  const [text, setText] = useState('');
  const [variant, setVariant] = useState(0);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useEffect(() => { api.labsStyles().then((r) => setStyles(r.styles)).catch(setErr); }, []);
  const build = async (st = style, v = 0) => {
    if (!st) return;
    setBusy(true); setErr(null); setVariant(v);
    try { setRes(await api.scratchBuild(st, formatId, text, v)); } catch (e) { setErr(e); setRes(null); }
    setBusy(false);
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2" data-testid="style-picker">
        {styles.map((s) => (
          <button key={s.id} onClick={() => { setStyle(s.id); setRes(null); if (s.id !== 'gimmick') build(s.id, 0); }}
            className={`rounded-2xl border p-2 text-left ${style === s.id ? 'border-violet-500 bg-violet-50' : 'border-lav-200 bg-white'}`}>
            <div className="text-sm font-bold text-lav-950">{s.label}</div>
            <div className="text-[11px] leading-tight text-lav-600">{s.blurb}</div>
          </button>
        ))}
      </div>
      {style === 'gimmick' && (
        <div className="space-y-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} className="w-full rounded-2xl border border-lav-200 p-3 text-sm" data-testid="scratch-text"
            placeholder="e.g. Mega Hawlucha gives No Guard to Excadrill with Entrainment, then Excadrill uses Fissure" />
          <Button onClick={() => build('gimmick', 0)} disabled={busy || !text.trim()}>{busy && <Spinner />}Build it</Button>
        </div>
      )}
      {busy && <Progress p={{ done: 0, total: 0 }} label="Building a legal team" />}
      <ErrorBox error={err} />
      {res && (
        <Card data-testid="scratch-result">
          <div className="text-xs font-bold uppercase tracking-wider text-lav-500">Starting team · legal for Reg M-D</div>
          <TeamSprites mons={res.team.pokemon} size={48} names className="mt-1" />
          {(res.errors || []).length > 0 && <div className="text-sm text-rose-600 mt-2">{res.errors.join(' ')}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <EvolveControls settings={settings} busy={startBusy} label="Evolve it" onStart={(cfg) => onEvolve(res.team, cfg)} />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button kind="white" onClick={() => build(style, variant + 1)} disabled={busy}>Try another</Button>
            <Button kind="white" onClick={() => onUseTeam(res.team)}>Use as my team</Button>
          </div>
          <div className="mt-3 text-sm text-lav-800 space-y-1">
            {res.core.map((c, i) => <div key={i}><b>{c.species}</b>: {c.why}</div>)}
            {(res.added || []).length > 0 && <div className="text-xs text-lav-600">Rest filled with what ladder players pair with them: {res.added.map((a) => a.species).join(', ')}.</div>}
            {res.plan_text && <div className="text-xs text-lav-600">Game plan used in battles: “{res.plan_text}”</div>}
            {(res.notes || []).map((n, i) => <div key={i} className="text-xs text-amber-700">{n}</div>)}
          </div>
          <div className="text-xs text-lav-500 mt-2">No win rate yet: it hasn't battled. Evolve it to test and improve it against the meta.</div>
          <details className="mt-2"><summary className="text-xs font-semibold text-violet-700">Sets</summary><div className="mt-2"><SetList mons={res.team.pokemon} /></div></details>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 2. Gimmick finder
const COMBO_EXAMPLES = ['Entrainment + No Guard', 'Decorate + Protect', 'Beat Up + Justified', 'Follow Me + Belly Drum'];
function Gimmick({ formatId, settings, onEvolve, onUseTeam, onSendCoach, startBusy }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState(null);
  const [picked, setPicked] = useState([0, 1, 2]);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [prog, runLab] = useLabCall();
  const find = async (t = text) => {
    setBusy(true); setErr(null); setRes(null); setFound(null);
    try { const f = await api.gimmickFind(t, formatId); if (f.error) setErr(new Error(f.error)); else { setFound(f); setPicked(f.pairs.slice(0, 3).map((p) => p.index)); } } catch (e) { setErr(e); }
    setBusy(false);
  };
  const test = async () => {
    setErr(null); setRes(null);
    try { setRes(await runLab(() => api.gimmickTest(text, formatId, picked, 3))); } catch (e) { setErr(e); }
  };
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} placeholder="Move / ability combo, e.g. Entrainment + No Guard"
          className="min-w-0 flex-1 rounded-full border border-lav-200 px-4 py-2 text-sm" data-testid="gimmick-input" />
        <Button onClick={() => find()} disabled={busy || !text.trim()}>{busy && <Spinner />}Find</Button>
      </div>
      {!found && !res && <div className="flex flex-wrap gap-1">{COMBO_EXAMPLES.map((x) => <button key={x} onClick={() => { setText(x); find(x); }} className="rounded-full bg-lav-100 px-3 py-1 text-xs font-semibold text-lav-800">{x}</button>)}</div>}
      <ErrorBox error={err} />
      <Progress p={prog} label="Battling the 8 meta teams, with and without the combo plan" />
      {res && (
        <div className="space-y-3" data-testid="gimmick-results">
          {res.results.map((r, i) => (
            <Card key={i}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-lav-950">{r.a.replace(/-Mega.*/, ' (Mega)')}{r.b ? ` + ${r.b}` : ''}</div>
                  <div className="text-2xl font-black text-lav-950">{pct(r.win_rate)} <span className="text-sm font-semibold text-lav-600">win rate going for the combo</span></div>
                  <div className="text-sm text-lav-700">Combo fully fired in <b>{pct(r.executed_pct)}</b> of {r.games} battles · playing normally (no plan): <b>{pct(r.win_rate_free)}</b></div>
                </div>
              </div>
              <TeamSprites mons={r.team.pokemon} size={40} className="mt-2" />
              <div className="mt-2 text-xs text-lav-700 space-y-0.5">
                {r.rules.map((x, k) => <div key={k}>{x.label}: <b>{pct(x.landed_pct)}</b></div>)}
                {r.win_rate_executed !== null && <div>Win rate when it fired: {pct(r.win_rate_executed)} · when it didn't: {pct(r.win_rate_not_executed)}</div>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button kind="white" onClick={() => onUseTeam(r.team)}>Use as my team</Button>
                <Button kind="white" onClick={() => onSendCoach(r.team)}>Send to Coach</Button>
              </div>
              <div className="mt-2"><EvolveControls settings={settings} busy={startBusy} label="Evolve it (keeps the combo)" onStart={(cfg) => onEvolve(r.team, cfg)} /></div>
              <details className="mt-2"><summary className="text-xs font-semibold text-violet-700">Sets and plan</summary><div className="mt-2 space-y-2"><div className="text-xs text-lav-600">Plan: “{r.plan_text}”</div><SetList mons={r.team.pokemon} /></div></details>
            </Card>
          ))}
          <div className="text-xs text-lav-500">{res.per_meta_team} battles vs each of the {res.meta_teams} meta teams per version, same battles for both. Small samples: a few points either way is noise.</div>
        </div>
      )}
      {found && !res && !prog && (
        <div className="space-y-3" data-testid="gimmick-found">
          {found.pairs.length > 0 && (
            <Card title="Best pairings to test">
              <div className="space-y-1">
                {found.pairs.map((p) => (
                  <label key={p.index} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={picked.includes(p.index)} onChange={() => setPicked(picked.includes(p.index) ? picked.filter((x) => x !== p.index) : [...picked, p.index].slice(-4))} />
                    <Sprite species={p.a.species} size={28} />{p.b && <Sprite species={p.b.species} size={28} />}
                    <span className="truncate">{p.a.species}{p.b ? ` + ${p.b.species}` : ''}</span>
                  </label>
                ))}
              </div>
              <Button className="mt-3" onClick={test} disabled={!picked.length} data-testid="gimmick-test">Battle-test {picked.length} (up to 4)</Button>
            </Card>
          )}
          {found.roles.map((r, i) => (
            <Card key={i} title={`${r.count} can: ${r.label}`}>
              <div className="flex flex-wrap gap-1">
                {r.pokemon.slice(0, 40).map((m) => <div key={m.key} className="flex w-16 flex-col items-center"><Sprite species={m.species} size={36} /><div className="w-full truncate text-center text-[10px] text-lav-700">{m.species}</div></div>)}
              </div>
              {r.count > 40 && <div className="text-xs text-lav-500 mt-1">+{r.count - 40} more</div>}
            </Card>
          ))}
          {found.unknown && found.unknown.length > 0 && <div className="text-xs text-amber-700">Didn't recognise: {[].concat(found.unknown).join(', ')}</div>}
          <div className="text-xs text-lav-500">From the bundled Champions learnsets and abilities (Reg M-D legal Pokémon only).</div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 3. Beat a team (Counter my nemesis)
function Nemesis({ team, formatId, settings, onEvolve, startBusy, preset }) {
  const [text, setText] = useState(preset?.text || '');
  const [name, setName] = useState(preset?.name || '');
  const [prep, setPrep] = useState(null);
  const [mode, setMode] = useState('tweak');
  const [keepMeta, setKeepMeta] = useState(true);
  const [screen, setScreen] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [prog, runLab] = useLabCall();
  const read = async (t = text) => {
    setBusy(true); setErr(null); setPrep(null); setScreen(null);
    try { setPrep(await api.nemesisPrep(t, formatId, name || 'The team that beat you')); } catch (e) { setErr(e); }
    setBusy(false);
  };
  useEffect(() => { if (preset?.text) read(preset.text); }, [preset?.key]); // eslint-disable-line
  const nem = prep ? { name: name || 'The team that beat you', pokemon: prep.team.pokemon, variants: prep.variants, keep_meta: keepMeta, mode } : null;
  const doScreen = async () => {
    setErr(null);
    try { setScreen(await runLab(() => api.nemesisScreen(nem, formatId, team.pokemon.length >= 4 ? plainTeam(team) : null, 2))); } catch (e) { setErr(e); }
  };
  const mine = team.pokemon.length >= 4;
  return (
    <div className="space-y-3">
      {!prep && (
        <>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="w-full rounded-2xl border border-lav-200 p-3 text-sm" data-testid="nemesis-text"
            placeholder={'Paste their team: Showdown export, or the team preview line\nPelipper / Basculegion / Archaludon / Rillaboom / Sneasler / Kingambit'} />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name it (optional), e.g. Rain guy" className="w-full rounded-full border border-lav-200 px-4 py-2 text-sm" />
          <Button onClick={() => read()} disabled={busy || !text.trim()} data-testid="nemesis-read">{busy && <Spinner />}Read their team</Button>
        </>
      )}
      <ErrorBox error={err} />
      {prep && (
        <Card>
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold text-lav-950">{name || 'The team that beat you'}</div>
            <button className="text-xs font-semibold text-violet-700" onClick={() => { setPrep(null); setScreen(null); }}>Change</button>
          </div>
          <TeamSprites mons={prep.team.pokemon} size={44} names className="mt-1" />
          {prep.guessed && <div className="text-xs text-lav-600 mt-1">Only species were pasted, so their sets are the most common ladder sets.</div>}
          {(prep.warnings || []).length > 0 && <div className="text-xs text-amber-700 mt-1">{prep.warnings.slice(0, 3).join(' · ')}</div>}
          <div className="text-xs text-lav-600 mt-1">Also trains against 3 variants of it (other common items/moves), so the fix isn't tuned to one exact set.</div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => setMode('tweak')} className={`rounded-2xl border p-2 text-left text-sm ${mode === 'tweak' ? 'border-violet-500 bg-violet-50' : 'border-lav-200'}`}><b>Tweak my team</b><div className="text-[11px] text-lav-600">{mine ? team.name : 'Import a team first'}</div></button>
            <button onClick={() => setMode('new')} className={`rounded-2xl border p-2 text-left text-sm ${mode === 'new' ? 'border-violet-500 bg-violet-50' : 'border-lav-200'}`}><b>Build a new team</b><div className="text-[11px] text-lav-600">to beat it</div></button>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={keepMeta} onChange={(e) => setKeepMeta(e.target.checked)} /> Also keep it strong vs the meta</label>
          {mode === 'tweak' && (
            <div className="mt-3">{mine ? <EvolveControls settings={settings} busy={startBusy} label="Evolve my team vs it" onStart={(cfg) => onEvolve(team, cfg, nem)} /> : <div className="text-sm text-rose-600">Import or build your team first (Evolve tab), or pick Build a new team.</div>}</div>
          )}
          {mode === 'new' && !screen && <Button className="mt-3" onClick={doScreen} disabled={!!prog} data-testid="nemesis-screen">Find a starting team</Button>}
        </Card>
      )}
      <Progress p={prog} label="Trying 40+ starting teams against it" />
      {screen && mode === 'new' && (
        <Card title="Best starting teams vs it" data-testid="nemesis-screen-results">
          <div className="text-xs text-lav-500 mb-2">{screen.games_each} battles each vs it and its variants: a quick screen, so pick one and evolve it for the real test.</div>
          <div className="space-y-2">
            {screen.results.slice(0, 5).map((r, i) => (
              <div key={i} className="rounded-2xl bg-lav-50 p-2">
                <div className="flex items-center justify-between gap-2 text-sm"><span className="font-semibold truncate">{r.name}</span><span className="font-black">{pct(r.win_rate)}</span></div>
                <TeamSprites mons={r.team.pokemon} size={34} className="mt-1" />
                <div className="mt-2"><EvolveControls settings={settings} busy={startBusy} label="Evolve this one vs it" onStart={(cfg) => onEvolve(r.team, cfg, nem)} /></div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 4. Scout a player
const fmtDate = (unix) => { try { return new Date(unix * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; } };
function Scout({ onCounter, onCoachOpp }) {
  const [user, setUser] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  const [prog, runLab] = useLabCall();
  const go = async () => {
    setErr(null); setRes(null);
    try { setRes(await runLab(() => api.scout(user.trim(), { maxReplays: 30 }))); } catch (e) { setErr(e); }
  };
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input value={user} onChange={(e) => setUser(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && user.trim() && go()} placeholder="Showdown username" autoCapitalize="none" autoCorrect="off"
          className="min-w-0 flex-1 rounded-full border border-lav-200 px-4 py-2 text-sm" data-testid="scout-input" />
        <Button onClick={go} disabled={!!prog || !user.trim()} data-testid="scout-go">Scout</Button>
      </div>
      <Progress p={prog} label="Reading their public replays" />
      <ErrorBox error={err} onRetry={user.trim() ? go : null} />
      {res && (
        <div className="space-y-3" data-testid="scout-results">
          <Card>
            <div className="text-2xl font-black text-lav-950">{res.wins}W – {res.losses}L</div>
            <div className="text-sm text-lav-700">{res.read} public Champions replays read{res.found > res.read ? ` (of ${res.found} found)` : ''}{res.oldest ? ` · ${fmtDate(res.oldest)} – ${fmtDate(res.newest)}` : ''}</div>
            {res.megas.length > 0 && <div className="text-sm text-lav-700 mt-1">Megas: {res.megas.slice(0, 4).map((m) => `${m.name} ×${m.n}`).join(', ')}</div>}
            {res.leads.length > 0 && <div className="text-sm text-lav-700">Top leads: {res.leads.slice(0, 3).map((m) => `${m.name} ×${m.n}`).join(' · ')}</div>}
            <div className="text-xs text-lav-500 mt-2">Only public, saved replays show up. Private or unsaved battles aren't visible to anyone.</div>
            {res.read === 0 && <div className="text-sm text-amber-700 mt-2">No public Champions replays for that name.</div>}
            {res.failed > 0 && <div className="text-xs text-amber-700">{res.failed} replay{res.failed === 1 ? '' : 's'} couldn't be read{res.rate_limited ? ' (Showdown is rate-limiting; try again in a few minutes)' : ''}.</div>}
          </Card>
          {res.teams.map((t, i) => (
            <Card key={i}>
              <div className="flex items-center justify-between gap-2 text-sm"><b>Used {t.count}×</b><span className="text-lav-700">{t.wins}W – {t.losses}L</span></div>
              <TeamSprites mons={t.sprites} size={42} names className="mt-1" />
              {t.leads.length > 0 && <div className="text-xs text-lav-700 mt-1">Leads: {t.leads.slice(0, 2).map((l) => `${l.name} ×${l.n}`).join(' · ')}</div>}
              {t.megas.length > 0 && <div className="text-xs text-lav-700">Mega: {t.megas.map((l) => `${l.name} ×${l.n}`).join(', ')}</div>}
              <div className="text-xs text-lav-600">{t.sets ? 'Full sets known (open team sheet)' : 'Species only (sets will be the common ladder sets)'}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button kind="white" onClick={() => onCounter(t.showdown, `${res.user}'s team`)} data-testid="scout-counter">Beat this team</Button>
                <Button kind="white" onClick={() => onCoachOpp(t.showdown, `${res.user}'s team`)} data-testid="scout-coach">Load in Coach as opponent</Button>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {t.games.slice(0, 6).map((g) => <a key={g.id} href={g.url} target="_blank" rel="noreferrer" className="font-semibold text-violet-700 underline">{fmtDate(g.uploadtime)} {g.result === 'win' ? 'W' : g.result === 'loss' ? 'L' : '–'}</a>)}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 5. Meta trends, day by day
function LineChart({ series, height = 150 }) {
  const w = 340; const pad = 26;
  const max = Math.max(5, ...series.map((p) => p.pct));
  const x = (i) => pad + (series.length <= 1 ? 0 : (i * (w - pad - 8)) / (series.length - 1));
  const y = (v) => height - 18 - (v / max) * (height - 30);
  const path = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ maxWidth: '100%' }} role="img" aria-label="Daily usage chart">
      {[0, max / 2, max].map((v, i) => <g key={i}><line x1={pad} x2={w - 4} y1={y(v)} y2={y(v)} stroke="#e9e4fb" /><text x={2} y={y(v) + 3} fontSize="9" fill="#7c6fa8">{Math.round(v)}%</text></g>)}
      <path d={path} fill="none" stroke="#7c3aed" strokeWidth="2" />
      {series.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.pct)} r="3" fill={p.thin ? '#fff' : '#7c3aed'} stroke="#7c3aed" strokeWidth="1.5"><title>{`${p.day}: ${p.pct}% (${p.n} of ${p.teams} teams)`}</title></circle>)}
      {series.length > 0 && <><text x={pad} y={height - 4} fontSize="9" fill="#7c6fa8">{series[0].day.slice(5)}</text><text x={w - 4} y={height - 4} fontSize="9" fill="#7c6fa8" textAnchor="end">{series[series.length - 1].day.slice(5)}</text></>}
    </svg>
  );
}
function Trends() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState(null);
  const [prog, runLab] = useLabCall();
  const load = async (fetchMissing = false) => {
    setErr(null);
    try { const r = await (fetchMissing ? runLab(() => api.trends({ fetchMissing: true, maxDays: 4 })) : api.trends({})); setData(r); } catch (e) { setErr(e); }
  };
  useEffect(() => { load(false); }, []);
  if (!data && !err) return <Progress p={{ done: 0, total: 0 }} label="Loading daily usage" />;
  const s = sel && data ? data.series[sel] : null;
  const last = data && data.days.length ? data.days[data.days.length - 1] : null;
  const latestPct = (sp) => { const ser = data.series[sp]; return ser ? ser[ser.length - 1].pct : 0; };
  return (
    <div className="space-y-3" data-testid="trends">
      <ErrorBox error={err} onRetry={() => load(false)} />
      {data && (
        <>
          {s ? (
            <Card>
              <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><Sprite species={sel} size={36} /><b className="text-lav-950">{sel}</b></div><button className="text-xs font-semibold text-violet-700" onClick={() => setSel(null)}>Close</button></div>
              <LineChart series={s} />
              <div className="text-xs text-lav-600">Share of teams that had it, each day. Hollow dots = thin sample (under 60 teams).</div>
              <div className="mt-2 max-h-40 overflow-y-auto text-xs text-lav-700">{[...s].reverse().map((p) => <div key={p.day} className="flex justify-between"><span>{p.day}{p.thin ? ' (thin)' : ''}</span><span>{p.pct}% · {p.n}/{p.teams} teams</span></div>)}</div>
            </Card>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Card className="!p-3"><div className="text-xs font-bold text-emerald-700 mb-1">Rising</div>{data.rising.slice(0, 5).map((m) => <button key={m.species} onClick={() => setSel(m.species)} className="flex w-full items-center justify-between gap-1 text-xs"><span className="truncate">{m.species}</span><b className="text-emerald-700">+{m.change}</b></button>)}{!data.rising.length && <div className="text-xs text-lav-500">Not enough days yet</div>}</Card>
              <Card className="!p-3"><div className="text-xs font-bold text-rose-700 mb-1">Falling</div>{data.falling.slice(0, 5).map((m) => <button key={m.species} onClick={() => setSel(m.species)} className="flex w-full items-center justify-between gap-1 text-xs"><span className="truncate">{m.species}</span><b className="text-rose-700">{m.change}</b></button>)}{!data.falling.length && <div className="text-xs text-lav-500">Not enough days yet</div>}</Card>
            </div>
          )}
          <div className="text-xs text-lav-600">Rising/falling: last {data.window.recent.length} days ({data.window.recent.map((d) => d.slice(5)).join(', ')}) vs the {data.window.prior.length} before, in points of usage. Tap a Pokémon for its daily chart.</div>
          <Progress p={prog} label="Reading recent replays" />
          <div className="flex flex-wrap items-center gap-2">
            <Button kind="soft" onClick={() => load(true)} disabled={!!prog} data-testid="trends-update">Add the latest days</Button>
            <span className="text-xs text-lav-600">{data.days.length} days · latest {last ? `${last.day} (${last.teams} teams${last.complete ? '' : ', day not over'})` : '–'}</span>
          </div>
          {(data.errors || []).length > 0 && <div className="text-xs text-amber-700">{data.errors.join(' · ')}</div>}
          <Card title={`Usage on ${last ? last.day : '–'}`}>
            <div className="grid grid-cols-1 gap-1">
              {[...data.overall].sort((a, b) => latestPct(b.species) - latestPct(a.species)).slice(0, 30).map((m) => {
                const v = latestPct(m.species);
                return (
                  <button key={m.species} onClick={() => setSel(m.species)} className="flex items-center gap-2 text-left text-xs">
                    <Sprite species={m.species} size={24} /><span className="w-28 truncate">{m.species}</span>
                    <span className="h-2 flex-1 rounded-full bg-lav-100 overflow-hidden"><span className="block h-full bg-violet-400" style={{ width: `${Math.min(100, v)}%` }} /></span>
                    <b className="w-12 text-right">{v}%</b>
                  </button>
                );
              })}
            </div>
          </Card>
          <Card title="Sample size per day">
            <div className="grid grid-cols-2 gap-x-4 text-xs text-lav-700">{[...data.days].reverse().map((d) => <div key={d.day} className="flex justify-between"><span>{d.day}</span><span className={d.thin ? 'text-amber-700 font-semibold' : ''}>{d.teams} teams{d.thin ? ' · thin' : ''}{d.complete ? '' : ' · so far'}</span></div>)}</div>
            <div className="text-xs text-lav-500 mt-2">From public, rated Reg M-D replays on Pokémon Showdown, sampled across each day (US Eastern) — about {Math.round((data.days[0] || {}).teams / 2) || 80} games a day, not every game. A few points of change can be noise. Smogon's monthly stats can't be read from a web page (no CORS), so they aren't used here.</div>
          </Card>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 6. Team card (canvas PNG)
const ART = (num) => [`https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${num}.png`, `https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/pokemon/${num}.png`];
function loadImg(urls) {
  return new Promise((resolve) => {
    const tryAt = (i) => {
      if (i >= urls.length) { resolve(null); return; }
      const img = new Image(); img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => { img.src = ''; tryAt(i + 1); }, 8000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); tryAt(i + 1); };
      img.src = urls[i];
    };
    tryAt(0);
  });
}
const cardName = (m) => { const mm = /^(.*)-Mega(?:-([XYZ]))?$/.exec(m.species); if (mm) return `${mm[1]} (Mega${mm[2] ? ' ' + mm[2] : ''})`; return m.species + (m.mega ? ' (Mega)' : ''); };
async function drawCard(card, showRate) {
  const W = 1080; const H = 1350; const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#f5f3ff'); bg.addColorStop(1, '#fae8ff');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.fillStyle = '#2e1065'; g.font = 'bold 64px system-ui, -apple-system, Segoe UI, sans-serif'; g.textBaseline = 'top';
  const title = (card.name || 'My Team').slice(0, 28); g.fillText(title, 60, 60);
  g.fillStyle = '#6d28d9'; g.font = '600 34px system-ui, -apple-system, Segoe UI, sans-serif'; g.fillText(`Pokémon Champions · ${card.format}`, 60, 140);
  if (showRate && card.measured) {
    g.fillStyle = '#a21caf'; g.font = 'bold 40px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText(`${card.measured.win_rate}% win rate ${card.measured.what.replace(' in an evolution test', '')} (${card.measured.games} sim battles)`, 60, 192);
  }
  const imgs = await Promise.all(card.pokemon.map((m) => (m.num || m.base_num ? loadImg(ART(m.num || m.base_num)) : Promise.resolve(null))));
  const cw = 450; const ch = 300; const x0 = 60; const y0 = 255; const gap = 60;
  card.pokemon.forEach((m, i) => {
    const x = x0 + (i % 2) * (cw + gap); const y = y0 + Math.floor(i / 2) * (ch + 28);
    g.fillStyle = '#ffffff'; g.beginPath(); g.roundRect ? g.roundRect(x, y, cw, ch, 36) : g.rect(x, y, cw, ch); g.fill();
    const img = imgs[i];
    if (img) { const s = 190; g.drawImage(img, x + (cw - s) / 2, y + 10, s, s); } else {
      g.fillStyle = '#ede9fe'; g.beginPath(); g.arc(x + cw / 2, y + 105, 85, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#5b21b6'; g.font = 'bold 72px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(m.species.slice(0, 2).toUpperCase(), x + cw / 2, y + 70); g.textAlign = 'left';
    }
    g.textAlign = 'center'; g.fillStyle = '#1e1b4b'; g.font = 'bold 38px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText(cardName(m), x + cw / 2, y + 205, cw - 30);
    g.fillStyle = '#6b21a8'; g.font = '500 30px system-ui, -apple-system, Segoe UI, sans-serif';
    g.fillText(m.item || 'No item', x + cw / 2, y + 252, cw - 30); g.textAlign = 'left';
  });
  g.fillStyle = '#7c6fa8'; g.font = '500 26px system-ui, sans-serif'; g.fillText('Made with Champion Tools · johndawalrus.github.io/Champion-Tools', 60, H - 56);
  return { canvas: c, missing: imgs.filter((x) => !x).length };
}
function TeamCard({ team }) {
  const [card, setCard] = useState(null);
  const [url, setUrl] = useState(null);
  const [blob, setBlob] = useState(null);
  const [showRate, setShowRate] = useState(true);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(0);
  useEffect(() => {
    if (!team.pokemon.length) return;
    api.teamCard(plainTeam(team)).then(setCard).catch(setErr);
  }, [team]);
  useEffect(() => {
    if (!card) return undefined;
    let on = true; setBusy(true);
    drawCard(card, showRate).then(({ canvas, missing: miss }) => {
      if (!on) return;
      setMissing(miss);
      canvas.toBlob((b) => { if (!on || !b) return; setBlob(b); setUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(b); }); setBusy(false); }, 'image/png');
    }).catch((e) => { setErr(e); setBusy(false); });
    return () => { on = false; };
  }, [card, showRate]);
  if (!team.pokemon.length) return <div className="text-sm text-lav-700">Import or build your team first (Evolve tab), then come back here.</div>;
  const fileName = `${(team.name || 'team').replace(/[^\w\- ]+/g, '').trim() || 'team'}.png`;
  const share = async () => {
    if (!blob) return;
    const file = new File([blob], fileName, { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: team.name }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = url; a.download = fileName; a.click();
  };
  return (
    <div className="space-y-3" data-testid="team-card">
      <ErrorBox error={err} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={share} disabled={!blob} data-testid="card-share">Share / save image</Button>
        <a href={url || undefined} download={fileName} className={`inline-flex items-center rounded-full border border-lav-200 bg-white px-5 py-2.5 text-sm font-semibold text-lav-900 ${url ? '' : 'pointer-events-none opacity-40'}`}>Download PNG</a>
      </div>
      {card && (card.measured
        ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showRate} onChange={(e) => setShowRate(e.target.checked)} /> Show win rate ({card.measured.win_rate}% in {card.measured.games} sim battles, {fmtDate(card.measured.at)})</label>
        : <div className="text-xs text-lav-600">No win rate on the card: this exact team (same Pokémon and items) hasn't been measured in an evolution yet.</div>)}
      {busy && <Progress p={{ done: 0, total: 0 }} label="Drawing the card" />}
      {url && <img src={url} alt="Team card" className="w-full max-w-sm rounded-2xl border border-lav-100 shadow-sm" data-testid="card-img" />}
      {missing > 0 && <div className="text-xs text-amber-700">{missing} picture{missing === 1 ? '' : 's'} couldn't load, so initials are used instead.</div>}
      <div className="text-xs text-lav-500">Pictures: PokéAPI official artwork (Mega forms use the base Pokémon's art).</div>
    </div>
  );
}

// ---------------------------------------------------------------- the tab
export function ToolsTab({ team, formatId, settings, onEvolve, onUseTeam, onSendCoach, onCoachOpp, startBusy, startError, initialTool = null }) {
  const [tool, setTool] = useState(initialTool);
  const [nemPreset, setNemPreset] = useState(null);
  const topRef = useRef(null);
  useEffect(() => { if (topRef.current && topRef.current.scrollIntoView) window.scrollTo({ top: 0 }); }, [tool]);
  const counter = (text, name) => { setNemPreset({ text, name, key: Date.now() }); setTool('nemesis'); };
  const cur = TOOLS.find((t) => t[0] === tool);
  return (
    <div className="max-w-3xl mx-auto space-y-3" ref={topRef} data-testid="tools-tab">
      {!tool && (
        <div className="grid grid-cols-2 gap-2">
          {TOOLS.map(([k, l, d]) => (
            <button key={k} onClick={() => setTool(k)} data-testid={`tool-${k}`} className="rounded-3xl border border-lav-100 bg-white p-3 text-left shadow-sm hover:border-violet-300">
              <div className="text-sm font-black text-lav-950">{l}</div>
              <div className="mt-0.5 text-[11px] leading-tight text-lav-600">{d}</div>
            </button>
          ))}
        </div>
      )}
      {tool && (
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => setTool(null)} className="text-sm font-semibold text-violet-700">← Tools</button>
          <div className="text-base font-black text-lav-950">{cur && cur[1]}</div>
        </div>
      )}
      <ErrorBox error={startError} />
      {tool === 'favorite' && <Favorite formatId={formatId} settings={settings} onEvolve={onEvolve} onUseTeam={onUseTeam} startBusy={startBusy} />}
      {tool === 'scratch' && <Scratch formatId={formatId} settings={settings} onEvolve={onEvolve} onUseTeam={onUseTeam} startBusy={startBusy} />}
      {tool === 'gimmick' && <Gimmick formatId={formatId} settings={settings} onEvolve={onEvolve} onUseTeam={onUseTeam} onSendCoach={onSendCoach} startBusy={startBusy} />}
      {tool === 'nemesis' && <Nemesis team={team} formatId={formatId} settings={settings} onEvolve={onEvolve} startBusy={startBusy} preset={nemPreset} />}
      {tool === 'scout' && <Scout onCounter={counter} onCoachOpp={onCoachOpp} />}
      {tool === 'trends' && <Trends />}
      {tool === 'card' && <TeamCard team={team} />}
    </div>
  );
}
