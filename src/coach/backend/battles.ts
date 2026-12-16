// TypeScript port of battle-coach/backend/app/battles.py.
// A battle session is one IndexedDB record (collection coach_battles) holding its turns (with events)
// and the derived state snapshot after each turn (states[turnIndex]).
import * as belief from './belief';
import * as usage from './usage';
import { estimatedSpread } from './replayUsage';
import { StateError, applyOp, reveal, revealsFromLog } from './stateOps';
import type { Sim } from './simClient';
import { COL, db, nowIso } from './store';

export const EVENT_TYPES = new Set(['sim', 'patch', 'reveal', 'note']);

export interface TurnRec { index: number; chosenActionKey: string | null; chosenActionLabel: string | null; analysisJobId: string | null; note: string; events: any[] }
export interface SessionRec {
  id: number; name: string; regulationId: string; myTeamId: number | null; opponentTeamId: number | null;
  initialState: any; cursor: number; status: string; outcome: string | null; createdAt: string; updatedAt: string | null;
  turns: TurnRec[]; states: Record<string, any>;
}

const clone = <T,>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

export async function loadSession(id: number): Promise<SessionRec> {
  const s = await db.get<SessionRec>(COL.battles, String(id));
  if (!s) throw Object.assign(new Error('Battle not found'), { status: 404 });
  return s;
}
export async function saveSession(s: SessionRec) { s.updatedAt = nowIso(); await db.put(COL.battles, String(s.id), s); }
export async function listSessions(): Promise<SessionRec[]> { return db.values<SessionRec>(COL.battles); }

// ---------------------------------------------------------------- folding

export async function applyEvents(state: any, events: any[], sim: Sim): Promise<[any, any[]]> {
  let st = clone(state);
  const info: any[] = [];
  for (const ev of events) {
    const t = ev.type;
    if (!EVENT_TYPES.has(t)) throw new StateError(`unknown event type ${t}`);
    if (t === 'sim') {
      const body: any = { state: st, seed: Math.trunc(Number(ev.seed) || 1) };
      if (ev.p1Key) body.p1Key = ev.p1Key;
      if (ev.p2Key) body.p2Key = ev.p2Key;
      if (Array.isArray(ev.p1Replacements) && ev.p1Replacements.length) body.p1Replacements = ev.p1Replacements;
      if (Array.isArray(ev.p2Replacements) && ev.p2Replacements.length) body.p2Replacements = ev.p2Replacements;
      const r = await sim.post('/simulate/turn', body);
      const before = st;
      st = r.state;
      // Only the opponent's chosen moves are real observations; items/abilities in the simulated log come from assumed sets.
      let notes: string[] = [];
      for (const rv of revealsFromLog(before, r.log)) if (rv.move) notes = notes.concat(reveal(st, rv.mon, rv.move));
      info.push({ type: 'sim', log: r.log, chosen: r.chosen ?? null, needsReplacement: r.needsReplacement ?? null, ended: r.ended ?? null, winner: r.winner ?? null, notes });
    } else if (t === 'patch') {
      for (const op of ev.ops || []) applyOp(st, op);
      info.push({ type: 'patch', count: (ev.ops || []).length });
    } else if (t === 'reveal') {
      const notes = reveal(st, Math.trunc(Number(ev.mon)), ev.move ?? null, ev.item ?? null, ev.ability ?? null, Math.trunc(Number(ev.side ?? 1)));
      info.push({ type: 'reveal', notes });
    } else info.push({ type: 'note' });
  }
  return [st, info];
}

export function stateAt(s: SessionRec, index: number | null = null): any {
  const idx = index === null || index === undefined ? s.cursor : index;
  const st = s.states[String(idx)];
  if (st === undefined) throw new StateError(`No stored state for turn index ${idx}`);
  return st;
}

/** Recompute derived states for turns >= start (after an edit). Returns warnings. */
export async function rebuildFrom(s: SessionRec, start: number, sim: Sim): Promise<string[]> {
  const warnings: string[] = [];
  for (const k of Object.keys(s.states)) if (Number(k) > start) delete s.states[k];
  let st = stateAt(s, start);
  for (const turn of [...s.turns].sort((a, b) => a.index - b.index)) {
    if (turn.index < start) continue;
    try {
      [st] = await applyEvents(st, turn.events, sim);
    } catch (e: any) {
      warnings.push(`Turn ${turn.index + 1} could not be replayed after the edit (${e.message || e}); later turns were dropped.`);
      s.turns = s.turns.filter((t) => t.index < turn.index);
      s.cursor = Math.min(s.cursor, turn.index);
      break;
    }
    s.states[String(turn.index + 1)] = st;
  }
  return warnings;
}

