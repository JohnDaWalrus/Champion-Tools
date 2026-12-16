// Team Preview recommender — main-thread orchestration (hand-written).
// "Tell me my lead based on their team": which Pokémon to bring and which to lead, ranked by REAL Showdown
// full-battle simulations (sim/preview.js via an injected runBatch). Heuristics only decide which candidates get
// simulated (and phrase the reasons); every win rate reported comes from completed simulated battles.
import regulationsData from '../sim/regulations.json';
import { createState } from './stateOps';

// ------------------------------------------------------------------ types
export type PreviewMode = 'quick' | 'thorough';
export interface PreviewPlan { lead: string[]; bring?: string[] }
export interface PreviewProgress { phase: 'facts' | 'simulating' | 'done'; done: number; planned: number; round: number; rounds: number; elapsedMs: number; etaMs: number | null; simsPerSec: number | null }
export interface OppHypothesis { weight: number; sets: Record<number, any>; label?: string }
export interface TeamPreviewOptions {
  mySets: any[]; oppSets: any[]; regulationId?: string; mode?: PreviewMode;
  plan?: PreviewPlan | null;
  onProgress?: (p: PreviewProgress) => void;
  signal?: AbortSignal | null;
  cancelled?: () => boolean;
  /** Runs one batch body through sim/preview.js previewBatch (worker pool, API worker or in-process). */
  runBatch: (body: any) => Promise<any>;
  seed?: number;
  concurrency?: number; batchSize?: number; maxTurns?: number;
  /** Optional alternative opponent sets keyed by opponent TEAM index (0-5), sampled per rollout by weight. */
  oppHypotheses?: OppHypothesis[] | null;
  /** Optional usage share (0-100) per opponent species, nudges which of their Pokémon are considered likely. */
  oppUsage?: Record<string, number> | null;
  /** Override budget fields (tests / tuning). */
  settings?: Partial<PreviewBudget>;
  /** Pre-computed facts (skip the facts call). */
  facts?: PreviewFacts;
}
export interface PreviewBudget { combos: number; oppK: number; rounds: number[]; keep: number; minKeep: number; coverage: number }
export interface Combo { bring: number[]; lead: number[]; back: number[]; score: number; planned?: boolean }
export interface OppOption { bring: number[]; lead: number[]; back: number[]; score: number; weight: number }
export interface Ci { low: number | null; high: number | null; conf: number }
export interface VsOpp { oppLead: number[]; oppBring: number[]; oppLeadSpecies: string[]; weight: number; winRate: number | null; ci95: Ci; completed: number; simulations: number; wins: number; ties: number; losses: number }
export interface PreviewPick {
  rank: number | null; bring: number[]; lead: number[]; back: number[]; bringSpecies: string[]; leadSpecies: string[]; backSpecies: string[];
  winRate: number | null; ci95: { low: number; high: number; conf: number } | null; completed: number; simulations: number; wins: number; ties: number; losses: number; truncated: number; errors: number;
  seedsPerOpponent: number; eliminated: boolean; planned: boolean; heuristicScore: number; vsOpp: VsOpp[];
  pairedVsTop: { n: number; mean: number | null; low: number | null; high: number | null } | null; reason: string;
}
export interface FearedLead { oppLead: number[]; oppLeadSpecies: string[]; oppBring: number[]; weight: number; winRate: number | null; completed: number }
export interface TeamPreviewResult {
  status: 'completed' | 'cancelled'; partial: boolean; mode: PreviewMode; regulationId: string; gameType: string; bringSize: number; nActive: number;
  top: PreviewPick | null; alternatives: PreviewPick[]; ranking: PreviewPick[];
  /** alias of ranking (UI naming) */
  ranked: PreviewPick[];
  feared: FearedLead[];
  /** the plan's lead with its measured stats and rank (null when no plan, or the plan could not be resolved) */
  planned: PreviewPick | null;
  plannedError: string | null;
  totalSimulations: number; elapsedMs: number; opponentNote: string;
  opponentOptions: Array<OppOption & { leadSpecies: string[]; bringSpecies: string[] }>;
  totals: { simulations: number; completed: number; truncated: number; errors: number; plannedSimulations: number; elapsedMs: number; simsPerSec: number | null; combosConsidered: number; combosSimulated: number };
  assumptions: string[]; warnings: string[];
}
export type PreviewFacts = any;

// ------------------------------------------------------------------ budgets
export const PREVIEW_BUDGETS: Record<PreviewMode, PreviewBudget> = {
  // rounds = cumulative seeds per (combo, opponent option); after each round but the last the field is halved
  quick: { combos: 12, oppK: 3, rounds: [8, 16], keep: 0.5, minKeep: 6, coverage: 4 },
  thorough: { combos: 30, oppK: 6, rounds: [16, 32, 64], keep: 0.5, minKeep: 8, coverage: 6 },
};
/** Measured in Node on one core (≈38 ms per full doubles battle); phones are slower. Estimates only. */
export const DEFAULT_SIMS_PER_SEC_PER_WORKER = 20;

const toId = (x: any) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function getPreviewRegulation(id?: string | null): any {
  const regs: any = regulationsData;
  const r = regs.regulations.find((x: any) => x.id === (id || regs.default));
  if (!r) throw Object.assign(new Error(`Unknown regulation '${id}'`), { status: 400 });
  return r;
}

