/**
 * Damage-calculator data layer backed by the bundled Pokémon Showdown Champions dex.
 *
 * @smogon/calc 0.12.0 ships a "generation 0" (Champions) data set that predates Reg M-D: the Regis,
 * Latias/Latios, Heatran, the Swords of Justice, Tatsugiri, Battle Bond Greninja, the new Mega Stones,
 * Choice Band/Specs, Assault Vest, Dragon Energy, Magma Storm ... are all missing, and the calc throws or
 * computes NaN for them.
 *
 * This module builds an object implementing the calc's `Generation` interface (num 0, so every
 * Champions rule in the calc — Level 50, Stat Points, IVs fixed — still applies) whose species, moves,
 * items and abilities collections are an overlay:
 *   1. the calc's own gen-0 entry, when it has one (keeps every previously-working number identical), else
 *   2. an entry converted, at load time, from the Showdown Champions dex the battle simulator itself uses.
 * Types and natures are the calc's own (they match the Showdown chart).
 *
 * Checked on build (Dec 2026): for every species/move the library already has, base stats, types, weight, move
 * power, type and category equal the Showdown Champions data (the library omits negative move priorities and
 * Growth's type, which do not affect damage), so stock entries are kept as they are.
 */
import * as calc from '@smogon/calc';
import { getRegulation, dexFor, loadRegulations } from './ps.js';

const STOCK = calc.Generations.get(0);
const MOVE_FLAGS = ['contact', 'bite', 'sound', 'punch', 'bullet', 'pulse', 'slicing', 'wind'];

function speciesFromShowdown(s) {
  const out = {
    kind: 'Species', id: s.id, name: s.name,
    types: s.types.slice(),
    baseStats: { ...s.baseStats },
    weightkg: s.weightkg,
    abilities: { 0: s.abilities['0'] || '' },
  };
  if (s.gender) out.gender = s.gender;
  if (s.nfe) out.nfe = true;
  if (s.otherFormes && s.otherFormes.length) out.otherFormes = s.otherFormes.slice();
  if (s.baseSpecies && s.baseSpecies !== s.name) out.baseSpecies = s.baseSpecies;
  return out;
}

function itemFromShowdown(i) {
  const out = { kind: 'Item', id: i.id, name: i.name };
  if (i.megaStone) out.megaStone = typeof i.megaStone === 'string' ? { [(i.megaEvolves || '')]: i.megaStone } : { ...i.megaStone };
  if (i.isBerry) out.isBerry = true;
  if (i.naturalGift) out.naturalGift = { basePower: i.naturalGift.basePower, type: i.naturalGift.type };
  return out;
}

function moveFromShowdown(m) {
  const flags = {};
  for (const f of MOVE_FLAGS) if (m.flags && m.flags[f]) flags[f] = 1;
  const out = { kind: 'Move', id: m.id, name: m.name, basePower: m.basePower || 0, type: m.type, flags };
  if (m.category && m.category !== 'Status') out.category = m.category;
  else out.category = 'Status';
  if (m.target) out.target = m.target;
  if (m.priority) out.priority = m.priority;
  if (m.secondaries || m.secondary) out.secondaries = true;
  if (m.recoil) out.recoil = m.recoil.slice();
  if (m.hasCrashDamage) out.hasCrashDamage = true;
  if (m.mindBlownRecoil) out.mindBlownRecoil = true;
  if (m.struggleRecoil) out.struggleRecoil = true;
  if (m.willCrit) out.willCrit = true;
  if (m.drain) out.drain = m.drain.slice();
  if (m.self && m.self.boosts) out.self = { boosts: { ...m.self.boosts } };
  if (m.ignoreDefensive) out.ignoreDefensive = true;
  if (m.overrideOffensiveStat) out.overrideOffensiveStat = m.overrideOffensiveStat;
  if (m.overrideDefensiveStat) out.overrideDefensiveStat = m.overrideDefensiveStat;
  if (m.overrideOffensivePokemon) out.overrideOffensivePokemon = m.overrideOffensivePokemon;
  if (m.overrideDefensivePokemon) out.overrideDefensivePokemon = m.overrideDefensivePokemon;
  if (m.breaksProtect) out.breaksProtect = true;
  if (m.multihit) out.multihit = Array.isArray(m.multihit) ? m.multihit.slice() : m.multihit;
  if (m.multiaccuracy) out.multiaccuracy = true;
  return out;
}

/** Overlay collection: stock calc entry first, Showdown-derived entry second. */
class Overlay {
  constructor(stock, extra, patches) { this.stock = stock; this.extra = extra; this.patches = patches || new Map(); }
  get(id) {
    if (!id) return undefined;
    const p = this.patches.get(id);
    if (p) return p;
    return this.stock.get(id) || this.extra.get(id);
  }
  has(id) { return !!this.get(id); }
  isFromShowdown(id) { return !this.stock.get(id) && this.extra.has(id); }
  *[Symbol.iterator]() {
    const seen = new Set();
    for (const e of this.stock) { seen.add(e.id); yield this.patches.get(e.id) || e; }
    for (const [id, e] of this.extra) if (!seen.has(id)) yield e;
  }
}

/** Every Showdown dex mod used by a configured regulation (all Champions regulations use 'champions'). */
function showdownDexes() {
  const out = new Map();
  for (const r of loadRegulations().regulations) {
    try {
      const reg = getRegulation(r.id);
      const d = dexFor(reg);
      out.set(d.currentMod || reg.dexMod || r.id, d);
    } catch (e) { /* regulation not in this engine build: skip */ }
  }
  return [...out.values()];
}

let built = null;

/**
 * Build (once) and return { gen, info }.
 *  gen  – a calc Generation (num 0) usable everywhere the calc takes a generation
 *  info – counts of entries supplied from the Showdown dex, for diagnostics/tests
 */
function buildChampionsGeneration() {
  if (built) return built;
  const species = new Map(), moves = new Map(), items = new Map(), abilities = new Map();
  for (const d of showdownDexes()) {
    for (const s of d.species.all()) {
      if (!s.exists || species.has(s.id) || STOCK.species.get(s.id)) continue;
      if (!s.baseStats || !s.types || !s.types.length) continue;
      species.set(s.id, speciesFromShowdown(s));
    }
    for (const m of d.moves.all()) {
      if (!m.exists || moves.has(m.id) || STOCK.moves.get(m.id)) continue;
      moves.set(m.id, moveFromShowdown(m));
    }
    for (const i of d.items.all()) {
      if (!i.exists || items.has(i.id) || STOCK.items.get(i.id)) continue;
      items.set(i.id, itemFromShowdown(i));
    }
    for (const a of d.abilities.all()) {
      if (!a.exists || abilities.has(a.id) || STOCK.abilities.get(a.id) || !a.id) continue;
      abilities.set(a.id, { kind: 'Ability', id: a.id, name: a.name });
    }
  }
  const gen = {
    num: 0,
    species: new Overlay(STOCK.species, species),
    moves: new Overlay(STOCK.moves, moves),
    items: new Overlay(STOCK.items, items),
    abilities: new Overlay(STOCK.abilities, abilities),
    types: STOCK.types,
    natures: STOCK.natures,
  };
  built = {
    gen,
    info: { speciesAdded: species.size, movesAdded: moves.size, itemsAdded: items.size, abilitiesAdded: abilities.size },
  };
  return built;
}

/** The Champions Generation for the calc (built lazily on first use). */
function championsGen() { return buildChampionsGeneration().gen; }

export { championsGen, buildChampionsGeneration, speciesFromShowdown, moveFromShowdown, itemFromShowdown, STOCK as STOCK_GEN };
