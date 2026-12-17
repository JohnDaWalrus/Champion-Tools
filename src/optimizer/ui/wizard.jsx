import { backgroundNote } from '../../shared/background';
import React, { useEffect, useState } from 'react';
import { api, emptyRules, fmtDuration, slotLocked, spSummary, STATS, plainTeam } from './api.js';
import {
  BackIcon, Button, Check, Chip, ErrorBox, ItemIcon, LockIcon, MovePill, MultiSelect, NatureText, Spinner, Sprite, StarIcon,
} from './ui.jsx';
import { GamePlanEditor, PlanLocks, planLockedSpecies } from './gameplan.jsx';
import { HowPicked, NichePicker, VarietyPicker } from './autofill.jsx';

const STEP_TEXT = {
  plan: { q: 'How do you play this team?', hint: 'Describe your game plan in plain English. The AI plays your side that way in every battle.',
       how: 'Write leads, turn-1 moves and combos, e.g. "Turn 1 Alcremie uses Decorate on Swampert while Swampert protects" or "Mega Hawlucha gives No Guard to Excadrill, then Excadrill uses OHKO moves". Tap "Understand my plan" and check the rules it made: fix or add rules with the rule builder, and use the quick-fix buttons on warnings. The Pokémon, moves and items the plan needs are locked for the evolution (you can unlock them on the next steps), and the results show how often the plan actually happened. No plan? Skip this step.' },
  1: { q: 'Which Pokémon must stay in the team?', hint: 'Tap the Pokémon that can\'t be replaced. Everything else is free to change.',
       how: 'Tap a card to keep that Pokémon on the team (it turns purple). Its item, moves and the rest can still evolve unless you lock them on the next step. Keep nothing and every slot can become any Champions-legal Pokémon from the current meta.' },
  2: { q: 'What else must stay?', hint: 'Tap any single piece to lock it, or lock a whole Pokémon.',
       how: 'Tapping an item, ability, nature, move or Stat Point chip locks exactly that piece, so the evolution never changes it. "Lock all" freezes the whole Pokémon. Locking anything on a Pokémon also keeps that Pokémon on the team.' },
  3: { q: 'Do you want to limit the replacements?', hint: 'Pick what each piece is allowed to become. Change nothing to try everything.',
       how: 'Open a dropdown and tick the options a piece may turn into: e.g. only Sitrus Berry or Leftovers for the item, or only Protect / Detect for a move. Leave a dropdown on "Anything" and the evolution tries every legal option, weighted by how often the ladder uses it. Ability and move limits apply while the Pokémon stays the same species.' },
  4: { q: 'Which Pokémon is the star of the team?', hint: 'The star always stays, is brought to every battle and leads.',
       how: 'Pick the Pokémon you want the team built around. It is kept on the team, brought to every game and sent out first, so the evolution finds partners that make it shine. Or let it optimize freely.' },
  5: { q: 'Your team plays against the current meta', hint: 'Thousands of real Pokémon Showdown battles against teams built from this month\'s ladder data.',
       how: 'Each generation, every candidate team plays the same set of battles against meta teams built from Smogon ladder usage and teammate data. The best teams survive and are mixed and mutated within your rules. At the end, your original team and the winner play the same fresh battles, so the before and after win rates are directly comparable.' },
};

const STEP_POS = { plan: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6 };

// ---------------------------------------------------------------- step: game plan
export function StepPlan({ team, setTeam, onBack, onNext }) {
  const has = (team.game_plan?.rules || []).length > 0;
  return (
    <StepFrame step="plan" onBack={onBack} actions={<Button onClick={onNext}>{has ? 'Next step' : 'Skip'}</Button>}>
      <GamePlanEditor team={team} setTeam={setTeam} />
    </StepFrame>
  );
}

