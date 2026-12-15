// TypeScript port of battle-coach/backend/app/showdown_format.py.
// Champions teams put **Stat Points** on the `EVs:` line (max 32 per stat, 66 total). Pastes coming from classic
// formats carry real EVs (up to 252). We detect that and convert explicitly, returning a warning for every converted
// set; we never convert silently.

export const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const;
const STAT_ALIASES: Record<string, string> = {
  hp: 'hp', atk: 'atk', attack: 'atk', def: 'def', defense: 'def',
  spa: 'spa', spatk: 'spa', 'sp. atk': 'spa', spd: 'spd', spdef: 'spd', 'sp. def': 'spd',
  spe: 'spe', speed: 'spe', 'spd.': 'spd',
};
const STAT_LABEL: Record<string, string> = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' };
export const SP_MAX_STAT = 32;
export const SP_MAX_TOTAL = 66;

export function evToSp(ev: number): number {
  if (ev <= 0) return 0;
  return Math.min(SP_MAX_STAT, Math.floor((ev + 4) / 8));
}
export function spToEv(sp: number): number { return sp <= 0 ? 0 : Math.min(252, sp * 8 - 4); }

export interface ParseResult { sets: any[]; errors: string[]; warnings: string[] }

function parseStats(line: string, what: string, idx: number, errors: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (let part of line.split('/')) {
    part = part.trim();
    if (!part) continue;
    const m = /^(\d+)\s+(.+)$/.exec(part);
    if (!m) { errors.push(`Pokémon ${idx + 1}: can't read ${what} entry '${part}'`); continue; }
    const key = STAT_ALIASES[m[2].trim().toLowerCase()];
    if (!key) { errors.push(`Pokémon ${idx + 1}: unknown stat '${m[2]}' in ${what}`); continue; }
    out[key] = parseInt(m[1], 10);
  }
  return out;
}

function parseHeader(line: string) {
  const m = /^(.+?)(?:\s+@\s+(.+))?$/.exec(line.trim())!;
  let body = m[1].trim();
  const item = (m[2] || '').trim();
  let gender = '';
  const g = /\s+\((M|F)\)$/.exec(body);
  if (g) { gender = g[1]; body = body.slice(0, g.index).trim(); }
  let nickname = '', species: string;
  const nm = /^(.*)\s+\(([^()]+)\)$/.exec(body);
  if (nm && nm[2] !== 'M' && nm[2] !== 'F') { nickname = nm[1].trim(); species = nm[2].trim(); } else species = body;
  return { species, name: nickname, item, gender } as any;
}

const pyInt = (s: string): number | null => (/^\s*[-+]?\d+\s*$/.test(s) ? parseInt(s, 10) : null);

