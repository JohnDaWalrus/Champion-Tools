// Phone-size (390×844) Chromium check of the manual Coach flow for the Dec 16 fixes:
//  - lead advice runs by itself as soon as both teams are in (big "Lead / Bring" card, no extra tap), "Use this" sets the bring
//  - choosing the 4 you brought is explicit and shown; the coach only ever offers those 4
//  - bring 4, lose 2 in one turn -> "who to send in" lists only the 2 remaining brought ones
//  - their Mimikyu's Disguise busts in the same turn; analysis continues on the next turn
//  - when everything you brought has fainted, the result shows instead of moves
// Usage: node tools/coach/e2e-brings.cjs [baseUrl]   with `npx vite --port <p>` running (the test reads the saved battle
// through the app's own api module, like tools/coach/e2e.cjs). Screenshots: /tmp/cw-shots/brings/
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
const BASE = (process.argv[2] || 'http://localhost:5291/').replace(/\/?$/, '/');
const root = path.resolve(__dirname, '../..');
const shots = process.env.SHOTS || '/tmp/cw-shots/brings';
fs.mkdirSync(shots, { recursive: true });
const ok = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ✓ ' + m); };
const shot = (p, n) => p.screenshot({ path: path.join(shots, n), fullPage: true });

const MIMI = `Mimikyu @ Life Orb
Ability: Disguise
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Play Rough
- Shadow Claw
- Swords Dance
- Protect
`;