export async function recordTurn(s: SessionRec, events: any[], sim: Sim, chosenKey: string | null = null, chosenLabel: string | null = null, jobId: string | null = null, note = '') {
  const cur = stateAt(s);
  const [newState, info] = await applyEvents(cur, events, sim);
  // recording a new turn discards the redo branch
  s.turns = s.turns.filter((t) => t.index < s.cursor);
  for (const k of Object.keys(s.states)) if (Number(k) > s.cursor) delete s.states[k];
  s.turns.push({ index: s.cursor, chosenActionKey: chosenKey, chosenActionLabel: chosenLabel, analysisJobId: jobId, note: note || '', events: clone(events) });
  s.cursor += 1;
  s.states[String(s.cursor)] = newState;
  if (newState.ended) {
    s.status = newState.winner === 'p1' ? 'won' : newState.winner === 'p2' ? 'lost' : 'tie';
    s.outcome = newState.winner ?? null;
  }
  await saveSession(s);
  return { state: newState, info };
}

export async function editTurn(s: SessionRec, index: number, events: any[], sim: Sim): Promise<string[]> {
  const turn = s.turns.find((t) => t.index === index);
  if (!turn) throw new StateError(`Turn ${index + 1} does not exist`);
  await applyEvents(stateAt(s, index), events, sim); // validate first
  turn.events = clone(events);
  const w = await rebuildFrom(s, index, sim);
  await saveSession(s);
  return w;
}

export async function replaceState(s: SessionRec, newState: any) {
  s.states[String(s.cursor)] = newState;
  if (s.cursor === 0) s.initialState = newState;
  await saveSession(s);
}

// ---------------------------------------------------------------- belief / analysis

const LEGAL_CACHE = new Map<string, boolean>(); // `${reg}\u0000${setKey}` -> legal

export async function illegalSeenSets(regId: string, speciesRows: Record<string, any>, sim: Sim): Promise<[Set<string>, string[]]> {
  const todo = new Map<string, any>();
  for (const [sp, u] of Object.entries(speciesRows)) {
    for (const row of (u || {}).sets || []) {
      const fs = { ...row.set, species: sp };
      const k = belief.setKey(fs);
      if (!LEGAL_CACHE.has(regId + '\u0000' + k)) {
        todo.set(k, { species: sp, name: '', item: fs.item || '', ability: fs.ability || '', nature: fs.nature || 'Serious', moves: [...(fs.moves || [])], sp: estimatedSpread(fs.nature || ''), level: 50, gender: '' });
      }
    }
  }
  const warnings: string[] = [];
  if (todo.size) {
    const keys = [...todo.keys()];
    try {
      const v = await sim.post('/teams/validate', { regulationId: regId, sets: keys.map((k) => todo.get(k)), teamLevel: false });
      (v.perSet || []).forEach((ps: any, i: number) => { if (i < keys.length) LEGAL_CACHE.set(regId + '\u0000' + keys[i], !(ps.errors && ps.errors.length)); });
    } catch (e: any) {
      warnings.push(`Seen sets could not be legality-checked (${e.message || e}).`);
    }
  }
  const bad = new Set<string>();
  for (const [rk, ok] of LEGAL_CACHE) { const [r, k] = rk.split('\u0000'); if (r === regId && !ok) bad.add(k); }
  return [bad, warnings];
}

export async function opponentBeliefs(state: any, sim: Sim, speedObs: Record<string, any[]> | null = null): Promise<any> {
  const regId = state.regulationId;
  const payload = await usage.getCached(regId);
  const speciesTbl = (payload || {}).species || {};
  let info: Record<string, any> = {};
  try { for (const s of await sim.get('/dex/species', { reg: regId })) info[s.name] = s; } catch { info = {}; }
  const side = state.sides[1];
  const taken = new Set<string>();
  for (const m of side.pokemon) if ((m.known || {}).item && m.set.item) taken.add(belief.id(m.set.item));
  const perMon: Record<number, any[]> = {};
  const out: any[] = [];
  const rows: Record<string, any> = {};
  for (const m of side.pokemon) {
    const sp = m.set.species;
    const u = speciesTbl[sp] || speciesTbl[sp.split('-Mega')[0]];
    if (u) rows[sp] = u;
  }
  const [illegal, legalWarn] = Object.values(rows).some((u: any) => u.sets && u.sets.length) ? await illegalSeenSets(regId, rows, sim) : [new Set<string>(), [] as string[]];
  side.pokemon.forEach((m: any, i: number) => {
    const sp = m.set.species;
    const u = rows[sp];
    const myTaken = new Set(taken);
    if ((m.known || {}).item) myTaken.delete(belief.id(m.set.item));
    const b = belief.buildCandidates(sp, info[sp], u, m.known || {}, m.set, myTaken, (speedObs || {})[i] || null, null, illegal);
    b.notes = [...legalWarn, ...b.notes];
    const marg = belief.marginals(b.candidates);
    perMon[i] = b.candidates;
    out.push({
      index: i, species: sp, source: b.source, notes: b.notes,
      usage: u ? Number((u.usage * 100).toFixed(2)) : null,
      candidates: b.candidates.slice(0, 8), candidateCount: b.candidates.length,
      candidateSources: [...new Set(b.candidates.map((c: any) => c.source ?? ''))].sort(),
      marginals: marg, panel: belief.panel(m.known || {}, m.set, marg, b.source),
    });
  });
  return { usage: usage.summary(payload), pokemon: out, perMon, metaMoves: belief.metaMoves(speciesTbl, side.pokemon.map((m: any) => m.set.species)) };
}

