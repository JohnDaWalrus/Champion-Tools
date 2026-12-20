// "Virtual backend": the desktop app's FastAPI routes (backend/api/routes.py + jobs.py + play.py + storage.py), implemented
// in the browser on top of the ported logic. ui/api.js calls these instead of fetch('/api/...'), so the screens are unchanged.
import { db, newId } from '../shared/db';
import { TeamAnalyzer } from './lib/analysis.js';
import { chooseOrder } from './lib/bring.js';
import { BattlePool, Aborted } from './lib/battlePool.js';
import { buildMetaTeams, clearMetaCache } from './lib/meta.js';
import { buildGauntlet, stratifiedBattery, tierRates, VARIETY } from './lib/gauntlet.js';
import { PyRandom } from './lib/pyrandom.js';
import { DEFAULT_FORMAT, FORMATS, NATURES, canonicalFormat, isDoubles, pyRound, toId, deepCopy, nowSec, sortBy } from './lib/util.js';
import { spriteUrl, teamView, monsView } from './lib/dex.js';
import { exportTeam, normalizeTeam, parseTeam } from './lib/showdownText.js';
import { Evolution, estimateBattles, bringSummary, supportUsage } from './lib/evolution.js';
import { RuleError, compileRules, monFromSet, normalizeRequest } from './lib/rules.js';
import { listChanges, applyChanges } from './lib/changes.js';
import { parsePlan, validatePlan, battlePlan, orderRequirements, planStats } from './lib/gameplan.js';
import { buildPlaystyle } from './lib/playstyle.js';
import { loadDex, refreshData, resetData } from './lib/data.js';
import { autofill as autofillTeam, autofillLegacy, swapIn, swapInLegacy } from './lib/autofill.js';
import { synergyModel } from './lib/synergy.js';
import { validateTeam } from './lib/changes.js';
import { teamFromSpeciesList } from './lib/speciesFill.js';
import { looksLikeSpeciesList } from '../shared/speciesList';
import { STYLES, buildFromScratch, findGimmick, gimmickTeam, teamVariants, favoriteList, favoriteBuild } from './lib/labs.js';
import { scoutUser, scoutedTeamText, sampleDay, trendTable, dayOf, addDays, TRENDS_FORMAT } from './lib/scout.js';

export class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const err = (status, msg) => new HttpError(status, msg);

// ------------------------------------------------------------------ state
const S = {
  dex: null, info: null, loading: null,
  sync: { running: false, step: null, done: 0, total: 0, errors: [], finished_at: null },
  battleFactory: null, pool: null, version: null,
  jobs: new Map(), plays: new Map(), rate: null, interruptedChecked: false,
};

/** Test hooks: onTeam(team) sees every team the evolution generates. */
export const hooks = { onTeam: null };

/** Tests / the app plug in how battles run: makeRunner() -> {runChunk(specs), size, version, terminate?}. */
export function configureBattles(makeRunner) { S.battleFactory = makeRunner; S.pool = null; }
let playFactory = null;
/** createPlaySession(out) (battle/play.js) is loaded lazily so the data-only routes don't pull in the Showdown bundle. */
async function getPlayFactory() {
  if (!playFactory) playFactory = (await import('./battle/play.js')).createPlaySession;
  return playFactory;
}

export async function dexReady() {
  if (S.dex) return S.dex;
  if (!S.loading) {
    S.loading = loadDex().then(({ dex, info }) => { S.dex = dex; S.info = info; clearMetaCache(); return dex; })
      .catch((e) => { S.loading = null; S.loadError = String(e.message || e); throw e; });
  }
  return S.loading;
}
async function reloadDex() { S.loading = null; S.dex = null; S.rate = null; await dexReady(); }

function getPool() {
  if (S.pool) return S.pool;
  if (!S.battleFactory) throw err(503, "The battle engine isn't set up in this page.");
  const r = S.battleFactory();
  S.version = r.version || null;
  S.pool = new BattlePool(r.runChunk, r.size, { version: r.version });
  S.pool.runner = r;
  return S.pool;
}

function fmtOf(formatId) {
  const f = canonicalFormat(formatId);
  if (!FORMATS[f]) throw err(400, `Unknown format '${f}'`);
  return f;
}
async function needData() {
  try { return await dexReady(); } catch (e) { throw err(503, `Pokémon data couldn't be loaded: ${e.message || e}`); }
}
async function needUsage(fmt) {
  const dex = await needData();
  if (!Object.keys((dex.usage[fmt] || {}).entries || {}).length) throw err(503, "Ladder usage for this format isn't in the data. Use Refresh data, or pick another regulation.");
  return dex;
}
function team422(t) { try { return normalizeTeam(t); } catch (e) { throw err(e.status || 422, e.message); } }
const isMegaStoneFor = (dex, m) => !!(m.item && (dex.items[toId(m.item)] || {}).megaStone && (dex.items[toId(m.item)] || {}).megaEvolves === dex.baseSpecies(m.species));
const monToSet = (m) => ({ species: m.species, item: m.item || '', ability: m.ability || '', nature: m.nature || 'Serious', moves: [...(m.moves || [])], sp: { ...(m.sp || {}) } });

// ------------------------------------------------------------------ storage (IndexedDB, collections opt_*)
const C = { runs: 'opt_runs', checkpoint: 'opt_checkpoint', decisions: 'opt_decisions', sessions: 'opt_play_sessions', settings: 'opt_settings', trends: 'opt_trends' };
const storage = {
  async saveRun(result, summary) { await db.put(C.runs, result.id, { summary, result }); },
  async listRuns() { return sortBy((await db.values(C.runs)).map((r) => r.summary), (s) => -(s.created_at || 0)); },
  async getRun(id) { const r = await db.get(C.runs, id); return r ? r.result : null; },
  async deleteRun(id) { const r = await db.get(C.runs, id); if (!r) return false; await db.del(C.runs, id); return true; },
  async addDecisions(sid, fmt, recs) {
    const cur = (await db.get(C.decisions, sid)) || { session_id: sid, format_id: fmt, created_at: nowSec(), records: [] };
    cur.records.push(...recs.map((r) => ({ ...r, created_at: nowSec() })));
    await db.put(C.decisions, sid, cur);
  },
  async decisions(fmt = null) {
    const out = [];
    for (const s of sortBy(await db.values(C.decisions), (x) => x.created_at || 0)) {
      if (fmt && s.format_id !== fmt) continue;
      for (const r of s.records) out.push({ ...r, session_id: s.session_id });
    }
    return out;
  },
  async savePlaySession(id, fmt, opponent) { await db.put(C.sessions, id, { id, created_at: nowSec(), format_id: fmt, opponent, winner: null, turns: null, ended_at: null }); },
  async endPlaySession(id, winner, turns) { const s = await db.get(C.sessions, id); if (s) await db.put(C.sessions, id, { ...s, winner, turns, ended_at: nowSec() }); },
  async playSessions() { return sortBy(await db.values(C.sessions), (s) => -(s.created_at || 0)); },
  async clearPlaystyle() { const n = (await storage.decisions()).length; await db.clear(C.decisions); await db.clear(C.sessions); return n; },
};

async function currentPlaystyle(strength = 1.0) { return buildPlaystyle(await storage.decisions(null), strength); }
async function styles(mine, opp) {
  if (!(mine || opp)) return [null, null];
  const ps = await currentPlaystyle();
  if (!ps.policy) return [null, null];
  return [mine ? ps : null, opp ? ps : null];
}

// ------------------------------------------------------------------ evolution jobs (jobs.py)
const ACTIVE = ['starting', 'running', 'paused', 'finishing'];
class Job {
  constructor(req) {
    this.id = newId('run-').slice(0, 24);
    this.req = req; this.created_at = nowSec(); this.status = 'starting'; this.error = null; this.progress = {}; this.result = null;
    this.stopFlag = false; this.paused = false; this._waiters = [];
  }
  gate = async () => {
    // every pool lane waits here while paused; all of them must be woken on resume/stop
    while (this.paused && !this.stopFlag) await new Promise((r) => { this._waiters.push(r); });
    return !this.stopFlag;
  };
  _resumeWaiters() { const w = this._waiters; this._waiters = []; for (const r of w) r(); }
  pause() { if (['running', 'starting', 'finishing'].includes(this.status)) { this.paused = true; this.status = 'paused'; } }
  resume() { if (this.status === 'paused') { this.paused = false; this.status = this.progress.phase === 'finishing' ? 'finishing' : 'running'; this._resumeWaiters(); } }
  stop() { this.stopFlag = true; this.paused = false; this._resumeWaiters(); if (['running', 'paused', 'starting'].includes(this.status)) this.status = 'finishing'; }
  view() {
    const r = this.req;
    return { id: this.id, status: this.status, error: this.error, created_at: this.created_at, team_name: r.team.name, format_id: r.team.format_id,
      settings: { generations: r.generations, population_size: r.population_size, battles_per_eval: r.battles_per_eval, ai_plays_like_me: r.ai_plays_like_me, opponents_like_me: r.opponents_like_me, niche: r.niche || 0, variety: r.variety || 'meta' },
      progress: this.progress, result: this.result, origin: this.origin || null, nemesis: this.nemesis ? { name: this.nemesis.name, keep_meta: this.nemesis.keep_meta, mode: this.nemesis.mode } : null };
  }
}
const activeJob = () => [...S.jobs.values()].find((j) => ACTIVE.includes(j.status)) || null;

