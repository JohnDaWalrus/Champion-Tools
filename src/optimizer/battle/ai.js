import { fieldFromBattle, fieldFromTracker } from '../lib/fieldConds.js';
// ES-module port of backend/battle/ai.js (desktop v5). Logic unchanged; Node-only bits replaced.
/**
 * Shared battle brain for the Pokémon Champions Optimizer.
 *
 *  - loadShowdown(): the bundled Showdown master build (engine/showdown), or the npm package as a fallback
 *  - classify(): what kind of decision a move is (attack, spread, ally boost, redirect, speed control, ...)
 *  - Tracker: follows the battle protocol from one side's view (HP, boosts, status, field, who is where)
 *  - ChampionsAI: a competitive doubles/singles AI. It values support moves properly: Decorate / Helping Hand /
 *    Coaching / Howl / Instruct / After You / Pollen Puff / Heal Pulse / Life Dew target the *ally* (negative
 *    target slots), Follow Me / Rage Powder redirect, Tailwind / Trick Room / screens / weather / terrain are set
 *    when they help, status and disruption moves are used on sensible targets. Damage is estimated from real
 *    stats, so a Decorated partner really does hit harder.
 *  - Imitation ("AI plays like me"): an optional learned style blends the player's own tendencies into the
 *    AI's choices (a learned bias, not a perfect copy).
 *  - formatLine(): readable battle log text.
 */
import SDB from '../../engine/showdown.bundle.js';
import * as planLib from './plan.js';

// Macrotask scheduler (setImmediate isn't available in browsers / workers)
const setImmediate = (() => {
  if (typeof globalThis.setImmediate === 'function') return globalThis.setImmediate.bind(globalThis);
  if (typeof MessageChannel !== 'undefined') {
    const ch = new MessageChannel(); const q = [];
    ch.port1.onmessage = () => { const f = q.shift(); if (f) f(); };
    return (f) => { q.push(f); ch.port2.postMessage(0); };
  }
  return (f) => setTimeout(f, 0);
})();
export { setImmediate };

const SD = { ps: SDB, BattlePlayer: SDB.BattlePlayer, version: SDB.VERSION, dir: null };
const { Dex } = SD.ps;
const dex = (() => { try { return Dex.mod('champions'); } catch (e) { return Dex; } })();
planLib.setDex(dex);

