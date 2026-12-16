// Live mode: the coach must know which Pokémon were brought (and only ever suggest those).
// Replay-driven: a real Champions VGC log (JohnB brought Mimikyu, Aegislash, Palafin, Morpeko; Greninja and Castform
// stayed home). Its team-preview lines are reordered so that "pad from preview order" (the old behaviour) would put
// the two stay-home Pokémon into his brought four — the bug John hit.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { LiveBattle } from './protocol';
import { api, getRegulation } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';

const REG = 'champions-vgc-2026-regmd';
const BROUGHT = ['Mimikyu', 'Aegislash', 'Palafin', 'Morpeko'];
const HOME = ['Greninja', 'Castform'];
const raw = readFileSync(join(__dirname, '__fixtures__', 'formes-vgc-a.log'), 'utf8').split('\n');
// preview order: Mimikyu, Greninja, Castform, Aegislash, Palafin, Morpeko
const pokeLines = raw.filter(l => l.startsWith('|poke|p1|'));
const by = (sp: string) => pokeLines.find(l => l.startsWith(`|poke|p1|${sp},`))!;
const reordered = ['Mimikyu', 'Greninja', 'Castform', 'Aegislash', 'Palafin', 'Morpeko'].map(by);
const LOG: string[] = []; { let k = 0; for (const l of raw) LOG.push(l.startsWith('|poke|p1|') ? reordered[k++] : l); }

const guess = async (sp: string) => (await api.guessSet(sp, REG)).set;
const speciesOf = (st: any, si: number) => st.sides[si].pokemon.map((m: any) => m.set.species);

beforeAll(async () => { await installNodeSim(); await resetDb(); }, 180000);
afterAll(async () => { await shutdownNodeSim(); });

describe('Live: which Pokémon he brought', () => {
  it('without his answer: only the Pokémon seen on the field, never padded from team preview', async () => {
    const R: any = getRegulation(REG);
    const b = new LiveBattle('x', 'JohnB');
    let checkedTurn1 = false;
    for (const ln of LOG) {
      b.feed(ln);
      if (ln !== '|turn|1') continue;
      const r = await b.toCoachState(null, null, R, { guessSet: guess });
      const sp = speciesOf(r.state, 0);
      expect(sp.sort()).toEqual(['Aegislash', 'Mimikyu']);
      for (const h of HOME) expect(sp).not.toContain(h);
      expect(r.myBringUnknown).toBe(2);
      checkedTurn1 = true;
    }
    expect(checkedTurn1).toBe(true);
  }, 300000);

  it('with his answer: the state holds exactly his four, and the replacement after a faint is only from those', async () => {
    const R: any = getRegulation(REG);
    const b = new LiveBattle('x', 'JohnB');
    let sawForce = false;
    for (const ln of LOG) {
      b.feed(ln);
      if (!ln.startsWith('|turn|') && !(ln.startsWith('|upkeep') && b.phase === 'forceSwitch')) continue;
      if (!b.started) continue;
      const r = await b.toCoachState(null, null, R, { guessSet: guess, myBring: BROUGHT });
      const sp = speciesOf(r.state, 0);
      expect(sp.length).toBe(4);
      for (const s of sp) expect(BROUGHT.some(x => s.startsWith(x))).toBe(true);
      expect(r.myBringUnknown).toBe(0);
      if (r.forceSwitch?.includes(0) && !sawForce) {
        sawForce = true;
        const rr: any = await api.rankReplacements(r.state, { n: 4 });
        expect(rr.options.length).toBeGreaterThan(0);
        for (const o of rr.options) for (const i of o.switchIn) {
          const s = r.state.sides[0].pokemon[i].set.species;
          for (const h of HOME) expect(s).not.toContain(h);
          expect(r.state.sides[0].pokemon[i].fainted).toBe(false);
        }
      }
    }
    expect(sawForce).toBe(true);
  }, 300000);

  it('opponent: once all four of theirs have shown up the other two are dropped; before that the likeliest are assumed', async () => {
    const R: any = getRegulation(REG);
    const b = new LiveBattle('x', 'JohnB');
    for (const ln of LOG) {
      b.feed(ln);
      if (!ln.startsWith('|turn|')) continue;
      const seen = b.order.p2.map(i => b.mons.p2[i].setSpecies);
      const pv = b.preview.p2.map(x => x.replace(/-\*$/, ''));
      const likely = [...pv].reverse(); // pretend the model ranks the last preview entries likeliest
      const r = await b.toCoachState(null, null, R, { guessSet: guess, myBring: BROUGHT, oppLikely: likely });
      const sp = speciesOf(r.state, 1);
      expect(sp.length).toBe(4);
      for (const s of seen) expect(sp).toContain(s);
      if (seen.length < 4) {
        const padded = sp.filter((s: string) => !seen.includes(s));
        // padding follows the likelihood order, not preview order
        const expected = likely.filter(x => !seen.includes(x)).slice(0, 4 - seen.length);
        expect(padded).toEqual(expected);
      } else expect(sp.sort()).toEqual([...seen].sort());
    }
    // this log reveals only 3 of theirs; the drop rule is covered by the second fixture below
    const b2 = new LiveBattle('y', 'JohnB');
    for (const ln of readFileSync(join(__dirname, '__fixtures__', 'formes-vgc-mimikyu.log'), 'utf8').split('\n')) b2.feed(ln);
    const r2 = await b2.toCoachState(null, null, R, { guessSet: guess, myBring: ['Greninja', 'Castform', 'Mimikyu', 'Aegislash'] });
    expect(speciesOf(r2.state, 1).sort()).toEqual(['Garchomp', 'Incineroar', 'Rillaboom', 'Sneasler']);
  }, 300000);
});
