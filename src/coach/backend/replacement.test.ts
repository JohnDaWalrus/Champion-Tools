import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { api, getRegulation } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';
import { applyOp, createState, StateError } from './stateOps';
import * as sf from './showdownFormat';

const REG = 'champions-vgc-2026-regmd';
const T1 = fs.readFileSync(path.join(__dirname, '../sim/test/teams/team1.txt'), 'utf8');
const T2 = fs.readFileSync(path.join(__dirname, '../sim/test/teams/team2.txt'), 'utf8');
beforeAll(async () => { await installNodeSim(); await resetDb(); }, 120000);
afterAll(async () => { await shutdownNodeSim(); });

const noProtect = (a: any) => !/Protect|Detect|Switch/.test(a.label);

async function koSetup() {
  const mine = sf.parseTeam(T1).sets, opp = sf.parseTeam(T2).sets;
  const b: any = await api.createBattle({ name: 'repl', regulationId: REG, mySets: mine, opponentSets: opp, myBring: [0, 1, 2, 3], opponentBring: [0, 1, 2, 3] });
  // opponent's Gholdengo (foe A) at 1% HP, so any hit knocks it out
  await api.patchState(b.id, [{ target: 'mon', side: 1, mon: 0, field: 'hpPercent', value: 1 }]);
  const insp: any = await api.inspect(b.id);
  const p1 = insp.p1Actions.find((a: any) => a.slots.every((s: any) => s.kind === 'move' && s.target === 1 && !s.mega && !/Protect|Detect/.test(s.move)));
  const p2 = insp.p2Actions.find(noProtect);
  return { b, p1, p2 };
}

describe('Coach: replacing a fainted Pokémon', () => {
  it('the opponent replacement the user picks is the one that comes in (end of turn), and analysis then uses it', async () => {
    const { b, p1, p2 } = await koSetup();
    expect(p1).toBeTruthy(); expect(p2).toBeTruthy();
    const st = (await api.battle(b.id)).state;
    let r: any = null; let seed = 1;
    for (; seed < 12; seed++) {
      r = await api.scenarioTurn({ state: st, p1Key: p1.key, p2Key: p2.key, seed, p2Replacements: [3] });
      if (r.state.sides[1].pokemon[0].fainted) break;
    }
    if (!r.state.sides[1].pokemon[0].fainted) console.log(p1.label, '|', p2.label, JSON.stringify(st.sides[1].pokemon[0]).slice(0, 300), r.log.join('\n'));
    expect(r.state.sides[1].pokemon[0].fainted).toBe(true);
    expect(r.switchedIn.p2).toContain(3);
    expect(r.state.sides[1].active).toContain(3); // Pelipper, not Dragonite
    const other: any = await api.scenarioTurn({ state: st, p1Key: p1.key, p2Key: p2.key, seed, p2Replacements: [2] });
    expect(other.state.sides[1].active).toContain(2);
    // record it as a turn: the replacement is stored in the event and survives rebuilds
    await api.recordTurn(b.id, { events: [{ type: 'sim', p1Key: p1.key, p2Key: p2.key, seed, p2Replacements: [3] }], chosenActionKey: p1.key });
    const after: any = await api.battle(b.id);
    expect(after.state.sides[1].active).toContain(3);
    const insp: any = await api.inspect(b.id);
    expect(insp.state.sides[1].active).toContain(3);
    expect(insp.speeds.some((x: any) => x.side === 'p2' && x.species === 'Pelipper')).toBe(true);
  }, 120000);

  it('swapBrought: a Pokémon outside the assumed brought four replaces an unseen benched one', () => {
    const reg = getRegulation(REG);
    const opp = sf.parseTeam(T2).sets;
    const st: any = createState(reg, sf.parseTeam(T1).sets, opp, [0, 1, 2, 3], [0, 1, 2, 3]);
    applyOp(st, { target: 'side', side: 1, field: 'swapBrought', value: { mon: 2, set: opp[5], teamIndex: 5 } });
    expect(st.sides[1].pokemon[2].set.species).toBe('Farigiraf');
    expect(st.sides[1].pokemon[2].teamIndex).toBe(5);
    expect(() => applyOp(st, { target: 'side', side: 1, field: 'swapBrought', value: { mon: 0, set: opp[4] } })).toThrow(StateError); // on the field
    expect(() => applyOp(st, { target: 'side', side: 1, field: 'swapBrought', value: { mon: 3, set: opp[5] } })).toThrow(StateError); // duplicate species
  });

  it('a species typed in mid-battle gets a guessed set', async () => {
    const r: any = await api.guessSet('arcanine', REG);
    expect(r.set.species).toBe('Arcanine');
    expect(r.set.moves.length).toBeGreaterThan(0);
    expect(r.note).toMatch(/Guessed set/);
  }, 60000);

  it('rankReplacements: every bench option is simulated and ranked by win rate', async () => {
    const reg = getRegulation(REG);
    const st: any = createState(reg, sf.parseTeam(T1).sets, sf.parseTeam(T2).sets, [0, 1, 2, 3], [0, 1, 2, 3]);
    applyOp(st, { target: 'mon', side: 0, mon: 0, field: 'fainted', value: true });
    const r: any = await api.rankReplacements(st, { n: 8, seed: 7, useBeliefs: false });
    expect(r.options.map((o: any) => o.switchIn[0]).sort()).toEqual([2, 3]);
    for (const o of r.options) { expect(o.simulations).toBe(8); expect(o.completed + o.truncated + o.errors).toBe(8); expect(o.errors).toBe(0); }
    const rates = r.options.map((o: any) => o.winRate ?? -1);
    expect(rates[0]).toBeGreaterThanOrEqual(rates[1]);
    // nothing to replace -> clear error
    const ok: any = createState(reg, sf.parseTeam(T1).sets, sf.parseTeam(T2).sets, [0, 1, 2, 3], [0, 1, 2, 3]);
    await expect(api.rankReplacements(ok, { n: 4 })).rejects.toThrow(/needs replacing/);
  }, 180000);
});

