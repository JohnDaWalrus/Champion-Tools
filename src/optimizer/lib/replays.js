// Port of backend/data/replays.py (+ the replay part of sync.py): ladder usage from public Showdown replays, in the browser.
import { STAT_KEYS, toId, pyRound, sortBy } from './util.js';

export const ROLE_SPREADS = {
  atk_spe: { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 },
  spa_spe: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 },
  hp_atk: { hp: 32, atk: 32, def: 0, spa: 0, spd: 2, spe: 0 },
  hp_spa: { hp: 32, atk: 0, def: 0, spa: 32, spd: 2, spe: 0 },
  hp_def: { hp: 32, atk: 0, def: 32, spa: 0, spd: 2, spe: 0 },
  hp_spd: { hp: 32, atk: 0, def: 2, spa: 0, spd: 32, spe: 0 },
};
export const NATURE_ROLE = { Jolly: 'atk_spe', Hasty: 'atk_spe', Naive: 'atk_spe', Timid: 'spa_spe', Adamant: 'hp_atk', Brave: 'hp_atk', Lonely: 'hp_atk',
  Naughty: 'hp_atk', Modest: 'hp_spa', Quiet: 'hp_spa', Mild: 'hp_spa', Rash: 'hp_spa', Bold: 'hp_def', Impish: 'hp_def', Relaxed: 'hp_def', Lax: 'hp_def',
  Calm: 'hp_spd', Careful: 'hp_spd', Sassy: 'hp_spd', Gentle: 'hp_spd' };

export function estimatedSpread(nature, bs = {}) {
  let role = NATURE_ROLE[nature];
  if (!role) role = (bs.atk || 0) >= (bs.spa || 0) ? 'hp_atk' : 'hp_spa';
  return { ...ROLE_SPREADS[role] };
}
export function guessNature(bs = {}) {
  const physical = (bs.atk || 0) >= (bs.spa || 0);
  const fast = (bs.spe || 0) >= 90;
  if ((bs.atk || 0) < 80 && (bs.spa || 0) < 80) return (bs.def || 0) >= (bs.spd || 0) ? 'Bold' : 'Calm';
  return fast ? (physical ? 'Jolly' : 'Timid') : (physical ? 'Adamant' : 'Modest');
}
function statPointsOf(spreads) {
  const sp = Object.fromEntries(STAT_KEYS.map((k) => [k, []]));
  for (const s of spreads) for (const k of STAT_KEYS) {
    const v = s.sp[k] || 0;
    const row = sp[k].find((r) => r.value === v);
    if (row) row.pct = pyRound(row.pct + s.pct, 1); else sp[k].push({ value: v, pct: pyRound(s.pct, 1) });
  }
  return sp;
}
export function fillSpreads(entry, bs) {
  if (entry.spreads && entry.spreads.length) return;
  let natures = (entry.natures || []).map((n) => n.name).slice(0, 3);
  if (!natures.length) natures = [guessNature(bs || {})];
  entry.spreads = natures.map((n) => ({ nature: n, sp: estimatedSpread(n, bs || {}), pct: (entry.natures || []).find((x) => x.name === n)?.pct ?? 100.0, from: 'estimated' }));
  entry.spreads_estimated = true;
  entry.stat_points = statPointsOf(entry.spreads);
}

export function parsePacked(packed) {
  const out = [];
  for (const chunk of packed.split(']')) {
    const f = chunk.split('|');
    if (f.length < 6) continue;
    out.push({ species: f[1] || f[0], item: f[2], ability: f[3], moves: f[4].split(',').filter(Boolean), nature: f[5] || '' });
  }
  return out;
}

