import type { Beliefs } from '../types';
import { pct } from '../lib/util';
import { Sprite } from './ui';

const STATUS_CLS: Record<string, string> = {
  CONFIRMED: 'bg-emerald-600/40 text-emerald-200',
  INFERRED: 'bg-sky-600/40 text-sky-200',
  UNKNOWN: 'bg-slate-600/40 text-slate-300',
};

export function BeliefPanel({ beliefs, compact = false }: { beliefs: Beliefs | undefined; compact?: boolean }) {
  if (!beliefs) return <p className="text-xs text-slate-400">Loading opponent model…</p>;
  const u = beliefs.usage;
  return (
    <div className="space-y-2">
      <div className="text-[11px] text-slate-400">
        {u.available ? (<>{u.kind === 'replays' ? (<>Usage: <b>{u.source}</b> — {u.replays} replays, {u.teamSheets} team sheets{u.dateRange ? `, ${Array.isArray(u.dateRange) ? u.dateRange.map((d: string) => String(d).slice(0, 10)).join(' to ') : u.dateRange}` : ''}{u.ratingCutoff ? `, rating ≥ ${typeof u.ratingCutoff === 'object' ? Object.values(u.ratingCutoff).join('/') : u.ratingCutoff}` : ''}{u.bundledSnapshot ? ' · bundled snapshot' : ''}
          {u.spreadNote && <div className="text-slate-400">{u.spreadNote}</div>}</>) : (<>Usage: <a className="text-sky-300 underline" href={u.sourceUrl} target="_blank" rel="noreferrer">{u.file}</a> ({u.month}{u.battles ? `, ${u.battles.toLocaleString()} battles` : ''}){u.bundledSnapshot ? ' · bundled snapshot' : ''}</>)}
          {u.isFallback && <div className="text-amber-300">⚠ {u.fallbackNote}</div>}</>) : <span className="text-amber-300">⚠ {u.reason}</span>}
      </div>
      {beliefs.pokemon.map(p => (
        <details key={p.index} className="rounded-lg border border-ink-600 bg-ink-900 p-2" open={!compact}>
          <summary className="flex cursor-pointer items-center gap-2">
            <Sprite species={p.species} size={32} />
            <span className="font-display font-bold">{p.species}</span>
            {p.usage !== null && <span className="text-[11px] text-slate-400">{p.usage}% usage</span>}
            <span className={`chip ml-auto ${p.source === 'full-sets' ? 'bg-cyan-700/40' : p.source === 'smogon-usage' ? 'bg-sky-700/40' : p.source === 'confirmed' ? 'bg-emerald-700/40' : 'bg-amber-700/40'}`}>{({ 'full-sets': 'team sheet', 'smogon-usage': 'usage stats', confirmed: 'confirmed' } as Record<string, string>)[p.source] || p.source}</span>
          </summary>
          <table className="mt-2 w-full text-xs">
            <tbody>
              {p.panel.map((r, i) => (
                <tr key={i} className="border-t border-ink-700">
                  <td className="py-0.5 pr-2 text-slate-400">{r.field}</td>
                  <td className="py-0.5"><span className={`chip ${STATUS_CLS[r.status]}`}>{r.status}</span></td>
                  <td className="py-0.5 pl-2">{r.value ?? '—'}{r.p !== undefined && <span className="text-slate-400"> ({pct(r.p, 0)})</span>}
                    {r.alternatives && r.alternatives.length > 0 && <div className="text-[10px] text-slate-500">also {r.alternatives.map(a => `${a.value} ${pct(a.p, 0)}`).join(', ')}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!compact && (
            <details className="mt-1 text-[11px]">
              <summary className="cursor-pointer text-slate-400">Top candidate sets ({p.candidateCount})</summary>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                {p.candidates.map((c, i) => <li key={i}><b>{pct(c.weight, 1)}</b> {c.label} · {Object.entries(c.set.sp).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' / ')}</li>)}
              </ol>
            </details>
          )}
          {p.notes.length > 0 && <ul className="mt-1 text-[10px] text-slate-500">{p.notes.map(n => <li key={n}>• {n}</li>)}</ul>}
        </details>
      ))}
    </div>
  );
}