(async () => {
  const t1 = fs.readFileSync(path.join(root, 'src/coach/sim/test/teams/team1.txt'), 'utf8');
  const t2 = fs.readFileSync(path.join(root, 'src/coach/sim/test/teams/team2.txt'), 'utf8');
  const opp = MIMI + '\n' + t2.split(/\n\s*\n/).slice(0, 5).join('\n\n'); // Mimikyu, Gholdengo, Rotom-Wash, Dragonite, Pelipper, Archaludon
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route(/play\.pokemonshowdown\.com\/sprites/, (r) => r.abort());
  const page = await ctx.newPage(); global.__page = page;
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/sprites|play\.pokemonshowdown|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

  console.log('New battle (manual flow)');
  await page.goto(BASE + '#/coach/new', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.getByText('simulator ready (in browser)').waitFor({ timeout: 180000 });
  await page.waitForTimeout(2000);
  const ta = page.locator('textarea').first();
  await ta.waitFor({ timeout: 120000 });
  await ta.fill(t1);
  await page.getByRole('button', { name: 'Check team' }).first().click();
  await page.getByRole('button', { name: 'Next: their team →' }).click({ timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('button[disabled]')?.textContent?.includes('Next: their team'), null, { timeout: 5000 }).catch(() => {});
  const ta2 = page.locator('textarea').first();
  await ta2.fill(opp);
  await page.getByRole('button', { name: 'Check team' }).first().click();
  // lead advice starts on its own: no "Find my best lead" button any more
  const head = page.getByTestId('lead-headline');
  await head.waitFor({ timeout: 120000 });
  ok(await page.getByRole('button', { name: 'Find my best lead' }).count() === 0, 'no extra tap: there is no "Find my best lead" button');
  ok(true, 'lead advice card appears right after their team is entered (step 2 of 4, no tap)');
  await shot(page, 'b1-lead-running.png');
  const t0 = Date.now();
  await page.getByTestId('lead-headline-lead').waitFor({ timeout: 900000 });
  const leadSecs = ((Date.now() - t0) / 1000).toFixed(0);
  const leadTxt = (await page.getByTestId('lead-headline-lead').innerText()).replace(/\s+/g, ' ');
  const bringTxt = (await page.getByTestId('lead-headline-bring').innerText()).replace(/\s+/g, ' ');
  ok(/Lead:/.test(leadTxt) && /Bring:/.test(bringTxt), `Quick lead advice shown after ${leadSecs}s: "${leadTxt}" / "${bringTxt}"`);
  const box = await head.boundingBox();
  console.log('  headline card box', JSON.stringify(box));
  await shot(page, 'b2-lead-result.png');
  await page.getByRole('button', { name: 'Use this lead and bring' }).first().click();
  // step 3: the bring is filled from "Use this" and shown
  const sum = page.getByTestId('bring-summary').first();
  await sum.waitFor({ timeout: 20000 });
  const sumTxt = (await sum.innerText()).replace(/\s+/g, ' ');
  const advised = bringTxt.replace('Bring:', '').trim().split(' ').filter(Boolean);
  ok(advised.every(s => sumTxt.includes(s)), `"Use this" set the bring: ${sumTxt}`);
  await shot(page, 'b3-bring-from-advice.png');

  // now choose explicitly: Garchomp + Kingambit lead, Whimsicott + Sinistcha back (Incineroar, Charizard stay home)
  const grid = page.getByLabel('Bring', { exact: true });
  for (let k = 0; k < 6 && await grid.getByRole('button', { pressed: true }).count(); k++) await grid.getByRole('button', { pressed: true }).first().click();
  ok((await page.getByTestId('bring-summary').first().innerText()).includes('Not picked yet'), 'clearing the pick shows "Not picked yet" (nothing is assumed)');
  ok(await page.getByRole('button', { name: /Pick 4 more/ }).isDisabled(), 'cannot continue without picking 4');
  for (const sp of ['Garchomp', 'Kingambit', 'Whimsicott', 'Sinistcha']) await page.getByRole('button', { name: `Bring: ${sp}` }).click();
  const sum2 = (await page.getByTestId('bring-summary').first().innerText()).replace(/\s+/g, ' ');
  ok(/Garchomp \+ Kingambit lead, Whimsicott, Sinistcha back/.test(sum2), `explicit pick shown: ${sum2}`);
  await page.getByRole('button', { name: 'Next: their lead →' }).click();
  await page.getByRole('button', { name: 'Their lead: Mimikyu' }).click();
  await page.getByRole('button', { name: 'Their lead: Gholdengo' }).click();
  ok((await page.getByTestId('bring-summary').first().innerText()).includes('Garchomp + Kingambit'), 'the bring stays visible on the last step');
  await page.getByRole('button', { name: 'START BATTLE' }).click();
  await page.getByRole('heading', { name: 'What happened?' }).waitFor({ timeout: 120000 });
  ok(true, 'battle started');

  // the saved battle, read through the page's own api module (same IndexedDB)
  const battleState = () => page.evaluate(async () => { const { api } = await import('/src/coach/api.ts'); const l = await api.battles(); const id = Math.max(...l.map(b => b.id)); return { id, state: (await api.battle(id)).state }; });
  const patch = async (ops) => { await page.evaluate(async (ops) => { const { api } = await import('/src/coach/api.ts'); const l = await api.battles(); const id = Math.max(...l.map(b => b.id)); await api.patchState(id, ops); }, ops); };
  const reopen = async () => { const name = await page.locator('h1').first().innerText(); await page.reload({ waitUntil: 'domcontentloaded' }); await page.getByText(/Turn \d/).first().or(page.getByRole('button', { name }).first()).waitFor({ timeout: 120000 }); if (await page.getByRole('button', { name }).count()) await page.getByRole('button', { name }).first().click(); await page.getByText(/Turn \d/).first().waitFor({ timeout: 60000 }); };
  const mine = (await battleState()).state.sides[0].pokemon.map(m => m.set.species);
  ok(JSON.stringify(mine) === JSON.stringify(['Garchomp', 'Kingambit', 'Whimsicott', 'Sinistcha']), `coach state holds exactly the 4 brought: ${mine.join(', ')}`);

  console.log('Turn 1: lose 2, Mimikyu busts');
  // setup (state patch, as if an earlier turn wore them down): both of my leads at 1% HP
  await patch([{ target: 'mon', side: 0, mon: 0, field: 'hpPercent', value: 1 }, { target: 'mon', side: 0, mon: 1, field: 'hpPercent', value: 1 }]);
  await reopen();
  await page.getByRole('heading', { name: 'What happened?' }).waitFor({ timeout: 120000 });
  await page.locator('#rt-p1').waitFor({ timeout: 120000 });
  const pickOpt = async (sel, re) => {
    const v = await page.locator(sel).evaluate((el, src) => { const r = new RegExp(src); const o = [...el.options].find(o => r.test(o.textContent)); return o ? o.value : null; }, re.source);
    if (!v) throw new Error('no option ' + re + ' in ' + sel);
    await page.locator(sel).selectOption(v);
    return (await page.locator(sel).evaluate(el => el.options[el.selectedIndex].textContent));
  };
  console.log('  you did:', await pickOpt('#rt-p1', /Garchomp: Stomping Tantrum on their Mimikyu.*Kingambit: Iron Head on their Gholdengo/));
  console.log('  they did:', await pickOpt('#rt-p2', /Mimikyu: Swords Dance.*Gholdengo: Make It Rain/));
  await page.getByRole('button', { name: 'Play it out' }).click();
  await page.getByTestId('fainted-note').waitFor({ timeout: 120000 });
  const fn = await page.getByTestId('fainted-note').innerText();
  ok(/Your Garchomp fainted/.test(fn) && /Your Kingambit fainted/.test(fn), `both leads fainted: ${fn}`);
  await page.getByText('What the simulator played out').click();
  const simLog = await page.getByText('What the simulator played out').locator('..').innerText();
  console.log('  sim log:', simLog.replace(/\n/g, ' | ').slice(0, 1500));
  const fm = await page.getByTestId('forme-note').innerText({ timeout: 5000 });
  ok(/Their Mimikyu: Disguise broken/.test(fm), `Disguise bust detected: ${fm}`);
  ok(/Disguise/.test(simLog), 'simulator log shows the Disguise activation');
  // who can come in: only the 2 remaining brought ones
  const slot0 = await page.getByTestId('slot-0-0').innerText();
  const slot1 = await page.getByTestId('slot-0-1').innerText();
  for (const t of [slot0, slot1]) for (const home of ['Incineroar', 'Charizard']) ok(!t.includes(home), `slot choices never offer ${home} (left at home)`);
  ok(/Whimsicott/.test(slot0 + slot1) && /Sinistcha/.test(slot0 + slot1), 'slot choices offer Whimsicott and Sinistcha');
  if (await page.getByTestId('send-in').count()) {
    await page.getByRole('button', { name: 'Ask the coach' }).click();
    await page.getByText(/Win chance from/).waitFor({ timeout: 600000 });
    const opts = (await page.getByTestId('send-in').innerText()).replace(/\s+/g, ' ');
    ok(!/Incineroar|Charizard/.test(opts), `"who to send in" lists only brought Pokémon: ${opts.slice(0, 160)}`);
    await page.getByTestId('send-in').locator('li button').first().click();
  } else {
    // only two brought Pokémon are left, so both must come in: the coach fills the slots itself (no choice to rank)
    ok(/Sinistcha/.test(slot0 + slot1) && /Whimsicott/.test(slot0 + slot1) && !(await page.getByRole('button', { name: /^Your (Incineroar|Charizard) came in/ }).count()), 'only Whimsicott + Sinistcha can come in; they fill the two slots, no stay-home Pokémon offered');
  }
  await shot(page, 'b4-lose-two.png');
  await page.getByRole('button', { name: 'SAVE → NEXT TURN' }).click();
  await page.getByText(/Turn 2/).first().waitFor({ timeout: 60000 });
  ok(true, 'saved, now turn 2');

  console.log('Turn 2: analysis continues with Mimikyu busted');
  await page.getByRole('button', { name: /^ANALYZE/ }).click();
  await page.getByText(/Do this|DO THIS/).first().waitFor({ timeout: 900000 });
  ok(true, 'analysis finished on turn 2 (Do this card shown)');
  const doThis = (await page.locator('[aria-live="polite"]').first().innerText()).replace(/\s+/g, ' ');
  ok(!/Garchomp|Kingambit|Incineroar|Charizard/.test(doThis.replace(/their [A-Za-z-]+/gi, '')), 'Do this mentions none of the fainted or stay-home Pokémon as yours');
  console.log('  do this:', doThis.slice(0, 220));
  await shot(page, 'b5-turn2-analysis.png');
  const ff = (await battleState()).state.sides[1].pokemon[0].forme;
  ok(ff === 'Mimikyu-Busted', `saved state: their Mimikyu forme = ${ff}`);

  console.log('End of game');
  await patch([{ target: 'mon', side: 0, mon: 2, field: 'hpPercent', value: 0 }, { target: 'mon', side: 0, mon: 3, field: 'hpPercent', value: 0 }]);
  await reopen();
  await page.getByTestId('game-result').waitFor({ timeout: 30000 });
  const res = await page.getByTestId('game-result').innerText();
  ok(/They won/.test(res), `result shown when all brought have fainted: ${res.replace(/\s+/g, ' ')}`);
  ok(await page.getByRole('heading', { name: 'What happened?' }).count() === 0, 'no moves offered after the game is over');
  await shot(page, 'b6-game-over.png');

  await browser.close();
  ok(errors.length === 0, 'no page/console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('E2E BRINGS PASSED');
})().catch(async e => {
  console.error('E2E FAILED:', e.message);
  if (global.__page) { await global.__page.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => {}); console.error((await global.__page.locator('body').innerText().catch(() => '')).slice(0, 2500)); }
  process.exit(1);
});
