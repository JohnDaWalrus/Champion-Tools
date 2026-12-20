// Moving a team between the Optimizer and the Coach tabs.
// The team travels as Pokémon Showdown export text (both apps already import/export that).
import { db } from './db';

export interface SharedTeam {
  name: string;
  /** 'doubles' (VGC) or 'singles' (BSS) */
  format: 'doubles' | 'singles';
  /** Showdown regulation format id when known, e.g. gen9championsvgc2026regmd */
  regulation?: string;
  /** Showdown export text */
  showdown: string;
  from: 'optimizer' | 'coach';
  /** The Optimizer's game plan leads / bring, as species names (when the team has a plan) */
  plan?: { lead: string[]; bring?: string[] };
  /** Showdown text / species line of an opponent team to load as "Their team" (Tools → Scout a player) */
  opponent?: string;
  opponentName?: string;
  sent: number;
}

const COL = 'shared';

export async function sendTeam(to: 'optimizer' | 'coach', team: Omit<SharedTeam, 'sent'>) {
  await db.put(COL, 'to_' + to, { ...team, sent: Date.now() });
  window.dispatchEvent(new CustomEvent('champions:team-sent', { detail: { to } }));
  location.hash = to === 'coach' ? '#/coach/new?from=optimizer' : '#/optimizer?from=coach';
}

/** Read (and by default consume) a team waiting for this app. */
export async function takeTeam(forApp: 'optimizer' | 'coach', consume = true): Promise<SharedTeam | undefined> {
  const t = await db.get<SharedTeam>(COL, 'to_' + forApp);
  if (t && consume) await db.del(COL, 'to_' + forApp);
  return t;
}

export async function peekTeam(forApp: 'optimizer' | 'coach') { return takeTeam(forApp, false); }
