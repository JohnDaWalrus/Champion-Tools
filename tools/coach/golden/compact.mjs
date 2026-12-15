#!/usr/bin/env node
// Turns the full desktop recordings (record_api.py / record_direct.py output, kept outside the repo) into the small
// committed fixtures: large outputs become {"$sha256","$bytes"} digests of their canonical form (src/coach/test/goldenCanon.js).
// Usage: node tools/coach/golden/compact.mjs <fullDir> <fixtureDir>
import fs from 'node:fs';
import path from 'node:path';
import { digest, canonJson } from '../../../src/coach/test/goldenCanon.js';
const [fullDir, outDir] = process.argv.slice(2);
const LIMIT = 1500;
const small = (x, opts) => (canonJson(x, opts).length <= LIMIT ? x : digest(x, opts));
const KEEP_FULL = new Set(['usageSrc', 'bBadReg']); // steps with documented differences are field-diffed

const api = JSON.parse(fs.readFileSync(path.join(fullDir, 'golden-api.json'), 'utf8'));
const apiOut = { recordedAt: api.recordedAt, note: 'Compacted by tools/coach/golden/compact.mjs', steps: api.steps.map((s) => ({ id: s.id, op: s.op, status: s.status, response: KEEP_FULL.has(s.id) ? s.response : small(s.response) })) };

const d = JSON.parse(fs.readFileSync(path.join(fullDir, 'golden-direct.json'), 'utf8'));
const dOut = {
  replayLogs: d.replayLogs, // inputs (filtered to the protocol lines the parser reads)
  parsedForUsage: digest(d.parsedForUsage),
  builtUsage: digest(d.builtUsage, { tieSort: true }),
  builtUsageWithPrev: digest(d.builtUsageWithPrev, { tieSort: true }),
  beliefCases: d.beliefCases.map((c) => ({ name: c.name, args: c.args, result: small(c.result), marginals: small(c.marginals), panel: small(c.panel) })),
  joint: { n24s1: digest(d.joint.n24s1), n10s77: digest(d.joint.n10s77) },
  metaMoves: d.metaMoves, stats: d.stats, evsp: d.evsp,
  pastes: d.pastes.map((p) => ({ text: p.text, parsed: small(p.parsed), export: p.export })),
};
for (const [f, o] of [['golden-api.json', apiOut], ['golden-direct.json', dOut]]) {
  const t = JSON.stringify(o); fs.writeFileSync(path.join(outDir, f), t); console.log(f, Buffer.byteLength(t), 'B');
}
