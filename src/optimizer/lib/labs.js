// Tools tab logic (Dec 20, 2026): Team from scratch, Gimmick finder, Counter my nemesis (opponent variants).
// Pure functions on the Dex; battles are run by backend.js. Every team built here passes the same checks as
// auto-fill (Species Clause, Item Clause, one Mega, regulation legality, learnsets) and set sanity (lib/setSanity.js).
import { toId, canonicalFormat, isDoubles, sortBy, NATURES } from './util.js';
import { synergyModel } from './synergy.js';
import { autofillLegacy, isMegaSet } from './autofill.js';
import { repair as saneRepair, hardIssues } from './setSanity.js';
import { validateTeam } from './changes.js';
import { parsePlan, PASS_MOVES, ALLY_MOVES, PROTECT_MOVES } from './gameplan.js';
import { sampleUsageSet } from './gauntlet.js';
import { PyRandom } from './pyrandom.js';
import { GENERAL_ITEMS } from './dex.js';

const OHKO = ['fissure', 'horndrill', 'guillotine', 'sheercold'];

// ------------------------------------------------------------------ shared helpers
function abilitiesOf(dex, key) {
  if (dex.isMega(key)) { const p = dex.getPokemon(key); return p ? [Object.values(p.abilities || {})[0]].filter(Boolean) : []; }
  return dex.speciesAbilities(key);
}
function baseOf(dex, key) { return dex.isMega(key) ? dex.speciesName(dex.baseSpecies(key)) : key; }
function learns(dex, key, moveId) {
  const mv = dex.moves[moveId];
  if (!mv || mv.champions_unavailable) return false;
  return dex.learnsetIds(baseOf(dex, key)).has(moveId);
}
const usageOf = (dex, fmt, key) => Number(dex.usageEntry(baseOf(dex, key), fmt).usage_pct || 0);
const bstOf = (dex, key) => Object.values((dex.getPokemon(key) || {}).baseStats || {}).reduce((a, b) => a + b, 0);
const statOf = (dex, key, s) => ((dex.getPokemon(key) || {}).baseStats || {})[s] ?? 0;
const stoneUse = (dex, fmt, k) => {
  if (!dex.isMega(k)) return 0;
  const st = toId(dex.megaStoneFor(k) || ''); const it = (dex.usageEntry(baseOf(dex, k), fmt).items || []).find((i) => toId(i.name) === st);
  return it ? Number(it.pct || 0) : 0;
};
const rank = (dex, fmt, keys) => sortBy(keys, (k) => [-usageOf(dex, fmt, k), -stoneUse(dex, fmt, k), -bstOf(dex, k), k]);

/** A legal, sane set for a pool key with some moves / an ability forced in (they stay locked through repair). */
export function forcedSet(dex, fmt, model, key, { moves = [], ability = null, usedItems = null } = {}) {
  const base = model.baseSet(key).set;
  const set = { ...base, moves: [...(base.moves || [])], sp: { ...(base.sp || {}) } };
  const want = moves.map((m) => (dex.moves[toId(m)] || {}).name || m);
  for (const mv of want) {
    if (set.moves.some((x) => toId(x) === toId(mv))) continue;
    // replace the least important move that isn't another forced one / Protect
    let j = -1;
    for (let k = set.moves.length - 1; k >= 0; k--) {
      const id = toId(set.moves[k]);
      if (want.some((w) => toId(w) === id) || PROTECT_MOVES.includes(id)) continue;
      j = k; break;
    }
    if (set.moves.length < 4) set.moves.push(mv); else set.moves[j >= 0 ? j : 3] = mv;
  }
  const megaKey = dex.isMega(key);
  if (ability && !megaKey && dex.speciesAbilities(set.species).includes(ability)) set.ability = ability;
  const sp = set.species;
  const u = dex.usageEntry(sp, fmt);
  const learnAll = [...dex.learnsetIds(sp)].map((id) => dex.moves[id]).filter((m) => m && !m.champions_unavailable);
  const movePool = [...new Set([...(u.moves || []).map((m) => m.name), ...learnAll.slice().sort((a, b) => (b.basePower || 0) - (a.basePower || 0)).map((m) => m.name)])];
  const used = usedItems || new Set();
  const items = [...new Set([...(u.items || []).map((i) => i.name), ...GENERAL_ITEMS])].filter((i) => i && i !== 'Nothing' && !used.has(i) && dex.itemFits(i, sp, fmt) && !(dex.items[toId(i)] || {}).megaStone);
  // Item Clause with the Pokémon already picked
  if (!megaKey && used.has(set.item)) set.item = items.find((i) => !hardIssues(dex, { ...set, item: i }, {}).some((x) => x.field === 'item')) || items[0] || set.item;
  const locks = { item: megaKey, ability: !!ability && !megaKey, moves: set.moves.map((m) => want.some((w) => toId(w) === toId(m))) };
  const r = saneRepair(dex, set, { locks, itemCandidates: () => items, moveCandidates: () => movePool.filter((m) => !set.moves.includes(m)), natureCandidates: () => Object.keys(NATURES) });
  const out = { ...r.set, species: sp };
  if (usedItems && out.item) usedItems.add(out.item);
  return out;
}

