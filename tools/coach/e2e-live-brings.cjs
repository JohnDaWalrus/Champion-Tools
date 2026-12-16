// Phone-size (390×844) Chromium check of LIVE mode for the Dec 16 fixes, with Showdown's websocket replaced by a
// replay of a real Champions VGC battle log (src/coach/live/__fixtures__/formes-vgc-a.log, JohnB = p1).
// The team-preview lines are reordered so "pad from preview order" would wrongly pick his two stay-home Pokémon.
//  - at |teampreview| the lead advice runs by itself (no team pasted -> most-used sets) and shows the big Lead/Bring card
//  - "Which 4 did you bring?" appears, prefilled from the advice; he picks his real 4 and confirms
//  - after Aegislash faints, "Who to send in" lists only his remaining brought Pokémon (never Greninja/Castform)
//  - Mimikyu busting / Palafin-Hero do not break the per-turn analysis; the finished battle shows the result
// Usage: node tools/coach/e2e-live-brings.cjs [baseUrl]   with `npx vite --port <p>` running. Screenshots: /tmp/cw-shots/live-brings/
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const BASE = (process.argv[2] || 'http://localhost:5291/').replace(/\/?$/, '/');
const root = path.resolve(__dirname, '../..');
const shots = process.env.SHOTS || '/tmp/cw-shots/live-brings';
fs.mkdirSync(shots, { recursive: true });
const ok = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ✓ ' + m); };
const shot = (p, n) => p.screenshot({ path: path.join(shots, n), fullPage: true });
const ROOM = 'battle-gen9championsvgc2026regmd-2799999999';

