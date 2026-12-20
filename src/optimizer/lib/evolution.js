// Port of backend/optimizer/engine.py — team evolution (genetic algorithm, fitness = real Showdown battles vs meta teams).
// Same fairness rules: common random numbers per generation, shrunk scores, live baseline, fresh selection battery and an
// independent shared-seed validation battery (>= 80 battles) for the reported before -> after.
import { chooseOrder } from './bring.js';
import { battlePlan, orderRequirements, planStats } from './gameplan.js';
import { Aborted } from './battlePool.js';
import { buildMetaTeams } from './meta.js';
import { buildGauntlet, stratifiedBattery, tierRates } from './gauntlet.js';
import { DEFAULT_FORMAT, FORMATS, canonicalFormat, isDoubles, deepCopy, pyRound, sortBy, spSummary } from './util.js';
import { listChanges } from './changes.js';
import { spriteUrl, deepEqual } from './dex.js';
import { Operators, checkTeam, teamKey, setKeyOf } from './rules.js';
import { synergyModel } from './synergy.js';
import { hardIssues } from './setSanity.js';
import { PyRandom } from './pyrandom.js';

export const PRIOR_WINS = 5.0;
export const PRIOR_GAMES = 10.0;

export class Candidate {
  constructor(team, born) { this.team = team; this.key = teamKey(team); this.wins = 0.0; this.games = 0; this.born = born; }
  get score() { return (this.wins + PRIOR_WINS) / (this.games + PRIOR_GAMES); }
  get raw() { return this.games ? this.wins / this.games : 0.0; }
}

export const battlesPerGeneration = (pop, elites, b) => (pop - elites) * b + elites * Math.max(2, Math.floor(b / 2)) + b;
export const finalBattles = (b, nMeta) => 3 * Math.max(60, 3 * b) + 2 * Math.max(80, 4 * b) + nMeta;
export const estimateBattles = (g, pop, elites, b, nMeta = 8) => g * battlesPerGeneration(pop, elites, b) + finalBattles(b, nMeta);

const sortByScore = (pop) => sortBy(pop, (c) => -c.score);

export class Evolution {
  /**
   * opts: {dex, pool (BattlePool), fmt, original, rules, star, generations, population_size, battles_per_eval, elite_count, seed,
   *        gate: async () => bool, stopRequested: () => bool, report: (progress) => void, onGeneration?: (checkpoint) => void,
   *        style_mine, style_opp, game_plan}
   */
  constructor(o) {
    this.dex = o.dex; this.pool = o.pool; this.fmt = o.fmt;
    this.plan = o.game_plan || null;
    this.plan_ai = this.plan ? battlePlan(this.plan, this.dex) : null;
    this.style_mine = o.style_mine || null; this.style_opp = o.style_opp || null;
    this.original = o.original; this.rules = o.rules; this.star = o.star ?? null;
    this.G = o.generations; this.P = o.population_size; this.B = o.battles_per_eval; this.E = o.elite_count;
    this.rng = new PyRandom(o.seed);
    // Species swaps are proposed by fit to the team being mutated (lib/synergy.js); o.species_picker = 'usage' restores the
    // old usage-weighted top-80 picker (kept for the old-vs-new comparison).
    this.species_picker = o.species_picker || 'synergy';
    this.ops = new Operators(this.dex, this.fmt, this.rules, this.rng, 80,
      this.species_picker === 'usage' ? { sanity: o.set_sanity === true }
        : { synergy: synergyModel(this.dex, this.fmt), plan: this.plan, niche: o.niche || 0, sanity: o.set_sanity ?? true,
          picker: this.species_picker, ...(o.picker_opts || {}) });
    this.niche = this.species_picker === 'usage' ? 0 : (o.niche || 0);
    this.bestPlain = null; this.bestNiche = null; // best-scoring team with a niche newcomer (for the honest niche report)
    this.gate = o.gate; this.stopRequested = o.stopRequested; this.report = o.report; this.onGeneration = o.onGeneration || null;
    // opponents: o.variety 'meta' (default here, = the original 8 meta teams) / 'balanced' / 'wild' (lib/gauntlet.js)
    this.variety = o.variety || 'meta';
    // battles per gauntlet team for the per-type check after meta-only training (0 = off; the app passes 2)
    this.tier_check = Math.max(0, Math.trunc(Number(o.tier_check) || 0));
    this.seed0 = o.seed ?? 2026;
    if (this.variety === 'meta') { this.meta = buildMetaTeams(this.dex, this.fmt); this.gauntlet = null; }
    else { this.gauntletFixed = buildGauntlet(this.dex, this.fmt, { variety: this.variety, seed: this.seed0 }); this.gauntlet = this.gauntletFixed; this.meta = this.gauntlet.teams; }
    // custom opponent list (Counter my nemesis: the team that beat you + variants of it, optionally + the meta teams)
    if (o.opponents && o.opponents.length) { this.meta = o.opponents.map((t, i) => ({ name: t.name || `Opponent ${i + 1}`, tier: t.tier || 'meta', source: t.source ?? null, pokemon: t.pokemon })); this.gauntlet = null; this.gauntletFixed = null; this.variety = 'custom'; }
    if (!this.meta.length) throw new Error("No meta teams: ladder usage data hasn't loaded. Check the data status banner and try again.");
    this.battles_done = 0; this.history = []; this.log_lines = [];
    this.onTeam = o.onTeam || null; // test hook: every generated team
  }

