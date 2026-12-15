// Canonical form + hash for golden fixtures (shared by tools/coach/golden/compact.mjs and the vitest goldens).
// Large desktop outputs are committed as {"$sha256", "$bytes"} of this canonical form to keep the text-only repo
// small; small outputs stay verbatim and are field-diffed. Canonicalisation = the comparison rules of goldenDiff.ts:
// volatile keys dropped, Showdown "|t:|<unix time>" lines blanked, numbers rounded to 12 significant digits,
// Sets -> sorted arrays, Maps -> objects, keys sorted. With {tieSort:true}, equal-share [id,name,share] rows are
// ordered by id (the desktop orders such ties by Python set hash order, which changes per process).
import { createHash } from 'node:crypto';
export const VOLATILE = ['createdAt', 'updatedAt', 'exportedAt', 'fetchedAt', 'elapsedMs', 'timestamp', 'path'];
const isRows = (rows) => rows.length > 1 && rows.every((r) => Array.isArray(r) && r.length === 3 && typeof r[0] === 'string' && typeof r[2] === 'number');
export function canon(x, opts = {}) {
  if (x instanceof Set) x = [...x].sort();
  if (x instanceof Map) x = Object.fromEntries(x);
  if (typeof x === 'number') return Number.isFinite(x) ? Number(x.toPrecision(12)) : String(x);
  if (typeof x === 'string') return x.startsWith('|t:|') ? '|t:|' : x;
  if (Array.isArray(x)) {
    let rows = x.map((v) => canon(v, opts));
    if (opts.tieSort && isRows(rows)) rows = rows.map((r, i) => [r, i]).sort((a, b) => (b[0][2] - a[0][2]) || (a[0][0] < b[0][0] ? -1 : a[0][0] > b[0][0] ? 1 : 0) || a[1] - b[1]).map((t) => t[0]);
    return rows;
  }
  if (x && typeof x === 'object') {
    const o = {};
    for (const k of Object.keys(x).sort()) if (!VOLATILE.includes(k) && x[k] !== undefined) o[k] = canon(x[k], opts);
    return o;
  }
  return x;
}
export const canonJson = (x, opts) => JSON.stringify(canon(x, opts));
export const digest = (x, opts) => { const s = canonJson(x, opts); return { $sha256: createHash('sha256').update(s).digest('hex'), $bytes: Buffer.byteLength(s) }; };
export const isDigest = (x) => !!(x && typeof x === 'object' && typeof x.$sha256 === 'string');
