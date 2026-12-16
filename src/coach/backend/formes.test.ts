// In-battle formes in the manual flow: state ops, simulator seeding/extraction and the damage calc.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, getRegulation } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';
import { applyOp, createState, StateError } from './stateOps';
import { baseSpecies } from './replayUsage';
import { battleForme, formeBase, toggleFormesOf } from '../sim/formes.js';

const REG = 'champions-vgc-2026-regmd';
const sp = (o: any) => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0, ...o });
const MIMI = { species: 'Mimikyu', item: 'Life Orb', ability: 'Disguise', nature: 'Jolly', sp: sp({ hp: 2, atk: 32, spe: 32 }), moves: ['Play Rough', 'Shadow Claw', 'Shadow Sneak', 'Protect'] };
const PALA = { species: 'Palafin', item: 'Mystic Water', ability: 'Zero to Hero', nature: 'Adamant', sp: sp({ hp: 32, atk: 32, spe: 2 }), moves: ['Jet Punch', 'Wave Crash', 'Close Combat', 'Protect'] };
const GAMBIT = { species: 'Kingambit', item: 'Black Glasses', ability: 'Supreme Overlord', nature: 'Adamant', sp: sp({ hp: 2, atk: 32, spe: 32 }), moves: ['Kowtow Cleave', 'Sucker Punch', 'Iron Head', 'Protect'] };
const GARCH = { species: 'Garchomp', item: 'Choice Scarf', ability: 'Rough Skin', nature: 'Jolly', sp: sp({ hp: 2, atk: 32, spe: 32 }), moves: ['Earthquake', 'Dragon Claw', 'Rock Slide', 'Protect'] };
const team = [MIMI, PALA, GAMBIT, GARCH];

beforeAll(async () => { await installNodeSim(); await resetDb(); }, 120000);
afterAll(async () => { await shutdownNodeSim(); });

describe('formes helpers', () => {
  it('maps battle formes back to the species a set is keyed by', () => {
    expect(formeBase('Mimikyu-Busted')).toBe('Mimikyu');
    expect(baseSpecies('Palafin-Hero')).toBe('Palafin');
    expect(baseSpecies('Aegislash-Blade')).toBe('Aegislash');
    expect(baseSpecies('Charizard-Mega-Y')).toBe('Charizard');
    expect(battleForme('Garchomp')).toBeNull();
    expect(toggleFormesOf('Mimikyu').map((f: any) => f.label)).toEqual(['Disguise broken']);
  });
});

