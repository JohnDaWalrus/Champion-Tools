// Battle Coach tab: port of battle-coach/frontend/src/App.tsx running fully in the browser.
// Routes live under #/coach/... ; any other hash (the Optimizer, My data) renders nothing here.
import { Component, useEffect, useState, type ReactNode } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { BattleAssistant } from './pages/BattleAssistant';
import { DamageCalc } from './pages/DamageCalc';
import { TeamBuilder } from './pages/TeamBuilder';
import { Scenario } from './pages/Scenario';
import { History } from './pages/History';
import { Settings } from './pages/Settings';
import { ReplayImport } from './pages/ReplayImport';
import { Live } from './pages/Live';
import { useCoach } from './store';
import { takeIncoming } from './bridge';
import { onJobsChange, runningJobs } from './backend/jobs';
import { useWakeLock } from '../shared/background';
import './coach.css';

const MAIN_NAV = [
  { to: '/coach', label: 'Battle' },
  { to: '/coach/live', label: 'Live' },
];
const NAV = [
  { to: '/coach/replay', label: 'Import Replay' },
  { to: '/coach/calc', label: 'Damage Calc' },
  { to: '/coach/teams', label: 'Team Builder' },
  { to: '/coach/scenario', label: 'What-If' },
  { to: '/coach/history', label: 'History' },
  { to: '/coach/settings', label: 'Settings' },
];

function StatusDot() {
  const h = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 15000, retry: false });
  const ok = h.data?.simService?.ok;
  return (
    <span className="flex items-center gap-1 text-[11px] text-slate-400" role="status" aria-live="polite">
      <span className={`h-2 w-2 rounded-full ${h.isLoading ? 'bg-slate-500' : ok ? 'bg-emerald-400' : 'bg-rose-500'}`} />
      {h.isLoading ? 'starting simulator' : ok ? 'simulator ready (in browser)' : 'simulator failed to start'}
    </span>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidUpdate(prev: { resetKey?: string }) { if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="panel border-rose-500/50 text-sm">
        <div className="font-display text-lg font-bold text-rose-300">This page hit an error</div>
        <p className="mt-1 text-slate-300">{this.state.error.message}</p>
        <p className="mt-1 text-slate-400">Your saved battles are not affected. Switch pages or press the button to retry.</p>
        <button className="btn mt-2" onClick={() => this.setState({ error: null })}>Retry</button>
      </div>
    );
  }
}

/** Keeps the screen awake while any analysis runs (even if you navigate to another coach page). */
function WakeLockWhileRunning() {
  const [running, setRunning] = useState(runningJobs().length > 0);
  useEffect(() => onJobsChange(() => setRunning(runningJobs().length > 0)), []);
  const { supported, held } = useWakeLock(running);
  if (!running) return null;
  return <span className="text-[11px] text-amber-300" role="status">Analysis running{supported && held ? ' · screen kept on' : ''}</span>;
}

/** Team sent from the Optimizer: take it on mount and on every hash change carrying from=optimizer. */
function TeamBridge() {
  const { setIncoming } = useCoach();
  const nav = useNavigate();
  useEffect(() => {
    let alive = true;
    const check = async () => {
      const t = await takeIncoming().catch(() => undefined);
      if (t && alive) { setIncoming(t); nav('/coach/new', { replace: true }); }
    };
    check();
    window.addEventListener('hashchange', check);
    return () => { alive = false; window.removeEventListener('hashchange', check); };
  }, []); // eslint-disable-line
  return null;
}

function Shell() {
  const loc = useLocation();
  const inTools = NAV.some(n => loc.pathname.startsWith(n.to));
  const [tools, setTools] = useState(inTools);
  useEffect(() => { if (inTools) setTools(true); }, [inTools]);
  if (!loc.pathname.startsWith('/coach')) return null;
  return (
    <>
      <header className="border-b border-ink-700 bg-ink-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <div className="font-display text-base font-bold tracking-wider sm:text-lg">
            <span className="text-neon-red">POKÉMON</span> <span className="hidden text-slate-100 sm:inline">CHAMPIONS</span> <span className="bg-gradient-to-r from-cyan-300 to-fuchsia-400 bg-clip-text text-transparent">BATTLE COACH</span>
          </div>
          <div className="ml-auto flex items-center gap-3"><WakeLockWhileRunning /><StatusDot /></div>
          <nav aria-label="Battle Coach" className="-mx-1 flex w-full flex-wrap gap-1 px-1 pb-1">
            {MAIN_NAV.map(n => <NavLink key={n.to} to={n.to} end={n.to === '/coach'} className={({ isActive }) => `tab ${isActive || (n.to === '/coach' && loc.pathname === '/coach/new') ? 'tab-active' : ''}`}>{n.label}</NavLink>)}
            <button type="button" className={`tab ml-auto ${inTools ? 'tab-active' : ''}`} aria-expanded={tools} onClick={() => setTools(t => !t)}>More tools {tools ? '▴' : '▾'}</button>
            {tools && <div className="flex w-full gap-1 overflow-x-auto pb-1" aria-label="More tools">
              {NAV.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `tab text-xs ${isActive ? 'tab-active' : ''}`}>{n.label}</NavLink>)}
            </div>}
          </nav>
        </div>
      </header>
      <main id="coach-main" tabIndex={-1} className="mx-auto max-w-[1600px] px-3 py-4 outline-none">
        <ErrorBoundary resetKey={loc.pathname}>
          <Routes>
            <Route path="/coach" element={<BattleAssistant />} />
            <Route path="/coach/new" element={<BattleAssistant newMode />} />
            <Route path="/coach/live" element={<Live />} />
            <Route path="/coach/replay" element={<ReplayImport />} />
            <Route path="/coach/calc" element={<DamageCalc />} />
            <Route path="/coach/teams" element={<TeamBuilder />} />
            <Route path="/coach/scenario" element={<Scenario />} />
            <Route path="/coach/history" element={<History />} />
            <Route path="/coach/settings" element={<Settings />} />
            <Route path="*" element={<p className="text-sm text-slate-400">Unknown Battle Coach page. <NavLink className="text-sky-300 underline" to="/coach">Open the Battle Coach</NavLink>.</p>} />
          </Routes>
        </ErrorBoundary>
      </main>
    </>
  );
}

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 5000 } } });

export default function CoachApp({ active }: { active: boolean }) {
  return (
    <QueryClientProvider client={qc}>
      <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <TeamBridge />
        <div aria-hidden={!active || undefined}><Shell /></div>
      </HashRouter>
    </QueryClientProvider>
  );
}