export function summarize(result) {
  const best = result.best_team;
  return { id: result.id, created_at: result.created_at, team_name: result.team_name ?? null, format_id: result.format_id ?? null, status: result.status ?? null,
    before_win_rate: result.before_win_rate, after_win_rate: result.after_win_rate, gain: result.gain,
    sprites: best.map((m) => ({ species: m.species, sprite: spriteUrl(m.species) })),
    original_sprites: result.original_team.map((m) => ({ species: m.species, sprite: spriteUrl(m.species) })),
    generations_run: result.generations_run ?? null, changes: (result.slot_changes || []).filter((c) => c.changed).length,
    game_plan: !!result.game_plan, plan_executed_pct: ((result.plan_stats || {}).after || {}).executed_pct ?? null,
    partial: !!result.partial, niche: (result.settings || {}).niche || result.niche || 0, variety: (result.settings || {}).variety || result.variety || null };
}

async function runJob(job, rules) {
  const req = job.req;
  const original = rules.map((r) => r.orig);
  const dex = S.dex;
  const report = (p) => {
    job.progress = p;
    if (p.phase === 'finishing' && ['running', 'starting'].includes(job.status)) job.status = 'finishing';
    else if (job.status === 'starting') job.status = 'running';
  };
  try {
    job.status = 'running';
    let styleMine = null; let styleOpp = null;
    if (req.ai_plays_like_me || req.opponents_like_me) {
      const ps = await currentPlaystyle();
      if (ps.policy) { styleMine = req.ai_plays_like_me ? ps : null; styleOpp = req.opponents_like_me ? ps : null; }
    }
    let plan = null;
    if (req.use_game_plan) {
      const raw = req.game_plan !== null ? req.game_plan : req.team.game_plan;
      if (raw && ((raw.rules || []).length || (raw.leads || []).length)) plan = validatePlan(dex, original, raw, req.team.format_id);
    }
    const checkpointBase = { id: job.id, created_at: job.created_at, team_name: req.team.name, format_id: req.team.format_id, original_team: original,
      settings: job.view().settings, game_plan: plan, star: req.star };
    const nem = job.nemesis || null;
    const evo = new Evolution({ dex, pool: getPool(), fmt: req.team.format_id, original, rules, star: req.star, generations: req.generations, opponents: nem ? nem.opponents : null,
      population_size: req.population_size, battles_per_eval: req.battles_per_eval, elite_count: req.elite_count, seed: req.seed,
      gate: job.gate, stopRequested: () => job.stopFlag, report, onTeam: hooks.onTeam || null, style_mine: styleMine, style_opp: styleOpp, game_plan: plan, species_picker: req.species_picker || 'usage', niche: req.niche || 0, variety: nem ? 'meta' : (req.variety || 'meta'), tier_check: nem ? 0 : 2, set_sanity: req.set_sanity !== false,
      onGeneration: async (cp) => {
        try {
          await db.put(C.checkpoint, job.id, { ...checkpointBase, generation: cp.generation, best_team: cp.best_team, history: cp.history, log: cp.log,
            battles_done: cp.battles_done, best_win_rate: job.progress.best_win_rate, baseline_win_rate: job.progress.baseline_win_rate, saved_at: nowSec() });
        } catch { /* storage full: keep running */ }
      } });
    job.evo = evo;
    const result = await evo.run();
    if (nem && !job.stopFlag) {
      // honest before/after: the exact team that beat you (more battles, same seeds for both teams) and the meta (8 teams)
      report({ ...job.progress, phase: 'finishing', message: 'Checking the result against the team that beat you and the meta' });
      try {
        const fmt = req.team.format_id;
        const vt = await versusOpps(dex, fmt, [original, result.best_team], [{ name: nem.name, pokemon: nem.pokemon }], 40, plan);
        const vm = await versus(dex, fmt, [original, result.best_team], 6, null, null, plan, null, 'meta');
        result.nemesis = { name: nem.name, pokemon: nem.pokemon.map((m) => ({ species: m.species, sprite: spriteUrl(m.species) })), mode: nem.mode, keep_meta: !!nem.keep_meta,
          vs_team: { before: vt[0].win_rate, after: vt[1].win_rate, games: vt[0].games }, vs_meta: { before: vm[0].win_rate, after: vm[1].win_rate, games: vm[0].games } };
      } catch (e) { result.nemesis = { name: nem.name, error: String(e.message || e) }; }
    }
    Object.assign(result, { id: job.id, created_at: job.created_at, team_name: req.team.name, format_id: req.team.format_id,
      status: result.stopped_early ? 'stopped' : 'completed', settings: job.view().settings });
    result.best_team_view = monsView(dex, result.best_team, req.team.format_id);
    result.original_team_view = monsView(dex, result.original_team, req.team.format_id);
    if (job.favorite) result.favorite = job.favorite;
    job.result = result;
    await storage.saveRun(result, summarize(result));
    await db.del(C.checkpoint, job.id);
    job.status = result.status;
  } catch (e) {
    job.error = String((e && e.message) || e) || 'Error';
    job.status = 'failed';
    try { await db.del(C.checkpoint, job.id); } catch { /* */ }
    console.error(e);
  }
}

/** A checkpoint left by a page that was closed mid-run becomes an "interrupted" past evolution with the partial best. */
async function adoptInterrupted() {
  if (S.interruptedChecked) return;
  S.interruptedChecked = true;
  let rows = [];
  try { rows = await db.values(C.checkpoint); } catch { return; }
  for (const cp of rows) {
    if (S.jobs.has(cp.id)) continue;
    const dex = await dexReady().catch(() => null);
    const before = cp.baseline_win_rate ?? null; const after = cp.best_win_rate ?? null;
    const result = {
      id: cp.id, created_at: cp.created_at, team_name: cp.team_name, format_id: cp.format_id, status: 'interrupted', partial: true,
      original_team: cp.original_team, best_team: cp.best_team, before_win_rate: before, after_win_rate: after,
      gain: before != null && after != null ? pyRound(after - before, 1) : 0, validation_games: 0, generations_run: cp.generation, stopped_early: true,
      history: cp.history || [], log: cp.log || [], battles: cp.battles_done || 0, seconds: null, settings: cp.settings, game_plan: cp.game_plan, star: cp.star,
      slot_changes: null, change_list: dex ? listChanges(dex, cp.original_team, cp.best_team) : null, per_meta: [], samples: [],
      best_team_view: dex ? monsView(dex, cp.best_team, cp.format_id) : null, original_team_view: dex ? monsView(dex, cp.original_team, cp.format_id) : null,
    };
    const { slotChanges } = await import('./lib/evolution.js');
    result.slot_changes = slotChanges(cp.original_team, cp.best_team);
    await storage.saveRun(result, summarize(result));
    await db.del(C.checkpoint, cp.id);
  }
}

// ------------------------------------------------------------------ play sessions (play.py)
class PlaySession {
  constructor(o, factory) {
    Object.assign(this, { fmt: o.fmt, team: o.team, opp: o.opp, opp_name: o.opp_name, doubles: o.doubles, opp_style: !!o.style_b });
    this.id = newId('play-').slice(0, 24);
    this.created = this.touched = nowSec();
    this.log = []; this.state = {}; this.errors = []; this.decisions = 0; this.seq = 0; this.ended = false; this.recordedEnd = false;
    this.waiters = [];
    this.session = factory((msg) => this.onMessage(msg));
    storage.savePlaySession(this.id, o.fmt, o.opp_name).catch(() => {});
    this.session.handle({ op: 'start', a: o.team, b: o.opp, doubles: o.doubles, seed: o.seed, orderB: o.order_b, styleB: o.style_b });
  }
  pushErr(m) { this.errors.push(m); if (this.errors.length > 5) this.errors.shift(); }
  onMessage(msg) {
    const t = msg.type;
    if (t === 'state') {
      this.log.push(...(msg.log || [])); delete msg.log;
      if (msg.error) this.pushErr(msg.error);
      this.state = msg; this.ended = !!msg.ended;
      if (this.ended && !this.recordedEnd) { this.recordedEnd = true; storage.endPlaySession(this.id, msg.winner ?? null, msg.turn || 0).catch(() => {}); }
    } else if (t === 'decisions') {
      const recs = msg.records || [];
      if (recs.length) { this.pending = (this.pending || Promise.resolve()).then(() => storage.addDecisions(this.id, this.fmt, recs)).catch(() => {}); this.decisions += recs.length; }
    } else if (t === 'error') this.pushErr(msg.message);
    this.seq++;
    for (const w of [...this.waiters]) w();
  }
  waitState(afterSeq, timeout = 8000) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waiters = this.waiters.filter((x) => x !== check); resolve(); };
      const check = () => { if (this.seq > afterSeq && (this.state.request || this.ended || this.errors.length)) done(); };
      const timer = setTimeout(done, timeout);
      this.waiters.push(check);
      check();
    });
  }
  async choose(choice) {
    if (this.ended) throw err(409, 'The battle is over.');
    const seq = this.seq;
    this.errors = [];
    this.state = { ...this.state, request: null };
    this.touched = nowSec();
    this.session.handle({ op: 'choose', choice });
    await this.waitState(seq);
    if (this.pending) await this.pending;
  }
  async forfeit() {
    if (this.ended) return;
    this.errors = [];
    this.session.handle({ op: 'forfeit' });
    const t0 = Date.now();
    while (!this.ended && Date.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 50));
  }
  close() { try { this.session.close(); } catch { /* */ } }
  view(logFrom = 0) {
    const s = this.state;
    return { id: this.id, format_id: this.fmt, opponent: this.opp_name, doubles: this.doubles, ended: this.ended, winner: s.winner ?? null, turn: s.turn || 0,
      request: s.request ?? null, team: s.team || [], foes: s.foes || [], foe_team: s.foe_team || this.opp.map((m) => m.species), field: s.field || {},
      log: this.log.slice(logFrom), log_total: this.log.length, errors: [...this.errors], decisions_recorded: this.decisions, opponent_plays_like_you: this.opp_style,
      sprites: Object.fromEntries([...this.team, ...this.opp].map((m) => [m.species, spriteUrl(m.species)])),
      your_team: this.team.map((m) => ({ species: m.species, item: m.item ?? null, sprite: spriteUrl(m.species) })),
      opp_team: this.opp.map((m) => ({ species: m.species, item: m.item ?? null, sprite: spriteUrl(m.species) })), alive: true };
  }
}

