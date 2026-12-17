// Port of backend/optimizer/rules.py — wizard choices -> per-slot rules, and the operators (mutate / crossover / repair).
import { GENERAL_ITEMS, UTILITY_MOVES } from './dex.js';
import { NATURES, SP_MAX_STAT, SP_MAX_TOTAL, STAT_KEYS, toId, deepCopy, stableStringify, sortBy, maxBy, uniq } from './util.js';
import { applyCritical, validatePlan } from './gameplan.js';
import { repair as saneRepair, moveFit, itemFit } from './setSanity.js';

export const NATURE_NAMES = Object.keys(NATURES);

export function monFromSet(p) {
  const d = p || {};
  const sp = d.sp || {};
  return { species: d.species, item: d.item || '', ability: d.ability || '', nature: d.nature || 'Serious',
    moves: [...(d.moves || [])].slice(0, 4), sp: Object.fromEntries(STAT_KEYS.map((k) => [k, Math.trunc(sp[k] || 0)])) };
}
export const teamKey = (team) => stableStringify(team);

export class SlotRule {
  constructor(orig, o = {}) {
    this.orig = orig;
    this.keep_species = o.keep_species ?? false;
    this.lock_item = o.lock_item ?? false;
    this.lock_ability = o.lock_ability ?? false;
    this.lock_nature = o.lock_nature ?? false;
    this.lock_moves = o.lock_moves ?? [false, false, false, false];
    this.lock_sp = o.lock_sp ?? new Set();
    this.species_pool = []; this.item_pool = []; this.ability_pool = []; this.nature_pool = [];
    this.move_pools = [[], [], [], []];
    this.star = o.star ?? false;
    this.require_moves = [];
    this.plan_locked = [];
  }
  get frozen() {
    return this.keep_species && this.lock_item && this.lock_ability && this.lock_nature
      && this.lock_moves.slice(0, this.orig.moves.length).every(Boolean) && STAT_KEYS.every((k) => this.lock_sp.has(k));
  }
  describe() {
    const limits = {};
    for (const [k, v] of [['species', this.species_pool], ['item', this.item_pool], ['ability', this.ability_pool], ['nature', this.nature_pool]]) if (v.length) limits[k] = v;
    if (this.move_pools.some((p) => p.length)) limits.moves = this.move_pools;
    return { species: this.orig.species, keep: this.keep_species, star: this.star,
      locked: [['item', this.lock_item], ['ability', this.lock_ability], ['nature', this.lock_nature]].filter(([, v]) => v).map(([k]) => k)
        .concat(this.lock_moves.map((v, i) => (v ? `move ${i + 1}` : null)).filter(Boolean))
        .concat([...this.lock_sp].sort().map((s) => `${s} SP`))
        .concat(this.require_moves.map((m) => `needs ${m}`)),
      plan_locked: this.plan_locked, limits };
  }
}

export class RuleError extends Error { constructor(m) { super(m); this.status = 400; } }

/** pydantic EvolutionRequest defaults + _fit_rules */
export function normalizeRequest(req) {
  const team = req.team;
  const n = team.pokemon.length;
  const fitLocks = (l = {}) => ({ item: !!l.item, ability: !!l.ability, nature: !!l.nature, moves: [...(l.moves || []), false, false, false, false].slice(0, 4).map(Boolean), sp: { ...(l.sp || {}) } });
  const fitOpts = (o = {}) => ({ species: [...(o.species || [])], item: [...(o.item || [])], ability: [...(o.ability || [])], nature: [...(o.nature || [])],
    moves: [...(o.moves || []), [], [], [], []].slice(0, 4).map((x) => [...(x || [])]) });
  const rules = [...(req.rules || [])].concat(Array.from({ length: n }, () => ({}))).slice(0, n)
    .map((r) => ({ keep: !!r.keep, locks: fitLocks(r.locks), options: fitOpts(r.options) }));
  let star = req.star ?? null;
  if (star !== null && !(star >= 0 && star < n)) star = null;
  const clamp = (v, d, lo, hi, name) => {
    const x = v === undefined || v === null ? d : Math.trunc(Number(v));
    if (!(x >= lo && x <= hi)) throw Object.assign(new Error(`${name}: must be between ${lo} and ${hi}`), { status: 422 });
    return x;
  };
  const out = {
    team, rules, star,
    generations: clamp(req.generations, 100, 1, 2000, 'generations'),
    population_size: clamp(req.population_size, 40, 4, 200, 'population_size'),
    battles_per_eval: clamp(req.battles_per_eval, 20, 4, 400, 'battles_per_eval'),
    elite_count: clamp(req.elite_count, 4, 1, 20, 'elite_count'),
    seed: req.seed === undefined || req.seed === null ? 2026 : Math.trunc(Number(req.seed)),
    ai_plays_like_me: !!req.ai_plays_like_me, opponents_like_me: !!req.opponents_like_me,
    game_plan: req.game_plan ?? null, use_game_plan: req.use_game_plan !== false,
    niche: Math.max(0, Math.min(2, Math.trunc(Number(req.niche) || 0))),
    // Dec 16 benchmark (12 runs, 4 teams x 3 seeds): usage-weighted proposals + set sanity beat the fit-only picker by
    // ~15 pts, so evolution proposes by usage unless niche picks are on (they need the fit model)
    species_picker: ['usage', 'synergy', 'blend', 'mix'].includes(req.species_picker) ? req.species_picker : (Number(req.niche) > 0 ? 'synergy' : 'usage'),
    // training on the 8 meta teams beat Balanced training on meta by ~7 pts at equal all-tier, so Meta only is the default
    variety: ['meta', 'balanced', 'wild'].includes(req.variety) ? req.variety : 'meta',
    set_sanity: req.set_sanity !== false,
  };
  out.elite_count = Math.min(out.elite_count, Math.max(1, Math.floor(out.population_size / 2)));
  return out;
}
const anyLock = (lk) => lk.item || lk.ability || lk.nature || lk.moves.some(Boolean) || Object.values(lk.sp).some(Boolean);

