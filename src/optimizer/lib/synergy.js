// Team synergy: how well a candidate Pokémon fits the CURRENT team. Shared by auto-fill (picking teammates for short teams)
// and the evolution's species swaps. It rates fit, not popularity:
//   defense   – resists / is immune to the types your team is weak to, weighted by how often the current meta attacks with
//               those types; penalty for stacking a weakness the team already has
//   threats   – hits the meta Pokémon your team currently struggles with (damage estimates, Champions Lv 50 formula), or
//               walls the ones that hit your team hard
//   roles     – fills a missing job: Fake Out, speed control, redirection, Intimidate, priority, spread damage, Wide Guard,
//               pivoting, anti-setup
//   power     – makes your team's support pay off: weather / terrain abusers with a setter, slow hitters with Trick Room,
//               strong receivers for Decorate / Helping Hand / Coaching, setup sweepers behind Follow Me, and the reverse
//   plan      – gives what your game plan needs (setter for its weather / Trick Room / Tailwind / screens)
//   balance   – physical / special mix, speed when the whole team is slow, uses a free Mega slot
//   strength  – raw stats (so a weak Pokémon with the right typing doesn't win on typing alone)
//   teammate% – how often real players pair it with your Pokémon: a small, capped tie-breaker only
//   usage     – almost nothing (0.03 per usage %)
// Every point comes with the plain-English reason that produced it.
import { toId, canonicalFormat, isDoubles, FORMATS, NATURES } from './util.js';
import { GENERAL_ITEMS } from './dex.js';
import { repair as saneRepair } from './setSanity.js';
import { TYPES, defensiveProfile } from './typeChart.js';
import { Mon, bestAttack, moveType, PIVOT_MOVES, SETUP_MOVES, PROTECT_MOVES } from './analysis.js';
import { planFieldNeeds } from './fieldConds.js';

const S = (a) => new Set(a);
const FAKE_OUT = S(['fakeout']);
const SPEED_CONTROL = S(['tailwind', 'trickroom', 'icywind', 'electroweb', 'thunderwave', 'scaryface', 'bulldoze', 'rocktomb', 'nuzzle', 'glare']);
const REDIRECT = S(['followme', 'ragepowder', 'spotlight']);
const ANTI_SETUP = S(['taunt', 'haze', 'clearsmog', 'encore', 'roar', 'whirlwind', 'imprison']);
const WIDE_GUARD = S(['wideguard']);
const ALLY_BOOST = S(['decorate', 'helpinghand', 'coaching', 'howl', 'aromaticmist']);
const SPREAD_TARGETS = S(['allAdjacentFoes', 'allAdjacent']);
const WEATHER = {
  rain: { ab: ['drizzle'], mv: 'raindance', abusers: ['swiftswim', 'raindish', 'dryskin', 'hydration'], boost: 'Water', hurt: 'Fire', label: 'rain' },
  sun: { ab: ['drought', 'orichalcumpulse'], mv: 'sunnyday', abusers: ['chlorophyll', 'solarpower', 'protosynthesis', 'flowergift', 'harvest', 'leafguard'], boost: 'Fire', hurt: 'Water', label: 'sun' },
  sand: { ab: ['sandstream'], mv: 'sandstorm', abusers: ['sandrush', 'sandforce', 'sandveil'], boost: null, label: 'sand' },
  snow: { ab: ['snowwarning'], mv: 'snowscape', abusers: ['slushrush', 'icebody', 'snowcloak', 'iceface'], boost: null, label: 'snow' },
};
const TERRAIN = {
  electric: { ab: ['electricsurge', 'hadronengine'], abusers: ['surgesurfer', 'quarkdrive', 'hadronengine'], boost: 'Electric', move: 'risingvoltage', label: 'Electric Terrain' },
  grassy: { ab: ['grassysurge'], abusers: ['grasspelt'], boost: 'Grass', move: 'grassyglide', label: 'Grassy Terrain' },
  psychic: { ab: ['psychicsurge'], abusers: [], boost: 'Psychic', move: 'expandingforce', label: 'Psychic Terrain' },
  misty: { ab: ['mistysurge'], abusers: [], boost: null, move: 'mistyexplosion', label: 'Misty Terrain' },
};
const ROLE_PTS = { fakeout: 12, speed: 10, redirect: 8, intimidate: 8, spread: 6, priority: 5, wideguard: 4, pivot: 4, antisetup: 3 };
const ROLE_TEXT = { fakeout: 'Fake Out', speed: 'speed control', redirect: 'redirection (Follow Me / Rage Powder)', intimidate: 'Intimidate',
  spread: 'spread damage', priority: 'priority', wideguard: 'Wide Guard', pivot: 'pivoting', antisetup: 'anti-setup (Taunt / Haze / Encore)' };
const DOUBLES_ONLY = S(['fakeout', 'redirect', 'spread', 'wideguard']);

const bst = (p) => Object.values((p && p.baseStats) || {}).reduce((a, b) => a + b, 0);
const r1 = (x) => Math.round(x * 10) / 10;
const prevFormat = (fmt) => fmt.replace(/regmd$/, 'regmc');
/** Usage % below which a Pokémon counts as a niche pick. */
export const NICHE_USAGE = 2;

