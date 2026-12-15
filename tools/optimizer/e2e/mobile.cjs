// 390x844 screenshots of the key screens + horizontal-overflow check (document width and any element poking past 390 px
// that isn't inside a horizontally scrolling/clipping container).
const fs = require('fs');
const { open, importTeam, SHOT } = require('./common.cjs');
(async () => {
  const { browser, page: p, errors } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const out = [];
  const shot = async (name) => {
    await p.waitForTimeout(700);
    const w = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth,
      wide: [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 391; })
        .filter((e) => { let a = e.parentElement; while (a) { const o = getComputedStyle(a).overflowX; if (o !== 'visible') return false; a = a.parentElement; } return true; })
        .slice(0, 3).map((e) => e.tagName + '.' + String(e.className).slice(0, 50) + ' right=' + Math.round(e.getBoundingClientRect().right)) }));
    await p.screenshot({ path: SHOT + 'm-' + name + '.png', fullPage: true });
    out.push({ name, ...w }); console.log(name, JSON.stringify(w));
  };
  await shot('01-home-empty');
  await p.click('button:has-text("Import")'); await p.fill('textarea', require('./common.cjs').TEAM); await shot('02-import-modal');
  await p.click('.fixed button:has-text("Import")'); await p.waitForTimeout(1500);
  if (await p.isVisible('button:has-text("Done")')) await p.click('button:has-text("Done")');
  await shot('03-home-team');
  await p.click('button:has-text("Set up the evolution")');
  await p.fill('#plan-text', 'I want my Alcremie to buff my Swampert first turn while it protects');
  await p.click('button:has-text("Understand my plan")'); await p.waitForSelector('[data-testid=plan-rule]', { timeout: 60000 });
  await shot('04-wizard-plan');
  await p.click('button:has-text("Next step"):visible'); await shot('05-wizard-keep');
  await p.click('button:has-text("Skip"):visible, button:has-text("Next step"):visible'); await shot('06-wizard-locks');
  await p.click('button:has-text("Next step"):visible'); await p.waitForSelector('button:has-text("Pokémon:")', { timeout: 60000 }); await shot('07-wizard-limits');
  await p.locator('button:has-text("Pokémon:")').nth(4).click(); await shot('07b-wizard-limits-picker'); await p.mouse.click(5, 120);
  await p.click('button:has-text("Skip"):visible, button:has-text("Next step"):visible'); await shot('08-wizard-star');
  await p.click('button:has-text("Next step"):visible');
  await p.waitForFunction(() => { const e = document.querySelector('[data-testid=estimate]'); return e && /min|h|Unknown/.test(e.textContent); }, null, { timeout: 300000 });
  await shot('09-wizard-run');
  await p.click('button:has-text("Change the settings")');
  for (const [l, v] of [['Generations', 1], ['Teams per generation', 4], ['Battles per team', 4]]) await p.locator(`label:has-text("${l}") input`).fill(String(v));
  await p.locator('button:has-text("Start the evolution"):visible').first().click();
  await p.waitForSelector('text=Generation', { timeout: 60000 }); await p.waitForTimeout(2000); await shot('10-live-run');
  await p.waitForSelector('text=Win rate vs the current meta', { timeout: 900000 }); await shot('11-result');
  for (const [tab, name] of [['Builder', '12-builder'], ['Analysis', '13-analysis'], ['Meta', '14-meta'], ['Play', '15-play']]) {
    await p.locator(`header button:has-text("${tab}")`).first().click(); await p.waitForTimeout(3000); await shot(name);
  }
  await p.click('button:text-is("Battle") >> nth=0'); await p.waitForSelector('[data-testid=battle]', { timeout: 60000 }); await shot('16-play-preview');
  const mons = p.locator('[data-testid=battle] button.rounded-2xl'); for (const i of [0, 1, 2, 3]) await mons.nth(i).click();
  await p.click('button:has-text("Lock in team")'); await p.waitForSelector('button:has-text("Go")', { timeout: 60000 }); await shot('17-play-turn');
  // new features: auto-fill card (3-Pokémon import) and the rule builder's field-condition dropdowns
  await p.locator('header button:has-text("Evolve")').first().click(); await p.waitForTimeout(1500);
  await p.click('button:has-text("Import")'); await p.fill('textarea', require('./common.cjs').TEAM.split(/\n\s*\n/).slice(0, 3).join('\n\n'));
  await p.click('.fixed button:has-text("Import")'); await p.waitForSelector('[data-testid=autofill-row]', { timeout: 120000 }); await shot('18-autofill-card');
  await p.click('[data-testid=autofill-row] >> nth=0 >> [data-testid=autofill-swap]'); await p.waitForSelector('[data-testid=autofill-alt]'); await shot('19-autofill-swap');
  await p.click('[data-testid=game-plan-card] button');
  await p.fill('#plan-text', 'If they set tailwind, protect with Swampert. In rain, Pelipper uses Hurricane.');
  await p.click('button:has-text("Understand my plan")'); await p.waitForSelector('[data-testid=plan-rule]', { timeout: 60000 }); await shot('20a-plan-field-rules');
  await p.click('button:has-text("+ Add a rule")'); await p.waitForSelector('[data-testid=rule-builder]');
  await p.click('[data-testid=add-field-cond]'); await p.click('[data-testid=add-field-cond]');
  await p.selectOption('[aria-label="Field condition"] >> nth=1', 'screen:theirs'); await shot('20-rule-builder-field');
  fs.writeFileSync(SHOT + 'mobile.json', JSON.stringify(out, null, 1));
  console.log('OVERFLOW', JSON.stringify(out.filter((o) => o.doc > 390 || o.body > 390 || o.wide.length).map((o) => o.name)));
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
