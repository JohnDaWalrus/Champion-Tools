import { useState } from 'react';
import type { MonState } from '../types';
import { spriteUrl, spriteId, hpColor, monHpPercent, STATUS_LABEL, TYPE_COLORS, displayName } from '../lib/util';

export function Sprite({ species, back = false, size = 72, sid }: { species: string; back?: boolean; size?: number; sid?: string }) {
  const id = sid || spriteId(species);
  const sources = [
    `https://play.pokemonshowdown.com/sprites/${back ? 'gen5-back' : 'gen5'}/${id}.png`,
    `https://play.pokemonshowdown.com/sprites/${back ? 'home-back' : 'home'}/${id}.png`,
    `https://play.pokemonshowdown.com/sprites/dex/${id}.png`,
  ];
  const [i, setI] = useState(0);
  if (i >= sources.length) {
    return (
      <div role="img" aria-label={`${species} (sprite unavailable)`} style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-full border border-dashed border-ink-600 bg-ink-800 font-display text-lg font-bold text-slate-400">
        {species.slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return <img src={sources[i]} alt={species} width={size} height={size} loading="lazy" className="sprite object-contain" style={{ width: size, height: size }} onError={() => setI(i + 1)} />;
}

export function HpBar({ percent, hp, maxHp, compact = false }: { percent: number; hp?: number | null; maxHp?: number; compact?: boolean }) {
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div className="w-full" aria-label={`HP ${p.toFixed(1)}%`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}>
      <div className={`w-full overflow-hidden rounded-full bg-ink-950 ring-1 ring-ink-600 ${compact ? 'h-1.5' : 'h-2.5'}`}>
        <div className={`h-full ${hpColor(p)} transition-all`} style={{ width: `${p}%` }} />
      </div>
      {!compact && (
        <div className="mt-0.5 flex justify-between text-[11px] text-slate-400">
          <span>{p.toFixed(1)}%</span>
          {hp !== null && hp !== undefined && maxHp ? <span>{hp}/{maxHp}</span> : <span className="italic">bar only</span>}
        </div>
      )}
    </div>
  );
}

export function TypeBadge({ type }: { type: string }) {
  return <span className="chip text-white" style={{ background: TYPE_COLORS[type] || '#555' }}>{type}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  if (!status) return null;
  const s = STATUS_LABEL[status];
  return <span className={`chip ${s?.cls || 'bg-slate-600'}`}>{s?.label || status}</span>;
}

export function Unavailable({ feature, reason }: { feature: string; reason: string }) {
  return (
    <div className="rounded-lg border border-dashed border-amber-500/50 bg-amber-500/5 p-3 text-sm" role="note">
      <span className="chip mr-2 bg-amber-500/20 text-amber-300">Unavailable</span>
      <span className="font-semibold text-amber-100">{feature}</span>
      <p className="mt-1 text-xs text-amber-200/80">{reason}</p>
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return <div role="alert" className="rounded-lg border border-rose-500/60 bg-rose-500/10 p-2 text-sm text-rose-200">{msg}</div>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-300" role="status">
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-neon-cyan border-t-transparent" />{label}
    </span>
  );
}

export function BoostChips({ boosts }: { boosts: Partial<Record<string, number>> }) {
  const items = Object.entries(boosts || {}).filter(([, v]) => v);
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {items.map(([k, v]) => (
        <span key={k} className={`chip ${v! > 0 ? 'bg-emerald-600/40 text-emerald-200' : 'bg-rose-600/40 text-rose-200'}`}>{v! > 0 ? '+' : ''}{v} {k}</span>
      ))}
    </div>
  );
}

export function MonCard({ mon, back = false, active = false, onClick, selected = false, label }: { mon: MonState; back?: boolean; active?: boolean; onClick?: () => void; selected?: boolean; label?: string }) {
  const p = monHpPercent(mon);
  const body = (
    <>
      <div className="flex items-center gap-2">
        <div className={`${mon.fainted ? 'opacity-30 grayscale' : ''}`}><Sprite species={mon.isMega ? megaSpecies(mon) : mon.set.species} back={back} size={active ? 72 : 48} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            {label && <span className="chip bg-ink-700 text-slate-300">{label}</span>}
            <span className="truncate font-display text-base font-bold">{displayName(mon)}</span>
            {mon.isMega && <span className="chip bg-fuchsia-600/60">MEGA</span>}
            <StatusBadge status={mon.status} />
            {mon.fainted && <span className="chip bg-slate-700">FNT</span>}
          </div>
          <HpBar percent={p} hp={mon.hp} maxHp={mon.maxHp} compact={!active} />
          {active && <BoostChips boosts={mon.boosts} />}
        </div>
      </div>
    </>
  );
  const cls = `w-full rounded-lg border p-2 text-left transition ${selected ? 'border-neon-cyan shadow-glow' : 'border-ink-600 hover:border-ink-600/100'} ${active ? 'bg-ink-800' : 'bg-ink-900'}`;
  return onClick ? <button type="button" onClick={onClick} className={cls} aria-pressed={selected}>{body}</button> : <div className={cls}>{body}</div>;
}

export function megaSpecies(mon: MonState): string {
  const item = mon.set.item || '';
  if (/ite [XY]$/.test(item)) return `${mon.set.species}-Mega-${item.slice(-1)}`;
  return `${mon.set.species}-Mega`;
}
