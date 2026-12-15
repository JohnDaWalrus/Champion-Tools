// TypeScript port of battle-coach/backend/app/replay_import.py.
// Import a Pokémon Showdown replay (URL or raw protocol log) as a battle session.
// Reconstructs both teams (full sets from |showteam| open team sheets when present, else species + reveals with the
// rest filled from the belief model and marked unknown), brought Pokémon and leads, and per turn: switches, HP, faints,
// status, boosts, weather/terrain/Trick Room/Gravity, screens/Tailwind/hazards, a few volatiles, item use, Mega, reveals.
// Each turn becomes a normal history entry made of patch / reveal / note events.
import * as belief from './belief';
import { REPLAY_BASE, baseSpecies, estimatedSpread, parsePacked, toId, type HttpGet } from './replayUsage';
import { StateError, applyOp, createState, reveal } from './stateOps';
import type { Sim } from './simClient';

const REPLAY_URL = /^(?:https?:\/\/)?replay\.pokemonshowdown\.com\/(?:[a-z0-9]+\/)?([a-z0-9]+-\d+(?:-[a-z0-9]+pw)?)(?:\.json|\.log)?\/?(?:[?#].*)?$/i;
const BARE_ID = /^[a-z0-9]+-\d+(?:-[a-z0-9]+pw)?$/i;
const IDENT = /^(p[12])([abc]?): (.+)$/;
export const WEATHER_MAP: Record<string, string> = { raindance: 'rain', sunnyday: 'sun', sandstorm: 'sand', snow: 'snow', snowscape: 'snow', hail: 'snow',
  desolateland: 'harshsun', primordialsea: 'heavyrain', deltastream: 'strongwinds' };
export const TERRAIN_MAP: Record<string, string> = { electricterrain: 'electric', grassyterrain: 'grassy', mistyterrain: 'misty', psychicterrain: 'psychic' };
export const SIDE_COND: Record<string, [string, number | null]> = { tailwind: ['tailwind', 4], reflect: ['reflect', 5], lightscreen: ['lightScreen', 5], auroraveil: ['auroraVeil', 5],
  safeguard: ['safeguard', 5], mist: ['mist', 5], spikes: ['spikes', null], toxicspikes: ['toxicSpikes', null], stealthrock: ['stealthRock', null], stickyweb: ['stickyWeb', null] };
export const TIMED_SIDE = ['tailwind', 'reflect', 'lightScreen', 'auroraVeil', 'safeguard', 'mist'];

export class ImportError_ extends StateError {}

const isDigits = (s: string) => /^\d+$/.test(s);
/** Python's round() for one argument: round half to even. */
export function pyRoundInt(x: number): number {
  const f = Math.floor(x); const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
const strip = (s: string) => s.trim();
const keyOf = (side: string, i: number) => `${side}#${i}`;
const smKey = (sm: [number, number]) => `${sm[0]},${sm[1]}`;

// ------------------------------------------------------------------ fetching

export function replayIdFrom(url: string): string {
  const u = (url || '').trim();
  const m = REPLAY_URL.exec(u);
  if (m) return m[1].toLowerCase();
  if (BARE_ID.test(u)) return u.toLowerCase();
  throw new ImportError_('Not a Pokémon Showdown replay link (expected https://replay.pokemonshowdown.com/<format>-<number>).');
}

export async function fetchReplay(url: string, get: HttpGet): Promise<any> {
  const rid = replayIdFrom(url);
  let r;
  try { r = await get(`${REPLAY_BASE}/${rid}.json`); } catch (e: any) {
    throw new ImportError_(`Could not reach replay.pokemonshowdown.com (${e.message || e}). Check your connection, or paste the log instead.`);
  }
  if (r.status === 404) throw new ImportError_(`Replay ${rid} was not found (it may be private or deleted).`);
  if (r.status === 429) throw new ImportError_('replay.pokemonshowdown.com is rate limiting requests right now; paste the log instead or try later.');
  if (r.status !== 200) throw new ImportError_(`Could not download replay ${rid} (HTTP ${r.status}).`);
  const d = r.json();
  if (!d.log) throw new ImportError_(`Replay ${rid} has no battle log.`);
  return { id: rid, log: d.log, formatid: d.formatid ?? null, players: d.players ?? null, uploadtime: d.uploadtime ?? null, rating: d.rating ?? null, url: `${REPLAY_BASE}/${rid}` };
}

// ------------------------------------------------------------------ protocol parsing

function ident(tok: string): [string, string, string] | null {
  const m = IDENT.exec(tok || '');
  return m ? [m[1], m[2], m[3]] : null;
}

export function parseProtocol(log: string): any {
  const lines = (log || '').replace(/\r\n/g, '\n').split('\n').map((ln) => ln.replace(/\r+$/, ''));
  const out: any = { gametype: null, tier: null, players: { p1: '', p2: '' }, ratings: {}, poke: { p1: [], p2: [] }, showteam: { p1: null, p2: null }, pre: [], turns: [], winner: null, tie: false };
  let cur: string[] = out.pre;
  for (const ln of lines) {
    if (!ln.startsWith('|')) continue;
    const p = ln.split('|');
    const cmd = p.length > 1 ? p[1] : '';
    if (cmd === 'gametype' && p.length > 2) out.gametype = p[2];
    else if (cmd === 'tier' && p.length > 2) out.tier = p[2];
    else if (cmd === 'player' && p.length > 3 && (p[2] === 'p1' || p[2] === 'p2') && p[3]) {
      out.players[p[2]] = p[3];
      if (p.length > 5 && isDigits(p[5].trim())) out.ratings[p[2]] = parseInt(p[5], 10);
    } else if (cmd === 'poke' && p.length > 3 && (p[2] === 'p1' || p[2] === 'p2')) out.poke[p[2]].push(p[3].split(',')[0].trim());
    else if (cmd === 'showteam' && p.length > 3 && (p[2] === 'p1' || p[2] === 'p2')) out.showteam[p[2]] = parsePacked(p.slice(3).join('|'));
    else if (cmd === 'turn' && p.length > 2) {
      cur = [];
      out.turns.push({ turn: isDigits(p[2]) ? parseInt(p[2], 10) : out.turns.length + 1, lines: cur });
    } else if (cmd === 'win' && p.length > 2) { out.winner = p[2]; cur.push(ln); }
    else if (cmd === 'tie') { out.tie = true; cur.push(ln); }
    else cur.push(ln);
  }
  if (out.turns.length) {
    const last = out.turns[out.turns.length - 1];
    const active = last.lines.some((l: string) => (l.split('|').length - 1) > 1 && ['move', 'switch', 'drag', '-damage', 'faint', 'win', 'cant'].includes(l.split('|')[1]));
    if (!active) out.openTurn = out.turns.pop().turn;
  }
  if (!out.poke.p1.length && !out.showteam.p1) throw new ImportError_("This doesn't look like a Showdown battle log (no |poke| team preview lines found).");
  return out;
}

export function regulationFor(parsed: any, formatid: string | null, override: string | null, regs: { regulations: any[] }, getRegulation: (id?: string | null) => any): any {
  if (override) return getRegulation(override);
  const fid = toId(formatid || parsed.tier || '');
  for (const cand of [fid, fid.replace(/bo3$/, '')]) for (const r of regs.regulations) if (r.showdownFormat === cand) return r;
  throw new ImportError_(`Format '${parsed.tier || formatid}' is not one of this app's regulations; pass regulationId to import it anyway.`);
}

// ------------------------------------------------------------------ reconstruction

function speciesMatch(teamSpecies: string, seen: string): boolean {
  const a = toId(baseSpecies(teamSpecies)); const b = toId(baseSpecies(seen));
  if (a === b) return true;
  if (teamSpecies.endsWith('-*')) return b.startsWith(toId(teamSpecies.slice(0, -2)));
  return false;
}

/** First pass: nicknames, formes, brought order, leads and every reveal per side/team index. */
export class Scan {
  teams: Record<string, string[]>;
  nick = new Map<string, number>(); // `${side}\u0000${nick}` -> team index
  forme = new Map<string, string>(); // keyOf(side,i)
  brought: Record<string, number[]> = { p1: [], p2: [] };
  leads: Record<string, [string, number][]> = { p1: [], p2: [] };
  moves = new Map<string, string[]>();
  items = new Map<string, string>();
  abilities = new Map<string, string>();
  warnings: string[] = [];

  constructor(parsed: any, teams: Record<string, string[]>) {
    this.teams = teams;
    for (const ln of parsed.pre) this.line(ln, true);
    for (const t of parsed.turns) for (const ln of t.lines) this.line(ln, false);
  }

  who(tok: string, details: string | null = null): [string, number] | null {
    const idt = ident(tok);
    if (!idt) return null;
    const [side, , nick] = idt;
    const key = side + '\u0000' + nick;
    if (this.nick.has(key)) return [side, this.nick.get(key)!];
    if (details === null || details === undefined) return null;
    const sp = details.split(',')[0].trim();
    const taken = new Set<number>();
    for (const [k, j] of this.nick) if (k.split('\u0000')[0] === side) taken.add(j);
    const team = this.teams[side];
    for (let i = 0; i < team.length; i++) {
      if (!taken.has(i) && speciesMatch(team[i], sp)) { this.nick.set(key, i); return [side, i]; }
    }
    this.warnings.push(`${tok}: ${sp} is not on ${side}'s team preview`);
    return null;
  }

  movesOf(w: [string, number]) { const k = keyOf(w[0], w[1]); if (!this.moves.has(k)) this.moves.set(k, []); return this.moves.get(k)!; }

  line(ln: string, pre: boolean) {
    const p = ln.split('|');
    if (p.length < 3) return;
    const cmd = p[1];
    if ((cmd === 'switch' || cmd === 'drag') && p.length > 3) {
      const w = this.who(p[2], p[3]);
      if (!w) return;
      const [side, i] = w;
      const k = keyOf(side, i);
      if (!this.forme.has(k)) this.forme.set(k, p[3].split(',')[0].trim().replace(/-Mega(-[XYZ])?$/, ''));
      if (!this.brought[side].includes(i)) this.brought[side].push(i);
      const idt = ident(p[2])!;
      if (pre && cmd === 'switch') this.leads[side].push([idt[1] || 'a', i]);
    } else if (cmd === 'replace') {
      this.warnings.push('Illusion (|replace|) is not reconstructed; check the Zoroark line manually.');
    } else if (cmd === 'move' && p.length > 3) {
      const w = this.who(p[2]);
      if (w && !p.slice(4).join('|').includes('[from]') && toId(p[3]) !== 'struggle' && !this.movesOf(w).includes(p[3])) this.movesOf(w).push(p[3]);
    } else if (cmd === '-mega' && p.length > 4) {
      const w = this.who(p[2]);
      if (w) this.items.set(keyOf(w[0], w[1]), p[4]);
    } else if ((cmd === '-enditem' || cmd === '-item') && p.length > 3) {
      const w = this.who(p[2]);
      const rest = p.slice(4).join('|');
      if (w && !(cmd === '-item' && /\[from\] move: (Trick|Switcheroo|Thief|Covet|Bestow)/.test(rest))) {
        const k = keyOf(w[0], w[1]); if (!this.items.has(k)) this.items.set(k, p[3]);
      }
    } else if (cmd === '-ability' && p.length > 3) {
      const w = this.who(p[2]);
      if (w && !p.slice(4).join('|').includes('[from]')) { const k = keyOf(w[0], w[1]); if (!this.abilities.has(k)) this.abilities.set(k, p[3]); }
    }
    if (cmd !== '-item' && cmd !== '-enditem') {
      const rest = p.slice(2).join('|');
      const mIt = /\[from\] item: ([^|]+)/.exec(rest);
      const mAb = /\[from\] ability: ([^|]+)/.exec(rest);
      const mOf = /\[of\] (p[12][abc]?: [^|]+)/.exec(rest);
      if (mIt) {
        const w = cmd !== '-damage' || !mOf ? this.who(p[2]) : this.who(mOf[1]);
        if (w) { const k = keyOf(w[0], w[1]); if (!this.items.has(k)) this.items.set(k, mIt[1].trim()); }
      }
      if (mAb) {
        const w = mOf ? this.who(mOf[1]) : this.who(p[2]);
        if (w) { const k = keyOf(w[0], w[1]); if (!this.abilities.has(k)) this.abilities.set(k, mAb[1].trim()); }
      }
    }
  }
}

async function resolveNames(sim: Sim, regId: string, packed: any[]): Promise<any> {
  const req: any = { regulationId: regId, species: [], moves: [], items: [], abilities: [] };
  for (const st of packed) { req.species.push(st.species); req.items.push(st.item); req.abilities.push(st.ability); req.moves.push(...st.moves); }
  try { return await sim.post('/dex/names', req); } catch { return {}; }
}

function spreadFor(usageRow: any, nature: string): [Record<string, number>, string] {
  for (const r of (usageRow || {}).spreads || []) if (r[0] === nature) return [{ ...r[1] }, 'usage spread for this nature'];
  return [estimatedSpread(nature), 'standard spread for the nature (estimated)'];
}

const sumVals = (o: Record<string, number>) => Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/** Returns [sets per side, known flags per side, hadTeamSheet per side]. */
export async function buildTeams(parsed: any, reg: any, sim: Sim, usageTbl: Record<string, any>, scan: Scan | null, speciesInfo: Record<string, any>, warnings: string[]) {
  const sets: Record<string, any[]> = {}; const knowns: Record<string, any[]> = {}; const sheet: Record<string, boolean> = {};
  for (const side of ['p1', 'p2']) {
    const packed = parsed.showteam[side];
    const out: any[] = []; const kn: any[] = [];
    if (packed && packed.length) {
      sheet[side] = true;
      const names = await resolveNames(sim, reg.id, packed);
      const est: string[] = [];
      for (const st of packed) {
        const sp = (names.species || {})[st.species] || st.species;
        const nature = st.nature || 'Serious';
        let spread: Record<string, number>; let how: string;
        if (st.evs && sumVals(st.evs) > 0) { spread = { ...st.evs }; how = 'team sheet'; } else { [spread, how] = spreadFor(usageTbl[sp], nature); est.push(sp); }
        out.push({ species: sp, name: '', item: (names.items || {})[st.item] || st.item || '', ability: (names.abilities || {})[st.ability] || st.ability,
          nature, moves: st.moves.map((m: string) => (names.moves || {})[m] || m).slice(0, 4), sp: spread, level: 50, gender: st.gender || '', spSource: how });
        kn.push({ moves: [...out[out.length - 1].moves], item: true, ability: true, spread: how === 'team sheet' });
      }
      if (est.length) warnings.push(`${side}: Stat Points are not shown on team sheets; spreads for ${est.join(', ')} are estimates (usage spread matched by nature).`);
    } else {
      sheet[side] = false;
      const filled: string[] = [];
      const team: string[] = parsed.poke[side];
      for (let i = 0; i < team.length; i++) {
        const ts = team[i];
        let sp = scan ? scan.forme.get(keyOf(side, i)) : undefined;
        sp = sp || ts.replace(/-\*/g, '');
        const info = speciesInfo[sp];
        if (info === undefined) warnings.push(`${side}: ${sp} is not a legal Pokémon in ${reg.name}; it is imported as-is.`);
        const revMoves = [...((scan ? scan.moves.get(keyOf(side, i)) : null) || [])].slice(0, 4);
        const revItem = scan ? scan.items.get(keyOf(side, i)) : undefined;
        const revAb = scan ? scan.abilities.get(keyOf(side, i)) : undefined;
        const known = { moves: revMoves, item: revItem !== undefined, ability: revAb !== undefined, spread: false };
        const entered = { species: sp, item: revItem || '', ability: revAb || '', moves: revMoves };
        let legal: string[] | null = null;
        const u = usageTbl[sp];
        if (!u) {
          try { legal = (await sim.get('/dex/moves', { reg: reg.id, species: sp })).map((m: any) => m.name); } catch { legal = []; }
        }
        let top: any;
        try {
          const b = belief.buildCandidates(sp, info, u, known, entered, new Set(), null, legal);
          top = { ...b.candidates[0].set };
        } catch {
          top = { species: sp, item: revItem || '', ability: revAb || (((info || {}).abilities) || [''])[0], nature: 'Serious', sp: estimatedSpread(''), moves: revMoves.length ? revMoves : (legal || []).slice(0, 1) };
        }
        const moves = [...revMoves];
        for (const m of top.moves || []) {
          if (moves.length >= 4) break;
          if (!moves.some((x) => toId(x) === toId(m))) moves.push(m);
        }
        out.push({ species: sp, name: '', item: revItem !== undefined ? revItem : (top.item ?? ''), ability: revAb || top.ability || '', nature: top.nature || 'Serious', moves,
          sp: { ...(top.sp || estimatedSpread('')) }, level: 50, gender: '', spSource: 'belief model (unknown)' });
        kn.push(known);
        filled.push(sp);
      }
      warnings.push(`${side}: no open team sheet; unrevealed moves/items/abilities/spreads of ${filled.join(', ')} were filled from the belief model and are marked unknown.`);
    }
    sets[side] = out; knowns[side] = kn;
  }
  return { sets, knowns, sheet };
}

const OF_RE = /\[of\] (p[12][abc]?: [^|]+)/;
/** Python treats bool as int in isinstance(v, int). */
const asPyInt = (v: any): number | null => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'number' && Number.isInteger(v) ? v : null);

/** Second pass: turn log lines into validated patch ops / reveal events against a running state. */
export class Tracker {
  st: any; sideOf: Record<string, number>; indexOf: Map<string, number>; scan: Scan; maxHp: Map<string, number>; warnings: string[];
  ops: any[] = []; reveals: any[] = []; afterUpkeep = false; switchedIn = new Set<string>(); startedAfterUpkeep = new Set<string>(); myActions: string[] = [];
  private warned = new Set<string>();
  lastMover: [number, number] | null = null;

  constructor(state: any, sideOf: Record<string, number>, indexOf: Map<string, number>, scan: Scan, maxHp: Map<string, number>, warnings: string[]) {
    this.st = state; this.sideOf = sideOf; this.indexOf = indexOf; this.scan = scan; this.maxHp = maxHp; this.warnings = warnings;
  }

  item(sm: [number, number]): string {
    const mon = this.m(sm);
    if (mon.itemConsumed) return '';
    return mon.currentItem || mon.set.item || '';
  }
  warnOnce(msg: string) { if (!this.warned.has(msg)) { this.warned.add(msg); this.warnings.push(msg); } }
  op(o: any) {
    try { applyOp(this.st, o); this.ops.push(o); } catch (e: any) {
      if (e instanceof StateError) this.warnOnce(`Could not apply ${o.field ?? null} from the log (${e.message}).`); else throw e;
    }
  }
  mon(tok: string): [number, number] | null {
    const w = this.scan.who(tok);
    if (!w) return null;
    const bi = this.indexOf.get(keyOf(w[0], w[1]));
    if (bi === undefined) return null;
    return [this.sideOf[w[0]], bi];
  }
  m(sm: [number, number]) { return this.st.sides[sm[0]].pokemon[sm[1]]; }
  mop(sm: [number, number], field: string, value: any) { this.op({ target: 'mon', side: sm[0], mon: sm[1], field, value }); }

  hp(sm: [number, number], tok: string) {
    tok = tok.trim();
    if (tok.startsWith('0') && tok.includes('fnt')) { this.mop(sm, 'fainted', true); return; }
    const mm = /^(\d+)\/(\d+)(?:\s+(\w+))?/.exec(tok);
    if (!mm) return;
    const cur = parseInt(mm[1], 10); const den = parseInt(mm[2], 10);
    const mx = this.maxHp.get(smKey(sm));
    if (den === 100) {
      const hpAbs = mx ? Math.max(cur > 0 ? 1 : 0, pyRoundInt(mx * cur / 100)) : null;
      this.mop(sm, 'hpFromLog', { percent: cur, hp: hpAbs });
    } else {
      const pct = den ? pyRoundInt(1000 * cur / den) / 10 : 0;
      this.mop(sm, 'hpFromLog', { percent: pct, hp: cur, exact: true });
    }
    const status = mm[3];
    if (status && status !== 'fnt' && status !== this.m(sm).status) this.mop(sm, 'status', status);
  }

  boost(sm: [number, number], stat: string, delta: number | null = null, absolute: number | null = null) {
    if (!['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'].includes(stat)) return;
    const cur = Math.trunc(Number((this.m(sm).boosts || {})[stat] ?? 0));
    const v = absolute !== null ? absolute : Math.max(-6, Math.min(6, cur + (delta as number)));
    this.mop(sm, `boost.${stat}`, Math.trunc(v));
  }

  sideIdx(tok: string): number | null { const m = /^(p[12])/.exec(tok || ''); return m ? this.sideOf[m[1]] : null; }

  line(ln: string) {
    const p = ln.split('|');
    if (p.length < 2) return;
    const cmd = p[1];
    const rest = p.length > 3 ? p.slice(3).join('|') : '';
    const isInt = (s: string) => /^\d+$/.test(s.replace(/^-+/, ''));
    if (cmd === 'upkeep') this.afterUpkeep = true;
    else if (cmd === 'switch' || cmd === 'drag') {
      const sm = this.mon(p[2]); const idt = ident(p[2]);
      if (!sm || !idt) return;
      const slot = 'abc'.indexOf(idt[1] || 'a');
      const act = [...this.st.sides[sm[0]].active];
      if (slot < act.length && act[slot] !== sm[1]) {
        act[slot] = sm[1];
        this.op({ target: 'side', side: sm[0], field: 'active', value: act });
        this.switchedIn.add(smKey(sm));
      }
      if (p.length > 4) this.hp(sm, p[4]);
    } else if (cmd === 'swap' && p.length > 2) {
      const si = this.sideIdx(p[2]);
      if (si !== null) {
        const act = [...this.st.sides[si].active];
        if (act.length === 2) {
          this.op({ target: 'side', side: si, field: 'active', value: [act[1], act[0]] });
          this.warnOnce('Ally Switch position swaps are applied; boosts of swapped Pokémon reset in the editor — check them.');
        }
      }
    } else if (cmd === '-mega' && p.length > 2) {
      const sm = this.mon(p[2]);
      if (sm) {
        this.mop(sm, 'isMega', true);
        this.op({ target: 'side', side: sm[0], field: 'megaUsed', value: true });
        if (p.length > 4) this.reveals.push({ type: 'reveal', side: sm[0], mon: sm[1], item: p[4] });
      }
    } else if (cmd === 'move' && p.length > 3) {
      const sm = this.mon(p[2]);
      if (!sm) return;
      this.lastMover = sm;
      if (!rest.includes('[from]') && toId(p[3]) !== 'struggle') {
        this.reveals.push({ type: 'reveal', side: sm[0], mon: sm[1], move: p[3] });
        const mon = this.m(sm);
        const item = !mon.itemConsumed ? ('currentItem' in mon ? mon.currentItem : mon.set.item) : '';
        if (toId(item).startsWith('choice')) this.mop(sm, 'volatile.choiceLock', p[3]);
        if (sm[0] === 0) {
          const tgt = p.length > 4 && p[4] ? this.mon(p[4]) : null;
          const tname = tgt ? this.m(tgt).set.species : '';
          const same = tgt && tgt[0] === sm[0] && tgt[1] === sm[1];
          this.myActions.push(`${mon.set.species}: ${p[3]}` + (tname && !same ? ` → ${tname}` : ''));
        }
      }
    } else if ((cmd === '-damage' || cmd === '-heal' || cmd === '-sethp') && p.length > 3) {
      const sm = this.mon(p[2]); if (sm) this.hp(sm, p[3]);
    } else if (cmd === 'faint' && p.length > 2) {
      const sm = this.mon(p[2]); if (sm && !this.m(sm).fainted) this.mop(sm, 'fainted', true);
    } else if (cmd === '-status' && p.length > 3) {
      const sm = this.mon(p[2]); if (sm) this.mop(sm, 'status', p[3]);
    } else if (cmd === '-curestatus' && p.length > 2) {
      const sm = this.mon(p[2]); if (sm) this.mop(sm, 'status', '');
    } else if (cmd === '-cureteam' && p.length > 2) {
      const si = this.sideIdx(p[2]);
      if (si !== null) this.st.sides[si].pokemon.forEach((mn: any, i: number) => { if (mn.status) this.op({ target: 'mon', side: si, mon: i, field: 'status', value: '' }); });
    } else if ((cmd === '-boost' || cmd === '-unboost') && p.length > 4) {
      const sm = this.mon(p[2]); if (sm && isInt(p[4])) this.boost(sm, p[3], parseInt(p[4], 10) * (cmd === '-boost' ? 1 : -1));
    } else if (cmd === '-setboost' && p.length > 4) {
      const sm = this.mon(p[2]); if (sm && isInt(p[4])) this.boost(sm, p[3], null, parseInt(p[4], 10));
    } else if ((cmd === '-clearboost' || cmd === '-clearnegativeboost') && p.length > 2) {
      const sm = this.mon(p[2]);
      if (sm) for (const [k, v] of Object.entries<any>({ ...(this.m(sm).boosts || {}) })) if (v && (cmd === '-clearboost' || v < 0)) this.boost(sm, k, null, 0);
    } else if (cmd === '-clearallboost') {
      this.st.sides.forEach((sd: any, si: number) => {
        for (const i of sd.active) {
          if (i === null || i === undefined) continue;
          for (const [k, v] of Object.entries<any>({ ...(sd.pokemon[i].boosts || {}) })) if (v) this.boost([si, i], k, null, 0);
        }
      });
    } else if (['-swapboost', '-copyboost', '-invertboost', '-transform', '-swapsideconditions'].includes(cmd)) {
      this.warnOnce(`'${cmd}' effects are not reconstructed from logs; check the affected Pokémon/side in the battlefield editor.`);
    } else if (cmd === '-weather' && p.length > 2) {
      if (rest.includes('[upkeep]')) return;
      const w = WEATHER_MAP[toId(p[2])];
      if (toId(p[2]) === 'none' || w === undefined) {
        if (this.st.field.weather) this.op({ target: 'field', field: 'weather', value: null });
      } else {
        const mOf = OF_RE.exec(rest);
        const setter = mOf ? this.mon(mOf[1]) : this.lastMover;
        const rock = ({ rain: 'damprock', sun: 'heatrock', sand: 'smoothrock', snow: 'icyrock' } as Record<string, string>)[w];
        this.op({ target: 'field', field: 'weather', value: w });
        this.op({ target: 'field', field: 'weatherTurns', value: setter && toId(this.item(setter)) === rock ? 8 : 5 });
        if (this.afterUpkeep) this.startedAfterUpkeep.add('weather');
        this.warnOnce('Weather/terrain/screen turn counts use the standard duration, or the extended one when the setter is known/assumed to hold Damp Rock/Heat Rock/Light Clay/Terrain Extender etc.');
      }
    } else if ((cmd === '-fieldstart' || cmd === '-fieldend') && p.length > 2) {
      const eff = toId(p[2].replace(/move:/g, ''));
      const start = cmd === '-fieldstart';
      if (eff in TERRAIN_MAP) {
        if (start) {
          const mOf = OF_RE.exec(rest);
          const setter = mOf ? this.mon(mOf[1]) : this.lastMover;
          this.op({ target: 'field', field: 'terrain', value: TERRAIN_MAP[eff] });
          this.op({ target: 'field', field: 'terrainTurns', value: setter && toId(this.item(setter)) === 'terrainextender' ? 8 : 5 });
          if (this.afterUpkeep) this.startedAfterUpkeep.add('terrain');
        } else if (this.st.field.terrain === TERRAIN_MAP[eff]) this.op({ target: 'field', field: 'terrain', value: null });
      } else if (eff === 'trickroom' || eff === 'gravity') {
        const key = eff === 'trickroom' ? 'trickRoomTurns' : 'gravityTurns';
        this.op({ target: 'field', field: key, value: start ? 5 : 0 });
        if (start && this.afterUpkeep) this.startedAfterUpkeep.add(key);
      }
    } else if ((cmd === '-sidestart' || cmd === '-sideend') && p.length > 3) {
      const si = this.sideIdx(p[2]);
      const eff = toId(p[3].replace(/move:/g, ''));
      if (si === null || !(eff in SIDE_COND)) return;
      const [key, dur] = SIDE_COND[eff];
      const cond = this.st.sides[si].conditions || {};
      let val: any;
      if (cmd === '-sidestart') {
        if (key === 'spikes' || key === 'toxicSpikes') val = Math.min(key === 'spikes' ? 3 : 2, Math.trunc(Number(cond[key] || 0)) + 1);
        else if (dur === null) val = true;
        else {
          val = dur;
          if (['reflect', 'lightScreen', 'auroraVeil'].includes(key) && this.lastMover && this.lastMover[0] === si && toId(this.item(this.lastMover)) === 'lightclay') val = 8;
          if (this.afterUpkeep) this.startedAfterUpkeep.add(`${si}:${key}`);
        }
      } else val = dur === null && key !== 'spikes' && key !== 'toxicSpikes' ? false : 0;
      this.op({ target: 'side', side: si, field: `condition.${key}`, value: val });
    } else if ((cmd === '-enditem' || cmd === '-item') && p.length > 3) {
      const sm = this.mon(p[2]);
      if (!sm) return;
      if (cmd === '-enditem') {
        this.mop(sm, 'itemConsumed', true);
        this.reveals.push({ type: 'reveal', side: sm[0], mon: sm[1], item: p[3] });
      } else if (/\[from\] move: (Trick|Switcheroo|Thief|Covet|Bestow)/.test(rest)) this.mop(sm, 'currentItem', p[3]);
      else this.reveals.push({ type: 'reveal', side: sm[0], mon: sm[1], item: p[3] });
    } else if (cmd === '-ability' && p.length > 3) {
      const sm = this.mon(p[2]);
      if (sm && !rest.includes('[from]')) this.reveals.push({ type: 'reveal', side: sm[0], mon: sm[1], ability: p[3] });
    } else if ((cmd === '-start' || cmd === '-end') && p.length > 3) {
      const sm = this.mon(p[2]);
      if (!sm) return;
      const eff = toId(p[3].replace(/move:/g, ''));
      const start = cmd === '-start';
      if (eff === 'substitute') { const mx = this.maxHp.get(smKey(sm)) || 100; this.mop(sm, 'volatile.substitute', start ? Math.max(1, Math.floor(mx / 4)) : null); }
      else if (eff === 'confusion') this.mop(sm, 'volatile.confusion', start ? 3 : null);
      else if (eff === 'taunt') this.mop(sm, 'volatile.taunt', start ? 3 : null);
      else if (eff === 'leechseed') this.mop(sm, 'volatile.leechSeed', start ? true : null);
      else if (eff.startsWith('perish') && /\d$/.test(eff)) this.mop(sm, 'volatile.perishSong', start ? parseInt(eff.slice(-1), 10) : null);
      else if (eff === 'encore') {
        let last: string | null = null;
        for (let i = this.reveals.length - 1; i >= 0; i--) { const r = this.reveals[i]; if (r.move && r.side === sm[0] && r.mon === sm[1]) { last = r.move; break; } }
        this.mop(sm, 'volatile.encore', start && last ? { move: last, turns: 3 } : null);
      } else if (eff === 'disable') {
        const mv = p.length > 4 && start ? p[4] : null;
        this.mop(sm, 'volatile.disable', mv ? { move: mv, turns: 4 } : null);
      }
    }
    // reveals carried by [from] item:/ability: on any other line
    if (!['-item', '-enditem', '-ability', 'move'].includes(cmd) && p.length > 2) {
      const mIt = /\[from\] item: ([^|]+)/.exec(rest);
      const mAb = /\[from\] ability: ([^|]+)/.exec(rest);
      const mOf = OF_RE.exec(rest);
      if (mIt) {
        const owner = mOf && cmd === '-damage' ? this.mon(mOf[1]) : this.mon(p[2]);
        if (owner) this.reveals.push({ type: 'reveal', side: owner[0], mon: owner[1], item: mIt[1].trim() });
      }
      if (mAb) {
        const owner = mOf ? this.mon(mOf[1]) : this.mon(p[2]);
        if (owner) this.reveals.push({ type: 'reveal', side: owner[0], mon: owner[1], ability: mAb[1].trim() });
      }
    }
  }

  /** Turn boundary: count down timed effects, bump activeTurns, advance the turn counter. */
  endOfTurn(nextTurn: number | null) {
    if (nextTurn === null || nextTurn === undefined) return;
    const f = this.st.field;
    if (f.weather && f.weatherTurns && !this.startedAfterUpkeep.has('weather')) this.op({ target: 'field', field: 'weatherTurns', value: Math.max(1, f.weatherTurns - 1) });
    if (f.terrain && f.terrainTurns && !this.startedAfterUpkeep.has('terrain')) this.op({ target: 'field', field: 'terrainTurns', value: Math.max(1, f.terrainTurns - 1) });
    for (const key of ['trickRoomTurns', 'gravityTurns']) if (f[key] && !this.startedAfterUpkeep.has(key)) this.op({ target: 'field', field: key, value: Math.max(1, f[key] - 1) });
    this.st.sides.forEach((sd: any, si: number) => {
      for (const key of TIMED_SIDE) {
        const v = asPyInt((sd.conditions || {})[key]);
        if (v !== null && v > 0 && !this.startedAfterUpkeep.has(`${si}:${key}`)) this.op({ target: 'side', side: si, field: `condition.${key}`, value: Math.max(1, v - 1) });
      }
      for (const i of sd.active) {
        if (i === null || i === undefined) continue;
        const mn = sd.pokemon[i];
        if (mn.fainted || this.switchedIn.has(`${si},${i}`)) continue;
        this.op({ target: 'mon', side: si, mon: i, field: 'activeTurns', value: Math.trunc(Number(mn.activeTurns || 0)) + 1 });
        const vol = mn.volatiles || {};
        const t = asPyInt(vol.taunt);
        if (t !== null && t > 1) this.op({ target: 'mon', side: si, mon: i, field: 'volatile.taunt', value: t - 1 });
      }
    });
    this.op({ target: 'turn', value: nextTurn });
  }

  flush(): [any[], any[], string[]] {
    const r: [any[], any[], string[]] = [this.ops, this.reveals, this.myActions];
    this.ops = []; this.reveals = []; this.myActions = [];
    this.afterUpkeep = false; this.switchedIn = new Set(); this.startedAfterUpkeep = new Set();
    return r;
  }
}

function applyReveals(st: any, reveals: any[], warnings: string[]): any[] {
  const kept: any[] = [];
  for (const r of reveals) {
    try { reveal(st, Math.trunc(Number(r.mon)), r.move ?? null, r.item ?? null, r.ability ?? null, Math.trunc(Number(r.side))); kept.push(r); } catch (e: any) {
      if (e instanceof StateError) warnings.push(`Reveal skipped: ${e.message}`); else throw e;
    }
  }
  return kept;
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Build teams, the initial state and per-turn events. Pure apart from read-only sim lookups. */
export async function reconstruct(parsed: any, reg: any, perspective: string, sim: Sim, usageTbl: Record<string, any>, speciesInfo: Record<string, any>) {
  if (perspective !== 'p1' && perspective !== 'p2') throw new ImportError_("perspective must be 'p1' or 'p2'");
  let warnings: string[] = [];
  const foe = perspective === 'p1' ? 'p2' : 'p1';
  const sideOf: Record<string, number> = { [perspective]: 0, [foe]: 1 };
  const teamNames: Record<string, string[]> = {};
  for (const side of ['p1', 'p2']) teamNames[side] = parsed.showteam[side] && parsed.showteam[side].length ? parsed.showteam[side].map((s: any) => s.species) : [...parsed.poke[side]];
  const scan = new Scan(parsed, teamNames);
  warnings = warnings.concat(scan.warnings);
  const { sets, knowns, sheet: sheets } = await buildTeams(parsed, reg, sim, usageTbl, scan, speciesInfo, warnings);
  const nActive = reg.gameType === 'doubles' ? 2 : 1;
  const bringN = reg.bringSize ?? (nActive === 2 ? 4 : 3);
  const bring: Record<string, number[]> = {}; const leads: Record<string, number[]> = {}; const indexOf = new Map<string, number>();
  for (const side of ['p1', 'p2']) {
    const sortedLeads = [...scan.leads[side]].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
    const leadIds = sortedLeads.map(([, i]) => i).slice(0, nActive);
    let order = [...leadIds, ...scan.brought[side].filter((i) => !leadIds.includes(i))];
    if (order.length < nActive) throw new ImportError_(`${side} has fewer than ${nActive} Pokémon on the field in this log; nothing to import.`);
    if (order.length > bringN) { warnings.push(`${side}: more than ${bringN} different Pokémon appeared; keeping the first ${bringN}.`); order = order.slice(0, bringN); }
    if (order.length < bringN) warnings.push(`${side}: only ${order.length} of ${bringN} brought Pokémon appeared in the log; the unseen one(s) are not on the field state.`);
    bring[side] = order; leads[side] = leadIds.map((_, i) => i);
    order.forEach((ti, bi) => indexOf.set(keyOf(side, ti), bi));
  }
  const me = perspective; const op_ = foe;
  const state = createState(reg, sets[me], sets[op_], bring[me], bring[op_], leads[me].length === nActive ? leads[me] : null, leads[op_].length === nActive ? leads[op_] : null, knowns[op_]);
  for (const side of ['p1', 'p2']) {
    const si = sideOf[side];
    bring[side].forEach((ti, bi) => {
      state.sides[si].pokemon[bi].known = clone(knowns[side][ti]);
      state.sides[si].pokemon[bi].spSource = sets[side][ti].spSource ?? null;
    });
  }
  const maxHp = new Map<string, number>();
  for (const side of ['p1', 'p2']) {
    const si = sideOf[side];
    state.sides[si].pokemon.forEach((mn: any, bi: number) => {
      const info = speciesInfo[mn.set.species];
      if (info) {
        const v = belief.championsStat(info.baseStats.hp, Math.trunc(Number((mn.set.sp || {}).hp ?? 0)), mn.set.nature || 'Serious', 'hp');
        maxHp.set(`${si},${bi}`, v);
        mn.maxHp = v;
      }
    });
  }
  state.players = { me: parsed.players[me] ?? null, opponent: parsed.players[op_] ?? null, perspective };
  state.importedFrom = 'showdown-log';
  const tr = new Tracker(state, sideOf, indexOf, scan, maxHp, warnings);
  for (const ln of parsed.pre) tr.line(ln);
  {
    const [, rev] = tr.flush();
    applyReveals(state, rev, warnings); // initial reveals (e.g. Intimidate) are part of the initial state
  }
  const initial = clone(state);
  const turns: any[] = [];
  const nTurns = parsed.turns.length;
  parsed.turns.forEach((t: any, k: number) => {
    for (const ln of t.lines) tr.line(ln);
    const last = k === nTurns - 1;
    let nxt: number | null = !last ? parsed.turns[k + 1].turn : (parsed.openTurn || (parsed.winner || parsed.tie ? null : t.turn + 1));
    if (last && nxt === null) nxt = t.turn + 1; // keep state.turn consistent even for the final (ended) turn
    tr.endOfTurn(nxt);
    const [ops, rev0, acts] = tr.flush();
    const rev = applyReveals(state, rev0, warnings);
    const events: any[] = [];
    if (ops.length) events.push({ type: 'patch', ops });
    events.push(...rev);
    const logLines = t.lines.filter((ln: string) => { const sp = ln.split('|'); return sp.length > 1 && sp[1] !== undefined && !['', 't:', 'c', 'inactive', 'raw', 'j', 'l', 'n', 'chat'].includes(sp[1]); });
    events.push({ type: 'note', text: `Imported from replay: turn ${t.turn}`, source: 'replay-import', log: logLines });
    turns.push({ turn: t.turn, events, label: acts.join('; ') || null });
  });
  if (state.sides.some((sd: any) => sd.pokemon.some((m: any) => toId(m.set.item).startsWith('choice')))) warnings.push('Choice locks are inferred from the last move used while holding a Choice item.');
  warnings.push('PP, toxic counters, sleep counters and Protect streaks are not tracked from logs.');
  const winner = parsed.winner;
  let outcome: string | null = null;
  if (winner) outcome = winner === parsed.players[me] ? 'p1' : winner === parsed.players[op_] ? 'p2' : null;
  else if (parsed.tie) outcome = 'tie';
  return {
    initialState: initial, finalState: state, turns, sets: { me: sets[me], opponent: sets[op_] }, teamSheets: { me: sheets[me], opponent: sheets[op_] },
    brought: { me: bring[me].map((i) => sets[me][i].species), opponent: bring[op_].map((i) => sets[op_][i].species) },
    players: { me: parsed.players[me] ?? null, opponent: parsed.players[op_] ?? null }, outcome, winner: winner ?? null, warnings,
  };
}

export function preview(log: string, formatid: string | null, regulationId: string | null, regs: { regulations: any[] }, getRegulation: (id?: string | null) => any) {
  const parsed = parseProtocol(log);
  let rid: string | null = null; let err: string | null = null;
  try { rid = regulationFor(parsed, formatid, regulationId, regs, getRegulation).id; } catch (e: any) { err = e.message || String(e); }
  const teams: any = {}; const teamSheets: any = {};
  for (const s of ['p1', 'p2']) {
    const has = !!(parsed.showteam[s] && parsed.showteam[s].length);
    teams[s] = has ? parsed.showteam[s].map((x: any) => x.species) : parsed.poke[s];
    teamSheets[s] = has;
  }
  return { format: parsed.tier ?? null, regulationId: rid, regulationError: err, gametype: parsed.gametype ?? null, players: parsed.players, ratings: parsed.ratings ?? null,
    teams, teamSheets, turns: parsed.turns.length, winner: parsed.winner ?? null };
}
