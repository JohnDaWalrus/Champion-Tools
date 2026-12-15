// Builds a browser bundle of the vendored Pokémon Showdown master (Champions mods incl. Reg M-D).
// Source: the engine bundled with the desktop optimizer (engine/showdown/dist), copied to engine/showdown.
// Output: src/engine/showdown.bundle.js (ESM). Node-only bits (fs, path, dynamic require of data files)
// are replaced by a static module map so everything works in Web Workers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'engine/showdown/dist');
const TMP = path.join(root, 'engine/.build');
fs.rmSync(TMP, { recursive: true, force: true });
fs.cpSync(SRC, TMP, { recursive: true });
fs.writeFileSync(path.join(TMP, 'package.json'), '{"type":"commonjs"}');

const read = (p) => fs.readFileSync(path.join(TMP, p), 'utf8');
const write = (p, s) => fs.writeFileSync(path.join(TMP, p), s);
function patch(file, from, to, all = false) {
  const s = read(file);
  if (!s.includes(from)) throw new Error(`patch target not found in ${file}: ${from.slice(0, 60)}`);
  write(file, all ? s.split(from).join(to) : s.replace(from, to));
}

// 1. Static map of data modules (excluding the 3.9 MB base learnsets, random battles and non-English text)
const entries = [];
function walk(dir, rel) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name); const r = rel ? `${rel}/${name}` : name;
    if (fs.statSync(full).isDirectory()) {
      if (r === 'data/random-battles' || /^data\/text\/[a-z-]+$/.test(r) && name !== 'text') continue;
      walk(full, r);
    } else if (name.endsWith('.js')) {
      if (r === 'data/learnsets.js' || r === 'data/pokemongo.js' || r === 'data/text/ui-template.js') continue;
      if (/^data\//.test(r) || r === 'config/formats.js') entries.push(r);
    }
  }
}
walk(path.join(TMP, 'data'), 'data');
entries.push('config/formats.js');
const mods = fs.readdirSync(path.join(TMP, 'data/mods'));
let map = `"use strict";\nconst M = {\n`;
for (const e of [...new Set(entries)]) {
  const key = '/ps/' + e.replace(/\.js$/, '');
  const relFromLib = '../' + e;
  map += `  ${JSON.stringify(key)}: () => require(${JSON.stringify(relFromLib)}),\n`;
}
map += `};\nconst cache = Object.create(null);\nfunction norm(p) { p = String(p).replace(/\\\\/g, '/').replace(/\\.js$/, ''); const out = []; for (const s of p.split('/')) { if (s === '..') out.pop(); else if (s !== '.' && s !== '') out.push(s); } return '/' + out.join('/'); }\n`;
map += `function psRequire(p) { const k = norm(p); if (k in cache) return cache[k]; const f = M[k]; if (!f) { const e = new Error('Cannot find module ' + k); e.code = 'MODULE_NOT_FOUND'; throw e; } return (cache[k] = f()); }\n`;
map += `psRequire.resolve = (p) => { const k = norm(p); if (!M[k]) { const e = new Error('Cannot find module ' + k); e.code = 'MODULE_NOT_FOUND'; throw e; } return k; };\n`;
map += `module.exports = { psRequire, MODS: ${JSON.stringify(mods)} };\n`;
fs.mkdirSync(path.join(TMP, 'shim'), { recursive: true });
write('shim/datamap.js', map);
write('shim/path.js', `"use strict";\nfunction norm(p){const out=[];for(const s of p.split('/')){if(s==='..')out.pop();else if(s!=='.'&&s!=='')out.push(s);}return '/'+out.join('/');}\nmodule.exports={resolve:(...a)=>{let r='';for(const p of a){r=p.startsWith('/')?p:r+'/'+p;}return norm(r);},join:(...a)=>norm(a.join('/')),dirname:(p)=>norm(p+'/..'),basename:(p)=>p.split('/').pop(),sep:'/'};\n`);
write('shim/util.js', `"use strict";\nfunction eq(a,b){if(a===b)return true;if(typeof a!=='object'||typeof b!=='object'||!a||!b)return false;if(Array.isArray(a)!==Array.isArray(b))return false;const ka=Object.keys(a),kb=Object.keys(b);if(ka.length!==kb.length)return false;for(const k of ka){if(!eq(a[k],b[k]))return false;}return Object.getPrototypeOf(a)===Object.getPrototypeOf(b);}\nmodule.exports={isDeepStrictEqual:eq};\n`);
write('shim/empty.js', `module.exports = {};\n`);

