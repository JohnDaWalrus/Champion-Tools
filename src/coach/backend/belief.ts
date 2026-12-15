// TypeScript port of battle-coach/backend/app/belief.py — opponent belief model.
// For each opponent Pokémon: weighted candidate full sets from REAL seen full sets (open team sheets) filtered by
// everything revealed, Item Clause and legality; otherwise a labelled marginal-usage estimate (independence assumed);
// otherwise a labelled uniform fallback. Joint team hypotheses respect Item Clause.
import { estimatedSpread, pyRound } from './replayUsage';
import { PyRandom } from './pyRandom';

export const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
export const NATURE_EFFECTS: Record<string, [string, string]> = {
  Lonely: ['atk', 'def'], Brave: ['atk', 'spe'], Adamant: ['atk', 'spa'], Naughty: ['atk', 'spd'],
  Bold: ['def', 'atk'], Relaxed: ['def', 'spe'], Impish: ['def', 'spa'], Lax: ['def', 'spd'],
  Timid: ['spe', 'atk'], Hasty: ['spe', 'def'], Jolly: ['spe', 'spa'], Naive: ['spe', 'spd'],
  Modest: ['spa', 'atk'], Mild: ['spa', 'def'], Quiet: ['spa', 'spe'], Rash: ['spa', 'spd'],
  Calm: ['spd', 'atk'], Gentle: ['spd', 'def'], Sassy: ['spd', 'spe'], Careful: ['spd', 'spa'],
};
export const INDEPENDENCE_NOTE = "Candidate sets combine Smogon's per-species marginals (item, ability, spread, moves) assuming independence; Smogon does not publish complete sets.";
export const MAX_CANDIDATES = 16;
export const SRC_FULL = 'seen full set';
export const SRC_MARGINAL = 'marginal-usage estimate';
export const SRC_ADAPTED = 'adapted seen set (marginal-usage estimate)';
export const FULLSET_NOTE = 'Candidate sets are complete sets seen on Showdown open team sheets (weighted by frequency); Stat Points are not shown on team sheets, so spreads are matched by nature from usage data.';

// Python str.isalnum keeps Unicode letters too; ids here are ASCII in practice
export const id = (s: any) => Array.from(String(s || '').toLowerCase()).filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join('');
const uniq = <T>(xs: T[]) => [...new Map(xs.map((x) => [x, x])).keys()];
const sortStable = <T>(xs: T[], key: (x: T) => number) => xs.map((x, i) => [x, i] as const).sort((a, b) => key(a[0]) - key(b[0]) || a[1] - b[1]).map((x) => x[0]);
const pct0 = (x: number) => (Math.round(x * 1e10) / 1e10).toFixed(0); // Python f"{x:.0f}" (half-even on exact ties is irrelevant here)

export function championsStat(base: number, sp: number, nature: string, stat: string): number {
  if (stat === 'hp') return base === 1 ? 1 : base + sp + 75;
  let v = base + sp + 20;
  const [plus, minus] = NATURE_EFFECTS[nature] || [null, null];
  if (plus === stat) v = Math.trunc(Math.trunc(v * 110) / 100);
  else if (minus === stat) v = Math.trunc(Math.trunc(v * 90) / 100);
  return v;
}

function* combinations<T>(arr: T[], k: number, start = 0, cur: T[] = []): Generator<T[]> {
  if (cur.length === k) { yield [...cur]; return; }
  for (let i = start; i < arr.length; i++) { cur.push(arr[i]); yield* combinations(arr, k, i + 1, cur); cur.pop(); }
}

