// worker_threads battle worker for the Node benchmark (same runner.js as the browser worker).
import { parentPort } from 'node:worker_threads';
const { handle } = await import(new URL('../../../src/optimizer/battle/runner.js', import.meta.url).href);
parentPort.on('message', async ({ id, specs }) => {
  try { const r = await handle({ id: 0, op: 'battles', battles: specs }); parentPort.postMessage({ id, results: r.results }); }
  catch (e) { parentPort.postMessage({ id, error: String(e && e.message || e) }); }
});
parentPort.postMessage({ ready: true });
