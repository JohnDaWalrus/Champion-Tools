// Field conditions in game-plan rules: weather, terrain, Tailwind (ours / theirs), Trick Room (active / not / turns left),
// screens (ours / theirs), Safeguard. Parser + rule logic + real Showdown battles where an independent sample of the raw
// battle state (stream.battle) is taken at every decision and each rule must only have fired when its condition held.
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { parsePlan, battlePlan, orderRequirements, planStats, labelRule } from '../lib/gameplan.js';
import { extractField, fieldHolds, fieldFromBattle, emptyField } from '../lib/fieldConds.js';
import { parseTeam } from '../lib/showdownText.js';
import { BattlePool } from '../lib/battlePool.js';
import { nodeRunner } from './nodeBattles.js';
import { FIELD_TEAM, FIELD_OPP, FIELD_PLAN } from './teams.js';

const FMT = 'vgc_regmd';
let dex; let team; let opp;
beforeAll(async () => {
  dex = (await loadDex()).dex;
  team = parseTeam(FIELD_TEAM, FMT).pokemon;
  opp = parseTeam(FIELD_OPP, FMT).pokemon;
});
const parse = (text) => parsePlan(dex, JSON.parse(JSON.stringify(team)), text, FMT);
const only = (text) => { const p = parse(text); expect(p.rules.filter((r) => r.problems.length)).toEqual([]); return p.rules; };

describe('plain-English field conditions', () => {
  it('John\'s phrasings', () => {
    let r = only('if they set tailwind, protect with Swampert');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ who: 'Swampert', action: 'protect', when: [{ kind: 'tailwind', side: 'theirs' }] });

    r = only('Turn 1 Swampert protects if they set tailwind'); // Turn 1 AND opponent Tailwind
    expect(r[0].when).toEqual([{ kind: 'turn', n: 1 }, { kind: 'tailwind', side: 'theirs' }]);
    expect(r[0].label).toBe('Turn 1: Swampert uses Protect, when the opponent has Tailwind');

    r = only('under trick room use Kowtow Cleave with Kingambit');
    expect(r[0]).toMatchObject({ who: 'Kingambit', action: 'move', moves: ['Kowtow Cleave'], when: [{ kind: 'trick_room' }] });

    r = only('in rain, Pelipper uses Hurricane');
    expect(r[0]).toMatchObject({ who: 'Pelipper', moves: ['Hurricane'], when: [{ kind: 'weather', value: 'rain' }] });
  });

  it('every kind, and the move names still work as moves', () => {
    const cases = [
      ['when trick room is over Farigiraf uses Trick Room', { kind: 'trick_room', not: true }, ['Trick Room']],
      ['If trick room has 1 turn left, Farigiraf uses Trick Room', { kind: 'trick_room_left', n: 1 }, ['Trick Room']],
      ['Kingambit uses Kowtow Cleave when they have reflect', { kind: 'screen', screen: 'reflect', side: 'theirs' }],
      ['behind our screens Kingambit uses Iron Head', { kind: 'screen', screen: 'any', side: 'ours' }],
      ['if they have light screen Kingambit uses Iron Head', { kind: 'screen', screen: 'lightscreen', side: 'theirs' }],
      ['if they set aurora veil Kingambit uses Iron Head', { kind: 'screen', screen: 'auroraveil', side: 'theirs' }],
      ['Under our tailwind Kingambit uses Iron Head', { kind: 'tailwind', side: 'ours' }],
      ['On psychic terrain Farigiraf uses Psychic', { kind: 'terrain', value: 'psychic' }],
      ['in grassy terrain Swampert uses Earthquake', { kind: 'terrain', value: 'grassy' }],
      ['in the sun Pelipper uses Protect', { kind: 'weather', value: 'sun' }],
      ['in sand Kingambit uses Protect', { kind: 'weather', value: 'sand' }],
      ['in snow Kingambit uses Iron Head', { kind: 'weather', value: 'snow' }],
      ['if they have safeguard Grimmsnarl uses Foul Play', { kind: 'safeguard', side: 'theirs' }],
      ['outside trick room Kingambit uses Sucker Punch', { kind: 'trick_room', not: true }],
    ];
    for (const [text, cond, moves] of cases) {
      const r = only(text);
      expect(r, text).toHaveLength(1);
      expect(r[0].when, text).toContainEqual(cond);
      if (moves) expect(r[0].moves, text).toEqual(moves);
    }
    // plain move rules with the same words stay move rules without conditions
    for (const [text, mv] of [['Turn 1 Farigiraf uses Trick Room', 'Trick Room'], ['Whimsicott uses Tailwind turn 1', 'Tailwind'], ['Turn 1 Grimmsnarl uses Reflect', 'Reflect']]) {
      const r = only(text);
      expect(r[0].moves).toEqual([mv]);
      expect(r[0].when).toEqual([{ kind: 'turn', n: 1 }]);
    }
  });

  it('a condition-only clause applies to the whole sentence; phrases are blanked before move detection', () => {
    const f = extractField('if they set tailwind, protect with swampert');
    expect(f.conds).toEqual([{ kind: 'tailwind', side: 'theirs' }]);
    expect(f.text.length).toBe('if they set tailwind, protect with swampert'.length);
    expect(f.text).not.toMatch(/tailwind/);
    const r = only('Turn 1 Farigiraf uses Trick Room. In rain, Pelipper uses Hurricane, Swampert uses Liquidation');
    expect(r.find((x) => x.who === 'Farigiraf').when).toEqual([{ kind: 'turn', n: 1 }]);
    for (const w of ['Pelipper', 'Swampert']) expect(r.find((x) => x.who === w).when).toContainEqual({ kind: 'weather', value: 'rain' });
  });

  it('rule builder output validates, labels, and survives battlePlan()', () => {
    const plan = parse('');
    const built = { id: 'u1', who: 'Swampert', action: 'protect', moves: [], target: 'auto', when: [{ kind: 'turn', n: 1 }, { kind: 'tailwind', side: 'theirs' }], once: true, priority: 3, core: true, enabled: true, source: 'builder' };
    const p2 = parsePlan(dex, JSON.parse(JSON.stringify(team)), '', FMT, 0.8, [built]);
    expect(p2.rules[0].problems).toEqual([]);
    expect(p2.rules[0].label).toBe('Turn 1: Swampert uses Protect, when the opponent has Tailwind');
    const bad = parsePlan(dex, JSON.parse(JSON.stringify(team)), '', FMT, 0.8, [{ ...built, when: [{ kind: 'weather', value: 'fog' }] }]);
    expect(bad.rules[0].problems.join()).toMatch(/Unknown weather/);
    const bp = battlePlan(p2, dex);
    expect(bp.rules[0].when).toEqual([{ kind: 'turn', n: 1 }, { kind: 'tailwind', side: 'theirs' }]);
    const tr = parsePlan(dex, JSON.parse(JSON.stringify(team)), '', FMT, 0.8, [{ ...built, when: [{ kind: 'trick_room_left', n: 2 }, { kind: 'screen', screen: 'auroraveil', side: 'ours' }] }]);
    expect(battlePlan(tr, dex).rules[0].when).toEqual([{ kind: 'trick_room_left', n: 2 }, { kind: 'screen', screen: 'auroraveil', side: 'ours' }]);
    expect(labelRule(tr.rules[0])).toMatch(/Trick Room has 2 turns or fewer left.*we have Aurora Veil/);
    expect(plan.rules).toEqual([]);
  });
});

