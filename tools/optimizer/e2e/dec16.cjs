// Dec 16 Optimizer checks at 390x844 (phone): synergy auto-fill + battle check, "How Pokémon are picked", niche picker,
// opponent variety (Step 5 + Meta tab gauntlet browser with tier filter), and a tiny evolution showing the per-tier table.
// Usage: node tools/optimizer/e2e/dec16.cjs   (dev server from common.cjs on :5187)
const { open, importTeam, SHOT, TEAM } = require('./common.cjs');

const TWO = TEAM.split(/\n\s*\n/).filter((b) => /^(Alcremie|Swampert)/m.test(b)).join('\n\n') || TEAM.split(/\n\s*\n/).slice(0, 2).join('\n\n');
const out = {};
const check = (name, ok, extra) => { out[name] = ok ? 'PASS' : 'FAIL'; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth);

(async () => {
  const { browser, page: p, errors } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  try {
    // ---- auto-fill
    const t0 = Date.now();
    await importTeam(p, TWO);
    await p.waitForSelector('[data-testid=autofill-row]', { timeout: 180000 });
    const tFill = (Date.now() - t0) / 1000;
    const sawTesting = await p.isVisible('[data-testid=autofill-testing]');
    await p.waitForSelector('[data-testid=autofill-tested]', { timeout: 600000 });
    const tTest = (Date.now() - t0) / 1000;
    const tested = await p.textContent('[data-testid=autofill-tested]');
    const rows = await p.$$eval('[data-testid=autofill-row]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 220)));
    console.log('rows:\n  ' + rows.join('\n  '));
    check('auto-fill adds 4 with reasons', rows.length === 4);
    check('battle check shown (progress then result)', /battles in/.test(tested), { sawTesting, tested, fill_s: tFill, total_s: tTest });
    check('win % on each added pick', (await p.$$('[data-testid=autofill-winrate]')).length === 4);
    await p.click('[data-testid=autofill-how-toggle]');
    const how = await p.textContent('[data-testid=autofill-how-list]');
    check('How Pokémon are picked explainer opens', /weak|resist|power|usage/i.test(how), how.slice(0, 120));
    check('niche picker in auto-fill card', await p.isVisible('[data-testid=autofill-niche-2]'));
    check('no horizontal overflow (auto-fill)', (await overflow(p)) <= 391);
    await p.screenshot({ path: SHOT + 'd16-autofill.png', fullPage: true });
    // niche Lots -> refill
    await p.click('[data-testid=autofill-niche-2]');
    await p.click('[data-testid=autofill-fill]').catch(() => {});
    await p.waitForTimeout(1500);
    await p.waitForSelector('[data-testid=autofill-tested]', { timeout: 600000 }).catch(() => {});
    const badges = await p.$$('[data-testid=niche-badge]');
    const note = (await p.$('[data-testid=niche-note]')) ? await p.textContent('[data-testid=niche-note]') : null;
    check('niche Lots: badge or honest niche note shown', badges.length > 0 || !!note, { badges: badges.length, note });
    await p.screenshot({ path: SHOT + 'd16-autofill-niche.png', fullPage: true });

    // ---- Meta tab gauntlet
    await p.locator('header button:has-text("Meta")').first().click();
    await p.waitForSelector('[data-testid=gauntlet-team]', { timeout: 120000 });
    await p.waitForTimeout(1500);
    const nMeta = (await p.$$('[data-testid=gauntlet-team]')).length;
    check('default is Meta only: the 8 core teams', nMeta === 8, nMeta);
    check('variety picker + mix on Meta tab', await p.isVisible('[data-testid=meta-variety-mix]'));
    await p.click('[data-testid=meta-variety-balanced]'); await p.waitForTimeout(2500);
    const nAll = (await p.$$('[data-testid=gauntlet-team]')).length;
    check('Balanced lists the gauntlet teams', nAll > 30, nAll);
    await p.click('[data-testid=tier-filter] button:has-text("Archetypes")');
    const arche = await p.$$eval('[data-testid=gauntlet-team]', (els) => els.map((e) => e.querySelector('.font-bold').textContent));
    check('tier filter: archetypes', arche.length >= 7 && arche.some((x) => /Trick Room/.test(x)), arche);
    await p.screenshot({ path: SHOT + 'd16-meta-gauntlet.png', fullPage: true });
    await p.click('[data-testid=meta-variety-meta]'); await p.waitForTimeout(1500);
    check('no horizontal overflow (Meta tab)', (await overflow(p)) <= 391);

    // ---- wizard + tiny evolution
    await p.locator('header button:has-text("Evolve")').first().click().catch(() => {});
    await p.click('button:has-text("Set up the evolution")');
    for (let k = 0; k < 6; k++) {
      if (await p.isVisible('[data-testid=evo-variety]')) break;
      if (await p.isVisible('[data-testid=evo-how-picked-toggle]')) { await p.click('[data-testid=evo-how-picked-toggle]'); out.evoHow = 'seen'; }
      await p.click('button:has-text("Skip"):visible, button:has-text("Next step"):visible');
      await p.waitForTimeout(1200);
    }
    check('Step 3 evolution explainer seen', out.evoHow === 'seen');
    await p.waitForSelector('[data-testid=evo-variety]', { timeout: 300000 });
    check('Step 5 opponent variety + niche pickers', await p.isVisible('[data-testid=evo-variety-balanced]') && await p.isVisible('[data-testid=evo-niche-2]'));
    const mix = await p.textContent('[data-testid=evo-variety-mix]');
    check('Step 5 default Meta only, explained', /core meta teams/.test(mix) && /every opponent type/.test(mix), mix.slice(0, 120));
    await p.screenshot({ path: SHOT + 'd16-step5.png', fullPage: true });
    if (await p.isVisible('button:has-text("Change the settings")')) await p.click('button:has-text("Change the settings")');
    for (const [l, v] of [['Generations', 1], ['Teams per generation', 4], ['Battles per team', 4]]) await p.locator(`label:has-text("${l}") input`).fill(String(v));
    await p.locator('button:has-text("Start the evolution"):visible').first().click();
    await p.waitForSelector('text=Win rate vs the current meta', { timeout: 900000 });
    await p.waitForTimeout(1500);
    const tiers = (await p.$('[data-testid=result-tiers]')) ? await p.innerText('[data-testid=result-tiers]') : null;
    check('result shows win rate by opponent type', !!tiers && /Core meta/.test(tiers) && /Niche/.test(tiers), tiers && tiers.replace(/\s+/g, ' ').slice(0, 300));
    check('result shows set checks line', !!(await p.$('[data-testid=set-checks]')) || !!(await p.$('[data-testid=set-warning]')));
    const natTexts = await p.$$eval('[data-testid=nature-effect]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
    if (natTexts.length) check('nature changes show both natures\' effects', natTexts.every((x) => /→/.test(x) && /(\+(Attack|Defense|Sp\. Atk|Sp\. Def|Speed)|no stat change)/.test(x)), natTexts.slice(0, 4));
    else console.log('INFO no nature change in this tiny run (nature-effect not exercised)');
    check('no horizontal overflow (result)', (await overflow(p)) <= 391);
    await p.screenshot({ path: SHOT + 'd16-result.png', fullPage: true });
  } catch (e) { console.log('ERROR', e.message); out.error = e.message; await p.screenshot({ path: SHOT + 'd16-error.png', fullPage: true }); }
  console.log('page errors:', errors.length ? errors : 'none');
  console.log(JSON.stringify(out));
  await browser.close();
})();