export function parseReplay(log) {
  const mk = () => ({ name: '', team: [], sets: null, brought: [], leads: [], moves: new Map(), items: new Map(), abilities: new Map() });
  const sides = { p1: mk(), p2: mk() };
  const nick = {};
  let winner = null; let started = false;
  for (const line of log.split('\n')) {
    if (!line.startsWith('|')) continue;
    const p = line.split('|');
    const cmd = p.length > 1 ? p[1] : '';
    const sideOf = () => (p[2] || '').slice(0, 2);
    const nk = () => (p[2] || '').slice(0, 2) + (p[2] || '').slice(3);
    if (cmd === 'player' && p.length > 3 && sides[p[2]] && p[3]) sides[p[2]].name = p[3];
    else if (cmd === 'poke' && p.length > 3 && sides[p[2]]) sides[p[2]].team.push(p[3].split(',')[0].trim());
    else if (cmd === 'showteam' && p.length > 3 && sides[p[2]]) sides[p[2]].sets = parsePacked(p.slice(3).join('|'));
    else if (cmd === 'turn') started = true;
    else if (['switch', 'drag', 'replace'].includes(cmd) && p.length > 3) {
      const s = sides[sideOf()]; if (!s) continue;
      const species = p[3].split(',')[0].trim();
      nick[nk()] = species;
      if (!s.brought.includes(species)) s.brought.push(species);
      if (!started && cmd === 'switch' && !s.leads.includes(species)) s.leads.push(species);
    } else if (cmd === 'detailschange' && p.length > 3) nick[nk()] = p[3].split(',')[0].trim();
    else if (cmd === 'move' && p.length > 3) {
      const s = sides[sideOf()];
      if (s && !(p.length > 5 && p[5].includes('[from]'))) {
        const sp = nick[nk()];
        if (sp) { if (!s.moves.has(sp)) s.moves.set(sp, new Set()); s.moves.get(sp).add(toId(p[3])); }
      }
    } else if (cmd === '-mega' && p.length > 4) {
      const s = sides[sideOf()]; const sp = nick[nk()] ?? p[3];
      if (s) s.items.set(sp, toId(p[4]));
    } else if ((cmd === '-enditem' || cmd === '-item') && p.length > 3) {
      const s = sides[sideOf()]; const sp = nick[nk()];
      if (s && sp && !p.slice(4).join('|').includes('[from] move:') && !s.items.has(sp)) s.items.set(sp, toId(p[3]));
    } else if (cmd === '-ability' && p.length > 3) {
      const s = sides[sideOf()]; const sp = nick[nk()];
      if (s && sp && !p.slice(4).join('|').includes('[from]') && !s.abilities.has(sp)) s.abilities.set(sp, toId(p[3]));
    } else if (cmd === 'win' && p.length > 2) winner = p[2];
  }
  if (!sides.p1.team.length || !sides.p2.team.length) return null;
  for (const s of ['p1', 'p2']) sides[s].won = winner !== null && sides[s].name === winner;
  return sides;
}

const baseName = (s) => s.replace('-*', '').replace(/-Mega(-[XYZ])?$/, '');

class Counter extends Map {
  inc(k, n = 1) { this.set(k, (this.get(k) || 0) + n); }
  g(k) { return this.get(k) || 0; }
  total() { let t = 0; for (const v of this.values()) t += v; return t; }
  mostCommon(n = Infinity) { return sortBy([...this.entries()], (kv) => -kv[1]).slice(0, n); }
  plus(o) { const c = new Counter(this); for (const [k, v] of o) c.inc(k, v); return c; }
}
const dc = () => { const m = new Map(); m.at = (k) => { if (!m.has(k)) m.set(k, new Counter()); return m.get(k); }; return m; };

