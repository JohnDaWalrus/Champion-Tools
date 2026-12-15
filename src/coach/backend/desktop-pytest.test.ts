// Port of the desktop backend pytest suite (battle-coach/backend/tests/*.py, 39 tests) to the browser build.
// API tests call the virtual backend (src/coach/api.ts) with a real Node coach worker instead of FastAPI + HTTP.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { api, getRegulation, CAPABILITIES } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';
import { subscribe } from './jobs';
import * as sf from './showdownFormat';
import { StateError, applyOp, createState, reveal, revealsFromLog } from './stateOps';
import * as belief from './belief';
import * as ru from './replayUsage';
import * as usage from './usage';
import * as ri from './replayImport';

const REG = 'champions-vgc-2026-regmd';
const T1 = fs.readFileSync(path.join(__dirname, '../sim/test/teams/team1.txt'), 'utf8');
const T2 = fs.readFileSync(path.join(__dirname, '../sim/test/teams/team2.txt'), 'utf8');
const OTS = fs.readFileSync(path.join(__dirname, '__fixtures__/replay_vgc_regmd_ots.log'), 'utf8');
const PLAIN = fs.readFileSync(path.join(__dirname, '__fixtures__/replay_vgc_regmd_plain.log'), 'utf8');
const status = async (p: Promise<any>) => { try { await p; return 200; } catch (e: any) { return e.status ?? -1; } };
const throwsState = (f: () => any) => expect(f).toThrow(StateError);
const waitJob = (id: string) => new Promise<string[]>((resolve) => { const evs: string[] = []; const stop = subscribe(id, (ev) => { evs.push(ev.type); if (ev.type === 'done') { stop(); resolve(evs); } }); });