export function compileRules(dex, req) {
  const out = [];
  const fmt = req.team.format_id;
  req.team.pokemon.forEach((p, i) => {
    const r = req.rules[i];
    const orig = monFromSet(p);
    if (!dex.getPokemon(orig.species)) throw new RuleError(`Unknown Pokémon: ${orig.species}`);
    orig.species = dex.speciesName(orig.species);
    const lk = r.locks;
    const star = req.star === i;
    const sr = new SlotRule(orig, { star, keep_species: !!(r.keep || anyLock(lk) || star), lock_item: lk.item, lock_ability: lk.ability, lock_nature: lk.nature,
      lock_moves: lk.moves.map((x, j) => !!x && j < orig.moves.length), lock_sp: new Set(Object.entries(lk.sp).filter(([k, v]) => v && STAT_KEYS.includes(k)).map(([k]) => k)) });
    const o = r.options;
    const pool = [];
    for (const s of o.species) {
      if (!dex.getPokemon(s) || !dex.isLegal(s, fmt)) throw new RuleError(`Slot ${i + 1}: ${s} isn't legal in this regulation`);
      pool.push(dex.speciesName(s));
    }
    if (pool.length && !pool.includes(orig.species)) pool.unshift(orig.species);
    sr.species_pool = sr.keep_species ? [] : pool;
    for (const it of o.item) if (!dex.getItem(it)) throw new RuleError(`Slot ${i + 1}: unknown item ${it}`);
    sr.item_pool = !sr.lock_item ? o.item.map((it) => dex.getItem(it).name) : [];
    if (sr.item_pool.length && orig.item && !sr.item_pool.includes(orig.item)) sr.item_pool.push(orig.item);
    for (const n of o.nature) if (!(n in NATURES)) throw new RuleError(`Slot ${i + 1}: unknown nature ${n}`);
    sr.nature_pool = !sr.lock_nature ? uniq([...o.nature, ...(o.nature.length ? [orig.nature] : [])]) : [];
    const legalAb = new Set(dex.speciesAbilities(orig.species));
    for (const a of o.ability) if (!legalAb.has(a)) throw new RuleError(`Slot ${i + 1}: ${orig.species} can't have ${a}`);
    sr.ability_pool = !sr.lock_ability ? uniq([...o.ability, ...(o.ability.length && orig.ability ? [orig.ability] : [])]) : [];
    const learn = dex.learnsetIds(orig.species);
    const pools = [];
    for (let j = 0; j < 4; j++) {
      const names = [];
      for (const m of o.moves[j]) {
        const mv = dex.getMove(m);
        if (!mv) throw new RuleError(`Slot ${i + 1}: unknown move ${m}`);
        if (learn.size && !learn.has(mv.id)) throw new RuleError(`Slot ${i + 1}: ${orig.species} can't learn ${mv.name ?? m} in Champions`);
        names.push(mv.name ?? m);
      }
      if (names.length && j < orig.moves.length && !names.includes(orig.moves[j])) names.push(orig.moves[j]);
      pools.push(sr.lock_moves[j] ? [] : names);
    }
    sr.move_pools = pools;
    out.push(sr);
  });
  let plan = req.use_game_plan ? req.game_plan : null;
  if (plan === null && req.use_game_plan) plan = req.team.game_plan;
  if (plan && ((plan.rules || []).length || (plan.leads || []).length)) {
    const teamDicts = req.team.pokemon.map(monFromSet);
    const checked = validatePlan(dex, teamDicts, plan, fmt);
    for (const c of applyCritical(out, checked.critical)) out[c.slot].plan_locked.push(c.key);
  }
  const kept = out.filter((r) => r.keep_species).map((r) => dex.baseSpecies(r.orig.species));
  if (kept.length !== new Set(kept).size) throw new RuleError('Two kept Pokémon share a species (Species Clause)');
  return out;
}

