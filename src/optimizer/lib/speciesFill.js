// Team-preview species lists for the Optimizer import ("Absol / Empoleon / Rillaboom / ...").
// Each Pokémon gets its most-used legal set for the format (dex.mostUsedSet); if the current regulation has no usage
// for it, the previous regulation's set (M-C) is used, else a legal default. Item Clause and one Mega are enforced:
// the Mega goes to an explicitly named Mega (e.g. "Charizard-Mega-Y"), else to the most likely holder.
import { resolveSpeciesNames, splitSpeciesList } from '../../shared/speciesList';
import { canonicalFormat, toId, FORMATS } from './util.js';
import { normalizeSet } from './showdownText.js';

const FALLBACK_ITEMS = ['Sitrus Berry', 'Leftovers', 'Focus Sash', 'Life Orb', 'Lum Berry', 'Mental Herb', 'Safety Goggles', 'Covert Cloak', 'Shell Bell', 'Quick Claw', 'Scope Lens', 'White Herb'];

const isStone = (dex, item) => { const it = dex.items[toId(item)] || {}; return !!(it.megaEvolves || (it.megaStone && Object.keys(it.megaStone).length)); };
const prevFormat = (fmt) => fmt.replace(/regmd$/, 'regmc');

export function speciesRefs(dex, fmt) {
  const species = []; const megas = [];
  for (const [pid, p] of Object.entries(dex.pokedex)) {
    if (!p || !p.name) continue;
    if (dex.isMega(p.name)) { const base = p.baseSpecies || p.name.replace(/-Mega.*$/, ''); if (dex.isLegal(toId(base), fmt)) megas.push({ name: p.name, base, stone: dex.megaStoneFor(p.name) }); continue; }
    if (dex.isLegal(pid, fmt)) species.push({ name: p.name, base: p.baseSpecies || p.name });
  }
  return { species, megas };
}

/** @returns {{ team, warnings: string[], errors: string[], guessed: {species, pct, source}[] }} */
export function teamFromSpeciesList(dex, text, formatId, name = 'Imported Team') {
  const fmt = canonicalFormat(formatId);
  const { species, megas } = speciesRefs(dex, fmt);
  const rr = resolveSpeciesNames(splitSpeciesList(text), species, megas);
  if (rr.errors.length) return { team: null, warnings: [], errors: rr.errors, guessed: [] };
  const warnings = rr.resolved.map((r) => r.note).filter(Boolean);
  const hasUsage = (sp, f) => { const u = dex.usageEntry(sp, f); return !!(u && ((u.moves || []).length || (u.items || []).length)); };
  const work = rr.resolved.map((r) => {
    let f = fmt; let source = FORMATS[fmt]?.name || fmt;
    if (!hasUsage(r.species, fmt)) {
      const pf = prevFormat(fmt);
      if (pf !== fmt && hasUsage(r.species, pf)) { f = pf; source = FORMATS[pf]?.name || pf; warnings.push(`${r.species}: no ${FORMATS[fmt]?.reg || ''} usage yet, so its set comes from ${FORMATS[pf]?.reg || 'last regulation'} data.`); }
      else { source = 'basic legal set'; warnings.push(`${r.species}: no usage data, so it got a basic legal set. Check it.`); }
    }
    const set = dex.mostUsedSet(r.species, f);
    const u = dex.usageEntry(r.species, f);
    return { r, f, source, set, u, usage: Number(u.usage_pct || 0) };
  });
  // Mega holder
  let holder = work.findIndex((w) => w.r.mega);
  if (holder < 0) {
    let best = -1;
    work.forEach((w, i) => { if (w.set.item && isStone(dex, w.set.item)) { const pct = ((w.u.items || []).find((x) => toId(x.name) === toId(w.set.item)) || {}).pct || 1; const sc = (w.usage || 1) * pct; if (sc > best) { best = sc; holder = i; } } });
  }
  const order = work.map((_, i) => i).sort((a, b) => (a === holder ? -1 : b === holder ? 1 : work[b].usage - work[a].usage));
  const taken = new Set(); const mons = new Array(work.length); const guessed = new Array(work.length);
  for (const i of order) {
    const w = work[i]; let item = w.set.item;
    const ok = (it) => it && !taken.has(toId(it)) && dex.itemFits(it, w.r.species, fmt) && (i === holder || !isStone(dex, it));
    if (w.r.mega && w.r.mega.stone) item = w.r.mega.stone;
    if (!ok(item)) {
      const before = item;
      item = ((w.u.items || []).find((x) => x.id !== 'nothing' && ok(x.name)) || {}).name || FALLBACK_ITEMS.find(ok) || '';
      if (before && item !== before) warnings.push(`${w.r.species}: holds ${item || 'no item'} instead of ${before} (Item Clause / one Mega).`);
    }
    if (item) taken.add(toId(item));
    const itemPct = ((w.u.items || []).find((x) => toId(x.name) === toId(item)) || {}).pct || 0;
    mons[i] = { ...normalizeSet({ ...w.set, item, gender: null }), guessed: true };
    guessed[i] = { species: w.r.species, item, itemPct: Math.round(itemPct * 10) / 10, source: w.source };
  }
  return { team: { name: name || 'Imported Team', format_id: fmt, pokemon: mons, game_plan: null }, warnings, errors: [], guessed };
}
