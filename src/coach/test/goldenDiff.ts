// Deep comparison used by the golden tests (desktop output vs browser port).
// fields whose values are wall-clock or environment dependent on either side
export const VOLATILE = new Set(['createdAt', 'updatedAt', 'exportedAt', 'fetchedAt', 'elapsedMs', 'timestamp', 'path']);

let allow: ((p: string, a: any, b: any) => boolean) | null = null;
export function setAllow(f: ((p: string, a: any, b: any) => boolean) | null) { allow = f; }

export function diff(a: any, b: any, p = '$', out: string[] = [], volatile = VOLATILE): string[] {
  if (out.length > 25) return out;
  if (allow && allow(p, a, b)) return out;
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('|t:|') && b.startsWith('|t:|')) return out; // log timestamps
  if (typeof a === 'number' && typeof b === 'number') { if (!(a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)))) out.push(`${p}: desktop ${a} vs web ${b}`); return out; }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) out.push(`${p}: desktop ${JSON.stringify(a)?.slice(0, 120)} vs web ${JSON.stringify(b)?.slice(0, 120)}`); return out; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(`${p}: array/object mismatch`); return out; }
  if (Array.isArray(a)) { if (a.length !== b.length) out.push(`${p}: length desktop ${a.length} vs web ${b.length}`); for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${p}[${i}]`, out, volatile); return out; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (volatile.has(k) || (allow && allow(`${p}.${k}`, a[k], b[k]))) continue;
    if (!(k in b) && a[k] !== undefined) { out.push(`${p}.${k}: missing in web (desktop ${JSON.stringify(a[k])?.slice(0, 80)})`); continue; }
    if (!(k in a) && b[k] !== undefined) { out.push(`${p}.${k}: extra in web (${JSON.stringify(b[k])?.slice(0, 80)})`); continue; }
    diff(a[k], b[k], `${p}.${k}`, out, volatile);
  }
  return out;
}


// ---- digests (large outputs are committed as canonical sha256, see goldenCanon.js)
import { digest, isDigest, canon } from './goldenCanon.js';
import fs from 'node:fs';
import path from 'node:path';

/** Full recordings (not committed) for a field-level diff when a digest mismatches: GOLDEN_FULL_DIR=/tmp/coach-golden-full */
export function fullRecording(file: string): any | null {
  const dir = (globalThis as any).process?.env?.GOLDEN_FULL_DIR;
  if (!dir) return null;
  const p = path.join(dir, file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}

/** [] when `actual` matches `expected` (verbatim value -> field diff; digest -> canonical hash). */
export function goldenDiff(expected: any, actual: any, opts: { tieSort?: boolean; full?: () => any } = {}): string[] {
  if (!isDigest(expected)) return diff(canon(expected, opts), canon(actual, opts));
  const got = digest(actual, opts);
  if (got.$sha256 === expected.$sha256) return [];
  const full = opts.full?.();
  if (full !== undefined && full !== null) return diff(canon(full, opts), canon(actual, opts));
  return [`canonical sha256 differs (desktop ${expected.$bytes} B vs web ${got.$bytes} B); re-record into /tmp/coach-golden-full (tools/coach/golden/record_*.py) and set GOLDEN_FULL_DIR for a field diff`];
}