/** Fix clear conflicts in a set (e.g. Choice Scarf + Protect) without touching its Pokémon, keeping Item Clause. */
export function saneFix(dex, fmt, set, usedItems) {
  if (!hardIssues(dex, set, {}).length) return set;
  const sp = set.species; const u = dex.usageEntry(sp, fmt);
  const learnAll = [...dex.learnsetIds(sp)].map((id) => dex.moves[id]).filter((m) => m && !m.champions_unavailable);
  const movePool = [...new Set([...(u.moves || []).map((m) => m.name), ...learnAll.slice().sort((a, b) => (b.basePower || 0) - (a.basePower || 0)).map((m) => m.name)])];
  const items = [...new Set([...(u.items || []).map((i) => i.name), ...GENERAL_ITEMS])].filter((i) => i && i !== 'Nothing' && (i === set.item || !usedItems.has(i)) && dex.itemFits(i, sp, fmt) && !(dex.items[toId(i)] || {}).megaStone);
  const mega = isMegaSet(dex, set);
  const r = saneRepair(dex, { ...set, moves: [...set.moves], sp: { ...set.sp } }, { locks: { item: mega }, itemCandidates: () => items, moveCandidates: () => movePool, natureCandidates: () => Object.keys(NATURES) });
  usedItems.delete(set.item); if (r.set.item) usedItems.add(r.set.item);
  return { ...set, ...r.set, species: sp };
}

/** Fill a 1–5 member core to 6 with the normal (ladder-pairing) auto-fill, then parse the plan text against the team. */
function finishTeam(dex, fmt, core, planText, name) {
  const filled = autofillLegacy(dex, core, fmt, null, {});
  const used = new Set(filled.team.map((m) => m.item).filter(Boolean));
  const team = filled.team.map(({ auto, ...m }) => saneFix(dex, fmt, { ...m, gender: null }, used));
  const errors = validateTeam(dex, fmt, team);
  let plan = null;
  if (planText) {
    try { plan = parsePlan(dex, team, planText, fmt); } catch (e) { plan = null; }
  }
  return { name, format_id: fmt, pokemon: team, game_plan: plan, added: filled.added.map((a) => ({ species: a.species, reason: a.reason })), errors };
}

// ------------------------------------------------------------------ 1. Team from scratch
export const STYLES = {
  trickroom: { label: 'Trick Room', blurb: 'A reliable Trick Room setter plus slow, hard-hitting Pokémon.' },
  rain: { label: 'Rain', blurb: 'A Drizzle setter plus Swift Swim / Water attackers.' },
  sun: { label: 'Sun', blurb: 'A Drought setter plus Chlorophyll / Fire attackers.' },
  sand: { label: 'Sand', blurb: 'A Sand Stream setter plus Sand Rush / sand-proof attackers.' },
  snow: { label: 'Snow', blurb: 'A Snow Warning setter plus Slush Rush / Ice attackers.' },
  tailwind: { label: 'Tailwind', blurb: 'A Tailwind setter plus fast attackers.' },
  offense: { label: 'Hyper offense', blurb: 'The strongest attackers in the regulation, Fake Out and Protect support.' },
  gimmick: { label: 'My own idea', blurb: 'Describe how the team plays (like the Game plan box) and it builds around the Pokémon you name.' },
};

function pickSeeds(dex, fmt, model, keys, n, { variant = 0, avoid = new Set(), megaUsed = false } = {}) {
  const out = [];
  const ranked = rank(dex, fmt, keys).filter((k) => !avoid.has(toId(dex.baseSpecies(k))));
  // variant: rotate which candidate is picked first, so "Try another" gives a different core
  const start = ranked.length ? variant % Math.min(ranked.length, 4) : 0;
  const order = [...ranked.slice(start), ...ranked.slice(0, start)];
  for (const k of order) {
    if (out.length >= n) break;
    const b = toId(dex.baseSpecies(k));
    if (avoid.has(b)) continue;
    if (dex.isMega(k) && megaUsed) continue;
    out.push(k); avoid.add(b); if (dex.isMega(k)) megaUsed = true;
  }
  return { keys: out, megaUsed };
}