/** Roles a set provides. */
export function setRoles(dex, set, doubles = true) {
  const mv = (set.moves || []).map((m) => dex.getMove(m)).filter(Boolean);
  const ids = new Set(mv.map((m) => m.id));
  const out = new Set();
  const has = (s) => [...ids].some((m) => s.has(m));
  if (has(FAKE_OUT)) out.add('fakeout');
  if (has(SPEED_CONTROL)) out.add('speed');
  if (has(REDIRECT)) out.add('redirect');
  if (toId(set.ability) === 'intimidate') out.add('intimidate');
  if (mv.some((m) => m.category !== 'Status' && (m.basePower || 0) >= 60 && SPREAD_TARGETS.has(m.target))) out.add('spread');
  if (mv.some((m) => m.category !== 'Status' && (m.priority || 0) > 0 && m.id !== 'fakeout' && (m.basePower || 0) >= 40)) out.add('priority');
  if (has(WIDE_GUARD)) out.add('wideguard');
  if (has(PIVOT_MOVES)) out.add('pivot');
  if (has(ANTI_SETUP)) out.add('antisetup');
  if (!doubles) for (const r of DOUBLES_ONLY) out.delete(r);
  return out;
}

const attackStat = (mon) => {
  const dmg = mon.damaging;
  const phys = dmg.filter((m) => m.category === 'Physical').length;
  const spec = dmg.filter((m) => m.category === 'Special').length;
  if (!dmg.length) return 'support';
  if (phys > spec) return 'physical';
  if (spec > phys) return 'special';
  return mon.base.atk >= mon.base.spa ? 'physical' : 'special';
};
const offensePower = (mon) => Math.max(mon.base.atk || 0, mon.base.spa || 0);
const avgDmg = (ba) => (ba ? Math.min(100, ba.value) : 0);

/**
 * One model per (dex, format): meta Pokémon with usage weights, meta type pressure, and per-candidate data (set, stats,
 * damage both ways vs every meta Pokémon) computed once and cached.
 */
export class SynergyModel {
  constructor(dex, fmt, { metaSize = 40 } = {}) {
    this.dex = dex; this.fmt = canonicalFormat(fmt); this.doubles = isDoubles(this.fmt);
    const pool = dex.competitivePool(this.fmt, metaSize);
    this.meta = pool.map((e) => {
      const s = dex.mostUsedSet(e.species, this.fmt);
      return { species: e.species, usage: Math.max(0.5, e.usage || 0), mon: new Mon(dex, e.species, s.item, s.ability, s.moves, s.nature, s.sp) };
    });
    const tot = this.meta.reduce((a, m) => a + m.usage, 0) || 1;
    for (const m of this.meta) m.w = m.usage / tot;
    // type pressure: usage-weighted share of meta Pokémon carrying an attack of that type (0..1, 1 = most common type)
    const pr = Object.fromEntries(TYPES.map((t) => [t, 0]));
    for (const m of this.meta) for (const t of new Set(m.mon.damaging.map((mv) => moveType(m.mon, mv)[0]))) if (t in pr) pr[t] += m.w;
    const mx = Math.max(...Object.values(pr), 1e-9);
    this.pressure = Object.fromEntries(TYPES.map((t) => [t, pr[t] / mx]));
    this._cand = new Map();
    this._ctx = new Map();
    this.pool = this._buildPool();
  }

  /** Every Pokémon legal in the format, plus a "<Mega forme>" key for each usable Mega Stone (the set is the base
   *  Pokémon holding the stone, which is how teams carry Megas). */
  _buildPool() {
    const out = [];
    for (const [pid, p] of Object.entries(this.dex.pokedex)) {
      if (!p || !p.name) continue;
      if (this.dex.isMega(p.name)) {
        const base = p.baseSpecies || p.name.replace(/-Mega.*$/, '');
        const stone = this.dex.megaStoneFor(p.name);
        if (stone && this.dex.isLegal(toId(base), this.fmt) && this.dex.itemFits(stone, base, this.fmt)) out.push(p.name);
        continue;
      }
      if (this.dex.isLegal(pid, this.fmt) && !p.battleOnly) out.push(p.name);
    }
    return [...new Set(out)].sort();
  }

  /** Mega forme a set turns into (base Pokémon holding its stone), else null. */
  megaFormeOf(set) {
    const it = this.dex.items[toId(set.item)] || {};
    const base = this.dex.baseSpecies(set.species);
    if (it.megaStone) { for (const [u, f] of Object.entries(it.megaStone)) if (toId(u) === toId(base) || toId(u) === toId(set.species)) return f; }
    if (it.megaEvolves && toId(it.megaEvolves) === toId(base)) return it.megaForme || null;
    return null;
  }

  /** Base set for a candidate: current-regulation usage, else last regulation's, else a basic legal set (labelled).
   *  A Mega key ("Staraptor-Mega") gives the base Pokémon holding the stone. */
  baseSet(key) {
    const r = this._baseSetRaw(key);
    const s = this.saneSet(r.set, { lockItem: this.dex.isMega(key) });
    if (s.repairs.length) return { ...r, set: s.set, repairs: s.repairs };
    return r;
  }

