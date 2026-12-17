// Port of backend/battle/meta.py — opponent teams that look like the real ladder.
import { GENERAL_ITEMS } from './dex.js';
import { canonicalFormat, sortBy } from './util.js';

const _cache = new Map();
const setKey = (s) => [...s].sort().join('|');

export function clearMetaCache() { _cache.clear(); }

export function buildMetaTeams(dex, fmt, count = 8) {
  const ck = `${fmt}|${count}`;
  const hit = _cache.get(ck);
  if (hit && hit.dex === dex) return hit.teams;
  const real = realTeams(dex, fmt, Math.max(0, count - 2));
  const pool = dex.competitivePool(fmt, 80);
  const byName = new Map(pool.map((p) => [p.species, p]));
  const mates = (species) => {
    const out = new Map();
    for (const t of ((byName.get(species) || {}).meta || {}).teammates || []) out.set(t.name, t.pct);
    return out;
  };
  const teams = [...real];
  const seenCores = new Set(real.map((t) => setKey(t.species_order.slice(0, 2))));
  const appearances = {};
  const inReal = new Set(real.flatMap((t) => t.pokemon.map((m) => m.species)));
  const leaders = [...pool.filter((p) => !inReal.has(p.species)).map((p) => p.species), ...pool.filter((p) => inReal.has(p.species)).map((p) => p.species)];
  for (const leader of leaders) {
    if (teams.length >= count) break;
    const picked = [leader];
    while (picked.length < 6) {
      const bases = new Set(picked.map((x) => dex.baseSpecies(x)));
      const hasMega = picked.some((x) => dex.isMega(x));
      const ok = (m) => byName.has(m) && !picked.includes(m) && !bases.has(dex.baseSpecies(m)) && !(hasMega && dex.isMega(m));
      const scores = new Map();
      for (const member of picked) for (const [mate, pct] of mates(member)) if (ok(mate)) scores.set(mate, (scores.get(mate) || 0.0) + pct);
      if (scores.size) {
        let best = null; let bv = -Infinity;
        for (const [m, v] of scores) { const w = v * 0.75 ** (appearances[m] || 0); if (w > bv) { bv = w; best = m; } }
        picked.push(best);
      } else {
        const rest = pool.map((p) => p.species).filter(ok);
        if (!rest.length) break;
        picked.push(rest[0]);
      }
    }
    const core = setKey(picked.slice(0, 2));
    if (seenCores.has(core) || picked.length < 4) continue;
    seenCores.add(core);
    for (const x of picked) appearances[x] = (appearances[x] || 0) + 1;
    const mons = []; const usedItems = new Set();
    for (const species of picked) {
      const s = dex.mostUsedSet(species, fmt);
      let item = s.item;
      if (usedItems.has(item)) {
        item = ((((byName.get(species) || {}).meta || {}).items) || []).find((i) => !usedItems.has(i.name) && i.id !== 'nothing' && dex.itemFits(i.name, species, fmt))?.name || '';
      }
      if (!item) item = GENERAL_ITEMS.find((g) => !usedItems.has(g) && dex.itemFits(g, species, fmt)) || '';
      if (item) usedItems.add(item);
      mons.push({ species: s.species, item, ability: s.ability, nature: s.nature, moves: s.moves, sp: s.sp });
    }
    const name = picked.length > 1 ? `${picked[0]} + ${picked[1]}` : picked[0];
    teams.push({ name, pokemon: mons, source: 'built from ladder teammate data' });
  }
  _cache.set(ck, { dex, teams });
  return teams;
}

export function realTeams(dex, fmt, count) {
  const raw = dex.usage[canonicalFormat(fmt)] || {};
  const out = []; const chosen = []; const perPlayer = {};
  for (const t of raw.sample_teams || []) {
    if ((perPlayer[t.player || ''] || 0) >= 2) continue;
    const mons = []; let ok = true; const usedItems = new Set();
    for (const m of t.pokemon || []) {
      const sp = dex.getPokemon(m.species) ? dex.speciesName(m.species) : null;
      if (!sp || !dex.isLegal(sp, fmt)) { ok = false; break; }
      const learn = dex.learnsetIds(sp);
      const moves = (m.moves || []).filter((mv) => dex.getMove(mv) && (!learn.size || learn.has(dex.getMove(mv).id)));
      const abil = dex.speciesAbilities(sp);
      const ability = abil.includes(m.ability) ? m.ability : (abil.length ? abil[0] : '');
      let item = m.item || '';
      if (item && (!dex.itemFits(item, sp, fmt) || usedItems.has(item))) item = '';
      usedItems.add(item);
      if (moves.length < 2) { ok = false; break; }
      mons.push({ species: sp, item, ability, nature: m.nature || 'Serious', moves: moves.slice(0, 4), sp: { ...(m.sp || {}) } });
    }
    if (!ok || mons.length < 4) continue;
    const species = new Set(mons.map((x) => x.species));
    if (chosen.some((c) => [...species].filter((x) => c.has(x)).length > 3)) continue;
    chosen.push(species);
    perPlayer[t.player || ''] = (perPlayer[t.player || ''] || 0) + 1;
    const ranked = sortBy(mons, (x) => -(dex.usageEntry(x.species, fmt).usage_pct || 0));
    const core = mons.slice(0, 2).map((x) => x.species);
    out.push({ name: `${core[0]} + ${core[1]}`, pokemon: mons, species_order: ranked.map((x) => x.species),
      source: `real team sheet from a ${t.rating || 'top'}-rated Showdown Bo3 game (${t.player || 'player'})`, replay: t.replay });
    if (out.length >= count) break;
  }
  return out;
}