/** Species keys named in free text (longest names first so "Charizard-Mega-Y" beats "Charizard"). */
export function speciesInText(dex, fmt, model, text) {
  const t = ` ${String(text || '').toLowerCase().replace(/[^a-z0-9\- ]/g, ' ')} `;
  const keys = [...model.pool].sort((a, b) => b.length - a.length);
  const found = []; let rest = t;
  for (const k of keys) {
    const names = [k.toLowerCase()];
    if (dex.isMega(k)) { const b = dex.baseSpecies(k).toLowerCase(); names.push(`mega ${b}${k.endsWith('-X') ? ' x' : k.endsWith('-Y') ? ' y' : ''}`); }
    for (const nm of names) {
      const i = rest.indexOf(` ${nm} `);
      if (i >= 0) { found.push({ key: k, at: i }); rest = rest.slice(0, i) + ' '.repeat(nm.length + 2) + rest.slice(i + nm.length + 2); break; }
    }
  }
  const seen = new Set(); const out = [];
  for (const f of sortBy(found, (x) => x.at)) { const b = toId(dex.baseSpecies(f.key)); if (!seen.has(b)) { seen.add(b); out.push(f.key); } }
  return out;
}

/**
 * Build a legal starting team for a style. Returns {team (name, format_id, pokemon, game_plan), core: [{species, why}],
 * added, plan_text, errors, notes}. `variant` gives a different core for the same style.
 */
