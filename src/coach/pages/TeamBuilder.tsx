import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PokemonSet, TeamRow } from '../types';
import { api } from '../api';
import { ErrorBox } from '../components/ui';
import { SetSummary, TeamImport } from '../components/TeamImport';
import { sendToOptimizer } from '../bridge';

export function TeamBuilder() {
  const qc = useQueryClient();
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.teams() });
  const [regId, setRegId] = useState('');
  const reg = regId || regs.data?.default || 'champions-vgc-2026-regmd';
  const [sets, setSets] = useState<PokemonSet[] | null>(null);
  const [editing, setEditing] = useState<TeamRow | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('mine');
  const [text, setText] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [msg, setMsg] = useState('');
  const [importKey, setImportKey] = useState(0);

  const save = async () => {
    if (!sets) return;
    setErr(null);
    try {
      const t = await api.saveTeam({ name: name || 'Untitled team', kind, regulationId: reg, sets }, editing?.id);
      setEditing(t); setMsg(`Saved “${t.name}”.`);
      qc.invalidateQueries({ queryKey: ['teams'] });
    } catch (e) { setErr(e); }
  };
  const open = async (t: TeamRow) => {
    setEditing(t); setName(t.name); setKind(t.kind); setRegId(t.regulationId); setSets(t.sets);
    setText((await api.exportTeam(t.sets)).text); setImportKey(k => k + 1); setMsg('');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <h1 className="font-display text-2xl font-bold">Team Builder</h1>
        <label className="ml-auto text-xs"><span className="label">Regulation</span>
          <select className="input" value={reg} onChange={e => setRegId(e.target.value)}>{regs.data?.regulations.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      </div>
      <div className="grid gap-3 lg:grid-cols-[280px_1fr]">
        <aside className="panel">
          <h2 className="panel-title">Saved teams</h2>
          <button className="btn mb-2 w-full" onClick={() => { setEditing(null); setSets(null); setName(''); setText(''); setImportKey(k => k + 1); setMsg(''); }}>+ New team</button>
          <ul className="space-y-1 text-sm">
            {teams.data?.map(t => (
              <li key={t.id} className="flex items-center gap-1">
                <button className={`flex-1 truncate rounded px-2 py-1 text-left hover:bg-ink-800 ${editing?.id === t.id ? 'bg-ink-800' : ''}`} onClick={() => open(t)}>{t.name} <span className="text-[10px] text-slate-500">{t.kind} · {t.sets.length}</span></button>
                <button className="btn btn-danger py-0 text-xs" aria-label={`Delete ${t.name}`} onClick={async () => { await api.deleteTeam(t.id); qc.invalidateQueries({ queryKey: ['teams'] }); if (editing?.id === t.id) setEditing(null); }}>✕</button>
              </li>
            ))}
          </ul>
        </aside>
        <main className="panel space-y-3">
          <div className="flex flex-wrap gap-2">
            <label className="text-xs"><span className="label">Team name</span><input className="input" value={name} onChange={e => setName(e.target.value)} /></label>
            <label className="text-xs"><span className="label">Kind</span><select className="input" value={kind} onChange={e => setKind(e.target.value)}><option value="mine">My team</option><option value="opponent">Opponent / scouting</option></select></label>
          </div>
          <TeamImport key={importKey} initialText={text} regulationId={reg} label="Team" allowIllegal={kind === 'opponent'} fillDefaults={kind === 'mine'} onParsed={(r, t) => { setText(t); setSets(r.parseErrors.length || (!r.valid && kind === 'mine') ? null : r.sets); }} />
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={save} disabled={!sets}>{editing ? 'Save changes' : 'Save team'}</button>
            {sets && <button className="btn" onClick={async () => { const t = (await api.exportTeam(sets)).text; await navigator.clipboard?.writeText(t).catch(() => {}); setText(t); setMsg('Showdown export copied to clipboard.'); }}>Export (Showdown)</button>}
            {sets && <button className="btn" onClick={() => sendToOptimizer(name || editing?.name || 'Team from Battle Coach', reg, sets).catch(setErr)}>Send to Optimizer</button>}
          </div>
          {!sets && <p className="text-xs text-slate-400">Import a legal team to enable saving. Edit sets by changing the text and re-importing; the Damage Calculator has a per-field set editor.</p>}
          <ErrorBox error={err} />
          {msg && <div className="text-xs text-emerald-300">{msg}</div>}
          {editing && <div className="grid gap-1 md:grid-cols-2">{editing.sets.map((s, i) => <SetSummary key={i} s={s} />)}</div>}
        </main>
      </div>
    </div>
  );
}
