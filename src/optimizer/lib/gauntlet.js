// Opponent gauntlet: varied teams so evolution doesn't overfit to the top meta teams.
// Tiers:
//   meta       – the core meta teams (lib/meta.js: real top-rated team sheets + ladder-teammate builds)
//   real       – further real Reg team sheets from the usage data beyond the ones in `meta`
//   variants   – meta teams with alternate sets sampled from the usage distributions (items, moves, abilities, spreads)
//   archetypes – Trick Room, rain, sun, sand, snow, Tailwind offense, Psychic Terrain, redirection + setup, Perish, Mega-centric
//   niche      – teams built from low-usage (<2%) legal Pokémon with coherent sets
// Every generated set passes the set-sanity layer. Variants and niche teams are re-sampled with a different seed during
// evolution; the final before/after measurement uses one fixed, seeded gauntlet with every tier.
import { buildMetaTeams, realTeams } from './meta.js';
import { synergyModel, NICHE_USAGE } from './synergy.js';
import { repair as saneRepair, hardIssues } from './setSanity.js';
import { PyRandom } from './pyrandom.js';
import { GENERAL_ITEMS } from './dex.js';
import { NATURES, toId, canonicalFormat } from './util.js';

export const TIERS = ['meta', 'real', 'variants', 'archetypes', 'niche'];
export const TIER_LABELS = { meta: 'Core meta', real: 'Real team sheets', variants: 'Meta variants', archetypes: 'Archetypes', niche: 'Niche / unique' };
export const VARIETY = {
  meta: { label: 'Meta only', mix: { meta: 1 } },
  balanced: { label: 'Balanced', mix: { meta: 0.30, real: 0.15, variants: 0.25, archetypes: 0.15, niche: 0.15 } },
  wild: { label: 'Wild', mix: { meta: 0.15, real: 0.15, variants: 0.25, archetypes: 0.20, niche: 0.25 } },
};
const COUNTS = { real: 8, variants: 8, archetypes: 10, niche: 6 };

// setter candidates first, then abusers; the first legal ones are used, the rest of the team is filled by synergy
const ARCHETYPES = [
  { name: 'Trick Room', setters: [['Farigiraf', 'Trick Room'], ['Hatterene', 'Trick Room'], ['Sinistcha', 'Trick Room'], ['Indeedee-F', 'Trick Room'], ['Reuniclus', 'Trick Room']], core: ['Torkoal', 'Rhyperior', 'Kingambit', 'Snorlax', 'Mudsdale', 'Glimmora'], ncore: 2, tr: true },
  { name: 'Rain', setters: [['Pelipper', null, 'Drizzle'], ['Politoed', null, 'Drizzle']], core: ['Basculegion', 'Archaludon', 'Swampert', 'Palafin', 'Azumarill'], ncore: 2 },
  { name: 'Sun', setters: [['Torkoal', null, 'Drought'], ['Ninetales', null, 'Drought']], core: ['Venusaur', 'Heatran', 'Typhlosion-Hisui', 'Arcanine', 'Charizard'], ncore: 2 },
  { name: 'Sand', setters: [['Tyranitar', null, 'Sand Stream'], ['Hippowdon', null, 'Sand Stream']], core: ['Excadrill', 'Garchomp', 'Sandaconda', 'Garganacl'], ncore: 2 },
  { name: 'Snow', setters: [['Ninetales-Alola', null, 'Snow Warning'], ['Abomasnow', null, 'Snow Warning']], core: ['Baxcalibur', 'Glaceon', 'Beartic', 'Weavile', 'Mamoswine'], ncore: 2 },
  { name: 'Tailwind offense', setters: [['Whimsicott', 'Tailwind'], ['Talonflame', 'Tailwind'], ['Corviknight', 'Tailwind']], core: ['Dragonite', 'Garchomp', 'Meowscarada', 'Chandelure', 'Hydreigon'], ncore: 2 },
  { name: 'Psychic Terrain', setters: [['Indeedee', null, 'Psychic Surge'], ['Indeedee-F', null, 'Psychic Surge']], core: ['Hatterene', 'Armarouge', 'Espathra', 'Gardevoir', 'Reuniclus'], ncore: 2 },
  { name: 'Redirection + setup', setters: [['Clefable', 'Follow Me'], ['Indeedee-F', 'Follow Me'], ['Sinistcha', 'Rage Powder']], core: ['Volcarona', 'Kingambit', 'Dragonite', 'Annihilape', 'Gallade'], ncore: 2 },
  { name: 'Perish trap', setters: [['Gengar', 'Perish Song'], ['Politoed', 'Perish Song'], ['Froslass', 'Perish Song']], core: ['Whimsicott', 'Toxapex', 'Corviknight'], ncore: 1 },
  { name: 'Mega-centric', mega: true, core: [], ncore: 0 },
];