export class ReplayStats {
  constructor() {
    this.teams = 0; this.teamsByKey = new Set(); this.species_teams = new Counter(); this.mates = dc(); this.brought = new Counter(); this.brought_games = new Counter();
    this.leads = new Counter(); this.games = new Counter(); this.wins = new Counter(); this.set_n = new Counter();
    this.set_items = dc(); this.set_abilities = dc(); this.set_moves = dc(); this.set_natures = dc();
    this.seen_moves = dc(); this.seen_items = dc(); this.seen_abilities = dc(); this.sample_teams = []; this.replays = 0; this.ratings = [];
  }
  add(parsed, rating, replayId) {
    this.replays++;
    if (rating) this.ratings.push(rating);
    for (const side of ['p1', 'p2']) {
      const s = parsed[side];
      const team = s.team.map(baseName);
      const key = toId(s.name) + '|' + [...team].sort().join(',');
      const newTeam = !this.teamsByKey.has(key);
      this.teamsByKey.add(key);
      for (const sp of team) { this.games.inc(sp); if (s.won) this.wins.inc(sp); }
      for (const sp of s.brought) this.brought.inc(baseName(sp));
      for (const sp of s.leads) this.leads.inc(baseName(sp));
      for (const [sp, moves] of s.moves) { const b = baseName(sp); this.brought_games.inc(b); for (const m of moves) this.seen_moves.at(b).inc(m); }
      for (const [sp, it] of s.items) this.seen_items.at(baseName(sp)).inc(it);
      for (const [sp, ab] of s.abilities) this.seen_abilities.at(baseName(sp)).inc(ab);
      if (!newTeam) continue;
      this.teams++;
      for (const sp of team) { this.species_teams.inc(sp); for (const mate of team) if (mate !== sp) this.mates.at(sp).inc(mate); }
      if (s.sets) {
        const full = [];
        for (const st of s.sets) {
          const sp = baseName(st.species);
          this.set_n.inc(sp);
          if (st.item) this.set_items.at(sp).inc(toId(st.item));
          if (st.ability) this.set_abilities.at(sp).inc(toId(st.ability));
          for (const m of st.moves) this.set_moves.at(sp).inc(toId(m));
          if (st.nature) this.set_natures.at(sp).inc(st.nature);
          full.push({ ...st, species: sp });
        }
        this.sample_teams.push({ player: s.name, rating, won: s.won, replay: replayId, pokemon: full });
      }
    }
  }
  build(names, pokedex, spreadSource, source) {
    const itemN = names.items || {}; const abilN = names.abilities || {}; const moveN = names.moves || {};
    const plist = (counter, total, nm, limit = 40) => {
      const out = [];
      for (const [k, v] of counter.mostCommon()) {
        if (total <= 0 || v <= 0) continue;
        out.push({ id: toId(k), name: nm[toId(k)] ?? k, pct: pyRound(100.0 * v / total, 2) });
        if (out.length >= limit) break;
      }
      return out;
    };
    const spreadEntries = (spreadSource || {}).entries || {};
    const entries = {};
    const teams = Math.max(1, this.teams);
    const C = (m, k) => m.get(k) || new Counter();
    for (const [sp, n] of this.species_teams) {
      const sid = toId(sp);
      const de = pokedex[sid] || {};
      const sn = this.set_n.g(sp);
      const items = sn >= 3 ? plist(C(this.set_items, sp), sn, itemN) : plist(C(this.set_items, sp).plus(C(this.seen_items, sp)), sn + C(this.seen_items, sp).total(), itemN);
      const abilities = sn ? plist(C(this.set_abilities, sp), sn, abilN) : plist(C(this.seen_abilities, sp), C(this.seen_abilities, sp).total(), abilN);
      const moves = sn >= 3 ? plist(C(this.set_moves, sp), sn, moveN, 60) : plist(C(this.set_moves, sp).plus(C(this.seen_moves, sp)), sn + this.brought_games.g(sp), moveN, 60);
      const natures = plist(C(this.set_natures, sp), sn, {}, 12).map((x) => ({ name: x.name, pct: x.pct }));
      let spreads = [];
      const prev = spreadEntries[sid] || {};
      const natureNames = natures.length ? natures.map((x) => x.name) : (prev.natures || []).slice(0, 3).map((x) => x.name);
      for (const nat of natureNames.slice(0, 4)) {
        const match = (prev.spreads || []).filter((s) => s.nature === nat);
        const npct = natures.find((x) => x.name === nat)?.pct;
        if (match.length) spreads.push({ nature: nat, sp: { ...match[0].sp }, pct: npct ?? match[0].pct, from: `${(spreadSource || {}).reg_name || 'previous regulation'} Smogon data` });
        else spreads.push({ nature: nat, sp: estimatedSpread(nat, de.baseStats || {}), pct: npct ?? 1.0, from: 'estimated' });
      }
      if (!spreads.length && (prev.spreads || []).length) spreads = prev.spreads.slice(0, 6).map((s) => ({ ...s, from: 'previous regulation' }));
      const mates = C(this.mates, sp).mostCommon(24).map(([m, c]) => ({ id: toId(m), name: m, pct: pyRound(100.0 * c / n, 2) }));
      entries[sid] = { species_id: sid, name: de.name ?? sp, usage_pct: pyRound(100.0 * n / teams, 3), raw_count: n, abilities, items, moves, natures, spreads,
        spreads_estimated: !spreads.some((s) => (s.from || '').endsWith('Smogon data')), stat_points: statPointsOf(spreads), teammates: mates, counters: [],
        brought_pct: pyRound(100.0 * this.brought.g(sp) / Math.max(1, this.games.g(sp)), 1), lead_pct: pyRound(100.0 * this.leads.g(sp) / Math.max(1, this.games.g(sp)), 1),
        win_pct: pyRound(100.0 * this.wins.g(sp) / Math.max(1, this.games.g(sp)), 1), sets_seen: sn };
      fillSpreads(entries[sid], de.baseStats || {});
    }
    const samples = sortBy(this.sample_teams, (x) => -(x.rating || 0)).map((t) => ({ ...t, pokemon: t.pokemon.map((st) => {
      const sid = toId(st.species); const nat = st.nature || 'Serious'; const prev = spreadEntries[sid] || {};
      const match = (prev.spreads || []).filter((s) => s.nature === nat);
      return { species: (pokedex[sid] || {}).name ?? st.species, item: itemN[toId(st.item)] ?? st.item, ability: abilN[toId(st.ability)] ?? st.ability, nature: nat,
        moves: st.moves.map((m) => moveN[toId(m)] ?? m).slice(0, 4), sp: match.length ? { ...match[0].sp } : estimatedSpread(nat, (pokedex[sid] || {}).baseStats || {}) };
    }) }));
    return { ...source, metagame: source.metagame ?? null, cutoff: null, battles: this.replays, teams: this.teams,
      rating_range: this.ratings.length ? [Math.min(...this.ratings), Math.max(...this.ratings)] : null, entries, sample_teams: samples.slice(0, 60) };
  }
}

