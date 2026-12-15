// Port of backend/util.py + backend/config.py, plus small Python-compat helpers (round, sort keys).

export const STAT_KEYS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
export const STAT_LABELS = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
export const SP_MAX_STAT = 32;
export const SP_MAX_TOTAL = 66;

export const NATURES = {
  Hardy: [null, null], Lonely: ['atk', 'def'], Brave: ['atk', 'spe'], Adamant: ['atk', 'spa'],
  Naughty: ['atk', 'spd'], Bold: ['def', 'atk'], Docile: [null, null], Relaxed: ['def', 'spe'],
  Impish: ['def', 'spa'], Lax: ['def', 'spd'], Timid: ['spe', 'atk'], Hasty: ['spe', 'def'],
  Serious: [null, null], Jolly: ['spe', 'spa'], Naive: ['spe', 'spd'], Modest: ['spa', 'atk'],
  Mild: ['spa', 'def'], Quiet: ['spa', 'spe'], Bashful: [null, null], Rash: ['spa', 'spd'],
  Calm: ['spd', 'atk'], Gentle: ['spd', 'def'], Sassy: ['spd', 'spe'], Careful: ['spd', 'spa'],
  Quirky: [null, null],
};

export function toId(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function evToSp(ev) {
  if (!ev || ev <= 0) return 0;
  return Math.min(SP_MAX_STAT, 1 + Math.floor(Math.max(0, Math.trunc(ev) - 4) / 8));
}
export function spToEv(sp) { return !sp || sp <= 0 ? 0 : Math.min(252, 4 + (Math.trunc(sp) - 1) * 8); }

export function natureMultiplier(nature, stat) {
  const [inc, dec] = NATURES[nature] || [null, null];
  if (stat === inc && inc !== dec) return 1.1;
  if (stat === dec && inc !== dec) return 0.9;
  return 1.0;
}

export function championsStats(base, sp, nature) {
  const out = {};
  for (const k of STAT_KEYS) {
    const b = Math.trunc(base?.[k] ?? 80);
    const s = Math.trunc((sp || {})[k] || 0);
    out[k] = k === 'hp' ? (b === 1 ? 1 : b + s + 75) : Math.floor((b + s + 20) * natureMultiplier(nature, k));
  }
  return out;
}

export function spSummary(sp) {
  const parts = Object.entries(sp || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${STAT_LABELS[k]}`);
  return parts.length ? parts.join(' / ') : 'no Stat Points';
}

// ---------------------------------------------------------------- config.py
export const SHOWDOWN_DATA_BASE = 'https://play.pokemonshowdown.com/data';
export const SHOWDOWN_SPRITES_BASE = 'https://play.pokemonshowdown.com/sprites';
export const SHOWDOWN_SOURCE_BASE = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data';
export const SHOWDOWN_REPLAYS_BASE = 'https://replay.pokemonshowdown.com';
export const DATA_FILES = {
  pokedex: `${SHOWDOWN_DATA_BASE}/pokedex.json`,
  moves: `${SHOWDOWN_DATA_BASE}/moves.json`,
  abilities: `${SHOWDOWN_DATA_BASE}/abilities.js`,
  items: `${SHOWDOWN_DATA_BASE}/items.js`,
  formats_data: `${SHOWDOWN_DATA_BASE}/formats-data.js`,
  learnsets: `${SHOWDOWN_DATA_BASE}/learnsets.json`,
  moves_text: `${SHOWDOWN_SOURCE_BASE}/text/moves.ts`,
  items_text: `${SHOWDOWN_SOURCE_BASE}/text/items.ts`,
  abilities_text: `${SHOWDOWN_SOURCE_BASE}/text/abilities.ts`,
  champions_moves: `${SHOWDOWN_SOURCE_BASE}/mods/champions/moves.ts`,
  champions_items: `${SHOWDOWN_SOURCE_BASE}/mods/champions/items.ts`,
  champions_abilities: `${SHOWDOWN_SOURCE_BASE}/mods/champions/abilities.ts`,
  champions_formats: `${SHOWDOWN_SOURCE_BASE}/mods/champions/formats-data.ts`,
  champions_learnsets: `${SHOWDOWN_SOURCE_BASE}/mods/champions/learnsets.ts`,
};

export const FORMATS = {
  vgc_regmd: { name: 'VGC Reg M-D (Doubles)', reg: 'M-D', battle_mode: 'doubles', team_size: 6, bring_size: 4, level: 50, current: true,
    showdown_format: 'gen9championsvgc2026regmd', dates: 'Dec 2, 2026 – Mar 3, 2027', usage_label: 'Champions VGC ladder (Reg M-D)',
    replay_formats: [{ id: 'gen9championsvgc2026regmdbo3', sets: true, pages: 4 }, { id: 'gen9championsvgc2026regmd', sets: false, pages: 4 }] },
  bss_regmd: { name: 'BSS Reg M-D (Singles)', reg: 'M-D', battle_mode: 'singles', team_size: 6, bring_size: 3, level: 50, current: true,
    showdown_format: 'gen9championsbssregmd', dates: 'Dec 2, 2026 – Mar 3, 2027', usage_label: 'Champions Battle Stadium Singles ladder (Reg M-D)',
    replay_formats: [{ id: 'gen9championsbssregmd', sets: false, pages: 5 }], set_fallback: ['vgc_regmd', 'bss_regmc'] },
  vgc_regmc: { name: 'VGC Reg M-C (Doubles, previous)', reg: 'M-C', battle_mode: 'doubles', team_size: 6, bring_size: 4, level: 50, current: false,
    showdown_format: 'gen9championsvgc2026regmc', dates: 'ended Dec 2, 2026', usage_label: 'Champions VGC ladder (Reg M-C)', replay_formats: [] },
  bss_regmc: { name: 'BSS Reg M-C (Singles, previous)', reg: 'M-C', battle_mode: 'singles', team_size: 6, bring_size: 3, level: 50, current: false,
    showdown_format: 'gen9championsbssregmc', dates: 'ended Dec 2, 2026', usage_label: 'Champions Battle Stadium Singles ladder (Reg M-C)', replay_formats: [] },
};
export const DEFAULT_FORMAT = 'vgc_regmd';
export const FORMAT_ALIASES = { champions_doubles: 'vgc_regmd', champions_singles: 'bss_regmd' };
export const REPLAY_SAMPLE_CONCURRENCY = 4;
export const REPLAY_MAX_PER_FORMAT = 200;
export const BATTLE_CHUNK = 8;

export function canonicalFormat(fmt) {
  if (!fmt) return DEFAULT_FORMAT;
  return FORMAT_ALIASES[fmt] || fmt;
}
export function isDoubles(fmt) {
  return (FORMATS[canonicalFormat(fmt)] || FORMATS[DEFAULT_FORMAT]).battle_mode === 'doubles';
}

// ---------------------------------------------------------------- Python compat
/** Python's round(x, n): correctly rounded decimal value, ties to even. */
export function pyRound(x, n = 0) {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** n;
  const y = x * p;
  if (y / p === x && !Number.isInteger(y) && Number.isInteger(y * 2)) {
    const f = Math.floor(y);
    const r = f % 2 === 0 ? f : f + 1;
    return n ? r / p : r;
  }
  if (n === 0) {
    const r = Math.round(x);
    return Math.abs(x - Math.trunc(x)) === 0.5 ? (Math.trunc(x) % 2 === 0 ? Math.trunc(x) : Math.trunc(x) + Math.sign(x)) : r;
  }
  const s = Number(x.toFixed(n));
  return Object.is(s, -0) ? 0 : s;
}
/** f"{x:.0f}" */
export const pyFmt0 = (x) => String(pyRound(x, 0));
/** f"{x:.Nf}" */
export function pyFixed(x, n) { const r = pyRound(x, n); return r.toFixed(n); }
/** Python str() of a float rounded value: 50.0 -> "50.0", 3 -> "3" (pass isFloat for numbers that are floats in Python). */
export function pyStr(x, isFloat = true) {
  if (typeof x !== 'number') return String(x);
  if (isFloat && Number.isInteger(x)) return x.toFixed(1);
  return String(x);
}

/** Sort by a key function returning arrays (tuple compare); stable like Python's sorted. */
export function sortBy(arr, key, reverse = false) {
  const withK = arr.map((v, i) => [key(v), i, v]);
  withK.sort((a, b) => {
    const c = cmpKey(a[0], b[0]);
    return (reverse ? -c : c) || a[1] - b[1];
  });
  return withK.map((x) => x[2]);
}
export function cmpKey(a, b) {
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = cmpKey(a[i], b[i]);
      if (c) return c;
    }
    return a.length - b.length;
  }
  if (typeof a === 'boolean') { a = +a; b = +b; }
  return a < b ? -1 : a > b ? 1 : 0;
}
export const sum = (a) => a.reduce((s, x) => s + x, 0);
export const deepCopy = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
export const uniq = (a) => [...new Set(a)];
/** Python max(iterable, key=) — first maximal element */
export function maxBy(arr, key) {
  let best; let bk;
  for (const v of arr) { const k = key(v); if (best === undefined || cmpKey(k, bk) > 0) { best = v; bk = k; } }
  return best;
}
export function minBy(arr, key) {
  let best; let bk;
  for (const v of arr) { const k = key(v); if (best === undefined || cmpKey(k, bk) < 0) { best = v; bk = k; } }
  return best;
}
/** json.dumps(obj, sort_keys=True, separators=(",", ":")) */
export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}
export const nowSec = () => Date.now() / 1000;