  /** Repair nonsense combos in a built set (lib/setSanity.js), using its usage / learnset options. */
  saneSet(set, { lockItem = false, trickRoom = false } = {}) {
    const dex = this.dex; const sp = set.species;
    const u = dex.usageEntry(sp, this.fmt);
    const learn = [...dex.learnsetIds(sp)].map((id) => dex.moves[id]).filter((m) => m && !m.champions_unavailable);
    const usageMoves = (u.moves || []).map((m) => m.name).filter((n) => !learn.length || learn.some((m) => m.name === n));
    const byPower = learn.slice().sort((a, b) => (b.basePower || 0) - (a.basePower || 0)).map((m) => m.name);
    const moves = [...new Set([...usageMoves, ...byPower])];
    const items = [...new Set([...(u.items || []).map((i) => i.name), ...GENERAL_ITEMS])].filter((i) => i && i !== 'Nothing' && dex.itemFits(i, sp, this.fmt) && !(dex.items[toId(i)] || {}).megaStone);
    return saneRepair(dex, set, { trickRoom, locks: { item: lockItem }, itemCandidates: () => items, moveCandidates: () => moves, natureCandidates: () => Object.keys(NATURES) });
  }

  _baseSetRaw(key) {
    const dex = this.dex;
    const has = (sp, f) => { const u = dex.usageEntry(sp, f); return !!(u && ((u.moves || []).length || (u.items || []).length)); };
    const pf = prevFormat(this.fmt);
    const label = (src, f) => (src === 'usage' ? null : src === 'previous' ? `set from ${FORMATS[f]?.reg || 'last regulation'} data` : 'basic legal set (no usage data)');
    if (dex.isMega(key)) {
      const base = dex.baseSpecies(key); const stone = dex.megaStoneFor(key);
      let set; let src; let f = this.fmt;
      if (has(base, this.fmt)) { set = dex.mostUsedSet(base, this.fmt); src = 'usage'; }
      else if (pf !== this.fmt && has(key, pf)) { f = pf; const m = dex.mostUsedSet(key, pf); set = { ...m, species: base }; src = 'previous'; }
      else if (pf !== this.fmt && has(base, pf)) { f = pf; set = dex.mostUsedSet(base, pf); src = 'previous'; }
      else { set = this.roleSet(base); src = 'basic'; }
      const legal = dex.speciesAbilities(base);
      const ability = legal.includes(set.ability) ? set.ability : (legal[0] || '');
      const learn = dex.learnsetIds(base);
      const moves = (set.moves || []).filter((m) => !learn.size || learn.has(toId(m)));
      for (const mv of dex.mostUsedSet(base, this.fmt).moves) { if (moves.length >= 4) break; if (!moves.includes(mv)) moves.push(mv); }
      return { set: { ...set, species: dex.speciesName(base), item: stone, ability, moves: moves.slice(0, 4) }, source: src, sourceLabel: label(src, f) };
    }
    let f = this.fmt; let source = 'usage';
    if (!has(key, f)) { if (pf !== f && has(key, pf)) { f = pf; source = 'previous'; } else source = 'basic'; }
    if (source === 'basic') return { set: this.roleSet(key), source, sourceLabel: 'set built from its moves and stats (no usage data)' };
    const set = dex.mostUsedSet(key, f);
    // a non-Mega key never carries a Mega Stone from data (the Mega key covers that), so pick its best other item
    if (this.megaFormeOf(set)) {
      const u = dex.usageEntry(key, f);
      set.item = ((u.items || []).find((i) => i.id !== 'nothing' && !(dex.items[i.id] || {}).megaStone && dex.itemFits(i.name, key, this.fmt)) || {}).name
        || ((dex.getPokemon(key)?.baseStats?.hp ?? 80) >= 90 ? 'Sitrus Berry' : 'Focus Sash');
    }
    return { set, source, sourceLabel: label(source, f) };
  }