// ------------------------------------------------------------------ versus (routes._versus)
async function versus(dex, fmt, teams, n, styleMine = null, styleOpp = null, plan = null, onProgress = null, variety = null) {
  variety = variety || S.variety || 'meta';
  const metaOnly = variety === 'meta';
  const g = buildGauntlet(dex, fmt, { variety, seed: 2026 });
  const meta = g.teams;
  if (!meta.length) throw err(503, "There's no ladder usage for this format, so there are no meta teams to play.");
  // the battle list: Meta only = n per meta team (as before); otherwise the same total spread over the tiers by the mix,
  // identical (shared seeds) for every team so comparisons are fair
  let battery;
  if (metaOnly) { battery = []; meta.forEach((_, i) => { for (let k = 0; k < n; k++) battery.push([i, 7919 * (k + 1) + i, k === 0]); }); }
  else {
    const nb = n * buildMetaTeams(dex, fmt).length;
    const seen = new Set();
    battery = stratifiedBattery(g, nb, new PyRandom(7919)).map(([i, sd]) => { const first = !seen.has(i); seen.add(i); return [i, sd, first]; });
  }
  const specs = []; const owners = [];
  const plans = teams.map((team) => (plan && ((plan.rules || []).length || (plan.leads || []).length) ? validatePlan(dex, team, plan, fmt) : null));
  teams.forEach((team, ti) => {
    const bp = plans[ti] ? battlePlan(plans[ti], dex) : null;
    const preq = plans[ti] ? orderRequirements(plans[ti], team, dex) : null;
    for (const [i, seed, log] of battery) {
      const mt = meta[i]; const variant = seed % 5;
      const spec = { a: team, b: mt.pokemon, format: fmt, seed, orderA: chooseOrder(dex, team, mt.pokemon, fmt, null, variant, (styleMine || {}).bring_prefs || null, preq),
        orderB: chooseOrder(dex, mt.pokemon, team, fmt, null, variant), log };
      if (styleMine) spec.styleA = styleMine.policy;
      if (styleOpp) spec.styleB = styleOpp.policy;
      if (bp) spec.planA = bp;
      specs.push(spec); owners.push([ti, i]);
    }
  });
  const results = await getPool().run(specs, null, onProgress);
  return teams.map((team, ti) => {
    const rows = []; let totalW = 0; let totalN = 0; const allR = []; const tierRows = [];
    meta.forEach((mt, i) => {
      const idx = owners.map((o, j) => (o[0] === ti && o[1] === i ? j : -1)).filter((j) => j >= 0);
      if (!idx.length) return;
      const rs = idx.map((j) => results[j]);
      const ok = rs.filter((r) => !r.error);
      allR.push(...ok);
      const w = ok.reduce((a, r) => a + (r.winner === 1 ? 1.0 : r.winner === 0 ? 0.5 : 0.0), 0);
      for (const r of ok) tierRows.push({ teamIdx: i, points: r.winner === 1 ? 1.0 : r.winner === 0 ? 0.5 : 0.0 });
      totalW += w; totalN += ok.length;
      const sj = idx.find((j) => specs[j].log); const sample = sj !== undefined ? results[sj] : {};
      rows.push({ name: mt.name, tier: mt.tier, source: mt.source ?? null, pokemon: mt.pokemon.map((m) => ({ species: m.species, sprite: spriteUrl(m.species) })),
        games: ok.length, win_rate: ok.length ? pyRound(100 * w / ok.length, 1) : null, errors: rs.length - ok.length,
        bring: bringSummary(rs, idx.map((j) => specs[j].orderA), idx.map((j) => specs[j].orderB), team, mt.pokemon, fmt),
        sample: { won: sample.winner === 1, turns: sample.turns ?? null, log: sample.log || [], error: sample.error ?? null } });
    });
    const tr = tierRates(g, tierRows);
    return { win_rate: metaOnly ? (totalN ? pyRound(100 * totalW / totalN, 1) : null) : tr.weighted, games: totalN, matchups: rows, support_usage: supportUsage(allR),
      variety: g.variety, per_tier: tr.tiers, worst: rows.filter((r) => r.games >= 2).sort((a, b) => a.win_rate - b.win_rate).slice(0, 5).map((r) => ({ name: r.name, tier: r.tier, win_rate: r.win_rate, games: r.games })),
      plan_stats: plans[ti] ? planStats(allR, plans[ti]) : null };
  });
}

/** Each team vs a custom opponent list, n battles per opponent (shared seeds, so the teams are compared fairly). */
async function versusOpps(dex, fmt, teams, opps, n, plan = null, onProgress = null) {
  const specs = []; const owners = [];
  teams.forEach((team, ti) => {
    const pl = plan && ((plan.rules || []).length || (plan.leads || []).length) ? validatePlan(dex, team, plan, fmt) : null;
    const bp = pl ? battlePlan(pl, dex) : null; const preq = pl ? orderRequirements(pl, team, dex) : null;
    opps.forEach((o, oi) => {
      for (let k = 0; k < n; k++) {
        const seed = 104729 * (k + 1) + 31 * oi; const variant = seed % 5;
        const spec = { a: team, b: o.pokemon, format: fmt, seed, orderA: chooseOrder(dex, team, o.pokemon, fmt, null, variant, null, preq), orderB: chooseOrder(dex, o.pokemon, team, fmt, null, variant), log: false };
        if (bp) spec.planA = bp;
        specs.push(spec); owners.push([ti, oi]);
      }
    });
  });
  const results = await getPool().run(specs, null, onProgress);
  return teams.map((_, ti) => {
    const per = opps.map((o, oi) => {
      const ok = results.filter((r, j) => owners[j][0] === ti && owners[j][1] === oi && !r.error);
      const w = ok.reduce((a, r) => a + (r.winner === 1 ? 1 : r.winner === 0 ? 0.5 : 0), 0);
      return { name: o.name, games: ok.length, win_rate: ok.length ? pyRound(100 * w / ok.length, 1) : null, wins: w };
    });
    const g = per.reduce((a, r) => a + r.games, 0); const w = per.reduce((a, r) => a + r.wins, 0);
    return { win_rate: g ? pyRound(100 * w / g, 1) : null, games: g, per_opponent: per };
  });
}

function human(seconds) {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const mm = m % 60;
  return `${h} h` + (mm ? ` ${mm} min` : '');
}

/** On-device benchmark (routes.battles_per_second): warm-up, then pool×8 timed battles. One benchmark at a time. */
export async function battlesPerSecond() {
  const pool = getPool();
  if (pool.stats.battles >= 200 && pool.stats.seconds > 0) return pool.stats.battles / pool.stats.seconds;
  if (S.rate) return S.rate;
  if (!S.ratePromise) {
    S.ratePromise = (async () => {
      const dex = await dexReady();
      const meta = buildMetaTeams(dex, DEFAULT_FORMAT);
      if (meta.length < 2) return null;
      const a = meta[0].pokemon; const b = meta[1].pokemon;
      const spec = { a, b, format: DEFAULT_FORMAT, orderA: chooseOrder(dex, a, b, DEFAULT_FORMAT), orderB: chooseOrder(dex, b, a, DEFAULT_FORMAT), log: false };
      // browser workers start with a cold JIT: warm each one up a little more than the desktop's pool×2
      await pool.run(Array.from({ length: pool.size * 4 }, (_, i) => ({ ...spec, seed: 99000 + i })));
      const n = pool.size * 8;
      const t0 = performance.now();
      const base = 98000 + (Math.floor(Date.now() / 1000) % 1000) * 50;
      await pool.run(Array.from({ length: n }, (_, i) => ({ ...spec, seed: base + i })));
      S.rate = n / Math.max(0.01, (performance.now() - t0) / 1000);
      return S.rate;
    })().finally(() => { S.ratePromise = null; });
  }
  return S.ratePromise;
}

