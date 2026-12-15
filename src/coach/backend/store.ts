// Small persistence layer for the coach's "virtual backend" on top of the shared IndexedDB wrapper
// (src/shared/db.ts). Collections: coach_settings, coach_teams, coach_battles, coach_jobs, coach_usage, coach_meta.
import { db } from '../../shared/db';

export const COL = {
  settings: 'coach_settings', teams: 'coach_teams', battles: 'coach_battles', jobs: 'coach_jobs', usage: 'coach_usage', meta: 'coach_meta',
} as const;

/** Sequential integer ids (the desktop API uses integer ids for teams and battles; the UI relies on that). */
let idChain: Promise<any> = Promise.resolve();
export function nextId(kind: 'team' | 'battle'): Promise<number> {
  const p = idChain.then(async () => {
    const c = (await db.get<Record<string, number>>(COL.meta, 'counters')) || {};
    const n = (c[kind] || 0) + 1;
    await db.put(COL.meta, 'counters', { ...c, [kind]: n });
    return n;
  });
  idChain = p.catch(() => undefined);
  return p;
}

export const nowIso = () => new Date().toISOString();
export { db };
