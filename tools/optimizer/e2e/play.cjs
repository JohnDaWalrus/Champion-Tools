// Play tab: one battle vs a meta team played to the end by clicking the UI (preview, Decorate on the partner turn 1,
// Mega, moves, replacements), then checks the recorded decisions (IndexedDB) and the playstyle panel.
const { open, importTeam, SHOT } = require('./common.cjs');
(async () => {
  const { browser, page: p, errors } = await open();
  await importTeam(p);
  await p.click('header button:has-text("Play")');
  await p.waitForSelector('[data-testid=playstyle]');
  const before = await p.textContent('[data-testid=playstyle]');
  await p.click('button:text-is("Battle") >> nth=0');
  await p.waitForSelector('[data-testid=battle]', { timeout: 60000 });
  let turns = 0; let mega = 0; let decorate = 0; let shots = 0;
  for (let guard = 0; guard < 150; guard++) {
    if (await p.isVisible('[data-testid=battle-end]')) break;
    await p.waitForTimeout(150);
    if (await p.isVisible('button:has-text("Lock in team")')) {
      const mons = p.locator('[data-testid=battle] button.rounded-2xl');
      for (const i of [3, 1, 0, 5]) await mons.nth(i).click();      // lead Alcremie + Swampert, then Sneasler, Charizard
      await p.screenshot({ path: SHOT + 'play-01-preview.png' });
      await p.click('button:has-text("Lock in team")'); continue;
    }
    if (await p.isVisible('button:has-text("Confirm")')) {
      const n = await p.locator('text=Send in a replacement').count();
      for (let k = 0; k < n; k++) await p.locator('text=Send in a replacement').nth(k).locator('..').locator('button').nth(k).click();
      await p.click('button:has-text("Confirm")'); continue;
    }
    if (await p.isVisible('button:has-text("Go")') && !(await p.isEnabled('button:has-text("Go")'))) {
      const cards = p.locator('[data-testid=battle] .rounded-2xl.bg-lav-50.p-3');
      const n = await cards.count();
      for (let k = 0; k < n; k++) {
        const c = cards.nth(k);
        const mg = c.locator('input[type=checkbox]'); if (await mg.count()) { await mg.check(); mega++; }
        const dec = c.locator('div.rounded-xl:has-text("Decorate") button:not([disabled]):has-text("Partner")');
        if (turns === 0 && await dec.count()) { await dec.first().click(); decorate++; continue; }
        const btns = c.locator('div.rounded-xl button:not([disabled])'); const cnt = await btns.count(); let done = false;
        for (let j = 0; j < cnt; j++) { if (!/Itself|Partner/.test((await btns.nth(j).textContent()) || '')) { await btns.nth(j).click(); done = true; break; } }
        if (!done && cnt) await btns.first().click();
      }
      if (shots++ === 0) await p.screenshot({ path: SHOT + 'play-02-turn1.png' });
      await p.click('button:has-text("Go")'); turns++; continue;
    }
  }
  const forfeited = !(await p.isVisible('[data-testid=battle-end]'));
  if (forfeited) { await p.click('text=Forfeit'); await p.waitForSelector('[data-testid=battle-end]', { timeout: 30000 }); }
  await p.waitForTimeout(1500); await p.screenshot({ path: SHOT + 'play-03-end.png' });
  const log = await p.$$eval('[data-testid=battle-log] div', (e) => e.map((x) => x.textContent));
  const idb = await p.evaluate(async () => { const { db } = await import('/src/shared/db.ts'); const d = await db.values('opt_decisions'); const s = await db.values('opt_play_sessions'); return { decision_sessions: d.length, records: d.reduce((a, x) => a + x.records.length, 0), sessions: s.map((x) => ({ winner: x.winner, turns: x.turns })) }; });
  console.log(JSON.stringify({ end: await p.textContent('[data-testid=battle-end]'), forfeited, ui_turns: turns, mega_clicked: mega, decorate_clicked: decorate, log_lines: log.length,
    decorate_log: log.filter((l) => /Decorate/.test(l)).slice(0, 2), mega_log: log.filter((l) => /Mega Evolved/.test(l)), playstyle_before: before, playstyle_after: await p.textContent('[data-testid=playstyle]'), idb }));
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
