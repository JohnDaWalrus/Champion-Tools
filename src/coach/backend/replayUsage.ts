// TypeScript port of battle-coach/backend/app/replay_usage.py:
import { formeBase } from '../sim/formes.js';
// usage statistics built from public Pokémon Showdown replays (open team sheets). replay.pokemonshowdown.com
// sends CORS headers, so this runs in the browser. Output has the same compact shape as usage.compact_chaos.

export const REPLAY_BASE = 'https://replay.pokemonshowdown.com';
export const SOURCE_LABEL = 'Showdown replays (open team sheets)';
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

export const REPLAY_SOURCES: Record<string, any> = {
  'champions-vgc-2026-regmd': {
    previousRegulation: 'champions-vgc-2026-regmc',
    formats: [
      { id: 'gen9championsvgc2026regmdbo3', minRating: 1300, pages: 4 },
      { id: 'gen9championsvgc2026regmd', minRating: 1500, pages: 2 },
    ],
  },
  'champions-bss-regmd': {
    previousRegulation: 'champions-bss-regmc',
    formats: [{ id: 'gen9championsbssregmd', minRating: 1200, pages: 3 }],
  },
};

const ROLE_SPREADS: Record<string, Record<string, number>> = {
  atk_spe: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
  spa_spe: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 },
  hp_atk: { hp: 32, atk: 32, def: 0, spa: 0, spd: 2, spe: 0 },
  hp_spa: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 },
  hp_def: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 },
  hp_spd: { hp: 32, atk: 0, def: 2, spa: 0, spd: 32, spe: 0 },
};
const NATURE_ROLE: Record<string, string> = {
  Jolly: 'atk_spe', Hasty: 'atk_spe', Naive: 'atk_spe', Timid: 'spa_spe', Adamant: 'hp_atk',
  Brave: 'hp_atk', Lonely: 'hp_atk', Naughty: 'hp_atk', Modest: 'hp_spa', Quiet: 'hp_spa',
  Mild: 'hp_spa', Rash: 'hp_spa', Bold: 'hp_def', Impish: 'hp_def', Relaxed: 'hp_def', Lax: 'hp_def',
  Calm: 'hp_spd', Careful: 'hp_spd', Sassy: 'hp_spd', Gentle: 'hp_spd',
};

export const toId = (s: any) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Python round(x, n) for non-tie values (exact binary ties are vanishingly rare in this data). */
export const pyRound = (x: number, n: number) => Number(x.toFixed(n));
export function estimatedSpread(nature: string): Record<string, number> { return { ...ROLE_SPREADS[NATURE_ROLE[nature] || 'hp_atk'] }; }
export const MIN_TEAMS_FOR_PRIMARY = 20;

export class RateLimited extends Error {}

/** collections.Counter with most_common() ordering (count desc, ties in insertion order). Keys are strings. */
export class Counter {
  m = new Map<string, number>();
  add(k: string, n = 1) { this.m.set(k, (this.m.get(k) || 0) + n); }
  get(k: string) { return this.m.get(k) || 0; }
  total() { let t = 0; for (const v of this.m.values()) t += v; return t; }
  get size() { return this.m.size; }
  keys() { return [...this.m.keys()]; }
  mostCommon(n?: number): [string, number][] {
    const arr = [...this.m.entries()].map((e, i) => [e, i] as const);
    arr.sort((a, b) => b[0][1] - a[0][1] || a[1] - b[1]);
    const out = arr.map((x) => x[0]);
    return n === undefined ? out : out.slice(0, n);
  }
}
class DefaultCounters { m = new Map<string, Counter>(); get(k: string) { let c = this.m.get(k); if (!c) { c = new Counter(); this.m.set(k, c); } return c; } peek(k: string) { return this.m.get(k); } values() { return [...this.m.values()]; } }

