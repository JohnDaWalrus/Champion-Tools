// Live spectate: incremental parser for one Pokémon Showdown battle room (spectator view).
// Feed it protocol lines as they arrive (LiveClient 'room-lines'); it keeps a public picture of the battle and can turn it
// into the Coach's canonical BattleState (side 0 = the user, side 1 = the opponent) with toCoachState().
// Pure: no network, no simulator. Spectators only see HP as a percentage and never see |request| or team sheets.
import { StateError, applyOp, createState, reveal, toId } from '../backend/stateOps';
import { WEATHER_MAP, TERRAIN_MAP, SIDE_COND, TIMED_SIDE } from '../backend/replayImport';
import { baseSpecies, estimatedSpread } from '../backend/replayUsage';
import { championsStat } from '../backend/belief';
import type { BattleState, PokemonSet, Regulation } from '../types';
import { battleForme } from '../sim/formes.js';

export type Side = 'p1' | 'p2';
export type LivePhase = 'preview' | 'turn' | 'forceSwitch' | 'ended';

export interface LiveMon {
  /** Species as last shown in |switch| details (e.g. "Charizard-Mega-Y"), or the team-preview species if never seen. */
  species: string;
  /** Species used for sets: formes kept, Mega suffix and "-*" removed ("Charizard"). */
  setSpecies: string;
  nickname: string | null;
  previewIndex: number | null;
  level: number | null; gender: string;
  seen: boolean; hpPercent: number; status: string; fainted: boolean;
  boosts: Record<string, number>; volatiles: Record<string, any>;
  isMega: boolean; megaStone: string | null;
  /** Revealed held item (original), and whether it is gone (consumed / knocked off / flung). */
  item: string | null; itemGone: boolean; currentItem: string | null;
  ability: string | null; moves: string[]; lastMove: string | null; activeTurns: number;
  /** Current in-battle forme ("Mimikyu-Busted", "Palafin-Hero", "Aegislash-Blade"), null = base forme. */
  forme: string | null;
}

interface Timed { left: number; setter: [Side, number] | null; extendItem: string | null; ext: number; startedAfterUpkeep: boolean }

export interface CoachStateOptions {
  /** Most-used set for a species with no set supplied (e.g. (sp) => api.guessSet(sp, regId).then(r => r.set)). */
  guessSet?: (species: string) => Promise<PokemonSet | null> | PokemonSet | null;
  /** Species info by name (api.species(reg)) — lets HP percentages become absolute HP using the set's Stat Points. */
  speciesInfo?: Record<string, { baseStats: Record<string, number> }>;
  /** What the user actually brought (species, from the "Which 4 did you bring?" prompt). Without it only the user's
   *  Pokémon seen on the field are in the state: the coach never guesses which ones stayed home. */
  myBring?: string[];
  /** The opponent's team-preview species, likeliest to be brought first (from the lead advice); pads their unseen picks. */
  oppLikely?: string[];
  /** Force which player is the user when the username doesn't match (e.g. spectating someone else). */
  mySide?: Side;
}

export interface CoachStateResult {
  state: BattleState;
  warnings: string[];
  mySide: Side;
  /** Brought slots filled from team preview that have not appeared yet, per Coach side index. */
  unseen: { side: 0 | 1; mon: number; species: string }[];
  /** Species whose set was guessed (no set supplied), per Coach side index. */
  guessed: { side: 0 | 1; mon: number; species: string }[];
  phase: LivePhase;
  /** Coach side indexes that must pick a replacement for a fainted active Pokémon (phase 'forceSwitch'). */
  forceSwitch: (0 | 1)[];
  /** How many of the user's brought Pokémon the coach doesn't know (not seen and not in opts.myBring). */
  myBringUnknown: number;
}

const IDENT = /^(p[12])([abc]?): ?(.*)$/;
const ROCK: Record<string, string> = { rain: 'damprock', sun: 'heatrock', sand: 'smoothrock', snow: 'icyrock' };
const SCREENS = ['reflect', 'lightScreen', 'auroraVeil'];
const VOL_SUB_DEFAULT_MAXHP = 175;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Species used to look up a set: "Charizard-Mega-Y" -> "Charizard", "Urshifu-*" -> "Urshifu", "Rotom-Wash" stays. */
export function setSpeciesOf(species: string): string { return baseSpecies(String(species || '').trim()); }

/** True when a team species (preview or set) and a seen species are the same Pokémon (formes/Megas tolerated). */
export function sameSpecies(a: string, b: string): boolean {
  const x = toId(setSpeciesOf(a)); const y = toId(setSpeciesOf(b));
  if (!x || !y) return false;
  if (x === y) return true;
  if (a.endsWith('-*')) return y.startsWith(toId(a.slice(0, -2)));
  if (b.endsWith('-*')) return x.startsWith(toId(b.slice(0, -2)));
  return false;
}

/** Find the set for a species: exact forme first, then same Pokémon ignoring Mega/forme suffix, then base name. */
export function findSet(sets: PokemonSet[] | null | undefined, species: string, taken: Set<number> = new Set()): number {
  const list = sets || [];
  const want = toId(setSpeciesOf(species));
  for (let i = 0; i < list.length; i++) if (!taken.has(i) && toId(setSpeciesOf(list[i].species)) === want) return i;
  for (let i = 0; i < list.length; i++) if (!taken.has(i) && sameSpecies(list[i].species, species)) return i;
  const head = toId(setSpeciesOf(species).split('-')[0]);
  for (let i = 0; i < list.length; i++) if (!taken.has(i) && toId(setSpeciesOf(list[i].species).split('-')[0]) === head) return i;
  return -1;
}

function parseDetails(details: string) {
  const parts = String(details || '').split(',').map((s) => s.trim());
  let level: number | null = null; let gender = '';
  for (const p of parts.slice(1)) {
    if (/^L\d+$/.test(p)) level = parseInt(p.slice(1), 10);
    else if (p === 'M' || p === 'F') gender = p;
  }
  return { species: parts[0] || '', level, gender };
}

