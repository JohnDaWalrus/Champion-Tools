// Old-vs-new evolution benchmark (not part of the normal suite: run with BENCH=1).
// Several teams x seeds x picker variants; every evolved team is measured on ONE fixed seeded battery:
//   meta-only: the 8 core meta teams x 25 battles = 200;  all-tier: the 40-team Balanced gauntlet x 5 = 200.
// Results are appended to BENCH_OUT (resumable: finished runs are skipped).
// Env: BENCH_VARIANTS=old,synergy,...  BENCH_TEAMS=alc,haw,tr,meta  BENCH_SEEDS=1,2,3  GENS=12 POP=16 BPE=20 WORKERS=2
import { it } from 'vitest';
import fs from 'node:fs';
import { loadDex } from '../lib/data.js';
import { parseTeam } from '../lib/showdownText.js';
import { compileRules, normalizeRequest } from '../lib/rules.js';
import { Evolution } from '../lib/evolution.js';
import { Operators } from '../lib/rules.js';
import { PyRandom } from '../lib/pyrandom.js';
import { BattlePool } from '../lib/battlePool.js';
import { buildMetaTeams, realTeams } from '../lib/meta.js';
import { buildGauntlet } from '../lib/gauntlet.js';
import { chooseOrder } from '../lib/bring.js';
import { hardIssues } from '../lib/setSanity.js';
import { ALCREMIE_TEAM, HAWLUCHA_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
const OUT = process.env.BENCH_OUT || '/tmp/bench.json';
const run = process.env.BENCH ? it : it.skip;
const env = (k, d) => (process.env[k] ? process.env[k] : d);
const g = (m) => ({ ...m, gender: null });

export const VARIANTS = {
  old: { species_picker: 'usage', set_sanity: false },
  usage_sane: { species_picker: 'usage', set_sanity: true },
  // same picker, trained on the Balanced gauntlet (re-drawn every 5 generations) instead of the 8 meta teams
  usage_sane_bal: { species_picker: 'usage', set_sanity: true, variety: 'balanced' },
  synergy: { species_picker: 'synergy' },
  blend: { species_picker: 'blend', picker_opts: { strengthExp: 1.0 } },
  blend2: { species_picker: 'blend', picker_opts: { strengthExp: 1.5, synTemp: 15 } },
  mix: { species_picker: 'mix' },
  synergy_x35: { species_picker: 'synergy', picker_opts: { explore: 0.35 } },
};

function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

run('bench', async () => {
  const { dex } = await loadDex();
  const { workerRunner } = await import('../../../tools/optimizer/bench/workers.mjs');
  const runner = workerRunner(Number(env('WORKERS', '2')))();
  const pool = new BattlePool(runner.runChunk, runner.size, { version: 'bench' });
  const results = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { runs: [], teams: {}, settings: null };
  const save = () => fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); fs.appendFileSync(OUT + '.log', s + '\n'); };

  // ---- benchmark teams (keep = species the user would keep, like John's cores)
  const set = (sp) => g(dex.mostUsedSet(sp, FMT));
  const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon.map(g);
  const ai = alc.findIndex((m) => m.species === 'Alcremie');
  if (dex.mostUsedSet('Alcremie', FMT)) alc[ai] = { ...set('Alcremie'), species: 'Alcremie' };
  const trSpecies = ['Farigiraf', 'Kingambit', 'Ursaluna', 'Incineroar', 'Torkoal', 'Hatterene', 'Amoonguss', 'Sinistcha', 'Dondozo'].filter((s) => dex.isLegal(s, FMT) && dex.mostUsedSet(s, FMT));
  const realTeam = realTeams(dex, FMT, 20).map((t) => t.pokemon).find((p) => p.length === 6);
  const TEAMS = {
    alc: { name: 'Alcremie + Swampert (realistic Alcremie set)', pokemon: alc, keep: ['Alcremie', 'Swampert'] },
    haw: { name: 'Hawlucha + Excadrill', pokemon: parseTeam(HAWLUCHA_TEAM, FMT).pokemon.map(g), keep: ['Hawlucha', 'Excadrill'] },
    tr: { name: 'Trick Room (Farigiraf)', pokemon: trSpecies.slice(0, 6).map(set), keep: ['Farigiraf'] },
    meta: { name: 'Real Reg M-D team sheet', pokemon: realTeam.map(g), keep: [] },
  };

  // ---- the fixed measurement battery
  const metaTeams = buildMetaTeams(dex, FMT);
  const gaunt = buildGauntlet(dex, FMT, { variety: 'balanced', seed: 9001 });
  const rnd = mulberry(424242);
  const metaBat = []; metaTeams.forEach((_, o) => { for (let k = 0; k < 25; k++) metaBat.push([o, 1 + Math.floor(rnd() * 2 ** 30)]); });
  const allBat = []; gaunt.teams.forEach((_, o) => { for (let k = 0; k < 5; k++) allBat.push([o, 1 + Math.floor(rnd() * 2 ** 30)]); });
  const measure = async (team) => {
    const specs = (opps, bat) => bat.map(([o, seed]) => ({ a: team, b: opps[o].pokemon, format: FMT, seed, log: false,
      orderA: chooseOrder(dex, team, opps[o].pokemon, FMT, null, seed % 5), orderB: chooseOrder(dex, opps[o].pokemon, team, FMT, null, seed % 5) }));
    const pts = (rs) => rs.map((r) => (r.error ? null : r.winner === 1 ? 1 : r.winner === 0 ? 0.5 : 0));
    const m = pts(await pool.run(specs(metaTeams, metaBat)));
    const a = pts(await pool.run(specs(gaunt.teams, allBat)));
    const tiers = {};
    a.forEach((p, k) => { if (p === null) return; const t = gaunt.teams[allBat[k][0]].tier || 'meta'; (tiers[t] ||= []).push(p); });
    const mean = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? (100 * v.reduce((s, x) => s + x, 0)) / v.length : null; };
    return { meta: mean(m), all: mean(a), tiers: Object.fromEntries(Object.entries(tiers).map(([t, v]) => [t, mean(v)])), metaPts: m, allPts: a };
  };

  const S = { generations: Number(env('GENS', '12')), population_size: Number(env('POP', '16')), battles_per_eval: Number(env('BPE', '20')), elite_count: 4 };
  results.settings = { ...S, measure: 'meta 8x25=200, all-tier 40x5=200 (gauntlet seed 9001)', workers: runner.size };
  for (const [k, t] of Object.entries(TEAMS)) if (!results.teams[k]) {
    const m = await measure(t.pokemon);
    results.teams[k] = { name: t.name, species: t.pokemon.map((x) => x.species), keep: t.keep, before: { meta: m.meta, all: m.all, tiers: m.tiers }, metaPts: m.metaPts, allPts: m.allPts };
    log('team', k, t.pokemon.map((x) => `${x.species} @ ${x.item}`), 'before', m.meta, m.all); save();
  }

  const variants = env('BENCH_VARIANTS', 'old,synergy').split(',');
  const teams = env('BENCH_TEAMS', 'alc,haw,tr,meta').split(',');
  const seeds = env('BENCH_SEEDS', '1').split(',').map(Number);
  for (const seed of seeds) for (const tk of teams) for (const vk of variants) {
    const key = `${vk}|${tk}|${seed}|${S.generations}/${S.population_size}/${S.battles_per_eval}`;
    if (results.runs.some((r) => r.key === key)) continue;
    const t = TEAMS[tk]; const V = VARIANTS[vk];
    const req = normalizeRequest({ team: { name: t.name, format_id: FMT, pokemon: t.pokemon }, rules: t.pokemon.map((m) => ({ keep: t.keep.includes(m.species) })), ...S, seed, variety: 'meta' });
    const rules = compileRules(dex, req);
    const t0 = Date.now();
    const evo = new Evolution({ dex, pool, fmt: FMT, original: rules.map((r) => r.orig), rules, star: null, generations: S.generations, population_size: S.population_size,
      battles_per_eval: S.battles_per_eval, elite_count: S.elite_count, seed, gate: async () => true, stopRequested: () => false, report: () => {},
      game_plan: null, variety: env('TRAIN', 'meta'), niche: V.niche || 0, ...V });
    const r = await evo.run();
    const m = await measure(r.best_team);
    const tr = r.best_team.some((x) => (x.moves || []).includes('Trick Room'));
    const row = { key, variant: vk, team: tk, seed, secs: Math.round((Date.now() - t0) / 1000), internal: [r.before_win_rate, r.after_win_rate],
      meta: m.meta, all: m.all, tiers: m.tiers, metaPts: m.metaPts, allPts: m.allPts,
      best: r.best_team.map((x) => `${x.species} @ ${x.item}: ${(x.moves || []).join(' / ')}`),
      hard: r.best_team.reduce((a, x) => a + hardIssues(dex, x, { trickRoom: tr }).length, 0), syn: evo.ops.synStats, sanity: evo.ops.sanityStats ? { checked: evo.ops.sanityStats.checked, repaired: evo.ops.sanityStats.repaired } : null };
    row.final_team = r.best_team;
    // repair isolation: the old variant's own final team with set sanity applied, on the same battery
    if (vk === 'old' && row.hard > 0) {
      const sane = new Operators(dex, FMT, rules, new PyRandom(seed), 80, { sanity: true });
      const fixed = sane._saneTeam(JSON.parse(JSON.stringify(r.best_team)));
      const mr = await measure(fixed);
      row.rep = { meta: mr.meta, all: mr.all, tiers: mr.tiers, metaPts: mr.metaPts, allPts: mr.allPts, repairs: [...sane.repairLog.values()].flat(),
        hard: fixed.reduce((a, x) => a + hardIssues(dex, x, { trickRoom: tr }).length, 0) };
      log('rep', key, 'meta', mr.meta, 'all', mr.all, 'repairs', row.rep.repairs.length, 'hard left', row.rep.hard);
    }
    results.runs.push(row); save();
    log('run', key, row.secs + 's', 'meta', m.meta, 'all', m.all, 'hard', row.hard, r.best_team.map((x) => x.species).join(','));
  }
  runner.close();
}, 24 * 3600 * 1000);
