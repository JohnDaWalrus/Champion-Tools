import React, { Suspense, useEffect, useState } from 'react';
import DataPage from './shared/DataPage';

const OptimizerApp = React.lazy(() => import('./optimizer/OptimizerApp'));
const CoachApp = React.lazy(() => import('./coach/CoachApp'));

type Tab = 'optimizer' | 'coach' | 'data';
function tabFromHash(): Tab {
  const h = location.hash || '';
  if (h.startsWith('#/coach')) return 'coach';
  if (h.startsWith('#/data')) return 'data';
  return 'optimizer';
}

class Boundary extends React.Component<{ name: string; children: React.ReactNode }, { err: any }> {
  state = { err: null as any };
  static getDerivedStateFromError(err: any) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="m-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
        <div className="font-bold">The {this.props.name} hit an error.</div>
        <pre className="mt-2 whitespace-pre-wrap text-xs">{String(this.state.err?.message || this.state.err)}</pre>
        <button className="mt-3 rounded-lg bg-red-600 px-3 py-1.5 text-white" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

const Loading = ({ what }: { what: string }) => <div className="p-8 text-center text-sm opacity-70">Loading the {what}…</div>;

export default function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash());
  // Apps stay mounted once opened, so a running evolution or analysis keeps going while you look at the other tab.
  const [opened, setOpened] = useState<Record<Tab, boolean>>({ optimizer: tab === 'optimizer', coach: tab === 'coach', data: tab === 'data' });
  useEffect(() => {
    const f = () => { const t = tabFromHash(); setTab(t); setOpened((o) => (o[t] ? o : { ...o, [t]: true })); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  useEffect(() => {
    const cls = tab === 'coach' ? 'theme-coach' : 'theme-optimizer';
    document.documentElement.classList.remove('theme-coach', 'theme-optimizer');
    document.documentElement.classList.add(cls);
    document.documentElement.classList.toggle('dark', tab === 'coach');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tab === 'coach' ? '#070a14' : '#6e62a8');
  }, [tab]);

  const go = (t: Tab) => {
    if (t === tab) return;
    if (t === 'coach') location.hash = (sessionStorage.getItem('lastCoachHash') || '#/coach');
    else location.hash = t === 'data' ? '#/data' : '#/optimizer';
  };
  useEffect(() => { if (tab === 'coach') sessionStorage.setItem('lastCoachHash', location.hash); });

  const dark = tab === 'coach';
  return (
    <div className="min-h-screen">
      <nav className={`sticky top-0 z-50 flex items-center gap-1 overflow-x-auto border-b px-2 py-1.5 backdrop-blur ${dark ? 'border-ink-600/70 bg-ink-950/85 text-slate-200' : 'border-lav-200 bg-white/80 text-lav-900'}`} aria-label="Apps">
        <span className="mr-2 hidden font-black tracking-tight sm:inline">Champions<span className={dark ? 'text-neon-cyan' : 'text-lav-600'}>Lab</span></span>
        {([['optimizer', 'Team Optimizer'], ['coach', 'Battle Coach'], ['data', 'My data']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => go(t)} aria-current={tab === t ? 'page' : undefined}
            className={`shell-tab ${tab === t ? (dark ? 'bg-neon-cyan/15 text-neon-cyan' : 'bg-lav-600 text-white') : (dark ? 'hover:bg-ink-800' : 'hover:bg-lav-100')}`}>{label}</button>
        ))}
      </nav>
      <div style={{ display: tab === 'optimizer' ? 'block' : 'none' }} className="app-optimizer">
        {opened.optimizer && <Boundary name="Team Optimizer"><Suspense fallback={<Loading what="Team Optimizer" />}><OptimizerApp active={tab === 'optimizer'} /></Suspense></Boundary>}
      </div>
      <div style={{ display: tab === 'coach' ? 'block' : 'none' }} className="app-coach dark">
        {opened.coach && <Boundary name="Battle Coach"><Suspense fallback={<Loading what="Battle Coach" />}><CoachApp active={tab === 'coach'} /></Suspense></Boundary>}
      </div>
      {tab === 'data' && <DataPage />}
    </div>
  );
}