function parseHp(tok: string): { pct: number | null; status: string | null; fainted: boolean } {
  const t = String(tok || '').trim();
  if (/^0(\s|$)/.test(t) || /\bfnt\b/.test(t)) return { pct: 0, status: null, fainted: true };
  const m = /^(\d+)\/(\d+)(?:\s+(\w+))?/.exec(t);
  if (!m) return { pct: null, status: null, fainted: false };
  const cur = parseInt(m[1], 10); const den = parseInt(m[2], 10) || 100;
  let pct = den === 100 ? cur : Math.round((1000 * cur) / den) / 10;
  if (cur > 0 && pct < 1) pct = 1;
  return { pct, status: m[3] && m[3] !== 'fnt' ? m[3] : '', fainted: false };
}

function newMon(species: string, previewIndex: number | null): LiveMon {
  return { species, setSpecies: setSpeciesOf(species), nickname: null, previewIndex, level: null, gender: '', seen: false, hpPercent: 100, status: '', fainted: false,
    boosts: {}, volatiles: {}, isMega: false, megaStone: null, item: null, itemGone: false, currentItem: null, ability: null, moves: [], lastMove: null, activeTurns: 0, forme: null };
}

/** Track the in-battle forme shown in details (Megas are handled separately via isMega). */
function noteForme(m: LiveMon, species: string) {
  if (/-Mega(-[XYZ])?$/.test(species)) return;
  const f = battleForme(species);
  m.forme = f ? f.name : null;
}

/**
 * Incremental parser for one battle room. Feed every line the room sends (in order). `|init|battle` resets it, so a
 * re-join (which replays the whole log) is safe.
 */
export class LiveBattle {
  readonly roomId: string;
  username: string;
  formatId: string | null = null;
  tier: string | null = null;
  gen: number | null = null;
  gametype: 'doubles' | 'singles' | string | null = null;
  rules: string[] = [];
  players: Record<Side, string> = { p1: '', p2: '' };
  ratings: Partial<Record<Side, number>> = {};
  teamSize: Partial<Record<Side, number>> = {};
  /** Team preview species per side, in preview order ("Urshifu-*" style wildcards kept). */
  preview: Record<Side, string[]> = { p1: [], p2: [] };
  /** Every Pokémon tracked per side: preview entries first appear unseen; seen ones in order of first appearance via `order`. */
  mons: Record<Side, LiveMon[]> = { p1: [], p2: [] };
  /** Indexes into mons[side] in the order they first appeared on the field. */
  order: Record<Side, number[]> = { p1: [], p2: [] };
  /** Active slot -> index into mons[side] (the last occupant stays there after fainting, like Showdown). */
  active: Record<Side, (number | null)[]> = { p1: [], p2: [] };
  turn = 0;
  started = false;
  ended = false;
  winner: string | null = null;
  tie = false;
  megaUsed: Record<Side, boolean> = { p1: false, p2: false };
  weather: string | null = null;
  terrain: string | null = null;
  timers: Record<string, Timed> = {};
  sideConditions: Record<Side, Record<string, number | boolean>> = { p1: {}, p2: {} };
  warnings: string[] = [];
  /** Raw protocol lines kept for this battle (since the last |init|), for debugging / re-parsing. */
  log: string[] = [];
  /** Bumped every time something changed; cheap change detection for the UI. */
  version = 0;
  private afterUpkeep = false;
  private skipNext = false;
  private lastMover: [Side, number] | null = null;
  private switchedThisTurn = new Set<string>();
  private warned = new Set<string>();
  private listeners: ((ev: { type: 'turn' | 'phase' | 'end' | 'update'; battle: LiveBattle }) => void)[] = [];
  private lastPhase: LivePhase = 'preview';

  constructor(roomId: string, username = '') { this.roomId = roomId; this.username = username; }

  /** Subscribe to 'turn' (a new |turn| arrived), 'phase' (phase changed), 'end', and 'update' (after each feed). */
  onEvent(fn: (ev: { type: 'turn' | 'phase' | 'end' | 'update'; battle: LiveBattle }) => void): () => void {
    this.listeners.push(fn);
    return () => { this.listeners = this.listeners.filter((f) => f !== fn); };
  }

  private emit(type: 'turn' | 'phase' | 'end' | 'update') { for (const f of [...this.listeners]) { try { f({ type, battle: this }); } catch { /* listener errors are theirs */ } } }

  reset() {
    const { roomId, username, listeners } = this;
    Object.assign(this, new LiveBattle(roomId, username));
    this.listeners = listeners;
  }

  /** Feed a raw websocket chunk (may start with ">roomid"), a single line, or an array of lines. */
  feed(input: string | string[]) {
    const lines = Array.isArray(input) ? input : String(input).replace(/\r\n/g, '\n').split('\n');
    const turnBefore = this.turn; const endedBefore = this.ended;
    for (const ln of lines) this.line(ln);
    if (this.turn !== turnBefore) this.emit('turn');
    const ph = this.phase;
    if (ph !== this.lastPhase) { this.lastPhase = ph; this.emit('phase'); }
    if (this.ended && !endedBefore) this.emit('end');
    this.emit('update');
  }

  /** Which player is the user (by username, toID match), or null if neither. */
  get mySide(): Side | null {
    const u = toId(this.username);
    if (!u) return null;
    if (toId(this.players.p1) === u) return 'p1';
    if (toId(this.players.p2) === u) return 'p2';
    return null;
  }

  get nActive(): number { return this.gametype === 'doubles' ? 2 : this.gametype === 'triples' ? 3 : 1; }

  /** Sides that have a fainted Pokémon in an active slot and still have a healthy one to send in. */
  get forceSwitchSides(): Side[] {
    if (this.ended || !this.started) return [];
    const out: Side[] = [];
    for (const s of ['p1', 'p2'] as Side[]) {
      const act = this.active[s];
      const faintedActive = act.some((i) => i !== null && this.mons[s][i].fainted);
      if (faintedActive && this.remainingBench(s) > 0) out.push(s);
    }
    return out;
  }

