// Loaded by the Playwright scripts through the Vite dev server (import('/src/optimizer/test/browserHarness.js')):
// real battles in the browser's Web Worker pool (battle.worker.ts), the same path the app uses.
import { WorkerPool } from '../../shared/pool';
import { loadDex } from '../lib/data.js';
import { parsePlan, battlePlan, orderRequirements, planStats } from '../lib/gameplan.js';
import { buildMetaTeams } from '../lib/meta.js';
import { chooseOrder } from '../lib/bring.js';
import { BattlePool } from '../lib/battlePool.js';
import { parseTeam } from '../lib/showdownText.js';
import { monFromSet } from '../lib/rules.js';
import { ALCREMIE_PLAN, HAWLUCHA_PLAN } from './teams.js';
import fixtures from '../__fixtures__/analysis.json';

const FMT = 'vgc_regmd';
export const VIDEO = fixtures['video:doubles'].team;
export const HAW = fixtures['hawlucha:doubles'].team;

export function makePool(size) {
  const wp = new WorkerPool(() => new Worker(new URL('../battle.worker.ts', import.meta.url), { type: 'module' }), size);
  const bp = new BattlePool(async (specs) => (await wp.run({ op: 'battles', battles: specs })).results, wp.size);
  bp.wp = wp;
  return bp;
}

export async function battleChecks(size = 2) {
  const { dex } = await loadDex();
  const pool = makePool(size);
  const metas = buildMetaTeams(dex, FMT);
  const out = { workers: pool.size };
  // Mega + bring
  const opp = metas[0].pokemon;
  let res = await pool.run(Array.from({ length: 12 }, (_, i) => ({ a: VIDEO, b: opp, format: FMT, seed: 1000 + i, orderA: chooseOrder(dex, VIDEO, opp, FMT, 5), orderB: chooseOrder(dex, opp, VIDEO, FMT), raw: true, log: i === 0 })));
  out.mega = { battles: res.length, errors: res.filter((r) => r.error).length, with_mega: res.filter((r) => r.raw.some((l) => l.startsWith('|-mega|p1'))).length,
    star_brought: res.filter((r) => r.tel.p1.brought.includes('Charizard-Mega-Y')).length, log_mentions_mega: /Mega Evolved/.test(res[0].log.join('\n')) };
  const planRun = async (team, text) => {
    const plan = parsePlan(dex, team, text, FMT); const bp = battlePlan(plan, dex); const req = orderRequirements(plan, team, dex);
    const r = await pool.run(Array.from({ length: 24 }, (_, i) => { const o = metas[i % metas.length].pokemon; return { a: team, b: o, format: FMT, seed: 4000 + i, planA: bp, raw: true, orderA: chooseOrder(dex, team, o, FMT, null, 0, null, req), orderB: chooseOrder(dex, o, team, FMT) }; }));
    return { plan, r, st: planStats(r, plan) };
  };
  let { r, st } = await planRun(VIDEO, ALCREMIE_PLAN);
  let dec = 0; let decP = 0; let both = 0;
  for (const x of r) {
    for (const l of x.raw) if (l.startsWith('|move|p1') && l.includes('|Decorate|')) { dec++; if (l.split('|')[4].startsWith('p1') && l.split('|')[4].includes(': M2')) decP++; }
    const i1 = x.raw.indexOf('|turn|1'); const i2 = x.raw.indexOf('|turn|2'); const t1 = x.raw.slice(i1, i2 > 0 ? i2 : undefined);
    if (t1.some((l) => l.startsWith('|move|') && l.includes('|Decorate|')) && t1.some((l) => l.startsWith('|move|') && l.includes('|Protect|') && l.includes(': M2|'))) both++;
  }
  out.alcremie = { battles: r.length, errors: r.filter((x) => x.error).length, decorates: dec, decorate_on_swampert: decP, turn1_decorate_and_protect: both, executed_pct: st.executed_pct, chosen: st.rules.map((x) => x.chosen_pct) };
  ({ r, st } = await planRun(HAW, HAWLUCHA_PLAN));
  let tr = 0; let att = 0; let hits = 0; let megas = 0;
  for (const x of r) {
    let ng = false;
    if (x.raw.some((l) => l.startsWith('|-mega|p1') && l.includes('Hawlucha'))) megas++;
    for (const l of x.raw) {
      const p = l.split('|');
      if (l.startsWith('|-ability|p1') && (l + '|').includes(': M2|') && l.includes('No Guard') && l.includes('Entrainment')) { ng = true; tr++; }
      if ((l.startsWith('|switch|p1') || l.startsWith('|drag|p1')) && l.includes(': M2|')) ng = false;
      if (l.startsWith('|move|p1') && p[2].endsWith(': M2') && ['Fissure', 'Horn Drill'].includes(p[3]) && ng) { att++; if (!l.includes('[miss]')) hits++; }
    }
  }
  out.hawlucha = { battles: r.length, errors: r.filter((x) => x.error).length, megas, no_guard_transfers: tr, ohko_attempts: att, ohko_hits: hits, executed_pct: st.executed_pct, mega_landed_pct: st.rules[0].landed_pct };
  pool.wp.terminate();
  return out;
}

/** Perf: n battles (VIDEO team vs the 8 meta teams, seeds 5000+i, no logs) with `size` workers; warm-up first. */
export async function perf(n = 96, size = 2) {
  const { dex } = await loadDex();
  const metas = buildMetaTeams(dex, FMT);
  const specs = (base) => Array.from({ length: n }, (_, i) => { const o = metas[i % metas.length].pokemon; return { a: VIDEO, b: o, format: FMT, seed: base + i, orderA: chooseOrder(dex, VIDEO, o, FMT), orderB: chooseOrder(dex, o, VIDEO, FMT) }; });
  const pool = makePool(size);
  await pool.run(specs(90000).slice(0, size * 4));
  const t0 = performance.now();
  const r = await pool.run(specs(5000));
  const s = (performance.now() - t0) / 1000;
  pool.wp.terminate();
  return { battles: n, workers: pool.size, seconds: +s.toFixed(2), battles_per_second: +(n / s).toFixed(2), errors: r.filter((x) => x.error).length, specs: specs(5000) };
}
export { parseTeam, monFromSet };