export function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, cur: number[]) => {
    if (cur.length === k) { out.push([...cur]); return; }
    for (let i = start; i < n; i++) { cur.push(i); rec(i + 1, cur); cur.pop(); }
  };
  rec(0, []);
  return out;
}

/** Number of alive combos per round given the halving rule (deterministic, so progress totals are exact). */
export function aliveSchedule(nCombos: number, b: PreviewBudget): number[] {
  const out = [nCombos];
  for (let r = 1; r < b.rounds.length; r++) {
    const prev = out[r - 1];
    out.push(Math.min(prev, Math.max(b.minKeep, Math.ceil(prev * b.keep))));
  }
  return out;
}

export function plannedSimulations(mode: PreviewMode, nCombos?: number, oppK?: number, override?: Partial<PreviewBudget>): number {
  const b = { ...PREVIEW_BUDGETS[mode], ...(override || {}) };
  const alive = aliveSchedule(nCombos ?? b.combos, b);
  let total = 0, prev = 0;
  b.rounds.forEach((r, i) => { total += alive[i] * (oppK ?? b.oppK) * (r - prev); prev = r; });
  return total;
}

/** Time estimate from a measured (or default) simulation rate. */
export function estimatePreviewTime(opts: { mode: PreviewMode; simsPerSec?: number | null; workers?: number; nCombos?: number; oppK?: number }): { plannedSims: number; seconds: number; simsPerSec: number; measured: boolean } {
  const measured = !!(opts.simsPerSec && opts.simsPerSec > 0);
  const rate = measured ? opts.simsPerSec! : DEFAULT_SIMS_PER_SEC_PER_WORKER * Math.max(1, opts.workers || 1);
  const plannedSims = plannedSimulations(opts.mode, opts.nCombos, opts.oppK);
  return { plannedSims, seconds: Math.round((plannedSims / rate) * 10) / 10, simsPerSec: rate, measured };
}

export function measureSimsPerSec(simulations: number, elapsedMs: number): number | null {
  return simulations > 0 && elapsedMs > 0 ? Math.round((simulations / (elapsedMs / 1000)) * 10) / 10 : null;
}

// ------------------------------------------------------------------ statistics (same style as sim/stats.js)
const Z95 = 1.959963984540054;
export function wilson(k: number, n: number, conf = 0.95): Ci {
  if (!n) return { low: null, high: null, conf };
  const z = Z95, p = k / n, den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half), conf };
}

function hash32(a: number, b: number): number {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b + 0x7f4a7c15), 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return h >>> 0;
}
function mulberry32(a: number) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Common random numbers: the seed depends only on (opponent option, rollout number), never on my combo. */
export function previewSeed(base: number, oppOption: number, r: number): number { return (hash32(base >>> 0, oppOption * 100003 + r) % 2147483647) + 1; }
function pickHyp(hyps: OppHypothesis[], seed: number): number {
  if (hyps.length <= 1) return 0;
  const u = mulberry32(seed ^ 0x51ed27)();
  const total = hyps.reduce((s, h) => s + (h.weight || 0), 0) || hyps.length;
  let acc = 0;
  for (let i = 0; i < hyps.length; i++) { acc += (hyps[i].weight || total / hyps.length) / total; if (u < acc) return i; }
  return hyps.length - 1;
}

// ------------------------------------------------------------------ heuristics (pruning only)
const LEAD_TAG_VALUE: Record<string, number> = { fakeout: 0.35, tailwind: 0.3, trickroom: 0.3, followme: 0.25, ragepowder: 0.25, icywind: 0.15, electroweb: 0.12, spore: 0.25, helpinghand: 0.08, wideguard: 0.08, partingshot: 0.1, snarl: 0.1, decorate: 0.15, entrainment: 0.05, taunt: 0.08, reflect: 0.1, lightscreen: 0.1, auroraveil: 0.15, willowisp: 0.08, thunderwave: 0.08, encore: 0.08 };

function memberLeadValue(f: PreviewFacts, side: 'mine' | 'opp', i: number, doubles: boolean): number {
  const m = f[side][i];
  let v = 0;
  if (!doubles) return v;
  for (const t of m.tags) v += LEAD_TAG_VALUE[t] || 0;
  if (m.intimidate) v += 0.3;
  if (m.prankster && (m.tags.includes('tailwind') || m.tags.includes('encore') || m.tags.includes('taunt'))) v += 0.1;
  if (m.weather || m.terrain) v += 0.25;
  return v;
}
/** How dangerous opponent j is to my whole team (and how hard it is for my team to hit), 0..~2. */
function oppMemberValue(f: PreviewFacts, j: number, usage?: Record<string, number> | null): number {
  const n = f.mine.length;
  let off = 0, def = 0, spd = 0;
  for (let i = 0; i < n; i++) {
    off += Math.min(100, f.oppDmg[j][i].pct) / 100;
    def += 1 - Math.min(100, f.myDmg[i][j].pct) / 100;
    if (f.opp[j].effSpeed > f.mine[i].effSpeed) spd += 1;
  }
  let v = off / n + 0.5 * (def / n) + 0.2 * (spd / n);
  if (usage) {
    const u = usage[f.opp[j].species] ?? usage[f.opp[j].displaySpecies] ?? Object.entries(usage).find(([k]) => toId(k) === toId(f.opp[j].species))?.[1];
    if (typeof u === 'number') v += Math.max(0, Math.min(100, u)) / 100 * 0.5;
  }
  return v;
}

