// Auto-fill: a team with 1–5 Pokémon gets its empty slots filled with teammates that fit it.
// autofill()/swapIn() use the team-synergy scorer (lib/synergy.js): fit to YOUR team, not popularity. The old
// teammate-%-driven version is kept below as autofillLegacy() for the old-vs-new comparison tests.
// Legacy score per candidate (greedy, slot by slot, re-scored after each pick):
//   teammate %   : sum over current members of "% of <member> teams that run <candidate>" (Reg M-D usage teammate data;
//                  falls back to "% of <candidate> teams that run <member>" when the member's list doesn't have it)
//   game plan    : big bonus when its most-used set gives what the plan needs (Trick Room setter for a Trick Room plan,
//                  Tailwind, the plan's weather / terrain, screens)
//   type gaps    : resists / is immune to types several members are weak to; penalty for stacking a shared weakness
//   role gaps    : Fake Out, speed control, redirection, Intimidate when nobody on the team has it
//   usage        : small bonus for overall usage
// Only Pokémon legal in the regulation, their most-used set, Species Clause, Item Clause and at most one Mega.
import { toId, canonicalFormat } from './util.js';
import { TYPES, defensiveProfile } from './typeChart.js';
import { planFieldNeeds } from './fieldConds.js';
import { itemFit } from './setSanity.js';
import { synergyModel } from './synergy.js';

const FAKE_OUT = new Set(['fakeout']);
const SPEED = new Set(['tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave', 'scaryface']);
const REDIRECT = new Set(['followme', 'ragepowder']);
const ROLE_NAMES = { fakeout: 'Fake Out', speed: 'speed control', redirect: 'Follow Me / Rage Powder', intimidate: 'Intimidate' };
const WEATHER_SET = { rain: { ab: 'drizzle', mv: 'raindance' }, sun: { ab: 'drought', mv: 'sunnyday' }, sand: { ab: 'sandstream', mv: 'sandstorm' }, snow: { ab: 'snowwarning', mv: 'snowscape' } };
const TERRAIN_AB = { electric: 'electricsurge', grassy: 'grassysurge', psychic: 'psychicsurge', misty: 'mistysurge' };
const SCREEN_MOVES = new Set(['reflect', 'lightscreen', 'auroraveil']);
const FALLBACK_ITEMS = ['Sitrus Berry', 'Focus Sash', 'Leftovers', 'Lum Berry', 'Life Orb', 'Mental Herb', 'Safety Goggles', 'Covert Cloak',
  'Shuca Berry', 'Occa Berry', 'Wacan Berry', 'Yache Berry', 'Chople Berry', 'Coba Berry', 'Black Glasses', 'Mystic Water', 'Charcoal', 'Miracle Seed',
  'Quick Claw', 'Scope Lens', 'King\'s Rock', 'Bright Powder', 'White Herb', 'Shell Bell'];

const roles = (set) => {
  const mv = new Set((set.moves || []).map(toId));
  const out = new Set();
  if ([...mv].some((m) => FAKE_OUT.has(m))) out.add('fakeout');
  if ([...mv].some((m) => SPEED.has(m))) out.add('speed');
  if ([...mv].some((m) => REDIRECT.has(m))) out.add('redirect');
  if (toId(set.ability) === 'intimidate') out.add('intimidate');
  return out;
};
const isMegaSet = (dex, m) => dex.isMega(m.species) || !!(m.item && (dex.items[toId(m.item)] || {}).megaStone) || !!(m.item && (dex.items[toId(m.item)] || {}).megaEvolves);
const pctIn = (list, name) => { const id = toId(name); const t = (list || []).find((x) => toId(x.name) === id || x.id === id); return t ? t.pct : 0; };

function weaknesses(dex, members) {
  // per type: how many members are weak (>1) and how many resist/immune (<1)
  const out = {};
  for (const t of TYPES) out[t] = { weak: 0, resist: 0 };
  for (const m of members) {
    const prof = defensiveProfile((dex.getPokemon(m.species) || {}).types || [], m.ability);
    for (const t of TYPES) { if (prof[t] > 1) out[t].weak++; else if (prof[t] < 1) out[t].resist++; }
  }
  return out;
}

function planNeedsOf(plan) { return plan ? planFieldNeeds(plan) : new Set(); }

