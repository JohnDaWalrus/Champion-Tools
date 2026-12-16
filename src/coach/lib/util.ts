import type { BattleState, MonState } from '../types';
import { battleForme } from '../sim/formes.js';

export function toID(s: string | null | undefined): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Showdown sprite ids: "Rotom-Wash" -> "rotom-wash", "Charizard-Mega-Y" -> "charizard-megay". */
export function spriteId(species: string): string {
  const parts = species.split('-');
  const base = toID(parts[0]);
  if (parts.length === 1) return base;
  return base + '-' + toID(parts.slice(1).join(''));
}

export function spriteUrl(species: string, opts: { back?: boolean; animated?: boolean } = {}): string {
  const id = spriteId(species);
  if (opts.animated) return `https://play.pokemonshowdown.com/sprites/${opts.back ? 'ani-back' : 'ani'}/${id}.gif`;
  return `https://play.pokemonshowdown.com/sprites/${opts.back ? 'gen5-back' : 'gen5'}/${id}.png`;
}

export function itemIconUrl(item: string): string {
  return `https://play.pokemonshowdown.com/sprites/itemicons/${toID(item)}.png`;
}

export const TYPE_COLORS: Record<string, string> = {
  Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c', Ice: '#96d9d6',
  Fighting: '#c22e28', Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3', Psychic: '#f95587', Bug: '#a6b91a',
  Rock: '#b6a136', Ghost: '#735797', Dragon: '#6f35fc', Dark: '#705746', Steel: '#b7b7ce', Fairy: '#d685ad', Stellar: '#40b5a5',
};

const T = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
// Gen 6+ type chart: CHART[attack][defend]
const S = 2, H = 0.5, Z = 0;
const ROWS: number[][] = [
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, H, Z, 1, 1, H, 1],
  [1, H, H, 1, S, S, 1, 1, 1, 1, 1, S, H, 1, H, 1, S, 1],
  [1, S, H, 1, H, 1, 1, 1, S, 1, 1, 1, S, 1, H, 1, 1, 1],
  [1, 1, S, H, H, 1, 1, 1, Z, S, 1, 1, 1, 1, H, 1, 1, 1],
  [1, H, S, 1, H, 1, 1, H, S, H, 1, H, S, 1, H, 1, H, 1],
  [1, H, H, 1, S, H, 1, 1, S, S, 1, 1, 1, 1, S, 1, H, 1],
  [S, 1, 1, 1, 1, S, 1, H, 1, H, H, H, S, Z, 1, S, S, H],
  [1, 1, 1, 1, S, 1, 1, H, H, 1, 1, 1, H, H, 1, 1, Z, S],
  [1, S, 1, S, H, 1, 1, S, 1, Z, 1, H, S, 1, 1, 1, S, 1],
  [1, 1, 1, H, S, 1, S, 1, 1, 1, 1, S, H, 1, 1, 1, H, 1],
  [1, 1, 1, 1, 1, 1, S, S, 1, 1, H, 1, 1, 1, 1, Z, H, 1],
  [1, H, 1, 1, S, 1, H, H, 1, H, S, 1, 1, H, 1, S, H, H],
  [1, S, 1, 1, 1, S, H, 1, H, S, 1, S, 1, 1, 1, 1, H, 1],
  [Z, 1, 1, 1, 1, 1, 1, 1, 1, 1, S, 1, 1, S, 1, H, 1, 1],
  [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, S, 1, H, Z],
  [1, 1, 1, 1, 1, 1, H, 1, 1, 1, S, 1, 1, S, 1, H, 1, H],
  [1, H, H, H, 1, S, 1, 1, 1, 1, 1, 1, S, 1, 1, 1, H, S],
  [1, H, 1, 1, 1, 1, S, H, 1, 1, 1, 1, 1, 1, S, S, H, 1],
];

export function effectiveness(attackType: string, defendTypes: string[]): number {
  const a = T.indexOf(attackType);
  if (a < 0) return 1;
  return defendTypes.reduce((m, d) => { const j = T.indexOf(d); return j < 0 ? m : m * ROWS[a][j]; }, 1);
}

export function effClass(eff: number | undefined | null): string {
  if (eff === undefined || eff === null) return 'text-slate-300';
  if (eff === 0) return 'text-slate-500 line-through';
  if (eff >= 4) return 'text-fuchsia-300 font-bold';
  if (eff >= 2) return 'text-lime-300 font-semibold';
  if (eff <= 0.25) return 'text-rose-400';
  if (eff < 1) return 'text-orange-300';
  return 'text-slate-200';
}
export function effLabel(eff: number | undefined | null): string {
  if (eff === undefined || eff === null) return '';
  if (eff === 0) return 'no effect';
  if (eff >= 4) return '4× super effective';
  if (eff >= 2) return '2× super effective';
  if (eff <= 0.25) return '¼× resisted';
  if (eff < 1) return '½× resisted';
  return 'neutral';
}

export function pct(x: number | null | undefined, digits = 1): string {
  if (x === null || x === undefined || Number.isNaN(x)) return 'n/a';
  return `${(x * 100).toFixed(digits)}%`;
}

export function hpColor(p: number): string {
  if (p > 50) return 'bg-emerald-400';
  if (p > 20) return 'bg-amber-400';
  return 'bg-rose-500';
}

export const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  brn: { label: 'BRN', cls: 'bg-orange-600' }, par: { label: 'PAR', cls: 'bg-yellow-500 text-black' }, psn: { label: 'PSN', cls: 'bg-purple-600' },
  tox: { label: 'TOX', cls: 'bg-purple-800' }, slp: { label: 'SLP', cls: 'bg-slate-500' }, frz: { label: 'FRZ', cls: 'bg-cyan-500 text-black' },
};

export function monHpPercent(m: MonState): number {
  if (m.fainted) return 0;
  if (m.hp !== null && m.hp !== undefined && m.maxHp) return Math.round((1000 * m.hp) / m.maxHp) / 10;
  return m.hpPercent ?? 100;
}

export function displayName(m: MonState): string {
  const base = m.set.name && m.set.name !== m.set.species ? `${m.set.name} (${m.set.species})` : m.set.species;
  const f = m.forme ? battleForme(m.forme) : null;
  return f ? `${base} · ${f.label}` : base;
}

export function cloneState(s: BattleState): BattleState {
  return JSON.parse(JSON.stringify(s));
}

export const WEATHERS = [null, 'sun', 'rain', 'sand', 'snow'] as const;
export const TERRAINS = [null, 'electric', 'grassy', 'misty', 'psychic'] as const;
export const SIDE_TIMED = ['reflect', 'lightScreen', 'auroraVeil', 'tailwind', 'safeguard', 'mist'] as const;
export const SIDE_LAYERED = [['spikes', 3], ['toxicSpikes', 2]] as const;
export const SIDE_FLAGS = ['stealthRock', 'stickyWeb'] as const;
export const BOOST_IDS = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'] as const;
export const COND_LABEL: Record<string, string> = {
  reflect: 'Reflect', lightScreen: 'Light Screen', auroraVeil: 'Aurora Veil', tailwind: 'Tailwind', safeguard: 'Safeguard', mist: 'Mist',
  spikes: 'Spikes', toxicSpikes: 'Toxic Spikes', stealthRock: 'Stealth Rock', stickyWeb: 'Sticky Web',
};
