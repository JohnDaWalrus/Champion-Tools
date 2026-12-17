// Opponent gauntlet: every tier is built, every generated set is sane, the battle list follows the mix, re-sampling
// changes variants / niche teams but not the core meta, and the virtual backend reports win rates per tier.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { buildGauntlet, stratifiedBattery, tierRates, VARIETY } from '../lib/gauntlet.js';
import { hardIssues } from '../lib/setSanity.js';
import { validateTeam } from '../lib/changes.js';
import { PyRandom } from '../lib/pyrandom.js';
import { toId } from '../lib/util.js';
import { backend, configureBattles } from '../backend.js';
import { nodeRunner } from './nodeBattles.js';
import { parseTeam } from '../lib/showdownText.js';
import { ALCREMIE_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
let dex;
beforeAll(async () => { dex = (await loadDex()).dex; });

describe('gauntlet', () => {
  it('Meta only = the 8 core meta teams; Balanced has every tier with coherent, legal teams', () => {
    expect(buildGauntlet(dex, FMT, { variety: 'meta' }).teams.every((t) => t.tier === 'meta')).toBe(true);
    const g = buildGauntlet(dex, FMT, { variety: 'balanced', seed: 11 });
    expect(g.tiers.map((t) => t.tier)).toEqual(['meta', 'real', 'variants', 'archetypes', 'niche']);
    expect(g.tiers.reduce((a, t) => a + t.weight, 0)).toBeCloseTo(1, 5);
    expect(Math.max(...g.tiers.map((t) => t.weight))).toBe(g.mix.meta);
    const names = g.teams.filter((t) => t.tier === 'archetypes').map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['Trick Room', 'Rain', 'Sun', 'Sand', 'Snow', 'Tailwind offense', 'Psychic Terrain']));
    const tr = g.teams.find((t) => t.name === 'Trick Room');
    expect(tr.pokemon.some((m) => m.moves.includes('Trick Room'))).toBe(true);
    expect(g.teams.find((t) => t.name === 'Rain').pokemon.some((m) => toId(m.ability) === 'drizzle')).toBe(true);
    for (const t of g.teams) {
      expect(t.pokemon.length, t.name).toBeGreaterThanOrEqual(4);
      const trick = t.pokemon.some((m) => (m.moves || []).includes('Trick Room'));
      for (const m of t.pokemon) expect(hardIssues(dex, m, { trickRoom: trick }).map((x) => `${t.name}: ${m.species}: ${x.text}`)).toEqual([]);
      const items = t.pokemon.map((m) => m.item).filter(Boolean);
      expect(new Set(items).size, t.name).toBe(items.length);
      if (t.tier !== 'meta' && t.tier !== 'real') expect(validateTeam(dex, FMT, t.pokemon), t.name).toEqual([]);
    }
    const niche = g.teams.filter((t) => t.tier === 'niche');
    expect(niche.length).toBeGreaterThan(0);
    for (const t of niche) for (const m of t.pokemon) expect(Number(dex.usageEntry(m.species, FMT).usage_pct || 0)).toBeLessThan(2);
    const variants = g.teams.filter((t) => t.tier === 'variants');
    const differs = variants.filter((v) => { const b = g.teams.find((t) => t.name === v.base); return v.pokemon.some((m, i) => m.item !== b.pokemon[i].item || m.moves.join() !== b.pokemon[i].moves.join() || JSON.stringify(m.sp) !== JSON.stringify(b.pokemon[i].sp)); });
    expect(differs.length).toBeGreaterThanOrEqual(variants.length - 1);
  }, 120000);

  it('battle list follows the mix; re-sampling changes variants / niche but not the core meta', () => {
    const g = buildGauntlet(dex, FMT, { variety: 'balanced', seed: 11 });
    const bat = stratifiedBattery(g, 200, new PyRandom(3));
    expect(bat).toHaveLength(200);
    const count = {}; for (const [i] of bat) count[g.teams[i].tier] = (count[g.teams[i].tier] || 0) + 1;
    for (const t of g.tiers) expect(Math.abs(count[t.tier] - 200 * t.weight)).toBeLessThanOrEqual(1);
    const g2 = buildGauntlet(dex, FMT, { variety: 'balanced', seed: 12 });
    const sig = (gg, tier) => JSON.stringify(gg.teams.filter((t) => t.tier === tier).map((t) => t.pokemon.map((m) => [m.species, m.item, m.moves])));
    expect(sig(g, 'meta')).toBe(sig(g2, 'meta'));
    expect(sig(g, 'variants')).not.toBe(sig(g2, 'variants'));
    expect(sig(g, 'niche')).not.toBe(sig(g2, 'niche'));
    const tr = tierRates(g, bat.map(([i], k) => ({ teamIdx: i, points: k % 2 })));
    expect(tr.tiers.every((t) => t.games > 0)).toBe(true);
    expect(tr.weighted).toBeGreaterThan(30); expect(tr.weighted).toBeLessThan(70);
    expect(Object.keys(VARIETY)).toEqual(['meta', 'balanced', 'wild']);
  }, 120000);

  it('virtual backend: re-test reports per-tier win rates and worst matchups; Meta tab lists the gauntlet', async () => {
    configureBattles(nodeRunner);
    await backend.setVariety('balanced');
    const mt = await backend.metaTeams(FMT);
    expect(mt.tiers.length).toBe(5);
    expect(mt.teams.length).toBeGreaterThan(30);
    const team = parseTeam(ALCREMIE_TEAM, FMT).pokemon;
    const r = await backend.retest(FMT, [team], ['A'], 2);
    const res = r.results[0];
    expect(res.games).toBe(16);
    expect(res.variety).toBe('balanced');
    expect(res.per_tier.filter((t) => t.games > 0).length).toBeGreaterThanOrEqual(4);
    expect(res.win_rate).toBeGreaterThanOrEqual(0);
    await backend.setVariety('meta');
    const m = (await backend.retest(FMT, [team], ['A'], 1)).results[0];
    expect(m.games).toBe(8);
    expect(m.matchups.every((x) => x.tier === 'meta')).toBe(true);
    await backend.setVariety('balanced');
  }, 300000);
});
