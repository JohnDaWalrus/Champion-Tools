// Reg M-D data layer for the damage calculator (src/coach/sim/calcData.js + calcChampions.js):
//  - every species / Mega legal in Reg M-C and Reg M-D (doubles + singles) and every damaging move it can
//    learn calculates without errors (no "no data", no NaN);
//  - new Reg M-D species, Megas, moves and items agree roll-for-roll with the Showdown simulator;
//  - species the library already knew give exactly the stock library numbers;
//  - the opt-in detail output and the new field/side options.
import { test, expect } from 'vitest';
import assert from 'node:assert/strict';
import * as calc from '@smogon/calc';
import { calculateChampions as stockChampions } from '@smogon/calc/dist/mechanics/champions';
import { damage, showdownRolls } from '../damage.js';
import { buildChampionsGeneration, championsGen } from '../calcData.js';
import * as dex from '../dex.js';
import { toID } from '../ps.js';

const MD = 'champions-vgc-2026-regmd';
const MD_SINGLES = 'champions-bss-regmd';
const MC = 'champions-vgc-2026-regmc';
const MC_SINGLES = 'champions-bss-regmc';
const ALL_REGS = [MD, MD_SINGLES, MC, MC_SINGLES];

const P = (set, x = {}) => Object.assign({ set, hpPercent: 100, boosts: {}, status: '' }, x);
const mon = (species, ability, extra = {}) => ({ species, ability, item: '', nature: 'Serious', sp: {}, moves: ['Tackle'], ...extra });
const SNORLAX = mon('Snorlax', 'Thick Fat');
const GARCHOMP = mon('Garchomp', 'Rough Skin', { nature: 'Jolly', sp: { hp: 2, atk: 32, spe: 32 } });

function legalForms(regId) {
  const out = [];
  for (const s of dex.legalSpecies(regId)) {
    out.push({ species: s.name, label: s.name, ability: s.abilities[0], item: '', isMega: false });
    for (const m of s.megaFormes) out.push({ species: s.name, label: m.name, ability: s.abilities[0], item: m.requiredItem, isMega: true });
  }
  return out;
}

test('data layer: Showdown Champions dex fills the gaps of the library data', () => {
  const { info } = buildChampionsGeneration();
  const gen = championsGen();
  expect(gen.num).toBe(0);
  for (const n of ['Regidrago', 'Regieleki', 'Regigigas', 'Latios-Mega', 'Latias-Mega', 'Heatran-Mega', 'Tatsugiri-Curly-Mega', 'Greninja-Bond', 'Porygon-Z', 'Dondozo', 'Cobalion', 'Flygon', 'Aegislash']) {
    assert.ok(gen.species.get(toID(n)), n);
  }
  for (const m of ['Dragon Energy', 'Magma Storm', 'Order Up', 'Crush Grip', 'Thunder Cage', 'Mist Ball', 'Luster Purge']) assert.ok(gen.moves.get(toID(m)), m);
  for (const i of ['Choice Band', 'Choice Specs', 'Assault Vest', 'Latiosite', 'Heatranite', 'Tatsugirinite']) assert.ok(gen.items.get(toID(i)), i);
  expect(gen.items.get('latiosite').megaStone).toEqual({ Latios: 'Latios-Mega' });
  expect(gen.species.get('latiosmega').baseStats).toEqual({ hp: 80, atk: 130, def: 100, spa: 160, spd: 120, spe: 110 });
  expect(gen.moves.get('dragonenergy')).toMatchObject({ basePower: 150, type: 'Dragon', category: 'Special', target: 'allAdjacentFoes' });
  // stock entries are untouched (same object the library returns)
  expect(gen.species.get('garchomp')).toEqual(calc.Generations.get(0).species.get('garchomp'));
  expect(info.speciesAdded).toBeGreaterThan(30);
});

