// Browser end-to-end check of the Battle Coach tab (port of battle-coach/e2e/e2e.cjs).
// Usage: node tools/coach/e2e.cjs [baseUrl] [replayId]   with `npx vite --port <p>` running.
// Playwright: /tmp/pw/node_modules/playwright (override with PW=...). Screenshots: /tmp/cw-shots/coach/
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const BASE = (process.argv[2] || 'http://localhost:5291/').replace(/\/?$/, '/');
const REPLAY = process.argv[3] || 'gen9championsvgc2026regmd-2729607920';
const REG = 'champions-vgc-2026-regmd';
const root = path.resolve(__dirname, '../..');
const shots = process.env.SHOTS || '/tmp/cw-shots/coach';
fs.mkdirSync(shots, { recursive: true });
const ok = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ✓ ' + m); };

// Headless Chromium in this sandbox cannot tunnel through the egress proxy, so requests to replay.pokemonshowdown.com
// are relayed by Node (which can) and fulfilled with the REAL upstream body and headers, including the server's own
// CORS headers (we send the page's Origin). The app code path (fetch from the page) is unchanged.
async function relay(route) {
  const req = route.request();
  const r = await fetch(req.url(), { headers: { origin: new URL(BASE).origin } });
  const headers = {}; r.headers.forEach((v, k) => { if (!/content-encoding|content-length|transfer-encoding/.test(k)) headers[k] = v; });
  relayed.push(`${req.url()} -> ${r.status} acao=${r.headers.get('access-control-allow-origin')}`);
  await route.fulfill({ status: r.status, headers, body: Buffer.from(await r.arrayBuffer()) });
}
const relayed = [];

