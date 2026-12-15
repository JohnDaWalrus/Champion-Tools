// Honest time estimates for analysis presets, from measurements on THIS device.
// Throughput (simulations per second) is measured by a short benchmark analysis (Settings / the Analyze panel)
// and updated after every finished analysis. Estimated time = simulations the preset plans / measured throughput.
// Always shown as an estimate: battles that run longer (stall teams, long turn caps) take longer.
import { COL, db } from './store';

const KEY = 'throughput';
const BUDGETS: Record<string, any> = {
  quick: { perAction: 100, maxCandidates: 8, screenSeeds: 6, mctsIterations: 600, scenarioTop: 3, scenarioReplies: 4, scenarioRollouts: 20 },
  standard: { perAction: 1000, maxCandidates: 12, screenSeeds: 10, mctsIterations: 6000, scenarioTop: 4, scenarioReplies: 6, scenarioRollouts: 100 },
  deep: { perAction: 10000, maxCandidates: 16, screenSeeds: 16, mctsIterations: 40000, scenarioTop: 5, scenarioReplies: 8, scenarioRollouts: 400 },
}; // mirrors sim/search.js BUDGETS

export interface Throughput { simsPerSec: number; workers: number; samples: number; measuredAt: string; source: 'benchmark' | 'analysis' }

export async function getThroughput(): Promise<Throughput | null> { try { return (await db.get<Throughput>(COL.meta, KEY)) || null; } catch { return null; } }

/** Record a finished analysis/benchmark (exponentially weighted so a few unusual battles don't dominate). */
export async function recordRun(result: any, workers: number, source: 'benchmark' | 'analysis') {
  if (!result || !result.totalSimulations || !result.elapsedMs || result.elapsedMs < 300) return;
  const rate = result.totalSimulations / (result.elapsedMs / 1000);
  const prev = await getThroughput();
  const sameWorkers = prev && prev.workers === workers;
  const simsPerSec = sameWorkers ? prev!.simsPerSec * 0.6 + rate * 0.4 : rate;
  await db.put(COL.meta, KEY, { simsPerSec, workers, samples: sameWorkers ? prev!.samples + 1 : 1, measuredAt: new Date().toISOString(), source } as Throughput);
}

/** Simulations a preset plans for a position with `legal` player actions (upper estimate; racing can stop early). */
export function plannedSims(settings: any, legal = 30): number {
  const b = BUDGETS[settings.budget] || BUDGETS.quick;
  const perAction = settings.budget === 'custom' ? (settings.perAction || 300) : b.perAction;
  const models = Math.max(1, (settings.opponentModels || ['balanced']).length);
  if (Number(settings.level) === 1) return legal * b.screenSeeds;
  const K = Math.min(b.maxCandidates, legal);
  let n = settings.searchMode === 'mcts' ? b.mctsIterations : legal * b.screenSeeds;
  n += K * perAction * models;
  if (Number(settings.level) === 3) n += 3 * 6 * Math.max(20, Math.round(perAction / 4));
  if (settings.scenarios !== false) n += b.scenarioTop * (b.scenarioReplies + 2) * b.scenarioRollouts;
  return n;
}

export function estimateSeconds(settings: any, tp: Throughput | null, legal = 30): number | null {
  if (!tp || !tp.simsPerSec) return null;
  return plannedSims(settings, legal) / tp.simsPerSec;
}

export function fmtDuration(s: number): string {
  if (s < 90) return `${Math.max(1, Math.round(s))} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

export const BENCHMARK_SETTINGS = { budget: 'custom', perAction: 16, level: 2, opponentModels: ['balanced'], playerPolicy: 'balanced', maxTurns: 40, searchMode: 'mc', scenarios: false };
