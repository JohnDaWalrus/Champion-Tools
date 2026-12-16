import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';

const REG = 'champions-vgc-2026-regmd';
const JOHN = 'Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine';
beforeAll(async () => { await installNodeSim(); await resetDb(); }, 120000);
afterAll(async () => { await shutdownNodeSim(); });

describe('Coach: species-list paste', () => {
  it("fills John's exact line with legal guessed sets", async () => {
    const r: any = await api.parseTeam(JOHN, REG);
    console.log(JSON.stringify({ w: r.warnings, g: r.guesses, sets: r.sets.map((s: any) => `${s.species} @ ${s.item} | ${s.ability} | ${s.nature} | ${s.moves.join(',')}`), v: r.validation?.teamErrors, per: r.validation?.perSet?.map((p: any) => p.errors) }, null, 1));
    expect(r.guessed).toBe(true);
    expect(r.parseErrors).toEqual([]);
    expect(r.sets.map((s: any) => s.species)).toEqual(['Absol', 'Empoleon', 'Rillaboom', 'Milotic', 'Garchomp', 'Arcanine']);
    for (const s of r.sets) { expect(s.moves.length).toBeGreaterThan(0); expect(s.ability).toBeTruthy(); expect(s.nature).toBeTruthy(); expect(s.guessed).toBe(true); }
    const items = r.sets.map((s: any) => s.item).filter(Boolean);
    expect(new Set(items).size).toBe(items.length); // Item Clause
    expect(r.valid).toBe(true);
    expect(r.guesses.length).toBe(6);
  }, 120000);
  it('gives one Mega only, to the named Mega', async () => {
    const r: any = await api.parseTeam('Charizard-Mega-Y, Absol, Garchomp', REG);
    console.log(r.parseErrors, r.warnings, r.sets.map((s: any) => s.species + '@' + s.item));
    expect(r.parseErrors).toEqual([]);
    expect(r.sets[0].item).toBe('Charizardite Y');
    const stones = r.sets.filter((s: any) => /ite( [XY])?$/.test(s.item) && s.item !== 'White Herb');
    expect(stones.length).toBe(1);
  }, 120000);
  it('suggests fixes for typos', async () => {
    const r: any = await api.parseTeam('Garchom / Rillaboom', REG);
    expect(r.parseErrors.join(' ')).toMatch(/Garchomp/);
  }, 120000);
  it('still reads full Showdown exports, and fills missing Nature for your own team', async () => {
    const r: any = await api.parseTeam('Incineroar @ Sitrus Berry\nAbility: Intimidate\n- Fake Out\n- Flare Blitz\n- Parting Shot\n- Protect', REG, { fillDefaults: true });
    expect(r.guessed).toBeFalsy();
    expect(r.sets[0].nature).toBe('Hardy');
    expect(r.validation.perSet[0].errors).toEqual([]);
  }, 120000);
});
