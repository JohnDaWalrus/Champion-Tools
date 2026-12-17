// Auto-fill and evolution species picks by team synergy (lib/synergy.js): every clause holds (Species, Item, one Mega,
// regulation legality, learnsets, Stat Points); picks cover the team's weaknesses / feed its support / meet its game plan
// even when they're rarely used; reasons come from the real score components; niche picks are weighted up when asked.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { autofill, autofillLegacy, swapIn, isMegaSet } from '../lib/autofill.js';
import { synergyModel, NICHE_USAGE } from '../lib/synergy.js';
import { Operators, compileRules, normalizeRequest, checkTeam } from '../lib/rules.js';
import { PyRandom } from '../lib/pyrandom.js';
import { parsePlan } from '../lib/gameplan.js';
import { validateTeam } from '../lib/changes.js';
import { parseTeam } from '../lib/showdownText.js';
import { toId } from '../lib/util.js';
import { defensiveProfile } from '../lib/typeChart.js';
import { backend, configureBattles } from '../backend.js';
import { nodeRunner } from './nodeBattles.js';
import { FIELD_TEAM, ALCREMIE_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
let dex; let model;
beforeAll(async () => { dex = (await loadDex()).dex; model = synergyModel(dex, FMT); });

function clauses(team) {
  const bases = team.map((m) => toId(dex.baseSpecies(m.species)));
  const items = team.map((m) => toId(m.item)).filter(Boolean);
  return {
    size: team.length,
    speciesClause: new Set(bases).size === bases.length,
    itemClause: new Set(items).size === items.length && items.length === team.length,
    megas: team.filter((m) => isMegaSet(dex, m)).length,
    legal: team.every((m) => dex.isLegal(m.species, FMT)),
    errors: validateTeam(dex, FMT, team),
  };
}
const usage = (sp) => Number(dex.usageEntry(sp, FMT).usage_pct || 0);
const mult = (set, type) => {
  const fp = model.megaFormeOf(set); const p = dex.getPokemon(fp || set.species);
  return defensiveProfile(p.types, fp ? Object.values(p.abilities || {})[0] : set.ability)[type];
};

describe('auto-fill by synergy', () => {
  it('fills from 1, 3 and 5 members with every clause holding, reasons from real components', () => {
    const full = parseTeam(FIELD_TEAM, FMT).pokemon;
    expect(validateTeam(dex, FMT, full)).toEqual([]);
    const starts = { 1: [dex.mostUsedSet('Rillaboom', FMT)], 3: full.slice(0, 3), 5: full.slice(0, 5) };
    for (const [n, start] of Object.entries(starts)) {
      const r = autofill(dex, start, FMT, null);
      expect(r.added.length, `from ${n}`).toBe(6 - Number(n));
      const c = clauses(r.team);
      expect(c, `from ${n}`).toMatchObject({ size: 6, speciesClause: true, itemClause: true, legal: true, errors: [] });
      expect(c.megas).toBeLessThanOrEqual(1);
      expect(r.team.slice(0, Number(n))).toEqual(start);
      for (const a of r.added) {
        const m = r.team[a.slot];
        expect(m.auto).toBe(true);
        expect(a.reason.startsWith(`Added ${m.species}: `)).toBe(true);
        expect(a.why.length).toBeGreaterThan(0);
        expect(a.parts.filter((p) => p.pts > 0).length).toBeGreaterThan(0);
        expect(a.alternatives.length).toBeGreaterThan(0);
        expect(a.alternatives.some((x) => x.species === m.species)).toBe(false);
      }
    }
  });

  it('usage is near zero weight and teammate % is capped', () => {
    const r = model.rank([dex.mostUsedSet('Rillaboom', FMT)], { limit: 40 });
    for (const c of r) {
      const u = c.parts.find((p) => p.key === 'usage'); const tm = c.parts.find((p) => p.key === 'teammate');
      if (u) expect(u.pts).toBeLessThanOrEqual(1.5);
      if (tm) expect(tm.pts).toBeLessThanOrEqual(6);
    }
  });

  it('a team weak to Ground and Ice gets a fit that resists them, even if it is rarely used', () => {
    const start = ['Heatran', 'Raging Bolt', 'Kingambit', 'Arcanine'].filter((s) => dex.isLegal(s, FMT) && dex.usageEntry(s, FMT).moves).slice(0, 3).map((s) => dex.mostUsedSet(s, FMT));
    expect(start.length).toBeGreaterThanOrEqual(2);
    const all = model.rank(start, { limit: 400 });
    const top = all[0];
    expect(mult(top.set, 'Ground')).toBeLessThan(1);
    expect(top.why.join(' ')).toMatch(/Ground/);
    const lowResist = all.find((c) => usage(c.species) < 3 && mult(c.set, 'Ground') < 1);
    const popularWeak = all.find((c) => usage(c.species) > 10 && mult(c.set, 'Ground') > 1);
    expect(lowResist).toBeTruthy();
    if (popularWeak) expect(lowResist.score).toBeGreaterThan(popularWeak.score);
  });

  it('a Trick Room plan gets a setter and a slow hitter', () => {
    const start = [dex.mostUsedSet('Kingambit', FMT)];
    const plan = parsePlan(dex, start, 'Under trick room Kingambit uses Kowtow Cleave', FMT);
    const r = autofill(dex, start, FMT, plan);
    expect(r.needs).toContain('trickroom');
    expect(r.team.some((m) => m.moves.some((x) => toId(x) === 'trickroom'))).toBe(true);
    expect(r.added[0].reason).toMatch(/Trick Room/);
    expect(clauses(r.team)).toMatchObject({ size: 6, speciesClause: true, itemClause: true, errors: [] });
    const slow = r.added.filter((a) => a.parts.some((p) => p.key === 'power' && /Trick Room/.test(p.text)));
    expect(slow.length).toBeGreaterThan(0);
    for (const a of slow) expect(dex.getPokemon(a.species).baseStats.spe).toBeLessThanOrEqual(70);
    const plain = autofill(dex, start, FMT, null);
    expect(plain.added[0].reason).not.toMatch(/Trick Room setter/);
    const rain = autofill(dex, start, FMT, parsePlan(dex, start, 'In rain Kingambit uses Iron Head', FMT));
    expect(rain.team.some((m) => toId(m.ability) === 'drizzle' || m.moves.some((x) => toId(x) === 'raindance'))).toBe(true);
    const tw = autofill(dex, start, FMT, parsePlan(dex, start, 'Under our tailwind Kingambit uses Iron Head', FMT));
    expect(tw.team.some((m) => m.moves.some((x) => toId(x) === 'tailwind'))).toBe(true);
  });

  it('a Decorate team gets a strong receiver', () => {
    const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon[0];
    expect(alc.moves.map(toId)).toContain('decorate');
    const r = model.rank([alc], { limit: 3 });
    const recv = r.find((c) => c.parts.some((p) => p.key === 'power' && /Decorate/.test(p.text)));
    expect(recv, r.map((c) => c.why.join('/')).join(' | ')).toBeTruthy();
    const fp = model.megaFormeOf(recv.set); const st = dex.getPokemon(fp || recv.species).baseStats;
    expect(Math.max(st.atk, st.spa)).toBeGreaterThanOrEqual(100);
  });

  it('Mega keys give the base Pokémon holding its stone; never two Megas', () => {
    const megaKey = model.pool.find((k) => dex.isMega(k));
    const c = model.cand(megaKey);
    expect(dex.isMega(c.set.species)).toBe(false);
    expect(toId(c.set.item)).toBe(toId(dex.megaStoneFor(megaKey)));
    const chary = { ...dex.mostUsedSet('Charizard', FMT) };
    expect(isMegaSet(dex, chary)).toBe(true);
    const r = autofill(dex, [chary], FMT, null);
    expect(clauses(r.team)).toMatchObject({ megas: 1, errors: [] });
    const r2 = autofill(dex, r.team.slice(0, 2), FMT, null);
    expect(clauses(r2.team)).toMatchObject({ itemClause: true, errors: [] });
    expect(clauses(r2.team).megas).toBeLessThanOrEqual(1);
  });

  it('skip list, swap and full / empty teams', () => {
    const start = [dex.mostUsedSet('Rillaboom', FMT)];
    const r = autofill(dex, start, FMT, null);
    const removed = r.added[0].species;
    const r2 = autofill(dex, start, FMT, null, { skip: [removed] });
    expect(r2.team.map((m) => m.species)).not.toContain(removed);
    const alt = r.added[1].alternatives[0];
    const s = swapIn(dex, r.team, FMT, r.added[1].slot, alt.key);
    expect(s.team[r.added[1].slot].auto).toBe(true);
    expect(clauses(s.team)).toMatchObject({ speciesClause: true, itemClause: true, errors: [] });
    expect(() => swapIn(dex, r.team, FMT, 2, r.team[0].species)).toThrow(/Species Clause/);
    expect(autofill(dex, r.team, FMT, null).added).toEqual([]);
    expect(autofill(dex, [], FMT, null).added).toEqual([]);
  });

  it('niche picks: Off / Some / Lots shift the shortlist towards low usage, labelled, clauses intact', () => {
    const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon.slice(0, 2);
    const share = (n) => model.rank(alc, { limit: 8, niche: n }).filter((c) => c.niche).length;
    const [off, some, lots] = [share(0), share(1), share(2)];
    expect(some).toBeGreaterThanOrEqual(off);
    expect(lots).toBeGreaterThan(off);
    expect(lots).toBeGreaterThanOrEqual(6);
    for (const c of model.rank(alc, { limit: 5, niche: 2 })) {
      expect(c.niche).toBe(usage(c.species) < NICHE_USAGE);
      if (c.niche) expect(c.parts.find((p) => p.key === 'niche').pts).toBeGreaterThan(0);
    }
    const f = autofill(dex, alc, FMT, null, { niche: 2 });
    expect(f.added.filter((a) => a.niche).length).toBeGreaterThan(0);
    expect(clauses(f.team)).toMatchObject({ size: 6, speciesClause: true, itemClause: true, errors: [] });
    const noData = model.pool.find((k) => !dex.isMega(k) && model.cand(k).source === 'basic');
    if (noData) {
      const rs = model.roleSet(noData);
      expect(rs.moves.length).toBeGreaterThan(1);
      expect(validateTeam(dex, FMT, [rs])).toEqual([]);
    }
  });
});

describe('evolution species proposals by synergy', () => {
  it('respects locks, allowed lists and rule checks; niche Lots proposes more niche Pokémon', () => {
    const pokemon = parseTeam(ALCREMIE_TEAM, FMT).pokemon;
    const req = normalizeRequest({ team: { name: 'A', format_id: FMT, pokemon }, rules: [
      { keep: true, locks: { item: true } }, { keep: true }, { options: { species: [pokemon[2].species, 'Incineroar', 'Rillaboom'] } }] });
    const rules = compileRules(dex, req);
    const team = rules.map((r) => r.orig);
    const count = (niche) => {
      const ops = new Operators(dex, FMT, rules, new PyRandom(7), 80, { synergy: model, niche });
      let nicheNew = 0; let total = 0;
      for (let k = 0; k < 300; k++) {
        const t = ops.mutate(team, 2);
        expect(t[0].species).toBe(team[0].species); expect(t[1].species).toBe(team[1].species);
        expect(t[0].item).toBe(team[0].item);
        expect([team[2].species, 'Incineroar', 'Rillaboom']).toContain(t[2].species);
        expect(checkTeam(dex, rules, t, ops, FMT)).toEqual([]);
        for (let i = 3; i < 6; i++) if (t[i].species !== team[i].species) { total++; if (usage(t[i].species) < NICHE_USAGE) nicheNew++; }
      }
      return nicheNew / Math.max(1, total);
    };
    const off = count(0); const lots = count(2);
    console.log('niche share of new species: off', off.toFixed(2), 'lots', lots.toFixed(2));
    expect(lots).toBeGreaterThan(off);
  });
});

describe('backend routes', () => {
  it('autofill + swap keep flags and validate', async () => {
    const t = { name: 'T', format_id: FMT, pokemon: [dex.mostUsedSet('Sneasler', FMT), dex.mostUsedSet('Swampert', FMT)].map((m) => ({ ...m, gender: null })), game_plan: null };
    const r = await backend.autofill(t, FMT, []);
    expect(r.team.pokemon).toHaveLength(6);
    expect(r.errors).toEqual([]);
    expect(r.team.pokemon.filter((m) => m.auto)).toHaveLength(4);
    expect(r.team.pokemon[0].auto).toBeUndefined();
    // niche Off = the original ladder-pairing auto-fill (John's choice, Dec 16, 2026)
    expect(r.added.every((a) => a.legacy)).toBe(true);
    const legacy = autofillLegacy(dex, t.pokemon, FMT, null);
    expect(r.team.pokemon.map((m) => m.species)).toEqual(legacy.team.map((m) => m.species));
    const alt = r.added[1].alternatives[0];
    const sw = await backend.autofillSwap(r.team, FMT, 3, alt.key || alt.species);
    expect(sw.errors).toEqual([]);
    expect(sw.team.pokemon.filter((m) => m.auto)).toHaveLength(4);
    expect(sw.team.pokemon[3].species).toBe(alt.species);
  });

  it('niche Some/Lots uses the fit-based picks', async () => {
    const t = { name: 'T', format_id: FMT, pokemon: [dex.mostUsedSet('Sneasler', FMT), dex.mostUsedSet('Swampert', FMT)].map((m) => ({ ...m, gender: null })), game_plan: null };
    const r = await backend.autofill(t, FMT, [], 1);
    expect(r.team.pokemon).toHaveLength(6);
    expect(r.errors).toEqual([]);
    expect(r.added.some((a) => a.legacy)).toBe(false);
    const alt = r.added[1].alternatives[0];
    const sw = await backend.autofillSwap(r.team, FMT, 3, alt.key || alt.species, 1);
    expect(sw.errors).toEqual([]);
  });

  it('battle check plays real battles and reports win %; niche Lots gives an honest niche note', async () => {
    configureBattles(nodeRunner);
    const alc = parseTeam(ALCREMIE_TEAM, FMT).pokemon.slice(0, 4).map((m) => ({ ...m, gender: null }));
    const t = { name: 'A', format_id: FMT, pokemon: alc, game_plan: null };
    const f = await backend.autofill(t, FMT, [], 2);
    const r = await backend.autofillTest(f.team, FMT, f.added, true, 2);
    // (the user's own Incineroar set has pre-existing errors; the added Pokémon must have none)
    expect(r.errors.filter((e) => r.added.some((a) => e.startsWith(a.species)))).toEqual([]);
    expect(r.battles).toBeGreaterThan(0);
    expect(r.added).toHaveLength(2);
    for (const a of r.added) {
      expect(a.tested).toBe(true);
      expect(a.win_rate).toBeGreaterThanOrEqual(0); expect(a.win_rate).toBeLessThanOrEqual(100);
      expect(a.reason).toMatch(/won \d+(\.\d)?% of \d+ test battles/);
    }
    const notes = r.added.map((a) => a.niche_note).filter(Boolean);
    console.log('niche notes:', notes, 'seconds', r.seconds, 'battles', r.battles);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) expect(n).toMatch(/^Niche pick: .+ \([\d.]+% usage\).* — [\d.]+% vs meta, [\d.]+ pts (above|below) the best popular option/);
    expect(r.team.pokemon).toHaveLength(6);
  }, 400000);
});
