import { battleForme, isFormeOf } from '../sim/formes.js';
// TypeScript port of battle-coach/backend/app/state_ops.py:
// canonical battle state helpers: creation, validated patches, event folding, reveal parsing.

export const STATUS = new Set(['', 'brn', 'par', 'psn', 'tox', 'slp', 'frz']);
export const BOOSTS = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
const WEATHER = new Set([null, 'sun', 'rain', 'sand', 'snow', 'harshsun', 'heavyrain', 'strongwinds']);
const TERRAIN = new Set([null, 'electric', 'grassy', 'misty', 'psychic']);
const SIDE_TIMED = ['reflect', 'lightScreen', 'auroraVeil', 'tailwind', 'safeguard', 'mist'];
const SIDE_LAYERED = ['spikes', 'toxicSpikes'];
const SIDE_FLAGS = ['stealthRock', 'stickyWeb'];
export const VOLATILE_KEYS = ['substitute', 'taunt', 'confusion', 'leechSeed', 'perishSong', 'encore', 'disable', 'choiceLock', 'protectCounter',
  // mid-battle states (v2): validated in detail by the simulator's state injection
  'lockedMove', 'charging', 'mustRecharge', 'transformed'];

export class StateError extends Error {
  status = 400;
  constructor(msg: string) { super(msg); this.name = 'StateError'; }
}

const clone = <T>(x: T): T => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const isInt = (v: any) => typeof v === 'number' && Number.isInteger(v) && typeof v !== 'boolean';
const isNum = (v: any) => typeof v === 'number' && Number.isFinite(v);
const truthy = (v: any) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && v && !Object.keys(v).length));

export function newMon(s: any, teamIndex: number, known?: any) {
  return {
    set: clone(s), teamIndex,
    known: known || { moves: [], item: false, ability: false, spread: false },
    hp: null, hpPercent: 100, status: '', boosts: {}, volatiles: {}, pp: null,
    fainted: false, activeTurns: 0, isMega: false,
  };
}

export function createState(regulation: any, mySets: any[], oppSets: any[], myBring: number[], oppBring: number[],
  myLeads: number[] | null = null, oppLeads: number[] | null = null, oppKnown: any[] | null = null): any {
  const doubles = regulation.gameType === 'doubles';
  const nActive = doubles ? 2 : 1;
  const bring = regulation.bringSize ?? (doubles ? 4 : 3);
  for (const [label, sets, idx] of [['Your', mySets, myBring], ['Opponent', oppSets, oppBring]] as [string, any[], number[]][]) {
    if (!idx || !idx.length) throw new StateError(`${label} brought Pokémon are missing.`);
    if (new Set(idx).size !== idx.length) throw new StateError(`${label} brought list has duplicates.`);
    if (idx.some((i) => i < 0 || i >= sets.length)) throw new StateError(`${label} brought list references a Pokémon that is not on the team.`);
    if (idx.length > bring) throw new StateError(`${label} side can bring at most ${bring} Pokémon in ${regulation.name}.`);
    if (idx.length < nActive) throw new StateError(`${label} side must bring at least ${nActive} Pokémon.`);
  }
  const side = (sid: string, name: string, sets: any[], idx: number[], leads: number[] | null, knowns: any[] | null) => {
    const mons = idx.map((i) => newMon(sets[i], i, knowns ? knowns[i] : undefined));
    const ld = leads !== null && leads !== undefined ? leads : Array.from({ length: nActive }, (_, i) => i);
    if (ld.length !== nActive || ld.some((l) => l < 0 || l >= mons.length) || new Set(ld).size !== nActive) throw new StateError(`${name}: choose exactly ${nActive} lead(s) from the brought Pokémon.`);
    for (const l of ld) mons[l].activeTurns = 0;
    return { id: sid, name, pokemon: mons, active: [...ld], conditions: {}, megaUsed: false };
  };
  return {
    version: 1, regulationId: regulation.id, gameType: regulation.gameType, turn: 1,
    field: { weather: null, weatherTurns: null, terrain: null, terrainTurns: null, trickRoomTurns: 0, gravityTurns: 0 },
    sides: [side('p1', 'Me', mySets, myBring, myLeads, null), side('p2', 'Opponent', oppSets, oppBring, oppLeads, oppKnown)],
  };
}

