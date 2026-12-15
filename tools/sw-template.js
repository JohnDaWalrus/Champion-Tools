/* Service worker: makes the site work offline after the first visit. Generated at build time. */
const VERSION = '__VERSION__';
const PRECACHE = __FILES__;
const CORE = 'core-' + VERSION;
const SPRITES = 'sprites-v1';
const SPRITE_LIMIT = 800;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CORE);
    // add in small groups so one slow file doesn't stall everything
    for (let i = 0; i < PRECACHE.length; i += 8) {
      await Promise.all(PRECACHE.slice(i, i + 8).map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('core-') && k !== CORE) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function trimSprites(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - SPRITE_LIMIT; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);

  // Pokémon sprites from Showdown: cache-first (works offline for every sprite seen before)
  if (url.hostname === 'play.pokemonshowdown.com' && url.pathname.startsWith('/sprites/')) {
    event.respondWith((async () => {
      const cache = await caches.open(SPRITES);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') { cache.put(req, res.clone()); trimSprites(cache); }
        return res;
      } catch (e) { return hit || Response.error(); }
    })());
    return;
  }
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  // Page navigations: network first (to pick up new versions), cached page when offline
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(CORE);
        cache.put(new URL('./', scope).href, res.clone());
        return res;
      } catch (e) {
        return (await caches.match(new URL('./', scope).href)) || (await caches.match(new URL('./index.html', scope).href)) || Response.error();
      }
    })());
    return;
  }
  // Everything else on the site: cache first, then network (and remember it)
  event.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: url.pathname.includes('/assets/') });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) { const cache = await caches.open(CORE); cache.put(req, res.clone()); }
    return res;
  })());
});