/** Likely opponent (bring, lead) options, top K distinct lead pairs, weighted by a softmax of the heuristic score. */
export function opponentOptions(f: PreviewFacts, K: number, usage?: Record<string, number> | null): OppOption[] {
  const doubles = f.nActive === 2;
  const nOpp = f.opp.length;
  const bringN = Math.min(f.bringSize, nOpp);
  const val = f.opp.map((_: any, j: number) => oppMemberValue(f, j, usage));
  const leadV = f.opp.map((_: any, j: number) => val[j] + memberLeadValue(f, 'opp', j, doubles));
  const all: OppOption[] = [];
  for (const br of combinations(nOpp, bringN).map((c) => c)) {
    for (const ld of combinations(br.length, f.nActive)) {
      const lead = ld.map((k) => br[k]);
      const back = br.filter((x) => !lead.includes(x));
      let s = lead.reduce((a, j) => a + leadV[j], 0) + 0.5 * back.reduce((a, j) => a + val[j], 0);
      // two Tailwind/Trick Room setters or two Fake Out users on the field rarely make sense
      if (doubles) for (const t of ['fakeout', 'tailwind', 'trickroom']) if (lead.every((j) => f.opp[j].tags.includes(t))) s -= LEAD_TAG_VALUE[t];
      all.push({ bring: br, lead, back, score: s, weight: 0 });
    }
  }
  all.sort((a, b) => b.score - a.score);
  const picked: OppOption[] = [];
  const seen = new Set<string>();
  for (const o of all) {
    const k = [...o.lead].sort().join(',');
    if (seen.has(k)) continue;
    seen.add(k); picked.push(o);
    if (picked.length >= K) break;
  }
  const T = 0.25;
  const mx = picked[0]?.score ?? 0;
  const ex = picked.map((o) => Math.exp((o.score - mx) / T));
  const tot = ex.reduce((a, b) => a + b, 0) || 1;
  picked.forEach((o, i) => { o.weight = ex[i] / tot; });
  return picked;
}

/** Cheap one-turn-ish matchup score of my (bring, lead) vs one opponent option. */
export function comboMatchScore(f: PreviewFacts, bring: number[], lead: number[], o: OppOption): number {
  const doubles = f.nActive === 2;
  let s = 0;
  const oppTR = o.lead.some((j) => f.opp[j].tags.includes('trickroom'));
  for (const i of lead) {
    s += Math.max(...o.lead.map((j) => Math.min(100, f.myDmg[i][j].pct))) / 100;
    for (const j of o.lead) {
      const faster = f.mine[i].effSpeed > f.opp[j].effSpeed;
      s += ((oppTR ? !faster : faster) ? 0.15 : 0) / o.lead.length;
      if (f.myResists[i][j].all) s += 0.1;
    }
    s += memberLeadValue(f, 'mine', i, doubles) * 0.8;
    if (doubles && f.mine[i].intimidate) s += 0.1 * o.lead.filter((j) => f.opp[j].physical).length;
  }
  for (const j of o.lead) s -= 0.8 * Math.max(...lead.map((i) => Math.min(100, f.oppDmg[j][i].pct))) / 100;
  if (doubles) for (const t of ['fakeout', 'tailwind', 'trickroom']) if (lead.length > 1 && lead.every((i) => f.mine[i].tags.includes(t))) s -= LEAD_TAG_VALUE[t];
  // the whole brought four vs their brought four: coverage and threat
  for (const j of o.bring) {
    s += 0.3 * Math.max(...bring.map((i) => Math.min(100, f.myDmg[i][j].pct))) / 100;
    s -= 0.2 * bring.reduce((a, i) => a + Math.min(100, f.oppDmg[j][i].pct), 0) / bring.length / 100;
  }
  return s;
}

export function allCombos(f: PreviewFacts): Array<{ bring: number[]; lead: number[]; back: number[] }> {
  const n = f.mine.length;
  const out: Array<{ bring: number[]; lead: number[]; back: number[] }> = [];
  for (const br of combinations(n, Math.min(f.bringSize, n))) for (const ld of combinations(br.length, f.nActive)) {
    const lead = ld.map((k) => br[k]);
    out.push({ bring: br, lead, back: br.filter((x) => !lead.includes(x)) });
  }
  return out;
}

export function scoreCombos(f: PreviewFacts, opp: OppOption[]): Combo[] {
  return allCombos(f).map((c) => ({ ...c, score: opp.reduce((a, o) => a + o.weight * comboMatchScore(f, c.bring, c.lead, o), 0) }))
    .sort((a, b) => b.score - a.score);
}

/** Resolve species names to team indices (exact species, then base species / forme prefix). */
export function resolveSpecies(sets: any[], names: string[]): { indices: number[]; missing: string[] } {
  const indices: number[] = [], missing: string[] = [];
  for (const nm of names || []) {
    const id = toId(nm);
    let i = sets.findIndex((s, k) => !indices.includes(k) && (toId(s.species) === id || toId(s.name) === id));
    if (i < 0) i = sets.findIndex((s, k) => !indices.includes(k) && (toId(s.species).startsWith(id) || id.startsWith(toId(String(s.species).split('-')[0]))));
    if (i < 0) missing.push(nm); else indices.push(i);
  }
  return { indices, missing };
}

