// Set sanity: catches nonsense sets (Choice Specs + Rage Powder, Play Rough next to Moonblast on a special Whimsicott,
// +Atk nature on a special attacker, Light Clay without screens...) and repairs them. Used by evolution mutation /
// crossover / final repair, auto-fill set building and the niche role sets.
//
// issues(dex, set, opts) -> [{ level: 'hard' | 'soft', field: 'item' | 'move' | 'nature' | 'sp', code, text, moves? }]
//   hard = clear conflict, never produced (repaired; on a user-locked field only a warning)
//   soft = weaker smell, used as a penalty when picking moves / items
// repair(dex, set, opts) -> { set, repairs: [text], warnings: [text] }
import { toId, NATURES } from './util.js';

const S = (a) => new Set(a);
const CHOICE = S(['choiceband', 'choicespecs', 'choicescarf']);
const CHOICE_OK_STATUS = S(['trick', 'switcheroo']);
const ATTACKER_ITEMS = S(['lifeorb', 'expertbelt', 'choiceband', 'choicespecs', 'choicescarf', 'assaultvest']);
const REDIRECT = S(['followme', 'ragepowder', 'spotlight', 'allyswitch']);
const SCREENS = S(['reflect', 'lightscreen', 'auroraveil']);
const ROCKS = {
  damprock: { moves: ['raindance'], abilities: ['drizzle'], what: 'rain' },
  heatrock: { moves: ['sunnyday'], abilities: ['drought', 'orichalcumpulse'], what: 'sun' },
  smoothrock: { moves: ['sandstorm'], abilities: ['sandstream'], what: 'sand' },
  icyrock: { moves: ['snowscape', 'hail', 'chillyreception'], abilities: ['snowwarning'], what: 'snow' },
  terrainextender: { moves: ['grassyterrain', 'electricterrain', 'psychicterrain', 'mistyterrain'], abilities: ['grassysurge', 'electricsurge', 'psychicsurge', 'mistysurge', 'hadronengine', 'seedsower'], what: 'terrain' },
};
const TYPE_ITEMS = { charcoal: 'Fire', mysticwater: 'Water', miracleseed: 'Grass', magnet: 'Electric', nevermeltice: 'Ice', blackbelt: 'Fighting',
  poisonbarb: 'Poison', softsand: 'Ground', sharpbeak: 'Flying', twistedspoon: 'Psychic', silverpowder: 'Bug', hardstone: 'Rock', spelltag: 'Ghost',
  dragonfang: 'Dragon', blackglasses: 'Dark', metalcoat: 'Steel', silkscarf: 'Normal', fairyfeather: 'Fairy' };
// attacks whose damage doesn't use the user's Atk/SpA, or which are there for their effect rather than damage
const STAT_FREE = S(['bodypress', 'foulplay', 'seismictoss', 'nightshade', 'superfang', 'ruination', 'finalgambit', 'endeavor', 'counter', 'mirrorcoat', 'metalburst', 'naturesmadness']);
const MIN_SPEED = S(['Brave', 'Relaxed', 'Quiet', 'Sassy']);
// moves that do a different job from a plain attack of the same type (delayed, terrain/weather-powered, charge turn,
// multi-hit through Sash / Disguise, OHKO), so they're never "redundant" with one
const SPECIAL_ROLE = S(['futuresight', 'doomdesire', 'expandingforce', 'risingvoltage', 'mistyexplosion', 'terrainpulse', 'weatherball',
  'grassyglide', 'psyblade', 'solarbeam', 'solarblade', 'meteorbeam', 'electroshot', 'fissure', 'horndrill', 'guillotine', 'sheercold',
  'steelbeam', 'mindblown', 'explosion', 'selfdestruct', 'lastrespects', 'ragefist', 'collisioncourse', 'electrodrift']);
// abilities that change the type of the user's attacks (Pixilate Hyper Voice is a Fairy attack)
const ATE = { pixilate: 'Fairy', aerilate: 'Flying', refrigerate: 'Ice', galvanize: 'Electric', dragonize: 'Dragon' };

