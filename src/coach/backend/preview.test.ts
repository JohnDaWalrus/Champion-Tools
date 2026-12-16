// Team Preview recommender: candidates + real in-process Showdown simulations (sim/preview.js previewBatch).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseTeam } from './showdownFormat';
import {
  teamPreview, opponentOptions, scoreCombos, selectCombos, allCombos, resolveSpecies, plannedSimulations, estimatePreviewTime,
  aliveSchedule, PREVIEW_BUDGETS, type TeamPreviewResult,
} from './preview';
import { previewBatch } from '../sim/preview.js';
import { getRegulation, dexFor } from '../sim/ps.js';
import regs from '../sim/regulations.json';
import { makePoolRunBatch } from './preview';
import { nodePool } from '../test/nodeSim';

const REG = 'champions-vgc-2026-regmd';
const SINGLES = (regs as any).regulations.find((r: any) => r.gameType === 'singles' && /regmd/.test(r.id)).id as string;
const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const T1 = parseTeam(read('../sim/test/teams/team1.txt')).sets;
const T2 = parseTeam(read('../sim/test/teams/team2.txt')).sets;
const runBatch = async (body: any) => previewBatch(body);

function alcremieTeam() {
  const sets = parseTeam(read('../../../tools/optimizer/alcremie_team.txt')).sets;
  const dex = dexFor(getRegulation(REG));
  for (const s of sets) {
    if (!s.nature) s.nature = 'Hardy';
    if (!s.ability) s.ability = Object.values(dex.species.get(s.species).abilities)[0];
  }
  return sets;
}