  /**
   * A set built from the learnset and the Pokémon's stats/role, for Pokémon with no (or thin) usage data: its strongest
   * STAB attacks, a coverage move for the meta's most common types, Protect in doubles (or a support move it's good at),
   * a nature/Stat Point spread for its better attacking stat, and an item for its role.
   */
  roleSet(species) {
    const dex = this.dex; const p = dex.getPokemon(species) || { baseStats: {}, types: [] };
    const b = p.baseStats || {}; const phys = (b.atk ?? 80) >= (b.spa ?? 80); const fast = (b.spe ?? 80) >= 85;
    const learn = [...dex.learnsetIds(species)].map((id) => dex.moves[id] && { id, ...dex.moves[id] }).filter((m) => m && !m.champions_unavailable);
    const cat = phys ? 'Physical' : 'Special';
    const val = (m) => (m.basePower || 0) * ((m.accuracy === true ? 100 : (m.accuracy || 100)) / 100) * (m.category === cat ? 1 : 0.6)
      * ((m.flags || {}).charge || (m.flags || {}).recharge || m.id === 'selfdestruct' || m.id === 'explosion' ? 0.3 : 1) * (this.doubles && SPREAD_TARGETS.has(m.target) ? 1.15 : 1);
    const attacks = learn.filter((m) => m.category !== 'Status' && (m.basePower || 0) >= 50 && !m.multihit && !m.ohko).sort((x, y) => val(y) - val(x));
    const moves = [];
    for (const t of p.types || []) { const m = attacks.find((a) => a.type === t && !moves.includes(a.name)); if (m) moves.push(m.name); }
    const target = this.meta.slice(0, 12).map((m) => m.mon);
    const cover = attacks.filter((a) => !moves.includes(a.name)).map((a) => ({ a, hit: target.filter((t) => defensiveProfile(t.types, '')[a.type] > 1).length })).sort((x, y) => y.hit - x.hit || val(y.a) - val(x.a));
    if (cover.length && cover[0].hit) moves.push(cover[0].a.name);
    const sup = ['fakeout', 'tailwind', 'trickroom', 'followme', 'ragepowder', 'helpinghand', 'icywind', 'willowisp', 'thunderwave', 'partingshot', 'uturn', 'swordsdance', 'nastyplot'];
    const want = this.doubles ? ['protect', 'detect', ...sup] : [...sup, 'protect'];
    for (const id of want) { if (moves.length >= 4) break; if (learn.some((m) => m.id === id) && !moves.includes(dex.moves[id].name)) { moves.push(dex.moves[id].name); if (PROTECT_MOVES.has(id) && this.doubles) continue; if (moves.length >= 3) break; } }
    for (const a of attacks) { if (moves.length >= 4) break; if (!moves.includes(a.name)) moves.push(a.name); }
    const atkKey = phys ? 'atk' : 'spa';
    const sp = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
    if (fast) Object.assign(sp, { hp: 2, [atkKey]: 32, spe: 32 }); else Object.assign(sp, { hp: 32, [atkKey]: 32, spd: 2 });
    const nature = fast ? (phys ? 'Jolly' : 'Timid') : (phys ? 'Adamant' : 'Modest');
    const legalAb = dex.speciesAbilities(species);
    const ability = legalAb.find((a) => ['intimidate', 'hugepower', 'purepower', 'adaptability', 'technician', 'toughclaws', 'sheerforce', 'regenerator', 'levitate', 'multiscale', 'moxie', 'unseenfist', 'drizzle', 'drought', 'sandstream', 'snowwarning', 'grassysurge', 'electricsurge', 'psychicsurge', 'mistysurge'].includes(toId(a))) || legalAb[0] || '';
    const bulky = (b.hp ?? 80) + (b.def ?? 80) + (b.spd ?? 80) >= 280;
    const opts = bulky ? ['Sitrus Berry', 'Leftovers', 'Assault Vest'] : ['Life Orb', 'Focus Sash', phys ? 'Choice Band' : 'Choice Specs'];
    const item = opts.find((i) => dex.itemFits(i, species, this.fmt)) || 'Sitrus Berry';
    const raw = { species: p.name || species, item, ability, nature, sp, evs: sp, moves: moves.slice(0, 4) };
    if (!raw.moves.length) return raw;
    const fixed = this.saneSet(raw).set;
    return { ...fixed, evs: fixed.sp };
  }

  cand(key) {
    const hit = this._cand.get(key);
    if (hit) return hit;
    if (!this.dex.getPokemon(key)) return null;
    const { set, source, sourceLabel } = this.baseSet(key);
    const c = { key, species: set.species, set, source, sourceLabel, ...this.info(set) };
    this._cand.set(key, c);
    return c;
  }

  /** Per-set data: Mon, profile, roles, damage both ways vs every meta Pokémon. */
  info(set) {
    const forme = this.megaFormeOf(set);
    const fp = forme ? this.dex.getPokemon(forme) : null;
    const ab = fp ? (Object.values(fp.abilities || {})[0] || set.ability) : set.ability;
    const mon = new Mon(this.dex, fp ? fp.name : set.species, set.item, ab, set.moves, set.nature, set.sp);
    const off = this.meta.map((m) => avgDmg(bestAttack(mon, m.mon, this.doubles)));
    const on = this.meta.map((m) => avgDmg(bestAttack(m.mon, mon, this.doubles)));
    return { mon, off, on, prof: defensiveProfile(mon.types, ab), roles: setRoles(this.dex, { ...set, ability: ab }, this.doubles), megaForme: fp ? fp.name : null,
      kind: attackStat(mon), power: offensePower(mon), spe: mon.base.spe ?? 80, bst: bst(mon.pdata),
      moveIds: new Set(mon.moves.map((m) => m.id)), abilityId: toId(ab), mega: !!fp || this.dex.isMega(set.species) };
  }