export function buildFromScratch(dex, fmt, style, { text = '', variant = 0 } = {}) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const pool = model.pool;
  const doubles = isDoubles(fmt);
  const has = (k, ab) => abilitiesOf(dex, k).includes(ab);
  const core = []; const why = [];
  let planText = ''; const notes = [];
  let megaUsed = false; const avoid = new Set(); const usedItems = new Set();
  const bName = (k) => dex.speciesName(dex.baseSpecies(k));
  const add = (keys, reason, opts = {}) => {
    const r = pickSeeds(dex, fmt, model, keys, opts.n || 1, { variant: opts.variant ?? variant, avoid, megaUsed });
    megaUsed = r.megaUsed;
    for (const k of r.keys) { core.push(forcedSet(dex, fmt, model, k, { moves: opts.moves || [], ability: opts.ability || null, usedItems })); why.push({ species: k, why: reason }); }
    return r.keys;
  };
  const weather = { rain: ['Drizzle', 'Swift Swim', 'Water'], sun: ['Drought', 'Chlorophyll', 'Fire'], sand: ['Sand Stream', 'Sand Rush', 'Ground'], snow: ['Snow Warning', 'Slush Rush', 'Ice'] };
  const attackers = (keys) => keys.filter((k) => Math.max(statOf(dex, k, 'atk'), statOf(dex, k, 'spa')) >= 95);
  if (style === 'trickroom') {
    // setters: learn Trick Room and are bulky enough to get it up (HP + Def + SpD), Armor Tail / Psychic Surge style picks rank by usage
    const setters = pool.filter((k) => !dex.isMega(k) && learns(dex, k, 'trickroom') && statOf(dex, k, 'hp') + statOf(dex, k, 'def') + statOf(dex, k, 'spd') >= 250);
    const s = add(setters, 'sets Trick Room (learns it and is bulky enough to get it up)', { moves: ['Trick Room'] });
    const slow = attackers(pool.filter((k) => statOf(dex, k, 'spe') <= 60));
    add(slow, 'slow and hits hard, so it moves first under Trick Room', { n: 2, variant: 0 });
    if (s.length) planText = `Turn 1 ${bName(s[0])} uses Trick Room.`;
  } else if (weather[style]) {
    const [setAb, abuseAb, type] = weather[style];
    const setters = pool.filter((k) => has(k, setAb));
    add(setters, `${setAb} sets ${STYLES[style].label.toLowerCase()} as it comes in`);
    const abusers = pool.filter((k) => has(k, abuseAb) && !dex.isMega(k));
    const ab = add(abusers, `${abuseAb} doubles its Speed in ${STYLES[style].label.toLowerCase()}`, { ability: abuseAb, variant: 0 });
    const typed = attackers(pool.filter((k) => ((dex.getPokemon(k) || {}).types || []).includes(type)));
    add(typed, `${type} attacker that the weather powers up or protects`, { n: ab.length ? 1 : 2, variant: 0 });
    if (core.length >= 2) planText = `Lead ${bName(why[0].species)} and ${bName(why[1].species)}.` + (dex.isMega(why[0].species) ? ` ${bName(why[0].species)} Mega Evolves turn 1.` : '');
  } else if (style === 'tailwind') {
    const setters = pool.filter((k) => !dex.isMega(k) && learns(dex, k, 'tailwind'));
    const s = add(setters, 'sets Tailwind (doubles your side\'s Speed for 4 turns)', { moves: ['Tailwind'] });
    const fastish = attackers(pool.filter((k) => statOf(dex, k, 'spe') >= 60 && statOf(dex, k, 'spe') <= 100));
    add(fastish, 'mid-speed attacker that outspeeds almost everything under Tailwind', { n: 2, variant: 0 });
    if (s.length) planText = `Turn 1 ${bName(s[0])} uses Tailwind.`;
  } else if (style === 'offense') {
    const strong = attackers(pool.filter((k) => statOf(dex, k, 'spe') >= 80));
    add(strong, 'one of the strongest fast attackers in this regulation', { n: 2 });
    if (doubles) {
      const fo = pool.filter((k) => !dex.isMega(k) && learns(dex, k, 'fakeout'));
      add(fo, 'Fake Out support so your attackers get free turns', { moves: ['Fake Out'], variant: 0 });
    }
    if (core.length >= 2) planText = `Lead ${bName(why[0].species)} and ${bName(why[1].species)}.` + (dex.isMega(why[0].species) ? ` ${bName(why[0].species)} Mega Evolves turn 1.` : '');
  } else if (style === 'gimmick') {
    const named = speciesInText(dex, fmt, model, text);
    if (!named.length) return { team: null, core: [], added: [], plan_text: text, errors: ['Name at least one Pokémon in your idea, e.g. "Mega Hawlucha gives No Guard to Excadrill with Entrainment".'], notes };
    for (const k of named.slice(0, 5)) {
      const b = toId(dex.baseSpecies(k));
      if (avoid.has(b) || (dex.isMega(k) && megaUsed)) continue;
      avoid.add(b); if (dex.isMega(k)) megaUsed = true;
      // moves named in the idea that this Pokémon can learn go into its set
      const moveIds = Object.keys(dex.moves).filter((id) => {
        const nm = (dex.moves[id].name || '').toLowerCase();
        return nm.length > 3 && String(text).toLowerCase().includes(nm) && learns(dex, k, id);
      });
      core.push(forcedSet(dex, fmt, model, k, { moves: moveIds.slice(0, 3).map((id) => dex.moves[id].name), usedItems }));
      why.push({ species: k, why: 'named in your idea' + (moveIds.length ? ` (with ${moveIds.slice(0, 3).map((id) => dex.moves[id].name).join(', ')})` : '') });
    }
    planText = text;
  } else {
    return { team: null, core: [], added: [], plan_text: '', errors: [`Unknown style: ${style}`], notes };
  }
  if (!core.length) return { team: null, core: [], added: [], plan_text: planText, errors: [`No legal Pokémon in this regulation can start a ${STYLES[style]?.label || style} team.`], notes };
  // mega keys are listed with their Mega name; the set is the base Pokémon holding the stone
  const t = finishTeam(dex, fmt, core, planText, `${STYLES[style].label} team`);
  return { team: { name: t.name, format_id: t.format_id, pokemon: t.pokemon, game_plan: t.game_plan }, core: why, added: t.added, plan_text: planText, errors: t.errors, notes };
}