  _starSpecies(team) {
    if (this.star === null) return null;
    const sp = this.rules[this.star].orig.species;
    const i = team.findIndex((m) => m.species === sp);
    return i >= 0 ? i : null;
  }

  _spec(team, oppIdx, seed, log = false) {
    const opp = this.meta[oppIdx].pokemon;
    const variant = seed % 5;
    const prefs = (this.style_mine || {}).bring_prefs || null;
    const planReq = this.plan ? orderRequirements(this.plan, team, this.dex) : null;
    const spec = { a: team, b: opp, format: this.fmt, seed, log,
      orderA: chooseOrder(this.dex, team, opp, this.fmt, this._starSpecies(team), variant, prefs, planReq),
      orderB: chooseOrder(this.dex, opp, team, this.fmt, null, variant) };
    if (this.plan_ai) spec.planA = this.plan_ai;
    if (this.style_mine) spec.styleA = this.style_mine.policy;
    if (this.style_opp) spec.styleB = this.style_opp.policy;
    return spec;
  }

  _battery(n) {
    if (this.gauntlet) return stratifiedBattery(this.gauntlet, n, this.rng);
    const k = this.meta.length;
    const start = this.rng.randrange(k);
    const out = [];
    for (let i = 0; i < n; i++) out.push([(start + i) % k, this.rng.randrange(1, 2 ** 31)]);
    return out;
  }

  async _play(jobs, gate) {
    const specs = jobs.map(([t, o, s]) => this._spec(t, o, s));
    const results = await this.pool.run(specs, gate, (n) => { this.battles_done += n; });
    const errors = results.filter((r) => r && r.error);
    if (errors.length && errors.length > Math.max(2, Math.floor(results.length / 10))) {
      throw new Error(`${errors.length} of ${results.length} battles failed in the Showdown engine: ${errors[0].error}`);
    }
    return results;
  }

  static points(r) { const w = r.winner; return w === 1 ? 1.0 : (w === 0 && !r.error ? 0.5 : 0.0); }

  async _evaluate(cands, gate) {
    const jobs = []; const owners = [];
    for (const [c, battery] of cands) for (const [o, s] of battery) { jobs.push([c.team, o, s]); owners.push(c); }
    const res = await this._play(jobs, gate);
    owners.forEach((c, i) => { const r = res[i]; if (r.error) return; c.wins += Evolution.points(r); c.games += 1; });
  }

