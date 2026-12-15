// ES-module port of backend/battle/plan.js (desktop v5). Logic unchanged; Node-only bits replaced.
/**
 * Game plan for the battle AI (one side).
 *
 * The plan comes from backend/gameplan.py (battle_plan()): ids instead of names, only valid rules.
 *   plan = {strength: 0..1, mega: [speciesId], rules: [{id, who, action: move|protect|mega|switch|avoid, moves: [moveId],
 *           target: ally|foe|self|auto|species, target_id, switch_to, when: [cond], once, priority 1..3, core}]}
 *   cond = {kind: turn|from_turn|first_turn_out|hp_below|has_ability|boosted|partner|on_field, n, pct, subject: self|ally,
 *           ability, species, not}
 *
 * The plan is a strong bias, not a script: a matching option gets a big score bonus (scaled by strength and priority),
 * so it's picked unless it's impossible (move disabled / Taunted / partner gone) or something is clearly better at low
 * strength. PlanExec follows the battle protocol to see whether each planned action actually happened.
 */

import { isFieldCond, fieldHolds } from '../lib/fieldConds.js';

let dex = null;
function setDex(d) { dex = d; }

const toID = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const PRIORITY_FACTOR = { 1: 0.6, 2: 1, 3: 1.4 };
const BONUS = 260;
const PROTECTS = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);

function baseId(species) {
  if (!dex) return toID(species);
  const s = dex.species.get(species);
  return s.exists ? toID(s.baseSpecies || s.name) : toID(species);
}

/** Does this condition hold for `me` right now? info = {me, ally, turn, firstTurnOut, incomingAbility, field}. */
function condHolds(w, info) {
  // weather / terrain / Tailwind / Trick Room / screens / Safeguard: info.fs = the field read from the Battle at decision time
  if (isFieldCond(w)) return fieldHolds(w, info.fs);
  let ok = true;
  const subj = w.subject === 'ally' ? info.ally : info.me;
  switch (w.kind) {
    case 'turn': ok = info.turn === (w.n || 1); break;
    case 'from_turn': ok = info.turn >= (w.n || 1); break;
    case 'first_turn_out': ok = !!info.firstTurnOut; break;
    case 'hp_below': ok = !!subj && subj.hp * 100 < (w.pct || 50); break;
    case 'has_ability': {
      if (!subj) { ok = false; break; }
      const want = toID(w.ability);
      ok = toID(subj.ability) === want || (w.subject !== 'ally' && toID(info.incomingAbility) === want);
      break;
    }
    case 'boosted': ok = !!subj && Object.values(subj.boosts || {}).some((v) => v > 0); break;
    case 'partner': ok = !!info.ally && baseId(info.ally.species) === w.species; break;
    case 'on_field': ok = info.field.includes(w.species); break;
    case 'always': ok = true; break;
    default: ok = true;
  }
  return w.not ? !ok : ok;
}

class PlanExec {
  constructor(plan) {
    this.plan = plan;
    this.strength = plan.strength == null ? 0.8 : plan.strength;
    this.rules = plan.rules || [];
    this.applicable = new Set();
    this.chosen = new Set();
    this.landed = new Set();
    this.failed = new Set();
    this.counts = {}; // ruleId -> {applicable, chosen, landed} (decisions)
    this.pending = []; // [{rule, key, moveId, turn, kind}]
    this.current = null; // pending entry whose move is resolving
    this.events = []; // short log of what the plan did, for the UI / tests
    // rules with field conditions: on which turns the condition held for that Pokémon / the rule was picked
    this.fieldRules = new Set(this.rules.filter((r) => (r.when || []).some(isFieldCond)).map((r) => r.id));
    this.fieldTurns = {};
  }

  get needsField() { return this.fieldRules.size > 0; }
  _fieldMark(id, k, turn) {
    if (!this.fieldRules.has(id)) return;
    const f = (this.fieldTurns[id] = this.fieldTurns[id] || { held: [], fired: [] });
    if (f[k].length < 60) f[k].push([turn, this.curRq ?? null]); // [turn, request id]
  }

  bump(id, k) { (this.counts[id] = this.counts[id] || { applicable: 0, chosen: 0, landed: 0 })[k]++; }

  /** Rules for this active whose conditions hold now. */
  active(info) {
    const me = baseId(info.me.species);
    return this.rules.filter((r) => r.who === me && !(r.once && this.landed.has(r.id)) && (r.when || []).every((w) => condHolds(w, info)));
  }

