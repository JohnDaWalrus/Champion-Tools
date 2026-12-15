// Battles/second: browser WorkerPool (battle.worker.ts) vs the desktop app's Node runner.js processes,
// same 96 battles (video team vs the 8 meta teams, seeds 5000+), same worker counts, warm-up first.
//   node tools/optimizer/e2e/perf.cjs [n=96] [workers=1,2,3]
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const { chromium, BASE } = require('./common.cjs');
const N = +(process.argv[2] || 96);
const SIZES = (process.argv[3] || '1,2,3').split(',').map(Number);
const DESKTOP = process.env.DESKTOP_RUNNER || path.join(os.homedir(), 'workspace/user/files/pco/pokemon-champions-optimizer/backend/battle/runner.js');
function desktopWorker() {
  const p = spawn('node', [DESKTOP], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; const waiting = new Map(); let id = 0;
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const r = JSON.parse(l); waiting.get(r.id)(r); waiting.delete(r.id); } });
  const send = (req) => new Promise((res) => { req.id = ++id; waiting.set(req.id, res); p.stdin.write(JSON.stringify(req) + '\n'); });
  return { send, kill: () => p.kill() };
}
async function desktop(specs, warm, size) {
  const ws = Array.from({ length: size }, desktopWorker);
  const ping = await ws[0].send({ op: 'ping' });
  const runAll = async (list) => { const chunks = []; for (let i = 0; i < list.length; i += 8) chunks.push(list.slice(i, i + 8)); let k = 0; const out = [];
    await Promise.all(ws.map(async (w) => { while (k < chunks.length) { const c = chunks[k++]; const r = await w.send({ op: 'battles', battles: c }); out.push(...r.results); } })); return out; };
  await runAll(warm);
  const t = Date.now(); const r = await runAll(specs); const s = (Date.now() - t) / 1000;
  ws.forEach((w) => w.kill());
  return { battles: specs.length, workers: size, seconds: +s.toFixed(2), battles_per_second: +(specs.length / s).toFixed(2), errors: r.filter((x) => x.error).length, version: ping.version };
}
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto(BASE + '/#/data', { waitUntil: 'commit', timeout: 400000 }); await p.waitForTimeout(1500);
  const specs = await p.evaluate(async (n) => { const h = await import('/src/optimizer/test/browserHarness.js'); return (await h.perf(8, 1)).specs.length && (await h.perf(n, 1)).specs; }, N);
  const out = [];
  for (const size of SIZES) {
    const br = await p.evaluate(async ([n, sz]) => { const h = await import('/src/optimizer/test/browserHarness.js'); const r = await h.perf(n, sz); delete r.specs; return r; }, [N, size]);
    const dk = await desktop(specs, specs.slice(0, size * 4).map((s, i) => ({ ...s, seed: 90000 + i })), size);
    out.push({ workers: size, browser: br.battles_per_second, desktop: dk.battles_per_second, browser_errors: br.errors, desktop_errors: dk.errors });
    console.log(JSON.stringify({ browser: br, desktop: dk }));
  }
  console.log('SUMMARY', JSON.stringify(out), 'load', os.loadavg().map((x) => x.toFixed(2)).join(' '));
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
