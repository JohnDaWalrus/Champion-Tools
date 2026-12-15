import { useMemo, useState } from 'react';
import type { BattleState, Inspect, LegalAction, MonState } from '../types';
import { api } from '../api';
import { ErrorBox, HpBar, Spinner } from './ui';
import { displayName, monHpPercent } from '../lib/util';

export function ActionSelect({ label, actions, value, onChange, id }: { label: string; actions: LegalAction[]; value: string; onChange: (k: string) => void; id: string }) {
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => actions.filter(a => !filter || a.label.toLowerCase().includes(filter.toLowerCase())), [actions, filter]);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="label">{label} ({actions.length} legal)</label>
      <input className="input" placeholder="filter…" value={filter} onChange={e => setFilter(e.target.value)} aria-label={`Filter ${label}`} />
      <select id={id} className="input" size={6} value={value} onChange={e => onChange(e.target.value)}>
        {shown.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}
      </select>
    </div>
  );
}

function fmtLog(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const p = l.split('|');
    const tag = p[1];
    const who = (s: string) => (s || '').replace(/^p1[ab]?: /, 'Your ').replace(/^p2[ab]?: /, 'Foe ');
    if (tag === 'move') out.push(`${who(p[2])} used ${p[3]}${p[4] ? ` → ${who(p[4])}` : ''}`);
    else if (tag === 'switch' || tag === 'drag') out.push(`${who(p[2])} switched in (${p[4] || ''})`);
    else if (tag === '-damage') out.push(`  ${who(p[2])} → ${p[3]}${p[4] ? ` ${p[4]}` : ''}`);
    else if (tag === '-heal') out.push(`  ${who(p[2])} healed → ${p[3]}${p[4] ? ` ${p[4]}` : ''}`);
    else if (tag === 'faint') out.push(`  ${who(p[2])} fainted!`);
    else if (tag === '-supereffective') out.push('  super effective');
    else if (tag === '-resisted') out.push('  resisted');
    else if (tag === '-crit') out.push('  critical hit!');
    else if (tag === '-miss') out.push(`  ${who(p[2])} missed`);
    else if (tag === '-fail' || tag === 'cant') out.push(`  ${who(p[2])} ${tag === 'cant' ? `can't move (${p[3]})` : 'failed'}`);
    else if (tag === '-status') out.push(`  ${who(p[2])} is now ${p[3]}`);
    else if (tag === '-boost' || tag === '-unboost') out.push(`  ${who(p[2])} ${p[3]} ${tag === '-boost' ? '+' : '-'}${p[4]}`);
    else if (tag === '-weather') out.push(`  weather: ${p[2]}${p[3] ? ' ' + p[3] : ''}`);
    else if (tag === '-fieldstart' || tag === '-sidestart') out.push(`  ${p.slice(2).join(' ')}`);
    else if (tag === '-ability' || tag === '-item' || tag === '-enditem' || tag === '-activate') out.push(`  ${who(p[2])}: ${p.slice(3).join(' ')}`);
    else if (tag === 'turn') out.push(`— turn ${p[2]} —`);
    else if (tag === 'win') out.push(`${p[2]} won the battle`);
  }
  return out;
}

interface Correction { side: number; mon: number; hpPct: string; hp: string; status: string }