  /** Healthy Pokémon not on the field (counting brought-but-unseen ones from |teamsize|). */
  remainingBench(s: Side): number {
    const brought = this.teamSize[s] ?? this.order[s].length;
    const act = new Set(this.active[s].filter((i) => i !== null) as number[]);
    let healthySeenBench = 0; let seenCount = 0; let fainted = 0;
    for (const i of this.order[s]) { seenCount++; const m = this.mons[s][i]; if (m.fainted) fainted++; else if (!act.has(i)) healthySeenBench++; }
    return healthySeenBench + Math.max(0, brought - seenCount);
  }

  get phase(): LivePhase {
    if (this.ended) return 'ended';
    if (!this.started || this.turn < 1) return 'preview';
    if (this.forceSwitchSides.length) return 'forceSwitch';
    return 'turn';
  }

  private warnOnce(msg: string) { if (!this.warned.has(msg)) { this.warned.add(msg); this.warnings.push(msg); } }

  private ensureSide(s: Side) { while (this.active[s].length < this.nActive) this.active[s].push(null); }

  /** Resolve "p2a: Nick" (+ optional details) to [side, index into mons[side]]. Creates entries for new Pokémon. */
  private who(tok: string, details: string | null = null): [Side, number] | null {
    const m = IDENT.exec(String(tok || '').trim());
    if (!m) return null;
    const s = m[1] as Side; const nick = m[3];
    const list = this.mons[s];
    const byNick = list.findIndex((x) => x.nickname === nick);
    if (byNick >= 0) return [s, byNick];
    if (details === null) {
      // not switched in yet under this name (shouldn't happen in a complete log); try the active slot
      const slot = 'abc'.indexOf(m[2] || 'a');
      const ai = this.active[s][slot];
      if (ai !== null && ai !== undefined && m[2]) return [s, ai];
      const bySp = list.findIndex((x) => x.nickname === null && sameSpecies(x.species, nick));
      return bySp >= 0 ? [s, bySp] : null;
    }
    const sp = parseDetails(details).species;
    let idx = list.findIndex((x) => x.nickname === null && sameSpecies(x.species, sp));
    if (idx < 0) {
      if (this.preview[s].length) this.warnOnce(`${s}: ${sp} was not in team preview.`);
      list.push(newMon(sp, null)); idx = list.length - 1;
    }
    list[idx].nickname = nick;
    return [s, idx];
  }

  private mon(w: [Side, number]): LiveMon { return this.mons[w[0]][w[1]]; }

  private markSeen(w: [Side, number], details: string) {
    const m = this.mon(w); const d = parseDetails(details);
    if (d.species) {
      m.species = d.species;
      if (/-Mega(-[XYZ])?$/.test(d.species)) m.isMega = true; else m.setSpecies = setSpeciesOf(d.species);
      noteForme(m, d.species);
    }
    if (d.level !== null) m.level = d.level;
    if (d.gender) m.gender = d.gender;
    if (!m.seen) { m.seen = true; this.order[w[0]].push(w[1]); }
  }

  private setHp(w: [Side, number], tok: string) {
    const m = this.mon(w); const h = parseHp(tok);
    if (h.fainted) { m.hpPercent = 0; m.fainted = true; m.status = ''; return; }
    if (h.pct !== null) { m.hpPercent = h.pct; if (h.pct > 0) m.fainted = false; }
    if (h.status !== null) m.status = h.status;
  }

  private ownerItem(w: [Side, number] | null): string | null {
    if (!w) return null; const m = this.mon(w);
    if (m.itemGone) return null;
    return m.currentItem || m.item;
  }

  private startTimed(key: string, base: number, setter: [Side, number] | null, extendItem: string | null) {
    this.timers[key] = { left: base, setter, extendItem, ext: extendItem ? 3 : 0, startedAfterUpkeep: this.afterUpkeep };
  }

  private revealFrom(cmd: string, p: string[], rest: string) {
    if (['-item', '-enditem', 'move'].includes(cmd) || p.length < 3) return;
    const mIt = /\[from\] item: ([^|]+)/.exec(rest);
    const mAb = /\[from\] ability: ([^|]+)/.exec(rest);
    const mOf = /\[of\] (p[12][abc]?: [^|]+)/.exec(rest);
    if (mIt) {
      const owner = mOf && cmd === '-damage' ? this.who(mOf[1]) : this.who(p[2]);
      if (owner) { const m = this.mon(owner); if (!m.item) m.item = mIt[1].trim(); }
    }
    if (mAb) {
      const owner = cmd === '-ability' ? this.who(p[2]) : mOf ? this.who(mOf[1]) : this.who(p[2]);
      if (owner) { const m = this.mon(owner); if (!m.ability) m.ability = mAb[1].trim(); }
    }
  }

