// Team Evolution Optimizer (port of the desktop v5 app). The desktop UI runs unchanged on top of an in-browser
// "virtual backend" (backend.js); real Showdown battles run in a pool of Web Workers (battle.worker.ts).
import { useEffect, useState } from 'react';
import { WorkerPool } from '../shared/pool';
// @ts-ignore - plain JS module
import { configureBattles } from './backend.js';
// @ts-ignore - plain JSX module ported from the desktop app
import { App } from './ui/app.jsx';
import './optimizer.css';

let configured = false;
let shared: WorkerPool | null = null;
function setupBattles() {
  if (configured) return;
  configured = true;
  if (typeof Worker === 'undefined') return; // status() then reports that battles can't run
  configureBattles(() => {
    shared = new WorkerPool(() => new Worker(new URL('./battle.worker.ts', import.meta.url), { type: 'module' }));
    const pool = shared;
    return {
      size: pool.size,
      version: null,
      runChunk: async (specs: any[]) => (await pool.run({ op: 'battles', battles: specs })).results,
    };
  });
}

/** For the perf test page: the battle pool size in use. */
export const optimizerPool = () => shared;

export default function OptimizerApp({ active }: { active: boolean }) {
  const [ready] = useState(() => { setupBattles(); return true; });
  useEffect(() => { document.title = active ? 'Team Optimizer · Pokémon Champions' : document.title; }, [active]);
  return ready ? <App active={active} /> : null;
}
