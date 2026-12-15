// In-process battle runner for vitest (Node): same runner.js the browser worker uses, without a Worker.
import { handle } from '../battle/runner.js';
import SDB from '../../engine/showdown.bundle.js';

export const nodeRunner = () => ({
  size: 1,
  version: SDB.VERSION,
  runChunk: async (specs) => (await handle({ id: 0, op: 'battles', battles: specs })).results,
});
