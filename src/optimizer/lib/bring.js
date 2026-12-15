// Port of backend/battle/bring.py — team preview: which Pokémon to bring and who leads.
import { typeEffectiveness } from './typeChart.js';
import { DEFAULT_FORMAT, FORMATS, canonicalFormat, toId, sortBy, stableStringify } from './util.js';
import { PyRandom } from './pyrandom.js';

export const LEAD_TOOLS = { fakeout: 14, tailwind: 12, trickroom: 12, followme: 9, ragepowder: 9, spore: 8, icywind: 6, electroweb: 5, partingshot: 6, wideguard: 4 };
export const LEAD_ABILITIES = { intimidate: 10, drought: 8, drizzle: 8, sandstream: 6, snowwarning: 6, grassysurge: 5, psychicsurge: 6, electricsurge: 5, mistysurge: 4, prankster: 5 };

function profile(dex, mon) {
  const p = dex.getPokemon(mon.species) || {};
  const types = p.types && p.types.length ? p.types : ['Normal'];
  const attacks = [];
  let lead = 0;
  for (const m of mon.moves || []) {
    const mv = dex.getMove(m) || {};
    lead += LEAD_TOOLS[mv.id || ''] || 0;
    if ((mv.category === 'Physical' || mv.category === 'Special') && (mv.basePower || 0) > 0) {
      const stab = types.includes(mv.type) ? 1.5 : 1.0;
      attacks.push([mv.type || 'Normal', Math.min(150, mv.basePower || 0) * stab]);
    }
  }
  lead += LEAD_ABILITIES[toId(mon.ability || '')] || 0;
  return [types, attacks, lead, mon.species];
}

function score(dex, mon, oppProfiles) {
  const [types, attacks, lead] = profile(dex, mon);
  let s = 0.0;
  for (const [oTypes] of oppProfiles) {
    const best = attacks.length ? Math.max(...attacks.map(([t, bp]) => bp * typeEffectiveness(t, oTypes))) : 0.0;
    s += Math.min(best, 300) / 30.0;
    const threat = oTypes.length ? Math.max(...oTypes.map((t) => typeEffectiveness(t, types))) : 1.0;
    s -= (threat - 1.0) * 3.0;
    if (threat < 1.0) s += 2.0;
  }
  return [s, lead];
}

const _cache = new Map();
function cachedOrder(dex, mons, opp, fmt, star, variant, prefs) {
  const key = [stableStringify(mons), stableStringify(opp), fmt, star, variant, prefs ? stableStringify(prefs) : ''].join('|');
  const hit = _cache.get(key);
  if (hit && hit.dex === dex) return hit.order;
  const cfg = FORMATS[canonicalFormat(fmt)] || FORMATS[DEFAULT_FORMAT];
  const bring = cfg.bring_size;
  const leadsN = (cfg.battle_mode || 'doubles') === 'doubles' ? 2 : 1;
  const oppProfiles = opp.map((o) => profile(dex, o));
  const bringPref = (prefs || {}).bring || {};
  const leadPref = (prefs || {}).lead || {};
  const hasB = Object.keys(bringPref).length > 0; const hasL = Object.keys(leadPref).length > 0;
  let scored = mons.map((m, i) => {
    let [s, lead] = score(dex, m, oppProfiles);
    const sid = toId(m.species);
    s += hasB ? ((bringPref[sid] ?? 0.5) - 0.5) * 12.0 : 0.0;
    lead += hasL ? ((leadPref[sid] ?? 0.5) - 0.5) * 16.0 : 0.0;
    return [i, s + lead * 0.6, lead];
  });
  scored = sortBy(scored, (x) => -x[1]);
  const rng = variant ? new PyRandom(variant) : null;
  let chosen = scored.slice(0, bring);
  if (rng && scored.length > bring && rng.random() < 0.4) {
    const k = bring >= 2 ? rng.choice([bring - 1, bring - 2]) : bring - 1;
    if (star === null || star === undefined || chosen[k][0] !== star) chosen[k] = scored[bring];
  }
  if (star !== null && star !== undefined && star < mons.length && !chosen.some((c) => c[0] === star)) chosen[chosen.length - 1] = scored.find((x) => x[0] === star);
  chosen = sortBy(chosen, (x) => [x[0] === star ? 0 : 1, -(x[2] * 2 + x[1])]);
  if (rng && chosen.length > leadsN && rng.random() < 0.35) {
    const j = leadsN - 1;
    if (star === null || star === undefined || chosen[j][0] !== star) [chosen[j], chosen[leadsN]] = [chosen[leadsN], chosen[j]];
  }
  const leads = chosen.slice(0, leadsN);
  const back = sortBy(chosen.slice(leadsN), (x) => -x[1]);
  const order = [...leads, ...back].map((c) => c[0] + 1);
  for (let i = 0; i < mons.length; i++) if (!order.includes(i + 1)) order.push(i + 1);
  if (_cache.size > 50000) _cache.clear();
  _cache.set(key, { dex, order });
  return order;
}

export function chooseOrder(dex, mons, opp, fmt, star = null, variant = 0, prefs = null, planReq = null) {
  let order = [...cachedOrder(dex, mons, opp, fmt, star ?? null, Math.trunc(variant || 0), prefs && Object.keys(prefs).length ? prefs : null)];
  if (planReq) order = applyPlanOrder(order, planReq, mons.length, fmt, star);
  return order;
}

export function applyPlanOrder(order, planReq, n, fmt, star = null) {
  const cfg = FORMATS[canonicalFormat(fmt)] || FORMATS[DEFAULT_FORMAT];
  const nBring = cfg.bring_size;
  const nLead = cfg.battle_mode === 'doubles' ? 2 : 1;
  const lead = (planReq.lead || []).filter((i) => i >= 0 && i < n).map((i) => i + 1).slice(0, nLead);
  const bring = (planReq.bring || []).filter((i) => i >= 0 && i < n && !lead.includes(i + 1)).map((i) => i + 1);
  const star1 = star !== null && star !== undefined && star >= 0 && star < n && ![...lead, ...bring].includes(star + 1) ? [star + 1] : [];
  let must = [...lead, ...bring, ...star1];
  let rest = order.filter((x) => !must.includes(x));
  if (must.length > nBring) {
    must = [...lead, ...star1, ...bring].slice(0, nBring);
    rest = order.filter((x) => !must.includes(x));
  }
  const broughtRest = order.slice(0, nBring).filter((x) => !must.includes(x));
  const fill = [...broughtRest, ...rest.filter((x) => !broughtRest.includes(x))].slice(0, Math.max(0, nBring - must.length));
  let leadFull;
  if (lead.length < nLead) {
    const others = order.slice(0, nLead).filter((x) => !lead.includes(x));
    leadFull = [...lead, ...[...others, ...bring, ...star1, ...fill].filter((x) => !lead.includes(x)).slice(0, nLead - lead.length)];
  } else leadFull = lead;
  let brought = [...leadFull, ...[...must, ...fill].filter((x) => !leadFull.includes(x))];
  brought = brought.slice(0, nBring);
  return [...brought, ...order.filter((x) => !brought.includes(x))];
}