export function parsePacked(packed: string): any[] {
  const out: any[] = [];
  for (const chunk of packed.split(']')) {
    const f = chunk.split('|');
    if (f.length < 6) continue;
    let evs: any = null;
    if (f.length > 6 && f[6]) {
      const parts = f[6].split(',');
      if (parts.length === 6 && parts.every((p) => /^\d+$/.test(p.trim()) || p === '')) evs = Object.fromEntries(STATS.map((s, i) => [s, parseInt(parts[i] || '0', 10)]));
    }
    out.push({ name: f[0], species: f[1] || f[0], item: f[2], ability: f[3], moves: f[4].split(',').filter(Boolean), nature: f[5] || '', evs, gender: f.length > 7 ? f[7] : '' });
  }
  return out;
}

/** Team-preview name for usage keys: strip hidden formes ('Urshifu-*') and Mega formes. */
/** Species a set/usage entry is keyed by: "-*" wildcards and Mega suffixes removed, in-battle formes (Mimikyu-Busted,
 *  Palafin-Hero, Aegislash-Blade, …) mapped back to the base species. */
export function baseSpecies(species: string): string { return formeBase(species.replace(/-\*/g, '').replace(/-Mega(-[XYZ])?$/, '')); }

/** One replay log -> {p1, p2} with player name, registered team, team sheet (or null), brought species, reveals. */
export function parseReplayForUsage(logText: string): any | null {
  const mk = () => ({ name: '', team: [] as string[], sets: null as any, brought: [] as string[], moves: new Map<string, Set<string>>(), items: new Map<string, string>(), abilities: new Map<string, string>(), won: false });
  const sides: Record<string, ReturnType<typeof mk>> = { p1: mk(), p2: mk() };
  const nick = new Map<string, string>();
  let winner: string | null = null;
  const has = (k: string) => k === 'p1' || k === 'p2';
  for (const line of logText.split('\n')) {
    if (!line.startsWith('|')) continue;
    const p = line.split('|');
    const cmd = p.length > 1 ? p[1] : '';
    const s2 = (p[2] || '').slice(0, 2);
    const nk = () => s2 + (p[2] || '').slice(3);
    if (cmd === 'player' && p.length > 3 && has(p[2]) && p[3]) sides[p[2]].name = p[3];
    else if (cmd === 'poke' && p.length > 3 && has(p[2])) sides[p[2]].team.push(p[3].split(',')[0].trim());
    else if (cmd === 'showteam' && p.length > 3 && has(p[2])) sides[p[2]].sets = parsePacked(p.slice(3).join('|'));
    else if ((cmd === 'switch' || cmd === 'drag') && p.length > 3 && has(s2)) {
      const sp = p[3].split(',')[0].trim();
      nick.set(nk(), sp);
      if (!sides[s2].brought.includes(baseSpecies(sp))) sides[s2].brought.push(baseSpecies(sp));
    } else if (cmd === 'move' && p.length > 3 && has(s2)) {
      if (!(p.length > 5 && p.slice(5).join('|').includes('[from]'))) {
        const sp = nick.get(nk());
        if (sp) { const b = baseSpecies(sp); if (!sides[s2].moves.has(b)) sides[s2].moves.set(b, new Set()); sides[s2].moves.get(b)!.add(p[3]); }
      }
    } else if ((cmd === '-item' || cmd === '-enditem') && p.length > 3 && has(s2)) {
      const sp = nick.get(nk());
      if (sp && !p.slice(4).join('|').includes('[from] move:')) { const b = baseSpecies(sp); if (!sides[s2].items.has(b)) sides[s2].items.set(b, p[3]); }
    } else if (cmd === '-mega' && p.length > 4 && has(s2)) {
      const sp = nick.get(nk());
      if (sp) sides[s2].items.set(baseSpecies(sp), p[4]);
    } else if (cmd === '-ability' && p.length > 3 && has(s2)) {
      const sp = nick.get(nk());
      if (sp && !p.slice(4).join('|').includes('[from]')) { const b = baseSpecies(sp); if (!sides[s2].abilities.has(b)) sides[s2].abilities.set(b, p[3]); }
    } else if (cmd === 'win' && p.length > 2) winner = p[2];
  }
  if (!sides.p1.team.length || !sides.p2.team.length) return null;
  for (const s of Object.values(sides)) s.won = winner !== null && s.name === winner;
  return sides;
}

const pySortStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class ReplayUsageBuilder {
  replays = 0; replayIds = new Set<string>(); uploadtimes: number[] = []; ratings: number[] = [];
  teamKeys = new Set<string>(); teams = 0; sheetTeams = 0;
  speciesTeams = new Counter(); mates = new DefaultCounters(); sheetN = new Counter();
  items = new DefaultCounters(); abilities = new DefaultCounters(); moves = new DefaultCounters(); natures = new DefaultCounters();
  fullSets = new DefaultCounters(); evsSeen = new DefaultCounters(); broughtGames = new Counter();
  seenMoves = new DefaultCounters(); seenItems = new DefaultCounters(); seenAbilities = new DefaultCounters(); formats = new Counter();

  add(parsed: any, replayId: string, rating: number | null, uploadtime: number | null, fmt = '') {
    if (this.replayIds.has(replayId)) return;
    this.replayIds.add(replayId);
    this.replays++;
    this.formats.add(fmt);
    if (rating) this.ratings.push(Math.trunc(rating));
    if (uploadtime) this.uploadtimes.push(Math.trunc(uploadtime));
    for (const side of ['p1', 'p2']) {
      const s = parsed[side];
      const team = s.team.map(baseSpecies);
      for (const [sp, mv] of s.moves as Map<string, Set<string>>) { this.broughtGames.add(sp); for (const m of mv) this.seenMoves.get(sp).add(toId(m)); }
      for (const [sp, it] of s.items as Map<string, string>) this.seenItems.get(sp).add(toId(it));
      for (const [sp, ab] of s.abilities as Map<string, string>) this.seenAbilities.get(sp).add(toId(ab));
      const sheetSig = (s.sets || []).map((x: any) => JSON.stringify([toId(x.species), toId(x.item), toId(x.ability), x.nature, x.moves.map(toId).sort(pySortStr)])).sort(pySortStr);
      const key = JSON.stringify([toId(s.name), [...team].sort(pySortStr), sheetSig]);
      if (this.teamKeys.has(key)) continue;
      this.teamKeys.add(key);
      this.teams++;
      for (const sp of team) { this.speciesTeams.add(sp); for (const mate of team) if (mate !== sp) this.mates.get(sp).add(mate); }
      if (!s.sets || !s.sets.length) continue;
      this.sheetTeams++;
      for (const st of s.sets) {
        const sp = baseSpecies(st.species);
        this.sheetN.add(sp);
        const item = toId(st.item), ab = toId(st.ability);
        const mv = st.moves.map(toId).sort(pySortStr);
        this.items.get(sp).add(item || 'nothing');
        if (ab) this.abilities.get(sp).add(ab);
        for (const m of mv) this.moves.get(sp).add(m);
        if (st.nature) this.natures.get(sp).add(st.nature);
        this.fullSets.get(sp).add(JSON.stringify([item, ab, st.nature, mv]));
        if (st.evs && Object.values(st.evs as Record<string, number>).reduce((a, b) => a + b, 0) > 0) this.evsSeen.get(JSON.stringify([sp, st.nature])).add(JSON.stringify(STATS.map((k) => st.evs[k])));
      }
    }
  }

  idsForNames(): Record<string, string[]> {
    const ids: Record<string, Set<string>> = { moves: new Set(), items: new Set(), abilities: new Set(), species: new Set() };
    for (const sp of this.speciesTeams.keys()) ids.species.add(sp);
    for (const [d, k] of [[this.items, 'items'], [this.seenItems, 'items'], [this.abilities, 'abilities'], [this.seenAbilities, 'abilities'], [this.moves, 'moves'], [this.seenMoves, 'moves']] as [DefaultCounters, string][]) {
      for (const c of d.values()) for (const x of c.keys()) if (x && x !== 'nothing') ids[k].add(x);
    }
    return Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, [...v].sort(pySortStr)]));
  }

  build(names: any = null, prevSpecies: any = null, meta: any = null, minTeams = 1): any {
    names = names || {}; prevSpecies = prevSpecies || {};
    const nm = (kind: string, x: string) => {
      if (kind === 'items' && (x === '' || x === 'nothing')) return '';
      return (names[kind] || {})[x] || x;
    };
    const shares = (c: Counter | undefined, total: number, kind: string | null, limit: number) => {
      const rows: any[] = [];
      for (const [k, v] of (c || new Counter()).mostCommon()) {
        if (total <= 0 || v <= 0) continue;
        rows.push([k, kind ? nm(kind, k) : k, pyRound(v / total, 5)]);
        if (rows.length >= limit) break;
      }
      return rows;
    };
    const out: Record<string, any> = {};
    const teams = Math.max(1, this.teams);
    for (const [sp, n] of this.speciesTeams.mostCommon()) {
      if (n < minTeams) continue;
      const sn = this.sheetN.get(sp);
      let items, abilities, moves, setSource;
      if (sn) {
        items = shares(this.items.peek(sp), sn, 'items', 12);
        abilities = shares(this.abilities.peek(sp), sn, 'abilities', 4);
        moves = shares(this.moves.peek(sp), sn, 'moves', 30);
        setSource = 'team sheets';
      } else {
        const g = Math.max(1, this.broughtGames.get(sp));
        items = shares(this.seenItems.peek(sp), Math.max(1, this.seenItems.peek(sp)?.total() || 0), 'items', 12);
        abilities = shares(this.seenAbilities.peek(sp), Math.max(1, this.seenAbilities.peek(sp)?.total() || 0), 'abilities', 4);
        moves = shares(this.seenMoves.peek(sp), g, 'moves', 30);
        setSource = 'revealed in battle (no team sheet)';
      }
      const natC = this.natures.peek(sp);
      const natTotal = natC ? natC.total() : 0;
      const natures = natTotal ? natC!.mostCommon(8).map(([k, v]) => [k, k, pyRound(v / natTotal, 5)]) : [];
      const [spreads, spreadFrom] = this.spreads(sp, natures, prevSpecies[sp] || {});
      const sets = (this.fullSets.peek(sp)?.mostCommon(40) || []).map(([key, c]) => {
        const [item, ab, nat, mv] = JSON.parse(key);
        return { set: { species: sp, item: nm('items', item), ability: nm('abilities', ab), nature: nat, moves: mv.map((m: string) => nm('moves', m)) }, count: c };
      });
      out[sp] = {
        usage: pyRound(n / teams, 6), rawCount: n, abilities, items, moves, natures, spreads, spreadSource: spreadFrom,
        teammates: (this.mates.peek(sp)?.mostCommon(12) || []).map(([m, c]) => [m, m, pyRound(c / n, 5)]),
        teamSheets: sn, setSource, sets,
      };
    }
    const ups = [...this.uploadtimes].sort((a, b) => a - b);
    const payload: any = {
      kind: 'replays', source: SOURCE_LABEL, sourceUrl: REPLAY_BASE, month: null, file: null, metagame: null,
      battles: this.replays, replays: this.replays, teams: this.teams, teamSheets: this.sheetTeams,
      formats: Object.fromEntries(this.formats.m),
      dateRange: ups.length ? [pyIso(ups[0]), pyIso(ups[ups.length - 1])] : null,
      ratingRange: this.ratings.length ? [Math.min(...this.ratings), Math.max(...this.ratings)] : null,
      isFallback: false, fallbackNote: null, fetchedAt: new Date().toISOString(),
      spreadNote: "Team sheets do not show Stat Points: spreads are the previous regulation's Smogon spreads for the same Pokémon and nature where available, otherwise a standard spread for the nature (marked 'estimated').",
      species: out,
    };
    Object.assign(payload, meta || {});
    return payload;
  }

  spreads(sp: string, natures: any[], prev: any): [any[], string] {
    const prevSpreads: any[] = prev.spreads || [];
    let rows: any[] = [];
    let usedPrev = false, usedEst = false, usedSeen = false;
    const natList = natures.length ? natures : (prevSpreads.length ? prevSpreads.slice(0, 3).map((s) => [s[0], s[0], s[2]]) : []);
    for (const [nat, , share] of natList) {
      const seen = this.evsSeen.peek(JSON.stringify([sp, nat]));
      if (seen && seen.size) {
        const tot = seen.total();
        for (const [evs, c] of seen.mostCommon(3)) { const e = JSON.parse(evs); rows.push([nat, Object.fromEntries(STATS.map((s, i) => [s, e[i]])), pyRound(share * c / tot, 5)]); }
        usedSeen = true;
        continue;
      }
      const match = prevSpreads.filter((s) => s[0] === nat).slice(0, 3);
      if (match.length) {
        const tot = match.reduce((a, s) => a + s[2], 0) || 1.0;
        for (const s of match) rows.push([nat, { ...s[1] }, pyRound(share * s[2] / tot, 5)]);
        usedPrev = true;
      } else { rows.push([nat, estimatedSpread(nat), pyRound(share, 5)]); usedEst = true; }
    }
    if (!rows.length) { rows = [['Serious', estimatedSpread(''), 1.0]]; usedEst = true; }
    rows = rows.map((r, i) => [r, i] as const).sort((a, b) => b[0][2] - a[0][2] || a[1] - b[1]).map((x) => x[0]);
    const src: string[] = [];
    if (usedSeen) src.push('team sheets');
    if (usedPrev) src.push('previous-regulation Smogon spreads (matched by nature)');
    if (usedEst) src.push('estimated');
    return [rows.slice(0, 12), src.join(' + ')];
  }
}