const raw = fs.readFileSync(path.join(root, 'src/coach/live/__fixtures__/formes-vgc-a.log'), 'utf8').split('\n');
const poke = raw.filter(l => l.startsWith('|poke|p1|'));
const by = (sp) => poke.find(l => l.startsWith(`|poke|p1|${sp},`));
const reordered = ['Mimikyu', 'Greninja', 'Castform', 'Aegislash', 'Palafin', 'Morpeko'].map(by);
const LOG = []; { let k = 0; for (const l of raw) LOG.push(l.startsWith('|poke|p1|') ? reordered[k++] : l); }
const iPreview = LOG.findIndex(l => l.startsWith('|teampreview')) + 1;
const iFaint = LOG.findIndex(l => l === '|switch|p1b: Palafin|Palafin, L50, M|100/100'); // his replacement after Aegislash faints

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route(/play\.pokemonshowdown\.com\/sprites/, (r) => r.abort());
  let server = null; let joined = false;
  await ctx.routeWebSocket(/psim\.us|pokemonshowdown\.com\/showdown/, (ws) => {
    server = ws;
    ws.send('|challstr|4|e2e');
    ws.onMessage((m) => {
      const s = String(m);
      if (s.startsWith(`|/join ${ROOM}`)) { joined = true; ws.send(`>${ROOM}\n|init|battle\n|title|JohnB vs. Rival\n` + LOG.slice(0, iPreview).join('\n')); }
    });
  });
  const send = (a, b) => server.send(`>${ROOM}\n` + LOG.slice(a, b).join('\n'));
  const page = await ctx.newPage(); global.__page = page;
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/sprites|play\.pokemonshowdown|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

  console.log('Live: team preview');
  await page.goto(BASE + '#/coach/live', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.getByText('simulator ready (in browser)').waitFor({ timeout: 180000 });
  await page.getByLabel('Showdown username').fill('JohnB');
  await page.getByLabel('Battle link').fill('https://play.pokemonshowdown.com/' + ROOM);
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await page.getByTestId('live-turn').waitFor({ timeout: 60000 });
  ok(joined, 'joined the (replayed) battle room');
  await page.getByTestId('lead-headline').waitFor({ timeout: 120000 });
  ok(true, 'lead advice card appears by itself at team preview (no team pasted, no tap)');
  await page.getByTestId('live-bring').waitFor({ timeout: 60000 });
  ok((await page.getByTestId('live-bring').innerText()).includes('Which 4 did you bring?'), '"Which 4 did you bring?" prompt shown at team preview');
  const t0 = Date.now();
  await page.getByTestId('lead-headline-lead').waitFor({ timeout: 900000 });
  const lead = (await page.getByTestId('lead-headline-lead').innerText()).replace(/\s+/g, ' ');
  const bringTxt = (await page.getByTestId('lead-headline-bring').innerText()).replace(/\s+/g, ' ');
  ok(true, `lead advice after ${((Date.now() - t0) / 1000).toFixed(0)}s: ${lead} / ${bringTxt}`);
  const pressed = await page.getByTestId('live-bring').getByRole('button', { pressed: true }).count();
  ok(pressed === 4, `bring picker prefilled from the advice (${pressed} selected)`);
  await shot(page, 'l1-preview.png');
  // his real four
  const grid = page.getByTestId('live-bring');
  for (let k = 0; k < 6 && await grid.getByRole('button', { pressed: true }).count(); k++) await grid.getByRole('button', { pressed: true }).first().click();
  for (const sp of ['Mimikyu', 'Aegislash', 'Palafin', 'Morpeko']) await page.getByRole('button', { name: `Brought ${sp}` }).click();
  await page.getByRole('button', { name: 'These 4' }).click();
  ok(true, 'picked and confirmed Mimikyu, Aegislash, Palafin, Morpeko');

  console.log('Live: battle until Aegislash faints');
  send(iPreview, iFaint);
  await page.getByTestId('live-send').waitFor({ timeout: 300000 });
  await page.getByTestId('live-send').locator('b', { hasText: '%' }).first().waitFor({ timeout: 600000 });
  const sendTxt = (await page.getByTestId('live-send').innerText()).replace(/\s+/g, ' ');
  ok(!/Greninja|Castform/.test(sendTxt), `"Who to send in" never offers Greninja/Castform (stayed home): ${sendTxt.slice(0, 200)}`);
  ok(/Palafin|Morpeko/.test(sendTxt), 'it offers his remaining brought Pokémon');
  ok((await page.getByTestId('live-bring-known').innerText()).includes('Mimikyu, Aegislash, Palafin, Morpeko'), 'his bring is shown during the battle');
  await shot(page, 'l2-send-in.png');

  console.log('Live: rest of the battle (Mimikyu busts, Palafin goes Hero)');
  // a turn at a time so each turn's analysis runs on the formes
  const turns = []; for (let i = iFaint; i < LOG.length; i++) if (LOG[i].startsWith('|turn|')) turns.push(i);
  let last = iFaint;
  for (const ti of turns.slice(0, 3)) {
    send(last, ti + 1); last = ti + 1;
    const n = LOG[ti].split('|')[2];
    await page.getByTestId('live-turn').filter({ hasText: `turn ${n}` }).waitFor({ timeout: 60000 });
    const card = page.getByText(new RegExp(`do this\\s*·\\s*turn ${n}`, 'i')).or(page.getByTestId('live-send').filter({ hasText: `turn ${n})` })).or(page.getByRole('alert'));
    await card.first().waitFor({ timeout: 600000 });
    const txt = (await card.first().innerText()).replace(/\s+/g, ' ');
    ok(new RegExp(`turn ${n}`, 'i').test(txt) && !/error|incomplete set/i.test(txt), `turn ${n}: fresh advice for this turn (${txt.slice(0, 90)})`);
  }
  await page.getByText(/^Notes \(/).click().catch(() => {});
  console.log('  page:', (await page.locator('main, body').first().innerText()).replace(/\n/g, ' | ').slice(0, 1800));
  await shot(page, 'l3-later-turn.png');
  send(last, LOG.length);
  await page.getByTestId('live-ended').waitFor({ timeout: 60000 });
  ok(/Rival won/.test(await page.getByTestId('live-ended').innerText()), 'finished battle shows the result');
  ok(await page.getByText(/DO THIS/).count() === 0, 'no moves offered after the battle ended');
  await shot(page, 'l4-ended.png');
  const errs = errors.filter(e => !/WebSocket/.test(e));
  await browser.close();
  ok(errs.length === 0, 'no page/console errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  console.log('E2E LIVE BRINGS PASSED');
})().catch(async e => {
  console.error('E2E FAILED:', e.message);
  if (global.__page) { await global.__page.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => {}); console.error((await global.__page.locator('body').innerText().catch(() => '')).slice(0, 2500)); }
  process.exit(1);
});
