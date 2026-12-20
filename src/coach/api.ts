import { formeBase } from './sim/formes.js';
// The coach's "virtual backend": same function signatures as the desktop frontend's api.ts, but instead of
// fetch('/api/...') each call runs the ported FastAPI logic (backend/*.ts) in the page, persisting to IndexedDB,
// and talks to the ported simulator (sim/*.js) running in Web Workers.
import type { ReplayPreview, AnalysisResult, BattleState, Beliefs, Inspect, ParseResponse, PokemonSet, Regulation, Session, TeamRow, UsageSummary, SpeciesInfo, MoveInfo, DamageEntry, ReplacementOption } from './types';
import regulationsData from './sim/regulations.json';
import * as battles from './backend/battles';
import * as belief from './backend/belief';
import * as usage from './backend/usage';
import * as jobs from './backend/jobs';
import * as replayImport from './backend/replayImport';
import { REPLAY_SOURCES, browserGet, type HttpGet } from './backend/replayUsage';
import { exportTeam, parseTeam } from './backend/showdownFormat';
import { StateError, applyOp, createState, reveal as revealOp } from './backend/stateOps';
import { SimError, sim, poolInfo, defaultWorkers, analysisPool } from './backend/simClient';
import { teamPreview as runTeamPreview, makePoolRunBatch, type TeamPreviewResult, type PreviewMode } from './backend/preview';
import { COL, db, nextId, nowIso } from './backend/store';
import { BENCHMARK_SETTINGS } from './backend/estimates';
import { looksLikeSpeciesList, splitSpeciesList, resolveSpeciesNames, toID } from '../shared/speciesList';

export const APP_VERSION = '2.0.0-web';

export class ApiError extends Error {
  status: number; detail: any;
  constructor(status: number, detail: any) {
    super(typeof detail === 'string' ? detail : detail?.message || JSON.stringify(detail));
    this.status = status; this.detail = detail;
  }
}

export const DEFAULT_SETTINGS: Record<string, any> = { budget: 'quick', level: 2, opponentModels: ['balanced'], playerPolicy: 'balanced', maxTurns: 40,
  workers: null, useBeliefs: true, hypothesisCount: 24, p2FullInfo: true, theme: 'dark', usageSource: 'auto', searchMode: 'mc', scenarios: true };

let httpGet: HttpGet = browserGet;
/** Tests replace the network (replay.pokemonshowdown.com) with fixtures. */
export function setHttpGet(g: HttpGet | null) { httpGet = g || browserGet; }

/** Map errors to ApiError like the FastAPI exception handlers did (SimError -> its status, StateError/KeyError -> 400). */
async function wrap<T>(fn: () => Promise<T> | T): Promise<T> {
  try { return await fn(); } catch (e: any) {
    if (e instanceof ApiError) throw e;
    if (e instanceof StateError) throw new ApiError(400, e.message);
    if (e instanceof SimError) throw new ApiError(e.status || 500, e.message);
    if (e && typeof e.status === 'number') throw new ApiError(e.status, e.message);
    throw new ApiError(500, e?.message || String(e));
  }
}
const fail = (status: number, detail: any): never => { throw new ApiError(status, detail); };

// ------------------------------------------------------------------ regulations
export function loadRegulations(): { version?: any; default: string; regulations: Regulation[] } { return regulationsData as any; }
export function getRegulation(id?: string | null): any {
  const regs = loadRegulations();
  const rid = id || regs.default;
  const r = regs.regulations.find((x: any) => x.id === rid);
  if (!r) throw new ApiError(400, `Unknown regulation '${id}'`);
  return r;
}

// ------------------------------------------------------------------ species lists ("Absol / Empoleon / ...")
export interface GuessInfo { species: string; pct: number; source: string; note?: string }
/** Fill 1-6 species names with their most likely legal sets: current-regulation usage first, then the previous
 *  regulation (e.g. M-C for M-D), then a legal default. Item Clause and one Mega are enforced; the Mega goes to the
 *  explicitly named Mega, else the most likely holder. */
