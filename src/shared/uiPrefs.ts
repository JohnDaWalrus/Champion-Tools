// Site-wide look (Dec 20, 2026): theme (Light / Dark / Match phone) and Big buttons for one-handed phone use.
// localStorage gives a synchronous first paint (no flash); every change is mirrored to IndexedDB (opt_settings) and
// restored from there if localStorage was wiped, like the Optimizer settings.
import { db } from './db';

export type ThemePref = 'system' | 'light' | 'dark';
export interface UiPrefs { theme: ThemePref; big: 'auto' | 'on' | 'off' }
const KEY = 'ui.prefs';
const DEFAULTS: UiPrefs = { theme: 'system', big: 'auto' };

export function loadPrefs(): UiPrefs {
  try { const v = localStorage.getItem(KEY); if (v) return { ...DEFAULTS, ...JSON.parse(v) }; } catch { /* private mode */ }
  return { ...DEFAULTS };
}
export function savePrefs(p: UiPrefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* full or blocked */ }
  db.put('opt_settings', KEY, p).catch(() => {});
}
export async function hydratePrefs(): Promise<UiPrefs | null> {
  try { if (localStorage.getItem(KEY) != null) return null; } catch { /* */ }
  try { const v = await db.get('opt_settings', KEY); if (v) { const p = { ...DEFAULTS, ...(v as any) }; try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* */ } return p; } } catch { /* */ }
  return null;
}

const mq = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);
const coarse = () => (typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : false);
export function resolvedDark(p: UiPrefs): boolean { return p.theme === 'dark' || (p.theme === 'system' && !!mq()?.matches); }
export function bigOn(p: UiPrefs): boolean { return p.big === 'on' || (p.big === 'auto' && coarse()); }

/** Put the classes on <html>: ui-dark / ui-light (site theme) and ui-big (bigger tap targets). */
export function applyPrefs(p: UiPrefs) {
  const el = document.documentElement;
  const dark = resolvedDark(p);
  // switch colours instantly (no 150 ms fade on every card), then let normal transitions back on
  el.classList.add('ui-switching');
  el.classList.toggle('ui-dark', dark);
  el.classList.toggle('ui-light', !dark);
  el.classList.toggle('ui-big', bigOn(p));
  el.style.colorScheme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f0b1d' : '#f4f1fe');
  void el.offsetHeight;
  setTimeout(() => el.classList.remove('ui-switching'), 50);
}
export function watchSystem(cb: () => void) {
  const m = mq(); if (!m) return () => {};
  const f = () => cb();
  m.addEventListener ? m.addEventListener('change', f) : (m as any).addListener(f);
  return () => { m.removeEventListener ? m.removeEventListener('change', f) : (m as any).removeListener(f); };
}