  async run() {
    const tStart = performance.now();
    const baseline = new Candidate(deepCopy(this.original), 0);
    let pop = [new Candidate(deepCopy(this.original), 0)];
    const seen = new Set([pop[0].key]);
    let tries = 0;
    while (pop.length < this.P && tries < this.P * 20) {
      tries++;
      const t = this.ops.mutate(this.original, this.rng.randint(1, 4));
      const k = teamKey(t);
      if (!seen.has(k)) { seen.add(k); pop.push(new Candidate(t, 0)); if (this.onTeam) this.onTeam(t); }
    }
    let stoppedEarly = false; let gen = 0; let best = pop[0];
    try {
      for (gen = 1; gen <= this.G; gen++) {
        if (this.stopRequested()) { stoppedEarly = true; break; }
        // re-sample the variant and niche opponents every 5 generations so the team can't overfit to one set of them
        if (this.gauntlet && gen > 1 && gen % 5 === 1) { this.gauntlet = buildGauntlet(this.dex, this.fmt, { variety: this.variety, seed: this.seed0 + gen }); this.meta = this.gauntlet.teams; }
        const battery = this._battery(this.B);
        const extra = battery.slice(0, Math.max(2, Math.floor(this.B / 2)));
        const work = [...pop.map((c) => [c, c.games === 0 ? battery : extra]), [baseline, battery]];
        await this._evaluate(work, this.gate);
        pop = sortByScore(pop);
        if (this.niche > 0) for (const c of pop) {
          const nn = this._nicheNew(c.team);
          if (nn.length && c.games >= this.B && (!this.bestNiche || c.score > this.bestNiche.score)) { this.bestNiche = c; c.nicheSpecies = nn; }
          if (!nn.length && c.games >= this.B && (!this.bestPlain || c.score > this.bestPlain.score)) this.bestPlain = c;
        }
        const prevBest = best;
        best = pop[0];
        const avg = pop.reduce((a, c) => a + c.raw, 0) / pop.length;
        const point = { generation: gen, best: pyRound(best.score * 100, 1), best_raw: pyRound(best.raw * 100, 1), best_games: best.games,
          baseline: pyRound(baseline.score * 100, 1), average: pyRound(avg * 100, 1) };
        this.history.push(point);
        if (best !== prevBest && best.key !== prevBest.key) {
          const change = describeChanges(this.original, best.team);
          this.log_lines.push(`Gen ${gen}: new best ${point.best}% (${best.games} games) - ` + (change.slice(0, 3).join('; ') || 'same as your team'));
        }
        this._progress('evolving', gen, best, baseline, tStart);
        if (this.onGeneration) await this.onGeneration({ generation: gen, best_team: best.team, best_score: best.score, history: this.history, log: this.log_lines, battles_done: this.battles_done });
        if (gen === this.G) break;
        pop = this._nextGeneration(pop, gen, seen);
      }
      if (gen > this.G) gen = this.G;
    } catch (e) {
      if (e instanceof Aborted || (e && e.aborted)) stoppedEarly = true; else throw e;
    }
    if (this.stopRequested()) stoppedEarly = true;
    pop = sortByScore(pop);
    return this._finish(pop, baseline, gen, stoppedEarly, tStart);
  }

  /** Niche Pokémon in a team that weren't on the original team. */
  _nicheNew(team) {
    if (!this.niche) return [];
    const orig = new Set(this.original.map((m) => this.dex.baseSpecies(m.species)));
    return team.filter((m) => !orig.has(this.dex.baseSpecies(m.species)) && Number(this.dex.usageEntry(m.species, this.fmt).usage_pct || 0) < 2).map((m) => m.species);
  }

  _nextGeneration(pop, gen, seen) {
    const nxt = pop.slice(0, this.E);
    const keys = new Set(nxt.map((c) => c.key));
    // niche on: teams with a niche newcomer are protected for a few generations (2 with Some, 3 with Lots) so their sets
    // can be tuned before they're dropped; at most a fifth of the population
    if (this.niche > 0) {
      const keepFor = this.niche >= 2 ? 3 : 2; const cap = Math.max(1, Math.floor(this.P / 5));
      let kept = 0;
      for (const c of pop) {
        if (kept >= cap || nxt.length >= this.P) break;
        if (keys.has(c.key) || gen - c.born >= keepFor || !this._nicheNew(c.team).length) continue;
        nxt.push(c); keys.add(c.key); kept++;
      }
    }
    const tournament = () => {
      const group = this.rng.sample(pop, Math.min(3, pop.length));
      let b = group[0];
      for (const c of group) if (c.score > b.score) b = c;
      return b;
    };
    let attempts = 0;
    while (nxt.length < this.P && attempts < this.P * 30) {
      attempts++;
      const a = tournament();
      let child;
      if (this.rng.random() < 0.7) {
        child = this.ops.crossover(a.team, tournament().team);
        child = this.ops.mutate(child, this.rng.choice([1, 1, 2]));
      } else child = this.ops.mutate(a.team, this.rng.choice([1, 1, 2, 3]));
      const k = teamKey(child);
      if (keys.has(k)) continue;
      keys.add(k); seen.add(k);
      nxt.push(new Candidate(child, gen));
      if (this.onTeam) this.onTeam(child);
    }
    return nxt;
  }