function monAt(state: any, side: number, mon: number) {
  const m = state?.sides?.[side]?.pokemon?.[mon];
  if (!m || mon < 0) throw new StateError(`No Pokémon at side ${side} index ${mon}.`);
  return m;
}

/** Apply one validated patch op in place (same op language as the desktop backend). */
export function applyOp(state: any, op: any): void {
  const t = op.target;
  const f = String(op.field ?? '');
  let v = op.value === undefined ? null : op.value;
  if (t === 'turn') {
    if (!isInt(v) || v < 1) throw new StateError('turn must be a positive integer');
    state.turn = v;
  } else if (t === 'field') {
    const fld = state.field;
    if (f === 'weather') {
      if (!WEATHER.has(v)) throw new StateError(`unknown weather ${v}`);
      fld.weather = v; if (v === null) fld.weatherTurns = null;
    } else if (f === 'terrain') {
      if (!TERRAIN.has(v)) throw new StateError(`unknown terrain ${v}`);
      fld.terrain = v; if (v === null) fld.terrainTurns = null;
    } else if (['weatherTurns', 'terrainTurns', 'trickRoomTurns', 'gravityTurns'].includes(f)) {
      if (v !== null && (!isInt(v) || v < 0 || v > 8)) throw new StateError(`${f} must be 0-8`);
      fld[f] = v;
    } else throw new StateError(`unknown field property ${f}`);
  } else if (t === 'side') {
    const sd = state.sides[Number(op.side)];
    if (f === 'active') {
      const n = state.gameType === 'doubles' ? 2 : 1;
      if (!Array.isArray(v) || v.length !== n) throw new StateError(`active must list ${n} slot(s)`);
      for (const i of v) if (i !== null && (i < 0 || i >= sd.pokemon.length)) throw new StateError('active references a Pokémon that was not brought');
      const old = sd.active;
      sd.active = v;
      v.forEach((i: number | null, slot: number) => {
        if (i !== null && (slot >= old.length || old[slot] !== i)) { const m = sd.pokemon[i]; m.activeTurns = 0; m.boosts = {}; m.volatiles = {}; }
      });
    } else if (f === 'swapBrought') {
      // a Pokémon that wasn't in the assumed brought list turns up: it takes the place of a benched one that has not been seen
      if (!v || typeof v !== 'object' || !isInt(v.mon) || !v.set || !v.set.species) throw new StateError('swapBrought needs {mon, set}');
      const m = sd.pokemon[v.mon];
      if (!m) throw new StateError(`No Pokémon at index ${v.mon}`);
      if (sd.active.includes(v.mon)) throw new StateError(`${m.set.species} is on the field and can't be swapped out of the brought list.`);
      if (m.fainted) throw new StateError(`${m.set.species} already fainted, so it was brought.`);
      if (sd.pokemon.some((p: any, i: number) => i !== v.mon && toId(p.set.species) === toId(v.set.species))) throw new StateError(`${v.set.species} is already in the brought list.`);
      sd.pokemon[v.mon] = newMon(v.set, isInt(v.teamIndex) ? v.teamIndex : -1, v.known || undefined);
    } else if (f === 'megaUsed') sd.megaUsed = truthy(v);
    else if (f.startsWith('slot.')) {
      const parts = f.split('.');
      if (parts.length !== 3 || !['wish', 'futureMove'].includes(parts[2]) || !/^\d+$/.test(parts[1])) throw new StateError('slot fields are slot.<n>.wish or slot.<n>.futureMove');
      const n = parseInt(parts[1], 10);
      if (n >= sd.active.length) throw new StateError(`slot ${n} does not exist in this format`);
      if (parts[2] === 'wish' && v !== null && !(v && typeof v === 'object' && isInt(v.hp) && v.hp > 0)) throw new StateError('wish needs {hp: positive integer}');
      if (parts[2] === 'futureMove' && v !== null && !(v && typeof v === 'object' && (v.turnsLeft === 1 || v.turnsLeft === 2) && truthy(v.move))) throw new StateError('futureMove needs {move, turnsLeft: 1 or 2, sourceIndex}');
      const scs = sd.slotConditions || (sd.slotConditions = []);
      while (scs.length < sd.active.length) scs.push({});
      if (v === null) delete scs[n][parts[2]]; else scs[n][parts[2]] = v;
    } else if (f.startsWith('condition.')) {
      const k = f.split('.').slice(1).join('.');
      if (SIDE_TIMED.includes(k)) { if (!isInt(v) || v < 0 || v > 8) throw new StateError(`${k} turns must be 0-8`); }
      else if (SIDE_LAYERED.includes(k)) {
        const mx = k === 'spikes' ? 3 : 2;
        if (!isInt(v) || v < 0 || v > mx) throw new StateError(`${k} layers must be 0-${mx}`);
      } else if (SIDE_FLAGS.includes(k)) v = truthy(v);
      else throw new StateError(`unknown side condition ${k}`);
      (sd.conditions || (sd.conditions = {}))[k] = v;
    } else throw new StateError(`unknown side property ${f}`);
  } else if (t === 'mon') {
    const m = monAt(state, Number(op.side), Number(op.mon));
    if (f === 'hp') {
      if (v !== null && (!isInt(v) || v < 0)) throw new StateError('hp must be a non-negative integer');
      m.hp = v; delete m.hpMode; delete m.hpSource;
      if (v === 0) m.fainted = true;
    } else if (f === 'hpFromLog') {
      if (!v || typeof v !== 'object' || !isNum(v.percent) || !(v.percent >= 0 && v.percent <= 100)) throw new StateError('hpFromLog needs {percent: 0-100, hp}');
      m.hpPercent = v.percent;
      m.hp = v.hp !== null && v.hp !== undefined ? Math.trunc(v.hp) : null;
      m.hpMode = v.exact ? 'exact' : 'percent';
      m.hpSource = v.exact ? 'log-exact' : 'log-percent';
      m.fainted = v.percent === 0;
      if (m.fainted) m.hp = 0;
    } else if (f === 'hpPercent') {
      if (!isNum(v) || v < 0 || v > 100) throw new StateError('hpPercent must be 0-100');
      m.hpPercent = v; m.hp = null; delete m.hpSource; m.fainted = v === 0;
    } else if (f === 'status') {
      if (!STATUS.has(v)) throw new StateError(`unknown status ${v}`);
      m.status = v;
    } else if (f.startsWith('boost.')) {
      const k = f.split('.').slice(1).join('.');
      if (!BOOSTS.includes(k) || !isInt(v) || v < -6 || v > 6) throw new StateError('boosts are -6..+6 on atk/def/spa/spd/spe/accuracy/evasion');
      (m.boosts || (m.boosts = {}))[k] = v;
    } else if (f === 'fainted') {
      m.fainted = truthy(v);
      if (truthy(v)) { m.hp = 0; m.hpPercent = 0; }
    } else if (f === 'currentItem') { m.currentItem = v || ''; m.itemConsumed = !truthy(v); }
    else if (f === 'illusion') {
      if (v !== null && (!isInt(v) || v < 0 || v >= state.sides[Number(op.side)].pokemon.length)) throw new StateError('illusion must be a team index or null');
      if (v === null) delete m.illusion; else m.illusion = v;
    } else if (f === 'forme') {
      // in-battle forme (Mimikyu-Busted, Palafin-Hero, Aegislash-Blade, …); null = back to the base forme
      if (v === null || v === '' || v === false) delete m.forme;
      else {
        if (typeof v !== 'string' || !battleForme(v)) throw new StateError(`${v} is not an in-battle forme`);
        if (!isFormeOf(v, m.set.species)) throw new StateError(`${m.set.species} can't be in ${v}`);
        m.forme = battleForme(v)!.name;
      }
    } else if (f === 'itemConsumed' || f === 'isMega') m[f] = truthy(v);
    else if (f === 'activeTurns' || f === 'toxicCounter') {
      if (!isInt(v) || v < 0) throw new StateError(`${f} must be a non-negative integer`);
      m[f] = v;
    } else if (f.startsWith('pp.')) {
      if (!isInt(v) || v < 0) throw new StateError('PP must be a non-negative integer');
      m.pp = m.pp || {};
      m.pp[f.split('.').slice(1).join('.')] = v;
    } else if (f.startsWith('volatile.')) {
      const k = f.split('.').slice(1).join('.');
      if (!VOLATILE_KEYS.includes(k)) throw new StateError(`unsupported volatile ${k}`);
      if (v === null || v === false || v === 0 || v === '') { if (m.volatiles) delete m.volatiles[k]; }
      else (m.volatiles || (m.volatiles = {}))[k] = v;
    } else throw new StateError(`unknown Pokémon property ${f}`);
  } else throw new StateError(`unknown patch target ${t}`);
}

