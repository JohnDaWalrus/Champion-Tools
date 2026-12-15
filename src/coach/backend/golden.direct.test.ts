// Golden test of backend logic against the DESKTOP Python functions (tools/coach/golden/record_direct.py):
// replay usage from real Showdown Reg M-D logs, the opponent belief model on the real usage snapshots,
// Champions stat formula, Showdown paste parse/export and EV<->SP conversion.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as belief from './belief';
import * as ru from './replayUsage';
import * as sf from './showdownFormat';
import * as usage from './usage';
import { goldenDiff, fullRecording } from '../test/goldenDiff';

const g = JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__/golden-direct.json'), 'utf8'));
const FULL = () => fullRecording('golden-direct.json');
const same = (exp: any, act: any, full?: () => any, tieSort = false) => { const d = goldenDiff(exp, act, { tieSort, full }); expect(d, d.join('\n')).toEqual([]); };
const INFO: Record<string, any> = {
  Gholdengo: { name: 'Gholdengo', baseStats: { hp: 87, atk: 60, def: 95, spa: 133, spd: 91, spe: 84 }, abilities: ['Good as Gold'] },
  Incineroar: { name: 'Incineroar', baseStats: { hp: 95, atk: 115, def: 90, spa: 80, spd: 90, spe: 60 }, abilities: ['Blaze', 'Intimidate'] },
  Dragonite: { name: 'Dragonite', baseStats: { hp: 91, atk: 134, def: 95, spa: 100, spd: 100, spe: 80 }, abilities: ['Inner Focus', 'Multiscale'] },
  Garchomp: { name: 'Garchomp', baseStats: { hp: 108, atk: 130, def: 95, spa: 80, spd: 85, spe: 102 }, abilities: ['Sand Veil', 'Rough Skin'] },
};
const REG = 'champions-vgc-2026-regmd';

describe('replay usage (desktop replay_usage.py) on real Reg M-D replays', () => {
  const logs = g.replayLogs as [string, number | null, number | null, string, string][];
  it(`parses ${logs.length} replays exactly like the desktop`, () => { same(g.parsedForUsage, logs.map((x) => ru.parseReplayForUsage(x[4])), () => FULL()?.parsedForUsage); });
  it('builds the same usage table', () => { same(g.builtUsage, ru.buildFromLogs(REG, logs, null, null, { requests: 7, rateLimited: false }), () => FULL()?.builtUsage, true); });
  it('builds the same table with names + previous species', () => {
    same(g.builtUsageWithPrev, ru.buildFromLogs(REG, logs.slice(0, Math.floor(logs.length / 2)), { species: {}, items: {}, moves: {}, abilities: {} }, { Gholdengo: { usage: 0.2, sets: [] } }, null), () => FULL()?.builtUsageWithPrev, true);
  });
});

describe('belief model (desktop belief.py) on the bundled usage snapshots', async () => {
  const smogon = await usage.loadSnapshot(REG, 'smogon');
  const replays = await usage.loadSnapshot(REG, 'replays');
  const computed: any[] = [];
  g.beliefCases.forEach((c: any, ci: number) => {
    it(c.name, () => {
      const a = c.args; const tbl = a.table === 'smogon' ? smogon : a.table === 'replays' ? replays : null;
      const u = tbl ? tbl.species?.[a.species] ?? null : null;
      const b = belief.buildCandidates(a.species, INFO[a.species], u, a.known, a.entered, new Set(a.taken), a.speed, a.legal, a.illegal ? new Set(a.illegal) : null);
      computed[ci] = b;
      same(c.result, b, () => FULL()?.beliefCases[ci].result);
      const m = belief.marginals(b.candidates);
      same(c.marginals, m, () => FULL()?.beliefCases[ci].marginals);
      same(c.panel, belief.panel(a.known, a.entered, m, b.source), () => FULL()?.beliefCases[ci].panel);
    });
  });
  it('joint opponent hypotheses (seeded, Python random.Random port)', () => {
    // per-mon candidates = the first four belief cases (each verified above against the desktop)
    const perMon = Object.fromEntries([0, 1, 2, 3].map((i) => [String(i), computed[i].candidates]));
    same(g.joint.n24s1, belief.jointHypotheses(perMon, 24, 1), () => FULL()?.joint.n24s1);
    same(g.joint.n10s77, belief.jointHypotheses(perMon, 10, 77), () => FULL()?.joint.n10s77);
  });
  it('meta moves', () => { same(g.metaMoves, belief.metaMoves(smogon.species, ['Gholdengo', 'Incineroar', 'Rillaboom', 'NotAMon'])); });
  it('Champions stat formula', () => { for (const [b, sp, nat, st, v] of g.stats) expect(belief.championsStat(b, sp, nat, st), `${b}/${sp}/${nat}/${st}`).toBe(v); });
});

describe('Showdown paste format (desktop showdown_format.py)', () => {
  g.pastes.forEach((p: any, i: number) => it(`paste #${i + 1} parse + export`, () => {
    const r = sf.parseTeam(p.text);
    same(p.parsed, r, () => FULL()?.pastes[i].parsed);
    expect(sf.exportTeam(r.sets || [])).toBe(p.export);
  }));
  it('EV <-> SP conversion', () => {
    for (const row of g.evsp) { if (row[0] === 'sp') expect(sf.spToEv(row[1])).toBe(row[2]); else expect(sf.evToSp(row[0])).toBe(row[1]); }
  });
});