  /** Team context: weaknesses, threats the team struggles with, roles and support present. Cached by team sets. */
  context(members, plan = null) {
    const key = JSON.stringify([members.map((m) => [m.species, m.item, m.ability, m.nature, m.sp, [...(m.moves || [])].sort()]), plan ? (plan.text || '') + JSON.stringify(plan.rules || []) : '']);
    const hit = this._ctx.get(key);
    if (hit) return hit;
    const infos = members.map((m) => this.info(m));
    const weak = {}; const resist = {};
    for (const t of TYPES) {
      weak[t] = infos.filter((i) => i.prof[t] > 1).map((i) => i.mon.species);
      resist[t] = infos.filter((i) => i.prof[t] < 1).length;
    }
    const roles = new Set(); for (const i of infos) for (const r of i.roles) roles.add(r);
    const moveIds = new Set(); for (const i of infos) for (const m of i.moveIds) moveIds.add(m);
    const abilities = new Set(infos.map((i) => i.abilityId));
    // threats: meta Pokémon the team can't hit hard and/or that hit the team hard
    const threats = this.meta.map((m, j) => {
      const teamOff = Math.max(0, ...infos.map((i) => i.off[j]));
      const metaOff = Math.max(0, ...infos.map((i) => i.on[j]));
      const struggle = m.w * Math.max(0, 1 - teamOff / 100) * (0.5 + metaOff / 100);
      return { j, species: m.species, teamOff, metaOff, struggle };
    }).filter((t) => t.struggle > 0).sort((a, b) => b.struggle - a.struggle).slice(0, 8);
    const sMax = Math.max(1e-9, ...threats.map((t) => t.struggle));
    for (const t of threats) t.rel = t.struggle / sMax;
    // support present
    const weather = new Set(); const terrain = new Set();
    for (const [w, x] of Object.entries(WEATHER)) if (x.ab.some((a) => abilities.has(a)) || moveIds.has(x.mv)) weather.add(w);
    for (const [t, x] of Object.entries(TERRAIN)) if (x.ab.some((a) => abilities.has(a))) terrain.add(t);
    const needs = plan ? planFieldNeeds(plan) : new Set();
    for (const n of needs) { if (n.startsWith('weather:')) weather.add(n.slice(8)); if (n.startsWith('terrain:')) terrain.add(n.slice(8)); }
    const trickRoom = moveIds.has('trickroom') || needs.has('trickroom');
    const tailwind = moveIds.has('tailwind') || needs.has('tailwind');
    const boosters = infos.filter((i) => [...i.moveIds].some((m) => ALLY_BOOST.has(m))).map((i) => ({ species: i.mon.species, move: (i.mon.moves.find((m) => ALLY_BOOST.has(m.id)) || {}).name }));
    const redirectors = infos.filter((i) => [...i.moveIds].some((m) => REDIRECT.has(m))).map((i) => i.mon.species);
    const strongHitters = infos.filter((i) => i.power >= 110 && i.kind !== 'support').map((i) => i.mon.species);
    const slowHitters = infos.filter((i) => i.spe <= 60 && i.power >= 100).map((i) => i.mon.species);
    const weatherAbusers = {}; for (const [w, x] of Object.entries(WEATHER)) weatherAbusers[w] = infos.filter((i) => x.abusers.includes(i.abilityId)).map((i) => i.mon.species);
    const setupers = infos.filter((i) => [...i.moveIds].some((m) => SETUP_MOVES.has(m))).map((i) => i.mon.species);
    const kinds = { physical: infos.filter((i) => i.kind === 'physical').length, special: infos.filter((i) => i.kind === 'special').length };
    const ctx = { members, infos, weak, resist, roles, moveIds, threats, weather, terrain, trickRoom, tailwind, boosters, redirectors, strongHitters,
      slowHitters, weatherAbusers, setupers, kinds, allSlow: infos.length >= 2 && infos.every((i) => i.spe <= 75), needs,
      megaTaken: infos.some((i) => i.mega), bases: new Set(members.map((m) => toId(this.dex.baseSpecies(m.species)))) };
    if (this._ctx.size > 4000) this._ctx.clear();
    this._ctx.set(key, ctx);
    return ctx;
  }