// ------------------------------------------------------------------ test_showdown_format.py
describe('showdown format', () => {
  const PASTE = 'Blaze Cat (Incineroar) (M) @ Sitrus Berry\nAbility: Intimidate\nLevel: 50\nShiny: Yes\nEVs: 32 HP / 2 Def / 32 SpD\nCareful Nature\n- Fake Out\n- Flare Blitz\n- Parting Shot\n- Protect\n';
  it('parses Champions SP, nickname, gender, shiny', () => {
    const r = sf.parseTeam(PASTE);
    expect(r.errors).toEqual([]); expect(r.warnings).toEqual([]);
    const s = r.sets[0];
    expect([s.species, s.name, s.gender, s.item, s.shiny]).toEqual(['Incineroar', 'Blaze Cat', 'M', 'Sitrus Berry', true]);
    expect(s.sp).toEqual({ hp: 32, atk: 0, def: 2, spa: 0, spd: 32, spe: 0 });
    expect(s.nature).toBe('Careful'); expect(s.moves[1]).toBe('Flare Blitz');
  });
  it('converts classic EVs with a warning', () => {
    const r = sf.parseTeam('Garchomp @ Choice Scarf\nAbility: Rough Skin\nEVs: 4 HP / 252 Atk / 252 Spe\nJolly Nature\n- Earthquake\n');
    const s = r.sets[0];
    expect([s.sp.atk, s.sp.spe, s.sp.hp]).toEqual([32, 32, 1]);
    expect(Object.values(s.sp as Record<string, number>).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(66);
    expect(r.warnings.some((w) => w.includes('classic EVs'))).toBe(true);
    expect(sf.evToSp(0)).toBe(0); expect(sf.evToSp(252)).toBe(32);
  });
  it('warns on Tera/IVs and reports errors', () => {
    const r = sf.parseTeam('Gholdengo @ Life Orb\nTera Type: Steel\nIVs: 0 Atk\n- Make It Rain\n\nPikachu\nAbility: Static\n');
    expect(r.warnings.some((w) => w.includes('Tera')) && r.warnings.some((w) => w.includes('IVs'))).toBe(true);
    expect(r.errors.some((e) => e.includes('no moves'))).toBe(true);
    expect(sf.parseTeam('').errors.length).toBeGreaterThan(0);
    expect(sf.parseTeam(Array(7).fill('Pikachu\n- Thunderbolt').join('\n\n')).errors.some((e) => e.includes('at most 6'))).toBe(true);
  });
  it('export round-trips', () => { const r = sf.parseTeam(T1); expect(sf.parseTeam(sf.exportTeam(r.sets)).sets).toEqual(r.sets); });
});

// ------------------------------------------------------------------ test_state_and_belief.py
const st0 = () => createState(getRegulation(REG), sf.parseTeam(T1).sets, sf.parseTeam(T2).sets, [0, 1, 2, 3], [0, 1, 2, 3]);
const USAGE = {
  usage: 0.3, abilities: [['goodasgold', 'Good as Gold', 1.0]],
  items: [['lifeorb', 'Life Orb', 0.6], ['choicescarf', 'Choice Scarf', 0.3], ['leftovers', 'Leftovers', 0.1]],
  moves: [['makeitrain', 'Make It Rain', 0.98], ['shadowball', 'Shadow Ball', 0.9], ['protect', 'Protect', 0.7], ['nastyplot', 'Nasty Plot', 0.5], ['powergem', 'Power Gem', 0.3], ['thunderbolt', 'Thunderbolt', 0.2]],
  spreads: [['Modest', { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, 0.5], ['Timid', { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, 0.5]],
};
const INFO = { name: 'Gholdengo', baseStats: { hp: 87, atk: 60, def: 95, spa: 133, spd: 91, spe: 84 }, abilities: ['Good as Gold'] };
describe('state ops and belief', () => {
  it('create_state validates bring and leads', () => {
    const reg = getRegulation(REG); const a = sf.parseTeam(T1).sets; const b = sf.parseTeam(T2).sets;
    throwsState(() => createState(reg, a, b, [0, 1, 2, 3, 4], [0, 1, 2, 3]));
    throwsState(() => createState(reg, a, b, [0, 0, 1, 2], [0, 1, 2, 3]));
    throwsState(() => createState(reg, a, b, [0, 1, 2, 3], [0, 1, 2, 3], [0]));
    const st = createState(reg, a, b, [5, 1, 2, 3], [0, 1, 2, 3], [2, 3]);
    expect(st.sides[0].pokemon[0].set.species).toBe('Whimsicott'); expect(st.sides[0].active).toEqual([2, 3]);
  });
  it('patch ops and validation', () => {
    const st = st0();
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'hpPercent', value: 37.5 });
    applyOp(st, { target: 'mon', side: 0, mon: 0, field: 'boost.atk', value: -1 });
    applyOp(st, { target: 'side', side: 0, field: 'condition.tailwind', value: 3 });
    applyOp(st, { target: 'side', side: 1, field: 'condition.spikes', value: 2 });
    applyOp(st, { target: 'field', field: 'terrain', value: 'psychic' });
    applyOp(st, { target: 'mon', side: 0, mon: 1, field: 'volatile.choiceLock', value: 'Earthquake' });
    expect(st.sides[1].pokemon[0].hpPercent).toBe(37.5);
    expect(st.sides[0].conditions.tailwind).toBe(3); expect(st.field.terrain).toBe('psychic');
    for (const bad of [
      { target: 'mon', side: 0, mon: 0, field: 'boost.atk', value: 7 }, { target: 'mon', side: 0, mon: 0, field: 'status', value: 'poisoned' },
      { target: 'mon', side: 0, mon: 9, field: 'hp', value: 1 }, { target: 'field', field: 'weather', value: 'fog' },
      { target: 'side', side: 0, field: 'condition.spikes', value: 4 }, { target: 'side', side: 0, field: 'active', value: [0] }, { target: 'nope' },
    ]) throwsState(() => applyOp(st, bad));
  });
  it('switching resets boosts and volatiles', () => {
    const st = st0();
    applyOp(st, { target: 'mon', side: 0, mon: 2, field: 'boost.spa', value: 2 });
    applyOp(st, { target: 'side', side: 0, field: 'active', value: [2, 1] });
    expect(st.sides[0].pokemon[2].boosts).toEqual({}); expect(st.sides[0].pokemon[2].activeTurns).toBe(0);
  });
  it('reveal replaces an unconfirmed move', () => {
    const st = st0();
    const notes = reveal(st, 0, 'Psychic');
    const mon = st.sides[1].pokemon[0];
    expect(mon.set.moves).toContain('Psychic'); expect(mon.known.moves).toEqual(['Psychic']); expect(notes.length).toBeGreaterThan(0);
    reveal(st, 0, null, 'Choice Scarf', 'Good as Gold');
    expect(mon.known.item).toBeTruthy(); expect(mon.set.item).toBe('Choice Scarf');
  });
  it('reveals_from_log only reads opponent lines', () => {
    const r = revealsFromLog(st0(), ['|move|p1a: Incineroar|Fake Out|p2a: Gholdengo', '|move|p2b: Rotom|Hydro Pump|p1a: Incineroar', '|move|p2a: Gholdengo|Make It Rain|p1a: Incineroar|[spread] p1a,p1b']);
    expect(r).toContainEqual({ mon: 1, move: 'Hydro Pump' }); expect(r).toContainEqual({ mon: 0, move: 'Make It Rain' }); expect(r.length).toBe(2);
  });
  it('belief uses usage and respects confirmed info', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, USAGE, { moves: [], item: false, ability: false }, { species: 'Gholdengo' }, new Set());
    expect(b.source).toBe('smogon-usage'); expect(Math.abs(b.candidates.reduce((a: number, c: any) => a + c.weight, 0) - 1)).toBeLessThan(1e-6);
    expect(b.candidates[0].set.item).toBe('Life Orb'); expect(b.notes.some((n: string) => n.includes('independence'))).toBe(true);
    const b2 = belief.buildCandidates('Gholdengo', INFO, USAGE, { moves: ['Thunderbolt'], item: true, ability: false }, { species: 'Gholdengo', item: 'Choice Scarf' }, new Set());
    expect(b2.candidates.every((c: any) => c.set.item === 'Choice Scarf' && c.set.moves.includes('Thunderbolt'))).toBe(true);
    const b3 = belief.buildCandidates('Gholdengo', INFO, USAGE, {}, { species: 'Gholdengo' }, new Set(['lifeorb']));
    expect(b3.candidates.every((c: any) => c.set.item !== 'Life Orb')).toBe(true); expect(b3.notes.some((n: string) => n.includes('Item Clause'))).toBe(true);
  });
  it('speed observation filters spreads', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, USAGE, {}, { species: 'Gholdengo' }, new Set(), [{ relation: 'faster', speed: 140 }]);
    for (const c of b.candidates) expect(c.set.nature === 'Timid' || c.set.item === 'Choice Scarf').toBe(true);
    expect(belief.championsStat(84, 32, 'Timid', 'spe')).toBe(149); expect(belief.championsStat(87, 32, 'Modest', 'hp')).toBe(194);
  });
  it('fallback without usage and panel labels', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, null, { moves: ['Make It Rain'] }, { species: 'Gholdengo', item: 'Leftovers', ability: 'Good as Gold', moves: ['Make It Rain', 'Shadow Ball'] }, new Set());
    expect(b.source).toBe('uniform-fallback'); expect(b.notes.some((n: string) => n.includes('weak'))).toBe(true);
    const panel = belief.panel({ moves: ['Make It Rain'], item: false }, {}, belief.marginals(b.candidates), b.source);
    expect(panel).toContainEqual({ field: 'Move', status: 'CONFIRMED', value: 'Make It Rain' });
    expect(panel.find((r: any) => r.field === 'Item').status).toBe('UNKNOWN');
  });
  it('joint hypotheses are weighted and deterministic', () => {
    const per: any = { 0: [{ set: { species: 'A', item: 'x' }, weight: 0.9 }, { set: { species: 'A', item: 'y' }, weight: 0.1 }], 1: [{ set: { species: 'B', item: 'z' }, weight: 1.0 }] };
    const h1 = belief.jointHypotheses(per, 50, 3);
    expect(h1).toEqual(belief.jointHypotheses(per, 50, 3));
    expect(Math.abs(h1.reduce((a: number, h: any) => a + h.weight, 0) - 1)).toBeLessThan(1e-9);
    expect(h1[0].p2Sets[0].item).toBe('x');
    const nx = h1.filter((h: any) => h.p2Sets[0].item === 'x').length; expect(nx >= 30 && nx <= 50).toBe(true);
    expect(belief.jointHypotheses({ 0: per[1] }).length).toBe(1);
  });
  it('mid-battle state ops', () => {
    const st = st0();
    applyOp(st, { target: 'side', side: 0, field: 'slot.1.wish', value: { hp: 90 } });
    applyOp(st, { target: 'side', side: 0, field: 'slot.0.futureMove', value: { move: 'Future Sight', turnsLeft: 2, sourceIndex: 0 } });
    expect(st.sides[0].slotConditions[1].wish).toEqual({ hp: 90 }); expect(st.sides[0].slotConditions[0].futureMove.turnsLeft).toBe(2);
    applyOp(st, { target: 'side', side: 0, field: 'slot.1.wish', value: null });
    expect('wish' in st.sides[0].slotConditions[1]).toBe(false);
    throwsState(() => applyOp(st, { target: 'side', side: 0, field: 'slot.0.futureMove', value: { move: 'Future Sight', turnsLeft: 3 } }));
    throwsState(() => applyOp(st, { target: 'side', side: 0, field: 'slot.5.wish', value: { hp: 10 } }));
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'volatile.lockedMove', value: { move: 'Outrage', turnsLeft: 1 } });
    applyOp(st, { target: 'mon', side: 1, mon: 1, field: 'volatile.mustRecharge', value: true });
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'illusion', value: 3 });
    expect(st.sides[1].pokemon[0].illusion).toBe(3);
    applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'illusion', value: null });
    expect('illusion' in st.sides[1].pokemon[0]).toBe(false);
    throwsState(() => applyOp(st, { target: 'mon', side: 1, mon: 0, field: 'illusion', value: 9 }));
  });
});