  /** Rules (for anyone) that target the ally from this active with a move; used to order decisions. */
  hasAllyRule(species) {
    const me = baseId(species);
    return this.rules.some((r) => r.who === me && r.action === 'move' && (r.target === 'ally' || r.target === 'species'));
  }

  bonus(r) { return BONUS * this.strength * (PRIORITY_FACTOR[r.priority] || 1); }

  /**
   * Add plan bonuses to the scored options of one active. Creates partner-targeted options the base AI didn't make.
   * Returns the list of applicable rules (so the caller can attribute the chosen option).
   */
  apply(opts, ctx) {
    const { me, ally, active, partnerPlan } = ctx;
    const rules = this.active(ctx);
    for (const r of rules) {
      this.applicable.add(r.id);
      this.bump(r.id, 'applicable');
      this._fieldMark(r.id, 'held', ctx.turn);
      const b = this.bonus(r);
      if (r.action === 'move') {
        let wantAlly = r.target === 'ally' || r.target === 'species';
        if (r.target === 'species' && (!ally || baseId(ally.species) !== r.target_id)) {
          // the intended partner isn't next to us: nothing to do this turn
          r._skip = true; continue;
        }
        for (const mid of r.moves) {
          const slot = (active.moves || []).findIndex((m) => toID(m.id) === mid && !m.disabled && !(m.pp === 0 && m.maxpp));
          if (slot < 0) continue;
          const mv = dex ? dex.moves.get(mid) : { target: 'normal' };
          let matched = false;
          for (const o of opts) {
            if (o.moveId !== mid) continue;
            if (wantAlly && !o.allyTarget) continue;
            if (!wantAlly && o.allyTarget) continue;
            if (r.target === 'foe' && o.dmg !== undefined && o.dmg <= 0) continue; // immune / Sturdy target: don't force it
            o.score += b; o.planRule = r.id; matched = true;
          }
          if (!matched && wantAlly && ally && ctx.doubles) {
            const choice = ['self', 'allySide', 'allies', 'all'].includes(mv.target) ? `move ${slot + 1}` : `move ${slot + 1} -${ally.pos}`;
            opts.push({ choice, score: b, moveId: mid, cat: 'support', allyTarget: true, planRule: r.id });
          } else if (!matched && !wantAlly && !opts.some((o) => o.moveId === mid)) {
            opts.push({ choice: `move ${slot + 1}`, score: b * 0.5, moveId: mid, cat: 'attack', planRule: r.id });
          }
        }
      } else if (r.action === 'protect') {
        for (const o of opts) if (PROTECTS.has(o.moveId)) { o.score += b; o.planRule = r.id; }
      } else if (r.action === 'avoid') {
        const avoid = new Set(r.moves.length ? r.moves : [...PROTECTS]);
        for (const o of opts) if (avoid.has(o.moveId)) o.score *= Math.max(0, 1 - this.strength * 1.1);
      } else if (r.action === 'switch') {
        for (const o of opts) if (o.switchTo && ctx.speciesAt(o.switchTo) === r.switch_to) { o.score += b; o.planRule = r.id; }
      }
    }
    // The partner is about to use a Protect-blocked move on us (Entrainment etc.): don't Protect this turn
    if (partnerPlan.planAllyMove && partnerPlan.planAllyMove.blockedByProtect) {
      for (const o of opts) if (PROTECTS.has(o.moveId)) o.score *= 0.02;
    }
    return rules;
  }

  /** The option this active picked; remember which rule (if any) it carries out. */
  picked(o, me, key, turn) {
    if (!o || !o.planRule) return;
    const r = this.rules.find((x) => x.id === o.planRule);
    if (!r) return;
    this.chosen.add(r.id);
    this.bump(r.id, 'chosen');
    this._fieldMark(r.id, 'fired', turn);
    this.pending.push({ rule: r, key, moveId: o.moveId, turn, kind: r.action });
  }

  megaPicked(species, key, turn) {
    const me = baseId(species);
    for (const r of this.rules) {
      if (r.action !== 'mega' || r.who !== me || this.landed.has(r.id)) continue;
      this.applicable.add(r.id); this.bump(r.id, 'applicable');
      this.chosen.add(r.id); this.bump(r.id, 'chosen');
      this.pending.push({ rule: r, key, moveId: null, turn, kind: 'mega' });
    }
  }