  _progress(phase, gen, best, baseline, tStart, extra = {}) {
    const elapsed = (performance.now() - tStart) / 1000;
    const rate = elapsed > 0 ? this.battles_done / elapsed : 0.0;
    const remaining = phase === 'evolving' ? Math.max(0, estimateBattles(this.G, this.P, this.E, this.B, this.meta.length) - this.battles_done) : 0;
    this.report({ phase, generation: gen, generations: this.G, best_win_rate: pyRound(best.score * 100, 1), baseline_win_rate: pyRound(baseline.score * 100, 1),
      battles_done: this.battles_done, battles_per_second: pyRound(rate, 1), elapsed_seconds: pyRound(elapsed),
      eta_seconds: rate > 0 && remaining ? pyRound(remaining / rate) : null, best_team: best.team, history: this.history.slice(-400), log: this.log_lines.slice(-60), ...extra });
  }

  async _finish(pop, baseline, gen, stopped, tStart) {
    const gatePauseOnly = async () => { await this.gate(); return true; };
    const cands = [];
    for (const c of pop) {
      if (c.key !== baseline.key && cands.every((x) => c.key !== x.key)) cands.push(c);
      if (cands.length === 3) break;
    }
    // the final measurement always uses the one fixed, seeded gauntlet (every tier)
    if (this.gauntletFixed) { this.gauntlet = this.gauntletFixed; this.meta = this.gauntlet.teams; }
    this._progress('finishing', gen, pop.length ? pop[0] : baseline, baseline, tStart, { message: 'Measuring the best teams fairly against the meta' });
    const fBat = this._battery(Math.max(60, 3 * this.B));
    if (this.bestNiche && cands.every((x) => x.key !== this.bestNiche.key) && this.bestNiche.key !== baseline.key) cands.push(this.bestNiche);
    // and the best team without niche picks, so the niche report can say honestly how much the niche picks cost or gained
    if (this.bestPlain && cands.every((x) => x.key !== this.bestPlain.key) && this.bestPlain.key !== baseline.key) cands.push(this.bestPlain);
    let sel = cands.map((c) => new Candidate(c.team, c.born));
    if (sel.length) {
      await this._evaluate(sel.map((c) => [c, fBat]), gatePauseOnly);
      sel = sortBy(sel, (c) => -c.raw);
    }
    const chosen = sel.length ? sel[0].team : deepCopy(this.original);
    let niche_report = null;
    if (this.niche > 0) {
      const usage = (sp) => pyRound(Number(this.dex.usageEntry(sp, this.fmt).usage_pct || 0), 1);
      const nicheSel = sel.find((c) => this._nicheNew(c.team).length);
      const bestNon = sel.find((c) => !this._nicheNew(c.team).length);
      if (nicheSel) {
        const sp = this._nicheNew(nicheSel.team); const w = pyRound(nicheSel.raw * 100, 1);
        const ref = bestNon ? pyRound(bestNon.raw * 100, 1) : null;
        const d = ref === null ? null : pyRound(w - ref, 1);
        niche_report = { species: sp, usage: sp.map(usage), win_rate: w, best_other: ref, diff: d, games: nicheSel.games, kept: nicheSel.team === chosen,
          text: `Niche pick${sp.length > 1 ? 's' : ''}: ${sp.map((x) => `${x} (${usage(x)}% usage)`).join(', ')} — ${w}% vs meta` +
            (d === null ? '' : d >= 0 ? `, ${d} pts above the best non-niche team` : `, ${-d} pts below the best non-niche team`) + (nicheSel.team === chosen ? ' (kept)' : ' (not kept)') };
      } else niche_report = { species: [], text: 'No niche pick made it to the final measurement this run.' };
      niche_report.proposals = this.ops.synStats;
    }
    const vBat = this._battery(Math.max(80, 4 * this.B));
    const jobs = [...vBat.map(([o, s]) => [this.original, o, s]), ...vBat.map(([o, s]) => [chosen, o, s])];
    const res = await this._play(jobs, gatePauseOnly);
    const beforeR = res.slice(0, vBat.length); const afterR = res.slice(vBat.length);
    const rate = (rs) => { const ok = rs.filter((r) => !r.error); return ok.length ? pyRound(100 * ok.reduce((a, r) => a + Evolution.points(r), 0) / ok.length, 1) : 0.0; };
    const before = rate(beforeR); const after = rate(afterR);
    let per_tier = null; let worst = null;
    if (this.gauntlet) {
      const rowsOf = (rs) => rs.map((r, k) => (r.error ? null : { teamIdx: vBat[k][0], points: Evolution.points(r) })).filter(Boolean);
      const b = tierRates(this.gauntlet, rowsOf(beforeR)); const a = tierRates(this.gauntlet, rowsOf(afterR));
      per_tier = a.tiers.map((t, k) => ({ ...t, before: b.tiers[k].win_rate, after: t.win_rate }));
    }
    // trained on the 8 meta teams only: still show win rates per opponent type against the full fixed gauntlet
    if (!this.gauntlet && this.tier_check) {
      const disp = buildGauntlet(this.dex, this.fmt, { variety: 'balanced', seed: 2026 });
      const saveMeta = this.meta; this.meta = disp.teams;
      this._progress('finishing', gen, sel.length ? sel[0] : baseline, baseline, tStart, { message: 'Checking the final team against every opponent type' });
      const tBat = []; disp.teams.forEach((_, o) => { for (let k = 0; k < this.tier_check; k++) tBat.push([o, 700001 + 9973 * o + k]); });
      try {
        const r2 = await this._play([...tBat.map(([o, sd]) => [this.original, o, sd]), ...tBat.map(([o, sd]) => [chosen, o, sd])], gatePauseOnly);
        const rowsOf = (rs) => rs.map((r, k) => (r.error ? null : { teamIdx: tBat[k][0], points: Evolution.points(r) })).filter(Boolean);
        const b = tierRates(disp, rowsOf(r2.slice(0, tBat.length))); const a = tierRates(disp, rowsOf(r2.slice(tBat.length)));
        per_tier = a.tiers.map((t, k) => ({ ...t, before: b.tiers[k].win_rate, after: t.win_rate }));
        const after2 = r2.slice(tBat.length);
        worst = disp.teams.map((mt, o) => { const rs = after2.filter((r, k) => tBat[k][0] === o && !r.error); return { name: mt.name, tier: mt.tier, games: rs.length, win_rate: rs.length ? pyRound(100 * rs.reduce((x, r) => x + Evolution.points(r), 0) / rs.length, 1) : null }; })
          .filter((r) => r.games >= 2).sort((x, y) => x.win_rate - y.win_rate).slice(0, 5);
        this.tierGauntlet = disp;
      } finally { this.meta = saveMeta; }
    }
    const perMeta0 = this.meta.map((mt, idx) => {
      const b = beforeR.filter((_, k) => vBat[k][0] === idx);
      const a = afterR.filter((_, k) => vBat[k][0] === idx);
      const jobsA = vBat.filter(([o]) => o === idx);
      return { name: mt.name, source: mt.source ?? null, pokemon: mt.pokemon.map((m) => ({ species: m.species, sprite: spriteUrl(m.species) })),
        games: a.length, before: rate(b), after: rate(a),
        bring: bringSummary(a, jobsA.map(([o, sd]) => this._spec(chosen, o, sd).orderA), jobsA.map(([o, sd]) => this._spec(chosen, o, sd).orderB), chosen, mt.pokemon, this.fmt),
        bring_before: bringSummary(b, jobsA.map(([o, sd]) => this._spec(this.original, o, sd).orderA), jobsA.map(([o, sd]) => this._spec(this.original, o, sd).orderB), this.original, mt.pokemon, this.fmt),
        tier: mt.tier || 'meta' };
    });
    const perMeta = perMeta0.filter((r) => r.games > 0);
    if (this.gauntlet) worst = perMeta.filter((r) => r.games >= 2).sort((x, y) => x.after - y.after).slice(0, 5).map((r) => ({ name: r.name, tier: r.tier, win_rate: r.after, before: r.before, games: r.games }));
    const logIdx = this.gauntlet ? this.gauntlet.tiers.flatMap((t) => this.meta.map((m, i) => (m.tier === t.tier ? i : -1)).filter((i) => i >= 0).slice(0, t.tier === 'meta' ? 8 : 2)) : this.meta.map((_, i) => i);
    const logSpecs = logIdx.map((i) => this._spec(chosen, i, 1000 + i, true));
    const logs = await this.pool.run(logSpecs, gatePauseOnly);
    this.battles_done += logSpecs.length;
    const samples = logs.map((r, k) => ({ opponent: this.meta[logIdx[k]].name, tier: this.meta[logIdx[k]].tier || 'meta', won: r.winner === 1, turns: r.turns ?? null, log: r.log || [], error: r.error ?? null }));
    const violations = checkTeam(this.dex, this.rules, chosen, null, this.fmt);
    if (violations.length) throw new Error('Internal error: the best team broke a rule: ' + violations.join('; '));
    return {
      original_team: this.original, best_team: chosen, before_win_rate: before, after_win_rate: after, gain: pyRound(after - before, 1),
      validation_games: vBat.length, generations_run: gen, stopped_early: stopped,
      changes: describeChanges(this.original, chosen), change_list: listChanges(this.dex, this.original, chosen),
      support_usage: supportUsage(afterR), format_id: this.fmt,
      imitation: { mine: !!this.style_mine, opponents: !!this.style_opp, decisions: (this.style_mine || this.style_opp || {}).decisions || 0 },
      slot_changes: slotChanges(this.original, chosen).map((c, i) => {
        const rep = this.ops.repairLog ? this.ops.repairLog.get(setKeyOf(chosen[i])) : null;
        const hard = this.ops.sanity ? hardIssues(this.dex, chosen[i], { trickRoom: this.ops._trickRoom(chosen) }).map((x) => x.text) : [];
        return { ...c, ...(rep ? { repaired: rep } : {}), ...(hard.length ? { warnings: hard } : {}) };
      }),
      set_checks: this.ops.sanity ? { sets_checked: this.ops.sanityStats.checked, sets_repaired: this.ops.sanityStats.repaired, repairs: this.ops.sanityStats.repairs, locked_warnings: this.ops.sanityStats.warnings } : null,
      per_meta: perMeta,
      pokemon_stats: pokemonStats(afterR, chosen), original_pokemon_stats: pokemonStats(beforeR, this.original),
      samples, history: this.history, log: this.log_lines, battles: this.battles_done, seconds: pyRound((performance.now() - tStart) / 1000),
      rules: this.rules.map((r) => r.describe()), star: this.star,
      meta_teams: this.meta.map((m) => ({ name: m.name, pokemon: m.pokemon })), game_plan: this.plan,
      niche: this.niche, niche_report,
      variety: this.variety, per_tier, worst_matchups: worst,
      gauntlet: this.gauntlet ? { label: this.gauntlet.label, tiers: this.gauntlet.tiers } : this.tierGauntlet ? { label: this.tierGauntlet.label, tiers: this.tierGauntlet.tiers, check_only: true } : null,
      plan_stats: this.plan_ai ? { before: planStats(beforeR, this.plan), after: planStats(afterR, this.plan) } : null,
      plan_locked: this.rules.map((r, i) => ({ slot: i, species: r.orig.species, keys: r.plan_locked })).filter((x) => x.keys.length),
    };
  }
}