/** Pick which of my combos get simulated: planned first, then lead coverage, then the best by heuristic with diversity caps. */
export function selectCombos(scored: Combo[], N: number, f: PreviewFacts, opts: { planned?: Combo | null; coverage?: number } = {}): Combo[] {
  const key = (c: { bring: number[]; lead: number[] }) => `${[...c.bring].sort().join(',')}|${[...c.lead].sort().join(',')}`;
  const out: Combo[] = [];
  const have = new Set<string>();
  const add = (c: Combo) => { const k = key(c); if (have.has(k) || out.length >= N) return false; have.add(k); out.push(c); return true; };
  if (opts.planned) add({ ...opts.planned, planned: true });
  // coverage: the best combo leading each Pokémon that isn't already leading somewhere (by its best combo score)
  const cov = Math.max(0, opts.coverage ?? 0);
  const firstLead = new Map<number, Combo>();
  for (const c of scored) for (const i of c.lead) if (!firstLead.has(i)) firstLead.set(i, c);
  let added = 0;
  for (const [i, c] of [...firstLead.entries()].sort((a, b) => b[1].score - a[1].score)) {
    if (added >= cov) break;
    if (out.some((x) => x.lead.includes(i))) continue;
    if (add(c)) added++;
  }
  const leadCount = new Map<string, number>(), bringCount = new Map<string, number>();
  for (const c of out) { leadCount.set([...c.lead].sort().join(','), (leadCount.get([...c.lead].sort().join(',')) || 0) + 1); bringCount.set([...c.bring].sort().join(','), (bringCount.get([...c.bring].sort().join(',')) || 0) + 1); }
  const leadCap = f.nActive === 2 ? 2 : Math.max(2, Math.ceil(N / f.mine.length));
  for (const c of scored) {
    if (out.length >= N) break;
    const lk = [...c.lead].sort().join(','), bk = [...c.bring].sort().join(',');
    if ((leadCount.get(lk) || 0) >= leadCap || (bringCount.get(bk) || 0) >= 3) continue;
    if (add(c)) { leadCount.set(lk, (leadCount.get(lk) || 0) + 1); bringCount.set(bk, (bringCount.get(bk) || 0) + 1); }
  }
  for (const c of scored) { if (out.length >= N) break; add(c); }
  return out;
}

// ------------------------------------------------------------------ reasons (only computed facts)
const pctS = (x: number | null) => (x === null || x === undefined ? 'n/a' : `${Math.round(x * 1000) / 10}%`);
const names = (f: PreviewFacts, side: 'mine' | 'opp', idx: number[]) => idx.map((i) => f[side][i].species);
const joinNames = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} + ${xs[xs.length - 1]}`);

export function buildReason(f: PreviewFacts, pick: { lead: number[]; back: number[]; vsOpp: VsOpp[] }, opp: OppOption[]): string {
  const doubles = f.nActive === 2;
  const parts: string[] = [];
  const main = [...opp].sort((a, b) => b.weight - a.weight)[0];
  if (!main) return 'No opponent options were simulated.';
  const oppLeadNames = joinNames(names(f, 'opp', main.lead));
  const oppTR = main.lead.some((j) => f.opp[j].tags.includes('trickroom'));
  const oppTW = main.lead.some((j) => f.opp[j].tags.includes('tailwind'));
  const me = (i: number) => f.mine[i];
  // support tools on my leads
  if (doubles) {
    const fo = pick.lead.filter((i) => me(i).tags.includes('fakeout'));
    const tw = pick.lead.filter((i) => me(i).tags.includes('tailwind'));
    const tr = pick.lead.filter((i) => me(i).tags.includes('trickroom'));
    const tools: string[] = [];
    if (fo.length) tools.push(`Fake Out from ${me(fo[0]).species}`);
    if (tw.length) tools.push(`Tailwind from ${me(tw[0]).species}${me(tw[0]).prankster ? ' (Prankster)' : ''}`);
    if (tr.length) tools.push(`Trick Room from ${me(tr[0]).species}`);
    if (tools.length) parts.push(`${tools.join(' + ')} vs their ${oppLeadNames} lead`);
    const intim = pick.lead.find((i) => me(i).intimidate);
    if (intim !== undefined) {
      const phys = main.lead.filter((j) => f.opp[j].physical);
      if (phys.length === 2) parts.push(`Intimidate from ${me(intim).species} against two physical leads (${joinNames(names(f, 'opp', phys))})`);
      else if (phys.length === 1) parts.push(`Intimidate from ${me(intim).species} against physical ${f.opp[phys[0]].species}`);
    }
    const wx = pick.lead.find((i) => me(i).weather);
    if (wx !== undefined) parts.push(`${me(wx).species} sets ${me(wx).weather} with ${me(wx).ability}${me(wx).mega ? ' once it Mega Evolves' : ''}`);
  }
  // speed
  if (!oppTR) {
    const maxOpp = Math.max(...main.lead.map((j) => f.opp[j].effSpeed));
    const fast = [...pick.lead].sort((a, b) => me(b).effSpeed - me(a).effSpeed)[0];
    if (fast !== undefined && me(fast).effSpeed > maxOpp) {
      parts.push(`${me(fast).species} outspeeds ${main.lead.length > 1 ? 'both their likely leads' : `their likely lead ${f.opp[main.lead[0]].species}`} (${me(fast).effSpeed} vs ${maxOpp} Speed${me(fast).itemId === 'choicescarf' ? ' with Choice Scarf' : ''}${oppTW ? ', before their Tailwind' : ''})`);
    }
  } else {
    const slow = pick.lead.filter((i) => main.lead.every((j) => me(i).effSpeed < f.opp[j].effSpeed));
    if (slow.length) parts.push(`${me(slow[0]).species} is slower than both their leads, so it moves first under their Trick Room`);
  }
  // resistances
  outer: for (const i of pick.lead) for (const j of main.lead) {
    const r = f.myResists[i][j];
    if (r.all && r.types.length) {
      const immune = r.mults.every((m: number) => m === 0);
      parts.push(`${me(i).species} ${immune ? 'is immune to' : 'resists'} ${r.types.length === 1 ? `${f.opp[j].species}'s ${r.types[0]} attacks` : `both of ${f.opp[j].species}'s attacking types (${r.types.join(', ')})`}`);
      break outer;
    }
  }
  // super-effective hit
  let best: { i: number; j: number; d: any } | null = null;
  for (const i of pick.lead) for (const j of main.lead) { const d = f.myDmg[i][j]; if (d.move && d.mult >= 2 && (!best || d.pct > best.d.pct)) best = { i, j, d }; }
  if (best) parts.push(`${me(best.i).species}'s ${best.d.move} is super effective on ${f.opp[best.j].species}`);
  // measured spread across their leads
  const rated = pick.vsOpp.filter((v) => v.winRate !== null && v.completed > 0);
  if (rated.length > 1) {
    const hi = rated.reduce((a, b) => (b.winRate! > a.winRate! ? b : a));
    const lo = rated.reduce((a, b) => (b.winRate! < a.winRate! ? b : a));
    parts.push(`simulated best vs ${joinNames(hi.oppLeadSpecies)} (${pctS(hi.winRate)}), worst vs ${joinNames(lo.oppLeadSpecies)} (${pctS(lo.winRate)})`);
  } else if (rated.length === 1) parts.push(`simulated ${pctS(rated[0].winRate)} vs ${joinNames(rated[0].oppLeadSpecies)}`);
  if (pick.back.length) parts.push(`back: ${joinNames(names(f, 'mine', pick.back))}`);
  return parts.slice(0, 5).join('; ');
}

