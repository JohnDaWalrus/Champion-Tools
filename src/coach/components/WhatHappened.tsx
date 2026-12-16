// "What happened?" — record a turn in plain steps:
//  1) what you did / what they did   2) play it out (simulator, one random seed)
//  3) who is out now on each side (replacements after faints, U-turn/Volt Switch/Eject Button/Red Card switches,
//     a Pokémon that wasn't in their assumed brought four, or a species not on their sheet at all)
//  4) fix HP / status to match the game   5) save → next turn, teams stay as they are.
import { useEffect, useMemo, useState } from 'react';
import type { BattleState, Inspect, LegalAction, MonState, PokemonSet, ReplacementOption } from '../types';
import { api } from '../api';
import { applyOp } from '../backend/stateOps';
import { ErrorBox, Sprite, Spinner } from './ui';
import { RevealBox } from './RecordTurn';
import { plainSlots } from './SimpleAnalysis';
import { monHpPercent, pct, hpColor, toID } from '../lib/util';
import { toggleFormesOf } from '../sim/formes.js';

type Pick = { kind: 'mon'; index: number } | { kind: 'roster'; teamIndex: number } | { kind: 'new'; species: string } | { kind: 'unknown' };
interface Roster { opponent: { teamIndex: number; set: PokemonSet; known?: any }[]; mine: { teamIndex: number; set: PokemonSet }[]; opponentBringUnknown: boolean }
interface Fix { hpPct: number; status: string; forme: string | null }

const STATUSES: [string, string][] = [['', 'OK'], ['brn', 'BRN'], ['par', 'PAR'], ['psn', 'PSN'], ['tox', 'TOX'], ['slp', 'SLP'], ['frz', 'FRZ']];
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

function actionText(a: LegalAction, state: BattleState) { return plainSlots(a, state).map(l => `${l.who}: ${l.what}`).join(' · '); }

/** A benched opponent Pokémon that has never shown itself, so it can be swapped for one from outside the assumed four. */
function unseenBench(state: BattleState, avoid: number[] = []): number | null {
  const sd = state.sides[1];
  for (let k = sd.pokemon.length - 1; k >= 0; k--) {
    const m: any = sd.pokemon[k];
    if (sd.active.includes(k) || m.fainted || avoid.includes(k)) continue;
    if ((m.known?.moves?.length ?? 0) > 0 || m.known?.item || m.known?.ability) continue;
    if (monHpPercent(m) < 100 || m.status) continue;
    return k;
  }
  return null;
}

