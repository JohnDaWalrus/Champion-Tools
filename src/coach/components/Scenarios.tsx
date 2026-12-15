import type { AnalysisResult, MctsInfo, ScenarioCard, ScenarioCell, Scenarios } from '../types';
import { pct } from '../lib/util';

const ROLL_LABEL: Record<string, string> = {
  accuracy: 'hit/miss', crit: 'crits', damageRoll: 'damage rolls', secondaryEffect: 'effect chances', multiHit: 'multi-hit counts',
  fullParalysis: 'full paralysis', confusionSelfHit: 'confusion', infatuation: 'infatuation', thaw: 'thawing', sleepLength: 'sleep length',
};

function Cell({ title, c, tone, sub }: { title: string; c: ScenarioCell | null; tone: string; sub?: string | null }) {
  if (!c || c.winRate === null) {
    return (
      <div className="rounded border border-ink-700 p-1.5">
        <div className="text-[10px] uppercase tracking-wider text-slate-400">{title}</div>
        <div className="text-slate-500">not measured</div>
      </div>
    );
  }
  const a = c.afterTurn;
  return (
    <div className={`rounded border p-1.5 ${tone}`} aria-label={`${title}: ${pct(c.winRate)}`}>
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{title}</div>
      <div className="font-display text-base font-bold">{pct(c.winRate)}</div>
      {c.ci95 && <div className="text-[10px] text-slate-400">95% CI {pct(c.ci95.low, 0)}–{pct(c.ci95.high, 0)} · n={c.completed}</div>}
      {sub && <div className="text-[11px] text-slate-200">{sub}</div>}
      {a && <div className="text-[10px] text-slate-400">after this turn: dealt Σ {Math.round(a.expectedFoeDamagePct)}% · KO {pct(a.koProbability, 0)} · my HP {Math.round(a.expectedOwnHpPct)}% · lose one {pct(a.ownFaintProbability, 0)}</div>}
      {c.source && c.source !== 'forced' && <div className="text-[10px] italic text-slate-500">from {c.source}</div>}
    </div>
  );
}

function forcedText(c: ScenarioCell | null) {
  const f = c?.forcedRolls;
  if (!f) return null;
  const kinds = Object.keys(f.forced).map(k => ROLL_LABEL[k] || k);
  return kinds.length ? `forced: ${kinds.join(', ')}` : 'no luck-dependent rolls this turn';
}

export function ScenarioCard({ card, isTop, isSafest }: { card: ScenarioCard; isTop: boolean; isSafest: boolean }) {
  const o = card.opponent;
  return (
    <div className={`rounded-lg border p-2 ${isSafest ? 'border-emerald-500/60' : 'border-ink-600'}`} data-testid="scenario-card">
      <div className="mb-1 flex flex-wrap items-center gap-1">
        <span className="font-semibold">{card.label}</span>
        {isTop && <span className="chip bg-cyan-700/50 text-[10px]">highest win %</span>}
        {isSafest && <span className="chip bg-emerald-700/60 text-[10px]">safest play</span>}
        <span className="ml-auto text-[11px] text-slate-400">worst found <b className="text-rose-300">{pct(card.worstFound)}</b> · best found <b className="text-emerald-300">{pct(card.bestFound)}</b></span>
      </div>
      <div className="grid gap-1 text-xs sm:grid-cols-3">
        <Cell title="Best case (luck)" c={card.luck.best} tone="border-emerald-600/40" sub={forcedText(card.luck.best)} />
        <Cell title="Expected" c={card.expected} tone="border-cyan-600/40" sub="normal play and luck" />
        <Cell title="Worst case (luck)" c={card.luck.worst} tone="border-rose-600/40" sub={forcedText(card.luck.worst)} />
        <Cell title="Opponent's weakest reply" c={o.weakest} tone="border-emerald-600/30" sub={o.weakest?.replyLabel} />
        <Cell title="Opponent's likely reply" c={o.likely} tone="border-cyan-600/30" sub={o.likely ? `${o.likely.replyLabel} (${pct(o.likely.share ?? null, 0)} of the time)` : null} />
        <Cell title="Opponent's strongest reply" c={o.strongest} tone="border-rose-600/30" sub={o.strongest?.replyLabel} />
      </div>
      {(() => {
        const e = card.expected?.winRate, b = card.luck.best?.winRate, w = card.luck.worst?.winRate;
        const odd = e != null && ((b != null && b < e) || (w != null && w > e));
        return odd ? <div className="mt-1 text-[11px] text-amber-200" data-testid="noise-note">A best case below expected (or a worst case above it) is sampling noise: these cells use only {card.luck.best?.completed ?? '?'} battles each, and the ranges overlap. Use the Standard or Deep budget for tighter numbers.</div> : null;
      })()}
      {card.combinedWorst && card.combinedWorst.winRate !== null && (
        <div className="mt-1 text-[11px] text-rose-200">Strongest reply AND worst luck together: {pct(card.combinedWorst.winRate)} (n={card.combinedWorst.completed}{card.combinedWorst.replyLabel ? `, ${card.combinedWorst.replyLabel}` : ''})</div>
      )}
    </div>
  );
}

