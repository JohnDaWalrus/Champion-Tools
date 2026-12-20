import React, { Suspense, useEffect, useState } from 'react';
import DataPage from './shared/DataPage';
import { applyPrefs, hydratePrefs, loadPrefs, savePrefs, watchSystem, type UiPrefs } from './shared/uiPrefs';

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
  const [prefs, setPrefsState] = useState<UiPrefs>(loadPrefs);
  const [lookOpen, setLookOpen] = useState(false);
  const setPrefs = (p: UiPrefs) => { setPrefsState(p); savePrefs(p); };
  useEffect(() => { hydratePrefs().then((p) => { if (p) setPrefsState(p); }); }, []);
  useEffect(() => { applyPrefs(prefs); return watchSystem(() => applyPrefs(prefs)); }, [prefs]);
  useEffect(() => {
    const cls = tab === 'coach' ? 'theme-coach' : 'theme-optimizer';
    document.documentElement.classList.remove('theme-coach', 'theme-optimizer');
    document.documentElement.classList.add(cls);
    document.documentElement.classList.toggle('dark', tab === 'coach');
    applyPrefs(prefs);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (t: Tab) => {
    if (t === tab) return;
    if (t === 'coach') location.hash = (sessionStorage.getItem('lastCoachHash') || '#/coach');
    else location.hash = t === 'data' ? '#/data' : '#/optimizer';
  };
  useEffect(() => { if (tab === 'coach') sessionStorage.setItem('lastCoachHash', location.hash); });

  const opt = (label: string, on: boolean, onClick: () => void, testid: string) => (
    <button key={label} onClick={onClick} data-testid={testid} aria-pressed={on}
      className={`look-opt rounded-lg px-3 py-2 text-sm font-semibold ${on ? 'look-opt-on' : ''}`}>{label}</button>
  );
  return (
    <div className="min-h-screen">
      <nav className="shell-nav sticky top-0 z-50 flex items-center gap-1 overflow-x-auto px-2 py-1.5 backdrop-blur" aria-label="Apps">
        <span className="mr-2 hidden font-black tracking-tight sm:inline">Champions<span className="shell-brand">Lab</span></span>
        {([['optimizer', 'Team Optimizer'], ['coach', 'Battle Coach'], ['data', 'My data']] as [Tab, string][]).map(([t, label]) => (
          <button key={t} onClick={() => go(t)} aria-current={tab === t ? 'page' : undefined}
            className={`shell-tab ${tab === t ? 'shell-tab-on' : 'shell-tab-off'}`}>{label}</button>
        ))}
        <button onClick={() => setLookOpen((o) => !o)} className="shell-tab shell-tab-off look-btn ml-auto shrink-0" aria-label="Look: theme and button size" aria-expanded={lookOpen} data-testid="look-btn">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" /></svg>
        </button>
      </nav>
      {lookOpen && (
        <div className="fixed inset-0 z-[60]" onClick={() => setLookOpen(false)}>
          <div className="look-pop look-pop-pos absolute right-2 w-[min(92vw,320px)] rounded-2xl p-3 shadow-xl" onClick={(e) => e.stopPropagation()} data-testid="look-pop">
            <div className="text-xs font-bold uppercase tracking-wider opacity-70">Theme</div>
            <div className="mt-1 grid grid-cols-3 gap-1">
              {opt('Match phone', prefs.theme === 'system', () => setPrefs({ ...prefs, theme: 'system' }), 'theme-system')}
              {opt('Light', prefs.theme === 'light', () => setPrefs({ ...prefs, theme: 'light' }), 'theme-light')}
              {opt('Dark', prefs.theme === 'dark', () => setPrefs({ ...prefs, theme: 'dark' }), 'theme-dark')}
            </div>
            <div className="mt-3 text-xs font-bold uppercase tracking-wider opacity-70">Big buttons</div>
            <div className="mt-1 grid grid-cols-3 gap-1">
              {opt('Phones', prefs.big === 'auto', () => setPrefs({ ...prefs, big: 'auto' }), 'big-auto')}
              {opt('On', prefs.big === 'on', () => setPrefs({ ...prefs, big: 'on' }), 'big-on')}
              {opt('Off', prefs.big === 'off', () => setPrefs({ ...prefs, big: 'off' }), 'big-off')}
            </div>
            <div className="mt-2 text-xs opacity-70">Big buttons makes every button easier to tap and, on phones, moves the app switcher to the bottom of the screen.</div>
            <button onClick={() => setLookOpen(false)} className="look-opt mt-3 w-full rounded-lg py-2 text-sm font-semibold">Done</button>
          </div>
        </div>
      )}
      <div style={{ display: tab === 'optimizer' ? 'block' : 'none' }} className="app-optimizer">
        {opened.optimizer && <Boundary name="Team Optimizer"><Suspense fallback={<Loading what="Team Optimizer" />}><OptimizerApp active={tab === 'optimizer'} /></Suspense></Boundary>}
      </div>
      <div style={{ display: tab === 'coach' ? 'block' : 'none' }} className="app-coach dark">
        {opened.coach && <Boundary name="Battle Coach"><Suspense fallback={<Loading what="Battle Coach" />}><CoachApp active={tab === 'coach'} /></Suspense></Boundary>}
      </div>
      {tab === 'data' && <div className="app-data"><DataPage /></div>}
    </div>
  );
}
