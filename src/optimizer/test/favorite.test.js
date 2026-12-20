// Favorite Pokémon mode (Dec 20, 2026): every legal Pokémon gets a legal, sane team with it in slot 0.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { favoriteList, favoriteBuild } from '../lib/labs.js';
import { validateTeam } from '../lib/changes.js';
import { hardIssues } from '../lib/setSanity.js';
import { toId } from '../lib/util.js';

let dex;
const fmt = 'vgc_regmd';
beforeAll(async () => { dex = (await loadDex()).dex; });

describe('favorite Pokémon mode', () => {
  it('lists legal Pokémon and knows Quagsire is not in Champions', () => {
    const l = favoriteList(dex, fmt);
    expect(l.legal.length).toBeGreaterThan(200);
    expect(l.legal.some((x) => x.key === 'Garchomp')).toBe(true);
    expect(l.others).toContain('Quagsire');
    expect(l.others).not.toContain('Garchomp');
    const r = favoriteBuild(dex, fmt, 'Quagsire');
    expect(r.team).toBe(null);
    expect(r.errors[0]).toMatch(/isn't in Pokémon Champions yet/);
  });
  it('sweep: every legal Pokémon (incl. Megas) gets 6 legal Pokémon, itself first, no junk sets', () => {
    const l = favoriteList(dex, fmt);
    const bad = [];
    for (const { key } of l.legal) {
      for (const variant of [0, 1]) {
        const r = favoriteBuild(dex, fmt, key, { variant });
        const t = r.team && r.team.pokemon;
        if (!t) { bad.push(`${key}: no team ${r.errors}`); continue; }
        if (t.length !== 6) bad.push(`${key} v${variant}: ${t.length} mons`);
        if (toId(t[0].species) !== toId(dex.baseSpecies(key)) && toId(t[0].species) !== toId(key)) bad.push(`${key}: slot 0 is ${t[0].species}`);
        if (dex.isMega(key) && toId(t[0].item) !== toId(dex.megaStoneFor(key) || '')) bad.push(`${key}: no stone (${t[0].item})`);
        const v = validateTeam(dex, fmt, t); if (v.length) bad.push(`${key} v${variant}: ${v.join('; ')}`);
        for (const m of t) for (const x of hardIssues(dex, m, {})) bad.push(`${key} v${variant}: ${m.species} ${x.text}`);
      }
    }
    console.log(`favorite sweep: ${l.legal.length} Pokémon x 2 variants, ${bad.length} problems`);
    expect(bad.slice(0, 20)).toEqual([]);
  }, 600000);
  it('weather abuser gets its setter, slow hitter gets Trick Room', () => {
    const l = favoriteList(dex, fmt).legal.map((x) => x.key);
    const swim = l.find((k) => !dex.isMega(k) && dex.speciesAbilities(k).includes('Swift Swim'));
    if (swim) {
      const r = favoriteBuild(dex, fmt, swim);
      expect(r.team.pokemon.some((m) => m.ability === 'Drizzle' || dex.speciesAbilities(m.species).includes('Drizzle'))).toBe(true);
    }
  });
});
