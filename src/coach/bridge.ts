// Team bridge between the Coach and the Optimizer tabs (src/shared/teamBridge.ts).
import { sendTeam, takeTeam, type SharedTeam } from '../shared/teamBridge';
import { exportTeam } from './backend/showdownFormat';
import { loadRegulations } from './api';
import type { PokemonSet } from './types';

/** Coach regulation id for a team coming from the Optimizer (by Showdown format id, else by singles/doubles). */
export function regulationForShared(t: SharedTeam): string {
  const regs = loadRegulations();
  const byFmt = t.regulation && regs.regulations.find((r: any) => r.showdownFormat === t.regulation || r.id === t.regulation);
  if (byFmt) return byFmt.id;
  const want = t.format === 'singles' ? 'singles' : 'doubles';
  const def = regs.regulations.find((r: any) => r.id === regs.default);
  if (def && def.gameType === want) return def.id;
  return (regs.regulations.find((r: any) => r.gameType === want) || def || regs.regulations[0]).id;
}

export async function sendToOptimizer(name: string, regulationId: string, sets: PokemonSet[]) {
  const reg: any = loadRegulations().regulations.find((r: any) => r.id === regulationId);
  await sendTeam('optimizer', { name: name || 'Team from Battle Coach', format: reg?.gameType === 'singles' ? 'singles' : 'doubles', regulation: reg?.showdownFormat, showdown: exportTeam(sets), from: 'coach' });
}

export async function takeIncoming(): Promise<SharedTeam | undefined> {
  if (!/[?&]from=optimizer\b/.test(location.hash)) return undefined;
  return takeTeam('coach');
}