test('coverage: every Reg M-C / M-D species and Mega (doubles + singles) and every damaging move it learns calculates', () => {
  // union of (form, move) over the four regulations, each run through damage() in its own regulation
  const seen = new Set();
  let checked = 0;
  const failures = [];
  for (const regId of ALL_REGS) {
    for (const f of legalForms(regId)) {
      const moves = dex.legalMoves(regId, f.species).filter(m => m.category !== 'Status').map(m => m.name)
        .filter(m => { const k = `${regId.includes('bss') ? 's' : 'd'}|${f.label}|${m}`; if (seen.has(k)) return false; seen.add(k); return true; });
      if (!moves.length) continue;
      const set = mon(f.species, f.ability, { item: f.item });
      const def = f.species === 'Snorlax' ? GARCHOMP : SNORLAX;
      let r;
      try {
        r = damage({ regulationId: regId, attacker: P(set, { isMega: f.isMega }), defender: P(def), moves, crossCheck: false });
      } catch (e) { failures.push(`${regId} ${f.label}: ${e.message}`); continue; }
      for (const e of r.results) {
        checked++;
        if (e.error) { failures.push(`${regId} ${f.label} ${e.move}: ${e.error}`); continue; }
        if (e.status) continue;
        if (!Array.isArray(e.rolls) || ![1, 16].includes(e.rolls.length) || e.rolls.some(d => !Number.isFinite(d))) failures.push(`${regId} ${f.label} ${e.move}: bad rolls ${e.rolls}`);
      }
    }
  }
  console.log(`coverage: ${checked} species/move pairs calculated, ${failures.length} failures`);
  expect(failures).toEqual([]);
  expect(checked).toBeGreaterThan(20000);
}, 600000);

function sameAsSim(req, move, label) {
  const r = damage({ ...req, moves: [move] }).results[0];
  assert.ok(!r.error, `${label}: ${r.error}`);
  const sim = showdownRolls(req, move, false, r.hits || 1).rolls;
  assert.deepEqual(r.calcRolls, sim, `${label}: calc ${r.calcRolls} vs sim ${sim}`);
  assert.equal(r.crossCheck, 'match', label);
  assert.equal(r.source, '@smogon/calc', label);
  assert.ok(!r.warning, label);
  const crit = damage({ ...req, moves: [move], crit: true }).results[0];
  assert.deepEqual(crit.calcRolls, showdownRolls(req, move, true).rolls, `${label} (crit)`);
  return r;
}

const SPOT = [];
function spot(label, req, move) {
  const r = sameAsSim({ regulationId: MD, ...req }, move, label);
  SPOT.push(`${label}: ${r.rolls[0]}-${r.rolls[15]} (${r.minPct}-${r.maxPct}%) calc = sim`);
  return r;
}