function moveInfo(dex, name) {
  const m = dex.moves[toId(name)];
  if (!m) return null;
  const id = toId(name);
  const attack = m.category !== 'Status';
  const spread = m.target === 'allAdjacentFoes' || m.target === 'allAdjacent';
  const utility = attack && (STAT_FREE.has(id) || !!m.selfSwitch || (m.priority || 0) > 0 || (m.basePower || 0) <= 60 ||
    ((m.secondary || {}).chance === 100 && ((m.secondary || {}).boosts || (m.secondary || {}).volatileStatus)));
  return { id, name: m.name, type: m.type, cat: m.category, bp: m.basePower || 0, attack, spread, utility, statFree: STAT_FREE.has(id) || !!m.overrideOffensiveStat,
    special: SPECIAL_ROLE.has(id) || !!(m.flags || {}).charge || !!m.multihit || !!m.ohko,
    role: `${m.type}|${spread ? 's' : '1'}|${(m.priority || 0) > 0 ? 'p' : ''}|${m.recoil ? 'r' : ''}|${m.selfSwitch ? 'u' : ''}|${m.overrideDefensiveStat ? 'o' : ''}|${STAT_FREE.has(id) ? 'f' : ''}` };
}

/** Stats used for the set: the Mega forme's when it holds its stone. */
function statsFor(dex, set) {
  const it = dex.items[toId(set.item)] || {};
  const base = dex.baseSpecies(set.species);
  let name = set.species;
  if (it.megaStone) for (const [u, f] of Object.entries(it.megaStone)) if (toId(u) === toId(base) || toId(u) === toId(set.species)) name = f;
  const p = dex.getPokemon(name) || dex.getPokemon(set.species) || { baseStats: {} };
  return { bs: p.baseStats || {}, ability: name !== set.species ? Object.values(p.abilities || {})[0] : set.ability, evos: (dex.getPokemon(set.species) || {}).evos };
}

/** Which attacking stat the set should use: 'physical' / 'special' / 'mixed', plus how clear-cut it is. */
export function attackerProfile(dex, set) {
  const { bs, ability } = statsFor(dex, set);
  let atk = bs.atk ?? 80; const spa = bs.spa ?? 80;
  if (['hugepower', 'purepower'].includes(toId(ability))) atk *= 2;
  const ratio = Math.max(atk, spa) / Math.max(1, Math.min(atk, spa));
  const baseCat = ratio >= 1.15 ? (atk > spa ? 'physical' : 'special') : 'mixed';
  const ate = ATE[toId(ability)] || null; const lv = toId(ability) === 'liquidvoice';
  const mv = (set.moves || []).map((m) => moveInfo(dex, m)).filter(Boolean).map((m) => {
    const raw = dex.moves[m.id] || {};
    const type = ate && m.type === 'Normal' && m.attack ? ate : lv && (raw.flags || {}).sound && m.attack ? 'Water' : m.type;
    return type === m.type ? m : { ...m, type, role: type + m.role.slice(m.role.indexOf('|')) };
  });
  const main = mv.filter((m) => m.attack && !m.statFree && !m.utility);
  let cat = baseCat;
  if (cat === 'mixed') {
    const p = main.filter((m) => m.cat === 'Physical').length; const s = main.filter((m) => m.cat === 'Special').length;
    if (p !== s) cat = p > s ? 'physical' : 'special';
    else {
      const [inc, dec] = NATURES[set.nature] || [];
      const a = (bs.atk ?? 80) + ((set.sp || {}).atk || 0) + (inc === 'atk' ? 10 : 0) - (dec === 'atk' ? 10 : 0);
      const b = (bs.spa ?? 80) + ((set.sp || {}).spa || 0) + (inc === 'spa' ? 10 : 0) - (dec === 'spa' ? 10 : 0);
      cat = a > b ? 'physical' : b > a ? 'special' : 'mixed';
    }
  }
  return { cat, ratio, baseCat, moves: mv, main };
}

