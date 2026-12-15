// Port of backend/optimizer/changes.py — accept / deny individual changes of an evolution result.
import { SP_MAX_STAT, SP_MAX_TOTAL, STAT_KEYS, spSummary, toId, deepCopy } from './util.js';
import { deepEqual as deepEqualLoose } from './dex.js';

function movePairs(a, b) {
  const removed = a.map((m, j) => [j, m]).filter(([, m]) => !b.includes(m));
  const added = b.map((m, j) => [j, m]).filter(([, m]) => !a.includes(m));
  const pairs = [];
  for (let k = 0; k < Math.max(removed.length, added.length); k++) {
    const fr = k < removed.length ? removed[k] : [null, null];
    const to = k < added.length ? added[k] : [null, null];
    const pos = fr[0] !== null ? fr[0] : to[0];
    pairs.push([fr[1], to[1], pos]);
  }
  return pairs;
}

export function listChanges(dex, before, after) {
  const out = [];
  const n = Math.min(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const a = before[i]; const b = after[i];
    if (a.species !== b.species) {
      const pid = `s${i}:species`;
      out.push({ id: pid, slot: i, kind: 'species', from: a.species, to: b.species, label: `Swap ${a.species} for ${b.species}`, parent: null });
      out.push({ id: `s${i}:item`, slot: i, kind: 'item', from: a.item || '', to: b.item || '', label: `${b.species} holds ${b.item || 'no item'}`, parent: pid });
      out.push({ id: `s${i}:ability`, slot: i, kind: 'ability', from: a.ability || '', to: b.ability || '', label: `${b.species}'s ability: ${b.ability ?? 'None'}`, parent: pid });
      out.push({ id: `s${i}:nature`, slot: i, kind: 'nature', from: a.nature ?? null, to: b.nature ?? null, label: `${b.species}'s nature: ${b.nature ?? 'None'}`, parent: pid });
      (b.moves || []).forEach((mv, j) => {
        const am = a.moves || [];
        const old = j < am.length ? am[j] : null;
        out.push({ id: `s${i}:move${j}`, slot: i, kind: 'move', position: j, from: old, to: mv, label: `${b.species} move ${j + 1}: ${mv}`, parent: pid });
      });
      out.push({ id: `s${i}:sp`, slot: i, kind: 'sp', from: a.sp ?? null, to: b.sp ?? null, label: `${b.species}'s Stat Points: ${spSummary(b.sp || {})}`, parent: pid });
      continue;
    }
    for (const k of ['item', 'ability', 'nature']) {
      if ((a[k] || '') !== (b[k] || '')) out.push({ id: `s${i}:${k}`, slot: i, kind: k, from: a[k] || '', to: b[k] || '', label: `${a.species}: ${k} ${a[k] || 'none'} → ${b[k] || 'none'}`, parent: null });
    }
    for (const [fr, to, pos] of movePairs(a.moves || [], b.moves || [])) {
      const cid = `s${i}:mv:${toId(fr || '')}>${toId(to || '')}`;
      const label = fr && to ? `${a.species}: ${fr} → ${to}` : (to ? `${a.species}: add ${to}` : `${a.species}: drop ${fr}`);
      out.push({ id: cid, slot: i, kind: 'move', position: pos, from: fr, to, label, parent: null });
    }
    if (!deepEqualLoose(a.sp || {}, b.sp || {})) {
      out.push({ id: `s${i}:sp`, slot: i, kind: 'sp', from: a.sp ?? null, to: b.sp ?? null, label: `${a.species}: Stat Points ${spSummary(a.sp || {})} → ${spSummary(b.sp || {})}`, parent: null });
    }
  }
  for (const c of out) {
    if (c.kind === 'move') {
      const mv = dex.getMove(c.to || '') || {};
      c.to_category = mv.category ?? null; c.to_type = mv.type ?? null; c.to_desc = mv.shortDesc || '';
    }
  }
  return out;
}

export function cleanSp(sp) {
  const out = Object.fromEntries(STAT_KEYS.map((k) => [k, Math.max(0, Math.min(SP_MAX_STAT, Math.trunc((sp || {})[k] || 0)))]));
  const total = () => Object.values(out).reduce((a, b) => a + b, 0);
  while (total() > SP_MAX_TOTAL) {
    let k = STAT_KEYS[0];
    for (const x of STAT_KEYS) if (out[x] > out[k]) k = x;
    out[k] -= Math.min(out[k], total() - SP_MAX_TOTAL);
  }
  return out;
}