test('spot checks: new Reg M-D species, Megas and items match the Showdown simulator roll for roll', () => {
  const regidrago = mon('Regidrago', "Dragon's Maw", { nature: 'Modest', sp: { hp: 32, spa: 32 }, moves: ['Dragon Energy', 'Draco Meteor'] });
  const latios = mon('Latios', 'Levitate', { item: 'Latiosite', nature: 'Timid', sp: { spa: 32, spe: 32 }, moves: ['Luster Purge', 'Draco Meteor', 'Psychic'] });
  const heatran = mon('Heatran', 'Flash Fire', { item: 'Leftovers', nature: 'Modest', sp: { hp: 32, spa: 32 }, moves: ['Magma Storm', 'Heat Wave'] });
  const regieleki = mon('Regieleki', 'Transistor', { nature: 'Timid', sp: { spa: 32, spe: 32 }, moves: ['Thunderbolt', 'Electro Ball'] });
  const tatsu = mon('Tatsugiri', 'Commander', { item: 'Tatsugirinite', nature: 'Modest', sp: { spa: 32, spe: 32 }, moves: ['Draco Meteor', 'Muddy Water'] });
  const incin = mon('Incineroar', 'Intimidate', { nature: 'Careful', sp: { hp: 32, spd: 32 } });
  const whims = mon('Whimsicott', 'Prankster', { sp: { hp: 32, def: 2 } });
  spot('Regidrago Dragon Energy -> Garchomp', { attacker: P(regidrago), defender: P(GARCHOMP) }, 'Dragon Energy');
  spot('Regidrago Dragon Energy at 50% HP -> Garchomp', { attacker: P(regidrago, { hpPercent: 50 }), defender: P(GARCHOMP) }, 'Dragon Energy');
  spot('Regidrago Draco Meteor -> Incineroar', { attacker: P(regidrago), defender: P(incin) }, 'Draco Meteor');
  spot('Mega Latios Luster Purge -> Garchomp', { attacker: P(latios, { isMega: true }), defender: P(GARCHOMP) }, 'Luster Purge');
  spot('Mega Latios Draco Meteor -> Garchomp', { attacker: P(latios, { isMega: true }), defender: P(GARCHOMP) }, 'Draco Meteor');
  spot('Heatran Magma Storm -> Whimsicott', { attacker: P(heatran), defender: P(whims) }, 'Magma Storm');
  spot('Heatran Heat Wave (spread) -> Whimsicott', { attacker: P(heatran), defender: P(whims) }, 'Heat Wave');
  spot('Heatran Heat Wave (single target) -> Whimsicott', { attacker: P(heatran), defender: P(whims), spread: false }, 'Heat Wave');
  spot('Mega Heatran Heat Wave -> Incineroar', { attacker: P({ ...heatran, item: 'Heatranite' }, { isMega: true }), defender: P(incin) }, 'Heat Wave');
  spot('Regieleki Thunderbolt -> Incineroar', { attacker: P(regieleki), defender: P(incin) }, 'Thunderbolt');
  spot('Regieleki Electro Ball -> Snorlax', { attacker: P(regieleki), defender: P(SNORLAX) }, 'Electro Ball');
  spot('Mega Tatsugiri Draco Meteor -> Garchomp', { attacker: P(tatsu, { isMega: true }), defender: P(GARCHOMP) }, 'Draco Meteor');
  spot('Mega Tatsugiri Muddy Water -> Incineroar', { attacker: P(tatsu, { isMega: true }), defender: P(incin) }, 'Muddy Water');
  // Reg M-D items on new species
  const bandDrago = mon('Regidrago', "Dragon's Maw", { item: 'Choice Band', nature: 'Adamant', sp: { hp: 32, atk: 32 }, moves: ['Dragon Claw', 'Outrage'] });
  const specsLatios = { ...latios, item: 'Choice Specs' };
  const avTran = { ...heatran, item: 'Assault Vest' };
  const bandRegi = spot('Choice Band Regidrago Dragon Claw -> Garchomp', { attacker: P(bandDrago), defender: P(GARCHOMP) }, 'Dragon Claw');
  expect(bandRegi.itemsAppliedByCoach).toEqual(['Choice Band']);
  spot('Choice Band Regidrago Outrage +1 -> Heatran', { attacker: P(bandDrago, { boosts: { atk: 1 } }), defender: P(heatran) }, 'Outrage');
  const specs = spot('Choice Specs Latios Draco Meteor -> Garchomp', { attacker: P(specsLatios), defender: P(GARCHOMP) }, 'Draco Meteor');
  expect(specs.itemsAppliedByCoach).toEqual(['Choice Specs']);
  const av = spot('Regieleki Thunderbolt -> Assault Vest Heatran', { attacker: P(regieleki), defender: P(avTran) }, 'Thunderbolt');
  expect(av.itemsAppliedByCoach).toEqual(['Assault Vest']);
  spot('Regidrago Draco Meteor -> Assault Vest Heatran (+1 SpD)', { attacker: P(regidrago), defender: P(avTran, { boosts: { spd: 1 } }) }, 'Draco Meteor');
  // Band is applied once: exactly 1.5x Attack, same as a +1 boost without the item would NOT be (sanity vs. no item)
  const noBand = damage({ regulationId: MD, attacker: P({ ...bandDrago, item: 'Leftovers' }), defender: P(GARCHOMP), moves: ['Dragon Claw'] }).results[0];
  expect(bandRegi.rolls[15]).toBeGreaterThan(noBand.rolls[15] * 1.4);
  expect(bandRegi.rolls[15]).toBeLessThan(noBand.rolls[15] * 1.6);
  console.log('spot checks\n  ' + SPOT.join('\n  '));
}, 120000);

