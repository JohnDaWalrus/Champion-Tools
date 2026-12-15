import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ParseResponse, PokemonSet, Regulation, Session } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { ErrorBox, Sprite } from '../components/ui';
import { TeamImport, SetSummary } from '../components/TeamImport';
import { regulationForShared } from '../bridge';

type OppMode = 'paste' | 'species' | 'saved';

export function NewBattle({ onCreated }: { onCreated: (s: Session) => void }) {
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const { incoming, setIncoming } = useCoach();
  const [fromOpt] = useState(incoming);
  useEffect(() => { if (incoming) { setRegId(regulationForShared(incoming)); setIncoming(null); } }, [incoming]); // eslint-disable-line
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.teams() });
  const [regId, setRegId] = useState<string>('');
  const reg: Regulation | undefined = regs.data?.regulations.find(r => r.id === (regId || regs.data?.default));
  const [mine, setMine] = useState<PokemonSet[] | null>(null);
  const [mineTeamId, setMineTeamId] = useState<number | null>(null);
  const [opp, setOpp] = useState<PokemonSet[] | null>(null);
  const [oppTeamId, setOppTeamId] = useState<number | null>(null);
  const [oppMode, setOppMode] = useState<OppMode>('paste');
  const [ots, setOts] = useState(false);
  const [speciesText, setSpeciesText] = useState('');
  const [fillNotes, setFillNotes] = useState<string[]>([]);
  const [myBring, setMyBring] = useState<number[]>([]);
  const [oppBring, setOppBring] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setMyBring([]); setOppBring([]); }, [regId]);
  if (!reg) return <p className="text-sm text-slate-400">Loading regulations…</p>;
  const nActive = reg.gameType === 'doubles' ? 2 : 1;

  const toggle = (list: number[], set: (x: number[]) => void, i: number) => {
    if (list.includes(i)) set(list.filter(x => x !== i));
    else if (list.length < reg.bringSize) set([...list, i]);
  };

  const create = async () => {
    setBusy(true); setErr(null);
    try {
      const s = await api.createBattle({
        name: name || `Battle ${new Date().toLocaleString()}`, regulationId: reg.id,
        myTeamId: mineTeamId ?? undefined, mySets: mineTeamId ? undefined : mine,
        opponentTeamId: oppTeamId ?? undefined, opponentSets: oppTeamId ? undefined : opp,
        myBring, opponentBring: oppBring, openTeamSheet: oppMode !== 'species' && ots,
        myLeads: Array.from({ length: nActive }, (_, i) => i), opponentLeads: Array.from({ length: nActive }, (_, i) => i),
      });
      onCreated(s);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const savedMine = teams.data?.filter(t => t.regulationId === reg.id) ?? [];

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-3">
        <label className="text-xs"><span className="label">Regulation</span>
          <select className="input" value={reg.id} onChange={e => setRegId(e.target.value)} aria-label="Regulation">
            {regs.data!.regulations.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select></label>
        <div className="text-xs text-slate-400">{reg.gameType} · bring {reg.bringSize} of {reg.teamSize} · Lv {50} · {reg.statPoints.perStatMax} SP per stat / {reg.statPoints.totalMax} total · Mega {reg.mechanics.mega ? 'on' : 'off'} · Tera off</div>
        <label className="ml-auto text-xs"><span className="label">Battle name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Ladder game 12" /></label>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel space-y-2">
          <h2 className="panel-title">1 · My team</h2>
          {savedMine.length > 0 && (
            <label className="block text-xs"><span className="label">Use a saved team</span>
              <select className="input" value={mineTeamId ?? ''} onChange={e => { const t = savedMine.find(x => x.id === Number(e.target.value)); setMineTeamId(t ? t.id : null); setMine(t ? t.sets : null); setMyBring([]); }}>
                <option value="">— paste instead —</option>{savedMine.map(t => <option key={t.id} value={t.id}>{t.name} ({t.kind})</option>)}
              </select></label>
          )}
          {fromOpt && !mineTeamId && <div className="rounded border border-neon-cyan/40 bg-neon-cyan/10 p-2 text-xs text-slate-200" role="status">Team “{fromOpt.name}” received from the Team Optimizer. Check it below, then pick who you bring.</div>}
          {!mineTeamId && <TeamImport key={`${reg.id}:${fromOpt ? fromOpt.sent : 0}`} regulationId={reg.id} label="My team" initialText={fromOpt?.showdown || ''} autoImport={!!fromOpt} onParsed={(r: ParseResponse) => { setMine(r.valid ? r.sets : null); setMyBring([]); }} />}
          {mineTeamId && mine && <div className="grid gap-1 md:grid-cols-2">{mine.map((s, i) => <SetSummary key={i} s={s} />)}</div>}
        </div>
        <div className="panel space-y-2">
          <h2 className="panel-title">2 · Opponent team</h2>
          <div className="flex flex-wrap gap-1" role="tablist">
            {(['paste', 'species', 'saved'] as OppMode[]).map(m => <button key={m} role="tab" aria-selected={oppMode === m} className={`tab ${oppMode === m ? 'tab-active' : ''}`} onClick={() => { setOppMode(m); setOpp(null); setOppTeamId(null); setOppBring([]); }}>{m === 'paste' ? 'Paste sets' : m === 'species' ? 'Species only (team preview)' : 'Saved'}</button>)}
          </div>
          {oppMode === 'paste' && (<>
            <TeamImport regulationId={reg.id} label="Opponent team" allowIllegal onParsed={(r) => { setOpp(r.parseErrors.length ? null : r.sets); setOppBring([]); }} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={ots} onChange={e => setOts(e.target.checked)} />Open team sheet: these items, abilities and moves are CONFIRMED (Stat Points stay inferred)</label>
          </>)}
          {oppMode === 'species' && (
            <div className="space-y-2">
              <label className="label" htmlFor="opp-species">Opponent species, one per line or comma separated</label>
              <textarea id="opp-species" className="input h-28 font-mono text-xs" value={speciesText} onChange={e => setSpeciesText(e.target.value)} placeholder={'Gholdengo\nRotom-Wash\nDragonite\nPelipper\nArchaludon\nFarigiraf'} />
              <button className="btn" onClick={async () => {
                setErr(null);
                try { const r = await api.fillTeam(speciesText.split(/[\n,]+/).map(s => s.trim()).filter(Boolean), reg.id); setOpp(r.sets); setFillNotes(r.notes); setOppBring([]); } catch (e) { setErr(e); }
              }}>Build likely sets from usage data</button>
              {fillNotes.map(n => <div key={n} className="text-xs text-slate-400">{n}</div>)}
              <p className="text-xs text-slate-400">Every field starts UNKNOWN; the analysis samples sets from the belief model and updates as you reveal moves/items.</p>
            </div>
          )}
          {oppMode === 'saved' && (
            <select className="input" value={oppTeamId ?? ''} onChange={e => { const t = teams.data?.find(x => x.id === Number(e.target.value)); setOppTeamId(t ? t.id : null); setOpp(t ? t.sets : null); setOppBring([]); }} aria-label="Saved opponent team">
              <option value="">— choose —</option>{teams.data?.filter(t => t.regulationId === reg.id).map(t => <option key={t.id} value={t.id}>{t.name} ({t.kind})</option>)}
            </select>
          )}
          {opp && oppMode !== 'paste' && <div className="grid gap-1 md:grid-cols-2">{opp.map((s, i) => <SetSummary key={i} s={s} />)}</div>}
        </div>
      </div>

      {mine && opp && (
        <div className="panel space-y-3">
          <h2 className="panel-title">3 · Brought Pokémon (pick {reg.bringSize}; the first {nActive} picked lead)</h2>
          {[{ label: 'Mine', sets: mine, bring: myBring, set: setMyBring }, { label: 'Opponent', sets: opp, bring: oppBring, set: setOppBring }].map(row => (
            <div key={row.label}>
              <div className="label mb-1">{row.label}</div>
              <div className="flex flex-wrap gap-2">
                {row.sets.map((s, i) => {
                  const pos = row.bring.indexOf(i);
                  return (
                    <button key={i} type="button" aria-pressed={pos >= 0} onClick={() => toggle(row.bring, row.set, i)}
                      className={`relative flex w-28 flex-col items-center rounded-lg border p-1 text-xs ${pos >= 0 ? 'border-neon-cyan bg-ink-800 shadow-glow' : 'border-ink-600 bg-ink-900 opacity-70'}`}>
                      <Sprite species={s.species} size={56} />{s.species}
                      {pos >= 0 && <span className={`chip absolute left-1 top-1 ${pos < nActive ? 'bg-fuchsia-600' : 'bg-ink-600'}`}>{pos < nActive ? `Lead ${pos + 1}` : `#${pos + 1}`}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <ErrorBox error={err} />
          <button className="btn btn-primary" disabled={busy || myBring.length < nActive || oppBring.length < nActive} onClick={create}>Start battle</button>
        </div>
      )}
    </div>
  );
}

export function useBattleQueries(id: number | null) {
  const qc = useQueryClient();
  const battle = useQuery({ queryKey: ['battle', id], queryFn: () => api.battle(id!), enabled: !!id });
  const cursor = battle.data?.cursor;
  const stateKey = battle.data ? JSON.stringify(battle.data.state) : '';
  const inspect = useQuery({ queryKey: ['inspect', id, cursor, stateKey], queryFn: () => api.inspect(id!), enabled: !!battle.data, retry: false });
  const beliefs = useQuery({ queryKey: ['beliefs', id, cursor, stateKey], queryFn: () => api.beliefs(id!), enabled: !!battle.data, retry: false });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['battle', id] }); qc.invalidateQueries({ queryKey: ['battles'] }); };
  return { battle, inspect, beliefs, refresh, qc };
}

export function useSelectedBattle() {
  const { battleId, setBattleId } = useCoach();
  return { battleId, setBattleId };
}
