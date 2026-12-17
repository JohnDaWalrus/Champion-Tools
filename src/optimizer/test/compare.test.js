// Numbers for the Dec 16 Optimizer report (not part of the normal suite: run with COMPARE=1).
import { it } from 'vitest';
import fs from 'node:fs';
import { loadDex } from '../lib/data.js';
import { autofill, autofillLegacy } from '../lib/autofill.js';
import { parsePlan } from '../lib/gameplan.js';
import { parseTeam } from '../lib/showdownText.js';
import { hardIssues } from '../lib/setSanity.js';
import { Operators, compileRules, normalizeRequest } from '../lib/rules.js';
import { PyRandom } from '../lib/pyrandom.js';
import { buildMetaTeams } from '../lib/meta.js';
import { backend, configureBattles, _waitJob } from '../backend.js';
import { nodeRunner } from './nodeBattles.js';
import { ALCREMIE_TEAM, HAWLUCHA_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
const OUT = process.env.COMPARE_OUT || '/tmp/opt-compare.json';
const run = process.env.COMPARE ? it : it.skip;
const g = (m) => ({ ...m, gender: null });
const log = (...a) => { console.log(...a); fs.appendFileSync(OUT + '.log', a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'); };

run('compare', async () => {
  const { dex } = await loadDex();
  configureBattles(nodeRunner);
  const out = { started: new Date().toISOString() };
  const measure = async (teams, labels, variety, n = 10, plan = null) => {
    await backend.setVariety(variety);
    const t0 = Date.now();
    const r = await backend.retest(FMT, teams, labels, n, plan);
    return { secs: Math.round((Date.now() - t0) / 1000), rows: r.results.map((x) => ({ label: x.label, win_rate: x.win_rate, games: x.games, per_tier: (x.per_tier || []).map((t) => [t.tier, t.win_rate, t.games]), worst: x.worst })) };
  };
  const hardCount = (team) => { const tr = team.some((m) => (m.moves || []).includes('Trick Room')); return team.reduce((a, m) => a + hardIssues(dex, m, { trickRoom: tr }).length, 0); };

  // ---- 1. set sanity: legacy operators vs new, same sweep
  if (!process.env.SKIP_SANITY) {
    const teams = [ALCREMIE_TEAM, HAWLUCHA_TEAM].map((t) => parseTeam(t, FMT).pokemon).concat(buildMetaTeams(dex, FMT).slice(0, 6).map((t) => t.pokemon));
    const sweep = (opts) => {
      let sets = 0; let bad = 0; const ex = [];
      teams.forEach((pokemon, ti) => {
        const rules = compileRules(dex, normalizeRequest({ team: { name: 'T', format_id: FMT, pokemon }, rules: [] }));
        const ops = new Operators(dex, FMT, rules, new PyRandom(100 + ti), 80, opts);
        let cur = rules.map((r) => r.orig); const hist = [cur];
        for (let k = 0; k < 60; k++) {
          const child = k % 3 === 2 ? ops.crossover(cur, hist[Math.max(0, hist.length - 3)]) : ops.mutate(cur, 1 + (k % 3));
          const tr = child.some((m) => (m.moves || []).includes('Trick Room'));
          child.forEach((m, i) => { sets++; const h = hardIssues(dex, m, { trickRoom: tr, ref: m.species === rules[i].orig.species ? rules[i].orig : null }); if (h.length) { bad++; if (ex.length < 6) ex.push(`${m.species} @ ${m.item}: ${h[0].text}`); } });
          hist.push(child); cur = child;
        }
      });
      return { sets, with_hard_conflicts: bad, pct: Math.round(1000 * bad / sets) / 10, examples: ex };
    };
    const { synergyModel } = await import('../lib/synergy.js');
    out.sanity = { legacy: sweep({}), new: sweep({ synergy: synergyModel(dex, FMT) }) };
    log('sanity', out.sanity);
  }

  // ---- 2. auto-fill old vs new on 3 partial teams
  if (!process.env.SKIP_FILL) {
    const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon.slice(0, 2);
    const haw = parseTeam(HAWLUCHA_TEAM, FMT).pokemon.filter((m) => ['Hawlucha', 'Excadrill'].includes(m.species));
    const king = [dex.mostUsedSet('Kingambit', FMT)];
    const kingPlan = parsePlan(dex, king, 'Under trick room Kingambit uses Kowtow Cleave', FMT);
    const cases = [['Alcremie + Swampert', alc, null], ['Hawlucha + Excadrill', haw, null], ['Kingambit (Trick Room plan)', king, kingPlan]];
    out.autofill = [];
    for (const [name, start, plan] of cases) {
      const old = autofillLegacy(dex, start, FMT, plan).team.map(g);
      const syn = autofill(dex, start, FMT, plan);
      const t0 = Date.now();
      await backend.setVariety('meta');
      const tested = await backend.autofillTest({ name, format_id: FMT, pokemon: syn.team.map(g), game_plan: plan }, FMT, syn.added, false, 0);
      const testSecs = Math.round((Date.now() - t0) / 1000);
      const teams = [old, syn.team.map(g), tested.team.pokemon];
      const labels = ['old', 'new synergy', 'new + battle check'];
      const mMeta = await measure(teams, labels, 'meta', 10, plan);
      const mBal = await measure(teams, labels, 'balanced', 10, plan);
      const row = { name, picks: { old: old.slice(start.length).map((m) => m.species), synergy: syn.team.slice(start.length).map((m) => m.species), tested: tested.team.pokemon.slice(start.length).map((m) => m.species) },
        battle_check_secs: testSecs, battle_check_battles: tested.battles, meta: mMeta.rows.map((r) => [r.label, r.win_rate, r.games]), balanced: mBal.rows.map((r) => [r.label, r.win_rate, r.games]),
        hard_conflicts: teams.map(hardCount) };
      out.autofill.push(row); log('autofill', row);
    }
  }

  // ---- 3. evolution comparisons on John's Alcremie team, 20 gen / 20 pop / 10 battles, seed 7
  if (!process.env.SKIP_EVO) {
    const team = { name: 'Alcremie', format_id: FMT, pokemon: parseTeam(ALCREMIE_TEAM, FMT).pokemon.map(g), game_plan: null };
    const base = { team, generations: Number(process.env.GENS || 20), population_size: 20, battles_per_eval: 10, seed: 7, rules: team.pokemon.map(() => ({})) };
    const configs = [
      ['old (usage picker, no set checks, meta only)', { species_picker: 'usage', set_sanity: false, variety: 'meta' }],
      ['new (synergy + set checks, meta only)', { variety: 'meta' }],
      ['new, niche Lots (meta only)', { variety: 'meta', niche: 2 }],
      ['new, Balanced opponents', { variety: 'balanced' }],
    ];
    out.evolution = [];
    const bests = [];
    for (const [label, extra] of configs) {
      const t0 = Date.now();
      const job = await backend.startEvolve({ ...base, ...extra });
      const v = await _waitJob(job.id);
      const r = v.result;
      if (!r) { log('evo failed', label, v.error); continue; }
      const row = { label, secs: Math.round((Date.now() - t0) / 1000), before: r.before_win_rate, after: r.after_win_rate, gain: r.gain, validation_games: r.validation_games, battles: r.battles,
        team: r.best_team.map((m) => `${m.species} @ ${m.item}`), hard_conflicts: hardCount(r.best_team), niche_report: r.niche_report ? r.niche_report.text : null,
        per_tier: r.per_tier ? r.per_tier.map((t) => [t.tier, t.before, t.after, t.games]) : null, worst: r.worst_matchups, set_checks: r.set_checks };
      out.evolution.push(row); bests.push(r.best_team); log('evolution', row);
    }
    // the four evolved teams + the original on the same fixed battles, meta-only and balanced (per tier)
    const labels = ['original', ...out.evolution.map((e) => e.label)];
    const teams = [team.pokemon, ...bests];
    // retest takes at most 4 teams at a time
    const both = async (variety) => { const a = await measure(teams.slice(0, 3), labels.slice(0, 3), variety, 10); const b = await measure(teams.slice(3), labels.slice(3), variety, 10); return [...a.rows, ...b.rows]; };
    out.evolution_cross = { meta: await both('meta'), balanced: await both('balanced') };
    log('cross', out.evolution_cross);
  }
  out.finished = new Date().toISOString();
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
}, 6 * 3600 * 1000);