const _cache = new Map();

/** Sample a set for `species` from its usage distributions (rng), sane. Falls back to the synergy base set. */
export function sampleUsageSet(dex, fmt, species, rng, { model = null, usedItems = new Set(), trickRoom = false, keepItem = null } = {}) {
  const u = dex.usageEntry(species, fmt);
  const base = model ? model.cand(species)?.set : dex.mostUsedSet(species, fmt);
  if (!base) return null;
  const wpick = (list) => { const l = list.filter((x) => x && (x.pct ?? x.usage ?? 0) > 0); if (!l.length) return null; return rng.choices(l, l.map((x) => (x.pct ?? x.usage) + 0.5), 1)[0]; };
  const set = { ...base, moves: [...(base.moves || [])], sp: { ...(base.sp || {}) } };
  const learn = dex.learnsetIds(species);
  if ((u.moves || []).length >= 4) {
    const pool = u.moves.filter((m) => !learn.size || learn.has(toId(m.name)));
    const moves = [];
    for (let k = 0; k < 30 && moves.length < 4; k++) { const m = wpick(pool); if (m && !moves.includes(m.name)) moves.push(m.name); }
    if (moves.length >= 3) set.moves = moves;
  }
  if (!keepItem) {
    const it = wpick((u.items || []).filter((i) => i.id !== 'nothing' && !usedItems.has(i.name) && dex.itemFits(i.name, species, fmt) && !(dex.items[i.id] || {}).megaStone));
    if (it) set.item = it.name;
  } else set.item = keepItem;
  const ab = wpick((u.abilities || []).filter((a) => dex.speciesAbilities(species).includes(a.name)));
  if (ab) set.ability = ab.name;
  const sp = wpick(u.spreads || []);
  if (sp && sp.sp) { set.sp = { ...sp.sp }; if (sp.nature) set.nature = sp.nature; }
  return saneSet(dex, fmt, set, { usedItems, trickRoom, lockItem: !!keepItem });
}

function saneSet(dex, fmt, set, { usedItems = new Set(), trickRoom = false, lockItem = false } = {}) {
  const u = dex.usageEntry(set.species, fmt);
  const learn = [...dex.learnsetIds(set.species)].map((id) => dex.moves[id]).filter(Boolean);
  const moves = [...new Set([...(u.moves || []).map((m) => m.name), ...learn.sort((a, b) => (b.basePower || 0) - (a.basePower || 0)).map((m) => m.name)])]
    .filter((n) => !learn.length || learn.some((m) => m.name === n));
  const items = [...new Set([...(u.items || []).map((i) => i.name), ...GENERAL_ITEMS])].filter((i) => i && i !== 'Nothing' && !usedItems.has(i) && dex.itemFits(i, set.species, fmt) && !(dex.items[toId(i)] || {}).megaStone);
  return saneRepair(dex, set, { trickRoom, locks: { item: lockItem }, itemCandidates: () => items, moveCandidates: () => moves, natureCandidates: () => Object.keys(NATURES) }).set;
}

