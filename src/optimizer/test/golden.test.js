// Golden tests: the desktop v5 Python code was run on fixed inputs (tools/optimizer/golden.py -> __fixtures__/*.json);
// the browser port must give the same answers on the built-in data snapshot.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { loadDex } from '../lib/data.js';
import { TeamAnalyzer, Mon, estimateDamage, koLabel, bestAttack } from '../lib/analysis.js';
import { validateTeam, listChanges, applyChanges } from '../lib/changes.js';
import { parsePlan, battlePlan, orderRequirements, validatePlan } from '../lib/gameplan.js';
import { buildMetaTeams } from '../lib/meta.js';
import { chooseOrder } from '../lib/bring.js';
import { normalizeRequest, compileRules, Operators, checkTeam } from '../lib/rules.js';
import { PyRandom } from '../lib/pyrandom.js';
import { deepCopy } from '../lib/util.js';

const FIX = path.resolve(__dirname, '../__fixtures__');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(FIX, n), 'utf8'));
// Python JSON has tuples as lists and sorted keys; compare as plain JSON
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
let dex;
// trimmed fixtures (size budget) carry `_partial: true` and only some keys: compare those keys only
const partialOf = (res, fix) => ({ ...Object.fromEntries(Object.keys(fix).filter((k) => k !== '_partial').map((k) => [k, res[k]])), _partial: true });
beforeAll(async () => { dex = (await loadDex()).dex; });

describe('golden: analysis', () => {
  const A = fx('analysis.json');
  // "<team>:doubles" = Python analyzer with doubles rules on (the port's vgc_regmd analysis, see the doubles fix);
  // "<team>:bss_regmd" = singles. "<team>:vgc_regmd" is the desktop's output for VGC, which wrongly used singles rules.
  for (const [k, c] of Object.entries(A)) {
    if (k.endsWith(':vgc_regmd')) {
      it(`TeamAnalyzer ${k}: desktop used singles rules for VGC (fixed in the port)`, () => {
        const res = J(new TeamAnalyzer(dex).analyze({ name: 'x', format_id: 'vgc_regmd', pokemon: c.team }));
        expect(c.result.is_doubles).toBe(false);
        expect(res.is_doubles).toBe(true);
        const full = A[k.replace(':vgc_regmd', ':doubles')].result;
        expect(full._partial ? partialOf(res, full) : res).toEqual(full);
      });
      continue;
    }
    it(`TeamAnalyzer ${k}`, () => {
      const res = J(new TeamAnalyzer(dex).analyze({ name: 'x', format_id: c.format_id, pokemon: c.team }));
      expect(c.result._partial ? partialOf(res, c.result) : res).toEqual(c.result);
    });
  }
});

describe('golden: usage lookups', () => {
  const U = fx('usage.json');
  for (const [fmt, u] of Object.entries(U)) {
    it(`usage ${fmt}`, () => {
      expect(dex.competitivePool(fmt, 25).map((p) => [p.species, p.usage])).toEqual(u.pool);
      for (const [sp, e] of Object.entries(u.entries)) {
        const got = dex.usageEntry(sp, fmt);
        for (const k of Object.keys(e)) { const g = J(got[k]); expect(Array.isArray(g) ? g.slice(0, 8) : g, `${sp}.${k}`).toEqual(e[k]); }
      }
      for (const [sp, s] of Object.entries(u.most_used)) expect(J(dex.mostUsedSet(sp, fmt)), sp).toEqual(s);
      const src = dex.usageSource(fmt);
      for (const k of ['month', 'source', 'battles', 'entries', 'format', 'regulation']) expect(src[k], k).toEqual(u.source[k]);
    });
  }
});

describe('golden: legality and validation', () => {
  const L = fx('legality.json');
  it('isLegal / itemFits / megaStoneFor', () => {
    for (const [k, v] of Object.entries(L.is_legal)) { const [sp, f] = k.split('|'); expect(dex.isLegal(sp, f === 'None' ? null : f), k).toBe(v); }
    for (const [k, v] of Object.entries(L.item_fits)) { const [it, sp, f] = k.split('|'); expect(dex.itemFits(it, sp, f), k).toBe(v); }
    for (const [sp, v] of Object.entries(L.mega_stone_for)) expect(dex.megaStoneFor(sp) ?? null, sp).toBe(v);
  });
  it('validateTeam (incl. Safety Goggles not allowed in Reg M-D, Regieleki banned in M-C)', () => {
    const teams = { video: null };
    for (const [k, v] of Object.entries(L.validate)) {
      const [name, fmt] = k.split('|');
      const team = name === 'regieleki' ? L.regieleki_team : fx('analysis.json')[`${name}:doubles`].team;
      expect(validateTeam(dex, fmt, team), k).toEqual(v);
    }
    expect(L.validate['video|vgc_regmd'].join(' ')).toMatch(/Safety Goggles/);
    expect(validateTeam(dex, 'vgc_regmd', fx('analysis.json')['video:doubles'].team).join(' ')).toMatch(/Safety Goggles/);
  });
});