test('stock agreement: species the library already knew give exactly the library numbers', () => {
  const stock = calc.Generations.get(0);
  const cases = [
    [mon('Garchomp', 'Rough Skin', { nature: 'Jolly', sp: { atk: 32, spe: 32 } }), mon('Incineroar', 'Intimidate', { sp: { hp: 32, def: 32 } }), 'Earthquake', {}],
    [mon('Kingambit', 'Supreme Overlord', { nature: 'Adamant', sp: { atk: 32 } }), mon('Sinistcha', 'Hospitality', { sp: { hp: 32 } }), 'Kowtow Cleave', {}],
    [mon('Gholdengo', 'Good as Gold', { nature: 'Modest', sp: { spa: 32 } }), mon('Whimsicott', 'Prankster'), 'Make It Rain', {}],
    [mon('Charizard', 'Solar Power', { item: 'Charizardite Y', nature: 'Timid', sp: { spa: 32 } }), mon('Garchomp', 'Rough Skin'), 'Heat Wave', { weather: 'Sun' }],
    [mon('Pelipper', 'Drizzle', { nature: 'Modest', sp: { spa: 32 } }), mon('Incineroar', 'Intimidate'), 'Hurricane', { weather: 'Rain' }],
    [mon('Dragonite', 'Multiscale', { item: 'Life Orb', nature: 'Adamant', sp: { atk: 32 } }), mon('Kingambit', 'Defiant'), 'Extreme Speed', {}],
    [mon('Sylveon', 'Pixilate', { nature: 'Modest', sp: { spa: 32 } }), mon('Garchomp', 'Rough Skin'), 'Hyper Voice', { terrain: 'Misty' }],
    [mon('Azumarill', 'Huge Power', { nature: 'Adamant', sp: { atk: 32 } }), mon('Garchomp', 'Rough Skin', { item: 'Yache Berry' }), 'Play Rough', {}],
  ];
  const lines = [];
  let agree = 0;
  for (const [a, d, move, f] of cases) {
    const mk = (g, s) => new calc.Pokemon(g, s.species, { item: s.item || undefined, ability: s.ability, nature: s.nature, evs: s.sp });
    const field = new calc.Field({ gameType: 'Doubles', weather: f.weather, terrain: f.terrain });
    const stockRes = stockChampions(stock, mk(stock, a), mk(stock, d), new calc.Move(stock, move), field.clone());
    const ours = damage({ regulationId: MD, attacker: P(a), defender: P(d), moves: [move], field: { weather: f.weather && f.weather.toLowerCase(), terrain: f.terrain && f.terrain.toLowerCase() }, crossCheck: false }).results[0];
    const same = JSON.stringify(stockRes.damage) === JSON.stringify(ours.calcRolls);
    if (same) agree++;
    lines.push(`${a.species} ${move} -> ${d.species}: ${same ? 'identical' : `stock ${stockRes.damage} vs ours ${ours.calcRolls}`}`);
  }
  console.log(`stock agreement ${agree}/${cases.length}\n  ` + lines.join('\n  '));
  expect(agree).toBe(cases.length);
});

test('detail output: koText (with residual recovery), descText, rolls, hpRange, pctRange', () => {
  const heatran = mon('Heatran', 'Flash Fire', { item: 'Leftovers', nature: 'Bold', sp: { hp: 32, def: 32 } });
  const garchomp = mon('Garchomp', 'Rough Skin', { nature: 'Adamant', sp: { atk: 32, spe: 32 } });
  const plain = damage({ regulationId: MD, attacker: P(garchomp), defender: P(heatran), moves: ['Dragon Claw'] }).results[0];
  expect(plain.koText).toBeUndefined();
  expect(plain.descText).toBeUndefined();
  const lefties = mon('Snorlax', 'Thick Fat', { item: 'Leftovers', nature: 'Impish', sp: { hp: 32, def: 32 } });
  const r = [damage({ regulationId: MD, attacker: P(garchomp), defender: P(heatran), moves: ['Earthquake'], detail: true }).results[0],
    damage({ regulationId: MD, attacker: P(garchomp), defender: P(lefties), moves: ['Dragon Claw'], detail: true }).results[0]];
  for (const e of r) {
    expect(e.rolls).toHaveLength(16);
    expect(e.hpRange).toEqual([e.rolls[0], e.rolls[15]]);
    expect(e.pctRange).toEqual([e.minPct, e.maxPct]);
    expect(typeof e.koText).toBe('string');
    expect(e.descText).toMatch(/Garchomp .* vs\. .*(Heatran|Snorlax)/);
    expect(e.descText).not.toMatch(/smogon/i);
  }
  expect(r[1].koText).toMatch(/after Leftovers recovery/);
  expect(r[1].koText).toMatch(/HKO/);
  expect(r[0].koText).toMatch(/OHKO/);
  // Grassy Terrain recovery
  const g = damage({ regulationId: MD, attacker: P(garchomp), defender: P({ ...lefties, item: '' }), moves: ['Dragon Claw'], field: { terrain: 'grassy' }, detail: true }).results[0];
  expect(g.koText).toMatch(/Grassy Terrain recovery/);
  // descText names Choice Band in detail mode (the default desc keeps the desktop wording)
  const band = damage({ regulationId: MD, attacker: P({ ...garchomp, item: 'Choice Band' }), defender: P(heatran), moves: ['Earthquake'], detail: true }).results[0];
  expect(band.descText).toMatch(/Choice Band Garchomp/);
  expect(band.desc).not.toMatch(/Choice Band/);
  console.log('detail sample:', r[1].koText, '|', r[1].descText);
});