/** Real / built teams: only clear conflicts are fixed (e.g. a Choice Scarf with Protect from merging most-used data). */
function saneTeam(dex, fmt, pokemon) {
  const tr = pokemon.some((m) => (m.moves || []).includes('Trick Room'));
  const used = new Set(pokemon.map((m) => m.item));
  return pokemon.map((m) => {
    if (!hardIssues(dex, m, { trickRoom: tr }).length) return m;
    const stone = (dex.items[toId(m.item)] || {}).megaStone;
    used.delete(m.item);
    const s = saneSet(dex, fmt, m, { usedItems: used, trickRoom: tr, lockItem: !!stone });
    used.add(s.item);
    return s;
  });
}

/** Fill `members` to 6 by synergy from `pool` (keys), choosing among the top few with rng. One Mega, Item Clause, sane sets. */
function fillBySynergy(dex, fmt, model, members, rng, { pool = null, top = 3, trickRoom = false } = {}) {
  let guard = 0;
  while (members.length < 6 && guard++ < 12) {
    const ranked = model.rank(members, { pool, limit: top + 4 });
    const usedItems = new Set(members.map((m) => m.item));
    const megaTaken = members.some((m) => model.megaFormeOf(m) || dex.isMega(m.species));
    const ok = ranked.filter((c) => !(megaTaken && (dex.isMega(c.key) || model.megaFormeOf(c.set))) && !(model.megaFormeOf(c.set) && usedItems.has(c.set.item)));
    if (!ok.length) break;
    const c = ok[Math.min(ok.length - 1, rng.randrange(Math.min(top, ok.length)))];
    let set = { ...c.set, moves: [...c.set.moves], sp: { ...c.set.sp } };
    const isMega = !!model.megaFormeOf(set);
    if (!isMega && usedItems.has(set.item)) set.item = '';
    set = saneSet(dex, fmt, set, { usedItems, trickRoom, lockItem: isMega });
    if (!set.item) set.item = GENERAL_ITEMS.find((g) => !usedItems.has(g) && dex.itemFits(g, set.species, fmt) && !hardIssues(dex, { ...set, item: g }, { trickRoom }).length) || '';
    members.push(set);
  }
  return members;
}

function withMove(dex, set, move) {
  if (!move || set.moves.includes(move)) return set;
  if (!dex.learnsetIds(set.species).has(toId(move))) return null;
  const moves = [...set.moves];
  let j = moves.length < 4 ? moves.length : moves.findIndex((m) => !['Protect', 'Detect', 'Fake Out'].includes(m));
  if (j < 0) j = 3;
  moves[j] = move;
  return { ...set, moves };
}

function archetypeTeams(dex, fmt, model, rng) {
  const out = [];
  const legal = (s) => dex.getPokemon(s) && dex.isLegal(s, fmt);
  for (const a of ARCHETYPES) {
    let members = [];
    if (a.mega) {
      const megas = model.meta.map((m) => m.key || m.species).filter((k) => dex.isMega(k));
      const keys = megas.length ? megas : model.pool.filter((k) => dex.isMega(k)).slice(0, 5);
      if (!keys.length) continue;
      const k = keys[rng.randrange(Math.min(3, keys.length))];
      members.push(model.cand(k).set);
    } else {
      let setter = null;
      for (const [sp, move, ability] of a.setters) {
        if (!legal(sp)) continue;
        let s = model.cand(sp)?.set; if (!s) continue;
        s = { ...s, moves: [...s.moves] };
        if (ability) { if (!dex.speciesAbilities(sp).includes(ability)) continue; s.ability = ability; }
        if (move) { s = withMove(dex, s, move); if (!s) continue; }
        setter = saneSet(dex, fmt, s, { trickRoom: !!a.tr }); break;
      }
      if (!setter) continue;
      members.push(setter);
      const core = a.core.filter((s) => legal(s) && dex.baseSpecies(s) !== dex.baseSpecies(setter.species));
      for (const sp of core.slice(0, a.ncore)) {
        const c = model.cand(sp); if (!c) continue;
        const usedItems = new Set(members.map((m) => m.item));
        let s = { ...c.set, moves: [...c.set.moves], sp: { ...c.set.sp } };
        if (a.tr && ['Jolly', 'Timid', 'Hasty', 'Naive'].includes(s.nature)) s.nature = (s.sp.atk || 0) >= (s.sp.spa || 0) ? 'Brave' : 'Quiet';
        if (usedItems.has(s.item) || (model.megaFormeOf(s) && members.some((m) => model.megaFormeOf(m)))) s.item = '';
        s = saneSet(dex, fmt, s, { usedItems, trickRoom: !!a.tr, lockItem: !!model.megaFormeOf(s) });
        if (!s.item) s.item = GENERAL_ITEMS.find((g) => !usedItems.has(g) && dex.itemFits(g, s.species, fmt) && !hardIssues(dex, { ...s, item: g }, { trickRoom: !!a.tr }).length) || '';
        members.push(s);
      }
    }
    members = fillBySynergy(dex, fmt, model, members, rng, { trickRoom: !!a.tr });
    if (members.length >= 4) out.push({ name: a.name, tier: 'archetypes', pokemon: members, source: `${a.name} archetype: ${members.slice(0, 2).map((m) => m.species).join(' + ')} core, rest filled by team synergy` });
  }
  return out;
}