describe('Coach state: forme op', () => {
  it('accepts a valid forme, rejects another species\u2019 forme, clears with null', () => {
    const st: any = createState(getRegulation(REG), team, team, [0, 1, 2, 3], [0, 1, 2, 3]);
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'forme', value: 'Mimikyu-Busted' });
    expect(st.sides[1].pokemon[0].forme).toBe('Mimikyu-Busted');
    expect(() => applyOp(st, { target: 'mon', side: 1, mon: 1, field: 'forme', value: 'Mimikyu-Busted' })).toThrow(StateError);
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'forme', value: null });
    expect(st.sides[1].pokemon[0].forme).toBeUndefined();
  });

  it('the simulator is seeded with the busted forme (benched Palafin-Hero too) and keeps it', async () => {
    const st: any = createState(getRegulation(REG), team, team, [0, 1, 2, 3], [0, 1, 2, 3]);
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'forme', value: 'Mimikyu-Busted' });
    applyOp(st, { target: 'mon', side: 1, mon: 1, field: 'forme', value: 'Palafin-Hero' }); // on the field
    applyOp(st, { target: 'mon', side: 0, mon: 1, field: 'forme', value: 'Palafin-Hero' });
    const i: any = await api.scenarioInspect(st);
    expect(i.ok).not.toBe(false);
    // the speed list comes from the simulator's Pokémon: Hero Palafin is listed with its Hero stats
    expect(i.speeds.some((x: any) => x.side === 'p2' && /Palafin/.test(x.species))).toBe(true);
    // play a turn where everyone Protects / does nothing that changes formes; the extracted state keeps them
    const p1 = i.p1Actions.find((a: any) => a.slots.every((s: any) => s.kind === 'move' && s.move === 'Protect'));
    const p2 = i.p2Actions.find((a: any) => a.slots.every((s: any) => s.kind === 'move' && s.move === 'Protect'));
    const r: any = await api.scenarioTurn({ state: st, p1Key: p1.key, p2Key: p2.key, seed: 1 });
    const ins = r.state;
    expect(ins.sides[1].pokemon[0].forme).toBe('Mimikyu-Busted');
    expect(ins.sides[1].pokemon[1].forme).toBe('Palafin-Hero');
    expect(ins.sides[0].pokemon[1].forme).toBe('Palafin-Hero');
  }, 120000);

  it('"Play it out": a hit on an intact Disguise does no damage, busts Mimikyu and the coach state shows it', async () => {
    const st: any = createState(getRegulation(REG), [GAMBIT, GARCH, PALA, MIMI], team, [0, 1, 2, 3], [0, 1, 2, 3]);
    const insp: any = await api.scenarioInspect(st);
    // both of mine attack their Mimikyu (slot A); they Protect with nothing / just attack
    const p1 = insp.p1Actions.find((a: any) => a.slots.every((s: any) => s.kind === 'move' && s.target === 1 && !s.mega && /Iron Head|Dragon Claw/.test(s.move)))
      || insp.p1Actions.find((a: any) => a.slots[0].kind === 'move' && a.slots[0].target === 1 && /Iron Head/.test(a.slots[0].move));
    const p2 = insp.p2Actions.find((a: any) => a.slots.every((s: any) => s.kind === 'move' && /Protect/.test(s.move) === false) && a.slots[0].move === 'Shadow Sneak') || insp.p2Actions[0];
    expect(p1).toBeTruthy();
    const r: any = await api.scenarioTurn({ state: st, p1Key: p1.key, p2Key: p2.key, seed: 3 });
    const log = r.log.join('\n');
    expect(log).toMatch(/Disguise/);
    expect(r.state.sides[1].pokemon[0].forme).toBe('Mimikyu-Busted');
    // and the next turn still analyses fine
    const again: any = await api.scenarioInspect(r.state);
    expect(again.p1Actions.length).toBeGreaterThan(0);
  }, 120000);
});

describe('Damage calc: Disguise', () => {
  const req = (forme: string | null) => ({ regulationId: REG, detail: true, attacker: { set: GAMBIT, hpPercent: 100, status: '', boosts: {} },
    defender: { set: MIMI, hpPercent: 100, status: '', boosts: {}, forme }, moves: ['Iron Head', 'Swords Dance'] });
  it('intact Disguise: blocked (0 now, 1/8 chip), numbers are for the next hit', async () => {
    const r: any = await api.damage(req(null));
    const ih = r.results[0];
    expect(ih.blockedBy).toBe('Disguise');
    expect(ih.blockedChipPct).toBe(12.5);
    expect(ih.ohkoChance).toEqual({ nonCrit: 0, withCrit: 0 });
    expect(ih.koLabel).toBe('Blocked by Disguise');
    expect(ih.note).toMatch(/Disguise takes this hit/);
    expect(r.results[1].status).toBe(true);
  }, 120000);
  it('broken Disguise: normal damage, still cross-checked with the simulator', async () => {
    const r: any = await api.damage(req('Mimikyu-Busted'));
    const ih = r.results[0];
    expect(ih.blockedBy).toBeUndefined();
    expect(ih.maxPct).toBeGreaterThan(0);
    expect(ih.crossCheck).toBe('match');
  }, 120000);
  it('Palafin-Hero hits harder than Zero forme', async () => {
    const mk = (forme: string | null) => api.damage({ regulationId: REG, attacker: { set: PALA, hpPercent: 100, status: '', boosts: {}, forme }, defender: { set: GAMBIT, hpPercent: 100, status: '', boosts: {} }, moves: ['Wave Crash'] });
    const zero: any = await mk(null), hero: any = await mk('Palafin-Hero');
    expect(hero.results[0].maxPct).toBeGreaterThan(zero.results[0].maxPct * 1.5);
    expect(hero.results[0].crossCheck).toBe('match');
  }, 120000);
});