// ------------------------------------------------------------------ orchestration
interface Agg { n: number; completed: number; wins: number; ties: number; losses: number; truncated: number; errors: number; out: Map<number, number> }
const newAgg = (): Agg => ({ n: 0, completed: 0, wins: 0, ties: 0, losses: 0, truncated: 0, errors: 0, out: new Map() });

function combinedRate(aggs: Agg[], opp: OppOption[]): { p: number | null; ci: Ci } {
  let wsum = 0;
  for (let o = 0; o < opp.length; o++) if (aggs[o].completed) wsum += opp[o].weight;
  if (!wsum) return { p: null, ci: { low: null, high: null, conf: 0.95 } };
  let p = 0, v = 0;
  for (let o = 0; o < opp.length; o++) {
    const a = aggs[o];
    if (!a.completed) continue;
    const w = opp[o].weight / wsum;
    const k = a.wins + 0.5 * a.ties;
    p += w * (k / a.completed);
    const pt = (k + 2) / (a.completed + 4); // Agresti–Coull adjusted, so 0/n and n/n still get a width
    v += (w * w * pt * (1 - pt)) / a.completed;
  }
  const half = Z95 * Math.sqrt(v);
  return { p, ci: { low: Math.max(0, p - half), high: Math.min(1, p + half), conf: 0.95 } };
}

function pairedDiff(a: Map<number, number>, b: Map<number, number>) {
  const d: number[] = [];
  for (const [k, x] of a) { const y = b.get(k); if (y !== undefined) d.push(x - y); }
  const n = d.length;
  if (n < 2) return { n, mean: null, low: null, high: null };
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const varr = d.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (n - 1);
  const half = Z95 * Math.sqrt(varr / n);
  return { n, mean, low: mean - half, high: mean + half };
}

