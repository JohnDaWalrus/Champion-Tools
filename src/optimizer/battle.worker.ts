// Optimizer battle worker: runs Showdown battles with the ported Champions AI (battle/runner.js).
// Messages: {op:'ping'} -> {version}; {op:'battles', battles:[spec]} -> {results:[result|{error}]}
import { serveWorker } from '../shared/pool';
// @ts-ignore - plain JS module
import { handle } from './battle/runner.js';

serveWorker(async (msg: any) => {
  const res = await handle({ id: 0, ...msg });
  if (msg.op === 'ping') return { version: res.version, ok: true };
  return { results: res.results };
});
