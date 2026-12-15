// ES-module port of backend/battle/runner.js (desktop v5). Logic unchanged; Node-only bits replaced.
/**
 * Battle worker for the Pokémon Champions Optimizer.
 *
 * Runs as a long-lived process: Python keeps a few of these open (one per CPU core) and sends one
 * JSON request per line on stdin; each answer is one JSON line on stdout.
 *
 *   request:  {"id": 7, "op": "battles", "battles": [spec, ...]}
 *   response: {"id": 7, "results": [result | {"error": "..."}, ...]}
 *
 * spec = {a: [set...], b: [set...], format: "champions_doubles"|..., doubles: bool, seed: int,
 *         orderA: [1,2,3,4], orderB: [...], log: bool, styleA: style|null, styleB: style|null}
 * set  = {species, item, ability, nature, moves: [...], sp: {hp, atk, def, spa, spd, spe}}  (sp = Stat Points)
 *
 * The battle AI itself lives in ai.js (shared with the interactive "play the meta" sessions in play.js).
 */
import { SD, ChampionsAI, makeFormatter, hpFrac, dex as champDex } from './ai.js';
const { BattleStream, getPlayerStreams, Teams } = SD.ps;

const packCache = new Map();
function packTeam(mons, nick = true) {
  const key = JSON.stringify(mons) + nick;
  let packed = packCache.get(key);
  if (packed) return packed;
  const clamp = (v) => Math.max(0, Math.min(32, parseInt(v, 10) || 0));
  packed = Teams.pack(mons.map((m, i) => {
    const sp = m.sp || {};
    // A Mega listed as the species (e.g. Charizard-Mega-Y) starts as its base form and Mega Evolves in battle
    let species = m.species;
    let ability = m.ability || '';
    const dexSpecies = champDex.species.get(species);
    if (dexSpecies.exists && dexSpecies.isMega && dexSpecies.battleOnly && typeof dexSpecies.battleOnly === 'string') {
      const base = champDex.species.get(dexSpecies.battleOnly);
      if (base.exists) { species = base.name; ability = base.abilities['0'] || ability; }
    }
    return {
      name: nick ? `M${i + 1}` : '', // nickname = team slot, so stats map back to the team's own names
      species,
      item: m.item || '',
      ability,
      moves: (m.moves && m.moves.length ? m.moves : ['Struggle']).slice(0, 4),
      nature: m.nature || 'Serious',
      // In Showdown's Champions mod the "evs" field holds Stat Points (0-32 each)
      evs: { hp: clamp(sp.hp), atk: clamp(sp.atk), def: clamp(sp.def), spa: clamp(sp.spa), spd: clamp(sp.spd), spe: clamp(sp.spe) },
      ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
      level: 50,
      gender: m.gender || '',
    };
  }));
  if (packCache.size > 5000) packCache.clear();
  packCache.set(key, packed);
  return packed;
}

function isDoubles(spec) {
  if (typeof spec.doubles === 'boolean') return spec.doubles;
  return !/singles|bss/.test(spec.format || 'champions_doubles');
}
function formatId(doubles, pick = true) {
  // Custom game on Champions rules + team preview where you pick 4 (doubles) or 3 (singles), like the ladder
  if (doubles) return 'gen9championsdoublescustomgame' + (pick ? '@@@pickedteamsize=4' : '');
  return 'gen9championscustomgame' + (pick ? '@@@pickedteamsize=3' : '');
}

