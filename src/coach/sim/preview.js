// Team Preview recommender — worker side (hand-written, pure and synchronous).
// Two operations behind one API route ('/simulate/preview-batch'):
//   op 'facts'    -> per-Pokémon matchup facts for both teams (types, effective speed, moves, abilities, a crude
//                    damage-estimate matrix). Used ONLY for candidate pruning and for the plain-English reasons;
//                    the recommendation itself is ranked by simulated win rate.
//   op 'rollouts' -> run a batch of full-battle Showdown rollouts (default op).
import { runRollout } from './rollout.js';
import { getRegulation, dexFor, toID } from './ps.js';
import { computeStats } from './dex.js';

const LEAD_TAGS = {
  fakeout: 'Fake Out', tailwind: 'Tailwind', trickroom: 'Trick Room', followme: 'Follow Me', ragepowder: 'Rage Powder',
  icywind: 'Icy Wind', electroweb: 'Electroweb', spore: 'Spore', helpinghand: 'Helping Hand', wideguard: 'Wide Guard',
  partingshot: 'Parting Shot', snarl: 'Snarl', willowisp: 'Will-O-Wisp', thunderwave: 'Thunder Wave', encore: 'Encore',
  decorate: 'Decorate', entrainment: 'Entrainment', taunt: 'Taunt', reflect: 'Reflect', lightscreen: 'Light Screen', auroraveil: 'Aurora Veil',
};
const WEATHER_ABIL = { drizzle: 'rain', drought: 'sun', sandstream: 'sand', snowwarning: 'snow', orichalcumpulse: 'sun' };
const TERRAIN_ABIL = { electricsurge: 'electric', psychicsurge: 'psychic', grassysurge: 'grassy', mistysurge: 'misty', hadronengine: 'electric' };
// type immunities granted by abilities (heuristic only; the simulator applies the real rules)
const ABIL_IMMUNE = { levitate: 'Ground', eartheater: 'Ground', flashfire: 'Fire', wellbakedbody: 'Fire', waterabsorb: 'Water', stormdrain: 'Water',
  dryskin: 'Water', voltabsorb: 'Electric', lightningrod: 'Electric', motordrive: 'Electric', sapsipper: 'Grass' };
const SPREAD = new Set(['allAdjacentFoes', 'allAdjacent']);

function megaForme(dex, set) {
  const it = set.item ? dex.items.get(set.item) : null;
  if (!it || !it.exists || !it.megaStone) return null;
  const base = dex.species.get(set.species);
  let forme = null;
  if (typeof it.megaStone === 'string') forme = (it.megaEvolves && toID(it.megaEvolves) === toID(base.baseSpecies)) ? it.megaStone : null;
  else forme = it.megaStone[base.name] || it.megaStone[base.baseSpecies] || null;
  const sp = forme ? dex.species.get(forme) : null;
  return sp && sp.exists ? sp : null;
}

function monFacts(reg, dex, set, index) {
  const base = dex.species.get(set.species);
  if (!base.exists) throw Object.assign(new Error(`Unknown species ${set.species}`), { status: 400 });
  const mega = megaForme(dex, set);
  const sp = mega || base;
  const stats = computeStats(reg.id, set) || {};
  // a Mega's battle stats: recompute with the forme's base stats (HP never changes)
  if (mega) {
    const ms = computeStats(reg.id, { ...set, species: mega.name }) || {};
    for (const k of ['atk', 'def', 'spa', 'spd', 'spe']) if (ms[k]) stats[k] = ms[k];
  }
  const ability = mega ? Object.values(mega.abilities)[0] : (set.ability || Object.values(base.abilities)[0] || '');
  const item = set.item || '';
  const itemId = toID(item);
  let effSpeed = stats.spe || 0;
  if (itemId === 'choicescarf') effSpeed = Math.floor(effSpeed * 1.5);
  if (itemId === 'ironball' || itemId === 'machobrace') effSpeed = Math.floor(effSpeed / 2);
  const moves = (set.moves || []).map(n => {
    const m = dex.moves.get(n);
    if (!m.exists) return { id: toID(n), name: n, type: '???', category: 'Status', basePower: 0, priority: 0, target: 'normal' };
    return { id: m.id, name: m.name, type: m.type, category: m.category, basePower: m.basePower || 0, priority: m.priority || 0, target: m.target };
  });
  const attackTypes = [...new Set(moves.filter(m => m.category !== 'Status' && m.basePower > 0).map(m => m.type))];
  const phys = moves.filter(m => m.category === 'Physical' && m.basePower > 0).length;
  const spec = moves.filter(m => m.category === 'Special' && m.basePower > 0).length;
  const tags = moves.filter(m => LEAD_TAGS[m.id]).map(m => m.id);
  const abilId = toID(ability);
  return {
    index, species: set.species, displaySpecies: sp.name, mega: mega ? mega.name : null, types: sp.types, ability, abilityId: abilId,
    item, itemId, stats, effSpeed, moves, attackTypes, physical: phys > spec, special: spec > phys,
    tags, weather: WEATHER_ABIL[abilId] || null, terrain: TERRAIN_ABIL[abilId] || null,
    prankster: abilId === 'prankster', intimidate: abilId === 'intimidate',
  };
}