// ------------------------------------------------------------------ 2. Gimmick finder
/** Moves / abilities named in a combo idea ("Entrainment + No Guard", "beat up and justified"). */
export function parseCombo(dex, text) {
  const raw = String(text || '');
  const chunks = raw.split(/\s*(?:\+|&|\/|,|\bwith\b|\band\b|\binto\b|\bon\b|\bthen\b)\s*/i).map((s) => s.trim()).filter(Boolean);
  const parts = []; const unknown = [];
  const moveIds = Object.keys(dex.moves).filter((id) => !dex.moves[id].champions_unavailable && dex.moves[id].name);
  const abIds = Object.keys(dex.abilities);
  for (const c of chunks) {
    const id = toId(c);
    if (!id) continue;
    if (dex.moves[id] && !dex.moves[id].champions_unavailable) { parts.push({ kind: 'move', id, name: dex.moves[id].name }); continue; }
    if (dex.abilities[id]) { parts.push({ kind: 'ability', id, name: dex.abilities[id].name }); continue; }
    // close spelling: unique prefix match
    const mv = moveIds.filter((m) => m.startsWith(id));
    const ab = abIds.filter((a) => a.startsWith(id));
    if (id.length >= 4 && mv.length + ab.length === 1) {
      if (mv.length) parts.push({ kind: 'move', id: mv[0], name: dex.moves[mv[0]].name, guessed: c });
      else parts.push({ kind: 'ability', id: ab[0], name: dex.abilities[ab[0]].name, guessed: c });
    } else unknown.push(c);
  }
  const seen = new Set();
  return { parts: parts.filter((p) => (seen.has(p.kind + p.id) ? false : (seen.add(p.kind + p.id), true))), unknown };
}

/**
 * Who can pull off a combo. Returns {roles: [{label, keys: [pool keys], names}], pairs: [{a, b, why}], solo: [keys],
 * template, error}. Roles are filled by different Pokémon; `solo` lists single Pokémon that can do everything.
 */
export function findGimmick(dex, fmt, text, { maxPairs = 40 } = {}) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const pool = model.pool;
  const { parts, unknown } = parseCombo(dex, text);
  if (!parts.length) return { parts, unknown, roles: [], pairs: [], solo: [], error: `Couldn't find a move or ability in “${text}”. Try something like “Entrainment + No Guard” or “Decorate + Protect”.` };
  const can = (k, p) => (p.kind === 'move' ? learns(dex, k, p.id) : abilitiesOf(dex, k).some((a) => toId(a) === p.id));
  const pass = parts.find((p) => p.kind === 'move' && PASS_MOVES.includes(p.id));
  const ability = parts.find((p) => p.kind === 'ability');
  const ally = parts.find((p) => p.kind === 'move' && ALLY_MOVES.has(p.id) && !PASS_MOVES.includes(p.id)) || parts.find((p) => p.kind === 'move' && p.id === 'beatup');
  let roles; let template;
  if (pass && ability) {
    // ability passing: the giver has the ability and the passing move; the partner benefits
    const extra = parts.filter((p) => p !== pass && p !== ability);
    const giver = (k) => can(k, pass) && can(k, ability);
    let recv; let recvLabel;
    if (extra.length) { recv = (k) => extra.every((p) => can(k, p)); recvLabel = `gets ${ability.name} and uses ${extra.map((p) => p.name).join(' + ')}`; }
    else if (ability.id === 'noguard') { recv = (k) => OHKO.some((m) => learns(dex, k, m)); recvLabel = 'gets No Guard and uses a one-hit-KO move (Fissure, Horn Drill, Guillotine, Sheer Cold)'; }
    else { recv = (k) => !abilitiesOf(dex, k).some((a) => toId(a) === ability.id); recvLabel = `gets ${ability.name}`; }
    if (pass.id === 'roleplay') {
      // Role Play copies the TARGET's ability onto the user
      roles = [{ label: `has ${ability.name}`, test: (k) => can(k, ability) }, { label: `uses Role Play to copy it${extra.length ? ` and uses ${extra.map((p) => p.name).join(' + ')}` : ''}`, test: (k) => can(k, pass) && (!extra.length || extra.every((p) => can(k, p))) }];
      template = { kind: 'roleplay', pass, ability, extra };
    } else {
      roles = [{ label: `has ${ability.name} and uses ${pass.name}`, test: giver }, { label: recvLabel, test: recv }];
      template = { kind: 'pass', pass, ability, extra };
    }
  } else if (ally && parts.length >= 2) {
    const rest = parts.filter((p) => p !== ally);
    roles = [{ label: `uses ${ally.name} on its partner`, test: (k) => can(k, ally) }, { label: `has ${rest.map((p) => p.name).join(' + ')}`, test: (k) => rest.every((p) => can(k, p)) }];
    template = { kind: 'ally', ally, rest };
  } else if (parts.length >= 2) {
    roles = parts.slice(0, 2).map((p) => ({ label: p.kind === 'move' ? `uses ${p.name}` : `has ${p.name}`, test: (k) => can(k, p) }));
    if (parts.length > 2) roles[1] = { label: parts.slice(1).map((p) => (p.kind === 'move' ? `uses ${p.name}` : `has ${p.name}`)).join(' and '), test: (k) => parts.slice(1).every((p) => can(k, p)) };
    template = { kind: 'pair', parts };
  } else {
    const p = parts[0];
    roles = [{ label: p.kind === 'move' ? `uses ${p.name}` : `has ${p.name}`, test: (k) => can(k, p) }];
    template = { kind: 'single', part: p };
  }
  const roleKeys = roles.map((r) => rank(dex, fmt, pool.filter(r.test)));
  const solo = rank(dex, fmt, pool.filter((k) => parts.every((p) => can(k, p))));
  const pairs = [];
  if (roleKeys.length === 2) {
    // best pairs first: the more-used / stronger giver with each receiver; no shared species, at most one Mega
    const A = roleKeys[0].slice(0, 24); const B = roleKeys[1].slice(0, 40);
    const scored = []; const seenPair = new Set();
    for (const a of A) for (const b of B) {
      if (toId(dex.baseSpecies(a)) === toId(dex.baseSpecies(b))) continue;
      if (dex.isMega(a) && dex.isMega(b)) continue;
      const pk = toId(dex.baseSpecies(a)) + '|' + toId(dex.baseSpecies(b));
      if (seenPair.has(pk)) continue; seenPair.add(pk);
      const atk = (k) => Math.max(statOf(dex, k, 'atk'), statOf(dex, k, 'spa'));
      const s = usageOf(dex, fmt, a) + usageOf(dex, fmt, b) + 0.05 * (bstOf(dex, a) + bstOf(dex, b)) + 0.1 * atk(b);
      scored.push({ a, b, s });
    }
    for (const x of sortBy(scored, (y) => -y.s).slice(0, maxPairs)) pairs.push({ a: x.a, b: x.b });
  } else if (roleKeys.length === 1) { const seen = new Set(); for (const a of roleKeys[0]) { const b = toId(dex.baseSpecies(a)); if (seen.has(b)) continue; seen.add(b); pairs.push({ a, b: null }); if (pairs.length >= maxPairs) break; } }
  return { parts, unknown, template, roles: roles.map((r, i) => ({ label: r.label, keys: roleKeys[i], count: roleKeys[i].length })), solo, pairs,
    error: roleKeys.some((k) => !k.length) ? `No legal Pokémon in this regulation can ${roles[roleKeys.findIndex((k) => !k.length)].label}.` : null };
}

