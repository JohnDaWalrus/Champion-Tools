import { useState } from 'react';
import type { BattleState, MonState } from '../types';
import type { Op } from '../lib/ops';
import { MonCard, HpBar, StatusBadge, BoostChips } from './ui';
import { BOOST_IDS, COND_LABEL, SIDE_FLAGS, SIDE_LAYERED, SIDE_TIMED, TERRAINS, WEATHERS, monHpPercent, displayName, toID } from '../lib/util';
import { toggleFormesOf } from '../sim/formes.js';

const FOE_SLOT = ['A', 'B'];

/** Center battlefield: opponent actives on top, mine at the bottom, bench on the sides, field strip in the middle. */
export function Battlefield({ state, onOps, readOnly = false }: { state: BattleState; onOps?: (ops: Op[]) => void; readOnly?: boolean }) {
  const [sel, setSel] = useState<{ side: number; mon: number } | null>(null);
  const [fieldOpen, setFieldOpen] = useState(false);
  const me = state.sides[0], opp = state.sides[1];
  const selMon = sel ? state.sides[sel.side].pokemon[sel.mon] : null;
  const canEdit = !readOnly && !!onOps;

  return (
    <div className="space-y-3">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${opp.active.length}, minmax(0,1fr))` }}>
        {opp.active.map((i, slot) => i === null ? <div key={slot} className="rounded-lg border border-dashed border-ink-600 p-4 text-center text-sm text-slate-500">empty</div> : (
          <MonCard key={slot} mon={opp.pokemon[i]} active label={`Foe ${FOE_SLOT[slot]}`} selected={sel?.side === 1 && sel.mon === i} onClick={canEdit ? () => setSel({ side: 1, mon: i }) : undefined} />
        ))}
      </div>
      <FieldStrip state={state} onEdit={canEdit ? () => setFieldOpen(v => !v) : undefined} />
      {fieldOpen && canEdit && <FieldEditor state={state} onOps={onOps!} />}
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${me.active.length}, minmax(0,1fr))` }}>
        {me.active.map((i, slot) => i === null ? <div key={slot} className="rounded-lg border border-dashed border-ink-600 p-4 text-center text-sm text-slate-500">empty</div> : (
          <MonCard key={slot} mon={me.pokemon[i]} active back label={`Mine ${slot + 1}`} selected={sel?.side === 0 && sel.mon === i} onClick={canEdit ? () => setSel({ side: 0, mon: i }) : undefined} />
        ))}
      </div>
      {selMon && sel && canEdit && <MonEditor key={`${sel.side}-${sel.mon}-${state.turn}`} state={state} side={sel.side} index={sel.mon} mon={selMon} onOps={onOps!} onClose={() => setSel(null)} />}
    </div>
  );
}

export function Bench({ state, side, onSelect, selected }: { state: BattleState; side: 0 | 1; onSelect?: (i: number) => void; selected?: number | null }) {
  const sd = state.sides[side];
  return (
    <div className="space-y-1.5">
      {sd.pokemon.map((m, i) => (
        <MonCard key={i} mon={m} back={side === 0} label={sd.active.includes(i) ? 'Active' : undefined} onClick={onSelect ? () => onSelect(i) : undefined} selected={selected === i} />
      ))}
    </div>
  );
}

function FieldStrip({ state, onEdit }: { state: BattleState; onEdit?: () => void }) {
  const f = state.field;
  const chips: string[] = [];
  if (f.weather) chips.push(`${f.weather}${f.weatherTurns ? ` (${f.weatherTurns})` : ''}`);
  if (f.terrain) chips.push(`${f.terrain} terrain${f.terrainTurns ? ` (${f.terrainTurns})` : ''}`);
  if (f.trickRoomTurns) chips.push(`Trick Room (${f.trickRoomTurns})`);
  if (f.gravityTurns) chips.push(`Gravity (${f.gravityTurns})`);
  const sideChips = (i: 0 | 1) => Object.entries(state.sides[i].conditions || {}).filter(([, v]) => v).map(([k, v]) => `${COND_LABEL[k] || k}${typeof v === 'number' ? ` ${v}` : ''}`);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-600 bg-gradient-to-r from-ink-850 via-ink-800 to-ink-850 px-3 py-2 text-xs">
      <span className="font-display text-sm font-bold text-neon-amber">TURN {state.turn}</span>
      {chips.length ? chips.map(c => <span key={c} className="chip bg-sky-700/50 text-sky-100">{c}</span>) : <span className="text-slate-500">clear field</span>}
      {sideChips(1).map(c => <span key={'o' + c} className="chip bg-rose-700/40 text-rose-100">Foe: {c}</span>)}
      {sideChips(0).map(c => <span key={'m' + c} className="chip bg-emerald-700/40 text-emerald-100">Mine: {c}</span>)}
      {state.sides[0].megaUsed && <span className="chip bg-fuchsia-700/50">My Mega used</span>}
      {state.sides[1].megaUsed && <span className="chip bg-fuchsia-700/50">Foe Mega used</span>}
      {onEdit && <button type="button" className="btn ml-auto py-0.5 text-xs" onClick={onEdit}>Edit field</button>}
    </div>
  );
}