// ------------------------------------------------------------------ test_replays.py (no-network parts)
const U: any = {
  usage: 0.3, abilities: [['goodasgold', 'Good as Gold', 1.0]],
  items: [['leftovers', 'Leftovers', 0.5], ['choicespecs', 'Choice Specs', 0.3], ['lifeorb', 'Life Orb', 0.2]],
  moves: [['makeitrain', 'Make It Rain', 1.0], ['shadowball', 'Shadow Ball', 0.9], ['protect', 'Protect', 0.6], ['nastyplot', 'Nasty Plot', 0.4], ['trick', 'Trick', 0.2], ['powergem', 'Power Gem', 0.2]],
  spreads: [['Modest', { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, 0.6], ['Timid', { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, 0.4]],
  sets: [
    { set: { species: 'Gholdengo', item: 'Leftovers', ability: 'Good as Gold', nature: 'Modest', moves: ['Make It Rain', 'Shadow Ball', 'Nasty Plot', 'Protect'] }, count: 5 },
    { set: { species: 'Gholdengo', item: 'Choice Specs', ability: 'Good as Gold', nature: 'Timid', moves: ['Make It Rain', 'Shadow Ball', 'Trick', 'Power Gem'] }, count: 3 },
    { set: { species: 'Gholdengo', item: 'Life Orb', ability: 'Good as Gold', nature: 'Modest', moves: ['Make It Rain', 'Shadow Ball', 'Protect', 'Power Gem'] }, count: 2 },
  ],
};
describe('replay usage, joint sets, replay import (pure)', () => {
  it('parses packed team sheets', () => {
    const sets = ru.parsePacked('Metagross||Metagrossite|ClearBody|MeteorMash,PsychicFangs,StompingTantrum,Protect|Jolly|||||50|]Sneasler||GrassySeed|Unburden|Protect,CloseCombat,GunkShot,Acrobatics|Adamant||M|||50|');
    expect(sets.map((s) => s.species)).toEqual(['Metagross', 'Sneasler']);
    expect(sets[0].item).toBe('Metagrossite'); expect(sets[0].evs).toBeNull(); expect(sets[1].moves.length).toBe(4); expect(sets[1].gender).toBe('M');
  });
  it('replay usage builder shape and dedupe', () => {
    const prev = { Gholdengo: { spreads: [['Modest', { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 }, 0.4], ['Timid', { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, 0.6]] } };
    const logs: any = [['gen9championsvgc2026regmdbo3-1', 1500, 1797364807, 'gen9championsvgc2026regmdbo3', OTS], ['gen9championsvgc2026regmdbo3-2', 1510, 1797365807, 'gen9championsvgc2026regmdbo3', OTS], ['gen9championsvgc2026regmd-3', 1600, 1797366807, 'gen9championsvgc2026regmd', PLAIN]];
    const p = ru.buildFromLogs(REG, logs, null, prev, { ratingCutoff: { x: 1500 } });
    expect(p.source).toBe('Showdown replays (open team sheets)'); expect(p.kind).toBe('replays');
    expect([p.replays, p.teamSheets]).toEqual([3, 2]); expect(p.ratingCutoff).toEqual({ x: 1500 });
    expect(p.dateRange[0].startsWith('2026-12')).toBe(true); expect(p.ratingRange).toEqual([1500, 1600]);
    const g = p.species.Gholdengo;
    for (const k of ['usage', 'rawCount', 'abilities', 'items', 'moves', 'spreads', 'teammates', 'natures', 'sets']) expect(k in g).toBe(true);
    expect(g.items[0][0]).toBe('leftovers'); expect(g.items[0][2]).toBe(1.0);
    expect(new Set(g.moves.map((r: any) => r[0]))).toEqual(new Set(['makeitrain', 'shadowball', 'nastyplot', 'protect']));
    expect(g.sets[0].count).toBe(1); expect(g.sets[0].set.nature).toBe('Modest');
    expect(g.spreads[0][0]).toBe('Modest'); expect(g.spreads[0][1].hp).toBe(32); expect(g.spreadSource).toContain('previous-regulation');
    expect(g.teammates.some((t: any) => t[0] === 'Rotom-Wash')).toBe(true); expect(g.usage > 0 && g.usage <= 1).toBe(true);
  });
  it('fetch stops immediately on rate limit', async () => {
    const calls: string[] = [];
    const get: ru.HttpGet = async (url) => {
      calls.push(url);
      const resp = (status: number, data: any, text = '') => ({ status, text, json: () => data });
      if (url.endsWith('search.json')) return resp(200, Array.from({ length: 5 }, (_, i) => ({ id: `gen9championsvgc2026regmdbo3-${i}`, rating: 1600 - i, uploadtime: 1797364807 + i })));
      if (calls.filter((c) => !c.endsWith('search.json')).length >= 3) return resp(429, null, 'Too many requests');
      return resp(200, { log: OTS, uploadtime: 1797364807 });
    };
    const fr = await ru.fetchReplays(get, [{ id: 'gen9championsvgc2026regmdbo3', minRating: 1300, pages: 3 }], { maxRequests: 50, delay: 0, sleep: async () => {} });
    expect(fr.rateLimited).toBe(true); expect(fr.replays.length).toBe(2); expect(calls.length).toBe(4);
    expect(fr.errors.some((e: string) => e.includes('rate limited'))).toBe(true);
  });
  it('usage selection prefers replays for Reg M-D and keeps the Smogon fallback', async () => {
    const auto = await usage.getCached(REG, 'auto');
    expect(auto.kind).toBe('replays'); expect(auto.source.startsWith('Showdown replays')).toBe(true); expect(auto.teams).toBeGreaterThanOrEqual(20);
    expect(auto.alternatives.some((a: any) => a.kind === 'smogon' && a.isFallback)).toBe(true);
    const sm = await usage.getCached(REG, 'smogon'); expect(sm.kind).toBe('smogon'); expect(sm.isFallback).toBe(true);
    const s = usage.summary(auto); expect(s.available && s.replays && s.teamSheets && s.dateRange && s.ratingCutoff).toBeTruthy();
    expect((await usage.getCached('champions-vgc-2026-regmc', 'auto')).kind).toBe('smogon');
  });
  it('full sets are used and labelled', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, U, {}, { species: 'Gholdengo' }, new Set());
    expect(b.source).toBe('full-sets');
    expect(b.candidates.every((c: any) => c.source === 'seen full set' && c.sourceLabel.startsWith('seen full set (n='))).toBe(true);
    for (const c of b.candidates) if (c.set.item === 'Choice Specs') { expect(c.set.moves).toContain('Trick'); expect(c.set.moves).not.toContain('Protect'); expect(c.set.nature).toBe('Timid'); }
    const top = b.candidates.reduce((a: any, c: any) => (c.weight > a.weight ? c : a));
    expect(top.set.item).toBe('Leftovers'); expect(top.sourceLabel).toContain('(n=5)');
    expect(Math.abs(b.candidates.reduce((a: number, c: any) => a + c.weight, 0) - 1)).toBeLessThan(1e-6);
  });
  it('revealed move filters seen sets', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, U, { moves: ['Power Gem'] }, { species: 'Gholdengo' }, new Set());
    expect(b.source).toBe('full-sets'); expect(new Set(b.candidates.map((c: any) => c.set.item))).toEqual(new Set(['Choice Specs', 'Life Orb']));
    expect(b.notes.some((n: string) => n.includes('contradict revealed moves'))).toBe(true);
    const b2 = belief.buildCandidates('Gholdengo', INFO, U, { moves: [], item: true }, { species: 'Gholdengo', item: 'Life Orb' }, new Set());
    expect(new Set(b2.candidates.map((c: any) => c.set.item))).toEqual(new Set(['Life Orb']));
  });
  it('item clause and illegal sets remove seen sets', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, U, {}, { species: 'Gholdengo' }, new Set(['leftovers']));
    expect(b.candidates.map((c: any) => c.set.item)).not.toContain('Leftovers');
    const bad = new Set([belief.setKey({ ...U.sets[1].set })]);
    const b2 = belief.buildCandidates('Gholdengo', INFO, U, {}, { species: 'Gholdengo' }, new Set(), null, null, bad);
    expect(b2.candidates.map((c: any) => c.set.item)).not.toContain('Choice Specs');
  });
  it('fallback is labelled and adapts close sets only there', () => {
    const b = belief.buildCandidates('Gholdengo', INFO, U, { moves: ['Thunderbolt'] }, { species: 'Gholdengo' }, new Set());
    expect(b.source).toBe('smogon-usage');
    expect(b.candidates.every((c: any) => ['marginal-usage estimate', 'adapted seen set (marginal-usage estimate)'].includes(c.source))).toBe(true);
    expect(b.candidates.every((c: any) => c.sourceLabel.startsWith('marginal-usage estimate'))).toBe(true);
    expect(b.candidates.some((c: any) => c.source.startsWith('adapted'))).toBe(true);
    expect(b.candidates.every((c: any) => c.set.moves.includes('Thunderbolt'))).toBe(true);
    const { sets: _s, ...u2 } = U;
    const b2 = belief.buildCandidates('Gholdengo', INFO, u2, {}, { species: 'Gholdengo' }, new Set());
    expect(b2.source).toBe('smogon-usage'); expect(new Set(b2.candidates.map((c: any) => c.source))).toEqual(new Set(['marginal-usage estimate']));
    const panel = belief.panel({}, {}, belief.marginals(b2.candidates), b2.source);
    for (const r of panel) expect(['CONFIRMED', 'INFERRED', 'UNKNOWN']).toContain(r.status);
  });
  it('sampled teams respect the item clause', () => {
    const a = [{ set: { species: 'A', item: 'Sitrus Berry' }, weight: 0.7, sourceLabel: 'seen full set (n=7)' }, { set: { species: 'A', item: 'Leftovers' }, weight: 0.3, sourceLabel: 'seen full set (n=3)' }];
    const b = [{ set: { species: 'B', item: 'Sitrus Berry' }, weight: 0.9, sourceLabel: 'seen full set (n=9)' }, { set: { species: 'B', item: 'Focus Sash' }, weight: 0.1, sourceLabel: 'seen full set (n=1)' }];
    const c = [{ set: { species: 'C', item: 'Sitrus Berry' }, weight: 1.0, sourceLabel: 'marginal-usage estimate' }];
    const hyps = belief.jointHypotheses({ 0: a, 1: b, 2: c }, 60, 7);
    for (const h of hyps) { const items = Object.values(h.p2Sets as Record<string, any>).map((s) => s.item).filter(Boolean); expect(items.length).toBe(new Set(items).size); }
    expect(hyps).toEqual(belief.jointHypotheses({ 0: a, 1: b, 2: c }, 60, 7));
    expect(hyps[0].label).toContain('seen full set'); expect(hyps[0].label).toContain('marginal-usage estimate');
  });
  it('replay URL parsing', () => {
    expect(ri.replayIdFrom('https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-2729560959')).toBe('gen9championsvgc2026regmd-2729560959');
    expect(ri.replayIdFrom('replay.pokemonshowdown.com/gen9championsvgc2026regmdbo3-123-abcpw.json?p2')).toBe('gen9championsvgc2026regmdbo3-123-abcpw');
    expect(() => ri.replayIdFrom('https://evil.example.com/gen9championsvgc2026regmd-1')).toThrow(ri.ImportError_);
  });
});