function planMatch(set, needs) {
  const mv = new Set((set.moves || []).map(toId));
  const ab = toId(set.ability);
  const hits = [];
  if (needs.has('trickroom') && mv.has('trickroom')) hits.push(['Trick Room setter for your Trick Room plan', 150, 'trickroom']);
  if (needs.has('tailwind') && mv.has('tailwind')) hits.push(['Tailwind for your Tailwind plan', 150, 'tailwind']);
  for (const [w, x] of Object.entries(WEATHER_SET)) {
    if (!needs.has('weather:' + w)) continue;
    if (ab === x.ab) hits.push([`sets ${w} for your ${w} plan (${set.ability})`, 150, 'weather:' + w]);
    else if (mv.has(x.mv)) hits.push([`sets ${w} for your ${w} plan`, 110, 'weather:' + w]);
  }
  for (const [t, a] of Object.entries(TERRAIN_AB)) if (needs.has('terrain:' + t) && ab === a) hits.push([`sets ${t} terrain for your plan`, 150, 'terrain:' + t]);
  if (needs.has('screens') && [...mv].some((m) => SCREEN_MOVES.has(m))) hits.push(['screens for your plan', 120, 'screens']);
  return hits;
}
/** Plan needs the current members don't cover yet (a big bonus goes only to the first setter of each). */
function unmetNeeds(members, needs) {
  const out = new Set(needs);
  for (const m of members) for (const [, , key] of planMatch(m, needs)) out.delete(key);
  return out;
}

/** Item for `set` that keeps Item Clause (and one Mega): its most-used item if free, else the next most-used that fits. */
function pickItem(dex, fmt, set, usedItems, megaTaken) {
  const u = dex.usageEntry(set.species, fmt);
  const ok = (name) => name && !usedItems.has(toId(name)) && dex.itemFits(name, set.species, fmt) && !(megaTaken && isMegaSet(dex, { species: set.species, item: name }));
  if (ok(set.item)) return set.item;
  for (const it of u.items || []) if (it.id !== 'nothing' && ok(it.name)) return it.name;
  for (const n of FALLBACK_ITEMS) if (ok(n)) return n;
  return '';
}

function candidates(dex, fmt, members, needs) {
  const names = new Map();
  for (const p of dex.competitivePool(fmt, 80)) names.set(toId(p.species), p.species);
  for (const m of members) for (const t of dex.usageEntry(m.species, fmt).teammates || []) if (!names.has(toId(t.name))) names.set(toId(t.name), t.name);
  // The plan needs a setter (rain, Trick Room, Tailwind…): also consider every legal Pokémon that can provide it, even
  // if it's rare in the usage data (scoring still only rewards it when its most-used set really has the setter).
  if (needs && needs.size) {
    const abs = new Set(); const mvs = new Set();
    for (const n of needs) {
      if (n === 'trickroom') mvs.add('trickroom');
      if (n === 'tailwind') mvs.add('tailwind');
      if (n === 'screens') { mvs.add('reflect'); mvs.add('lightscreen'); mvs.add('auroraveil'); }
      if (n.startsWith('weather:')) { const x = WEATHER_SET[n.slice(8)]; if (x) { abs.add(x.ab); mvs.add(x.mv); } }
      if (n.startsWith('terrain:')) { const a = TERRAIN_AB[n.slice(8)]; if (a) abs.add(a); }
    }
    for (const [pid, p] of Object.entries(dex.pokedex)) {
      if (names.has(pid) || String(p.forme || '').startsWith('Mega') || !dex.isLegal(pid, fmt)) continue;
      const hasAb = dex.speciesAbilities(p.name).some((a) => abs.has(toId(a)));
      let hasMv = false;
      if (!hasAb && mvs.size) { const l = dex.learnsetIds(p.name); hasMv = [...mvs].some((m) => l.has(m)); }
      if (hasAb || hasMv) names.set(pid, p.name);
    }
  }
  return [...names.values()].filter((s) => dex.getPokemon(s) && dex.isLegal(s, fmt));
}

