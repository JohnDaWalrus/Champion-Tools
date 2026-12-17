// Plain-English nature effects for showing nature changes ("Modest (+Sp. Atk, −Attack) → Timid (+Speed, −Attack)").
import { NATURES, STAT_KEYS } from './util.js';

export const STAT_LONG = { hp: 'HP', atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' };

export function natureStats(name) {
  const pm = NATURES[name];
  if (!pm || !pm[0] || pm[0] === pm[1]) return null;
  return { plus: pm[0], minus: pm[1] };
}

// "+Speed, −Attack" | "no stat change" | "" (unknown / none)
export function natureEffect(name) {
  if (!name) return '';
  if (!(name in NATURES)) return '';
  const s = natureStats(name);
  return s ? `+${STAT_LONG[s.plus]}, −${STAT_LONG[s.minus]}` : 'no stat change';
}

// "Modest (+Sp. Atk, −Attack)"
export function natureWithEffect(name) {
  if (!name) return 'none';
  const e = natureEffect(name);
  return e ? `${name} (${e})` : name;
}

const list = (xs) => xs.length <= 1 ? (xs[0] || '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

// One-line impact of switching natures, e.g. "trades Sp. Atk for Speed".
export function natureImpact(from, to) {
  const mult = (n, k) => { const s = natureStats(n); return s ? (s.plus === k ? 1 : s.minus === k ? -1 : 0) : 0; };
  const up = []; const down = [];
  for (const k of STAT_KEYS) {
    const d = mult(to, k) - mult(from, k);
    if (d > 0) up.push(STAT_LONG[k]); else if (d < 0) down.push(STAT_LONG[k]);
  }
  if (!up.length && !down.length) return 'same stats';
  if (up.length === 1 && down.length === 1) return `trades ${down[0]} for ${up[0]}`;
  const bits = [];
  if (up.length) bits.push(`more ${list(up)}`);
  if (down.length) bits.push(`less ${list(down)}`);
  return bits.join(', ');
}

// Full sentence used in change lists.
export function natureChangeText(from, to) {
  const imp = from && to ? natureImpact(from, to) : '';
  return `${natureWithEffect(from)} → ${natureWithEffect(to)}${imp ? ` — ${imp}` : ''}`;
}
