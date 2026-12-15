// 390x844 (iPhone) screenshots of every Battle Coach page + horizontal-overflow and tap-target checks.
// Usage: node tools/coach/mobile-shots.cjs <baseUrl>   (expects the e2e data to exist, else pages show empty states)
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const shots = process.env.SHOTS || '/tmp/cw-shots/coach';
fs.mkdirSync(shots, { recursive: true });
(async () => {
  const base = (process.argv[2] || 'http://localhost:5291/').replace(/\/?$/, '/');
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route(/play\.pokemonshowdown\.com\/sprites/, (r) => r.abort());
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|sprites/.test(m.text())) errs.push(m.text()); });
  const pages = [['m1-battles', '#/coach'], ['m2-new', '#/coach/new'], ['m3-replay', '#/coach/replay'], ['m4-calc', '#/coach/calc'], ['m5-teams', '#/coach/teams'], ['m6-whatif', '#/coach/scenario'], ['m7-history', '#/coach/history'], ['m8-settings', '#/coach/settings']];
  let worst = 0;
  for (const [name, hash] of pages) {
    await page.goto(base + hash, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.getByRole('navigation', { name: 'Battle Coach' }).waitFor({ timeout: 180000 });
    await page.waitForTimeout(2500);
    if (name === 'm1-battles') { const first = page.locator('#coach-main button').filter({ hasText: /E2E battle/ }).first(); if (await first.count()) { await first.click(); await page.waitForTimeout(2500); } }
    if (name === 'm4-calc') { await page.getByRole('button', { name: 'Calculate' }).click(); await page.getByText('All 16 rolls').waitFor({ timeout: 60000 }).catch(() => {}); }
    const m = await page.evaluate(() => {
      const de = document.documentElement; const vw = window.innerWidth;
      const over = [...document.querySelectorAll('.app-coach *')].filter((el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); if (r.width === 0 || cs.visibility === 'hidden') return false; let p = el.parentElement; while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(s.overflowX)) return false; p = p.parentElement; } return r.right > vw + 1; })
        .slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} right=${Math.round(el.getBoundingClientRect().right)}`);
      const small = [...document.querySelectorAll('.app-coach button, .app-coach a, .app-coach select, .app-coach input:not([type=checkbox]):not([type=radio]), .app-coach summary')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 40 && getComputedStyle(el).visibility !== 'hidden'; })
        .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}" ${Math.round(el.getBoundingClientRect().height)}px`);
      return { scrollW: de.scrollWidth, vw, over, smallCount: small.length, small: small.slice(0, 8) };
    });
    worst = Math.max(worst, m.scrollW - m.vw);
    console.log(`${name} scrollWidth=${m.scrollW} (viewport ${m.vw}) overflowing=${JSON.stringify(m.over)} tap<40px=${m.smallCount} ${JSON.stringify(m.small)}`);
    await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true });
  }
  console.log('max horizontal overflow px:', worst, '| errors:', errs.length, errs.slice(0, 5).join(' | '));
  await b.close();
})();
