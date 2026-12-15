// Headless-Chromium check of the two new features:
//  1) auto-fill: import a 3-Pokémon team -> 3 added with reasons, badges, Swap, Remove, "Fill empty slots", clauses hold,
//     added ones are not kept/locked in the wizard;
//  2) field conditions: plain-English plan with "if they set tailwind…" / "under trick room…" / "in rain…", a rule built
//     with the new dropdowns (Turn 1 AND opponent Tailwind -> Swampert protects), then "Test my plan" shows how often each
//     condition-triggered rule fired.
// Usage: node tools/optimizer/e2e/features.cjs   (dev server from common.cjs on :5187)
const { open, importTeam, SHOT, TEAM } = require('./common.cjs');

const THREE = TEAM.split(/\n\s*\n/).slice(0, 3).join('\n\n');
const out = {};
const check = (name, ok, extra) => { out[name] = ok ? 'PASS' : 'FAIL'; console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' ' + JSON.stringify(extra) : '')); };
const teamOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('pco.team') || '{}'));

(async () => {
  const { browser, page: p, errors } = await open();
  try {
    // ------------------------------------------------------------ 1) auto-fill
    await importTeam(p, THREE);
    await p.waitForSelector('[data-testid=autofill-row]', { timeout: 120000 });
    let t = await teamOf(p);
    const rows = await p.$$eval('[data-testid=autofill-reason]', (els) => els.map((e) => e.textContent));
    console.log('reasons:\n  ' + rows.join('\n  '));
    check('fill from 3 -> 6', t.pokemon.length === 6 && rows.length === 3, t.pokemon.map((m) => m.species));
    check('originals kept in order', ['Sneasler', 'Swampert', 'Pelipper'].every((s, i) => t.pokemon[i].species === s && !t.pokemon[i].auto));
    check('added are flagged auto', t.pokemon.slice(3).every((m) => m.auto));
    check('Added badges on Home', (await p.$$('[data-testid=added-badge]')).length === 3);
    check('reasons cite teammate %', rows.every((r) => /^Added .+: /.test(r)) && rows.some((r) => /\d+% of .+ teams run it/.test(r)));
    const clauses = (tm) => {
      const sp = tm.pokemon.map((m) => m.species.split('-')[0]); const it = tm.pokemon.map((m) => m.item);
      return new Set(sp).size === sp.length && new Set(it).size === it.length && it.every(Boolean);
    };
    check('species + item clause', clauses(t));
    await p.screenshot({ path: SHOT + 'f1-autofill-card.png', fullPage: true });

    // swap the first suggestion
    const before = t.pokemon[3].species;
    await p.click('[data-testid=autofill-row] >> nth=0 >> [data-testid=autofill-swap]');
    await p.waitForSelector('[data-testid=autofill-alt]');
    const altName = (await p.textContent('[data-testid=autofill-alt] >> nth=0 >> span.font-semibold')).trim();
    await p.click('[data-testid=autofill-alt] >> nth=0');
    await p.waitForFunction((a) => JSON.parse(localStorage.getItem('pco.team')).pokemon.some((m) => m.species === a), altName, { timeout: 60000 });
    t = await teamOf(p);
    check('swap replaces the suggestion', t.pokemon[3].species === altName && !t.pokemon.some((m) => m.species === before) && t.pokemon[3].auto, { before, after: altName });
    check('clauses after swap', clauses(t));
    const r0 = (await p.textContent('[data-testid=autofill-reason] >> nth=0')).trim();
    check('swap reason updated', r0.startsWith(`Added ${altName}:`), r0);

    // remove one -> 5, then Fill empty slots (the removed one isn't suggested again)
    const removed = t.pokemon[4].species;
    await p.click('[data-testid=autofill-row] >> nth=1 >> [data-testid=autofill-remove]');
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('pco.team')).pokemon.length === 5);
    check('remove leaves the slot empty', (await teamOf(p)).pokemon.length === 5 && await p.isVisible('[data-testid=autofill-fill]'));
    await p.screenshot({ path: SHOT + 'f2-autofill-removed.png', fullPage: true });
    await p.click('[data-testid=autofill-fill]');
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('pco.team')).pokemon.length === 6, null, { timeout: 60000 });
    t = await teamOf(p);
    check('fill empty slots skips the removed one', !t.pokemon.some((m) => m.species === removed) && clauses(t), { removed, now: t.pokemon.map((m) => m.species) });

    // wizard: added ones not kept / locked
    await p.click('button:has-text("Set up the evolution")');
    await p.waitForSelector('[data-testid=game-plan-editor], text=Game plan', { timeout: 30000 }).catch(() => {});
    await p.click('button:has-text("Skip"):visible, button:has-text("Next step"):visible');
    await p.waitForSelector('text=Added for you', { timeout: 30000 });
    const badges = await p.$$eval('button:has([data-testid=added-badge])', (els) => els.map((e) => e.textContent));
    check('wizard: added ones say "Can be replaced"', badges.length === 3 && badges.every((b) => /Can be replaced/.test(b)), badges.map((b) => b.slice(0, 60)));
    const rules = await p.evaluate(() => JSON.parse(localStorage.getItem('pco.rules')));
    check('wizard rules: added slots not kept/locked', [3, 4, 5].every((i) => !rules[i].keep && !rules[i].locks.item && !rules[i].locks.ability && !rules[i].locks.moves.some(Boolean)));
    await p.screenshot({ path: SHOT + 'f3-wizard-added.png', fullPage: true });
    await p.click('nav button:has-text("Evolve"), header button:has-text("Evolve")').catch(() => {});
    await p.waitForSelector('[data-testid=game-plan-card]', { timeout: 30000 });

    // ------------------------------------------------------------ 2) field conditions
    await importTeam(p); // the full video team (6, no fill)
    await p.waitForTimeout(1000);
    check('full team is not auto-filled', (await teamOf(p)).pokemon.length === 6 && !(await p.isVisible('[data-testid=autofill-row]')));
    await p.click('[data-testid=game-plan-card] button');
    await p.fill('#plan-text', 'If they set tailwind, protect with Swampert. In rain, Pelipper uses Hurricane. Under trick room Swampert uses Earthquake.');
    await p.click('button:has-text("Understand my plan")');
    await p.waitForSelector('[data-testid=plan-rule]', { timeout: 60000 });
    let labels = await p.$$eval('[data-testid=plan-rule]', (els) => els.map((e) => e.textContent));
    console.log('parsed rules:\n  ' + labels.join('\n  '));
    check('parser: opponent Tailwind', labels.some((l) => /Swampert uses Protect, when the opponent has Tailwind/.test(l)));
    check('parser: rain', labels.some((l) => /Pelipper uses Hurricane.*in rain/.test(l)));
    check('parser: Trick Room', labels.some((l) => /Swampert uses Earthquake.*under Trick Room/.test(l)));

    // rule builder: Turn 1 AND opponent Tailwind -> Swampert protects
    await p.click('button:has-text("+ Add a rule")');
    await p.waitForSelector('[data-testid=rule-builder]');
    await p.selectOption('[aria-label=When]', 'turn1');
    await p.selectOption('[aria-label=Who]', 'Swampert');
    await p.selectOption('[aria-label="Does what"]', 'protect');
    await p.click('[data-testid=add-field-cond]');
    await p.selectOption('[aria-label="Field condition"]', 'tailwind:theirs');
    await p.click('[data-testid=add-field-cond]');
    await p.selectOption('[aria-label="Field condition"] >> nth=1', 'weather');
    await p.selectOption('[aria-label=Weather]', 'rain');
    await p.screenshot({ path: SHOT + 'f4-rule-builder-field.png', fullPage: true });
    // remove the weather row again (AND of turn 1 + opponent Tailwind is the rule John described)
    await p.click('[data-testid=field-cond] >> nth=1 >> button:has-text("Remove")');
    await p.click('[data-testid=rule-builder] button:has-text("Add rule")');
    await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=plan-rule]')].some((e) => /Turn 1: Swampert uses Protect, when the opponent has Tailwind/.test(e.textContent)), null, { timeout: 30000 });
    labels = await p.$$eval('[data-testid=plan-rule]', (els) => els.map((e) => e.textContent));
    check('builder: Turn 1 AND opponent Tailwind', labels.some((l) => /Turn 1: Swampert uses Protect, when the opponent has Tailwind/.test(l)));
    const saved = (await teamOf(p)).game_plan.rules.find((r) => r.source === 'builder');
    check('builder rule stored with both conditions', JSON.stringify(saved.when) === JSON.stringify([{ kind: 'turn', n: 1 }, { kind: 'tailwind', side: 'theirs' }]), saved.when);

    // quick test -> field rule stats
    await p.click('button:has-text("Test my plan")');
    await p.waitForSelector('[data-testid=field-rule-stats]', { timeout: 400000 });
    const st = await p.textContent('[data-testid=field-rule-stats]');
    console.log('field stats: ' + st);
    check('results report fire counts per field rule', /came up \d+ times?/.test(st) && /fired it \d+ times?/.test(st) && (st.match(/the AI fired it/g) || []).length >= 4);
    await p.screenshot({ path: SHOT + 'f5-plan-test-field-stats.png', fullPage: true });
    check('no page errors', errors.length === 0, errors.slice(0, 5));
  } catch (e) {
    console.log('ERROR', e.message);
    await p.screenshot({ path: SHOT + 'f-error.png', fullPage: true }).catch(() => {});
    out.error = e.message;
  } finally {
    console.log(JSON.stringify(out));
    await browser.close();
  }
})();