export async function analysisRequest(state: any, settings: any, sim: Sim, useBeliefs = true) {
  const warnings: string[] = [];
  let hyps: any[]; let meta: any; let model: any;
  if (useBeliefs) {
    const b = await opponentBeliefs(state, sim, settings.speedObservations || null);
    hyps = belief.jointHypotheses(b.perMon, Math.trunc(Number(settings.hypothesisCount ?? 24)), Math.trunc(Number(settings.baseSeed) || 1));
    if (!b.usage.available) warnings.push('No usage data available: opponent sets are sampled from a uniform fallback over the entered sets.');
    const fallbackMons = b.pokemon.filter((p: any) => p.source === 'smogon-usage' || p.source === 'uniform-fallback').map((p: any) => p.species);
    if (fallbackMons.length && b.usage.available) warnings.push('Marginal-usage estimate (no matching seen full set) for: ' + fallbackMons.join(', '));
    else if (b.usage.isFallback) warnings.push(b.usage.fallbackNote);
    meta = b.metaMoves;
    model = { type: 'belief', hypotheses: hyps.length, usage: b.usage };
  } else {
    hyps = [{ weight: 1.0, p2Sets: {}, label: 'opponent sets exactly as entered' }];
    meta = {};
    model = { type: 'as-entered', hypotheses: 1 };
  }
  return { state, hypotheses: hyps, metaMoves: meta, warnings, beliefModel: model };
}

// ---------------------------------------------------------------- serialization

export function sessionSummary(s: SessionRec) {
  return { id: s.id, name: s.name, regulationId: s.regulationId, cursor: s.cursor, turnCount: s.turns.length, status: s.status, outcome: s.outcome,
    myTeamId: s.myTeamId, opponentTeamId: s.opponentTeamId, createdAt: s.createdAt, updatedAt: s.updatedAt };
}

export function sessionDetail(s: SessionRec): any {
  const d: any = sessionSummary(s);
  d.state = stateAt(s);
  d.canUndo = s.cursor > 0;
  d.canRedo = s.cursor < s.turns.length;
  d.turns = [...s.turns].sort((a, b) => a.index - b.index).map((t) => ({ index: t.index, chosenActionKey: t.chosenActionKey, chosenActionLabel: t.chosenActionLabel,
    analysisJobId: t.analysisJobId, note: t.note, applied: t.index < s.cursor, events: clone(t.events) }));
  return d;
}

export async function exportSession(s: SessionRec, getTeam: (id: number) => Promise<any | undefined>) {
  const teams: any = {};
  for (const [key, tid] of [['myTeam', s.myTeamId], ['opponentTeam', s.opponentTeamId]] as [string, number | null][]) {
    const t = tid ? await getTeam(tid) : undefined;
    teams[key] = t ? { name: t.name, sets: t.sets } : null;
  }
  return { format: 'pokemon-champions-battle-coach/session', version: 1, name: s.name, regulationId: s.regulationId, initialState: s.initialState, cursor: s.cursor,
    turns: [...s.turns].sort((a, b) => a.index - b.index).map((t) => ({ chosenActionKey: t.chosenActionKey, chosenActionLabel: t.chosenActionLabel, note: t.note, events: clone(t.events) })), ...teams };
}

export function newSession(id: number, f: { name: string; regulationId: string; myTeamId?: number | null; opponentTeamId?: number | null; initialState: any }): SessionRec {
  const now = nowIso();
  return { id, name: f.name, regulationId: f.regulationId, myTeamId: f.myTeamId ?? null, opponentTeamId: f.opponentTeamId ?? null, initialState: f.initialState,
    cursor: 0, status: 'active', outcome: null, createdAt: now, updatedAt: now, turns: [], states: { '0': f.initialState } };
}

export async function importSession(data: any, sim: Sim, allocId: () => Promise<number>, getRegulation: (id: string) => any): Promise<[SessionRec, string[]]> {
  if (!data || data.format !== 'pokemon-champions-battle-coach/session') throw new StateError('Not a Battle Coach session export.');
  getRegulation(data.regulationId);
  const s = newSession(await allocId(), { name: data.name || 'Imported battle', regulationId: data.regulationId, initialState: data.initialState });
  s.turns = (data.turns || []).map((t: any, i: number) => ({ index: i, chosenActionKey: t.chosenActionKey ?? null, chosenActionLabel: t.chosenActionLabel ?? null, analysisJobId: null, note: t.note || '', events: clone(t.events) }));
  s.cursor = s.turns.length;
  const warnings = await rebuildFrom(s, 0, sim);
  s.cursor = Math.min(Math.trunc(Number(data.cursor ?? s.turns.length)), s.turns.length);
  await saveSession(s);
  return [s, warnings];
}