// ------------------------------------------------------------------ move classification
const PROTECT = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct', 'maxguard']);
const ALLY_BOOST = new Set(['decorate', 'helpinghand', 'coaching', 'howl', 'instruct', 'afteryou', 'aromaticmist', 'flowershield', 'gearup', 'magneticflux', 'acupressure']);
const ALLY_HEAL = new Set(['healpulse', 'lifedew', 'floralhealing', 'junglehealing', 'lunarblessing', 'pollenpuff']);
const REDIRECT = new Set(['followme', 'ragepowder', 'spotlight']);
const SPEED_FIELD = new Set(['tailwind', 'trickroom']);
const SPEED_DROP = new Set(['icywind', 'electroweb', 'bulldoze', 'rocktomb', 'scaryface', 'stringshot', 'cottonspore', 'thunderwave', 'glare', 'nuzzle']);
const STATUS = new Set(['spore', 'sleeppowder', 'hypnosis', 'yawn', 'willowisp', 'toxic', 'poisonpowder', 'stunspore', 'thunderwave', 'glare', 'darkvoid', 'lovelykiss', 'sing', 'grasswhistle', 'confuseray', 'swagger']);
const DISRUPT = new Set(['taunt', 'encore', 'disable', 'imprison', 'quash', 'torment', 'snarl', 'faketears', 'charm', 'featherdance', 'eerieimpulse', 'nobleroar', 'partingshot', 'memento', 'trick', 'switcheroo', 'knockoff', 'haze', 'clearsmog', 'roar', 'whirlwind', 'perishsong']);
const FIELD = new Set(['reflect', 'lightscreen', 'auroraveil', 'raindance', 'sunnyday', 'sandstorm', 'snowscape', 'hail', 'chillyreception',
  'grassyterrain', 'electricterrain', 'psychicterrain', 'mistyterrain', 'wideguard', 'quickguard', 'craftyshield', 'matblock', 'safeguard', 'gravity', 'stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
const PIVOT = new Set(['uturn', 'voltswitch', 'flipturn', 'partingshot', 'teleport', 'shedtail', 'chillyreception']);
const RECOVER = new Set(['recover', 'slackoff', 'roost', 'moonlight', 'synthesis', 'softboiled', 'milkdrink', 'shoreup', 'wish', 'strengthsap', 'morningsun', 'rest', 'lunarblessing', 'junglehealing']);
const WEATHER_OF = { raindance: 'RainDance', sunnyday: 'SunnyDay', sandstorm: 'Sandstorm', snowscape: 'Snowscape', hail: 'Snowscape', chillyreception: 'Snowscape' };
const TERRAIN_OF = { grassyterrain: 'Grassy Terrain', electricterrain: 'Electric Terrain', psychicterrain: 'Psychic Terrain', mistyterrain: 'Misty Terrain' };
const SCREEN = { reflect: 'Reflect', lightscreen: 'Light Screen', auroraveil: 'Aurora Veil' };

const CATEGORIES = ['attack', 'spread', 'fakeout', 'protect', 'ally_boost', 'ally_heal', 'redirect', 'speed_control', 'status', 'disrupt',
  'field', 'setup', 'recover', 'pivot', 'switch'];

function isSetup(mv) {
  if (mv.category !== 'Status') return false;
  const b = (mv.boosts && (mv.target === 'self' || mv.target === 'adjacentAllyOrSelf')) ? mv.boosts : (mv.self && mv.self.boosts);
  if (!b && mv.boosts && mv.target === 'self') return true;
  return !!b && Object.values(b).some((v) => v > 0) && (mv.target === 'self' || mv.target === 'allySide' || mv.target === 'allies');
}

/** Decision kind of a move (targetsAlly: the chosen target is the partner, e.g. Pollen Puff to heal). */
function classify(moveId, targetsAlly = false) {
  const mv = dex.moves.get(moveId);
  const id = mv.id;
  if (!mv.exists) return 'attack';
  if (id === 'fakeout' || id === 'firstimpression') return 'fakeout';
  if (PROTECT.has(id)) return 'protect';
  if (targetsAlly && ALLY_HEAL.has(id)) return 'ally_heal';
  if (ALLY_BOOST.has(id)) return 'ally_boost';
  if (ALLY_HEAL.has(id) && mv.category === 'Status') return 'ally_heal';
  if (REDIRECT.has(id)) return 'redirect';
  if (SPEED_FIELD.has(id) || SPEED_DROP.has(id)) return 'speed_control';
  if (PIVOT.has(id) && (mv.category === 'Status' || id !== 'uturn' || true)) { if (PIVOT.has(id)) return 'pivot'; }
  if (STATUS.has(id)) return 'status';
  if (FIELD.has(id) || WEATHER_OF[id] || TERRAIN_OF[id]) return 'field';
  if (RECOVER.has(id)) return 'recover';
  if (DISRUPT.has(id)) return 'disrupt';
  if (isSetup(mv)) return 'setup';
  if (mv.category === 'Status') return 'status';
  if (['allAdjacentFoes', 'allAdjacent'].includes(mv.target)) return 'spread';
  return 'attack';
}

// ------------------------------------------------------------------ helpers
const hpFrac = (cond) => {
  if (!cond) return 1;
  if (/fnt/.test(cond)) return 0;
  const m = /^(\d+)\/(\d+)/.exec(cond);
  return m ? (+m[1] / +m[2]) : 1;
};
const statusOf = (cond) => { const m = /\s(par|brn|slp|frz|psn|tox)$/.exec(cond || ''); return m ? m[1] : ''; };
const speciesOf = (details) => (details || '').split(',')[0].trim();
const BOOST_MULT = (n) => (n >= 0 ? (2 + n) / 2 : 2 / (2 - n));
const toID = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function natureMult(nature, stat) {
  const n = dex.natures.get(nature || 'Serious');
  if (!n || !n.exists) return 1;
  return n.plus === stat ? 1.1 : n.minus === stat ? 0.9 : 1;
}
/** Champions level-50 stat estimate for an opponent we can't see (typical 0-32 Stat Point investment). */
function estStat(species, stat, sp = 16) {
  const s = dex.species.get(species);
  if (!s.exists) return stat === 'hp' ? 160 : 100;
  const base = s.baseStats[stat];
  return stat === 'hp' ? base + sp + 75 : Math.floor(base + sp + 20);
}

// ------------------------------------------------------------------ protocol tracker
class Tracker {
  constructor(sideId) {
    this.sideId = sideId; // 'p1' / 'p2' (may be learned from the first request)
    this.turn = 0;
    this.slots = {}; // 'p1a' -> {species, hp, status, boosts, since, lastMove, protectStreak, megaed}
    this.weather = '';
    this.terrain = '';
    this.trickRoom = false;
    this.sideConds = { p1: {}, p2: {}};
    this.teams = { p1: [], p2: [] }; // team preview species
    this.lastMoveBySide = { p1: null, p2: null };
    this.winner = null;
    this.megaUsed = { p1: false, p2: false };
  }

  slot(ident) {
    const key = ident.slice(0, 3);
    if (!this.slots[key]) this.slots[key] = { species: '', hp: 1, status: '', boosts: {}, since: 0, lastMove: null, protectStreak: 0, volatiles: {} };
    return this.slots[key];
  }

  line(line) {
    if (!line.startsWith('|')) return;
    const p = line.split('|');
    const cmd = p[1];
    switch (cmd) {
      case 'turn': this.turn = parseInt(p[2], 10) || this.turn; for (const s of Object.values(this.slots)) delete s.volatiles.protectThisTurn; break;
      case 'poke': { const side = p[2]; if (this.teams[side]) this.teams[side].push(speciesOf(p[3])); break; }
      case 'switch': case 'drag': case 'replace': {
        const s = this.slot(p[2]);
        s.species = speciesOf(p[3]); s.hp = hpFrac(p[4]); s.status = statusOf(p[4]);
        if (cmd !== 'replace') { s.boosts = {}; s.since = this.turn; s.lastMove = null; s.protectStreak = 0; s.volatiles = {}; }
        s.ident = p[2];
        break;
      }
      case 'detailschange': case '-formechange': { const s = this.slot(p[2]); s.species = speciesOf(p[3]); break; }
      case '-mega': { this.megaUsed[p[2].slice(0, 2)] = true; this.slot(p[2]).megaed = true; break; }
      case '-ability': this.slot(p[2]).ability = p[3]; break;
      case '-endability': this.slot(p[2]).ability = ''; break;
      case '-damage': case '-heal': case '-sethp': { const s = this.slot(p[2]); s.hp = hpFrac(p[3]); const st = statusOf(p[3]); if (st || /fnt/.test(p[3])) s.status = st; break; }
      case 'faint': { const s = this.slot(p[2]); s.hp = 0; break; }
      case '-status': this.slot(p[2]).status = p[3]; break;
      case '-curestatus': this.slot(p[2]).status = ''; break;
      case '-boost': case '-unboost': {
        const s = this.slot(p[2]); const k = p[3]; const n = (parseInt(p[4], 10) || 0) * (cmd === '-boost' ? 1 : -1);
        s.boosts[k] = Math.max(-6, Math.min(6, (s.boosts[k] || 0) + n)); break;
      }
      case '-setboost': this.slot(p[2]).boosts[p[3]] = parseInt(p[4], 10) || 0; break;
      case '-clearboost': case '-clearnegativeboost': this.slot(p[2]).boosts = {}; break;
      case '-clearallboost': for (const s of Object.values(this.slots)) s.boosts = {}; break;
      case 'move': {
        const s = this.slot(p[2]); const id = toID(p[3]);
        s.protectStreak = PROTECT.has(id) ? s.protectStreak + 1 : 0;
        s.lastMove = id; this.lastMoveBySide[p[2].slice(0, 2)] = id;
        break;
      }
      case '-weather': this.weather = p[2] === 'none' ? '' : p[2]; break;
      case '-fieldstart': {
        if (/Trick Room/.test(p[2])) this.trickRoom = true;
        const t = /(Grassy|Electric|Psychic|Misty) Terrain/.exec(p[2]); if (t) this.terrain = t[0];
        break;
      }
      case '-fieldend': if (/Trick Room/.test(p[2])) this.trickRoom = false; if (/Terrain/.test(p[2])) this.terrain = ''; break;
      case '-sidestart': { const side = p[2].slice(0, 2); const c = p[3].replace(/^move: /, ''); this.sideConds[side][c] = this.turn; break; }
      case '-sideend': { const side = p[2].slice(0, 2); const c = p[3].replace(/^move: /, ''); delete this.sideConds[side][c]; break; }
      case 'win': this.winner = p[2]; break;
      default: break;
    }
  }

  foeSide() { return this.sideId === 'p1' ? 'p2' : 'p1'; }
  actives(side) {
    return Object.entries(this.slots).filter(([k, s]) => k.startsWith(side) && s.hp > 0 && s.species)
      .map(([k, s]) => ({ key: k, pos: 'abc'.indexOf(k[2]) + 1, ...s }));
  }
}

// ------------------------------------------------------------------ damage estimate
function typeMult(moveType, defTypes) {
  if (!dex.getImmunity(moveType, defTypes)) return 0;
  return Math.pow(2, dex.getEffectiveness(moveType, defTypes));
}

/** Rough expected damage as a fraction of the target's max HP (0..), for move scoring. */
function estimateDamage(mv, att, def, ctx) {
  if (mv.ohko) return ohkoValue(mv, att, def);
  if (mv.category === 'Status' || !mv.basePower) {
    if (mv.damage === 'level' || mv.id === 'seismictoss' || mv.id === 'nightshade') {
      const dt = dex.species.get(def.species);
      if (dt.exists && typeMult(mv.type, dt.types) === 0) return 0;
      return 50 / estStat(def.species, 'hp');
    }
    return 0;
  }
  const atkSpecies = dex.species.get(att.species);
  const defSpecies = dex.species.get(def.species);
  if (!atkSpecies.exists || !defSpecies.exists) return 0.2;
  let type = mv.type;
  let bp = mv.basePower;
  if (mv.id === 'weatherball' && ctx.weather) { bp = 100; type = /Sun/.test(ctx.weather) ? 'Fire' : /Rain/.test(ctx.weather) ? 'Water' : /Sand/.test(ctx.weather) ? 'Rock' : /Snow|Hail/.test(ctx.weather) ? 'Ice' : type; }
  const eff = typeMult(type, defSpecies.types);
  if (eff === 0) return 0;
  const defAbility = toID(def.ability || (defSpecies.abilities && defSpecies.abilities[0]) || '');
  if ((defAbility === 'levitate' && type === 'Ground') || (defAbility === 'flashfire' && type === 'Fire') ||
      (['waterabsorb', 'stormdrain', 'dryskin'].includes(defAbility) && type === 'Water') ||
      (['voltabsorb', 'lightningrod', 'motordrive'].includes(defAbility) && type === 'Electric') ||
      (defAbility === 'sapsipper' && type === 'Grass')) return 0;
  const physical = mv.category === 'Physical';
  const aKey = mv.id === 'bodypress' ? 'def' : (physical ? 'atk' : 'spa');
  const dKey = (physical || ['psyshock', 'psystrike', 'secretsword'].includes(mv.id)) ? 'def' : 'spd';
  const aStat = (att.stats && att.stats[aKey]) || estStat(att.species, aKey, 24);
  const A = aStat * BOOST_MULT((att.boosts || {})[aKey] || 0);
  const D = estStat(def.species, dKey, 12) * BOOST_MULT((def.boosts || {})[dKey] || 0);
  const HP = def.maxhp || estStat(def.species, 'hp', 12);
  let dmg = (Math.floor((22 * bp * A) / D) / 50 + 2);
  const stab = atkSpecies.types.includes(type) ? (toID(att.ability) === 'adaptability' ? 2 : 1.5) : 1;
  dmg *= stab * eff;
  if (ctx.spread) dmg *= 0.75;
  if (/Sun/.test(ctx.weather || '')) dmg *= type === 'Fire' ? 1.5 : type === 'Water' ? 0.5 : 1;
  if (/Rain/.test(ctx.weather || '')) dmg *= type === 'Water' ? 1.5 : type === 'Fire' ? 0.5 : 1;
  if (ctx.terrain === 'Grassy Terrain' && type === 'Grass') dmg *= 1.3;
  if (ctx.terrain === 'Electric Terrain' && type === 'Electric') dmg *= 1.3;
  if (ctx.terrain === 'Psychic Terrain' && type === 'Psychic') dmg *= 1.3;
  if (ctx.helpingHand) dmg *= 1.5;
  const screens = ctx.foeScreens || {};
  if ((physical && (screens.Reflect || screens['Aurora Veil'])) || (!physical && (screens['Light Screen'] || screens['Aurora Veil']))) dmg *= 2 / 3;
  if (att.status === 'brn' && physical && toID(att.ability) !== 'guts') dmg *= 0.5;
  const item = toID(att.item);
  if (item === 'lifeorb') dmg *= 1.3;
  else if ((item === 'choiceband' && physical) || (item === 'choicespecs' && !physical)) dmg *= 1.5;
  else if (item === 'expertbelt' && eff > 1) dmg *= 1.2;
  const hits = mv.multihit ? (Array.isArray(mv.multihit) ? (toID(att.ability) === 'skilllink' ? mv.multihit[1] : 3) : mv.multihit) : 1;
  dmg *= hits * 0.925; // average roll
  const acc = mv.accuracy === true ? 1 : (mv.accuracy || 100) / 100;
  return (dmg / HP) * acc;
}

/**
 * OHKO moves (Fissure, Horn Drill, Guillotine, Sheer Cold): expected "damage" = hit chance x a KO.
 * No Guard on either side makes them always hit; they fail on Sturdy and immune targets (Ghost vs Horn Drill /
 * Guillotine, Flying / Levitate vs Fissure, Ice types vs Sheer Cold), and Sheer Cold is 20% from non-Ice users.
 */
function ohkoValue(mv, att, def) {
  const ds = dex.species.get(def.species);
  const as = dex.species.get(att.species);
  if (ds.exists) {
    if (!dex.getImmunity(mv.type, ds.types)) return 0;
    if (mv.ohko === 'Ice' && ds.types.includes('Ice')) return 0;
  }
  const defAb = toID(def.ability || '');
  const defMaybe = ds.exists ? Object.values(ds.abilities).map(toID) : [];
  if (defAb === 'sturdy') return 0;
  if (mv.type === 'Ground' && (defAb === 'levitate' || (!defAb && defMaybe.length === 1 && defMaybe[0] === 'levitate'))) return 0;
  const attAb = toID(att.accAbility || att.ability || '');
  let acc = (mv.accuracy === true ? 100 : mv.accuracy || 30) / 100;
  if (mv.ohko === 'Ice' && as.exists && !as.types.includes('Ice')) acc = 0.2;
  if (attAb === 'noguard' || defAb === 'noguard') acc = 1;
  const sturdyRisk = !defAb && defMaybe.includes('sturdy') ? 0.5 : 1;
  return 1.05 * (def.hp ?? 1) * acc * sturdyRisk;
}

// ------------------------------------------------------------------ the AI
class ChampionsAI extends SD.BattlePlayer {
  /**
   * opts: { seed: [4 ints], order: [1..6] team preview order, style: learned style or null,
   *         onDecision: fn(records) for logging, countMoves: bool }
   */
  constructor(stream, opts = {}) {
    super(stream, false);
    this.prng = new SD.ps.PRNG(opts.seed || [1, 2, 3, 4]);
    this.order = opts.order || null;
    this.style = opts.style && opts.style.weight > 0 ? opts.style : null;
    this.tracker = new Tracker(null);
    this.pending = null;
    this.moveCounts = {};
    this.categoryCounts = {};
    this.lastChoice = null;
    this.supportLog = [];
    this.planExec = opts.plan && (opts.plan.rules || []).length ? new planLib.PlanExec(opts.plan) : null;
    this.battleOf = opts.battle || null; // () => the Showdown Battle, for field conditions (weather, terrain, Tailwind, TR, screens)
  }

  // The field at decision time, read from the real Battle (it's waiting for our choice, so this is exactly what we act on).
  fieldState(ctx) {
    const b = this.battleOf && this.battleOf();
    if (b && b.field && b.sides) return fieldFromBattle(b, this.tracker.sideId || ctx.mySide);
    return fieldFromTracker(this.tracker, ctx.mySide, ctx.foeSide);
  }

  receiveLine(line) {
    if (line.startsWith('|request|')) {
      const req = JSON.parse(line.slice(9));
      if (req.side) this.tracker.sideId = req.side.id;
      this.reqCount = (this.reqCount || 0) + 1; // request sequence number (ties plan field marks to test samples)
      this.pending = req;
      // The turn's events arrive right after the request: decide once they've been read.
      setImmediate(() => { if (this.pending === req) { this.pending = null; this.decide(req); } });
      return;
    }
    if (line.startsWith('|error|')) return this.receiveError(new Error(line.slice(7)));
    this.tracker.line(line);
    if (this.planExec) this.planExec.line(line, this.tracker.sideId);
  }

  receiveError(error) {
    if (/\[(Invalid|Unavailable) choice\]/.test(error.message)) {
      if (/\[Invalid choice\]/.test(error.message)) this.choose('default');
      return;
    }
    throw error;
  }

  rand() { return this.prng.random(); }

  decide(req) {
    if (req.wait) return;
    if (req.teamPreview) {
      const n = req.side.pokemon.length;
      const order = (this.order || []).filter((x) => x >= 1 && x <= n);
      for (let i = 1; i <= n; i++) if (!order.includes(i)) order.push(i);
      return this.choose(`team ${order.join('')}`);
    }
    if (req.forceSwitch) return this.choose(this.chooseForceSwitch(req));
    if (req.active) return this.choose(this.chooseTurn(req));
    return this.choose('default');
  }

  // --------------------------------------------------------------- context
  context(req) {
    const t = this.tracker;
    const mySide = req.side.id;
    const foeSide = mySide === 'p1' ? 'p2' : 'p1';
    const foes = t.actives(foeSide);
    const mons = req.side.pokemon;
    return { t, mySide, foeSide, foes, mons, doubles: (req.active || []).length > 1 || (req.forceSwitch || []).length > 1 };
  }

  monInfo(req, i) {
    const m = req.side.pokemon[i];
    const key = `${req.side.id}${'abc'[i]}`;
    const tr = this.tracker.slots[key] || {};
    const [cur, max] = (/^(\d+)\/(\d+)/.exec(m.condition) || [0, 1, 1]).slice(1).map(Number);
    return { species: speciesOf(m.details), stats: m.stats, item: m.item, ability: m.ability || m.baseAbility, hp: hpFrac(m.condition),
      maxhp: max, status: statusOf(m.condition), boosts: tr.boosts || {}, since: tr.since ?? 0, lastMove: tr.lastMove,
      protectStreak: tr.protectStreak || 0, key, pos: i + 1, moves: m.moves, fainted: /fnt/.test(m.condition), commanding: m.commanding };
  }

  speedOf(info) {
    const base = info.stats ? info.stats.spe : estStat(info.species, 'spe', 16);
    let s = base * BOOST_MULT((info.boosts || {}).spe || 0);
    if (info.status === 'par') s *= 0.5;
    return s;
  }

  bestAttack(info, foes, ctx, extra = {}) {
    let best = 0;
    for (const mid of info.moves || []) {
      const mv = dex.moves.get(mid);
      if (!mv.exists || mv.category === 'Status') continue;
      const spread = ctx.doubles && ['allAdjacentFoes', 'allAdjacent'].includes(mv.target);
      let tot = 0;
      for (const f of foes) {
        const d = estimateDamage(mv, info, f, { ...ctx.field, spread, ...extra });
        tot = spread ? tot + d : Math.max(tot, d);
      }
      best = Math.max(best, tot);
    }
    return best;
  }

  // --------------------------------------------------------------- scoring one active's options
  scoreOptions(req, i, ctx, partnerPlan) {
    const me = this.monInfo(req, i);
    const active = req.active[i];
    const t = this.tracker;
    const field = { weather: t.weather, terrain: t.terrain, foeScreens: t.sideConds[ctx.foeSide] || {} };
    ctx.field = field;
    const allyIdx = ctx.doubles ? 1 - i : -1;
    const allyAlive = allyIdx >= 0 && req.side.pokemon[allyIdx] && !/fnt/.test(req.side.pokemon[allyIdx].condition) && req.active[allyIdx];
    const ally = allyAlive ? this.monInfo(req, allyIdx) : null;
    const foes = ctx.foes.length ? ctx.foes : [];
    const fresh = me.since >= t.turn - 0 && (t.turn - me.since) <= 0 ? true : (t.turn - me.since) < 1;
    const firstTurnOut = (t.turn - me.since) <= 1 && !me.lastMove;
    const mySpeed = this.speedOf(me);
    const foeSpeeds = foes.map((f) => estStat(f.species, 'spe', 20) * BOOST_MULT((f.boosts || {}).spe || 0));
    const slowerThanFoes = foeSpeeds.filter((s) => s > mySpeed).length;
    const teamSlow = (() => {
      const mine = req.side.pokemon.filter((p) => !/fnt/.test(p.condition)).map((p) => p.stats.spe);
      const avg = mine.reduce((a, b) => a + b, 0) / Math.max(1, mine.length);
      return avg < 85;
    })();
    if (partnerPlan.incomingAbility) me.accAbility = partnerPlan.incomingAbility;
    const allyBest = ally ? this.bestAttack(ally, foes, ctx) : 0;
    const opts = [];
    const add = (choice, score, moveId, cat, extra = {}) => opts.push({ choice, score, moveId, cat, ...extra });

    (active.moves || []).forEach((m, idx) => {
      if (m.disabled || (m.pp === 0 && m.maxpp)) return;
      const mv = dex.moves.get(m.id);
      const slot = idx + 1;
      const id = mv.id;
      let cat = classify(id);
      const tgt = m.target;
      // ---------------- attacks
      if (mv.category !== 'Status' && id !== 'fakeout' && id !== 'firstimpression') {
        const spread = ['allAdjacentFoes', 'allAdjacent'].includes(tgt) && ctx.doubles;
        if (spread || !ctx.doubles || !['normal', 'any', 'adjacentFoe'].includes(tgt)) {
          let tot = 0; let kos = 0;
          for (const f of foes) {
            const d = estimateDamage(mv, me, f, { ...field, spread, helpingHand: partnerPlan.helpingHand });
            tot += spread ? d : 0; if (!spread) tot = Math.max(tot, d);
            if (d >= f.hp) kos++;
          }
          if (tgt === 'allAdjacent' && ally) { // e.g. Earthquake also hits the partner
            const dAlly = estimateDamage(mv, me, ally, { ...field, spread: true });
            tot -= dAlly * 1.2;
          }
          let score = tot * 100 + kos * 30;
          if (SPEED_DROP.has(id)) score += 12 * foes.filter((f) => !(f.boosts && f.boosts.spe < 0)).length;
          if (PIVOT.has(id)) score += 6;
          if (mv.self && mv.self.volatileStatus === 'mustrecharge') score *= 0.5;
          if (mv.priority > 0) score *= (me.hp < 0.35 || foes.some((f) => f.hp < 0.25)) ? 1.3 : 1.0;
          if (id === 'protect') score = 0;
          add(`move ${slot}`, score, id, cat);
        } else {
          for (const f of foes) {
            const d = estimateDamage(mv, me, f, { ...field, helpingHand: partnerPlan.helpingHand });
            let score = d * 100 + (d >= f.hp ? 30 : 0);
            if (partnerPlan.target === f.pos && d < f.hp && (partnerPlan.dmg || 0) + d >= f.hp) score += 25; // focus fire for the KO
            if (SPEED_DROP.has(id)) score += 10;
            if (PIVOT.has(id)) score += 6;
            if (mv.self && mv.self.volatileStatus === 'mustrecharge') score *= 0.5;
            if (mv.priority > 0 && (me.hp < 0.35 || f.hp < 0.25)) score *= 1.3;
            add(`move ${slot} ${f.pos}`, score, id, cat, { target: f.pos, dmg: d });
          }
          if (!foes.length) add(`move ${slot}`, mv.basePower * 0.3, id, cat);
        }
        return;
      }
      // ---------------- Fake Out
      if (id === 'fakeout' || id === 'firstimpression') {
        if (!firstTurnOut) return add(`move ${slot}${ctx.doubles && foes[0] ? ' ' + foes[0].pos : ''}`, 0, id, cat);
        for (const f of foes.length ? foes : [{ pos: 1, species: '' }]) {
          const fs = dex.species.get(f.species);
          const immune = fs.exists && (fs.types.includes('Ghost') && id === 'fakeout');
          const inner = fs.exists && Object.values(fs.abilities).some((a) => ['Inner Focus', 'Armor Tail', 'Queenly Majesty', 'Dazzling'].includes(a));
          let score = immune ? 0 : (id === 'fakeout' ? 75 : estimateDamage(mv, me, f, field) * 100 + 10);
          if (inner && id === 'fakeout') score *= 0.4;
          if (partnerPlan.fakeOutTarget === f.pos) score *= 0.2;
          // Fake Out the biggest threat (highest damage / speed control setter)
          score += (estStat(f.species, 'atk') + estStat(f.species, 'spa')) / 40;
          if (f.species && /tailwind|trickroom/.test(String(t.slots[f.key] && t.slots[f.key].lastMove))) score += 10;
          add(ctx.doubles ? `move ${slot} ${f.pos}` : `move ${slot}`, score, id, cat, { target: f.pos, fakeOut: true });
        }
        return;
      }
      // ---------------- status / support
      let score = 8;
      let choice = `move ${slot}`;
      const extra = {};
      if (PROTECT.has(id)) {
        score = me.protectStreak > 0 ? 0 : (ctx.doubles ? 18 : 10) + (me.hp < 0.4 ? 22 : 0) + (foes.some((f) => (t.turn - (f.since || 0)) <= 1) ? 6 : 0);
        if (partnerPlan.protect) score *= 0.5;
        if (partnerPlan.redirect) score *= 0.5;
      } else if (id === 'decorate' || id === 'coaching' || id === 'howl' || id === 'gearup' || id === 'acupressure') {
        if (!ally || ally.commanding) score = 0;
        else {
          const ab = ally.boosts || {};
          const already = Math.max(ab.atk || 0, ab.spa || 0);
          const mult = id === 'decorate' ? 2 : 1.5; // +2 (Decorate) or +1
          // value = partner's extra damage over the next ~2 attacks
          score = already >= 4 ? 0 : allyBest * 100 * (mult - 1) * (already >= 2 ? 0.6 : 1.6);
          if (id === 'howl') score += this.bestAttack(me, foes, ctx) * 100 * 0.5;
          if (ally.hp < 0.3) score *= 0.3;
          if (partnerPlan.protect) score *= 0.2;
          // Decorate / Coaching etc. must be aimed at the partner: negative target slot (Decorate's target type is
          // "normal", so without an explicit -N target it would boost a foe)
          if (tgt !== 'self' && tgt !== 'allySide' && tgt !== 'allies') { choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; }
        }
      } else if (id === 'helpinghand') {
        score = ally && !ally.commanding ? allyBest * 100 * 0.5 + 4 : 0;
        if (partnerPlan.protect) score *= 0.2;
      } else if (id === 'instruct') {
        score = ally && ally.lastMove && dex.moves.get(ally.lastMove).category !== 'Status' && this.speedOf(ally) > mySpeed ? allyBest * 100 * 0.8 : 0;
        if (ally) { choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; }
      } else if (id === 'afteryou') {
        score = ally && this.speedOf(ally) < Math.max(0, ...foeSpeeds) && !t.trickRoom ? allyBest * 100 * 0.45 : 0;
        if (ally) { choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; }
      } else if (id === 'pollenpuff') {
        // Heal the partner when it's hurt, otherwise attack a foe (handled as a second option)
        if (ally && ally.hp < 0.6) { score = (1 - ally.hp) * 70; choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; cat = 'ally_heal'; }
        else score = 0;
        for (const f of foes) add(`move ${slot} ${f.pos}`, estimateDamage(mv, me, f, field) * 100, id, 'attack', { target: f.pos });
      } else if (['healpulse', 'floralhealing', 'lifedew', 'junglehealing', 'lunarblessing'].includes(id)) {
        const lowAlly = ally && ally.hp < 0.55;
        score = id === 'lifedew' || id === 'junglehealing' || id === 'lunarblessing'
          ? ((1 - me.hp) + (ally ? 1 - ally.hp : 0)) * 45
          : (lowAlly ? (1 - ally.hp) * 80 : 0);
        if (ally && (tgt === 'any' || tgt === 'normal' || tgt === 'adjacentAlly')) { choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; }
      } else if (REDIRECT.has(id)) {
        score = ally ? 22 + (ally.hp < 0.5 ? 18 : 0) + (partnerPlan.setup ? 30 : 0) + (foes.length === 2 ? 6 : 0) : 0;
        if (partnerPlan.redirect) score = 0;
      } else if (id === 'tailwind') {
        const up = t.sideConds[ctx.mySide] && t.sideConds[ctx.mySide].Tailwind !== undefined;
        score = up || t.trickRoom ? 0 : 20 + slowerThanFoes * 22 + (firstTurnOut ? 10 : 0);
        if (partnerPlan.speed) score = 0;
      } else if (id === 'trickroom') {
        score = t.trickRoom ? 0 : (teamSlow ? 70 : 10) + slowerThanFoes * 15;
        if (partnerPlan.speed) score = 0;
      } else if (SCREEN[id]) {
        const up = t.sideConds[ctx.mySide] && t.sideConds[ctx.mySide][SCREEN[id]] !== undefined;
        score = up ? 0 : (id === 'auroraveil' && !/Snow|Hail/.test(t.weather) ? 0 : (id === 'auroraveil' ? 60 : 42));
      } else if (WEATHER_OF[id]) {
        score = t.weather && t.weather.includes(WEATHER_OF[id]) ? 0 : 30;
        if (id === 'chillyreception') score += 8;
      } else if (TERRAIN_OF[id]) {
        score = t.terrain === TERRAIN_OF[id] ? 0 : 28;
      } else if (id === 'wideguard') {
        score = foes.some((f) => (f.lastMove && ['allAdjacentFoes', 'allAdjacent'].includes(dex.moves.get(f.lastMove).target))) ? 45 : 10;
      } else if (id === 'quickguard') {
        score = foes.some((f) => f.lastMove && dex.moves.get(f.lastMove).priority > 0) ? 35 : 4;
      } else if (STATUS.has(id) && mv.status || ['yawn', 'confuseray'].includes(id)) {
        let bestT = null; let best = 0;
        for (const f of foes) {
          const fs = dex.species.get(f.species);
          if (!fs.exists || f.status) continue;
          if (mv.flags && mv.flags.powder && (fs.types.includes('Grass'))) continue;
          if (mv.status === 'brn' && fs.types.includes('Fire')) continue;
          if (mv.status === 'par' && (fs.types.includes('Electric') || (mv.type === 'Electric' && fs.types.includes('Ground')))) continue;
          if ((mv.status === 'psn' || mv.status === 'tox') && (fs.types.includes('Poison') || fs.types.includes('Steel'))) continue;
          if (t.terrain === 'Misty Terrain' || (t.terrain === 'Electric Terrain' && mv.status === 'slp')) continue;
          let v = { slp: 65, brn: fs.baseStats.atk > fs.baseStats.spa ? 48 : 18, par: 34, psn: 18, tox: 26, frz: 40 }[mv.status] || 22;
          if (id === 'yawn') v = 28;
          if (id === 'confuseray') v = 18;
          if (mv.status === 'par' && estStat(f.species, 'spe') > mySpeed) v += 10;
          v *= mv.accuracy === true ? 1 : mv.accuracy / 100;
          if (v > best) { best = v; bestT = f; }
        }
        score = best;
        if (bestT && ctx.doubles && ['normal', 'any', 'adjacentFoe'].includes(tgt)) { choice = `move ${slot} ${bestT.pos}`; extra.target = bestT.pos; }
      } else if (id === 'taunt' || id === 'encore' || id === 'disable' || id === 'torment') {
        let bestT = null; let best = 0;
        for (const f of foes) {
          const lm = f.lastMove ? dex.moves.get(f.lastMove) : null;
          let v = id === 'taunt' ? 16 : 6;
          if (lm && lm.category === 'Status') v += id === 'encore' ? 40 : 22;
          if (lm && PROTECT.has(lm.id) && id === 'encore') v += 25;
          if (lm && SPEED_FIELD.has(lm.id) && id === 'taunt') v += 10;
          if (v > best) { best = v; bestT = f; }
        }
        score = best;
        if (bestT && ctx.doubles) { choice = `move ${slot} ${bestT.pos}`; extra.target = bestT.pos; }
      } else if (id === 'partingshot' || id === 'teleport' || id === 'shedtail') {
        score = 22 + (me.hp < 0.5 ? 10 : 0);
        if (ctx.doubles && foes[0] && ['normal', 'any', 'adjacentFoe'].includes(tgt)) {
          const f = foes.slice().sort((a, b) => (estStat(b.species, 'atk') + estStat(b.species, 'spa')) - (estStat(a.species, 'atk') + estStat(a.species, 'spa')))[0];
          choice = `move ${slot} ${f.pos}`; extra.target = f.pos;
        }
      } else if (['snarl', 'faketears', 'charm', 'featherdance', 'eerieimpulse', 'nobleroar', 'scaryface'].includes(id)) {
        score = 14;
      } else if (RECOVER.has(id)) {
        score = me.hp < 0.5 ? 60 * (1 - me.hp) + 20 : 2;
      } else if (isSetup(mv) || (mv.boosts && mv.target === 'self')) {
        const b = me.boosts || {};
        const top = Math.max(b.atk || 0, b.spa || 0, b.spe || 0);
        score = top >= 4 ? 0 : (firstTurnOut ? 38 : 18) * (me.hp > 0.6 ? 1 : 0.5) * (partnerPlan.redirect ? 1.8 : 1);
        extra.setup = true;
      } else if (['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'].includes(id)) {
        score = ctx.doubles ? 6 : (t.sideConds[ctx.foeSide] && t.sideConds[ctx.foeSide][mv.name] !== undefined ? 0 : 30);
      } else if (['trick', 'switcheroo', 'haze', 'clearsmog', 'roar', 'whirlwind', 'perishsong', 'imprison', 'quash', 'allyswitch', 'magiccoat', 'skillswap', 'gravity', 'safeguard'].includes(id)) {
        score = id === 'haze' ? (foes.some((f) => Object.values(f.boosts || {}).some((v) => v >= 2)) ? 45 : 2)
          : id === 'allyswitch' ? (ctx.doubles && ally && me.protectStreak === 0 ? 10 : 0) : 8;
      }
      if (ctx.doubles && ['normal', 'any', 'adjacentFoe'].includes(tgt) && choice === `move ${slot}` && foes[0]) { choice = `move ${slot} ${foes[0].pos}`; extra.target = foes[0].pos; }
      if (ctx.doubles && tgt === 'adjacentAlly' && choice === `move ${slot}`) {
        if (ally) { choice = `move ${slot} -${ally.pos}`; extra.allyTarget = true; } else score = 0;
      }
      add(choice, score, id, extra.allyTarget && ALLY_HEAL.has(id) ? 'ally_heal' : cat, extra);
    });

    // ---------------- voluntary switches (when this Pokémon has nothing good to do)
    if (!active.trapped && !active.maybeTrapped) {
      const bestMove = opts.reduce((a, o) => Math.max(a, o.score), 0);
      req.side.pokemon.forEach((p, k) => {
        if (k < req.active.length || /fnt/.test(p.condition) || p.active || partnerPlan.switchTo === k + 1) return;
        const info = { species: speciesOf(p.details), stats: p.stats, item: p.item, ability: p.ability, moves: p.moves, boosts: {}, status: statusOf(p.condition), hp: hpFrac(p.condition) };
        const off = this.bestAttack(info, foes, ctx) * 100;
        const threat = foes.reduce((a, f) => {
          const fs = dex.species.get(f.species);
          if (!fs.exists) return a;
          return Math.max(a, ...fs.types.map((ty) => typeMult(ty, dex.species.get(info.species).types)));
        }, 1);
        const myThreat = foes.reduce((a, f) => {
          const fs = dex.species.get(f.species);
          if (!fs.exists) return a;
          return Math.max(a, ...fs.types.map((ty) => typeMult(ty, dex.species.get(me.species).types)));
        }, 1);
        let score = off * 0.45 * info.hp + (myThreat >= 2 ? 14 : 0) - (threat >= 2 ? 18 : 0) - 10;
        if (bestMove > 40) score -= 25;
        add(`switch ${k + 1}`, Math.max(0, score), null, 'switch', { switchTo: k + 1 });
      });
    }
    let planRules = [];
    if (this.planExec) {
      const field = [...t.actives(ctx.mySide), ...t.actives(ctx.foeSide)].map((s) => planLib.baseId(s.species));
      this.planExec.curRq = this.reqCount;
      planRules = this.planExec.apply(opts, {
        fs: this.planExec.needsField ? this.fieldState(ctx) : null,
        me, ally, active, partnerPlan, turn: t.turn, firstTurnOut, incomingAbility: partnerPlan.incomingAbility, field, doubles: ctx.doubles,
        speciesAt: (k) => (req.side.pokemon[k - 1] ? planLib.baseId(speciesOf(req.side.pokemon[k - 1].details)) : ''),
      });
    }
    return { opts, me, planRules, ctx: { fresh: firstTurnOut, hp: me.hp, allyAlive: !!ally, turn: t.turn } };
  }

  // --------------------------------------------------------------- imitation blend
  styleKey(c) {
    return `${c.fresh ? 'fresh' : 'later'}|${c.hp > 0.6 ? 'hi' : c.hp > 0.3 ? 'mid' : 'lo'}`;
  }

  pickOption(opts, c, species) {
    if (!opts.length) return null;
    const noisy = opts.map((o) => ({ ...o, s: o.score * (0.9 + this.rand() * 0.2) }));
    if (!this.style) return noisy.reduce((a, b) => (b.s > a.s ? b : a));
    // p_ai: softmax of the AI's scores; p_me: the player's learned tendency for this kind of decision
    const T = 14;
    const mx = Math.max(...noisy.map((o) => o.s));
    const pAi = noisy.map((o) => Math.exp((o.s - mx) / T));
    const zAi = pAi.reduce((a, b) => a + b, 0);
    const rates = (this.style.ctx || {})[this.styleKey(c)] || this.style.global || {};
    const moveRates = (this.style.moves || {})[toID(species)] || {};
    const cats = {};
    noisy.forEach((o) => { cats[o.cat] = (cats[o.cat] || 0) + 1; });
    const pMe = noisy.map((o) => {
      const r = rates[o.cat] ?? 0.15;
      const mr = o.moveId && moveRates[o.moveId] !== undefined ? moveRates[o.moveId] : 0.25;
      return Math.max(0.01, r) / cats[o.cat] * (0.5 + mr);
    });
    const zMe = pMe.reduce((a, b) => a + b, 0);
    const w = this.style.weight;
    const blended = noisy.map((o, k) => Math.exp((1 - w) * Math.log(pAi[k] / zAi + 1e-9) + w * Math.log(pMe[k] / zMe + 1e-9)));
    const z = blended.reduce((a, b) => a + b, 0);
    let r = this.rand() * z;
    for (let k = 0; k < noisy.length; k++) { r -= blended[k]; if (r <= 0) return noisy[k]; }
    return noisy[noisy.length - 1];
  }

  // --------------------------------------------------------------- full turn
  chooseTurn(req) {
    const ctx = this.context(req);
    const picks = [];
    const plan = {};
    let megaDone = false;
    // With a game plan, a Pokémon that has a plan move on its partner decides first, so the partner knows
    // (e.g. don't Protect while it's being Entrained; count on the ability arriving this turn)
    const order = req.active.map((_, i) => i);
    if (this.planExec) {
      order.sort((a, b) => {
        const pa = req.side.pokemon[a]; const pb = req.side.pokemon[b];
        return (pb && this.planExec.hasAllyRule(speciesOf(pb.details)) ? 1 : 0) - (pa && this.planExec.hasAllyRule(speciesOf(pa.details)) ? 1 : 0);
      });
    }
    for (const i of order) {
      const pk = req.side.pokemon[i];
      if (!pk || /fnt/.test(pk.condition) || pk.commanding) { picks[i] = 'pass'; continue; }
      const { opts, me, ctx: c } = this.scoreOptions(req, i, ctx, plan);
      const chosen = this.pickOption(opts, c, me.species);
      if (!chosen) { picks[i] = 'default'; continue; }
      let choice = chosen.choice;
      if (!megaDone && req.active[i].canMegaEvo && !chosen.switchTo && this.wantsMega(me)) {
        choice += ' mega'; megaDone = true;
        if (this.planExec) this.planExec.megaPicked(me.species, `${req.side.id}${'abc'[i]}`, this.tracker.turn);
      }
      picks[i] = choice;
      if (this.planExec && chosen.planRule) {
        this.planExec.picked(chosen, me, `${req.side.id}${'abc'[i]}`, this.tracker.turn);
        const r = this.planExec.rules.find((x) => x.id === chosen.planRule);
        if (r && chosen.allyTarget) {
          const mv = dex.moves.get(chosen.moveId);
          plan.planAllyMove = { id: mv.id, blockedByProtect: !!(mv.flags && mv.flags.protect) };
          if (['entrainment', 'skillswap'].includes(mv.id)) {
            const w = (r.when || []).find((x) => x.kind === 'has_ability' && x.subject === 'ally');
            plan.incomingAbility = (w && w.ability) || toID(me.ability);
          }
        }
      }
      // tell the partner what we're doing
      if (chosen.cat === 'protect') plan.protect = true;
      if (chosen.cat === 'redirect') plan.redirect = true;
      if (chosen.moveId === 'helpinghand') plan.helpingHand = true;
      if (chosen.moveId === 'decorate' || chosen.moveId === 'coaching') plan.boosting = true;
      if (chosen.setup) plan.setup = true;
      if (chosen.moveId === 'tailwind' || chosen.moveId === 'trickroom') plan.speed = true;
      if (chosen.fakeOut) plan.fakeOutTarget = chosen.target;
      if (chosen.target) { plan.target = chosen.target; plan.dmg = chosen.dmg || 0; }
      if (chosen.switchTo) plan.switchTo = chosen.switchTo;
      const key = chosen.moveId || 'switch';
      this.moveCounts[key] = (this.moveCounts[key] || 0) + 1;
      this.categoryCounts[chosen.cat] = (this.categoryCounts[chosen.cat] || 0) + 1;
      if (chosen.allyTarget) this.supportLog.push({ turn: this.tracker.turn, user: me.species, move: chosen.moveId, choice });
    }
    // Two switches to the same Pokémon aren't allowed
    for (let i = 0; i < req.active.length; i++) if (picks[i] === undefined) picks[i] = 'pass';
    const switches = picks.filter((p) => p.startsWith('switch')).map((p) => p.split(' ')[1]);
    if (new Set(switches).size !== switches.length) return 'default';
    this.lastChoice = picks.join(', ');
    return this.lastChoice;
  }

  wantsMega(me) {
    // A game plan that Mega Evolves a specific Pokémon saves the (one per battle) Mega Evolution for it
    if (this.planExec && this.planExec.plan.mega && this.planExec.plan.mega.length) {
      return this.planExec.plan.mega.includes(planLib.baseId(me.species));
    }
    return true;
  }

  chooseForceSwitch(req) {
    const ctx = this.context(req);
    const used = new Set();
    const picks = req.forceSwitch.map((must, i) => {
      if (!must) return 'pass';
      let best = null; let bestScore = -1e9;
      req.side.pokemon.forEach((p, k) => {
        if (k < req.forceSwitch.length || /fnt/.test(p.condition) || used.has(k)) return;
        const info = { species: speciesOf(p.details), stats: p.stats, item: p.item, ability: p.ability, moves: p.moves, boosts: {}, hp: hpFrac(p.condition) };
        ctx.field = { weather: this.tracker.weather, terrain: this.tracker.terrain };
        const off = this.bestAttack(info, ctx.foes, ctx) * 100;
        const threat = ctx.foes.reduce((a, f) => {
          const fs = dex.species.get(f.species);
          return fs.exists ? Math.max(a, ...fs.types.map((ty) => typeMult(ty, dex.species.get(info.species).types))) : a;
        }, 1);
        const s = off * info.hp - (threat >= 2 ? 25 : 0) + this.rand() * 3;
        if (s > bestScore) { bestScore = s; best = k; }
      });
      if (best === null) return 'pass';
      used.add(best);
      return `switch ${best + 1}`;
    });
    return picks.join(', ');
  }
}

// ------------------------------------------------------------------ readable log
function nameOf(ident, names) {
  const side = ident.slice(0, 2);
  const shown = (names && names[ident.slice(0, 3)]) || ident.slice(ident.indexOf(':') + 2);
  return { side, shown };
}

/**
 * Turns protocol lines into readable text. `who(side)` -> 'Your' / 'Opp'. `state` keeps the shown species per
 * slot and HP so damage can be written as "lost 34% (66% left)".
 */
function makeFormatter(who) {
  const shown = {};
  const hp = {};
  const fmtName = (ident) => {
    const key = ident.slice(0, 3);
    return `${who(ident.slice(0, 2))} ${shown[key] || ident.slice(ident.indexOf(':') + 2)}`;
  };
  const pctOf = (cond) => Math.round(hpFrac(cond) * 100);
  const from = (s) => (s && s.startsWith('[from]') ? ` (${s.replace('[from] ', '').replace(/^(item|ability|move): /, '')})` : '');
  return (line) => {
    if (!line.startsWith('|')) return null;
    const p = line.split('|');
    const c = p[1];
    switch (c) {
      case 'turn': return `--- Turn ${p[2]} ---`;
      case 'switch': case 'drag': {
        const key = p[2].slice(0, 3); shown[key] = speciesOf(p[3]); hp[key] = pctOf(p[4]);
        return `${fmtName(p[2])} ${c === 'drag' ? 'was dragged out' : 'switched in'}! (${hp[key]}%)`;
      }
      case 'detailschange': {
        const key = p[2].slice(0, 3); const before = shown[key]; shown[key] = speciesOf(p[3]);
        return /-Mega/.test(p[3]) ? `${who(p[2].slice(0, 2))} ${before} Mega Evolved into ${shown[key]}!` : null;
      }
      case 'move': {
        const tgt = p[4] && p[4].startsWith('p') ? ` → ${fmtName(p[4])}` : '';
        const spread = (p[5] || '').startsWith('[spread]') ? ' (spread)' : '';
        const miss = (p[5] || '').includes('[miss]') ? ' (missed)' : '';
        const still = (p[5] || '').includes('[still]') ? '' : '';
        return `${fmtName(p[2])} used ${p[3]}${tgt}${spread}${miss}${still}`;
      }
      case '-damage': {
        const key = p[2].slice(0, 3); const now = pctOf(p[3]); const lost = Math.max(0, (hp[key] ?? 100) - now); hp[key] = now;
        return lost > 0 ? `  ${fmtName(p[2])} lost ${lost}% (${now}% left)${from(p[4])}` : null;
      }
      case '-heal': { const key = p[2].slice(0, 3); const now = pctOf(p[3]); const got = now - (hp[key] ?? now); hp[key] = now; return `  ${fmtName(p[2])} restored ${Math.max(0, got)}% (${now}%)${from(p[4])}`; }
      case 'faint': return `  ${fmtName(p[2])} fainted!`;
      case '-boost': case '-unboost': {
        const statNames = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'accuracy', evasion: 'evasion' };
        return `  ${fmtName(p[2])}'s ${statNames[p[3]] || p[3]} ${c === '-boost' ? 'rose' : 'fell'}${+p[4] >= 2 ? ' sharply' : ''}${+p[4] === 0 ? " (can't go further)" : ''}${from(p[5])}`;
      }
      case '-status': return `  ${fmtName(p[2])} was ${{ par: 'paralyzed', brn: 'burned', slp: 'put to sleep', psn: 'poisoned', tox: 'badly poisoned', frz: 'frozen' }[p[3]] || p[3]}${from(p[4])}`;
      case '-curestatus': return `  ${fmtName(p[2])} was cured of its ${p[3]}`;
      case '-supereffective': return "  It's super effective!";
      case '-resisted': return "  It's not very effective…";
      case '-immune': return `  It doesn't affect ${fmtName(p[2])}…`;
      case '-crit': return '  A critical hit!';
      case '-miss': return `  ${p[3] ? fmtName(p[3]) : 'The target'} avoided the attack!`;
      case '-fail': return `  But it failed!`;
      case 'cant': return `  ${fmtName(p[2])} can't move (${p[3]})`;
      case '-activate': {
        const what = (p[3] || '').replace(/^move: /, '');
        if (/Protect|Detect|Shield|Bunker|Silk Trap|Obstruct|Bulwark/.test(what)) return `  ${fmtName(p[2])} protected itself!`;
        if (/Follow Me|Rage Powder/.test(what)) return null;
        return null;
      }
      case '-singleturn': {
        const what = (p[3] || '').replace(/^move: /, '');
        if (/Helping Hand/.test(what)) return `  ${fmtName(p[2])} is ready to help!`;
        if (/Follow Me|Rage Powder|Spotlight/.test(what)) return `  ${fmtName(p[2])} became the center of attention!`;
        if (/Protect/.test(what)) return null;
        return null;
      }
      case '-weather': return p[2] === 'none' ? '  The weather cleared.' : (p[3] === '[upkeep]' ? null : `  The weather became ${p[2]}${from(p[3])}`);
      case '-fieldstart': return `  ${p[2].replace(/^move: /, '')} started${from(p[3])}`;
      case '-fieldend': return `  ${p[2].replace(/^move: /, '')} ended`;
      case '-sidestart': return `  ${who(p[2].slice(0, 2))} side: ${p[3].replace(/^move: /, '')} started`;
      case '-sideend': return `  ${who(p[2].slice(0, 2))} side: ${p[3].replace(/^move: /, '')} ended`;
      case '-item': return `  ${fmtName(p[2])} has ${p[3]}${from(p[4])}`;
      case '-enditem': return `  ${fmtName(p[2])}'s ${p[3]} was used up${from(p[4])}`;
      case '-ohko': return '  It\'s a one-hit KO!';
      case '-ability': return `  ${fmtName(p[2])}'s ${p[3]}${from(p[4])}`;
      case 'win': return `${p[2]} won the battle!`;
      case 'tie': return 'The battle ended in a tie.';
      default: return null;
    }
  };
}

export { planLib, SD, dex, classify, CATEGORIES, Tracker, ChampionsAI, makeFormatter, estimateDamage, hpFrac, speciesOf, toID };