function StepFrame({ step, onBack, actions, children }) {
  const [how, setHow] = useState(false);
  const t = STEP_TEXT[step];
  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex items-start gap-3 mb-6">
        <button onClick={onBack} aria-label="Back" className="mt-1 w-10 h-10 shrink-0 rounded-full bg-white border border-lav-200 hover:bg-lav-50 flex items-center justify-center text-lav-800">
          <BackIcon />
        </button>
        <div className="flex-1 min-w-0">
          <span className="inline-block rounded-full bg-lav-200/70 text-lav-800 text-xs font-bold px-2.5 py-0.5 mb-2">{STEP_POS[step]}/6</span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-lav-950 tracking-tight">{t.q}</h2>
          <div className="flex flex-wrap items-center gap-3 mt-1">
            <p className="text-lav-700">{t.hint}</p>
            <button onClick={() => setHow(!how)} className="text-sm font-semibold text-violet-700 underline underline-offset-2">{how ? 'Hide' : 'Show me how'}</button>
          </div>
          {how && <div className="mt-3 rounded-2xl bg-white border border-violet-200 p-4 text-sm text-lav-800 shadow-sm">{t.how}</div>}
        </div>
        <div className="hidden sm:flex gap-2 shrink-0">{actions}</div>
      </div>
      {children}
      <div className="sm:hidden flex justify-end gap-2 mt-6">{actions}</div>
    </div>
  );
}

// ---------------------------------------------------------------- step 1
export function Step1({ team, rules, setRules, onBack, onNext, setTeam }) {
  const planKept = planLockedSpecies(team);
  const kept = rules.filter((r) => r.keep).length + planKept.size;
  const toggle = (i) => setRules(rules.map((r, k) => (k === i ? { ...r, keep: !r.keep } : r)));
  return (
    <StepFrame step={1} onBack={onBack} actions={<Button onClick={onNext}>{kept ? 'Next step' : 'Skip'}</Button>}>
      {setTeam && <PlanLocks team={team} setTeam={setTeam} />}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        {team.pokemon.map((m, i) => {
          const byPlan = planKept.has(i);
          const on = rules[i].keep || slotLocked(rules[i]) || byPlan;
          return (
            <button key={i} onClick={() => toggle(i)} data-testid={`keep-${i}`}
              className={`relative rounded-3xl p-5 flex flex-col items-center gap-2 border-2 transition
                ${on ? 'border-violet-500 bg-violet-50 shadow-md shadow-violet-200' : 'border-transparent bg-white hover:border-lav-200'}`}>
              {on && <span className="absolute top-3 right-3 w-7 h-7 rounded-full bg-violet-600 text-white flex items-center justify-center"><Check /></span>}
              <Sprite species={m.species} size={104} />
              <div className="font-bold text-lav-950">{m.species}</div>
              {m.auto && <span className="rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold px-2" data-testid="added-badge">Added for you</span>}
              <div className="text-xs text-lav-600">{byPlan && !rules[i].keep ? 'Locked by your game plan' : on ? 'Stays in the team' : 'Can be replaced'}</div>
            </button>
          );
        })}
      </div>
    </StepFrame>
  );
}

