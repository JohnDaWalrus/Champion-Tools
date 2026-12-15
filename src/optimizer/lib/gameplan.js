// Port of backend/gameplan.py — plain-English game plan -> rules the battle AI follows.
import { isDoubles, toId, sortBy, cmpKey, deepCopy, pyRound, FORMATS, canonicalFormat, DEFAULT_FORMAT, stableStringify } from './util.js';
import { extractField, fieldText, isFieldCond, FIELD_KEYS, WEATHERS, TERRAINS, SCREENS } from './fieldConds.js';

export const PROTECT_MOVES = ['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct'];
export const ALLY_BOOST_PREF = ['decorate', 'coaching', 'helpinghand', 'howl', 'gearup', 'acupressure', 'aromaticmist', 'flowershield', 'magneticflux'];
export const ALLY_MOVES = new Set([...ALLY_BOOST_PREF, 'instruct', 'afteryou', 'pollenpuff', 'healpulse', 'lifedew', 'floralhealing', 'entrainment',
  'skillswap', 'roleplay', 'allyswitch', 'beatup', 'doodle']);
export const PASS_MOVES = ['entrainment', 'skillswap', 'roleplay'];
export const SETUP_WORDS = ['set up', 'setup', 'set-up', 'boost itself', 'boosts itself'];
export const STRENGTH_DEFAULT = 0.8;
export const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
export const COMMON_WORDS = new Set(['rest', 'round', 'charm', 'trick', 'swift', 'wish', 'bind', 'fling', 'glare', 'growl', 'roar', 'cut', 'pound', 'tackle',
  'scratch', 'stomp', 'struggle', 'attract', 'spite', 'facade', 'embargo', 'screech', 'snore', 'copycat', 'camouflage',
  'teleport', 'conversion', 'lock', 'block', 'endure', 'flatter', 'foresight', 'memento', 'present', 'return', 'revenge',
  'payback', 'punishment', 'retaliate', 'snatch', 'spit', 'stockpile', 'swallow', 'taunt', 'torment', 'uproar', 'yawn',
  'boomburst', 'celebrate', 'hold', 'hands', 'splash', 'sing', 'supersonic', 'thief', 'bounce', 'dig', 'dive', 'fly',
  'headbutt', 'slam', 'strength', 'surf', 'transform', 'crunch', 'bite', 'lick', 'peck', 'wrap', 'constrict', 'sketch']);
export const ALWAYS_MOVE_WORDS = new Set(['taunt', 'yawn', 'endure', 'surf', 'crunch', 'memento']);

