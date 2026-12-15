// Locating the static data snapshot (public/data/...) from both the page and Web Workers.
// The site may live under a GitHub Pages subpath, so everything is resolved relative to the app base.
let base: string | null = null;

/** Absolute URL of the site root (e.g. https://user.github.io/repo/). */
export function appBase(): string {
  if (base) return base;
  if (typeof document !== 'undefined') {
    base = new URL(import.meta.env?.BASE_URL || './', document.baseURI).href;
  } else if ((globalThis as any).__APP_BASE) {
    base = (globalThis as any).__APP_BASE;
  } else if (typeof location !== 'undefined') {
    // Worker fallback: workers live in <base>/assets/
    base = new URL('../', location.href).href;
  } else {
    base = 'http://localhost/';
  }
  return base!;
}
/** Workers: call with the base the page sends, so data URLs are right. */
export function setAppBase(b: string) { base = b; (globalThis as any).__APP_BASE = b; }

export function dataUrl(path: string): string { return new URL('data/' + path.replace(/^\/+/, ''), appBase()).href; }

const cache = new Map<string, Promise<any>>();
/** Fetch a JSON file from public/data (cached in memory; the service worker caches it offline). */
export function fetchData<T = any>(path: string): Promise<T> {
  let p = cache.get(path);
  if (!p) {
    p = (async () => {
      // Node (unit tests): read from disk
      const proc = (globalThis as any).process;
      if (proc?.versions?.node && !(globalThis as any).__APP_BASE && (typeof document === 'undefined' || /jsdom/i.test((globalThis as any).navigator?.userAgent || ''))) {
        const fsName = 'node:fs'; const pathName = 'node:path';
        const fs: any = await import(/* @vite-ignore */ fsName);
        const nodePath: any = await import(/* @vite-ignore */ pathName);
        const file = nodePath.resolve(proc.cwd(), 'public/data', path);
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      }
      const r = await fetch(dataUrl(path));
      if (!r.ok) throw new Error(`Couldn't load data file ${path} (${r.status}).`);
      return r.json();
    })();
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}
