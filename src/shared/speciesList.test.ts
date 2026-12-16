import { describe, it, expect } from 'vitest';
import { looksLikeSpeciesList, splitSpeciesList, resolveSpeciesNames, suggest } from './speciesList';

const SPECIES = ['Absol', 'Empoleon', 'Rillaboom', 'Milotic', 'Garchomp', 'Arcanine', 'Arcanine-Hisui', 'Rotom-Wash', 'Ogerpon-Wellspring', 'Ogerpon',
  'Urshifu', 'Urshifu-Rapid-Strike', 'Charizard', 'Indeedee', 'Indeedee-F', 'Ho-Oh', 'Kommo-o', 'Mr. Rime'].map((name) => ({ name, base: name.split('-')[0] }));
const MEGAS = [{ name: 'Charizard-Mega-Y', base: 'Charizard', stone: 'Charizardite Y' }, { name: 'Charizard-Mega-X', base: 'Charizard', stone: 'Charizardite X' }, { name: 'Absol-Mega', base: 'Absol', stone: 'Absolite' }];
const JOHN = 'Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine';

describe('species list detection', () => {
  it("detects John's team-preview line", () => {
    expect(looksLikeSpeciesList(JOHN)).toBe(true);
    expect(splitSpeciesList(JOHN)).toEqual(['Absol', 'Empoleon', 'Rillaboom', 'Milotic', 'Garchomp', 'Arcanine']);
  });
  it('accepts commas, newlines, extra spaces and a trailing slash', () => {
    for (const t of ['Absol,Empoleon,  Rillaboom', 'Absol\nEmpoleon\nRillaboom\n', '  Absol  /Empoleon/ Rillaboom /', 'Absol / Empoleon / Rillaboom / ']) {
      expect(looksLikeSpeciesList(t)).toBe(true);
      expect(splitSpeciesList(t)).toEqual(['Absol', 'Empoleon', 'Rillaboom']);
    }
  });
  it('does not treat a Showdown export as a list', () => {
    expect(looksLikeSpeciesList('Garchomp @ Life Orb\nAbility: Rough Skin\n- Earthquake')).toBe(false);
    expect(looksLikeSpeciesList('Garchomp\nAbility: Rough Skin\nJolly Nature\n- Earthquake')).toBe(false);
    expect(looksLikeSpeciesList('a / b / c / d / e / f / g')).toBe(false);
  });
});

describe('name resolution', () => {
  it('resolves exact, case-insensitive and forme names', () => {
    const r = resolveSpeciesNames(['absol', 'ROTOM WASH', 'Ogerpon-Wellspring', 'ho-oh', 'Kommo-o', 'Mr. Rime'], SPECIES, MEGAS);
    expect(r.errors).toEqual([]);
    expect(r.resolved.map((x) => x.species)).toEqual(['Absol', 'Rotom-Wash', 'Ogerpon-Wellspring', 'Ho-Oh', 'Kommo-o', 'Mr. Rime']);
  });
  it('handles wildcards and genders', () => {
    const r = resolveSpeciesNames(['Urshifu-*', 'Indeedee (F)', 'Arcanine (M)'], SPECIES, MEGAS);
    expect(r.errors).toEqual([]);
    expect(r.resolved.map((x) => x.species)).toEqual(['Urshifu', 'Indeedee-F', 'Arcanine']);
    expect(r.resolved[0].note).toMatch(/hidden/);
  });
  it('maps Mega names to base + stone', () => {
    const r = resolveSpeciesNames(['Charizard-Mega-Y', 'Mega Absol'], SPECIES, MEGAS);
    expect(r.resolved.map((x) => [x.species, x.mega?.stone])).toEqual([['Charizard', 'Charizardite Y'], ['Absol', 'Absolite']]);
  });
  it('suggests fixes for typos and flags duplicates / too many', () => {
    const r = resolveSpeciesNames(['Garchom', 'Rilaboom'], SPECIES, MEGAS);
    expect(r.errors[0]).toMatch(/did you mean Garchomp/);
    expect(r.errors[1]).toMatch(/Rillaboom/);
    expect(suggest('milotc', SPECIES.map((s) => s.name))[0]).toBe('Milotic');
    expect(resolveSpeciesNames(['Absol', 'absol'], SPECIES).errors[0]).toMatch(/twice/);
    expect(resolveSpeciesNames(Array(7).fill('Absol'), SPECIES).errors[0]).toMatch(/at most 6/);
  });
});
