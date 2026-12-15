import { useEffect, useState } from 'react';
import type { ParseResponse, PokemonSet } from '../types';
import { api } from '../api';
import { ErrorBox, Sprite } from './ui';

export function SetSummary({ s, errors }: { s: PokemonSet; errors?: string[] }) {
  const sp = Object.entries(s.sp || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' / ');
  return (
    <div className={`flex gap-2 rounded-lg border p-2 text-xs ${errors?.length ? 'border-rose-500/60' : 'border-ink-600'} bg-ink-900`}>
      <Sprite species={s.species} size={48} />
      <div className="min-w-0">
        <div className="font-display text-sm font-bold">{s.name ? `${s.name} (${s.species})` : s.species}{s.item ? <span className="text-slate-400"> @ {s.item}</span> : null}</div>
        <div className="text-slate-400">{s.ability} · {s.nature || 'no nature'} · {sp || 'no Stat Points'}</div>
        <div className="text-slate-300">{s.moves.join(' · ')}</div>
        {errors?.map(e => <div key={e} className="text-rose-300">✖ {e}</div>)}
      </div>
    </div>
  );
}

/** Paste a Showdown team, parse + validate against the regulation. */
export function TeamImport({ regulationId, label, onParsed, initialText = '', allowIllegal = false, autoImport = false }: { regulationId: string; label: string; onParsed: (r: ParseResponse, text: string) => void; initialText?: string; allowIllegal?: boolean; autoImport?: boolean }) {
  const [text, setText] = useState(initialText);
  const [res, setRes] = useState<ParseResponse | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const id = `ti-${label.replace(/\W/g, '')}`;
  const go = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.parseTeam(text, regulationId); setRes(r); onParsed(r, text); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  useEffect(() => { if (autoImport && text.trim()) go(); }, []); // eslint-disable-line
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="label">{label} — Showdown format (EVs line = Champions Stat Points)</label>
      <textarea id={id} className="input h-40 font-mono text-xs" value={text} onChange={e => setText(e.target.value)} placeholder={'Incineroar @ Sitrus Berry\nAbility: Intimidate\nEVs: 32 HP / 2 Def / 32 SpD\nCareful Nature\n- Fake Out\n- Flare Blitz\n- Parting Shot\n- Protect'} />
      <button className="btn" onClick={go} disabled={busy || !text.trim()}>Import &amp; validate</button>
      <ErrorBox error={err} />
      {res && (
        <div className="space-y-1">
          {res.parseErrors.map(e => <div key={e} className="text-xs text-rose-300">✖ {e}</div>)}
          {res.warnings.map(w => <div key={w} className="text-xs text-amber-300">⚠ {w}</div>)}
          {res.validation?.teamErrors?.map(e => <div key={e} className="text-xs text-rose-300">✖ {e}</div>)}
          <div className={`text-xs font-semibold ${res.valid ? 'text-emerald-300' : allowIllegal ? 'text-amber-300' : 'text-rose-300'}`}>
            {res.valid ? `✔ Legal for ${res.regulationId}` : allowIllegal ? 'Not fully legal — allowed for opponents (their sets may be guesses)' : '✖ Not legal for this regulation'}
          </div>
          <div className="grid gap-1 md:grid-cols-2">{res.sets.map((s, i) => <SetSummary key={i} s={s} errors={res.validation?.perSet?.[i]?.errors} />)}</div>
        </div>
      )}
    </div>
  );
}