export async function teamPreview(opts: TeamPreviewOptions): Promise<TeamPreviewResult> {
  const t0 = Date.now();
  const reg = getPreviewRegulation(opts.regulationId);
  const mode: PreviewMode = opts.mode === 'thorough' ? 'thorough' : 'quick';
  const budget: PreviewBudget = { ...PREVIEW_BUDGETS[mode], ...(opts.settings || {}) };
  const doubles = reg.gameType === 'doubles';
  const nActive = doubles ? 2 : 1;
  const bringSize = reg.bringSize ?? (doubles ? 4 : 3);
  const base = (Number(opts.seed) >>> 0) || 20261216;
  const warnings: string[] = [];
  const assumptions: string[] = [
    'Win rates are measured: full Showdown battles played out by the balanced policy on both sides; ties count as half a win; battles that hit the turn cap are not counted as wins or losses.',
    'Common random numbers: every one of your candidates faces the same opponent options with the same battle seeds.',
    opts.oppHypotheses && opts.oppHypotheses.length
      ? `Opponent sets: ${opts.oppHypotheses.length} weighted hypotheses sampled per battle.`
      : 'Opponent sets are used as given (usually usage-based guesses); their real sets may differ.',
    'Which 4 the opponent brings and leads with is unknown: their likely options and weights are estimated from type matchups, speed and lead tools (Fake Out, Intimidate, Tailwind, Trick Room, weather, redirection)' + (opts.oppUsage ? ' plus the usage data supplied' : '') + ' — those weights are heuristic, the per-option win rates are simulated.',
    'Candidates were pre-screened by a cheap matchup heuristic; only the screened ones were simulated.',
  ];
  const isCancelled = () => !!(opts.signal && opts.signal.aborted) || !!(opts.cancelled && opts.cancelled());
  if (!opts.mySets || opts.mySets.length < bringSize) throw Object.assign(new Error(`You need at least ${bringSize} Pokémon for ${reg.name}.`), { status: 400 });
  if (!opts.oppSets || opts.oppSets.length < nActive) throw Object.assign(new Error('The opponent team is missing.'), { status: 400 });

  const progress = (p: Omit<PreviewProgress, 'elapsedMs' | 'etaMs' | 'simsPerSec'>, simsDone: number, simStart: number) => {
    if (!opts.onProgress) return;
    const el = Date.now() - t0;
    const rate = measureSimsPerSec(simsDone, Date.now() - simStart);
    try { opts.onProgress({ ...p, elapsedMs: el, simsPerSec: rate, etaMs: rate ? Math.round(((p.planned - p.done) / rate) * 1000) : null }); } catch { /* UI errors never stop the run */ }
  };

  // 1) facts (worker: dex data)
  progress({ phase: 'facts', done: 0, planned: 0, round: 0, rounds: budget.rounds.length }, 0, t0);
  const facts: PreviewFacts = opts.facts || await opts.runBatch({ op: 'facts', regulationId: reg.id, mySets: opts.mySets, oppSets: opts.oppSets });
  facts.bringSize = Math.min(bringSize, facts.mine.length); facts.nActive = nActive;

  // 2) candidates
  const opp = opponentOptions(facts, budget.oppK, opts.oppUsage);
  const scored = scoreCombos(facts, opp);
  let plannedCombo: Combo | null = null;
  let plannedError: string | null = null;
  if (opts.plan && opts.plan.lead && opts.plan.lead.length) {
    const L = resolveSpecies(opts.mySets, opts.plan.lead);
    const B = resolveSpecies(opts.mySets, opts.plan.bring || []);
    if (L.missing.length) plannedError = `Planned lead not on your team: ${L.missing.join(', ')}`;
    else if (L.indices.length !== nActive) plannedError = `A lead in ${reg.name} is ${nActive} Pokémon; the plan names ${L.indices.length}.`;
    else {
      const wantBring = [...new Set([...L.indices, ...B.indices])];
      if (B.missing.length) warnings.push(`Planned bring not on your team (ignored): ${B.missing.join(', ')}`);
      if (wantBring.length > bringSize) plannedError = `The plan brings ${wantBring.length} Pokémon; ${reg.name} allows ${bringSize}.`;
      else {
        const leadKey = [...L.indices].sort().join(',');
        const match = scored.find((c) => [...c.lead].sort().join(',') === leadKey && wantBring.every((x) => c.bring.includes(x)));
        if (match) plannedCombo = { ...match, lead: [...L.indices], back: match.bring.filter((x) => !L.indices.includes(x)), planned: true };
        else plannedError = 'No legal bring matches the plan.';
      }
    }
    if (plannedError) warnings.push(plannedError);
  }
  const combos = selectCombos(scored, Math.min(budget.combos, scored.length), facts, { planned: plannedCombo, coverage: budget.coverage });
  const plannedIdx = plannedCombo ? combos.findIndex((c) => c.planned) : -1;
  const alive = aliveSchedule(combos.length, budget);
  const plannedTotal = plannedSimulations(mode, combos.length, opp.length, budget);

  // states: one per (combo, opponent option); bring order = leads first
  const states: any[][] = combos.map((c) => opp.map((o) => createState(reg, opts.mySets, opts.oppSets, [...c.lead, ...c.back], [...o.lead, ...o.back],
    Array.from({ length: nActive }, (_, k) => k), Array.from({ length: nActive }, (_, k) => k))));
  const hyps = (opts.oppHypotheses || []).filter((h) => h && h.sets && (h.weight || 0) > 0);
  // opponent hypotheses re-keyed by brought position per opponent option
  const p2ByOpt: Array<Array<Record<number, any>>> = opp.map((o) => hyps.map((h) => {
    const m: Record<number, any> = {};
    [...o.lead, ...o.back].forEach((ti, pos) => { if (h.sets[ti]) m[pos] = h.sets[ti]; });
    return m;
  }));

  const aggs: Agg[][] = combos.map(() => opp.map(() => newAgg()));
  let simsDone = 0, totalErrors = 0;
  const lastErrors: string[] = [];
  const simStart = Date.now();
  let cancelled = false;
  const live = new Set(combos.map((_, i) => i));
  const seedsRun = combos.map(() => 0);
  const batchSize = Math.max(1, opts.batchSize || 8);
  const concurrency = Math.max(1, opts.concurrency || 4);
  let prevR = 0;

  for (let round = 0; round < budget.rounds.length && !cancelled; round++) {
    const r1 = budget.rounds[round];
    // build items for this round, grouped by state so each batch reuses the cached battle
    type Item = { c: number; o: number; r: number; seed: number };
    const groups: Item[][] = [];
    for (const c of [...live].sort((a, b) => a - b)) for (let o = 0; o < opp.length; o++) {
      let g: Item[] = [];
      for (let r = prevR; r < r1; r++) {
        g.push({ c, o, r, seed: previewSeed(base, o, r) });
        if (g.length >= batchSize) { groups.push(g); g = []; }
      }
      if (g.length) groups.push(g);
    }
    let next = 0;
    const worker = async () => {
      while (next < groups.length) {
        if (isCancelled()) { cancelled = true; return; }
        const g = groups[next++];
        const { c, o } = g[0];
        const hList = p2ByOpt[o];
        const body = {
          op: 'rollouts', states: [states[c][o]], p2SetsList: hList, maxTurns: opts.maxTurns || 40, p1Policy: 'balanced', p2Policy: 'balanced',
          items: g.map((it) => ({ key: `${it.c}:${it.o}:${it.r}`, s: 0, seed: it.seed, h: hList.length ? pickHyp(hyps, it.seed) : null })),
        };
        let res: any;
        try { res = await opts.runBatch(body); } catch (e: any) {
          res = { results: g.map((it) => ({ key: `${it.c}:${it.o}:${it.r}`, error: e?.message || String(e), completed: false })) };
        }
        const list: any[] = Array.isArray(res) ? res : res?.results || [];
        for (const x of list) {
          const [cs, os, rs] = String(x.key).split(':').map(Number);
          const a = aggs[cs]?.[os];
          if (!a) continue;
          a.n++; simsDone++;
          if (x.error) { a.errors++; totalErrors++; if (lastErrors.length < 3) lastErrors.push(x.error); continue; }
          if (!x.completed) { a.truncated++; continue; }
          a.completed++;
          const v = x.winner === 'p1' ? 1 : x.winner === 'tie' ? 0.5 : 0;
          if (v === 1) a.wins++; else if (v === 0.5) a.ties++; else a.losses++;
          a.out.set(os * 100000 + rs, v);
        }
        progress({ phase: 'simulating', done: simsDone, planned: plannedTotal, round: round + 1, rounds: budget.rounds.length }, simsDone, simStart);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, groups.length || 1) }, worker));
    if (cancelled) break;
    for (const c of live) seedsRun[c] = r1;
    prevR = r1;
    // successive halving: keep the best `alive[round+1]` by measured win rate (planned lead always kept)
    if (round + 1 < budget.rounds.length) {
      const keepN = alive[round + 1];
      const ranked = [...live].sort((a, b) => (combinedRate(aggs[b], opp).p ?? -1) - (combinedRate(aggs[a], opp).p ?? -1));
      const keep = new Set<number>();
      if (plannedIdx >= 0 && live.has(plannedIdx)) keep.add(plannedIdx);
      for (const c of ranked) { if (keep.size >= keepN) break; keep.add(c); }
      for (const c of [...live]) if (!keep.has(c)) live.delete(c);
    }
  }

  // 3) aggregate
  const oppLeadSpecies = (o: OppOption) => names(facts, 'opp', o.lead);
  const picks: PreviewPick[] = combos.map((c, ci) => {
    const a = aggs[ci];
    const { p, ci: ci95 } = combinedRate(a, opp);
    const sum = (k: keyof Agg) => a.reduce((s, x) => s + (x[k] as number), 0);
    const vsOpp: VsOpp[] = opp.map((o, oi) => {
      const x = a[oi];
      const k = x.wins + 0.5 * x.ties;
      return { oppLead: o.lead, oppBring: o.bring, oppLeadSpecies: oppLeadSpecies(o), weight: o.weight, winRate: x.completed ? k / x.completed : null, ci95: wilson(k, x.completed), completed: x.completed, simulations: x.n, wins: x.wins, ties: x.ties, losses: x.losses };
    });
    return {
      rank: null as number | null, bring: [...c.lead, ...c.back], lead: c.lead, back: c.back,
      bringSpecies: names(facts, 'mine', [...c.lead, ...c.back]), leadSpecies: names(facts, 'mine', c.lead), backSpecies: names(facts, 'mine', c.back),
      winRate: p, ci95: ci95.low === null || ci95.high === null ? null : { low: ci95.low, high: ci95.high, conf: 0.95 }, completed: sum('completed'), simulations: sum('n'), wins: sum('wins'), ties: sum('ties'), losses: sum('losses'), truncated: sum('truncated'), errors: sum('errors'),
      seedsPerOpponent: seedsRun[ci], eliminated: !cancelled && !live.has(ci), planned: ci === plannedIdx, heuristicScore: Math.round(c.score * 1000) / 1000,
      vsOpp, pairedVsTop: null, reason: '',
    };
  });
  // full-budget survivors first, then eliminated ones; each group by measured win rate
  const order = picks.map((_, i) => i).filter((i) => picks[i].completed > 0)
    .sort((x, y) => (Number(picks[x].eliminated) - Number(picks[y].eliminated)) || (picks[y].seedsPerOpponent - picks[x].seedsPerOpponent) || ((picks[y].winRate ?? -1) - (picks[x].winRate ?? -1)));
  const ranking = order.map((i, r) => ({ ...picks[i], rank: r + 1 }));
  const outOf = (i: number) => ranking.find((p) => p.bring.join() === picks[i].bring.join() && p.lead.join() === picks[i].lead.join());
  const topIdx = order[0];
  for (const p of ranking) {
    const ci = picks.indexOf(picks.find((q) => q.bring.join() === p.bring.join() && q.lead.join() === p.lead.join())!);
    if (topIdx !== undefined && ci !== topIdx) {
      const a = new Map<number, number>(), b = new Map<number, number>();
      aggs[ci].forEach((x) => x.out.forEach((v, k) => a.set(k, v)));
      aggs[topIdx].forEach((x) => x.out.forEach((v, k) => b.set(k, v)));
      p.pairedVsTop = pairedDiff(a, b);
    }
    p.reason = buildReason(facts, p, opp);
  }
  const top = ranking[0] || null;
  const feared: FearedLead[] = top
    ? top.vsOpp.filter((v) => v.winRate !== null).sort((a, b) => a.winRate! - b.winRate!).slice(0, 2)
      .map((v) => ({ oppLead: v.oppLead, oppLeadSpecies: v.oppLeadSpecies, oppBring: v.oppBring, weight: v.weight, winRate: v.winRate, completed: v.completed }))
    : [];
  let planned: PreviewPick | null = null;
  if (!plannedError && plannedIdx >= 0) {
    const pr = outOf(plannedIdx);
    planned = pr || { ...picks[plannedIdx], reason: buildReason(facts, picks[plannedIdx], opp) };
  }
  const tot = { simulations: 0, completed: 0, truncated: 0, errors: 0 };
  for (const p of picks) { tot.simulations += p.simulations; tot.completed += p.completed; tot.truncated += p.truncated; tot.errors += p.errors; }
  if (totalErrors) warnings.push(`${totalErrors} simulations failed (${lastErrors.join(' | ')}); they are not counted.`);
  if (tot.truncated) warnings.push(`${tot.truncated} battles hit the ${opts.maxTurns || 40}-turn cap and were not counted.`);
  if (cancelled) warnings.push('Cancelled: these are partial results from the simulations finished so far.');
  if (!top) warnings.push('No simulated battle completed, so there is no recommendation.');
  const elapsedMs = Date.now() - t0;
  progress({ phase: 'done', done: simsDone, planned: plannedTotal, round: budget.rounds.length, rounds: budget.rounds.length }, simsDone, simStart);
  return {
    status: cancelled ? 'cancelled' : 'completed', partial: cancelled, mode, regulationId: reg.id, gameType: reg.gameType, bringSize, nActive,
    top, alternatives: ranking.slice(1, 3), ranking, ranked: ranking, feared, planned, plannedError,
    totalSimulations: tot.simulations, elapsedMs,
    opponentNote: hyps.length ? `${hyps.length} weighted set guesses per opponent Pokémon` : `their likely leads: ${opp.map((o) => joinNames(names(facts, 'opp', o.lead))).join(' / ')} (estimated)`,
    opponentOptions: opp.map((o) => ({ ...o, leadSpecies: names(facts, 'opp', o.lead), bringSpecies: names(facts, 'opp', o.bring) })),
    totals: { ...tot, plannedSimulations: plannedTotal, elapsedMs, simsPerSec: measureSimsPerSec(simsDone, Date.now() - simStart), combosConsidered: scored.length, combosSimulated: combos.length },
    assumptions, warnings,
  };
}