export function issues(dex, set, opts = {}) {
  const { trickRoom = false, ref = null } = opts;
  const out = [];
  const hard = (field, code, text, extra = {}) => out.push({ level: 'hard', field, code, text, ...extra });
  const soft = (field, code, text, extra = {}) => out.push({ level: 'soft', field, code, text, ...extra });
  const prof = attackerProfile(dex, set);
  const mv = prof.moves;
  const ids = new Set(mv.map((m) => m.id));
  const attacks = mv.filter((m) => m.attack);
  const status = mv.filter((m) => !m.attack);
  const item = toId(set.item);
  const itemName = (dex.items[item] || {}).name || set.item;
  const ab = toId(set.ability);
  const { evos } = statsFor(dex, set);
  // ---- items
  if (CHOICE.has(item)) {
    const bad = status.filter((m) => !CHOICE_OK_STATUS.has(m.id));
    if (bad.length) hard('item', 'choice-status', `${itemName} with ${bad.map((m) => m.name).join(' / ')} (Choice locks it into one move)`, { moves: bad.map((m) => m.name) });
  }
  if (item === 'assaultvest' && status.length) hard('item', 'av-status', `Assault Vest blocks status moves (${status.map((m) => m.name).join(' / ')})`, { moves: status.map((m) => m.name) });
  if (ATTACKER_ITEMS.has(item) && attacks.length < 2 && item !== 'assaultvest') hard('item', 'attacker-item', `${itemName} on a set with ${attacks.length} attack${attacks.length === 1 ? '' : 's'}`);
  if (item === 'choiceband' || item === 'choicespecs') {
    const want = item === 'choiceband' ? 'Physical' : 'Special';
    const main = prof.main.length ? prof.main : attacks.filter((m) => !m.statFree);
    const n = main.filter((m) => m.cat === want).length;
    if (!n || n < main.length - n) hard('item', 'choice-cat', `${itemName} but the attacks are mostly ${want === 'Physical' ? 'special' : 'physical'}`);
  }
  if (item === 'eviolite' && !(evos && evos.length)) hard('item', 'eviolite', 'Eviolite only works on Pokémon that can still evolve');
  if (item === 'lightclay' && ![...ids].some((x) => SCREENS.has(x))) hard('item', 'lightclay', 'Light Clay without Reflect / Light Screen / Aurora Veil');
  if (ROCKS[item]) {
    const r = ROCKS[item];
    if (!r.moves.some((x) => ids.has(x)) && !r.abilities.includes(ab)) hard('item', 'rock', `${itemName} but it doesn't set ${r.what}`);
  }
  if (TYPE_ITEMS[item] && !attacks.some((m) => m.type === TYPE_ITEMS[item])) hard('item', 'type-item', `${itemName} with no ${TYPE_ITEMS[item]} attack`);
  // ---- redundant attacks: same type and same role (Play Rough + Moonblast, Flamethrower + Heat Wave is fine: spread vs single)
  const byRole = new Map();
  for (const m of attacks) { if (m.special) continue; if (!byRole.has(m.role)) byRole.set(m.role, []); byRole.get(m.role).push(m); }
  for (const list of byRole.values()) {
    if (list.length < 2) continue;
    // keep the one in the right category / stronger; flag the rest
    const want = prof.cat === 'physical' ? 'Physical' : prof.cat === 'special' ? 'Special' : null;
    const ranked = [...list].sort((a, b) => ((b.cat === want) - (a.cat === want)) || b.bp - a.bp);
    for (const m of ranked.slice(1)) hard('move', 'redundant', `${m.name} does the same job as ${ranked[0].name}`, { moves: [m.name] });
  }
  // ---- wrong category for the attacker
  if (prof.cat !== 'mixed') {
    const want = prof.cat === 'physical' ? 'Physical' : 'Special';
    for (const m of attacks) {
      if (m.cat === want || m.statFree || m.utility) continue;
      const clear = prof.baseCat === prof.cat && prof.ratio >= 1.3;
      (clear ? hard : soft)('move', 'off-category', `${m.name} is ${m.cat.toLowerCase()} but ${set.species} attacks with ${prof.cat === 'physical' ? 'Attack' : 'Sp. Atk'}`, { moves: [m.name] });
    }
  }
  // ---- nature
  const [inc, dec] = NATURES[set.nature] || [null, null];
  const usesP = attacks.some((m) => m.cat === 'Physical' && !m.statFree);
  const usesS = attacks.some((m) => m.cat === 'Special' && !m.statFree);
  if (inc === 'atk' && !usesP) hard('nature', 'nature-boost', `${set.nature} boosts Attack but it has no physical attacks`);
  if (inc === 'spa' && !usesS) hard('nature', 'nature-boost', `${set.nature} boosts Sp. Atk but it has no special attacks`);
  if (dec === 'atk' && prof.cat === 'physical' && usesP) hard('nature', 'nature-cut', `${set.nature} lowers Attack, its main attacking stat`);
  if (dec === 'spa' && prof.cat === 'special' && usesS) hard('nature', 'nature-cut', `${set.nature} lowers Sp. Atk, its main attacking stat`);
  // minus-Speed natures are a real choice on slow / bulky Pokémon even without Trick Room (Sassy Grimmsnarl, Quiet Torkoal),
  // so this is only a penalty
  if (MIN_SPEED.has(set.nature) && !trickRoom && !ids.has('trickroom')) soft('nature', 'min-speed', `${set.nature} lowers Speed without Trick Room`);
  if (!inc || inc === dec) soft('nature', 'neutral', `${set.nature} does nothing`);
  // ---- Stat Points
  const sp = set.sp || {};
  if ((sp.atk || 0) >= 16 && !usesP) hard('sp', 'sp-atk', `${sp.atk} Stat Points in Attack with no physical attacks`);
  if ((sp.spa || 0) >= 16 && !usesS) hard('sp', 'sp-spa', `${sp.spa} Stat Points in Sp. Atk with no special attacks`);
  if ((sp.spe || 0) >= 16 && (trickRoom || MIN_SPEED.has(set.nature))) soft('sp', 'sp-spe', 'Speed investment under Trick Room');
  // ---- role identity vs the reference set (the user's original for this Pokémon)
  if (ref && toId(ref.species) === toId(set.species)) {
    const rmv = (ref.moves || []).map((m) => moveInfo(dex, m)).filter(Boolean);
    const had = rmv.filter((m) => REDIRECT.has(m.id) && m.id !== 'allyswitch');
    if (had.length && !mv.some((m) => REDIRECT.has(m.id) && m.id !== 'allyswitch')) hard('move', 'role-redirect', `dropped ${had[0].name}, the reason it's on the team`, { need: had[0].name });
    for (const key of ['fakeout', 'tailwind', 'trickroom']) if (rmv.some((m) => m.id === key) && !ids.has(key)) soft('move', 'role-' + key, `dropped ${dex.moves[key].name}`);
    const refAttacks = rmv.filter((m) => m.attack).length;
    if (refAttacks >= 3 && attacks.length < 2) hard('move', 'role-attacker', `attacker left with ${attacks.length} attack${attacks.length === 1 ? '' : 's'}`);
    if (rmv.filter((m) => !m.attack && !['protect', 'detect'].includes(m.id)).length >= 2 && !status.some((m) => !['protect', 'detect'].includes(m.id))) soft('move', 'role-support', 'support set lost all its support moves');
  } else if (attacks.length === 0 && !status.some((m) => REDIRECT.has(m.id) || ['trickroom', 'tailwind', 'perishsong'].includes(m.id))) soft('move', 'no-attacks', 'no attacks');
  return out;
}

