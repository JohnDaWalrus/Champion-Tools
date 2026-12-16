// Live mode: watch your Pokémon Showdown battle as a spectator (guest, no login) and get advice every turn.
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BattleState, PokemonSet, ReplacementOption, Regulation } from '../types';
import { api } from '../api';
import { useCoach } from '../store';
import { LiveClient, type BattleRef } from '../live/client';
import { LiveBattle } from '../live/protocol';
import { useJob, settingsPayload } from '../components/Analysis';
import { DoThisCard } from '../components/SimpleAnalysis';
import { LeadAdvisor } from '../components/LeadAdvisor';
import { TeamImport } from '../components/TeamImport';
import { ErrorBox, Sprite } from '../components/ui';
import { pct } from '../lib/util';

const LS_USER = 'coach.live.username';
const LS_TEAM = 'coach.live.team';
const LS_DING = 'coach.live.ding';
const load = (k: string, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

function ding() {
  try {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext; if (!AC) return;
    const ctx = new AC(); const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.15, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.4);
  } catch { /* no audio */ }
  try { navigator.vibrate?.(120); } catch { /* no vibration */ }
}

export function Live() {
  const regs = useQuery({ queryKey: ['regs'], queryFn: api.regulations });
  const { analysis } = useCoach();
  const [name, setName] = useState(load(LS_USER));
  const [teamText] = useState(load(LS_TEAM));
  const [mySets, setMySets] = useState<PokemonSet[] | null>(null);
  const [status, setStatus] = useState<{ state: string; message?: string }>({ state: 'idle' });
  const [found, setFound] = useState<BattleRef[] | null>(null);
  const [publicList, setPublicList] = useState<BattleRef[] | null>(null);
  const [link, setLink] = useState('');
  const [room, setRoom] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [state, setState] = useState<BattleState | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobTurn, setJobTurn] = useState<number>(0);
  const [jobState, setJobState] = useState<BattleState | null>(null); // the exact position the running/finished analysis is about
  const [send, setSend] = useState<{ turn: number; options?: ReplacementOption[]; err?: unknown; busy: boolean } | null>(null);
  const [preview, setPreview] = useState<{ reg: Regulation; opp: PokemonSet[] } | null>(null);
  const [follow, setFollow] = useState(true);
  const [sound, setSound] = useState(load(LS_DING) === '1');
  const client = useRef<LiveClient | null>(null);
  const battles = useRef<Record<string, LiveBattle>>({});
  const species = useRef<Record<string, any> | null>(null);
  const lastKey = useRef('');
  const job = useJob(jobId);

  const regFor = (fmt: string): Regulation | undefined => {
    const all = regs.data?.regulations || [];
    const base = String(fmt || '').replace(/bo3$/, '');
    return all.find(r => (r as any).showdownFormat === base) || all.find(r => r.id === regs.data?.default) || all[0];
  };
  const ensure = () => { const c = client.current!; if (c.status !== 'connected' && c.status !== 'connecting') c.connect(); return c; };

  useEffect(() => {
    const c = new LiveClient();
    client.current = c;
    const offs = [
      c.on('status', (s: any) => setStatus(s)),
      c.on('battles', (_u: string, list: BattleRef[]) => setFound(list)),
      c.on('room-lines', (r: string, lines: string[]) => { const b = battles.current[r]; if (b) { b.feed(lines); setVer(v => v + 1); } }),
      c.on('room-gone', (_r: string, reason: string) => setMsg(reason)),
      c.on('popup', (m: string) => setMsg(m)),
      c.on('room-ended', () => setVer(v => v + 1)),
      c.on('next-battle', (_p: string, ref: BattleRef) => { battles.current[ref.roomId] = new LiveBattle(ref.roomId, load(LS_USER)); lastKey.current = ''; setPreview(null); setRoom(ref.roomId); setMsg('Next game started — following it.'); }),
    ];
    return () => { offs.forEach(f => f()); c.close(); };
  }, []);

  const watch = (idOrUrl: string) => {
    setErr(null); setMsg(null);
    const c = ensure();
    try {
      if (room) c.leave(room);
      const id = c.join(idOrUrl);
      battles.current[id] = new LiveBattle(id, name.trim());
      setRoom(id); setState(null); setJobId(null); setSend(null); setPreview(null); lastKey.current = '';
    } catch (e) { setErr(e); }
  };
  const findMine = async () => {
    setErr(null); setMsg(null); keep(LS_USER, name.trim());
    const c = ensure();
    try {
      const list = await c.findBattles(name.trim()); setFound(list); c.startPolling(name.trim());
      if (list.length === 1 && !room) watch(list[0].roomId);
    } catch (e) { setErr(e); }
  };
  const browse = async () => {
    setErr(null); const c = ensure();
    try { setPublicList(await c.roomlist('gen9championsvgc2026regmd')); } catch (e) { setErr(e); }
  };
  const stop = () => { if (room) client.current?.leave(room); setRoom(null); setState(null); setJobId(null); setSend(null); setPreview(null); };

  const b = room ? battles.current[room] : null;
  const phase = b?.phase;
  // react to the battle: team preview -> lead advice; each turn -> quick analysis; forced switch -> who to send in
  useEffect(() => {
    if (!b || !regs.data) return;
    const reg = regFor(b.formatId || "");
    if (!reg) return;
    const key = `${b.turn}:${phase}:${b.ended}:${b.started}`;
    if (key === lastKey.current) return;
    lastKey.current = key;
    if (b.ended) { if (jobId) api.cancelJob(jobId).catch(() => {}); if (follow && room) client.current?.followNext(room, b.mySide && name.trim() ? { players: [name.trim()] } : {}); } // follow HIS next game, not the opponent's
    (async () => {
      try {
        if (!b.started) {
          const other = b.mySide === 'p2' ? 'p1' : 'p2';
          const opp = (b.preview?.[other] || []).map((m: any) => (typeof m === 'string' ? m : m.species)).filter(Boolean);
          if (opp.length && !preview) { const r = await api.fillTeam(opp, reg.id); setPreview({ reg, opp: r.sets }); if (sound) ding(); }
          return;
        }
        if (!species.current) { const list = await api.species(reg.id); species.current = Object.fromEntries(list.map(s => [s.name, s])); }
        const r = await b.toCoachState(mySets, preview?.opp ?? null, reg as any, { guessSet: (sp: string) => api.guessSet(sp, reg.id).then(x => x.set), speciesInfo: species.current || undefined });
        setState(r.state); setWarn(r.warnings || []);
        if (b.ended) return;
        if (jobId) api.cancelJob(jobId).catch(() => {}); // a new turn makes the old answer stale
        if (r.forceSwitch?.includes(0)) {
          setJobId(null); setSend({ turn: b.turn, busy: true });
          try { const rr = await api.rankReplacements(r.state, { n: 24 }); setSend({ turn: b.turn, busy: false, options: rr.options }); } catch (e) { setSend({ turn: b.turn, busy: false, err: e }); }
          if (sound) ding();
          return;
        }
        if (r.forceSwitch?.length) return; // waiting for their replacement
        setSend(null); setJobId(null);
        const st = await api.analyzeScenario(r.state, { ...settingsPayload(analysis), budget: 'quick', scenarios: false }, true);
        setJobId(st.jobId); setJobTurn(b.turn); setJobState(r.state);
      } catch (e) { setErr(e); }
    })();
  }, [ver, phase, regs.data]); // eslint-disable-line
  useEffect(() => { if (job.result && sound) ding(); }, [job.result]); // eslint-disable-line

  const players = b ? `${b.players?.p1 || 'p1'} vs ${b.players?.p2 || 'p2'}` : '';

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <section className="panel space-y-2" aria-label="Live setup">
        <h1 className="font-display text-xl font-bold">Live from Showdown</h1>
        <p className="text-xs text-slate-400">Watches your battle as a spectator and updates the advice every turn. No password needed.</p>
        <div className="flex gap-2">
          <input className="input min-w-0 flex-1" placeholder="Your Showdown username" value={name} onChange={e => setName(e.target.value)} aria-label="Showdown username" onKeyDown={e => { if (e.key === 'Enter' && name.trim()) findMine(); }} />
          <button className="btn btn-primary" onClick={findMine} disabled={!name.trim()}>Find my battle</button>
        </div>
        <div className="flex gap-2">
          <input className="input min-w-0 flex-1 text-xs" placeholder="…or paste the battle link" value={link} onChange={e => setLink(e.target.value)} aria-label="Battle link" />
          <button className="btn" onClick={() => watch(link)} disabled={!link.trim()}>Watch</button>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
          <span role="status" data-testid="live-status">{status.state === 'connected' ? '● connected' : status.state === 'connecting' ? 'connecting…' : status.state === 'error' ? `connection problem${status.message ? `: ${status.message}` : ''}` : status.state === 'closed' ? 'disconnected — retrying' : 'not connected'}</span>
          <label className="flex items-center gap-1"><input type="checkbox" checked={sound} onChange={e => { setSound(e.target.checked); keep(LS_DING, e.target.checked ? '1' : '0'); }} />Ding / vibrate on new advice</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />Follow game 2/3</label>
          <button className="text-sky-300 underline" onClick={browse}>Watch a public battle</button>
        </div>
        {found && !room && (found.length ? (
          <ul className="space-y-1">{found.map(f => <li key={f.roomId}><button className="btn w-full justify-start text-xs" onClick={() => watch(f.roomId)}>{f.p1 && f.p2 ? `${f.p1} vs ${f.p2}` : f.roomId} · {f.formatId}</button></li>)}</ul>
        ) : <p className="text-xs text-slate-400">No Champions battle found for {name}. Checking again every 15 s. Hidden battles need the link.</p>)}
        {publicList && !room && <ul className="max-h-48 space-y-1 overflow-auto" aria-label="Public battles">{publicList.slice(0, 15).map(f => <li key={f.roomId}><button className="btn w-full justify-start text-xs" onClick={() => watch(f.roomId)}>{f.p1} vs {f.p2}{f.minElo ? ` · ${f.minElo}` : ''}</button></li>)}</ul>}
        {msg && <div className="rounded border border-amber-400/40 bg-amber-400/10 p-2 text-xs text-amber-100">{msg}</div>}
        <ErrorBox error={err} />
        <details className="text-xs" open={!mySets && !room}>
          <summary className="cursor-pointer text-slate-300">{mySets ? `Your team: ${mySets.map(s => s.species).join(', ')}` : 'Your team (so the coach knows your exact sets)'}</summary>
          <TeamImport regulationId={regs.data?.default || 'champions-vgc-2026-regmd'} label="Live team" fillDefaults initialText={teamText} autoImport={!!teamText} onParsed={(r, t) => { if (r.sets.length) { setMySets(r.sets); keep(LS_TEAM, t); } }} />
          {!mySets && <p className="text-slate-500">Without it, your Pokémon get their most-used sets.</p>}
        </details>
      </section>

      {room && b && (
        <section className="space-y-2" aria-label="Live battle">
          <div className="flex items-center gap-2 text-sm">
            <b className="min-w-0 flex-1 truncate">{players}</b>
            <span className="chip bg-ink-700" data-testid="live-turn">{b.ended ? 'finished' : b.started ? `turn ${b.turn}` : 'team preview'}</span>
            <button className="btn py-0.5 text-xs" onClick={stop}>Stop</button>
          </div>
          {!b.mySide && name && b.started && <p className="text-xs text-amber-300">{name} isn’t playing in this battle, so the advice is for {b.players?.p1}.</p>}
          {preview && !b.started && (mySets
            ? <LeadAdvisor reg={preview.reg} mine={mySets} opp={preview.opp} onUse={() => {}} />
            : <div className="panel text-xs" data-testid="live-preview"><div className="mb-1 font-bold">Their team</div>
                <div className="flex flex-wrap gap-1">{preview.opp.map(s => <span key={s.species} className="flex flex-col items-center"><Sprite species={s.species} size={40} />{s.species}</span>)}</div>
                <p className="mt-1 text-slate-400">Add your team above to get a lead recommendation.</p></div>)}
          {b.ended && <div className="panel text-center font-display text-lg" data-testid="live-ended">{b.tie ? 'Tie' : b.winner ? `${b.winner} won` : 'Battle over'} · {b.turn} turns</div>}
          {send && !b.ended && (
            <div className="panel space-y-1 text-sm" data-testid="live-send">
              <b>Who to send in (turn {send.turn})</b>
              {send.busy && <div className="text-xs text-slate-400">Simulating…</div>}
              <ErrorBox error={send.err} />
              {send.options?.map((o, k) => <div key={k} className={`flex items-center gap-2 rounded border px-2 py-1 ${k === 0 ? 'border-emerald-500/60' : 'border-ink-600'}`}>{state && o.switchIn.map(i => <Sprite key={i} species={state.sides[0].pokemon[i].set.species} size={28} />)}<span className="flex-1">{state ? o.switchIn.map(i => state.sides[0].pokemon[i].set.species).join(' + ') : ''}</span><b>{pct(o.winRate, 0)}</b></div>)}
            </div>
          )}
          {job.running && <div className="panel text-xs text-slate-300" data-testid="live-running">Thinking about turn {jobTurn}… {job.progress ? `${job.progress.completed ?? 0} battles simulated` : ''}</div>}
          {!job.running && job.result && jobState && jobTurn === b.turn && !b.ended && <DoThisCard result={job.result} state={jobState} />}
          {job.result && jobTurn !== b.turn && !b.ended && <p className="text-xs text-slate-400">New turn, updating…</p>}
          {job.error && <ErrorBox error={job.error} />}
          {warn.length > 0 && <details className="text-[11px] text-slate-400"><summary>Notes ({warn.length})</summary>{warn.map(w => <div key={w}>{w}</div>)}</details>}
        </section>
      )}
    </div>
  );
}
