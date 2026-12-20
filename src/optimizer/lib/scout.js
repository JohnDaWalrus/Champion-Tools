// Opponent scouting + day-by-day meta trends from public Pokémon Showdown replays (Dec 20, 2026).
// replay.pokemonshowdown.com sends CORS headers for the github.io site (checked Dec 20, 2026), so this runs in the
// browser. Private / hidden replays never appear in search. Nothing here is estimated: every number is a count of
// replays that were actually downloaded and read.
import { parseReplay } from './replays.js';
import { toId, SHOWDOWN_REPLAYS_BASE, sortBy } from './util.js';

export const CHAMPIONS_PREFIX = 'gen9champions';
export const TRENDS_FORMAT = 'gen9championsvgc2026regmd';
export const TREND_TZ = 'America/New_York';
export const THIN_TEAMS = 60; // a day with fewer teams than this is marked "thin sample"

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url, fetchFn, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetchFn(url);
      if (r.status === 429) { const e = new Error('Showdown is rate-limiting replay downloads right now. Try again in a few minutes.'); e.rateLimited = true; throw e; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e; if (e.rateLimited) throw e; await sleep(400 * (i + 1)); }
  }
  throw last;
}
const defaultFetch = (u) => fetch(u, { credentials: 'omit' });

/** One page of replay search (newest first, 51 max; 51 means there are more). */
export async function searchReplays({ user = '', format = '', before = null, fetchFn = defaultFetch } = {}) {
  const q = new URLSearchParams();
  if (user) q.set('user', user);
  if (format) q.set('format', format);
  if (before) q.set('before', String(Math.floor(before)));
  const rows = await getJson(`${SHOWDOWN_REPLAYS_BASE}/search.json?${q}`, fetchFn);
  return Array.isArray(rows) ? rows : [];
}

/** Run async tasks with a small concurrency limit (polite to Showdown's servers). */
async function pool(items, n, fn, onDone) {
  const out = new Array(items.length); let i = 0; let done = 0;
  const work = async () => { while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: e }; if (e && e.rateLimited) { i = items.length; } } done++; if (onDone) onDone(done, items.length); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, work));
  return out;
}

const baseName = (s) => String(s || '').replace('-*', '').replace(/-Mega(-[XYZ])?$/, '');

/** Megas actually used in a log, per side ("Charizard-Mega-Y"). */
function megasIn(log) {
  const out = { p1: [], p2: [] };
  for (const line of log.split('\n')) {
    if (!line.startsWith('|detailschange|')) continue;
    const p = line.split('|'); const side = (p[2] || '').slice(0, 2); const sp = (p[3] || '').split(',')[0].trim();
    if (/-Mega/.test(sp) && out[side] && !out[side].includes(sp)) out[side].push(sp);
  }
  return out;
}

/**
 * Scout a player: their recent public Champions replays (any Champions format), up to `maxReplays` logs read.
 * Returns {user, found, read, formats, games: [...], teams: [...grouped], species, leads, megas, wins, losses, notes}.
 */