/** Most likely 4-move sets under independent per-move inclusion probabilities. */
export function topMovesets(moves: any[][], forced: string[], k = 6, pool = 9): [string[], number][] {
  const forcedIds = forced.map(id);
  const nameOf = new Map<string, string>(moves.map((r) => [r[0], r[1]]));
  const p = new Map<string, number>(moves.map((r) => [r[0], Math.min(0.999, Math.max(0.001, Number(r[2])))]));
  forcedIds.forEach((f, i) => { if (!nameOf.has(f)) nameOf.set(f, forced[i]); p.set(f, 0.999); });
  const free = 4 - forcedIds.length;
  if (free < 0) return [[forcedIds.slice(0, 4).map((f) => nameOf.get(f)!), 1.0]];
  const others = sortStable([...p.keys()], (m) => -p.get(m)!).filter((m) => !forcedIds.includes(m)).slice(0, pool);
  if (others.length < free) return [[[...forcedIds, ...others].map((m) => nameOf.get(m)!), 1.0]];
  const results: [string[], number][] = [];
  for (const combo of combinations(others, free)) {
    const chosen = new Set(combo);
    let logw = 0;
    for (const m of chosen) logw += Math.log(p.get(m)!);
    for (const m of others) if (!chosen.has(m)) logw += Math.log(1 - p.get(m)!);
    results.push([[...forcedIds, ...combo].map((m) => nameOf.get(m)!), logw]);
  }
  const sorted = sortStable(results, (r) => -r[1]);
  const top = sorted.slice(0, k);
  const mx = Math.max(...top.map((t) => t[1]));
  const ws = top.map((t) => Math.exp(t[1] - mx));
  const tot = ws.reduce((a, b) => a + b, 0);
  return top.map((t, i) => [t[0], ws[i] / tot]);
}

function normalize<T>(rows: [T, number][]): [T, number][] {
  const tot = rows.reduce((a, r) => a + r[1], 0);
  return tot > 0 ? rows.map(([x, w]) => [x, w / tot]) : [];
}

/** obs: [{relation: 'faster'|'slower', speed, multiplier?}] */
export function speedOk(baseSpe: number, nature: string, speSp: number, item: string, obs: any[]): boolean {
  let s = championsStat(baseSpe, speSp, nature, 'spe');
  if (id(item) === 'choicescarf') s = Math.trunc(s * 1.5);
  for (const o of obs) {
    const mult = Number(o.multiplier ?? 1.0);
    const eff = Math.trunc(s * mult);
    if (o.relation === 'faster' && !(eff > Math.trunc(Number(o.speed)))) return false;
    if (o.relation === 'slower' && !(eff < Math.trunc(Number(o.speed)))) return false;
  }
  return true;
}

export function setKey(s: any): string {
  return [id(s.species), id(s.item), id(s.ability), s.nature || '', (s.moves || []).map(id).sort().join(',')].join('|');
}

function consistent(fs: any, knownMoves: string[], knownItem: string | null, knownAbility: string | null, takenItems: Set<string>, legalMoves: string[] | null, illegal: Set<string> | null): [boolean, string] {
  const mv = new Set((fs.moves || []).map(id));
  if (knownMoves.some((m) => !mv.has(id(m)))) return [false, 'move'];
  if (knownItem !== null && id(knownItem) !== id(fs.item)) return [false, 'item'];
  if (knownAbility && id(knownAbility) !== id(fs.ability)) return [false, 'ability'];
  if (knownItem === null && fs.item && takenItems.has(id(fs.item))) return [false, 'itemclause'];
  if (legalMoves !== null && legalMoves !== undefined) {
    const legal = new Set(legalMoves.map(id));
    for (const m of mv) if (!legal.has(m as string)) return [false, 'illegal'];
  }
  if (illegal && illegal.size && illegal.has(setKey(fs))) return [false, 'illegal'];
  return [true, ''];
}

function spreadsForNature(usage: any, nature: string, limit = 3): [Record<string, number>, number, string][] {
  const rows = ((usage || {}).spreads || []).filter((r: any) => r[0] === nature).slice(0, limit);
  if (rows.length) {
    const tot = rows.reduce((a: number, r: any) => a + r[2], 0) || 1.0;
    const src = (usage || {}).spreadSource === 'estimated' ? 'estimated' : 'usage spread';
    return rows.map((r: any) => [{ ...r[1] }, r[2] / tot, src]);
  }
  return [[estimatedSpread(nature), 1.0, 'estimated']];
}

