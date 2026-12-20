// Tools tab backend routes in Node with real Showdown battles (small sizes): gimmick test, nemesis screen + evolution.
import { describe, it, expect, beforeAll } from 'vitest';
import { backend, configureBattles, _waitJob } from '../backend.js';
import { nodeRunner } from './nodeBattles.js';

beforeAll(() => { configureBattles(nodeRunner); });

describe('tools backend', () => {
  it('gimmick test reports real win rates and how often the combo fired', async () => {
    const r = await backend.gimmickTest('Entrainment + No Guard', 'vgc_regmd', [0], 1);
    const x = r.results[0];
    expect(x.games).toBe(8);
    expect(x.win_rate).toBeGreaterThanOrEqual(0);
    expect(x.win_rate_free).toBeGreaterThanOrEqual(0);
    expect(x.executed_pct).not.toBeNull();
    expect(x.rules.length).toBeGreaterThan(1);
  }, 120000);

  it('nemesis: screen + evolution with honest before/after vs that team and vs meta', async () => {
    const np = await backend.nemesisPrep('Pelipper / Basculegion / Archaludon / Rillaboom / Sneasler / Kingambit', 'vgc_regmd');
    expect(np.variants.length).toBe(3);
    const sb = await backend.scratchBuild('trickroom', 'vgc_regmd', '', 0);
    const ns = await backend.nemesisScreen({ pokemon: np.team.pokemon, variants: np.variants }, 'vgc_regmd', sb.team, 1);
    expect(ns.tried).toBeGreaterThan(30);
    expect(ns.results[0].games).toBe(5);
    const j = await backend.startEvolve({ team: sb.team, generations: 1, population_size: 4, battles_per_eval: 4, origin: 'tools',
      nemesis: { name: 'Rain guy', pokemon: np.team.pokemon, variants: np.variants, keep_meta: false } });
    expect(j.origin).toBe('tools');
    const v = await _waitJob(j.id);
    expect(v.status).toBe('completed');
    const n = v.result.nemesis;
    expect(n.name).toBe('Rain guy');
    expect(n.vs_team.games).toBe(40);
    expect(n.vs_meta.games).toBe(48);
    expect(typeof n.vs_team.after).toBe('number');
    expect(v.result.meta_teams.every((m) => /Rain guy/.test(m.name))).toBe(true);
    const card = await backend.teamCard({ ...sb.team, pokemon: v.result.best_team });
    expect(card.pokemon[0].num).toBeGreaterThan(0);
    expect(card.measured).toBeNull(); // nemesis runs aren't a meta win rate
  }, 300000);
});
