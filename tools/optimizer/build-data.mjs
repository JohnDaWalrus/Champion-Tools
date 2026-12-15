#!/usr/bin/env node
// Builds the optimizer's static data snapshot (public/data/optimizer/) from the desktop app's data cache.
//   node tools/optimizer/build-data.mjs [cacheDir] [regulations.json]
// Defaults: ~/workspace/user/files/pco/_work/data/cache and the desktop app's engine/regulations.json.
// Strips fields the optimizer never reads, merges the official description text into moves/items/abilities
// (exactly what the desktop Dex does at load), stores learnsets as plain move-id lists and trims usage lists.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const HOME = os.homedir();
const cacheDir = process.argv[2] || path.join(HOME, 'workspace/user/files/pco/_work/data/cache');
const regFile = process.argv[3] || path.join(HOME, 'workspace/user/files/pco/pokemon-champions-optimizer/engine/regulations.json');
const outDir = path.join(root, 'public/data/optimizer');
fs.mkdirSync(outDir, { recursive: true });

const load = (k) => { try { return JSON.parse(fs.readFileSync(path.join(cacheDir, k + '.json'), 'utf8')); } catch { return {}; } };

import { stripDex, stripUsage, packUsage, unpackUsage } from '../../src/optimizer/lib/strip.js';
import assert from 'node:assert';
export { stripDex, stripUsage };
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };

function main() {
  const keys = ['pokedex', 'moves', 'abilities', 'items', 'formats_data', 'learnsets', 'champions_learnsets', 'champions_formats',
    'champions_moves', 'champions_items', 'champions_abilities', 'moves_text', 'items_text', 'abilities_text'];
  const raw = Object.fromEntries(keys.map((k) => [k, load(k)]));
  const { dex, fallbacks } = stripDex(raw);
  const files = { 'dex.json': dex };
  for (const f of ['vgc_regmd', 'bss_regmd', 'vgc_regmc', 'bss_regmc']) {
    const u = stripUsage(load('usage_' + f));
    if (u) {
      const packed = packUsage(u);
      assert.deepStrictEqual(unpackUsage(JSON.parse(JSON.stringify(packed))), JSON.parse(JSON.stringify(u)), 'pack/unpack round trip ' + f);
      files[`usage_${f}.json`] = packed;
    }
  }
  const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
  files['regulations.json'] = reg;
  const meta = { built: new Date().toISOString(), source: 'desktop optimizer v5 cache', learnset_fallback_species: fallbacks,
    usage: Object.fromEntries(Object.entries(files).filter(([k]) => k.startsWith('usage_')).map(([k, v]) => [k.slice(6, -5), pick(v, ['source', 'month', 'file', 'source_label', 'battles', 'teams'])])),
    engine: reg.engine };
  files['manifest.json'] = meta;
  let tr = 0, tg = 0;
  const rows = [];
  for (const [name, obj] of Object.entries(files)) {
    const s = JSON.stringify(obj);
    fs.writeFileSync(path.join(outDir, name), s);
    const g = zlib.gzipSync(s, { level: 9 }).length;
    tr += s.length; tg += g;
    rows.push(`${name.padEnd(24)} ${(s.length / 1024).toFixed(0).padStart(6)} KB raw ${(g / 1024).toFixed(0).padStart(5)} KB gz`);
  }
  console.log(rows.join('\n'));
  console.log(`${'TOTAL'.padEnd(24)} ${(tr / 1024).toFixed(0).padStart(6)} KB raw ${(tg / 1024).toFixed(0).padStart(5)} KB gz`);
  console.log('species needing base-learnset fallback:', fallbacks);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