describe('Coach: Pokémon identity after switches (regression)', () => {
  it('after a faint and a replacement, HP and fainted status stay on the right Pokémon', async () => {
    const reg = getRegulation(REG);
    const st: any = createState(reg, sf.parseTeam(T1).sets, sf.parseTeam(T2).sets, [0, 1, 2, 3], [0, 1, 2, 3]);
    // golden seed 4: Incineroar faints to Hydro Pump + Make It Rain and Sinistcha comes in
    const r: any = await api.scenarioTurn({ state: st, seed: 4 });
    const mine = r.state.sides[0];
    expect(r.log.some((l: string) => l.startsWith('|faint|p1a: Incineroar'))).toBe(true);
    expect(mine.pokemon[0].set.species).toBe('Incineroar');
    expect(mine.pokemon[0].fainted).toBe(true);
    expect(mine.pokemon[2].set.species).toBe('Sinistcha');
    expect(mine.pokemon[2].fainted).toBe(false);
    expect(mine.pokemon[2].hpPercent).toBe(100);
    expect(mine.active).toEqual([2, 1]);
  }, 60000);
});

describe('Coach: a turn where only your Pokémon faints (regression)', () => {
  it('your end-of-turn replacement does not make the opponent answer the next turn with this turn\'s move', async () => {
    // Dec 2026: Garchomp + Sinistcha vs Rillaboom + Garchomp, seed 1: Sinistcha faints, p1 sends a replacement, the turn
    // ends — the old loop then checked p2's Fake Out key against turn 2's request ("not legal here").
    const opp = (await api.parseTeam('Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine', REG)).sets;
    const b: any = await api.createBattle({ name: 'x', regulationId: REG, mySets: sf.parseTeam(T1).sets, opponentSets: opp, myBring: [1, 2, 0, 3], opponentBring: [2, 4, 0, 1], opponentBringKnown: false });
    const insp: any = await api.inspect(b.id);
    const st = (await api.battle(b.id)).state;
    const bad: string[] = [];
    for (const a of insp.p2Actions) {
      try { await api.scenarioTurn({ state: st, p1Key: insp.p1Actions[0].key, p2Key: a.key, seed: 1 }); } catch (e: any) { bad.push(`${a.key}: ${e.message}`); }
    }
    expect(bad).toEqual([]);
  }, 180000);
});
