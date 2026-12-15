// Auto-fill of teams with 1–5 Pokémon: fills from 1, 3 and 5 members, every clause holds (Species, Item, one Mega,
// regulation legality, learnsets, Stat Points), a Trick Room plan gets a Trick Room setter, reasons are real teammate %.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { autofill, swapIn, isMegaSet } from '../lib/autofill.js';
import { parsePlan } from '../lib/gameplan.js';
import { validateTeam } from '../lib/changes.js';
import { parseTeam } from '../lib/showdownText.js';
import { toId } from '../lib/util.js';
import { backend } from '../backend.js';
import { FIELD_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
let dex;
beforeAll(async () => { dex = (await loadDex()).dex; });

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
const pctOf = (owner, species) => { const t = (dex.usageEntry(owner, FMT).teammates || []).find((x) => toId(x.name) === toId(species)); return t ? t.pct : 0; };

describe('auto-fill', () => {
  it('fills from 1, 3 and 5 members with every clause holding', () => {
    const full = parseTeam(FIELD_TEAM, FMT).pokemon;
    expect(validateTeam(dex, FMT, full)).toEqual([]);
    const starts = { 1: [dex.mostUsedSet('Rillaboom', FMT)], 3: full.slice(0, 3), 5: full.slice(0, 5) };
    for (const [n, start] of Object.entries(starts)) {
      const r = autofill(dex, start, FMT, null);
      expect(r.added.length, `from ${n}`).toBe(6 - Number(n));
      const c = clauses(r.team);
      expect(c, `from ${n}`).toMatchObject({ size: 6, speciesClause: true, itemClause: true, legal: true, errors: [] });
      expect(c.megas).toBeLessThanOrEqual(1);
      // originals untouched, additions flagged auto (= not locked / kept), most-used set's moves and ability
      expect(r.team.slice(0, Number(n))).toEqual(start);
      for (const a of r.added) {
        const m = r.team[a.slot];
        expect(m.auto).toBe(true);
        const mu = dex.mostUsedSet(m.species, FMT);
        expect(m.moves).toEqual(mu.moves); expect(m.ability).toBe(mu.ability);
        expect(a.reason.startsWith(`Added ${m.species}: `)).toBe(true);
        expect(a.alternatives.length).toBeGreaterThan(0);
        expect(a.alternatives.some((x) => x.species === m.species)).toBe(false);
      }
    }
  });

  it('first pick from one Rillaboom is its most common teammate, with the real % in the reason', () => {
    const r = autofill(dex, [dex.mostUsedSet('Rillaboom', FMT)], FMT, null);
    const first = r.added[0];
    const top = [...dex.usageEntry('Rillaboom', FMT).teammates].sort((a, b) => b.pct - a.pct)[0];
    expect(first.species).toBe(top.name);
    expect(first.reason).toContain(`${Math.round(top.pct)}% of Rillaboom teams run it`);
    // later picks are explained by the member they pair with most, using real numbers from the data
    for (const a of r.added) {
      const m = /(\d+)% of (.+?) teams run it/.exec(a.reason);
      expect(m, a.reason).toBeTruthy();
      expect(Math.round(pctOf(m[2], a.species))).toBe(Number(m[1]));
    }
  });

  it('a Trick Room plan gets a Trick Room setter', () => {
    const start = [dex.mostUsedSet('Kingambit', FMT)];
    const plan = parsePlan(dex, start, 'Under trick room Kingambit uses Kowtow Cleave', FMT);
    const r = autofill(dex, start, FMT, plan);
    expect(r.needs).toContain('trickroom');
    const setters = r.team.filter((m) => m.moves.some((x) => toId(x) === 'trickroom'));
    expect(setters.length).toBeGreaterThan(0);
    expect(r.added[0].reason).toMatch(/Trick Room setter/);
    expect(clauses(r.team)).toMatchObject({ size: 6, speciesClause: true, itemClause: true, errors: [] });
    // without the plan there is no reason to pick a setter first
    const plain = autofill(dex, start, FMT, null);
    expect(plain.added[0].reason).not.toMatch(/Trick Room setter/);
    // a rain plan gets a rain setter, a Tailwind plan a Tailwind user
    const rain = autofill(dex, start, FMT, parsePlan(dex, start, 'In rain Kingambit uses Iron Head', FMT));
    expect(rain.team.some((m) => ['drizzle'].includes(toId(m.ability)) || m.moves.some((x) => toId(x) === 'raindance'))).toBe(true);
    const tw = autofill(dex, start, FMT, parsePlan(dex, start, 'Under our tailwind Kingambit uses Iron Head', FMT));
    expect(tw.team.some((m) => m.moves.some((x) => toId(x) === 'tailwind'))).toBe(true);
  });

  it('one Mega: a team with a Mega never gets a second one; Item Clause re-picks items', () => {
    const chary = { ...dex.mostUsedSet('Charizard', FMT) };
    expect(isMegaSet(dex, chary)).toBe(true);
    const r = autofill(dex, [chary], FMT, null);
    expect(clauses(r.team).megas).toBe(1);
    expect(clauses(r.team).errors).toEqual([]);
    // a team whose members already hold the usual items still gets distinct legal items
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
    const alt = r.added[1].alternatives[0].species;
    const s = swapIn(dex, r.team, FMT, r.added[1].slot, alt);
    expect(s.team[r.added[1].slot].species).toBe(alt);
    expect(s.team[r.added[1].slot].auto).toBe(true);
    expect(clauses(s.team)).toMatchObject({ speciesClause: true, itemClause: true, errors: [] });
    expect(() => swapIn(dex, r.team, FMT, 2, r.team[0].species)).toThrow(/Species Clause/);
    expect(autofill(dex, r.team, FMT, null).added).toEqual([]);
    expect(autofill(dex, [], FMT, null).added).toEqual([]);
  });

  it('virtual backend route keeps flags and validates', async () => {
    const t = { name: 'T', format_id: FMT, pokemon: [dex.mostUsedSet('Sneasler', FMT), dex.mostUsedSet('Swampert', FMT)].map((m) => ({ ...m, gender: null })), game_plan: null };
    const r = await backend.autofill(t, FMT, []);
    expect(r.team.pokemon).toHaveLength(6);
    expect(r.errors).toEqual([]);
    expect(r.team.pokemon.filter((m) => m.auto)).toHaveLength(4);
    expect(r.team.pokemon[0].auto).toBeUndefined();
    const sw = await backend.autofillSwap(r.team, FMT, 3, r.added[1].alternatives[0].species);
    expect(sw.errors).toEqual([]);
    expect(sw.team.pokemon.filter((m) => m.auto)).toHaveLength(4);
  });
});