function NumSel({ label, value, onChange, max = 8, allowNull = false }: { label: string; value: number | null; onChange: (v: number | null) => void; max?: number; allowNull?: boolean }) {
  return (
    <label className="flex items-center gap-1 text-xs">
      <span className="label">{label}</span>
      <select className="input w-16 py-0.5" value={value ?? ''} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} aria-label={label}>
        {allowNull && <option value="">—</option>}
        {Array.from({ length: max + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}
      </select>
    </label>
  );
}

export function FieldEditor({ state, onOps }: { state: BattleState; onOps: (ops: Op[]) => void }) {
  const f = state.field;
  return (
    <div className="panel space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className="text-xs"><span className="label">Weather</span>
          <select className="input" value={f.weather ?? ''} onChange={e => onOps([{ target: 'field', field: 'weather', value: e.target.value || null }])}>
            {WEATHERS.map(w => <option key={String(w)} value={w ?? ''}>{w ?? 'none'}</option>)}
          </select></label>
        <NumSel label="Weather turns left" value={f.weatherTurns} allowNull onChange={v => onOps([{ target: 'field', field: 'weatherTurns', value: v }])} />
        <label className="text-xs"><span className="label">Terrain</span>
          <select className="input" value={f.terrain ?? ''} onChange={e => onOps([{ target: 'field', field: 'terrain', value: e.target.value || null }])}>
            {TERRAINS.map(w => <option key={String(w)} value={w ?? ''}>{w ?? 'none'}</option>)}
          </select></label>
        <NumSel label="Terrain turns left" value={f.terrainTurns} allowNull onChange={v => onOps([{ target: 'field', field: 'terrainTurns', value: v }])} />
        <NumSel label="Trick Room turns" value={f.trickRoomTurns} max={5} onChange={v => onOps([{ target: 'field', field: 'trickRoomTurns', value: v ?? 0 }])} />
        <NumSel label="Gravity turns" value={f.gravityTurns} max={5} onChange={v => onOps([{ target: 'field', field: 'gravityTurns', value: v ?? 0 }])} />
        <label className="flex items-center gap-1 text-xs"><span className="label">Turn</span>
          <input className="input w-20" type="number" min={1} value={state.turn} onChange={e => onOps([{ target: 'turn', value: Math.max(1, Number(e.target.value) || 1) }])} /></label>
      </div>
      {[0, 1].map(si => (
        <div key={si}>
          <div className="label mb-1">{si === 0 ? 'My side' : 'Opponent side'}</div>
          <div className="flex flex-wrap gap-3">
            {SIDE_TIMED.map(k => <NumSel key={k} label={COND_LABEL[k]} max={8} value={Number(state.sides[si].conditions?.[k] || 0)} onChange={v => onOps([{ target: 'side', side: si, field: `condition.${k}`, value: v ?? 0 }])} />)}
            {SIDE_LAYERED.map(([k, mx]) => <NumSel key={k} label={COND_LABEL[k]} max={mx} value={Number(state.sides[si].conditions?.[k] || 0)} onChange={v => onOps([{ target: 'side', side: si, field: `condition.${k}`, value: v ?? 0 }])} />)}
            {SIDE_FLAGS.map(k => (
              <label key={k} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!state.sides[si].conditions?.[k]} onChange={e => onOps([{ target: 'side', side: si, field: `condition.${k}`, value: e.target.checked }])} />{COND_LABEL[k]}</label>
            ))}
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={state.sides[si].megaUsed} onChange={e => onOps([{ target: 'side', side: si, field: 'megaUsed', value: e.target.checked }])} />Mega used</label>
          </div>
        </div>
      ))}
    </div>
  );
}

