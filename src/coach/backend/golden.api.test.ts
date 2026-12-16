// Golden test: the same scripted API calls were run against the DESKTOP coach (FastAPI + Node sim-service) by
// tools/coach/golden/record_api.py; here they run through the browser virtual backend and must match.
// Exact equality for everything deterministic; floats within 1e-9; only volatile fields (timestamps) are ignored.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { api, ApiError } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';
import { sim } from './simClient';

const root = path.resolve(__dirname, '../../..');
const spec = JSON.parse(fs.readFileSync(path.join(root, 'tools/coach/golden/api-steps.json'), 'utf8'));
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__/golden-api.json'), 'utf8'));
const TEXTS: Record<string, string> = {
  team1: fs.readFileSync(path.join(__dirname, '../sim/test/teams/team1.txt'), 'utf8'),
  team2: fs.readFileSync(path.join(__dirname, '../sim/test/teams/team2.txt'), 'utf8'),
  replay_ots: fs.readFileSync(path.join(__dirname, '__fixtures__/replay_vgc_regmd_ots.log'), 'utf8'),
  replay_plain: fs.readFileSync(path.join(__dirname, '__fixtures__/replay_vgc_regmd_plain.log'), 'utf8'),
};

import { diff, setAllow, goldenDiff, fullRecording } from '../test/goldenDiff';

function getPath(obj: any, ref: string) { for (const p of ref.split('.').slice(1)) obj = Array.isArray(obj) ? obj[Number(p)] : obj?.[p]; return obj; }
function resolve(v: any, res: Record<string, any>): any {
  if (Array.isArray(v)) return v.map((x) => resolve(x, res));
  if (v && typeof v === 'object') {
    if ('$ref' in v) return structuredClone(getPath(res[v.$ref.split('.')[0]], v.$ref));
    if ('$text' in v) return TEXTS[v.$text];
    if ('$merge' in v) return Object.assign({}, ...v.$merge.map((x: any) => resolve(x, res)));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, res)]));
  }
  return v;
}

const CALL: Record<string, (a: any[]) => Promise<any>> = {
  parseTeam: (a) => api.parseTeam(a[0], a[1]), exportTeam: (a) => api.exportTeam(a[0]), validateTeam: (a) => api.validateTeam(a[0], a[1]),
  fillTeam: (a) => api.fillTeam(a[0], a[1]), usage: (a) => api.usage(a[0]), usageSources: (a) => api.usageSources(a[0]), usageTop: (a) => api.usageTop(a[0]),
  saveTeam: (a) => api.saveTeam(a[0]), createBattle: (a) => api.createBattle(a[0]), battle: (a) => api.battle(a[0]), inspect: (a) => api.inspect(a[0]),
  beliefs: (a) => api.beliefs(a[0]), patchState: (a) => api.patchState(a[0], a[1]), reveal: (a) => api.reveal(a[0], a[1]),
  recordTurn: (a) => api.recordTurn(a[0], a[1]), editTurn: (a) => api.editTurn(a[0], a[1], a[2]), undo: (a) => api.undo(a[0]), redo: (a) => api.redo(a[0]),
  stateAt: (a) => api.stateAt(a[0], a[1]), exportBattle: (a) => api.exportBattle(a[0]), importBattle: (a) => api.importBattle(a[0]),
  beliefsFor: (a) => api.beliefsFor(a[0], a[1]), scenarioInspect: (a) => api.scenarioInspect(a[0]), scenarioTurn: (a) => api.scenarioTurn(a[0]),
  damage: (a) => api.damage(a[0]), damageCandidates: (a) => api.damageCandidates(a[0]), replayPreview: (a) => api.replayPreview(a[0]), replayImport: (a) => api.replayImport(a[0]),
};

// Intentional, documented differences of the browser build (everything else must match exactly):
//  - Smogon usage cannot be refreshed from a web page (no CORS on www.smogon.com) -> refreshable false + refreshNote
//  - the desktop's KeyError handler strips the closing quote of "Unknown regulation 'x'"; the web message keeps it
const EXPECTED: Record<string, (p: string, a: any, b: any) => boolean> = {
  usageSrc: (p) => /^\$\.sources\[\d+\]\.(refreshable|refreshNote)$/.test(p),
  bBadReg: (p, a, b) => p === '$.detail' && b === a + "'",
};
describe('virtual backend matches the desktop backend (golden API transcript)', () => {
  const res: Record<string, any> = {};
  // The desktop recording predates the Dec 2026 fix that maps Showdown Pokémon back to state indices by species
  // (Showdown swaps positions on every switch, so the old position mapping mislabelled HP/faints after a switch).
  // It also predates the fix that stops p2 answering the NEXT turn after p1's end-of-turn replacement (scenarioTurn
  // then reported p2's next-turn move as its choice, or rejected a legal one). The transcript is compared with both old
  // behaviours switched on; the fixes themselves are covered in replacement.test.ts.
  beforeAll(async () => { await installNodeSim({ pool: false }); await resetDb(); await sim().post('/test/legacy-index', { on: true }); }, 120000);
  afterAll(async () => { await sim().post('/test/legacy-index', { on: false }).catch(() => {}); await shutdownNodeSim(); });
  for (const step of spec.steps) {
    const g = golden.steps.find((s: any) => s.id === step.id);
    it(`${step.id} (${step.op})`, async () => {
      expect(g, 'golden step recorded').toBeTruthy();
      const args = resolve(step.args, res);
      let status = 200; let data: any;
      try { data = JSON.parse(JSON.stringify(await CALL[step.op](args))); } catch (e: any) {
        if (!(e instanceof ApiError)) throw e;
        status = e.status; data = { detail: e.detail };
      }
      res[step.id] = data;
      expect(status).toBe(g.status);
      setAllow(EXPECTED[step.id] || null);
      const d = (step.id in EXPECTED) ? diff(g.response, data) : goldenDiff(g.response, data, { full: () => fullRecording('golden-api.json')?.steps.find((x: any) => x.id === step.id)?.response });
      setAllow(null);
      expect(d, d.join('\n')).toEqual([]);
    }, 120000);
  }
});
