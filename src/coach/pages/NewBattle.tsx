import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ParseResponse, PokemonSet, Regulation, Session } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { ErrorBox, Sprite } from '../components/ui';
import { TeamImport } from '../components/TeamImport';
import { LeadAdvisor, LeadHeadline, useLeadAdvice, likelyOppBring } from '../components/LeadAdvisor';
import { regulationForShared } from '../bridge';

type OppMode = 'paste' | 'saved';
const STEPS = ['Your team', 'Their team', 'Your pick', 'Their lead'] as const;

function StepPills({ step, setStep, can }: { step: number; setStep: (n: number) => void; can: (n: number) => boolean }) {
  return (
    <ol className="flex gap-1" aria-label="Steps">
      {STEPS.map((l, i) => (
        <li key={l} className="min-w-0 flex-1">
          <button type="button" disabled={!can(i)} onClick={() => setStep(i)} aria-current={i === step ? 'step' : undefined}
            className={`w-full truncate rounded-full border px-1 py-1 text-[11px] font-semibold ${i === step ? 'border-neon-cyan bg-cyan-500/20 text-white' : i < step ? 'border-emerald-500/50 text-emerald-300' : 'border-ink-600 text-slate-400'} disabled:opacity-40`}>
            {i + 1}. {l}
          </button>
        </li>
      ))}
    </ol>
  );
}

function SpriteRow({ sets }: { sets: PokemonSet[] }) {
  return <div className="flex flex-wrap gap-1">{sets.map((s, i) => <span key={i} className="flex flex-col items-center text-[10px] text-slate-300"><Sprite species={s.species} size={44} />{s.species}</span>)}</div>;
}

