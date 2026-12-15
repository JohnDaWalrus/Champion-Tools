// Shrinks raw Showdown data / usage files to what the optimizer uses. Shared by tools/optimizer/build-data.mjs and the in-browser Refresh.
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };
export const POKEDEX_KEYS = ['num', 'name', 'types', 'baseStats', 'abilities', 'baseSpecies', 'forme', 'prevo', 'changesFrom',
  'battleOnly', 'requiredItem', 'weightkg', 'isNonstandard', 'otherFormes'];
export const MOVE_KEYS = ['num', 'name', 'accuracy', 'basePower', 'category', 'pp', 'priority', 'flags', 'target', 'type',
  'secondary', 'secondaries', 'self', 'boosts', 'multihit', 'isZ', 'isMax', 'isNonstandard', 'shortDesc', 'desc', 'drain',
  'recoil', 'heal', 'status', 'volatileStatus', 'sideCondition', 'weather', 'terrain', 'pseudoWeather', 'ohko', 'critRatio', 'willCrit', 'selfSwitch', 'stallingMove', 'breaksProtect', 'overrideOffensiveStat', 'overrideDefensiveStat'];
export const ITEM_KEYS = ['num', 'name', 'spritenum', 'megaStone', 'megaEvolves', 'megaForme', 'itemUser', 'isNonstandard',
  'isPokeball', 'isBerry', 'shortDesc', 'desc'];
export const ABILITY_KEYS = ['num', 'name', 'flags', 'rating', 'isNonstandard', 'shortDesc', 'desc'];

export function stripDex(raw) {
  const { pokedex, moves, abilities, items, formats_data, learnsets, champions_learnsets, champions_formats,
    champions_moves, champions_items, champions_abilities, moves_text, items_text, abilities_text } = raw;
  const withText = (src, keys, text) => {
    const out = {};
    for (const [id, v] of Object.entries(src || {})) {
      const o = pick(v, keys);
      const t = (text || {})[id] || {};
      for (const k of ['shortDesc', 'desc']) if (t[k]) o[k] = t[k];
      out[id] = o;
    }
    return out;
  };
  const cl = {};
  for (const [id, v] of Object.entries(champions_learnsets || {})) cl[id] = Object.keys((v && v.learnset) || {});
  const fd = {};
  for (const [id, v] of Object.entries(formats_data || {})) if (v && v.isNonstandard) fd[id] = { isNonstandard: v.isNonstandard };
  const cf = {};
  for (const [id, v] of Object.entries(champions_formats || {})) cf[id] = pick(v || {}, ['tier', 'isNonstandard']);
  const nonstd = (src) => { const o = {}; for (const [id, v] of Object.entries(src || {})) if (v && 'isNonstandard' in v) o[id] = { isNonstandard: v.isNonstandard }; return o; };
  const dex = {
    pokedex: Object.fromEntries(Object.entries(pokedex || {}).map(([id, v]) => [id, pick(v, POKEDEX_KEYS)])),
    moves: withText(moves, MOVE_KEYS, moves_text),
    abilities: withText(abilities, ABILITY_KEYS, abilities_text),
    items: withText(items, ITEM_KEYS, items_text),
    formats_data: fd,
    champions_formats: cf,
    champions_moves: champions_moves || {},
    champions_items: nonstd(champions_items),
    champions_abilities: nonstd(champions_abilities),
    champions_learnsets: cl,
    learnsets: {},
  };
  // Base Gen 9 learnsets are only a fallback when the Champions learnsets give nothing for a species
  // (the desktop Dex falls back the same way). Ship only the entries such species can reach.
  const walk = (pid, src) => {
    const ids = new Set(); const seen = new Set(); const q = [pid];
    while (q.length) {
      const cur = q.shift(); if (!cur || seen.has(cur)) continue; seen.add(cur);
      const ls = src[cur]; if (ls) for (const m of (Array.isArray(ls) ? ls : Object.keys(ls.learnset || {}))) ids.add(m);
      const mon = dex.pokedex[cur] || {};
      for (const k of ['changesFrom', 'battleOnly', 'baseSpecies', 'prevo']) if (typeof mon[k] === 'string') q.push(mon[k].toLowerCase().replace(/[^a-z0-9]/g, ''));
    }
    return { ids, seen };
  };
  let fallbacks = 0;
  if (Object.keys(cl).length) {
    for (const pid of Object.keys(dex.pokedex)) {
      const mon = dex.pokedex[pid];
      if (!mon.num || mon.num <= 0) continue;
      const c = champions_formats?.[pid];
      if (!c || c.tier === 'Illegal' || c.isNonstandard) continue;
      if (walk(pid, cl).ids.size) continue;
      const base = (mon.baseSpecies || mon.name || pid).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (Object.keys(cl).some((k) => k.startsWith(base))) continue;
      for (const id of walk(pid, learnsets || {}).seen) if (learnsets?.[id]) { dex.learnsets[id] = Object.keys(learnsets[id].learnset || {}); }
      fallbacks++;
    }
  } else {
    for (const [id, v] of Object.entries(learnsets || {})) dex.learnsets[id] = Object.keys((v && v.learnset) || {});
  }
  return { dex, fallbacks };
}