export function bringSummary(results, ordersA, ordersB, team, opp, fmt) {
  const nBring = (FORMATS[canonicalFormat(fmt)] || FORMATS[DEFAULT_FORMAT]).bring_size;
  const nLead = isDoubles(fmt) ? 2 : 1;
  const combos = new Map(); const oppCombos = new Map(); const leads = new Map(); const oppLeads = new Map(); const entered = {};
  let games = 0;
  const bump = (d, names, won) => {
    const k = names.join(' / ');
    if (!d.has(k)) d.set(k, { pokemon: names, sprites: names.map(spriteUrl), games: 0, wins: 0.0 });
    const row = d.get(k); row.games += 1; row.wins += won;
  };
  results.forEach((r, k) => {
    const oa = ordersA[k]; const ob = ordersB[k];
    if (r.error) return;
    games += 1;
    const won = r.winner === 1 ? 1.0 : (r.winner === 0 ? 0.5 : 0.0);
    const mine = oa.slice(0, nBring).filter((i) => i - 1 < team.length).map((i) => team[i - 1].species);
    const theirs = ob.slice(0, nBring).filter((i) => i - 1 < opp.length).map((i) => opp[i - 1].species);
    bump(combos, mine, won); bump(oppCombos, theirs, won); bump(leads, mine.slice(0, nLead), won); bump(oppLeads, theirs.slice(0, nLead), won);
    for (const sp of ((r.tel || {}).p1 || {}).brought || []) entered[sp] = (entered[sp] || 0) + 1;
  });
  const finish = (d) => sortBy([...d.values()], (x) => -x.games).map((x) => ({ ...x, pct: games ? pyRound(100 * x.games / games, 1) : 0,
    win_rate: x.games ? pyRound(100 * x.wins / x.games, 1) : null })).slice(0, 6);
  return { games, yours: finish(combos), theirs: finish(oppCombos), your_leads: finish(leads), their_leads: finish(oppLeads),
    entered_battle: games ? Object.fromEntries(Object.entries(entered).map(([k, v]) => [k, pyRound(100 * v / games, 1)])) : {} };
}