/** Tap-to-pick grid: order of taps = order brought; the first `leads` are the leads. */
function PickGrid({ sets, picked, max, leads, onChange, label }: { sets: PokemonSet[]; picked: number[]; max: number; leads: number; onChange: (p: number[]) => void; label: string }) {
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label={label}>
      {sets.map((s, i) => {
        const pos = picked.indexOf(i);
        return (
          <button key={i} type="button" aria-pressed={pos >= 0} aria-label={`${label}: ${s.species}`}
            onClick={() => onChange(pos >= 0 ? picked.filter(x => x !== i) : picked.length < max ? [...picked, i] : picked)}
            className={`relative flex flex-col items-center rounded-xl border p-1 text-xs ${pos >= 0 ? 'border-neon-cyan bg-ink-800 shadow-glow' : 'border-ink-600 bg-ink-900 opacity-60'}`}>
            <Sprite species={s.species} size={56} /><span className="truncate">{s.species}</span>
            {pos >= 0 && <span className={`chip absolute left-1 top-1 ${pos < leads ? 'bg-fuchsia-600' : 'bg-ink-600'}`}>{pos < leads ? 'Lead' : 'Back'}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function NewBattle({ onCreated }: { onCreated: (s: Session) => void }) {
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const { incoming, setIncoming } = useCoach();
  const [fromOpt, setFromOpt] = useState(incoming);
  // the bridge reads IndexedDB asynchronously, so the team can arrive after this page has mounted: take it then too
  useEffect(() => { if (incoming) { setFromOpt(incoming); setRegId(regulationForShared(incoming)); setIncoming(null); } }, [incoming]); // eslint-disable-line
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.teams() });
  const [regId, setRegId] = useState<string>('');
  const reg: Regulation | undefined = regs.data?.regulations.find(r => r.id === (regId || regs.data?.default));
  const [step, setStep] = useState(0);
  const [mine, setMine] = useState<PokemonSet[] | null>(null);
  const [mineTeamId, setMineTeamId] = useState<number | null>(null);
  const [opp, setOpp] = useState<PokemonSet[] | null>(null);
  const [oppTeamId, setOppTeamId] = useState<number | null>(null);
  const [oppMode, setOppMode] = useState<OppMode>('paste');
  const [ots, setOts] = useState(false);
  const [oppGuessed, setOppGuessed] = useState(false);
  const [myPick, setMyPick] = useState<number[]>([]);
  const [oppLead, setOppLead] = useState<number[]>([]);
  const [oppBack, setOppBack] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const plan = (fromOpt as any)?.plan as { lead?: string[] } | undefined;
  // who you bring: never assumed. It is filled from the lead advice (until you tap yourself) or by your taps.
  const [pickBy, setPickBy] = useState<'none' | 'advice' | 'you'>('none');
  const advice = useLeadAdvice(reg, mine, opp, plan, step >= 1);
  const topBring = advice.res?.top ? [...advice.res.top.lead, ...advice.res.top.back] : null;
  useEffect(() => { if (topBring && pickBy !== 'you') { setMyPick(topBring); setPickBy('advice'); } }, [JSON.stringify(topBring)]); // eslint-disable-line
  const pickMine = (p: number[]) => { setMyPick(p); setPickBy('you'); };
  const useAdvice = (p: number[]) => { setMyPick(p); setPickBy('you'); };
  const resetPick = () => { setMyPick([]); setPickBy('none'); };

  useEffect(() => { resetPick(); setOppLead([]); setOppBack([]); }, [regId]); // eslint-disable-line
  if (!reg) return <p className="text-sm text-slate-400">Loading…</p>;
  const nActive = reg.gameType === 'doubles' ? 2 : 1;
  const bringN = mine ? Math.min(reg.bringSize, mine.length) : reg.bringSize;
  const pickDone = myPick.length === bringN;
  const can = (n: number) => n === 0 || (n === 1 && !!mine) || (n >= 2 && !!mine && !!opp) && (n < 3 || pickDone);

  const create = async () => {
    setBusy(true); setErr(null);
    try {
      const leads = oppLead.length === nActive ? oppLead : Array.from({ length: nActive }, (_, i) => i);
      const rest = (opp || []).map((_, i) => i).filter(i => !leads.includes(i));
      // their back: what you told us, else the likeliest back for that lead from the lead advice's opponent model
      const likely = oppBack.length ? [] : (likelyOppBring(advice.res, leads) || []).filter(i => !leads.includes(i));
      const back = [...oppBack.filter(i => !leads.includes(i)), ...likely, ...rest.filter(i => !oppBack.includes(i) && !likely.includes(i))].slice(0, Math.max(0, Math.min(reg.bringSize, opp!.length) - leads.length));
      if (!pickDone) throw new Error(`Pick the ${bringN} Pokémon you brought first (step 3).`);
      const myBring = myPick;
      const s = await api.createBattle({
        name: name || `Battle ${new Date().toLocaleString()}`, regulationId: reg.id,
        myTeamId: mineTeamId ?? undefined, mySets: mineTeamId ? undefined : mine,
        opponentTeamId: oppTeamId ?? undefined, opponentSets: oppTeamId ? undefined : opp,
        myBring, opponentBring: [...leads, ...back], openTeamSheet: !oppGuessed && ots,
        myLeads: Array.from({ length: nActive }, (_, i) => i), opponentLeads: Array.from({ length: nActive }, (_, i) => i),
        opponentBringKnown: oppBack.length > 0,
      });
      onCreated(s);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const savedMine = teams.data?.filter(t => t.regulationId === reg.id) ?? [];
  const next = (n: number) => { setStep(n); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <StepPills step={step} setStep={setStep} can={can} />

      {step === 0 && (
        <section className="panel space-y-2" aria-label="Your team">
          <h2 className="font-display text-xl font-bold">Your team</h2>
          {fromOpt && fromOpt.showdown && !mineTeamId && <div className="rounded border border-neon-cyan/40 bg-neon-cyan/10 p-2 text-xs text-slate-200" role="status">Got “{fromOpt.name}” from the Optimizer.</div>}
          {savedMine.length > 0 && (
            <label className="block text-xs"><span className="label">Saved team</span>
              <select className="input" value={mineTeamId ?? ''} onChange={e => { const t = savedMine.find(x => x.id === Number(e.target.value)); setMineTeamId(t ? t.id : null); setMine(t ? t.sets : null); resetPick(); }}>
                <option value="">— paste instead —</option>{savedMine.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select></label>
          )}
          {!mineTeamId && <TeamImport key={`${reg.id}:${fromOpt ? fromOpt.sent : 0}`} regulationId={reg.id} label="My team" fillDefaults initialText={fromOpt?.showdown || ''} autoImport={!!fromOpt && !!fromOpt.showdown} onParsed={(r: ParseResponse) => { setMine(r.valid ? r.sets : null); resetPick(); }} />}
          {fromOpt?.opponent && <div className="rounded border border-fuchsia-500/40 bg-fuchsia-500/10 p-2 text-xs text-slate-200" role="status" data-testid="opp-from-opt">“{fromOpt.opponentName || 'Scouted team'}” is loaded as their team in the next step.</div>}
          {mineTeamId && mine && <SpriteRow sets={mine} />}
          <button className="btn btn-primary w-full py-3" disabled={!mine} onClick={() => next(1)}>Next: their team →</button>
        </section>
      )}

      {step === 1 && (
        <section className="panel space-y-2" aria-label="Their team">
          <h2 className="font-display text-xl font-bold">Their team</h2>
          <p className="text-xs text-slate-400">Paste the team preview line, e.g. <span className="font-mono">Absol / Empoleon / Rillaboom / …</span>, or their full sets.</p>
          {oppMode === 'paste' && (<>
            <TeamImport key={`opp:${fromOpt ? fromOpt.sent : 0}`} regulationId={reg.id} label="Opponent team" allowIllegal initialText={fromOpt?.opponent || ''} autoImport={!!fromOpt?.opponent} onParsed={(r) => { setOpp(r.parseErrors.length || !r.sets.length ? null : r.sets); setOppGuessed(!!r.guessed); if (r.guessed) setOts(false); setOppLead([]); setOppBack([]); }} />
            {opp && !oppGuessed && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={ots} onChange={e => setOts(e.target.checked)} />These are their real sets (open team sheet)</label>}
          </>)}
          {oppMode === 'saved' && (<>
            <select className="input" value={oppTeamId ?? ''} onChange={e => { const t = teams.data?.find(x => x.id === Number(e.target.value)); setOppTeamId(t ? t.id : null); setOpp(t ? t.sets : null); }} aria-label="Saved opponent team">
              <option value="">— choose —</option>{teams.data?.filter(t => t.regulationId === reg.id).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {opp && <SpriteRow sets={opp} />}
          </>)}
          {opp && mine && <LeadHeadline advice={advice} mine={mine} chosen={myPick} onUse={(b) => { useAdvice(b); next(2); }} />}
          <button className="text-xs text-sky-300 underline" onClick={() => { setOppMode(oppMode === 'paste' ? 'saved' : 'paste'); setOpp(null); setOppTeamId(null); }}>{oppMode === 'paste' ? 'Use a saved team instead' : 'Paste instead'}</button>
          <div className="flex gap-2"><button className="btn" onClick={() => next(0)}>←</button>
            <button className="btn btn-primary flex-1 py-3" disabled={!opp} onClick={() => next(2)}>Next: who you bring →</button></div>
        </section>
      )}

      {step === 2 && mine && opp && (
        <section className="space-y-3" aria-label="Your pick">
          <LeadHeadline advice={advice} mine={mine} chosen={myPick} onUse={useAdvice} />
          <div className="panel space-y-2">
            <h2 className="font-display text-xl font-bold">Who did you bring?</h2>
            <p className="text-xs text-slate-400">Tap the {bringN} you actually brought (the first {nActive} lead). The coach only ever suggests these.</p>
            <PickGrid sets={mine} picked={myPick} max={reg.bringSize} leads={nActive} onChange={pickMine} label="Bring" />
            <BringSummary sets={mine} pick={myPick} n={bringN} nActive={nActive} by={pickBy} />
            <div className="flex gap-2"><button className="btn" onClick={() => next(1)}>←</button>
              <button className="btn btn-primary flex-1 py-3" disabled={!pickDone} onClick={() => next(3)}>{pickDone ? 'Next: their lead →' : `Pick ${bringN - myPick.length} more`}</button></div>
          </div>
          <LeadSlot reg={reg} mine={mine} opp={opp} plan={plan} onUse={useAdvice} advice={advice} />
        </section>
      )}

      {step === 3 && mine && opp && (
        <section className="panel space-y-3" aria-label="Their lead">
          <BringSummary sets={mine} pick={myPick} n={bringN} nActive={nActive} by={pickBy} onEdit={() => next(2)} />
          <h2 className="font-display text-xl font-bold">Who did they lead with?</h2>
          <p className="text-xs text-slate-400">Tap the {nActive} they sent out. Not started yet? Just press Start — you can change it on the field.</p>
          <PickGrid sets={opp} picked={oppLead} max={nActive} leads={nActive} onChange={setOppLead} label="Their lead" />
          <details className="text-xs"><summary className="text-slate-300">Know who else they brought?</summary>
            <p className="my-1 text-slate-400">Optional. If you skip this, the coach assumes their likeliest back {Math.max(0, reg.bringSize - nActive)} and lets you swap in any other of theirs until all {reg.bringSize} have shown up.</p>
            <PickGrid sets={opp} picked={oppBack.filter(i => !oppLead.includes(i))} max={Math.max(0, reg.bringSize - nActive)} leads={0} onChange={setOppBack} label="Their back" />
          </details>
          <details className="text-xs"><summary className="text-slate-300">Options</summary>
            <div className="mt-1 flex flex-wrap items-end gap-2">
              <label><span className="label">Format</span>
                <select className="input" value={reg.id} onChange={e => setRegId(e.target.value)} aria-label="Regulation">
                  {regs.data!.regulations.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select></label>
              <label><span className="label">Battle name</span><input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Ladder game 12" /></label>
            </div>
          </details>
          <ErrorBox error={err} />
          <div className="flex gap-2"><button className="btn" onClick={() => next(2)}>←</button>
            <button className="btn btn-primary flex-1 py-3 font-display tracking-widest" disabled={busy} onClick={create}>{busy ? 'Starting…' : 'START BATTLE'}</button></div>
        </section>
      )}
      {step < 2 && <p className="text-center text-[11px] text-slate-500">{reg.name} · bring {reg.bringSize} of {reg.teamSize} · Lv 50</p>}
    </div>
  );
}

/** The other lead options, threats and the game-plan check (the top pick is the headline card). */
function LeadSlot(props: { reg: Regulation; mine: PokemonSet[]; opp: PokemonSet[]; plan?: { lead?: string[] }; onUse: (bring: number[]) => void; advice: ReturnType<typeof useLeadAdvice> }) {
  return <LeadAdvisor {...props} />;
}

/** "You're bringing: A + B lead, C D back" — always visible once a pick exists. */
function BringSummary({ sets, pick, n, nActive, by, onEdit }: { sets: PokemonSet[]; pick: number[]; n: number; nActive: number; by: 'none' | 'advice' | 'you'; onEdit?: () => void }) {
  if (!pick.length) return <div className="rounded-lg border border-amber-400/60 bg-amber-400/10 p-2 text-xs text-amber-100" data-testid="bring-summary">Not picked yet: tap the {n} you brought.</div>;
  const nm = (i: number) => sets[i]?.species;
  return (
    <div className={`rounded-lg border p-2 text-xs ${pick.length === n ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-amber-400/60 bg-amber-400/10'}`} data-testid="bring-summary">
      <b>You’re bringing:</b> {pick.slice(0, nActive).map(nm).join(' + ')} lead{pick.length > nActive ? `, ${pick.slice(nActive).map(nm).join(', ')} back` : ''}
      {pick.length < n && <span className="text-amber-200"> · {n - pick.length} more to pick</span>}
      {by === 'advice' && <span className="text-slate-400"> · from the lead advice, tap to change</span>}
      {onEdit && <button className="ml-2 text-sky-300 underline" onClick={onEdit}>change</button>}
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
