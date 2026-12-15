// @vitest-environment jsdom
// Port of battle-coach/frontend/src/test/v2.test.tsx (fetch stubs replaced by virtual-backend stubs).
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { BattleState, MonState, Scenarios, ScenarioCell } from '../types';
import { ScenarioCards, MctsSummary } from '../components/Scenarios';
import { MidBattleEditor } from '../components/Battlefield';
import { ReplayImport } from '../pages/ReplayImport';
import { applyOpsLocal } from '../lib/ops';
import { api } from '../api';

const cell = (w: number, extra: Partial<ScenarioCell> = {}): ScenarioCell => ({ winRate: w, ci95: { low: w - 0.1, high: w + 0.1, conf: 0.95 }, completed: 20, simulations: 20, truncated: 0, afterTurn: { samples: 20, expectedFoeDamagePct: 90, koProbability: 0.4, expectedOwnHpPct: 70, ownFaintProbability: 0.1 }, source: 'forced', ...extra });
const card = (key: string, label: string, exp: number, worst: number) => ({
  key, label, expected: cell(exp),
  opponent: { likely: cell(exp, { replyLabel: 'Make It Rain + Hydro Pump → foe A', share: 0.9 }), strongest: cell(worst + 0.1, { replyLabel: 'Shadow Ball → foe B + Protect' }), weakest: cell(0.95, { replyLabel: 'Protect + Protect' }), repliesTested: 3 },
  luck: { best: cell(0.9, { forcedRolls: { rollouts: 20, forced: { accuracy: 20, crit: 10 }, unforced: 3 } }), worst: cell(worst, { forcedRolls: { rollouts: 20, forced: { damageRoll: 20 }, unforced: 3 } }) },
  combinedWorst: cell(worst - 0.05, { replyLabel: 'Shadow Ball → foe B + Protect' }), worstFound: worst - 0.05, bestFound: 0.95,
});
const sc = (): Scenarios => ({
  cards: [card('a', 'Flare Blitz + Rock Slide', 0.79, 0.35), card('b', 'Protect + Earthquake', 0.6, 0.45)],
  highestWinRateKey: 'a', safestPlayKey: 'b', safestIsTop: false, repliesConsidered: [], rolloutsPerScenario: 20,
  notes: ['Worst case = the worst case FOUND among the tested opponent replies and forced bad luck, not a guaranteed floor.'],
});

describe('best / expected / worst case', () => {
  it('shows a card per action with named replies, forced luck and a safest play next to the highest win %', () => {
    render(<ScenarioCards sc={sc()} />);
    expect(screen.getAllByTestId('scenario-card')).toHaveLength(2);
    expect(screen.getAllByText('Shadow Ball → foe B + Protect').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/forced: hit\/miss, crits/).length).toBe(2);
    expect(screen.getByText(/Safest play \(best worst case\)/)).toBeInTheDocument();
    expect(screen.getAllByText('safest play').length).toBe(1);
    expect(screen.getByText(/not a guaranteed floor/)).toBeInTheDocument();
  });
  it('explains a best case below expected as sampling noise', () => {
    const s = sc(); s.cards[0].luck.best = cell(0.5);
    render(<ScenarioCards sc={s} />);
    expect(screen.getAllByTestId('noise-note')).toHaveLength(1);
  });
  it('says so when the top play is also the safest', () => {
    const s = sc(); s.safestPlayKey = 'a'; s.safestIsTop = true;
    render(<ScenarioCards sc={s} />);
    expect(screen.getByText(/It is also the safest play/)).toBeInTheDocument();
  });
  it('reports the tree-search depth actually reached', () => {
    render(<MctsSummary m={{ iterations: 600, completed: 600, truncated: 0, errors: 0, trees: 3, iterationsPerTree: 200, depthReached: { maxTreeDepthTurns: 3, avgIterationDepthTurns: 1.6, treeNodes: 700, depthLimitTurns: 3 }, root: [{ key: 'a', label: 'Flare Blitz', visits: 300, meanValue: 0.7 }], opponentRoot: [], note: 'n' }} />);
    expect(screen.getByText(/reached 3 turn\(s\) deep/)).toBeInTheDocument();
  });
});