/** Python datetime.fromtimestamp(t, utc).isoformat() */
export function pyIso(t: number): string { return new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00'); }

// ------------------------------------------------------------------ network (browser fetch; CORS is allowed)

export interface HttpResp { status: number; text: string; json(): any }
export type HttpGet = (url: string, params?: Record<string, any>) => Promise<HttpResp>;

export const browserGet: HttpGet = async (url, params) => {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  const r = await fetch(u.href, { headers: { Accept: 'application/json' } });
  const text = await r.text();
  return { status: r.status, text, json: () => JSON.parse(text) };
};

function isRateLimited(r: HttpResp): boolean {
  if (r.status === 429) return true;
  if (r.status === 403 || r.status === 503) {
    const t = (r.text || '').slice(0, 2000).toLowerCase();
    return ['rate', 'too many', 'throttl', 'automated', 'blocked', 'cloudflare'].some((k) => t.includes(k));
  }
  return false;
}

/** Highest-rated replays of each format, then their logs. Stops immediately on HTTP 429 / a rate-limit block. */
export async function fetchReplays(get: HttpGet, formats: any[], { maxRequests = 500, delay = 0.4, progress = null as null | ((m: string) => void), sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000)), cancelled = (() => false) as () => boolean } = {}) {
  let requests = 0;
  let rateLimited = false;
  const errors: string[] = [];
  const listed: [string, number | null, number | null, string][] = [];
  const cutoffs: Record<string, number> = {};
  const req = async (url: string, params?: any): Promise<HttpResp | null> => {
    if (requests >= maxRequests || cancelled()) return null;
    if (requests) await sleep(delay);
    requests++;
    const r = await get(url, params);
    if (isRateLimited(r)) throw new RateLimited(`${url} -> HTTP ${r.status}`);
    return r;
  };
  const out: [string, number | null, number | null, string, string][] = [];
  try {
    for (const f of formats) {
      cutoffs[f.id] = Math.trunc(f.minRating || 0);
      let seenHere = 0;
      const first = Math.trunc(f.startPage || 1);
      for (let page = first; page < first + Math.trunc(f.pages || 4); page++) {
        const r = await req(`${REPLAY_BASE}/search.json`, { format: f.id, sort: 'rating', page });
        if (r === null) break;
        if (r.status !== 200) { errors.push(`search ${f.id} page ${page}: HTTP ${r.status}`); break; }
        const rows = r.json() || [];
        let stop = false;
        for (const row of rows.slice(0, 50)) {
          const rt = row.rating;
          if (rt !== null && rt !== undefined && rt < cutoffs[f.id]) { stop = true; break; }
          if (rt === null || rt === undefined) continue;
          listed.push([row.id, rt, row.uploadtime ?? null, f.id]);
          seenHere++;
        }
        if (stop || rows.length < 51) break;
      }
      progress?.(`${f.id}: ${seenHere} replays rated >= ${cutoffs[f.id]}`);
    }
    for (const [rid, rt, up, fmt] of listed) {
      const r = await req(`${REPLAY_BASE}/${rid}.json`);
      if (r === null) { errors.push(cancelled() ? 'cancelled before all listed replays were read' : 'request cap reached before all listed replays were read'); break; }
      if (r.status !== 200) { errors.push(`${rid}: HTTP ${r.status}`); continue; }
      let d: any;
      try { d = r.json(); } catch { errors.push(`${rid}: not JSON`); continue; }
      out.push([rid, rt, d.uploadtime || up, fmt, d.log || '']);
      if (progress && out.length % 25 === 0) progress(`read ${out.length}/${listed.length} logs (${requests} requests)`);
    }
  } catch (e: any) {
    if (!(e instanceof RateLimited)) throw e;
    rateLimited = true;
    errors.push(`Stopped: rate limited (${e.message}). Using the ${out.length} replays read so far.`);
  }
  return { replays: out, requests, rateLimited, cutoffs, errors, listed: listed.length };
}

