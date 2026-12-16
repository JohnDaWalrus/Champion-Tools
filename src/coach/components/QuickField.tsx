// "The field" step: who's out on each side (tap a bench sprite to swap), HP sliders, status, and one-tap chips for
// weather / terrain / Trick Room / Tailwind / screens. Everything writes the same patch ops as the full editor.
import { useEffect, useState } from 'react';
import type { BattleState, MonState } from '../types';
import type { Op } from '../lib/ops';
import { Sprite, StatusBadge, megaSpecies } from './ui';
import { MonEditor } from './Battlefield';
import { displayName, monHpPercent, hpColor } from '../lib/util';

const STATUSES: [string, string][] = [['', 'OK'], ['brn', 'BRN'], ['par', 'PAR'], ['psn', 'PSN'], ['tox', 'TOX'], ['slp', 'SLP'], ['frz', 'FRZ']];

function Chip({ on, children, onClick, label }: { on: boolean; children: React.ReactNode; onClick: () => void; label?: string }) {
  return <button type="button" aria-pressed={on} aria-label={label} onClick={onClick}
    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${on ? 'border-neon-cyan bg-cyan-500/20 text-white' : 'border-ink-600 bg-ink-900 text-slate-300'}`}>{children}</button>;
}

function HpSlider({ mon, onCommit, label }: { mon: MonState; onCommit: (v: number) => void; label: string }) {
  const [v, setV] = useState(monHpPercent(mon));
  useEffect(() => setV(monHpPercent(mon)), [mon.hp, mon.hpPercent, mon.fainted]); // eslint-disable-line
  const commit = () => { if (Math.abs(v - monHpPercent(mon)) >= 0.5) onCommit(Math.round(v)); };
  return (
    <div className="flex items-center gap-2">
      <input type="range" min={0} max={100} step={1} value={Math.round(v)} aria-label={label}
        className="h-2 min-w-0 flex-1 accent-cyan-400" onChange={e => setV(Number(e.target.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit} onTouchEnd={commit} />
      <span className={`w-11 rounded px-1 text-center text-xs font-bold text-ink-950 ${hpColor(v)}`}>{Math.round(v)}%</span>
    </div>
  );
}

function ActiveRow({ state, side, slot, onOps, onMore }: { state: BattleState; side: 0 | 1; slot: number; onOps: (ops: Op[]) => void; onMore: (mon: number) => void }) {
  const sd = state.sides[side];
  const i = sd.active[slot];
  const bench = sd.pokemon.map((m, k) => ({ m, k })).filter(x => !sd.active.includes(x.k) && !x.m.fainted);
  const swap = (k: number) => { const a = [...sd.active]; a[slot] = k; onOps([{ target: 'side', side, field: 'active', value: a }]); };
  if (i === null || i === undefined) {
    return (
      <div className="rounded-xl border border-dashed border-ink-600 p-2 text-xs text-slate-400">
        Empty slot{bench.length ? ' — tap who comes in:' : ''}
        <div className="mt-1 flex gap-1">{bench.map(({ m, k }) => <button key={k} className="rounded-lg border border-ink-600 p-0.5" onClick={() => swap(k)} aria-label={`Send in ${m.set.species}`}><Sprite species={m.set.species} size={36} /></button>)}</div>
      </div>
    );
  }
  const mon = sd.pokemon[i];
  const who = side === 0 ? 'Your' : 'Their';
  return (
    <div className={`rounded-xl border p-2 ${mon.fainted ? 'border-rose-600/60 bg-rose-950/30' : 'border-ink-600 bg-ink-900'}`} data-testid={`active-${side}-${slot}`}>
      <div className="flex items-center gap-2">
        <div className={mon.fainted ? 'opacity-40 grayscale' : ''}><Sprite species={mon.isMega ? megaSpecies(mon) : mon.set.species} back={side === 0} size={52} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate font-display text-base font-bold">{displayName(mon)}</span>
            {mon.isMega && <span className="chip bg-fuchsia-600/60">MEGA</span>}
            <StatusBadge status={mon.status} />
            {mon.fainted && <span className="chip bg-rose-700">FAINTED</span>}
          </div>
          <HpSlider mon={mon} label={`${who} ${mon.set.species} HP`} onCommit={v => onOps([{ target: 'mon', side, mon: i, field: 'hpPercent', value: v }])} />
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <select className="input w-auto py-0 text-xs" style={{ minHeight: 32 }} value={mon.status} aria-label={`${who} ${mon.set.species} status`} onChange={e => onOps([{ target: 'mon', side, mon: i, field: 'status', value: e.target.value }])}>
          {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {bench.length > 0 && <span className="ml-1 text-[11px] text-slate-400">{mon.fainted ? 'Who replaces it?' : 'Swap:'}</span>}
        {bench.map(({ m, k }) => (
          <button key={k} className={`rounded-lg border p-0.5 ${mon.fainted ? 'border-amber-400' : 'border-ink-600'}`} onClick={() => swap(k)} aria-label={`Switch ${mon.set.species} out for ${m.set.species}`} title={m.set.species}>
            <Sprite species={m.set.species} size={32} />
          </button>
        ))}
        <button className="ml-auto text-[11px] font-semibold text-sky-300 underline" onClick={() => onMore(i)}>more…</button>
      </div>
    </div>
  );
}

/** Quick field editor. `onOps` patches the battle state. */
export function QuickField({ state, onOps }: { state: BattleState; onOps: (ops: Op[]) => void }) {
  const [edit, setEdit] = useState<{ side: 0 | 1; mon: number } | null>(null);
  const f = state.field;
  const cond = (si: number, k: string) => Number(state.sides[si].conditions?.[k] || 0);
  const setCond = (si: number, k: string, turns: number) => onOps([{ target: 'side', side: si, field: `condition.${k}`, value: cond(si, k) ? 0 : turns }]);
  const weather = (w: string | null) => onOps([{ target: 'field', field: 'weather', value: f.weather === w ? null : w }]);
  const terrain = (t: string | null) => onOps([{ target: 'field', field: 'terrain', value: f.terrain === t ? null : t }]);
  return (
    <section className="panel space-y-2" aria-label="The field">
      <div className="flex items-baseline gap-2"><h2 className="panel-title mb-0">The field</h2><span className="text-[11px] text-slate-400">Turn {state.turn} · drag HP to match the game</span></div>
      <div className="label">Them</div>
      <div className="grid gap-2 sm:grid-cols-2">{state.sides[1].active.map((_, s) => <ActiveRow key={s} state={state} side={1} slot={s} onOps={onOps} onMore={m => setEdit({ side: 1, mon: m })} />)}</div>
      <div className="space-y-1.5 rounded-xl border border-ink-700 bg-ink-950/50 p-2" aria-label="Field effects">
        <div className="flex flex-wrap gap-1">
          {(['sun', 'rain', 'sand', 'snow'] as const).map(w => <Chip key={w} on={f.weather === w} onClick={() => weather(w)}>{w[0].toUpperCase() + w.slice(1)}</Chip>)}
          {(['electric', 'grassy', 'psychic', 'misty'] as const).map(t => <Chip key={t} on={f.terrain === t} onClick={() => terrain(t)}>{t[0].toUpperCase() + t.slice(1)} T.</Chip>)}
          <Chip on={f.trickRoomTurns > 0} onClick={() => onOps([{ target: 'field', field: 'trickRoomTurns', value: f.trickRoomTurns > 0 ? 0 : 4 }])}>Trick Room</Chip>
        </div>
        {[0, 1].map(si => (
          <div key={si} className="flex flex-wrap items-center gap-1">
            <span className="w-12 text-[11px] font-semibold text-slate-400">{si === 0 ? 'You' : 'Them'}</span>
            <Chip on={cond(si, 'tailwind') > 0} label={`${si === 0 ? 'Your' : 'Their'} Tailwind`} onClick={() => setCond(si, 'tailwind', 3)}>Tailwind</Chip>
            <Chip on={cond(si, 'reflect') > 0} label={`${si === 0 ? 'Your' : 'Their'} Reflect`} onClick={() => setCond(si, 'reflect', 4)}>Reflect</Chip>
            <Chip on={cond(si, 'lightScreen') > 0} label={`${si === 0 ? 'Your' : 'Their'} Light Screen`} onClick={() => setCond(si, 'lightScreen', 4)}>Light Screen</Chip>
            <Chip on={cond(si, 'auroraVeil') > 0} label={`${si === 0 ? 'Your' : 'Their'} Aurora Veil`} onClick={() => setCond(si, 'auroraVeil', 4)}>Veil</Chip>
          </div>
        ))}
      </div>
      <div className="label">You</div>
      <div className="grid gap-2 sm:grid-cols-2">{state.sides[0].active.map((_, s) => <ActiveRow key={s} state={state} side={0} slot={s} onOps={onOps} onMore={m => setEdit({ side: 0, mon: m })} />)}</div>
      {edit && <MonEditor key={`${edit.side}-${edit.mon}-${state.turn}`} state={state} side={edit.side} index={edit.mon} mon={state.sides[edit.side].pokemon[edit.mon]} onOps={onOps} onClose={() => setEdit(null)} />}
    </section>
  );
}
