// ES-module port of backend/battle/play.js (desktop v5): one interactive battle, you (p1) vs the battle AI (p2).
// Instead of stdin/stdout, createPlaySession(out) returns a session whose messages go to `out(obj)`.
import { SD, ChampionsAI, makeFormatter, hpFrac, speciesOf, toID, classify, dex, setImmediate } from './ai.js';
import { packTeam, formatId } from './runner.js';
const { BattleStream, getPlayerStreams } = SD.ps;

export function createPlaySession(out) {

function targetsFor(moveTarget, pos, doubles) {
  // Showdown target numbers in doubles: foes 1 / 2, your own side -1 / -2
  if (!doubles) return [];
  const ally = pos === 1 ? -2 : -1;
  switch (moveTarget) {
    case 'normal': case 'any': return [1, 2, ally];
    case 'adjacentFoe': return [1, 2];
    case 'adjacentAlly': return [ally];
    case 'adjacentAllyOrSelf': return [-pos, ally];
    default: return [];
  }
}

class HumanSeat extends ChampionsAI {
  constructor(stream, session) {
    super(stream, { seed: [3, 5, 7, 9] });
    this.session = session;
    this.req = null;
    this.fmt = makeFormatter((side) => (side === this.tracker.sideId || (!this.tracker.sideId && side === 'p1') ? 'Your' : 'Opp'));
    this.log = [];
    this.sent = 0;
  }

  receiveLine(line) {
    if (line.startsWith('|request|')) return super.receiveLine(line);
    if (line.startsWith('|error|')) return this.receiveError(new Error(line.slice(7)));
    this.tracker.line(line);
    const t = this.fmt(line);
    if (t) this.log.push(t);
  }

  receiveError(error) {
    // The choice was rejected: forget its records and give the same request back
    this.pendingRecs = null;
    if (!this.req && this.lastReq) this.req = this.lastReq;
    const message = error.message.replace(/^\[(Invalid|Unavailable) choice\]\s*/, '');
    if (this.req) this.session.emitState(message); // same request again, with the reason
    else out({ type: 'error', message });
  }

  /** Records of an accepted choice are only stored once Showdown moved on (so rejected choices aren't learned). */
  flushRecords() {
    if (this.pendingRecs) { out({ type: 'decisions', records: this.pendingRecs.records, choice: this.pendingRecs.choice }); this.pendingRecs = null; }
  }

  decide(req) {
    this.flushRecords();
    if (req.wait) return;
    this.req = req;
    this.session.emitState();
  }

  /** Every legal option of active i with the AI's score, so the player's pick can be described like the AI's. */
  optionsFor(i) {
    const req = this.req;
    const ctx = this.context(req);
    try {
      return this.scoreOptions(req, i, ctx, {});
    } catch (e) {
      return { opts: [], me: this.monInfo(req, i), ctx: {} };
    }
  }
}

class Session {
  constructor() { this.seat = null; this.ended = false; this.winner = null; }

  start(spec) {
    this.spec = spec;
    this.doubles = !!spec.doubles;
    const stream = new BattleStream();
    const streams = getPlayerStreams(stream);
    this.streams = streams;
    const seed = (spec.seed >>> 0) || 1;
    const s1 = seed & 0xffff; const s2 = (seed >>> 16) & 0xffff;
    this.seat = new HumanSeat(streams.p1, this);
    this.ai = new ChampionsAI(streams.p2, { seed: [s2, s1, 17, 19], order: spec.orderB, style: spec.styleB, battle: () => stream.battle });
    void this.seat.start();
    void this.ai.start();
    (async () => {
      for await (const chunk of streams.omniscient) {
        for (const line of chunk.split('\n')) {
          if (line.startsWith('|win|')) { this.ended = true; this.winner = line.slice(5) === 'You' ? 1 : 2; }
          else if (line === '|tie' || line.startsWith('|tie|')) { this.ended = true; this.winner = 0; }
        }
        if (this.ended) setImmediate(() => { this.seat.flushRecords(); this.emitState(); });
      }
    })().catch((e) => out({ type: 'error', message: String(e && e.message || e) }));
    void streams.omniscient.write(
      `>start ${JSON.stringify({ formatid: formatId(this.doubles, true), seed: [s1, s2, 23, 29] })}\n` +
      `>player p1 ${JSON.stringify({ name: 'You', team: packTeam(spec.a, false) })}\n` +
      `>player p2 ${JSON.stringify({ name: 'Meta AI', team: packTeam(spec.b, false) })}\n`,
    );
  }

  view() {
    const seat = this.seat;
    const req = seat.req;
    const t = seat.tracker;
    const doubles = this.doubles;
    const state = {
      type: 'state', turn: t.turn, ended: this.ended, winner: this.winner, doubles,
      field: { weather: t.weather, terrain: t.terrain, trickRoom: t.trickRoom, yourSide: Object.keys(t.sideConds.p1 || {}), foeSide: Object.keys(t.sideConds.p2 || {}) },
      log: seat.log.slice(seat.sent), log_total: seat.log.length,
      foes: t.actives('p2').map((s) => ({ species: s.species, hp: Math.round(s.hp * 100), status: s.status, boosts: s.boosts, pos: s.pos })),
      foe_team: (t.teams.p2 || []).slice(),
      request: null,
    };
    seat.sent = seat.log.length;
    if (!req || this.ended) return state;
    const side = req.side.pokemon.map((p, k) => ({
      slot: k + 1, species: speciesOf(p.details), hp: hpFrac(p.condition), condition: p.condition, active: !!p.active,
      item: p.item, ability: p.ability || p.baseAbility, moves: p.moves, fainted: /fnt/.test(p.condition),
      boosts: (t.slots[`p1${'abc'[k]}`] || {}).boosts || {},
    }));
    state.team = side;
    if (req.teamPreview) {
      state.request = { kind: 'preview', pick: req.maxChosenTeamSize || (doubles ? 4 : 3), leads: doubles ? 2 : 1 };
      return state;
    }
    if (req.forceSwitch) {
      state.request = { kind: 'switch', slots: req.forceSwitch.map((must, i) => ({ pos: i + 1, must: !!must, species: side[i] && side[i].species })),
        switches: side.filter((m) => !m.active && !m.fainted && m.slot > req.forceSwitch.length).map((m) => m.slot) };
      return state;
    }
    state.request = {
      kind: 'move',
      actives: (req.active || []).map((a, i) => {
        const mon = side[i];
        if (!mon || mon.fainted || req.side.pokemon[i].commanding) return { pos: i + 1, skip: true, species: mon && mon.species };
        return {
          pos: i + 1, species: mon.species, canMega: !!a.canMegaEvo, trapped: !!(a.trapped || a.maybeTrapped),
          moves: a.moves.map((m, k) => {
            const mv = dex.moves.get(m.id);
            return { slot: k + 1, id: m.id, name: m.move, pp: m.pp, maxpp: m.maxpp, disabled: !!m.disabled, type: mv.type,
              category: mv.category, basePower: mv.basePower, kind: classify(m.id), desc: mv.shortDesc || '',
              targets: targetsFor(m.target, i + 1, doubles) };
          }),
        };
      }),
      switches: side.filter((m) => !m.active && !m.fainted && m.slot > (req.active || []).length).map((m) => m.slot),
    };
    return state;
  }

  emitState(error) { const v = this.view(); if (error) v.error = error; out(v); }

  /** Describe the player's choice like the AI would and record it with the battle state. */
  record(choice) {
    const seat = this.seat;
    const req = seat.req;
    const t = seat.tracker;
    const recs = [];
    const foes = t.actives('p2').map((s) => ({ species: s.species, hp: +s.hp.toFixed(2) }));
    const field = { weather: t.weather, terrain: t.terrain, trickRoom: t.trickRoom };
    if (req.teamPreview) {
      const order = (/team\s+([\d,\s]+)/.exec(choice) || [, ''])[1].replace(/[\s,]/g, '').split('').map(Number);
      const n = req.maxChosenTeamSize || (this.doubles ? 4 : 3);
      const names = req.side.pokemon.map((p) => speciesOf(p.details));
      recs.push({ kind: 'preview', turn: 0, brought: order.slice(0, n).map((k) => names[k - 1]).filter(Boolean),
        leads: order.slice(0, this.doubles ? 2 : 1).map((k) => names[k - 1]).filter(Boolean), team: names, opponents: (t.teams.p2 || []).slice() });
      return recs;
    }
    const parts = choice.split(',').map((s) => s.trim());
    if (req.forceSwitch) {
      parts.forEach((p, i) => {
        const m = /^switch\s+(\d)/.exec(p);
        if (m) recs.push({ kind: 'force_switch', turn: t.turn, species: speciesOf(req.side.pokemon[+m[1] - 1].details), foes, field });
      });
      return recs;
    }
    let pi = 0;
    (req.active || []).forEach((a, i) => {
      const pk = req.side.pokemon[i];
      if (!pk || /fnt/.test(pk.condition) || pk.commanding) { if (parts[pi] === 'pass') pi++; return; }
      const raw = parts[pi++] || '';
      const mega = /\smega\b/.test(raw);
      const norm = raw.replace(/\s+mega\b/, '').replace(/\s+/g, ' ').trim();
      const { opts, me, ctx } = seat.optionsFor(i);
      let opt = opts.find((o) => o.choice === norm);
      if (!opt) {
        const mm = /^move\s+(\d)/.exec(norm);
        if (mm) {
          const id = a.moves[+mm[1] - 1] && a.moves[+mm[1] - 1].id;
          opt = opts.find((o) => o.moveId === id) || { choice: norm, moveId: id, cat: classify(id), score: 0 };
          const tg = /^move\s+\d\s+(-?\d)/.exec(norm);
          if (tg && +tg[1] < 0) opt = { ...opt, allyTarget: true, cat: classify(id, true) };
        } else if (/^switch/.test(norm)) {
          opt = opts.find((o) => o.choice === norm) || { choice: norm, cat: 'switch', score: 0 };
        } else {
          opt = { choice: norm, cat: 'other', score: 0 };
        }
      }
      const tg = /^move\s+\d\s+(-?\d)/.exec(norm);
      const allyTarget = !!(tg && +tg[1] < 0 && +tg[1] !== -(i + 1));
      const available = {};
      const availableMoves = [];
      opts.forEach((o) => {
        available[o.cat] = (available[o.cat] || 0) + 1;
        if (o.moveId && !availableMoves.includes(o.moveId)) availableMoves.push(o.moveId);
      });
      const best = opts.length ? opts.reduce((x, y) => (y.score > x.score ? y : x)) : null;
      const allyIdx = this.doubles ? 1 - i : -1;
      const ally = allyIdx >= 0 && req.side.pokemon[allyIdx] && !/fnt/.test(req.side.pokemon[allyIdx].condition) ? req.side.pokemon[allyIdx] : null;
      recs.push({
        kind: 'move', turn: t.turn, species: me.species, choice: raw, cat: opt.cat, move: opt.moveId || null, ally_target: allyTarget,
        mega, available, available_moves: availableMoves, ctx_key: seat.styleKey(ctx), fresh: !!ctx.fresh, hp: +me.hp.toFixed(2),
        ally: ally ? { species: speciesOf(ally.details), hp: +hpFrac(ally.condition).toFixed(2) } : null,
        foes, field, ai_choice: best ? best.choice : null, ai_cat: best ? best.cat : null, ai_move: best ? best.moveId || null : null,
      });
    });
    return recs;
  }

  choose(choice) {
    if (this.ended) return out({ type: 'error', message: 'The battle is over.' });
    const seat = this.seat;
    if (!seat.req) return out({ type: 'error', message: "It isn't your turn yet." });
    let recs = [];
    try { recs = this.record(choice); } catch (e) { recs = []; }
    seat.pendingRecs = { records: recs, choice };
    seat.lastReq = seat.req;
    seat.req = null;
    seat.choose(choice);
  }

  forfeit() {
    if (this.ended) return this.emitState();
    void this.streams.omniscient.write('>forcelose p1\n');
  }
}

  const session = new Session();
  return {
    handle(msg) {
      try {
        if (msg.op === 'start') session.start(msg);
        else if (msg.op === 'choose') session.choose(String(msg.choice || ''));
        else if (msg.op === 'forfeit') session.forfeit();
        else if (msg.op === 'state') session.emitState();
        else if (msg.op === 'ping') out({ type: 'pong', version: SD.version });
      } catch (e) {
        out({ type: 'error', message: String((e && e.message) || e) });
      }
    },
    close() { try { session.streams && session.streams.omniscient.writeEnd(); } catch (e) { /* ignore */ } },
  };
}