describe('field state', () => {
  it('reads weather, terrain, Trick Room duration and both sides from a Showdown Battle', () => {
    const side = (id, conds) => ({ id, sideConditions: Object.fromEntries(conds.map((c) => [c, { duration: 3 }])) });
    const p1 = side('p1', ['tailwind', 'reflect']); const p2 = side('p2', ['auroraveil', 'safeguard']);
    p1.foe = p2; p2.foe = p1;
    const battle = { field: { weather: 'RainDance', terrain: 'psychicterrain', pseudoWeather: { trickroom: { duration: 2 } } }, sides: [p1, p2] };
    const a = fieldFromBattle(battle, 'p1');
    expect(a).toMatchObject({ weather: 'rain', terrain: 'psychic', trick_room: true, trick_room_left: 2 });
    expect(a.ours).toMatchObject({ tailwind: true, reflect: true, auroraveil: false });
    expect(a.theirs).toMatchObject({ auroraveil: true, safeguard: true, tailwind: false });
    const b = fieldFromBattle(battle, 'p2');
    expect(b.ours.auroraveil && b.theirs.tailwind).toBe(true);
    expect(fieldHolds({ kind: 'tailwind', side: 'theirs' }, a)).toBe(false);
    expect(fieldHolds({ kind: 'tailwind', side: 'theirs' }, b)).toBe(true);
    expect(fieldHolds({ kind: 'trick_room_left', n: 2 }, a)).toBe(true);
    expect(fieldHolds({ kind: 'trick_room_left', n: 1 }, a)).toBe(false);
    expect(fieldHolds({ kind: 'trick_room', not: true }, a)).toBe(false);
    expect(fieldHolds({ kind: 'screen', screen: 'any', side: 'theirs' }, a)).toBe(true);
    expect(fieldHolds({ kind: 'screen', screen: 'lightscreen', side: 'ours' }, a)).toBe(false);
    expect(fieldHolds({ kind: 'safeguard', side: 'theirs' }, a)).toBe(true);
    expect(fieldHolds({ kind: 'weather', value: 'sun' }, a)).toBe(false);
    expect(fieldHolds({ kind: 'terrain', value: 'psychic' }, a)).toBe(true);
    expect(fieldHolds({ kind: 'weather', value: 'rain' }, emptyField())).toBe(false);
    const snow = fieldFromBattle({ ...battle, field: { weather: 'snowscape', terrain: '', pseudoWeather: {} } }, 'p1');
    expect(snow).toMatchObject({ weather: 'snow', terrain: null, trick_room: false, trick_room_left: 0 });
  });
});