/** Seen full sets consistent with everything revealed. */
export function fullSetCandidates(species: string, usage: any, known: any, enteredSet: any, takenItems: Set<string>, legalMoves: string[] | null = null, illegal: Set<string> | null = null) {
  const knownMoves = uniq<string>(known.moves || []);
  const knownItem = known.item ? (enteredSet.item ?? null) : null;
  const knownAbility = known.ability ? (enteredSet.ability ?? null) : null;
  const matched: [any, number][] = [], close: [any, number, string[]][] = [];
  const removed: Record<string, number> = {};
  const merged = new Map<string, [any, number]>();
  for (const row of (usage || {}).sets || []) {
    const fs = { ...row.set, species };
    const k = setKey(fs);
    const n = Math.trunc(row.count ?? 1);
    if (merged.has(k)) merged.get(k)![1] += n; else merged.set(k, [fs, n]);
  }
  for (const [fs, n] of merged.values()) {
    const [ok, why] = consistent(fs, knownMoves, knownItem, knownAbility, takenItems, legalMoves, illegal);
    if (ok) { matched.push([fs, n]); continue; }
    removed[why] = (removed[why] || 0) + n;
    if (why === 'move') {
      const [ok2] = consistent(fs, [], knownItem, knownAbility, takenItems, null, illegal);
      const mv = new Set(fs.moves.map(id));
      const missing = knownMoves.filter((m) => !mv.has(id(m)));
      if (ok2 && missing.length <= 2) close.push([fs, n, missing]);
    }
  }
  let total = 0; for (const [, n] of merged.values()) total += n;
  return { matched, close, removed, total };
}

function adapt(fs: any, missing: string[], knownMoves: string[], usage: any): any | null {
  const share = new Map<string, number>(((usage || {}).moves || []).map((r: any) => [r[0], Number(r[2])]));
  const knownIds = new Set(knownMoves.map(id));
  const moves = [...fs.moves];
  const replaceable = sortStable(moves.filter((m) => !knownIds.has(id(m))), (m) => share.get(id(m)) || 0);
  for (const m of missing) {
    if (moves.length < 4) moves.push(m);
    else if (replaceable.length) moves[moves.indexOf(replaceable.shift())] = m;
    else return null;
  }
  return { ...fs, moves };
}

const fmtPct = (x: number) => pct0(100 * x);