/** Team + plan text for one pairing, so the AI actually tries the combo. */
export function gimmickTeam(dex, fmt, found, pair) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const T = found.template;
  const A = pair.a; const B = pair.b;
  const mv = (p) => (p && p.kind === 'move' ? [p.name] : []);
  const ab = (p) => (p && p.kind === 'ability' ? p.name : null);
  let setA; let setB = null; let text = '';
  const usedItems = new Set();
  const nameA = A; const nameB = B;
  const megaLine = (k) => (dex.isMega(k) ? ` ${dex.speciesName(dex.baseSpecies(k))} Mega Evolves turn 1.` : '');
  const bName = (k) => dex.speciesName(dex.baseSpecies(k));
  if (T.kind === 'pass') {
    const recvMoves = T.extra.length ? T.extra.filter((p) => p.kind === 'move').map((p) => p.name)
      : T.ability.id === 'noguard' ? OHKO.filter((m) => learns(dex, B, m)).slice(0, 2).map((m) => dex.moves[m].name) : [];
    setA = forcedSet(dex, fmt, model, A, { moves: [T.pass.name], ability: T.ability.name, usedItems });
    setB = forcedSet(dex, fmt, model, B, { moves: recvMoves, usedItems });
    text = `Lead ${bName(A)} and ${bName(B)}.${megaLine(A)} ${bName(A)} uses ${T.pass.name} on ${bName(B)}.` + (recvMoves.length ? ` ${bName(B)} uses ${recvMoves.join(' or ')} once it has ${T.ability.name}.` : '');
  } else if (T.kind === 'roleplay') {
    const recvMoves = T.extra.filter((p) => p.kind === 'move').map((p) => p.name);
    setA = forcedSet(dex, fmt, model, A, { ability: T.ability.name, usedItems });
    setB = forcedSet(dex, fmt, model, B, { moves: [T.pass.name, ...recvMoves], usedItems });
    text = `Lead ${bName(A)} and ${bName(B)}.${megaLine(A)} Turn 1 ${bName(B)} uses Role Play on ${bName(A)}.` + (recvMoves.length ? ` ${bName(B)} uses ${recvMoves.join(' or ')} once it has ${T.ability.name}.` : '');
  } else if (T.kind === 'ally') {
    const restMoves = T.rest.filter((p) => p.kind === 'move').map((p) => p.name);
    const restAb = (T.rest.find((p) => p.kind === 'ability') || {}).name || null;
    setA = forcedSet(dex, fmt, model, A, { moves: [T.ally.name], usedItems });
    setB = forcedSet(dex, fmt, model, B, { moves: restMoves, ability: restAb, usedItems });
    const protects = restMoves.filter((m) => PROTECT_MOVES.includes(toId(m)));
    text = `Lead ${bName(A)} and ${bName(B)}.${megaLine(A)}${megaLine(B)} Turn 1 ${bName(A)} uses ${T.ally.name} on ${bName(B)}.` + (protects.length ? ` ${bName(B)} uses ${protects[0]} turn 1.` : '');
  } else if (T.kind === 'pair') {
    const p0 = T.parts[0]; const rest = T.parts.slice(1);
    setA = forcedSet(dex, fmt, model, A, { moves: mv(p0), ability: ab(p0), usedItems });
    setB = forcedSet(dex, fmt, model, B, { moves: rest.filter((p) => p.kind === 'move').map((p) => p.name), ability: (rest.find((p) => p.kind === 'ability') || {}).name || null });
    text = `Lead ${bName(A)} and ${bName(B)}.${megaLine(A)}${megaLine(B)}`;
  } else {
    setA = forcedSet(dex, fmt, model, A, { moves: mv(T.part), ability: ab(T.part), usedItems });
    text = `Lead ${bName(A)}.${megaLine(A)}`;
  }
  const core = [setA, ...(setB ? [setB] : [])];
  const t = finishTeam(dex, fmt, core, text.trim(), `${[nameA, nameB].filter(Boolean).join(' + ')} combo`);
  // the parser adds both a plain "X uses Entrainment on Y" rule and the combo rule ("... when its partner doesn't have
  // No Guard") for the same action; the combo rule takes the credit in battle, so the plain duplicate would always read
  // 0% and make "combo fired" 0%. Keep only the combo rule.
  if (t.game_plan && Array.isArray(t.game_plan.rules)) {
    const sig = (r) => `${toId(r.who || '')}|${(r.moves || []).map(toId).join(',')}|${toId(r.target || '')}`;
    const combo = new Set(t.game_plan.rules.filter((r) => r.source === 'combo').map(sig));
    t.game_plan = { ...t.game_plan, rules: t.game_plan.rules.filter((r) => r.source === 'combo' || !combo.has(sig(r))) };
  }
  return { team: { name: t.name, format_id: fmt, pokemon: t.pokemon, game_plan: t.game_plan }, plan_text: text.trim(), errors: t.errors };
}

