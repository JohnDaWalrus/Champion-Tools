// Headless smoke: every coach page loads without console errors. Usage: node tools/coach/e2e-smoke.cjs <baseUrl>
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
(async () => {
  const base = process.argv[2] || 'http://localhost:5291/';
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  for (const h of ['#/coach', '#/coach/new', '#/coach/replay', '#/coach/calc', '#/coach/teams', '#/coach/scenario', '#/coach/history', '#/coach/settings']) {
    await p.goto(base + h, { waitUntil: 'domcontentloaded', timeout: 180000 }); await p.waitForTimeout(h === '#/coach' ? 20000 : 3000);
    const t = (await p.textContent('.app-coach')) || '';
    console.log(h, 'chars', t.length, '|', t.replace(/\s+/g, ' ').slice(0, 140));
  }
  console.log('ERRORS', errs.length); errs.slice(0, 20).forEach((e) => console.log(' -', e.slice(0, 300)));
  await b.close();
})();