function nicheTeams(dex, fmt, model, rng, n) {
  const usage = (k) => Number(dex.usageEntry(dex.isMega(k) ? dex.baseSpecies(k) : k, fmt).usage_pct || 0);
  const pool = model.pool.filter((k) => usage(k) < NICHE_USAGE && (model.cand(k)?.set?.moves || []).length >= 2);
  const out = []; const used = new Set();
  for (let t = 0; t < n * 3 && out.length < n; t++) {
    const seedKey = pool[rng.randrange(pool.length)];
    if (!seedKey || used.has(seedKey)) continue;
    used.add(seedKey);
    const members = fillBySynergy(dex, fmt, model, [model.cand(seedKey).set], rng, { pool, top: 4 });
    if (members.length < 6) continue;
    members.forEach((m) => used.add(m.species));
    out.push({ name: `${members[0].species} + ${members[1].species}`, tier: 'niche', pokemon: members,
      source: `niche team: built around ${members[0].species} from Pokémon under ${NICHE_USAGE}% usage, sets checked for sense` });
  }
  return out;
}

function variantTeams(dex, fmt, model, meta, rng, n) {
  const out = [];
  for (let k = 0; k < n && meta.length; k++) {
    const src = meta[k % meta.length];
    const usedItems = new Set();
    const tr = src.pokemon.some((m) => (m.moves || []).includes('Trick Room'));
    const mons = src.pokemon.map((m) => {
      const stone = model.megaFormeOf(m) ? m.item : null;
      const s = sampleUsageSet(dex, fmt, m.species, rng, { model, usedItems, trickRoom: tr, keepItem: stone }) || m;
      if (s.item) usedItems.add(s.item);
      return s;
    });
    const diffs = mons.filter((m, i) => m.item !== src.pokemon[i].item || [...m.moves].sort().join() !== [...src.pokemon[i].moves].sort().join()).length;
    out.push({ name: `${src.name} (variant ${Math.floor(k / meta.length) + 1})`, tier: 'variants', pokemon: mons, base: src.name,
      source: `variant of ${src.name}: ${diffs} of ${mons.length} sets resampled from usage (items / moves / spreads)` });
  }
  return out;
}

/**
 * The gauntlet for a variety setting. seed varies the variants / niche tiers (re-sampled during evolution);
 * the fixed final gauntlet uses the run's seed. Returns { teams: [{name, tier, pokemon, source}], mix, variety, tiers }.
 */