function scoreCandidate(dex, fmt, members, species, needs) {
  const bases = new Set(members.map((m) => toId(dex.baseSpecies(m.species))));
  if (bases.has(toId(dex.baseSpecies(species)))) return null; // Species Clause
  const megaTaken = members.some((m) => isMegaSet(dex, m));
  if (megaTaken && dex.isMega(species)) return null; // one Mega
  const set0 = dex.mostUsedSet(species, fmt);
  if (!set0.moves.length) return null;
  const used = new Set(members.map((m) => toId(m.item)).filter(Boolean));
  const item = pickItem(dex, fmt, set0, used, megaTaken);
  if (!item && dex.isMega(species)) return null;
  const set = { ...set0, item };
  const why = [];
  let score = 0;
  // teammate %
  let tm = 0; let best = null;
  const cu = dex.usageEntry(species, fmt);
  for (const m of members) {
    const mu = dex.usageEntry(m.species, fmt);
    let p = pctIn(mu.teammates, species);
    // Not in the member's (top-40) list: estimate it from the candidate's list, scaled by how common each is, so a
    // Pokémon seen on one team doesn't get "100%".
    if (!p && mu.usage_pct && cu.usage_pct) p = Math.min(100, pctIn(cu.teammates, m.species) * cu.usage_pct / mu.usage_pct);
    tm += p;
    if (p && (!best || p > best.p)) best = { p, m: m.species, n: mu.raw_count || 0 };
  }
  score += tm;
  if (best && best.p >= 0.5) why.push(`${Math.round(best.p)}% of ${best.m} teams run it${best.n && best.n < 10 ? ` (only ${best.n} ${best.m} team${best.n === 1 ? '' : 's'} in the data)` : ''}`);
  // game plan
  const open = unmetNeeds(members, needs);
  for (const [txt, b, key] of planMatch(set, needs)) { if (open.has(key)) { score += b; why.push(txt); } }
  if (needs.has('trickroom')) {
    const spe = ((dex.getPokemon(species) || {}).baseStats || {}).spe ?? 80;
    if (spe <= 60) { score += 15; if (!why.some((w) => /Trick Room/.test(w))) why.push('slow, so it hits hard under Trick Room'); }
    if ((set.moves || []).some((m) => toId(m) === 'tailwind')) score -= 15;
  }
  // type gaps
  const W = weaknesses(dex, members);
  const prof = defensiveProfile((dex.getPokemon(species) || {}).types || [], set.ability);
  const covers = [];
  for (const t of TYPES) {
    const w = W[t];
    if (w.weak >= 1 && w.weak > w.resist && prof[t] < 1) covers.push([t, w.weak]);
    if (w.weak >= 2 && prof[t] > 1) score -= 8 * (w.weak - 1);
  }
  covers.sort((a, b) => b[1] - a[1]);
  score += covers.slice(0, 3).reduce((a, [, n]) => a + 6 * n, 0);
  if (covers.length) why.push(`covers your ${covers.slice(0, 2).map(([t]) => t).join(' and ')} weakness${covers.length > 1 ? 'es' : ''}`);
  // role gaps
  const have = new Set(); for (const m of members) for (const r of roles(m)) have.add(r);
  for (const r of roles(set)) if (!have.has(r)) { score += 10; why.push(ROLE_NAMES[r]); }
  score += (cu.usage_pct || 0) * 0.3;
  return { species: set.species, set, score: Math.round(score * 10) / 10, why };
}

/**
 * Fill a team with 1–5 Pokémon up to 6. Returns {team, added: [{slot, species, reason, why, score, alternatives}]}.
 * Added Pokémon carry auto: true (never locked / kept by default, so evolution can still replace them).
 * `skip` = species not to suggest again (e.g. ones the user removed).
 */
export function autofillLegacy(dex, team, fmt, plan = null, { skip = [], size = 6 } = {}) {
  fmt = canonicalFormat(fmt);
  const members = team.map((m) => ({ ...m }));
  const needs = planNeedsOf(plan);
  const skipIds = new Set(skip.map(toId));
  const added = [];
  if (!members.length || members.length >= size) return { team: members, added, needs: [...needs] };
  const pool = candidates(dex, fmt, members, needs).filter((s) => !skipIds.has(toId(s)));
  while (members.length < size) {
    const scored = pool.map((s) => scoreCandidate(dex, fmt, members, s, needs)).filter(Boolean).sort((a, b) => b.score - a.score || a.species.localeCompare(b.species));
    if (!scored.length) break;
    const pick = scored[0];
    const mon = { species: pick.set.species, item: pick.set.item, ability: pick.set.ability, nature: pick.set.nature, sp: { ...pick.set.sp }, moves: [...pick.set.moves], gender: null, auto: true };
    members.push(mon);
    added.push({ slot: members.length - 1, species: mon.species, score: pick.score, why: pick.why,
      reason: `Added ${mon.species}: ${pick.why.length ? pick.why.join(', ') : 'a strong pick in this regulation'}`,
      alternatives: scored.slice(1, 6).map((c) => ({ species: c.species, score: c.score, why: c.why, set: { ...c.set, gender: null, auto: true } })) });
  }
  // alternatives must still be able to join the finished team (a later slot may have taken one)
  const finalBases = new Set(members.map((m) => toId(dex.baseSpecies(m.species))));
  for (const a of added) a.alternatives = a.alternatives.filter((x) => !finalBases.has(toId(dex.baseSpecies(x.species))));
  return { team: members, added, needs: [...needs] };
}

/** One suggestion for a specific slot (Swap): the chosen alternative with Item Clause re-checked against the rest. */
export function swapInLegacy(dex, team, fmt, slot, species, plan = null) {
  fmt = canonicalFormat(fmt);
  const others = team.filter((_, i) => i !== slot);
  const r = scoreCandidate(dex, fmt, others, species, planNeedsOf(plan));
  if (!r) throw new Error(`${species} can't join this team (Species Clause, Item Clause or one Mega)`);
  const mon = { species: r.set.species, item: r.set.item, ability: r.set.ability, nature: r.set.nature, sp: { ...r.set.sp }, moves: [...r.set.moves], gender: null, auto: true };
  const out = team.map((m) => ({ ...m })); out[slot] = mon;
  return { team: out, mon };
}