export function MonEditor({ state, side, index, mon, onOps, onClose }: { state: BattleState; side: number; index: number; mon: MonState; onOps: (ops: Op[]) => void; onClose: () => void }) {
  const [hpPct, setHpPct] = useState(String(monHpPercent(mon)));
  const [hpAbs, setHpAbs] = useState(mon.hp !== null && mon.hp !== undefined ? String(mon.hp) : '');
  const base = { target: 'mon' as const, side, mon: index };
  const sd = state.sides[side];
  const slot = sd.active.indexOf(index);
  const v = mon.volatiles || {};
  return (
    <div className="panel space-y-3" aria-label={`Edit ${displayName(mon)}`}>
      <div className="flex items-center gap-2">
        <span className="panel-title mb-0">Edit {side === 0 ? 'my' : 'opponent'} {displayName(mon)}</span>
        <StatusBadge status={mon.status} />
        <button className="btn ml-auto py-0.5 text-xs" onClick={onClose}>Close</button>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <div className="space-y-1">
          <span className="label">HP %</span>
          <div className="flex gap-1">
            <input className="input" type="number" min={0} max={100} step={0.1} value={hpPct} onChange={e => setHpPct(e.target.value)} aria-label="HP percent" />
            <button className="btn" onClick={() => onOps([{ ...base, field: 'hpPercent', value: Math.max(0, Math.min(100, Number(hpPct))) }])}>Set</button>
          </div>
          {side === 0 && (<>
            <span className="label">Exact HP {mon.maxHp ? `(max ${mon.maxHp})` : ''}</span>
            <div className="flex gap-1">
              <input className="input" type="number" min={0} max={mon.maxHp} value={hpAbs} onChange={e => setHpAbs(e.target.value)} aria-label="Exact HP" />
              <button className="btn" onClick={() => onOps([{ ...base, field: 'hp', value: Math.max(0, Math.round(Number(hpAbs))) }])}>Set</button>
            </div></>)}
          <HpBar percent={monHpPercent(mon)} hp={mon.hp} maxHp={mon.maxHp} />
        </div>
        <div className="space-y-2">
          <label className="block text-xs"><span className="label">Status</span>
            <select className="input" value={mon.status} onChange={e => onOps([{ ...base, field: 'status', value: e.target.value }])}>
              {['', 'brn', 'par', 'psn', 'tox', 'slp', 'frz'].map(s => <option key={s} value={s}>{s || 'healthy'}</option>)}
            </select></label>
          <label className="block text-xs"><span className="label">Held item now</span>
            <select className="input" value={mon.itemConsumed ? '' : (mon.currentItem ?? mon.set.item)} onChange={e => onOps([{ ...base, field: 'currentItem', value: e.target.value }])}>
              <option value={mon.set.item}>{mon.set.item || '(none)'}</option>
              <option value="">consumed / knocked off</option>
            </select></label>
          <div className="flex flex-wrap gap-2 text-xs">
            <label className="flex items-center gap-1"><input type="checkbox" checked={mon.fainted} onChange={e => onOps([{ ...base, field: 'fainted', value: e.target.checked }])} />Fainted</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={mon.isMega} onChange={e => onOps([{ ...base, field: 'isMega', value: e.target.checked }])} />Mega Evolved</label>
            {toggleFormesOf(mon.set.species).map((fm: any) => (
              <label key={fm.name} className="flex items-center gap-1"><input type="checkbox" checked={mon.forme === fm.name} onChange={e => onOps([{ ...base, field: 'forme', value: e.target.checked ? fm.name : null }])} aria-label={`${mon.set.species}: ${fm.label}`} />{fm.label}</label>
            ))}
          </div>
          <NumSel label="Turns on field" value={mon.activeTurns} max={10} onChange={x => onOps([{ ...base, field: 'activeTurns', value: x ?? 0 }])} />
          {slot >= 0 && (
            <label className="block text-xs"><span className="label">Switch this slot to</span>
              <select className="input" value={index} onChange={e => { const a = [...sd.active]; a[slot] = Number(e.target.value); onOps([{ target: 'side', side, field: 'active', value: a }]); }}>
                {sd.pokemon.map((p, i) => (i === index || (!sd.active.includes(i) && !p.fainted)) ? <option key={i} value={i}>{displayName(p)}</option> : null)}
              </select></label>
          )}
        </div>
        <div className="space-y-1">
          <span className="label">Stat stages</span>
          <div className="grid grid-cols-2 gap-1">
            {BOOST_IDS.map(b => (
              <label key={b} className="flex items-center justify-between gap-1 text-xs">
                <span className="w-14 uppercase text-slate-400">{b}</span>
                <select className="input py-0.5" value={mon.boosts?.[b] ?? 0} onChange={e => onOps([{ ...base, field: `boost.${b}`, value: Number(e.target.value) }])} aria-label={`${b} stage`}>
                  {Array.from({ length: 13 }, (_, i) => i - 6).map(n => <option key={n} value={n}>{n > 0 ? `+${n}` : n}</option>)}
                </select>
              </label>
            ))}
          </div>
          <BoostChips boosts={mon.boosts} />
        </div>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-slate-300">Volatile effects &amp; PP</summary>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          <NumSel label="Taunt turns" value={Number(v.taunt || 0)} max={4} onChange={x => onOps([{ ...base, field: 'volatile.taunt', value: x || null }])} />
          <NumSel label="Confusion turns" value={Number(v.confusion || 0)} max={5} onChange={x => onOps([{ ...base, field: 'volatile.confusion', value: x || null }])} />
          <NumSel label="Perish count" value={Number(v.perishSong || 0)} max={4} onChange={x => onOps([{ ...base, field: 'volatile.perishSong', value: x || null }])} />
          <NumSel label="Protect streak" value={Number(v.protectCounter || 0)} max={4} onChange={x => onOps([{ ...base, field: 'volatile.protectCounter', value: x || null }])} />
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!v.leechSeed} onChange={e => onOps([{ ...base, field: 'volatile.leechSeed', value: e.target.checked || null }])} />Leech Seed</label>
          <label className="flex items-center gap-1"><span className="label">Substitute HP</span><input className="input w-20" type="number" min={0} defaultValue={v.substitute || 0} onBlur={e => onOps([{ ...base, field: 'volatile.substitute', value: Number(e.target.value) || null }])} /></label>
          <label className="block"><span className="label">Choice-locked into</span>
            <select className="input" value={v.choiceLock ? toID(v.choiceLock) : ''} onChange={e => onOps([{ ...base, field: 'volatile.choiceLock', value: mon.set.moves.find(m => toID(m) === e.target.value) || null }])}>
              <option value="">not locked</option>{mon.set.moves.map(m => <option key={m} value={toID(m)}>{m}</option>)}
            </select></label>
          <label className="block"><span className="label">Encore (move)</span>
            <select className="input" value={v.encore ? toID(v.encore.move) : ''} onChange={e => onOps([{ ...base, field: 'volatile.encore', value: e.target.value ? { move: e.target.value, turns: 3 } : null }])}>
              <option value="">none</option>{mon.set.moves.map(m => <option key={m} value={toID(m)}>{m}</option>)}
            </select></label>
          {side === 0 && mon.set.moves.map(m => (
            <label key={m} className="flex items-center gap-1"><span className="w-28 truncate">{m} PP</span>
              <input className="input w-16" type="number" min={0} defaultValue={mon.pp?.[toID(m)] ?? ''} placeholder="full" onBlur={e => e.target.value !== '' && onOps([{ ...base, field: `pp.${toID(m)}`, value: Number(e.target.value) }])} /></label>
          ))}
        </div>
      </details>
      <MidBattleEditor state={state} side={side} index={index} mon={mon} onOps={onOps} />
    </div>
  );
}

