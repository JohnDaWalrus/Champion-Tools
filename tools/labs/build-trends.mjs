// Builds public/data/trends/regmd-daily.json: day-by-day Reg M-D team counts from public Showdown replays.
// Usage: npx vite-node tools/labs/build-trends.mjs [firstDay] [perDay]
import fs from 'node:fs';
import { sampleDay, dayOf, addDays, TRENDS_FORMAT } from '/src/optimizer/lib/scout.js';
const first = process.argv[2] || '2026-12-02'; const perDay = Number(process.argv[3] || 80);
const out = 'public/data/trends/regmd-daily.json';
const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { days: [] };
const have = new Map(prev.days.filter((d) => d.complete).map((d) => [d.day, d]));
const today = dayOf(Date.now() / 1000);
const days = [];
for (let d = first; d < today; d = addDays(d, 1)) {
  if (have.has(d)) { days.push(have.get(d)); continue; }
  const r = await sampleDay(d, { perDay });
  const { ids, ...rest } = r;
  console.log(d, r.replays, 'replays', r.teams, 'teams');
  if (r.replays) days.push(rest);
}
fs.writeFileSync(out + '.tmp', JSON.stringify({ format: TRENDS_FORMAT, built_at: new Date().toISOString(), source: 'public Pokémon Showdown replays (replay.pokemonshowdown.com), rated games only, sampled across each day (US Eastern)', per_day: perDay, days }));
fs.renameSync(out + '.tmp', out);
console.log('wrote', out, days.length, 'days');
