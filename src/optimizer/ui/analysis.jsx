import React, { useState } from 'react';
import { pct, STAT_LABEL } from './api.js';
import { Card, Sprite, TypeBadge } from './ui.jsx';

const ratingColor = (r) => ({ Favorable: 'text-emerald-600', Even: 'text-amber-600', Unfavorable: 'text-rose-600', Dangerous: 'text-rose-700' }[r] || 'text-lav-700');

export function AnalysisPanel({ a }) {
  const [open, setOpen] = useState(null);
  const tc = a.type_chart || {};
  const cell = (n, kind) => (n ? <span className={kind === 'weak' ? 'text-rose-600 font-bold' : kind === 'resist' ? 'text-emerald-600 font-bold' : 'text-sky-600 font-bold'}>{n}</span> : <span className="text-lav-200">0</span>);
  const tools = Object.entries(a.doubles_tools || {});
  const bal = a.physical_special_balance || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title="Team score">
          <div className="text-5xl font-black text-fuchsia-600">{a.score}<span className="text-2xl text-lav-400">/100</span></div>
          <div className="text-[11px] text-lav-600 mt-1">{a.score_note}</div>
          <div className="mt-3 space-y-1">
            {(a.score_breakdown || []).map((b) => (
              <div key={b.label} className="flex justify-between gap-2 text-xs">
                <span><b>{b.label}</b> <span className="text-lav-600">{b.detail}</span></span>
                <span className={`font-mono font-bold shrink-0 ${b.label === 'Base' ? '' : b.points >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{b.label === 'Base' ? b.points : (b.points >= 0 ? '+' : '') + b.points}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Needs attention" className="!border-amber-200">
          {(a.missing || []).length ? a.missing.map((m) => <div key={m} className="text-sm mb-1">• {m}</div>) : <div className="text-sm text-lav-500">Nothing major.</div>}
        </Card>
        <Card title="Strengths" className="!border-emerald-200">
          {(a.strengths || []).length ? a.strengths.map((m) => <div key={m} className="text-sm mb-1">• {m}</div>) : <div className="text-sm text-lav-500">None stand out yet.</div>}
        </Card>
      </div>

      {(a.warnings || []).length > 0 && (
        <Card title="Legality and set problems" className="!border-rose-200">
          {a.warnings.map((w, i) => <div key={i} className={`text-sm mb-1 ${w.level === 'error' ? 'text-rose-600' : w.level === 'warn' ? 'text-amber-600' : 'text-lav-600'}`}>{w.level === 'error' ? '✕' : w.level === 'warn' ? '!' : 'i'} {w.text}</div>)}
        </Card>
      )}

      <Card title="Your Pokémon">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {(a.members || []).map((m) => (
            <div key={m.species} className="p-3 rounded-2xl bg-lav-50 text-xs space-y-1.5">
              <div className="flex items-center gap-2">
                <Sprite species={m.species} size={44} />
                <div className="min-w-0"><div className="font-bold text-sm">{m.species}</div><div className="flex gap-1">{(m.types || []).map((t) => <TypeBadge key={t} type={t} small />)}</div></div>
              </div>
              <div className="text-lav-600">{m.item || 'No item'} · {m.ability || 'No ability'} · {m.nature}</div>
              <div className="font-mono">{['hp', 'atk', 'def', 'spa', 'spd', 'spe'].map((k) => `${m.stats?.[k]} ${STAT_LABEL[k]}`).join(' / ')}</div>
              <div>{(m.roles || []).map((r) => <div key={r.role}><b>{r.role}</b> <span className="text-lav-600">({r.reason})</span></div>)}</div>
              {(m.weak_to || []).length > 0 && <div><span className="text-rose-600 font-semibold">Weak:</span> {m.weak_to.map((t) => ((m.quad_weak_to || []).includes(t) ? `${t} (4×)` : t)).join(', ')}</div>}
              {(m.immune_to || []).length > 0 && <div><span className="text-sky-600 font-semibold">Immune:</span> {m.immune_to.join(', ')}</div>}
              {(m.resists || []).length > 0 && <div><span className="text-emerald-600 font-semibold">Resists:</span> {m.resists.join(', ')}</div>}
            </div>
          ))}
        </div>
      </Card>

      <Card title="Top meta threats" right={<span className="text-[11px] text-lav-500">Damage = estimated % of HP (no crits, most used sets). Tap for details.</span>}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(a.meta_matchups || []).map((t, idx) => (
            <div key={t.threat} className="p-3 rounded-2xl bg-lav-50 text-xs">
              <button className="w-full flex items-center gap-2 text-left" onClick={() => setOpen(open === idx ? null : idx)}>
                <Sprite species={t.threat} size={48} />
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-sm">{t.threat} <span className="font-normal text-lav-500">{pct(t.usage_pct)} usage · {t.speed} Spe</span></div>
                  <div className="flex gap-1 mt-0.5">{(t.types || []).map((x) => <TypeBadge key={x} type={x} small />)}</div>
                </div>
                <div className={`font-bold ${ratingColor(t.rating)}`}>{t.rating}<div className="text-[10px] font-normal text-lav-500 text-right">{t.score}/100</div></div>
              </button>
              <ul className="mt-2 space-y-0.5 text-lav-700">{(t.reasons || []).map((r, i) => <li key={i}>• {r}</li>)}</ul>
              {open === idx && (
                <div className="mt-2 space-y-2 border-t border-lav-200 pt-2">
                  {t.set && <div><b>Most used set:</b> {t.set.item || 'No item'} · {t.set.ability} · {t.set.nature} · {(t.set.moves || []).join(', ')}</div>}
                  <div className="flex flex-wrap gap-1">
                    {(t.common?.moves || []).map((m) => <span key={m.id} className="px-1.5 py-0.5 rounded bg-white">{m.name} {pct(m.pct)}</span>)}
                    {(t.common?.items || []).map((m) => <span key={m.id} className="px-1.5 py-0.5 rounded bg-amber-50">{m.name} {pct(m.pct)}</span>)}
                    {(t.common?.abilities || []).map((m) => <span key={m.id} className="px-1.5 py-0.5 rounded bg-sky-50">{m.name} {pct(m.pct)}</span>)}
                  </div>
                  <div>
                    <div className="font-semibold text-emerald-700">Your best hits on it</div>
                    {(t.your_best_attacks || []).map((x) => <div key={x.species}>{x.species} {x.move}: <b>{x.min}–{x.max}%</b> ({x.ko}){x.outspeeds ? ', moves first' : ''}</div>)}
                  </div>
                  <div>
                    <div className="font-semibold text-rose-600">Its best hits on you</div>
                    {(t.its_best_attacks || []).map((x) => <div key={x.species}>{t.threat} {x.move} → {x.species}: <b>{x.min}–{x.max}%</b> ({x.ko}){x.outspeeds ? ', it moves first' : ''}</div>)}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card title="Defensive type chart" right={<span className="text-[11px] text-lav-500">Meta use = share of top-40 meta carrying that attack type</span>}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-lav-500 text-left"><th className="py-1">Attack</th><th>Weak</th><th>Resist</th><th>Immune</th><th>Meta use</th><th>Weak Pokémon</th></tr></thead>
              <tbody>
                {Object.keys(tc).map((t) => {
                  const r = tc[t];
                  const bad = r.weak_count >= 3 || (r.weak_count >= 2 && !r.resist_count && !r.immune_count);
                  return (
                    <tr key={t} className={`border-t border-lav-100 ${bad ? 'bg-rose-50' : ''}`}>
                      <td className="py-1"><TypeBadge type={t} small /></td>
                      <td>{cell(r.weak_count, 'weak')}</td><td>{cell(r.resist_count, 'resist')}</td><td>{cell(r.immune_count, 'immune')}</td>
                      <td className="text-lav-600">{r.meta_pressure_pct}%</td>
                      <td className="text-lav-600">{(r.weak || []).map((w) => ((r.quad || []).includes(w) ? `${w} (4×)` : w)).join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Offensive coverage" right={<span className="text-[11px] text-lav-500">{18 - (a.uncovered_types || []).length}/18 types hit super-effectively</span>}>
          <div className="space-y-1 text-xs">
            {Object.entries(a.offensive_coverage || {}).map(([t, c]) => (
              <div key={t} className="flex gap-2 items-start border-t border-lav-100 pt-1">
                <div className="w-20 shrink-0"><TypeBadge type={t} small /></div>
                <div className={c.hits.length ? '' : 'text-rose-600 font-semibold'}>
                  {c.hits.length ? c.hits.map((h, i) => <span key={i}>{i ? ', ' : ''}{h.species} <span className="text-lav-500">({h.move}{h.stab ? ', STAB' : ''})</span></span>) : 'Nothing hits this super-effectively'}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card title="Speed tiers" right={<span className="text-[11px] text-lav-500">Level 50, Choice Scarf included</span>}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-lav-500 text-left"><th className="py-1">Pokémon</th><th>Speed</th><th>Tailwind</th><th>Outspeeds meta</th><th>Priority</th></tr></thead>
              <tbody>
                {(a.speed_tiers || []).map((s) => (
                  <tr key={s.species} className="border-t border-lav-100">
                    <td className="py-1 font-semibold">{s.species}<div className="font-normal text-[10px] text-lav-500">{s.nature}, {s.speed_sp} Spe pts{s.item ? ', ' + s.item : ''}</div></td>
                    <td className="font-mono font-bold">{s.effective_speed}</td><td className="font-mono">{s.tailwind_speed}</td>
                    <td>{s.outspeeds_meta_pct}%{(s.outsped_by || []).length ? <div className="text-[10px] text-lav-500">Slower than {s.outsped_by.slice(0, 3).join(', ')}</div> : null}</td>
                    <td>{(s.priority_moves || []).join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 text-[11px] text-lav-600"><b>Fastest common meta sets:</b> {(a.speed_benchmarks || []).slice(0, 10).map((b) => `${b.species} ${b.speed}`).join(' · ')}</div>
        </Card>
        <Card title={a.is_doubles ? 'Doubles toolkit' : 'Team toolkit'}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
            {tools.map(([k, v]) => (
              <div key={k} className="border-t border-lav-100 pt-1">
                <span className={`font-semibold ${v.length ? '' : 'text-lav-400'}`}>{k}</span>
                <div className="text-lav-600">{v.length ? v.join(', ') : 'none'}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 text-xs"><b>Balance:</b> {bal.physical} physical · {bal.special} special · {bal.mixed_or_support} support</div>
        </Card>
      </div>
      {a.usage_source?.file && <div className="text-[10px] text-lav-500">Usage data: Smogon {a.usage_source.month} {a.usage_source.file}</div>}
    </div>
  );
}