const LOCK_MOVES = ['outrage', 'petaldance', 'thrash', 'ragingfury'];
const CHARGE_MOVES = ['solarbeam', 'solarblade', 'meteorbeam', 'electroshot', 'skullbash', 'skyattack', 'razorwind', 'freezeshock', 'iceburn', 'fly', 'bounce', 'dig', 'dive', 'phantomforce', 'shadowforce'];
const RECHARGE_MOVES = ['hyperbeam', 'gigaimpact', 'blastburn', 'frenzyplant', 'hydrocannon', 'rockwrecker', 'roaroftime', 'prismaticlaser', 'eternabeam', 'meteorassault'];

/** Mid-battle states the simulator can now reproduce: Wish, Future Sight, two-turn moves, lock-in, recharge, Transform, Illusion. */
export function MidBattleEditor({ state, side, index, mon, onOps }: { state: BattleState; side: number; index: number; mon: MonState; onOps: (ops: Op[]) => void }) {
  const base = { target: 'mon' as const, side, mon: index };
  const sd = state.sides[side];
  const other = state.sides[1 - side];
  const slot = sd.active.indexOf(index);
  const v = mon.volatiles || {};
  const sc = ((sd as any).slotConditions || [])[slot] || {};
  const moves = mon.set.moves;
  const has = (list: string[]) => moves.filter(m => list.includes(toID(m)));
  const lock = has(LOCK_MOVES), charge = has(CHARGE_MOVES), recharge = has(RECHARGE_MOVES);
  const foeSlots = other.active.map((p, i) => ({ i, p })).filter(x => x.p !== null);
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-slate-300">Mid-battle states (Wish, Future Sight, charging, lock-in, recharge, Transform, Illusion)</summary>
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        {slot >= 0 && (<>
          <label className="block"><span className="label">Wish arriving at this slot (HP healed, 0 = none)</span>
            <input className="input" type="number" min={0} defaultValue={sc.wish?.hp ?? 0} aria-label="Wish HP"
              onBlur={e => { const n = Math.round(Number(e.target.value)); onOps([{ target: 'side', side, field: `slot.${slot}.wish`, value: n > 0 ? { hp: n } : null }]); }} /></label>
          <label className="block"><span className="label">Future Sight / Doom Desire hitting this slot</span>
            <select className="input" aria-label="Future attack" value={sc.futureMove ? `${sc.futureMove.move}|${sc.futureMove.turnsLeft}|${sc.futureMove.sourceIndex}` : ''}
              onChange={e => { const [mv, t, src] = e.target.value.split('|'); onOps([{ target: 'side', side, field: `slot.${slot}.futureMove`, value: e.target.value ? { move: mv, turnsLeft: Number(t), sourceIndex: Number(src) } : null }]); }}>
              <option value="">none</option>
              {other.pokemon.flatMap((p, i) => p.set.moves.filter(m => ['futuresight', 'doomdesire'].includes(toID(m))).flatMap(m => [1, 2].map(t =>
                <option key={`${i}${m}${t}`} value={`${m}|${t}|${i}`}>{m} from {displayName(p)} · hits {t === 1 ? 'end of this turn' : 'end of next turn'}</option>)))}
            </select></label>
        </>)}
        {lock.length > 0 && (
          <label className="block"><span className="label">Locked into (rampage)</span>
            <select className="input" aria-label="Locked move" value={v.lockedMove ? `${v.lockedMove.move}|${v.lockedMove.turnsLeft ?? 0}` : ''}
              onChange={e => { const [mv, t] = e.target.value.split('|'); onOps([{ ...base, field: 'volatile.lockedMove', value: e.target.value ? { move: mv, turnsLeft: Number(t) || null } : null }]); }}>
              <option value="">not locked</option>
              {lock.flatMap(m => [1, 2, 0].map(t => <option key={m + t} value={`${m}|${t}`}>{m} · {t ? `${t} more turn${t > 1 ? 's' : ''} incl. this one` : 'turns left unknown'}</option>))}
            </select></label>
        )}
        {charge.length > 0 && (
          <label className="block"><span className="label">Charging (fires this turn)</span>
            <select className="input" aria-label="Charging move" value={v.charging ? `${v.charging.move}|${v.charging.targetSlot ?? 1}` : ''}
              onChange={e => { const [mv, t] = e.target.value.split('|'); onOps([{ ...base, field: 'volatile.charging', value: e.target.value ? { move: mv, targetSlot: Number(t) } : null }]); }}>
              <option value="">not charging</option>
              {charge.flatMap(m => (foeSlots.length > 1 ? foeSlots : [{ i: 0 }]).map(f => <option key={m + f.i} value={`${m}|${f.i + 1}`}>{m}{foeSlots.length > 1 ? ` → foe ${'AB'[f.i]}` : ''}</option>))}
            </select></label>
        )}
        {recharge.length > 0 && (
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!v.mustRecharge} onChange={e => onOps([{ ...base, field: 'volatile.mustRecharge', value: e.target.checked || null }])} />Must recharge this turn</label>
        )}
        {slot >= 0 && (
          <label className="block"><span className="label">Transformed into (Transform / Imposter)</span>
            <select className="input" aria-label="Transformed into" value={v.transformed ? `${v.transformed.side}|${v.transformed.index}` : ''}
              onChange={e => { const [s2, i2] = e.target.value.split('|'); onOps([{ ...base, field: 'volatile.transformed', value: e.target.value ? { side: s2, index: Number(i2) } : null }]); }}>
              <option value="">not transformed</option>
              {other.active.map(i => (i === null ? null : <option key={i} value={`${side === 0 ? 'p2' : 'p1'}|${i}`}>{displayName(other.pokemon[i])}</option>))}
            </select></label>
        )}
        {toID(mon.set.ability) === 'illusion' && (
          <label className="block"><span className="label">Illusion: disguised as</span>
            <select className="input" aria-label="Illusion disguise" value={(mon as any).illusion ?? ''}
              onChange={e => onOps([{ ...base, field: 'illusion', value: e.target.value === '' ? null : Number(e.target.value) }])}>
              <option value="">no disguise</option>
              {sd.pokemon.map((p, i) => (i === index || p.fainted ? null : <option key={i} value={i}>{displayName(p)}</option>))}
            </select></label>
        )}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">Only options this Pokémon's moves/ability allow are shown. The simulator checks the combination when you analyse.</p>
    </details>
  );
}
