// Shared helpers for the optimizer's headless-Chromium checks (Playwright from /tmp/pw, dev server on BASE).
// Start the server with:  npx vite --config tools/optimizer/e2e/vite.nohmr.mjs --port 5187 --strictPort
// (HMR and file watching off, so edits elsewhere in the repo can't reload the page mid-run).
const fs = require('fs');
const path = require('path');
const PW = process.env.PW || '/tmp/pw/node_modules/playwright';
const { chromium } = require(PW);
const BASE = process.env.BASE || 'http://localhost:5187';
const SHOT = process.env.SHOT || '/tmp/cw-shots/optimizer/';
fs.mkdirSync(SHOT, { recursive: true });
const TEAM = fs.readFileSync(path.join(__dirname, 'video_team.txt'), 'utf8');
// the page's backend module URL (Vite may add ?t=…); dynamic imports must use the same URL to get the same instance
const BK = () => { window.__bk = () => (performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/optimizer/backend.js')) || '/src/optimizer/backend.js'); };
async function open(ctxOpts = { viewport: { width: 1280, height: 900 } }) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_TUNNEL|ERR_NAME|net::ERR/.test(m.text())) errors.push('console ' + m.text().slice(0, 300)); });
  await page.addInitScript(BK);
  await page.goto(BASE + '/#/optimizer', { waitUntil: 'commit', timeout: 400000 });
  await page.waitForSelector('[data-testid=format-info]', { timeout: 500000 });
  return { browser, ctx, page, errors };
}
async function importTeam(p, text = TEAM) {
  await p.click('button:has-text("Import")');
  await p.fill('textarea', text);
  await p.click('.fixed button:has-text("Import")');
  await p.waitForTimeout(1500);
  if (await p.isVisible('button:has-text("Done")')) await p.click('button:has-text("Done")');
}
module.exports = { chromium, BASE, SHOT, TEAM, open, importTeam };
