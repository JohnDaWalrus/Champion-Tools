// Dec 20 Tools tab checks at 390x844 (phone): every new tool's flow + smoke of Optimizer/Coach. Screenshots to SHOT.
// Usage: SHOT=... BASE=... node tools/optimizer/e2e/dec20.cjs   (server: built site via vite preview, or dev server)
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://localhost:4173/Champion-Tools/';
const SHOT = process.env.SHOT || '/tmp/cw-shots/dec20/';
const SCOUT = process.env.SCOUT_USER || '';
fs.mkdirSync(SHOT, { recursive: true });
const out = {};
const check = (name, ok, extra) => { out[name] = ok ? 'PASS' : 'FAIL'; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' ' + JSON.stringify(extra).slice(0, 400) : '')); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth);
const TEAM = fs.readFileSync(__dirname + '/video_team.txt', 'utf8');

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  // The sandbox's headless Chromium has no internet; ROUTE_NET=1 forwards the real hosts' requests through Node (which
  // can reach them) and passes back their real responses and headers, including Access-Control-Allow-Origin, so CORS
  // and canvas tainting behave as on the live site.
  if (process.env.ROUTE_NET) {
    await ctx.route(/^https:\/\/(replay\.pokemonshowdown\.com|raw\.githubusercontent\.com|cdn\.jsdelivr\.net|play\.pokemonshowdown\.com)\//, async (route) => {
      const req = route.request();
      try {
        const origin = new URL(BASE).origin;
        const r = await fetch(req.url(), { headers: { Origin: origin } });
        const headers = {}; r.headers.forEach((v, k) => { if (!/^(content-encoding|content-length|transfer-encoding|connection)$/i.test(k)) headers[k] = v; });
        await route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
      } catch (e) { await route.abort(); }
    });
  }
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_NAME|net::ERR|WebSocket/.test(m.text())) errors.push('console ' + m.text().slice(0, 300)); });
  const tools = async () => { if (!p.url().includes('#/optimizer')) { await p.goto(BASE + '#/optimizer'); await p.waitForSelector('[data-testid=format-info]', { timeout: 120000 }); } await p.locator('header button:has-text("Tools")').first().click(); await p.waitForSelector('[data-testid=tools-tab]'); const back = p.locator('button:has-text("← Tools")'); if (await back.count()) await back.first().click(); };
  const step = async (name, fn) => { try { await fn(); } catch (e) { check(name + ' (no exception)', false, String(e.message || e).slice(0, 300)); await p.screenshot({ path: SHOT + 'fail-' + name.replace(/\W+/g, '-') + '.png' }).catch(() => {}); } };
  try {
    await p.goto(BASE + '#/optimizer', { waitUntil: 'commit', timeout: 400000 });
    await p.waitForSelector('[data-testid=format-info]', { timeout: 500000 });
    // import John-style team so Team card / Beat a team (tweak) have a current team
    await step('import', async () => {
      await p.click('button:has-text("Import")'); await p.fill('textarea', TEAM); await p.click('.fixed button:has-text("Import")');
      await p.waitForTimeout(2000); if (await p.isVisible('button:has-text("Done")')) await p.click('button:has-text("Done")');
    });
    await step('tools grid', async () => {
      await tools();
      const n = await p.locator('[data-testid^=tool-]').count();
      check('Tools tab shows 6 tool cards above the fold', n >= 6 && (await p.locator('[data-testid=tool-card]').boundingBox()).y < 844, n);
      check('no sideways overflow (Tools)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '01-tools.png' });
    });
    // 1. scratch
    await step('scratch', async () => {
      await p.click('[data-testid=tool-scratch]');
      await p.click('[data-testid=style-picker] button:has-text("Trick Room")');
      await p.waitForSelector('text=Starting team', { timeout: 60000 });
      const sprites = await p.locator('text=Starting team >> xpath=..').locator('img').count();
      check('Build from scratch: Trick Room team shown', sprites >= 6, sprites);
      check('no sideways overflow (scratch)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '02-scratch.png' });
      await p.click('button:has-text("Try another")'); await p.waitForTimeout(1500);
      // start a Quick evolution, see the run screen, then stop it
      await p.click('[data-testid=tool-evolve]');
      await p.waitForSelector('text=/Generation|generation|Starting|battles/', { timeout: 60000 });
      check('Evolve it starts an evolution', true);
      await p.waitForTimeout(8000);
      await p.screenshot({ path: SHOT + '03-scratch-evolving.png' });
      const stop = p.locator('button:has-text("Stop")').first();
      if (await stop.count()) await stop.click();
      await p.waitForSelector('text=/Win rate/', { timeout: 600000 });
      check('stopped evolution shows a result', true);
      await p.screenshot({ path: SHOT + '04-scratch-result.png' });
    });
    // 2. gimmick
    await step('gimmick', async () => {
      await tools(); await p.click('[data-testid=tool-gimmick]');
      await p.fill('[data-testid=gimmick-input]', 'Entrainment + No Guard'); await p.click('button:has-text("Find")');
      await p.waitForSelector('[data-testid=gimmick-found]', { timeout: 60000 });
      const txt = await p.textContent('[data-testid=gimmick-found]');
      check('Gimmick finder lists Mega Hawlucha + OHKO users', /Hawlucha-Mega/.test(txt) && /Excadrill/.test(txt));
      await p.screenshot({ path: SHOT + '05-gimmick-found.png' });
      await p.click('[data-testid=gimmick-test]');
      await p.waitForSelector('[data-testid=gimmick-results]', { timeout: 900000 });
      const r = await p.textContent('[data-testid=gimmick-results]');
      check('Gimmick battle test shows win rates and combo fired %', /win rate going for the combo/.test(r) && /fully fired in/.test(r), r.slice(0, 200));
      check('no sideways overflow (gimmick)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '06-gimmick-results.png' });
    });
    // 3. nemesis
    await step('nemesis', async () => {
      await tools(); await p.click('[data-testid=tool-nemesis]');
      await p.fill('[data-testid=nemesis-text]', 'Pelipper / Basculegion / Archaludon / Rillaboom / Sneasler / Kingambit');
      await p.click('[data-testid=nemesis-read]');
      await p.waitForSelector('text=Build a new team', { timeout: 60000 });
      await p.screenshot({ path: SHOT + '07-nemesis-read.png' });
      await p.click('button:has-text("Build a new team")');
      await p.click('[data-testid=nemesis-screen]');
      await p.waitForSelector('text=Best starting teams vs it', { timeout: 900000 });
      check('Beat a team: starting-team screen ranks teams', true);
      check('no sideways overflow (nemesis)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '08-nemesis-screen.png' });
      // tweak my team, Quick, and let it finish to show before/after vs that team + meta
      await p.click('button:has-text("Tweak my team")');
      await p.locator('button:has-text("Evolve my team vs it")').click();
      await p.waitForSelector('[data-testid=nemesis-result]', { timeout: 3600000 });
      const t = await p.textContent('[data-testid=nemesis-result]');
      check('Nemesis result: before/after vs that team and cost vs meta', /Win rate vs/.test(t) && /(Cost vs|Vs) the meta/.test(t), t.slice(0, 250));
      await p.screenshot({ path: SHOT + '09-nemesis-result.png' });
    });
    // 4. scout
    await step('scout', async () => {
      await tools(); await p.click('[data-testid=tool-scout]');
      await p.fill('[data-testid=scout-input]', SCOUT || 'zz-no-such-player-zz');
      await p.click('[data-testid=scout-go]');
      await p.waitForSelector('[data-testid=scout-results], .bg-rose-50', { timeout: 180000 });
      const t = await p.textContent('[data-testid=tools-tab]');
      check('Scout runs in the browser (replay search CORS ok)', /replays read/.test(t), t.slice(0, 200));
      check('no sideways overflow (scout)', (await overflow(p)) <= 391);
      if (!SCOUT) await p.screenshot({ path: SHOT + '10-scout-empty.png' });
      if (SCOUT) {
        await p.screenshot({ path: '/tmp/cw-shots/scout-real-private.png' }); // has a stranger's name: not for John's folder
        // John's copy: the stranger's username masked in the page before the shot
        await p.evaluate((u) => { const i = document.querySelector('[data-testid=scout-input]'); i.value = 'player name hidden'; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.nodeValue.includes(u)) n.nodeValue = n.nodeValue.split(u).join('(hidden)'); }, SCOUT);
        await p.screenshot({ path: SHOT + '10-scout.png' });
        const has = await p.locator('[data-testid=scout-coach]').count();
        check('Scout found teams', has > 0, has);
        if (has) {
          await p.locator('[data-testid=scout-counter]').first().click();
          await p.waitForSelector('text=Build a new team', { timeout: 60000 });
          check('Beat this team carries the scouted team to Beat a team', true);
          await tools(); await p.click('[data-testid=tool-scout]');
          await p.fill('[data-testid=scout-input]', SCOUT); await p.click('[data-testid=scout-go]');
          await p.waitForSelector('[data-testid=scout-coach]', { timeout: 180000 });
          await p.locator('[data-testid=scout-coach]').first().click();
          await p.waitForSelector('[data-testid=opp-from-opt]', { timeout: 60000 });
          // video_team.txt has Safety Goggles, which the Coach's legality check rejects; swap it so Next is enabled
          { const ta = p.locator('textarea').first(); await ta.fill((await ta.inputValue()).replace('Safety Goggles', 'Leftovers')); await p.click('button:has-text("Check team")'); await p.waitForTimeout(3000); }
          await p.click('button:has-text("Next: their team")');
          await p.waitForTimeout(2500);
          const coach = await p.textContent('body');
          check('Load in Coach as opponent fills Their team', /Their team/.test(coach));
          await p.screenshot({ path: '/tmp/cw-shots/coach-opp-private.png' });
          await p.goto(BASE + '#/optimizer'); await p.waitForSelector('[data-testid=format-info]', { timeout: 120000 });
        }
      }
    });
    // 5. trends
    await step('trends', async () => {
      await tools(); await p.click('[data-testid=tool-trends]');
      await p.waitForSelector('text=Rising', { timeout: 60000 });
      const t = await p.textContent('[data-testid=trends]');
      check('Trends: rising/falling + per-day sample sizes', /Falling/.test(t) && /teams/.test(t), t.slice(0, 160));
      await p.screenshot({ path: SHOT + '11-trends.png' });
      await p.locator('[data-testid=trends] button:has-text("%")').first().click();
      await p.waitForSelector('svg[aria-label="Daily usage chart"]');
      check('Tap a Pokémon: daily line chart', true);
      await p.screenshot({ path: SHOT + '12-trends-chart.png' });
      await p.click('button:has-text("Close")');
      await p.click('[data-testid=trends-update]');
      await p.waitForSelector('[data-testid=trends-update]:not([disabled])', { timeout: 300000 });
      await p.waitForTimeout(1000);
      const t2 = await p.textContent('[data-testid=trends]');
      check('Add the latest days fetches today from Showdown in the browser', /so far|2026-12-20/.test(t2), t2.match(/latest [^·]*/) && t2.match(/latest [^)]*\)/)[0]);
      check('no sideways overflow (trends)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '13-trends-updated.png' });
    });
    // 6. team card
    await step('card', async () => {
      await tools(); await p.click('[data-testid=tool-card]');
      await p.waitForSelector('[data-testid=card-img]', { timeout: 60000 });
      const info = await p.evaluate(() => { const i = document.querySelector('[data-testid=card-img]'); return { w: i.naturalWidth, h: i.naturalHeight }; });
      const missing = await p.locator('text=/couldn.t load/').count();
      check('Team card PNG drawn (canvas not tainted)', info.w === 1080, { ...info, missing });
      check('no sideways overflow (card)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '14-team-card.png', fullPage: true });
      const href = await p.getAttribute('a:has-text("Download PNG")', 'href');
      if (href) { const b64 = await p.evaluate(async (h) => { const r = await fetch(h); const b = new Uint8Array(await r.arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); }, href); fs.writeFileSync(SHOT + 'team-card-example.png', Buffer.from(b64, 'base64')); }
    });
    // smoke: Evolve home, Analysis, Coach
    await step('smoke', async () => {
      await p.locator('header button:has-text("Evolve")').first().click(); await p.waitForTimeout(1000);
      await p.locator('header button:has-text("Analysis")').first().click(); await p.waitForTimeout(3000);
      check('Analysis tab renders', (await p.textContent('body')).length > 200);
      await p.goto(BASE + '#/coach'); await p.waitForTimeout(4000);
      check('Coach opens', /Coach|battle/i.test(await p.textContent('body')));
      check('no sideways overflow (Coach)', (await overflow(p)) <= 391);
      await p.screenshot({ path: SHOT + '15-coach-smoke.png' });
    });
    check('no console errors', errors.length === 0, errors.slice(0, 5));
  } finally {
    fs.writeFileSync('/tmp/dec20-results.json', JSON.stringify(out, null, 1));
    await browser.close();
  }
})();