/** "What happened this turn": simulate the chosen actions, preview, correct to what really happened, save. */
export function RecordTurn({ battleId, state, inspect, suggestedKey, onSaved }: { battleId: number; state: BattleState; inspect: Inspect | undefined; suggestedKey?: string | null; onSaved: () => void }) {
  const p1 = inspect?.p1Actions ?? [], p2 = inspect?.p2Actions ?? [];
  const [p1Key, setP1Key] = useState<string>(suggestedKey || p1[0]?.key || '');
  const [p2Key, setP2Key] = useState<string>(p2[0]?.key || '');
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 1e9));
  const [preview, setPreview] = useState<any>(null);
  const [corr, setCorr] = useState<Correction[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [note, setNote] = useState('');

  const k1 = p1.some(a => a.key === p1Key) ? p1Key : (suggestedKey && p1.some(a => a.key === suggestedKey) ? suggestedKey : p1[0]?.key || '');
  const k2 = p2.some(a => a.key === p2Key) ? p2Key : p2[0]?.key || '';

  const doPreview = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.scenarioTurn({ state, p1Key: k1, p2Key: k2, seed });
      setPreview(r);
      const cs: Correction[] = [];
      r.state.sides.forEach((sd: any, si: number) => sd.pokemon.forEach((m: MonState, mi: number) => {
        cs.push({ side: si, mon: mi, hpPct: String(monHpPercent(m)), hp: m.hp !== null && m.hp !== undefined ? String(m.hp) : '', status: m.status || '' });
      }));
      setCorr(cs);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const save = async () => {
    if (!preview) return;
    setBusy(true); setErr(null);
    const ops: any[] = [];
    corr.forEach(c => {
      const m: MonState = preview.state.sides[c.side].pokemon[c.mon];
      if (c.side === 0 && c.hp !== '' && Number(c.hp) !== m.hp) ops.push({ target: 'mon', side: 0, mon: c.mon, field: 'hp', value: Math.max(0, Math.round(Number(c.hp))) });
      else if (c.side === 1 && Math.abs(Number(c.hpPct) - monHpPercent(m)) > 0.05) ops.push({ target: 'mon', side: 1, mon: c.mon, field: 'hpPercent', value: Math.max(0, Math.min(100, Number(c.hpPct))) });
      if (c.status !== (m.status || '')) ops.push({ target: 'mon', side: c.side, mon: c.mon, field: 'status', value: c.status });
    });
    const events: any[] = [{ type: 'sim', p1Key: k1, p2Key: k2, seed }];
    if (ops.length) events.push({ type: 'patch', ops });
    try {
      await api.recordTurn(battleId, { events, chosenActionKey: k1, chosenActionLabel: p1.find(a => a.key === k1)?.label, note });
      setPreview(null); setCorr([]); setSeed(Math.floor(Math.random() * 1e9)); setNote('');
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const manualAdvance = async () => {
    setBusy(true); setErr(null);
    try {
      await api.recordTurn(battleId, { events: [{ type: 'patch', ops: [{ target: 'turn', value: state.turn + 1 }] }], note: note || 'manual turn (board edited by hand)' });
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  if (!inspect) return <Spinner label="Loading legal actions…" />;
  const changed = preview ? corr.filter(c => {
    const before = state.sides[c.side].pokemon[c.mon];
    const after = preview.state.sides[c.side].pokemon[c.mon];
    return state.sides[c.side].active.includes(c.mon) || preview.state.sides[c.side].active.includes(c.mon) || monHpPercent(before) !== monHpPercent(after);
  }) : [];

  return (
    <section className="panel space-y-3" aria-label="Record what happened">
      <h2 className="panel-title">What happened this turn?</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <ActionSelect id="rt-p1" label="My action" actions={p1} value={k1} onChange={setP1Key} />
        <ActionSelect id="rt-p2" label="Opponent's action (from their assumed sets)" actions={p2} value={k2} onChange={setP2Key} />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs"><span className="label">Random seed</span><input className="input w-36" type="number" value={seed} onChange={e => setSeed(Number(e.target.value))} /></label>
        <button className="btn btn-primary" onClick={doPreview} disabled={busy || !k1 || !k2}>Simulate turn (preview)</button>
        <button className="btn" onClick={manualAdvance} disabled={busy} title="Use after editing the battlefield by hand">Advance turn manually</button>
        <input className="input max-w-xs" placeholder="note (optional)" value={note} onChange={e => setNote(e.target.value)} aria-label="Turn note" />
      </div>
      <p className="text-xs text-slate-400">The preview uses the simulator with one random seed. Correct the numbers below to match what actually happened (damage rolls, crits, misses), then save. If the opponent used a move that isn't listed, record it with "Reveal" first.</p>
      <ErrorBox error={err} />
      {preview && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="max-h-64 overflow-auto rounded-lg bg-ink-950 p-2 font-mono text-[11px] leading-5 text-slate-300" aria-label="Simulated log">
            {fmtLog(preview.log).map((l, i) => <div key={i}>{l}</div>)}
          </div>
          <div className="space-y-2">
            {changed.map(c => {
              const m: MonState = preview.state.sides[c.side].pokemon[c.mon];
              const idx = corr.indexOf(c);
              const upd = (p: Partial<Correction>) => setCorr(corr.map((x, i) => i === idx ? { ...x, ...p } : x));
              return (
                <div key={`${c.side}-${c.mon}`} className="rounded border border-ink-600 p-2 text-xs">
                  <div className="mb-1 flex items-center gap-2"><b>{c.side === 0 ? 'Mine' : 'Foe'}: {displayName(m)}</b><span className="text-slate-400">sim → {monHpPercent(m)}%</span></div>
                  <div className="flex flex-wrap items-center gap-2">
                    {c.side === 0
                      ? <label>HP <input className="input w-20" type="number" value={c.hp} onChange={e => upd({ hp: e.target.value })} aria-label={`${m.set.species} actual HP`} /> / {m.maxHp}</label>
                      : <label>HP % <input className="input w-20" type="number" step={0.1} value={c.hpPct} onChange={e => upd({ hpPct: e.target.value })} aria-label={`${m.set.species} actual HP percent`} /></label>}
                    <select className="input w-28" value={c.status} onChange={e => upd({ status: e.target.value })} aria-label={`${m.set.species} status`}>
                      {['', 'brn', 'par', 'psn', 'tox', 'slp', 'frz'].map(s => <option key={s} value={s}>{s || 'healthy'}</option>)}
                    </select>
                  </div>
                  <HpBar compact percent={c.side === 0 && m.maxHp && c.hp !== '' ? (100 * Number(c.hp)) / m.maxHp : Number(c.hpPct)} />
                </div>
              );
            })}
            <button className="btn btn-primary w-full" onClick={save} disabled={busy}>Save turn &amp; update state</button>
          </div>
        </div>
      )}
    </section>
  );
}

export function RevealBox({ battleId, state, onSaved }: { battleId: number; state: BattleState; onSaved: () => void }) {
  const [mon, setMon] = useState(0);
  const [move, setMove] = useState('');
  const [item, setItem] = useState('');
  const [ability, setAbility] = useState('');
  const [msg, setMsg] = useState<string[]>([]);
  const [err, setErr] = useState<unknown>(null);
  const opp = state.sides[1].pokemon;
  const go = async () => {
    setErr(null);
    try {
      const r = await api.reveal(battleId, { mon, move: move || undefined, item: item || undefined, ability: ability || undefined });
      setMsg(r.notes.length ? r.notes : ['Recorded.']); setMove(''); setItem(''); setAbility('');
      onSaved();
    } catch (e) { setErr(e); }
  };
  return (
    <div className="space-y-2 text-xs">
      <div className="label">Reveal opponent info</div>
      <select className="input" value={mon} onChange={e => setMon(Number(e.target.value))} aria-label="Opponent Pokémon">
        {opp.map((m, i) => <option key={i} value={i}>{displayName(m)}</option>)}
      </select>
      <input className="input" placeholder="move used (e.g. Psychic)" value={move} onChange={e => setMove(e.target.value)} aria-label="Revealed move" />
      <input className="input" placeholder="item shown (e.g. Choice Scarf)" value={item} onChange={e => setItem(e.target.value)} aria-label="Revealed item" />
      <input className="input" placeholder="ability shown" value={ability} onChange={e => setAbility(e.target.value)} aria-label="Revealed ability" />
      <button className="btn w-full" onClick={go} disabled={!move && !item && !ability}>Reveal</button>
      <ErrorBox error={err} />
      {msg.map(m => <div key={m} className="text-emerald-300">{m}</div>)}
    </div>
  );
}