// ------------------------------------------------------------------ the routes
export const backend = {
  async status() {
    let dex = null;
    try { dex = await dexReady(); } catch { /* reported below */ }
    const usage = dex ? Object.fromEntries(Object.keys(FORMATS).map((f) => [f, dex.usageSource(f)])) : {};
    const engine = { available: !!S.battleFactory, problem: S.battleFactory ? null : "Web Workers aren't available in this browser.",
      workers: S.pool ? S.pool.size : (S.battleFactory ? null : 0), showdown_version: S.version || (S.info && S.info.engine) || null,
      battles_run: S.pool ? S.pool.stats.battles : 0, cache_hits: S.pool ? S.pool.stats.cached : 0 };
    const have_usage = dex ? Object.fromEntries(Object.keys(FORMATS).map((f) => [f, !!Object.keys((dex.usage[f] || {}).entries || {}).length])) : {};
    return { data: { ...S.sync, have_required: !!dex, have_usage, load_error: S.loadError || null }, counts: dex ? dex.counts() : {}, ready: !!dex && dex.isReady(),
      engine, formats: FORMATS, default_format: DEFAULT_FORMAT, usage, data_info: S.info };
  },
  /** Refresh data in the browser (Showdown master + Reg M-D replays). Runs in the background; poll status(). */
  async sync() {
    if (S.sync.running) return { started: false, status: S.sync };
    S.sync = { running: true, step: 'Starting', done: 0, total: 0, errors: [], finished_at: null };
    (async () => {
      try {
        const r = await refreshData((p) => { S.sync = { ...S.sync, ...p, running: true }; });
        await reloadDex();
        S.sync = { ...S.sync, running: false, step: 'Done', errors: r.errors, finished_at: nowSec(), result: r };
      } catch (e) {
        S.sync = { ...S.sync, running: false, step: 'Failed', errors: [...(S.sync.errors || []), { key: 'sync', error: String(e.message || e) }], finished_at: nowSec() };
      }
    })();
    return { started: true, status: S.sync };
  },
  async resetData() {
    if (S.sync.running) throw err(409, 'A data refresh is running; wait for it to finish.');
    await resetData(); await reloadDex();
    S.sync = { running: false, step: null, done: 0, total: 0, errors: [], finished_at: null };
    return { reset: true };
  },
  async searchPokemon(q = '', formatId = DEFAULT_FORMAT, limit = 60) { return { results: (await needData()).searchPokemon(q || '', fmtOf(formatId), Math.min(500, limit)) }; },
  async pokemon(species, formatId = DEFAULT_FORMAT) {
    const d = (await needData()).pokemonDetails(species, fmtOf(formatId));
    if (!d) throw err(404, `No Pokémon called '${species}'`);
    return d;
  },
  async items(q = '', species = '', formatId = DEFAULT_FORMAT, limit = 150) {
    const dex = await needData();
    const res = dex.searchItems(q || '', species || '', fmtOf(formatId), Math.min(600, limit));
    for (const r of res) r.spritenum = (dex.items[r.id] || {}).spritenum ?? null;
    return { results: res };
  },
  async natures() { return { natures: Object.entries(NATURES).map(([n, v]) => ({ name: n, plus: v[0], minus: v[1] })) }; },
  async metaUsage(formatId = DEFAULT_FORMAT, limit = 60) {
    const dex = await needData(); const fmt = fmtOf(formatId);
    const results = dex.competitivePool(fmt, Math.min(300, limit)).map((p) => {
      const m = p.meta || {};
      return { species: p.species, usage: p.usage, sprite: spriteUrl(p.species), types: (dex.getPokemon(p.species) || {}).types || [],
        items: (m.items || []).slice(0, 5), abilities: (m.abilities || []).slice(0, 3), moves: (m.moves || []).slice(0, 8), teammates: (m.teammates || []).slice(0, 6), spreads: (m.spreads || []).slice(0, 3) };
    });
    return { results, source: dex.usageSource(fmt) };
  },
  async metaTeams(formatId = DEFAULT_FORMAT, variety = null) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const g = buildGauntlet(dex, fmt, { variety: variety || S.variety || 'meta', seed: 2026 });
    return { teams: g.teams.map((t) => ({ name: t.name, tier: t.tier, source: t.source ?? null, pokemon: t.pokemon.map((m) => ({ ...m, sprite: spriteUrl(m.species) })) })), source: dex.usageSource(fmt),
      variety: g.variety, label: g.label, tiers: g.tiers };
  },
  /** Opponent variety for re-tests / auto-fill checks / the Meta tab ('meta' | 'balanced' | 'wild'). */
  async setVariety(variety) { S.variety = VARIETY[variety] ? variety : 'meta'; return { variety: S.variety, options: Object.entries(VARIETY).map(([k, v]) => ({ id: k, label: v.label, mix: v.mix })) }; },
  async importText(text, formatId, name = 'Imported Team') {
    const dex = await needData();
    if (!(text || '').trim()) throw err(400, 'Paste a team in Showdown format first');
    if (looksLikeSpeciesList(text)) {
      const fmt = fmtOf(formatId);
      try { await needUsage(fmt); } catch { /* falls back to M-C / basic sets below */ }
      const r = teamFromSpeciesList(dex, text, fmt, name || 'Imported Team');
      if (r.errors.length) throw err(400, r.errors.join(' '));
      return { team: teamView(dex, r.team), warnings: r.warnings, guessed: r.guessed };
    }
    let team;
    try { team = parseTeam(text, fmtOf(formatId), name || 'Imported Team'); } catch (e) { throw err(400, `Couldn't read that team: ${e.message || e}`); }
    const warnings = [];
    for (const m of team.pokemon) {
      if (!dex.getPokemon(m.species)) { warnings.push(`Unknown Pokémon: ${m.species}`); continue; }
      m.species = dex.speciesName(m.species);
      if (!dex.isLegal(m.species)) warnings.push(`${m.species} isn't legal in Pokémon Champions`);
      else if (!dex.isLegal(m.species, team.format_id)) warnings.push(`${m.species} is banned in ${FORMATS[fmtOf(team.format_id)].name}`);
      const learn = dex.learnsetIds(m.species);
      for (const mv of m.moves) if (learn.size && !learn.has(toId(mv))) warnings.push(`${m.species} can't learn ${mv} in Champions`);
      if (m.item && !dex.getItem(m.item)) warnings.push(`Unknown item: ${m.item}`);
      if (m.ability && !dex.speciesAbilities(m.species).includes(m.ability)) warnings.push(`${m.species} can't have ${m.ability}`);
    }
    if (!team.pokemon.length) throw err(400, 'No Pokémon found in that text');
    return { team: teamView(dex, team), warnings };
  },
  async exportText(team) { return { text: exportTeam(team422(team)) }; },
  // Teams with 1–5 Pokémon: fill the empty slots with the Pokémon that fit the team best (lib/synergy.js: weaknesses,
  // meta threats, roles, support synergy, game plan; usage only a tie-breaker). Instant; autofillTest() then checks the
  // picks in real battles.
  async autofill(team, formatId, skip = [], niche = 0) {
    const fmt = fmtOf(formatId || team.format_id); const dex = await needUsage(fmt);
    const t = team422(team);
    const keepAuto = (team.pokemon || []).map((m) => !!m.auto);
    const n = t.pokemon.length;
    if (n < 1 || n > 5) return { team: teamView(dex, t), added: [], errors: validateTeam(dex, fmt, t.pokemon) };
    // Niche picks Off (default): the original ladder-pairing auto-fill. John chose it on Dec 16, 2026 after the fit-based
    // picks tied it (+2.3 meta / -3.6 all-tier over 5 cores). Niche Some/Lots uses the fit-based picks (lib/synergy.js).
    const members = t.pokemon.map((m, i) => ({ ...m, ...(keepAuto[i] ? { auto: true } : {}) }));
    const r = (Number(niche) || 0) > 0
      ? autofillTeam(dex, members, fmt, team.game_plan || null, { skip, niche: Number(niche) || 0 })
      : (() => { const l = autofillLegacy(dex, members, fmt, team.game_plan || null, { skip }); l.added.forEach((a) => { a.legacy = true; }); return l; })();
    const view = teamView(dex, { ...t, pokemon: r.team });
    view.pokemon.forEach((m, i) => { if (r.team[i].auto) m.auto = true; });
    return { team: view, added: r.added.map(({ parts, ...a }) => ({ ...a, parts: (parts || []).slice(0, 6) })), needs: r.needs, errors: validateTeam(dex, fmt, r.team) };
  },
  /**
   * Battle-check auto-filled picks: for each added slot (in order), the pick and its top alternatives are each played
   * against every meta team on the same seeds; the best win rate keeps the slot (the pick stays unless another option
   * wins by 3+ points; the old ladder-pairing pick is tested too). quick: 2 alternatives × 16 battles, else 3 × 24. Progress: autofillProgress().
   */
  async autofillTest(team, formatId, added, quick = false, niche = 0) {
    niche = Number(niche) || 0;
    const fmt = fmtOf(formatId || team.format_id); const dex = await needUsage(fmt);
    const t = team422(team);
    let mons = t.pokemon.map(monFromSet);
    const nMeta = Math.max(1, buildMetaTeams(dex, fmt).length);
    const per = quick ? 2 : 3; const nAlt = quick ? 2 : 3;
    const slots = (added || []).map((a) => ({ a, slot: mons.findIndex((m) => m.species === a.species) })).filter((x) => x.slot >= 0);
    // round 2: the two best options of round 1 play 3x the battles (the first third is cached), so the pick isn't
    // decided by 24 noisy battles
    const refine = quick ? 0 : 2; const perRefined = per * 3;
    const total = slots.reduce((acc, x) => acc + (2 + Math.min(nAlt, (x.a.alternatives || []).length) + (niche >= 2 ? 2 : 0)) * per * nMeta + (refine + (niche > 0 && refine ? 2 : 0)) * (perRefined - per) * nMeta, 0);
    S.fillProgress = { done: 0, total, running: true, started: nowSec() };
    const t0 = performance.now();
    const plan = t.game_plan && ((t.game_plan.rules || []).length || (t.game_plan.leads || []).length) ? t.game_plan : null;
    const out = [];
    // the old "what ladder players pair with your Pokémon" picks also get tested, so the battle check can only keep or beat them
    const addedSlots = new Set(slots.map((x) => x.slot));
    let pairing = [];
    let pairingSets = [];
    try { const keep = mons.filter((_, i) => !addedSlots.has(i)); pairingSets = autofillLegacy(dex, keep, fmt, plan, { size: keep.length + slots.length }).team.slice(keep.length); pairing = pairingSets.map((m) => m.species); } catch { /* no usage data */ }
    try {
      for (const [si, { a, slot }] of slots.entries()) {
        const opts = [{ key: a.key || a.species, species: a.species, why: a.why, score: a.score, niche: a.niche, usage: a.usage, team: mons }];
        let altList = (a.alternatives || []).slice(0, nAlt);
        // niche on: make sure at least one niche option and one popular option get tested
        if (niche > 0) {
          const all = a.alternatives || [];
          for (const want of [true, false]) {
            if (opts[0].niche === want || altList.some((x) => !!x.niche === want)) continue;
            const nx = all.find((x) => !!x.niche === want);
            if (nx) altList = [...altList.slice(0, nAlt - 1), nx];
          }
        }
        for (const alt of altList) {
          try { const r = swapIn(dex, mons, fmt, slot, alt.key || alt.species, plan); opts.push({ ...alt, species: r.mon.species, team: r.team }); } catch { /* can't join any more */ }
        }
        const pair = pairing[si];
        if (pair && !opts.some((o) => dex.baseSpecies(o.species) === dex.baseSpecies(pair)) && !mons.some((m, i) => i !== slot && dex.baseSpecies(m.species) === dex.baseSpecies(pair))) {
          try { const r = swapIn(dex, mons, fmt, slot, pair, plan); opts.push({ key: pair, species: r.mon.species, why: ['often paired with your Pokémon on the ladder'], score: null, niche: false, usage: Number(dex.usageEntry(pair, fmt).usage_pct || 0), team: r.team, pairing: true }); } catch { /* */ }
        }
        // niche Lots: also try each niche option with a set built from its moves and stats, so it gets a fair chance
        if (niche >= 2) {
          const model = synergyModel(dex, fmt);
          for (const o of [...opts]) {
            if (!o.niche) continue;
            const base = dex.isMega(o.key) ? dex.baseSpecies(o.key) : o.species;
            const rs = model.roleSet(base);
            if (dex.isMega(o.key)) rs.item = dex.megaStoneFor(o.key);
            if (JSON.stringify(rs.moves) === JSON.stringify(o.team[slot].moves)) continue;
            try { const r = swapIn(dex, mons, fmt, slot, o.key, plan, { set: rs }); opts.push({ ...o, team: r.team, variant: 'set built from its moves and stats' }); } catch { /* */ }
          }
        }
        const res = await versus(dex, fmt, opts.map((o) => o.team), per, null, null, plan, (k) => { S.fillProgress.done += k; });
        opts.forEach((o, i) => { o.win_rate = res[i].win_rate; o.games = res[i].games; });
        let best = opts[0];
        if (refine && opts.length > 1) {
          const ranked = [...opts].sort((x, y) => (y.win_rate ?? -1) - (x.win_rate ?? -1));
          const top = ranked.slice(0, refine);
          // niche on: the best niche and best popular options are refined too, so the niche note compares like with like
          if (niche > 0) for (const want of [true, false]) { const o = ranked.find((x) => !!x.niche === want); if (o && !top.includes(o)) top.push(o); }
          for (let i = 0; i < top.length; i += 4) {
            const part = top.slice(i, i + 4);
            const res2 = await versus(dex, fmt, part.map((o) => o.team), perRefined, null, null, plan, (k) => { S.fillProgress.done += k; });
            part.forEach((o, j) => { o.win_rate = res2[j].win_rate; o.games = res2[j].games; o.refined = true; });
          }
          best = top.slice(0, refine).reduce((b, o) => ((o.win_rate ?? -1) > (b.win_rate ?? -1) ? o : b));
        } else for (const o of opts.slice(1)) if ((o.win_rate ?? -1) >= (best === opts[0] ? (opts[0].win_rate ?? 0) + 3 : (best.win_rate ?? 0) + 0.01)) best = o;
        mons = best.team.map((m) => ({ ...m }));
        const others = opts.filter((o) => o !== best);
        const reasonWhy = (best.why || []).join('; ') || 'best overall fit for your team';
        // honest niche report: the niche option vs the best popular option, same battles
        let niche_note = null;
        const bestNiche = opts.filter((o) => o.niche).sort((x, y) => (y.win_rate ?? -1) - (x.win_rate ?? -1))[0];
        const bestMeta = opts.filter((o) => !o.niche).sort((x, y) => (y.win_rate ?? -1) - (x.win_rate ?? -1))[0];
        if (bestNiche && bestNiche.win_rate != null) {
          const d = bestMeta && bestMeta.win_rate != null ? Math.round((bestNiche.win_rate - bestMeta.win_rate) * 10) / 10 : null;
          niche_note = `Niche pick: ${bestNiche.species} (${bestNiche.usage ?? 0}% usage)${bestNiche.variant ? `, ${bestNiche.variant}` : ''} — ${bestNiche.win_rate}% vs meta` +
            (d === null ? '' : d >= 0 ? `, ${d} pts above the best popular option (${bestMeta.species} ${bestMeta.win_rate}%)` : `, ${-d} pts below the best popular option (${bestMeta.species} ${bestMeta.win_rate}%)`) +
            (best === bestNiche ? '' : ' — not kept');
        }
        if (best.variant) mons[slot] = { ...best.team[slot] };
        out.push({ ...a, slot, species: best.species, key: best.key, why: [...(best.why || []), ...(best.variant ? [best.variant] : [])], score: best.score,
          niche: !!best.niche, usage: best.usage ?? null, niche_note,
          win_rate: best.win_rate, games: best.games, tested: true, replaced: best !== opts[0] && best.species !== a.species ? a.species : null,
          reason: `Added ${best.species} (won ${best.win_rate}% of ${best.games} test battles vs the meta): ${reasonWhy}`,
          alternatives: [...others.filter((o) => !o.variant).map(({ team: _t, ...o }) => o), ...(a.alternatives || []).filter((x) => !opts.some((o) => o.species === x.species))] });
      }
      // final whole-team check: the battle-checked team vs the old "ladder pairings" fill as a whole team, same battles;
      // the old fill is kept if it wins, so the check can only keep or beat it
      if (refine && pairing.length >= slots.length && slots.length > 1) {
        // exactly the old auto-fill's team (its sets too), in the auto-filled slots
        const legacy = t.pokemon.map(monFromSet); let ok = pairingSets.length >= slots.length;
        if (ok) slots.forEach(({ slot }, si) => { legacy[slot] = { ...pairingSets[si] }; });
        if (ok && validateTeam(dex, fmt, legacy).length) ok = false;
        if (ok && legacy.some((m, i) => m.species !== mons[i].species)) {
          S.fillProgress.total += 2 * perRefined * nMeta;
          const res3 = await versus(dex, fmt, [mons, legacy], perRefined, null, null, plan, (k) => { S.fillProgress.done += k; });
          if ((res3[1].win_rate ?? -1) > (res3[0].win_rate ?? -1)) {
            mons = legacy.map((m) => ({ ...m }));
            for (const o of out) {
              const sp = mons[o.slot].species;
              if (sp === o.species) continue;
              o.alternatives = [{ species: o.species, key: o.key, why: o.why, win_rate: o.win_rate, games: o.games }, ...(o.alternatives || []).filter((x) => x.species !== sp)];
              Object.assign(o, { species: sp, key: sp, why: ['often paired with your Pokémon on the ladder'], score: null, niche: false, usage: Number(dex.usageEntry(sp, fmt).usage_pct || 0),
                win_rate: res3[1].win_rate, games: res3[1].games, reason: `Added ${sp}: as a whole team the ladder pairings won ${res3[1].win_rate}% vs ${res3[0].win_rate}% for the fit picks in ${res3[1].games} test battles` });
            }
          }
        }
      }
    } finally { S.fillProgress = { ...S.fillProgress, running: false }; }
    const auto = new Set(out.map((x) => x.slot));
    const view = teamView(dex, { ...t, pokemon: mons.map(monToSet) });
    view.pokemon.forEach((m, i) => { if (auto.has(i) || (team.pokemon[i] || {}).auto) m.auto = true; });
    return { team: view, added: out, seconds: Math.round((performance.now() - t0) / 100) / 10, battles: S.fillProgress.done, errors: validateTeam(dex, fmt, mons) };
  },
  async autofillProgress() { return S.fillProgress || { done: 0, total: 0, running: false }; },
  async autofillSwap(team, formatId, slot, species, niche = 0) {
    const fmt = fmtOf(formatId || team.format_id); const dex = await needUsage(fmt);
    const t = team422(team);
    const auto = (team.pokemon || []).map((m) => !!m.auto);
    let r;
    try { r = (Number(niche) || 0) > 0 ? swapIn(dex, t.pokemon, fmt, slot, species, team.game_plan || null) : swapInLegacy(dex, t.pokemon, fmt, slot, species, team.game_plan || null); } catch (e) { throw err(400, e.message); }
    const view = teamView(dex, { ...t, pokemon: r.team });
    view.pokemon.forEach((m, i) => { if (auto[i] || i === slot) m.auto = true; });
    return { team: view, errors: validateTeam(dex, fmt, r.team) };
  },
  async teamView(team) {
    const v = teamView(await needData(), team422(team));
    (team.pokemon || []).forEach((m, i) => { if (m.auto && v.pokemon[i]) v.pokemon[i].auto = true; }); // auto-filled flag survives
    return v;
  },
  async analyze(team) {
    const dex = await needData(); const t = team422(team);
    if (!t.pokemon.length) throw err(400, 'Add at least one Pokémon first');
    return new TeamAnalyzer(dex).analyze(t);
  },
  async simulate(team, n = 10, likeMe = false, oppLikeMe = false, useGamePlan = true) {
    const t = team422(team); const fmt = fmtOf(t.format_id); const dex = await needUsage(fmt);
    if (!t.pokemon.length) throw err(400, 'Add Pokémon to your team first');
    const [mine, opp] = await styles(likeMe, oppLikeMe);
    const res = (await versus(dex, fmt, [t.pokemon.map(monFromSet)], Math.max(1, Math.min(100, n)), mine, opp, useGamePlan ? t.game_plan : null))[0];
    res.imitation = { mine: !!mine, opponents: !!opp, decisions: (mine || opp || {}).decisions || 0 };
    return res;
  },
  async changes(id) {
    const r = await runOrJob(id); const dex = await needData();
    return { changes: listChanges(dex, r.original_team, r.best_team) };
  },
  async applyChanges(id, accepted = []) {
    const r = await runOrJob(id); const fmt = fmtOf(r.format_id); const dex = await needData();
    const res = applyChanges(dex, fmt, r.original_team, r.best_team, accepted || []);
    res.team_view = monsView(dex, res.team, fmt);
    res.format_id = fmt;
    res.showdown = exportTeam({ name: (r.team_name || 'Team') + ' (your picks)', format_id: fmt, pokemon: res.team.map(monToSet) });
    return res;
  },
  async retest(formatId, teams, labels = [], n = 6, gamePlan = null, likeMe = false, oppLikeMe = false) {
    const fmt = fmtOf(formatId || DEFAULT_FORMAT); const dex = await needUsage(fmt);
    if (!teams || !teams.length || teams.length > 4) throw err(400, 'Send 1 to 4 teams');
    const ts = teams.map((t) => { if (!t || !t.length) throw err(400, 'One of the teams is empty'); return t.map(monToSet); });
    const [mine, opp] = await styles(likeMe, oppLikeMe);
    const res = await versus(dex, fmt, ts, Math.max(1, Math.min(60, n)), mine, opp, gamePlan);
    res.forEach((r, i) => { r.label = i < labels.length ? labels[i] : `Team ${i + 1}`; });
    return { results: res, games_per_team: res.length ? res[0].games : 0 };
  },
  async gameplanParse(body) {
    const dex = await needData(); const t = team422(body.team); const fmt = fmtOf(t.format_id);
    if (!t.pokemon.length) throw err(400, 'Add Pokémon to your team first');
    return parsePlan(dex, t.pokemon.map(monFromSet), body.text || '', fmt, body.strength ?? 0.8, body.keep_rules ?? null, body.unlocked ?? null);
  },
  async gameplanValidate(body) {
    const dex = await needData(); const t = team422(body.team); const fmt = fmtOf(t.format_id);
    return validatePlan(dex, t.pokemon.map(monFromSet), body.plan || {}, fmt);
  },
  async gameplanTest(body) {
    const t = team422(body.team); const fmt = fmtOf(t.format_id); const dex = await needUsage(fmt);
    const battles = Math.max(4, Math.min(200, body.battles ?? 24));
    const nMeta = Math.max(1, buildMetaTeams(dex, fmt).length);
    const per = Math.max(1, Math.ceil(battles / nMeta));
    const res = (await versus(dex, fmt, [t.pokemon.map(monFromSet)], per, null, null, body.plan))[0];
    return { plan_stats: res.plan_stats ?? null, win_rate: res.win_rate, games: res.games, sample: (res.matchups.find((m) => (m.sample || {}).log && m.sample.log.length) || {}).sample || null };
  },
  async playStart(team, metaIndex = null, opponentsLikeMe = false, opponent = null, seed = null) {
    const t = team422(team); const fmt = fmtOf(t.format_id); const dex = await needUsage(fmt);
    if (!t.pokemon.length) throw err(400, 'Import or build a team first');
    const me = t.pokemon.map(monFromSet);
    let opp; let oppName;
    if (opponent && (opponent.pokemon || []).length) { const o = team422(opponent); opp = o.pokemon.map(monFromSet); oppName = o.name || 'Custom team'; }
    else {
      const meta = buildGauntlet(dex, fmt, { variety: S.variety || 'meta', seed: 2026 }).teams;
      if (!meta.length) throw err(503, 'No meta teams for this format.');
      const i = metaIndex ?? 0;
      if (!(i >= 0 && i < meta.length)) throw err(400, 'Unknown meta team');
      opp = meta[i].pokemon; oppName = meta[i].name;
    }
    const [, styleB] = await styles(false, opponentsLikeMe);
    for (const [sid, s] of S.plays) if (s.ended || nowSec() - s.touched > 3 * 3600) { s.close(); S.plays.delete(sid); }
    while (S.plays.size >= 4) { const oldest = sortBy([...S.plays.values()], (x) => x.touched)[0]; oldest.close(); S.plays.delete(oldest.id); }
    const factory = await getPlayFactory();
    const s = new PlaySession({ fmt, team: me, opp, opp_name: oppName, doubles: isDoubles(fmt), order_b: chooseOrder(dex, opp, me, fmt),
      style_b: (styleB || {}).policy || null, seed: seed ?? (Math.floor(Date.now() / 1000) % 2000000000) }, factory);
    S.plays.set(s.id, s);
    await s.waitState(0, 15000);
    return s.view();
  },
  async playState(id, logFrom = 0) { return playOf(id).view(logFrom); },
  async playChoose(id, choice, logFrom = 0) { const s = playOf(id); await s.choose(String(choice || '').trim()); return s.view(logFrom); },
  async playForfeit(id) { const s = playOf(id); await s.forfeit(); return s.view(); },
  async playstyle() { const ps = await currentPlaystyle(); return { ...ps.summary, sessions: (await storage.playSessions()).slice(0, 20) }; },
  async resetPlaystyle() { return { deleted_decisions: await storage.clearPlaystyle() }; },
  async estimate(body = {}) {
    const g = body.generations ?? 100; const p = body.population_size ?? 40; const b = body.battles_per_eval ?? 20; const e = body.elite_count ?? 4;
    const battles = estimateBattles(g, p, Math.min(e, Math.floor(p / 2)), b);
    let rate = null;
    try { rate = await battlesPerSecond(); } catch { rate = null; }
    const out = { battles, battles_per_second: rate ? pyRound(rate, 1) : null, workers: S.pool ? S.pool.size : null };
    if (rate) { const low = battles / rate * 0.8; const high = battles / rate * 1.5; Object.assign(out, { seconds_low: pyRound(low), seconds_high: pyRound(high), text: `${human(low)} to ${human(high)}` }); }
    else out.text = 'Unknown until the battle engine is running';
    return out;
  },
  async options(team) {
    const dex = await needData(); const t = team422(team); const fmt = fmtOf(t.format_id);
    const pool = dex.competitivePool(fmt, 120).map((p) => ({ name: p.species, usage: p.usage, sprite: spriteUrl(p.species) }));
    return { slots: t.pokemon.map((p) => {
      const name = dex.speciesName(p.species);
      const u = dex.usageEntry(name, fmt);
      const abPct = Object.fromEntries((u.abilities || []).map((a) => [a.name, a.pct]));
      return { species: name, species_options: pool.filter((x) => dex.baseSpecies(x.name) !== dex.baseSpecies(name)),
        item_options: dex.searchItems('', name, fmt, 400).map((i) => ({ name: i.name, usage: i.usage_pct, spritenum: (dex.items[i.id] || {}).spritenum ?? null })),
        ability_options: dex.speciesAbilities(name).map((a) => ({ name: a, usage: abPct[a] ?? 0.0 })),
        move_options: dex.learnset(name, fmt).map((m) => ({ name: m.name, type: m.type, usage: m.usage_pct, category: m.category })),
        nature_options: Object.entries(NATURES).map(([n, v]) => ({ name: n, plus: v[0], minus: v[1] })) };
    }) };
  },
  // ---------------------------------------------------------------- Tools tab (Dec 20, 2026)
  async labsStyles() { return { styles: Object.entries(STYLES).map(([id, v]) => ({ id, label: v.label, blurb: v.blurb })) }; },
  /** Favorite Pokémon mode: searchable legal list + names that exist but aren't in this regulation. */
  async favoriteList(formatId = DEFAULT_FORMAT) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const r = favoriteList(dex, fmt);
    return { legal: r.legal.map((x) => ({ ...x, sprite: spriteUrl(x.key) })), others: r.others };
  },
  /** Favorite Pokémon mode: a legal team built around one Pokémon (slot 0 = the favorite; evolution keeps it as the star). */
  async favoriteBuild(key, formatId = DEFAULT_FORMAT, variant = 0) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const r = favoriteBuild(dex, fmt, key, { variant: Number(variant) || 0 });
    if (!r.team) throw err(400, r.errors[0]);
    const view = teamView(dex, { ...r.team, pokemon: r.team.pokemon.map(monToSet) });
    view.game_plan = r.team.game_plan || null;
    return { team: view, favorite: r.favorite, core: r.core, added: r.added, plan_text: r.plan_text, errors: r.errors };
  },
  /** Team from scratch: a legal starting team for a style (no battles yet; evolution does the testing). */
  async scratchBuild(style, formatId = DEFAULT_FORMAT, text = '', variant = 0) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const r = buildFromScratch(dex, fmt, style, { text, variant: Number(variant) || 0 });
    if (r.error) throw err(400, r.error);
    const view = teamView(dex, { ...r.team, pokemon: r.team.pokemon.map(monToSet) });
    view.game_plan = r.team.game_plan || null;
    return { team: view, core: r.core, added: r.added, plan_text: r.plan_text, errors: r.errors, notes: r.notes || [] };
  },
  /** Gimmick finder, step 1 (instant): who can do the combo, from the Champions learnsets/abilities. */
  async gimmickFind(text, formatId = DEFAULT_FORMAT) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const f = findGimmick(dex, fmt, text || '');
    const sp = (k) => ({ key: k, species: k, sprite: spriteUrl(k), usage: pyRound(Number(dex.usageEntry(dex.isMega(k) ? dex.baseSpecies(k) : k, fmt).usage_pct || 0), 1) });
    return { parts: f.parts, unknown: f.unknown, error: f.error || null, template: f.template || null,
      roles: f.roles.map((r) => ({ label: r.label, count: r.count, pokemon: r.keys.map(sp) })),
      pairs: f.pairs.slice(0, 12).map((p, i) => ({ index: i, a: sp(p.a), b: p.b ? sp(p.b) : null })) };
  },
  /** Gimmick finder, step 2: battle-test the chosen pairings vs the 8 meta teams, with and without the auto game plan. Progress: labProgress(). */
  async gimmickTest(text, formatId = DEFAULT_FORMAT, pairIdx = [0, 1, 2], per = 3) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const f = findGimmick(dex, fmt, text || '');
    if (f.error) throw err(400, f.error);
    const pick = (pairIdx || []).map((i) => f.pairs[i]).filter(Boolean).slice(0, 4);
    if (!pick.length) throw err(400, 'Nobody legal can do that combo, so there is nothing to test.');
    per = Math.max(1, Math.min(10, Number(per) || 3));
    const nMeta = Math.max(1, buildMetaTeams(dex, fmt).length);
    S.labProgress = { done: 0, total: pick.length * 2 * per * nMeta, running: true, step: 'Battling the meta teams' };
    const out = [];
    try {
      for (const p of pick) {
        const g = gimmickTeam(dex, fmt, f, p);
        const mons = g.team.pokemon.map(monFromSet);
        const plan = g.team.game_plan;
        const withPlan = (await versus(dex, fmt, [mons], per, null, null, plan, (k) => { S.labProgress.done += k; }, 'meta'))[0];
        const free = (await versus(dex, fmt, [mons], per, null, null, null, (k) => { S.labProgress.done += k; }, 'meta'))[0];
        const ps = withPlan.plan_stats || {};
        const view = teamView(dex, { name: `${dex.speciesName(dex.baseSpecies(p.a))}${p.b ? ` + ${dex.speciesName(dex.baseSpecies(p.b))}` : ''} gimmick`, format_id: fmt, pokemon: mons.map(monToSet) });
        view.game_plan = plan;
        out.push({ a: p.a, b: p.b, team: view, plan_text: g.plan_text, errors: g.errors, games: withPlan.games,
          win_rate: withPlan.win_rate, win_rate_free: free.win_rate, executed_pct: ps.executed_pct ?? null,
          win_rate_executed: ps.win_rate_executed ?? null, win_rate_not_executed: ps.win_rate_not_executed ?? null,
          rules: (ps.rules || []).map((r) => ({ label: r.label, landed_pct: r.landed_pct ?? null, applicable: r.applicable ?? null })) });
      }
    } finally { S.labProgress = { ...S.labProgress, running: false }; }
    return { results: sortBy(out, (r) => -(r.win_rate ?? -1)), per_meta_team: per, meta_teams: nMeta };
  },
  async labProgress() { return S.labProgress || { done: 0, total: 0, running: false }; },
  /** Counter my nemesis, step 1: read the pasted team and make a few realistic variants of it (other common sets). */
  async nemesisPrep(text, formatId = DEFAULT_FORMAT, name = 'The team that beat you') {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const r = await backend.importText(text, fmt, name);
    const mons = r.team.pokemon.map(monFromSet);
    if (mons.length < 4) throw err(400, 'Paste at least 4 Pokémon of the team that beat you.');
    const variants = teamVariants(dex, fmt, mons, 3, 7);
    return { team: r.team, warnings: r.warnings || [], guessed: r.guessed || null,
      variants: variants.map((v) => teamView(dex, { name: 'variant', format_id: fmt, pokemon: v.map(monToSet) }).pokemon) };
  },
  /** Counter my nemesis option B: find the best starting team vs the nemesis among the meta + gauntlet teams (+ yours). Progress: labProgress(). */
  async nemesisScreen(nemesis, formatId = DEFAULT_FORMAT, mine = null, per = 3) {
    const fmt = fmtOf(formatId); const dex = await needUsage(fmt);
    const nem = team422({ name: 'n', format_id: fmt, pokemon: nemesis.pokemon }).pokemon.map(monFromSet);
    const vars = (nemesis.variants && nemesis.variants.length ? nemesis.variants.map((v) => team422({ name: 'v', format_id: fmt, pokemon: v }).pokemon.map(monFromSet)) : teamVariants(dex, fmt, nem, 3, 7)).slice(0, 3);
    const opps = [{ name: 'nemesis', pokemon: nem }, { name: 'nemesis', pokemon: nem }, ...vars.map((v, i) => ({ name: `variant ${i + 1}`, pokemon: v }))];
    const g = buildGauntlet(dex, fmt, { variety: 'balanced', seed: 2026 });
    const cands = g.teams.map((t) => ({ name: t.name, tier: t.tier, pokemon: t.pokemon }));
    if (mine && (mine.pokemon || []).length >= 4) cands.unshift({ name: 'Your current team', tier: 'yours', pokemon: team422(mine).pokemon.map(monFromSet) });
    per = Math.max(1, Math.min(6, Number(per) || 2));
    S.labProgress = { done: 0, total: cands.length * opps.length * per, running: true, step: 'Trying starting teams against it' };
    let res;
    try { res = await versusOpps(dex, fmt, cands.map((c) => c.pokemon), opps, per, null, (k) => { S.labProgress.done += k; }); } finally { S.labProgress = { ...S.labProgress, running: false }; }
    const rows = cands.map((c, i) => ({ name: c.name, tier: c.tier, win_rate: res[i].win_rate, games: res[i].games,
      vs_exact: pyRound((res[i].per_opponent[0].wins + res[i].per_opponent[1].wins) * 100 / Math.max(1, res[i].per_opponent[0].games + res[i].per_opponent[1].games), 1),
      team: teamView(dex, { name: c.name, format_id: fmt, pokemon: c.pokemon.map(monToSet) }) }));
    return { results: sortBy(rows, (r) => -(r.win_rate ?? -1)).slice(0, 8), games_each: rows.length ? rows[0].games : 0, tried: rows.length };
  },
  /** Opponent scouting: a player's recent public Champions replays. */
  async scout(user, opts = {}) {
    const dex = await needData().catch(() => null);
    S.labProgress = { done: 0, total: 0, running: true, step: 'Searching replays' };
    try {
      const r = await scoutUser(user, { maxReplays: Math.max(5, Math.min(50, opts.maxReplays || 30)), fetchFn: opts.fetchFn, onProgress: (p) => { S.labProgress = { ...S.labProgress, ...p, running: true }; } });
      r.teams.forEach((t) => { t.showdown = scoutedTeamText(t, dex); t.sprites = t.team.map((sp) => ({ species: sp, sprite: spriteUrl(sp) })); });
      return r;
    } finally { S.labProgress = { ...S.labProgress, running: false }; }
  },
  /**
   * Meta trends, day by day (Reg M-D): the built-in backfill (public/data/trends) + days sampled in this browser
   * (saved in IndexedDB). fetchMissing: sample the days not covered yet (up to maxDays), including today so far.
   */
  async trends(opts = {}) {
    const fetchFn = opts.fetchFn || ((u) => fetch(u, { credentials: 'omit' }));
    let built = { days: [] };
    try {
      const base = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
      const r = await (opts.builtInFetch || fetch)(`${base}data/trends/regmd-daily.json`);
      if (r.ok) built = await r.json();
    } catch { /* offline: only the saved days */ }
    const saved = new Map();
    try { for (const d of await db.values(C.trends)) saved.set(d.day, d); } catch { /* */ }
    const days = new Map(built.days.map((d) => [d.day, { ...d, source: 'built-in' }]));
    for (const [k, d] of saved) if (!days.has(k) || d.complete || !(days.get(k).complete)) days.set(k, { ...d, source: 'this device' });
    const today = dayOf(Date.now() / 1000);
    const errors = [];
    if (opts.fetchMissing) {
      const want = [];
      const first = built.days.length ? built.days[0].day : addDays(today, -7);
      for (let d = first; d <= today; d = addDays(d, 1)) { const have = days.get(d); if (!have || !have.complete) want.push(d); }
      const list = want.slice(-(opts.maxDays || 4));
      S.labProgress = { done: 0, total: list.length, running: true, step: 'Reading today\'s replays' };
      try {
        for (const d of list) {
          try {
            const r = await sampleDay(d, { format: TRENDS_FORMAT, perDay: opts.perDay || 60, fetchFn });
            const { ids, ...rest } = r;
            if (r.replays) { days.set(d, { ...rest, source: 'this device' }); try { await db.put(C.trends, d, rest); } catch { /* */ } }
          } catch (e) { errors.push(`${d}: ${e.message || e}`); if (e.rateLimited) break; }
          S.labProgress.done++;
        }
      } finally { S.labProgress = { ...S.labProgress, running: false }; }
    }
    const t = trendTable([...days.values()], { window: opts.window || 3 });
    t.days = t.days.map((d) => ({ ...d, source: (days.get(d.day) || {}).source || null }));
    const missing = []; if (t.days.length) for (let d = t.days[0].day; d <= today; d = addDays(d, 1)) if (!days.has(d)) missing.push(d);
    return { ...t, built_at: built.built_at || null, today, missing, errors, sprites: Object.fromEntries(t.overall.slice(0, 80).map((x) => [x.species, spriteUrl(x.species)])) };
  },
  /** Team card: dex numbers for the sprites (PokeAPI art allows canvas use) + the latest real measured win rate of exactly this team, if any. */
  async teamCard(team) {
    const dex = await needData(); const t = team422(team);
    const mons = t.pokemon.map((m) => {
      const p = dex.getPokemon(m.species) || {}; const base = dex.getPokemon(dex.baseSpecies(m.species)) || {};
      return { species: dex.speciesName(m.species), item: m.item || '', ability: m.ability || '', moves: m.moves || [], num: p.num ?? base.num ?? null, base_num: base.num ?? null, types: p.types || [],
        mega: isMegaStoneFor(dex, m) };
    });
    const key = (arr) => arr.map((m) => `${toId(m.species)}@${toId(m.item || '')}`).sort().join('|');
    const want = key(t.pokemon);
    let measured = null;
    try {
      for (const r of await storage.listRuns()) {
        if (measured) break;
        const full = await storage.getRun(r.id);
        if (!full || full.partial) continue;
        if (full.nemesis) continue; // trained vs one team: its headline isn't a meta win rate
        if (key(full.best_team || []) === want) measured = { win_rate: full.after_win_rate, games: full.validation_games, at: full.created_at, what: 'vs the meta in an evolution test' };
        else if (key(full.original_team || []) === want) measured = { win_rate: full.before_win_rate, games: full.validation_games, at: full.created_at, what: 'vs the meta in an evolution test' };
      }
    } catch { /* no runs */ }
    return { name: t.name, format: (FORMATS[fmtOf(t.format_id)] || {}).name || t.format_id, pokemon: mons, measured };
  },
  async startEvolve(body) {
    const t = team422(body.team);
    await needUsage(fmtOf(t.format_id));
    if (!t.pokemon.length) throw err(400, 'Import or build a team first');
    let req;
    try { req = normalizeRequest({ ...body, team: t }); } catch (e) { throw err(e.status || 422, e.message); }
    let rules;
    try { rules = compileRules(S.dex, req); } catch (e) { if (e instanceof RuleError) throw err(400, e.message); throw e; }
    getPool();
    if (activeJob()) throw err(409, 'An evolution is already running. Stop it or wait for it to finish first.');
    const job = new Job(req);
    if (body.nemesis && (body.nemesis.pokemon || []).length) {
      const fmt = fmtOf(t.format_id); const dex = S.dex;
      const nemMons = team422({ name: body.nemesis.name || 'Nemesis', format_id: fmt, pokemon: body.nemesis.pokemon }).pokemon.map(monFromSet);
      const variants = (body.nemesis.variants && body.nemesis.variants.length ? body.nemesis.variants.map((v) => team422({ name: 'v', format_id: fmt, pokemon: v }).pokemon.map(monFromSet)) : teamVariants(dex, fmt, nemMons, 3, 7));
      const name = body.nemesis.name || 'The team that beat you';
      const opponents = [];
      for (let k = 0; k < 4; k++) opponents.push({ name, pokemon: nemMons, tier: 'nemesis' });
      variants.slice(0, 3).forEach((v, i) => opponents.push({ name: `${name} (variant ${i + 1})`, pokemon: v, tier: 'nemesis' }));
      if (body.nemesis.keep_meta) for (const mt of buildMetaTeams(dex, fmt)) opponents.push({ ...mt, tier: 'meta' });
      job.nemesis = { name, pokemon: nemMons, opponents, keep_meta: !!body.nemesis.keep_meta, mode: body.nemesis.mode || 'tweak' };
    }
    job.origin = body.origin || null;
    job.favorite = body.favorite ? String(body.favorite) : null;
    S.jobs.set(job.id, job);
    job.promise = runJob(job, rules);
    return job.view();
  },
  async activeEvolve() { const j = activeJob(); return { job: j ? j.view() : null }; },
  async evolve(id) { return jobOf(id).view(); },
  async pause(id) { const j = jobOf(id); j.pause(); return j.view(); },
  async resume(id) { const j = jobOf(id); j.resume(); return j.view(); },
  async stop(id) { const j = jobOf(id); j.stop(); return j.view(); },
  async runs() { await adoptInterrupted(); return { runs: await storage.listRuns() }; },
  async run(id) { const r = await storage.getRun(id); if (!r) throw err(404, 'Evolution not found'); return r; },
  async deleteRun(id) { if (!(await storage.deleteRun(id))) throw err(404, 'Evolution not found'); return { deleted: true }; },
};

async function runOrJob(id) {
  let r = await storage.getRun(id);
  if (!r) { const j = S.jobs.get(id); r = j ? j.result : null; }
  if (!r) throw err(404, 'Evolution not found');
  return r;
}
function jobOf(id) {
  const j = S.jobs.get(id);
  if (!j) throw err(404, "That evolution isn't running anymore (the page may have been reloaded). Finished ones are in Past evolutions.");
  return j;
}
function playOf(id) {
  const s = S.plays.get(id);
  if (!s) throw err(404, "That battle isn't running anymore (the page may have been reloaded). Start a new one.");
  return s;
}

/** For tests: wait for a job to finish. */
export async function _waitJob(id) { const j = S.jobs.get(id); if (j && j.promise) await j.promise; return j ? j.view() : null; }
export { storage as _storage, S as _state, Aborted };