// ------------------------------------------------------------------ 3. Counter my nemesis
/** n variants of a team: same species, sets re-sampled from ladder usage (so evolution doesn't overfit one exact set). */
export function teamVariants(dex, fmt, team, n = 4, seed = 2026) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const out = [];
  for (let v = 0; v < n; v++) {
    const rng = new PyRandom(seed + 101 * (v + 1));
    const used = new Set();
    const mons = team.map((m) => {
      const keepItem = isMegaSet(dex, m) ? m.item : null;
      let s;
      try { s = sampleUsageSet(dex, fmt, m.species, rng, { model, usedItems: used, keepItem }); } catch (e) { s = null; }
      if (!s || !s.species) s = { ...m };
      if (s.item) used.add(s.item);
      if (hardIssues(dex, s, {}).length) s = { ...m };
      return { species: s.species, item: s.item || '', ability: s.ability || m.ability || '', nature: s.nature || m.nature || 'Serious', moves: [...(s.moves || m.moves || [])], sp: { ...(s.sp || m.sp || {}) }, gender: null };
    });
    out.push(mons);
  }
  return out;
}

// ------------------------------------------------------------------ 11. Favorite Pokémon mode (Dec 20, 2026)
/** Everything a search box needs: legal pool keys (with usage) plus names of Pokémon that exist but aren't legal here. */
export function favoriteList(dex, fmt) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const legalBases = new Set(model.pool.map((k) => toId(dex.baseSpecies(k))));
  const legal = rank(dex, fmt, model.pool).map((k) => ({ key: k, usage: Math.round(usageOf(dex, fmt, k) * 10) / 10, mega: dex.isMega(k) }));
  const others = [];
  for (const [pid, e] of Object.entries(dex.pokedex || {})) {
    if (!e || (e.num ?? 0) <= 0 || e.forme) continue; // base forms only
    if (legalBases.has(pid)) continue;
    others.push(e.name);
  }
  return { legal, others: others.sort() };
}

