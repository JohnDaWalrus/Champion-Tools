// Browser side of the perf comparison: runs the ported search.analyze() in the page with a pool of N coach Web
// Workers on the same state/settings the desktop script (battle-coach/sim-service/scratch/an2.js) uses.
// Usage: node tools/coach/perf-browser.cjs <baseUrl> <stateJson> [workers=3] [settingsJson] [runs=2]
const fs = require('fs');
const { chromium } = require(process.env.PW || '/tmp/pw/node_modules/playwright');
(async () => {
  const [base, stateFile, w = '3', settingsJson = '{}', runs = '2'] = process.argv.slice(2);
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const b = await chromium.launch();
  const page = await b.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(base + '#/coach/settings', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.getByText('simulator ready (in browser)').waitFor({ timeout: 180000 });
  for (let r = 0; r < Number(runs); r++) {
    const out = await page.evaluate(async ({ state, w, settings }) => {
      const { analyze } = await import('/src/coach/sim/search.js');
      const { analysisPool } = await import('/src/coach/backend/simClient.ts');
      const pool = analysisPool(Number(w));
      const t = performance.now(); const phases = {}; let ph = null, pt = t;
      const res = await analyze({ jobId: 'perf' + Math.random(), state, settings: Object.assign({ budget: 'quick', level: 2 }, settings) }, pool,
        (ev) => { if (ev.phase !== ph) { if (ph) phases[ph] = Math.round(performance.now() - pt); ph = ev.phase; pt = performance.now(); } }, () => false);
      if (ph) phases[ph] = Math.round(performance.now() - pt);
      const ms = performance.now() - t;
      return { ms: Math.round(ms), sims: res.totalSimulations, simsPerSec: +(res.totalSimulations / (ms / 1000)).toFixed(1), phases, workers: pool.size, hc: navigator.hardwareConcurrency,
        top: res.candidates.slice(0, 3).map((c) => [c.label, c.primary.winRate, c.primary.completed]) };
    }, { state, w, settings: JSON.parse(settingsJson) });
    console.log(`run ${r + 1}: ${JSON.stringify(out)}`);
  }
  await b.close();
})();