  /**
   * Score a candidate (species name, or {species, set}) against a team context.
   * Returns {species, set, score, parts: [{key, pts, text}], why: [top reasons], source, sourceLabel} or null when it can't join
   * (Species Clause, second Mega).
   */
  score(ctx, candidate, { teammatePct = null, niche = 0 } = {}) {
    const c = typeof candidate === 'string' ? this.cand(candidate) : { key: candidate.key || candidate.set.species, species: candidate.set.species, ...candidate, ...this.info(candidate.set) };
    if (!c) return null;
    const dex = this.dex;
    if (ctx.bases.has(toId(dex.baseSpecies(c.species)))) return null;
    if (ctx.megaTaken && c.mega) return null;
    const parts = [];
    const add = (key, pts, text) => { if (Math.abs(pts) >= 0.5) parts.push({ key, pts: r1(pts), text }); };

    // ---- defense
    const covers = []; let stack = 0; const stackTypes = [];
    for (const t of TYPES) {
      const w = ctx.weak[t].length; const r = ctx.resist[t]; const p = this.pressure[t];
      if (w >= 1 && w > r && c.prof[t] < 1) covers.push({ t, pts: (6 + 10 * p) * Math.min(w, 3) * (c.prof[t] === 0 ? 1.3 : 1), w, immune: c.prof[t] === 0 });
      if (w >= 2 && c.prof[t] > 1) { stack += (5 + 8 * p) * (w - 1) * (c.prof[t] >= 4 ? 1.5 : 1); stackTypes.push(t); }
    }
    covers.sort((a, b) => b.pts - a.pts);
    const cov = covers.slice(0, 3);
    if (cov.length) {
      const top = cov.slice(0, 2).map((x) => `${x.immune ? 'is immune to' : 'resists'} ${x.t} (${x.w} of yours ${x.w === 1 ? 'is' : 'are'} weak)`);
      add('defense', cov.reduce((a, x) => a + x.pts, 0), top.join(', '));
    }
    if (stack) add('stack', -stack, `adds another ${stackTypes.slice(0, 2).join(' / ')} weakness`);

    // ---- threats the team struggles with (normalised: at most ~40 points however many threats there are)
    let acc = 0; let wsum = 0; const hits = []; const walls = [];
    for (const th of ctx.threats) {
      const off = c.off[th.j]; const on = c.on[th.j];
      const gain = Math.max(0, Math.min(off, 100) - Math.min(th.teamOff, 100)) / 100;
      let v = gain * (off >= 50 ? 1 : 0.6);
      if (off >= 45 && gain >= 0.15) hits.push([th.species, off, th.rel]);
      if (th.metaOff >= 55 && on <= 35) { v += 0.35; walls.push([th.species, on, th.rel]); }
      acc += th.rel * Math.min(1, v); wsum += th.rel;
    }
    const tp = wsum ? 40 * acc / wsum : 0;
    hits.sort((a, b) => b[2] - a[2]); walls.sort((a, b) => b[2] - a[2]);
    const tt = [];
    if (hits.length) tt.push(`hits ${hits.slice(0, 2).map(([s, d]) => `${s} hard (~${Math.round(d)}%)`).join(' and ')}, which your team struggles with`);
    if (walls.length) tt.push(`takes little from ${walls.slice(0, 2).map(([s]) => s).join(' / ')}, which hit${walls.length === 1 ? 's' : ''} your team hard`);
    add('threats', tp, tt.join('; ') || 'helps against meta threats');

    // ---- roles
    let rp = 0; const rt = [];
    for (const r of c.roles) if (!ctx.roles.has(r)) { rp += ROLE_PTS[r] || 0; rt.push(ROLE_TEXT[r]); }
    if (rp) add('roles', rp, `adds ${rt.slice(0, 3).join(', ')}`);

    // ---- power synergy
    let pp = 0; const pt = [];
    for (const w of ctx.weather) {
      const x = WEATHER[w];
      if (x.abusers.includes(c.abilityId)) { pp += 14; pt.push(`${c.set.ability} works in your ${x.label}`); }
      else if (x.boost && c.mon.types.includes(x.boost) && c.mon.damaging.some((m) => m.type === x.boost)) { pp += 8; pt.push(`its ${x.boost} attacks get stronger in your ${x.label}`); }
      if (x.hurt && c.mon.damaging.length && c.mon.damaging.every((m) => m.type === x.hurt || m.category === 'Status')) pp -= 8;
    }
    for (const [w, x] of Object.entries(WEATHER)) {
      const isSetter = x.ab.includes(c.abilityId) || c.moveIds.has(x.mv);
      if (isSetter && !ctx.weather.has(w) && ctx.weatherAbusers[w].length) { pp += 14; pt.push(`sets ${x.label} for ${ctx.weatherAbusers[w].slice(0, 2).join(' / ')}`); }
    }
    for (const t of ctx.terrain) {
      const x = TERRAIN[t];
      if (x.abusers.includes(c.abilityId)) { pp += 10; pt.push(`${c.set.ability} works in your ${x.label}`); }
      else if (x.boost && c.mon.types.includes(x.boost) && c.mon.damaging.some((m) => m.type === x.boost)) { pp += 6; pt.push(`its ${x.boost} attacks get stronger in your ${x.label}`); }
      if (x.move && c.moveIds.has(x.move)) { pp += 6; pt.push(`${dex.getMove(x.move)?.name || x.move} is boosted by your ${x.label}`); }
    }
    if (ctx.trickRoom) {
      if (c.spe <= 60 && c.power >= 100) { pp += 14; pt.push(`slow and strong, so it hits hard under your Trick Room (base Speed ${c.spe})`); }
      else if (c.spe >= 100) pp -= 8;
    } else if (c.moveIds.has('trickroom') && ctx.slowHitters.length >= 2) { pp += 12; pt.push(`sets Trick Room for ${ctx.slowHitters.slice(0, 2).join(' / ')}`); }
    if (ctx.tailwind && c.spe >= 55 && c.spe <= 100 && c.power >= 100) { pp += 8; pt.push('outspeeds a lot more under your Tailwind'); }
    if (ctx.boosters.length && c.power >= 110 && c.kind !== 'support') {
      const b = ctx.boosters[0]; pp += 10; pt.push(`strong partner for ${b.species}'s ${b.move}`);
    }
    if ([...c.moveIds].some((m) => ALLY_BOOST.has(m)) && ctx.strongHitters.length >= 1) {
      const mv = c.mon.moves.find((m) => ALLY_BOOST.has(m.id)); pp += 8; pt.push(`${mv.name} powers up ${ctx.strongHitters.slice(0, 2).join(' / ')}`);
    }
    if (ctx.redirectors.length && [...c.moveIds].some((m) => SETUP_MOVES.has(m))) { pp += 10; pt.push(`sets up behind ${ctx.redirectors[0]}'s redirection`); }
    if ([...c.moveIds].some((m) => REDIRECT.has(m)) && ctx.setupers.length) { pp += 8; pt.push(`redirects attacks while ${ctx.setupers[0]} sets up`); }
    if (pp) add('power', pp, pt.slice(0, 2).join('; ') || 'boosts your team');

    // ---- game plan needs
    let gp = 0; const gt = [];
    const open = new Set(ctx.needs);
    for (const n of [...open]) {
      const filled = ctx.infos.some((i) => provides(i, n));
      if (filled) open.delete(n);
    }
    for (const n of open) {
      if (!provides(c, n)) continue;
      // a setter is only as good as its chance to set: real (usage) setters, bulk and anti-Fake-Out / anti-priority
      // abilities count, so a frail attacker that merely learns Trick Room isn't rated like Farigiraf
      let rel = 1;
      if (n === 'trickroom' || n === 'tailwind') {
        const mv = n === 'trickroom' ? 'Trick Room' : 'Tailwind';
        const sp = this.dex.isMega(c.key || c.species) ? this.dex.baseSpecies(c.key || c.species) : c.species;
        const natural = (this.dex.usageEntry(sp, this.fmt).moves || []).some((m) => m.name === mv && (m.pct ?? m.usage ?? 0) >= 20);
        const b = c.mon.base || {};
        const bulk = Math.max(0, Math.min(1, (((b.hp || 70) + (b.def || 70) + (b.spd || 70)) / 3 - 65) / 45));
        const guard = ['armortail', 'innerfocus', 'oblivious', 'dazzling', 'queenlymajesty', 'prankster'].includes(c.abilityId) ? 1 : 0;
        rel = 0.45 + 0.25 * (natural ? 1 : 0) + 0.2 * bulk + 0.1 * guard;
      }
      gp += Math.round(60 * rel); gt.push(needText(n));
    }
    if (gp) add('plan', gp, gt.join(', '));

    // ---- balance
    let bp = 0; const bt = [];
    if (ctx.kinds.physical - ctx.kinds.special >= 2 && c.kind === 'special') { bp += 6; bt.push('special attacker for a mostly physical team'); }
    if (ctx.kinds.special - ctx.kinds.physical >= 2 && c.kind === 'physical') { bp += 6; bt.push('physical attacker for a mostly special team'); }
    if (ctx.allSlow && !ctx.trickRoom && c.spe >= 100) { bp += 5; bt.push('adds speed to a slow team'); }
    if (!ctx.megaTaken && c.mega) { bp += 2; bt.push(`Mega Evolves (${c.set.item})`); }
    if (!c.mon.moves.some((m) => PROTECT_MOVES.has(m.id)) && this.doubles && c.kind === 'support') bp -= 2;
    if (bp) add('balance', bp, bt.join(', '));

    // ---- strength (raw stats)
    add('strength', Math.max(-12, Math.min(8, (c.bst - 500) / 10)), c.bst >= 540 ? `strong stats (BST ${c.bst})` : `weak stats (BST ${c.bst})`);

    // ---- teammate % (tie-breaker, capped) and usage (near zero)
    const tm = teammatePct ?? this.teammate(ctx, c.species);
    if (tm.pct > 0) add('teammate', Math.min(6, tm.pct / 12), `${Math.round(tm.pct)}% of ${tm.with} teams also run it`);
    const usage = Number(this.dex.usageEntry(c.species, this.fmt).usage_pct || 0);
    if (usage) add('usage', usage * 0.03, `${r1(usage)}% usage`);
    const isNiche = usage < NICHE_USAGE;
    if (niche > 0) {
      const f = usage < NICHE_USAGE ? 1 : Math.max(0, 1 - (usage - NICHE_USAGE) / 8);
      if (f > 0) add('niche', (niche >= 2 ? 20 : 8) * f, `niche pick (${r1(usage)}% usage), weighted up`);
    }

    const score = r1(parts.reduce((a, x) => a + x.pts, 0));
    const why = parts.filter((x) => x.pts > 0 && !['usage', 'strength', 'niche'].includes(x.key) && !(x.key === 'teammate' && x.pts < 3))
      .sort((a, b) => b.pts - a.pts).slice(0, 3).map((x) => x.text);
    if (c.sourceLabel) why.push(c.sourceLabel);
    return { key: c.key, species: c.species, set: c.set, usage: r1(usage), niche: isNiche, score, parts: parts.sort((a, b) => b.pts - a.pts), why, source: c.source, sourceLabel: c.sourceLabel };
  }

