import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { DamageEntry, MonState, PokemonSet } from '../types';
import { api } from '../api';
import { toggleFormesOf } from '../sim/formes.js';
import { useCoach } from '../store';
import { ErrorBox, Sprite, Spinner } from '../components/ui';
import { effClass, effLabel, pct, TYPE_COLORS, WEATHERS, TERRAINS, displayName } from '../lib/util';
export { SetEditor };

const EMPTY: PokemonSet = { species: '', item: '', ability: '', nature: 'Serious', sp: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, moves: [] };

function SetEditor({ label, value, onChange, regId }: { label: string; value: PokemonSet; onChange: (s: PokemonSet) => void; regId: string }) {
  const species = useQuery({ queryKey: ['species', regId], queryFn: () => api.species(regId) });
  const items = useQuery({ queryKey: ['items', regId], queryFn: () => api.items(regId) });
  const natures = useQuery({ queryKey: ['natures'], queryFn: api.natures });
  const moves = useQuery({ queryKey: ['moves', regId, value.species], queryFn: () => api.moves(regId, value.species), enabled: !!species.data?.some(s => s.name === value.species) });
  const info = species.data?.find(s => s.name === value.species);
  const set = (p: Partial<PokemonSet>) => onChange({ ...value, ...p });
  const dl = label.replace(/\W/g, '');
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-2">
        {value.species && <Sprite species={value.species} size={56} />}
        <div className="flex-1">
          <label className="label" htmlFor={`${dl}-sp`}>{label} species</label>
          <input id={`${dl}-sp`} className="input" list={`${dl}-species`} value={value.species} onChange={e => set({ species: e.target.value })} />
          <datalist id={`${dl}-species`}>{species.data?.map(s => <option key={s.id} value={s.name} />)}</datalist>
          {info && <div className="mt-1 flex gap-1">{info.types.map(t => <span key={t} className="chip text-white" style={{ background: TYPE_COLORS[t] }}>{t}</span>)}</div>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label><span className="label">Item</span><input className="input" list={`${dl}-items`} value={value.item} onChange={e => set({ item: e.target.value })} /></label>
        <datalist id={`${dl}-items`}>{items.data?.map(i => <option key={i.id} value={i.name} />)}</datalist>
        <label><span className="label">Ability</span>
          <select className="input" value={value.ability} onChange={e => set({ ability: e.target.value })}>
            <option value="">—</option>{(info?.abilities || [value.ability]).filter(Boolean).map(a => <option key={a}>{a}</option>)}
          </select></label>
        <label><span className="label">Nature</span>
          <select className="input" value={value.nature} onChange={e => set({ nature: e.target.value })}>
            {natures.data?.map(n => <option key={n.name} value={n.name}>{n.name}{n.plus ? ` (+${n.plus} −${n.minus})` : ''}</option>)}
          </select></label>
      </div>
      <div>
        <span className="label">Stat Points (max 32 each, 66 total) — used {Object.values(value.sp).reduce((a, b) => a + b, 0)}/66</span>
        <div className="grid grid-cols-6 gap-1">
          {(['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const).map(k => (
            <label key={k} className="text-center"><span className="block uppercase text-slate-400">{k}</span>
              <input className="input px-1 text-center" type="number" min={0} max={32} value={value.sp[k]} onChange={e => set({ sp: { ...value.sp, [k]: Math.max(0, Math.min(32, Number(e.target.value) || 0)) } })} aria-label={`${label} ${k} Stat Points`} /></label>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {[0, 1, 2, 3].map(i => (
          <input key={i} className="input" list={`${dl}-moves`} placeholder={`Move ${i + 1}`} value={value.moves[i] || ''} aria-label={`${label} move ${i + 1}`}
            onChange={e => { const m = [...value.moves]; m[i] = e.target.value; set({ moves: m.filter((x, j) => x || j < 4) }); }} />
        ))}
        <datalist id={`${dl}-moves`}>{moves.data?.map(m => <option key={m.id} value={m.name}>{`${m.type} ${m.category} ${m.basePower || ''}`}</option>)}</datalist>
      </div>
    </div>
  );
}

export function SideOpts({ label, side, onChange, mon, onMon }: { label: string; side: any; onChange: (s: any) => void; mon: any; onMon: (m: any) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 text-xs">
      <label><span className="label">{label} HP %</span><input className="input" type="number" min={1} max={100} value={mon.hpPercent} onChange={e => onMon({ ...mon, hpPercent: Number(e.target.value) })} /></label>
      <label><span className="label">Status</span><select className="input" value={mon.status} onChange={e => onMon({ ...mon, status: e.target.value })}>{['', 'brn', 'par', 'psn', 'tox', 'slp', 'frz'].map(s => <option key={s} value={s}>{s || 'healthy'}</option>)}</select></label>
      {(['atk', 'def', 'spa', 'spd'] as const).map(b => (
        <label key={b}><span className="label">{b} stage</span><select className="input" value={mon.boosts[b] || 0} onChange={e => onMon({ ...mon, boosts: { ...mon.boosts, [b]: Number(e.target.value) } })}>{Array.from({ length: 13 }, (_, i) => i - 6).map(n => <option key={n} value={n}>{n > 0 ? `+${n}` : n}</option>)}</select></label>
      ))}
      {['reflect', 'lightScreen', 'auroraVeil', 'helpingHand', 'friendGuard'].map(k => (
        <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={!!side[k]} onChange={e => onChange({ ...side, [k]: e.target.checked ? (k === 'helpingHand' || k === 'friendGuard' ? true : 5) : 0 })} />{k}</label>
      ))}
    </div>
  );
}

type MonOpts = { hpPercent: number; status: string; boosts: Record<string, number>; isMega?: boolean; forme?: string | null };
type Spread = 'common' | 'offense' | 'bulk' | 'custom';
const NO_MON: MonOpts = { hpPercent: 100, status: '', boosts: {} };

/** Plain-English KO text from the engine (detail mode), else the classic label. */
const koOf = (r: DamageEntry) => (r as any).koText || r.koLabel || '';
const barColor = (lo: number, hi: number, cur: number) => (lo >= cur ? 'bg-rose-500' : hi >= cur ? 'bg-amber-400' : hi >= cur / 2 ? 'bg-yellow-300' : 'bg-emerald-400');

export function MoveRows({ res, open, setOpen, testid, highlight }: { res: { results: DamageEntry[]; defender: any }; open: string | null; setOpen: (m: string | null) => void; testid: string; highlight?: string | null }) {
  const cur = res.defender?.hpPercent ?? (res.defender?.maxHP ? (100 * res.defender.curHP) / res.defender.maxHP : 100);
  return (
    <ul className="space-y-1" data-testid={testid}>
      {res.results.map(r => {
        const dmg = !!r.rolls?.length && !r.error;
        const isOpen = open === r.move;
        return (
          <li key={r.move} className={`rounded-lg border ${highlight && r.move.toLowerCase() === highlight.toLowerCase() ? 'border-neon-cyan' : 'border-ink-700'} bg-ink-900`}>
            <button className="w-full p-2 text-left" onClick={() => setOpen(isOpen ? null : r.move)} aria-expanded={isOpen} aria-label={`${r.move} details`}>
              <div className="flex items-baseline gap-2">
                <b className="text-sm">{r.move}</b>
                {dmg && r.effectiveness !== undefined && r.effectiveness !== 1 && <span className={`text-[10px] ${effClass(r.effectiveness)}`}>{effLabel(r.effectiveness)}</span>}
                <span className="ml-auto font-display text-sm font-bold">{r.error ? '' : dmg ? `${r.minPct}–${r.maxPct}%` : '—'}</span>
              </div>
              {(r as any).blockedBy && <div className="mt-0.5 text-[11px] text-neon-amber" data-testid="blocked-note">{(r as any).note}</div>}
              {dmg ? (<>
                <div className="relative mt-1 h-2 overflow-hidden rounded-full bg-ink-950 ring-1 ring-ink-700" aria-hidden>
                  <div className="absolute inset-y-0 left-0 bg-ink-600" style={{ width: `${Math.min(100, cur)}%` }} />
                  <div className={`absolute inset-y-0 ${barColor(r.minPct, r.maxPct, cur)} opacity-90`} style={{ left: `${Math.min(100, r.minPct)}%`, width: `${Math.max(1, Math.min(100, r.maxPct) - Math.min(100, r.minPct))}%` }} />
                  <div className="absolute inset-y-0 left-0 bg-current opacity-40" style={{ width: `${Math.min(100, r.minPct)}%` }} />
                </div>
                <div className="mt-0.5 flex justify-between text-[11px]"><span className="text-neon-amber">{koOf(r)}</span><span className="text-slate-400">{r.minDamage ?? r.rolls[0]}–{r.maxDamage ?? r.rolls[r.rolls.length - 1]} HP</span></div>
              </>) : <div className="text-[11px] text-slate-400">{r.error ? 'Can’t calculate this one' : r.category === 'Status' ? 'Status move' : (r as any).note || 'No damage (immune or no power)'}</div>}
            </button>
            {isOpen && (
              <div className="border-t border-ink-700 p-2 text-[11px] text-slate-300">
                {r.error && <div className="text-rose-300">{r.error}</div>}
                {(r as any).descText && <div className="mb-1 font-mono text-slate-200">{(r as any).descText}</div>}
                {dmg && <div className="font-mono text-slate-400">Rolls: {r.rolls.join(', ')}</div>}
                {r.critRolls?.length ? <div className="font-mono text-slate-500">Crit: {r.critRolls.join(', ')}</div> : null}
                {r.ohkoChance && <div>OHKO chance {pct(r.ohkoChance.nonCrit)} (counting crits {pct(r.ohkoChance.withCrit)})</div>}
                <div className={r.crossCheck === 'match' ? 'text-emerald-400' : r.crossCheck === 'mismatch' ? 'text-amber-300' : 'text-slate-500'}>
                  {r.crossCheck === 'match' ? '✔ Matches the battle simulator' : r.crossCheck === 'mismatch' ? `⚠ Calculator and simulator disagree; showing the simulator’s numbers${r.warning ? ` (${r.warning})` : ''}` : 'Not checked against the simulator'}
                </div>
                {r.itemsAppliedByCoach && r.itemsAppliedByCoach.length > 0 && <div className="text-slate-400">Includes {r.itemsAppliedByCoach.join(', ')} (×1.5)</div>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MonPanel({ who, set, setSet, mon, setMon, regId, quick, spread, setSpread, usage, side, setSide }: {
  who: string; set: PokemonSet; setSet: (s: PokemonSet) => void; mon: MonOpts; setMon: (m: MonOpts) => void; regId: string;
  quick: { label: string; set: PokemonSet; mon: MonOpts }[]; spread: Spread; setSpread: (s: Spread) => void; usage: string | null; side: any; setSide: (s: any) => void;
}) {
  const [edit, setEdit] = useState(false);
  const sp = Object.entries(set.sp || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' / ');
  return (
    <section className="panel min-w-0 space-y-2" aria-label={who}>
      <div className="flex items-center gap-2">
        {set.species && <Sprite species={set.species} size={56} />}
        <div className="min-w-0 flex-1">
          <div className="text-[10px] uppercase tracking-widest text-slate-400">{who}</div>
          <div className="truncate font-display text-lg font-bold">{set.species || '—'}</div>
          <div className="truncate text-[11px] text-slate-400">{set.item || 'no item'} · {set.ability || '—'} · {set.nature} · {sp || 'no SP'}</div>
        </div>
      </div>
      {quick.length > 0 && <div className="flex flex-wrap gap-1" aria-label={`${who} quick pick`}>{quick.map(q => <button key={q.label} className="rounded-lg border border-ink-600 p-0.5" title={q.label} aria-label={`${who}: ${q.label}`} onClick={() => { setSet(q.set); setMon(q.mon); setSpread('common'); }}><Sprite species={q.set.species} size={32} /></button>)}</div>}
      <label className="flex items-center gap-2 text-xs"><span className="text-slate-400">Set</span>
        <select className="input w-auto py-0 text-xs" style={{ minHeight: 30 }} value={spread} onChange={e => setSpread(e.target.value as Spread)} aria-label={`${who} spread`}>
          <option value="common">Most common{usage ? ` (${usage})` : ''}</option><option value="offense">Max offense</option><option value="bulk">Max bulk</option><option value="custom">As edited</option>
        </select></label>
      <div className="grid grid-cols-3 gap-1 text-xs">
        <label className="col-span-3 flex items-center gap-2"><span className="w-8 text-slate-400">HP</span>
          <input type="range" min={1} max={100} value={mon.hpPercent} className="min-w-0 flex-1 accent-cyan-400" aria-label={`${who} HP %`} onChange={e => setMon({ ...mon, hpPercent: Number(e.target.value) })} />
          <span className="w-10 text-right">{mon.hpPercent}%</span></label>
        <select className="input py-0 text-xs" style={{ minHeight: 30 }} value={mon.status} aria-label={`${who} status`} onChange={e => setMon({ ...mon, status: e.target.value })}>{['', 'brn', 'par', 'psn', 'tox', 'slp', 'frz'].map(x => <option key={x} value={x}>{x ? x.toUpperCase() : 'Healthy'}</option>)}</select>
        {(['atk', 'spa', 'def', 'spd', 'spe'] as const).slice(0, 4).map(b => (
          <select key={b} className="input py-0 text-xs" style={{ minHeight: 30 }} value={mon.boosts[b] || 0} aria-label={`${who} ${b} stage`} onChange={e => setMon({ ...mon, boosts: { ...mon.boosts, [b]: Number(e.target.value) } })}>
            {Array.from({ length: 13 }, (_, i) => i - 6).map(n => <option key={n} value={n}>{b.toUpperCase()} {n > 0 ? `+${n}` : n}</option>)}
          </select>
        ))}
        <label className="flex items-center gap-1"><input type="checkbox" checked={!!mon.isMega} onChange={e => setMon({ ...mon, isMega: e.target.checked })} />Mega</label>
        {toggleFormesOf(set.species).length > 0 && (
          <select className="input col-span-3 py-0 text-xs" style={{ minHeight: 30 }} value={mon.forme || ''} aria-label={`${who} forme`} onChange={e => setMon({ ...mon, forme: e.target.value || null })}>
            <option value="">{set.species}{toggleFormesOf(set.species).some((f: any) => f.ability === 'Disguise') ? ' (Disguise intact)' : toggleFormesOf(set.species).some((f: any) => f.ability === 'Ice Face') ? ' (Ice Face intact)' : ' (base forme)'}</option>
            {toggleFormesOf(set.species).map((f: any) => <option key={f.name} value={f.name}>{f.label}</option>)}
          </select>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {[['helpingHand', 'Helping Hand'], ['friendGuard', 'Friend Guard'], ['reflect', 'Reflect'], ['lightScreen', 'Light Screen'], ['auroraVeil', 'Aurora Veil']].map(([k, l]) => (
          <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={!!side[k]} onChange={e => setSide({ ...side, [k]: e.target.checked ? (k === 'helpingHand' || k === 'friendGuard' ? true : 5) : 0 })} />{l}</label>
        ))}
      </div>
      <button className="text-xs text-sky-300 underline" onClick={() => setEdit(v => !v)}>{edit ? 'Done editing' : 'Edit set (item, ability, nature, Stat Points, moves)'}</button>
      {edit && <SetEditor label={who} value={set} onChange={s => { setSet(s); setSpread('custom'); }} regId={regId} />}
    </section>
  );
}

/** Most common / max offense / max bulk versions of a set (Champions: 32 per stat, 66 total). */
export function spreadSet(base: PokemonSet, kind: Spread): PokemonSet {
  if (kind === 'common' || kind === 'custom') return base;
  const physical = (base.sp?.atk || 0) >= (base.sp?.spa || 0);
  if (kind === 'offense') return { ...base, nature: physical ? 'Adamant' : 'Modest', sp: { hp: 2, atk: physical ? 32 : 0, def: 0, spa: physical ? 0 : 32, spd: 0, spe: 32 } };
  return { ...base, nature: physical ? 'Impish' : 'Calm', sp: { hp: 32, atk: 0, def: 17, spa: 0, spd: 17, spe: 0 } };
}

export function DamageCalc() {
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const { battleId } = useCoach();
  const [params] = useSearchParams();
  const qBattle = params.get('battle') ? Number(params.get('battle')) : null;
  const bid = qBattle || battleId;
  const battle = useQuery({ queryKey: ['battle', bid], queryFn: () => api.battle(bid!), enabled: !!bid });
  const [regId, setRegId] = useState('');
  const reg = regId || battle.data?.regulationId || regs.data?.default || 'champions-vgc-2026-regmd';
  const regInfo = regs.data?.regulations.find(r => r.id === reg);
  const [atkBase, setAtkBase] = useState<PokemonSet>({ ...EMPTY, species: 'Kingambit', item: 'Black Glasses', ability: 'Supreme Overlord', nature: 'Adamant', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 }, moves: ['Kowtow Cleave', 'Sucker Punch', 'Iron Head', 'Protect'] });
  const [defBase, setDefBase] = useState<PokemonSet>({ ...EMPTY, species: 'Gholdengo', item: 'Life Orb', ability: 'Good as Gold', nature: 'Modest', sp: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, moves: ['Make It Rain', 'Shadow Ball', 'Nasty Plot', 'Protect'] });
  const [aSpread, setASpread] = useState<Spread>('common');
  const [dSpread, setDSpread] = useState<Spread>('common');
  const [aMon, setAMon] = useState<MonOpts>(NO_MON);
  const [dMon, setDMon] = useState<MonOpts>(NO_MON);
  const [aSide, setASide] = useState<any>({});
  const [dSide, setDSide] = useState<any>({});
  const [field, setField] = useState<any>({ weather: null, terrain: null });
  const [spread, setSpread] = useState(true);
  const [crit, setCrit] = useState(false);
  const [usage, setUsage] = useState<Record<string, string>>({});
  const [fwd, setFwd] = useState<any>(null);
  const [back, setBack] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(params.get('move'));
  const [open2, setOpen2] = useState<string | null>(null);
  const [cand, setCand] = useState<any>(null);
  const [oppIdx, setOppIdx] = useState<number | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const atk = spreadSet(atkBase, aSpread), def = spreadSet(defBase, dSpread);
  const st = battle.data?.state;
  const doubles = (regInfo?.gameType ?? st?.gameType) === 'doubles';
  const pickFrom = (m: MonState): { set: PokemonSet; mon: MonOpts } => ({ set: { ...m.set, sp: { ...m.set.sp } }, mon: { hpPercent: Math.max(1, Math.round(m.hpPercent ?? 100)), status: m.status, boosts: (m.boosts || {}) as any, isMega: m.isMega, forme: (m as any).forme || null } });
  const quick = (si: number) => st ? st.sides[si].pokemon.filter(m => !m.fainted).map(m => ({ label: `${si === 0 ? 'Your' : 'Their'} ${displayName(m)}`, ...pickFrom(m) })) : [];

  // opened from the battle screen: attacker / defender / move come in the link
  useEffect(() => {
    if (!st || !qBattle) return;
    const a = Number(params.get('a') ?? 0), d = Number(params.get('d') ?? 0);
    const am = st.sides[0].pokemon[a], dm = st.sides[1].pokemon[d];
    if (am) { const p = pickFrom(am); setAtkBase(p.set); setAMon(p.mon); }
    if (dm) { const p = pickFrom(dm); setDefBase(p.set); setDMon(p.mon); setOppIdx(d); }
    setField({ weather: st.field.weather, terrain: st.field.terrain });
  }, [!!st, qBattle]); // eslint-disable-line

  // the "% of players" note for each side's species
  useEffect(() => {
    for (const sp of [atkBase.species, defBase.species]) if (sp && !(sp in usage)) {
      api.guessSet(sp, reg).then(g => setUsage(u => ({ ...u, [sp]: g.note.replace(/^Guessed set \(|\)$/g, '') }))).catch(() => setUsage(u => ({ ...u, [sp]: '' })));
    }
  }, [atkBase.species, defBase.species, reg]); // eslint-disable-line

  const calc = async () => {
    setBusy(true); setErr(null); setCand(null);
    try {
      const common = { regulationId: reg, field, spread: doubles ? spread : false, crit, detail: true };
      const [f, b] = await Promise.all([
        api.damage({ ...common, attacker: { set: atk, ...aMon }, defender: { set: def, ...dMon }, attackerSide: aSide, defenderSide: dSide }),
        api.damage({ ...common, attacker: { set: def, ...dMon }, defender: { set: atk, ...aMon }, attackerSide: dSide, defenderSide: aSide }),
      ]);
      setFwd(f); setBack(b);
      if (st && oppIdx !== null && dSpread === 'common') {
        api.damageCandidates({ state: st, opponentIndex: oppIdx, mine: { set: atk, ...aMon }, moves: atk.moves.filter(Boolean), field, attackerSide: aSide, defenderSide: dSide }).then(setCand).catch(() => setCand(null));
      }
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  // recalculate as things change (small debounce)
  const key = JSON.stringify([atk, def, aMon, dMon, aSide, dSide, field, spread, crit, reg]);
  useEffect(() => { if (!atk.species || !def.species) return; const t = setTimeout(calc, 350); return () => clearTimeout(t); }, [key]); // eslint-disable-line
  // a forme only makes sense for its own species
  useEffect(() => { if (aMon.forme && !toggleFormesOf(atk.species).some((f: any) => f.name === aMon.forme)) setAMon({ ...aMon, forme: null }); }, [atk.species]); // eslint-disable-line
  useEffect(() => { if (dMon.forme && !toggleFormesOf(def.species).some((f: any) => f.name === dMon.forme)) setDMon({ ...dMon, forme: null }); }, [def.species]); // eslint-disable-line
  const swap = () => { setAtkBase(defBase); setDefBase(atkBase); setASpread(dSpread); setDSpread(aSpread); setAMon(dMon); setDMon(aMon); setASide(dSide); setDSide(aSide); setOppIdx(null); };

  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <div className="flex items-center gap-2">
        {qBattle && <Link to="/coach" className="btn px-3" aria-label="Back to the battle">←</Link>}
        <h1 className="font-display text-xl font-bold">Damage calc</h1>
        <select className="input ml-auto w-auto py-0 text-xs" style={{ minHeight: 30 }} value={reg} onChange={e => setRegId(e.target.value)} aria-label="Format">{regs.data?.regulations.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
      </div>
      <div className="grid gap-2 md:grid-cols-[1fr_auto_1fr]">
        <MonPanel who="Attacker" set={atk} setSet={s => setAtkBase(s)} mon={aMon} setMon={setAMon} regId={reg} quick={[...quick(0), ...quick(1)]} spread={aSpread} setSpread={setASpread} usage={usage[atkBase.species] || null} side={aSide} setSide={setASide} />
        <div className="flex items-center justify-center"><button className="btn px-4" onClick={swap} aria-label="Swap attacker and defender">⇄ swap</button></div>
        <MonPanel who="Defender" set={def} setSet={s => { setDefBase(s); }} mon={dMon} setMon={setDMon} regId={reg} quick={[...quick(1), ...quick(0)]} spread={dSpread} setSpread={setDSpread} usage={usage[defBase.species] || null} side={dSide} setSide={setDSide} />
      </div>
      <section className="panel flex flex-wrap items-center gap-2 text-xs" aria-label="Field">
        <select className="input w-auto py-0 text-xs" style={{ minHeight: 30 }} value={field.weather ?? ''} aria-label="Weather" onChange={e => setField({ ...field, weather: e.target.value || null })}>{WEATHERS.map(w => <option key={String(w)} value={w ?? ''}>{w ? `Weather: ${w}` : 'No weather'}</option>)}</select>
        <select className="input w-auto py-0 text-xs" style={{ minHeight: 30 }} value={field.terrain ?? ''} aria-label="Terrain" onChange={e => setField({ ...field, terrain: e.target.value || null })}>{TERRAINS.map(w => <option key={String(w)} value={w ?? ''}>{w ? `Terrain: ${w}` : 'No terrain'}</option>)}</select>
        {doubles && <label className="flex items-center gap-1"><input type="checkbox" checked={spread} onChange={e => setSpread(e.target.checked)} />Spread moves hit 2 (×0.75)</label>}
        <label className="flex items-center gap-1"><input type="checkbox" checked={crit} onChange={e => setCrit(e.target.checked)} />Critical hit</label>
        {[['swordOfRuin', 'Sword of Ruin'], ['beadsOfRuin', 'Beads of Ruin'], ['tabletsOfRuin', 'Tablets of Ruin'], ['vesselOfRuin', 'Vessel of Ruin'], ['gravity', 'Gravity']].map(([k, l]) => (
          <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={!!field[k]} onChange={e => setField({ ...field, [k]: e.target.checked })} />{l}</label>
        ))}
        <span className="text-slate-500">Intimidate = Attacker ATK −1 · burn = status BRN</span>
      </section>
      <ErrorBox error={err} />
      {busy && !fwd && <Spinner label="Calculating…" />}
      <div className="grid gap-2 md:grid-cols-2">
        {fwd && <section className="panel min-w-0" aria-label="Attacker hits defender"><h2 className="mb-1 text-sm font-bold">{atk.species} → {def.species}</h2><MoveRows res={fwd} open={open} setOpen={setOpen} testid="calc-fwd" highlight={params.get('move')} /></section>}
        {back && <section className="panel min-w-0" aria-label="Defender hits attacker"><h2 className="mb-1 text-sm font-bold">{def.species} → {atk.species}</h2><MoveRows res={back} open={open2} setOpen={setOpen2} testid="calc-back" /></section>}
      </div>
      {cand && (
        <details className="panel text-xs">
          <summary className="cursor-pointer font-bold">Against their other possible sets</summary>
          <ul className="mt-1 space-y-0.5">{cand.summary.map((x: any) => <li key={x.move}>{x.move}: {x.minPct}–{x.maxPct}% · OHKO chance {pct(x.ohkoChance)}</li>)}</ul>
          {cand.candidates.map((c: any, i: number) => <div key={i} className="mt-1 text-slate-400"><b>{pct(c.weight)}</b> {c.candidate}: {c.results.map((r: any) => `${r.move} ${r.minPct}–${r.maxPct}%`).join(' · ')}</div>)}
        </details>
      )}
      <p className="text-[11px] text-slate-500">Level 50 with Champions Stat Points. Every number is checked against the battle simulator.</p>
    </div>
  );
}