export function buildFromLogs(regId: string, logs: [string, number | null, number | null, string, string][], names: any, prevSpecies: any, fetchMeta: any = null) {
  const b = new ReplayUsageBuilder();
  let skipped = 0;
  for (const [rid, rt, up, fmt, text] of logs) {
    const parsed = parseReplayForUsage(text);
    if (parsed === null) { skipped++; continue; }
    b.add(parsed, rid, rt, up, fmt);
  }
  return b.build(names, prevSpecies, { regulationId: regId, skippedReplays: skipped, ...(fetchMeta || {}) });
}

export async function namesFor(logs: [string, number | null, number | null, string, string][], regId: string, sim: { post: (p: string, b: any) => Promise<any> }) {
  const b = new ReplayUsageBuilder();
  for (const [rid, rt, up, fmt, text] of logs) { const p = parseReplayForUsage(text); if (p) b.add(p, rid, rt, up, fmt); }
  try { return await sim.post('/dex/names', { regulationId: regId, ...b.idsForNames() }); } catch { return null; } // names are cosmetic
}

export async function buildReplayUsage(regId: string, sim: any, get: HttpGet, prevSpecies: any, opts: { maxRequests?: number; delay?: number; progress?: (m: string) => void; cancelled?: () => boolean } = {}) {
  const cfg = REPLAY_SOURCES[regId];
  if (!cfg) throw new Error(`No replay source configured for ${regId}`);
  const fr = await fetchReplays(get, cfg.formats, { maxRequests: opts.maxRequests ?? 500, delay: opts.delay ?? 0.4, progress: opts.progress || null, cancelled: opts.cancelled });
  if (!fr.replays.length) throw new Error('No replays could be read. ' + fr.errors.slice(-3).join('; '));
  const names = await namesFor(fr.replays, regId, sim);
  const meta = { ratingCutoff: fr.cutoffs, requests: fr.requests, rateLimited: fr.rateLimited, listedReplays: fr.listed, fetchErrors: fr.errors.slice(-10), previousRegulationSpreads: cfg.previousRegulation };
  return buildFromLogs(regId, fr.replays, names, prevSpecies, meta);
}