  teammate(ctx, species) {
    let best = { pct: 0, with: '' };
    for (const m of ctx.members) {
      const t = (this.dex.usageEntry(m.species, this.fmt).teammates || []).find((x) => toId(x.name) === toId(species));
      if (t && t.pct > best.pct) best = { pct: t.pct, with: m.species };
    }
    return best;
  }

  /** Plan needs no current member provides. */
  openNeeds(ctx) { return [...ctx.needs].filter((n) => !ctx.infos.some((i) => provides(i, n))); }

  /** Candidates ranked by fit to `members` (optionally restricted to `pool`). When the game plan needs a setter nobody
   *  has, a candidate that can learn the setter move also gets tried with it (replacing its least-used move). */
  rank(members, { plan = null, pool = null, skip = [], limit = null, niche = 0 } = {}) {
    const ctx = this.context(members, plan);
    const skipIds = new Set(skip.map(toId));
    const open = this.openNeeds(ctx);
    const needMoves = [];
    for (const n of open) {
      if (n === 'trickroom') needMoves.push('trickroom');
      else if (n === 'tailwind') needMoves.push('tailwind');
      else if (n === 'screens') needMoves.push('reflect', 'lightscreen', 'auroraveil');
      else if (n.startsWith('weather:')) { const x = WEATHER[n.slice(8)]; if (x) needMoves.push(x.mv); }
    }
    const out = [];
    for (const sp of pool || this.pool) {
      if (skipIds.has(toId(sp)) || skipIds.has(toId(this.dex.baseSpecies(sp)))) continue;
      let s = this.score(ctx, sp, { niche });
      if (!s || !s.set.moves.length) continue;
      if (needMoves.length) {
        const learn = this.dex.learnsetIds(this.dex.isMega(sp) ? this.dex.baseSpecies(sp) : sp);
        const mv = needMoves.find((m) => learn.has(m) && !s.set.moves.some((x) => toId(x) === m) && this.dex.moves[m]);
        if (mv) {
          const moves = [...s.set.moves];
          let j = moves.length - 1;
          while (j > 0 && PROTECT_MOVES.has(toId(moves[j]))) j--;
          if (moves.length < 4) moves.push(this.dex.moves[mv].name); else moves[j] = this.dex.moves[mv].name;
          const c0 = this.cand(sp);
          const v = this.score(ctx, { key: sp, species: s.species, set: { ...s.set, moves }, source: c0.source, sourceLabel: c0.sourceLabel }, { niche });
          if (v && v.score > s.score) { v.why = [...v.why.filter((w) => w !== c0.sourceLabel), `given ${this.dex.moves[mv].name} for your plan`, ...(c0.sourceLabel ? [c0.sourceLabel] : [])]; s = v; }
        }
      }
      out.push(s);
    }
    out.sort((a, b) => b.score - a.score || a.species.localeCompare(b.species));
    return limit ? out.slice(0, limit) : out;
  }
}

