// Browser port of battle-coach/sim-service/src/worker.js + the request handling of src/server.js
// (hand-written). Runs inside every coach Web Worker (and in Node worker_threads for the unit tests).
//  - pool protocol (same as the desktop worker): {type:'ctx'|'dropctx'|'task'}
//  - simulator API (same paths/bodies as the desktop HTTP service): {type:'api', id, method, path, query, body}
import { runRollout, seedArray, mulberry32 } from './rollout.js';
import { runMcts } from './mcts.js';
import { buildBattle, extractState, UNSUPPORTED_STATE } from './state.js';
import { legalActions, actionKey } from './actions.js';
import { Knowledge, buildView } from './knowledge.js';
import * as policies from './policies.js';
import * as dexApi from './dex.js';
import { damage } from './damage.js';
import { loadRegulations, engineInfo } from './ps.js';
import { learnedInfo } from './evaluate.js';
import { enabled as fastpathEnabled } from './fastpath.js';

const contexts = new Map();

export function runBatch(ctx, payload) {
  if (payload.mcts) return runMcts(ctx, payload.mcts);
  const out = [];
  for (const item of payload.items) {
    const hyp = ctx.hypotheses[item.h] || ctx.hypotheses[0];
    try {
      const r = runRollout({
        state: ctx.state,
        p2Sets: hyp ? hyp.p2Sets : {},
        seed: item.seed,
        p1Key: item.p1Key,
        p2Key: item.p2Key,
        p1Policy: item.p1Policy || ctx.p1Policy,
        p2Policy: item.p2Policy || ctx.p2Policy,
        maxTurns: item.maxTurns || ctx.maxTurns,
        metaMoves: ctx.metaMoves,
        p2FullInfo: ctx.p2FullInfo,
        luck: item.luck || null,
      });
      out.push({
        i: item.i, j: item.j, seed: item.seed, h: item.h, completed: r.completed, winner: r.winner, heuristic: r.heuristic,
        turns: r.turns, ms: r.ms, before: r.before, after: r.firstTurn ? r.firstTurn.after : null,
        choices: r.firstTurn ? r.firstTurn.choices : [], luck: r.luck,
      });
    } catch (e) {
      out.push({ i: item.i, j: item.j, seed: item.seed, h: item.h, error: e.message, status: e.status || 500 });
    }
  }
  return out;
}

function actionList(battle, sid, order) {
  return legalActions(battle, sid, { allAllyTargets: false }).map(a => ({
    key: actionKey(a, order[sid]), label: a.label, choice: a.choice,
    slots: a.slots.map(s => ({ ...s, switchIndex: s.kind === 'switch' ? order[sid][s.switchPos] : undefined })),
  }));
}

export function simulateTurn(body) {
  const seed = Number(body.seed >>> 0) || Math.floor(Math.random() * 2 ** 31);
  const { battle, order } = buildBattle(body.state, { seed: seedArray(seed), p2Sets: body.p2Sets || {} });
  const startLog = battle.log.length;
  const startTurn = battle.turn;
  const kn = { p1: Knowledge.fromState(body.state, 0, order.p2, false), p2: Knowledge.fromState(body.state, 1, order.p1, true) };
  const rng = { p1: mulberry32((seed ^ 0x9e3779b9) >>> 0), p2: mulberry32((seed ^ 0x85ebca6b) >>> 0) };
  const chosen = {};
  let guard = 0;
  // resolve exactly one turn, including any forced switches that happen within it
  while (!battle.ended && battle.turn === startTurn && guard++ < 50) {
    for (const sid of ['p1', 'p2']) {
      const side = battle[sid];
      if (!side.activeRequest || side.activeRequest.wait || side.isChoiceDone()) continue;
      const acts = legalActions(battle, sid, { allAllyTargets: true });
      let act = null;
      const key = battle.requestState === 'move' ? body[sid + 'Key'] : null;
      const forcedRepl = battle.requestState === 'switch' ? body[sid + 'Replacement'] : null;
      if (key) {
        act = acts.find(a => actionKey(a, order[sid]) === key);
        if (!act) throw Object.assign(new Error(`${sid} action '${key}' is not legal here`), { status: 400 });
      } else if (forcedRepl) {
        act = acts.find(a => actionKey(a, order[sid]) === forcedRepl) || null;
      }
      if (!act) act = policies.choose(body[sid + 'Policy'] || 'balanced', buildView(battle, sid, kn[sid]), acts, rng[sid], { metaMoves: sid === 'p2' ? body.metaMoves : null });
      if (battle.requestState === 'move') chosen[sid] = { key: actionKey(act, order[sid]), label: act.label };
      if (!battle.choose(sid, act.choice)) battle.choose(sid, 'default');
    }
  }
  const log = battle.log.slice(startLog);
  // public log only (drop the exact-HP "secret" duplicate lines after |split|)
  const pub = [];
  for (let i = 0; i < log.length; i++) {
    if (log[i].startsWith('|split|')) { pub.push(log[i + 2]); i += 2; continue; }
    pub.push(log[i]);
  }
  const after = extractState(battle, body.state, order);
  return { seed, chosen, log: pub.filter(Boolean), state: after, ended: battle.ended, winner: after.winner, needsReplacement: battle.requestState === 'switch' };
}