describe('golden: damage estimates', () => {
  const { mons, rows: D } = fx('damage.json');
  it(`${D.length} damage estimates match`, () => {
    const mk = (m) => new Mon(dex, m.species, m.item, m.ability, m.moves, m.nature, m.sp);
    let n = 0;
    for (const c of D) {
      c.att = mons[c.a]; c.def = mons[c.d];
      const a = mk(c.att); const d = mk(c.def);
      if (c.best) { expect(J(bestAttack(a, d, true)), `best ${c.att.species}->${c.def.species}`).toEqual(c.est); continue; }
      const mv = a.damaging.find((m) => m.name === c.move);
      const e = estimateDamage(a, d, mv, c.doubles);
      expect(J(e), `${c.att.species} ${c.move} -> ${c.def.species} ${c.doubles}`).toEqual(c.est);
      expect(koLabel(e)).toBe(c.ko);
      n++;
    }
    expect(n).toBeGreaterThan(100);
  });
});

describe('golden: game plans', () => {
  const G = fx('gameplan.json');
  for (const [k, c] of Object.entries(G)) {
    it(`parsePlan ${k}: "${c.text}"`, () => {
      const p = parsePlan(dex, deepCopy(c.team), c.text, 'vgc_regmd');
      expect(J(p)).toEqual(c.plan);
      expect(J(battlePlan(p, dex))).toEqual(c.battle_plan);
      expect(J(orderRequirements(p, c.team, dex))).toEqual(c.order_req);
      expect(J(validatePlan(dex, deepCopy(c.team), p, 'vgc_regmd'))).toEqual(c.validated);
    });
  }
  it("John's sentences give the expected rules", () => {
    const labels = (k) => G[k].plan.rules.map((r) => r.label);
    expect(labels('alcremie_john')).toContain('Turn 1: Alcremie uses Decorate on Swampert');
    expect(labels('alcremie_john')).toContain('Turn 1: Swampert uses Protect');
    expect(labels('hawlucha')).toContain('Hawlucha Mega Evolves');
    expect(labels('hawlucha').some((l) => l.startsWith('Hawlucha uses Entrainment on Excadrill'))).toBe(true);
  });
});

describe('golden: bring order and meta teams', () => {
  const B = fx('bring.json');
  it('meta teams', () => { expect(J(buildMetaTeams(dex, 'vgc_regmd'))).toEqual(B.meta); });
  it(`${B.orders.length} bring orders`, () => {
    const teams = { video: fx('analysis.json')['video:doubles'].team, hawlucha: fx('analysis.json')['hawlucha:doubles'].team };
    for (const o of B.orders) {
      expect(J(chooseOrder(dex, teams[o.team], B.meta[o.meta].pokemon, 'vgc_regmd', o.star ?? null, o.variant)), JSON.stringify([o.team, o.meta, o.variant, o.star])).toEqual(o.order);
    }
  });
});

describe('golden: mutation constraints', () => {
  const M = fx('mutation.json');
  it('compiled rules match and every mutated/crossed team matches Python and holds all rules', () => {
    const req = normalizeRequest(M.request);
    const rules = compileRules(dex, req);
    expect(J(rules.map((r) => r.describe()))).toEqual(M.rules);
    const ops = new Operators(dex, 'vgc_regmd', rules, new PyRandom(5));
    const orig = rules.map((r) => r.orig);
    let cur = deepCopy(orig); const seq = [];
    M.sequence.forEach((step, i) => {
      const child = step.kind === 'crossover' ? ops.crossover(cur, seq.length >= 3 ? seq[seq.length - 3] : orig) : ops.mutate(cur, 1 + (i % 3));
      expect(J(child), `step ${i} (${step.kind})`).toEqual(step.team);
      expect(checkTeam(dex, rules, child, ops, 'vgc_regmd')).toEqual(step.violations);
      expect(step.violations).toEqual([]);
      seq.push(child); cur = child;
    });
  });
});

describe('golden: change list and apply', () => {
  const C = fx('changes.json');
  it('listChanges and applyChanges for every accept/deny mix + Item Clause', () => {
    expect(J(listChanges(dex, C.before, C.after))).toEqual(C.list);
    for (const [k, ids] of Object.entries(C.cases)) expect(J(applyChanges(dex, 'vgc_regmd', deepCopy(C.before), deepCopy(C.after), ids)), k).toEqual(C.applied[k]);
    expect(J(applyChanges(dex, 'vgc_regmd', C.clause.before, C.clause.after, ['s3:item']))).toEqual(C.clause.result);
  });
});