/** {candidates:[{set, weight, label, source, sourceLabel}], source, notes}; source: confirmed | full-sets | smogon-usage | uniform-fallback */
export function buildCandidates(species: string, speciesInfo: any, usage: any, known: any, enteredSet: any, takenItems: Set<string>,
  speedObs: any[] | null = null, legalMoves: string[] | null = null, illegalSets: Set<string> | null = null): any {
  const notes: string[] = [];
  enteredSet = enteredSet || {};
  known = known || {};
  const knownMoves = uniq<string>(known.moves || []);
  const knownItem = known.item ? (enteredSet.item ?? null) : null;
  const knownAbility = known.ability ? (enteredSet.ability ?? null) : null;
  const fullyKnown = !!known.item && !!known.ability && knownMoves.length >= Math.min(4, (enteredSet.moves || []).length) && known.spread;
  const baseSpe = ((speciesInfo || {}).baseStats || {}).spe;

  if (fullyKnown) {
    return { candidates: [{ set: enteredSet, weight: 1.0, label: 'entered (fully confirmed)', source: 'confirmed', sourceLabel: 'confirmed' }], source: 'confirmed', notes: ['Every part of this set is confirmed.'] };
  }
  const adapted: [any, number, string][] = [];
  if (usage && usage.sets && usage.sets.length) {
    const fsr = fullSetCandidates(species, usage, known, enteredSet, takenItems, legalMoves, illegalSets);
    if (Object.keys(fsr.removed).length) {
      const why: Record<string, string> = { move: 'contradict revealed moves', item: 'have a different item than revealed', ability: 'have a different ability than revealed', itemclause: 'hold an item already confirmed on a teammate (Item Clause)', illegal: 'are not legal in this regulation' };
      notes.push('Seen sets removed: ' + Object.entries(fsr.removed).map(([k, n]) => `${n} ${why[k] || k}`).join('; ') + ` (of ${fsr.total} seen).`);
    }
    if (fsr.matched.length) {
      let cands: [any, number, number, string][] = [];
      for (const [fs, n] of fsr.matched) {
        let spreads: [Record<string, number>, number, string][], nat: string;
        if (known.spread && enteredSet.sp) { spreads = [[{ ...enteredSet.sp }, 1.0, 'confirmed']]; nat = enteredSet.nature || fs.nature; }
        else { spreads = spreadsForNature(usage, fs.nature); nat = fs.nature; }
        for (const [sp, wsp, spsrc] of spreads) {
          const c = { species, item: fs.item || '', ability: fs.ability || '', nature: nat || 'Serious', sp, moves: [...fs.moves] };
          cands.push([c, n * wsp, n, spsrc]);
        }
      }
      if (speedObs && speedObs.length && baseSpe) {
        const kept = cands.filter((x) => speedOk(baseSpe, x[0].nature, x[0].sp.spe || 0, x[0].item, speedObs));
        if (kept.length) {
          const before = cands.reduce((a, x) => a + x[1], 0), after = kept.reduce((a, x) => a + x[1], 0);
          notes.push(`Speed observations removed ${fmtPct(1 - after / before)}% of the prior probability mass.`);
          cands = kept;
        } else notes.push('No seen set/spread is consistent with the speed observations; observations ignored for seen sets.');
      }
      cands = sortStable(cands, (x) => -x[1]);
      const top = cands.slice(0, MAX_CANDIDATES);
      const tot = top.reduce((a, x) => a + x[1], 0) || 1.0;
      notes.push(FULLSET_NOTE);
      notes.push(`${fsr.matched.length} distinct seen set(s) match everything revealed (${fsr.matched.reduce((a, x) => a + x[1], 0)} sightings).`);
      return {
        candidates: top.map(([c, w, n, spsrc]) => ({ set: c, weight: pyRound(w / tot, 6), source: SRC_FULL, sourceLabel: `${SRC_FULL} (n=${n})`, spreadSource: spsrc, label: `${SRC_FULL} (n=${n}): ${c.item || 'no item'} / ${c.ability} / ${c.nature} / ${c.moves.join(', ')}` })),
        source: 'full-sets', notes,
      };
    }
    notes.push('No seen full set matches everything revealed: falling back to a marginal-usage estimate.');
    const knownMovesL = uniq<string>(known.moves || []);
    for (const [fs, n, missing] of fsr.close) {
      const a = adapt(fs, missing, knownMovesL, usage);
      if (a) adapted.push([a, n, `adapted from a seen set (n=${n}; swapped in ${missing.join(', ')})`]);
    }
  }

  let source: string, items: [string, number][], abilities: [string, number][], spreads: [[string, Record<string, number>], number][], moves: any[][];
  if (usage && Object.keys(usage).length) {
    source = 'smogon-usage';
    items = (usage.items || []).filter((r: any) => r[1] !== null && r[1] !== undefined).map((r: any) => [r[1], r[2]]);
    abilities = (usage.abilities || []).map((r: any) => [r[1], r[2]]);
    spreads = (usage.spreads || []).map((r: any) => [[r[0], r[1]], r[2]]);
    moves = usage.moves || [];
  } else {
    source = 'uniform-fallback';
    notes.push('No usage data for this Pokémon: using a uniform guess over its abilities, the entered item/moves, and a 32/32 speed-or-bulk spread. Treat these numbers as weak.');
    items = [[enteredSet.item || '', 1.0]];
    const abl = (speciesInfo || {}).abilities;
    abilities = (abl && abl.length ? abl : [enteredSet.ability || '']).map((a: string) => [a, 1.0]);
    const spFast = { hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32 };
    const spBulk = { hp: 32, atk: 2, def: 16, spa: 0, spd: 16, spe: 0 };
    spreads = enteredSet.sp && Object.keys(enteredSet.sp).length ? [[[enteredSet.nature || 'Serious', enteredSet.sp || spFast], 1.0]] : [[['Jolly', spFast], 0.5], [['Adamant', spBulk], 0.5]];
    const mvs = enteredSet.moves && enteredSet.moves.length ? enteredSet.moves : (legalMoves || []).slice(0, 4);
    moves = mvs.map((m: string) => [id(m), m, 0.99]);
  }
  // hard filters
  if (knownItem !== null) items = [[knownItem, 1.0]];
  else {
    const before = items.length;
    items = items.filter(([i]) => !(i && takenItems.has(id(i))));
    if (items.length < before) notes.push('Item Clause: items already confirmed on teammates were removed.');
  }
  if (knownAbility) abilities = [[knownAbility, 1.0]];
  if (known.spread && enteredSet.sp && Object.keys(enteredSet.sp).length) spreads = [[[enteredSet.nature || 'Serious', enteredSet.sp], 1.0]];
  items = normalize(items.slice(0, 6)); abilities = normalize(abilities.slice(0, 3)); spreads = normalize(spreads.slice(0, 8));
  if (!items.length) { items = [['', 1.0]]; notes.push('Every usage item is excluded by the confirmed information; assuming no item.'); }
  if (!spreads.length) spreads = [[['Serious', { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }], 1.0]];
  const movesets = topMovesets(moves, knownMoves);

  let cands: [any, number][] = [];
  for (const [item, wi] of items) for (const [ab, wa] of abilities) for (const [[nat, sp], ws] of spreads) for (const [ms, wm] of movesets) {
    const w = wi * wa * ws * wm;
    if (w <= 0) continue;
    cands.push([{ species, item, ability: ab, nature: nat, sp: { ...sp }, moves: ms }, w]);
  }
  if (speedObs && speedObs.length && baseSpe) {
    const before = cands.reduce((a, x) => a + x[1], 0);
    cands = cands.filter(([c]) => speedOk(baseSpe, c.nature, c.sp.spe || 0, c.item, speedObs));
    const after = cands.reduce((a, x) => a + x[1], 0);
    if (before > 0) notes.push(`Speed observations removed ${fmtPct(1 - after / before)}% of the prior probability mass.`);
    if (!cands.length) {
      notes.push('No candidate set is consistent with the speed observations (the opponent may have boosts or an unusual spread); observations ignored.');
      return buildCandidates(species, speciesInfo, usage, known, enteredSet, takenItems, null, legalMoves, illegalSets);
    }
  }
  if (adapted.length) {
    const totM = cands.reduce((a, x) => a + x[1], 0) || 1.0;
    const totA = adapted.reduce((a, x) => a + x[1], 0) || 1.0;
    cands = cands.map(([c, w]) => [c, 0.5 * w / totM]);
    for (const [a, w, why] of adapted) {
      const spRows = spreadsForNature(usage, a.nature || 'Serious', 1);
      cands.push([{ species, item: a.item || '', ability: a.ability || '', nature: a.nature || 'Serious', sp: spRows[0][0], moves: a.moves, _adapted: why }, 0.5 * w / totA]);
    }
    notes.push(`${adapted.length} close seen set(s) were adapted to the revealed moves (fallback only).`);
  }
  cands = sortStable(cands, (x) => -x[1]);
  const covered = cands.slice(0, MAX_CANDIDATES).reduce((a, x) => a + x[1], 0) / Math.max(1e-12, cands.reduce((a, x) => a + x[1], 0));
  const top = normalize(cands.slice(0, MAX_CANDIDATES));
  if (source === 'smogon-usage') {
    notes.push(INDEPENDENCE_NOTE);
    notes.push(`Top ${top.length} candidate sets cover ${pct0(covered * 100)}% of the modelled probability; weights renormalised.`);
  }
  const out = top.map(([c0, w]) => {
    const why = c0._adapted || null;
    const c = { ...c0 }; delete c._adapted;
    let src: string, slabel: string;
    if (why) { src = SRC_ADAPTED; slabel = `${SRC_MARGINAL}: ${why}`; }
    else if (source === 'uniform-fallback') { src = 'uniform-fallback'; slabel = 'uniform fallback (no usage data)'; }
    else { src = SRC_MARGINAL; slabel = SRC_MARGINAL; }
    return { set: c, weight: pyRound(w, 6), source: src, sourceLabel: slabel, label: `${slabel}: ${c.item || 'no item'} / ${c.ability} / ${c.nature} / ${c.moves.join(', ')}` };
  });
  return { candidates: out, source, notes };
}

