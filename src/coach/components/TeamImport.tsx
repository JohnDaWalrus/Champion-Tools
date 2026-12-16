import { useEffect, useState } from 'react';
import type { ParseResponse, PokemonSet } from '../types';
import { api } from '../api';
import { ErrorBox, Sprite } from './ui';

export function SetSummary({ s, errors, guess, onEdit }: { s: PokemonSet; errors?: string[]; guess?: { pct: number; source: string } | null; onEdit?: () => void }) {
  const sp = Object.entries(s.sp || {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(' / ');
  return (
    <div className={`flex gap-2 rounded-lg border p-2 text-xs ${errors?.length ? 'border-rose-500/60' : 'border-ink-600'} bg-ink-900`}>
      <Sprite species={s.species} size={48} />
      <div className="min-w-0">
        <div className="font-display text-sm font-bold">{s.name ? `${s.name} (${s.species})` : s.species}{s.item ? <span className="text-slate-400"> @ {s.item}</span> : null}</div>
        <div className="text-slate-400">{s.ability} · {s.nature || 'no nature'} · {sp || 'no Stat Points'}</div>
        <div className="text-slate-300">{s.moves.join(' · ')}</div>
        {guess && <div className="mt-0.5 flex flex-wrap items-center gap-1 text-amber-300" data-testid="guessed-set">
          <span>{guess.pct > 0 ? `Guessed set (${guess.pct}% of players run this)` : `Guessed set (${guess.source})`}</span>
          {onEdit && <button type="button" className="rounded border border-amber-400/50 px-1.5 text-[11px] text-amber-200 hover:bg-amber-400/10" onClick={onEdit}>Edit</button>}
        </div>}
        {errors?.map(e => <div key={e} className="text-rose-300">✖ {e}</div>)}
      </div>
    </div>
  );
}

/** Paste a Showdown team, parse + validate against the regulation. */
export function TeamImport({ regulationId, label, onParsed, initialText = '', allowIllegal = false, autoImport = false, fillDefaults = false }: { regulationId: string; label: string; onParsed: (r: ParseResponse, text: string) => void; initialText?: string; allowIllegal?: boolean; autoImport?: boolean; fillDefaults?: boolean }) {
  const [text, setText] = useState(initialText);
  const [res, setRes] = useState<ParseResponse | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const id = `ti-${label.replace(/\W/g, '')}`;
  const go = async (t: string = text) => {
    setBusy(true); setErr(null);
    try { const r = await api.parseTeam(t, regulationId, { fillDefaults }); setRes(r); onParsed(r, t); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  // Turn guessed sets into full Showdown text in the box so each one can be edited, keeping them marked as guesses.
  const editGuesses = async () => {
    if (!res) return;
    const { text: full } = await api.exportTeam(res.sets);
    setText(full);
    setTimeout(() => { const el = document.getElementById(id) as HTMLTextAreaElement | null; el?.focus(); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 0);
  };
  useEffect(() => { if (autoImport && text.trim()) go(); }, []); // eslint-disable-line
  // check automatically shortly after a paste / typing stops, so there is no extra button to find
  const [dirty, setDirty] = useState(0);
  useEffect(() => { if (!dirty || !text.trim()) return; const t = setTimeout(() => go(), 700); return () => clearTimeout(t); }, [dirty]); // eslint-disable-line
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea id={id} className="input h-32 font-mono text-xs" value={text} onChange={e => { setText(e.target.value); setDirty(d => d + 1); }} placeholder={'Paste a full Showdown team, or just the team preview:\nAbsol / Empoleon / Rillaboom / Milotic / Garchomp / Arcanine\n\nIncineroar @ Sitrus Berry\nAbility: Intimidate\nEVs: 32 HP / 2 Def / 32 SpD\nCareful Nature\n- Fake Out\n- Flare Blitz\n- Parting Shot\n- Protect'} />
      <div className="flex items-center gap-2">
        <button className="btn" onClick={() => go()} disabled={busy || !text.trim()}>{busy ? 'Checking…' : 'Check team'}</button>
        <span className="text-[11px] text-slate-500">Showdown export or “A / B / C” list — checked automatically</span>
      </div>
      <ErrorBox error={err} />
      {res && (
        <div className="space-y-1">
          {res.guessed && <div className="rounded border border-amber-400/40 bg-amber-400/10 p-2 text-xs text-amber-100" role="status">Read as a team-preview list. Each Pokémon got its most-used legal set; these are guesses{allowIllegal ? ' — the Coach keeps treating them as unknown and updates as moves and items are revealed' : ''}. Tap “see sets” to check or edit them.</div>}
          {res.parseErrors.map(e => <div key={e} className="text-xs text-rose-300">✖ {e}</div>)}
          {res.warnings.map(w => <div key={w} className="text-xs text-amber-300">⚠ {w}</div>)}
          {res.validation?.teamErrors?.map(e => <div key={e} className="text-xs text-rose-300">✖ {e}</div>)}
          <div className={`text-xs font-semibold ${res.valid ? 'text-emerald-300' : allowIllegal ? 'text-amber-300' : 'text-rose-300'}`}>
            {res.valid ? `✔ ${res.sets.length} Pokémon, all legal` : allowIllegal ? `✔ ${res.sets.length} Pokémon (some details may be guesses)` : '✖ Not legal for this format — see below'}
          </div>
          <details open={!res.valid && !allowIllegal} className="text-xs">
            <summary className="flex cursor-pointer flex-wrap items-center gap-1">
              {res.sets.map((s, i) => <Sprite key={i} species={s.species} size={36} />)}<span className="text-sky-300 underline">see sets</span>
            </summary>
            <div className="mt-1 grid gap-1 md:grid-cols-2">{res.sets.map((s, i) => <SetSummary key={i} s={s} errors={res.validation?.perSet?.[i]?.errors} guess={res.guessed ? res.guesses?.[i] : null} onEdit={res.guessed ? editGuesses : undefined} />)}</div>
          </details>
        </div>
      )}
    </div>
  );
}
