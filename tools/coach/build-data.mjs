#!/usr/bin/env node
// Builds the Battle Coach data snapshot in public/data/coach/ from the desktop app (read-only), as plain minified
// UTF-8 JSON in a lossless compact encoding (src/coach/backend/usageCodec.js):
//   usage/<regulation>.json            Smogon usage tables (Reg M-D files are aliases of Reg M-C: the desktop ships the
//                                      previous regulation's Smogon data as a labelled fallback, byte-identical tables)
//   usage/<regulation>.replays.json    Reg M-D usage built from Showdown replays with open team sheets
//   usage/index.json                   list of files (the app only requests files listed here)
// Usage: node tools/coach/build-data.mjs [desktopDir]   (default ~/workspace/user/files/battle-coach)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { encodeUsage, decodeUsage } from '../../src/coach/backend/usageCodec.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const desktop = path.resolve(process.argv[2] || path.join(os.homedir(), 'workspace/user/files/battle-coach'));
const outDir = path.join(root, 'public/data/coach/usage');
const snapDir = path.join(desktop, 'shared/usage-snapshot');
fs.mkdirSync(outDir, { recursive: true });
// remove stale files only (deleting the whole directory confuses a running vite dev server's public-file cache)
for (const f of fs.readdirSync(outDir)) fs.rmSync(path.join(outDir, f));

const files = fs.readdirSync(snapDir).filter((f) => f.endsWith('.json')).sort();
const src = Object.fromEntries(files.map((f) => [f, JSON.parse(fs.readFileSync(path.join(snapDir, f), 'utf8'))]));
const out = {};
for (const f of files) {
  const d = src[f];
  // alias: same species table as an earlier file -> store only the differing top-level fields
  const base = Object.keys(out).find((g) => !out[g].$alias && isDeepStrictEqual(src[g].species, d.species));
  if (base) {
    const $set = {}; for (const k of new Set([...Object.keys(d), ...Object.keys(src[base])])) if (k !== 'species' && !isDeepStrictEqual(d[k], src[base][k])) $set[k] = d[k];
    out[f] = { $alias: base, $set };
  } else out[f] = encodeUsage(d);
}
const load = async (f) => out[f];
let total = 0;
for (const f of files) {
  const back = await decodeUsage(out[f], load);
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(back)), src[f])) throw new Error(`lossless check failed for ${f}`);
  const text = JSON.stringify(out[f]);
  fs.writeFileSync(path.join(outDir, f), text);
  total += Buffer.byteLength(text);
  console.log(`${f.padEnd(42)} ${String(Buffer.byteLength(text)).padStart(8)} B  (desktop ${fs.statSync(path.join(snapDir, f)).size} B)${out[f].$alias ? '  alias of ' + out[f].$alias : ''}`);
}
const index = JSON.stringify({ files, codec: 'coach-usage-v2' });
fs.writeFileSync(path.join(outDir, 'index.json'), index);
total += index.length;
console.log(`total ${total} B in public/data/coach (lossless; decode verified)`);