export async function scoutUser(user, { maxReplays = 30, pages = 3, fetchFn = defaultFetch, onProgress = null, format = '' } = {}) {
  const uid = toId(user);
  if (!uid) throw new Error('Type a Showdown username first.');
  const rows = []; let before = null;
  for (let p = 0; p < pages; p++) {
    const page = await searchReplays({ user: uid, format, before, fetchFn });
    rows.push(...page);
    if (page.length < 51) break;
    before = page[page.length - 1].uploadtime;
  }
  const champs = rows.filter((r) => String(r.id || '').startsWith(CHAMPIONS_PREFIX) && !r.private && !r.password);
  const pick = champs.slice(0, maxReplays);
  if (onProgress) onProgress({ step: 'Reading replays', done: 0, total: pick.length });
  const logs = await pool(pick, 4, async (r) => getJson(`${SHOWDOWN_REPLAYS_BASE}/${r.id}.json`, fetchFn), (d, t) => onProgress && onProgress({ step: 'Reading replays', done: d, total: t }));
  const games = []; let failed = 0; let rateLimited = false;
  logs.forEach((j, k) => {
    if (!j || j.error || !j.log) { failed++; if (j && j.error && j.error.rateLimited) rateLimited = true; return; }
    const parsed = parseReplay(j.log);
    if (!parsed) { failed++; return; }
    const side = ['p1', 'p2'].find((s) => toId(parsed[s].name) === uid);
    if (!side) { failed++; return; }
    const me = parsed[side]; const opp = parsed[side === 'p1' ? 'p2' : 'p1'];
    const mega = megasIn(j.log)[side];
    const winner = (j.log.match(/\n\|win\|([^\n]*)/) || [])[1];
    games.push({ id: pick[k].id, url: `${SHOWDOWN_REPLAYS_BASE}/${pick[k].id}`, format: pick[k].format || j.format || '', uploadtime: pick[k].uploadtime, rating: pick[k].rating ?? null,
      team: me.team.map(baseName), brought: me.brought.map(baseName), leads: me.leads.map(baseName), megas: mega,
      sets: me.sets ? me.sets.map((s) => ({ ...s, species: baseName(s.species) })) : null,
      result: winner === undefined ? 'unfinished' : (toId(winner) === uid ? 'win' : 'loss'),
      opp_team: opp.team.map(baseName) });
  });
  const groups = new Map();
  for (const g of games) {
    const key = [...g.team].sort().join('|');
    if (!groups.has(key)) groups.set(key, { key, team: g.team, games: [], wins: 0, losses: 0, leads: new Map(), megas: new Map(), brought: new Map(), sets: null, formats: new Set() });
    const t = groups.get(key);
    t.games.push({ id: g.id, url: g.url, result: g.result, uploadtime: g.uploadtime, rating: g.rating, format: g.format });
    if (g.result === 'win') t.wins++; else if (g.result === 'loss') t.losses++;
    const lk = g.leads.slice(0, 2).join(' + '); if (lk) t.leads.set(lk, (t.leads.get(lk) || 0) + 1);
    for (const m of g.megas) t.megas.set(m, (t.megas.get(m) || 0) + 1);
    for (const b of g.brought) t.brought.set(b, (t.brought.get(b) || 0) + 1);
    if (g.sets && !t.sets) t.sets = g.sets;
    t.formats.add(g.format);
  }
  const top = (m) => sortBy([...m.entries()], (kv) => -kv[1]).map(([name, n]) => ({ name, n }));
  const teams = sortBy([...groups.values()], (t) => -t.games.length).map((t) => ({ team: t.team, count: t.games.length, wins: t.wins, losses: t.losses,
    leads: top(t.leads), megas: top(t.megas), brought: top(t.brought), sets: t.sets, formats: [...t.formats], games: t.games,
    species_line: t.team.join(' / ') }));
  const count = (f) => { const m = new Map(); for (const g of games) for (const x of f(g)) m.set(x, (m.get(x) || 0) + 1); return top(m); };
  return { user, found: champs.length, searched: rows.length, read: games.length, failed, rate_limited: rateLimited,
    wins: games.filter((g) => g.result === 'win').length, losses: games.filter((g) => g.result === 'loss').length,
    teams, species: count((g) => g.team), leads: count((g) => (g.leads.length ? [g.leads.slice(0, 2).join(' + ')] : [])), megas: count((g) => g.megas),
    newest: games.length ? Math.max(...games.map((g) => g.uploadtime || 0)) : null, oldest: games.length ? Math.min(...games.map((g) => g.uploadtime || 0)) : null };
}

/** Showdown export text for scouted full sets (open team sheets), else the species line. */
export function scoutedTeamText(t, dex = null) {
  const nm = (tbl, id) => (id && dex && dex[tbl] && dex[tbl][toId(id)] && dex[tbl][toId(id)].name) || id;
  if (t.sets && t.sets.length) {
    return t.sets.map((s) => [`${s.species}${s.item ? ` @ ${nm('items', s.item)}` : ''}`, s.ability ? `Ability: ${nm('abilities', s.ability)}` : null, 'Level: 50', s.nature ? `${s.nature} Nature` : null,
      ...(s.moves || []).map((m) => `- ${nm('moves', m)}`)].filter(Boolean).join('\n')).join('\n\n');
  }
  return t.species_line;
}

// ------------------------------------------------------------------ day-by-day trends
/** 'YYYY-MM-DD' of a unix time in US Eastern time. */
export function dayOf(unix, tz = TREND_TZ) {
  const d = new Date(unix * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
/** Unix seconds of the start of a day ('YYYY-MM-DD') in `tz`. */
export function dayStart(day, tz = TREND_TZ) {
  const [y, m, d] = day.split('-').map(Number);
  let t = Date.UTC(y, m - 1, d) / 1000; // guess, then correct by the zone offset at that moment
  for (let i = 0; i < 2; i++) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t * 1000));
    const g = (k) => Number(f.find((p) => p.type === k).value);
    const local = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute')) / 1000;
    t += Date.UTC(y, m - 1, d) / 1000 - local;
  }
  return t;
}
export function addDays(day, n) { const [y, m, d] = day.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); }