export { isMegaSet, candidates as _candidates, scoreCandidate as _score };

// ------------------------------------------------------------------ synergy-based auto-fill
const monOf = (set) => ({ species: set.species, item: set.item, ability: set.ability, nature: set.nature, sp: { ...set.sp }, moves: [...set.moves], gender: null, auto: true });

/** Fit `cand` (a synergy result) into the team: Item Clause / one Mega. Returns the set or null. */
function fitItem(dex, fmt, members, cand) {
  const megaTaken = members.some((m) => isMegaSet(dex, m));
  const used = new Set(members.map((m) => toId(m.item)).filter(Boolean));
  const stone = (dex.items[toId(cand.set.item)] || {}).megaStone || (dex.items[toId(cand.set.item)] || {}).megaEvolves;
  if (stone) { if (megaTaken || used.has(toId(cand.set.item))) return null; return { ...cand.set }; }
  // same as pickItem, but never an item that clashes with the set (Choice + status moves, Light Clay without screens...)
  const u = dex.usageEntry(cand.set.species, fmt);
  const ok = (name) => name && !used.has(toId(name)) && dex.itemFits(name, cand.set.species, fmt) && !(megaTaken && isMegaSet(dex, { species: cand.set.species, item: name }))
    && itemFit(dex, cand.set, name) > 0;
  let item = ok(cand.set.item) ? cand.set.item : '';
  if (!item) for (const it of u.items || []) if (it.id !== 'nothing' && ok(it.name)) { item = it.name; break; }
  if (!item) for (const n of FALLBACK_ITEMS) if (ok(n)) { item = n; break; }
  if (!item) return null;
  return { ...cand.set, item };
}

/**
 * Fill a team with 1–5 Pokémon up to 6, picking by fit to the team (synergy.js). Greedy slot by slot, re-scored after
 * each pick. Returns {team, added: [{slot, species, key, score, why, parts, reason, source, alternatives}], needs}.
 * Added Pokémon carry auto: true (never locked, so evolution can still replace them).
 */
export function autofill(dex, team, fmt, plan = null, { skip = [], size = 6, alternatives = 5, niche = 0 } = {}) {
  fmt = canonicalFormat(fmt);
  const members = team.map((m) => ({ ...m }));
  const needs = planNeedsOf(plan);
  const added = [];
  if (!members.length || members.length >= size) return { team: members, added, needs: [...needs] };
  const model = synergyModel(dex, fmt);
  while (members.length < size) {
    const ranked = model.rank(members, { plan, skip, niche });
    let pick = null; let set = null; const alts = [];
    for (const c of ranked) {
      const s = fitItem(dex, fmt, members, c);
      if (!s) continue;
      if (!pick) { pick = c; set = s; } else if (alts.length < alternatives) alts.push({ key: c.key, species: c.species, score: c.score, why: c.why, niche: c.niche, usage: c.usage });
      if (alts.length >= alternatives) break;
    }
    if (!pick) break;
    const mon = monOf(set);
    members.push(mon);
    added.push({ slot: members.length - 1, species: mon.species, key: pick.key, score: pick.score, why: pick.why, parts: pick.parts, source: pick.source, niche: pick.niche, usage: pick.usage,
      reason: `Added ${mon.species}: ${pick.why.length ? pick.why.join('; ') : 'best overall fit for your team'}`, alternatives: alts });
  }
  const finalBases = new Set(members.map((m) => toId(dex.baseSpecies(m.species))));
  for (const a of added) a.alternatives = a.alternatives.filter((x) => !finalBases.has(toId(dex.baseSpecies(x.species))));
  return { team: members, added, needs: [...needs] };
}

/** Put candidate `key` (species name or Mega key like "Staraptor-Mega") into `slot`, Item Clause re-checked. */
export function swapIn(dex, team, fmt, slot, key, plan = null, { set: customSet = null } = {}) {
  fmt = canonicalFormat(fmt);
  const others = team.filter((_, i) => i !== slot);
  const model = synergyModel(dex, fmt);
  const r = model.score(model.context(others, plan), customSet ? { ...model.cand(key), set: customSet, source: 'role', sourceLabel: 'set built from its moves and stats' } : key);
  if (!r) throw new Error(`${key} can't join this team (Species Clause or one Mega)`);
  const set = fitItem(dex, fmt, others, r);
  if (!set) throw new Error(`${key} can't join this team (Item Clause or one Mega)`);
  const mon = monOf(set);
  const out = team.map((m) => ({ ...m })); out[slot] = mon;
  return { team: out, mon, scored: r };
}