export class Operators {
  /**
   * opts.synergy: a SynergyModel (lib/synergy.js). When given, species swaps consider every legal Pokémon and are weighted by
   * how well each fits the rest of the team being mutated (20% of swaps explore the pool uniformly). Without it the
   * original behaviour is kept (top `poolSize` by usage, weighted by usage) — the golden tests against the desktop use that.
   */
  constructor(dex, fmt, rules, rng, poolSize = 80, opts = {}) {
    this.dex = dex; this.fmt = fmt; this.rules = rules; this.rng = rng;
    this.syn = opts.synergy || null; this.plan = opts.plan || null;
    this.explore = opts.explore ?? 0.2;
    // species proposal mode with a synergy model: 'synergy' (fit only), 'blend' (fit x strength: usage carries real
    // information about power), 'mix' (half the swaps use the old usage picker, half the fit picker)
    this.picker = this.syn ? (opts.picker || 'synergy') : 'usage';
    this.strengthExp = opts.strengthExp ?? 1.0; this.synTemp = opts.synTemp ?? 10;
    this.niche = opts.niche || 0;
    const pool = dex.competitivePool(fmt, poolSize);
    this.general_pool = this.syn ? [...this.syn.pool] : pool.map((p) => p.species);
    this._usageWeight = new Map(pool.map((p) => [toId(p.species), Math.max(0.2, p.usage)]));
    this._moveCandCache = new Map();
    this._synCache = new Map();
    this.synStats = { picks: 0, explore: 0 };
    // set sanity (lib/setSanity.js): on by default with the synergy picker; off for the legacy/golden path
    this.sanity = opts.sanity ?? !!this.syn;
    this.planTR = /trick ?room/i.test(JSON.stringify(this.plan || '')) || rules.some((r) => r.require_moves.includes('Trick Room'));
    this.repairLog = new Map();
    this.sanityStats = { checked: 0, repaired: 0, repairs: 0, warnings: [] };
  }
  _trickRoom(t) { return this.planTR || t.some((m) => (m.moves || []).some((x) => toId(x) === 'trickroom')); }
  /** Sanity options for slot i of team t (locks only apply to the user's own Pokémon). */
  _saneOpts(i, mon, t) {
    const r = this.rules[i]; const isOrig = mon.species === r.orig.species;
    const lockMoves = [0, 1, 2, 3].map((j) => (isOrig && !!r.lock_moves[j]) || (isOrig && r.require_moves.includes(mon.moves[j])) || (isOrig && r.move_pools[j].length > 0 && r.move_pools[j].length < 2));
    const usedItems = new Set(t.filter((_, k) => k !== i).map((m) => m.item));
    return {
      trickRoom: this._trickRoom(t), ref: isOrig ? r.orig : null,
      locks: { item: isOrig && r.lock_item, ability: isOrig && r.lock_ability, nature: !!r.lock_nature && isOrig, moves: lockMoves, sp: isOrig ? r.lock_sp : new Set() },
      itemCandidates: () => this.itemCandidates(i, mon.species).filter((x) => !usedItems.has(x)),
      moveCandidates: (j) => this.moveCandidates(i, mon.species, j),
      natureCandidates: () => this.natureCandidates(i),
      pick: (l) => (l.length ? this._pick(l, l.map((_, k) => Math.max(0.05, 1 - k * 0.04))) : null),
    };
  }
  /** Repair nonsense sets in team t in place; remembers what was repaired for the results. */
  _saneTeam(t) {
    t.forEach((mon, i) => {
      this.sanityStats.checked++;
      const o = this._saneOpts(i, mon, t);
      const r = saneRepair(this.dex, mon, o);
      if (r.repairs.length) {
        Object.assign(mon, { item: r.set.item, nature: r.set.nature, moves: r.set.moves, sp: r.set.sp });
        this.sanityStats.repaired++; this.sanityStats.repairs += r.repairs.length;
        this.repairLog.set(setKeyOf(mon), r.repairs);
      }
      if (r.warnings.length) for (const w of r.warnings) { const k = `${mon.species}: ${w}`; if (!this.sanityStats.warnings.includes(k) && this.sanityStats.warnings.length < 20) this.sanityStats.warnings.push(k); }
    });
    return t;
  }
  /** Synergy-weighted species pick for slot i of team t from cands (cached per rest-of-team). */
  _synergyPick(t, i, cands) {
    this.synStats.picks++;
    if (this.rng.random() < this.explore) { this.synStats.explore++; return this.rng.choice(cands); }
    const others = t.filter((_, k) => k !== i);
    // niche picks go into an otherwise strong team: at most 1 (Some) / 2 (Lots) niche newcomers per team, so once the
    // rest of the team already has that many, this slot is picked without the niche boost
    const nicheCap = this.niche >= 2 ? 2 : 1;
    const nicheHere = this.niche > 0 && others.filter((m) => this.isNiche(m.species)).length < nicheCap ? this.niche : 0;
    const key = JSON.stringify([i, nicheHere, others.map((m) => [m.species, m.item, m.ability, [...(m.moves || [])].sort()]), cands.length, cands[0], cands[cands.length - 1]]);
    let hit = this._synCache.get(key);
    if (!hit) {
      const ctx = this.syn.context(others, this.plan);
      const scored = [];
      const T = this.synTemp; const blend = this.picker === 'blend'; this._nicheHere = nicheHere;
      for (const sp of cands) {
        const r = this.syn.score(ctx, sp, { niche: nicheHere });
        if (!r) continue;
        // log-weight: fit / T, plus (blend) strength^a with strength = usage % (floored; Megas use their base Pokémon's)
        let lw = r.score / T;
        if (blend) lw += this.strengthExp * Math.log(this._strength(sp));
        scored.push([sp, lw]);
      }
      scored.sort((a, b) => b[1] - a[1]);
      const top = scored.slice(0, blend ? 40 : 30);
      const best = top.length ? top[0][1] : 0;
      hit = top.length ? [top.map((x) => x[0]), top.map((x) => Math.exp(x[1] - best))] : [cands, null];
      if (this._synCache.size > 5000) this._synCache.clear();
      this._synCache.set(key, hit);
    }
    return this._pick(hit[0], hit[1]);
  }
  /** Strength prior for the blend picker: usage % in this format (floored at 0.3; niche on lowers the floor's penalty). */
  _strength(key) {
    const sp = this.dex.isMega(key) ? this.dex.baseSpecies(key) : (this.syn.cand(key) || {}).species || key;
    const u = Number(this.dex.usageEntry(sp, this.fmt).usage_pct || 0);
    const floor = this._nicheHere >= 2 ? 3 : this._nicheHere >= 1 ? 1 : 0.3;
    return Math.max(floor, u);
  }
  /** Usage below the niche threshold in this format (and not on the original team). */
  isNiche(species) {
    if (this.rules.some((r) => r.orig.species === species)) return false;
    return Number(this.dex.usageEntry(species, this.fmt).usage_pct || 0) < 2;
  }
  /** Extra set-only mutations on slot i (item / ability / nature / spread / moves), respecting locks via the normal pools. */
  _tuneSlot(i, mon, steps) {
    const r = this.rules[i];
    for (let s = 0; s < steps; s++) {
      const op = this.rng.choice(['item', 'move', 'move', 'spread', 'ability', 'nature']);
      if (op === 'item' && !r.lock_item) { const c = this.itemCandidates(i, mon.species).filter((x) => x !== mon.item); mon.item = this._pick(c, this._itemWeights(mon.species, c)) || mon.item; }
      else if (op === 'ability') { const c = this.abilityCandidates(i, mon.species).filter((x) => x !== mon.ability); mon.ability = this._pick(c, this._abilityWeights(mon.species, c)) || mon.ability; }
      else if (op === 'nature' && !r.lock_nature) { const c = this.natureCandidates(i).filter((x) => x !== mon.nature); mon.nature = this._pick(c) || mon.nature; }
      else if (op === 'spread') this._mutateSpread(i, mon);
      else if (op === 'move') {
        const j = this.rng.randrange(4);
        const c = this.moveCandidates(i, mon.species, j).filter((m) => !mon.moves.includes(m));
        const pick = this._pick(c, this._moveWeights(mon.species, c));
        if (pick) { while (mon.moves.length <= j) mon.moves.push(pick); mon.moves[j] = pick; }
      }
    }
  }
  _newSet(i, sp) { return this.syn ? this._synergySet(i, sp) : this.sampleSet(i, sp); }
  /** Set for a species picked by synergy: its synergy base set (usage / last regulation / basic legal), sometimes a
   *  usage-sampled variation so sets keep evolving. A Mega key gives the base Pokémon holding the stone. */
  _synergySet(i, key) {
    const c = this.syn.cand(key);
    const hasUsage = (this.dex.usageEntry(c.species, this.fmt).moves || []).length > 0;
    if (!this.dex.isMega(key) && hasUsage && this.rng.random() < 0.5) return this.sampleSet(i, c.species);
    // niche on: thin usage data -> sometimes a set built from its learnset and stats/role instead
    const thin = (this.dex.usageEntry(c.species, this.fmt).moves || []).length < 6;
    if (this.niche > 0 && thin && this.rng.random() < (this.niche >= 2 ? 0.5 : 0.25)) {
      const rs = this.syn.roleSet(this.dex.isMega(key) ? this.dex.baseSpecies(key) : c.species);
      if (this.dex.isMega(key)) rs.item = c.set.item;
      if (rs.moves.length) return deepCopy({ species: c.set.species, ability: rs.ability || c.set.ability, item: rs.item, nature: rs.nature, sp: { ...rs.sp }, moves: [...rs.moves] });
    }
    return deepCopy({ species: c.set.species, ability: c.set.ability, item: c.set.item, nature: c.set.nature, sp: { ...c.set.sp }, moves: [...c.set.moves] });
  }
  _pick(options, weights = null) {
    if (!options.length) return null;
    if (weights && weights.length && weights.reduce((a, b) => a + b, 0) > 0) return this.rng.choices(options, weights, 1)[0];
    return this.rng.choice(options);
  }
  speciesCandidates(slot) {
    const r = this.rules[slot];
    if (r.keep_species) return [r.orig.species];
    let c = r.species_pool.length ? r.species_pool : this.general_pool;
    if (r.item_pool.length) c = c.filter((s) => !this.dex.megaStoneFor(s) || r.item_pool.includes(this.dex.megaStoneFor(s)) || s === r.orig.species);
    return c;
  }
  itemCandidates(slot, species) {
    const r = this.rules[slot];
    const stone = this.dex.isMega(species) ? this.dex.megaStoneFor(species) : null;
    if (stone) return [stone];
    if (r.item_pool.length) return r.item_pool.filter((i) => this.dex.itemFits(i, species, this.fmt) || (species === r.orig.species && i === r.orig.item));
    const u = this.dex.usageEntry(species, this.fmt);
    const names = (u.items || []).filter((i) => i.id !== 'nothing' && this.dex.itemFits(i.name, species, this.fmt)).map((i) => i.name);
    for (const n of GENERAL_ITEMS) if (!names.includes(n) && this.dex.itemFits(n, species, this.fmt)) names.push(n);
    return names;
  }
  itemOk(slot, species, item) {
    const r = this.rules[slot];
    if (this.dex.isMega(species)) return toId(item) === toId(this.dex.megaStoneFor(species) || '');
    if (r.item_pool.length) return r.item_pool.includes(item) && (this.dex.itemFits(item, species, this.fmt) || (species === r.orig.species && item === r.orig.item));
    if (species === r.orig.species && item === r.orig.item) return true;
    return !!item && this.dex.itemFits(item, species, this.fmt);
  }
  _itemWeights(species, names) {
    const pct = {};
    for (const i of this.dex.usageEntry(species, this.fmt).items || []) pct[i.name] = i.pct;
    return names.map((n) => (pct[n] ?? 0.0) + 1.5);
  }
  abilityCandidates(slot, species) {
    const r = this.rules[slot];
    const legal = this.dex.speciesAbilities(species);
    if (species === r.orig.species && r.ability_pool.length) { const c = r.ability_pool.filter((a) => legal.includes(a)); return c.length ? c : legal; }
    return legal;
  }
  _abilityWeights(species, names) {
    const pct = {};
    for (const a of this.dex.usageEntry(species, this.fmt).abilities || []) pct[a.name] = a.pct;
    return names.map((n) => (pct[n] ?? 0.0) + 2.0);
  }
  moveCandidates(slot, species, j) {
    const r = this.rules[slot];
    if (species === r.orig.species && r.move_pools[j].length) return [...r.move_pools[j]];
    if (this._moveCandCache.has(species)) return [...this._moveCandCache.get(species)];
    const u = {};
    for (const m of this.dex.usageEntry(species, this.fmt).moves || []) u[m.id] = m.pct;
    const out = [];
    for (const mid of [...this.dex.learnsetIds(species)].sort()) {
      const mv = this.dex.moves[mid];
      if ((u[mid] || 0) > 0 || (mv.basePower || 0) >= 60 || UTILITY_MOVES.has(mid)) out.push(mv.name ?? mid);
    }
    this._moveCandCache.set(species, out);
    return [...out];
  }
  _moveWeights(species, names) {
    const pct = {};
    for (const m of this.dex.usageEntry(species, this.fmt).moves || []) pct[m.name] = m.pct;
    const isStatus = (n) => (this.dex.getMove(n) || {}).category === 'Status';
    const nStatus = names.filter(isStatus).length || 1;
    const nAttack = names.filter((n) => !isStatus(n)).length || 1;
    const half = names.length / 2.0;
    return names.map((n) => (pct[n] ?? 0.0) + (isStatus(n) ? half / nStatus : half / nAttack));
  }
  natureCandidates(slot) { const r = this.rules[slot]; return r.nature_pool.length ? r.nature_pool : NATURE_NAMES; }