export function WhatHappened({ battleId, state, inspect, suggestedKey, regulationId, onSaved }: { battleId: number; state: BattleState; inspect: Inspect | undefined; suggestedKey?: string | null; regulationId: string; onSaved: () => void }) {
  const p1 = inspect?.p1Actions ?? [], p2 = inspect?.p2Actions ?? [];
  const [p1Key, setP1Key] = useState<string>(suggestedKey || '');
  const [p2Key, setP2Key] = useState<string>('');
  const [seed, setSeed] = useState<number>(() => Math.floor(Math.random() * 1e9));
  const [picks, setPicks] = useState<Record<string, Pick>>({}); // "side:slot" -> who is there after the turn
  const [newName, setNewName] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<any>(null);
  const [prePatch, setPrePatch] = useState<any[]>([]);
  const [fix, setFix] = useState<Record<string, Fix>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [note, setNote] = useState('');
  const [roster, setRoster] = useState<Roster | null>(null);
  const [rank, setRank] = useState<{ busy: boolean; options?: ReplacementOption[]; n?: number; err?: unknown }>({ busy: false });
  const [showReveal, setShowReveal] = useState(false);

  useEffect(() => { if (suggestedKey) setP1Key(suggestedKey); }, [suggestedKey]);
  useEffect(() => { api.rosters(battleId).then(setRoster).catch(() => setRoster(null)); }, [battleId]);
  const k1 = p1.some(a => a.key === p1Key) ? p1Key : (p1[0]?.key || '');
  const k2 = p2.some(a => a.key === p2Key) ? p2Key : (p2[0]?.key || '');

  /** Turn the "who is out now" picks into: a patch before the turn (outsiders join the brought list), the queue of
   *  replacements for the simulator, and the wanted actives (null = let the simulator decide). */
  const plan = async () => {
    let st = clone(state);
    const pre: any[] = [];
    const want: (number | null)[][] = [st.sides[0].active.map(() => null), st.sides[1].active.map(() => null)];
    const used: number[] = [];
    for (const side of [0, 1] as const) {
      for (let slot = 0; slot < st.sides[side].active.length; slot++) {
        const pk = picks[`${side}:${slot}`];
        if (!pk || pk.kind === 'unknown') continue;
        if (pk.kind === 'mon') { want[side][slot] = pk.index; continue; }
        // a Pokémon outside the assumed brought four: it replaces an unseen benched one first
        const k = unseenBench(st, used);
        if (k === null) throw new Error('All of their brought Pokémon have already been seen, so nobody else can come in.');
        let set: PokemonSet; let teamIndex = -1; let known: any;
        if (pk.kind === 'roster') { const r = roster!.opponent.find(x => x.teamIndex === pk.teamIndex)!; set = r.set; teamIndex = r.teamIndex; known = r.known; }
        else { const g = await api.guessSet(pk.species, regulationId); set = g.set; }
        const op = { target: 'side', side: 1, field: 'swapBrought', value: { mon: k, set, teamIndex, known } };
        applyOp(st, op); pre.push(op); used.push(k); want[side][slot] = k;
      }
    }
    const before = st;
    const queue = (side: number) => want[side].filter((i, slot) => i !== null && before.sides[side].active[slot] !== i) as number[];
    return { st, pre, want, q1: queue(0), q2: queue(1) };
  };

  const run = async () => {
    setBusy(true); setErr(null); setRank({ busy: false });
    try {
      const pl = await plan();
      const r = await api.scenarioTurn({ state: pl.st, p1Key: k1, p2Key: k2, seed, p1Replacements: pl.q1, p2Replacements: pl.q2 });
      setPrePatch(pl.pre);
      (r as any).want = pl.want;
      setPreview(r);
      const f: Record<string, Fix> = {};
      r.state.sides.forEach((sd: any, si: number) => sd.pokemon.forEach((m: MonState, mi: number) => { f[`${si}:${mi}`] = { hpPct: monHpPercent(m), status: m.status || '', forme: (m as any).forme || null }; }));
      setFix(f);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  // re-play automatically when the picks change after a first preview, so the log and HP match the choice
  const pickKey = JSON.stringify(picks);
  useEffect(() => { if (preview) run(); }, [pickKey]); // eslint-disable-line

  const finalState = useMemo(() => {
    if (!preview) return null;
    const st = clone(preview.state);
    const want: (number | null)[][] = preview.want || [[], []];
    [0, 1].forEach(si => { const a = [...st.sides[si].active]; want[si]?.forEach((w: number | null, slot: number) => { if (w !== null && w !== undefined) a[slot] = w; }); st.sides[si].active = a; });
    return st as BattleState;
  }, [preview]);

  const postOps = () => {
    const ops: any[] = [];
    const after: BattleState = preview.state;
    after.sides.forEach((sd, si) => sd.pokemon.forEach((m, mi) => {
      const f = fix[`${si}:${mi}`]; if (!f) return;
      if (Math.abs(f.hpPct - monHpPercent(m)) >= 0.5) {
        if (si === 0 && m.maxHp) ops.push({ target: 'mon', side: 0, mon: mi, field: 'hp', value: Math.max(0, Math.round((f.hpPct * m.maxHp) / 100)) });
        else ops.push({ target: 'mon', side: si, mon: mi, field: 'hpPercent', value: Math.max(0, Math.min(100, f.hpPct)) });
      }
      if (f.status !== (m.status || '')) ops.push({ target: 'mon', side: si, mon: mi, field: 'status', value: f.status });
      if ((f.forme || null) !== ((m as any).forme || null) && !(m.fainted || f.hpPct === 0)) ops.push({ target: 'mon', side: si, mon: mi, field: 'forme', value: f.forme || null });
    }));
    if (finalState) [0, 1].forEach(si => { if (JSON.stringify(finalState.sides[si].active) !== JSON.stringify(after.sides[si].active)) ops.push({ target: 'side', side: si, field: 'active', value: finalState.sides[si].active }); });
    return ops;
  };

  const save = async () => {
    if (!preview) return;
    setBusy(true); setErr(null);
    const want: (number | null)[][] = preview.want;
    const before = clone(state); for (const op of prePatch) applyOp(before, op);
    const q = (si: number) => want[si].filter((i, slot) => i !== null && before.sides[si].active[slot] !== i);
    const events: any[] = [];
    if (prePatch.length) events.push({ type: 'patch', ops: prePatch });
    const sim: any = { type: 'sim', p1Key: k1, p2Key: k2, seed };
    if (q(0).length) sim.p1Replacements = q(0);
    if (q(1).length) sim.p2Replacements = q(1);
    events.push(sim);
    const ops = postOps(); if (ops.length) events.push({ type: 'patch', ops });
    try {
      await api.recordTurn(battleId, { events, chosenActionKey: k1, chosenActionLabel: p1.find(a => a.key === k1)?.label, note });
      setPreview(null); setPicks({}); setFix({}); setPrePatch([]); setSeed(Math.floor(Math.random() * 1e9)); setNote(''); setRank({ busy: false });
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const manualAdvance = async () => {
    setBusy(true); setErr(null);
    try { await api.recordTurn(battleId, { events: [{ type: 'patch', ops: [{ target: 'turn', value: state.turn + 1 }] }], note: note || 'manual turn (board edited by hand)' }); onSaved(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const askCoach = async () => {
    if (!finalState) return;
    setRank({ busy: true });
    try {
      const st = clone(preview.state) as BattleState;
      for (const op of postOps()) { if (!(op.target === 'side' && op.field === 'active' && op.side === 0)) applyOp(st, op); }
      // the slots that need a decision: your actives that fainted this turn
      // put your fainted Pokémon back in their slots so the ranking decides who fills them
      const a = [...st.sides[0].active]; myFaintSlots.forEach(x => { a[x.slot] = x.i; }); st.sides[0].active = a;
      const r = await api.rankReplacements(st, { n: 32 });
      setRank({ busy: false, options: r.options, n: r.rolloutsPerOption });
    } catch (e) { setRank({ busy: false, err: e }); }
  };

  if (!inspect) return <Spinner label="Loading moves…" />;
  const st0 = state;
  const fainted = preview ? preview.state.sides.flatMap((sd: any, si: number) => sd.pokemon.map((m: MonState, mi: number) => ({ si, mi, m })).filter((x: any) => x.m.fainted && !st0.sides[x.si].pokemon[x.mi].fainted)) : [];
  // "your" slots whose Pokémon fainted this turn and that you still have someone to send in for
  const formeNotes: string[] = preview ? preview.state.sides.flatMap((sd: any, si: number) => sd.pokemon.map((m: any, mi: number) => {
    const was = (st0.sides[si].pokemon[mi] as any)?.forme || null; const now = m.forme || null;
    if (was === now || m.fainted) return null;
    const fm = toggleFormesOf(m.set.species).find((x: any) => x.name === (now || was));
    if (!fm) return null;
    return `${si === 0 ? 'Your' : 'Their'} ${m.set.species}: ${now ? fm.label : `back from ${fm.label}`}`;
  }).filter(Boolean)) : [];
  const sideOut = (si: number) => !!preview && preview.state.sides[si].pokemon.every((m: MonState, mi: number) => m.fainted || fix[`${si}:${mi}`]?.hpPct === 0);
  const gameOver = preview ? (preview.ended || sideOut(0) || sideOut(1)) : false;
  // their outsiders can only come in while one of their assumed four is still unseen
  const canSwapIn = preview ? unseenBench(preview.state) !== null : false;
  const myFaintSlots = preview && !gameOver ? st0.sides[0].active.map((i, slot) => ({ i, slot })).filter(x => x.i !== null && preview.state.sides[0].pokemon[x.i!].fainted) : [];

  return (
    <section className="panel space-y-3" aria-label="What happened" id="what-happened">
      <h2 className="panel-title mb-0">What happened?</h2>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="block text-xs"><span className="label">You did</span>
          <select id="rt-p1" className="input" value={k1} onChange={e => setP1Key(e.target.value)} aria-label="What you did">
            {p1.map(a => <option key={a.key} value={a.key}>{actionText(a, state)}</option>)}
          </select></label>
        <label className="block text-xs"><span className="label">They did</span>
          <select id="rt-p2" className="input" value={k2} onChange={e => setP2Key(e.target.value)} aria-label="What they did">
            {p2.map(a => <option key={a.key} value={a.key}>{plainSlots(a, { ...state, sides: [state.sides[1], state.sides[0]] } as any).map(l => `${l.who}: ${l.what.replace(/ on (their|your) /, (_m, w) => (w === 'their' ? ' on your ' : ' on their '))}`).join(' · ')}</option>)}
          </select></label>
      </div>
      <button className="text-xs font-semibold text-sky-300 underline" onClick={() => setShowReveal(v => !v)}>They used a move, item or ability that isn't listed?</button>
      {showReveal && <div className="rounded-lg border border-ink-600 p-2"><RevealBox battleId={battleId} state={state} onSaved={onSaved} /></div>}
      <button className="btn btn-primary w-full" onClick={run} disabled={busy || !k1 || !k2}>{busy ? 'Playing it out…' : preview ? 'Play it out again' : 'Play it out'}</button>
      <ErrorBox error={err} />

      {preview && finalState && (
        <div className="space-y-3">
          {fainted.length > 0 && <div className="rounded-lg border border-rose-500/50 bg-rose-500/10 p-2 text-sm" data-testid="fainted-note">{fainted.map((x: any) => `${x.si === 0 ? 'Your' : 'Their'} ${x.m.set.species} fainted`).join(' · ')}</div>}
          {formeNotes.length > 0 && <div className="rounded-lg border border-amber-400/50 bg-amber-400/10 p-2 text-sm" data-testid="forme-note">{formeNotes.join(' · ')} <span className="text-[11px] text-slate-400">(change it under “Fix HP and status” if that’s not what happened)</span></div>}
          {gameOver && <div className="rounded-lg border border-neon-cyan/60 p-2 text-center font-display text-lg" data-testid="turn-game-over">{sideOut(0) && sideOut(1) ? 'Tie — both sides are out.' : sideOut(1) ? 'You won! Everything they brought has fainted.' : sideOut(0) ? 'They won — everything you brought has fainted.' : preview.winner === 'p1' ? 'You won!' : 'They won.'} Save to finish the battle.</div>}
          {!gameOver && <div className="space-y-2" aria-label="Who is out now">
            <div className="label">Who's out now? Tap to change</div>
            {[1, 0].map(si => (
              <div key={si} className="space-y-1.5">
                {finalState.sides[si].active.map((cur, slot) => (
                  <SlotPicker key={slot} side={si as 0 | 1} slot={slot} before={st0} after={preview.state} current={cur} pick={picks[`${si}:${slot}`]}
                    roster={si === 1 && canSwapIn ? roster?.opponent ?? [] : []} allowNew={si === 1 && canSwapIn} newName={newName[`${si}:${slot}`] || ''}
                    setNewName={v => setNewName({ ...newName, [`${si}:${slot}`]: v })}
                    onPick={p => setPicks({ ...picks, [`${si}:${slot}`]: p })} />
                ))}
              </div>
            ))}
          </div>}
          {myFaintSlots.length > 0 && finalState.sides[0].pokemon.some((m, k) => !m.fainted && !finalState.sides[0].active.includes(k)) && (
            <div className="rounded-lg border border-neon-cyan/40 p-2 text-sm" data-testid="send-in">
              <div className="flex flex-wrap items-center gap-2"><b>Who should you send in?</b>
                <button className="btn py-0.5 text-xs" onClick={askCoach} disabled={rank.busy}>{rank.busy ? 'Simulating…' : 'Ask the coach'}</button></div>
              <ErrorBox error={rank.err} />
              {rank.options && (
                <ul className="mt-1 space-y-1">
                  {rank.options.map((o, k) => (
                    <li key={o.switchIn.join(',')}>
                      <button className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1 text-left ${k === 0 ? 'border-emerald-500/70 bg-emerald-500/10' : 'border-ink-600'}`}
                        onClick={() => { const np = { ...picks }; o.slots.forEach((slot, j) => { np[`0:${slot}`] = { kind: 'mon', index: o.switchIn[j] }; }); setPicks(np); }}>
                        {o.switchIn.map(i => <Sprite key={i} species={finalState.sides[0].pokemon[i].set.species} size={32} />)}
                        <span className="flex-1">{o.switchIn.map(i => finalState.sides[0].pokemon[i].set.species).join(' + ')}{k === 0 ? ' — best' : ''}</span>
                        <b>{pct(o.winRate, 0)}</b>
                      </button>
                    </li>
                  ))}
                  <li className="text-[11px] text-slate-400">Win chance from {rank.n} simulated battles each (their sets are the coach's best guesses). Tap one to use it.</li>
                </ul>
              )}
            </div>
          )}
          <details className="text-xs" open={fainted.length === 0}>
            <summary className="font-semibold text-slate-200">Fix HP and status to match your game</summary>
            <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
              {preview.state.sides.flatMap((sd: any, si: number) => sd.pokemon.map((m: MonState, mi: number) => ({ si, mi, m }))).filter((x: any) =>
                finalState.sides[x.si].active.includes(x.mi) || st0.sides[x.si].active.includes(x.mi) || monHpPercent(st0.sides[x.si].pokemon[x.mi]) !== monHpPercent(x.m)).map((x: any) => {
                const key = `${x.si}:${x.mi}`; const f = fix[key] || { hpPct: monHpPercent(x.m), status: x.m.status || '', forme: x.m.forme || null };
                return (
                  <div key={key} className="rounded border border-ink-600 p-1.5">
                    <div className="flex items-center gap-1"><Sprite species={x.m.set.species} size={28} /><b>{x.si === 0 ? 'Your' : 'Their'} {x.m.set.species}</b>
                      <select className="input ml-auto w-auto py-0 text-xs" style={{ minHeight: 30 }} value={f.status} aria-label={`${x.m.set.species} status after the turn`} onChange={e => setFix({ ...fix, [key]: { ...f, status: e.target.value } })}>
                        {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select></div>
                    {toggleFormesOf(x.m.set.species).length > 0 && (
                      <div className="my-1 flex flex-wrap gap-1">
                        {toggleFormesOf(x.m.set.species).map((fm: any) => {
                          const on = f.forme === fm.name;
                          return <button key={fm.name} className={`rounded-lg border px-2 py-0.5 text-[11px] ${on ? 'border-neon-amber bg-amber-500/20 text-neon-amber' : 'border-ink-600 text-slate-300'}`} aria-pressed={on}
                            aria-label={`${x.si === 0 ? 'Your' : 'Their'} ${x.m.set.species}: ${fm.label}`} onClick={() => setFix({ ...fix, [key]: { ...f, forme: on ? null : fm.name } })}>{on ? '✓ ' : ''}{fm.label}</button>;
                        })}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input type="range" min={0} max={100} value={Math.round(f.hpPct)} aria-label={`${x.m.set.species} HP after the turn`} className="min-w-0 flex-1 accent-cyan-400" onChange={e => setFix({ ...fix, [key]: { ...f, hpPct: Number(e.target.value) } })} />
                      <span className={`w-11 rounded px-1 text-center font-bold text-ink-950 ${hpColor(f.hpPct)}`}>{Math.round(f.hpPct)}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
          <details className="text-xs text-slate-400"><summary>What the simulator played out</summary>
            <div className="max-h-52 overflow-auto rounded bg-ink-950 p-2 font-mono text-[11px] leading-5">{(preview.log as string[]).map((l, i) => <div key={i}>{l}</div>)}</div>
          </details>
          <button className="btn btn-primary w-full py-3 font-display tracking-widest" onClick={save} disabled={busy}>SAVE → NEXT TURN</button>
        </div>
      )}
      <details className="text-xs text-slate-400">
        <summary>Other options</summary>
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <label><span className="label">Random seed</span><input className="input w-36" type="number" value={seed} onChange={e => setSeed(Number(e.target.value))} /></label>
          <input className="input max-w-xs" placeholder="note (optional)" value={note} onChange={e => setNote(e.target.value)} aria-label="Turn note" />
          <button className="btn" onClick={manualAdvance} disabled={busy} title="Use after editing the field by hand">I fixed the field by hand — next turn</button>
        </div>
      </details>
    </section>
  );
}

function SlotPicker({ side, slot, before, after, current, pick, roster, onPick, newName, setNewName, allowNew }: {
  side: 0 | 1; slot: number; before: BattleState; after: BattleState; current: number | null; pick?: Pick; allowNew?: boolean;
  roster: { teamIndex: number; set: PokemonSet }[]; onPick: (p: Pick) => void; newName: string; setNewName: (v: string) => void;
}) {
  const sd = after.sides[side];
  const was = before.sides[side].active[slot];
  const changed = current !== was || (was !== null && sd.pokemon[was]?.fainted);
  const curMon = current !== null ? sd.pokemon[current] : null;
  const options = sd.pokemon.map((m, k) => ({ m, k })).filter(x => !x.m.fainted && (x.k === current || !sd.active.includes(x.k) || after.sides[side].active[slot] === x.k));
  const inBrought = new Set(sd.pokemon.map(m => toID(m.set.species)));
  const outsiders = side === 1 ? roster.filter(r => !inBrought.has(toID(r.set.species))) : [];
  const who = side === 0 ? 'Your' : 'Their';
  return (
    <div className={`rounded-xl border p-2 ${changed ? 'border-amber-400/70 bg-amber-400/5' : 'border-ink-600'}`} data-testid={`slot-${side}-${slot}`}>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-[11px] text-slate-400">{who} {sd.active.length > 1 ? (side === 0 ? `slot ${slot + 1}` : `slot ${'AB'[slot]}`) : 'Pokémon'}</span>
        {curMon ? <><Sprite species={curMon.set.species} back={side === 0} size={32} /><b>{curMon.set.species}</b></> : <i className="text-slate-400">empty</i>}
        {changed && <span className="chip bg-amber-600/50">new</span>}
        {pick?.kind === 'unknown' && <span className="chip bg-ink-700">not sure</span>}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {options.filter(x => x.k !== current).map(({ m, k }) => (
          <button key={k} className="flex items-center gap-1 rounded-lg border border-ink-600 px-1 text-xs" onClick={() => onPick({ kind: 'mon', index: k })} aria-label={`${who} ${m.set.species} came in`}>
            <Sprite species={m.set.species} size={28} />{m.set.species}
          </button>
        ))}
        {outsiders.map(r => (
          <button key={r.teamIndex} className="flex items-center gap-1 rounded-lg border border-dashed border-ink-500 px-1 text-xs text-slate-300" onClick={() => onPick({ kind: 'roster', teamIndex: r.teamIndex })} aria-label={`Their ${r.set.species} came in`} title="Wasn't in the four the coach assumed they brought">
            <Sprite species={r.set.species} size={28} />{r.set.species}
          </button>
        ))}
        {side === 1 && allowNew && (
          <span className="flex items-center gap-1">
            <input className="input w-28 py-0 text-xs" style={{ minHeight: 30 }} placeholder="other Pokémon" value={newName} onChange={e => setNewName(e.target.value)} aria-label={`Their slot ${'AB'[slot]}: another Pokémon`} />
            <button className="btn py-0 text-xs" style={{ minHeight: 30 }} disabled={!newName.trim()} onClick={() => onPick({ kind: 'new', species: newName.trim() })}>Add</button>
          </span>
        )}
        {side === 1 && changed && <button className="text-[11px] text-slate-400 underline" onClick={() => onPick({ kind: 'unknown' })}>not sure yet</button>}
      </div>
    </div>
  );
}