export function inspect(body) {
  const { battle, order } = buildBattle(body.state, { seed: [1, 2, 3, 4], p2Sets: body.p2Sets || {} });
  return {
    ok: true,
    p1Actions: actionList(battle, 'p1', order),
    p2Actions: actionList(battle, 'p2', order),
    state: extractState(battle, body.state, order),
    speeds: battle.getAllActive().map(pk => ({ side: pk.side.id, position: order[pk.side.id][pk.position], species: pk.species.name, speed: pk.getActionSpeed(), stat: pk.getStat('spe') })),
    unsupportedState: UNSUPPORTED_STATE,
  };
}

function notFound() { return Object.assign(new Error('not found'), { status: 404 }); }

/** Same routes as the desktop sim-service HTTP API (minus /analyze, which runs in the page's job store). */
export function api(method, path, query = {}, body = {}) {
  const q = query || {};
  if (method === 'GET') {
    if (path === '/health') return { ok: true, engine: engineInfo(), learned: learnedInfo(), fastpath: fastpathEnabled() };
    if (path === '/regulations') return loadRegulations();
    if (path === '/dex/species') return dexApi.legalSpecies(q.reg);
    if (path === '/dex/moves') return dexApi.legalMoves(q.reg, q.species);
    if (path === '/dex/items') return dexApi.legalItems(q.reg);
    if (path === '/dex/natures') return dexApi.natures();
    if (path === '/dex/ability') return dexApi.abilityInfo(q.reg, q.name);
    if (path === '/state/unsupported') return UNSUPPORTED_STATE;
    throw notFound();
  }
  body = body || {};
  switch (path) {
    case '/teams/validate': return dexApi.validateTeam(body.regulationId, body.sets || [], { teamLevel: body.teamLevel !== false });
    case '/dex/names': return dexApi.names(body.regulationId, body);
    case '/teams/stats': return dexApi.computeStats(body.regulationId, body.set);
    case '/state/inspect': return inspect(body);
    case '/simulate/turn': return simulateTurn(body);
    case '/simulate/battle': {
      const seed = Number(body.seed >>> 0) || 1;
      const r = runRollout({ state: body.state, p2Sets: body.p2Sets || {}, seed, p1Key: body.p1Key, p2Key: body.p2Key, p1Policy: body.p1Policy, p2Policy: body.p2Policy, maxTurns: body.maxTurns || 100, recordLog: body.recordLog !== false });
      return { ...r, engine: engineInfo() };
    }
    case '/damage': return damage(body);
    case '/test/rollout-logs': // used by the fast-path equivalence test
      return { fastpath: fastpathEnabled(), logs: (body.runs || []).map(r => runRollout(r).log || []) };
    default: throw notFound();
  }
}

/** One message in, one reply out (or null for fire-and-forget messages). */
export function handleMessage(msg) {
  if (!msg) return null;
  if (msg.type === 'ctx') { contexts.set(msg.jobId, msg.ctx); return null; }
  if (msg.type === 'dropctx') { contexts.delete(msg.jobId); return null; }
  if (msg.type === 'task') {
    const ctx = contexts.get(msg.jobId);
    if (!ctx) return { id: msg.id, ok: false, error: 'missing job context', status: 500 };
    try {
      return { id: msg.id, ok: true, result: runBatch(ctx, msg.payload) };
    } catch (e) {
      return { id: msg.id, ok: false, error: e.message, status: e.status || 500 };
    }
  }
  if (msg.type === 'api') {
    try {
      return { id: msg.id, ok: true, result: api(msg.method, msg.path, msg.query, msg.body) };
    } catch (e) {
      return { id: msg.id, ok: false, error: e.message, status: e.status || 500 };
    }
  }
  if (msg.type === 'ping') return { id: msg.id, ok: true, result: { engine: engineInfo() } };
  return { id: msg.id, ok: false, error: `unknown message type '${msg.type}'`, status: 400 };
}
