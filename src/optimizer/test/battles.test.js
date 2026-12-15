// Real Showdown battles through the same runner the browser workers use (battle/runner.js + the shared Showdown bundle):
// Decorate targets the partner, Mega Evolution happens, and both of John's game plans execute (ports of the desktop
// pytest battle tests test_gameplan.py / test_battles.py / test_round4.py).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { loadDex } from '../lib/data.js';
import { parsePlan, battlePlan, orderRequirements, planStats } from '../lib/gameplan.js';
import { buildMetaTeams } from '../lib/meta.js';
import { chooseOrder } from '../lib/bring.js';
import { BattlePool } from '../lib/battlePool.js';
import { nodeRunner } from './nodeBattles.js';
import { ALCREMIE_PLAN, HAWLUCHA_PLAN } from './teams.js';

const FMT = 'vgc_regmd';
const A = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../__fixtures__/analysis.json'), 'utf8'));
const VIDEO = A['video:doubles'].team;
const HAW = A['hawlucha:doubles'].team;
let dex; let pool;
beforeAll(async () => { dex = (await loadDex()).dex; const r = nodeRunner(); pool = new BattlePool(r.runChunk, 1); });

async function planBattles(team, plan, n, seed0 = 4000) {
  const bp = battlePlan(plan, dex); const req = orderRequirements(plan, team, dex); const metas = buildMetaTeams(dex, FMT);
  const specs = Array.from({ length: n }, (_, i) => {
    const opp = metas[i % metas.length].pokemon;
    return { a: team, b: opp, format: FMT, seed: seed0 + i, planA: bp, raw: true, orderA: chooseOrder(dex, team, opp, FMT, null, 0, null, req), orderB: chooseOrder(dex, opp, team, FMT) };
  });
  const res = await pool.run(specs);
  expect(res.filter((r) => r.error)).toEqual([]);
  return res;
}

describe('real battles (Node, worker runner code)', () => {
  it('brings four, the star always plays, Mega Evolves, different seeds differ', async () => {
    const opp = buildMetaTeams(dex, FMT)[0].pokemon;
    const oa = chooseOrder(dex, VIDEO, opp, FMT, 5); const ob = chooseOrder(dex, opp, VIDEO, FMT);
    const res = await pool.run(Array.from({ length: 12 }, (_, i) => ({ a: VIDEO, b: opp, format: FMT, seed: 1000 + i, orderA: oa, orderB: ob, log: i === 0, raw: true })));
    expect(res.filter((r) => r.error)).toEqual([]);
    expect(new Set(res.map((r) => `${r.winner}/${r.turns}`)).size).toBeGreaterThan(1);
    let megas = 0;
    for (const r of res) {
      const brought = r.tel.p1.brought;
      expect(brought.length).toBeLessThanOrEqual(4);
      expect(brought).toContain('Charizard-Mega-Y');
      if (r.raw.some((l) => l.startsWith('|-mega|p1'))) megas++;
    }
    expect(res[0].log.join('\n')).toMatch(/Mega Evolved/);
    console.log('mega', JSON.stringify({ battles: res.length, battles_with_p1_mega: megas }));
    expect(megas).toBeGreaterThanOrEqual(10);
  });

  it("John's Alcremie plan: Decorate goes to Swampert while it Protects (turn 1)", async () => {
    const plan = parsePlan(dex, VIDEO, ALCREMIE_PLAN, FMT);
    const res = await planBattles(VIDEO, plan, 24);
    let both = 0; let decorates = 0; let decoratePartner = 0;
    for (const r of res) {
      const raw = r.raw;
      for (const ln of raw) if (ln.startsWith('|move|p1') && ln.includes('|Decorate|')) { decorates++; if (ln.split('|')[4].startsWith('p1')) decoratePartner++; }
      const i1 = raw.indexOf('|turn|1'); const i2 = raw.indexOf('|turn|2');
      const t1 = raw.slice(i1, i2 > 0 ? i2 : undefined);
      const dec = t1.filter((l) => l.startsWith('|move|') && l.includes('|Decorate|'));
      const pro = t1.filter((l) => l.startsWith('|move|') && l.includes('|Protect|') && l.includes(': M2|'));
      if (dec.length && pro.length) { both++; expect(dec[0].split('|')[4]).toMatch(/: M2/); }
    }
    const st = planStats(res, plan);
    console.log('alcremie', JSON.stringify({ battles: res.length, turn1_both: both, decorates, decorate_on_partner: decoratePartner, executed_pct: st.executed_pct, chosen: st.rules.map((x) => x.chosen_pct) }));
    expect(decoratePartner).toBe(decorates);
    expect(st.rules[0].chosen_pct).toBe(100);
    expect(st.rules[1].chosen_pct).toBe(100);
    expect(both).toBeGreaterThanOrEqual(12);
    expect(st.executed_pct).toBeGreaterThanOrEqual(50);
  });

  it("John's Hawlucha plan: Mega, Entrainment gives Excadrill No Guard, OHKO moves never miss", async () => {
    const plan = parsePlan(dex, HAW, HAWLUCHA_PLAN, FMT);
    const res = await planBattles(HAW, plan, 24);
    let transfers = 0; let hits = 0; let attempts = 0; let megas = 0;
    for (const r of res) {
      let noGuard = false;
      if (r.raw.some((l) => l.startsWith('|-mega|p1') && l.includes('Hawlucha'))) megas++;
      for (const ln of r.raw) {
        const p = ln.split('|');
        if (ln.startsWith('|-ability|p1') && (ln + '|').includes(': M2|') && ln.includes('No Guard') && ln.includes('Entrainment')) { noGuard = true; transfers++; }
        if ((ln.startsWith('|switch|p1') || ln.startsWith('|drag|p1')) && ln.includes(': M2|')) noGuard = false;
        if (ln.startsWith('|move|p1') && p[2].endsWith(': M2') && ['Fissure', 'Horn Drill'].includes(p[3]) && noGuard) { attempts++; if (!ln.includes('[miss]')) hits++; }
      }
    }
    const st = planStats(res, plan);
    console.log('hawlucha', JSON.stringify({ battles: res.length, megas, no_guard_transfers: transfers, ohko_attempts_with_no_guard: attempts, hits, executed_pct: st.executed_pct, mega_landed_pct: st.rules[0].landed_pct }));
    expect(transfers).toBeGreaterThanOrEqual(18);
    expect(attempts).toBeGreaterThanOrEqual(10);
    expect(hits).toBe(attempts);
    expect(st.rules[0].landed_pct).toBeGreaterThanOrEqual(90);
  });
});