function provides(info, need) {
  const mv = info.moveIds; const ab = info.abilityId;
  if (need === 'trickroom') return mv.has('trickroom');
  if (need === 'tailwind') return mv.has('tailwind');
  if (need === 'screens') return mv.has('reflect') || mv.has('lightscreen') || mv.has('auroraveil');
  if (need.startsWith('weather:')) { const x = WEATHER[need.slice(8)]; return !!x && (x.ab.includes(ab) || mv.has(x.mv)); }
  if (need.startsWith('terrain:')) { const x = TERRAIN[need.slice(8)]; return !!x && x.ab.includes(ab); }
  return false;
}
function needText(n) {
  if (n === 'trickroom') return 'Trick Room setter for your game plan';
  if (n === 'tailwind') return 'Tailwind setter for your game plan';
  if (n === 'screens') return 'screens for your game plan';
  if (n.startsWith('weather:')) return `sets ${n.slice(8)} for your game plan`;
  if (n.startsWith('terrain:')) return `sets ${n.slice(8)} terrain for your game plan`;
  return n;
}

const _models = new WeakMap();
/** Shared, cached model per dex + format. */
export function synergyModel(dex, fmt) {
  fmt = canonicalFormat(fmt);
  let m = _models.get(dex);
  if (!m) { m = new Map(); _models.set(dex, m); }
  if (!m.has(fmt)) m.set(fmt, new SynergyModel(dex, fmt));
  return m.get(fmt);
}

export const HOW_PICKED = [
  'Covers your team\'s weaknesses, weighted by how often the current meta attacks with those types.',
  'Hits the meta Pokémon your team struggles with, or walls the ones that hit you hard.',
  'Fills missing jobs: Fake Out, speed control, redirection, Intimidate, priority, spread moves.',
  'Makes your support pay off: weather and terrain abusers, slow hitters for Trick Room, strong partners for Decorate or Helping Hand.',
  'Gives what your game plan needs, and balances physical, special and speed.',
  'Every legal Pokémon is considered, not just popular ones. How often players pair it with your team is only a small tie-breaker.',
];
