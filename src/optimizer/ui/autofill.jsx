// Auto-fill card: shows the Pokémon that were added to a team with fewer than 6 and why; swap or remove each one.
// Picks come from lib/synergy.js (fit to your team), then a battle check vs the meta keeps the best option per slot.
import React, { useState } from 'react';
import { Button, Card, Sprite, Spinner } from './ui.jsx';
import { HOW_PICKED } from '../lib/synergy.js';

const HOW_PICKED_FILL = [
  'Picks the Pokémon ladder players most often pair with the ones already on your team.',
  'Gives a big bonus to anything your game plan needs (Trick Room, Tailwind, weather, terrain, screens).',
  'Smaller bonuses for covering your team\'s shared weaknesses and filling missing jobs: Fake Out, speed control, redirection, Intimidate.',
  'Each Pokémon gets its most-used legal set, and Item Clause, Species Clause and one Mega always hold.',
  'Turn Niche picks on to pick by fit to your team instead (covering weaknesses and powering up your support), favouring less-used Pokémon, with a battle check that keeps the best one. In testing, this way and the default way scored about the same.',
];

export function HowPicked({ testid = 'how-picked', battle = true, evolution = false, niche = 1 }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2" data-testid={testid}>
      <button type="button" className="text-sm font-semibold text-violet-700 underline" onClick={() => setOpen(!open)} data-testid={`${testid}-toggle`}>
        {open ? 'Hide how Pokémon are picked' : 'How are Pokémon picked?'}
      </button>
      {open && (
        <ul className="mt-2 list-disc pl-5 space-y-1 text-sm text-lav-700" data-testid={`${testid}-list`}>
          {(!evolution && !niche ? HOW_PICKED_FILL : HOW_PICKED).map((t) => <li key={t}>{t}</li>)}
          {battle && !evolution && !!niche && <li>The best few for each slot are then tested in real battles against the meta teams, and the winner keeps the slot.</li>}
          {evolution && <li>The evolution works differently: by default new Pokémon are suggested in proportion to how often they're used (in a 12-run test this scored about 15 pts higher vs the meta than suggesting by this fit score), and real battles decide which teams survive, so popular Pokémon that don't help get dropped. With Niche picks on, suggestions use this fit score and favour less-used Pokémon. Every set is checked for nonsense (e.g. Choice item with status moves, two moves doing the same job).</li>}
        </ul>
      )}
    </div>
  );
}

export function NichePicker({ value, onChange, testid = 'niche' }) {
  const opts = [[0, 'Off'], [1, 'Some'], [2, 'Lots']];
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testid}>
      <span className="text-sm font-semibold text-lav-900">Niche picks</span>
      <div className="inline-flex rounded-full bg-lav-100 p-1">
        {opts.map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(v)} data-testid={`${testid}-${v}`}
            className={`px-3 py-1 rounded-full text-xs font-semibold ${value === v ? 'bg-violet-600 text-white' : 'text-lav-700'}`}>{l}</button>
        ))}
      </div>
      <span className="text-xs text-lav-600 basis-full">Weighs rarely used Pokémon (under 2% usage) higher and gives them extra tuning before they're judged. Real battles still decide, and results say honestly how they did.</span>
    </div>
  );
}

const VARIETIES = [
  ['meta', 'Meta only', 'Trains against the core meta teams (in our tests this evolved stronger teams than Balanced, which scored about 7 pts lower vs the meta). Evolution results still show your win rate against every opponent type.'],
  ['balanced', 'Balanced', 'About 30% core meta, 15% other real team sheets, 25% meta variants (different items, moves, spreads), 15% archetypes (Trick Room, weather, Tailwind, Psychic Terrain, redirection, Perish, Mega), 15% niche / unique teams.'],
  ['wild', 'Wild', 'About 15% core meta, 15% real sheets, 25% variants, 20% archetypes, 25% niche / unique teams.'],
];
export function VarietyPicker({ value = 'meta', onChange, testid = 'variety' }) {
  const cur = VARIETIES.find((v) => v[0] === value) || VARIETIES[0];
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testid}>
      <span className="text-sm font-semibold text-lav-900">Opponent variety</span>
      <div className="inline-flex rounded-full bg-lav-100 p-1">
        {VARIETIES.map(([v, l]) => (
          <button key={v} type="button" onClick={() => onChange(v)} data-testid={`${testid}-${v}`}
            className={`px-3 py-1 rounded-full text-xs font-semibold ${value === v ? 'bg-violet-600 text-white' : 'text-lav-700'}`}>{l}</button>
        ))}
      </div>
      <span className="text-xs text-lav-600 basis-full" data-testid={`${testid}-mix`}>{cur[2]} Win rates weight the core meta highest.</span>
    </div>
  );
}

export function TierRates({ tiers, worst, testid = 'tier-rates' }) {
  if (!tiers || !tiers.length) return null;
  return (
    <div className="rounded-2xl bg-lav-50 p-3 text-sm" data-testid={testid}>
      <div className="font-semibold text-lav-900 mb-1">Win rate by opponent type</div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
        {tiers.filter((t) => t.games > 0).map((t) => (
          <div key={t.tier} className="flex items-center justify-between gap-2">
            <span className="text-lav-700">{t.label} <span className="text-[10px] text-lav-500">({Math.round((t.weight || 0) * 100)}% weight, {t.games} games)</span></span>
            <b className="text-lav-950">{t.before != null && t.before !== t.after ? <><s className="text-lav-400 font-normal">{t.before}%</s> → </> : null}{t.after ?? t.win_rate}%</b>
          </div>
        ))}
      </div>
      {(worst || []).length > 0 && <div className="mt-2 text-xs text-lav-700" data-testid="worst">Worst matchups: {worst.map((w) => `${w.name} ${w.win_rate}%`).join(' · ')}</div>}
    </div>
  );
}