/**
 * Sample one day: replay-search pages ending at 3 points of the day (late night, afternoon, morning), up to `perDay`
 * rated replays spread across them, each log read. Returns {day, replays, teams, counts: {species: teams}, rating_avg,
 * ids, complete} — complete = the day is over (so it never needs re-fetching).
 */
export async function sampleDay(day, { format = TRENDS_FORMAT, perDay = 60, fetchFn = defaultFetch, now = Date.now() / 1000, onProgress = null } = {}) {
  const s = dayStart(day); const e = dayStart(addDays(day, 1));
  const marks = [Math.min(e, now), s + 16 * 3600, s + 8 * 3600].filter((t) => t > s && t <= Math.min(e, now) + 1);
  const seen = new Set(); const rows = [];
  for (const b of marks) {
    let page;
    try { page = await searchReplays({ format, before: b, fetchFn }); } catch (err) { if (err.rateLimited) throw err; continue; }
    const inDay = page.filter((r) => r.uploadtime >= s && r.uploadtime < e && r.rating && !seen.has(r.id));
    // spread: every k-th replay of the page so one page doesn't dominate
    const want = Math.ceil(perDay / marks.length);
    const step = Math.max(1, Math.floor(inDay.length / want));
    for (let i = 0; i < inDay.length && rows.filter((r) => r._m === b).length < want; i += step) { seen.add(inDay[i].id); rows.push({ ...inDay[i], _m: b }); }
  }
  const logs = await pool(rows, 4, (r) => getJson(`${SHOWDOWN_REPLAYS_BASE}/${r.id}.json`, fetchFn), (d, t) => onProgress && onProgress({ day, done: d, total: t }));
  const counts = {}; let teams = 0; let replays = 0; const ratings = []; const ids = [];
  logs.forEach((j, k) => {
    if (!j || j.error || !j.log) return;
    const parsed = parseReplay(j.log);
    if (!parsed) return;
    replays++; ids.push(rows[k].id); ratings.push(rows[k].rating);
    for (const side of ['p1', 'p2']) {
      const team = [...new Set(parsed[side].team.map(baseName))];
      if (team.length < 4) continue;
      teams++;
      for (const sp of team) counts[sp] = (counts[sp] || 0) + 1;
    }
  });
  return { day, format, replays, teams, counts, rating_avg: ratings.length ? Math.round(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null,
    ids, complete: now >= e + 3600, fetched_at: Math.floor(now), tz: TREND_TZ, per_day: perDay };
}

/**
 * Usage % per species per day + rising/falling. days: [{day, teams, counts}] sorted any way.
 * Rising/falling compares the last `window` days with the `window` days before (team-weighted), only species seen
 * on at least `minTeams` teams across both windows.
 */
export function trendTable(days, { window = 3, minTeams = 15 } = {}) {
  const ds = sortBy(days.filter((d) => d && d.teams > 0), (d) => d.day);
  const species = new Set(); for (const d of ds) for (const k of Object.keys(d.counts || {})) species.add(k);
  const series = {};
  for (const sp of species) series[sp] = ds.map((d) => ({ day: d.day, teams: d.teams, n: d.counts[sp] || 0, pct: Math.round(1000 * (d.counts[sp] || 0) / d.teams) / 10, thin: d.teams < THIN_TEAMS }));
  const recent = ds.slice(-window); const prior = ds.slice(-2 * window, -window);
  const agg = (set, sp) => { const t = set.reduce((a, d) => a + d.teams, 0); const n = set.reduce((a, d) => a + (d.counts[sp] || 0), 0); return { t, n, pct: t ? 100 * n / t : 0 }; };
  const moves = [];
  if (prior.length) for (const sp of species) {
    const a = agg(recent, sp); const b = agg(prior, sp);
    if (a.n + b.n < minTeams) continue;
    moves.push({ species: sp, now: Math.round(a.pct * 10) / 10, before: Math.round(b.pct * 10) / 10, change: Math.round((a.pct - b.pct) * 10) / 10, teams_now: a.t, teams_before: b.t });
  }
  const overall = sortBy([...species].map((sp) => { const a = agg(ds, sp); return { species: sp, pct: Math.round(a.pct * 10) / 10, n: a.n }; }), (x) => -x.pct);
  return { days: ds.map((d) => ({ day: d.day, teams: d.teams, replays: d.replays, rating_avg: d.rating_avg ?? null, thin: d.teams < THIN_TEAMS, complete: d.complete !== false })),
    series, overall, rising: sortBy(moves.filter((m) => m.change > 0), (m) => -m.change).slice(0, 10), falling: sortBy(moves.filter((m) => m.change < 0), (m) => m.change).slice(0, 10),
    window: { recent: recent.map((d) => d.day), prior: prior.map((d) => d.day) } };
}