// ------------------------------------------------------------------ worker-pool adapter
/**
 * runBatch for the existing analysis WorkerPool (sim/pool.js): rollouts use the pool's normal 'task' protocol
 * (workerCore.runBatch with ctx = one state), so they run in parallel on every worker with no new worker route;
 * each (combo, opponent option) state gets its own job id so workers keep its battle cached across batches.
 * Facts (op 'facts') go to `facts(body)`, e.g. the API worker's '/simulate/preview-batch' route.
 * Call dispose() when the run ends to drop the cached contexts from the workers.
 */
export function makePoolRunBatch(pool: { submit: (jobId: string, ctx: any, payload: any) => Promise<any>; cancel?: (jobId: string) => void },
  facts: (body: any) => Promise<any>, runId: string = `preview-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`) {
  const ids = new WeakMap<object, string>();
  const used = new Set<string>();
  let n = 0;
  const runBatch = async (body: any) => {
    if (body.op === 'facts') return facts(body);
    const state = body.states[0];
    if (body.states.length !== 1 || body.items.some((it: any) => it.s !== 0)) throw new Error('makePoolRunBatch expects one state per batch');
    let jobId = ids.get(state);
    if (!jobId) { jobId = `${runId}-${n++}`; ids.set(state, jobId); used.add(jobId); }
    const list: any[] = body.p2SetsList || [];
    const ctx = { state, hypotheses: list.length ? list.map((p: any) => ({ p2Sets: p })) : [{ p2Sets: {} }], maxTurns: body.maxTurns || 40, p1Policy: body.p1Policy || 'balanced', p2Policy: body.p2Policy || 'balanced', p2FullInfo: true };
    const out: any[] = await pool.submit(jobId, ctx, { items: body.items.map((it: any, i: number) => ({ i, seed: it.seed, h: it.h ?? 0 })) });
    return { results: out.map((r: any) => ({ key: body.items[r.i].key, seed: r.seed, completed: !!r.completed && !r.error, winner: r.winner ?? null, turns: r.turns, ms: r.ms, error: r.error })) };
  };
  const dispose = () => { for (const id of used) pool.cancel?.(id); used.clear(); };
  return { runBatch, dispose };
}
