import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';

const REG = 'champions-vgc-2026-regmd';
const TEAM = `Incineroar @ Safety Goggles
Ability: Intimidate
Level: 50
Adamant Nature
- Fake Out
- Flare Blitz
- Parting Shot
- Darkest Lariat

Garchomp @ Covert Cloak
Ability: Rough Skin
Level: 50
Jolly Nature
- Earthquake
- Dragon Claw
- Rock Slide
- Protect
`;
beforeAll(async () => { await installNodeSim(); await resetDb(); }, 120000);
afterAll(async () => { await shutdownNodeSim(); });

describe('Coach: items not in Champions', () => {
  it('your team: swaps them for a legal item and still imports', async () => {
    const r: any = await api.parseTeam(TEAM, REG, { fillDefaults: true });
    console.log(r.warnings, r.sets.map((s: any) => s.species + '@' + s.item), r.validation?.perSet?.map((p: any) => p.errors), r.validation?.teamErrors);
    expect(r.sets[0].item).not.toBe('Safety Goggles');
    expect(r.sets[1].item).not.toBe('Covert Cloak');
    expect(r.sets[0].item).not.toBe(r.sets[1].item);
    expect(r.sets[1].item).not.toMatch(/Choice|Assault Vest/); // Garchomp has Protect
    expect(r.warnings.some((w: string) => /Safety Goggles isn't in/.test(w))).toBe(true);
    expect(r.validation.perSet.every((p: any) => !p.errors.length)).toBe(true);
  }, 120000);
  it('opponent: clears them so the coach guesses', async () => {
    const r: any = await api.parseTeam(TEAM, REG);
    expect(r.sets[0].item).toBe('');
    expect(r.warnings.some((w: string) => /guess their item/.test(w))).toBe(true);
  }, 120000);
});
