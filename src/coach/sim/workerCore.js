// Browser port of battle-coach/sim-service/src/worker.js + the request handling of src/server.js
// (hand-written). Runs inside every coach Web Worker (and in Node worker_threads for the unit tests).
//  - pool protocol (same as the desktop worker): {type:'ctx'|'dropctx'|'task'}
//  - simulator API (same paths/bodies as the desktop HTTP service): {type:'api', id, method, path, query, body}
import { runRollout, seedArray, mulberry32 } from './rollout.js';
import { runMcts } from './mcts.js';
import { buildBattle, extractState, origIndex, setLegacyIndex, UNSUPPORTED_STATE } from './state.js';
import { previewBatch } from './preview.js';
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

// Golden tests only: the desktop backend's loop (it let p2 answer the next turn after p1's end-of-turn replacement).
let legacyTurnLoop = false;
export function simulateTurn(body) {
  const seed = Number(body.seed >>> 0) || Math.floor(Math.random() * 2 ** 31);
  const { battle, order } = buildBattle(body.state, { seed: seedArray(seed), p2Sets: body.p2Sets || {} });
  const startLog = battle.log.length;
  const startTurn = battle.turn;
  const kn = { p1: Knowledge.fromState(body.state, 0, order.p2, false), p2: Knowledge.fromState(body.state, 1, order.p1, true) };
  const rng = { p1: mulberry32((seed ^ 0x9e3779b9) >>> 0), p2: mulberry32((seed ^ 0x85ebca6b) >>> 0) };
  const chosen = {};
  // wanted replacements (original team indices, in order) for switch requests: faints, U-turn, Eject Button...
  const queue = { p1: [...(body.p1Replacements || [])].map(Number), p2: [...(body.p2Replacements || [])].map(Number) };
  const switchedIn = { p1: [], p2: [] };
  let guard = 0;
  // resolve exactly one turn, including any forced switches that happen within it
  while (!battle.ended && battle.turn === startTurn && guard++ < 50) {
    for (const sid of ['p1', 'p2']) {
      // p1's end-of-turn replacement can finish the turn; p2 must not then answer the NEXT turn's move request
      if (!legacyTurnLoop && (battle.ended || battle.turn !== startTurn)) break;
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
      if (!act && battle.requestState === 'switch' && queue[sid].length) act = pickQueued(acts, queue[sid], (pos) => origIndex(battle[sid].pokemon[pos], body.state, order));
      if (!act) act = policies.choose(body[sid + 'Policy'] || 'balanced', buildView(battle, sid, kn[sid]), acts, rng[sid], { metaMoves: sid === 'p2' ? body.metaMoves : null });
      if (battle.requestState === 'move') chosen[sid] = { key: actionKey(act, order[sid]), label: act.label };
      if (battle.requestState === 'switch') for (const sl of act.slots) if (sl.kind === 'switch') switchedIn[sid].push(origIndex(battle[sid].pokemon[sl.switchPos], body.state, order));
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
  const out = { seed, chosen, log: pub.filter(Boolean), state: after, ended: battle.ended, winner: after.winner, needsReplacement: battle.requestState === 'switch' };
  if (body.p1Replacements || body.p2Replacements) out.switchedIn = switchedIn; // only when replacements were asked for
  return out;
}

/** Forced-switch action that sends in the earliest still-available wanted Pokémon (consumed from the queue). */
function pickQueued(acts, queue, idx) {
  let best = null, bestScore = -1;
  for (const a of acts) {
    const ins = a.slots.filter(s => s.kind === 'switch').map(s => idx(s.switchPos));
    if (!ins.length) continue;
    let score = 0;
    for (const i of ins) { const q = queue.indexOf(i); if (q < 0) { score = -1; break; } score += 100 - q; }
    if (score > bestScore) { best = a; bestScore = score; }
  }
  if (best) for (const s of best.slots) if (s.kind === 'switch') { const q = queue.indexOf(idx(s.switchPos)); if (q >= 0) queue.splice(q, 1); }
  return best;
}

/**
 * Rank who to send in after one of the player's active Pokémon fainted: for every replacement option the
 * fainted slot(s) get that Pokémon and the battle is played out n times with the same seeds (common random numbers)
 * and opponent hypotheses sampled by weight. Returns real simulated win rates, best first.
 */
export function rankReplacements(body) {
  const st = body.state, side = st.sides[0];
  const n = Math.max(4, Math.min(400, Math.trunc(Number(body.n) || 48)));
  const slots = body.slots || side.active.map((i, s) => (i === null || side.pokemon[i].fainted ? s : -1)).filter(s => s >= 0);
  const bench = side.pokemon.map((m, i) => i).filter(i => !side.pokemon[i].fainted && !side.active.includes(i));
  if (!slots.length) throw Object.assign(new Error('None of your active Pokémon needs replacing.'), { status: 400 });
  if (!bench.length) throw Object.assign(new Error('You have no Pokémon left to send in.'), { status: 400 });
  const combos = [];
  const rec = (k, used) => {
    if (k === slots.length || used.length === bench.length) { combos.push([...used]); return; }
    for (const b of bench) if (!used.includes(b)) rec(k + 1, [...used, b]);
  };
  rec(0, []);
  const hyps = body.hypotheses && body.hypotheses.length ? body.hypotheses : [{ weight: 1, p2Sets: {}, label: 'as entered' }];
  const tw = hyps.reduce((a, h) => a + (h.weight || 0), 0) || 1;
  const pickH = (u) => { let x = u * tw; for (const h of hyps) { x -= h.weight || 0; if (x <= 0) return h; } return hyps[hyps.length - 1]; };
  const base = (Number(body.seed) >>> 0) || 1;
  const rng = mulberry32(base);
  const runs = Array.from({ length: n }, () => ({ seed: Math.floor(rng() * 2 ** 31) + 1, h: pickH(rng()) }));
  const t0 = Date.now();
  const options = combos.map(combo => {
    const s2 = JSON.parse(JSON.stringify(st));
    const sd = s2.sides[0];
    slots.forEach((slot, k) => {
      const i = combo[k];
      if (i === undefined) { sd.active[slot] = null; return; }
      sd.active[slot] = i; const m = sd.pokemon[i]; m.activeTurns = 0; m.boosts = {}; m.volatiles = {};
    });
    let wins = 0, done = 0, capped = 0, errors = 0, lastErr = null;
    for (const r of runs) {
      try {
        const out = runRollout({ state: s2, p2Sets: r.h.p2Sets || {}, seed: r.seed, maxTurns: body.maxTurns || 40, p1Policy: body.p1Policy || 'balanced', p2Policy: body.p2Policy || 'balanced', metaMoves: body.metaMoves || null, cache: false });
        if (out.completed) { done++; if (out.winner === 'p1') wins++; else if (out.winner === 'tie') wins += 0.5; } else capped++;
      } catch (e) { errors++; lastErr = e.message; }
    }
    const p = done ? wins / done : null;
    const half = done ? 1.96 * Math.sqrt(Math.max(p * (1 - p), 1e-9) / done) : null;
    return { switchIn: combo, slots, winRate: p, ci95: p === null ? null : { low: Math.max(0, p - half), high: Math.min(1, p + half), conf: 0.95 }, completed: done, simulations: runs.length, truncated: capped, errors, error: lastErr };
  });
  options.sort((a, b) => (b.winRate ?? -1) - (a.winRate ?? -1));
  return { options, rolloutsPerOption: n, elapsedMs: Date.now() - t0, hypotheses: hyps.length };
}

export function inspect(body) {
  const { battle, order } = buildBattle(body.state, { seed: [1, 2, 3, 4], p2Sets: body.p2Sets || {} });
  return {
    ok: true,
    p1Actions: actionList(battle, 'p1', order),
    p2Actions: actionList(battle, 'p2', order),
    state: extractState(battle, body.state, order),
    speeds: battle.getAllActive().map(pk => ({ side: pk.side.id, position: origIndex(pk, body.state, order), species: pk.species.name, speed: pk.getActionSpeed(), stat: pk.getStat('spe') })),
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
    case '/simulate/replacements': return rankReplacements(body);
    case '/simulate/preview-batch': return previewBatch(body);
    case '/simulate/battle': {
      const seed = Number(body.seed >>> 0) || 1;
      const r = runRollout({ state: body.state, p2Sets: body.p2Sets || {}, seed, p1Key: body.p1Key, p2Key: body.p2Key, p1Policy: body.p1Policy, p2Policy: body.p2Policy, maxTurns: body.maxTurns || 100, recordLog: body.recordLog !== false });
      return { ...r, engine: engineInfo() };
    }
    case '/damage': return damage(body);
    case '/test/legacy-index': setLegacyIndex(body.on); legacyTurnLoop = !!body.on; return { ok: true }; // golden tests: desktop's old mapping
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