export async function fillFromSpecies(names: string[], reg: any): Promise<{ sets: PokemonSet[]; guesses: GuessInfo[]; notes: string[]; errors: string[] }> {
  const speciesList = await sim().get('/dex/species', { reg: reg.id });
  const megas: any[] = [];
  for (const x of speciesList) for (const m of x.megaFormes || []) megas.push({ name: m.name, base: x.name, stone: m.requiredItem || null });
  const rr = resolveSpeciesNames(names.map((n) => formeBase(String(n).trim()) as string), speciesList.map((x: any) => ({ name: x.name, base: x.baseSpecies })), megas);
  if (rr.errors.length) return { sets: [], guesses: [], notes: rr.notes, errors: rr.errors };
  const info: Record<string, any> = {}; for (const x of speciesList) info[x.name] = x;
  const stones = new Set<string>(megas.map((m) => toID(m.stone || '')).filter(Boolean));
  const tbl = ((await usage.getCached(reg.id)) || {}).species || {};
  const prevId = String(reg.id).replace(/regmd$/, 'regmc');
  let prevTbl: any = null;
  const notes: string[] = rr.resolved.map((r) => r.note).filter(Boolean) as string[];
  const work: any[] = [];
  for (const r of rr.resolved) {
    const sp = r.species;
    const movesInfo = await sim().get('/dex/moves', { reg: reg.id, species: sp });
    const doubles = reg.gameType === 'doubles';
    const ranked = [...movesInfo].sort((a: any, b: any) => (b.id === 'protect' && doubles ? 1 : 0) - (a.id === 'protect' && doubles ? 1 : 0) || (b.basePower || 0) - (a.basePower || 0));
    const legal = ranked.map((m: any) => m.name);
    const has = (x: any) => !!(x && (((x.sets || []).length) || ((x.moves || []).length)));
    let u = has(tbl[sp]) ? tbl[sp] : null; let source = reg.name;
    if (!u) {
      if (prevId !== reg.id) {
        if (prevTbl === null) { try { prevTbl = ((await usage.getCached(prevId)) || {}).species || {}; } catch { prevTbl = {}; } }
        if (has(prevTbl[sp])) { u = prevTbl[sp]; source = 'previous regulation (M-C)'; notes.push(`${sp}: no ${reg.name} usage yet, so its set comes from last regulation's data.`); }
      }
      if (!u) { source = 'legal default'; notes.push(`${sp}: no usage data, so it gets a basic legal set (strongest moves, common spread). Edit it if you know more.`); }
    }
    const usagePct = Number((u && (u.usage ?? u.usagePct ?? u.usage_pct)) || 0);
    work.push({ r, sp, u, source, legal, usagePct, movesInfo });
  }
  const BAD = new Set(['hyperbeam', 'gigaimpact', 'hydrocannon', 'blastburn', 'frenzyplant', 'rockwrecker', 'prismaticlaser', 'eternabeam', 'meteorassault', 'roaroftime',
    'selfdestruct', 'explosion', 'mistyexplosion', 'burnup', 'finalgambit', 'memento', 'lastresort', 'focuspunch', 'dreameater', 'belch', 'steelbeam', 'mindblown', 'skyattack', 'solarbeam', 'solarblade', 'futuresight', 'doomdesire', 'synchronoise', 'snore', 'shelltrap', 'fling', 'naturalgift', 'struggle', 'chatter']);
  const FALLBACK_ITEMS = ['Sitrus Berry', 'Leftovers', 'Focus Sash', 'Life Orb', 'Lum Berry', 'Mental Herb', 'Shell Bell', 'Quick Claw', 'Scope Lens', 'White Herb', 'Bright Powder'];
  const defaultSet = (w: any) => {
    const si = info[w.sp] || {}; const bs = si.baseStats || {}; const types = si.types || [];
    const phys = (bs.atk ?? 80) >= (bs.spa ?? 80); const fast = (bs.spe ?? 80) >= 85;
    const cat = phys ? 'Physical' : 'Special';
    const score = (m: any) => (m.basePower || 0) * (types.includes(m.type) ? 1.5 : 1) * (m.category === cat ? 1 : 0.55) * ((m.accuracy ?? 100) / 100);
    const atk = w.movesInfo.filter((m: any) => m.category !== 'Status' && !BAD.has(m.id) && (m.basePower || 0) >= 50 && (m.priority || 0) >= 0).sort((a: any, b: any) => score(b) - score(a));
    const moves: string[] = []; const seenT = new Set<string>();
    if (reg.gameType === 'doubles' && w.movesInfo.some((m: any) => m.id === 'protect')) moves.push('Protect');
    for (const m of atk) { if (moves.length >= 4) break; if (!seenT.has(m.type)) { moves.push(m.name); seenT.add(m.type); } }
    for (const m of atk) { if (moves.length >= 4) break; if (!moves.includes(m.name)) moves.push(m.name); }
    const k = phys ? 'atk' : 'spa';
    const sp: any = { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 };
    let nature: string;
    if (fast) { Object.assign(sp, { hp: 2, [k]: 32, spe: 32 }); nature = phys ? 'Jolly' : 'Timid'; } else { Object.assign(sp, { hp: 32, [k]: 32, spd: 2 }); nature = phys ? 'Adamant' : 'Modest'; }
    return { species: w.sp, item: '', ability: (si.abilities || [''])[0], nature, sp, moves };
  };
  const cands = (w: any, taken: Set<string>) => !w.u ? [{ set: defaultSet(w), weight: 0 }] : belief.buildCandidates(w.sp, info[w.sp], w.u, {}, { species: w.sp }, taken, null, w.legal).candidates || [];
  // pick the Mega holder
  let holder = work.findIndex((w) => w.r.mega);
  if (holder < 0) {
    let best = -1;
    work.forEach((w, i) => { const c = cands(w, new Set())[0]; if (c && stones.has(toID(c.set.item))) { const sc = (w.usagePct || 1) * c.weight; if (sc > best) { best = sc; holder = i; } } });
  }
  const order = work.map((_, i) => i).sort((a, b) => (a === holder ? -1 : b === holder ? 1 : (work[b].usagePct - work[a].usagePct)));
  const taken = new Set<string>(); const out: any[] = new Array(work.length); const guesses: GuessInfo[] = new Array(work.length);
  for (const i of order) {
    const w = work[i]; const list = cands(w, new Set(taken));
    const okItem = (it: string) => !it || ((!taken.has(toID(it))) && (i === holder || !stones.has(toID(it))));
    let pick = list.find((c: any) => okItem(c.set.item));
    let set: any = pick ? { ...pick.set } : list[0] ? { ...list[0].set, item: '' } : { species: w.sp, item: '', ability: (info[w.sp]?.abilities || [''])[0], nature: 'Serious', sp: { hp: 32, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, moves: w.legal.slice(0, 4) };
    if ((set.moves || []).length < 4) { for (const m of defaultSet(w).moves) { if (set.moves.length >= 4) break; if (!set.moves.includes(m)) set.moves = [...set.moves, m]; } }
    if (!set.item && !w.r.mega) {
      const bs = info[w.sp]?.baseStats || {};
      const prefs = (bs.hp ?? 80) >= 90 ? FALLBACK_ITEMS : ['Focus Sash', ...FALLBACK_ITEMS.filter((x) => x !== 'Focus Sash')];
      const alt = prefs.find((x) => !taken.has(toID(x)));
      if (alt) { set.item = alt; if (w.u) notes.push(`${w.sp}: its usual items are taken (Item Clause / one Mega), so it holds ${alt}.`); }
    }
    if (w.r.mega && w.r.mega.stone && toID(set.item) !== toID(w.r.mega.stone)) {
      if (taken.has(toID(w.r.mega.stone))) notes.push(`${w.sp}: ${w.r.mega.stone} is already used.`);
      else { set.item = w.r.mega.stone; notes.push(`${w.sp}: holds ${w.r.mega.stone} (you listed ${w.r.mega.forme}).`); }
    }
    if (pick && list[0] && pick !== list[0] && w.u && pick.set.item) notes.push(`${w.sp}: holds ${pick.set.item || 'no item'} instead of ${list[0].set.item} (Item Clause / one Mega).`);
    if (set.item) taken.add(toID(set.item));
    set.name = ''; set.level = 50; set.guessed = true;
    out[i] = set;
    guesses[i] = { species: w.sp, pct: pick && w.u ? Math.round(pick.weight * 1000) / 10 : 0, source: w.source };
  }
  return { sets: out, guesses, notes, errors: [] };
}

// ------------------------------------------------------------------ settings
async function getSettings(): Promise<Record<string, any>> {
  const p = (await db.get<any>(COL.settings, 'profile')) || {};
  return { ...DEFAULT_SETTINGS, ...p };
}
async function putSettings(body: Record<string, any>) {
  const p = (await db.get<any>(COL.settings, 'profile')) || {};
  const allowed: any = {};
  for (const [k, v] of Object.entries(body || {})) if (k in DEFAULT_SETTINGS) allowed[k] = v;
  const next = { ...DEFAULT_SETTINGS, ...p, ...allowed };
  await db.put(COL.settings, 'profile', next);
  return next;
}

// ------------------------------------------------------------------ teams
interface TeamRec { id: number; name: string; kind: string; regulationId: string; notes: string; sets: any[]; updatedAt: string }
const teamDict = (t: TeamRec): TeamRow => ({ id: t.id, name: t.name, kind: t.kind, regulationId: t.regulationId, notes: t.notes, sets: t.sets, updatedAt: t.updatedAt } as any);
async function getTeamRec(id: number) { return db.get<TeamRec>(COL.teams, String(id)); }
async function createTeam(body: { name: string; kind?: string; regulationId: string; sets: any[]; notes?: string }): Promise<TeamRec> {
  getRegulation(body.regulationId);
  if (!body.name || !String(body.name).trim()) fail(422, 'A team needs a name.');
  if (!body.sets || !body.sets.length || body.sets.length > 6) fail(400, 'A team needs 1-6 Pokémon.');
  const t: TeamRec = { id: await nextId('team'), name: String(body.name).slice(0, 120), kind: body.kind === 'opponent' ? 'opponent' : 'mine', regulationId: body.regulationId,
    notes: body.notes || '', sets: body.sets, updatedAt: nowIso() };
  await db.put(COL.teams, String(t.id), t);
  return t;
}

/** Items that aren't in this regulation (e.g. Safety Goggles in Champions) would block the whole import.
 *  Your team: swap to that Pokémon's most-used legal item not already on the team (else a common legal item).
 *  Opponent: clear it so the belief model guesses their item. Each change is listed as a warning. */
async function fixIllegalItems(sets: any[], reg: any, mine: boolean, warnings: string[]) {
  let legal: Set<string>;
  try { legal = new Set((await sim().get('/dex/items', { reg: reg.id })).map((x: any) => toID(x.name))); } catch { return; }
  if (!legal.size) return;
  const bad = sets.map((s, i) => ({ s, i })).filter(({ s }) => s.item && !legal.has(toID(s.item)));
  if (!bad.length) return;
  let tbl: Record<string, any> = {};
  if (mine) { try { tbl = ((await usage.getCached(reg.id)) || {}).species || {}; } catch { tbl = {}; } }
  const taken = new Set(sets.filter(s => s.item && legal.has(toID(s.item))).map(s => toID(s.item)));
  const common = ['Sitrus Berry', 'Leftovers', 'Focus Sash', 'Life Orb', 'Lum Berry', 'Mental Herb', 'Shell Bell', 'Quick Claw', 'White Herb', 'Scope Lens'];
  for (const { s, i } of bad) {
    const old = s.item;
    if (!mine) { s.item = ''; warnings.push(`Pokémon ${i + 1} (${s.species}): ${old} isn't in ${reg.name}, so the coach will guess their item instead.`); continue; }
    const u = tbl[s.species] || tbl[String(s.species).replace(/-Mega.*$/, '')];
    let hasStatus = false;
    try { const mv = await sim().get('/dex/moves', { reg: reg.id, species: s.species }); const cat: Record<string, string> = {}; for (const m of mv) cat[toID(m.name)] = m.category; hasStatus = (s.moves || []).some((m: string) => cat[toID(m)] === 'Status'); } catch { hasStatus = false; }
    // no junk combos: Choice items / Assault Vest only on sets with no status moves (Protect, Tailwind, ...)
    const fits = (x: string) => !(hasStatus && /^(choice (band|specs|scarf)|assault vest)$/i.test(x));
    const used = ((u && u.items) || []).map((r: any) => r && r[1]).filter((x: any) => x && legal.has(toID(x)) && !/ite$|ite [XY]$/.test(x));
    const pick = [...used, ...common].find((x: string) => legal.has(toID(x)) && !taken.has(toID(x)) && fits(x));
    s.item = pick || '';
    if (pick) taken.add(toID(pick));
    warnings.push(`Pokémon ${i + 1} (${s.species}): ${old} isn't in ${reg.name}, so it holds ${pick || 'no item'} instead${pick && used[0] === pick ? ' (its most-used item)' : ''}. Change it if you want.`);
  }
}
async function validate(regId: string, sets: any[]) { return sim().post('/teams/validate', { regulationId: regId, sets }); }

// ------------------------------------------------------------------ battles helpers
async function stateInspect(state: any, p2Sets?: any) { return sim().post('/state/inspect', p2Sets ? { state, p2Sets } : { state }); }
async function detail(s: battles.SessionRec) { return battles.sessionDetail(s); }

async function settingsFor(override: Record<string, any>) {
  const base = await getSettings();
  const keys = ['budget', 'level', 'opponentModels', 'playerPolicy', 'maxTurns', 'p2FullInfo', 'hypothesisCount', 'searchMode', 'scenarios'];
  const merged: any = {};
  for (const k of keys) if (k in base) merged[k] = base[k];
  for (const [k, v] of Object.entries(override || {})) if (v !== null && v !== undefined) merged[k] = v;
  return { merged, base };
}

async function startAnalysis(state: any, body: { settings?: any; useBeliefs?: boolean | null }, sessionId: number | null, turnIndex: number | null, kind: string) {
  const reg = getRegulation(state.regulationId);
  const { merged: settings, base } = await settingsFor(body.settings || {});
  const ub = body.useBeliefs !== undefined && body.useBeliefs !== null ? body.useBeliefs : !!(base.useBeliefs ?? true);
  delete settings.useBeliefs;
  const req = await battles.analysisRequest(state, settings, sim(), ub);
  const jobId = await jobs.startJob(req, settings, sessionId, turnIndex, kind, reg, base.workers || null);
  return { jobId, settings, beliefModel: req.beliefModel, warnings: req.warnings };
}

// ------------------------------------------------------------------ capabilities (desktop list, adjusted honestly for the browser)
export const CAPABILITIES = {
  features: { replayImport: true, screenshotImport: false, replayUsage: true, jointOpponentSets: true, mcts: true, scenarios: true, learnedEvaluation: true, forcedLuck: true },
  available: [
    'Runs entirely in your browser: Pokémon Showdown simulator (master build) in Web Workers, data saved in this browser (IndexedDB)',
    'Showdown-format team import/export with Champions legality validation (Showdown TeamValidator)',
    'Battlefield editor: HP, status, boosts, weather/terrain + turns, Trick Room, Gravity, screens, Tailwind, hazards, volatiles, PP, items, Mega',
    'ANALYZE TURN: ranked legal (joint) actions with win probability from complete Showdown battle rollouts, Wilson 95% CI, completed simulation counts',
    'Search levels 1 (one-turn heuristic screen), 2 (determinized Monte Carlo rollouts, common random numbers), 3 (adds forced opponent replies / worst case)',
    'Opponent policies: aggressive, defensive, balanced, smart, random, meta-informed (usage-weighted), adversarial worst-case (level 3); per-model comparison view',
    'Tree search mode (open-loop decoupled MCTS, root-parallel across workers, progressive widening, opponent sets re-sampled per iteration); reports the depth actually reached; finalists verified with plain Monte Carlo rollouts',
    "Best / Expected / Worst case card for the top plays (likely, strongest and weakest opponent reply; forced best and worst luck this turn) and a 'safest play' next to the highest win-rate play",
    'Learned position score (logistic regression trained on 4,000 simulated games) for rollouts that hit the turn cap; never counted as a win',
    'Mid-battle states: pending Wish, Future Sight/Doom Desire, two-turn moves mid-charge, Outrage-style lock-in, recharge turn, Transform/Imposter, Illusion',
    'Reg M-D items in the damage calculator: Choice Band, Choice Specs, Assault Vest applied by the app; Weakness Policy, Mirror Herb, Flame/Toxic/Adrenaline Orb recognised',
    'Opponent belief model with CONFIRMED/INFERRED/UNKNOWN panel: real full sets seen on Showdown open team sheets, marginal-usage estimate only as a labelled fallback',
    'Usage data: bundled Smogon Champions snapshot, and Reg M-D usage built from high-rated public Showdown replays (can be rebuilt here from replay.pokemonshowdown.com); source selectable',
    'Showdown replay import (replay URL or pasted log): both teams, brought Pokémon, turn-by-turn history; continue from the end or any turn',
    'Record what happened (simulate chosen actions, then correct), undo/redo, edit previous turn, save/load/export/import',
    'Damage calculator with all 16 rolls, KO chances, ranges across candidate opponent sets, calc-vs-simulator cross-check',
    'What-If scenarios on a copy of the state (never saved)',
    'Battle history and per-turn review of stored analyses',
  ],
  unavailable: [
    { feature: 'Refreshing Smogon usage stats', reason: 'www.smogon.com does not allow downloads from web pages (no CORS), so the Smogon tables are the snapshot bundled with this site. Reg M-D replay usage can be rebuilt here.' },
    { feature: 'Analyses surviving a closed tab', reason: 'Simulations run in this tab; closing or reloading it stops a running analysis (finished results are saved).' },
    { feature: 'CFR / game-theoretic equilibrium search', reason: 'Not implemented; tree search is MCTS with sampled opponent sets, not an equilibrium solver.' },
    { feature: 'Terastallization, Dynamax, Z-Moves', reason: 'Not part of Pokémon Champions.' },
    { feature: 'Live spectating / following an in-progress Showdown battle', reason: 'Not implemented; import the replay or paste the log afterwards.' },
    { feature: 'Screenshot import (automatic screenshot/OCR battle reading)', reason: 'Not implemented.' },
    { feature: 'Learned neural-network evaluation', reason: 'Not implemented; the learned position score is a small logistic regression, used only for capped rollouts.' },
    { feature: 'Team builder optimisation / team generation', reason: 'Not part of the coach (see the Team Optimizer tab).' },
  ],
};

// ------------------------------------------------------------------ replay import (session creation part of replay_import.py)
async function importReplay(body: { url?: string; log?: string; perspective: 'p1' | 'p2'; turn?: number | null; regulationId?: string; name?: string; saveTeams?: boolean }) {
  const S = sim();
  let meta: any = { source: 'log' };
  let log = body.log; let formatid: string | null = null;
  if (body.url && !log) {
    const d = await replayImport.fetchReplay(body.url, httpGet);
    log = d.log;
    meta = { source: 'url', replayId: d.id, url: d.url, uploadtime: d.uploadtime ?? null, rating: d.rating ?? null };
    formatid = d.formatid ?? null;
  } else if (!log) throw new replayImport.ImportError_('Provide a replay url or a pasted log.');
  const parsed = replayImport.parseProtocol(log!);
  const reg = replayImport.regulationFor(parsed, formatid, body.regulationId || null, loadRegulations(), getRegulation);
  const payload = (await usage.getCached(reg.id)) || {};
  let speciesInfo: Record<string, any> = {};
  try { for (const s of await S.get('/dex/species', { reg: reg.id })) speciesInfo[s.name] = s; } catch { speciesInfo = {}; }
  const rec = await replayImport.reconstruct(parsed, reg, body.perspective, S, payload.species || {}, speciesInfo);
  let warnings = rec.warnings;
  try {
    const v = await S.post('/teams/validate', { regulationId: reg.id, sets: rec.sets.me, teamLevel: false });
    const bad = (v.perSet || []).filter((p: any) => p.errors && p.errors.length).map((p: any) => `${p.species}: ${p.errors.join('; ')}`);
    if (bad.length) warnings.push('Your imported team has legality problems: ' + bad.join(' | '));
  } catch (e: any) { warnings.push(`Team validation unavailable (${e.message || e}).`); }
  const teamIds: any = { me: null, opponent: null };
  if (body.saveTeams !== false) {
    for (const [key, kind] of [['me', 'mine'], ['opponent', 'opponent']] as const) {
      const who = (rec.players as any)[key] || key;
      const t = await createTeam({ name: `Imported: ${who}`.slice(0, 120), kind, regulationId: reg.id,
        notes: `Imported from ${meta.url || 'a pasted Showdown log'}` + ((rec.teamSheets as any)[key] ? '' : ' (no team sheet: partly inferred)'),
        sets: (rec.sets as any)[key].map((s: any) => { const { spSource: _x, ...rest } = s; return rest; }) });
      teamIds[key] = t.id;
    }
  }
  const title = body.name || `Replay: ${rec.players.me || body.perspective} vs ${rec.players.opponent || 'opponent'}`;
  const s = battles.newSession(await nextId('battle'), { name: title.slice(0, 120), regulationId: reg.id, myTeamId: teamIds.me, opponentTeamId: teamIds.opponent, initialState: rec.initialState });
  s.turns = rec.turns.map((t: any, i: number) => ({ index: i, chosenActionKey: null, chosenActionLabel: t.label ? String(t.label).slice(0, 300) : null, analysisJobId: null,
    note: `Turn ${t.turn} (imported from replay)`, events: t.events }));
  s.cursor = s.turns.length;
  warnings = warnings.concat(await battles.rebuildFrom(s, 0, S));
  const total = s.turns.length;
  if (body.turn !== undefined && body.turn !== null) {
    let idx = rec.turns.findIndex((t: any) => t.turn >= Math.trunc(Number(body.turn)));
    if (idx < 0) idx = total;
    s.cursor = Math.max(0, Math.min(total, idx));
  }
  if (rec.outcome && s.cursor === total) { s.status = rec.outcome === 'p1' ? 'won' : rec.outcome === 'p2' ? 'lost' : 'tie'; s.outcome = rec.outcome; }
  await battles.saveSession(s);
  const cur = battles.stateAt(s);
  let inspectOk: boolean | null = null;
  if (!(rec.outcome && s.cursor === total)) {
    try { await S.post('/state/inspect', { state: cur }); inspectOk = true; } catch (e: any) {
      inspectOk = false;
      warnings.push(`The simulator could not rebuild this position yet (${e.message || e}); fix it in the battlefield editor before analysing.`);
    }
  }
  const info = { ...meta, format: parsed.tier ?? null, regulationId: reg.id, perspective: body.perspective, players: rec.players, winner: rec.winner, outcome: rec.outcome,
    totalTurns: total, cursorTurn: cur.turn ?? null, teamSheets: rec.teamSheets, brought: rec.brought, myTeamId: teamIds.me, opponentTeamId: teamIds.opponent, inspectOk,
    turns: rec.turns.map((t: any) => ({ turn: t.turn, label: t.label, events: t.events.length })) };
  return { ...(await detail(s)), import: info, warnings: [...new Set(warnings)] };
}

// ------------------------------------------------------------------ the API
export const api = {
  health: () => wrap(async () => {
    try { const h = await sim().get('/health'); return { ok: true, version: APP_VERSION, simService: { ok: true, ...h, pool: poolInfo() } }; } catch (e: any) {
      return { ok: true, version: APP_VERSION, simService: { ok: false, error: e.message || String(e) } };
    }
  }),
  capabilities: () => Promise.resolve(CAPABILITIES as { available: string[]; unavailable: { feature: string; reason: string }[] }),
  regulations: () => Promise.resolve(loadRegulations() as { default: string; regulations: Regulation[] }),
  species: (reg: string) => wrap<SpeciesInfo[]>(() => sim().get('/dex/species', { reg })),
  moves: (reg: string, species?: string) => wrap<MoveInfo[]>(() => sim().get('/dex/moves', { reg, species })),
  items: (reg: string) => wrap<{ id: string; name: string; desc?: string }[]>(() => sim().get('/dex/items', { reg })),
  natures: () => wrap<{ name: string; plus: string | null; minus: string | null }[]>(() => sim().get('/dex/natures')),
  unsupported: () => wrap<string[]>(() => sim().get('/state/unsupported')),
  settings: () => wrap(getSettings),
  saveSettings: (s: Record<string, any>) => wrap(() => putSettings(s)),

  parseTeam: (text: string, regulationId: string, opts: { fillDefaults?: boolean } = {}) => wrap<ParseResponse>(async () => {
    const reg = getRegulation(regulationId);
    if (looksLikeSpeciesList(text)) {
      const f = await fillFromSpecies(splitSpeciesList(text), reg);
      const out: any = { sets: f.sets, parseErrors: f.errors, warnings: f.notes, regulationId: reg.id, guessed: true, guesses: f.guesses };
      out.validation = f.sets.length && !f.errors.length ? await validate(reg.id, f.sets) : null;
      out.valid = !f.errors.length && !!(out.validation && out.validation.valid);
      return out as ParseResponse;
    }
    const pr = parseTeam(text);
    // Your own team: blank Nature/Ability lines are filled the way Pokémon Showdown does (neutral nature, first
    // ability) instead of blocking the import. Opponent sets keep blanks so the belief model can infer them.
    if (opts.fillDefaults && pr.sets.length) {
      let info: Record<string, any> | null = null;
      for (const [i, s] of pr.sets.entries()) {
        if (!s.nature) { s.nature = 'Hardy'; pr.warnings.push(`Pokémon ${i + 1} (${s.species}): no Nature line, so it uses a neutral nature (Hardy).`); }
        if (!s.ability) {
          if (!info) { info = {}; for (const x of await sim().get('/dex/species', { reg: reg.id })) info[x.name.toLowerCase()] = x; }
          const ab = info[String(s.species).toLowerCase()]?.abilities?.[0];
          if (ab) { s.ability = ab; pr.warnings.push(`Pokémon ${i + 1} (${s.species}): no Ability line, so it uses ${ab}.`); }
        }
      }
    }
    if (pr.sets.length) await fixIllegalItems(pr.sets, reg, !!opts.fillDefaults, pr.warnings);
    const out: any = { sets: pr.sets, parseErrors: pr.errors, warnings: pr.warnings, regulationId: reg.id };
    out.validation = pr.sets.length && !pr.errors.length ? await validate(reg.id, pr.sets) : null;
    out.valid = !pr.errors.length && !!(out.validation && out.validation.valid);
    return out;
  }),
  validateTeam: (sets: PokemonSet[], regulationId: string) => wrap<any>(() => validate(getRegulation(regulationId).id, sets || [])),
  fillTeam: (species: string[], regulationId: string) => wrap<{ sets: PokemonSet[]; notes: string[]; usage: UsageSummary }>(async () => {
    const reg = getRegulation(regulationId);
    const names = (species || []).map((x) => String(x).trim()).filter(Boolean);
    if (!names.length || names.length > 6) fail(400, 'List 1-6 species.');
    const payload = await usage.getCached(reg.id);
    const tbl = (payload || {}).species || {};
    const info: Record<string, any> = {};
    for (const x of await sim().get('/dex/species', { reg: reg.id })) info[x.name.toLowerCase()] = x;
    const out: any[] = []; const notes: string[] = [];
    for (const n of names) {
      const si = info[n.toLowerCase()];
      if (!si) fail(400, `${n} is not a legal Pokémon in ${reg.name}`);
      const sp = si.name;
      const legal = (await sim().get('/dex/moves', { reg: reg.id, species: sp })).map((m: any) => m.name);
      const b = belief.buildCandidates(sp, si, tbl[sp], {}, { species: sp }, new Set(), null, legal);
      const top = { ...b.candidates[0].set, name: '' };
      out.push(top);
      notes.push(`${sp}: ${b.source} (${(b.candidates[0].weight * 100).toFixed(0)}% of modelled sets)`);
    }
    return { sets: out, notes, usage: usage.summary(payload) };
  }),
  exportTeam: (sets: PokemonSet[]) => Promise.resolve({ text: exportTeam(sets || []) }),
  teams: (kind?: string) => wrap<TeamRow[]>(async () => {
    const all = await db.values<TeamRec>(COL.teams);
    return all.filter((t) => !kind || t.kind === kind).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).map(teamDict);
  }),
  saveTeam: (t: { name: string; kind: string; regulationId: string; sets: PokemonSet[]; notes?: string }, id?: number) => wrap<TeamRow>(async () => {
    if (!id) return teamDict(await createTeam({ notes: '', ...t }));
    const cur = await getTeamRec(id);
    if (!cur) fail(404, 'Team not found');
    if (!t.name || !String(t.name).trim()) fail(422, 'A team needs a name.');
    const next: TeamRec = { ...cur!, name: String(t.name).slice(0, 120), kind: t.kind, regulationId: t.regulationId, notes: t.notes || '', sets: t.sets, updatedAt: nowIso() };
    await db.put(COL.teams, String(id), next);
    return teamDict(next);
  }),
  deleteTeam: (id: number) => wrap(async () => { if (!(await getTeamRec(id))) fail(404, 'Team not found'); await db.del(COL.teams, String(id)); return { ok: true }; }),

  usage: (reg: string) => wrap<UsageSummary>(async () => { getRegulation(reg); return usage.summary(await usage.getCached(reg)); }),
  refreshUsage: (reg: string, source?: 'smogon' | 'replays', opts: { progress?: (m: string) => void; maxRequests?: number } = {}) => wrap<UsageSummary>(async () => {
    getRegulation(reg);
    const src = source || 'auto';
    if (!(usage.SOURCES as readonly string[]).includes(src)) fail(400, `source must be one of ${usage.SOURCES.join(', ')}`);
    try {
      await usage.refresh(reg, sim(), src, { maxRequests: Math.max(20, Math.min(500, opts.maxRequests ?? 200)), progress: opts.progress, get: httpGet });
    } catch (e: any) { fail(502, `Usage download failed: ${e.message || e}`); }
    const s = usage.summary(await usage.getCached(reg));
    if (src === 'auto') s.refreshErrors = [`Smogon: ${usage.SMOGON_NO_CORS}`];
    return s;
  }),
  usageTop: (reg: string) => wrap<{ source: UsageSummary; species: { species: string; usage: number }[] }>(async () => {
    const p = await usage.getCached(reg);
    if (!p) return { source: usage.summary(null), species: [] };
    const rows = Object.entries<any>(p.species || {}).map(([k, v]) => [k, v.usage] as [string, number]).sort((a, b) => b[1] - a[1]).slice(0, 60);
    return { source: usage.summary(p), species: rows.map(([k, u]) => ({ species: k, usage: Number((u * 100).toFixed(2)) })) };
  }),
  usageSources: (reg: string) => wrap<{ regulationId: string; preference: string; options: string[]; sources: any[] }>(async () => {
    getRegulation(reg);
    const pref = await usage.preferredSource();
    const active = await usage.getCached(reg);
    const rows: any[] = [];
    for (const kind of ['smogon', 'replays']) {
      const p = await usage.getSource(reg, kind);
      const sum = p ? usage.summary(p) : {};
      delete (sum as any).alternatives; delete (sum as any).selectedBy;
      rows.push({ kind, available: p !== null, refreshable: kind === 'replays' && reg in REPLAY_SOURCES,
        refreshNote: kind === 'smogon' ? usage.SMOGON_NO_CORS : (reg in REPLAY_SOURCES ? null : 'No Showdown replay source is configured for this regulation.'),
        active: !!(p !== null && active && (active.kind ?? 'smogon') === kind), ...sum });
    }
    return { regulationId: reg, preference: pref, options: [...usage.SOURCES], sources: rows };
  }),

  battles: () => wrap<Session[]>(async () => (await battles.listSessions()).sort((a, b) => ((a.updatedAt || '') < (b.updatedAt || '') ? 1 : -1)).map(battles.sessionSummary) as any),
  battle: (id: number) => wrap<Session>(async () => detail(await battles.loadSession(id))),
  createBattle: (b: any) => wrap<Session & { inspect: Inspect; opponentValidation: any }>(async () => {
    const reg = getRegulation(b.regulationId);
    const setsFor = async (tid: number | null | undefined, sets: any[] | null | undefined) => {
      if (tid) { const t = await getTeamRec(tid); if (!t) fail(404, `Team ${tid} not found`); return t!.sets; }
      if (!sets || !sets.length) fail(400, 'Provide a team id or sets for both sides.');
      return sets!;
    };
    const mine = await setsFor(b.myTeamId, b.mySets);
    const opp = await setsFor(b.opponentTeamId, b.opponentSets);
    const v = await sim().post('/teams/validate', { regulationId: reg.id, sets: mine });
    if (!v.valid) fail(400, { message: 'Your team is not legal for this regulation.', validation: v });
    const vo = await sim().post('/teams/validate', { regulationId: reg.id, sets: opp, teamLevel: false });
    let known = b.opponentKnown;
    if (known === null || known === undefined) known = opp.map((s: any) => ({ moves: b.openTeamSheet ? [...(s.moves || [])] : [], item: !!b.openTeamSheet, ability: !!b.openTeamSheet, spread: false }));
    const state = createState(reg, mine, opp, b.myBring, b.opponentBring, b.myLeads ?? null, b.opponentLeads ?? null, known);
    const insp = await stateInspect(state); // proves Showdown accepts it
    const s = battles.newSession(await nextId('battle'), { name: b.name || 'Battle', regulationId: reg.id, myTeamId: b.myTeamId ?? null, opponentTeamId: b.opponentTeamId ?? null, initialState: state });
    // the opponent's whole team sheet (all 6), kept on the session (not in the state) so a Pokémon that wasn't in
    // the assumed brought four can be swapped in later
    (s as any).opponentRoster = opp.map((x: any, i: number) => ({ teamIndex: i, set: JSON.parse(JSON.stringify(x)), known: known ? known[i] : undefined }));
    (s as any).myRoster = mine.map((x: any, i: number) => ({ teamIndex: i, set: JSON.parse(JSON.stringify(x)) }));
    if (b.opponentBringKnown === false) (s as any).opponentBringUnknown = true;
    await battles.saveSession(s);
    return { ...(await detail(s)), opponentValidation: vo, inspect: insp };
  }),
  deleteBattle: (id: number) => wrap(async () => { await battles.loadSession(id); await db.del(COL.battles, String(id)); return { ok: true }; }),
  renameBattle: (id: number, body: any) => wrap<any>(async () => {
    const s = await battles.loadSession(id);
    if ('name' in body) s.name = String(body.name).slice(0, 120);
    if (['active', 'won', 'lost', 'tie', 'abandoned'].includes(body.status)) s.status = body.status;
    await battles.saveSession(s);
    return battles.sessionSummary(s);
  }),
  inspect: (id: number) => wrap<Inspect>(async () => stateInspect(battles.stateAt(await battles.loadSession(id)))),
  patchState: (id: number, ops: any[]) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    const st = JSON.parse(JSON.stringify(battles.stateAt(s)));
    for (const op of ops || []) applyOp(st, op);
    await stateInspect(st); // reject states Showdown can't build
    await battles.replaceState(s, st);
    return detail(s);
  }),
  reveal: (id: number, body: { mon: number; move?: string; item?: string; ability?: string }) => wrap<Session & { notes: string[] }>(async () => {
    const s = await battles.loadSession(id);
    const st = JSON.parse(JSON.stringify(battles.stateAt(s)));
    const mi = Math.trunc(Number(body.mon));
    const foe = st.sides[1].pokemon;
    if (!(mi >= 0 && mi < foe.length)) throw new StateError(`No opponent Pokémon at index ${mi}`);
    let mv = body.move || null;
    if (mv) {
      const legal: Record<string, string> = {};
      for (const m of await sim().get('/dex/moves', { reg: s.regulationId, species: foe[mi].set.species })) legal[m.name.toLowerCase()] = m.name;
      if (!(mv.toLowerCase() in legal)) throw new StateError(`${mv} is not a legal move for ${foe[mi].set.species} in this regulation`);
      mv = legal[mv.toLowerCase()];
    }
    const notes = revealOp(st, mi, mv, body.item ?? null, body.ability || null);
    await stateInspect(st);
    await battles.replaceState(s, st);
    return { ...(await detail(s)), notes };
  }),
  putState: (id: number, state: BattleState) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    if (!state || typeof state !== 'object' || (state as any).regulationId !== s.regulationId) throw new StateError('state must be a battle state for this regulation');
    await stateInspect(state);
    await battles.replaceState(s, state);
    return detail(s);
  }),
  recordTurn: (id: number, body: any) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    const r = await battles.recordTurn(s, body.events || [], sim(), body.chosenActionKey ?? null, body.chosenActionLabel ?? null, body.analysisJobId ?? null, body.note || '');
    return { ...(await detail(s)), turnInfo: r.info };
  }),
  editTurn: (id: number, index: number, body: any) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    const w = await battles.editTurn(s, index, body.events || [], sim());
    return { ...(await detail(s)), warnings: w };
  }),
  undo: (id: number) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    if (s.cursor === 0) fail(400, 'Nothing to undo');
    s.cursor -= 1; await battles.saveSession(s); return detail(s);
  }),
  redo: (id: number) => wrap<Session>(async () => {
    const s = await battles.loadSession(id);
    if (s.cursor >= s.turns.length) fail(400, 'Nothing to redo');
    s.cursor += 1; await battles.saveSession(s); return detail(s);
  }),
  stateAt: (id: number, index: number) => wrap<BattleState>(async () => battles.stateAt(await battles.loadSession(id), index)),
  exportBattle: (id: number) => wrap<any>(async () => battles.exportSession(await battles.loadSession(id), getTeamRec)),
  importBattle: (data: any) => wrap<Session>(async () => {
    const [s, warnings] = await battles.importSession(data, sim(), () => nextId('battle'), getRegulation);
    return { ...(await detail(s)), warnings };
  }),
  beliefs: (id: number) => wrap<Beliefs>(async () => {
    const b = await battles.opponentBeliefs(battles.stateAt(await battles.loadSession(id)), sim());
    delete b.perMon; return b;
  }),
  beliefsFor: (state: BattleState, speedObservations?: any) => wrap<Beliefs>(async () => {
    const b = await battles.opponentBeliefs(state, sim(), speedObservations || null);
    delete b.perMon; return b;
  }),
  battleJobs: (id: number) => wrap<any[]>(() => jobs.jobsForSession(id)),

  analyze: (id: number, settings: any, useBeliefs?: boolean) => wrap<{ jobId: string; settings: any; warnings: string[]; beliefModel: any }>(async () => {
    const s = await battles.loadSession(id);
    return startAnalysis(battles.stateAt(s), { settings, useBeliefs }, id, s.cursor, 'analyze');
  }),
  analyzeScenario: (state: BattleState, settings: any, useBeliefs?: boolean) => wrap<{ jobId: string; settings: any; warnings: string[]; beliefModel: any }>(async () => {
    if (!state) fail(400, 'state is required');
    return startAnalysis(JSON.parse(JSON.stringify(state)), { settings, useBeliefs }, null, null, 'scenario');
  }),
  scenarioInspect: (state: BattleState) => wrap<Inspect>(() => sim().post('/state/inspect', { state, p2Sets: {} })),
  scenarioTurn: (body: any) => wrap<any>(() => {
    const keep: any = {};
    for (const k of ['state', 'p1Key', 'p2Key', 'seed', 'p1Policy', 'p2Policy', 'p2Sets', 'p1Replacements', 'p2Replacements']) if (k in body) keep[k] = body[k];
    return sim().post('/simulate/turn', keep);
  }),
  scenarioBattle: (body: any) => wrap<any>(() => {
    const keep: any = {};
    for (const k of ['state', 'p1Key', 'p2Key', 'seed', 'p1Policy', 'p2Policy', 'p2Sets', 'maxTurns']) if (k in body) keep[k] = body[k];
    keep.recordLog = true;
    return sim().post('/simulate/battle', keep);
  }),
  /** Both full team sheets of a battle (all 6 each) and whether the opponent's brought four are only assumed. */
  rosters: (id: number) => wrap<{ opponent: { teamIndex: number; set: PokemonSet; known?: any }[]; mine: { teamIndex: number; set: PokemonSet }[]; opponentBringUnknown: boolean }>(async () => {
    const s: any = await battles.loadSession(id);
    const st = battles.stateAt(s);
    const fromState = (si: number) => st.sides[si].pokemon.map((m: any) => ({ teamIndex: m.teamIndex, set: m.set, known: m.known }));
    return { opponent: s.opponentRoster || fromState(1), mine: s.myRoster || fromState(0), opponentBringUnknown: !!s.opponentBringUnknown };
  }),
  /** Who to send in for a fainted active Pokémon of yours: every bench option played out with real simulations. */
  rankReplacements: (state: BattleState, opts: { n?: number; useBeliefs?: boolean; seed?: number } = {}) => wrap<{ options: ReplacementOption[]; rolloutsPerOption: number; elapsedMs: number; hypotheses: number; warnings: string[] }>(async () => {
    if (!state) fail(400, 'state is required');
    const req = await battles.analysisRequest(JSON.parse(JSON.stringify(state)), { hypothesisCount: 12, baseSeed: opts.seed ?? 1 }, sim(), opts.useBeliefs !== false);
    const r = await sim().post('/simulate/replacements', { state: req.state, hypotheses: req.hypotheses, metaMoves: req.metaMoves, n: opts.n ?? 48, seed: opts.seed ?? Math.floor(Math.random() * 1e9) });
    return { ...r, warnings: req.warnings };
  }),
  /** Team preview: which Pokémon to bring and lead, ranked by real simulated battles (rollouts on the analysis workers). */
  teamPreview: (opts: { mySets: PokemonSet[]; oppSets: PokemonSet[]; regulationId?: string; mode?: PreviewMode; plan?: { lead: string[]; bring?: string[] }; signal?: AbortSignal; onProgress?: (done: number, planned: number) => void; seed?: number }) =>
    wrap<TeamPreviewResult>(async () => {
      const { runBatch, dispose } = makePoolRunBatch(analysisPool(), (body: any) => sim().post('/simulate/preview-batch', body));
      try {
        return await runTeamPreview({
          mySets: opts.mySets, oppSets: opts.oppSets, regulationId: opts.regulationId, mode: opts.mode ?? 'quick', plan: opts.plan ?? null,
          signal: opts.signal ?? null, seed: opts.seed, concurrency: Math.max(1, defaultWorkers()), runBatch,
          onProgress: opts.onProgress ? (p: any) => opts.onProgress!(p.done, p.planned) : undefined,
        });
      } finally { dispose(); }
    }),
  /** One opponent set for a species typed in mid-battle (most-used legal set, marked as a guess). */
  guessSet: (species: string, regulationId: string) => wrap<{ set: PokemonSet; note: string }>(async () => {
    const r = await fillFromSpecies([species], getRegulation(regulationId));
    if (r.errors.length || !r.sets.length) fail(400, r.errors.join(' ') || `Unknown Pokémon: ${species}`);
    const g = r.guesses[0];
    return { set: r.sets[0], note: g ? (g.pct > 0 ? `Guessed set (${g.pct}% of players run this)` : `Guessed set (${g.source})`) : 'Guessed set' };
  }),
  job: (id: string) => wrap<{ id: string; status: string; result: AnalysisResult | null; error: string | null; progress?: any; settings: any; completedSims: number; elapsedMs: number; createdAt: string; turnIndex: number | null }>(() => jobs.getJob(id)),
  /** Short on-device benchmark (opponent sets as entered, 16 rollouts per finalist, no case cards) used for time estimates. */
  benchmark: (state: BattleState) => wrap<{ jobId: string; settings: any; warnings: string[]; beliefModel: any }>(() =>
    startAnalysis(JSON.parse(JSON.stringify(state)), { settings: BENCHMARK_SETTINGS, useBeliefs: false }, null, null, 'benchmark')),
  cancelJob: (id: string) => Promise.resolve({ ok: jobs.cancelJob(id) }),

  replayPreview: (body: { url?: string; log?: string; regulationId?: string }) => wrap<ReplayPreview>(async () => {
    if (body.url && !body.log) {
      const d = await replayImport.fetchReplay(body.url, httpGet);
      const out: any = replayImport.preview(d.log, d.formatid ?? null, body.regulationId || null, loadRegulations(), getRegulation);
      return { ...out, replayId: d.id, url: d.url };
    }
    if (!body.log) fail(400, 'Provide a replay url or a pasted log.');
    return replayImport.preview(body.log!, null, body.regulationId || null, loadRegulations(), getRegulation) as any;
  }),
  replayImport: (input: { url?: string; log?: string; perspective?: 'p1' | 'p2'; turn?: number | null; regulationId?: string; name?: string; saveTeams?: boolean }) =>
    wrap<Session & { import: any; warnings: string[] }>(async () => {
      const body = { perspective: 'p1', saveTeams: true, ...input } as any; // same defaults as the desktop ReplayImportIn model
      if (body.perspective !== 'p1' && body.perspective !== 'p2') fail(400, "perspective must be 'p1' or 'p2'");
      if (!body.url && !body.log) fail(400, 'Provide a replay url or a pasted log.');
      return importReplay(body) as any;
    }),

  damage: (body: any) => wrap<{ attacker: any; defender: any; results: DamageEntry[] }>(() => sim().post('/damage', body)),
  damageCandidates: (body: any) => wrap<any>(async () => {
    const state = body.state;
    const idx = Math.trunc(Number(body.opponentIndex));
    const b = await battles.opponentBeliefs(state, sim());
    const cands = b.perMon[idx] || [];
    const mon = state.sides[1].pokemon[idx];
    const rows: any[] = [];
    for (const c of cands.slice(0, Math.trunc(Number(body.maxCandidates ?? 8)))) {
      const opp = { set: c.set, hpPercent: mon.hpPercent ?? 100, status: mon.status ?? '', boosts: mon.boosts ?? {} };
      const req: any = {};
      for (const k of ['regulationId', 'field', 'attackerSide', 'defenderSide', 'spread']) if (body[k] !== null && body[k] !== undefined) req[k] = body[k];
      req.regulationId = state.regulationId;
      if (body.direction === 'from-opponent') Object.assign(req, { attacker: opp, defender: body.mine, moves: body.moves || c.set.moves });
      else Object.assign(req, { attacker: body.mine, defender: opp, moves: body.moves ?? null });
      const r = await sim().post('/damage', req);
      rows.push({ candidate: c.label, weight: c.weight, set: c.set, results: r.results });
    }
    const agg = new Map<string, any>();
    for (const row of rows) for (const e of row.results) {
      if (e.error || e.minPct === null || e.minPct === undefined) continue;
      const a = agg.get(e.move) || { move: e.move, minPct: e.minPct, maxPct: e.maxPct, ohkoWeighted: 0, weight: 0 };
      a.minPct = Math.min(a.minPct, e.minPct); a.maxPct = Math.max(a.maxPct, e.maxPct);
      a.ohkoWeighted += row.weight * (((e.ohkoChance || {}).nonCrit) || 0); a.weight += row.weight;
      agg.set(e.move, a);
    }
    for (const a of agg.values()) a.ohkoChance = a.weight ? a.ohkoWeighted / a.weight : null;
    return { source: b.usage, beliefSource: (b.pokemon.find((p: any) => p.index === idx) || {}).source ?? null, candidates: rows, summary: [...agg.values()] };
  }),
};

/** Subscribe to a job's events (module-level job store; replaces the desktop SSE stream). Returns an unsubscribe function. */
export function subscribeJob(jobId: string, onEvent: (ev: any) => void): () => void { return jobs.subscribe(jobId, onEvent); }

export { defaultWorkers };