export function ScenarioCards({ sc }: { sc: Scenarios }) {
  if (!sc.cards.length) return null;
  const top = sc.cards.find(c => c.key === sc.highestWinRateKey);
  const safe = sc.cards.find(c => c.key === sc.safestPlayKey);
  return (
    <section aria-label="Best and worst case" className="space-y-2 rounded-lg border border-ink-600 p-2">
      <h3 className="font-display text-sm font-bold tracking-wider">BEST / EXPECTED / WORST CASE</h3>
      {top && safe && (
        <p className="text-xs">
          Highest win %: <b>{top.label}</b> ({pct(top.expected?.winRate ?? null)}).{' '}
          {sc.safestIsTop ? <span className="text-emerald-300">It is also the safest play (best worst case found: {pct(safe.worstFound)}).</span>
            : <>Safest play (best worst case): <b className="text-emerald-300">{safe.label}</b> — worst found {pct(safe.worstFound)} vs {pct(top.worstFound)}.</>}
        </p>
      )}
      <div className="grid gap-2 xl:grid-cols-2">
        {sc.cards.map(c => <ScenarioCard key={c.key} card={c} isTop={c.key === sc.highestWinRateKey} isSafest={c.key === sc.safestPlayKey} />)}
      </div>
      <ul className="list-disc pl-5 text-[11px] text-slate-400">{sc.notes.map(n => <li key={n}>{n}</li>)}</ul>
    </section>
  );
}

export function ModelCompare({ result }: { result: AnalysisResult }) {
  const models: string[] = result.settings?.opponentModels || [];
  if (models.length < 2 || result.kind === 'one-turn-heuristic') return null;
  return (
    <details className="text-xs" open>
      <summary className="cursor-pointer font-semibold">Compare across opponent models</summary>
      <div className="overflow-x-auto">
        <table className="mt-1 w-full">
          <thead><tr className="text-left text-[11px] uppercase text-slate-400"><th className="p-1">Action</th>{models.map(m => <th key={m} className="p-1">{m}</th>)}<th className="p-1">spread</th></tr></thead>
          <tbody>
            {result.candidates.map(c => {
              const rates = models.map(m => c.byModel?.[m]?.winRate ?? null);
              const best = Math.max(...rates.filter((x): x is number => x !== null));
              return (
                <tr key={c.key} className="border-t border-ink-700">
                  <td className="p-1">{c.label}</td>
                  {models.map((m, i) => <td key={m} className={`p-1 ${rates[i] === best ? 'text-emerald-300' : ''}`}>{pct(rates[i])} <span className="text-slate-500">n={c.byModel?.[m]?.completed ?? 0}</span></td>)}
                  <td className="p-1 text-slate-400">{c.modelSpread ? `${pct(c.modelSpread.min, 0)}–${pct(c.modelSpread.max, 0)}` : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-slate-400">A play that stays good against every model is robust to how the opponent actually plays.</p>
    </details>
  );
}

export function MctsSummary({ m }: { m: MctsInfo }) {
  return (
    <details className="text-xs text-slate-300">
      <summary className="cursor-pointer">Tree search: {m.iterations.toLocaleString()} iterations, reached {m.depthReached.maxTreeDepthTurns} turn(s) deep (avg {m.depthReached.avgIterationDepthTurns.toFixed(2)}, limit {m.depthReached.depthLimitTurns}), {m.depthReached.treeNodes.toLocaleString()} nodes in {m.trees} trees</summary>
      <p className="my-1 text-slate-400">{m.note}</p>
      <ol className="list-decimal pl-5">{m.root.slice(0, 10).map(r => <li key={r.key}>{r.label} — {r.visits} visits, mean {r.meanValue !== null ? r.meanValue.toFixed(2) : 'n/a'}</li>)}</ol>
      {m.errors > 0 && <p className="text-rose-300">{m.errors} iterations failed: {m.errorMessages?.join('; ')}</p>}
    </details>
  );
}
