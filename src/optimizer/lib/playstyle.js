// Port of backend/playstyle.py — "Learn from my play".
import { toId, pyRound, sortBy } from './util.js';

export const CAT_LABELS = {
  attack: 'Single-target attacks', spread: 'Spread attacks', fakeout: 'Fake Out', protect: 'Protect / Detect',
  ally_boost: 'Boosting your partner (Decorate, Helping Hand, ...)', ally_heal: 'Healing your partner',
  redirect: 'Follow Me / Rage Powder', speed_control: 'Speed control (Tailwind, Trick Room, Icy Wind, ...)',
  status: 'Status moves (sleep, burn, paralysis, ...)', disrupt: 'Disruption (Taunt, Encore, Parting Shot, ...)',
  field: 'Screens / weather / terrain / Wide Guard', setup: 'Stat boosting', recover: 'Healing yourself',
  pivot: 'Pivoting (U-turn, Volt Switch, ...)', switch: 'Switching out',
};
export const SUPPORT_CATS = new Set(['ally_boost', 'ally_heal', 'redirect', 'speed_control', 'status', 'disrupt', 'field']);
export const MAX_WEIGHT = 0.6;
export const HALF_DATA = 40;
const rate = (c, a) => (c + 0.3) / (a + 2.0);
const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const sd = (o, k) => (o[k] ??= {});

export function buildPlaystyle(decisions, strength = 1.0) {
  const movesRecs = decisions.filter((d) => d.kind === 'move');
  const previews = decisions.filter((d) => d.kind === 'preview');
  const n = movesRecs.length;
  const chosenG = {}; const availG = {}; const chosenC = {}; const availC = {}; const aiCats = {}; const mvChosen = {}; const mvAvail = {};
  let agree = 0; let mega = 0; let allyTargets = 0;
  for (const d of movesRecs) {
    const cat = d.cat || 'attack';
    const key = d.ctx_key || 'later|hi';
    inc(chosenG, cat);
    inc(sd(chosenC, key), cat);
    const ak = sd(availC, key);
    for (const c of Object.keys(d.available && Object.keys(d.available).length ? d.available : { [cat]: 1 })) { inc(availG, c); inc(ak, c); }
    if (d.ai_cat) inc(aiCats, d.ai_cat);
    if (d.ai_choice && d.choice && d.ai_choice === d.choice.replace(' mega', '').trim()) agree++;
    const sp = toId(d.species || '');
    const mc = sd(mvChosen, sp); const ma = sd(mvAvail, sp);
    if (d.move) inc(mc, d.move);
    for (const m of d.available_moves || []) inc(ma, m);
    if (d.mega) mega++;
    if (d.ally_target) allyTargets++;
  }
  const glob = Object.fromEntries(Object.entries(availG).map(([c, a]) => [c, pyRound(rate(chosenG[c] || 0, a), 3)]));
  const ctx = {};
  for (const [k, av] of Object.entries(availC)) {
    if (Object.values(av).reduce((x, y) => x + y, 0) >= 6) ctx[k] = Object.fromEntries(Object.entries(av).map(([c, a]) => [c, pyRound(rate((chosenC[k] || {})[c] || 0, a), 3)]));
  }
  const moves = Object.fromEntries(Object.entries(mvAvail).map(([sp, av]) => [sp, Object.fromEntries(Object.entries(av).map(([m, a]) => [m, pyRound(rate((mvChosen[sp] || {})[m] || 0, a), 3)]))]));
  const brought = {}; const led = {}; const seen = {}; const names = {};
  for (const p of previews) {
    for (const s of p.team || []) { inc(seen, toId(s)); names[toId(s)] = s; }
    for (const s of p.brought || []) inc(brought, toId(s));
    for (const s of p.leads || []) inc(led, toId(s));
  }
  const bringPrefs = previews.length ? {
    bring: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, pyRound(((brought[k] || 0) + 0.5) / (v + 1), 3)])),
    lead: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, pyRound(((led[k] || 0) + 0.25) / (v + 1), 3)])),
  } : null;
  const weight = n ? pyRound(Math.min(1.0, Math.max(0.0, strength)) * MAX_WEIGHT * n / (n + HALF_DATA), 3) : 0.0;
  const policy = n ? { weight, ctx, global: glob, moves } : null;
  let prefs = [];
  for (const [c, a] of sortBy(Object.entries(availG), (kv) => -kv[1])) {
    if (a < 3) continue;
    const you = (chosenG[c] || 0) / a; const ai = (aiCats[c] || 0) / a;
    prefs.push({ category: c, label: CAT_LABELS[c] || c, times_available: a, times_chosen: chosenG[c] || 0,
      you_pct: pyRound(100 * you, 1), ai_pct: pyRound(100 * ai, 1), lean: pyRound(100 * (you - ai), 1) });
  }
  prefs = sortBy(prefs, (x) => -Math.abs(x.lean));
  let fav = [];
  for (const [sp, cnt] of Object.entries(mvChosen)) {
    for (const [m, k] of sortBy(Object.entries(cnt), (kv) => -kv[1]).slice(0, 2)) fav.push({ species: sp, move: m, times: k, of: (mvAvail[sp] || {})[m] ?? k });
  }
  fav = sortBy(fav, (x) => -x.times);
  const leads = sortBy(Object.entries(seen).map(([k, v]) => ({ species: names[k] ?? k, lead_pct: pyRound(100 * (led[k] || 0) / v, 1),
    bring_pct: pyRound(100 * (brought[k] || 0) / v, 1), previews: v })), (x) => -x.lead_pct);
  let support = 0;
  for (const c of SUPPORT_CATS) support += chosenG[c] || 0;
  const sessions = new Set(decisions.map((d) => d.session_id ?? null));
  const summary = {
    decisions: n, team_previews: previews.length, battles: sessions.size, weight, max_weight: MAX_WEIGHT,
    protect_pct: n ? pyRound(100 * (chosenG.protect || 0) / n, 1) : 0,
    switch_pct: n ? pyRound(100 * (chosenG.switch || 0) / n, 1) : 0,
    support_pct: n ? pyRound(100 * support / n, 1) : 0,
    ally_target_pct: n ? pyRound(100 * allyTargets / n, 1) : 0,
    mega_turns: mega, agree_with_ai_pct: n ? pyRound(100 * agree / n, 1) : null,
    preferences: prefs.slice(0, 8), favourite_moves: fav.slice(0, 8), leads: leads.slice(0, 6),
    note: n ? `Learned from your own choices. The AI leans towards these tendencies (bias strength ${pyRound(100 * weight)}% of its decision, max ${pyRound(100 * MAX_WEIGHT)}%); it still uses its own judgement, so it won't copy you exactly.`
      : 'Play a battle in the Play tab and the AI will start learning how you play.',
  };
  return { policy, bring_prefs: bringPrefs, decisions: n, summary };
}
