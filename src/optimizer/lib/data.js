// Optimizer data: the built-in snapshot (public/data/optimizer) plus an optional refreshed copy kept in IndexedDB.
import { fetchData } from '../../shared/data';
import { db } from '../../shared/db';
import { Dex } from './dex.js';
import { parseObjectLiteral } from './tsParser.js';
import { stripDex, stripUsage, unpackUsage } from './strip.js';
import { fetchReplayUsage, fillSpreads } from './replays.js';
import { DATA_FILES, FORMATS, SHOWDOWN_REPLAYS_BASE, REPLAY_MAX_PER_FORMAT, REPLAY_SAMPLE_CONCURRENCY } from './util.js';

export const USAGE_FORMATS = ['vgc_regmd', 'bss_regmd', 'vgc_regmc', 'bss_regmc'];
const COL = 'opt_data';

export async function loadSnapshot() {
  const [dex, regulations, manifest, ...usage] = await Promise.all([
    fetchData('optimizer/dex.json'), fetchData('optimizer/regulations.json'), fetchData('optimizer/manifest.json'),
    ...USAGE_FORMATS.map((f) => fetchData(`optimizer/usage_${f}.json`).catch(() => null)),
  ]);
  return { dex, regulations, manifest, usage: Object.fromEntries(USAGE_FORMATS.map((f, i) => [f, unpackUsage(usage[i])]).filter(([, u]) => u)) };
}

export async function loadOverride() {
  try { return (await db.get(COL, 'override')) || null; } catch { return null; }
}

/** Snapshot + IndexedDB override -> Dex, plus a description of where the data came from. */
export async function loadDex() {
  const snap = await loadSnapshot();
  const ov = await loadOverride();
  const dexRaw = ov && ov.dex ? ov.dex : snap.dex;
  const usage = { ...snap.usage, ...((ov && ov.usage) || {}) };
  const dex = new Dex({ ...dexRaw, usage, regulations: snap.regulations });
  const info = {
    built_in: snap.manifest, refreshed: ov ? { at: ov.refreshed_at, dex: !!ov.dex, usage: Object.keys(ov.usage || {}), errors: ov.errors || [] } : null,
    engine: snap.manifest.engine,
  };
  return { dex, info };
}

export async function resetData() { await db.del(COL, 'override'); }

/**
 * In-browser version of backend/data/sync.py: re-download Showdown master data and rebuild Reg M-D usage from
 * public replays. Smogon (smogon.com/stats) doesn't send CORS headers, so the Reg M-C Smogon files stay built-in.
 * progress({step, done, total}) is called as it goes. Result is stored in IndexedDB and overrides the snapshot.
 */