// ---------------------------------------------------------------- step 2
export function PokemonPieces({ mon, rule, onToggle, onLockAll, mode = 'lock', options, onOption }) {
  const L = rule.locks;
  const allLocked = L.item && L.ability && L.nature && mon.moves.every((_, j) => L.moves[j]) && STATS.every(([k]) => L.sp[k]);
  const kept = rule.keep || slotLocked(rule);
  const sp = mon.sp || {};
  const spChips = STATS.filter(([k]) => sp[k] > 0);
  const o = rule.options;
  const lockMode = mode === 'lock';
  return (
    <div className={`rounded-3xl bg-white border-2 p-4 flex flex-col gap-3 ${kept && lockMode ? 'border-violet-300' : 'border-transparent'}`}>
      <div className="flex items-center gap-3">
        <Sprite species={mon.species} size={64} />
        <div className="flex-1 min-w-0">
          <div className="font-bold text-lav-950 truncate">{mon.species}</div>
          <div className="text-xs text-lav-600">{lockMode ? (kept ? 'Stays in the team' : 'Can be replaced') : (rule.keep || slotLocked(rule) ? 'Kept: species is fixed' : `${o.species.length ? o.species.length + ' replacements allowed' : 'Any replacement'}`)}</div>
        </div>
        {lockMode && (
          <button onClick={onLockAll} className={`rounded-full px-3 py-1.5 text-xs font-bold flex items-center gap-1 ${allLocked ? 'bg-fuchsia-600 text-white' : 'bg-lav-100 text-lav-800 hover:bg-lav-200'}`}>
            <LockIcon className="w-3.5 h-3.5" />{allLocked ? 'Unlock all' : 'Lock all'}
          </button>
        )}
      </div>
      {!lockMode && (
        <MultiSelect label="Pokémon" anyLabel="Any Pokémon" disabled={rule.keep || slotLocked(rule)} options={options?.species_options || []}
          value={o.species} onChange={(v) => onOption('species', v)}
          render={(x) => (<><Sprite species={x.name} size={24} /><span className="flex-1 truncate">{x.name}</span></>)} />
      )}
      <div className="flex flex-wrap gap-1.5">
        {lockMode ? (<>
          <Chip locked={L.item} onClick={() => onToggle('item')} title="Item"><ItemIcon num={mon.item_spritenum} name={mon.item} size={20} />{mon.item || 'No item'}</Chip>
          <Chip locked={L.ability} onClick={() => onToggle('ability')} title="Ability">{mon.ability || 'No ability'}</Chip>
          <Chip locked={L.nature} onClick={() => onToggle('nature')} title="Nature"><NatureText nature={mon.nature} /></Chip>
        </>) : (<>
          <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-1.5">
            <MultiSelect label={<span className="inline-flex items-center gap-1"><ItemIcon num={mon.item_spritenum} size={18} />{mon.item || 'Item'}</span>}
              anyLabel="Any" disabled={L.item} options={options?.item_options || []} value={o.item} onChange={(v) => onOption('item', v)}
              render={(x) => (<><ItemIcon num={x.spritenum} size={20} /><span className="flex-1 truncate">{x.name}</span></>)} />
            <MultiSelect label={mon.ability || 'Ability'} anyLabel="Any" disabled={L.ability} options={options?.ability_options || []}
              value={o.ability} onChange={(v) => onOption('ability', v)} />
            <MultiSelect label={mon.nature} anyLabel="Any" disabled={L.nature} options={options?.nature_options || []}
              value={o.nature} onChange={(v) => onOption('nature', v)} render={(x) => <span className="flex-1"><NatureText nature={x.name} /></span>} />
          </div>
        </>)}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {[0, 1, 2, 3].map((j) => (
          lockMode ? (
            <MovePill key={j} move={mon.moves[j]} type={(mon.move_types || [])[j]} locked={L.moves[j]} onClick={mon.moves[j] ? () => onToggle('move', j) : null} />
          ) : (
            <MultiSelect key={j} options={options?.move_options || []} value={o.moves[j]} onChange={(v) => onOption('move', v, j)} disabled={L.moves[j] || !mon.moves[j]}
              render={(x) => (<><span className="w-3 h-3 rounded-full shrink-0" style={{ background: typeColor(x.type) }} /><span className="flex-1 truncate">{x.name}</span></>)}
              renderButton={({ open, setOpen, count, disabled }) => (
                <MovePill move={mon.moves[j]} type={(mon.move_types || [])[j]} locked={L.moves[j]} dim={disabled && !L.moves[j]}
                  onClick={disabled ? null : () => setOpen(!open)}
                  right={!L.moves[j] && <span className={`text-[10px] font-bold shrink-0 rounded-full px-1.5 ${count ? 'bg-fuchsia-600 text-white' : 'text-lav-500'}`}>{count ? count : 'any'} ▾</span>} />
              )} />
          )
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(lockMode ? STATS : spChips).map(([k, l]) => (
          <Chip key={k} tone="white" locked={L.sp[k]} onClick={lockMode ? () => onToggle('sp', k) : null} title={`${l} Stat Points`}>
            {l} {sp[k] || 0}
          </Chip>
        ))}
        {!lockMode && !spChips.length && <span className="text-xs text-lav-500">{spSummary(sp).join(' / ')}</span>}
      </div>
    </div>
  );
}

const typeColor = (t) => ({
  Normal: '#9a9a7d', Fire: '#ef7b3a', Water: '#5b8ef0', Electric: '#f2c530', Grass: '#6cbf4a', Ice: '#7ccfcf', Fighting: '#c0302a',
  Poison: '#9b45a0', Ground: '#d9b45f', Flying: '#9a86ec', Psychic: '#f45b85', Bug: '#a5b52a', Rock: '#b49e3a', Ghost: '#6c5899',
  Dragon: '#6b3cf2', Dark: '#6b5848', Steel: '#b5b5cf', Fairy: '#e898b0',
}[t] || '#a99fd6');

export function Step2({ team, rules, setRules, onBack, onNext, setTeam }) {
  const update = (i, fn) => setRules(rules.map((r, k) => (k === i ? fn(JSON.parse(JSON.stringify(r))) : r)));
  const toggle = (i, piece, key) => update(i, (r) => {
    if (piece === 'move') r.locks.moves[key] = !r.locks.moves[key];
    else if (piece === 'sp') r.locks.sp[key] = !r.locks.sp[key];
    else r.locks[piece] = !r.locks[piece];
    return r;
  });
  const lockAll = (i) => update(i, (r) => {
    const m = team.pokemon[i];
    const all = r.locks.item && r.locks.ability && r.locks.nature && m.moves.every((_, j) => r.locks.moves[j]) && STATS.every(([k]) => r.locks.sp[k]);
    const v = !all;
    r.locks = { item: v, ability: v, nature: v, moves: [0, 1, 2, 3].map((j) => v && !!m.moves[j]), sp: Object.fromEntries(STATS.map(([k]) => [k, v])) };
    return r;
  });
  return (
    <StepFrame step={2} onBack={onBack} actions={<Button onClick={onNext}>Next step</Button>}>
      {setTeam && <PlanLocks team={team} setTeam={setTeam} />}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {team.pokemon.map((m, i) => (
          <PokemonPieces key={i} mon={m} rule={rules[i]} onToggle={(p, k) => toggle(i, p, k)} onLockAll={() => lockAll(i)} />
        ))}
      </div>
    </StepFrame>
  );
}

// ---------------------------------------------------------------- step 3
export function Step3({ team, rules, setRules, onBack, onNext, formatId, initialOptions = null }) {
  const [opts, setOpts] = useState(initialOptions);
  const [error, setError] = useState(null);
  const load = () => { setError(null); api.options(plainTeam(team)).then(setOpts).catch(setError); };
  useEffect(load, [team, formatId]);
  const setOption = (i, piece, value, j) => setRules(rules.map((r, k) => {
    if (k !== i) return r;
    const n = JSON.parse(JSON.stringify(r));
    if (piece === 'move') n.options.moves[j] = value; else n.options[piece] = value;
    return n;
  }));
  const limited = rules.some((r) => r.options.species.length || r.options.item.length || r.options.ability.length || r.options.nature.length || r.options.moves.some((m) => m.length));
  return (
    <StepFrame step={3} onBack={onBack} actions={<Button onClick={onNext}>{limited ? 'Next step' : 'Skip'}</Button>}>
      <div className="mb-3 rounded-2xl bg-white p-3 text-sm text-lav-700" data-testid="evo-how">
        In the evolution, real battles decide which teams survive, so a Pokémon only stays if it actually wins more for your team. New Pokémon are suggested mostly from the ones players use (in our tests this evolved stronger teams than suggesting by fit); turn on Niche picks to suggest by fit to your team instead.
        <HowPicked testid="evo-how-picked" evolution />
      </div>
      <ErrorBox error={error} onRetry={load} />
      {!opts && !error && <div className="flex items-center gap-2 text-lav-700"><Spinner /> Loading the options…</div>}
      {opts && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {team.pokemon.map((m, i) => (
            <PokemonPieces key={i} mode="limit" mon={m} rule={rules[i]} options={opts.slots[i]} onOption={(p, v, j) => setOption(i, p, v, j)} />
          ))}
        </div>
      )}
    </StepFrame>
  );
}

// ---------------------------------------------------------------- step 4
export function Step4({ team, star, setStar, onBack, onNext }) {
  return (
    <StepFrame step={4} onBack={onBack} actions={<Button onClick={onNext}>Next step</Button>}>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <button onClick={() => setStar(null)} data-testid="star-free"
          className={`rounded-3xl p-5 flex flex-col items-center justify-center gap-2 border-2 min-h-[170px] transition
            ${star == null ? 'border-violet-500 bg-violet-50 shadow-md shadow-violet-200' : 'border-transparent bg-white hover:border-lav-200'}`}>
          <span className="w-16 h-16 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white flex items-center justify-center text-2xl font-black">∞</span>
          <div className="font-bold text-lav-950 text-center">Let it optimize freely</div>
          <div className="text-xs text-lav-600 text-center">No star: bring whoever wins most</div>
        </button>
        {team.pokemon.map((m, i) => (
          <button key={i} onClick={() => setStar(i)} data-testid={`star-${i}`}
            className={`relative rounded-3xl p-5 flex flex-col items-center gap-2 border-2 transition
              ${star === i ? 'border-fuchsia-500 bg-fuchsia-50 shadow-md shadow-fuchsia-200' : 'border-transparent bg-white hover:border-lav-200'}`}>
            {star === i && <span className="absolute top-3 right-3 text-fuchsia-600"><StarIcon className="w-6 h-6" /></span>}
            <Sprite species={m.species} size={96} />
            <div className="font-bold text-lav-950">{m.species}</div>
            <div className="text-xs text-lav-600">{star === i ? 'Star: always brought, leads' : 'Make the star'}</div>
          </button>
        ))}
      </div>
    </StepFrame>
  );
}

// ---------------------------------------------------------------- step 5
export const SETTINGS_DEFAULT = { generations: 100, population_size: 40, battles_per_eval: 20, ai_plays_like_me: false, opponents_like_me: false, variety: 'meta', niche: 0 };

export function summarizeRules(team, rules, star) {
  const out = [];
  team.pokemon.forEach((m, i) => {
    const r = rules[i]; const L = r.locks; const o = r.options; const bits = [];
    if (r.keep || slotLocked(r)) bits.push('stays');
    if (L.item) bits.push('item locked');
    if (L.ability) bits.push('ability locked');
    if (L.nature) bits.push('nature locked');
    const lm = L.moves.filter(Boolean).length; if (lm) bits.push(`${lm} move${lm > 1 ? 's' : ''} locked`);
    const ls = Object.values(L.sp).filter(Boolean).length; if (ls) bits.push(`${ls} stat${ls > 1 ? 's' : ''} locked`);
    if (o.species.length) bits.push(`${o.species.length} allowed replacements`);
    if (o.item.length) bits.push(`${o.item.length} allowed items`);
    if (o.ability.length) bits.push(`${o.ability.length} allowed abilities`);
    if (o.nature.length) bits.push(`${o.nature.length} allowed natures`);
    const mo = o.moves.filter((x) => x.length).length; if (mo) bits.push(`${mo} limited move slot${mo > 1 ? 's' : ''}`);
    if (star === i) bits.unshift('★ star');
    out.push({ species: m.species, text: bits.length ? bits.join(' · ') : 'free to change' });
  });
  return out;
}

export function Step5({ team, rules, star, settings, setSettings, onBack, onStart, engine, starting, startError, initialEstimate = null, initialPlaystyle = null }) {
  const [est, setEst] = useState(initialEstimate);
  const [playstyle, setPlaystyle] = useState(initialPlaystyle);
  useEffect(() => { if (!initialPlaystyle) api.playstyle().then(setPlaystyle).catch(() => {}); }, []);
  const [estErr, setEstErr] = useState(null);
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    let alive = true;
    setEstErr(null);
    const t = setTimeout(() => {
      api.estimate({ team_size: team.pokemon.length, ...settings, elite_count: 4 })
        .then((r) => alive && setEst(r)).catch((e) => alive && setEstErr(e));
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [settings.generations, settings.population_size, settings.battles_per_eval]);
  const blocked = engine && !engine.available;
  const field = (key, label, min, max, help) => (
    <label className="block">
      <span className="text-sm font-semibold text-lav-900">{label}</span>
      <input type="number" min={min} max={max} value={settings[key]}
        onChange={(e) => setSettings({ ...settings, [key]: Math.max(min, Math.min(max, parseInt(e.target.value || min, 10))) })}
        className="mt-1 w-full rounded-full border border-lav-200 px-4 py-2 outline-none focus:ring-2 focus:ring-violet-300" />
      <span className="text-xs text-lav-600">{help}</span>
    </label>
  );
  return (
    <StepFrame step={5} onBack={onBack} actions={(
      <Button kind="magenta" onClick={onStart} disabled={blocked || starting}>{starting ? <Spinner /> : null}Start the evolution</Button>
    )}>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 rounded-3xl bg-white p-6 flex flex-col items-center text-center gap-4">
          <div className="flex flex-wrap justify-center gap-2">
            {team.pokemon.map((m, i) => (
              <div key={i} className="relative">
                <Sprite species={m.species} size={72} />
                {star === i && <StarIcon className="w-5 h-5 text-fuchsia-600 absolute -top-1 -right-1" />}
              </div>
            ))}
          </div>
          <div className="text-lav-700">Estimated time</div>
          <div className="text-3xl font-extrabold text-lav-950" data-testid="estimate">
            {est ? est.text : estErr ? 'Unknown' : <Spinner className="w-6 h-6" />}
          </div>
          {est && <div className="text-xs text-lav-600">{est.battles.toLocaleString()} battles{est.battles_per_second ? ` · about ${est.battles_per_second} battles/s on this device (${est.workers} battle workers, measured just now)` : ''}</div>}
          <div className="text-xs text-lav-500 max-w-md" data-testid="background-note">{backgroundNote()}</div>
          {blocked && <div className="rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm p-3">{engine.problem}</div>}
          <ErrorBox error={startError} />
          <Button kind="magenta" className="sm:hidden" onClick={onStart} disabled={blocked || starting}>Start the evolution</Button>
          <div className="w-full rounded-2xl bg-lav-50 p-3 text-left text-sm space-y-1" data-testid="imitation">
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!settings.ai_plays_like_me} onChange={(e) => setSettings({ ...settings, ai_plays_like_me: e.target.checked })} /><b>AI plays like me</b> <span className="text-xs text-lav-600">your team's AI leans towards how you played in the Play tab</span></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!settings.opponents_like_me} onChange={(e) => setSettings({ ...settings, opponents_like_me: e.target.checked })} /><b>Opponents play like me</b> <span className="text-xs text-lav-600">the meta teams do too</span></label>
            {(team.game_plan?.rules || []).length > 0 && (
              <label className="flex items-center gap-2" data-testid="use-plan"><input type="checkbox" checked={settings.use_game_plan !== false} onChange={(e) => setSettings({ ...settings, use_game_plan: e.target.checked })} /><b>Follow my game plan</b> <span className="text-xs text-lav-600">{team.game_plan.rules.length} rule{team.game_plan.rules.length === 1 ? '' : 's'}; plan pieces stay locked</span></label>
            )}
            <div className="pt-2 border-t border-lav-100"><VarietyPicker value={settings.variety || 'meta'} onChange={(v) => setSettings({ ...settings, variety: v })} testid="evo-variety" /></div>
            <div className="pt-2 border-t border-lav-100"><NichePicker value={settings.niche || 0} onChange={(v) => setSettings({ ...settings, niche: v })} testid="evo-niche" /></div>
            <div className="text-[11px] text-lav-500">{playstyle ? (playstyle.decisions ? `Based on ${playstyle.decisions} of your decisions. It's a learned bias, not a perfect copy.` : 'No decisions yet: play a battle in the Play tab first (until then this does nothing).') : ''}</div>
          </div>
          <button className="text-sm font-semibold text-violet-700 underline" onClick={() => setAdvanced(!advanced)}>{advanced ? 'Hide settings' : 'Change the settings'}</button>
          {advanced && (
            <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
              {field('generations', 'Generations', 1, 2000, 'Rounds of evolution (default 100)')}
              {field('population_size', 'Teams per generation', 4, 200, 'Population size (default 40)')}
              {field('battles_per_eval', 'Battles per team', 4, 400, 'Per generation (default 20)')}
              <button className="text-xs text-lav-600 underline sm:col-span-3 text-left" onClick={() => setSettings({ ...settings, generations: 100, population_size: 40, battles_per_eval: 20 })}>Reset to 100 / 40 / 20</button>
            </div>
          )}
        </div>
        <div className="lg:col-span-2 rounded-3xl bg-white p-6">
          <div className="font-bold text-lav-950 mb-3">Your rules</div>
          <div className="space-y-2">
            {summarizeRules(team, rules, star).map((s, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <Sprite species={s.species} size={32} />
                <div className="min-w-0"><div className="font-semibold text-lav-950">{s.species}</div><div className="text-xs text-lav-600">{s.text}</div></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </StepFrame>
  );
}

export { emptyRules, fmtDuration };
