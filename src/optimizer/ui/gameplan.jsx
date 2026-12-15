// Game plan: how the team is meant to be played. Plain English in, editable rules out; the battle AI follows them.
import React, { useState } from 'react';
import { api, plainTeam } from './api.js';
import { Button, Card, Chip, ErrorBox, LockIcon, Modal, Spinner, Sprite } from './ui.jsx';
import { isFieldCond, WEATHERS, TERRAINS, SCREENS } from '../lib/fieldConds.js';

export const PLAN_EXAMPLES = [
  'Turn 1 Alcremie uses Decorate on Swampert while Swampert protects.',
  'Mega Hawlucha gives No Guard to Excadrill, then Excadrill uses OHKO moves.',
  'Lead with Incineroar and Sneasler. Sneasler uses Fake Out turn 1.',
];

const WHEN_KINDS = [
  ['turn1', 'Turn 1'], ['turn', 'Turn N'], ['from_turn', 'From turn N on'], ['first_turn_out', 'Its first turn out'],
  ['on_field', 'When a Pokémon is on the field'], ['hp_below', 'When its HP is below'], ['boosted', 'When its partner is boosted'],
  ['always', 'Always'],
];
// Field conditions ("And also when…"): each one is a dropdown row; all of them must hold together with "When".
const FIELD_CHOICES = [
  ['weather', 'Weather is…'], ['terrain', 'Terrain is…'], ['tailwind:ours', 'We have Tailwind'], ['tailwind:theirs', 'Opponent has Tailwind'],
  ['trick_room', 'Trick Room is up'], ['trick_room:not', 'Trick Room is not up'], ['trick_room_left', 'Trick Room turns left ≤'],
  ['screen:ours', 'We have a screen…'], ['screen:theirs', 'Opponent has a screen…'], ['safeguard:ours', 'We have Safeguard'], ['safeguard:theirs', 'Opponent has Safeguard'],
];
const fieldChoiceOf = (w) => {
  if (w.kind === 'tailwind' || w.kind === 'screen' || w.kind === 'safeguard') return `${w.kind}:${w.side === 'theirs' ? 'theirs' : 'ours'}`;
  if (w.kind === 'trick_room') return w.not ? 'trick_room:not' : 'trick_room';
  return w.kind;
};
function fieldFromChoice(choice, prev = {}) {
  const [kind, x] = choice.split(':');
  if (kind === 'weather') return { kind, value: prev.kind === 'weather' ? prev.value : 'rain' };
  if (kind === 'terrain') return { kind, value: prev.kind === 'terrain' ? prev.value : 'electric' };
  if (kind === 'trick_room') return x === 'not' ? { kind, not: true } : { kind };
  if (kind === 'trick_room_left') return { kind, n: prev.n || 1 };
  if (kind === 'screen') return { kind, side: x, screen: prev.kind === 'screen' ? prev.screen : 'reflect' };
  return { kind, side: x };
}
function FieldConds({ conds, setConds, sel }) {
  const set = (i, w) => setConds(conds.map((c, j) => (j === i ? w : c)));
  return (
    <div className="space-y-2" data-testid="field-conds">
      {conds.map((w, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2" data-testid="field-cond">
          <span className="text-xs font-bold text-lav-600">AND</span>
          <select className={`${sel} !w-auto flex-1 min-w-[10rem]`} aria-label="Field condition" value={fieldChoiceOf(w)} onChange={(e) => set(i, fieldFromChoice(e.target.value, w))}>
            {FIELD_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {w.kind === 'weather' && <select className={`${sel} !w-auto`} aria-label="Weather" value={w.value} onChange={(e) => set(i, { ...w, value: e.target.value })}>{Object.entries(WEATHERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
          {w.kind === 'terrain' && <select className={`${sel} !w-auto`} aria-label="Terrain" value={w.value} onChange={(e) => set(i, { ...w, value: e.target.value })}>{Object.entries(TERRAINS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
          {w.kind === 'screen' && <select className={`${sel} !w-auto`} aria-label="Screen" value={w.screen} onChange={(e) => set(i, { ...w, screen: e.target.value })}>{Object.entries(SCREENS).map(([k, l]) => <option key={k} value={k}>{k === 'any' ? 'Any screen' : l}</option>)}</select>}
          {w.kind === 'trick_room_left' && <select className={`${sel} !w-auto`} aria-label="Turns left" value={w.n} onChange={(e) => set(i, { ...w, n: Number(e.target.value) })}>{[1, 2, 3, 4].map((k) => <option key={k} value={k}>{k} turn{k > 1 ? 's' : ''}</option>)}</select>}
          <button type="button" className="text-xs text-rose-600 font-semibold px-2 py-1" onClick={() => setConds(conds.filter((_, j) => j !== i))} aria-label="Remove condition">Remove</button>
        </div>
      ))}
      <button type="button" className="text-sm font-semibold text-violet-700" onClick={() => setConds([...conds, { kind: 'tailwind', side: 'theirs' }])} data-testid="add-field-cond">+ And also when… (weather, terrain, Tailwind, Trick Room, screens)</button>
    </div>
  );
}

const ACTIONS = [['move', 'Uses a move'], ['protect', 'Protects'], ['mega', 'Mega Evolves'], ['switch', 'Switches out'], ['avoid', 'Never uses']];
const PRIORITY = [[1, 'Nice to have'], [2, 'Important'], [3, 'Must do']];

export function emptyPlan() {
  return { text: '', strength: 0.8, rules: [], leads: [], bring: [], unlocked: [], warnings: [], notes: [], critical: [] };
}

const levelStyle = {
  error: 'bg-rose-50 border-rose-200 text-rose-800',
  warning: 'bg-amber-50 border-amber-200 text-amber-900',
  info: 'bg-lav-50 border-lav-200 text-lav-800',
};

// ---------------------------------------------------------------- rule builder
function BuilderForm({ team, initial, onSave, onCancel }) {
  const names = team.pokemon.map((m) => m.species);
  const nonField = (initial?.when || []).filter((w) => !isFieldCond(w));
  const firstWhen = nonField[0];
  const [fieldConds, setFieldConds] = useState((initial?.when || []).filter(isFieldCond));
  const [who, setWho] = useState(initial?.who || names[0] || '');
  const [action, setAction] = useState(initial?.action || 'move');
  const [moves, setMoves] = useState(initial?.moves || []);
  const [target, setTarget] = useState(initial?.target || 'foe');
  const [switchTo, setSwitchTo] = useState(initial?.switch_to || '');
  const [whenKind, setWhenKind] = useState(firstWhen ? (firstWhen.kind === 'turn' && firstWhen.n === 1 ? 'turn1' : firstWhen.kind) : (initial ? 'always' : 'turn1'));
  const [n, setN] = useState(firstWhen?.n || 2);
  const [pct, setPct] = useState(firstWhen?.pct || 50);
  const [onField, setOnField] = useState(firstWhen?.species || names[0] || '');
  const [priority, setPriority] = useState(initial?.priority || 2);
  const mon = team.pokemon.find((m) => m.species === who) || { moves: [] };
  const toggleMove = (m) => setMoves(moves.includes(m) ? moves.filter((x) => x !== m) : [...moves, m]);

  const build = () => {
    const when = [];
    if (whenKind === 'turn1') when.push({ kind: 'turn', n: 1 });
    else if (whenKind === 'turn' || whenKind === 'from_turn') when.push({ kind: whenKind, n: Number(n) || 1 });
    else if (whenKind === 'first_turn_out') when.push({ kind: 'first_turn_out' });
    else if (whenKind === 'on_field') when.push({ kind: 'on_field', species: onField });
    else if (whenKind === 'hp_below') when.push({ kind: 'hp_below', pct: Number(pct) || 50, subject: 'self' });
    else if (whenKind === 'boosted') when.push({ kind: 'boosted', subject: 'ally' });
    const keep = nonField.slice(1); // extra conditions (e.g. "has No Guard") made by the parser stay
    const oneTurn = ['turn1', 'turn', 'first_turn_out'].includes(whenKind);
    onSave({
      ...(initial || {}), id: initial?.id || `u${Date.now() % 100000}`, who, action,
      moves: action === 'move' || action === 'avoid' ? moves : [], target: action === 'move' ? target : 'auto',
      switch_to: action === 'switch' ? switchTo : null, when: [...when, ...keep, ...fieldConds], once: initial?.once ?? oneTurn,
      priority: Number(priority), core: initial?.core ?? true, enabled: true, source: initial?.source === 'combo' ? 'combo' : 'builder',
    });
  };
  const sel = 'rounded-xl border border-lav-200 bg-white px-2.5 py-2 text-sm w-full';
  return (
    <div className="space-y-3" data-testid="rule-builder">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="text-sm font-semibold text-lav-800">When
          <select className={sel} value={whenKind} onChange={(e) => setWhenKind(e.target.value)} aria-label="When">
            {WHEN_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="text-sm font-semibold text-lav-800">
          {(whenKind === 'turn' || whenKind === 'from_turn') && <label>Turn<input type="number" min={1} max={30} className={sel} value={n} onChange={(e) => setN(e.target.value)} /></label>}
          {whenKind === 'hp_below' && <label>HP below (%)<input type="number" min={1} max={99} className={sel} value={pct} onChange={(e) => setPct(e.target.value)} /></label>}
          {whenKind === 'on_field' && <label>Pokémon<select className={sel} value={onField} onChange={(e) => setOnField(e.target.value)}>{names.map((s) => <option key={s}>{s}</option>)}</select></label>}
        </div>
        <label className="text-sm font-semibold text-lav-800">Who
          <select className={sel} value={who} onChange={(e) => { setWho(e.target.value); setMoves([]); }} aria-label="Who">
            {names.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-lav-800">Does what
          <select className={sel} value={action} onChange={(e) => setAction(e.target.value)} aria-label="Does what">
            {ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      <FieldConds conds={fieldConds} setConds={setFieldConds} sel={sel} />
      {(action === 'move' || action === 'avoid') && (
        <div>
          <div className="text-sm font-semibold text-lav-800 mb-1">Move{action === 'move' ? ' (pick one or more: it uses the best of them)' : ''}</div>
          <div className="flex flex-wrap gap-1.5">
            {(mon.moves || []).filter(Boolean).map((m) => (
              <Chip key={m} tone="white" locked={moves.includes(m)} onClick={() => toggleMove(m)}>{m}</Chip>
            ))}
            {moves.filter((m) => !(mon.moves || []).includes(m)).map((m) => (
              <Chip key={m} tone="white" locked onClick={() => toggleMove(m)} title="Not on its set yet">{m} (not on set)</Chip>
            ))}
          </div>
        </div>
      )}
      {action === 'move' && (
        <label className="text-sm font-semibold text-lav-800 block">On
          <select className={sel} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Target">
            <option value="foe">A foe (the best one)</option>
            <option value="ally">Its partner</option>
            <option value="self">Itself / no target</option>
            {names.filter((s) => s !== who).map((s) => <option key={s} value={s}>{s} (partner)</option>)}
          </select>
        </label>
      )}
      {action === 'switch' && (
        <label className="text-sm font-semibold text-lav-800 block">Switch to
          <select className={sel} value={switchTo} onChange={(e) => setSwitchTo(e.target.value)}>
            <option value="">Pick…</option>
            {names.filter((s) => s !== who).map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      )}
      <label className="text-sm font-semibold text-lav-800 block">How important
        <select className={sel} value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="How important">
          {PRIORITY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <div className="flex justify-end gap-2">
        {onCancel && <Button kind="ghost" onClick={onCancel}>Cancel</Button>}
        <Button onClick={build}>{initial ? 'Save rule' : 'Add rule'}</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- results of a quick test / an evolution
export function PlanStats({ stats, title = 'Your game plan in battle', before }) {
  if (!stats) return null;
  const wr = (v) => (v == null ? '—' : `${v}%`);
  return (
    <div data-testid="plan-stats"><Card title={title}>
      <div className="grid grid-cols-3 gap-3 mb-4">
        <div className="rounded-2xl bg-violet-50 p-3 text-center">
          <div className="text-2xl font-black text-violet-700">{stats.executed_pct}%</div>
          <div className="text-xs text-lav-700">of {stats.games} battles the whole plan happened{before ? ` (was ${before.executed_pct}%)` : ''}</div>
        </div>
        <div className="rounded-2xl bg-emerald-50 p-3 text-center">
          <div className="text-2xl font-black text-emerald-700">{wr(stats.win_rate_executed)}</div>
          <div className="text-xs text-lav-700">win rate when it happened</div>
        </div>
        <div className="rounded-2xl bg-rose-50 p-3 text-center">
          <div className="text-2xl font-black text-rose-700">{wr(stats.win_rate_not_executed)}</div>
          <div className="text-xs text-lav-700">win rate when it didn't</div>
        </div>
      </div>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-lav-500"><th className="py-1">Rule</th><th>Chance came up</th><th>AI went for it</th><th>It worked</th></tr></thead>
        <tbody>
          {stats.rules.map((r) => (
            <tr key={r.id} className="border-t border-lav-100">
              <td className="py-1.5 pr-2 text-lav-900">{r.label}</td>
              <td>{r.applicable_pct}%</td><td>{r.chosen_pct}%</td><td className="font-semibold">{r.landed_pct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stats.rules.some((r) => r.field) && (
        <div className="mt-3" data-testid="field-rule-stats">
          <div className="text-sm font-bold text-lav-900 mb-1">Rules that wait for the field (weather, Tailwind, Trick Room, screens…)</div>
          <ul className="text-sm space-y-1">
            {stats.rules.filter((r) => r.field).map((r) => (
              <li key={r.id} className="text-lav-800"><span className="font-semibold">{r.label}</span>: the condition came up {r.field.decisions_condition_held} time{r.field.decisions_condition_held === 1 ? '' : 's'} (in {r.field.games_condition_held} of {stats.games} battles); the AI fired it {r.field.times_fired} time{r.field.times_fired === 1 ? '' : 's'}{r.field.fired_when_held_pct != null ? ` (${r.field.fired_when_held_pct}%)` : ''}, it worked {r.field.times_landed}.</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-lav-600 mt-2">"It worked" = the move actually happened (not Fake Out'd, KO'd first, blocked or missed). The plan is a strong preference for the AI, not a script: if a move is impossible it plays normally.</p>
    </Card></div>
  );
}

// ---------------------------------------------------------------- the editor
export function GamePlanEditor({ team, setTeam, compact = false, initialBusy = false }) {
  const plan = team.game_plan || emptyPlan();
  const [text, setText] = useState(plan.text || '');
  const [busy, setBusy] = useState(initialBusy);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null); // rule being edited, or 'new'
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState(null);
  const doubles = !/bss/.test(team.format_id || '');

  const savePlan = (p, t = team) => setTeam({ ...t, game_plan: p });
  const builderRules = (p) => (p.rules || []).filter((r) => r.source === 'builder');

  const understand = async () => {
    setBusy(true); setError(null);
    try {
      const p = await api.gameplanParse({ team: plainTeam(team), text, strength: plan.strength ?? 0.8, keep_rules: builderRules(plan), unlocked: plan.unlocked || [] });
      savePlan(p);
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const revalidate = async (p, t = team) => {
    setBusy(true); setError(null);
    try { savePlan(await api.gameplanValidate({ team: plainTeam(t), plan: { ...p, text } }), t); } catch (e) { setError(e); savePlan(p, t); }
    setBusy(false);
  };
  const setRules = (rules) => revalidate({ ...plan, rules });
  const applyFix = async (fix) => {
    const mons = team.pokemon.map((m, i) => {
      if (i !== fix.slot) return m;
      if (fix.type === 'add_move') {
        const mv = [...(m.moves || [])].filter(Boolean);
        const k = fix.replace ? mv.indexOf(fix.replace) : -1;
        if (k >= 0) mv[k] = fix.move; else if (mv.length < 4) mv.push(fix.move); else mv[3] = fix.move;
        return { ...m, moves: mv };
      }
      if (fix.type === 'set_item') return { ...m, item: fix.item };
      if (fix.type === 'set_ability') return { ...m, ability: fix.ability };
      return m;
    });
    const t = { ...team, pokemon: mons };
    // re-read the text so rules that needed the fix come back without problems
    setBusy(true); setError(null);
    try {
      savePlan(await api.gameplanParse({ team: plainTeam(t), text, strength: plan.strength ?? 0.8, keep_rules: builderRules(plan), unlocked: plan.unlocked || [] }), t);
    } catch (e) { setError(e); }
    setBusy(false);
  };
  const runTest = async () => {
    setTesting(true); setError(null);
    try { setTest(await api.gameplanTest({ team: plainTeam(team), plan, battles: 24 })); } catch (e) { setError(e); }
    setTesting(false);
  };

  const warnings = plan.warnings || [];
  return (
    <div className="space-y-4" data-testid="game-plan-editor">
      <Card>
        <label className="block text-sm font-bold text-lav-950 mb-1" htmlFor="plan-text">Describe how this team should be played</label>
        <p className="text-xs text-lav-600 mb-2">Plain English is fine: leads, what to do on turn 1, combos (like passing an ability), who protects, what never to do. Examples: {PLAN_EXAMPLES.map((e, i) => <span key={i} className="italic">“{e}” </span>)}</p>
        <textarea id="plan-text" value={text} onChange={(e) => setText(e.target.value)} rows={compact ? 3 : 4} placeholder="e.g. I want my Alcremie to buff my Swampert first turn while it protects"
          className="w-full rounded-2xl border border-lav-200 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-violet-400" />
        <div className="flex flex-wrap items-center gap-3 mt-3">
          <Button onClick={understand} disabled={busy || !text.trim() || !team.pokemon.length}>{busy && <Spinner />}Understand my plan</Button>
          <label className="flex items-center gap-2 text-sm text-lav-800">
            How strictly the AI follows it
            <input type="range" min={0.2} max={1} step={0.1} value={plan.strength ?? 0.8} aria-label="Plan strength"
              onChange={(e) => savePlan({ ...plan, strength: Number(e.target.value) })} />
            <b>{Math.round((plan.strength ?? 0.8) * 100)}%</b>
          </label>
          {plan.rules?.length > 0 && <Button kind="ghost" onClick={() => { setText(''); savePlan(emptyPlan()); setTest(null); }}>Clear plan</Button>}
        </div>
        <ErrorBox error={error} />
      </Card>

      {(plan.rules?.length > 0 || warnings.length > 0) && (
        <Card title="What the AI will do" right={<Button kind="soft" onClick={() => setEditing('new')}>+ Add a rule</Button>}>
          {(plan.leads?.length > 0 || plan.bring?.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
              {plan.leads?.length > 0 && <span className="font-semibold text-lav-800">Leads:</span>}
              {(plan.leads || []).map((s) => <span key={s} className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5"><Sprite species={s} size={24} />{s}</span>)}
              {(plan.bring || []).filter((s) => !(plan.leads || []).includes(s)).length > 0 && <span className="font-semibold text-lav-800 ml-2">Always brought:</span>}
              {(plan.bring || []).filter((s) => !(plan.leads || []).includes(s)).map((s) => <span key={s} className="inline-flex items-center gap-1 rounded-full bg-lav-50 border border-lav-200 px-2 py-0.5"><Sprite species={s} size={24} />{s}</span>)}
            </div>
          )}
          <div className="space-y-2">
            {(plan.rules || []).map((r) => (
              <div key={r.id} data-testid="plan-rule" className={`rounded-2xl border p-3 flex items-start gap-3 ${r.problems?.length ? 'border-rose-200 bg-rose-50' : r.enabled === false ? 'border-lav-100 bg-lav-50 opacity-60' : 'border-violet-200 bg-white'}`}>
                <Sprite species={r.who} size={40} />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-lav-950">{r.label}</div>
                  <div className="text-xs text-lav-600 flex flex-wrap gap-2 mt-0.5">
                    <span>{PRIORITY.find(([k]) => k === r.priority)?.[1] || 'Important'}</span>
                    {r.once && <span>· once</span>}
                    {r.source === 'combo' && <span className="text-fuchsia-700 font-semibold">· combo</span>}
                    {r.source === 'builder' && <span>· added by you</span>}
                    {r.from_text && <span className="italic truncate">· from “{r.from_text}”</span>}
                  </div>
                  {r.problems?.length > 0 && <div className="text-xs text-rose-700 mt-1">{r.problems.join('; ')}</div>}
                </div>
                <div className="flex gap-1 shrink-0">
                  <Button kind="ghost" className="!px-2.5 !py-1" onClick={() => setRules(plan.rules.map((x) => (x.id === r.id ? { ...x, enabled: x.enabled === false } : x)))}>{r.enabled === false ? 'Turn on' : 'Turn off'}</Button>
                  <Button kind="ghost" className="!px-2.5 !py-1" onClick={() => setEditing(r)}>Edit</Button>
                  <Button kind="ghost" className="!px-2.5 !py-1" onClick={() => setRules(plan.rules.filter((x) => x.id !== r.id))} title="Delete rule">Delete</Button>
                </div>
              </div>
            ))}
          </div>
          {warnings.length > 0 && (
            <div className="space-y-2 mt-4">
              {warnings.map((w, i) => (
                <div key={i} data-testid="plan-warning" className={`rounded-2xl border px-3 py-2 text-sm flex flex-wrap items-center gap-2 ${levelStyle[w.level] || levelStyle.info}`}>
                  <span className="font-bold">{w.level === 'error' ? "Won't work:" : w.level === 'warning' ? 'Heads up:' : 'Note:'}</span>
                  <span className="flex-1 min-w-[12rem]">{w.text}</span>
                  {w.fix && <Button kind="white" className="!px-3 !py-1" onClick={() => applyFix(w.fix)} disabled={busy}>{w.fix.label}</Button>}
                </div>
              ))}
            </div>
          )}
          {plan.notes?.length > 0 && (
            <div className="mt-4 rounded-2xl bg-lav-50 border border-lav-100 p-3">
              <div className="text-xs font-bold uppercase tracking-wider text-lav-500 mb-1">How this works in battle</div>
              <ul className="list-disc pl-5 text-sm text-lav-800 space-y-0.5">{plan.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          {!doubles && <p className="text-xs text-amber-700 mt-2">Singles: moves on a partner (Decorate, Entrainment, Helping Hand…) need doubles.</p>}
          <div className="flex flex-wrap items-center gap-3 mt-4">
            <Button kind="soft" onClick={runTest} disabled={testing || !plan.rules?.length}>{testing && <Spinner />}Test my plan (24 battles)</Button>
            <span className="text-xs text-lav-600">Plays the meta with your plan and shows how often each part actually happened.</span>
          </div>
        </Card>
      )}
      {!plan.rules?.length && !warnings.length && (
        <Card>
          <div className="text-sm text-lav-700 mb-3">No rules yet. Write your plan above, or build a rule without typing:</div>
          <BuilderForm team={team} onSave={(r) => setRules([...(plan.rules || []), r])} />
        </Card>
      )}
      {test && <PlanStats stats={test.plan_stats} title={`Plan test: ${test.games} battles, ${test.win_rate}% win rate`} />}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'Add a rule' : 'Edit rule'}>
        {editing && (
          <BuilderForm team={team} initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)}
            onSave={(r) => { setEditing(null); setRules(editing === 'new' ? [...(plan.rules || []), r] : plan.rules.map((x) => (x.id === r.id ? r : x))); }} />
        )}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------- pieces locked by the plan (wizard steps 2 and 3)
const PIECE_TEXT = { species: 'stays on the team', move: 'keeps', item: 'keeps', ability: 'keeps', require_move: 'gets' };

export function PlanLocks({ team, setTeam }) {
  const plan = team.game_plan;
  const crit = (plan && plan.critical) || [];
  if (!crit.length) return null;
  const unlocked = new Set(plan.unlocked || []);
  const toggle = (key) => {
    const u = new Set(unlocked);
    if (u.has(key)) u.delete(key); else u.add(key);
    setTeam({ ...team, game_plan: { ...plan, unlocked: [...u], critical: crit.map((c) => ({ ...c, unlocked: u.has(c.key) })) } });
  };
  return (
    <div className="rounded-3xl border border-fuchsia-200 bg-fuchsia-50/60 p-4 mb-5" data-testid="plan-locks">
      <div className="font-bold text-lav-950 flex items-center gap-2"><LockIcon className="w-4 h-4 text-fuchsia-600" />Locked by your game plan</div>
      <p className="text-xs text-lav-700 mb-2">Your plan needs these, so the evolution won't change them. Tap one to unlock it.</p>
      <div className="flex flex-wrap gap-2">
        {crit.map((c) => (
          <Chip key={c.key} tone="white" locked={!unlocked.has(c.key)} onClick={() => toggle(c.key)} title={c.reason}>
            {c.species} {PIECE_TEXT[c.piece] || ''}{c.piece !== 'species' ? ` ${c.value}` : ''}{unlocked.has(c.key) ? ' (unlocked)' : ''}
          </Chip>
        ))}
      </div>
    </div>
  );
}

export function planLockedSpecies(team) {
  const crit = (team.game_plan && team.game_plan.critical) || [];
  return new Set(crit.filter((c) => !c.unlocked).map((c) => c.slot));
}

// ---------------------------------------------------------------- home card
export function GamePlanCard({ team, setTeam }) {
  const [open, setOpen] = useState(false);
  const plan = team.game_plan;
  const n = (plan?.rules || []).filter((r) => r.enabled !== false && !(r.problems || []).length).length;
  return (
    <div className="rounded-[2rem] bg-white/90 border border-lav-100 shadow-sm p-5" data-testid="game-plan-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-bold uppercase tracking-wider text-lav-500">Game plan</div>
          <div className="text-sm text-lav-900">{n ? `${n} rule${n === 1 ? '' : 's'}: ${(plan.rules || []).slice(0, 2).map((r) => r.label).join(' · ')}${plan.rules.length > 2 ? ' …' : ''}` : 'How should this team be played? Tell the AI your leads, turn-1 moves and combos.'}</div>
        </div>
        <Button kind="soft" onClick={() => setOpen(true)} disabled={!team.pokemon.length}>{n ? 'Edit game plan' : 'Add a game plan'}</Button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Game plan" wide>
        <GamePlanEditor team={team} setTeam={setTeam} compact />
      </Modal>
    </div>
  );
}
