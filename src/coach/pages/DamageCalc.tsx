import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DamageEntry, MonState, PokemonSet } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { ErrorBox, Sprite, Spinner } from '../components/ui';
import { effClass, effLabel, pct, TYPE_COLORS, WEATHERS, TERRAINS, displayName } from '../lib/util';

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

function SideOpts({ label, side, onChange, mon, onMon }: { label: string; side: any; onChange: (s: any) => void; mon: any; onMon: (m: any) => void }) {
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

const fmtStats = (st?: Record<string, number>) => st ? Object.entries(st).map(([k, v]) => `${v} ${k.toUpperCase()}`).join(' / ') : '';

function RollRow({ r }: { r: DamageEntry }) {
  if (r.error) return <tr><td className="p-1">{r.move}</td><td colSpan={4} className="p-1 text-rose-300">{r.error}</td></tr>;
  if (!r.rolls || !r.rolls.length) return <tr className="border-t border-ink-700"><td className="p-1 font-semibold">{r.move}</td><td colSpan={4} className="p-1 text-slate-400">{r.category === 'Status' ? 'Status move — no damage' : (r as any).note || 'No damage (immune or no base power)'}</td></tr>;
  return (
    <tr className="border-t border-ink-700 align-top">
      <td className="p-1"><div className="font-semibold">{r.move}</div><div className="text-[10px] text-slate-400">{r.type} · {r.category}</div></td>
      <td className={`p-1 ${effClass(r.effectiveness)}`}>{effLabel(r.effectiveness)}</td>
      <td className="p-1"><div className="font-display text-base font-bold">{r.minPct}% – {r.maxPct}%</div><div className="text-[10px] text-slate-400">{r.minDamage ?? r.rolls[0]}–{r.maxDamage ?? r.rolls[15]} HP · avg {r.expectedPct}%</div></td>
      <td className="p-1"><div className="font-semibold text-neon-amber">{r.koLabel}</div>{r.ohkoChance && <div className="text-[10px] text-slate-400">OHKO {pct(r.ohkoChance.nonCrit)} (with crits {pct(r.ohkoChance.withCrit)})</div>}</td>
      <td className="p-1 font-mono text-[10px] text-slate-400">{r.rolls.join(', ')}
        <div className={r.crossCheck === 'match' ? 'text-emerald-400' : r.crossCheck === 'mismatch' ? 'text-amber-300' : 'text-slate-500'}>
          {r.crossCheck === 'match' ? '✔ @smogon/calc = Showdown sim' : r.crossCheck === 'mismatch' ? `⚠ ${r.warning}` : `cross-check unavailable${r.warning ? `: ${r.warning}` : ''}`}
        </div>
        <div className="text-slate-500">source: {r.source}</div>
        {r.itemsAppliedByCoach && r.itemsAppliedByCoach.length > 0 && <div className="text-slate-400">Reg M-D item{r.itemsAppliedByCoach.length > 1 ? 's' : ''} applied by the coach (×1.5): {r.itemsAppliedByCoach.join(', ')}</div>}
      </td>
    </tr>
  );
}

export function DamageCalc() {
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const { battleId } = useCoach();
  const battle = useQuery({ queryKey: ['battle', battleId], queryFn: () => api.battle(battleId!), enabled: !!battleId });
  const [regId, setRegId] = useState('');
  const reg = regId || battle.data?.regulationId || regs.data?.default || 'champions-vgc-2026-regmd';
  const [atk, setAtk] = useState<PokemonSet>({ ...EMPTY, species: 'Kingambit', item: 'Black Glasses', ability: 'Supreme Overlord', nature: 'Adamant', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 }, moves: ['Kowtow Cleave', 'Sucker Punch', 'Iron Head', 'Protect'] });
  const [def, setDef] = useState<PokemonSet>({ ...EMPTY, species: 'Gholdengo', item: 'Life Orb', ability: 'Good as Gold', nature: 'Modest', sp: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, moves: ['Make It Rain', 'Shadow Ball', 'Nasty Plot', 'Protect'] });
  const [aMon, setAMon] = useState({ hpPercent: 100, status: '', boosts: {} as any });
  const [dMon, setDMon] = useState({ hpPercent: 100, status: '', boosts: {} as any });
  const [aSide, setASide] = useState<any>({});
  const [dSide, setDSide] = useState<any>({});
  const [field, setField] = useState<any>({ weather: null, terrain: null });
  const [spread, setSpread] = useState(true);
  const [res, setRes] = useState<{ results: DamageEntry[]; attacker: any; defender: any } | null>(null);
  const [cand, setCand] = useState<any>(null);
  const [oppIdx, setOppIdx] = useState<number | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const st = battle.data?.state;
  const pickFrom = (m: MonState) => ({ set: { ...m.set, sp: { ...m.set.sp } }, mon: { hpPercent: m.hpPercent ?? 100, status: m.status, boosts: m.boosts || {} } });

  const calc = async () => {
    setBusy(true); setErr(null); setCand(null);
    try {
      const body = { regulationId: reg, attacker: { set: atk, ...aMon }, defender: { set: def, ...dMon }, field, attackerSide: aSide, defenderSide: dSide, spread };
      setRes(await api.damage(body));
      if (st && oppIdx !== null) {
        setCand(await api.damageCandidates({ state: st, opponentIndex: oppIdx, mine: { set: atk, ...aMon }, moves: atk.moves.filter(Boolean), field, attackerSide: aSide, defenderSide: dSide }));
      }
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const swap = () => { setAtk(def); setDef(atk); setAMon(dMon); setDMon(aMon); setASide(dSide); setDSide(aSide); setOppIdx(null); };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <h1 className="font-display text-2xl font-bold">Damage Calculator</h1>
        <label className="ml-auto text-xs"><span className="label">Regulation</span>
          <select className="input" value={reg} onChange={e => setRegId(e.target.value)}>{regs.data?.regulations.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      </div>
      <p className="text-xs text-slate-400">Numbers come from @smogon/calc (Champions data, stats computed with the Champions Stat Point formula) and are cross-checked against the Showdown Champions simulator for every move. When they disagree, the simulator value is shown with a warning.</p>
      {st && (
        <div className="panel flex flex-wrap gap-2 text-xs">
          <span className="label self-center">From current battle:</span>
          {st.sides[0].pokemon.map((m, i) => <button key={'a' + i} className="btn py-0.5 text-xs" onClick={() => { const p = pickFrom(m); setAtk(p.set); setAMon(p.mon); }}>Attacker ← my {displayName(m)}</button>)}
          {st.sides[1].pokemon.map((m, i) => <button key={'d' + i} className="btn py-0.5 text-xs" onClick={() => { const p = pickFrom(m); setDef(p.set); setDMon(p.mon); setOppIdx(i); }}>Defender ← foe {displayName(m)}</button>)}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[1fr_auto_1fr]">
        <div className="panel space-y-3"><h2 className="panel-title">Attacker</h2><SetEditor label="Attacker" value={atk} onChange={setAtk} regId={reg} /><SideOpts label="Attacker" side={aSide} onChange={setASide} mon={aMon} onMon={setAMon} /></div>
        <div className="flex flex-col items-center justify-center gap-2"><button className="btn" onClick={swap} aria-label="Swap attacker and defender">⇄</button></div>
        <div className="panel space-y-3"><h2 className="panel-title">Defender</h2><SetEditor label="Defender" value={def} onChange={s => { setDef(s); }} regId={reg} /><SideOpts label="Defender" side={dSide} onChange={setDSide} mon={dMon} onMon={setDMon} />
          {oppIdx !== null && st && <div className="text-xs text-sky-300">Defender is the opponent's {st.sides[1].pokemon[oppIdx].set.species}: ranges across its candidate sets will be shown too.</div>}</div>
      </div>
      <div className="panel flex flex-wrap items-end gap-3 text-xs">
        <span className="text-slate-400">Format follows the regulation ({regs.data?.regulations.find(r => r.id === reg)?.gameType})</span>
        <label><span className="label">Weather</span><select className="input" value={field.weather ?? ''} onChange={e => setField({ ...field, weather: e.target.value || null })}>{WEATHERS.map(w => <option key={String(w)} value={w ?? ''}>{w ?? 'none'}</option>)}</select></label>
        <label><span className="label">Terrain</span><select className="input" value={field.terrain ?? ''} onChange={e => setField({ ...field, terrain: e.target.value || null })}>{TERRAINS.map(w => <option key={String(w)} value={w ?? ''}>{w ?? 'none'}</option>)}</select></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={spread} onChange={e => setSpread(e.target.checked)} />Doubles: spread moves hit 2 targets (×0.75)</label>
        <button className="btn btn-primary ml-auto" onClick={calc} disabled={busy || !atk.species || !def.species}>Calculate</button>
      </div>
      <ErrorBox error={err} />
      {busy && <Spinner label="Calculating…" />}
      {res && (
        <div className="panel overflow-x-auto">
          <div className="mb-2 text-xs text-slate-400"><b>{res.attacker?.species}</b> {fmtStats(res.attacker?.stats)} → <b>{res.defender?.species}</b> {fmtStats(res.defender?.stats)} · current HP {res.defender?.curHP}/{res.defender?.maxHP}</div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase text-slate-400"><th className="p-1">Move</th><th className="p-1">Effect</th><th className="p-1">Damage</th><th className="p-1">KO</th><th className="p-1">All 16 rolls</th></tr></thead>
            <tbody>{res.results.map(r => <RollRow key={r.move} r={r} />)}</tbody>
          </table>
        </div>
      )}
      {cand && (
        <div className="panel">
          <h2 className="panel-title">Across the opponent's candidate sets ({cand.beliefSource})</h2>
          <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase text-slate-400"><th className="p-1">Move</th><th className="p-1">Range over candidates</th><th className="p-1">Belief-weighted OHKO chance</th></tr></thead>
            <tbody>{cand.summary.map((s: any) => <tr key={s.move} className="border-t border-ink-700"><td className="p-1">{s.move}</td><td className="p-1">{s.minPct}% – {s.maxPct}%</td><td className="p-1">{pct(s.ohkoChance)}</td></tr>)}</tbody></table>
          <details className="mt-2 text-xs"><summary className="cursor-pointer text-slate-400">Per candidate</summary>
            {cand.candidates.map((c: any, i: number) => <div key={i} className="mt-1"><b>{pct(c.weight)}</b> {c.candidate}: {c.results.map((r: any) => `${r.move} ${r.minPct}–${r.maxPct}%`).join(' · ')}</div>)}
          </details>
        </div>
      )}
    </div>
  );
}