// 2. Patch Node-only spots
patch('sim/dex.js', 'const dataObject = require(filePath);', 'const dataObject = require("../shim/datamap").psRequire(filePath);');
patch('sim/dex.js', 'for (const mod of fs.readdirSync(MODS_DIR)) {', 'for (const mod of require("../shim/datamap").MODS) {');
patch('sim/dex.js', 'const exported = require(path.resolve(DATA_DIR, "aliases"));', 'const exported = require("../data/aliases");');
patch('sim/dex-text.js', 'require.resolve(filePath);', 'require("../shim/datamap").psRequire.resolve(filePath);');
patch('sim/dex-text.js', 'return require(filePath)[exportName];', 'return require("../shim/datamap").psRequire(filePath)[exportName];');
patch('sim/dex-formats.js', 'customFormats = require(`${__dirname}/../config/custom-formats`).Formats;', 'customFormats = []; if (false) ');
patch('sim/dex-formats.js', 'let Formats = require(`${__dirname}/../config/formats`).Formats;', 'let Formats = require("../config/formats").Formats;');
patch('sim/battle-stream.js', 'var import_lib = require("../lib");', 'var import_lib = { Streams: require("../lib/streams"), Utils: require("../lib/utils").Utils };');
patch('sim/prng.js', 'globalThis.crypto = require("node:crypto");', 'throw new Error("crypto unavailable");');
{
  let s = read('sim/teams.js');
  s = s.replace(/require\("\.\.\/data\/[^"]+"\)(\.default)?/g, 'null').replace(/require\(`\.\.\/data\/[^`]+`\)(\.default)?/g, 'null');
  write('sim/teams.js', s);
}

// 3. Entry
write('entry.js', `"use strict";
const { BattleStream, getPlayerStreams, BattlePlayer } = require("./sim/battle-stream");
const { Dex, toID } = require("./sim/dex");
const { Teams } = require("./sim/teams");
const { PRNG } = require("./sim/prng");
const { Battle } = require("./sim/battle");
const { RandomPlayerAI } = require("./sim/tools/random-player-ai");
const { TeamValidator } = require("./sim/team-validator");
const { State } = require("./sim/state");
module.exports = { BattleStream, getPlayerStreams, BattlePlayer, Dex, toID, Teams, PRNG, Battle, RandomPlayerAI, TeamValidator, State, VERSION: ${JSON.stringify(fs.existsSync(path.join(root, 'engine/showdown/VERSION.txt')) ? fs.readFileSync(path.join(root, 'engine/showdown/VERSION.txt'), 'utf8').trim() : 'unknown')} };
`);

const out = path.join(root, 'src/engine/showdown.bundle.js');
await esbuild.build({
  entryPoints: [path.join(TMP, 'entry.js')],
  bundle: true, format: 'esm', platform: 'browser', target: 'es2020', outfile: out,
  minify: !process.env.NOMIN, legalComments: 'none',
  banner: { js: '/* Pokémon Showdown (MIT) — https://github.com/smogon/pokemon-showdown. Browser bundle. */\nvar __dirname = "/ps/sim";' },
  alias: { path: path.join(TMP, 'shim/path.js'), 'node:util': path.join(TMP, 'shim/util.js'), fs: path.join(TMP, 'shim/empty.js'), 'node:crypto': path.join(TMP, 'shim/empty.js') },
  logLevel: 'warning',
});
fs.rmSync(TMP, { recursive: true, force: true });
fs.writeFileSync(path.join(root, 'src/engine/version.json'), JSON.stringify({ version: fs.existsSync(path.join(root, 'engine/showdown/VERSION.txt')) ? fs.readFileSync(path.join(root, 'engine/showdown/VERSION.txt'), 'utf8').trim() : 'unknown' }));
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0), 'KB');