export function toId(x: any): string { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

/** Record revealed opponent info. A revealed move that isn't in the assumed set replaces the first unconfirmed move. */
export function reveal(state: any, mon: number, move: string | null = null, item: string | null = null, ability: string | null = null, side = 1): string[] {
  const m = monAt(state, side, mon);
  const s = m.set;
  const k = m.known || (m.known = { moves: [], item: false, ability: false });
  const notes: string[] = [];
  if (move) {
    const ids = s.moves.map(toId);
    const knownIds = (k.moves || []).map(toId);
    if (!knownIds.includes(toId(move))) (k.moves || (k.moves = [])).push(move);
    if (!ids.includes(toId(move))) {
      let replaced = false;
      for (let i = 0; i < s.moves.length; i++) {
        const mv = s.moves[i];
        if (!knownIds.includes(toId(mv))) {
          notes.push(`${s.species}: assumed move ${mv} replaced by revealed ${move}`);
          s.moves[i] = move; replaced = true; break;
        }
      }
      if (!replaced) {
        if (s.moves.length < 4) s.moves.push(move);
        else throw new StateError(`${s.species} already has 4 confirmed moves`);
      }
    }
  }
  if (item !== null && item !== undefined) {
    if (toId(item) !== toId(s.item)) notes.push(`${s.species}: item set to revealed ${item}`);
    s.item = item; k.item = true;
  }
  if (ability) {
    if (toId(ability) !== toId(s.ability)) notes.push(`${s.species}: ability set to revealed ${ability}`);
    s.ability = ability; k.ability = true;
  }
  return notes;
}

const POS = /^p([12])([ab]?): (.+)$/;

/** Extract opponent reveals (moves used, items/abilities shown) from a public battle log. */
export function revealsFromLog(stateBefore: any, log: string[]): any[] {
  const side = stateBefore.sides[1];
  const names = new Map<string, number>();
  side.pokemon.forEach((mn: any, i: number) => {
    names.set(toId(mn.set.name || mn.set.species), i);
    const setdefault = (k: string) => { if (!names.has(k)) names.set(k, i); };
    setdefault(toId(mn.set.species));
    setdefault(toId(mn.set.species.split('-')[0])); // Showdown's default nickname is the base species
  });
  const who = (tok: string): number | null => {
    const m = POS.exec(tok);
    if (!m || m[1] !== '2') return null;
    const nm = toId(m[3]);
    if (names.has(nm)) return names.get(nm)!;
    for (const [key, i] of names) if (nm.startsWith(key)) return i; // mega formes
    return null;
  };
  const out: any[] = [];
  for (const line of log) {
    const parts = line.split('|');
    if (parts.length < 3) continue;
    const tag = parts[1];
    if (tag === 'move' && parts.length >= 4) {
      const i = who(parts[2]);
      if (i !== null && !line.includes('[from]')) out.push({ mon: i, move: parts[3] });
    } else if ((tag === '-item' || tag === '-enditem') && parts.length >= 4) {
      const i = who(parts[2]);
      if (i !== null && !line.includes('[from] move:')) out.push({ mon: i, item: parts[3] });
    } else if (tag === '-ability' && parts.length >= 4) {
      const i = who(parts[2]);
      if (i !== null && !parts[3].includes('[from]')) out.push({ mon: i, ability: parts[3] });
    } else if (line.includes('[from] ability:')) {
      const m = /\[from\] ability: ([^|]+)(?:\|\[of\] (p2[ab]?: [^|]+))?/.exec(line);
      if (m) {
        const i = who(m[2] || parts[2]);
        if (i !== null) out.push({ mon: i, ability: m[1].trim() });
      }
    } else if (line.includes('[from] item:')) {
      const m = /\[from\] item: ([^|]+)/.exec(line);
      const i = who(parts[2]);
      if (m && i !== null) out.push({ mon: i, item: m[1].trim() });
    }
  }
  return out;
}