/** Parse a Showdown export (one or more sets separated by blank lines). */
export function parseTeam(text: string): ParseResult {
  const res: ParseResult = { sets: [], errors: [], warnings: [] };
  if (!text || !text.trim()) { res.errors.push('The team text is empty.'); return res; }
  const blocks = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split(/\n\s*\n/).filter((b) => b.trim());
  blocks.forEach((block, idx) => {
    const lines = block.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('==='));
    if (!lines.length) return;
    const cur = parseHeader(lines[0]);
    Object.assign(cur, { ability: '', nature: '', moves: [], level: null, shiny: false, teraType: null, happiness: null });
    let rawEvs: Record<string, number> | null = null;
    let ivs: Record<string, number> = {};
    for (const ln of lines.slice(1)) {
      const low = ln.toLowerCase();
      const after = () => ln.split(':').slice(1).join(':');
      if (ln.startsWith('-') || ln.startsWith('~')) {
        let mv = ln.slice(1).trim();
        if (mv.toLowerCase().startsWith('hidden power')) mv = mv.replace(/\s*\[(.+)\]$/, ' $1');
        if (mv) cur.moves.push(mv);
      } else if (low.startsWith('ability:')) cur.ability = after().trim();
      else if (low.startsWith('evs:') || low.startsWith('sps:') || low.startsWith('stat points:')) rawEvs = parseStats(after(), 'EVs', idx, res.errors);
      else if (low.startsWith('ivs:')) ivs = parseStats(after(), 'IVs', idx, res.errors);
      else if (low.startsWith('level:')) {
        const v = pyInt(after());
        if (v === null) res.errors.push(`Pokémon ${idx + 1}: bad level '${ln}'`); else cur.level = v;
      } else if (low.startsWith('shiny:')) cur.shiny = after().trim().toLowerCase() === 'yes';
      else if (low.startsWith('tera type:')) cur.teraType = after().trim();
      else if (low.startsWith('happiness:')) { /* ignored */ }
      else if (low.endsWith(' nature')) cur.nature = ln.slice(0, -' nature'.length).trim();
      else if (low.startsWith('gigantamax') || low.startsWith('dynamax level') || low.startsWith('pokeball') || low.startsWith('hidden power:')) { /* ignored */ }
      else res.warnings.push(`Pokémon ${idx + 1} (${cur.species}): ignored line '${ln}'`);
    }
    let sp: Record<string, number> = Object.fromEntries(STATS.map((s) => [s, 0]));
    const raw = rawEvs as Record<string, number> | null;
    if (raw && Object.keys(raw).length) {
      const vals = Object.values(raw);
      if (Math.max(0, ...vals) > SP_MAX_STAT || vals.reduce((a, b) => a + b, 0) > SP_MAX_TOTAL) {
        const converted: Record<string, number> = Object.fromEntries(STATS.map((s) => [s, evToSp(raw[s] || 0)]));
        const total = () => STATS.reduce((a, s) => a + converted[s], 0);
        while (total() > SP_MAX_TOTAL) {
          let k: string = STATS[0];
          for (const s of STATS) if (converted[s] > converted[k]) k = s;
          converted[k] -= 1;
        }
        sp = converted;
        res.warnings.push(
          `Pokémon ${idx + 1} (${cur.species}): the EVs line looks like classic EVs ` +
          `(${STATS.map((s) => String(raw[s] || 0)).join('/')}); converted to Champions Stat Points ` +
          `(${STATS.map((s) => String(sp[s])).join('/')}) using SP≈(EV+4)/8. Check the result.`,
        );
      } else sp = Object.fromEntries(STATS.map((s) => [s, Math.trunc(raw[s] || 0)]));
    }
    if (Object.keys(ivs).length && Object.values(ivs).some((v) => v !== 31)) res.warnings.push(`Pokémon ${idx + 1} (${cur.species}): IVs are ignored in Champions (all stats use fixed IVs).`);
    if (cur.teraType) res.warnings.push(`Pokémon ${idx + 1} (${cur.species}): Tera Type is ignored (Terastallization is not in Pokémon Champions).`);
    if (cur.level !== null && cur.level !== 50) res.warnings.push(`Pokémon ${idx + 1} (${cur.species}): level ${cur.level} will be played at level 50.`);
    if (!cur.moves.length) res.errors.push(`Pokémon ${idx + 1} (${cur.species}): no moves listed.`);
    if (cur.moves.length > 4) res.errors.push(`Pokémon ${idx + 1} (${cur.species}): more than 4 moves.`);
    cur.sp = sp;
    cur.level = 50; // Champions battles are always played at level 50
    delete cur.happiness;
    res.sets.push(cur);
  });
  if (!res.sets.length) res.errors.push('No Pokémon found in the team text.');
  if (res.sets.length > 6) res.errors.push(`A team has at most 6 Pokémon (${res.sets.length} found).`);
  return res;
}

export function exportSet(s: any): string {
  let head = s.species;
  if (s.name && s.name !== s.species) head = `${s.name} (${s.species})`;
  if (s.gender) head += ` (${s.gender})`;
  if (s.item) head += ` @ ${s.item}`;
  const lines = [head];
  if (s.ability) lines.push(`Ability: ${s.ability}`);
  lines.push('Level: 50');
  if (s.shiny) lines.push('Shiny: Yes');
  const sp = s.sp || {};
  const parts = STATS.filter((k) => sp[k]).map((k) => `${sp[k]} ${STAT_LABEL[k]}`);
  if (parts.length) lines.push('EVs: ' + parts.join(' / '));
  if (s.nature) lines.push(`${s.nature} Nature`);
  for (const m of s.moves || []) lines.push(`- ${m}`);
  return lines.join('\n');
}

export function exportTeam(sets: any[]): string { return sets.map(exportSet).join('\n\n') + '\n'; }