  sampleSet(slot, species) {
    const u = this.dex.usageEntry(species, this.fmt);
    const ab = this.abilityCandidates(slot, species);
    const items = this.itemCandidates(slot, species);
    const mon = { species, ability: this._pick(ab, this._abilityWeights(species, ab)) || '',
      item: this._pick(items, this._itemWeights(species, items)) || '', moves: [], nature: 'Serious',
      sp: Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) };
    const spreads = u.spreads || [];
    const natures = this.natureCandidates(slot);
    const usable = spreads.filter((s) => natures.includes(s.nature));
    if (usable.length) {
      const s = this.rng.choices(usable, usable.map((x) => x.pct + 0.5), 1)[0];
      mon.nature = s.nature; mon.sp = { ...s.sp };
    } else {
      const base = this.dex.mostUsedSet(species, this.fmt);
      mon.sp = { ...base.sp };
      mon.nature = natures.includes(base.nature) ? base.nature : this.rng.choice(natures);
    }
    for (let j = 0; j < 4; j++) {
      const cands = this.moveCandidates(slot, species, j).filter((m) => !mon.moves.includes(m));
      const pick = this._pick(cands, this._moveWeights(species, cands));
      if (pick) mon.moves.push(pick);
    }
    return mon;
  }

  mutate(team, steps = 1) {
    const t = deepCopy(team);
    const free = this.rules.map((r, i) => [r, i]).filter(([r]) => !r.frozen).map(([, i]) => i);
    if (!free.length) return t;
    for (let s = 0; s < steps; s++) {
      const i = this.rng.choice(free);
      const r = this.rules[i]; const mon = t[i];
      const ops = ['item', 'ability', 'nature', 'spread', 'move', 'move'];
      if (!r.keep_species && this.speciesCandidates(i).length > 1) ops.push('species', 'species');
      const op = this.rng.choice(ops);
      if (op === 'species') {
        const used = new Set(t.filter((m, k) => k !== i).map((m) => this.dex.baseSpecies(m.species)));
        let cands = this.speciesCandidates(i).filter((sp) => !used.has(this.dex.baseSpecies(sp)) && sp !== mon.species);
        if (this.syn) {
          const otherMega = t.some((m, k) => k !== i && (this.dex.isMega(m.species) || !!this.syn.megaFormeOf(m)));
          if (otherMega) cands = cands.filter((sp) => !this.dex.isMega(sp));
        }
        if (cands.length) {
          const useUsage = !this.syn || (this.picker === 'mix' && this.rng.random() < 0.5);
          if (!useUsage) {
            const sp = this._synergyPick(t, i, cands);
            t[i] = sp === r.orig.species ? deepCopy(r.orig) : this._synergySet(i, sp);
            // niche picks get their set tuned a few times before they're judged
            if (this.niche > 0 && sp !== r.orig.species && this.isNiche(t[i].species)) { this.synStats.niche = (this.synStats.niche || 0) + 1; this._tuneSlot(i, t[i], this.niche >= 2 ? 3 : 1); }
          } else {
            // old picker: top-80 usage pool weighted by usage (with a synergy model, 'mix' mode uses it for half the swaps)
            const uc = this.syn ? cands.filter((sp) => this._usageWeight.has(toId(sp))) : cands;
            const cc = uc.length ? uc : cands;
            const w = cc.map((sp) => this._usageWeight.get(toId(sp)) ?? 0.3);
            const sp = this._pick(cc, w);
            t[i] = sp === r.orig.species ? deepCopy(r.orig) : this.sampleSet(i, sp);
          }
        }
      } else if (op === 'item' && !r.lock_item) {
        const c = this.itemCandidates(i, mon.species).filter((x) => x !== mon.item);
        let w = this._itemWeights(mon.species, c);
        if (this.sanity) { const so = { trickRoom: this._trickRoom(t) }; w = c.map((x, k) => (w && w.length ? w[k] : 1) * itemFit(this.dex, mon, x, so)); }
        mon.item = this._pick(c, w) || mon.item;
      } else if (op === 'ability' && !(r.lock_ability && mon.species === r.orig.species)) {
        const c = this.abilityCandidates(i, mon.species).filter((x) => x !== mon.ability);
        mon.ability = this._pick(c, this._abilityWeights(mon.species, c)) || mon.ability;
      } else if (op === 'nature' && !r.lock_nature) {
        const c = this.natureCandidates(i).filter((x) => x !== mon.nature);
        mon.nature = this._pick(c) || mon.nature;
      } else if (op === 'spread') {
        this._mutateSpread(i, mon);
      } else if (op === 'move') {
        const isOrig = mon.species === r.orig.species;
        const js = [0, 1, 2, 3].filter((j) => !(isOrig && r.lock_moves[j]));
        if (js.length) {
          const j = this.rng.choice(js);
          const c = this.moveCandidates(i, mon.species, j).filter((m) => !mon.moves.includes(m));
          let w = this._moveWeights(mon.species, c);
          if (this.sanity) { const so = { trickRoom: this._trickRoom(t), ref: isOrig ? r.orig : null }; w = c.map((x, k) => (w && w.length ? w[k] : 1) * moveFit(this.dex, mon, j, x, so)); }
          const pick = this._pick(c, w);
          if (pick) {
            while (mon.moves.length <= j) mon.moves.push(pick);
            mon.moves[j] = pick;
          }
        }
      }
    }
    // niche on: a team carrying a niche newcomer also gets an extra set tweak on it (more attempts to make it work)
    if (this.syn && this.niche > 0) {
      const ni = free.filter((i) => this.isNiche(t[i].species));
      if (ni.length && this.rng.random() < (this.niche >= 2 ? 0.6 : 0.3)) { const k = this.rng.choice(ni); this._tuneSlot(k, t[k], 1); }
    }
    return this.repair(t);
  }

  _mutateSpread(i, mon) {
    const r = this.rules[i];
    const locked = mon.species === r.orig.species ? r.lock_sp : new Set();
    const free = STAT_KEYS.filter((k) => !locked.has(k));
    if (free.length < 2) return;
    const u = this.dex.usageEntry(mon.species, this.fmt);
    const natures = this.natureCandidates(i);
    const spreads = (u.spreads || []).filter((s) => natures.includes(s.nature));
    if (spreads.length && this.rng.random() < 0.35) {
      const s = this.rng.choices(spreads, spreads.map((x) => x.pct + 0.5), 1)[0];
      for (const k of free) mon.sp[k] = s.sp[k] ?? 0;
      if (!r.lock_nature) mon.nature = s.nature;
      return;
    }
    const amount = this.rng.choice([2, 4, 8, 16, 32]);
    const withPts = free.filter((k) => mon.sp[k] > 0);
    const src = this.rng.choice(withPts.length ? withPts : free);
    const dst = this.rng.choice(free.filter((k) => k !== src));
    const mv = Math.min(amount, mon.sp[src], SP_MAX_STAT - mon.sp[dst]);
    mon.sp[src] -= mv; mon.sp[dst] += mv;
    const spare = SP_MAX_TOTAL - Object.values(mon.sp).reduce((a, b) => a + b, 0);
    if (spare > 0) mon.sp[dst] = Math.min(SP_MAX_STAT, mon.sp[dst] + spare);
  }

  crossover(a, b) {
    const child = [];
    for (let i = 0; i < a.length; i++) {
      const x = a[i]; const y = b[i];
      if (x.species === y.species && this.rng.random() < 0.6) {
        const m = deepCopy(x);
        for (const k of ['item', 'ability', 'nature']) if (this.rng.random() < 0.5) m[k] = y[k];
        if (this.rng.random() < 0.5) m.sp = { ...y.sp };
        m.moves = x.moves.map((mv, j) => (j < y.moves.length && this.rng.random() < 0.5 ? y.moves[j] : mv));
        child.push(m);
      } else child.push(deepCopy(this.rng.random() < 0.5 ? x : y));
    }
    return this.repair(child);
  }

  repair(team) {
    const t = team.map((m) => deepCopy(m));
    this.rules.forEach((r, i) => {
      if (r.keep_species && t[i].species !== r.orig.species) t[i] = deepCopy(r.orig);
      const cands = this.speciesCandidates(i);
      if (!cands.includes(t[i].species)) t[i] = cands.includes(r.orig.species) ? deepCopy(r.orig) : this._newSet(i, this.rng.choice(cands));
    });
    const used = new Set();
    for (const i of sortBy([...t.keys()], (k) => [this.rules[k].keep_species ? 0 : 1, k])) {
      const r = this.rules[i];
      let base = this.dex.baseSpecies(t[i].species);
      if (used.has(base) && !r.keep_species) {
        const cands = this.speciesCandidates(i).filter((s) => !used.has(this.dex.baseSpecies(s)));
        if (cands.length) {
          const s = this.rng.choice(cands);
          t[i] = s === r.orig.species ? deepCopy(r.orig) : this._newSet(i, s);
          base = this.dex.baseSpecies(t[i].species);
        }
      }
      used.add(base);
    }
    this.rules.forEach((r, i) => this._repairSlot(i, t[i]));
    for (let pass = 0; pass < 2; pass++) {
      const seen = {};
      const order = sortBy([...t.keys()], (k) => [
        this.rules[k].lock_item && t[k].species === this.rules[k].orig.species ? 0 : (this.rules[k].item_pool.length || this.dex.isMega(t[k].species) ? 1 : 2),
        this.rules[k].item_pool.length || 99, k]);
      for (const i of order) {
        const it = t[i].item;
        if (!it) continue;
        if (it in seen) {
          const usedItems = new Set(t.map((m) => m.item));
          const c = this.itemCandidates(i, t[i].species).filter((x) => !usedItems.has(x));
          t[i].item = this._pick(c, this._itemWeights(t[i].species, c)) || '';
        } else seen[it] = i;
      }
    }
    if (this.sanity) this._saneTeam(t);
    return t;
  }

  _repairSlot(i, mon) {
    const r = this.rules[i];
    const isOrig = mon.species === r.orig.species;
    const spName = mon.species;
    if (r.lock_item && isOrig) mon.item = r.orig.item;
    else if (!this.itemOk(i, spName, mon.item)) { const c = this.itemCandidates(i, spName); mon.item = this._pick(c, this._itemWeights(spName, c)); }
    if (r.lock_ability && isOrig) mon.ability = r.orig.ability;
    else { const c = this.abilityCandidates(i, spName); if (!c.includes(mon.ability) && c.length) mon.ability = this._pick(c, this._abilityWeights(spName, c)); }
    if (r.lock_nature && isOrig) mon.nature = r.orig.nature;
    else if (!this.natureCandidates(i).includes(mon.nature)) mon.nature = this.rng.choice(this.natureCandidates(i));
    const moves = [...(mon.moves || [])].slice(0, 4);
    const learn = this.dex.learnsetIds(spName);
    const fixed = [null, null, null, null];
    if (isOrig) for (let j = 0; j < 4; j++) if (r.lock_moves[j] && j < r.orig.moves.length) fixed[j] = r.orig.moves[j];
    let nTarget = Math.max(moves.length, isOrig ? r.orig.moves.length : 4, 1);
    nTarget = Math.min(4, nTarget);
    const out = [];
    for (let j = 0; j < nTarget; j++) {
      if (fixed[j]) { out.push(fixed[j]); continue; }
      let cur = j < moves.length ? moves[j] : null;
      const cands = this.moveCandidates(i, spName, j);
      const reserved = new Set([...out, ...fixed.filter(Boolean)]);
      const pool = isOrig ? r.move_pools[j] : [];
      let ok;
      if (pool.length) ok = pool.includes(cur) && !reserved.has(cur);
      else ok = !!cur && !reserved.has(cur) && (!learn.size || learn.has(toId(cur)) || (isOrig && r.orig.moves.includes(cur)));
      if (!ok) {
        let c = cands.filter((m) => !reserved.has(m));
        if (!c.length) {
          c = this.moveCandidates(i, spName, j).filter((m) => !reserved.has(m));
          if (!c.length) c = [...learn].sort().map((x) => this.dex.moves[x].name).filter((n) => !reserved.has(n));
        }
        cur = this._pick(c, this._moveWeights(spName, c));
      }
      if (cur) out.push(cur);
    }
    if (isOrig && r.require_moves.length) {
      const fixedSet = new Set(fixed.filter(Boolean));
      for (const need of r.require_moves) {
        if (out.includes(need)) continue;
        if (out.length < 4) { out.push(need); continue; }
        const freeJ = [];
        for (let j = out.length - 1; j >= 0; j--) if (!fixedSet.has(out[j]) && !r.require_moves.includes(out[j])) freeJ.push(j);
        if (freeJ.length) out[freeJ[0]] = need;
      }
    }
    mon.moves = out;
    const sp = Object.fromEntries(STAT_KEYS.map((k) => [k, Math.max(0, Math.min(SP_MAX_STAT, Math.trunc((mon.sp || {})[k] || 0)))]));
    const locked = isOrig ? r.lock_sp : new Set();
    for (const k of locked) sp[k] = r.orig.sp[k];
    const total = () => Object.values(sp).reduce((a, b) => a + b, 0);
    while (total() > SP_MAX_TOTAL) {
      const freeK = STAT_KEYS.filter((k) => !locked.has(k) && sp[k] > 0);
      if (!freeK.length) break;
      const k = maxBy(freeK, (x) => sp[x]);
      sp[k] -= Math.min(sp[k], total() - SP_MAX_TOTAL);
    }
    mon.sp = sp;
  }
}