export function applyChanges(dex, fmt, before, after, accepted) {
  const changes = listChanges(dex, before, after);
  const byId = Object.fromEntries(changes.map((c) => [c.id, c]));
  const acc = new Set(accepted.filter((x) => x in byId));
  const notes = [];
  for (const c of changes) {
    if (c.parent && !acc.has(c.parent) && acc.has(c.id)) {
      acc.delete(c.id);
      notes.push(`${c.label}: skipped because the swap it belongs to (${byId[c.parent].label}) was denied.`);
    }
  }
  const build = (acc) => {
    const team = []; const localNotes = [];
    const n = Math.min(before.length, after.length);
    for (let i = 0; i < n; i++) {
      const a = before[i]; const b = after[i];
      const swap = `s${i}:species`;
      if (swap in byId && acc.has(swap)) {
        const m = deepCopy(b);
        const sp = m.species;
        const learn = dex.learnsetIds(sp);
        for (const c of changes.filter((c) => c.parent === swap && !acc.has(c.id))) {
          if (c.kind === 'item') {
            if (!c.from || dex.itemFits(c.from, sp, fmt)) m.item = c.from;
            else localNotes.push(`${sp} can't hold ${c.from}, so it keeps ${m.item} even though you denied that change.`);
          } else if (c.kind === 'ability') {
            if (dex.speciesAbilities(sp).includes(c.from)) m.ability = c.from;
            else localNotes.push(`${sp} can't have ${c.from || 'your old ability'}, so it keeps ${m.ability}.`);
          } else if (c.kind === 'nature') m.nature = c.from || m.nature;
          else if (c.kind === 'sp') m.sp = cleanSp(c.from || m.sp);
          else if (c.kind === 'move') {
            const old = c.from;
            if (old && (!learn.size || learn.has(toId(old))) && !m.moves.includes(old)) m.moves[c.position] = old;
            else localNotes.push(old ? `${sp} keeps ${c.to}: it can't learn ${old}.` : `${sp} keeps ${c.to}.`);
          }
        }
        team.push(m);
        continue;
      }
      const m = deepCopy(a);
      for (const c of changes.filter((c) => c.slot === i && c.parent === null && acc.has(c.id))) {
        if (['item', 'ability', 'nature'].includes(c.kind)) m[c.kind] = c.to;
        else if (c.kind === 'sp') m.sp = cleanSp(c.to);
        else if (c.kind === 'move') {
          const moves = [...(m.moves || [])];
          if (c.from && moves.includes(c.from)) {
            if (c.to) moves[moves.indexOf(c.from)] = c.to;
            else moves.splice(moves.indexOf(c.from), 1);
          } else if (c.to && !moves.includes(c.to) && moves.length < 4) moves.push(c.to);
          m.moves = moves;
        }
      }
      team.push(m);
    }
    return [team, localNotes];
  };
  let [team, buildNotes] = build(acc);
  for (let iter = 0; iter < 8; iter++) {
    let conflict = null;
    const seen = {};
    for (let i = 0; i < team.length; i++) {
      const base = dex.baseSpecies(team[i].species);
      if (base in seen) {
        const j = seen[base];
        const culprit = [i, j].find((s) => acc.has(`s${s}:species`));
        if (culprit !== undefined) conflict = [`s${culprit}:species`, `Species Clause: two ${base}. The swap in slot ${culprit + 1} was undone.`];
        break;
      }
      seen[base] = i;
    }
    if (!conflict) {
      const megas = team.map((m, i) => (dex.isMega(m.species) ? i : -1)).filter((i) => i >= 0);
      if (megas.length > 1) {
        const culprit = [...megas].reverse().find((s) => acc.has(`s${s}:species`));
        if (culprit !== undefined) conflict = [`s${culprit}:species`, `Only one Mega Pokémon per team: the swap to ${team[culprit].species} was undone.`];
      }
    }
    if (!conflict) {
      const held = {};
      for (let i = 0; i < team.length; i++) {
        const it = team[i].item || '';
        if (!it) continue;
        if (it in held) {
          const j = held[it];
          const cid = [`s${i}:item`, `s${j}:item`, `s${i}:species`, `s${j}:species`].find((c) => acc.has(c));
          if (cid) conflict = [cid, `Item Clause: two Pokémon held ${it}. The change "${byId[cid].label}" was undone.`];
          break;
        }
        held[it] = i;
      }
    }
    if (!conflict) {
      for (let i = 0; i < team.length; i++) {
        const m = team[i]; const sp = m.species; const it = m.item || '';
        if (it && !dex.itemFits(it, sp, fmt) && acc.has(`s${i}:item`)) {
          conflict = [`s${i}:item`, `${sp} can't use ${it} here (Mega Stones only work on their own Pokémon; some items are banned in this regulation). That item change was undone.`];
          break;
        }
        if (m.ability && !dex.speciesAbilities(sp).includes(m.ability) && acc.has(`s${i}:ability`)) {
          conflict = [`s${i}:ability`, `${sp} can't have ${m.ability}; that change was undone.`];
          break;
        }
        const learn = dex.learnsetIds(sp);
        const bad = (m.moves || []).filter((mv) => learn.size && !learn.has(toId(mv)));
        if (bad.length) {
          const c = changes.find((c) => c.slot === i && c.kind === 'move' && bad.includes(c.to) && acc.has(c.id));
          if (c) { conflict = [c.id, `${sp} can't learn ${bad[0]}; that change was undone.`]; break; }
        }
        const mvs = m.moves || [];
        if (new Set(mvs).size !== mvs.length) {
          const c = changes.find((c) => c.slot === i && c.kind === 'move' && acc.has(c.id));
          if (c) { conflict = [c.id, `${sp} would have the same move twice; "${byId[c.id].label}" was undone.`]; break; }
        }
      }
    }
    if (!conflict) break;
    const [cid, why] = conflict;
    acc.delete(cid);
    for (const c of changes) if (c.parent === cid) acc.delete(c.id);
    notes.push(why);
    [team, buildNotes] = build(acc);
  }
  notes.push(...buildNotes);
  for (const m of team) m.sp = cleanSp(m.sp || {});
  const already = new Set(validateTeam(dex, fmt, before));
  const all = validateTeam(dex, fmt, team);
  const req = new Set(accepted);
  return { team, notes, problems: all.filter((p) => !already.has(p)), inherited_problems: all.filter((p) => already.has(p)),
    changes: changes.map((c) => ({ ...c, accepted: acc.has(c.id), requested: req.has(c.id) })),
    accepted: [...acc].sort(), applied: changes.filter((c) => acc.has(c.id)).length, total: changes.length };
}

