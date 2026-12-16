// Optimizer import of a team-preview species list ("Absol / Empoleon / ..."): most-used legal sets, Item Clause,
// one Mega (named Mega wins), M-C / basic fallback, typo suggestions; full Showdown exports still import normally.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { isMegaSet } from '../lib/autofill.js';
import { validateTeam } from '../lib/changes.js';
import { toId } from '../lib/util.js';
import { backend } from '../backend.js';

const FMT = 'vgc_regmd';
const JOHN = 'Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine';
let dex;
beforeAll(async () => { dex = (await loadDex()).dex; });

describe('Optimizer: species-list import', () => {
  it("imports John's exact team-preview line", async () => {
    const r = await backend.importText(JOHN, FMT, 'Preview');
    const team = r.team.pokemon;
    console.log(team.map((m) => `${m.species} @ ${m.item} | ${m.ability} | ${m.nature} | ${m.moves.join(',')}`), r.warnings);
    expect(team.map((m) => m.species)).toEqual(['Absol', 'Empoleon', 'Rillaboom', 'Milotic', 'Garchomp', 'Arcanine']);
    expect(r.guessed.length).toBe(6);
    const items = team.map((m) => toId(m.item)).filter(Boolean);
    expect(new Set(items).size).toBe(items.length);
    expect(team.filter((m) => isMegaSet(dex, m)).length).toBeLessThanOrEqual(1);
    for (const m of team) { expect(m.moves.length).toBe(4); expect(m.ability).toBeTruthy(); }
    expect(validateTeam(dex, FMT, team)).toEqual([]);
  });
  it('gives the Mega Stone to the named Mega only', async () => {
    const r = await backend.importText('charizard-mega-y, garchomp, ROTOM WASH', FMT);
    const team = r.team.pokemon;
    expect(team.map((m) => m.species)).toEqual(['Charizard', 'Garchomp', 'Rotom-Wash']);
    expect(team[0].item).toBe('Charizardite Y');
    expect(team.filter((m) => isMegaSet(dex, m)).length).toBe(1);
  });
  it('suggests a fix for typos', async () => {
    await expect(backend.importText('Garchom / Rillaboom', FMT)).rejects.toThrow(/Garchomp/);
  });
  it('still imports a full export the old way', async () => {
    const r = await backend.importText('Garchomp @ Life Orb\nAbility: Rough Skin\nJolly Nature\n- Earthquake\n- Dragon Claw\n- Protect\n- Rock Slide', FMT);
    expect(r.guessed).toBeUndefined();
    expect(r.team.pokemon[0].item).toBe('Life Orb');
  });
});