// Independent evaluation straight from the raw sample (Showdown ids), not through fieldConds.js
function rawHolds(w, s) {
  const side = w.side === 'theirs' ? s.p2 : s.p1;
  const weather = { raindance: 'rain', primordialsea: 'rain', sunnyday: 'sun', desolateland: 'sun', sandstorm: 'sand', snowscape: 'snow' }[s.weather] || null;
  let ok;
  if (w.kind === 'weather') ok = weather === w.value;
  else if (w.kind === 'trick_room') ok = s.trickroom > 0;
  else if (w.kind === 'tailwind') ok = side.includes('tailwind');
  else if (w.kind === 'screen') ok = w.screen === 'any' ? ['reflect', 'lightscreen', 'auroraveil'].some((c) => side.includes(c)) : side.includes(w.screen);
  else throw new Error('untested kind ' + w.kind);
  return w.not ? !ok : ok;
}

describe('real battles: field rules fire only when the condition is true', () => {
  it('opponent Tailwind, Trick Room, rain and opponent Reflect, sampled at every decision', async () => {
    const plan = parsePlan(dex, team, FIELD_PLAN, FMT);
    expect(plan.rules.map((r) => r.label)).toEqual([
      'Turn 1: Farigiraf uses Trick Room',
      'Swampert uses Protect, when the opponent has Tailwind',
      'Kingambit uses Iron Head on a foe, under Trick Room',
      'Pelipper uses Hurricane on a foe, in rain',
      'Kingambit uses Kowtow Cleave on a foe, when the opponent has Reflect',
    ]);
    const bp = battlePlan(plan, dex);
    // the opponent sets Tailwind turn 1 (its own plan), Grimmsnarl screens, Ninetales-Alola snow + Aurora Veil
    const bpB = battlePlan(parsePlan(dex, opp, 'Turn 1 Whimsicott uses Tailwind. Turn 1 Talonflame uses Tailwind.', FMT), dex);
    const OURS = [[3, 1, 2, 4, 5, 6], [1, 2, 3, 4, 5, 6], [2, 4, 3, 1, 5, 6], [3, 4, 2, 1, 6, 5]];
    const THEIRS = [[1, 2, 3, 4, 5, 6], [4, 2, 1, 3, 6, 5], [3, 1, 2, 4, 5, 6], [2, 4, 1, 5, 3, 6]];
    const specs = []; let k = 0;
    for (const oa of OURS) for (const ob of THEIRS) for (let s = 0; s < 2; s++) {
      specs.push({ a: team, b: opp, format: FMT, seed: 7000 + 97 * (k++), planA: bp, planB: bpB, sampleField: true, orderA: oa, orderB: ob });
    }
    const pool = new BattlePool(nodeRunner().runChunk, 1);
    const res = await pool.run(specs);
    expect(res.filter((r) => r.error)).toEqual([]);
    const ruleById = Object.fromEntries(bp.rules.map((r) => [r.id, r]));
    const fieldIds = ['r2', 'r3', 'r4', 'r5'];
    const tally = Object.fromEntries(fieldIds.map((id) => [id, { held: 0, fired: 0, falseSamples: 0, firedWhenFalse: 0, turnMismatch: 0 }]));
    let samples = 0;
    for (const r of res) {
      const S = r.field_samples; samples += Object.keys(S).length;
      const ft = r.tel.p1.plan.field_turns || {};
      for (const id of fieldIds) {
        const conds = ruleById[id].when;
        const t = tally[id];
        for (const s of Object.values(S)) if (!conds.every((w) => rawHolds(w, s))) t.falseSamples++;
        for (const kind of ['held', 'fired']) {
          for (const [turn, rq] of (ft[id] || {})[kind] || []) {
            const s = S[rq];
            expect(s, `${id} ${kind} rq ${rq} has a sample`).toBeTruthy();
            if (s.turn !== turn) t.turnMismatch++;
            const ok = conds.every((w) => rawHolds(w, s));
            if (!ok) t.firedWhenFalse++;
            t[kind]++;
          }
        }
      }
    }
    // eslint-disable-next-line no-console
    console.log('field rules over', res.length, 'battles,', samples, 'decision samples:', JSON.stringify(tally));
    for (const id of fieldIds) {
      const t = tally[id];
      expect(t.fired, `${ruleById[id].label} fired at least once`).toBeGreaterThan(0);
      expect(t.falseSamples, `${id}: there were decisions where the condition was false`).toBeGreaterThan(0);
      expect(t.firedWhenFalse, `${id} only held/fired when its condition was true`).toBe(0);
      expect(t.turnMismatch).toBe(0);
    }
    // Results report how often each condition-triggered rule fired
    const st = planStats(res, plan);
    for (const id of fieldIds) {
      const row = st.rules.find((x) => x.id === id);
      expect(row.field.times_fired).toBe(tally[id].fired);
      expect(row.field.decisions_condition_held).toBe(tally[id].held);
    }
    expect(st.rules.find((x) => x.id === 'r1').field).toBeUndefined();
  }, 300000);
});
