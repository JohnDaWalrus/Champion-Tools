// Full (small) evolution through the real UI in headless Chromium: import -> game plan -> must-stay -> lock -> allowed pools
// -> star -> estimate -> run (pause/resume, tab switch) -> result checks -> reload -> Past evolutions -> reopen.
const { open, importTeam, SHOT } = require('./common.cjs');
(async () => {
  const { browser, page: p, errors } = await open();
  const step = async (n) => { await p.screenshot({ path: SHOT + 'e2e-' + n + '.png' }); console.log('step', n); };
  const job = () => p.evaluate(async () => { const m = await import(window.__bk()); const j = [...m._state.jobs.values()][0]; return { status: j.status, battles: j.progress.battles_done }; });
  await importTeam(p);
  await p.waitForSelector('text=Set up the evolution'); await step('01-home-team');
  await p.click('button:has-text("Set up the evolution")');
  await p.fill('#plan-text', 'I want my Alcremie to buff my Swampert first turn while it protects');
  await p.click('button:has-text("Understand my plan")');
  await p.waitForSelector('[data-testid=plan-rule]', { timeout: 60000 });
  console.log('plan rules:', await p.$$eval('[data-testid=plan-rule]', (els) => els.map((e) => e.textContent.slice(0, 50))));
  await step('02-plan'); await p.click('button:has-text("Next step")');
  await p.click('[data-testid=keep-0]'); await step('03-must-stay'); await p.click('button:has-text("Next step")');   // Sneasler must stay
  await p.click('button:has-text("Focus Sash")'); await step('04-locks'); await p.click('button:has-text("Next step")');  // lock Pelipper's item
  await p.waitForSelector('button:has-text("Any Pokémon")', { timeout: 60000 });
  await p.locator('button:has-text("Pokémon:")').nth(4).click();       // Incineroar's slot: only Garchomp / Tyranitar / Whimsicott
  for (const sp of ['Garchomp', 'Tyranitar', 'Whimsicott']) { await p.fill('input[placeholder="Search…"]', sp); await p.click(`.absolute button:has-text("${sp}")`); }
  await p.mouse.click(5, 300);
  await p.click('button:has-text("White Herb")');                       // Sneasler's item: White Herb, Life Orb or Black Glasses
  for (const it of ['Life Orb', 'Black Glasses']) { await p.fill('input[placeholder="Search…"]', it); await p.click(`.absolute button:has-text("${it}")`); }
  await p.mouse.click(5, 300); await step('05-pools'); await p.click('button:has-text("Next step")');
  await p.click('[data-testid=star-5]'); await step('06-star'); await p.click('button:has-text("Next step")');  // star: Charizard
  await p.waitForFunction(() => { const e = document.querySelector('[data-testid=estimate]'); return e && /min|h|Unknown/.test(e.textContent); }, null, { timeout: 300000 });
  console.log('estimate 100/40/20:', await p.textContent('[data-testid=estimate]'), '|', await p.locator('[data-testid=estimate] + div').textContent());
  console.log('note:', await p.textContent('[data-testid=background-note]'));
  await step('07-run-settings');
  await p.click('button:has-text("Change the settings")');
  for (const [l, v] of [['Generations', 3], ['Teams per generation', 6], ['Battles per team', 4]]) await p.locator(`label:has-text("${l}") input`).fill(String(v));
  // record every generated team and every battle's bring order (pool already exists after the estimate)
  await p.evaluate(async () => {
    const m = await import(window.__bk()); window.__teams = []; m.hooks.onTeam = (t) => window.__teams.push(JSON.parse(JSON.stringify(t)));
    const pool = m._state.pool; window.__orders = { specs: 0, star_in_pick: 0 }; const orig = pool.run.bind(pool);
    pool.run = (specs, ...rest) => { for (const sp of specs) { if (!sp.orderA || sp.a.length !== 6) continue; window.__orders.specs++; const si = sp.a.findIndex((x) => x.species.startsWith('Charizard')); if (si >= 0 && sp.orderA.slice(0, 4).includes(si + 1)) window.__orders.star_in_pick++; } return orig(specs, ...rest); };
  });
  await p.click('button:has-text("Start the evolution") >> nth=0');
  await p.waitForSelector('text=Generation', { timeout: 60000 }); await p.waitForTimeout(2500); await step('08-live-run');
  await p.click('button:has-text("Pause")'); await p.waitForSelector('button:has-text("Resume")', { timeout: 60000 });
  await p.waitForTimeout(1500); const a = await job(); await p.waitForTimeout(3000); const b = await job();
  console.log('paused', JSON.stringify(a), '3 s later', JSON.stringify(b)); await step('09-paused');
  await p.click('button:has-text("Resume")');
  await p.click('button:has-text("Battle Coach")'); await p.waitForTimeout(1500); await p.click('button:has-text("Team Optimizer")');
  await p.waitForSelector('text=Win rate vs the current meta', { timeout: 900000 });
  await step('10-result'); await p.screenshot({ path: SHOT + 'e2e-10-result-full.png', fullPage: true });
  const check = await p.evaluate(async () => {
    const m = await import(window.__bk()); const R = await import('/src/optimizer/lib/rules.js');
    const j = [...m._state.jobs.values()][0]; const rules = R.compileRules(m._state.dex, j.req);
    const bad = window.__teams.map((t) => R.checkTeam(m._state.dex, rules, t, null, j.req.team.format_id)).filter((v) => v.length);
    const clause = window.__teams.filter((t) => { const it = t.map((x) => x.item).filter(Boolean); const sp = t.map((x) => m._state.dex.baseSpecies(x.species)); return new Set(it).size !== it.length || new Set(sp).size !== sp.length; }).length;
    const r = j.result; const star = r.pokemon_stats.find((s) => s.species.startsWith('Charizard'));
    return { teams: window.__teams.length, violations: bad.length, clause_problems: clause, star_in_bring4: `${window.__orders.star_in_pick}/${window.__orders.specs}`,
      star_entered_battle_pct: star && star.brought_pct, slot0: [...new Set(window.__teams.map((t) => t[0].species + ' @ ' + t[0].item))],
      slot4_species: [...new Set(window.__teams.map((t) => t[4].species))], slot2_items: [...new Set(window.__teams.map((t) => t[2].item))],
      before: r.before_win_rate, after: r.after_win_rate, gain: r.gain, validation_games: r.validation_games, plan_exec_before: r.plan_stats?.before?.executed_pct,
      plan_exec_after: r.plan_stats?.after?.executed_pct, battles: r.battles, seconds: r.seconds, per_meta: r.per_meta.length, changes: (r.change_list || []).length };
  });
  console.log('RESULT', JSON.stringify(check));
  await p.reload({ waitUntil: 'commit', timeout: 400000 });
  await p.waitForSelector('[data-testid=past-card]', { timeout: 500000 });
  console.log('past cards after reload:', await p.locator('[data-testid=past-card]').count(), (await p.textContent('[data-testid=past-card]')).slice(0, 160));
  console.log('IDB opt_runs', JSON.stringify(await p.evaluate(async () => { const { db } = await import('/src/shared/db.ts'); return (await db.list('opt_runs')).map((r) => ({ id: r.id, status: r.value.summary.status, before: r.value.summary.before_win_rate, after: r.value.summary.after_win_rate, full_result: !!r.value.result.per_meta })); })));
  await step('11-home-after-reload');
  await p.click('[data-testid=past-card]'); await p.waitForSelector('text=Win rate vs the current meta', { timeout: 60000 }); console.log('reopened result OK');
  console.log('errors', JSON.stringify(errors));
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