const WEATHER_FOR = { 'Swift Swim': ['Drizzle', 'rain'], Chlorophyll: ['Drought', 'sun'], 'Solar Power': ['Drought', 'sun'], 'Sand Rush': ['Sand Stream', 'sand'], 'Sand Force': ['Sand Stream', 'sand'], 'Slush Rush': ['Snow Warning', 'snow'] };

/**
 * Build a team around one favorite Pokémon: it goes in slot 0 (the caller makes it the star, so it's kept and brought
 * every battle). If its ability wants weather or it's slow and strong, the matching setter joins first; the rest is the
 * normal ladder-pairing auto-fill. `variant` rotates which partner is picked. Battles happen later in evolution.
 */
export function favoriteBuild(dex, fmt, key, { variant = 0 } = {}) {
  fmt = canonicalFormat(fmt);
  const model = synergyModel(dex, fmt);
  const poolKey = model.pool.find((k) => toId(k) === toId(key));
  if (!poolKey) {
    const known = dex.pokedex && dex.pokedex[toId(key)];
    return { team: null, errors: [known ? `${known.name} isn't in Pokémon Champions yet, so it can't be used in this regulation.` : `Couldn't find a Pokémon called "${key}".`] };
  }
  const usedItems = new Set(); const avoid = new Set([toId(dex.baseSpecies(poolKey))]);
  let megaUsed = dex.isMega(poolKey);
  const core = [forcedSet(dex, fmt, model, poolKey, { usedItems })];
  const why = [{ species: poolKey, why: 'your favorite: always kept and brought to every battle' }];
  const pool = model.pool; const bName = (k) => dex.speciesName(dex.baseSpecies(k));
  let planText = '';
  const abil = abilitiesOf(dex, poolKey);
  const wAb = abil.find((a) => WEATHER_FOR[a]);
  const addOne = (keys, reason, opts = {}) => {
    const r = pickSeeds(dex, fmt, model, keys, 1, { variant: opts.variant ?? variant, avoid, megaUsed });
    megaUsed = r.megaUsed;
    for (const k of r.keys) { core.push(forcedSet(dex, fmt, model, k, { moves: opts.moves || [], usedItems })); why.push({ species: k, why: reason }); }
    return r.keys;
  };
  if (wAb && !abil.some((a) => ['Drizzle', 'Drought', 'Sand Stream', 'Snow Warning'].includes(a))) {
    const [setAb, w] = WEATHER_FOR[wAb];
    const s = addOne(pool.filter((k) => abilitiesOf(dex, k).includes(setAb)), `${setAb} sets ${w} for its ${wAb}`);
    if (s.length) planText = `Lead ${bName(s[0])} and ${bName(poolKey)}.`;
  } else if (statOf(dex, poolKey, 'spe') <= 55 && Math.max(statOf(dex, poolKey, 'atk'), statOf(dex, poolKey, 'spa')) >= 95 && isDoubles(fmt)) {
    const setters = pool.filter((k) => !dex.isMega(k) && learns(dex, k, 'trickroom') && statOf(dex, k, 'hp') + statOf(dex, k, 'def') + statOf(dex, k, 'spd') >= 250);
    const s = addOne(setters, `sets Trick Room so your slow ${bName(poolKey)} moves first`, { moves: ['Trick Room'] });
    if (s.length) planText = `Turn 1 ${bName(s[0])} uses Trick Room.`;
  } else if (variant > 0) {
    // "Try another": seed a different strong partner so the auto-fill goes a different way
    addOne(pool.filter((k) => Math.max(statOf(dex, k, 'atk'), statOf(dex, k, 'spa')) >= 95), 'a strong partner to try (Try another)', { variant: variant - 1 });
  }
  const t = finishTeam(dex, fmt, core, planText, `${bName(poolKey)} team`);
  return { team: { name: t.name, format_id: t.format_id, pokemon: t.pokemon, game_plan: t.game_plan }, favorite: poolKey, core: why, added: t.added, plan_text: planText, errors: t.errors };
}
