// Registers the service worker that makes the site work offline after the first visit.
export type SwState = 'unsupported' | 'installing' | 'ready' | 'update' | 'error' | 'dev';
let state: SwState = 'installing';
const listeners = new Set<(s: SwState) => void>();
function set(s: SwState) { state = s; listeners.forEach((f) => f(s)); }
export function swState() { return state; }
export function onSwState(f: (s: SwState) => void) { listeners.add(f); return () => listeners.delete(f); }

export function registerServiceWorker() {
  if (import.meta.env.DEV) { set('dev'); return; }
  if (!('serviceWorker' in navigator)) { set('unsupported'); return; }
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      if (reg.active && !reg.installing) set('ready');
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        set(reg.active ? 'installing' : 'installing');
        w.addEventListener('statechange', () => {
          if (w.state === 'installed') set(navigator.serviceWorker.controller ? 'update' : 'ready');
          if (w.state === 'activated' && !navigator.serviceWorker.controller) set('ready');
        });
      });
      await navigator.serviceWorker.ready;
      if (state === 'installing') set('ready');
    } catch { set('error'); }
  });
}