test('options: crit, spread, Helping Hand, Friend Guard, screens, Ruin, Battery/Power Spot, Intimidate, burn, gravity', () => {
  const garchomp = mon('Garchomp', 'Rough Skin', { nature: 'Adamant', sp: { atk: 32, spe: 32 } });
  const latios = mon('Latios', 'Levitate', { nature: 'Modest', sp: { spa: 32, spe: 32 } });
  const incin = mon('Incineroar', 'Intimidate', { sp: { hp: 32 } });
  const base = { regulationId: MD, attacker: P(garchomp), defender: P(incin) };
  const check = (label, req, move) => {
    const e = damage({ ...req, moves: [move] }).results[0];
    assert.ok(!e.error, e.error);
    assert.equal(e.crossCheck, 'match', `${label}: calc ${e.calcRolls} vs sim ${e.showdownRolls}`);
    return e;
  };
  const plain = check('plain', base, 'Earthquake');
  const crit = check('crit', { ...base, crit: true }, 'Earthquake');
  expect(crit.rolls).toEqual(plain.critRolls);
  const single = check('no spread', { ...base, spread: false }, 'Earthquake');
  expect(single.rolls[15]).toBeGreaterThan(plain.rolls[15]);
  const hh = check('helping hand', { ...base, attackerSide: { helpingHand: true } }, 'Earthquake');
  expect(hh.rolls[15]).toBeGreaterThan(plain.rolls[15]);
  const fg = check('friend guard', { ...base, defenderSide: { friendGuard: true } }, 'Earthquake');
  expect(fg.rolls[15]).toBeLessThan(plain.rolls[15]);
  check('reflect', { ...base, defenderSide: { reflect: 5 } }, 'Dragon Claw');
  check('light screen', { ...base, attacker: P(latios), defenderSide: { lightScreen: 5 } }, 'Draco Meteor');
  check('aurora veil', { ...base, defenderSide: { auroraVeil: 5 } }, 'Dragon Claw');
  const sword = check('sword of ruin', { ...base, field: { swordOfRuin: true } }, 'Dragon Claw');
  expect(sword.rolls[15]).toBeGreaterThan(check('dc', base, 'Dragon Claw').rolls[15]);
  check('beads of ruin', { ...base, attacker: P(latios), field: { beadsOfRuin: true } }, 'Draco Meteor');
  check('tablets of ruin', { ...base, field: { tabletsOfRuin: true } }, 'Dragon Claw');
  check('vessel of ruin', { ...base, attacker: P(latios), field: { vesselOfRuin: true } }, 'Draco Meteor');
  check('battery', { ...base, attacker: P(latios), attackerSide: { battery: true } }, 'Draco Meteor');
  check('power spot', { ...base, attackerSide: { powerSpot: true } }, 'Dragon Claw');
  check('intimidate', { ...base, attacker: P(garchomp, { boosts: { atk: -1 } }) }, 'Dragon Claw');
  check('burn', { ...base, attacker: P(garchomp, { status: 'brn' }) }, 'Dragon Claw');
  check('rain + electric terrain', { ...base, attacker: P(mon('Regieleki', 'Transistor', { sp: { spa: 32 } })), field: { weather: 'rain', terrain: 'electric' } }, 'Thunderbolt');
  const grav = check('gravity: Ground hits Levitate', { ...base, defender: P(latios), field: { gravityTurns: 5 } }, 'Earthquake');
  expect(grav.rolls[15]).toBeGreaterThan(0);
  // singles: partner-only effects are calculated but cannot be simulator-checked
  const s = damage({ regulationId: MD_SINGLES, attacker: P(garchomp), defender: P(incin), moves: ['Dragon Claw'], field: { swordOfRuin: true } }).results[0];
  expect(s.crossCheck).toBe('unavailable');
  expect(s.warning).toMatch(/partner/);
});

test('user-facing messages never name the library', () => {
  const r = damage({ regulationId: MD, attacker: P(mon('Garchomp', 'Rough Skin', { item: 'Not A Real Item' })), defender: P(SNORLAX), moves: ['Earthquake', 'Not A Real Move'], crossCheck: false }).results;
  for (const e of r) for (const k of ['warning', 'error']) if (e[k]) expect(e[k]).not.toMatch(/smogon|calc's|@/i);
  expect(r[1].error).toMatch(/^Couldn't calculate this move/);
  expect(() => damage({ regulationId: MD, attacker: P(mon('Notapokemon', 'Static')), defender: P(SNORLAX), moves: ['Tackle'] })).toThrow(/Champions Pokédex/);
});