export function NicheBadge({ usage }) {
  return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800" data-testid="niche-badge">Niche{usage != null ? ` · ${usage}% usage` : ''}</span>;
}

export function AutoFillCard({ team, fill, busy, testing, quick, onQuick, niche = 0, onNiche, onSwap, onRemove, onFill }) {
  const present = ((fill && fill.added) || []).filter((a) => team.pokemon.some((m) => m.species === a.species && m.auto));
  const n = team.pokemon.length;
  if (!present.length && !(n >= 1 && n < 6) && !testing) return null;
  const pct = testing && testing.total ? Math.round((100 * testing.done) / testing.total) : 0;
  return (
    <div data-testid="autofill-card">
      <Card title={present.length ? `Added ${present.length} Pokémon to fill your team` : 'Your team has empty slots'}>
        {present.length > 0 && (
          <p className="text-sm text-lav-700 mb-1">
            {present.some((a) => a.legacy)
              ? 'Picked from what ladder players pair with your Pokémon, plus your game plan, shared weaknesses and missing roles.'
              : 'Picked for how well they fit your team: your weaknesses, the meta Pokémon you struggle with, missing roles and your game plan.'}
            {' '}They aren't locked, so the evolution can still replace them.
          </p>
        )}
        <HowPicked testid="autofill-how" niche={niche} />
        {testing && (
          <div className="mt-3 rounded-xl bg-lav-50 p-3" data-testid="autofill-testing">
            <div className="flex items-center gap-2 text-sm text-lav-900"><Spinner /> Testing the picks in battles vs the meta… {testing.total ? `${testing.done}/${testing.total}` : ''}</div>
            <div className="mt-2 h-2 rounded-full bg-lav-200 overflow-hidden"><div className="h-full bg-violet-500" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
        {fill && fill.tested && !testing && present.some((a) => a.tested) && (
          <p className="mt-2 text-xs text-lav-600" data-testid="autofill-tested">Battle-checked: {fill.tested.battles} battles in {fill.tested.seconds} s.</p>
        )}
        <ul className="space-y-3 mt-3">
          {present.map((a) => <AddedRow key={a.species} a={a} busy={busy} onSwap={onSwap} onRemove={onRemove} />)}
        </ul>
        {n >= 1 && n < 6 && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="text-sm text-lav-700">{6 - n} empty slot{6 - n === 1 ? '' : 's'}.</span>
            <Button kind="soft" onClick={onFill} disabled={busy} data-testid="autofill-fill">Fill empty slots</Button>
          </div>
        )}
        {onNiche && <div className="mt-3"><NichePicker value={niche} onChange={onNiche} testid="autofill-niche" /></div>}
        {onQuick && !!niche && (
          <label className="mt-3 flex items-center gap-2 text-xs text-lav-700">
            <input type="checkbox" checked={!!quick} onChange={(e) => onQuick(e.target.checked)} data-testid="autofill-quick" />
            Quick battle check (fewer battles, faster on phones)
          </label>
        )}
      </Card>
    </div>
  );
}

function AddedRow({ a, busy, onSwap, onRemove }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-2xl bg-lav-50 p-3" data-testid="autofill-row">
      <div className="flex items-start gap-3">
        <Sprite species={a.species} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-lav-900">{a.species}</span>
            {a.win_rate != null && <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-violet-700" data-testid="autofill-winrate">{a.win_rate}% win · {a.games} battles</span>}
            {a.niche && <NicheBadge usage={a.usage} />}
            {a.replaced && <span className="text-xs text-lav-600">beat {a.replaced} in the battle check</span>}
          </div>
          <ul className="mt-1 text-sm text-lav-800 list-disc pl-4 break-words" data-testid="autofill-reason">
            {(a.why && a.why.length ? a.why : ['best overall fit for your team']).map((w) => <li key={w}>{w}</li>)}
          </ul>
          {a.niche_note && <p className="mt-1 text-xs text-amber-800 break-words" data-testid="niche-note">{a.niche_note}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {a.alternatives && a.alternatives.length > 0 && (
              <Button kind="white" className="!py-1 !px-3 text-xs" onClick={() => setOpen(!open)} disabled={busy} data-testid="autofill-swap">Swap</Button>
            )}
            <Button kind="white" className="!py-1 !px-3 text-xs" onClick={() => onRemove(a)} disabled={busy} data-testid="autofill-remove">Remove</Button>
          </div>
        </div>
      </div>
      {open && (
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2" data-testid="autofill-alts">
          {a.alternatives.map((x) => (
            <button key={x.key || x.species} type="button" disabled={busy} onClick={() => { setOpen(false); onSwap(a, x); }}
              className="text-left rounded-xl border border-lav-200 bg-white p-2 flex items-center gap-2 hover:border-violet-400" data-testid="autofill-alt">
              <Sprite species={x.species} size={36} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-lav-900">{x.species}{x.win_rate != null ? ` · ${x.win_rate}% win` : ''}{x.niche ? ' · niche' : ''}</span>
                <span className="block text-xs text-lav-600 break-words">{(x.why || []).join('; ') || 'good overall fit'}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