const hardScore = (dex, set, opts) => hardIssues(dex, set, opts).reduce((a, x) => a + ((x.moves || []).length || 1), 0);
export const hardIssues = (dex, set, opts) => issues(dex, set, opts).filter((x) => x.level === 'hard');
export const softPenalty = (dex, set, opts) => issues(dex, set, opts).filter((x) => x.level === 'soft').length;

/** Best coherent nature from candidates for this set. */
function pickNature(dex, set, natures, opts) {
  const prof = attackerProfile(dex, set);
  const { bs } = statsFor(dex, set);
  const fast = (bs.spe ?? 80) >= 80 && !opts.trickRoom;
  const used = prof.cat === 'physical' ? 'atk' : prof.cat === 'special' ? 'spa' : null;
  const unused = prof.cat === 'physical' ? 'spa' : prof.cat === 'special' ? 'atk' : null;
  const score = (n) => {
    const [inc, dec] = NATURES[n] || [];
    if (hardIssues(dex, { ...set, nature: n }, opts).some((x) => x.field === 'nature')) return -99;
    let s = 0;
    if (!inc || inc === dec) s -= 2;
    if (dec === unused) s += 2; else if (dec === 'atk' && !prof.moves.some((m) => m.attack && m.cat === 'Physical')) s += 2;
    if (used && inc === used) s += fast ? 2 : 3;
    if (fast && inc === 'spe') s += 3;
    if (opts.trickRoom && dec === 'spe') s += 2;
    if (!prof.moves.some((m) => m.attack) && (inc === 'def' || inc === 'spd')) s += 2;
    if (n === set.nature) s += 0.5;
    return s;
  };
  return [...natures].sort((a, b) => score(b) - score(a))[0];
}

