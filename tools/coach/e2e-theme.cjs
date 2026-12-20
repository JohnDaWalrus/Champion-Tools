// Dec 20 (b): Coach "Do this" card + damage calc in Dark and Light at 390x844, with a contrast audit of each screen.
// Usage: BASE=http://localhost:4173/ SHOT=... node tools/coach/e2e-theme.cjs
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const BASE = (process.env.BASE || 'http://localhost:4173/').replace(/\/?$/, '/');
const SHOT = process.env.SHOT || '/tmp/cw-shots/dec20b/';
const root = path.resolve(__dirname, '../..');
fs.mkdirSync(SHOT, { recursive: true });
const res = {};
const check = (n, ok, x) => { res[n] = ok ? 'PASS' : 'FAIL'; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? ' ' + JSON.stringify(x).slice(0, 600) : '')); };
const auditSrc = fs.readFileSync(path.join(root, 'tools/optimizer/e2e/dec20b.cjs'), 'utf8');
const fnSrc = auditSrc.slice(auditSrc.indexOf('const contrastAudit = (p) => p.evaluate(') + 'const contrastAudit = (p) => p.evaluate('.length, auditSrc.indexOf('});\n\n(async') + 1);
// eslint-disable-next-line no-eval
const auditFn = eval(fnSrc);

(async () => {
  const t1 = fs.readFileSync(path.join(root, 'src/coach/sim/test/teams/team1.txt'), 'utf8');
  const t2 = fs.readFileSync(path.join(root, 'src/coach/sim/test/teams/team2.txt'), 'utf8');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await ctx.route(/play\.pokemonshowdown\.com\/sprites/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/sprites|play\.pokemonshowdown|Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  const audit = async (n) => { const a = await page.evaluate(auditFn); check('contrast ok: ' + n, a.badCount === 0, a); };
  const setTheme = async (t) => { await page.click('[data-testid=look-btn]'); await page.click(`[data-testid=theme-${t}]`); await page.click('[data-testid=look-pop] button:has-text("Done")'); await page.waitForTimeout(400); };
  const ovf = () => page.evaluate(() => document.documentElement.scrollWidth);
  try {
    await page.goto(BASE + '#/coach/new', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.getByText('simulator ready (in browser)').waitFor({ timeout: 180000 });
    await page.locator('textarea').first().fill(t1);
    await page.getByRole('button', { name: 'Check team' }).first().click();
    await page.getByRole('button', { name: 'Next: their team →' }).click({ timeout: 120000 });
    await page.waitForTimeout(500);
    await page.locator('textarea').first().fill(t2);
    await page.getByRole('button', { name: 'Check team' }).first().click();
    await page.getByTestId('lead-headline').waitFor({ timeout: 120000 });
    await page.screenshot({ path: SHOT + 'c0-coach-lead-dark.png' });
    await audit('Coach lead step (dark)');
    await setTheme('light');
    await page.screenshot({ path: SHOT + 'c0-coach-lead-light.png' });
    await audit('Coach lead step (light)');
    await setTheme('dark');
    // pick the 4 by hand (don't wait for lead advice)
    await page.getByRole('button', { name: 'Next: who you bring →' }).click();
    await page.waitForTimeout(500);
    const grid = page.getByLabel('Bring', { exact: true });
    for (let k = 0; k < 6 && await grid.getByRole('button', { pressed: true }).count(); k++) await grid.getByRole('button', { pressed: true }).first().click();
    const mine = t1.split(/\n\s*\n/).map((b) => b.trim().split('\n')[0].split(' @ ')[0].replace(/\s*\(.*\)\s*/, '').trim()).filter(Boolean).slice(0, 4);
    for (const sp of mine) await page.getByRole('button', { name: `Bring: ${sp}` }).click();
    await page.getByRole('button', { name: 'Next: their lead →' }).click();
    const theirs = t2.split(/\n\s*\n/).map((b) => b.trim().split('\n')[0].split(' @ ')[0].replace(/\s*\(.*\)\s*/, '').trim()).filter(Boolean).slice(0, 2);
    for (const sp of theirs) await page.getByRole('button', { name: `Their lead: ${sp}` }).click();
    await page.getByRole('button', { name: 'START BATTLE' }).click();
    await page.getByRole('heading', { name: 'What happened?' }).waitFor({ timeout: 120000 }).catch(() => {});
    await page.getByRole('button', { name: /^ANALYZE/ }).click();
    await page.getByText(/Do this|DO THIS/).first().waitFor({ timeout: 900000 });
    await page.waitForTimeout(1500);
    check('no sideways overflow (Do this, dark)', (await ovf()) <= 391);
    const bars = await page.evaluate(() => { const a = document.querySelector('[data-testid=analyze-bar]'); const n = document.querySelector('.shell-nav'); if (!a || !n) return null; return { bar: a.getBoundingClientRect().bottom, nav: n.getBoundingClientRect().top }; });
    check('ANALYZE bar is above the bottom app switcher, not under it', !bars || bars.bar <= bars.nav + 1, bars);
    await page.screenshot({ path: SHOT + 'c1-do-this-dark.png' });
    await audit('Do this card (dark)');
    await setTheme('light');
    check('no sideways overflow (Do this, light)', (await ovf()) <= 391);
    await page.screenshot({ path: SHOT + 'c2-do-this-light.png' });
    // the Do-this card has a (light) gradient background, which the solid-colour audit skips: check its headline text directly
    const dark = await page.evaluate(() => [...document.querySelectorAll('[data-testid=do-this-win], [data-testid=do-this] li b')].map((e) => getComputedStyle(e).color));
    check('Do-this headline text is dark on the light card', dark.length > 0 && dark.every((c) => { const v = c.match(/\d+/g).map(Number); return v[0] + v[1] + v[2] < 200; }), dark);
    // headless Chromium leaves colour transitions of off-screen cards unfinished; scroll them on screen first (as a person would)
    await page.evaluate(() => document.querySelector('button.bg-ink-800')?.scrollIntoView()); await page.waitForTimeout(800);
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
    await audit('Do this card (light)');
    // damage calc from the Do-this card's damage link
    const dmg = page.getByRole('button', { name: /damage/i }).first();
    if (await dmg.count()) await dmg.click(); else await page.goto(BASE + '#/coach/calc');
    await page.waitForTimeout(2500);
    check('no sideways overflow (damage calc, light)', (await ovf()) <= 391);
    await page.screenshot({ path: SHOT + 'c3-damage-calc-light.png' });
    await audit('Damage calc (light)');
    await setTheme('dark');
    await page.screenshot({ path: SHOT + 'c4-damage-calc-dark.png' });
    await audit('Damage calc (dark)');
  } catch (e) {
    check('flow (no exception)', false, String(e.message || e).slice(0, 400));
    await page.screenshot({ path: SHOT + 'fail-coach-theme.png' }).catch(() => {});
  }
  check('no console/page errors', errors.length === 0, errors.slice(0, 5));
  fs.writeFileSync(SHOT + '../coach-theme-results.json', JSON.stringify(res, null, 1));
  await browser.close();
})();