export function buildGauntlet(dex, fmt, { variety = 'balanced', seed = 2026 } = {}) {
  fmt = canonicalFormat(fmt);
  const v = VARIETY[variety] ? variety : 'balanced';
  const ck = `${fmt}|${v}|${seed}`;
  const hit = _cache.get(ck);
  if (hit && hit.dex === dex) return hit.g;
  const meta = buildMetaTeams(dex, fmt).map((t) => ({ ...t, tier: 'meta', pokemon: saneTeam(dex, fmt, t.pokemon) }));
  let teams = [...meta];
  const mix = { ...VARIETY[v].mix };
  if (v !== 'meta') {
    const model = synergyModel(dex, fmt);
    const fixedRng = new PyRandom(1337); const rng = new PyRandom(seed);
    const inMeta = new Set(meta.map((t) => t.pokemon.map((m) => m.species).sort().join('|')));
    const real = realTeams(dex, fmt, 200).filter((t) => !inMeta.has(t.pokemon.map((m) => m.species).sort().join('|'))).slice(0, COUNTS.real).map((t) => ({ ...t, tier: 'real', pokemon: saneTeam(dex, fmt, t.pokemon) }));
    teams.push(...real);
    teams.push(...variantTeams(dex, fmt, model, meta, rng, COUNTS.variants));
    teams.push(...archetypeTeams(dex, fmt, model, fixedRng));
    teams.push(...nicheTeams(dex, fmt, model, rng, COUNTS.niche));
  }
  // drop empty tiers from the mix and renormalise
  const present = new Set(teams.map((t) => t.tier));
  for (const k of Object.keys(mix)) if (!present.has(k)) delete mix[k];
  const tot = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
  for (const k of Object.keys(mix)) mix[k] /= tot;
  const g = { variety: v, label: VARIETY[v].label, mix, teams, tiers: TIERS.filter((t) => present.has(t)).map((t) => ({ tier: t, label: TIER_LABELS[t], weight: mix[t] || 0, teams: teams.filter((x) => x.tier === t).length })) };
  _cache.set(ck, { dex, g });
  if (_cache.size > 40) _cache.delete(_cache.keys().next().value);
  return g;
}

/**
 * Stratified battle list of n (team index, seed) pairs: each tier gets its share of the mix (largest remainder),
 * cycling through its teams from a random start.
 */
export function stratifiedBattery(g, n, rng) {
  const tiers = g.tiers.filter((t) => t.weight > 0);
  const quota = tiers.map((t) => ({ t: t.tier, q: n * t.weight }));
  const alloc = quota.map((x) => ({ t: x.t, n: Math.floor(x.q), r: x.q - Math.floor(x.q) }));
  let left = n - alloc.reduce((a, x) => a + x.n, 0);
  for (const x of [...alloc].sort((a, b) => b.r - a.r)) { if (left <= 0) break; x.n++; left--; }
  const out = [];
  for (const x of alloc) {
    const idx = g.teams.map((t, i) => (t.tier === x.t ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const start = rng.randrange(idx.length);
    for (let k = 0; k < x.n; k++) out.push([idx[(start + k) % idx.length], rng.randrange(1, 2 ** 31)]);
  }
  // interleave so partial batteries stay mixed
  for (let i = out.length - 1; i > 0; i--) { const j = rng.randrange(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Per-tier and weighted win rates from results [{teamIdx, points}] (points 1 / 0.5 / 0). */
export function tierRates(g, rows) {
  const by = {};
  for (const r of rows) { const t = g.teams[r.teamIdx].tier; (by[t] = by[t] || { w: 0, n: 0 }); by[t].w += r.points; by[t].n++; }
  const tiers = g.tiers.map((t) => ({ tier: t.tier, label: t.label, weight: t.weight, games: (by[t.tier] || {}).n || 0,
    win_rate: by[t.tier] && by[t.tier].n ? Math.round(1000 * by[t.tier].w / by[t.tier].n) / 10 : null }));
  const ws = tiers.filter((t) => t.games && t.weight > 0);
  const wsum = ws.reduce((a, t) => a + t.weight, 0);
  const weighted = wsum ? Math.round(10 * ws.reduce((a, t) => a + t.weight * t.win_rate, 0) / wsum) / 10 : null;
  return { tiers, weighted };
}
