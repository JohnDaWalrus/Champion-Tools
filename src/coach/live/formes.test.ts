import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { LiveBattle } from './protocol';
import { api, getRegulation } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';
const FX = join(__dirname, '__fixtures__');
describe('Live: in-battle formes (Mimikyu Disguise, Palafin Hero, Aegislash) from real Showdown logs', () => {
  beforeAll(async () => { await installNodeSim({ pool: false }); await resetDb(); }, 180000);
  afterAll(async () => { await shutdownNodeSim(); });
  for (const [file, reg] of [['formes-vgc-mimikyu.log', 'champions-vgc-2026-regmd'], ['formes-vgc-a.log', 'champions-vgc-2026-regmd'], ['formes-bss-mimikyu.log', 'champions-bss-regmd']]) for (const user of ['JohnB', 'Rival']) {
    it(file + ' as ' + user, async () => {
      const R = getRegulation(reg);
      const all = readFileSync(join(FX, file), 'utf8').split('\n');
      const pre = new LiveBattle('p', user); pre.feed(all.slice(0, all.findIndex(l => l === '|start')));
      const mySets = (await api.parseTeam(pre.preview[pre.mySide!].join(' / '), reg) as any).sets;
      const b = new LiveBattle('x', user); const errs: string[] = []; const formes = new Set<string>();
      for (const ln of all) { b.feed(ln); if (!ln.startsWith('|turn|')) continue;
        try { const r = await b.toCoachState(mySets, [], R as any, { guessSet: async (sp: string) => (await api.guessSet(sp, reg)).set });
          const i = await api.scenarioInspect(r.state); if (!i.ok) errs.push(`t${b.turn} not ok`);
          const sp = r.state.sides.flatMap(s => s.pokemon.map(m => m.set.species)).filter(s => /Busted|Blade|Hero|Hangry|Castform-/.test(s));
          if (sp.length) errs.push(`t${b.turn} species ${sp}`);
          for (const sd of r.state.sides) for (const m of sd.pokemon as any[]) if (m.forme) formes.add(m.forme);
        } catch (e: any) { errs.push(`t${b.turn}: ${e.message}`); } }
      expect(errs).toEqual([]);
      // the busted Disguise reaches the coach state (whoever owns Mimikyu, from either perspective)
      if (/mimikyu/.test(file)) expect([...formes]).toContain('Mimikyu-Busted');
      if (file === 'formes-vgc-a.log') expect([...formes]).toContain('Palafin-Hero');
    }, 300000);
  }
});
