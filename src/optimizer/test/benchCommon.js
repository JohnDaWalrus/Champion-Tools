// Shared fixed measurement battery for the Optimizer benchmarks (bench.test.js, afbench.test.js).
//   meta-only: the 8 core meta teams x 25 battles = 200;  all-tier: the 40-team Balanced gauntlet (seed 9001) x 5 = 200.
// Seeds come from their own generator, so they never overlap the evolution / auto-fill check battles.
import { buildMetaTeams } from '../lib/meta.js';
import { buildGauntlet } from '../lib/gauntlet.js';
import { chooseOrder } from '../lib/bring.js';

export const FMT = 'vgc_regmd';
export const g = (m) => ({ ...m, gender: null });
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function makeMeasure(dex, pool) {
  const metaTeams = buildMetaTeams(dex, FMT);
  const gaunt = buildGauntlet(dex, FMT, { variety: 'balanced', seed: 9001 });
  const rnd = mulberry(424242);
  const metaBat = []; metaTeams.forEach((_, o) => { for (let k = 0; k < 25; k++) metaBat.push([o, 1 + Math.floor(rnd() * 2 ** 30)]); });
  const allBat = []; gaunt.teams.forEach((_, o) => { for (let k = 0; k < 5; k++) allBat.push([o, 1 + Math.floor(rnd() * 2 ** 30)]); });
  const specs = (team, opps, bat, plan) => bat.map(([o, seed]) => {
    const s = { a: team, b: opps[o].pokemon, format: FMT, seed, log: false,
      orderA: chooseOrder(dex, team, opps[o].pokemon, FMT, null, seed % 5, null, plan ? plan.req : null), orderB: chooseOrder(dex, opps[o].pokemon, team, FMT, null, seed % 5) };
    if (plan) s.planA = plan.ai;
    return s;
  });
  const pts = (rs) => rs.map((r) => (r.error ? null : r.winner === 1 ? 1 : r.winner === 0 ? 0.5 : 0));
  const mean = (xs) => { const v = xs.filter((x) => x !== null); return v.length ? (100 * v.reduce((s, x) => s + x, 0)) / v.length : null; };
  async function measure(team, plan = null) {
    const m = pts(await pool.run(specs(team, metaTeams, metaBat, plan)));
    const a = pts(await pool.run(specs(team, gaunt.teams, allBat, plan)));
    const tiers = {};
    a.forEach((p, k) => { if (p === null) return; const t = gaunt.teams[allBat[k][0]].tier || 'meta'; (tiers[t] ||= []).push(p); });
    return { meta: mean(m), all: mean(a), tiers: Object.fromEntries(Object.entries(tiers).map(([t, v]) => [t, mean(v)])), metaPts: m, allPts: a };
  }
  return { measure, metaTeams, gaunt };
}

/** Paired difference of two point lists on the same battles: mean (pts) and standard error. */
export function paired(a, b) {
  const d = []; for (let i = 0; i < a.length; i++) if (a[i] !== null && b[i] !== null) d.push(100 * (a[i] - b[i]));
  const n = d.length; const m = d.reduce((s, x) => s + x, 0) / n;
  const v = d.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1);
  return { diff: m, se: Math.sqrt(v / n), n };
}
