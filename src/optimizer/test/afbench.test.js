// Auto-fill benchmark: old "often paired on the ladder" picks vs new fit picks (alone and with the battle check), on the
// fixed measurement battery (benchCommon.js). Not part of the normal suite: run with AFBENCH=1.
import { it } from 'vitest';
import fs from 'node:fs';
import { loadDex } from '../lib/data.js';
import { autofill, autofillLegacy } from '../lib/autofill.js';
import { parsePlan } from '../lib/gameplan.js';
import { parseTeam } from '../lib/showdownText.js';
import { battlePlan, orderRequirements } from '../lib/gameplan.js';
import { hardIssues } from '../lib/setSanity.js';
import { backend, configureBattles } from '../backend.js';
import { BattlePool } from '../lib/battlePool.js';
import { ALCREMIE_TEAM, HAWLUCHA_TEAM } from './teams.js';
import { FMT, g, makeMeasure, paired } from './benchCommon.js';

const OUT = process.env.AFBENCH_OUT || '/tmp/afbench.json';
const run = process.env.AFBENCH ? it : it.skip;

run('autofill bench', async () => {
  const { dex } = await loadDex();
  const { workerRunner } = await import('../../../tools/optimizer/bench/workers.mjs');
  const factory = workerRunner(Number(process.env.WORKERS || '2'));
  configureBattles(factory);
  const r0 = factory();
  const pool = new BattlePool(r0.runChunk, r0.size, { version: 'bench' });
  const { measure } = makeMeasure(dex, pool);
  const res = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { cases: [] };
  const save = () => fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
  const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); fs.appendFileSync(OUT + '.log', s + '\n'); };
  await backend.setVariety(process.env.CHECK_VARIETY || 'meta');

  const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon.map(g);
  const ai = alc.findIndex((m) => m.species === 'Alcremie'); alc[ai] = { ...g(dex.mostUsedSet('Alcremie', FMT)), species: 'Alcremie' };
  const haw = parseTeam(HAWLUCHA_TEAM, FMT).pokemon.map(g);
  const set = (sp) => g(dex.mostUsedSet(sp, FMT));
  const king = [set('Kingambit')];
  const cases = [
    ['Alcremie + Swampert', alc.filter((m) => ['Alcremie', 'Swampert'].includes(m.species)), null],
    ['Hawlucha + Excadrill', haw.filter((m) => ['Hawlucha', 'Excadrill'].includes(m.species)), null],
    ['Kingambit (Trick Room plan)', king, 'Under trick room Kingambit uses Kowtow Cleave'],
    ['Sneasler + Rillaboom', [set('Sneasler'), set('Rillaboom')], null],
    ['Charizard + Whimsicott', [set('Charizard'), set('Whimsicott')], null],
  ];
  for (const [name, start, planText] of cases) {
    if (res.cases.some((c) => c.name === name)) continue;
    const plan = planText ? parsePlan(dex, start, planText, FMT) : null;
    const old = autofillLegacy(dex, start, FMT, plan).team.map(g);
    const syn = autofill(dex, start, FMT, plan);
    const t0 = Date.now();
    const tested = await backend.autofillTest({ name, format_id: FMT, pokemon: syn.team.map(g), game_plan: plan }, FMT, syn.added, false, 0);
    const secs = Math.round((Date.now() - t0) / 1000);
    const P = (team) => (plan ? { ai: battlePlan(plan, dex), req: orderRequirements(plan, team, dex) } : null);
    const teams = { old, synergy: syn.team.map(g), checked: tested.team.pokemon.map(g) };
    const m = {}; for (const [k, t] of Object.entries(teams)) m[k] = await measure(t, P(t));
    const row = { name, picks: Object.fromEntries(Object.entries(teams).map(([k, t]) => [k, t.slice(start.length).map((x) => x.species)])),
      check_secs: secs, check_battles: tested.battles,
      meta: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.meta])), all: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.all])),
      pts: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { meta: v.metaPts, all: v.allPts }])),
      diff_checked_vs_old: { meta: paired(m.checked.metaPts, m.old.metaPts), all: paired(m.checked.allPts, m.old.allPts) },
      hard: Object.fromEntries(Object.entries(teams).map(([k, t]) => [k, t.reduce((a, x) => a + hardIssues(dex, x, { trickRoom: !!plan }).length, 0)])) };
    res.cases.push(row); save();
    log('case', name, 'picks', row.picks, 'meta', row.meta, 'all', row.all, 'check', secs + 's');
  }
  r0.close();
}, 12 * 3600 * 1000);