function typeMult(dex, atkType, def) {
  if (ABIL_IMMUNE[def.abilityId] === atkType) return 0;
  if (!dex.getImmunity(atkType, def.types)) return 0;
  return Math.pow(2, dex.getEffectiveness(atkType, def.types));
}

/** Crude expected damage (% of the target's max HP) of every damaging move; heuristic only. */
function estDamagePct(dex, att, def, mv, doubles) {
  if (mv.category === 'Status' || !mv.basePower) return 0;
  const eff = typeMult(dex, mv.type, def);
  if (!eff) return 0;
  const A = mv.category === 'Physical' ? att.stats.atk : att.stats.spa;
  const D = mv.category === 'Physical' ? def.stats.def : def.stats.spd;
  if (!A || !D || !def.stats.hp) return 0;
  let dmg = Math.floor(Math.floor((22 * mv.basePower * A) / D) / 50) + 2;
  let mod = eff * 0.925;
  if (att.types.includes(mv.type)) mod *= att.abilityId === 'adaptability' ? 2 : 1.5;
  if (doubles && SPREAD.has(mv.target)) mod *= 0.75;
  if ((att.itemId === 'choiceband' && mv.category === 'Physical') || (att.itemId === 'choicespecs' && mv.category === 'Special')) mod *= 1.5;
  if (att.itemId === 'lifeorb') mod *= 1.3;
  if (def.itemId === 'assaultvest' && mv.category === 'Special') mod /= 1.5;
  if (def.abilityId === 'multiscale') mod *= 0.5;
  return Math.min(100, (dmg * mod * 100) / def.stats.hp);
}

function matrix(dex, A, B, doubles) {
  return A.map(a => B.map(b => {
    let best = 0, move = null, mult = 0;
    for (const mv of a.moves) {
      const d = estDamagePct(dex, a, b, mv, doubles);
      if (d > best) { best = d; move = mv.name; mult = typeMult(dex, mv.type, b); }
    }
    return { pct: Math.round(best * 10) / 10, move, mult };
  }));
}

/** Facts for both teams + resistances (does `def` resist/ignore every attacking type of `att`?). */
export function teamFacts(body) {
  const reg = getRegulation(body.regulationId);
  const dex = dexFor(reg);
  const doubles = reg.gameType === 'doubles';
  const mine = (body.mySets || []).map((s, i) => monFacts(reg, dex, s, i));
  const opp = (body.oppSets || []).map((s, i) => monFacts(reg, dex, s, i));
  const resist = (D, Att) => D.map(d => Att.map(a => {
    if (!a.attackTypes.length) return { all: false, types: [] };
    const mults = a.attackTypes.map(t => typeMult(dex, t, d));
    return { all: mults.every(m => m < 1), types: a.attackTypes, mults };
  }));
  return {
    regulationId: reg.id, gameType: reg.gameType, bringSize: reg.bringSize, nActive: doubles ? 2 : 1,
    mine, opp,
    myDmg: matrix(dex, mine, opp, doubles), // myDmg[i][j]: my i -> their j
    oppDmg: matrix(dex, opp, mine, doubles), // oppDmg[j][i]: their j -> my i
    myResists: resist(mine, opp), // myResists[i][j]: my i resists all of their j's attacking types
    note: 'Heuristic facts from Pokédex data (types, stats, moves, abilities); used for pruning and explanations only.',
  };
}

/**
 * Run a batch of full-battle rollouts.
 * body: { states: BattleState[], p2SetsList?: object[], items: [{key, s, seed, h?}], maxTurns?, p1Policy?, p2Policy?, metaMoves? }
 * Rollouts of the same state object share the cached injected battle (≈1 ms instead of ≈4 ms per build).
 */
export function previewRollouts(body) {
  const states = body.states || [];
  const p2List = body.p2SetsList || [];
  const out = [];
  for (const it of body.items || []) {
    const state = states[it.s];
    try {
      if (!state) throw Object.assign(new Error(`state ${it.s} missing`), { status: 400 });
      const r = runRollout({
        state, p2Sets: (it.h !== undefined && it.h !== null && p2List[it.h]) || {}, seed: it.seed >>> 0,
        maxTurns: body.maxTurns || 40, p1Policy: body.p1Policy || 'balanced', p2Policy: body.p2Policy || 'balanced',
        metaMoves: body.metaMoves || null, p2FullInfo: body.p2FullInfo !== false,
      });
      out.push({ key: it.key, s: it.s, seed: it.seed, completed: r.completed, winner: r.winner, turns: r.turns, ms: r.ms, heuristic: r.heuristic ?? null });
    } catch (e) {
      out.push({ key: it.key, s: it.s, seed: it.seed, completed: false, winner: null, error: e.message, status: e.status || 500 });
    }
  }
  return out;
}

export function previewBatch(body = {}) {
  if (body.op === 'facts') return teamFacts(body);
  return { results: previewRollouts(body) };
}