function checkResult(res: TeamPreviewResult, mySets: any[], oppSets: any[], bring: number, nLead: number) {
  expect(res.status).toBe('completed');
  expect(res.partial).toBe(false);
  expect(res.ranking.length).toBeGreaterThan(2);
  const top = res.top!;
  expect(top.bring.length).toBe(bring);
  expect(top.lead.length).toBe(nLead);
  expect(top.back.length).toBe(bring - nLead);
  expect(new Set(top.bring).size).toBe(bring);
  expect(top.bring).toEqual([...top.lead, ...top.back]);
  for (const i of top.bring) expect(i >= 0 && i < mySets.length).toBe(true);
  expect(res.alternatives.length).toBe(2);
  let sims = 0;
  for (const p of res.ranking) {
    expect(new Set(p.bring).size).toBe(p.bring.length);
    expect(p.completed).toBeGreaterThan(0);
    expect(p.completed + p.truncated + p.errors).toBe(p.simulations);
    expect(p.wins + p.ties + p.losses).toBe(p.completed);
    expect(p.vsOpp.reduce((a, v) => a + v.completed, 0)).toBe(p.completed);
    expect(p.vsOpp.reduce((a, v) => a + v.simulations, 0)).toBe(p.simulations);
    for (const v of p.vsOpp) if (v.completed) expect(Math.abs(v.winRate! - (v.wins + 0.5 * v.ties) / v.completed)).toBeLessThan(1e-12);
    // combined win rate = weight-averaged per-option measured rates
    const w = p.vsOpp.filter((v) => v.completed).reduce((a, v) => a + v.weight, 0);
    const mix = p.vsOpp.filter((v) => v.completed).reduce((a, v) => a + (v.weight / w) * v.winRate!, 0);
    expect(Math.abs(p.winRate! - mix)).toBeLessThan(1e-9);
    expect(p.ci95!.low <= p.winRate! && p.winRate! <= p.ci95!.high).toBe(true);
    sims += p.simulations;
    expect(p.reason.length).toBeGreaterThan(10);
  }
  expect(sims).toBe(res.totals.simulations);
  expect(res.totals.simulations).toBe(res.totals.plannedSimulations);
  // sorted: full-budget survivors by win rate, then eliminated ones by win rate
  const groups = [res.ranking.filter((p) => !p.eliminated), res.ranking.filter((p) => p.eliminated)];
  expect(res.ranking.findIndex((p) => p.eliminated) === -1 || res.ranking.slice(res.ranking.findIndex((p) => p.eliminated)).every((p) => p.eliminated)).toBe(true);
  for (const g of groups) for (let i = 1; i < g.length; i++) expect(g[i - 1].winRate!).toBeGreaterThanOrEqual(g[i].winRate!);
  // feared leads are the top pick's lowest measured win rates
  expect(res.feared.length).toBeGreaterThan(0);
  const minRate = Math.min(...top.vsOpp.filter((v) => v.winRate !== null).map((v) => v.winRate!));
  expect(res.feared[0].winRate).toBe(minRate);
  expect(res.feared[0].oppLead.length).toBe(nLead);
  // reasons quote real species / moves of the two teams
  const species = new Set([...mySets, ...oppSets].map((s) => s.species));
  for (const p of [top, ...res.alternatives]) {
    expect([...species].some((sp) => p.reason.includes(sp))).toBe(true);
    for (const m of p.reason.matchAll(/([A-Za-z-]+)'s ([A-Za-z -]+?) is super effective on ([A-Za-z-]+)/g)) {
      const set = mySets.find((s) => s.species === m[1]);
      expect(set, m[0]).toBeTruthy();
      expect(set.moves).toContain(m[2]);
      expect(oppSets.some((s) => s.species === m[3])).toBe(true);
    }
    for (const m of p.reason.matchAll(/Fake Out from ([A-Za-z-]+)/g)) expect(mySets.find((s) => s.species === m[1]).moves).toContain('Fake Out');
    for (const m of p.reason.matchAll(/Tailwind from ([A-Za-z-]+)/g)) expect(mySets.find((s) => s.species === m[1]).moves).toContain('Tailwind');
    for (const m of p.reason.matchAll(/Intimidate from ([A-Za-z-]+)/g)) expect(mySets.find((s) => s.species === m[1]).ability).toBe('Intimidate');
  }
}

describe('team preview: candidates (heuristics only pick what gets simulated)', () => {
  let facts: any;
  beforeAll(() => { facts = previewBatch({ op: 'facts', regulationId: REG, mySets: T1, oppSets: T2 }); });
  it('facts come from Pokédex data', () => {
    const zard = facts.mine.find((m: any) => m.species === 'Charizard');
    expect(zard.mega).toBe('Charizard-Mega-Y');
    expect(zard.ability).toBe('Drought');
    const chomp = facts.mine.find((m: any) => m.species === 'Garchomp');
    expect(chomp.effSpeed).toBe(Math.floor(chomp.stats.spe * 1.5)); // Choice Scarf
    const rotom = facts.opp.findIndex((m: any) => m.species === 'Rotom-Wash');
    const ci = facts.mine.findIndex((m: any) => m.species === 'Garchomp');
    expect(facts.myDmg[ci][rotom].move).not.toBe('Earthquake'); // Levitate
  });
  it('enumerates 90 doubles combos, K distinct weighted opponent leads, and keeps the planned lead', () => {
    expect(allCombos({ ...facts, bringSize: 4, nActive: 2 }).length).toBe(90);
    const opp = opponentOptions(facts, 3);
    expect(opp.length).toBe(3);
    expect(new Set(opp.map((o) => [...o.lead].sort().join())).size).toBe(3);
    expect(Math.abs(opp.reduce((a, o) => a + o.weight, 0) - 1)).toBeLessThan(1e-9);
    const scored = scoreCombos(facts, opp);
    const L = resolveSpecies(T1, ['Sinistcha', 'Whimsicott']).indices;
    const planned = { ...scored.find((c) => [...c.lead].sort().join() === [...L].sort().join())!, planned: true };
    const sel = selectCombos(scored, 12, facts, { planned, coverage: 4 });
    expect(sel.length).toBe(12);
    expect(sel[0].planned).toBe(true);
    expect(new Set(sel.map((c) => `${c.bring}|${[...c.lead].sort()}`)).size).toBe(12);
  });
  it('time estimates follow the halving schedule', () => {
    expect(aliveSchedule(12, PREVIEW_BUDGETS.quick)).toEqual([12, 6]);
    expect(plannedSimulations('quick')).toBe(12 * 3 * 8 + 6 * 3 * 8);
    expect(plannedSimulations('thorough')).toBe(30 * 6 * 16 + 15 * 6 * 16 + 8 * 6 * 32);
    const e = estimatePreviewTime({ mode: 'quick', simsPerSec: 43.2 });
    expect(e.seconds).toBe(10);
    expect(e.measured).toBe(true);
  });
});

describe('team preview: simulated recommendation', () => {
  let res: TeamPreviewResult;
  const progress: any[] = [];
  beforeAll(async () => {
    res = await teamPreview({ mySets: T1, oppSets: T2, regulationId: REG, mode: 'quick', plan: { lead: ['Incineroar', 'Garchomp'] }, runBatch, onProgress: (p) => progress.push(p), seed: 7 });
    console.log('[preview quick team1 vs team2]', JSON.stringify({
      top: [res.top!.leadSpecies, res.top!.backSpecies, res.top!.winRate, res.top!.reason],
      alts: res.alternatives.map((p) => [p.leadSpecies, p.backSpecies, p.winRate]),
      feared: res.feared.map((f) => [f.oppLeadSpecies, f.winRate]), totals: res.totals,
    }));
  }, 180000);

  it('ranks real simulated combos (doubles: bring 4, lead 2)', () => checkResult(res, T1, T2, 4, 2));
  it('reports the planned lead with stats and rank', () => {
    const p: any = res.planned;
    expect(p).toBeTruthy();
    expect(res.plannedError).toBeNull();
    expect(p.leadSpecies).toEqual(['Incineroar', 'Garchomp']);
    expect(p.completed).toBeGreaterThan(0);
    expect(p.planned).toBe(true);
    expect(p.eliminated).toBe(false); // the plan is never dropped by successive halving
    expect(p.rank).toBeGreaterThanOrEqual(1);
    expect(p.seedsPerOpponent).toBe(16);
  });
  it('progress is monotonic and ends at the planned total', () => {
    const sim = progress.filter((p) => p.phase === 'simulating');
    for (let i = 1; i < sim.length; i++) expect(sim[i].done).toBeGreaterThanOrEqual(sim[i - 1].done);
    const last = progress[progress.length - 1];
    expect(last.phase).toBe('done');
    expect(last.done).toBe(last.planned);
  });
  it('alternative picks carry a paired comparison against the top pick (same seeds)', () => {
    for (const p of res.alternatives) expect(p.pairedVsTop!.n).toBeGreaterThan(0);
  });
});

describe('team preview: cancellation, singles, the Alcremie plan', () => {
  it('cancellation stops early with partial results flagged', async () => {
    const ac = new AbortController();
    let batches = 0;
    const res = await teamPreview({ mySets: T1, oppSets: T2, regulationId: REG, mode: 'quick', runBatch: async (b) => { if (b.op !== 'facts' && ++batches >= 3) ac.abort(); return previewBatch(b); }, signal: ac.signal, concurrency: 1 });
    expect(res.status).toBe('cancelled');
    expect(res.partial).toBe(true);
    expect(res.totals.simulations).toBeLessThan(res.totals.plannedSimulations);
    expect(res.totals.simulations).toBe(3 * 8);
    expect(res.warnings.some((w) => /partial/.test(w))).toBe(true);
  });

  it(`singles (${SINGLES}): bring 3, lead 1`, async () => {
    const res = await teamPreview({ mySets: T1, oppSets: T2, regulationId: SINGLES, mode: 'quick', runBatch, plan: { lead: ['Garchomp'] } });
    expect(res.gameType).toBe('singles');
    checkResult(res, T1, T2, 3, 1);
    expect((res.planned as any).leadSpecies).toEqual(['Garchomp']);
  }, 180000);

  it('Alcremie + Swampert planned lead vs team2', async () => {
    const mine = alcremieTeam();
    const res = await teamPreview({ mySets: mine, oppSets: T2, regulationId: REG, mode: 'quick', runBatch, plan: { lead: ['Alcremie', 'Swampert'] } });
    checkResult(res, mine, T2, 4, 2);
    const p: any = res.planned;
    expect(res.plannedError).toBeNull();
    expect(p.leadSpecies).toEqual(['Alcremie', 'Swampert']);
    expect(p.completed).toBe(p.simulations);
    console.log('[preview alcremie]', JSON.stringify({ top: [res.top!.leadSpecies, res.top!.backSpecies, res.top!.winRate], planned: [p.rank, p.winRate, p.ci95, p.reason], feared: res.feared.map((f) => [f.oppLeadSpecies, f.winRate]) }));
  }, 180000);

  it('a plan naming a Pokémon that is not on the team is reported, not invented', async () => {
    const res = await teamPreview({ mySets: T1, oppSets: T2, regulationId: REG, mode: 'quick', runBatch, plan: { lead: ['Pikachu', 'Garchomp'] }, settings: { combos: 3, rounds: [2], minKeep: 3, oppK: 1 } });
    expect(res.planned).toBeNull();
    expect(res.plannedError).toMatch(/Pikachu/);
    expect(res.top).toBeTruthy();
  }, 60000);

  it('runs on the real worker pool (parallel Node workers) through makePoolRunBatch', async () => {
    const pool: any = await nodePool({ size: 2 });
    const { runBatch: rb, dispose } = makePoolRunBatch(pool, async (b) => previewBatch(b));
    try {
      const res = await teamPreview({ mySets: T1, oppSets: T2, regulationId: REG, mode: 'quick', runBatch: rb, concurrency: 2, settings: { combos: 4, oppK: 2, rounds: [4], minKeep: 4, coverage: 1 } });
      expect(res.status).toBe('completed');
      expect(res.totals.simulations).toBe(4 * 2 * 4);
      expect(res.totals.completed + res.totals.truncated + res.totals.errors).toBe(res.totals.simulations);
      expect(res.totals.errors).toBe(0);
      // same seeds as in-process -> identical outcomes
      const local = await teamPreview({ mySets: T1, oppSets: T2, regulationId: REG, mode: 'quick', runBatch, settings: { combos: 4, oppK: 2, rounds: [4], minKeep: 4, coverage: 1 } });
      expect(res.ranking.map((p) => [p.bring, p.wins, p.losses])).toEqual(local.ranking.map((p) => [p.bring, p.wins, p.losses]));
    } finally { dispose(); await pool.close(); }
  }, 120000);
});
