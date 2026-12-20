// Same exports as the desktop ui/src/api.js, but every call goes to the in-browser "virtual backend" (../backend.js)
// instead of fetch('/api/...'). Calls are deep-copied in and out so screens can't mutate backend state (like JSON would).
import { backend } from '../backend.js';
import { db } from '../../shared/db';

const clone = (v) => (v === undefined ? v : (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v))));
const call = (name) => async (...args) => clone(await backend[name](...args.map(clone)));

export const api = {
  status: call('status'),
  sync: () => call('sync')(),
  resetData: call('resetData'),
  searchPokemon: (query, format_id, limit = 60) => call('searchPokemon')(query, format_id, limit),
  pokemon: call('pokemon'),
  items: (query, species, format_id, limit = 150) => call('items')(query, species, format_id, limit),
  natures: call('natures'),
  metaUsage: (format_id, limit = 60) => call('metaUsage')(format_id, limit),
  metaTeams: call('metaTeams'),
  setVariety: call('setVariety'),
  importText: call('importText'),
  exportText: call('exportText'),
  autofill: (team, format_id, skip = [], niche = 0) => call('autofill')(team, format_id, skip, niche),
  autofillSwap: call('autofillSwap'),
  autofillTest: (team, format_id, added, quick = false, niche = 0) => call('autofillTest')(team, format_id, added, quick, niche),
  autofillProgress: call('autofillProgress'),
  teamView: call('teamView'),
  analyze: call('analyze'),
  simulate: (team, n = 10, likeMe = false) => call('simulate')(team, n, likeMe),
  changes: call('changes'),
  applyChanges: call('applyChanges'),
  retest: (format_id, teams, labels, n = 6, game_plan = null) => call('retest')(format_id, teams, labels, n, game_plan),
  gameplanParse: call('gameplanParse'),
  gameplanValidate: call('gameplanValidate'),
  gameplanTest: call('gameplanTest'),
  playStart: (team, meta_index, opponents_like_me = false) => call('playStart')(team, meta_index, opponents_like_me),
  playState: (id, log_from = 0) => call('playState')(id, log_from),
  playChoose: (id, choice, log_from = 0) => call('playChoose')(id, choice, log_from),
  playForfeit: call('playForfeit'),
  playstyle: call('playstyle'),
  resetPlaystyle: call('resetPlaystyle'),
  estimate: call('estimate'),
  options: call('options'),
  startEvolve: call('startEvolve'),
  activeEvolve: call('activeEvolve'),
  evolve: call('evolve'),
  pause: call('pause'),
  resume: call('resume'),
  stop: call('stop'),
  runs: call('runs'),
  run: call('run'),
  deleteRun: call('deleteRun'),
  labsStyles: call('labsStyles'),
  scratchBuild: call('scratchBuild'),
  favoriteList: call('favoriteList'),
  favoriteBuild: call('favoriteBuild'),
  gimmickFind: call('gimmickFind'),
  gimmickTest: call('gimmickTest'),
  labProgress: call('labProgress'),
  nemesisPrep: call('nemesisPrep'),
  nemesisScreen: call('nemesisScreen'),
  scout: call('scout'),
  trends: call('trends'),
  teamCard: call('teamCard'),
};

export const STATS = [
  ['hp', 'HP'], ['atk', 'Atk'], ['def', 'Def'], ['spa', 'SpA'], ['spd', 'SpD'], ['spe', 'Spe'],
];
export const STAT_LABEL = Object.fromEntries(STATS);
export const SP_MAX_STAT = 32;
export const SP_MAX_TOTAL = 66;

export const NATURES = {
  Hardy: [null, null], Lonely: ['atk', 'def'], Brave: ['atk', 'spe'], Adamant: ['atk', 'spa'], Naughty: ['atk', 'spd'],
  Bold: ['def', 'atk'], Docile: [null, null], Relaxed: ['def', 'spe'], Impish: ['def', 'spa'], Lax: ['def', 'spd'],
  Timid: ['spe', 'atk'], Hasty: ['spe', 'def'], Serious: [null, null], Jolly: ['spe', 'spa'], Naive: ['spe', 'spd'],
  Modest: ['spa', 'atk'], Mild: ['spa', 'def'], Quiet: ['spa', 'spe'], Bashful: [null, null], Rash: ['spa', 'spd'],
  Calm: ['spd', 'atk'], Gentle: ['spd', 'def'], Sassy: ['spd', 'spe'], Careful: ['spd', 'spa'], Quirky: [null, null],
};

// Champions Level 50 stats: HP = base + SP + 75, others = floor((base + SP + 20) x nature)
export function champStat(key, base, sp, nature) {
  if (key === 'hp') return base === 1 ? 1 : base + sp + 75;
  const [plus, minus] = NATURES[nature] || [null, null];
  const mult = plus === key ? 1.1 : minus === key ? 0.9 : 1;
  return Math.floor((base + sp + 20) * mult);
}

export const pct = (v) => (v == null ? '—' : `${v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(1) : v.toFixed(2)}%`);

export function spSummary(sp) {
  const parts = STATS.filter(([k]) => (sp || {})[k] > 0).map(([k, l]) => `${l} ${sp[k]}`);
  return parts.length ? parts : ['No points'];
}

export function emptyRules(n) {
  return Array.from({ length: n }, () => ({
    keep: false,
    locks: { item: false, ability: false, nature: false, moves: [false, false, false, false], sp: {} },
    options: { species: [], item: [], ability: [], nature: [], moves: [[], [], [], []] },
  }));
}

export function slotLocked(rule) {
  const l = rule.locks;
  return l.item || l.ability || l.nature || l.moves.some(Boolean) || Object.values(l.sp).some(Boolean);
}

export function plainTeam(team) {
  // Strip display-only fields before sending a team to the backend
  return {
    name: team.name, format_id: team.format_id,
    pokemon: (team.pokemon || []).map((m) => ({
      species: m.species, item: m.item || '', ability: m.ability || '', nature: m.nature || 'Serious',
      moves: (m.moves || []).filter(Boolean), sp: m.sp || {}, gender: m.gender || null, ...(m.auto ? { auto: true } : {}),
    })),
    game_plan: team.game_plan || null,
  };
}

export function fmtDuration(s) {
  if (s == null) return '—';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${sec ? sec + ' s' : ''}`.trim();
  return `${sec} s`;
}

export function fmtDate(ts) {
  try { return new Date(ts * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
}

// Settings: localStorage gives the synchronous first render (like the desktop app); every save is mirrored to IndexedDB
// (collection opt_settings) and hydrateSettings() restores from IndexedDB when localStorage was cleared.
export const SETTINGS_KEYS = ['pco.team', 'pco.rules', 'pco.star', 'pco.settings'];
export const load = (k, d) => {
  try { const v = window.localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; }
};
export const save = (k, v) => {
  try { window.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ }
  db.put('opt_settings', k, v ?? null).catch(() => {});
};
/** Returns {key: value} for settings that exist in IndexedDB but not in localStorage (they're copied back). */
export async function hydrateSettings() {
  const out = {};
  for (const k of SETTINGS_KEYS) {
    let has = false;
    try { has = window.localStorage.getItem(k) != null; } catch (e) { /* */ }
    if (has) continue;
    try {
      const v = await db.get('opt_settings', k);
      if (v != null) { out[k] = v; try { window.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } }
    } catch (e) { /* */ }
  }
  return out;
}