export function marginals(cands: any[]): Record<string, { value: string; p: number }[]> {
  const out: Record<string, Map<string, number>> = { item: new Map(), ability: new Map(), nature: new Map(), moves: new Map(), speed: new Map() };
  const add = (m: Map<string, number>, k: string, w: number) => m.set(k, (m.get(k) || 0) + w);
  for (const c of cands) {
    const s = c.set, w = c.weight;
    add(out.item, s.item || '(none)', w); add(out.ability, s.ability, w); add(out.nature, s.nature, w);
    for (const m of s.moves) add(out.moves, m, w);
  }
  const res: Record<string, { value: string; p: number }[]> = {};
  for (const [k, d] of Object.entries(out)) {
    if (!d.size) continue;
    res[k] = sortStable([...d.entries()], (kv) => -kv[1]).map(([v, p]) => ({ value: v, p: pyRound(p, 4) }));
  }
  return res;
}

/** CONFIRMED / INFERRED / UNKNOWN rows for the UI. */
export function panel(known: any, entered: any, marg: Record<string, any[]>, source: string): any[] {
  const rows: any[] = [];
  const row = (field: string, confirmed: any, distKey: string) => {
    if (confirmed) rows.push({ field, status: 'CONFIRMED', value: confirmed });
    else if (marg[distKey] && marg[distKey].length && source !== 'uniform-fallback') {
      const top = marg[distKey][0];
      rows.push({ field, status: 'INFERRED', value: top.value, p: top.p, alternatives: marg[distKey].slice(1, 4) });
    } else rows.push({ field, status: 'UNKNOWN', value: null });
  };
  row('Item', known.item ? entered.item : null, 'item');
  row('Ability', known.ability ? entered.ability : null, 'ability');
  row('Nature / Stat Points', known.spread ? `${entered.nature} ${pyDictRepr(entered.sp)}` : null, 'nature');
  const km = uniq<string>(known.moves || []);
  for (const m of km) rows.push({ field: 'Move', status: 'CONFIRMED', value: m });
  const inferred = (marg.moves || []).filter((m) => !km.includes(m.value));
  for (const m of inferred.slice(0, Math.max(0, 4 - km.length))) rows.push({ field: 'Move', status: source !== 'uniform-fallback' ? 'INFERRED' : 'UNKNOWN', value: m.value, p: m.p });
  return rows;
}