// ------------------------------------------------------------------ test_api.py + API parts of test_replays.py
describe('virtual backend API (was FastAPI + HTTP)', () => {
  beforeAll(async () => { await installNodeSim(); await resetDb(); }, 120000);
  afterAll(async () => { await shutdownNodeSim(); });
  const setup = async (name = 't') => {
    const p1 = await api.parseTeam(T1, REG); const p2 = await api.parseTeam(T2, REG);
    expect(p1.valid && p2.valid).toBe(true);
    const t1 = await api.saveTeam({ name: name + '-mine', kind: 'mine', regulationId: REG, sets: p1.sets });
    const t2 = await api.saveTeam({ name: name + '-opp', kind: 'opponent', regulationId: REG, sets: p2.sets });
    const b = await api.createBattle({ name, regulationId: REG, myTeamId: t1.id, opponentTeamId: t2.id, myBring: [0, 1, 2, 3], opponentBring: [0, 1, 2, 3] });
    return { b: b as any, mySets: p1.sets };
  };
  it('health and capabilities', async () => {
    const h: any = await api.health();
    expect(h.simService.ok).toBe(true); // desktop pinned Showdown 4931dcd8; the web build uses the shared site bundle (src/engine), so only check it is reported
    expect(String(h.simService.engine.simulatorCommit || '')).toMatch(/[0-9a-f]{7,}/);
    const caps = await api.capabilities(); expect(caps.unavailable.length && caps.available.length).toBeTruthy();
  });
  it('import reports illegal sets', async () => {
    const r: any = await api.parseTeam(T1.replace('- Fake Out', '- Knock Off'), REG);
    expect(r.valid).toBe(false); expect(r.validation.perSet.some((ps: any) => ps.errors.some((e: string) => e.includes('Knock Off')))).toBe(true);
    const r2: any = await api.parseTeam('', REG); expect(r2.valid).toBe(false); expect(r2.parseErrors.length).toBeGreaterThan(0);
  });
  it('battle loop: analyze, record, undo/redo, edit, export/import, history', async () => {
    const { b } = await setup('loop'); const bid = b.id;
    expect(b.inspect.p1Actions.length).toBeGreaterThan(20);
    const r: any = await api.patchState(bid, [{ target: 'field', field: 'weather', value: 'rain' }, { target: 'field', field: 'weatherTurns', value: 3 }]);
    expect(r.state.field.weather).toBe('rain');
    expect(await status(api.patchState(bid, [{ target: 'mon', side: 0, mon: 0, field: 'boost.atk', value: 9 }]))).toBe(400);
    const j = await api.analyze(bid, { perAction: 8, maxCandidates: 3, screenSeeds: 2, racing: false });
    const events = await waitJob(j.jobId);
    expect(events).toContain('started'); expect(events).toContain('result'); expect(events[events.length - 1]).toBe('done');
    const job: any = await api.job(j.jobId); const res = job.result;
    expect(job.status).toBe('completed'); expect(res.beliefModel.type).toBe('belief'); expect(res.candidates.length).toBe(3);
    const wr = res.candidates.map((c: any) => c.primary.winRate); expect(wr).toEqual([...wr].sort((x: number, y: number) => y - x));
    expect(res.candidates.every((c: any) => c.primary.simulations === 8)).toBe(true);
    const ins: any = await api.inspect(bid);
    const p2 = ins.p2Actions.find((a: any) => a.label.startsWith('Make It Rain'));
    const d: any = await api.recordTurn(bid, { events: [{ type: 'sim', p1Key: res.candidates[0].key, p2Key: p2.key, seed: 9 }, { type: 'patch', ops: [{ target: 'mon', side: 1, mon: 1, field: 'hpPercent', value: 55 }] }], chosenActionKey: res.candidates[0].key, analysisJobId: j.jobId });
    expect([d.cursor, d.state.turn, d.state.sides[1].pokemon[1].hpPercent]).toEqual([1, 2, 55]);
    expect(d.turnInfo[0].log.length).toBeGreaterThan(0);
    if (d.turnInfo[0].log.some((l: string) => l.includes('|move|p2a: Gholdengo|Make It Rain'))) expect(d.state.sides[1].pokemon[0].known.moves).toContain('Make It Rain');
    const u: any = await api.undo(bid); expect(u.cursor).toBe(0); expect(u.state.field.weather).toBe('rain'); expect(u.canRedo).toBe(true);
    expect(await status(api.undo(bid))).toBe(400);
    const rd: any = await api.redo(bid); expect(rd.cursor).toBe(1); expect(rd.state.sides[1].pokemon[1].hpPercent).toBe(55);
    const e: any = await api.editTurn(bid, 0, { events: [{ type: 'sim', p1Key: res.candidates[0].key, p2Key: p2.key, seed: 9 }, { type: 'patch', ops: [{ target: 'mon', side: 1, mon: 1, field: 'hpPercent', value: 20 }] }] });
    expect(e.state.sides[1].pokemon[1].hpPercent).toBe(20);
    const ex = await api.exportBattle(bid); const im: any = await api.importBattle(ex);
    expect(im.cursor).toBe(1); expect(im.state).toEqual(e.state);
    expect(await status(api.importBattle({ format: 'x' }))).toBe(400);
    expect((await api.battleJobs(bid))[0].status).toBe('completed');
    expect((await api.battles()).some((x: any) => x.id === bid)).toBe(true);
  }, 300000);
  it('what-if never touches the saved state', async () => {
    const { b } = await setup('whatif'); const st = structuredClone(b.state);
    st.field.weather = 'sun'; st.field.weatherTurns = 5;
    const r: any = await api.scenarioTurn({ state: st, seed: 4 }); expect(r.state.turn).toBe(2);
    const j = await api.analyzeScenario(st, { perAction: 4, maxCandidates: 2, screenSeeds: 1, racing: false }, false);
    await waitJob(j.jobId);
    expect(((await api.job(j.jobId)) as any).result.beliefModel.type).toBe('as-entered');
    const saved: any = await api.battle(b.id);
    expect(saved.state.field.weather).toBeNull(); expect(saved.state.turn).toBe(1); expect(saved.cursor).toBe(0);
  }, 300000);
  it('beliefs and damage across candidates', async () => {
    const { b, mySets } = await setup('bel');
    const bel: any = await api.beliefs(b.id); expect(bel.usage.available).toBe(true);
    const gh = bel.pokemon[0]; expect(['smogon-usage', 'full-sets']).toContain(gh.source); expect(gh.candidates.length).toBeGreaterThan(0);
    for (const r of gh.panel) expect(['CONFIRMED', 'INFERRED', 'UNKNOWN']).toContain(r.status);
    const d: any = await api.damageCandidates({ state: b.state, opponentIndex: 0, mine: { set: mySets[3] }, moves: ['Kowtow Cleave'], maxCandidates: 4 });
    expect(d.candidates.length).toBe(4); const s = d.summary[0]; expect(s.minPct <= s.maxPct && s.ohkoChance >= 0 && s.ohkoChance <= 1).toBe(true);
    const dm: any = await api.damage({ regulationId: REG, attacker: { set: mySets[3] }, defender: { set: mySets[5] }, moves: ['Iron Head'] });
    expect(dm.results[0].rolls.length).toBe(16);
  });
  it('errors are clean', async () => {
    expect(await status(api.battle(99999))).toBe(404);
    let err: any = null; try { await api.createBattle({ regulationId: 'nope', myBring: [0], opponentBring: [0], mySets: [], opponentSets: [] }); } catch (e) { err = e; }
    expect(err.status).toBe(400); expect(String(err.detail)).toContain('Unknown regulation');
    expect(await status(api.scenarioInspect({ regulationId: REG, sides: [] } as any))).toBeGreaterThanOrEqual(400);
    expect(await status(api.job('doesnotexist'))).toBe(404);
  });
  it('species-only fill and reveal', async () => {
    const d: any = await api.fillTeam(['Gholdengo', 'Incineroar'], REG);
    expect(d.sets.map((s: any) => s.species)).toEqual(['Gholdengo', 'Incineroar']);
    expect(d.sets.every((s: any) => s.moves.length >= 1 && s.ability)).toBe(true);
    const v: any = await api.validateTeam(d.sets, REG); expect(v.perSet.every((ps: any) => !ps.errors.length)).toBe(true);
    expect(await status(api.fillTeam(['Mewtwo-Not-Real'], REG))).toBe(400);
    expect(await status(api.fillTeam([], REG))).toBe(400);
    const { b } = await setup('reveal'); const bid = b.id; const foe = b.state.sides[1].pokemon[0];
    const legal = (await api.moves(REG, foe.set.species)).map((m) => m.name);
    const newMove = legal.find((m) => !foe.set.moves.includes(m))!;
    const r: any = await api.reveal(bid, { mon: 0, move: newMove });
    const m = r.state.sides[1].pokemon[0];
    expect(m.set.moves).toContain(newMove); expect(m.known.moves).toContain(newMove); expect(r.state.turn).toBe(b.state.turn); expect(r.notes.length).toBeGreaterThan(0);
    const bel: any = await api.beliefs(bid);
    expect(bel.pokemon[0].panel.some((p: any) => p.status === 'CONFIRMED' && p.value === newMove)).toBe(true);
    expect(await status(api.reveal(bid, { mon: 0, move: 'Not A Move' }))).toBe(400);
    expect(((await api.battle(bid)) as any).state.sides[1].pokemon[0].set.moves).toEqual(m.set.moves);
  });
  it('usage sources endpoint and refresh validation', async () => {
    const r = await api.usageSources(REG); const kinds = Object.fromEntries(r.sources.map((x: any) => [x.kind, x]));
    expect(kinds.replays.available && kinds.replays.active && kinds.smogon.available).toBeTruthy();
    expect((await usage.getCached(REG, 'smogon')).kind).toBe('smogon');
    expect(await status(api.refreshUsage(REG, 'bogus' as any))).toBe(400);
  });
  it('battle beliefs use seen sets from the replay snapshot', async () => {
    const p1 = await api.parseTeam(T1, REG);
    const b: any = await api.createBattle({ name: 'fullsets', regulationId: REG, mySets: p1.sets, opponentSets: [
      { species: 'Sneasler', item: 'White Herb', ability: 'Unburden', nature: 'Adamant', moves: ['Close Combat', 'Fake Out', 'Protect', 'Dire Claw'], sp: { hp: 2, atk: 32, spe: 32 } },
      { species: 'Kingambit', item: 'Black Glasses', ability: 'Defiant', nature: 'Adamant', moves: ['Kowtow Cleave', 'Sucker Punch', 'Protect', 'Iron Head'], sp: { hp: 32, atk: 32, spe: 2 } }], myBring: [0, 1, 2, 3], opponentBring: [0, 1] });
    const bel: any = await api.beliefs(b.id);
    expect(bel.usage.kind).toBe('replays');
    const sn = bel.pokemon[0]; expect(sn.source).toBe('full-sets'); expect(sn.candidateSources).toEqual(['seen full set']);
    expect(sn.candidates[0].sourceLabel.startsWith('seen full set (n=')).toBe(true);
  });
  it('preview', async () => {
    const r: any = await api.replayPreview({ log: OTS });
    expect(r.regulationId).toBe(REG); expect(r.players).toEqual({ p1: 'JohnB', p2: 'Rival' }); expect(r.turns).toBe(9);
    expect(r.teamSheets).toEqual({ p1: true, p2: true }); expect(r.winner).toBe('JohnB');
  });
  it('import with team sheets rebuilds the final state', async () => {
    const d: any = await api.replayImport({ log: OTS } as any); const imp = d.import;
    expect(imp.regulationId).toBe(REG); expect(imp.players).toEqual({ me: 'JohnB', opponent: 'Rival' }); expect(imp.teamSheets).toEqual({ me: true, opponent: true });
    expect(imp.brought.me).toEqual(['Incineroar', 'Garchomp', 'Sinistcha', 'Kingambit']);
    expect(imp.brought.opponent).toEqual(['Gholdengo', 'Rotom-Wash', 'Dragonite', 'Pelipper']);
    expect([imp.totalTurns, d.cursor, d.status, imp.outcome]).toEqual([9, 9, 'won', 'p1']);
    expect(imp.myTeamId && imp.opponentTeamId).toBeTruthy();
    const st = d.state; expect(st.turn).toBe(10);
    expect(st.field.weather).toBe('rain'); expect(st.field.weatherTurns).toBe(5); expect(st.field.trickRoomTurns).toBe(2);
    const [me, foe] = st.sides;
    expect(foe.pokemon.every((m: any) => m.fainted)).toBe(true); expect(foe.pokemon[3].status).toBe('brn');
    expect(foe.pokemon[1].boosts).toEqual({ atk: -2, spa: -1 }); expect(foe.pokemon[1].itemConsumed).toBeTruthy();
    expect(me.active).toEqual([2, 3]); expect(me.pokemon[0].fainted && me.pokemon[1].fainted).toBe(true);
    expect(me.pokemon[2].hpPercent).toBe(100); expect(me.pokemon[2].hpSource).toBe('log-percent');
    expect(foe.pokemon[0].known.item).toBeTruthy(); expect(foe.pokemon[0].known.moves.length).toBe(4);
    expect(d.warnings.some((w: string) => w.includes('Stat Points are not shown'))).toBe(true);
    const t4 = d.turns[3];
    for (const e of t4.events) expect(['patch', 'reveal', 'note']).toContain(e.type);
    expect(t4.chosenActionLabel.startsWith('Garchomp: Stomping Tantrum')).toBe(true);
    expect(t4.events.some((e: any) => e.type === 'note' && e.log)).toBe(true);
    const bid = d.id;
    const u: any = await api.undo(bid); expect(u.cursor).toBe(8); expect(u.state.turn).toBe(9); expect(u.state.sides[1].pokemon[3].fainted).toBe(false);
    expect(((await api.redo(bid)) as any).cursor).toBe(9);
    const s5: any = await api.stateAt(bid, 4);
    expect(s5.turn).toBe(5); expect(s5.sides[0].active).toEqual([2, 1]); expect(s5.sides[0].pokemon[0].hpPercent).toBe(14);
  });
  it('import at a turn from the p2 perspective is continuable', async () => {
    const d: any = await api.replayImport({ log: OTS, turn: 5, perspective: 'p2' }); const imp = d.import;
    expect(imp.players.me).toBe('Rival'); expect(d.cursor).toBe(4); expect(d.status).toBe('active'); expect(imp.inspectOk).toBe(true);
    const st = d.state; expect(st.turn).toBe(5); expect(st.sides[0].pokemon[0].set.species).toBe('Gholdengo');
    expect(st.sides[0].pokemon[1].hpPercent).toBe(54); expect(st.sides[1].pokemon[0].hpPercent).toBe(14); expect(st.sides[1].pokemon[0].boosts).toEqual({ spd: -1 });
    const ins: any = await api.inspect(d.id); expect(ins.ok && ins.p1Actions.length).toBeTruthy();
    const turns = ((await api.battle(d.id)) as any).turns; const ev = turns[0].events;
    await api.editTurn(d.id, 0, { events: [...ev, { type: 'patch', ops: [{ target: 'field', field: 'terrain', value: 'psychic' }] }] });
    expect(((await api.stateAt(d.id, 1)) as any).field.terrain).toBe('psychic');
  });
  it('import without team sheets marks unknowns', async () => {
    const d: any = await api.replayImport({ log: PLAIN, turn: 7 } as any);
    expect(d.import.teamSheets).toEqual({ me: false, opponent: false });
    const foe = d.state.sides[1].pokemon; const rotom = foe[1];
    expect(rotom.known.item && rotom.set.item === 'Sitrus Berry' && rotom.known.ability).toBeTruthy();
    const gh = foe[0]; expect(gh.known.item).toBeFalsy(); expect(new Set(gh.known.moves)).toEqual(new Set(['Shadow Ball', 'Protect'])); expect(gh.set.moves.length).toBe(4);
    expect(d.warnings.some((w: string) => w.includes('no open team sheet'))).toBe(true);
    const bel: any = await api.beliefs(d.id); const gp = bel.pokemon[0].panel;
    expect(gp).toContainEqual({ field: 'Move', status: 'CONFIRMED', value: 'Shadow Ball' });
    expect(['INFERRED', 'UNKNOWN']).toContain(gp.find((r: any) => r.field === 'Item').status);
  });
  it('import rejects bad input', async () => {
    expect(await status(api.replayImport({} as any))).toBe(400);
    expect(await status(api.replayImport({ log: 'hello' } as any))).toBe(400);
    expect(await status(api.replayImport({ log: OTS, perspective: 'p3' } as any))).toBe(400);
    expect(await status(api.replayImport({ url: 'https://example.com/x-1' } as any))).toBe(400);
  });
  it('capability flags', async () => {
    const caps: any = CAPABILITIES;
    expect(caps.features.replayImport).toBe(true); expect(caps.features.screenshotImport).toBe(false);
    expect(caps.unavailable.some((u: any) => u.feature.includes('Screenshot import'))).toBe(true);
  });
});