  /** Consume one protocol line. */
  line(raw: string) {
    const ln = String(raw ?? '').replace(/\r+$/, '');
    if (!ln || ln.startsWith('>')) return;
    if (!ln.startsWith('|')) return; // plain chat text in the room
    if (this.skipNext) { this.skipNext = false; return; } // the private half of a |split| pair
    const p = ln.split('|');
    const cmd = p[1];
    if (cmd === 'init') { this.reset(); this.log.push(ln); return; }
    if (cmd === 'split') { this.skipNext = true; return; } // next line is the owner's exact-HP copy; the public one follows
    if (['t:', 'c', 'c:', 'chat', 'j', 'J', 'l', 'L', 'n', 'N', 'raw', 'html', 'uhtml', 'uhtmlchange', 'inactive', 'inactiveoff', 'timestamp', 'title', 'request', 'debug', 'seed', ''].includes(cmd)) {
      if (cmd === 'request') this.warnOnce('Got a |request| (player view); live spectate ignores it.');
      return;
    }
    this.log.push(ln);
    this.version++;
    const rest = p.length > 3 ? p.slice(3).join('|') : '';
    switch (cmd) {
      case 'gametype': this.gametype = p[2] || null; for (const s of ['p1', 'p2'] as Side[]) this.ensureSide(s); break;
      case 'gen': this.gen = parseInt(p[2], 10) || null; break;
      case 'tier': this.tier = p[2] || null; if (!this.formatId) this.formatId = toId(p[2]); break;
      case 'rule': if (p[2]) this.rules.push(p[2]); break;
      case 'player':
        if ((p[2] === 'p1' || p[2] === 'p2') && p[3]) {
          this.players[p[2]] = p[3];
          if (p[5] && /^\d+$/.test(p[5].trim())) this.ratings[p[2]] = parseInt(p[5], 10);
        }
        break;
      case 'teamsize': if (p[2] === 'p1' || p[2] === 'p2') this.teamSize[p[2]] = parseInt(p[3], 10) || undefined; break;
      case 'clearpoke': this.preview = { p1: [], p2: [] }; if (!this.started) this.mons = { p1: [], p2: [] }; break;
      case 'poke':
        if ((p[2] === 'p1' || p[2] === 'p2') && p[3]) {
          const sp = parseDetails(p[3]).species;
          this.preview[p[2]].push(sp);
          if (!this.mons[p[2]].some((m) => m.previewIndex === this.preview[p[2] as Side].length - 1)) this.mons[p[2]].push(newMon(sp, this.preview[p[2]].length - 1));
        }
        break;
      case 'teampreview': break;
      case 'start': this.started = true; for (const s of ['p1', 'p2'] as Side[]) this.ensureSide(s); break;
      case 'turn': this.newTurn(parseInt(p[2], 10)); break;
      case 'upkeep': this.afterUpkeep = true; break;
      case 'win': this.ended = true; this.winner = p[2] || null; break;
      case 'tie': this.ended = true; this.tie = true; break;
      case 'switch': case 'drag': case 'replace': {
        if (p.length < 4) break;
        const idm = IDENT.exec(p[2]);
        if (!idm) break;
        const s = idm[1] as Side; this.ensureSide(s);
        const slot = Math.max(0, 'abc'.indexOf(idm[2] || 'a'));
        if (cmd === 'replace') {
          // Illusion broken: the Pokémon in this slot is really this one. Move the visible state over.
          const prev = this.active[s][slot];
          const w = this.who(p[2].replace(/: .*/, ': ' + idm[3]), p[3]);
          if (!w) break;
          this.markSeen(w, p[3]);
          if (prev !== null && prev !== w[1]) {
            const a = this.mons[s][prev]; const b = this.mon(w);
            b.hpPercent = a.hpPercent; b.status = a.status; b.boosts = a.boosts; b.volatiles = a.volatiles;
            a.hpPercent = 100; a.boosts = {}; a.volatiles = {};
          }
          this.active[s][slot] = w[1];
          this.warnOnce('Illusion was revealed (|replace|); earlier moves shown for the disguise may belong to the Illusion user.');
          break;
        }
        const w = this.who(p[2], p[3]);
        if (!w) break;
        const prev = this.active[s][slot];
        if (prev !== null && prev !== undefined && prev !== w[1]) { const o = this.mons[s][prev]; o.boosts = {}; o.volatiles = {}; o.lastMove = null; o.activeTurns = 0; if (o.forme && battleForme(o.forme)?.kind !== 'persist') o.forme = null; }
        // the same Pokémon can't be in two slots
        this.active[s] = this.active[s].map((i, k) => (k !== slot && i === w[1] ? null : i));
        this.markSeen(w, p[3]);
        const m = this.mon(w);
        if (prev !== w[1]) { m.boosts = {}; m.volatiles = {}; m.lastMove = null; m.activeTurns = 0; }
        this.active[s][slot] = w[1];
        this.switchedThisTurn.add(`${s}${w[1]}`);
        if (p[4]) this.setHp(w, p[4]);
        break;
      }
      case 'detailschange': case '-formechange': {
        const w = this.who(p[2]);
        if (!w || !p[3]) break;
        const m = this.mon(w); const d = parseDetails(p[3]);
        if (/-Mega(-[XYZ])?$/.test(d.species)) m.isMega = true;
        if (cmd === 'detailschange') { m.species = d.species; if (!m.isMega) m.setSpecies = setSpeciesOf(d.species); }
        noteForme(m, d.species);
        // a forme change that comes from the ability reveals the ability (Disguise, Stance Change, Zero to Hero, …)
        const f = battleForme(d.species);
        if (f && !m.ability && f.ability && !/\(/.test(f.ability)) m.ability = f.ability;
        break;
      }
      case '-mega': {
        const w = this.who(p[2]);
        if (!w) break;
        const m = this.mon(w);
        m.isMega = true; this.megaUsed[w[0]] = true;
        if (p[4]) { m.megaStone = p[4]; m.item = p[4]; }
        break;
      }
      case 'swap': {
        const idm = IDENT.exec(p[2]);
        if (!idm) break;
        const s = idm[1] as Side; const act = this.active[s];
        const to = parseInt(p[3], 10);
        const from = act.findIndex((i) => i !== null && this.mons[s][i].nickname === idm[3]);
        if (from >= 0 && Number.isInteger(to) && to >= 0 && to < act.length) { const t = act[to]; act[to] = act[from]; act[from] = t; }
        break;
      }
      case 'move': {
        const w = this.who(p[2]);
        if (!w || !p[3]) break;
        this.lastMover = w;
        const m = this.mon(w);
        const fromOther = rest.includes('[from]');
        if (!fromOther && toId(p[3]) !== 'struggle') {
          if (!m.moves.some((x) => toId(x) === toId(p[3]))) m.moves.push(p[3]);
          m.lastMove = p[3];
        }
        break;
      }
      case '-damage': case '-heal': case '-sethp': {
        const w = this.who(p[2]);
        if (w && p[3]) this.setHp(w, p[3]);
        break;
      }
      case 'faint': {
        const w = this.who(p[2]);
        if (w) { const m = this.mon(w); m.fainted = true; m.hpPercent = 0; m.status = ''; m.volatiles = {}; m.boosts = {}; }
        break;
      }
      case '-status': { const w = this.who(p[2]); if (w && p[3]) this.mon(w).status = p[3]; break; }
      case '-curestatus': { const w = this.who(p[2]); if (w) this.mon(w).status = ''; break; }
      case '-cureteam': { const idm = IDENT.exec(p[2] || ''); if (idm) for (const m of this.mons[idm[1] as Side]) m.status = ''; break; }
      case '-boost': case '-unboost': {
        const w = this.who(p[2]); const n = parseInt(p[4], 10);
        if (w && p[3] && Number.isFinite(n)) { const b = this.mon(w).boosts; b[p[3]] = Math.max(-6, Math.min(6, (b[p[3]] || 0) + (cmd === '-boost' ? n : -n))); }
        break;
      }
      case '-setboost': { const w = this.who(p[2]); const n = parseInt(p[4], 10); if (w && p[3] && Number.isFinite(n)) this.mon(w).boosts[p[3]] = Math.max(-6, Math.min(6, n)); break; }
      case '-clearboost': { const w = this.who(p[2]); if (w) this.mon(w).boosts = {}; break; }
      case '-clearnegativeboost': { const w = this.who(p[2]); if (w) { const b = this.mon(w).boosts; for (const k of Object.keys(b)) if (b[k] < 0) b[k] = 0; } break; }
      case '-clearpositiveboost': { const w = this.who(p[2]); if (w) { const b = this.mon(w).boosts; for (const k of Object.keys(b)) if (b[k] > 0) b[k] = 0; } break; }
      case '-clearallboost': for (const s of ['p1', 'p2'] as Side[]) for (const m of this.mons[s]) m.boosts = {}; break;
      case '-invertboost': { const w = this.who(p[2]); if (w) { const b = this.mon(w).boosts; for (const k of Object.keys(b)) b[k] = -b[k]; } break; }
      case '-copyboost': {
        const a = this.who(p[2]); const b = p[3] ? this.who(p[3]) : null;
        if (a && b) this.mon(a).boosts = { ...this.mon(b).boosts };
        break;
      }
      case '-swapboost': case '-transform': case '-swapsideconditions':
        this.warnOnce(`'${cmd}' is only partly tracked in live spectate; check the affected Pokémon in the editor.`);
        break;
      case '-weather': {
        if (rest.includes('[upkeep]')) break;
        const w = WEATHER_MAP[toId(p[2])];
        if (!w) { this.weather = null; delete this.timers.weather; break; }
        const mOf = /\[of\] (p[12][abc]?: [^|]+)/.exec(rest);
        const setter = mOf ? this.who(mOf[1]) : this.lastMover;
        this.weather = w;
        if (['harshsun', 'heavyrain', 'strongwinds'].includes(w)) delete this.timers.weather;
        else this.startTimed('weather', 5, setter, ROCK[w]);
        break;
      }
      case '-fieldstart': case '-fieldend': {
        const eff = toId(String(p[2] || '').replace(/move:/g, ''));
        const start = cmd === '-fieldstart';
        if (eff in TERRAIN_MAP) {
          if (start) {
            const mOf = /\[of\] (p[12][abc]?: [^|]+)/.exec(rest);
            this.terrain = TERRAIN_MAP[eff];
            this.startTimed('terrain', 5, mOf ? this.who(mOf[1]) : this.lastMover, 'terrainextender');
          } else if (this.terrain === TERRAIN_MAP[eff]) { this.terrain = null; delete this.timers.terrain; }
        } else if (eff === 'trickroom' || eff === 'gravity') {
          if (start) this.startTimed(eff, 5, null, null); else delete this.timers[eff];
        }
        break;
      }
      case '-sidestart': case '-sideend': {
        const sm = /^(p[12])/.exec(p[2] || '');
        const eff = toId(String(p[3] || '').replace(/move:/g, ''));
        if (!sm || !(eff in SIDE_COND)) break;
        const s = sm[1] as Side; const [key, dur] = SIDE_COND[eff];
        const cond = this.sideConditions[s];
        if (cmd === '-sidestart') {
          if (key === 'spikes' || key === 'toxicSpikes') cond[key] = Math.min(key === 'spikes' ? 3 : 2, Number(cond[key] || 0) + 1);
          else if (dur === null) cond[key] = true;
          else {
            const setter = this.lastMover && this.lastMover[0] === s ? this.lastMover : null;
            this.startTimed(`${s}:${key}`, dur, setter, SCREENS.includes(key) ? 'lightclay' : null);
            cond[key] = dur;
          }
        } else { delete cond[key]; delete this.timers[`${s}:${key}`]; }
        break;
      }
      case '-item': {
        const w = this.who(p[2]);
        if (!w || !p[3]) break;
        const m = this.mon(w);
        if (/\[from\] move: (Trick|Switcheroo|Thief|Covet|Bestow|Fling)/.test(rest)) { m.currentItem = p[3]; m.itemGone = false; }
        else { if (!m.item) m.item = p[3]; }
        break;
      }
      case '-enditem': {
        const w = this.who(p[2]);
        if (!w || !p[3]) break;
        const m = this.mon(w);
        if (!m.item && !m.currentItem) m.item = p[3];
        // Air Balloon popping, berries eaten, Knock Off, Fling, Gems, Booster Energy, White Herb, Focus Sash...
        if (!/\[from\] move: (Trick|Switcheroo)/.test(rest)) { m.itemGone = true; m.currentItem = null; }
        break;
      }
      case '-ability': {
        const w = this.who(p[2]);
        if (w && p[3] && !rest.includes('[from]')) { const m = this.mon(w); if (!m.ability) m.ability = p[3]; }
        break;
      }
      case '-start': case '-end': {
        const w = this.who(p[2]);
        if (!w || !p[3]) break;
        const m = this.mon(w);
        const eff = toId(p[3].replace(/move:/g, '').replace(/ability:/g, ''));
        const start = cmd === '-start';
        const set = (k: string, v: any) => { if (v === null || v === undefined) delete m.volatiles[k]; else m.volatiles[k] = v; };
        if (eff === 'substitute') set('substitute', start ? true : null);
        else if (eff === 'confusion') set('confusion', start ? 3 : null);
        else if (eff === 'taunt') set('taunt', start ? 3 : null);
        else if (eff === 'leechseed') set('leechSeed', start ? true : null);
        else if (/^perish\d$/.test(eff)) set('perishSong', start ? parseInt(eff.slice(-1), 10) : null);
        else if (eff === 'encore') set('encore', start && m.lastMove ? { move: m.lastMove, turns: 3 } : null);
        else if (eff === 'disable') set('disable', start && p[4] ? { move: p[4], turns: 4 } : null);
        break;
      }
      case '-activate': {
        // "|-activate|p1a: Mimikyu|ability: Disguise" — the disguise takes the hit and breaks (the |detailschange| to
        // Mimikyu-Busted follows); other ability activations just reveal the ability.
        const w = this.who(p[2]);
        const ab = /^ability: (.+)$/.exec(String(p[3] || '').trim());
        if (w && ab) {
          const m = this.mon(w);
          if (!m.ability) m.ability = ab[1].trim();
          if (toId(ab[1]) === 'disguise') m.forme = 'Mimikyu-Busted';
          if (toId(ab[1]) === 'iceface' && !/\[from\]/.test(rest)) m.forme = 'Eiscue-Noice';
        }
        break;
      }
      default: break;
    }
    this.revealFrom(cmd, p, rest);
  }

  private newTurn(n: number) {
    const next = Number.isFinite(n) ? n : this.turn + 1;
    if (this.turn >= 1) {
      // count down timed effects that were running during the turn that just ended
      for (const [k, t] of Object.entries(this.timers)) if (!t.startedAfterUpkeep) t.left = Math.max(1, t.left - 1);
      for (const s of ['p1', 'p2'] as Side[]) {
        for (const i of this.active[s]) {
          if (i === null) continue;
          const m = this.mons[s][i];
          if (m.fainted || this.switchedThisTurn.has(`${s}${i}`)) continue;
          m.activeTurns++;
          if (typeof m.volatiles.taunt === 'number' && m.volatiles.taunt > 1) m.volatiles.taunt--;
        }
      }
    }
    for (const t of Object.values(this.timers)) t.startedAfterUpkeep = false;
    for (const s of ['p1', 'p2'] as Side[]) for (const k of Object.keys(this.sideConditions[s])) { const t = this.timers[`${s}:${k}`]; if (t) this.sideConditions[s][k] = t.left; }
    this.turn = next;
    this.afterUpkeep = false;
    this.switchedThisTurn = new Set();
  }

  /** Compact public summary (for logs / UI headers). */
  summary() {
    const sideSum = (s: Side) => ({
      name: this.players[s],
      active: this.active[s].map((i) => (i === null ? null : { species: this.mons[s][i].species, hp: this.mons[s][i].hpPercent, status: this.mons[s][i].status, fainted: this.mons[s][i].fainted })),
      seen: this.order[s].map((i) => this.mons[s][i].species),
      fainted: this.order[s].filter((i) => this.mons[s][i].fainted).length,
      conditions: { ...this.sideConditions[s] },
    });
    return { roomId: this.roomId, format: this.formatId, turn: this.turn, phase: this.phase, weather: this.weather, terrain: this.terrain,
      trickRoom: this.timers.trickroom?.left ?? 0, p1: sideSum('p1'), p2: sideSum('p2'), winner: this.winner };
  }

  /**
   * Build the Coach BattleState. Side 0 = the user (by username, or opts.mySide, else p1 with a warning).
   * Brought Pokémon = the ones seen on the field (first appearance order), padded to regulation.bringSize with
   * team-preview species that have not appeared yet (marked `unseen: true`).
   */
  async toCoachState(mySets: PokemonSet[] | null, oppSets: PokemonSet[] | null, regulation: Regulation, opts: CoachStateOptions = {}): Promise<CoachStateResult> {
    const warnings: string[] = [...this.warnings];
    let me: Side | null = opts.mySide || this.mySide;
    if (!me) { me = 'p1'; warnings.push(this.username ? `${this.username} is not playing in this battle; showing it from ${this.players.p1 || 'p1'}'s side.` : `No username given; showing the battle from ${this.players.p1 || 'p1'}'s side.`); }
    const foe: Side = me === 'p1' ? 'p2' : 'p1';
    const doubles = regulation.gameType === 'doubles';
    const nActive = doubles ? 2 : 1;
    if (this.gametype && this.gametype !== regulation.gameType) warnings.push(`This battle is ${this.gametype} but the selected regulation is ${regulation.gameType}.`);
    const bringN = Math.min(regulation.bringSize ?? (doubles ? 4 : 3), 6);
    const unseen: CoachStateResult['unseen'] = []; const guessed: CoachStateResult['guessed'] = [];

    const pick = (s: Side, preferred: string[] | undefined, mine = false): { idx: number[]; unseenFlags: boolean[] } => {
      const seen = [...this.order[s]];
      const act = this.active[s].filter((i) => i !== null) as number[];
      let chosen = [...act, ...seen.filter((i) => !act.includes(i))];
      if (chosen.length > bringN) { warnings.push(`${s}: more than ${bringN} different Pokémon appeared; keeping ${bringN}.`); chosen = chosen.slice(0, bringN); }
      const flags = chosen.map(() => false);
      if (mine) {
        // the user's side: seen Pokémon + the ones he told us he brought; never padded from preview order
        if (preferred?.length) {
          const wrong = chosen.filter((i) => !preferred.some((x) => sameSpecies(x, this.mons[s][i].species)));
          if (wrong.length) warnings.push(`${wrong.map((i) => this.mons[s][i].setSpecies).join(', ')} came out but isn't in the ${bringN} you said you brought; fix your bring list.`);
          for (const sp of preferred) {
            if (chosen.length >= bringN) break;
            const i = this.mons[s].findIndex((m, k) => !chosen.includes(k) && sameSpecies(sp, m.species));
            if (i >= 0) { chosen.push(i); flags.push(!this.mons[s][i].seen); }
          }
        }
        return { idx: chosen, unseenFlags: flags };
      }
      // pad with unseen preview entries (preferred species first, e.g. the user's real bring)
      const cands = this.mons[s].map((m, i) => ({ m, i })).filter(({ m, i }) => !m.seen && !chosen.includes(i));
      const order = [...cands].sort((a, b) => {
        const pa = preferred ? preferred.findIndex((x) => sameSpecies(x, a.m.species)) : -1;
        const pb = preferred ? preferred.findIndex((x) => sameSpecies(x, b.m.species)) : -1;
        return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || (a.m.previewIndex ?? 99) - (b.m.previewIndex ?? 99);
      });
      for (const { i } of order) { if (chosen.length >= Math.min(bringN, this.teamSize[s] ?? bringN)) break; chosen.push(i); flags.push(true); }
      return { idx: chosen, unseenFlags: flags };
    };

    const sides: { s: Side; si: 0 | 1; sets: PokemonSet[] | null; idx: number[]; flags: boolean[] }[] = [
      { s: me, si: 0, sets: mySets, ...(() => { const r = pick(me!, opts.myBring, true); return { idx: r.idx, flags: r.unseenFlags }; })() },
      { s: foe, si: 1, sets: oppSets, ...(() => { const r = pick(foe, opts.oppLikely); return { idx: r.idx, flags: r.unseenFlags }; })() },
    ];

    const built: { sets: PokemonSet[]; knowns: any[]; guessedFlags: boolean[] }[] = [];
    for (const sd of sides) {
      const taken = new Set<number>(); const out: PokemonSet[] = []; const knowns: any[] = []; const gflags: boolean[] = [];
      if (sd.idx.length < nActive) {
        // nothing (or one mon in doubles) known yet: pad from the supplied sets so a state can still be built
        for (const st of sd.sets || []) { if (sd.idx.length >= nActive) break; if (!this.mons[sd.s].some((m) => sameSpecies(m.species, st.species))) { this.mons[sd.s].push(newMon(st.species, null)); sd.idx.push(this.mons[sd.s].length - 1); sd.flags.push(true); } }
        if (sd.idx.length < nActive) throw new StateError(`${sd.s === me ? 'Your' : "The opponent's"} team isn't known yet (no team preview or Pokémon seen).`);
      }
      for (let k = 0; k < sd.idx.length; k++) {
        const lm = this.mons[sd.s][sd.idx[k]];
        const sp = lm.setSpecies;
        const j = findSet(sd.sets, sp, taken);
        let set: PokemonSet | null = null; let wasGuess = false;
        if (j >= 0) { taken.add(j); set = clone(sd.sets![j]); if (set.guessed) wasGuess = true; }
        else {
          if (opts.guessSet) { try { set = await opts.guessSet(sp); } catch (e: any) { warnings.push(`Could not guess a set for ${sp} (${e?.message || e}).`); } }
          if (set) { set = clone(set); wasGuess = true; warnings.push(`${sd.si === 0 ? 'Your' : 'Opponent'} ${sp}: no set given, using the most-used set (guess).`); }
          else {
            set = { species: sp, item: '', ability: '', nature: 'Serious', sp: estimatedSpread('Serious') as any, moves: [], level: 50, guessed: true };
            wasGuess = true;
            warnings.push(`${sd.si === 0 ? 'Your' : 'Opponent'} ${sp}: no set available; only its revealed moves are known.`);
          }
        }
        set.species = sp; // the forme actually seen (base of a Mega)
        if (set.level === undefined || set.level === null) set.level = 50;
        out.push(set); gflags.push(wasGuess);
        if (sd.flags[k]) unseen.push({ side: sd.si, mon: k, species: sp });
        if (wasGuess) guessed.push({ side: sd.si, mon: k, species: sp });
        knowns.push({ moves: [], item: false, ability: false, spread: false });
      }
      built.push({ sets: out, knowns, guessedFlags: gflags });
    }

    // initial leads = whatever is active now (or the first brought if nothing is on the field yet)
    const leadsFor = (sd: typeof sides[number]) => {
      const act = this.active[sd.s];
      const ld: number[] = [];
      for (let slot = 0; slot < nActive; slot++) { const i = act[slot]; const k = i === null || i === undefined ? -1 : sd.idx.indexOf(i); if (k >= 0 && !ld.includes(k)) ld.push(k); }
      for (let k = 0; ld.length < nActive && k < sd.idx.length; k++) if (!ld.includes(k)) ld.push(k);
      return ld;
    };
    const state: any = createState(regulation, built[0].sets, built[1].sets, built[0].sets.map((_, i) => i), built[1].sets.map((_, i) => i), leadsFor(sides[0]), leadsFor(sides[1]), built[1].knowns);
    state.sides[0].name = this.players[me] || 'Me';
    state.sides[1].name = this.players[foe] || 'Opponent';
    state.turn = Math.max(1, this.turn);
    const op = (o: any) => { try { applyOp(state, o); } catch (e: any) { if (e instanceof StateError) warnings.push(`Live state: could not apply ${o.field} (${e.message}).`); else throw e; } };

    for (const sd of sides) {
      const st = state.sides[sd.si];
      // active slots as on the field (a fainted occupant stays until replaced)
      const act = this.active[sd.s];
      const lead = leadsFor(sd);
      st.active = Array.from({ length: nActive }, (_, slot) => { const i = act[slot]; const k = i === null || i === undefined ? -1 : sd.idx.indexOf(i); return k >= 0 ? k : lead[slot]; });
      st.megaUsed = this.megaUsed[sd.s];
      sd.idx.forEach((li, k) => {
        const lm = this.mons[sd.s][li];
        const mon = st.pokemon[k];
        if (sd.flags[k]) mon.unseen = true;
        if (built[sd.si].guessedFlags[k]) mon.setGuessed = true;
        // reveals: the opponent's (and any guessed set of the user's) are recorded through the belief model's known flags
        if (sd.si === 1 || built[sd.si].guessedFlags[k]) {
          for (const mv of lm.moves) { try { reveal(state, k, mv, null, null, sd.si); } catch (e: any) { if (e instanceof StateError) warnings.push(`Reveal skipped: ${e.message}`); else throw e; } }
          const item = lm.megaStone || lm.item;
          if (item) reveal(state, k, null, item, null, sd.si);
          if (lm.ability) reveal(state, k, null, null, lm.ability, sd.si);
        } else {
          const ids = mon.set.moves.map(toId);
          for (const mv of lm.moves) if (!ids.includes(toId(mv))) warnings.push(`Your ${mon.set.species} used ${mv}, which isn't in the set you gave the Coach.`);
          if (lm.megaStone && toId(lm.megaStone) !== toId(mon.set.item)) { warnings.push(`Your ${mon.set.species} Mega Evolved with ${lm.megaStone}; set item updated.`); mon.set.item = lm.megaStone; }
          if (lm.item && !lm.megaStone && toId(lm.item) !== toId(mon.set.item)) warnings.push(`Your ${mon.set.species} showed ${lm.item}, not ${mon.set.item || 'no item'} as in your set.`);
          if (lm.ability && toId(lm.ability) !== toId(mon.set.ability)) warnings.push(`Your ${mon.set.species} showed ${lm.ability}, not ${mon.set.ability} as in your set.`);
        }
        if (lm.isMega) op({ target: 'mon', side: sd.si, mon: k, field: 'isMega', value: true });
        if (lm.forme && !lm.fainted) op({ target: 'mon', side: sd.si, mon: k, field: 'forme', value: lm.forme });
        // HP
        const info = opts.speciesInfo?.[mon.set.species];
        let maxHp: number | null = null;
        if (info?.baseStats?.hp) { maxHp = championsStat(info.baseStats.hp, Math.trunc(Number((mon.set.sp || {}).hp ?? 0)), mon.set.nature || 'Serious', 'hp'); mon.maxHp = maxHp; }
        if (lm.fainted) op({ target: 'mon', side: sd.si, mon: k, field: 'fainted', value: true });
        else if (maxHp) op({ target: 'mon', side: sd.si, mon: k, field: 'hpFromLog', value: { percent: lm.hpPercent, hp: Math.max(1, Math.round(maxHp * lm.hpPercent / 100)) } });
        else op({ target: 'mon', side: sd.si, mon: k, field: 'hpPercent', value: lm.hpPercent });
        if (!lm.fainted && lm.status && lm.status !== 'fnt') op({ target: 'mon', side: sd.si, mon: k, field: 'status', value: lm.status });
        for (const [b, v] of Object.entries(lm.boosts)) if (v) op({ target: 'mon', side: sd.si, mon: k, field: `boost.${b}`, value: v });
        if (lm.itemGone && !lm.megaStone) op({ target: 'mon', side: sd.si, mon: k, field: 'itemConsumed', value: true });
        else if (lm.currentItem) op({ target: 'mon', side: sd.si, mon: k, field: 'currentItem', value: lm.currentItem });
        op({ target: 'mon', side: sd.si, mon: k, field: 'activeTurns', value: lm.activeTurns });
        // volatiles (only on Pokémon that are on the field)
        if (st.active.includes(k) && !lm.fainted) {
          const moveIds = mon.set.moves.map(toId);
          for (const [vk, vv] of Object.entries(lm.volatiles)) {
            let v: any = vv;
            if (vk === 'substitute') v = Math.max(1, Math.floor((maxHp || VOL_SUB_DEFAULT_MAXHP) / 4));
            if ((vk === 'encore' || vk === 'disable') && !(v && moveIds.includes(toId(v.move)))) continue;
            op({ target: 'mon', side: sd.si, mon: k, field: `volatile.${vk}`, value: v });
          }
          const held = lm.itemGone ? '' : (lm.currentItem || mon.set.item || '');
          if (toId(held).startsWith('choice') && lm.lastMove && moveIds.includes(toId(lm.lastMove))) op({ target: 'mon', side: sd.si, mon: k, field: 'volatile.choiceLock', value: lm.lastMove });
        }
      });
    }

    // field + side conditions with turns left; extended durations when the setter holds (or is assumed to hold) the item
    const setterItem = (t: Timed): string | null => {
      if (!t.setter) return null;
      const [s, li] = t.setter;
      const sd = sides.find((x) => x.s === s)!;
      const k = sd.idx.indexOf(li);
      const lm = this.mons[s][li];
      if (lm.itemGone) return null;
      if (lm.currentItem || lm.item) return lm.currentItem || lm.item;
      return k >= 0 ? state.sides[sd.si].pokemon[k].set.item || null : null;
    };
    const left = (t: Timed) => Math.min(8, t.left + (t.extendItem && toId(setterItem(t)) === t.extendItem ? t.ext : 0));
    if (this.weather) {
      op({ target: 'field', field: 'weather', value: this.weather });
      if (this.timers.weather) op({ target: 'field', field: 'weatherTurns', value: left(this.timers.weather) });
    }
    if (this.terrain) {
      op({ target: 'field', field: 'terrain', value: this.terrain });
      if (this.timers.terrain) op({ target: 'field', field: 'terrainTurns', value: left(this.timers.terrain) });
    }
    if (this.timers.trickroom) op({ target: 'field', field: 'trickRoomTurns', value: this.timers.trickroom.left });
    if (this.timers.gravity) op({ target: 'field', field: 'gravityTurns', value: this.timers.gravity.left });
    for (const sd of sides) {
      for (const [k, v] of Object.entries(this.sideConditions[sd.s])) {
        if (TIMED_SIDE.includes(k)) { const t = this.timers[`${sd.s}:${k}`]; op({ target: 'side', side: sd.si, field: `condition.${k}`, value: t ? left(t) : Number(v) }); }
        else op({ target: 'side', side: sd.si, field: `condition.${k}`, value: v });
      }
    }
    if (this.ended) { state.ended = true; state.winner = this.winner; }
    state.players = { me: this.players[me] || null, opponent: this.players[foe] || null, perspective: me };
    state.importedFrom = 'showdown-live';
    state.liveRoom = this.roomId;
    const fs = this.forceSwitchSides.map((s) => (s === me ? 0 : 1) as 0 | 1);
    warnings.push('Live spectate sees HP as a percentage only; PP, sleep/toxic counters and Protect streaks are not tracked.');
    return { state: state as BattleState, warnings: Array.from(new Set(warnings)), mySide: me, unseen, guessed, phase: this.phase, forceSwitch: fs,
      myBringUnknown: Math.max(0, Math.min(bringN, this.teamSize[me] ?? bringN) - sides[0].idx.length) };
  }
}

/** Parse a whole log (e.g. a saved replay) into a LiveBattle. */
export function liveBattleFromLog(roomId: string, log: string, username = ''): LiveBattle {
  const b = new LiveBattle(roomId, username);
  b.feed(log);
  return b;
}