export function supportUsage(results) {
  const cats = {}; const moves = {}; let ally = 0;
  for (const r of results) {
    const t = (r.tel || {}).p1 || {};
    for (const [k, v] of Object.entries(t.categories || {})) cats[k] = (cats[k] || 0) + v;
    for (const [k, v] of Object.entries(t.moves || {})) moves[k] = (moves[k] || 0) + v;
    ally += (t.allyTargeted || []).length;
  }
  return { categories: cats, moves: Object.fromEntries(sortBy(Object.entries(moves), (kv) => -kv[1])), ally_targeted: ally };
}

export function slotChanges(before, after) {
  const out = [];
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    const a = before[i]; const b = after[i];
    const ch = { slot: i, from: a.species, to: b.species, species_changed: a.species !== b.species };
    if (!ch.species_changed) {
      for (const k of ['item', 'ability', 'nature']) if (a[k] !== b[k]) ch[k] = [a[k], b[k]];
      const added = b.moves.filter((m) => !a.moves.includes(m));
      const removed = a.moves.filter((m) => !b.moves.includes(m));
      if (added.length || removed.length) ch.moves = { added, removed };
      if (!deepEqual(a.sp, b.sp)) ch.sp = [spSummary(a.sp), spSummary(b.sp)];
    }
    ch.changed = Object.keys(ch).length > 4 || ch.species_changed;
    out.push(ch);
  }
  return out;
}