  /** Mega rules apply even when no move rule does: count the chance when this species could have Mega Evolved. */
  megaChance(species) {
    const me = baseId(species);
    for (const r of this.rules) if (r.action === 'mega' && r.who === me && !this.landed.has(r.id)) { this.applicable.add(r.id); }
  }

  land(p, ok, why) {
    if (ok) {
      this.landed.add(p.rule.id); this.bump(p.rule.id, 'landed');
    } else this.failed.add(p.rule.id);
    if (this.events.length < 40) this.events.push({ turn: p.turn, rule: p.rule.id, ok, why: why || '' });
  }

  closeCurrent(ok, why) {
    if (this.current) { this.land(this.current, ok, why); this.current = null; }
  }

  /** Follow the protocol (this side's view). */
  line(line, mySide) {
    if (!line.startsWith('|') || !this.pending.length && !this.current) return;
    const p = line.split('|');
    const cmd = p[1];
    const key = (p[2] || '').slice(0, 3);
    if (cmd === 'turn' || cmd === 'upkeep') {
      this.closeCurrent(true);
      if (cmd === 'turn') {
        for (const x of this.pending) this.land(x, false, x.kind === 'mega' ? 'did not Mega Evolve' : 'never got to move');
        this.pending = [];
      }
      return;
    }
    if (cmd === '-mega') {
      const i = this.pending.findIndex((x) => x.kind === 'mega' && x.key === key);
      if (i >= 0) { this.land(this.pending[i], true); this.pending.splice(i, 1); }
      return;
    }
    if (cmd === 'move') {
      this.closeCurrent(true);
      const mid = toID(p[3]);
      if ((p[5] || '').includes('[from]')) return;
      const i = this.pending.findIndex((x) => x.key === key && x.kind !== 'mega' && x.kind !== 'switch' &&
        (x.kind === 'protect' ? PROTECTS.has(mid) : x.moveId === mid));
      if (i >= 0) {
        this.current = this.pending[i];
        this.pending.splice(i, 1);
        if (/\[notarget\]/.test(line)) this.closeCurrent(false, 'no target');
        if (this.current && /\[still\]/.test(line) && /\[miss\]/.test(line)) this.closeCurrent(false, 'missed');
      } else if (this.pending.some((x) => x.key === key && x.kind !== 'mega')) {
        // this Pokémon did something else (Encore, Choice lock, ...)
        const j = this.pending.findIndex((x) => x.key === key && x.kind !== 'mega');
        this.land(this.pending[j], false, `used ${p[3]} instead`);
        this.pending.splice(j, 1);
      }
      return;
    }
    if (cmd === 'cant') {
      const j = this.pending.findIndex((x) => x.key === key && x.kind !== 'mega');
      if (j >= 0) { this.land(this.pending[j], false, `couldn't move (${p[3] || ''})`); this.pending.splice(j, 1); }
      return;
    }
    if (cmd === 'switch' || cmd === 'drag') {
      const j = this.pending.findIndex((x) => x.kind === 'switch' && x.key === key);
      if (j >= 0) { this.land(this.pending[j], true); this.pending.splice(j, 1); }
      return;
    }
    if (cmd === 'faint') {
      const j = this.pending.findIndex((x) => x.key === key);
      if (j >= 0) { this.land(this.pending[j], false, 'fainted first'); this.pending.splice(j, 1); }
      return;
    }
    if (!this.current) return;
    if (cmd === '-fail' || cmd === '-miss' || cmd === '-immune' || cmd === '-notarget') {
      this.closeCurrent(false, cmd.slice(1));
      return;
    }
    if (cmd === '-activate' && /move: (Protect|Detect|Spiky Shield|King's Shield|Baneful Bunker|Silk Trap|Burning Bulwark|Obstruct|Max Guard|Wide Guard|Quick Guard|Crafty Shield|Mat Block)/.test(p[3] || '') &&
      this.current.kind !== 'protect') {
      this.closeCurrent(false, 'blocked by Protect');
    }
  }

  report() {
    return {
      applicable_any: [...this.applicable], chosen_any: [...this.chosen], landed_any: [...this.landed], failed_any: [...this.failed],
      counts: this.counts, events: this.events, ...(this.fieldRules.size ? { field_turns: this.fieldTurns } : {}),
    };
  }
}

export { PlanExec, condHolds, setDex, baseId, PROTECTS };