/** Key of a set (for the repair log). */
export function setKeyOf(m) { return stableStringify({ s: m.species, i: m.item, a: m.ability, n: m.nature, m: m.moves, p: m.sp }); }

export function checkTeam(dex, rules, team, ops = null, fmt = null) {
  const errs = [];
  fmt = fmt || (ops ? ops.fmt : null);
  const bases = team.map((m) => dex.baseSpecies(m.species));
  if (bases.length !== new Set(bases).size) errs.push('Species Clause broken');
  const items = team.map((m) => m.item).filter(Boolean);
  if (items.length !== new Set(items).size) errs.push('Item Clause broken');
  rules.forEach((r, i) => {
    const m = team[i];
    if (!m) return;
    const isOrig = m.species === r.orig.species;
    const tag = `slot ${i + 1} (${m.species})`;
    if (r.keep_species && !isOrig) errs.push(`${tag}: kept species changed`);
    if (r.species_pool.length && !r.species_pool.includes(m.species)) errs.push(`${tag}: species not in the allowed list`);
    if (!dex.isLegal(m.species, fmt)) errs.push(`${tag}: not legal in this regulation`);
    if (isOrig) {
      if (r.lock_item && m.item !== r.orig.item) errs.push(`${tag}: locked item changed`);
      if (r.lock_ability && m.ability !== r.orig.ability) errs.push(`${tag}: locked ability changed`);
      r.lock_moves.forEach((lk, j) => { if (lk && (j >= m.moves.length || m.moves[j] !== r.orig.moves[j])) errs.push(`${tag}: locked move ${j + 1} changed`); });
      for (const need of r.require_moves) if (!m.moves.includes(need)) errs.push(`${tag}: game plan move ${need} missing`);
      for (const k of r.lock_sp) if (m.sp[k] !== r.orig.sp[k]) errs.push(`${tag}: locked ${k} SP changed`);
      if (r.ability_pool.length && !r.ability_pool.includes(m.ability)) errs.push(`${tag}: ability not in the allowed list`);
      r.move_pools.forEach((pool, j) => { if (pool.length && j < m.moves.length && !pool.includes(m.moves[j])) errs.push(`${tag}: move ${j + 1} (${m.moves[j]}) not in the allowed list`); });
    }
    if (r.lock_nature && isOrig && m.nature !== r.orig.nature) errs.push(`${tag}: locked nature changed`);
    if (r.nature_pool.length && !r.nature_pool.includes(m.nature)) errs.push(`${tag}: nature not in the allowed list`);
    const fitting = r.item_pool.filter((it) => dex.itemFits(it, m.species, fmt) || (isOrig && it === r.orig.item));
    const poolTaken = !!r.item_pool.length && fitting.every((it) => team.some((o, k) => k !== i && o.item === it));
    if (r.item_pool.length && !r.item_pool.includes(m.item) && !dex.isMega(m.species) && !(m.item === '' && poolTaken)) errs.push(`${tag}: item not in the allowed list`);
    if (m.item && !dex.itemFits(m.item, m.species, fmt) && !(isOrig && m.item === r.orig.item)) errs.push(`${tag}: item ${m.item} can't be used`);
    if (!dex.speciesAbilities(m.species).includes(m.ability) && !(isOrig && m.ability === r.orig.ability)) errs.push(`${tag}: illegal ability ${m.ability}`);
    if (new Set(m.moves).size !== m.moves.length) errs.push(`${tag}: duplicate moves`);
    const learn = dex.learnsetIds(m.species);
    for (const mv of m.moves) if (learn.size && !learn.has(toId(mv)) && !(isOrig && r.orig.moves.includes(mv))) errs.push(`${tag}: can't learn ${mv}`);
    const vals = Object.values(m.sp);
    if (vals.reduce((a, b) => a + b, 0) > SP_MAX_TOTAL || Math.max(...vals) > SP_MAX_STAT) errs.push(`${tag}: Stat Points over the limit`);
  });
  return errs;
}
