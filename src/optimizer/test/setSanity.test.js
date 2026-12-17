// Set sanity: John's two examples, repairs never touch locks, and a sweep of thousands of mutated / crossed sets across
// the meta and John's teams finds 0 hard conflicts.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { issues, hardIssues, repair } from '../lib/setSanity.js';
import { synergyModel } from '../lib/synergy.js';
import { Operators, compileRules, normalizeRequest, checkTeam } from '../lib/rules.js';
import { buildMetaTeams } from '../lib/meta.js';
import { PyRandom } from '../lib/pyrandom.js';
import { parseTeam } from '../lib/showdownText.js';
import { NATURES } from '../lib/util.js';
import { ALCREMIE_TEAM, HAWLUCHA_TEAM, FIELD_TEAM } from './teams.js';

const FMT = 'vgc_regmd';
let dex;
beforeAll(async () => { dex = (await loadDex()).dex; });
const sp0 = { hp: 32, atk: 0, def: 0, spa: 0, spd: 2, spe: 32 };

describe('set sanity rules', () => {
  it("Whimsicott: Play Rough next to Moonblast is flagged and repaired", () => {
    const w = { species: 'Whimsicott', item: 'Focus Sash', ability: 'Prankster', nature: 'Timid', sp: sp0, moves: ['Moonblast', 'Play Rough', 'Tailwind', 'Protect'] };
    const h = hardIssues(dex, w);
    expect(h.some((x) => x.code === 'redundant' && x.moves.includes('Play Rough'))).toBe(true);
    const learn = [...dex.learnsetIds('Whimsicott')].map((id) => dex.moves[id].name);
    const r = repair(dex, w, { itemCandidates: () => ['Sitrus Berry'], moveCandidates: () => learn, natureCandidates: () => Object.keys(NATURES) });
    expect(r.set.moves).toContain('Moonblast');
    expect(r.set.moves).not.toContain('Play Rough');
    expect(r.set.moves).toContain('Tailwind');
    expect(hardIssues(dex, r.set)).toEqual([]);
    expect(r.repairs.join(' ')).toMatch(/Play Rough/);
    // Dazzling Gleam (spread) + Moonblast (single target) is fine
    expect(hardIssues(dex, { ...w, moves: ['Moonblast', 'Dazzling Gleam', 'Tailwind', 'Protect'] })).toEqual([]);
  });

  it('Sinistcha: Choice Specs with Rage Powder is flagged; the item changes, Rage Powder stays', () => {
    const s = { species: 'Sinistcha', item: 'Choice Specs', ability: 'Hospitality', nature: 'Bold', sp: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 }, moves: ['Matcha Gotcha', 'Rage Powder', 'Trick Room', 'Strength Sap'] };
    const h = hardIssues(dex, s);
    expect(h.some((x) => x.code === 'choice-status')).toBe(true);
    const r = repair(dex, s, { itemCandidates: () => ['Choice Scarf', 'Assault Vest', 'Sitrus Berry', 'Leftovers'], moveCandidates: () => [], natureCandidates: () => Object.keys(NATURES), trickRoom: true });
    expect(r.set.item).toBe('Sitrus Berry');
    expect(r.set.moves).toContain('Rage Powder');
    expect(hardIssues(dex, r.set, { trickRoom: true })).toEqual([]);
    // locked item: the status moves are swapped instead, or it's left with a warning (never overriding the lock)
    const r2 = repair(dex, s, { locks: { item: true, moves: [false, true, false, false] }, itemCandidates: () => ['Sitrus Berry'], moveCandidates: () => [], natureCandidates: () => Object.keys(NATURES), trickRoom: true });
    expect(r2.set.item).toBe('Choice Specs');
    expect(r2.set.moves[1]).toBe('Rage Powder');
    expect(r2.warnings.length).toBeGreaterThan(0);
  });

  it('no false alarms on real choices', () => {
    // Pixilate Hyper Voice is a Fairy attack, so Fairy Feather fits
    const syl = { species: 'Sylveon', item: 'Fairy Feather', ability: 'Pixilate', nature: 'Modest', sp: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, moves: ['Hyper Voice', 'Quick Attack', 'Protect', 'Calm Mind'] };
    expect(hardIssues(dex, syl).map((x) => x.code)).not.toContain('type-item');
    // Expanding Force (terrain) and Future Sight (delayed) do different jobs
    const ind = { species: 'Indeedee-F', item: 'Psychic Seed', ability: 'Psychic Surge', nature: 'Modest', sp: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, moves: ['Expanding Force', 'Future Sight', 'Follow Me', 'Protect'] };
    expect(hardIssues(dex, ind).map((x) => x.code)).not.toContain('redundant');
    // still flagged: Play Rough next to Moonblast on Whimsicott
    const wh = { species: 'Whimsicott', item: 'Focus Sash', ability: 'Prankster', nature: 'Timid', sp: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, moves: ['Moonblast', 'Play Rough', 'Tailwind', 'Protect'] };
    expect(hardIssues(dex, wh).length).toBeGreaterThan(0);
  });
  it('other clear conflicts', () => {
    const base = { species: 'Garchomp', item: 'Life Orb', ability: 'Rough Skin', nature: 'Jolly', sp: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 }, moves: ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Protect'] };
    expect(hardIssues(dex, base)).toEqual([]);
    const codes = (s) => hardIssues(dex, s).map((x) => x.code);
    expect(codes({ ...base, nature: 'Modest' })).toEqual(expect.arrayContaining(['nature-boost', 'nature-cut']));
    // minus-Speed without Trick Room is a penalty only (real players run Sassy Grimmsnarl / Quiet Torkoal)
    expect(codes({ ...base, nature: 'Brave' })).not.toContain('min-speed');
    expect(issues(dex, { ...base, nature: 'Brave' }).filter((x) => x.level === 'soft').map((x) => x.code)).toContain('min-speed');
    expect(issues(dex, { ...base, nature: 'Brave' }, { trickRoom: true }).map((x) => x.code)).not.toContain('min-speed');
    expect(codes({ ...base, item: 'Choice Specs', moves: ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Stone Edge'] })).toContain('choice-cat');
    expect(codes({ ...base, item: 'Assault Vest' })).toContain('av-status');
    expect(codes({ ...base, item: 'Light Clay' })).toContain('lightclay');
    expect(codes({ ...base, item: 'Damp Rock' })).toContain('rock');
    expect(codes({ ...base, item: 'Eviolite' })).toContain('eviolite');
    expect(codes({ ...base, item: 'Mystic Water' })).toContain('type-item');
    expect(codes({ ...base, sp: { ...base.sp, atk: 0, spa: 32 } })).toContain('sp-spa');
    expect(codes({ ...base, moves: ['High Horsepower', 'Stomping Tantrum', 'Rock Slide', 'Protect'] })).toEqual(['redundant']);
    expect(codes({ ...base, moves: ['Earthquake', 'Earth Power', 'Rock Slide', 'Protect'] })).toEqual(['off-category']);
    // spread vs single target of the same type is fine
    expect(codes({ ...base, moves: ['Earthquake', 'High Horsepower', 'Rock Slide', 'Protect'] })).toEqual([]);
    // a redirector dropping its redirection is a hard issue relative to its original set
    const am = { species: 'Amoonguss', item: 'Sitrus Berry', ability: 'Regenerator', nature: 'Relaxed', sp: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 }, moves: ['Spore', 'Rage Powder', 'Pollen Puff', 'Protect'] };
    expect(hardIssues(dex, { ...am, moves: ['Spore', 'Clear Smog', 'Pollen Puff', 'Protect'] }, { ref: am, trickRoom: true }).map((x) => x.code)).toContain('role-redirect');
  });
});

describe('set sanity sweep', () => {
  it('thousands of mutated / crossed sets across the meta and John\'s teams: 0 hard conflicts', () => {
    const model = synergyModel(dex, FMT);
    const teams = [ALCREMIE_TEAM, HAWLUCHA_TEAM, FIELD_TEAM].map((t) => parseTeam(t, FMT).pokemon);
    for (const mt of buildMetaTeams(dex, FMT).slice(0, 8)) teams.push(mt.pokemon);
    let sets = 0; let hard = 0; let repairedSets = 0; const examples = [];
    teams.forEach((pokemon, ti) => {
      const req = normalizeRequest({ team: { name: 'T', format_id: FMT, pokemon }, rules: [] });
      const rules = compileRules(dex, req);
      const ops = new Operators(dex, FMT, rules, new PyRandom(100 + ti), 80, { synergy: model, niche: ti % 3 });
      let cur = rules.map((r) => r.orig); const hist = [cur];
      for (let k = 0; k < 60; k++) {
        const child = k % 3 === 2 ? ops.crossover(cur, hist[Math.max(0, hist.length - 3)]) : ops.mutate(cur, 1 + (k % 3));
        expect(checkTeam(dex, rules, child, ops, FMT)).toEqual([]);
        const tr = ops._trickRoom(child);
        for (let i = 0; i < child.length; i++) {
          sets++;
          const r = rules[i]; const ref = child[i].species === r.orig.species ? r.orig : null;
          const h = hardIssues(dex, child[i], { trickRoom: tr, ref });
          if (h.length) { hard++; if (examples.length < 8) examples.push(`${child[i].species} @ ${child[i].item} [${child[i].nature}] ${child[i].moves.join('/')}: ${h.map((x) => x.text).join('; ')}`); }
        }
        hist.push(child); cur = child;
      }
      repairedSets += ops.sanityStats.repaired;
    });
    console.log(`sanity sweep: ${sets} sets checked, ${hard} with hard conflicts, ${repairedSets} sets repaired along the way`, examples);
    expect(sets).toBeGreaterThan(3000);
    expect(hard).toBe(0);
  }, 300000);

  it('auto-fill and niche role sets are sane', () => {
    const model = synergyModel(dex, FMT);
    let n = 0; const bad = [];
    for (const k of model.pool) {
      const c = model.cand(k);
      if (!c || !c.set.moves.length) continue;
      n++;
      const h = hardIssues(dex, c.set, { trickRoom: (c.set.moves || []).includes('Trick Room') });
      if (h.length) bad.push(`${k}: ${h.map((x) => x.text).join('; ')}`);
    }
    console.log(`auto-fill base sets: ${n} checked, ${bad.length} with hard conflicts`, bad.slice(0, 8));
    // a min-Speed nature is only a conflict without Trick Room on the team; the base set has no team, so ignore that one
    expect(bad.filter((b) => !/lowers Speed without Trick Room/.test(b))).toEqual([]);
  });
});
