// Helpers for long runs: keep the screen awake on phones and notice when the browser hides the tab.
import { useEffect, useState } from 'react';
import { isMobile } from './pool';

/** Holds a screen wake lock while `active` (supported on iOS 16.4+, Android Chrome, desktop Chrome/Edge). */
export function useWakeLock(active: boolean): { supported: boolean; held: boolean } {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!active || !supported) return;
    let lock: any = null; let cancelled = false;
    const acquire = async () => {
      try {
        lock = await (navigator as any).wakeLock.request('screen');
        if (cancelled) { lock.release(); return; }
        setHeld(true);
        lock.addEventListener?.('release', () => setHeld(false));
      } catch { setHeld(false); }
    };
    acquire();
    const onVis = () => { if (document.visibilityState === 'visible' && active) acquire(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVis); try { lock?.release(); } catch { /* */ } setHeld(false); };
  }, [active, supported]);
  return { supported, held };
}

export function useVisible(): boolean {
  const [v, setV] = useState(typeof document === 'undefined' ? true : document.visibilityState === 'visible');
  useEffect(() => {
    const f = () => setV(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return v;
}

/** Plain-language note for the run screens. */
export function backgroundNote(): string {
  return isMobile()
    ? 'On a phone, keep this tab open and the screen on: iPhone and Android pause web pages in the background. Long runs use a lot of battery; plug in for big evolutions.'
    : 'You can switch tabs: battles keep running in background workers (browsers may slow them a bit). Closing the tab stops the run.';
}