const top = (arr, n) => (Array.isArray(arr) ? arr.slice(0, n) : arr);
export function stripUsage(u) {
  if (!u || !u.entries) return null;
  const out = { ...u, entries: {} };
  for (const [id, e] of Object.entries(u.entries)) {
    const o = { ...e };
    delete o.counters;
    o.spreads = top(o.spreads, 25);
    o.teammates = top(o.teammates, 40);
    o.moves = top(o.moves, 40);
    o.items = top(o.items, 25);
    if (o.stat_points) o.stat_points = Object.fromEntries(Object.entries(o.stat_points).map(([k, v]) => [k, top(v, 6)]));
    out.entries[id] = o;
  }
  return out;
}


// ---------------------------------------------------------------- compact wire format for the static snapshot
// The repo is published as a text-only snapshot with a size budget, so usage files are stored packed:
//   {id,name,pct} lists -> [name, pct] (or [name, pct, id] when id !== toId(name)); natures -> [name, pct];
//   spreads -> [nature, hp, atk, def, spa, spd, spe, pct(, from)]; stat_points -> {stat: [v, pct, v, pct, ...]};
//   species_id is the entry key. unpackUsage() rebuilds the exact original objects (same keys, same order).
import { toId } from './util.js';
const LISTS = ['abilities', 'items', 'moves', 'teammates'];
const SP = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
export function packUsage(u) {
  if (!u || !u.entries || u.packed) return u;
  const out = { ...u, packed: 1, entries: {} };
  for (const [sid, e] of Object.entries(u.entries)) {
    const o = {};
    for (const [k, v] of Object.entries(e)) {
      if (k === 'species_id' && v === sid) continue;
      if (LISTS.includes(k) && Array.isArray(v)) o[k] = v.map((x) => (toId(x.name) === x.id ? [x.name, x.pct] : [x.name, x.pct, x.id]));
      else if (k === 'natures' && Array.isArray(v)) o[k] = v.map((x) => [x.name, x.pct]);
      else if (k === 'spreads' && Array.isArray(v)) o[k] = v.map((s) => { const r = [s.nature, ...SP.map((t) => s.sp[t]), s.pct]; if (s.from !== undefined) r.push(s.from); return r; });
      else if (k === 'stat_points' && v) o[k] = Object.fromEntries(Object.entries(v).map(([t, L]) => [t, L.flatMap((x) => [x.value, x.pct])]));
      else o[k] = v;
    }
    out.entries[sid] = o;
  }
  return out;
}
export function unpackUsage(u) {
  if (!u || !u.packed) return u;
  const { packed, ...rest } = u;
  const out = { ...rest, entries: {} };
  for (const [sid, o] of Object.entries(u.entries)) {
    const e = { species_id: sid };
    for (const [k, v] of Object.entries(o)) {
      if (LISTS.includes(k)) e[k] = v.map(([name, pct, id]) => ({ id: id ?? toId(name), name, pct }));
      else if (k === 'natures') e[k] = v.map(([name, pct]) => ({ name, pct }));
      else if (k === 'spreads') e[k] = v.map((r) => { const s = { nature: r[0], sp: Object.fromEntries(SP.map((t, i) => [t, r[1 + i]])), pct: r[7] }; if (r.length > 8) s.from = r[8]; return s; });
      else if (k === 'stat_points') e[k] = Object.fromEntries(Object.entries(v).map(([t, L]) => { const a = []; for (let i = 0; i < L.length; i += 2) a.push({ value: L[i], pct: L[i + 1] }); return [t, a]; }));
      else e[k] = v;
    }
    out.entries[sid] = e;
  }
  return out;
}