export function validateTeam(dex, fmt, team) {
  const errs = [];
  const bases = team.map((m) => dex.baseSpecies(m.species));
  if (bases.length !== new Set(bases).size) errs.push('Species Clause: two Pokémon share a species');
  const items = team.map((m) => m.item).filter(Boolean);
  if (items.length !== new Set(items).size) errs.push('Item Clause: two Pokémon hold the same item');
  if (team.filter((m) => dex.isMega(m.species)).length > 1) errs.push('More than one Mega Pokémon');
  for (const m of team) {
    const sp = m.species;
    if (!dex.isLegal(sp, fmt)) errs.push(`${sp} isn't allowed in this regulation`);
    if (m.item && !dex.itemFits(m.item, sp, fmt)) errs.push(`${sp} can't use ${m.item} in this regulation`);
    if (m.ability && !dex.speciesAbilities(sp).includes(m.ability)) errs.push(`${sp} can't have ${m.ability}`);
    const learn = dex.learnsetIds(sp);
    for (const mv of m.moves || []) if (learn.size && !learn.has(toId(mv))) errs.push(`${sp} can't learn ${mv}`);
    const vals = Object.values(m.sp || {});
    if (vals.reduce((a, b) => a + b, 0) > SP_MAX_TOTAL || (vals.length ? Math.max(...vals) : 0) > SP_MAX_STAT) errs.push(`${sp}: Stat Points over the limit`);
  }
  return errs;
}
