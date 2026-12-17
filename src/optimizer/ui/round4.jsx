// Round 4 screens: accept / deny changes, what each side brought, play the meta yourself, your playstyle, format info.
import React, { useEffect, useRef, useState } from 'react';
import { natureChangeText, natureWithEffect } from '../lib/natureInfo.js';
import { api, plainTeam } from './api.js';
import { Button, Card, Empty, ErrorBox, Spinner, Sprite, TeamSprites } from './ui.jsx';

// ---------------------------------------------------------------- regulation / data source
export function FormatInfo({ status, formatId }) {
  const f = status?.formats?.[formatId];
  const u = status?.usage?.[formatId];
  if (!f) return null;
  return (
    <div className="max-w-6xl mx-auto mb-3 text-xs text-lav-600 flex flex-wrap gap-x-3 gap-y-1" data-testid="format-info">
      <span><b className="text-lav-900">Regulation {f.reg}</b> · {f.dates}{f.current ? ' (current)' : ''}</span>
      {u && <span>Meta data: {u.source_label || u.source || '—'}{u.month ? ` · ${u.month}` : ''}{u.entries ? ` · ${u.entries} Pokémon` : ''}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- bring combos
function ComboRow({ row, small }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex">{row.pokemon.map((s, i) => <div key={i} className="flex flex-col items-center" style={{ width: small ? 44 : 52 }}>
        <Sprite species={s} size={small ? 30 : 36} /><span className="text-[9px] leading-tight truncate w-full text-center text-lav-700" title={s}>{s}</span></div>)}</div>
      <div className="text-[11px] text-lav-600 whitespace-nowrap">{row.pct}% of games · <b className={row.win_rate >= 50 ? 'text-emerald-600' : 'text-rose-600'}>{row.win_rate}% won</b></div>
    </div>
  );
}