async function runBattle(spec) {
  const stream = new BattleStream();
  const streams = getPlayerStreams(stream);
  const doubles = isDoubles(spec);
  const seed = (spec.seed >>> 0) % 4294967296;
  const s1 = seed & 0xffff; const s2 = (seed >>> 16) & 0xffff;

  const battleOf = () => stream.battle;
  const p1 = new ChampionsAI(streams.p1, { seed: [s1, s2, 11, 13], order: spec.orderA, style: spec.styleA, plan: spec.planA, battle: battleOf });
  const p2 = new ChampionsAI(streams.p2, { seed: [s2, s1, 17, 19], order: spec.orderB, style: spec.styleB, plan: spec.planB, battle: battleOf });
  // Test hook: an independent snapshot of the raw battle field at every p1 decision (keyed by request id), taken before the
  // AI decides, straight from stream.battle (not through the AI's own field code).
  const fieldSamples = spec.sampleField ? {} : null;
  if (fieldSamples) {
    const orig = p1.receiveLine.bind(p1);
    p1.receiveLine = (line) => {
      if (line.startsWith('|request|')) {
        const rq = (p1.reqCount || 0) + 1; // the number the AI gives this request
        setImmediate(() => {
          const b = stream.battle; if (!b) return;
          const me = b.sides[0]; const foe = b.sides[1];
          const tr = b.field.pseudoWeather.trickroom;
          fieldSamples[rq] = { turn: b.turn, weather: b.field.weather || '', terrain: b.field.terrain || '', trickroom: tr ? tr.duration : 0,
            p1: Object.keys(me.sideConditions), p2: Object.keys(foe.sideConditions) };
        });
      }
      return orig(line);
    };
  }
  void p1.start();
  void p2.start();

  const log = [];
  const raw = [];
  let winner = 0; let turns = 0;
  const mk = () => ({ brought: [], leads: [], faints: {}, damage: {}, kos: {}, moves: {} });
  const tel = { p1: mk(), p2: mk() };
  const hp = {}; const active = {};
  const nameOf = (ident) => {
    const side = ident.slice(0, 2);
    const m = /: M(\d)$/.exec(ident);
    const team = side === 'p1' ? spec.a : spec.b;
    return m && team[+m[1] - 1] ? team[+m[1] - 1].species : ident.slice(5);
  };
  const fmt = makeFormatter((side) => (side === 'p1' ? 'Your' : 'Opp'));
  let lastAttacker = null;

  const reader = (async () => {
    for await (const chunk of streams.omniscient) {
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('|')) continue;
        if (spec.raw) raw.push(line);
        const parts = line.split('|');
        const cmd = parts[1];
        if (spec.log) { const t = fmt(line); if (t) log.push(t); }
        if (cmd === 'turn') {
          turns = parseInt(parts[2], 10) || turns;
        } else if (cmd === 'switch' || cmd === 'drag') {
          const ident = parts[2] || '';
          const sp = nameOf(ident);
          const slot = ident.slice(0, 3);
          const side = ident.slice(0, 2);
          active[slot] = sp;
          hp[slot] = hpFrac(parts[4] || '100/100') * 100;
          if (tel[side] && !tel[side].brought.includes(sp)) tel[side].brought.push(sp);
          if (tel[side] && turns === 0 && !tel[side].leads.includes(sp)) tel[side].leads.push(sp);
        } else if (cmd === 'move') {
          lastAttacker = parts[2] || '';
          const side = lastAttacker.slice(0, 2);
          const mid = (parts[3] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          if (tel[side] && !(parts[5] || '').includes('[from]')) tel[side].moves[mid] = (tel[side].moves[mid] || 0) + 1;
        } else if (cmd === '-damage') {
          const target = parts[2] || '';
          const slot = target.slice(0, 3);
          const now = hpFrac(parts[3] || '0 fnt') * 100;
          const dealt = Math.max(0, (hp[slot] ?? 100) - now);
          hp[slot] = now;
          const fromSource = !(parts[4] || '').startsWith('[from]');
          if (lastAttacker && fromSource && lastAttacker.slice(0, 2) !== target.slice(0, 2)) {
            const aSide = lastAttacker.slice(0, 2);
            const atk = active[lastAttacker.slice(0, 3)];
            if (tel[aSide] && atk) tel[aSide].damage[atk] = (tel[aSide].damage[atk] || 0) + dealt;
          }
        } else if (cmd === '-heal' || cmd === '-sethp') {
          hp[(parts[2] || '').slice(0, 3)] = hpFrac(parts[3] || '100/100') * 100;
        } else if (cmd === 'faint') {
          const ident = parts[2] || '';
          const slot = ident.slice(0, 3);
          const side = ident.slice(0, 2);
          const sp = active[slot] || '';
          if (tel[side]) tel[side].faints[sp] = (tel[side].faints[sp] || 0) + 1;
          if (lastAttacker && lastAttacker.slice(0, 2) !== side) {
            const aSide = lastAttacker.slice(0, 2);
            const atk = active[lastAttacker.slice(0, 3)];
            if (tel[aSide] && atk) tel[aSide].kos[atk] = (tel[aSide].kos[atk] || 0) + 1;
          }
        } else if (cmd === 'win') {
          winner = parts[2] === 'Player 1' ? 1 : (parts[2] === 'Player 2' ? 2 : 0);
        } else if (cmd === 'tie') {
          winner = 0;
        }
      }
    }
  })();

  void streams.omniscient.write(
    `>start ${JSON.stringify({ formatid: formatId(doubles, spec.pick !== false), seed: [s1, s2, 23, 29] })}\n` +
    `>player p1 ${JSON.stringify({ name: 'Player 1', team: packTeam(spec.a) })}\n` +
    `>player p2 ${JSON.stringify({ name: 'Player 2', team: packTeam(spec.b) })}\n`,
  );
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('battle timed out')), 30000); });
  try {
    await Promise.race([reader, timeout]);
  } finally {
    clearTimeout(timer);
  }
  tel.p1.categories = p1.categoryCounts; tel.p2.categories = p2.categoryCounts;
  tel.p1.allyTargeted = p1.supportLog; tel.p2.allyTargeted = p2.supportLog;
  if (p1.planExec) tel.p1.plan = p1.planExec.report();
  if (p2.planExec) tel.p2.plan = p2.planExec.report();
  return { winner, turns, tel, log: spec.log ? log : undefined, raw: spec.raw ? raw : undefined, ...(fieldSamples ? { field_samples: fieldSamples } : {}) };
}

async function handle(req) {
  if (req.op === 'ping') return { id: req.id, ok: true, version: SD.version };
  const results = [];
  for (const spec of req.battles || []) {
    try {
      results.push(await runBattle(spec));
    } catch (err) {
      results.push({ error: String((err && err.message) || err).slice(0, 500) });
    }
  }
  return { id: req.id, results };
}

export { runBattle, packTeam, formatId, isDoubles, handle };