/** Python repr of a flat {str: int} dict, e.g. {'hp': 2, 'atk': 32} (shown verbatim in the desktop UI). */
function pyDictRepr(d: any): string {
  if (d === null || d === undefined) return 'None';
  return '{' + Object.entries(d).map(([k, v]) => `'${k}': ${typeof v === 'string' ? `'${v}'` : v}`).join(', ') + '}';
}

function pickTeam(perMon: Record<string, any[]>, rng: PyRandom | null): [Record<number, any>, string[], boolean] {
  const used = new Set<string>();
  const sets: Record<number, any> = {}, labels: Record<number, string> = {};
  let cleared = false;
  const order = Object.keys(perMon).map(Number).filter((i) => perMon[i] && perMon[i].length).sort((a, b) => perMon[a].length - perMon[b].length || a - b);
  for (const i of order) {
    const cands = perMon[i];
    const ok = cands.filter((c) => !(c.set.item && used.has(id(c.set.item))));
    let c: any, st: any;
    if (ok.length) {
      c = rng === null ? ok[0] : rng.choice(ok, ok.map((x) => Math.max(1e-9, x.weight)));
      st = c.set;
    } else { c = cands[0]; st = { ...c.set, item: '' }; cleared = true; }
    if (st.item) used.add(id(st.item));
    sets[i] = st;
    labels[i] = `${st.species}: ${st.item || 'no item'} [${c.sourceLabel || c.source || 'set'}]`;
  }
  const keys = Object.keys(sets).map(Number).sort((a, b) => a - b);
  const outSets: Record<number, any> = {};
  for (const k of keys) outSets[k] = sets[k];
  return [outSets, keys.map((k) => labels[k]), cleared];
}

/** Sample joint opponent-team hypotheses (equal weight each), never repeating a held item (Item Clause). */
export function jointHypotheses(perMon: Record<string, any[]>, n = 24, seed = 1): any[] {
  if (Object.values(perMon).every((c) => c.length <= 1)) {
    const [sets, , cleared] = pickTeam(perMon, null);
    const h: any = { weight: 1.0, p2Sets: sets, label: 'single hypothesis' };
    if (cleared) h.note = "Item Clause: an item was cleared because teammates' sets share it.";
    return [h];
  }
  const rng = new PyRandom(seed);
  const hyps: any[] = [];
  for (let k = 0; k < n; k++) {
    const [sets, labels, cleared] = pickTeam(perMon, k === 0 ? null : rng);
    const h: any = { weight: 1.0 / n, p2Sets: sets, label: labels.join('; ') };
    if (cleared) h.note = "Item Clause: an item was cleared because teammates' sets share it.";
    hyps.push(h);
  }
  return hyps;
}

export function metaMoves(usageSpecies: any, speciesList: string[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const sp of speciesList) {
    const u = (usageSpecies || {})[sp];
    if (u) out[sp] = Object.fromEntries((u.moves || []).map((r: any) => [r[0], Number(r[2])]));
  }
  return out;
}
