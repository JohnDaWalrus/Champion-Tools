// Lossless compact encoding of the bundled usage snapshots (public/data/coach/usage/*.json), used to keep the
// text-only repo small. decodeUsage(encodeUsage(x)) deep-equals x (checked by tools/coach/build-data.mjs).
//  - [id, name, share] rows (abilities/items/moves) whose id === toId(name) become [name, share]
//  - [name, name, share] rows (teammates/natures) become [name, share]
//  - spreads [nature, {hp,atk,def,spa,spd,spe}, share] become [nature, [hp,atk,def,spa,spd,spe], share]
//  - a file identical to another except for a few top-level fields is stored as {"$alias": file, "$set": {...}}
export const CODEC = 'coach-usage-v2';
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const ID_ROWS = ['abilities', 'items', 'moves'];
const NAME_ROWS = ['teammates', 'natures'];
export const toId = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function encSpecies(s) {
  const o = { ...s };
  for (const f of ID_ROWS) if (Array.isArray(s[f])) o[f] = s[f].map((r) => (r.length === 3 && r[0] === toId(r[1]) ? [r[1], r[2]] : r));
  for (const f of NAME_ROWS) if (Array.isArray(s[f])) o[f] = s[f].map((r) => (r.length === 3 && r[0] === r[1] ? [r[1], r[2]] : r));
  if (Array.isArray(s.spreads)) o.spreads = s.spreads.map((r) => {
    const sp = r[1];
    return sp && typeof sp === 'object' && !Array.isArray(sp) && Object.keys(sp).join() === STATS.join() ? [r[0], STATS.map((k) => sp[k]), ...r.slice(2)] : r;
  });
  return o;
}
function decSpecies(s) {
  const o = { ...s };
  for (const f of ID_ROWS) if (Array.isArray(s[f])) o[f] = s[f].map((r) => (r.length === 2 ? [toId(r[0]), r[0], r[1]] : r));
  for (const f of NAME_ROWS) if (Array.isArray(s[f])) o[f] = s[f].map((r) => (r.length === 2 ? [r[0], r[0], r[1]] : r));
  if (Array.isArray(s.spreads)) o.spreads = s.spreads.map((r) => (Array.isArray(r[1]) ? [r[0], Object.fromEntries(STATS.map((k, i) => [k, r[1][i]])), ...r.slice(2)] : r));
  return o;
}
export function encodeUsage(d) {
  const o = { ...d, $codec: CODEC };
  if (d.species) o.species = Object.fromEntries(Object.entries(d.species).map(([k, v]) => [k, encSpecies(v)]));
  return o;
}
/** Decode one file; `load(file)` fetches another (already parsed) file for $alias entries. */
export async function decodeUsage(d, load) {
  if (d && d.$alias) return { ...(await decodeUsage(await load(d.$alias), load)), ...d.$set };
  if (!d || d.$codec !== CODEC) return d;
  const { $codec, ...rest } = d;
  if (rest.species) rest.species = Object.fromEntries(Object.entries(rest.species).map(([k, v]) => [k, decSpecies(v)]));
  return rest;
}