/** Read the highest-rated public replays of each format (browser fetch; replay.pokemonshowdown.com allows CORS). */
export async function fetchReplayUsage(base, formats, maxPerFormat, concurrency, progress = null, fetchFn = fetch) {
  const stats = new ReplayStats();
  const summary = { formats: {} };
  let newest = 0; let oldest = null;
  for (const f of formats) {
    let ids = [];
    for (let page = 1; page <= (f.pages || 4); page++) {
      const r = await fetchFn(`${base}/search.json?format=${encodeURIComponent(f.id)}&sort=rating&page=${page}`);
      if (!r.ok) throw new Error(`replay search ${f.id}: HTTP ${r.status}`);
      const rows = (await r.json()) || [];
      for (const row of rows.slice(0, 50)) {
        ids.push([row.id, row.rating ?? null]);
        newest = Math.max(newest, Math.trunc(row.uploadtime || 0));
        oldest = Math.min(oldest || 1e12, Math.trunc(row.uploadtime || 1e12));
      }
      if (rows.length < 51 || ids.length >= maxPerFormat) break;
    }
    ids = ids.slice(0, maxPerFormat);
    let ok = 0; let next = 0;
    const lane = async () => {
      while (next < ids.length) {
        const [rid, rating] = ids[next++];
        try {
          const r = await fetchFn(`${base}/${rid}.json`);
          if (r.ok) { const parsed = parseReplay(((await r.json()) || {}).log || ''); if (parsed) { stats.add(parsed, rating, rid); ok++; } }
        } catch (e) { /* skip */ }
        if (progress) progress();
      }
    };
    await Promise.all(Array.from({ length: concurrency }, lane));
    summary.formats[f.id] = { replays: ok, listed: ids.length };
  }
  summary.newest_upload = newest || null;
  summary.oldest_upload = oldest;
  return [stats, summary];
}
