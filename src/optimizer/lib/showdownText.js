// Port of backend/data/showdown_text.py (+ schema normalisation from backend/schemas.py)
import { DEFAULT_FORMAT, SP_MAX_STAT, SP_MAX_TOTAL, STAT_KEYS, STAT_LABELS, canonicalFormat, evToSp } from './util.js';

const STAT = { hp: 'hp', atk: 'atk', def: 'def', spa: 'spa', spd: 'spd', spe: 'spe' };

function spread(text) {
  const vals = Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));
  for (const part of text.split('/')) {
    const m = part.match(/^\s*(\d+)\s*(HP|Atk|Def|SpA|SpD|Spe)\s*[+-]?\s*$/i);
    if (m) vals[STAT[m[2].toLowerCase()]] = parseInt(m[1], 10);
  }
  return vals;
}

/** pydantic PokemonSet validation, as plain JS (throws on bad Stat Points like the API's 422). */
export function normalizeSet(d) {
  let sp = d.sp;
  if (!sp && d.evs && typeof d.evs === 'object') sp = Object.fromEntries(STAT_KEYS.map((k) => [k, evToSp(d.evs[k] ?? (k === 'def' ? d.evs.def_ : 0) ?? 0)]));
  sp = Object.fromEntries(STAT_KEYS.map((k) => [k, Math.trunc(Number((sp || {})[k] ?? (k === 'def' ? (sp || {}).def_ : 0) ?? 0) || 0)]));
  for (const k of STAT_KEYS) if (sp[k] < 0 || sp[k] > SP_MAX_STAT) throw Object.assign(new Error(`sp.${k}: must be between 0 and ${SP_MAX_STAT}`), { status: 422 });
  const tot = STAT_KEYS.reduce((s, k) => s + sp[k], 0);
  if (tot > SP_MAX_TOTAL) throw Object.assign(new Error(`sp: Stat Points add up to ${tot}; the maximum is ${SP_MAX_TOTAL}`), { status: 422 });
  return {
    species: String(d.species || ''), item: d.item || '', ability: d.ability || '', nature: d.nature || 'Serious',
    moves: (d.moves || []).filter((m) => m && String(m).trim()).map((m) => String(m).trim()).slice(0, 4), sp, gender: d.gender ?? null,
  };
}
export function normalizeTeam(t) {
  t = t || {};
  if ((t.pokemon || []).length > 6) throw Object.assign(new Error('pokemon: a team has at most 6 Pokémon'), { status: 422 });
  return { name: t.name ?? 'My Team', format_id: canonicalFormat(t.format_id || DEFAULT_FORMAT), pokemon: (t.pokemon || []).map(normalizeSet), game_plan: t.game_plan ?? null };
}

export function parseTeam(text, formatId, name = 'Imported Team') {
  const blocks = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const mons = [];
  for (const block of blocks.slice(0, 6)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const header = lines[0];
    const at = header.indexOf(' @ ');
    let left = at >= 0 ? header.slice(0, at) : header;
    const item = at >= 0 ? header.slice(at + 3) : '';
    let gender = null;
    const g = left.match(/\s+\((M|F)\)$/);
    if (g) { gender = g[1]; left = left.slice(0, g.index).trim(); }
    let species = left.trim();
    const nick = left.match(/^(.+?)\s+\(([^()]+)\)$/);
    if (nick) species = nick[2].trim();
    let ability = ''; let nature = 'Serious'; const moves = [];
    let sp = Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));
    for (const line of lines.slice(1)) {
      const low = line.toLowerCase();
      if (low.startsWith('ability:')) ability = line.split(':').slice(1).join(':').trim();
      else if (low.startsWith('evs:') || low.startsWith('stat points:') || low.startsWith('sps:')) {
        let vals = spread(line.split(':').slice(1).join(':'));
        const v = Object.values(vals);
        if (Math.max(...v) > SP_MAX_STAT || v.reduce((a, b) => a + b, 0) > SP_MAX_TOTAL) vals = Object.fromEntries(Object.entries(vals).map(([k, x]) => [k, evToSp(x)]));
        sp = vals;
      } else if (line.endsWith(' Nature')) nature = line.slice(0, -7).trim();
      else if (line.startsWith('- ') || line.startsWith('~ ')) moves.push(line.slice(2).trim().split(' / ')[0]);
    }
    while (Object.values(sp).reduce((a, b) => a + b, 0) > SP_MAX_TOTAL) {
      let bk = STAT_KEYS[0];
      for (const k of STAT_KEYS) if (sp[k] > sp[bk]) bk = k;
      sp[bk] -= 1;
    }
    mons.push(normalizeSet({ species, item: item.trim(), ability, nature, moves: moves.slice(0, 4), sp, gender }));
  }
  return { name, format_id: canonicalFormat(formatId), pokemon: mons, game_plan: null };
}

export function exportTeam(team) {
  const blocks = [];
  for (const m of team.pokemon || []) {
    const lines = [m.species + (m.gender === 'M' || m.gender === 'F' ? ` (${m.gender})` : '') + (m.item ? ` @ ${m.item}` : '')];
    if (m.ability) lines.push(`Ability: ${m.ability}`);
    lines.push('Level: 50');
    const sp = Object.fromEntries(STAT_KEYS.map((k) => [k, (m.sp || {})[k] || 0]));
    if (Object.values(sp).some(Boolean)) lines.push('EVs: ' + STAT_KEYS.filter((k) => sp[k]).map((k) => `${sp[k]} ${STAT_LABELS[k]}`).join(' / '));
    lines.push(`${m.nature || 'Serious'} Nature`);
    for (const mv of m.moves || []) lines.push(`- ${mv}`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}
