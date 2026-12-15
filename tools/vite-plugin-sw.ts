import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Plugin } from 'vite';

/** After the build, writes dist/sw.js with the list of every file to precache. */
export default function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'champions-sw',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const files: string[] = [];
      const walk = (d: string, rel = '') => {
        for (const n of fs.readdirSync(d)) {
          const f = path.join(d, n); const r = rel ? `${rel}/${n}` : n;
          if (fs.statSync(f).isDirectory()) walk(f, r);
          else if (r !== 'sw.js' && !r.endsWith('.map') && r !== '.nojekyll') files.push(r);
        }
      };
      walk(outDir);
      files.sort();
      const h = crypto.createHash('sha256');
      for (const f of files) h.update(f).update(fs.readFileSync(path.join(outDir, f)));
      const version = h.digest('hex').slice(0, 12);
      const list = ['./', ...files.filter((f) => f !== 'index.html').map((f) => './' + f)];
      const tpl = fs.readFileSync(path.resolve(__dirname, 'sw-template.js'), 'utf8');
      fs.writeFileSync(path.join(outDir, 'sw.js'), tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(list)));
      fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
      console.log(`[sw] precache ${list.length} files, version ${version}`);
    },
  };
}