// ---------------------------------------------------------------- difflib.SequenceMatcher(None, a, b).ratio()
export function seqRatio(a, b) {
  const b2j = new Map();
  for (let i = 0; i < b.length; i++) { const c = b[i]; if (!b2j.has(c)) b2j.set(c, []); b2j.get(c).push(i); }
  if (b.length >= 200) {
    const ntest = Math.floor(b.length / 100) + 1;
    for (const [c, idx] of [...b2j]) if (idx.length > ntest) b2j.delete(c);
  }
  const longest = (alo, ahi, blo, bhi) => {
    let besti = alo; let bestj = blo; let bestsize = 0;
    let j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map();
      for (const j of b2j.get(a[i]) || []) {
        if (j < blo) continue;
        if (j >= bhi) break;
        const k = (j2len.get(j - 1) || 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
      }
      j2len = newj2len;
    }
    // no junk: CPython extends the match through equal ("popular") elements on both sides
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
    return [besti, bestj, bestsize];
  };
  const queue = [[0, a.length, 0, b.length]];
  let matches = 0;
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop();
    const [i, j, k] = longest(alo, ahi, blo, bhi);
    if (k) {
      matches += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  const la = a.length + b.length;
  return la ? (2.0 * matches) / la : 1.0;
}

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------- team helpers
export class TeamInfo {
  constructor(dex, team, fmt) {
    this.dex = dex; this.team = team; this.fmt = fmt;
    this.doubles = isDoubles(fmt);
    this.members = team.map((m, i) => {
      const name = dex.speciesName(m.species);
      const base = dex.baseSpecies(name);
      const [megaSpecies, stone] = this._mega(m, name, base);
      let megaAbilities = [];
      if (megaSpecies) megaAbilities = Object.values((dex.getPokemon(megaSpecies) || {}).abilities || {});
      const learn = new Set(dex.learnsetIds(name));
      if (base !== name) for (const x of dex.learnsetIds(base)) learn.add(x);
      return {
        slot: i, species: name, base, id: toId(base), moves: [...(m.moves || [])],
        move_ids: (m.moves || []).map(toId), ability: m.ability || '', item: m.item || '',
        mega_species: megaSpecies, mega_stone: stone, mega_abilities: megaAbilities,
        learn, abilities: dex.speciesAbilities(dex.isMega(name) ? base : name),
      };
    });
  }
  _mega(m, name, base) {
    const dex = this.dex;
    if (dex.isMega(name)) return [name, dex.megaStoneFor(name)];
    const it = dex.getItem(m.item || '') || {};
    if ((it.megaStone && Object.keys(it.megaStone).length) || it.megaEvolves) {
      const forme = it.megaForme || Object.values(it.megaStone || {})[0] || null;
      if (forme && toId(it.megaEvolves || Object.keys(it.megaStone || {})[0] || '') === toId(base)) return [forme, it.name ?? null];
    }
    return [null, null];
  }
  byId(sid) {
    sid = toId(sid);
    for (const mb of this.members) if (mb.id === sid || toId(mb.species) === sid) return mb;
    const base = toId(this.dex.baseSpecies(sid));
    return this.members.find((mb) => mb.id === base) || null;
  }
  possibleMega(mb) {
    if (mb.mega_species) return [mb.mega_species, mb.mega_stone];
    for (const it of Object.values(this.dex.items)) {
      if (toId(it.megaEvolves || '') === mb.id && it.megaForme) {
        if (this.dex.itemFits(it.name, mb.base, this.fmt)) return [it.megaForme, it.name];
      }
    }
    return [null, null];
  }
}

export const mname = (dex, mid) => (dex.moves[toId(mid)] || {}).name ?? mid;
export const abilityName = (dex, a) => (dex.getAbility(a) || {}).name ?? a;

// ---------------------------------------------------------------- labels
function whenText(w, planRules) {
  if (isFieldCond(w)) return fieldText(w);
  const k = w.kind; const neg = w.not;
  const subj = w.subject === 'ally' ? 'its partner' : 'it';
  if (k === 'turn') return `turn ${w.n ?? 1}`;
  if (k === 'from_turn') return `from turn ${w.n ?? 2} on`;
  if (k === 'first_turn_out') return 'its first turn out';
  if (k === 'hp_below') return `when ${subj} is below ${w.pct ?? 50}% HP`;
  if (k === 'has_ability') return `when ${subj} ${neg ? "doesn't have" : 'has'} ${w.ability ?? 'None'}`;
  if (k === 'boosted') return `when ${subj} ${neg ? "isn't" : 'is'} boosted`;
  if (k === 'partner') return `when ${w.species ?? 'None'} is its partner`;
  if (k === 'on_field') return `when ${w.species ?? 'None'} is on the field`;
  if (k === 'after') { const r = planRules[w.rule]; return `after “${r ? r.label : (w.rule ?? 'None')}”`; }
  return k || '';
}

export function labelRule(r, planRules = null) {
  planRules = planRules || {};
  const who = r.who ?? '?';
  const a = r.action;
  const tgt = r.target || 'auto';
  const tgtTxt = tgt === 'auto' || tgt === 'self' ? '' : (tgt === 'ally' ? ' on its partner' : tgt === 'foe' ? ' on a foe' : ` on ${tgt}`);
  const moves = r.moves || [];
  const mv = moves.length ? moves.join(' / ') : 'a move';
  let body;
  if (a === 'move') body = `${who} uses ${mv}${tgtTxt}`;
  else if (a === 'protect') body = `${who} uses Protect`;
  else if (a === 'mega') body = `${who} Mega Evolves`;
  else if (a === 'switch') body = `${who} switches to ${r.switch_to || '?'}`;
  else if (a === 'avoid') body = `${who} avoids ${mv}`;
  else body = `${who}: ${a}`;
  const whens = (r.when || []).map((w) => whenText(w, planRules)).filter(Boolean);
  if (whens.length) {
    const firstTurn = whens.filter((w) => w.startsWith('turn '));
    const rest = whens.filter((w) => !w.startsWith('turn '));
    const prefix = firstTurn.length ? firstTurn[0][0].toUpperCase() + firstTurn[0].slice(1) + ': ' : '';
    return prefix + body + (rest.length ? ', ' + rest.join(', ') : '');
  }
  return body;
}

// ---------------------------------------------------------------- text parsing
const CLAUSE_SPLIT = /\s*(?:[,;]|\bwhile\b|\bthen\b|\bafter that\b|\band then\b|\bbut\b|\bmeanwhile\b|\bas well as\b)\s*/;
const SENT_SPLIT = /(?:[.!?\n]+\s*)/;
const PRONOUN = /\b(it|he|she|they|him|her|them|itself)\b/;

export function norm(text) {
  let t = text.toLowerCase().replace(/’/g, "'").replace(/é/g, 'e');
  t = t.replace(/[“”"()[\]]/g, ' ');
  return t;
}

/** re.split that drops nothing (no capture groups in these patterns) */
const pySplit = (s, re) => s.split(new RegExp(re.source, 'g'));

class Vocab {
  constructor(info) {
    const dex = info.dex;
    this.info = info;
    let sp = [];
    for (const mb of info.members) {
      const names = new Set([mb.species.toLowerCase(), mb.base.toLowerCase(), mb.species.toLowerCase().replace(/-/g, ' ')]);
      if (mb.mega_species) { names.add(mb.mega_species.toLowerCase()); names.add(mb.mega_species.toLowerCase().replace(/-/g, ' ')); }
      for (const n of names) sp.push([n, mb]);
    }
    this.species = sortBy(sp, (x) => -x[0].length);
    const learnable = new Set();
    for (const mb of info.members) { for (const x of mb.learn) learnable.add(x); for (const x of mb.move_ids) learnable.add(x); }
    this.on_sets = new Set(info.members.flatMap((mb) => mb.move_ids));
    this.moves = {};
    for (const [mid, mv] of Object.entries(dex.moves)) {
      const name = mv.name || '';
      if (!name || mv.isZ || mv.isMax) continue;
      const words = name.split(/\s+/).filter(Boolean).length;
      if (learnable.has(mid) || words >= 2) this.moves[mid] = name;
    }
    this.learnable = learnable;
    this.abilities = {};
    const teamAb = new Set();
    for (const mb of info.members) for (const a of [...mb.abilities, ...mb.mega_abilities, mb.ability]) if (a) teamAb.add(toId(a));
    for (const [aid, ab] of Object.entries(dex.abilities)) {
      const name = ab.name || '';
      if (name && (teamAb.has(aid) || name.split(/\s+/).filter(Boolean).length >= 2)) this.abilities[aid] = name;
    }
    this._memberAbIds = new Set(info.members.flatMap((mb) => [...mb.mega_abilities, ...mb.abilities].map(toId)));
  }

  findSpecies(text) {
    const found = [];
    const taken = new Array(text.length + 1).fill(false);
    for (const [alias, mb] of this.species) {
      const re = new RegExp('(?<![a-z])' + reEscape(alias) + "(?:'s|s)?(?![a-z])", 'g');
      let m;
      while ((m = re.exec(text))) {
        const s = m.index; const e = s + m[0].length;
        if (e === s) { re.lastIndex++; continue; }
        if (taken.slice(s, e).some(Boolean)) continue;
        for (let k = s; k < e; k++) taken[k] = true;
        const pre = text.slice(Math.max(0, s - 6), s);
        found.push([s, e, mb, pre.includes('mega') || alias.includes('mega')]);
      }
    }
    const re2 = /[a-z]{5,}/g;
    let m;
    while ((m = re2.exec(text))) {
      const s = m.index; const e = s + m[0].length;
      if (taken.slice(s, e).some(Boolean)) continue;
      const w = m[0];
      for (const [alias, mb] of this.species) {
        if (alias.includes(' ') || alias.includes('-')) continue;
        if (seqRatio(w, alias) >= 0.84) {
          for (let k = s; k < e; k++) taken[k] = true;
          const pre = text.slice(Math.max(0, s - 6), s);
          found.push([s, e, mb, pre.includes('mega')]);
          break;
        }
      }
    }
    return sortBy(found, (x) => x[0]).map(([p, , mb, mega]) => [p, mb, mega]);
  }

  *ngrams(text) {
    const words = [];
    const re = /[a-z0-9'-]+/g;
    let m;
    while ((m = re.exec(text))) words.push([m[0], m.index]);
    for (const n of [3, 2, 1]) {
      for (let i = 0; i < words.length - n + 1; i++) {
        const chunk = words.slice(i, i + n);
        yield [n, chunk[0][1], toId(chunk.map((w) => w[0]).join('')), chunk.map((w) => w[0]).join(' ')];
      }
    }
  }

  findMoves(text) {
    const out = []; const used = new Set();
    for (const [n, pos, key] of this.ngrams(text)) {
      if (key in this.moves && !used.has(pos)) {
        if (n === 1 && (COMMON_WORDS.has(key) && !ALWAYS_MOVE_WORDS.has(key)) && !this.on_sets.has(key)) continue;
        if (n === 1 && !this.learnable.has(key)) continue;
        if (key === 'protect' || key === 'detect') continue;
        out.push([pos, this.moves[key]]);
        used.add(pos);
      }
    }
    return out.sort(cmpKey);
  }

  findAbilities(text) {
    const out = [];
    for (const [n, pos, key] of this.ngrams(text)) {
      if (key in this.abilities && (n >= 2 || this._memberAbIds.has(key))) out.push([pos, this.abilities[key]]);
    }
    const seen = new Set(); const res = [];
    for (const [p, a] of out.sort(cmpKey)) if (!seen.has(a)) { seen.add(a); res.push([p, a]); }
    return res;
  }
}

export function turnOf(c) {
  let m = c.match(/\b(?:from|after)\s+turn\s*(\d+|one|two|three|four|five)\b/);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : NUM_WORDS[m[1]];
    return { kind: 'from_turn', n: n + (c.slice(m.index, m.index + 5) === 'after' ? 1 : 0) };
  }
  m = c.match(/\b(?:turn|t)\s*(\d+|one|two|three|four|five)\b/);
  if (m) return { kind: 'turn', n: /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : NUM_WORDS[m[1]] };
  m = c.match(/\b(first|second|third|fourth|fifth)\s+turn\b(\s+(?:out|in|it comes in|on the field))?/);
  if (m) {
    if (m[2] || /\b(comes|switches|switched)\s+in\b/.test(c)) return { kind: 'first_turn_out' };
    return { kind: 'turn', n: NUM_WORDS[m[1]] };
  }
  if (/\b(right away|immediately|at the start|start of the (?:battle|game|match)|opening turn|to open|turn one)\b/.test(c)) return { kind: 'turn', n: 1 };
  if (/\bwhen (?:it )?(?:comes|switches) in\b|\bon (?:the )?switch[- ]in\b/.test(c)) return { kind: 'first_turn_out' };
  return null;
}

export function hpOf(clause) {
  const m = clause.match(/(?:below|under|less than|lower than|<)\s*(\d{1,2})\s*%/);
  if (m) return { kind: 'hp_below', pct: parseInt(m[1], 10), subject: 'self' };
  if (/\blow (?:on )?hp\b|\bhp is low\b|\bwhen (?:it'?s )?(?:low|weak)\b/.test(clause)) return { kind: 'hp_below', pct: 35, subject: 'self' };
  return null;
}

const enabledOf = (r) => (r.enabled === undefined ? true : !!r.enabled);
const isWhenFirst = (when) => !!(when.length && (when[0].kind === 'turn' || when[0].kind === 'first_turn_out'));
const timing = (when) => when.filter((w) => ['turn', 'first_turn_out', 'from_turn'].includes(w.kind));

class Builder {
  constructor(info) {
    this.info = info; this.dex = info.dex;
    this.rules = []; this.leads = []; this.bring = []; this.warnings = []; this.notes = []; this.unparsed = [];
    this._n = 0;
  }
  rid() { this._n += 1; return `r${this._n}`; }
  add(kw) {
    const r = { id: this.rid(), who: kw.who, action: kw.action ?? 'move', moves: kw.moves ?? [], target: kw.target ?? 'auto',
      switch_to: kw.switch_to ?? null, when: kw.when ?? [], once: kw.once ?? false, priority: kw.priority ?? 2, core: kw.core ?? true,
      enabled: true, source: kw.source ?? 'text', from_text: kw.from_text ?? null };
    for (const x of this.rules) {
      if (['who', 'action', 'moves', 'target', 'switch_to', 'when'].every((k) => JSON.stringify(x[k] ?? null) === JSON.stringify(r[k] ?? null))) return x;
    }
    this.rules.push(r);
    return r;
  }
  warn(text, level = 'warning', fix = null) {
    const w = { level, text };
    if (fix) w.fix = fix;
    if (this.warnings.every((x) => x.text !== text)) this.warnings.push(w);
  }
  note(text) { if (!this.notes.includes(text)) this.notes.push(text); }

  abilityPass(ability, receiver, giverHint, whenExtra, raw) {
    const dex = this.dex; const info = this.info;
    const aname = abilityName(dex, ability);
    const aid = toId(aname);
    const ab = dex.getAbility(aname) || {};
    if (toId(receiver.ability) === aid) { this.note(`${receiver.species} already has ${aname}, so nothing needs to be passed.`); return null; }
    if (!info.doubles) { this.warn(`Passing ${aname} to ${receiver.species} needs a partner on the field, which only happens in doubles.`, 'error'); return null; }
    const rflags = (dex.getAbility(receiver.ability) || {}).flags || {};
    const aflags = ab.flags || {};
    let cands = [];
    for (const mb of info.members) {
      if (mb === receiver) continue;
      if (toId(mb.ability) === aid) cands.push([0, mb, 'ability']);
      else if (mb.mega_abilities.map(toId).includes(aid)) cands.push([1, mb, 'mega']);
      else {
        const [forme] = info.possibleMega(mb);
        if (forme && Object.values((dex.getPokemon(forme) || {}).abilities || {}).map(toId).includes(aid)) cands.push([2, mb, 'mega_needs_stone']);
        else if (mb.abilities.map(toId).includes(aid)) cands.push([3, mb, 'ability_change']);
      }
    }
    if (giverHint && giverHint !== receiver) {
      const hinted = cands.filter((c) => c[1] === giverHint);
      if (hinted.length) cands = [...hinted, ...cands.filter((c) => c[1] !== giverHint)];
    } else cands = sortBy(cands, (c) => c[0]);
    if (!cands.length) { this.warn(`Nobody on the team can have ${aname}, so it can't be passed to ${receiver.species}.`, 'error'); return null; }
    const [, giver, how] = cands[0];
    let options = [];
    for (const mid of PASS_MOVES) {
      const user = mid === 'roleplay' ? receiver : giver;
      if (mid === 'entrainment' && (aflags.noentrain || rflags.cantsuppress)) continue;
      if (mid === 'skillswap' && (aflags.failskillswap || rflags.failskillswap)) continue;
      if (mid === 'roleplay' && (aflags.failroleplay || rflags.cantsuppress)) continue;
      const onSet = user.move_ids.includes(mid);
      const can = user.learn.has(mid);
      if ((onSet || can) && !(dex.moves[mid] || {}).champions_unavailable) options.push([onSet ? 0 : 1, PASS_MOVES.indexOf(mid), mid, user, onSet]);
    }
    if (!options.length) {
      this.warn(`${giver.species} can't learn Entrainment or Skill Swap in Champions and ${receiver.species} can't learn Role Play, `
        + `so ${aname} can't be passed to ${receiver.species} on this team.`, 'error');
      return null;
    }
    options = sortBy(options, (o) => [o[0], o[1], o[2]]);
    const [, , mid, user, onSet] = options[0];
    const move = mname(dex, mid);
    if (!onSet) {
      const replace = this.replaceableMove(user, new Set([mid]));
      this.warn(`${user.species} needs ${move} for this (it can learn it in Champions, but it isn't on its moves).`, 'warning',
        { type: 'add_move', slot: user.slot, species: user.species, move, replace, label: `Give ${user.species} ${move}` + (replace ? ` (replaces ${replace})` : '') });
    }
    if (how === 'mega_needs_stone') {
      const [forme, stone] = info.possibleMega(giver);
      this.warn(`${aname} comes from ${forme}, so ${giver.species} has to hold ${stone}.`, 'warning',
        { type: 'set_item', slot: giver.slot, species: giver.species, item: stone, label: `Give ${giver.species} ${stone}` });
    }
    if (how === 'ability_change') {
      this.warn(`${giver.species} has ${giver.ability || 'another ability'}, not ${aname}.`, 'warning',
        { type: 'set_ability', slot: giver.slot, species: giver.species, ability: aname, label: `Set ${giver.species}'s ability to ${aname}` });
    }
    const rules = [];
    if (how === 'mega' || how === 'mega_needs_stone') {
      const [forme] = how === 'mega' ? [giver.mega_species, giver.mega_stone] : info.possibleMega(giver);
      rules.push(this.add({ who: giver.species, action: 'mega', priority: 3, once: true, source: 'combo', from_text: raw }));
      this.note(`${giver.base}'s ability only becomes ${aname} after it Mega Evolves into ${forme}. Mega Evolution happens at the start `
        + `of the turn, before any moves, so it can Mega Evolve and use ${move} in the same turn.`);
    }
    this.leads = [giver.species, receiver.species];
    let r;
    if (mid === 'roleplay') {
      r = this.add({ who: receiver.species, moves: [move], target: giver.species, once: true, priority: 3, source: 'combo', from_text: raw,
        when: [{ kind: 'has_ability', subject: 'self', ability: aname, not: true }, ...whenExtra] });
      this.note(`${receiver.species} copies ${aname} from ${giver.species} with Role Play.`);
    } else {
      r = this.add({ who: giver.species, moves: [move], target: receiver.species, once: true, priority: 3, source: 'combo', from_text: raw,
        when: [{ kind: 'has_ability', subject: 'ally', ability: aname, not: true }, ...whenExtra] });
      if (mid === 'entrainment') {
        this.note(`${giver.species} uses Entrainment on ${receiver.species}: the target's ability becomes the user's (${aname}). `
          + `Entrainment is blocked by Protect, so ${receiver.species} must not Protect that turn (the AI won't).`);
      } else this.note(`Skill Swap swaps the two abilities, so ${giver.species} gets ${receiver.species}'s ability in return.`);
    }
    rules.push(r);
    const gs = this.speed(giver, how === 'mega' || how === 'mega_needs_stone');
    const rs = this.speed(receiver, false);
    if (gs && rs && mid !== 'roleplay') {
      if (gs > rs) {
        this.note(`${giver.species}${how.startsWith('mega') ? ' (Mega)' : ''} has base Speed ${gs} vs ${receiver.species}'s ${rs}, `
          + `so it normally moves first and ${receiver.species} can use the ability that same turn (not under Trick Room).`);
      } else {
        this.note(`${receiver.species} (base Speed ${rs}) is faster than ${giver.species} (${gs}), so it gets ${aname} at the end of the `
          + 'turn and uses it from the next turn (or set up Trick Room / Tailwind).');
      }
    }
    this.note(`${receiver.species} keeps ${aname} until it switches out or faints.`);
    return { giver, receiver, move, ability: aname, rules };
  }
  speed(mb, mega) {
    const sp = mega && mb.mega_species ? mb.mega_species : (mega ? this.info.possibleMega(mb)[0] : mb.species);
    const p = this.dex.getPokemon(sp || mb.species) || {};
    return (p.baseStats || {}).spe ?? null;
  }
  replaceableMove(mb, avoid = new Set()) {
    const used = new Set(avoid);
    for (const r of this.rules) if ([toId(mb.species), mb.id].includes(toId(r.who || ''))) for (const m of r.moves || []) used.add(toId(m));
    const moves = mb.moves;
    if (moves.length < 4) return null;
    for (const m of [...moves].reverse()) if (!used.has(toId(m)) && !PROTECT_MOVES.includes(toId(m))) return m;
    for (const m of [...moves].reverse()) if (!used.has(toId(m))) return m;
    return moves[moves.length - 1];
  }
  ohkoMoves(mb) {
    const on = []; const can = [];
    for (const mid of mb.move_ids) if ((this.dex.moves[mid] || {}).ohko) on.push(mname(this.dex, mid));
    for (const mid of [...mb.learn].sort()) {
      const mv = this.dex.moves[mid] || {};
      if (mv.ohko && !mv.champions_unavailable && !on.includes(mv.name)) can.push(mv.name);
    }
    return [on, can];
  }
  allyBoostMove(mb, explicit) {
    for (const m of explicit) if (ALLY_MOVES.has(toId(m))) return [m, mb.move_ids.includes(toId(m))];
    for (const mid of ALLY_BOOST_PREF) if (mb.move_ids.includes(mid)) return [mname(this.dex, mid), true];
    for (const mid of ALLY_BOOST_PREF) if (mb.learn.has(mid)) return [mname(this.dex, mid), false];
    return [null, false];
  }
}

const ACTION_WORDS = new RegExp(String.raw`\b(use|uses|using|give|gives|pass|passes|buff|buffs|boost|boosts|decorate|decorates|protect|protects|protecting|detect|`
  + String.raw`lead|leads|switch|switches|mega|set ?up|attack|attacks|hit|hits|ohko|support|supports|help|helps|gets|fire|fires|`
  + String.raw`click|clicks|spam|spams|go for|goes for)\b`);
function firstActionPos(clause) { const m = clause.match(ACTION_WORDS); return m ? m.index : null; }
const FILLER = new Set(['i', 'want', 'it', 'to', 'know', 'the', 'a', 'my', 'and', 'if', 'am', 'using', 'such', 'as', 'team', 'intend', 'so', 'that',
  'for', 'is', 'be', 'of', 'this', 'with', 'on', 'in', 'should', 'would', 'like', 'gimmick', 'can', 'will', 'we', 'our', 'an']);
function meaningful(clause, mentions) {
  const words = clause.match(/[a-z]+/g) || [];
  const content = words.filter((w) => !FILLER.has(w));
  return !!mentions.length && content.length >= 2 && ACTION_WORDS.test(clause);
}
function ohkoImmunity(move) {
  return ({ fissure: 'Fissure misses Flying types and Levitate', horndrill: "Horn Drill can't hit Ghost types",
    guillotine: "Guillotine can't hit Ghost types", sheercold: "Sheer Cold can't hit Ice types" })[toId(move)] ?? move;
}
function isSetup(dex, mid) {
  const mv = dex.moves[toId(mid)] || {};
  if (mv.category !== 'Status') return false;
  const boosts = mv.target === 'self' ? mv.boosts : (mv.self || {}).boosts;
  return !!boosts && Object.keys(boosts).length > 0 && Object.values(boosts).some((v) => v > 0);
}

export function parsePlan(dex, team, text, fmt, strength = STRENGTH_DEFAULT, keepRules = null, unlocked = null) {
  const info = new TeamInfo(dex, team, fmt);
  const voc = new Vocab(info);
  const b = new Builder(info);
  const normed = norm(text || '');
  let lastMentioned = null;
  for (const sentence of pySplit(normed, SENT_SPLIT).filter((s) => s.trim())) {
    const sentTurn = turnOf(sentence);
    const sentAbilities = voc.findAbilities(sentence);
    let combo = null;
    const clauses = pySplit(sentence, CLAUSE_SPLIT).filter((c) => c && c.trim());
    let prevWhen = [];
    let prevSubject = null;
    // Field conditions ("if they set tailwind", "under trick room", "in rain"): a clause that is only a condition applies to
    // the whole sentence; a condition inside an action clause applies to that clause. The phrases are blanked out first so
    // "trick room" / "tailwind" / "reflect" aren't read as moves to use.
    const sentField = [];
    for (const c of clauses) {
      const f = extractField(c);
      if (f.conds.length && !voc.findSpecies(f.text).length && firstActionPos(f.text) === null) {
        for (const x of f.conds) if (!sentField.some((y) => JSON.stringify(y) === JSON.stringify(x))) sentField.push(x);
      }
    }
    clauses.forEach((clause0, ci) => {
      const fx = extractField(clause0);
      const clause = fx.text;
      let produced = 0;
      const mentions = voc.findSpecies(clause);
      let moves = voc.findMoves(clause);
      const abilities = voc.findAbilities(clause);
      const turn = turnOf(clause);
      const hp = hpOf(clause);
      const when = [];
      if (turn) when.push(turn);
      else if (sentTurn) when.push(sentTurn);
      else if (/^\s*(while|meanwhile)\b/.test(clause) || (ci > 0 && prevWhen.length && !mentions.slice(1).length && /\b(protect|protects|protecting|detect)\b/.test(clause))) {
        when.push(...deepCopy(prevWhen.filter((w) => ['turn', 'first_turn_out', 'from_turn'].includes(w.kind))));
      }
      if (hp) when.push(hp);
      for (const c of [...fx.conds, ...sentField.filter((x) => !fx.conds.some((y) => y.kind === x.kind && y.side === x.side))]) when.push(deepCopy(c));
      const actionPos = firstActionPos(clause);
      let subj = null;
      let objs = [];
      for (const [pos, mb] of mentions) {
        if (subj === null && (actionPos === null || pos < actionPos) && !/\b(to|on|into|onto|for)\s+$/.test(clause.slice(Math.max(0, pos - 6), pos))) subj = mb;
        else if (mb !== subj) objs.push(mb);
      }
      const pm = clause.match(PRONOUN);
      if (subj === null && pm && (actionPos === null || pm.index <= actionPos + 1)) subj = lastMentioned;
      // "protect with Swampert" / "use Facade with Ursaluna"
      if (subj === null) for (const [pos, mb] of mentions) if (/\bwith\s+$/.test(clause.slice(Math.max(0, pos - 6), pos))) { subj = mb; break; }
      if (subj === null && mentions.length && !objs.length) subj = mentions[0][1];
      if (subj === null && prevSubject !== null && actionPos !== null && !mentions.length) subj = prevSubject;
      objs = objs.filter((o) => o !== subj);
      const negated = /\b(don'?t|do not|never|avoid|no need to|shouldn'?t|should not|without)\b/.test(clause);

      // ---- mega
      for (const [, mb, mega] of mentions) {
        if (mega || new RegExp(reEscape(mb.base.toLowerCase()) + String.raw`\s+(?:should\s+)?megas?\b|\bmega evolves?\b`).test(clause)) {
          if (mb.mega_species || info.possibleMega(mb)[0]) {
            if (!mb.mega_species) {
              const [, stone] = info.possibleMega(mb);
              b.warn(`${mb.species} needs ${stone} to Mega Evolve.`, 'warning', { type: 'set_item', slot: mb.slot, species: mb.species, item: stone, label: `Give ${mb.species} ${stone}` });
            }
            b.add({ who: mb.species, action: 'mega', priority: 3, once: true, from_text: clause0.trim() });
            produced++;
          } else if (mega) b.warn(`${mb.species} has no Mega Evolution in Pokémon Champions.`, 'error');
        }
      }
      // ---- lead
      if (/\b(lead|leads|leading|open with|opens with|start with|starts with)\b/.test(clause)) {
        const names = mentions.map(([, mb]) => mb.species).slice(0, info.doubles ? 2 : 1);
        if (names.length) { b.leads = names; produced++; }
      }
      // ---- bring
      if (/\b(bring|brings|always bring)\b/.test(clause) && !negated) {
        for (const [, mb] of mentions) if (!b.bring.includes(mb.species)) { b.bring.push(mb.species); produced++; }
      }
      // ---- ability passing
      const give = clause.match(/\b(give|gives|giving|pass|passes|passing|transfer|transfers|share|shares|entrain|copy|copies|swap|swaps)\b/);
      const gets = clause.match(/\b(gets|get|receives|receive|has|have|with)\b/);
      const abHere = abilities.length ? abilities : (give ? sentAbilities : []);
      if (abHere.length && (give || gets) && !negated) {
        const aname = abHere[0][1];
        let receiver = null;
        const giveEnd = give ? give.index + give[0].length : 0;
        const mTo = give ? clause.slice(giveEnd).match(/\b(?:to|onto|on|into)\s+(?:my\s+|the\s+|our\s+)?([a-z][a-z .'-]+)/) : null;
        if (mTo) { const after = voc.findSpecies(mTo[1]); receiver = after.length ? after[0][1] : null; }
        if (receiver === null && give) { const later = mentions.filter(([pos]) => pos > give.index).map(([, mb]) => mb); receiver = later.length ? later[later.length - 1] : null; }
        if (receiver === null && gets) { const before = mentions.filter(([pos]) => pos < gets.index).map(([, mb]) => mb); receiver = before.length ? before[before.length - 1] : null; }
        if (receiver === null && objs.length) receiver = objs[objs.length - 1];
        const giver = subj !== receiver ? subj : null;
        if (receiver !== null) {
          combo = b.abilityPass(aname, receiver, giver, timing(when), clause.trim());
          produced++;
          lastMentioned = receiver;
        } else b.warn(`Who should get ${aname}? Write it like “give ${aname} to <Pokémon>”, or add it with the rule builder.`, 'warning');
      }
      // ---- OHKO moves
      if (/\b(ohko|one[- ]?hit[- ]?k\.?o\.?|one[- ]?shot|instant[- ]?ko|fissure|horn drill|sheer cold|guillotine)\b/.test(clause) && !negated) {
        const user = combo ? combo.receiver : (subj || lastMentioned);
        if (user === null || user === undefined) b.warn('Which Pokémon should use the OHKO moves?', 'warning');
        else {
          let [on, can] = b.ohkoMoves(user);
          if (!on.length && can.length) {
            const rep = b.replaceableMove(user);
            b.warn(`${user.species} has no OHKO move on its set (it can learn ${can.join(', ')}).`, 'warning',
              { type: 'add_move', slot: user.slot, species: user.species, move: can[0], replace: rep, label: `Give ${user.species} ${can[0]}` + (rep ? ` (replaces ${rep})` : '') });
            on = [can[0]];
          }
          if (!on.length) b.warn(`${user.species} can't learn any OHKO move in Champions.`, 'error');
          else {
            const cond = combo ? [{ kind: 'has_ability', subject: 'self', ability: combo.ability }]
              : (sentAbilities.some(([, a]) => toId(a) === 'noguard') ? [{ kind: 'has_ability', subject: 'self', ability: 'No Guard' }] : []);
            b.add({ who: user.species, moves: on, target: 'foe', priority: cond.length ? 2 : 1, core: true,
              when: [...cond, ...when.filter((w) => w.kind === 'hp_below')], from_text: clause0.trim() });
            produced++;
            if (cond.length) {
              b.note(`With ${cond[0].ability}, ${on.join(' / ')} always hit${on.length === 1 ? 's' : ''} (normally 30% accuracy). They still fail `
                + 'against Sturdy, against higher-level targets (everyone is level 50 here), and against immune targets: '
                + on.map(ohkoImmunity).join(', ') + '.');
              if (toId(cond[0].ability) === 'noguard') b.note(`No Guard works both ways: every move aimed at ${user.species} will hit it too.`);
            } else b.warn(`Without No Guard, ${on.join(' / ')} only hit 30% of the time.`, 'info');
          }
          moves = moves.filter(([, mv]) => !(dex.moves[toId(mv)] || {}).ohko);
        }
      }
      // ---- ally boosts
      const boostWord = /\b(buff|buffs|buffing|boost|boosts|boosting|power up|powers up|pump|pumps|support|supports|decorate|decorates|help|helps)\b/.test(clause);
      const explicitAlly = moves.map(([, mv]) => mv).filter((mv) => ALLY_MOVES.has(toId(mv)) && !PASS_MOVES.includes(toId(mv)));
      if ((boostWord || explicitAlly.length) && !negated && !/\b(itself|boost itself|set ?up)\b/.test(clause)) {
        const user = subj || lastMentioned;
        let target = objs.length ? objs[0] : null;
        if (user && target === user) target = null;
        if (user) {
          const [move, onSet] = b.allyBoostMove(user, explicitAlly);
          if (!move) b.warn(`${user.species} has no move that boosts a partner (like Decorate, Helping Hand or Coaching).`, 'error');
          else {
            if (!onSet) {
              if (user.learn.has(toId(move))) {
                const rep = b.replaceableMove(user, new Set([toId(move)]));
                b.warn(`${user.species} doesn't have ${move} on its set (it can learn it).`, 'warning',
                  { type: 'add_move', slot: user.slot, species: user.species, move, replace: rep, label: `Give ${user.species} ${move}` + (rep ? ` (replaces ${rep})` : '') });
              } else b.warn(`${user.species} can't learn ${move} in Champions.`, 'error');
            }
            if (!info.doubles) b.warn(`${move} needs a partner on the field: it only works in doubles.`, 'error');
            else {
              b.add({ who: user.species, moves: [move], target: target ? target.species : 'ally', when: deepCopy(when),
                once: isWhenFirst(when), priority: when.length ? 3 : 2, from_text: clause0.trim() });
              produced++;
              if (target && when.length && when[0].kind === 'turn' && when[0].n === 1) b.leads = [user.species, target.species];
            }
          }
          moves = moves.filter(([, mv]) => !ALLY_MOVES.has(toId(mv)));
          if (target) lastMentioned = target;
        }
      }
      // ---- protect
      if (/\b(protect|protects|protecting|protected|detect|detects)\b/.test(clause)) {
        const user = subj !== null ? subj : lastMentioned;
        if (user) {
          if (negated) {
            const pm_ = user.move_ids.filter((m) => PROTECT_MOVES.includes(m)).map((m) => mname(dex, m));
            b.add({ who: user.species, action: 'avoid', moves: pm_.length ? pm_ : ['Protect'], when: deepCopy(when), priority: 2, core: false, from_text: clause0.trim() });
          } else {
            b.add({ who: user.species, action: 'protect', when: deepCopy(when), once: isWhenFirst(when), priority: when.length ? 3 : 1, core: !!when.length, from_text: clause0.trim() });
          }
          produced++;
        }
      }
      // ---- setup on itself
      if (SETUP_WORDS.some((w) => clause.includes(w)) && (subj || lastMentioned) && !negated) {
        const user = subj || lastMentioned;
        const setups = user.move_ids.filter((m) => isSetup(dex, m)).map((m) => mname(dex, m));
        if (setups.length) {
          b.add({ who: user.species, moves: setups, target: 'self', when: deepCopy(when), priority: 2, from_text: clause0.trim(), once: isWhenFirst(when) });
          produced++;
        } else b.warn(`${user.species} has no stat-boosting move on its set.`, 'warning');
      }
      // ---- switch
      const sw = clause.match(/\bswitch(?:es|ing)?\s+(?:out\s+)?(?:to|into|in)\s+([a-z][a-z .'-]+)/);
      if (sw && subj !== null) {
        const tgt = voc.findSpecies(sw[1]);
        if (tgt.length) {
          b.add({ who: subj.species, action: 'switch', switch_to: tgt[0][1].species, when: deepCopy(when), priority: 2, core: false, from_text: clause0.trim() });
          produced++;
        }
      }
      // ---- other named moves
      for (const [, mv] of moves) {
        const user = subj || lastMentioned;
        if (!user) { b.warn(`Who should use ${mv}?`, 'warning'); continue; }
        const mid = toId(mv);
        if (negated) {
          b.add({ who: user.species, action: 'avoid', moves: [mv], when: deepCopy(when), priority: 2, core: false, from_text: clause0.trim() });
          produced++;
          continue;
        }
        let target = 'auto';
        const mvd = dex.moves[mid] || {};
        if (ALLY_MOVES.has(mid)) target = objs.length ? objs[0].species : 'ally';
        else if ((['normal', 'any', 'adjacentFoe'].includes(mvd.target) && mvd.category !== 'Status') || mvd.target === 'adjacentFoe') target = 'foe';
        else if (['normal', 'any'].includes(mvd.target) && objs.length) target = objs[0].species;
        else if (['normal', 'any'].includes(mvd.target)) target = 'foe';
        b.add({ who: user.species, moves: [mv], target, when: deepCopy(when), once: isWhenFirst(when), priority: when.length ? 3 : 2, from_text: clause0.trim() });
        produced++;
      }
      for (const [, mb] of mentions) lastMentioned = mb;
      if (subj !== null) prevSubject = subj;
      prevWhen = when.length ? when : prevWhen;
      if (!produced && meaningful(clause, mentions)) b.unparsed.push(clause0.trim());
    });
  }
  for (const u of b.unparsed) b.warn(`Couldn't turn this into a rule: “${u}”. Add it with the rule builder below if it matters.`, 'info');
  const rules = b.rules;
  if (keepRules && keepRules.length) {
    const n = rules.length;
    keepRules.forEach((r0, k) => {
      const r = { ...r0 };
      r.id = r.id && String(r.id).startsWith('u') ? r.id : `u${k + 1 + n}`;
      r.source = 'builder';
      rules.push(r);
    });
  }
  const plan = { text: text || '', strength, rules, leads: b.leads, bring: b.bring, unlocked: [...(unlocked || [])] };
  return validatePlan(dex, team, plan, fmt, b.warnings, b.notes);
}

function notesAdd(notes, text) { if (!notes.includes(text)) notes.push(text); }
function turnsOf(r) {
  const t = new Set();
  for (const w of r.when || []) {
    if (w.kind === 'turn') t.add(w.n ?? 1);
    else if (w.kind === 'first_turn_out') t.add(1);
  }
  return t.size ? t : new Set([0]);
}
function replaceFor(mb, rules, avoid) {
  const used = new Set(avoid);
  for (const r of rules) if ([mb.id, toId(mb.species)].includes(toId(r.who || ''))) for (const m of r.moves || []) used.add(toId(m));
  if (mb.moves.length < 4) return null;
  for (const m of [...mb.moves].reverse()) if (!used.has(toId(m)) && !PROTECT_MOVES.includes(toId(m))) return m;
  return mb.moves[mb.moves.length - 1];
}

const BRING_SIZE = { vgc_regmd: 4, bss_regmd: 3, vgc_regmc: 4, bss_regmc: 3 };

export function validatePlan(dex, team, plan, fmt, extraWarnings = null, extraNotes = null) {
  const info = new TeamInfo(dex, team, fmt);
  const warnings = [...(extraWarnings || [])];
  const notes = [...(extraNotes || [])];
  const warn = (text, level = 'warning', fix = null, rule = null) => {
    const w = { level, text };
    if (fix) w.fix = fix;
    if (rule) w.rule = rule;
    if (warnings.every((x) => x.text !== text)) warnings.push(w);
  };
  const rules = [];
  const seenIds = new Set();
  (plan.rules || []).forEach((r0, k) => {
    const r = { id: r0.id || `u${k + 1}`, who: r0.who || '', action: r0.action || 'move',
      moves: (r0.moves || []).filter(Boolean), target: r0.target || 'auto', switch_to: r0.switch_to ?? null,
      when: (r0.when || []).filter((w) => w && typeof w === 'object' && w.kind).map((w) => ({ ...w })),
      once: !!r0.once, priority: Math.max(1, Math.min(3, Math.trunc(Number(r0.priority) || 2))), core: r0.core !== false,
      enabled: r0.enabled !== false, source: r0.source || 'builder', from_text: r0.from_text ?? null };
    while (seenIds.has(r.id)) r.id += 'x';
    seenIds.add(r.id);
    r.problems = [];
    const mb = info.byId(r.who);
    if (!mb) r.problems.push(`${r.who || 'That Pokémon'} isn't on the team`);
    else {
      r.who = mb.species;
      if (r.action === 'move' || r.action === 'avoid') {
        const names = [];
        for (const m of r.moves) {
          const mv = dex.getMove(m);
          if (!mv) { r.problems.push(`Unknown move ${m}`); continue; }
          if (mv.champions_unavailable) { r.problems.push(`${mv.name} isn't available in Pokémon Champions`); continue; }
          names.push(mv.name);
          if (r.action === 'move' && !mb.move_ids.includes(mv.id)) {
            if (mb.learn.has(mv.id)) {
              if (!warnings.some((w) => (w.fix || {}).move === mv.name && (w.fix || {}).slot === mb.slot)) {
                const rep = replaceFor(mb, plan.rules || [], [mv.id]);
                warn(`${mb.species} doesn't have ${mv.name} on its set (it can learn it).`, 'warning',
                  { type: 'add_move', slot: mb.slot, species: mb.species, move: mv.name, replace: rep, label: `Give ${mb.species} ${mv.name}` + (rep ? ` (replaces ${rep})` : '') }, r.id);
              }
            } else r.problems.push(`${mb.species} can't learn ${mv.name} in Champions`);
          }
        }
        r.moves = names;
        if (!names.length && r.action === 'move') r.problems.push('Pick a move');
      }
      if (r.action === 'protect' && !PROTECT_MOVES.some((m) => mb.move_ids.includes(m))) {
        if (mb.learn.has('protect')) {
          const rep = replaceFor(mb, plan.rules || [], ['protect']);
          warn(`${mb.species} doesn't have Protect on its set.`, 'warning',
            { type: 'add_move', slot: mb.slot, species: mb.species, move: 'Protect', replace: rep, label: `Give ${mb.species} Protect` + (rep ? ` (replaces ${rep})` : '') }, r.id);
        } else r.problems.push(`${mb.species} can't learn Protect`);
      }
      if (r.action === 'mega' && !mb.mega_species) {
        const [forme, stone] = info.possibleMega(mb);
        if (forme) {
          if (!warnings.some((w) => (w.fix || {}).item === stone)) {
            warn(`${mb.species} needs ${stone} to Mega Evolve.`, 'warning', { type: 'set_item', slot: mb.slot, species: mb.species, item: stone, label: `Give ${mb.species} ${stone}` }, r.id);
          }
        } else r.problems.push(`${mb.species} has no Mega Evolution in Champions`);
      }
      if (r.action === 'switch') {
        const t = info.byId(r.switch_to || '');
        if (!t) r.problems.push('Pick who to switch to');
        else r.switch_to = t.species;
      }
      const tgt = r.target;
      if (!['ally', 'foe', 'self', 'auto'].includes(tgt)) {
        const t = info.byId(tgt);
        if (!t) r.problems.push(`${tgt} isn't on the team`);
        else if (t === mb) r.target = 'self';
        else r.target = t.species;
      }
      if ((r.target === 'ally' || !['foe', 'self', 'auto'].includes(r.target)) && !info.doubles && r.action === 'move') r.problems.push('Moves on a partner only work in doubles');
      for (const w of r.when) {
        if (w.kind === 'has_ability') {
          const ab = dex.getAbility(w.ability || '');
          if (!ab) r.problems.push(`Unknown ability ${w.ability ?? 'None'}`);
          else w.ability = ab.name;
        }
        if (w.kind === 'turn' || w.kind === 'from_turn') w.n = Math.max(1, Math.trunc(Number(w.n) || 1));
        if (w.kind === 'hp_below') w.pct = Math.max(1, Math.min(99, Math.trunc(Number(w.pct) || 50)));
        if (w.kind === 'partner' || w.kind === 'on_field') { const t = info.byId(w.species || ''); if (t) w.species = t.species; }
        if (w.kind === 'weather' && !(w.value in WEATHERS)) r.problems.push(`Unknown weather ${w.value ?? 'None'}`);
        if (w.kind === 'terrain' && !(w.value in TERRAINS)) r.problems.push(`Unknown terrain ${w.value ?? 'None'}`);
        if (w.kind === 'screen' && !(w.screen in SCREENS)) r.problems.push(`Unknown screen ${w.screen ?? 'None'}`);
        if (['tailwind', 'screen', 'safeguard'].includes(w.kind)) w.side = w.side === 'theirs' ? 'theirs' : 'ours';
        if (w.kind === 'trick_room_left') w.n = Math.max(1, Math.min(5, Math.trunc(Number(w.n) || 1)));
      }
    }
    rules.push(r);
  });
  const byId = Object.fromEntries(rules.map((r) => [r.id, r]));
  for (const r of rules) {
    r.label = labelRule(r, byId);
    if (r.problems.length) warn(`“${r.label}”: ` + r.problems.join('; ') + ". This rule is skipped until it's fixed.", 'error', null, r.id);
  }
  const active = rules.filter((r) => r.enabled && !r.problems.length);
  const megas = [...new Set(active.filter((r) => r.action === 'mega').map((r) => r.who))].sort();
  if (megas.length > 1) warn(`Only one Pokémon can Mega Evolve per battle, but the plan Mega Evolves ${megas.join(', ')}. The first one that gets the chance will.`, 'warning');
  if (megas.length) {
    const others = info.members.filter((mb) => mb.mega_species && !megas.includes(mb.species)).map((mb) => mb.species);
    if (others.length) notesAdd(notes, `${others.join(', ')} also hold${others.length === 1 ? 's' : ''} a Mega Stone; the AI saves the Mega Evolution for ${megas[0]}.`);
  }
  for (const r of active) {
    if (r.action !== 'move') continue;
    const tgt = r.target;
    if (['foe', 'self', 'auto', 'ally'].includes(tgt)) continue;
    const tTurns = turnsOf(r);
    const partnerProtects = active.filter((x) => x.who === tgt && x.action === 'protect' && [...turnsOf(x)].some((t) => tTurns.has(t)));
    for (const m of r.moves) {
      const mv = dex.getMove(m) || {};
      const flags = mv.flags || {};
      if (partnerProtects.length) {
        if (flags.protect) {
          warn(`${m} is blocked by Protect, so it would fail on ${tgt} while ${tgt} Protects on the same turn. Remove one of the two rules `
            + 'or move one to another turn.', 'error', null, r.id);
        } else if (toId(m) === 'helpinghand') {
          warn(`Helping Hand only powers up a move used the same turn, so it's wasted while ${tgt} Protects.`, 'warning', null, r.id);
        } else {
          const boosts = mv.boosts || {};
          const btxt = Object.entries(boosts).map(([k, v]) => `+${v} ${k.replace('spa', 'Sp. Atk').replace('atk', 'Attack').replace('def', 'Defense').replace('spe', 'Speed')}`).join(' / ');
          notesAdd(notes, `${m} isn't blocked by Protect, so ${tgt} keeps the boost${btxt ? ' (' + btxt + ')' : ''} while it's safe behind Protect that turn.`);
        }
      }
    }
  }
  let leads = (plan.leads || []).filter((x) => info.byId(x)).map((x) => info.byId(x).species);
  if (!leads.length) {
    const t1 = [];
    for (const r of active) {
      if (r.when.some((w) => w.kind === 'turn' && w.n === 1) || (r.action === 'mega' && active.some((x) => x.action === 'move' && x.who === r.who && !['foe', 'self', 'auto'].includes(x.target)))) {
        for (const s of [r.who, ...(!['foe', 'self', 'auto', 'ally'].includes(r.target) ? [r.target] : [])]) if (!t1.includes(s)) t1.push(s);
      }
    }
    leads = t1;
  }
  const nLead = info.doubles ? 2 : 1;
  if (leads.length > nLead) {
    warn(`The plan wants ${leads.join(', ')} on the field on turn 1, but only ${nLead} can lead. Leading with ${leads.slice(0, nLead).join(', ')}.`, 'warning');
    leads = leads.slice(0, nLead);
  }
  let bring = [];
  const cand = [...leads, ...(plan.bring || []), ...active.filter((r) => r.core).map((r) => r.who),
    ...active.filter((r) => r.core && !['foe', 'self', 'auto', 'ally'].includes(r.target)).map((r) => r.target)];
  for (const s of cand) { const mb = info.byId(s); if (mb && !bring.includes(mb.species)) bring.push(mb.species); }
  const nBring = (FORMATS[canonicalFormat(fmt)] || FORMATS[DEFAULT_FORMAT]).bring_size ?? BRING_SIZE.vgc_regmd;
  if (bring.length > nBring) {
    warn(`The plan uses ${bring.length} Pokémon but only ${nBring} can be brought; the first ${nBring} are brought.`, 'warning');
    bring = bring.slice(0, nBring);
  }
  const planOut = { text: plan.text || '', strength: Number(plan.strength !== undefined && plan.strength !== null ? plan.strength : STRENGTH_DEFAULT),
    rules, leads, bring, unlocked: [...(plan.unlocked || [])], warnings, notes };
  planOut.critical = criticalPieces(dex, team, planOut, fmt);
  planOut.ok = !warnings.some((w) => w.level === 'error');
  return planOut;
}

export function criticalPieces(dex, team, plan, fmt) {
  const info = new TeamInfo(dex, team, fmt);
  const out = new Map();
  const unlocked = new Set(plan.unlocked || []);
  const add = (mb, piece, value, reason, index = null) => {
    const key = `${mb.id}:${piece}:${toId(String(value))}`;
    if (!out.has(key)) out.set(key, { key, slot: mb.slot, species: mb.species, piece, index, value, reason, unlocked: unlocked.has(key) });
  };
  for (const r of plan.rules || []) {
    if (!enabledOf(r) || (r.problems && r.problems.length)) continue;
    const mb = info.byId(r.who || '');
    if (!mb) continue;
    const why = r.label || labelRule(r);
    add(mb, 'species', mb.species, why);
    if (r.action === 'move') {
      for (const m of r.moves || []) {
        const mid = toId(m);
        if (mb.move_ids.includes(mid)) add(mb, 'move', mname(dex, mid), why, mb.move_ids.indexOf(mid));
        else if (mb.learn.has(mid)) add(mb, 'require_move', mname(dex, mid), why);
      }
    }
    if (r.action === 'protect') {
      const pm = mb.move_ids.filter((m) => PROTECT_MOVES.includes(m));
      if (pm.length) add(mb, 'move', mname(dex, pm[0]), why, mb.move_ids.indexOf(pm[0]));
      else if (mb.learn.has('protect')) add(mb, 'require_move', 'Protect', why);
    }
    if (r.action === 'mega' && mb.mega_species && mb.item) add(mb, 'item', mb.item, why);
    const tgt = r.target;
    if (![undefined, null, 'ally', 'foe', 'self', 'auto'].includes(tgt)) { const t = info.byId(tgt); if (t) add(t, 'species', t.species, why); }
    if (r.action === 'move' && (r.moves || []).some((m) => ['entrainment', 'skillswap'].includes(toId(m)))) {
      const give = ((r.when || []).find((w) => w.kind === 'has_ability' && w.subject === 'ally') || {}).ability ?? null;
      if (give && toId(mb.ability) === toId(give)) add(mb, 'ability', mb.ability, why);
      else if (give && mb.mega_species && mb.item) add(mb, 'item', mb.item, `${give} comes from ${mb.mega_species}`);
    }
  }
  for (const s of plan.leads || []) { const mb = info.byId(s); if (mb) add(mb, 'species', mb.species, 'Leads in your game plan'); }
  return [...out.values()];
}

export function applyCritical(slotRules, critical) {
  const applied = [];
  for (const c of critical) {
    if (c.unlocked) continue;
    const i = c.slot;
    if (i >= slotRules.length) continue;
    const r = slotRules[i];
    if (toId(r.orig.species) !== toId(c.species)) continue;
    if (c.piece === 'species') { r.keep_species = true; r.species_pool = []; }
    else if (c.piece === 'move' && c.index !== null && c.index !== undefined && c.index < r.orig.moves.length) { r.lock_moves[c.index] = true; r.move_pools[c.index] = []; r.keep_species = true; }
    else if (c.piece === 'item') { r.lock_item = true; r.item_pool = []; r.keep_species = true; }
    else if (c.piece === 'ability') { r.lock_ability = true; r.ability_pool = []; r.keep_species = true; }
    else if (c.piece === 'require_move') { r.keep_species = true; r.species_pool = []; if (!r.require_moves.includes(c.value)) r.require_moves.push(c.value); }
    applied.push(c);
  }
  return applied;
}

export function orderRequirements(plan, team, dex) {
  if (!plan || !((plan.leads || []).length || (plan.bring || []).length)) return null;
  const ids = team.map((m) => toId(dex.baseSpecies(m.species)));
  const idx = (names) => {
    const out = [];
    for (const s of names || []) { const sid = toId(dex.baseSpecies(s)); if (ids.includes(sid) && !out.includes(ids.indexOf(sid))) out.push(ids.indexOf(sid)); }
    return out;
  };
  const lead = idx(plan.leads);
  let bring = idx(plan.bring);
  bring = [...lead, ...bring.filter((x) => !lead.includes(x))];
  if (!lead.length && !bring.length) return null;
  return { lead, bring, strength: Number(plan.strength || STRENGTH_DEFAULT) };
}

export function battlePlan(plan, dex) {
  if (!plan) return null;
  const rules = [];
  for (const r of plan.rules || []) {
    if (!enabledOf(r) || (r.problems && r.problems.length)) continue;
    let tgt = r.target || 'auto';
    let tId = null;
    if (!['ally', 'foe', 'self', 'auto'].includes(tgt)) { tId = toId(dex.baseSpecies(tgt)); tgt = 'species'; }
    const when = (r.when || []).map((w) => {
      const w2 = {};
      for (const [k, v] of Object.entries(w)) if (['kind', 'n', 'pct', 'subject', 'not', 'rule'].includes(k) || (isFieldCond(w) && FIELD_KEYS.includes(k))) w2[k] = v;
      if (w.ability) w2.ability = toId(w.ability);
      if (w.species) w2.species = toId(dex.baseSpecies(w.species));
      return w2;
    });
    rules.push({ id: r.id, who: toId(dex.baseSpecies(r.who)), action: r.action, moves: (r.moves || []).map(toId), target: tgt, target_id: tId,
      switch_to: r.switch_to ? toId(dex.baseSpecies(r.switch_to)) : null, when, once: !!r.once, priority: Math.trunc(Number(r.priority) || 2),
      core: r.core === undefined ? true : !!r.core });
  }
  if (!rules.length) return null;
  return { strength: Number(plan.strength !== undefined && plan.strength !== null ? plan.strength : STRENGTH_DEFAULT), rules,
    mega: [...new Set(rules.filter((r) => r.action === 'mega').map((r) => r.who))].sort() };
}

export const planSignature = (bp) => (bp ? stableStringify(bp) : '');

export function planStats(results, plan) {
  if (!plan) return null;
  const rules = (plan.rules || []).filter((r) => enabledOf(r) && !(r.problems && r.problems.length));
  if (!rules.length) return null;
  let core = rules.filter((r) => r.core === undefined ? true : r.core).map((r) => r.id);
  if (!core.length) core = rules.map((r) => r.id);
  const games = results.filter((r) => !('error' in r));
  const per = {};
  for (const r of rules) per[r.id] = { id: r.id, label: r.label || labelRule(r), core: core.includes(r.id), applicable: 0, chosen: 0, landed: 0 };
  // rules with field conditions also report how often the condition came up and the rule fired (decisions, not just games)
  const fieldRules = rules.filter((r) => (r.when || []).some(isFieldCond)).map((r) => r.id);
  const fieldAgg = Object.fromEntries(fieldRules.map((id) => [id, { decisions_condition_held: 0, times_fired: 0, times_landed: 0, games_condition_held: 0, games_fired: 0 }]));
  let exW = 0; let exN = 0; let noW = 0; let noN = 0; let attempted = 0;
  for (const g of games) {
    const p = (((g.tel || {}).p1 || {}).plan) || {};
    const app = new Set(p.applicable_any || []); const cho = new Set(p.chosen_any || []); const lan = new Set(p.landed_any || []);
    for (const rid of Object.keys(per)) { per[rid].applicable += +app.has(rid); per[rid].chosen += +cho.has(rid); per[rid].landed += +lan.has(rid); }
    for (const rid of fieldRules) {
      const c = (p.counts || {})[rid] || {}; const a = fieldAgg[rid];
      a.decisions_condition_held += c.applicable || 0; a.times_fired += c.chosen || 0; a.times_landed += c.landed || 0;
      a.games_condition_held += +app.has(rid); a.games_fired += +cho.has(rid);
    }
    const won = g.winner === 1 ? 1.0 : g.winner === 0 ? 0.5 : 0.0;
    if (core.every((rid) => lan.has(rid))) { exW += won; exN += 1; } else { noW += won; noN += 1; }
    if (core.every((rid) => cho.has(rid))) attempted += 1;
  }
  const n = games.length;
  const rows = Object.values(per).map((r) => ({ ...r, applicable_pct: n ? pyRound(100 * r.applicable / n, 1) : 0,
    chosen_pct: n ? pyRound(100 * r.chosen / n, 1) : 0, landed_pct: n ? pyRound(100 * r.landed / n, 1) : 0,
    ...(fieldAgg[r.id] ? { field: { ...fieldAgg[r.id], fired_when_held_pct: fieldAgg[r.id].decisions_condition_held ? pyRound(100 * fieldAgg[r.id].times_fired / fieldAgg[r.id].decisions_condition_held, 1) : null } } : {}) }));
  return { games: n, executed: Math.trunc(exN), executed_pct: n ? pyRound(100 * exN / n, 1) : 0,
    attempted_pct: n ? pyRound(100 * attempted / n, 1) : 0,
    win_rate_executed: exN ? pyRound(100 * exW / exN, 1) : null,
    win_rate_not_executed: noN ? pyRound(100 * noW / noN, 1) : null, rules: rows };
}
