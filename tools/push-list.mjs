// Lists the files to commit (text-only snapshot) and checks GitHub push limits:
// UTF-8 text only, no symlinks, <= 2000 files, <= 16 MiB total.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXCLUDE_DIRS = new Set(['node_modules', 'dist', '.git', 'engine/.build', 'engine/showdown/node_modules', 'engine/showdown/dist']);
const EXCLUDE_FILES = [/^PORTING_BRIEF\.md$/, /^public\/icon-\d+\.png$/, /\.log$/, /\.DS_Store$/, /^tsconfig\.tsbuildinfo$/, /^branding\/\.resolved\.json$/, /^public\/favicon\.png$/];
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|gz|br|zip|wasm|woff2?|ttf|mp4|mp3|pdf|sqlite|db)$/i;
const files = []; const problems = [];
(function walk(dir, rel) {
  for (const n of fs.readdirSync(dir).sort()) {
    const f = path.join(dir, n); const r = rel ? `${rel}/${n}` : n;
    const st = fs.lstatSync(f);
    if (st.isSymbolicLink()) { problems.push(`symlink: ${r}`); continue; }
    if (st.isDirectory()) { if (!EXCLUDE_DIRS.has(r) && !EXCLUDE_DIRS.has(n === 'node_modules' ? 'node_modules' : r)) walk(f, r); continue; }
    if (EXCLUDE_FILES.some((re) => re.test(r))) continue;
    if (BINARY_EXT.test(r)) { problems.push(`binary: ${r}`); continue; }
    const buf = fs.readFileSync(f);
    try { new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { problems.push(`not UTF-8: ${r}`); continue; }
    if (buf.includes(0)) { problems.push(`NUL byte: ${r}`); continue; }
    files.push({ path: r, bytes: buf.length });
  }
})(root, '');
const total = files.reduce((a, b) => a + b.bytes, 0);
if (process.argv.includes('--json')) { console.log(JSON.stringify({ files, total, problems }, null, 1)); }
else {
  for (const f of files) console.log(`${String(f.bytes).padStart(9)}  ${f.path}`);
  console.log(`\n${files.length} files, ${(total / 1048576).toFixed(2)} MiB (limits: 2000 files, 16 MiB)`);
  for (const p of problems) console.log('PROBLEM ' + p);
}
if (problems.length || files.length > 2000 || total > 16 * 1048576) process.exit(1);
