// Dec 20 (b): Favorite Pokémon mode + Light/Dark theme + Big buttons, at 390x844 (phone). Screenshots to SHOT.
// Usage: SHOT=... BASE=... [PW=...] [ROUTE_NET=1] [EVOLVE=1] node tools/optimizer/e2e/dec20b.cjs
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:4173/Champion-Tools/';
const SHOT = process.env.SHOT || '/tmp/cw-shots/dec20b/';
fs.mkdirSync(SHOT, { recursive: true });
const out = {};
const check = (name, ok, extra) => { out[name] = ok ? 'PASS' : 'FAIL'; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' ' + JSON.stringify(extra).slice(0, 600) : '')); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth);
const TEAM = fs.readFileSync(__dirname + '/video_team.txt', 'utf8');

// WCAG contrast of every visible text node against its effective (solid) background; gradient/image backgrounds skipped.
const contrastAudit = (p) => p.evaluate(() => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const lum = ({ r, g, b }) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const bodyBg = parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  const bgOf = (el) => {
    const layers = [];
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && e !== document.body) return null;
      const c = parse(cs.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let bg = bodyBg.a ? { ...bodyBg, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
    return bg;
  };
  const bad = []; let n = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const t = walker.currentNode; if (!t.textContent.trim()) continue;
    const el = t.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.5) continue;
    if (r.bottom < 0 || r.top > innerHeight * 3) continue;
    let hidden = false; for (let e = el; e; e = e.parentElement) if (getComputedStyle(e).display === 'none') { hidden = true; break; } if (hidden) continue;
    const fg = parse(cs.color); const bg = bgOf(el); if (!fg || !bg) continue;
    const f = blend(fg, bg); const L1 = lum(f); const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05); n++;
    const big = parseFloat(cs.fontSize) >= 18 || (parseFloat(cs.fontSize) >= 14 && Number(cs.fontWeight) >= 700);
    if (ratio < (big ? 3 : 3.5)) bad.push({ text: t.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, cls: String(el.className).slice(0, 80), fg: cs.color, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`, up: [el.parentElement, el.parentElement && el.parentElement.parentElement, el.closest('[class*=bg-]')].map((x) => x ? String(x.className).slice(0, 70) : ''), inCoach: !!el.closest('.app-coach'), html: document.documentElement.className, btnBg: el.closest('button') ? getComputedStyle(el.closest('button')).backgroundColor + ' | ' + el.closest('button').className + ' | ' + el.closest('button').matches(':hover') : '' });
  }
  return { checked: n, bad: bad.sort((a, b) => a.ratio - b.ratio).slice(0, 12), badCount: bad.length };
});

(async () => {
  const browser = await chromium.launch();
  const mk = async (scheme) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: scheme });
    if (process.env.ROUTE_NET) {
      await ctx.route(/^https:\/\/(replay\.pokemonshowdown\.com|raw\.githubusercontent\.com|cdn\.jsdelivr\.net|play\.pokemonshowdown\.com)\//, async (route) => {
        try { const r = await fetch(route.request().url(), { headers: { Origin: new URL(BASE).origin } }); const headers = {}; r.headers.forEach((v, k) => { if (!/^(content-encoding|content-length|transfer-encoding|connection)$/i.test(k)) headers[k] = v; }); await route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) }); } catch (e) { await route.abort(); }
      });
    }
    return ctx;
  };
  const ctx = await mk('dark');
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_NAME|net::ERR|WebSocket|Failed to load resource/.test(m.text())) errors.push('console ' + m.text().slice(0, 300)); });
  const step = async (name, fn) => { try { await fn(); } catch (e) { check(name + ' (no exception)', false, String(e.message || e).slice(0, 300)); await p.screenshot({ path: SHOT + 'fail-' + name.replace(/\W+/g, '-') + '.png' }).catch(() => {}); } };
  const audit = async (name) => { const a = await contrastAudit(p); check(`contrast ok: ${name}`, a.badCount === 0, a); return a; };
  const tools = async () => { await p.locator('header button:has-text("Tools")').first().click(); await p.waitForSelector('[data-testid=tools-tab]'); const back = p.locator('button:has-text("← Tools")'); if (await back.count()) await back.first().click(); };
  try {
    await p.goto(BASE + '#/optimizer', { waitUntil: 'commit', timeout: 400000 });
    await p.waitForSelector('[data-testid=format-info]', { timeout: 500000 });
    await step('import', async () => {
      await p.click('button:has-text("Import")'); await p.fill('textarea', TEAM); await p.click('.fixed button:has-text("Import")');
      await p.waitForTimeout(2000); if (await p.isVisible('button:has-text("Done")')) await p.click('button:has-text("Done")'); await p.waitForTimeout(700);
    });
    // ---- theme: phone is in dark mode, default "Match phone" -> dark
    await step('theme default', async () => {
      const cls = await p.evaluate(() => document.documentElement.className);
      check('Match phone (default) follows a dark phone', /ui-dark/.test(cls), cls);
      check('Big buttons on by default on a touch phone', /ui-big/.test(cls), cls);
      const navPos = await p.evaluate(() => { const r = document.querySelector('.shell-nav').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
      check('app switcher sits at the bottom (thumb zone) with Big buttons', navPos.bottom >= 840 && navPos.top > 700, navPos);
      check('no sideways overflow (home dark)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'd1-optimizer-home-dark.png' });
      await audit('Optimizer home (dark)');
      const small = await p.evaluate(() => [...document.querySelectorAll('.app-optimizer button, .shell-nav button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height && r.top < innerHeight && r.height < 43.5; }).map((b) => (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 30)));
      check('every visible button is at least 44px tall (Big buttons)', small.length === 0, small);
    });
    await step('tools dark', async () => {
      await tools();
      check('Tools shows Favorite Pokémon card', await p.isVisible('[data-testid=tool-favorite]'));
      check('no sideways overflow (Tools dark)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'd2-tools-dark.png' });
      await audit('Tools (dark)');
    });
    // ---- favorite
    await step('favorite search', async () => {
      await p.click('[data-testid=tool-favorite]');
      await p.waitForSelector('[data-testid=fav-list] button', { timeout: 120000 });
      await p.fill('[data-testid=fav-search]', 'quagsire');
      await p.waitForSelector('[data-testid=fav-not-in]', { timeout: 10000 });
      const t = await p.textContent('[data-testid=fav-not-in]');
      check('Quagsire search says not in Champions yet', /Quagsire isn't in Pokémon Champions yet/.test(t), t);
      await p.screenshot({ path: SHOT + 'f1-quagsire.png' });
      await p.fill('[data-testid=fav-search]', 'garchomp');
      await p.waitForTimeout(300);
      const names = await p.locator('[data-testid=fav-list] button').allTextContents();
      check('search finds Garchomp', names.some((n) => /Garchomp/.test(n)), names.slice(0, 4));
      await p.locator('[data-testid=fav-list] button', { hasText: /^Garchomp\d/ }).first().click().catch(async () => { await p.locator('[data-testid=fav-list] button').first().click(); });
      await p.waitForSelector('[data-testid=fav-result]', { timeout: 60000 });
      const sp = await p.locator('[data-testid=fav-result] img').count();
      const head = await p.textContent('[data-testid=fav-result]');
      check('team built around Garchomp (6 shown, favorite named)', sp >= 6 && /around Garchomp/.test(head), { sp });
      const btn = await p.locator('[data-testid=tool-evolve]').boundingBox();
      check('Find-the-best button visible without scrolling', btn && btn.y + btn.height <= 844 - 64, btn);
      check('no sideways overflow (favorite)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'f2-favorite-team.png' });
      await audit('Favorite result (dark)');
      await p.click('button:has-text("Try another start")'); await p.waitForTimeout(1500);
      check('Try another start still shows a team', await p.isVisible('[data-testid=fav-result]'));
    });
    if (process.env.EVOLVE) await step('favorite evolve', async () => {
      await p.click('[data-testid=tool-evolve]');
      await p.waitForSelector('text=/Generation|generation|Starting|battles/', { timeout: 60000 });
      await p.waitForTimeout(5000);
      await p.screenshot({ path: SHOT + 'f3-favorite-evolving.png' });
      await p.waitForSelector('[data-testid=favorite-result]', { timeout: 3600000 });
      const t = await p.textContent('[data-testid=favorite-result]');
      check('result: "Best we found with Garchomp…: X% vs the meta"', /Best we found with Garchomp[\w-]*: [\d.]+% vs the meta/.test(t), t);
      const tiers = await p.isVisible('[data-testid=result-tiers]');
      check('result shows per-opponent-type win rates', tiers);
      const after = await p.evaluate(() => document.body.innerText.includes('Garchomp'));
      check('Garchomp still on the final team', after);
      check('no sideways overflow (favorite result)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'f4-favorite-result.png' });
      await audit('Evolution result (dark)');
    });
    // ---- Coach in dark (its original look) + switching to Light
    await step('coach dark', async () => {
      await p.click('.shell-nav button:has-text("Battle Coach")');
      await p.waitForTimeout(3000);
      check('no sideways overflow (Coach dark)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'd3-coach-dark.png' });
      await audit('Coach start (dark)');
    });
    await step('look menu', async () => {
      await p.click('[data-testid=look-btn]');
      await p.waitForSelector('[data-testid=look-pop]');
      const box = await p.locator('[data-testid=look-pop]').boundingBox();
      check('Look menu opens fully on screen', box && box.y >= 0 && box.y + box.height <= 844, box);
      await p.screenshot({ path: SHOT + 'l0-look-menu.png' });
      await p.click('[data-testid=theme-light]');
      const cls = await p.evaluate(() => document.documentElement.className);
      check('Light applies immediately', /ui-light/.test(cls) && !/ui-dark/.test(cls), cls);
      await p.click('button:has-text("Done")'); await p.waitForTimeout(700);
      await p.waitForTimeout(500);
      check('no sideways overflow (Coach light)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + 'l1-coach-light.png' });
      await audit('Coach start (light)');
    });
    await step('persist', async () => {
      await p.reload(); await p.waitForTimeout(4000);
      const cls = await p.evaluate(() => document.documentElement.className);
      check('theme choice survives a reload', /ui-light/.test(cls), cls);
      const idb = await p.evaluate(() => new Promise((res) => { try { res(localStorage.getItem('ui.prefs')); } catch (e) { res(null); } }));
      check('saved', /"light"/.test(idb || ''), idb);
    });
    await step('optimizer light', async () => {
      await p.click('.shell-nav button:has-text("Team Optimizer")');
      await p.waitForTimeout(1500);
      await p.screenshot({ path: SHOT + 'l2-optimizer-light.png' });
      await audit('Optimizer home (light)');
      await p.click('.shell-nav button:has-text("My data")'); await p.waitForTimeout(800);
      await audit('My data (light)');
      await p.click('[data-testid=look-btn]'); await p.click('[data-testid=theme-dark]'); await p.click('button:has-text("Done")'); await p.waitForTimeout(700);
      await audit('My data (dark)');
      await p.screenshot({ path: SHOT + 'd4-mydata-dark.png' });
      await p.click('[data-testid=look-btn]'); await p.click('[data-testid=big-off]'); await p.click('button:has-text("Done")'); await p.waitForTimeout(700);
      const navTop = await p.evaluate(() => document.querySelector('.shell-nav').getBoundingClientRect().top);
      check('Big buttons Off puts the switcher back on top', navTop < 5, navTop);
      await p.click('[data-testid=look-btn]'); await p.click('[data-testid=big-auto]'); await p.click('button:has-text("Done")'); await p.waitForTimeout(700);
    });
    fs.writeFileSync(SHOT + '../dec20b-results.json', JSON.stringify(out, null, 1));
  } finally {
    check('no console/page errors', errors.length === 0, errors.slice(0, 5));
    await browser.close();
  }
})();
