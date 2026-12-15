// Dev server for the optimizer checks: the project's vite.config.ts with HMR and file watching turned off,
// so edits elsewhere in the repo can't reload the page in the middle of a run.
//   npx vite --config tools/optimizer/e2e/vite.nohmr.mjs --port 5187 --strictPort
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from '../../../vite.config.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const cfg = typeof base === 'function' ? await base({ command: 'serve', mode: 'development' }) : base;
export default { ...cfg, root, server: { ...(cfg.server || {}), hmr: false, watch: null } };