const mon = (species: string, ability: string, moves: string[], extra: Partial<MonState> = {}): MonState => ({
  set: { species, item: '', ability, nature: 'Modest', sp: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 }, moves },
  hp: null, hpPercent: 100, status: '', boosts: {}, volatiles: {}, pp: null, fainted: false, activeTurns: 1, isMega: false, ...extra,
});
const st = (): BattleState => ({
  version: 1, regulationId: 'champions-vgc-2026-regmd', gameType: 'doubles', turn: 3,
  field: { weather: null, weatherTurns: null, terrain: null, terrainTurns: null, trickRoomTurns: 0, gravityTurns: 0 },
  sides: [
    { id: 'p1', name: 'Me', pokemon: [mon('Zoroark-Hisui', 'Illusion', ['Shadow Ball', 'Hyper Beam', 'Protect', 'Bitter Malice']), mon('Dragonite', 'Inner Focus', ['Outrage', 'Extreme Speed', 'Protect', 'Fly']), mon('Clefable', 'Magic Guard', ['Wish', 'Protect', 'Moonblast', 'Follow Me'])], active: [0, 1], conditions: {}, megaUsed: false },
    { id: 'p2', name: 'Opp', pokemon: [mon('Alakazam', 'Magic Guard', ['Future Sight', 'Psychic', 'Protect', 'Shadow Ball']), mon('Gholdengo', 'Good as Gold', ['Make It Rain', 'Shadow Ball', 'Nasty Plot', 'Protect'])], active: [0, 1], conditions: {}, megaUsed: false },
  ],
});

describe('mid-battle state editor', () => {
  it('offers only what the moves/ability allow and emits the right ops', () => {
    const onOps = vi.fn();
    const s = st();
    render(<MidBattleEditor state={s} side={0} index={1} mon={s.sides[0].pokemon[1]} onOps={onOps} />);
    fireEvent.change(screen.getByLabelText('Locked move'), { target: { value: 'Outrage|2' } });
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 0, mon: 1, field: 'volatile.lockedMove', value: { move: 'Outrage', turnsLeft: 2 } }]);
    fireEvent.change(screen.getByLabelText('Charging move'), { target: { value: 'Fly|2' } });
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 0, mon: 1, field: 'volatile.charging', value: { move: 'Fly', targetSlot: 2 } }]);
    fireEvent.change(screen.getByLabelText('Future attack'), { target: { value: 'Future Sight|1|0' } });
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'side', side: 0, field: 'slot.1.futureMove', value: { move: 'Future Sight', turnsLeft: 1, sourceIndex: 0 } }]);
    expect(screen.queryByLabelText('Illusion disguise')).toBeNull();
  });
  it('Illusion and recharge appear for Zoroark; local ops mirror stores them', () => {
    const onOps = vi.fn();
    const s = st();
    render(<MidBattleEditor state={s} side={0} index={0} mon={s.sides[0].pokemon[0]} onOps={onOps} />);
    fireEvent.change(screen.getByLabelText('Illusion disguise'), { target: { value: '2' } });
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 0, mon: 0, field: 'illusion', value: 2 }]);
    expect(screen.getByText('Must recharge this turn')).toBeInTheDocument();
    const s2 = applyOpsLocal(s, [{ target: 'mon', side: 0, mon: 0, field: 'illusion', value: 2 }, { target: 'side', side: 0, field: 'slot.0.wish', value: { hp: 80 } }]);
    expect((s2.sides[0].pokemon[0] as any).illusion).toBe(2);
    expect((s2.sides[0] as any).slotConditions[0].wish.hp).toBe(80);
    expect((s.sides[0] as any).slotConditions).toBeUndefined();
  });
});

describe('replay import page', () => {
  it('reads a replay, lets me pick my side and imports it', async () => {
    const calls: any[] = [];
    vi.spyOn(api, 'replayPreview').mockImplementation(async (body: any) => { calls.push(['/preview', body]); return { format: '[Gen 9 Champions] VGC 2026 Reg M-D', regulationId: 'champions-vgc-2026-regmd', regulationError: null, gametype: 'doubles', players: { p1: 'Alice', p2: 'John' }, ratings: {}, teams: { p1: ['Incineroar'], p2: ['Gholdengo'] }, teamSheets: { p1: true, p2: false }, turns: 9, winner: 'John' } as any; });
    vi.spyOn(api, 'replayImport').mockImplementation(async (body: any) => { calls.push(['/import', body]); return { id: 7, warnings: ['PP not reconstructed'] } as any; });
    vi.spyOn(api, 'capabilities').mockResolvedValue({ available: [], unavailable: [{ feature: 'Screenshot import', reason: 'not built' }] });
    render(<MemoryRouter><ReplayImport /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Replay URL'), { target: { value: 'https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-1' } });
    fireEvent.click(screen.getByText('Read replay'));
    expect(await screen.findByText(/I was John/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('radio').find(r => r.closest('label')?.textContent?.includes('I was John'))!);
    fireEvent.click(screen.getByText('Import as a battle'));
    expect(await screen.findByText('PP not reconstructed')).toBeInTheDocument();
    expect(calls[1][1]).toMatchObject({ url: 'https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-1', perspective: 'p2' });
    expect(screen.getByText(/Screenshot import/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