/**
 * Repair hard issues. opts: { locks: { item, ability, nature, moves: [bool x4], sp: Set }, ref, trickRoom,
 *   itemCandidates(): [names], moveCandidates(j): [names], natureCandidates(): [names], pick(list) }
 * Never changes a locked field (an issue there becomes a warning).
 */
export function repair(dex, set0, opts = {}) {
  const set = { ...set0, moves: [...(set0.moves || [])], sp: { ...(set0.sp || {}) } };
  const L = opts.locks || {}; const lockMoves = L.moves || [];
  const repairs = []; const warnings = [];
  const pick = opts.pick || ((l) => l[0]);
  const warned = new Set();
  const lockedWarn = (x) => { if (!warned.has(x.code + x.text)) { warned.add(x.code + x.text); warnings.push(x.text + ' (locked, left as is)'); } };
  for (let pass = 0; pass < 8; pass++) {
    const hs = hardIssues(dex, set, opts).filter((x) => !warned.has(x.code + x.text));
    if (!hs.length) break;
    const x = hs[0];
    let fixed = false;
    const okAfter = (s, field) => !hardIssues(dex, s, opts).some((y) => y.field === field && (field !== 'move' || y.code === x.code));
    if (x.field === 'item') {
      if (!L.item) {
        const cands = (opts.itemCandidates ? opts.itemCandidates() : []).filter((it) => it !== set.item && okAfter({ ...set, item: it }, 'item'));
        const it = pick(cands);
        if (it) { repairs.push(`${x.text} → ${it}`); set.item = it; fixed = true; }
      }
      // locked item (or nothing fits): swap out the conflicting moves instead
      if (!fixed && x.moves && opts.moveCandidates) fixed = replaceMoves(x.moves, true);
      if (!fixed && !L.item && !set.item) fixed = true;
    } else if (x.field === 'move') {
      if (x.need) {
        const j = worstSlot();
        if (j >= 0) { repairs.push(`${x.text}: kept ${x.need} instead of ${set.moves[j]}`); set.moves[j] = x.need; fixed = true; }
      } else if (x.code === 'role-attacker') {
        fixed = addAttack();
      } else fixed = replaceMoves(x.moves || [], false);
    } else if (x.field === 'nature') {
      if (!L.nature && opts.natureCandidates) {
        const n = pickNature(dex, set, opts.natureCandidates(), opts);
        if (n && n !== set.nature && okAfter({ ...set, nature: n }, 'nature')) { repairs.push(`${x.text} → ${n}`); set.nature = n; fixed = true; }
      }
    } else if (x.field === 'sp') {
      const k = x.code === 'sp-atk' ? 'atk' : 'spa';
      if (!(L.sp && L.sp.has && (L.sp.has(k) || L.sp.has('hp')))) {
        const mv = set.sp[k] || 0; set.sp[k] = 0;
        const room = Math.max(0, 32 - (set.sp.hp || 0));
        set.sp.hp = (set.sp.hp || 0) + Math.min(mv, room);
        const rest = mv - Math.min(mv, room);
        if (rest) { const d = (set.sp.def || 0) <= (set.sp.spd || 0) ? 'def' : 'spd'; set.sp[d] = Math.min(32, (set.sp[d] || 0) + rest); }
        repairs.push(`${x.text} → moved to HP / bulk`); fixed = true;
      }
    }
    if (!fixed) lockedWarn(x);
  }
  return { set, repairs, warnings };

  function freeIdx(name) { const j = set.moves.indexOf(name); return j >= 0 && !lockMoves[j] ? j : -1; }
  function worstSlot() {
    // a free slot holding the least useful move (redundant / off-category attack first, then weakest attack)
    const hs = hardIssues(dex, set, opts).concat(issues(dex, set, opts).filter((y) => y.level === 'soft'));
    for (const y of hs) for (const m of y.moves || []) { const j = freeIdx(m); if (j >= 0 && !REDIRECT.has(toId(m))) return j; }
    let best = -1; let bp = 1e9;
    set.moves.forEach((m, j) => { if (lockMoves[j]) return; const i = moveInfo(dex, m); if (!i || REDIRECT.has(i.id) || ['protect', 'detect'].includes(i.id)) return; if (i.attack && i.bp < bp) { bp = i.bp; best = j; } });
    if (best < 0) set.moves.forEach((m, j) => { if (best < 0 && !lockMoves[j] && !['protect', 'detect'].includes(toId(m))) best = j; });
    return best;
  }
  function candidatesFor(j, wantAttack) {
    const c = (opts.moveCandidates ? opts.moveCandidates(j) : []).filter((m) => !set.moves.includes(m));
    return c.filter((m) => {
      const i = moveInfo(dex, m); if (!i) return false;
      if (wantAttack && !i.attack) return false;
      const t = { ...set, moves: set.moves.map((v, k) => (k === j ? m : v)) };
      return hardScore(dex, t, opts) < hardScore(dex, set, opts);
    });
  }
  function replaceMoves(names, wantAttack) {
    let any = false;
    for (const name of names) {
      const j = freeIdx(name); if (j < 0) continue;
      const c = candidatesFor(j, wantAttack);
      const m = pick(c);
      if (m) { repairs.push(`${name} → ${m} (${wantAttack ? 'fits the item' : 'no overlap'})`); set.moves[j] = m; any = true; }
    }
    return any;
  }
  function addAttack() {
    for (let j = set.moves.length - 1; j >= 0; j--) {
      if (lockMoves[j]) continue;
      const i = moveInfo(dex, set.moves[j]); if (!i || i.attack || REDIRECT.has(i.id) || ['protect', 'detect'].includes(i.id)) continue;
      const m = pick(candidatesFor(j, true));
      if (m) { repairs.push(`${set.moves[j]} → ${m} (keeps it an attacker)`); set.moves[j] = m; return true; }
    }
    return false;
  }
}

/** Weight multiplier for proposing a move into slot j of a set: 0 for hard conflicts, 0.2 per soft smell. */
export function moveFit(dex, set, j, move, opts = {}) {
  const t = { ...set, moves: [...set.moves] };
  while (t.moves.length <= j) t.moves.push(move);
  t.moves[j] = move;
  const is = issues(dex, t, opts).filter((x) => x.field === 'move' || x.field === 'item');
  const before = issues(dex, set, opts).filter((x) => x.field === 'move' || x.field === 'item');
  const h = is.filter((x) => x.level === 'hard').length - before.filter((x) => x.level === 'hard').length;
  if (h > 0) return 0;
  const s = is.filter((x) => x.level === 'soft').length - before.filter((x) => x.level === 'soft').length;
  return s > 0 ? Math.pow(0.2, s) : 1;
}
export function itemFit(dex, set, item, opts = {}) {
  const h = hardIssues(dex, { ...set, item }, opts).filter((x) => x.field === 'item').length;
  return h ? 0 : 1;
}
