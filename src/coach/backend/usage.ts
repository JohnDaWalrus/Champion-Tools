// TypeScript port of battle-coach/backend/app/usage.py (selection between sources, snapshot loading, summary).
// Smogon stats (www.smogon.com/stats) send no CORS headers, so they cannot be downloaded from a browser page:
// the Smogon tables are the bundled snapshot (public/data/coach/usage/*.json, built by tools/coach/build-data.mjs).
// Replay-built usage (Reg M-D) CAN be rebuilt in the browser from replay.pokemonshowdown.com (CORS allowed).
import { fetchData } from '../../shared/data';
import { COL, db, nowIso } from './store';
import { MIN_TEAMS_FOR_PRIMARY, REPLAY_SOURCES, REPLAY_BASE, buildReplayUsage, browserGet, type HttpGet } from './replayUsage';

export const SOURCES = ['auto', 'smogon', 'replays'] as const;
export const SMOGON_NO_CORS = 'Smogon usage stats cannot be downloaded from a web page (www.smogon.com sends no CORS headers), so the Smogon table is the snapshot bundled with this site. Reg M-D usage can be rebuilt here from Showdown replays.';

const cacheKey = (regId: string, kind = 'smogon') => (kind === 'smogon' ? `usage:${regId}` : `usage:${regId}:${kind}`);

export async function preferredSource(): Promise<string> {
  try {
    const p = await db.get<any>(COL.settings, 'profile');
    const v = (p || {}).usageSource || 'auto';
    return (SOURCES as readonly string[]).includes(v) ? v : 'auto';
  } catch { return 'auto'; }
}

import { decodeUsage } from './usageCodec.js';

const snapshotIndex = () => fetchData<any>('coach/usage/index.json').catch(() => ({ files: [] }));

export async function loadSnapshot(regId: string, kind = 'smogon'): Promise<any | null> {
  const file = kind === 'smogon' ? `${regId}.json` : `${regId}.${kind}.json`;
  const idx = await snapshotIndex();
  if (!(idx.files || []).includes(file)) return null;
  const data = { ...(await decodeUsage(await fetchData<any>(`coach/usage/${file}`), (f: string) => fetchData<any>(`coach/usage/${f}`))) };
  data.bundledSnapshot = true;
  if (data.kind === undefined) data.kind = kind;
  return data;
}

/** One specific source (cached download first, then the bundled snapshot). */
export async function getSource(regId: string, kind: string): Promise<any | null> {
  const row = await db.get<any>(COL.usage, cacheKey(regId, kind));
  if (row) {
    const data = { ...row.data };
    if (data.kind === undefined) data.kind = kind;
    return data;
  }
  return loadSnapshot(regId, kind);
}

function label(p: any) {
  const kind = p.kind ?? 'smogon';
  const lbl = kind === 'replays'
    ? `${p.source}: ${p.replays} replays, ${p.teamSheets} team sheets`
    : `Smogon ${p.month} ${p.file}` + (p.isFallback ? ' (previous regulation fallback)' : '');
  return { kind, label: lbl, isFallback: !!p.isFallback, bundledSnapshot: !!p.bundledSnapshot, fetchedAt: p.fetchedAt ?? null };
}

/** auto: Smogon data for the regulation itself when published; otherwise replay usage (when not too thin); otherwise the labelled fallback. */
export async function getCached(regId: string, source: string | null = null): Promise<any | null> {
  source = source || (await preferredSource());
  const smogon = await getSource(regId, 'smogon');
  const replays = await getSource(regId, 'replays');
  let chosen: any;
  if (source === 'smogon') chosen = smogon || replays;
  else if (source === 'replays') chosen = replays || smogon;
  else {
    const thin = replays !== null && Math.trunc(replays.teams || 0) < MIN_TEAMS_FOR_PRIMARY && smogon !== null;
    chosen = (smogon && !smogon.isFallback) || thin || !replays ? smogon : replays;
  }
  if (!chosen) return null;
  const orig = chosen;
  chosen = { ...chosen, selectedBy: source };
  const alts: any[] = [];
  for (const p of [smogon, replays]) if (p && p !== orig && (p.kind ?? 'smogon') !== (chosen.kind ?? 'smogon')) alts.push(label(p));
  chosen.alternatives = alts;
  return chosen;
}

export function summary(payload: any | null): any {
  if (!payload) return { available: false, reason: 'No usage data cached yet and no bundled snapshot. Use Settings → Refresh usage data (needs internet).' };
  const g = (k: string) => (payload[k] === undefined ? null : payload[k]);
  return {
    available: true, sourceUrl: g('sourceUrl'), month: g('month'), file: g('file'), battles: g('battles'), isFallback: g('isFallback'), fallbackNote: g('fallbackNote'),
    fetchedAt: g('fetchedAt'), bundledSnapshot: !!payload.bundledSnapshot, speciesCount: Object.keys(payload.species || {}).length,
    kind: payload.kind ?? 'smogon', source: payload.source || 'Smogon usage stats',
    replays: g('replays'), teamSheets: g('teamSheets'), teams: g('teams'), dateRange: g('dateRange'), ratingCutoff: g('ratingCutoff'), ratingRange: g('ratingRange'),
    rateLimited: g('rateLimited'), spreadNote: g('spreadNote'), selectedBy: g('selectedBy'), alternatives: payload.alternatives || [], refreshErrors: g('refreshErrors'),
  };
}

export async function refreshReplays(regId: string, sim: any, opts: { maxRequests?: number; delay?: number; progress?: (m: string) => void; get?: HttpGet; cancelled?: () => boolean } = {}) {
  const cfg = REPLAY_SOURCES[regId];
  if (!cfg) throw new Error(`No Showdown replay source is configured for ${regId}.`);
  const prev = (await getSource(cfg.previousRegulation, 'smogon')) || {};
  const payload = await buildReplayUsage(regId, sim, opts.get || browserGet, prev.species, opts);
  await db.put(COL.usage, cacheKey(regId, 'replays'), { key: cacheKey(regId, 'replays'), source: REPLAY_BASE, data: payload, fetchedAt: nowIso() });
  return payload;
}

/** source: replays (rebuilt in the browser) | smogon (not possible in a browser: explicit error) | auto (replays when configured). */
export async function refresh(regId: string, sim: any, source = 'smogon', opts: { maxRequests?: number; delay?: number; progress?: (m: string) => void; get?: HttpGet } = {}) {
  if (source === 'replays') return refreshReplays(regId, sim, opts);
  if (source === 'auto') {
    const errors = [`Smogon: ${SMOGON_NO_CORS}`];
    if (regId in REPLAY_SOURCES) {
      try { await refreshReplays(regId, sim, opts); } catch (e: any) { errors.push(`Replays: ${e.message || e}`); }
    }
    const chosen = await getCached(regId, 'auto');
    if (!chosen) throw new Error(errors.join('; ') || 'no usage data');
    chosen.refreshErrors = errors;
    return chosen;
  }
  throw new Error(SMOGON_NO_CORS);
}

export async function clearDownloaded(regId: string, kind = 'replays') { await db.del(COL.usage, cacheKey(regId, kind)); }
