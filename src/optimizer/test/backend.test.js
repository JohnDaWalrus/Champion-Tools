// Virtual backend end-to-end in Node: data load, import, analysis, versus, a small constrained evolution with a game plan,
// persistence (IndexedDB via fake-indexeddb), change review, a Play session to completion, playstyle.
import { describe, it, expect, beforeAll } from 'vitest';
import { backend, configureBattles, hooks, _waitJob, _state } from '../backend.js';
import { checkTeam, compileRules, normalizeRequest } from '../lib/rules.js';
import { nodeRunner } from './nodeBattles.js';
import { ALCREMIE_TEAM, ALCREMIE_PLAN } from './teams.js';

let team;
beforeAll(async () => {
  configureBattles(nodeRunner);
  const r = await backend.importText(ALCREMIE_TEAM, 'vgc_regmd', 'Alc');
  team = r.team;
});

describe('virtual backend', () => {
  it('status reports data, formats and usage sources', async () => {
    const s = await backend.status();
    expect(s.ready).toBe(true);
    expect(s.default_format).toBe('vgc_regmd');
    expect(s.usage.vgc_regmd.entries).toBeGreaterThan(50);
    expect(s.usage.vgc_regmc.month).toBe('2026-11');
    expect(s.engine.available).toBe(true);
  });

  it('import gives warnings like the desktop route', async () => {
    const r = await backend.importText('Pikachu @ Leftovers\nAbility: Levitate\n- Fissure', 'vgc_regmd', 'x');
    expect(r.warnings.join(' ')).toMatch(/Pikachu/);
    await expect(backend.importText('   ', 'vgc_regmd')).rejects.toThrow('Paste a team in Showdown format first');
    expect(team.pokemon.length).toBe(6);
    expect(team.pokemon[0].sprite).toMatch(/alcremie/);
  });

  it('analysis, lookups and meta', async () => {
    const a = await backend.analyze(team);
    expect(a).toBeTruthy();
    const p = await backend.pokemon('Garchomp', 'vgc_regmd');
    expect(p.pokemon.name).toBe('Garchomp');
    expect(p.learnset.length).toBeGreaterThan(20);
    const mu = await backend.metaUsage('vgc_regmd', 10);
    expect(mu.results.length).toBe(10);
    const mt = await backend.metaTeams('vgc_regmd', 'meta');
    expect(mt.teams.length).toBe(8);
    const all = await backend.metaTeams('vgc_regmd', 'balanced');
    expect(all.teams.filter((t) => t.tier === 'meta').length).toBe(8);
    expect(all.tiers.length).toBe(5);
    await expect(backend.pokemon('Notamon', 'vgc_regmd')).rejects.toThrow(/No Pokémon/);
  });

  it('simulate runs real battles against every meta team', async () => {
    const r = await backend.simulate(team, 1);
    expect(r.games).toBe(8);
    expect(r.matchups.length).toBe(8);
    expect(r.matchups[0].sample.log.length).toBeGreaterThan(5);
  });

  it('small evolution with locks, pools, star and game plan; constraints hold; saved; changes apply', async () => {
    const plan = await backend.gameplanParse({ team, text: ALCREMIE_PLAN });
    const t = { ...team, game_plan: plan };
    const body = { team: t, star: 1, generations: 2, population_size: 6, battles_per_eval: 4, elite_count: 2, seed: 11,
      rules: [{}, {}, { locks: { item: true } }, { options: { species: ['Garchomp', 'Tyranitar', 'Whimsicott'] } }, {}, { keep: true }] };
    const rules = compileRules(_state.dex, normalizeRequest(body));
    let n = 0; let bad = 0;
    hooks.onTeam = (tm) => { n++; if (checkTeam(_state.dex, rules, tm, null, 'vgc_regmd').length) bad++; };
    const job = await backend.startEvolve(body);
    await expect(backend.startEvolve(body)).rejects.toThrow(/already running/);
    const v = await _waitJob(job.id);
    hooks.onTeam = null;
    expect(v.status).toBe('completed');
    expect(n).toBeGreaterThan(5);
    expect(bad).toBe(0);
    const res = v.result;
    expect(res.validation_games).toBeGreaterThanOrEqual(80);
    expect(typeof res.before_win_rate).toBe('number');
    expect(typeof res.after_win_rate).toBe('number');
    expect(res.plan_stats.after.games).toBeGreaterThan(0);
    const star = res.pokemon_stats.find((s) => s.species === 'Swampert');
    expect(star.brought_pct).toBe(100);
    const runs = (await backend.runs()).runs;
    expect(runs[0].id).toBe(job.id);
    const ch = await backend.changes(job.id);
    expect(Array.isArray(ch.changes)).toBe(true);
    const ap = await backend.applyChanges(job.id, ch.changes.map((c) => c.id));
    expect(ap.showdown).toMatch(/Swampert/);
    console.log('evo', JSON.stringify({ teams: n, bad, before: res.before_win_rate, after: res.after_win_rate, games: res.validation_games, plan: res.plan_stats.after.executed_pct, changes: ch.changes.length }));
  });

  it('pause holds every pool lane and resume wakes all of them (run finishes)', async () => {
    hooks.onTeam = null;
    const job = await backend.startEvolve({ team, generations: 1, population_size: 4, battles_per_eval: 4, seed: 3, rules: [{}, {}, {}, {}, {}, {}] });
    while (!((_state.jobs.get(job.id).progress || {}).battles_done > 0)) await new Promise((r) => setTimeout(r, 10));
    await backend.pause(job.id);
    await new Promise((r) => setTimeout(r, 300));
    const held = _state.jobs.get(job.id).progress.battles_done;
    await new Promise((r) => setTimeout(r, 700));
    expect(_state.jobs.get(job.id).progress.battles_done).toBe(held);
    expect(_state.jobs.get(job.id).status).toBe('paused');
    await backend.resume(job.id);
    const v = await Promise.race([_waitJob(job.id), new Promise((r) => setTimeout(() => r('HUNG'), 120000))]);
    expect(v).not.toBe('HUNG');
    expect(v.status).toBe('completed');
  }, 180000);

  it('a Play session runs to the end with decisions recorded and playstyle updated', async () => {
    let s = await backend.playStart(team, 0, false);
    let guard = 0;
    while (!s.ended && guard++ < 200) {
      const req = s.request;
      if (!req) { s = await backend.playState(s.id); await new Promise((r) => setTimeout(r, 20)); continue; }
      let choice;
      if (req.kind === 'preview') choice = 'team 1234';
      else if (req.kind === 'switch') { const sw = [...req.switches]; choice = req.slots.map((x) => (x.must && sw.length ? `switch ${sw.shift()}` : 'pass')).join(', '); }
      else choice = req.actives.map((a) => { if (a.skip) return 'pass'; const m = a.moves.find((x) => !x.disabled) || a.moves[0]; return `move ${m.slot}` + (m.targets.length ? ` ${m.targets[0]}` : '') + (a.canMega ? ' mega' : ''); }).join(', ');
      s = await backend.playChoose(s.id, choice);
      if (s.errors.length && /switch/.test(choice)) s = await backend.playChoose(s.id, 'default');
      else if (s.errors.length) s = await backend.playChoose(s.id, 'default');
    }
    expect(s.ended).toBe(true);
    expect(s.decisions_recorded).toBeGreaterThan(0);
    const ps = await backend.playstyle();
    expect(ps.sessions.length).toBe(1);
    expect(ps.sessions[0].winner).not.toBe(undefined);
    console.log('play', JSON.stringify({ turns: s.turn, winner: s.winner, decisions: s.decisions_recorded, ps: Object.keys(ps) }));
  });
});
