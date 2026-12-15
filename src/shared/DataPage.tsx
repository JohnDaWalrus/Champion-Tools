import { useEffect, useRef, useState } from 'react';
import { db } from './db';
import { onSwState, swState, type SwState } from './sw-register';
import engineVersion from '../engine/version.json';

const fmtBytes = (n?: number) => (n == null ? '?' : n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e3).toFixed(0) + ' KB');
const LABELS: Record<string, string> = {
  opt_teams: 'Optimizer teams', opt_runs: 'Past evolutions', opt_decisions: 'Play-tab decisions (playstyle)', opt_settings: 'Optimizer settings',
  coach_battles: 'Coach battles / history', coach_teams: 'Coach teams', coach_settings: 'Coach settings', shared: 'Teams being sent between tabs',
};

export default function DataPage() {
  const [cols, setCols] = useState<Record<string, number>>({});
  const [est, setEst] = useState<{ usage?: number; quota?: number }>({});
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [sw, setSw] = useState<SwState>(swState());
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setCols(await db.collections());
    if (navigator.storage?.estimate) setEst(await navigator.storage.estimate());
    if (navigator.storage?.persisted) setPersisted(await navigator.storage.persisted());
  };
  useEffect(() => { refresh(); return onSwState(setSw) as any; }, []);

  const exportAll = async () => {
    const data = await db.exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `champions-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setMsg(`Exported ${data.records.length} records.`);
  };
  const importFile = async (f: File, mode: 'merge' | 'replace') => {
    try {
      const n = await db.importAll(JSON.parse(await f.text()), mode);
      setMsg(`Imported ${n} records. Reload the page to see them everywhere.`);
      refresh();
    } catch (e: any) { setMsg('Import failed: ' + (e?.message || e)); }
  };
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const persist = async () => { if (navigator.storage?.persist) setPersisted(await navigator.storage.persist()); };
  const wipe = async () => {
    if (!confirm('Delete ALL saved teams, evolutions, playstyle and coach history on this device? This cannot be undone.')) return;
    await db.wipe(); setMsg('Everything was deleted.'); refresh();
  };

  const total = Object.values(cols).reduce((a, b) => a + b, 0);
  const swText: Record<SwState, string> = {
    ready: 'Ready: the site works offline on this device.', installing: 'Saving the site for offline use…',
    update: 'A new version was downloaded. Reload to use it.', unsupported: 'This browser can’t save the site offline.',
    error: 'Offline mode couldn’t be set up (the site still works online).', dev: 'Development server (offline mode off).',
  };
  const card = 'rounded-2xl border border-lav-200 bg-white/90 p-4 shadow-sm';
  const btn = 'min-h-[40px] rounded-xl px-4 py-2 text-sm font-semibold';
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 text-lav-950 sm:p-6">
      <h1 className="text-2xl font-black">My data</h1>
      <p className="text-sm text-lav-700">Everything is stored only in this browser on this device (IndexedDB). Nothing is uploaded. Use a backup file to move your data to another device or browser.</p>
      {msg && <div className="rounded-xl bg-lav-100 p-3 text-sm" role="status">{msg}</div>}

      <section className={card}>
        <h2 className="font-bold">Saved on this device ({total} records)</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {Object.keys(cols).length === 0 && <li className="text-lav-600">Nothing saved yet.</li>}
          {Object.entries(cols).map(([c, n]) => <li key={c} className="flex justify-between gap-2"><span>{LABELS[c] || c}</span><span className="tabular-nums text-lav-600">{n}</span></li>)}
        </ul>
        <div className="mt-2 text-xs text-lav-600">
          Storage used by this site: {fmtBytes(est.usage)} of {fmtBytes(est.quota)} available.
          {persisted === false && <> The browser may clear it if the device runs low on space. <button className="underline" onClick={persist}>Ask to keep it</button></>}
          {persisted && <> Protected from automatic clean-up.</>}
        </div>
      </section>

      <section className={card}>
        <h2 className="font-bold">Backup</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={`${btn} bg-lav-600 text-white`} onClick={exportAll}>Export all my data</button>
          <button className={`${btn} border border-lav-300 bg-white`} onClick={() => fileRef.current?.click()}>Import a backup…</button>
          <select aria-label="Import mode" className="min-h-[40px] rounded-xl border border-lav-300 bg-white px-2 text-sm" value={mode} onChange={(e) => setMode(e.target.value as any)}>
            <option value="merge">Merge with what’s here</option><option value="replace">Replace everything</option>
          </select>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f, mode); e.target.value = ''; }} />
        </div>
      </section>

      <section className={card}>
        <h2 className="font-bold">Offline</h2>
        <p className="mt-1 text-sm">{swText[sw]}</p>
        {sw === 'update' && <button className={`${btn} mt-2 bg-lav-600 text-white`} onClick={() => location.reload()}>Reload</button>}
        <p className="mt-2 text-xs text-lav-600">Battle engine: {engineVersion.version}. Device: {navigator.hardwareConcurrency || '?'} CPU threads.</p>
      </section>

      <section className={card}>
        <h2 className="font-bold">About & credits</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Battles run on <a className="underline" href="https://github.com/smogon/pokemon-showdown" target="_blank" rel="noreferrer">Pokémon Showdown</a> (MIT License, © Guangcong Luo and contributors), compiled for the browser.</li>
          <li>Damage calculations use <a className="underline" href="https://github.com/smogon/damage-calc" target="_blank" rel="noreferrer">@smogon/calc</a> (MIT License).</li>
          <li>Usage statistics: Smogon (smogon.com/stats) and public Pokémon Showdown replays. Sprites are loaded from Pokémon Showdown.</li>
          <li>Fan-made tool. Not affiliated with or endorsed by Nintendo, Game Freak, Creatures or The Pokémon Company. Pokémon and all related names are trademarks of their respective owners.</li>
        </ul>
      </section>

      <section className={`${card} border-red-200`}>
        <h2 className="font-bold text-red-800">Danger zone</h2>
        <button className={`${btn} mt-2 bg-red-600 text-white`} onClick={wipe}>Delete everything on this device</button>
      </section>
    </div>
  );
}