export function describeChanges(before, after) {
  const lines = [];
  for (const c of slotChanges(before, after)) {
    if (c.species_changed) { lines.push(`${c.from} -> ${c.to}`); continue; }
    const bits = [];
    for (const k of ['item', 'ability', 'nature']) if (k in c) bits.push(`${k} ${c[k][0] || 'none'} -> ${c[k][1] || 'none'}`);
    if (c.moves) bits.push('moves ' + [...c.moves.added.map((m) => `+${m}`), ...c.moves.removed.map((m) => `-${m}`)].join(', '));
    if (c.sp) bits.push(`SP ${c.sp[0]} -> ${c.sp[1]}`);
    if (bits.length) lines.push(`${c.from}: ` + bits.join('; '));
  }
  return lines;
}

export function pokemonStats(results, team) {
  const games = results.filter((r) => !r.error);
  return team.map((m) => {
    const sp = m.species;
    const brought = games.filter((r) => (((r.tel || {}).p1 || {}).brought || []).includes(sp));
    const won = brought.filter((r) => r.winner === 1).length;
    const s = (f) => brought.reduce((a, r) => a + ((r.tel.p1[f] || {})[sp] || 0), 0);
    const n = brought.length;
    return { species: sp, sprite: spriteUrl(sp), brought: n, brought_pct: games.length ? pyRound(100 * n / games.length, 1) : 0,
      win_rate_when_brought: n ? pyRound(100 * won / n, 1) : null, kos_per_game: n ? pyRound(s('kos') / n, 2) : 0,
      faint_rate: n ? pyRound(100 * s('faints') / n, 1) : 0, damage_per_game: n ? pyRound(s('damage') / n) : 0 };
  });
}