export async function refreshData(progress = () => {}, fetchFn = (u) => fetch(u, { cache: 'no-store' })) {
  const keys = Object.keys(DATA_FILES);
  const replayFmts = Object.keys(FORMATS).filter((f) => (FORMATS[f].replay_formats || []).length);
  const state = { step: 'Starting', done: 0, total: keys.length + replayFmts.length, errors: [] };
  const tick = (step) => { state.done++; state.step = step; progress({ ...state }); };
  const raw = {};
  let next = 0;
  const lane = async () => {
    while (next < keys.length) {
      const k = keys[next++]; const url = DATA_FILES[k];
      try {
        const r = await fetchFn(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        const data = /\.(js|ts)$/.test(url) ? parseObjectLiteral(text) : JSON.parse(text);
        if (!data || typeof data !== 'object' || !Object.keys(data).length) throw new Error('downloaded file was empty or unreadable');
        raw[k] = data;
      } catch (e) { state.errors.push({ key: k, error: String(e.message || e) }); }
      tick(k);
    }
  };
  await Promise.all([lane(), lane(), lane(), lane()]);
  const snap = await loadSnapshot();
  const old = await loadOverride();
  let dex = null;
  const required = ['pokedex', 'moves', 'abilities', 'items', 'learnsets', 'champions_learnsets', 'champions_formats'];
  if (required.every((k) => raw[k])) {
    const out = stripDex(raw);
    dex = out.dex;
  } else state.errors.push({ key: 'dex', error: 'some Showdown files failed, so the built-in Pokémon data is kept' });
  const baseDex = dex || (old && old.dex) || snap.dex;
  const nameMap = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, (v && v.name) || k]));
  const names = { items: nameMap(baseDex.items), abilities: nameMap(baseDex.abilities), moves: nameMap(baseDex.moves) };
  const pokedex = baseDex.pokedex || {};
  const usageNow = { ...snap.usage, ...((old && old.usage) || {}) };
  const newUsage = {};
  // doubles first (singles borrows item / ability / nature data from it)
  const order = [...replayFmts].sort((a, b) => (FORMATS[a].battle_mode !== 'doubles') - (FORMATS[b].battle_mode !== 'doubles'));
  for (const fmt of order) {
    const cfg = FORMATS[fmt];
    state.step = `Ladder usage (${cfg.name}): reading Showdown replays`; progress({ ...state });
    try {
      const prevFmt = Object.keys(FORMATS).find((f) => !FORMATS[f].current && FORMATS[f].battle_mode === cfg.battle_mode);
      const spreadSource = prevFmt && usageNow[prevFmt] ? { ...usageNow[prevFmt], reg_name: `Reg ${FORMATS[prevFmt].reg}` } : {};
      const total = cfg.replay_formats.reduce((a, f) => a + Math.min(REPLAY_MAX_PER_FORMAT, 50 * (f.pages || 4)), 0);
      let n = 0;
      const [stats, summary] = await fetchReplayUsage(SHOWDOWN_REPLAYS_BASE, cfg.replay_formats, REPLAY_MAX_PER_FORMAT, REPLAY_SAMPLE_CONCURRENCY, () => {
        n++; if (n % 10 === 0) { state.step = `Ladder usage (${cfg.name}): reading Showdown replays ${n}/${total}`; progress({ ...state }); }
      }, fetchFn);
      if (stats.teams < 10) throw new Error(`only ${stats.teams} teams found in Showdown replays for ${cfg.name}`);
      const day = new Date(((summary.newest_upload || Date.now() / 1000)) * 1000).toISOString().slice(0, 10);
      const first = cfg.replay_formats[0].id;
      const usage = stats.build(names, pokedex, spreadSource, { source: 'showdown_replays', source_url: `${SHOWDOWN_REPLAYS_BASE}/?format=${first}`,
        month: day.slice(0, 7), file: `${stats.replays} top-rated Showdown replays up to ${day}`, reg: cfg.reg, replay_summary: summary,
        source_label: `Top-rated Showdown replays (${stats.replays} games, ${stats.teams} teams, up to ${day}) — refreshed in your browser`, metagame: cfg.showdown_format });
      for (const other of cfg.set_fallback || []) {
        const src = ((newUsage[other] || usageNow[other]) || {}).entries || {};
        for (const [sid, e] of Object.entries(usage.entries)) {
          const o = src[sid]; if (!o) continue;
          for (const k of ['items', 'abilities', 'natures']) if (!(e[k] || []).length && (o[k] || []).length) e[k] = o[k];
          if (e.spreads_estimated && (o.spreads || []).length && !o.spreads_estimated) { e.spreads = o.spreads; e.stat_points = o.stat_points; e.spreads_estimated = false; }
          if ((e.moves || []).length < 4 && (o.moves || []).length) { const have = new Set(e.moves.map((m) => m.id)); e.moves = [...e.moves, ...o.moves.filter((m) => !have.has(m.id))]; }
        }
      }
      for (const [sid, e] of Object.entries(usage.entries)) {
        if (e.spreads_estimated && (e.natures || []).length && (e.spreads || []).every((s) => s.from === 'estimated')) e.spreads = [];
        fillSpreads(e, (pokedex[sid] || {}).baseStats || {});
      }
      newUsage[fmt] = stripUsage(usage);
    } catch (e) { state.errors.push({ key: `usage_${fmt}`, error: String(e.message || e) + ' (keeping the previous data)' }); }
    tick(`usage_${fmt}`);
  }
  const record = { refreshed_at: Date.now() / 1000, dex: dex || (old && old.dex) || null, usage: { ...((old && old.usage) || {}), ...newUsage }, errors: state.errors };
  if (record.dex || Object.keys(record.usage).length) await db.put(COL, 'override', record);
  state.step = 'Done'; progress({ ...state, finished: true });
  return { errors: state.errors, dex_refreshed: !!dex, usage_refreshed: Object.keys(newUsage) };
}