export function BringSummary({ bring, doubles = true }) {
  if (!bring || !bring.games) return null;
  return (
    <div className="mt-2 rounded-xl bg-white/80 p-2 space-y-2" data-testid="bring">
      <div>
        <div className="text-[10px] font-bold uppercase tracking-wider text-lav-500">You brought</div>
        {bring.yours.slice(0, 3).map((r, i) => <ComboRow key={i} row={r} />)}
      </div>
      <div>
        <div className="text-[10px] font-bold uppercase tracking-wider text-lav-500">They brought</div>
        {bring.theirs.slice(0, 2).map((r, i) => <ComboRow key={i} row={r} />)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><div className="text-[10px] font-bold uppercase tracking-wider text-lav-500">Your lead{doubles ? 's' : ''}</div>{bring.your_leads.slice(0, 2).map((r, i) => <ComboRow key={i} row={r} small />)}</div>
        <div><div className="text-[10px] font-bold uppercase tracking-wider text-lav-500">Their lead{doubles ? 's' : ''}</div>{bring.their_leads.slice(0, 2).map((r, i) => <ComboRow key={i} row={r} small />)}</div>
      </div>
    </div>
  );
}

const CAT_NAMES = { attack: 'Attacks', spread: 'Spread attacks', fakeout: 'Fake Out', protect: 'Protect', ally_boost: 'Partner boosts', ally_heal: 'Partner heals',
  redirect: 'Redirection', speed_control: 'Speed control', status: 'Status', disrupt: 'Disruption', field: 'Field / screens', setup: 'Stat boosts',
  recover: 'Recovery', pivot: 'Pivots', switch: 'Switches' };

export function SupportUsage({ usage }) {
  if (!usage || !usage.categories) return null;
  const total = Object.values(usage.categories).reduce((a, b) => a + b, 0) || 1;
  const cats = Object.entries(usage.categories).sort((a, b) => b[1] - a[1]);
  const moves = Object.entries(usage.moves || {}).slice(0, 14);
  return (
    <Card title="What your team's AI did" right={<span className="text-[11px] text-lav-500">{usage.ally_targeted} moves aimed at the partner</span>}>
      <div className="flex flex-wrap gap-1.5">{cats.map(([c, n]) => <span key={c} className="rounded-full bg-lav-50 px-2.5 py-1 text-xs"><b>{CAT_NAMES[c] || c}</b> {Math.round(100 * n / total)}%</span>)}</div>
      <div className="mt-2 text-xs text-lav-700">Most used moves: {moves.map(([m, n]) => `${m} ×${n}`).join(' · ')}</div>
    </Card>
  );
}

// ---------------------------------------------------------------- accept / deny
export function ChangeReview({ result, onUseTeam, onCopyText, initialApplied = null }) {
  const list = result.change_list || [];
  const [decision, setDecision] = useState(() => Object.fromEntries(list.map((c) => [c.id, true])));
  const [applied, setApplied] = useState(initialApplied);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [retest, setRetest] = useState(null);
  const [retestBusy, setRetestBusy] = useState(false);
  if (!list.length) return <Card title="Accept or deny the changes"><Empty>The evolution kept your team as it was.</Empty></Card>;
  const set = (id, v) => setDecision((d) => {
    const next = { ...d, [id]: v };
    list.forEach((c) => { if (c.parent === id && !v) next[c.id] = false; if (c.id === id && v && c.parent) next[c.parent] = true; });
    return next;
  });
  const all = (v) => setDecision(Object.fromEntries(list.map((c) => [c.id, v])));
  const accepted = list.filter((c) => decision[c.id]).map((c) => c.id);
  const apply = async () => {
    setBusy(true); setError(null); setRetest(null);
    try { setApplied(await api.applyChanges(result.id, accepted)); } catch (e) { setError(e); }
    setBusy(false);
  };
  const doRetest = async () => {
    setRetestBusy(true); setError(null);
    try {
      setRetest(await api.retest(result.format_id, [result.original_team, applied.team, result.best_team], ['Original', 'Your picks', 'Fully evolved'], 6, result.game_plan || null));
    } catch (e) { setError(e); }
    setRetestBusy(false);
  };
  const bySlot = {};
  list.forEach((c) => { (bySlot[c.slot] = bySlot[c.slot] || []).push(c); });
  return (
    <Card title="Accept or deny the changes" right={<div className="flex gap-2"><Button kind="soft" onClick={() => all(true)}>Accept all</Button><Button kind="white" onClick={() => all(false)}>Deny all</Button></div>}>
      <div className="space-y-3">
        {Object.entries(bySlot).map(([slot, cs]) => (
          <div key={slot} className="rounded-2xl bg-lav-50 p-3">
            <div className="flex items-center gap-2 mb-1"><Sprite species={result.original_team[slot].species} size={32} /><b className="text-sm">{result.original_team[slot].species}</b></div>
            {cs.map((c) => (
              <div key={c.id} className={`flex items-center gap-2 py-1 ${c.parent ? 'pl-6' : ''}`} data-change={c.id}>
                <div className="flex-1 text-sm text-lav-900">{c.kind === 'nature' ? <span data-testid="nature-effect">{c.parent ? `${c.label.replace(/: .*$/, '')}: ${natureWithEffect(c.to)}` : `${result.original_team[c.slot].species}'s nature: ${natureChangeText(c.from, c.to)}`}</span> : c.label}{c.kind === 'move' && c.to_category === 'Status' && <span className="ml-1 text-[10px] rounded-full bg-violet-100 text-violet-700 px-1.5">support</span>}</div>
                <button onClick={() => set(c.id, true)} className={`rounded-full px-3 py-1 text-xs font-bold ${decision[c.id] ? 'bg-emerald-600 text-white' : 'bg-white text-lav-700 border border-lav-200'}`}>Accept</button>
                <button onClick={() => set(c.id, false)} className={`rounded-full px-3 py-1 text-xs font-bold ${!decision[c.id] ? 'bg-rose-600 text-white' : 'bg-white text-lav-700 border border-lav-200'}`}>Deny</button>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-4">
        <Button onClick={apply} disabled={busy}>{busy && <Spinner />}Build my team ({accepted.length} of {list.length} changes)</Button>
        <span className="text-xs text-lav-600">Changes to a new Pokémon follow its swap: deny the swap and its moves/items are skipped too.</span>
      </div>
      <ErrorBox error={error} />
      {applied && (
        <div className="mt-4 rounded-2xl border border-lav-100 p-4" data-testid="applied">
          <div className="font-bold text-lav-950 mb-2">Your team ({applied.applied} of {applied.total} changes)</div>
          <TeamSprites mons={applied.team} size={48} names />
          {applied.notes.length > 0 && <div className="mt-2 text-xs text-amber-700 space-y-0.5">{applied.notes.map((n, i) => <div key={i}>Fixed: {n}</div>)}</div>}
          {applied.problems.length > 0 ? <div className="mt-2 text-xs text-rose-600">{applied.problems.join(' · ')}</div>
            : <div className="mt-2 text-xs text-emerald-700">Checked: Species Clause, Item Clause, one Mega, Mega Stones, regulation, learnsets, abilities, Stat Points.</div>}
          {(applied.inherited_problems || []).length > 0 && <div className="mt-1 text-xs text-lav-500">Already in your original team: {applied.inherited_problems.join(' · ')}</div>}
          <div className="flex flex-wrap gap-2 mt-3">
            {onUseTeam && <Button onClick={() => onUseTeam(applied)}>Use this team</Button>}
            <Button kind="white" onClick={doRetest} disabled={retestBusy}>{retestBusy && <Spinner />}Re-test vs the meta</Button>
            {onCopyText && <Button kind="white" onClick={() => onCopyText(applied.showdown)}>Copy for Showdown</Button>}
          </div>
          {retest && (
            <div className="grid grid-cols-3 gap-2 mt-3" data-testid="retest">
              {retest.results.map((r) => <div key={r.label} className="rounded-2xl bg-lav-50 p-3 text-center"><div className="text-xs text-lav-600">{r.label}</div><div className="text-2xl font-black text-lav-950">{r.win_rate}%</div><div className="text-[10px] text-lav-500">{r.games} battles</div></div>)}
              <div className="col-span-3 text-[11px] text-lav-500">Same opponents and seeds for all three teams.</div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- playstyle panel
export function PlaystylePanel({ ps, onReset, compact }) {
  if (!ps) return <Card title="Your playstyle"><Spinner /></Card>;
  return (
    <Card title="Your playstyle" right={ps.decisions > 0 && onReset && <button className="text-xs text-rose-600 underline" onClick={onReset}>Forget it</button>}>
      <div className="text-sm text-lav-800" data-testid="playstyle">
        Learned from <b>{ps.decisions}</b> decisions in <b>{ps.battles}</b> battle{ps.battles === 1 ? '' : 's'}{ps.team_previews ? ` (${ps.team_previews} team previews)` : ''}.
      </div>
      {ps.decisions > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-center">
            {[['Protect', ps.protect_pct], ['Switch', ps.switch_pct], ['Support moves', ps.support_pct], ['Same as the AI', ps.agree_with_ai_pct]].map(([k, v]) => (
              <div key={k} className="rounded-2xl bg-lav-50 p-2"><div className="text-lg font-black text-lav-950">{v ?? '—'}%</div><div className="text-[10px] text-lav-600">{k}</div></div>
            ))}
          </div>
          {!compact && ps.preferences.length > 0 && (
            <div className="mt-3 space-y-1">
              {ps.preferences.slice(0, 5).map((p) => (
                <div key={p.category} className="text-xs text-lav-800">{p.label}: you {p.you_pct}% vs AI {p.ai_pct}% when available <span className={p.lean >= 0 ? 'text-emerald-600' : 'text-rose-600'}>({p.lean >= 0 ? '+' : ''}{p.lean})</span></div>
              ))}
            </div>
          )}
          {!compact && ps.leads.length > 0 && <div className="mt-2 text-xs text-lav-700">Favourite leads: {ps.leads.slice(0, 3).map((l) => `${l.species} (${l.lead_pct}%)`).join(', ')}</div>}
        </>
      )}
      <div className="mt-2 text-[11px] text-lav-500">{ps.note}</div>
    </Card>
  );
}

// ---------------------------------------------------------------- play the meta
function HpBar({ hp }) {
  const v = Math.max(0, Math.min(100, Math.round(hp)));
  return <div className="h-2 w-full rounded-full bg-lav-100 overflow-hidden"><div className={`h-full ${v > 50 ? 'bg-emerald-500' : v > 20 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${v}%` }} /></div>;
}

function MonBox({ species, hp, status, boosts, label }) {
  const b = Object.entries(boosts || {}).filter(([, n]) => n).map(([k, n]) => `${n > 0 ? '+' : ''}${n} ${k}`).join(' ');
  return (
    <div className="rounded-2xl bg-white border border-lav-100 p-2 w-40">
      <div className="flex items-center gap-1"><Sprite species={species} size={44} /><div className="min-w-0"><div className="text-xs font-bold truncate">{species}</div><div className="text-[10px] text-lav-500">{label}</div></div></div>
      <HpBar hp={hp} /><div className="text-[10px] text-lav-600 mt-0.5">{Math.round(hp)}%{status ? ` · ${status.toUpperCase()}` : ''}{b ? ` · ${b}` : ''}</div>
    </div>
  );
}

const targetName = (t, state, pos) => {
  if (t > 0) { const f = (state.foes || []).find((x) => x.pos === t); return f ? f.species : `Foe ${t}`; }
  const mine = (state.team || [])[-t - 1];
  return (-t === pos ? 'Itself: ' : 'Partner: ') + (mine ? mine.species : `slot ${-t}`);
};

export function BattleScreen({ state, onChoose, onForfeit, busy }) {
  const r = state.request;
  const [order, setOrder] = useState([]);
  const [picks, setPicks] = useState({});
  const [mega, setMega] = useState(null);
  const logRef = useRef(null);
  useEffect(() => { setPicks({}); setMega(null); setOrder([]); }, [state.turn, r && r.kind]);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [state.log && state.log.length]);
  const actives = (state.team || []).filter((m) => m.active);
  let controls = null;
  if (state.ended) {
    controls = <div className="text-xl font-black text-lav-950" data-testid="battle-end">{state.winner === 1 ? 'You won!' : state.winner === 2 ? 'You lost.' : 'Tie.'}</div>;
  } else if (r && r.kind === 'preview') {
    controls = (
      <div>
        <div className="text-sm font-semibold mb-2">Pick {r.pick} to bring, in order: the first {r.leads} lead.</div>
        <div className="flex flex-wrap gap-2">{state.team.map((m) => {
          const k = order.indexOf(m.slot);
          return <button key={m.slot} onClick={() => setOrder(k >= 0 ? order.filter((x) => x !== m.slot) : order.length < r.pick ? [...order, m.slot] : order)}
            className={`rounded-2xl p-2 border ${k >= 0 ? 'border-fuchsia-500 bg-fuchsia-50' : 'border-lav-200 bg-white'}`}><Sprite species={m.species} size={48} /><div className="text-[10px]">{m.species}{k >= 0 ? ` #${k + 1}${k < r.leads ? ' lead' : ''}` : ''}</div></button>;
        })}</div>
        <Button className="mt-3" disabled={order.length !== r.pick || busy} onClick={() => onChoose('team ' + [...order, ...state.team.map((m) => m.slot).filter((s) => !order.includes(s))].join(''))}>Lock in team</Button>
      </div>
    );
  } else if (r && r.kind === 'switch') {
    controls = (
      <div>
        {r.slots.filter((s) => s.must).map((s) => (
          <div key={s.pos} className="mb-2"><div className="text-sm font-semibold">Send in a replacement for {s.species}:</div>
            <div className="flex flex-wrap gap-2 mt-1">{r.switches.map((k) => { const m = state.team[k - 1]; return (
              <button key={k} onClick={() => setPicks({ ...picks, [s.pos]: `switch ${k}` })} className={`rounded-2xl p-1 border ${picks[s.pos] === `switch ${k}` ? 'border-fuchsia-500 bg-fuchsia-50' : 'border-lav-200 bg-white'}`}><Sprite species={m.species} size={40} /><div className="text-[10px]">{m.species} {Math.round(m.hp * 100)}%</div></button>); })}</div></div>
        ))}
        <Button disabled={busy || r.slots.some((s) => s.must && !picks[s.pos] && r.switches.length)} onClick={() => onChoose(r.slots.map((s) => (s.must && picks[s.pos]) || 'pass').join(', '))}>Confirm</Button>
      </div>
    );
  } else if (r && r.kind === 'move') {
    const ready = r.actives.every((a) => a.skip || picks[a.pos]);
    controls = (
      <div className="space-y-3">
        {r.actives.map((a) => a.skip ? null : (
          <div key={a.pos} className="rounded-2xl bg-lav-50 p-3">
            <div className="flex items-center justify-between"><b className="text-sm">{a.species}</b>
              {a.canMega && <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={mega === a.pos} onChange={(e) => setMega(e.target.checked ? a.pos : null)} />Mega Evolve</label>}</div>
            <div className="grid grid-cols-2 gap-2 mt-2">{a.moves.map((m) => {
              const choices = m.targets.length ? m.targets.map((t) => [`move ${m.slot} ${t}`, targetName(t, state, a.pos)]) : [[`move ${m.slot}`, null]];
              return (
                <div key={m.slot} className={`rounded-xl border bg-white p-2 ${m.disabled || !m.pp ? 'opacity-40' : ''}`} title={m.desc}>
                  <div className="text-xs font-bold">{m.name} <span className="font-normal text-lav-500">{m.type} · {m.category === 'Status' ? 'status' : m.basePower} · {m.pp}/{m.maxpp}</span></div>
                  <div className="flex flex-wrap gap-1 mt-1">{choices.map(([c, label]) => (
                    <button key={c} disabled={m.disabled || !m.pp} onClick={() => setPicks({ ...picks, [a.pos]: c })}
                      className={`rounded-full px-2 py-0.5 text-[11px] ${picks[a.pos] === c ? 'bg-fuchsia-600 text-white' : 'bg-lav-100 text-lav-800'}`}>{label || 'Use'}</button>))}</div>
                </div>
              );
            })}</div>
            {!a.trapped && r.switches.length > 0 && <div className="flex flex-wrap gap-1 mt-2 items-center"><span className="text-[11px] text-lav-600">Switch to:</span>{r.switches.map((k) => (
              <button key={k} onClick={() => setPicks({ ...picks, [a.pos]: `switch ${k}` })} className={`rounded-full px-2 py-0.5 text-[11px] ${picks[a.pos] === `switch ${k}` ? 'bg-fuchsia-600 text-white' : 'bg-white border border-lav-200'}`}>{state.team[k - 1].species}</button>))}</div>}
          </div>
        ))}
        <Button disabled={!ready || busy} onClick={() => onChoose(r.actives.map((a) => (a.skip ? 'pass' : picks[a.pos] + (mega === a.pos && picks[a.pos].startsWith('move') ? ' mega' : ''))).join(', '))}>{busy && <Spinner />}Go</Button>
      </div>
    );
  } else {
    controls = <div className="text-sm text-lav-600"><Spinner /> Waiting for the opponent…</div>;
  }
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4" data-testid="battle">
      <div className="lg:col-span-2 space-y-3">
        <div className="rounded-3xl bg-gradient-to-b from-sky-50 to-emerald-50 border border-lav-100 p-4">
          <div className="flex justify-between text-xs text-lav-600 mb-2"><span>Turn {state.turn} vs {state.opponent}</span>
            <span>{[state.field?.weather, state.field?.terrain, state.field?.trickRoom && 'Trick Room', ...(state.field?.foeSide || []).map((x) => `Opp ${x}`), ...(state.field?.yourSide || []).map((x) => `Your ${x}`)].filter(Boolean).join(' · ')}</span></div>
          <div className="flex flex-wrap justify-end gap-2">{(state.foes || []).map((f) => <MonBox key={f.pos} species={f.species} hp={f.hp} status={f.status} boosts={f.boosts} label="Opponent" />)}</div>
          <div className="flex flex-wrap gap-2 mt-6">{actives.map((m) => <MonBox key={m.slot} species={m.species} hp={m.hp * 100} boosts={m.boosts} label={m.condition} />)}</div>
          <div className="flex gap-1 mt-3 items-center"><span className="text-[10px] text-lav-500">Their team:</span>{(state.foe_team || []).map((s, i) => <Sprite key={i} species={s} size={24} />)}</div>
        </div>
        {(state.errors || []).length > 0 && <ErrorBox error={state.errors[state.errors.length - 1]} />}
        <div className="rounded-3xl bg-white border border-lav-100 p-4">{controls}</div>
        {!state.ended && <button className="text-xs text-rose-600 underline" onClick={onForfeit}>Forfeit</button>}
      </div>
      <div ref={logRef} className="rounded-3xl bg-lav-50 p-3 font-mono text-[11px] leading-relaxed max-h-[70vh] overflow-y-auto" data-testid="battle-log">
        {(state.log || []).map((l, i) => <div key={i} className={l.startsWith('---') ? 'mt-2 font-bold text-violet-700' : l.startsWith('  ') ? 'text-lav-600 pl-2' : l.startsWith('Your') ? 'text-lav-950' : 'text-fuchsia-800'}>{l}</div>)}
        {!(state.log || []).length && <div className="text-lav-500">The battle log appears here.</div>}
      </div>
    </div>
  );
}

export function PlayTab({ team, formatId, engine, initialTeams = null, initialState = null, initialPlaystyle = null }) {
  const [teams, setTeams] = useState(initialTeams);
  const [state, setState] = useState(initialState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [oppLikeMe, setOppLikeMe] = useState(false);
  const [ps, setPs] = useState(initialPlaystyle);
  const loadPs = () => api.playstyle().then(setPs).catch(() => {});
  useEffect(() => { if (!initialTeams) api.metaTeams(formatId).then(setTeams).catch(setError); }, [formatId]);
  useEffect(() => { if (!initialPlaystyle) loadPs(); }, []);
  useEffect(() => { if (state?.ended) loadPs(); }, [state?.ended]);
  const start = async (i) => {
    setBusy(true); setError(null);
    try { setState(await api.playStart(plainTeam(team), i, oppLikeMe)); } catch (e) { setError(e); }
    setBusy(false);
  };
  const choose = async (c) => {
    setBusy(true);
    try {
      const s = await api.playChoose(state.id, c, state.log.length);
      setState({ ...s, log: [...state.log, ...s.log] });
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const forfeit = async () => { try { const s = await api.playForfeit(state.id); setState({ ...s }); } catch (e) { setError(e); } };
  const blocked = engine && !engine.available;
  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <div className="flex items-center justify-between"><h2 className="text-2xl font-extrabold text-lav-950">Play the meta</h2>
        {state && <Button kind="white" onClick={() => setState(null)}>Choose another opponent</Button>}</div>
      <ErrorBox error={error} />
      {blocked && <Card><span className="text-rose-600 text-sm">{engine.problem}</span></Card>}
      {!team.pokemon.length && <Card>Import or build a team first.</Card>}
      {(team.game_plan?.rules || []).length > 0 && (
        <div className="rounded-2xl bg-violet-50 border border-violet-200 px-4 py-2 text-sm text-lav-800" data-testid="play-plan">
          <b>Your game plan:</b> {team.game_plan.rules.filter((r) => r.enabled !== false).map((r) => r.label).join(' · ')}
        </div>
      )}
      {state ? <BattleScreen state={state} onChoose={choose} onForfeit={forfeit} busy={busy} /> : (
        <Card title="Pick an opponent" right={<label className="text-xs flex items-center gap-1"><input type="checkbox" checked={oppLikeMe} onChange={(e) => setOppLikeMe(e.target.checked)} />Opponent plays like me</label>}>
          <div className="text-sm text-lav-700 mb-3">You play your current team on real Showdown against the battle AI. Every choice you make is saved on this device so the AI can learn how you play.</div>
          {!teams ? <Spinner /> : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {teams.teams.map((t, i) => (
                <div key={t.name + i} className="rounded-2xl bg-lav-50 p-3">
                  <div className="flex items-center justify-between"><b className="text-sm">{t.name}</b>
                    <Button onClick={() => start(i)} disabled={busy || blocked || !team.pokemon.length}>{busy && <Spinner />}Battle</Button></div>
                  <TeamSprites mons={t.pokemon} size={40} names className="mt-2" />
                  {t.source && <div className="text-[10px] text-lav-500 mt-1">{t.source}</div>}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      <PlaystylePanel ps={ps} onReset={async () => { await api.resetPlaystyle(); loadPs(); }} />
    </div>
  );
}
