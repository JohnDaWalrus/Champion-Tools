import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useCoach } from '../store';
import type { ReplayPreview } from '../types';
import { ErrorBox, Spinner, Unavailable } from '../components/ui';

/** Import a Pokémon Showdown replay (URL or pasted log) as a battle session. */
export function ReplayImport() {
  const nav = useNavigate();
  const { setBattleId } = useCoach();
  const [mode, setMode] = useState<'url' | 'log'>('url');
  const [url, setUrl] = useState('');
  const [log, setLog] = useState('');
  const [preview, setPreview] = useState<ReplayPreview | null>(null);
  const [perspective, setPerspective] = useState<'p1' | 'p2'>('p1');
  const [turn, setTurn] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const src = () => (mode === 'url' ? { url: url.trim() } : { log });

  const doPreview = async () => {
    setErr(null); setPreview(null); setBusy(true);
    try { setPreview(await api.replayPreview(src())); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const doImport = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await api.replayImport({ ...src(), perspective, turn: turn ? Number(turn) : null });
      setWarnings(r.warnings || []);
      setBattleId(r.id);
      if (!(r.warnings || []).length) nav('/coach');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-bold tracking-wide">Import a Showdown replay</h1>
      <section className="panel space-y-2" aria-label="Replay source">
        <div className="flex gap-2 text-sm">
          <label className="flex items-center gap-1"><input type="radio" checked={mode === 'url'} onChange={() => setMode('url')} />Replay link</label>
          <label className="flex items-center gap-1"><input type="radio" checked={mode === 'log'} onChange={() => setMode('log')} />Paste battle log</label>
        </div>
        {mode === 'url'
          ? <input className="input" placeholder="https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-…" value={url} onChange={e => setUrl(e.target.value)} aria-label="Replay URL" />
          : <textarea className="input h-48 font-mono text-xs" placeholder="|player|p1|… (the full log, e.g. from 'Download replay' or the battle's log)" value={log} onChange={e => setLog(e.target.value)} aria-label="Battle log" />}
        <p className="text-xs text-slate-400">Only replay.pokemonshowdown.com links are accepted. The log stays on your computer except for fetching the replay itself.</p>
        <button className="btn btn-primary" onClick={doPreview} disabled={busy || (mode === 'url' ? !url.trim() : !log.trim())}>Read replay</button>
        {busy && <Spinner label="working…" />}
        <ErrorBox error={err} />
      </section>
      {preview && (
        <section className="panel space-y-2 text-sm" aria-label="Replay preview">
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="chip bg-ink-700">{preview.format}</span>
            <span className="chip bg-ink-700">{preview.turns} turns</span>
            {preview.winner && <span className="chip bg-ink-700">winner: {preview.winner}</span>}
            {preview.regulationError && <span className="chip bg-rose-700/50">{preview.regulationError}</span>}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {(['p1', 'p2'] as const).map(p => (
              <label key={p} className={`rounded-lg border p-2 ${perspective === p ? 'border-cyan-400' : 'border-ink-600'}`}>
                <div className="flex items-center gap-2"><input type="radio" checked={perspective === p} onChange={() => setPerspective(p)} /><b>I was {preview.players[p]}</b>
                  {preview.ratings?.[p] ? <span className="text-xs text-slate-400">({preview.ratings[p]})</span> : null}
                  <span className={`chip text-[10px] ${preview.teamSheets[p] ? 'bg-emerald-700/50' : 'bg-ink-700'}`}>{preview.teamSheets[p] ? 'open team sheet' : 'no team sheet'}</span></div>
                <div className="mt-1 text-xs text-slate-300">{preview.teams[p].join(' · ')}</div>
              </label>
            ))}
          </div>
          <label className="block max-w-xs text-xs"><span className="label">Continue from the start of turn (empty = end of the log)</span>
            <input className="input" type="number" min={1} max={preview.turns} value={turn} onChange={e => setTurn(e.target.value)} aria-label="Start turn" /></label>
          <button className="btn btn-primary" onClick={doImport} disabled={busy}>Import as a battle</button>
          <p className="text-xs text-slate-400">Every turn becomes an editable history entry (undo / edit previous turn work). Sets that weren't shown are filled from the belief model and marked unconfirmed.</p>
        </section>
      )}
      {warnings.length > 0 && (
        <section className="panel space-y-1 text-xs" aria-label="Import warnings">
          <b>Imported, with notes:</b>
          <ul className="list-disc pl-5 text-amber-200">{warnings.map(w => <li key={w}>{w}</li>)}</ul>
          <button className="btn" onClick={() => nav('/coach')}>Open the battle</button>
        </section>
      )}
      <Unavailable feature="Screenshot import" reason="Reading a battle from a screenshot (OCR) is not implemented. Use a replay link or the battle log." />
    </div>
  );
}