(async () => {
  const [t1, t2] = ['team1.txt', 'team2.txt'].map(f => fs.readFileSync(path.join(root, 'src/coach/sim/test/teams', f), 'utf8'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.route('https://replay.pokemonshowdown.com/**', relay);
  await ctx.route(/play\.pokemonshowdown\.com\/sprites/, (r) => r.abort());
  const page = await ctx.newPage(); global.__page = page;
  const errors = []; global.__errors = errors;
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/sprites|play\.pokemonshowdown|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const coachNav = () => page.getByRole('navigation', { name: 'Battle Coach' });
  const go = async (label) => { await coachNav().getByRole('link', { name: label, exact: true }).click(); };

  console.log('Battle Assistant');
  await page.goto(BASE + '#/coach', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await coachNav().waitFor({ timeout: 120000 });
  await page.getByText('simulator ready (in browser)').waitFor({ timeout: 120000 });
  ok(true, 'header shows the in-browser simulator ready');
  // Teams + battle through the same virtual backend module the page uses (same IndexedDB)
  const name = 'E2E battle ' + Date.now();
  await page.evaluate(async ({ t1, t2, REG, name }) => {
    const { api } = await import('/src/coach/api.ts');
    const p1 = await api.parseTeam(t1, REG); const p2 = await api.parseTeam(t2, REG);
    const a = await api.saveTeam({ name: 'E2E mine', kind: 'mine', regulationId: REG, sets: p1.sets });
    const b = await api.saveTeam({ name: 'E2E opp', kind: 'opponent', regulationId: REG, sets: p2.sets });
    await api.createBattle({ name, regulationId: REG, myTeamId: a.id, opponentTeamId: b.id, myBring: [0, 1, 2, 3], opponentBring: [0, 1, 2, 3] });
  }, { t1, t2, REG, name });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await coachNav().waitFor({ timeout: 120000 });
  await page.getByRole('button', { name }).click();
  await page.getByText('TURN 1', { exact: true }).waitFor({ timeout: 60000 });
  ok(true, 'battle view rendered with battlefield');
  await page.screenshot({ path: path.join(shots, 'd1-battle.png'), fullPage: true });

  const budget = page.getByLabel('Simulation budget');
  if (await budget.count()) await budget.first().selectOption('quick');
  const est = await page.getByText(/Estimated|estimate/i).first().textContent().catch(() => '');
  console.log('  estimate line:', (est || '').replace(/\s+/g, ' ').slice(0, 160));
  const t0 = Date.now();
  await page.getByRole('button', { name: 'ANALYZE TURN' }).click();
  await page.getByText(/sims run/).first().waitFor({ timeout: 600000 });
  const wall = (Date.now() - t0) / 1000;
  const sims = await page.getByText(/sims run/).first().textContent();
  ok(true, `Quick analysis finished in ${wall.toFixed(1)}s (${sims})`);
  const rows = await page.locator('table tbody tr').count();
  ok(rows >= 3, `ranked actions table has ${rows} rows`);
  const cards = await page.getByTestId('scenario-card').count();
  ok(cards >= 2, `best/expected/worst cards shown (${cards})`);
  ok(await page.getByText(/not a guaranteed floor/).first().isVisible(), 'worst case labelled "worst found, not a guaranteed floor"');
  ok(await page.getByText(/safest play/i).first().isVisible(), 'safest play shown');
  const best = (await page.locator('table tbody tr').first().innerText()).replace(/\s+/g, ' ');
  console.log('  best action row:', best.slice(0, 160));
  await page.screenshot({ path: path.join(shots, 'd2-analysis.png'), fullPage: true });
  fs.writeFileSync(path.join(shots, 'e2e-quick.json'), JSON.stringify({ wallSeconds: wall, sims, rows, cards, best }, null, 1));

  for (const [label, file, check] of [
    ['Import Replay', 'd3-replay-url.png', async () => {
      await page.getByLabel('Replay URL').fill('https://replay.pokemonshowdown.com/' + REPLAY);
      await page.getByRole('button', { name: 'Read replay' }).click();
      await page.getByLabel('Replay preview').waitFor({ timeout: 60000 });
      const pv = (await page.getByLabel('Replay preview').innerText()).replace(/\s+/g, ' ');
      console.log('  url preview:', pv.slice(0, 200));
      await page.getByRole('button', { name: 'Import as a battle' }).click();
      await page.getByText(/Imported, with notes|ANALYZE TURN/).first().waitFor({ timeout: 60000 });
      ok(true, `real Reg M-D replay ${REPLAY} imported by URL`);
      await go('Import Replay');
      const log = fs.readFileSync(path.join(root, 'src/coach/backend/__fixtures__/replay_vgc_regmd_ots.log'), 'utf8');
      await page.getByText('Paste battle log').click();
      await page.getByLabel('Battle log', { exact: true }).fill(log);
      await page.getByRole('button', { name: 'Read replay' }).click();
      await page.getByText(/open team sheet/).first().waitFor({ timeout: 30000 });
      await page.getByRole('button', { name: 'Import as a battle' }).click();
      await page.getByText(/Imported, with notes|ANALYZE TURN/).first().waitFor({ timeout: 60000 });
      ok(true, 'pasted log imported');
    }],
    ['Damage Calc', 'd4-damage.png', async () => { await page.getByRole('button', { name: 'Calculate' }).click(); await page.getByText('All 16 rolls').waitFor({ timeout: 60000 }); }],
    ['Team Builder', 'd5-teams.png', async () => { await page.getByText('E2E mine').first().waitFor(); }],
    ['What-If', 'd6-whatif.png', async () => { await page.getByText(/never saved/).waitFor(); }],
    ['Settings', 'd8-settings.png', async () => { await page.getByText(/Simulator \(in this browser/).waitFor(); await page.getByText(/Unavailable/).first().waitFor(); await page.getByText('in use', { exact: true }).first().waitFor({ timeout: 30000 }); }],
  ]) {
    console.log(label);
    await go(label);
    await check();
    ok(true, `${label} page rendered`);
    await page.screenshot({ path: path.join(shots, file), fullPage: true });
  }

  console.log('History after reload');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await coachNav().waitFor({ timeout: 120000 });
  await go('History');
  await page.getByText(name).first().click();
  await page.getByText(/Analysis for this turn|No analysis was run/).first().waitFor({ timeout: 30000 });
  ok(true, 'battle + its analysis persisted across reload (IndexedDB)');
  await page.screenshot({ path: path.join(shots, 'd7-history.png'), fullPage: true });

  console.log('  relayed:', relayed.join(' ; '));
  await browser.close();
  ok(errors.length === 0, 'no page/console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('E2E PASSED');
})().catch(async e => {
  console.error('E2E FAILED:', e.message); console.error((global.__errors || []).join('\n'));
  if (global.__page) { await global.__page.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => {}); console.error((await global.__page.locator('#coach-main').innerText().catch(() => '')).slice(0, 3000)); }
  process.exit(1);
});
