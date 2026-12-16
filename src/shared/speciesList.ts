// Team-preview species lists, e.g. "Absol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine".
// Used by the Coach (your team + opponent) and the Optimizer import. Pure functions: callers pass the list of
// legal species (and Mega formes) for the current regulation.

export const toID = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const SET_LINE = /(^|\n)\s*(ability:|evs:|ivs:|sps:|stat points:|level:|tera type:|shiny:|happiness:|[-~]\s*\S)|\s@\s|\snature\s*($|\n)/i;

/** True when the text looks like a species list rather than a full Showdown export. */
export function looksLikeSpeciesList(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  if (SET_LINE.test('\n' + t)) return false;
  const names = splitSpeciesList(t);
  if (!names.length || names.length > 6) return false;
  // one name per line with no separators is still a list ("Garchomp\nRillaboom"); a single word is too
  return names.every((n) => n.length <= 40 && /^[\p{L}0-9 .'’:*%()\-é♀♂]+$/u.test(n));
}

/** Split on "/", ",", ";", "|" or newlines; trims; drops empties and a leading "Team preview:" label. */
export function splitSpeciesList(text: string): string[] {
  return String(text || '')
    .replace(/^\s*[\w ]{0,20}(team ?preview|team|opponent)\s*:\s*/i, '')
    .split(/[\/,;|\n\r]+/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

export interface SpeciesRef { name: string; base?: string; isMega?: boolean; stone?: string | null }
export interface ResolvedName { input: string; species: string; mega?: { forme: string; stone: string | null } | null; note?: string }
export interface ResolveResult { resolved: ResolvedName[]; errors: string[]; notes: string[] }

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Closest names for a typo (Levenshtein on ids, plus prefix matches). */
export function suggest(input: string, names: string[], k = 3): string[] {
  const id = toID(input);
  return names.map((n) => { const nid = toID(n); return { n, d: nid.startsWith(id) && id.length >= 3 ? 0.5 : lev(id, nid) }; })
    .sort((a, b) => a.d - b.d || a.n.localeCompare(b.n))
    .filter((x) => x.d <= Math.max(2, Math.floor(id.length / 3)))
    .slice(0, k).map((x) => x.n);
}

/**
 * Resolve typed names against the regulation's species (non-Mega names) and Mega formes.
 *  - case/space/punctuation-insensitive ("rotom wash", "OGERPON-WELLSPRING")
 *  - gender / nickname parentheses dropped: "Indeedee (F)" -> Indeedee-F if it exists, else Indeedee
 *  - wildcards: "Urshifu-*" or "Urshifu*" -> the base species (its forme is hidden at team preview)
 *  - Mega names: "Charizard-Mega-Y" / "Mega Charizard Y" -> Charizard + its Mega Stone
 */
export function resolveSpeciesNames(inputs: string[], species: SpeciesRef[], megas: SpeciesRef[] = []): ResolveResult {
  const byId = new Map<string, string>();
  for (const s of species) byId.set(toID(s.name), s.name);
  const megaById = new Map<string, SpeciesRef>();
  for (const m of megas) megaById.set(toID(m.name), m);
  const out: ResolveResult = { resolved: [], errors: [], notes: [] };
  if (inputs.length > 6) out.errors.push(`A team has at most 6 Pokémon (got ${inputs.length}).`);
  for (const raw of inputs.slice(0, 6)) {
    let s = raw.trim();
    let gender = '';
    const g = /\s*\((M|F)\)\s*$/i.exec(s); if (g) { gender = g[1].toUpperCase(); s = s.slice(0, g.index).trim(); }
    const nick = /^(.*)\(([^()]+)\)\s*$/.exec(s); if (nick) s = nick[2].trim();
    let wildcard = false;
    if (/\*$/.test(s)) { wildcard = true; s = s.replace(/[-\s]*\*$/, ''); }
    if (!s) { out.errors.push(`“${raw}” isn't a Pokémon name.`); continue; }
    // "Mega Charizard Y" -> "Charizard-Mega-Y"
    const mm = /^mega[\s-]+(.+?)(?:[\s-]+([xyz]))?$/i.exec(s);
    const megaKey = mm ? toID(`${mm[1]}mega${mm[2] || ''}`) : toID(s);
    const mega = megaById.get(megaKey);
    if (mega) {
      const base = mega.base || mega.name.replace(/-Mega.*$/, '');
      out.resolved.push({ input: raw, species: byId.get(toID(base)) || base, mega: { forme: mega.name, stone: mega.stone || null } });
      continue;
    }
    let id = toID(s);
    if (gender && byId.has(id + toID(gender)) ) id = id + toID(gender);
    const hit = byId.get(id);
    if (hit) { out.resolved.push({ input: raw, species: hit, note: wildcard ? `${raw}: forme hidden at team preview, using ${hit}` : undefined }); continue; }
    if (wildcard) {
      // "Urshifu-*": pick the first legal forme of that base
      const f = species.find((x) => toID(x.base || x.name).startsWith(id) || toID(x.name).startsWith(id));
      if (f) { out.resolved.push({ input: raw, species: f.name, note: `${raw}: forme hidden at team preview, guessing ${f.name}` }); continue; }
    }
    const sug = suggest(s, [...species.map((x) => x.name), ...megas.map((x) => x.name)]);
    out.errors.push(`“${raw}” isn't a legal Pokémon in this regulation${sug.length ? ` — did you mean ${sug.join(', ')}?` : '.'}`);
  }
  const seen = new Set<string>();
  for (const r of out.resolved) {
    const k = toID(r.species);
    if (seen.has(k)) out.errors.push(`${r.species} is listed twice (Species Clause).`);
    seen.add(k);
  }
  if (!inputs.length) out.errors.push('No Pokémon names found.');
  return out;
}
