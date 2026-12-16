// @vitest-environment jsdom
// The simplified Coach screens: the "Do this" card in plain words, the quick field editor, the step flow.
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
afterEach(() => cleanup());
import type { AnalysisResult, BattleState, MonState } from '../types';
import { DoThisCard, plainSlots } from '../components/SimpleAnalysis';
import { QuickField } from '../components/QuickField';

const mon = (species: string, extra: Partial<MonState> = {}): MonState => ({
  set: { species, item: 'Sitrus Berry', ability: 'Intimidate', nature: 'Careful', sp: { hp: 32, atk: 0, def: 0, spa: 0, spd: 32, spe: 0 }, moves: ['Fake Out', 'Flare Blitz', 'Parting Shot', 'Protect'] },
  hp: null, hpPercent: 100, status: '', boosts: {}, volatiles: {}, pp: null, fainted: false, activeTurns: 1, isMega: false, ...extra,
});
const state = (): BattleState => ({
  version: 1, regulationId: 'champions-vgc-2026-regmd', gameType: 'doubles', turn: 3,
  field: { weather: null, weatherTurns: null, terrain: null, terrainTurns: null, trickRoomTurns: 0, gravityTurns: 0 },
  sides: [
    { id: 'p1', name: 'Me', pokemon: [mon('Incineroar'), mon('Garchomp'), mon('Sinistcha'), mon('Kingambit')], active: [0, 1], conditions: {}, megaUsed: false },
    { id: 'p2', name: 'Opp', pokemon: [mon('Gholdengo', { hpPercent: 40 }), mon('Rotom-Wash'), mon('Dragonite'), mon('Pelipper', { fainted: true, hpPercent: 0 })], active: [0, 1], conditions: {}, megaUsed: false },
  ],
} as any);
const summary = (wins: number, n: number) => ({ simulations: n, completed: n, wins, ties: 0, losses: n - wins, truncated: 0, heuristicMean: null, errors: 0, errorMessages: [], winRate: wins / n, ci95: { low: 0, high: 1, conf: 0.95 }, firstTurn: null, likelyReplies: [] });
const cand = (key: string, wins: number, slots: any[]) => ({ key, label: key, slots, oneTurnHeuristic: 0.5, droppedByRacingAfter: null, primary: summary(wins, 100), modelSpread: null, adversarial: null, vsLeader: null, explanation: '' });
const result = (): AnalysisResult => ({
  jobId: 'j', status: 'completed', stopReason: null, elapsedMs: 1000, totalSimulations: 300, settings: {}, searchLevelRequested: 2, depthEvaluated: 'full battles', kind: 'monte-carlo', hypotheses: [], legalActionCount: 30,
  candidates: [
    cand('a', 72, [{ kind: 'move', label: 'Fake Out → foe A', move: 'Fake Out', target: 1 }, { kind: 'move', label: 'Earthquake (Mega)', move: 'Earthquake', mega: true }]),
    cand('b', 60, [{ kind: 'move', label: 'Protect' }, { kind: 'switch', label: 'Switch → Kingambit' }]),
    cand('c', 51, [{ kind: 'move', label: 'Parting Shot → foe B' }, { kind: 'move', label: 'Dragon Claw → foe A' }]),
    cand('d', 40, [{ kind: 'pass', label: 'pass' }, { kind: 'move', label: 'Protect' }]),
  ],
  screenedOut: [], warnings: [], unsupportedState: [], adversarial: null, engine: {}, beliefModel: null,
  scenarios: { cards: [{ key: 'a', expected: { winRate: 0.72 }, luck: { best: { winRate: 0.9 }, worst: { winRate: 0.41 } }, worstFound: 0.41 }, { key: 'b', expected: { winRate: 0.6 }, luck: { best: null, worst: null }, worstFound: 0.55 }], safestPlayKey: 'b' },
} as any);

describe('Do this card', () => {
  it('names the Pokémon and targets in plain words', () => {
    const lines = plainSlots(result().candidates[0] as any, state());
    expect(lines).toEqual([{ who: 'Incineroar', what: 'Fake Out on their Gholdengo' }, { who: 'Garchomp', what: 'Mega Evolve, then Earthquake' }]);
    expect(plainSlots(result().candidates[1] as any, state())[1]).toEqual({ who: 'Garchomp', what: 'switch to Kingambit' });
  });
  it('shows the top play big with win %, two more options, luck row and the safest play', () => {
    const did = vi.fn();
    render(<DoThisCard result={result()} state={state()} onDid={did} />);
    const card = screen.getByTestId('do-this');
    expect(within(card).getByText('Do this · turn 3')).toBeInTheDocument();
    expect(screen.getByTestId('do-this-win')).toHaveTextContent('72%');
    expect(within(screen.getByTestId('case-row')).getByText('90%')).toBeInTheDocument();
    expect(within(screen.getByTestId('case-row')).getByText('41%')).toBeInTheDocument();
    expect(screen.getByTestId('safest')).toHaveTextContent(/Safest play: .*Incineroar Protect/);
    const others = within(screen.getByLabelText('Other options')).getAllByRole('button');
    expect(others).toHaveLength(2); // only the next two
    fireEvent.click(screen.getByRole('button', { name: /I did this/ }));
    expect(did).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }));
  });
  it('labels a one-turn heuristic as a score, not a win chance', () => {
    const r = { ...result(), kind: 'one-turn-heuristic', scenarios: null } as any;
    render(<DoThisCard result={r} state={state()} />);
    expect(screen.getByText(/not a win chance/)).toBeInTheDocument();
    expect(screen.queryByTestId('case-row')).toBeNull();
  });
});

describe('Quick field', () => {
  it('chips, status and swaps write the normal patch ops', () => {
    const onOps = vi.fn();
    render(<QuickField state={state()} onOps={onOps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rain' }));
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'field', field: 'weather', value: 'rain' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Trick Room' }));
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'field', field: 'trickRoomTurns', value: 4 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Their Tailwind' }));
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'side', side: 1, field: 'condition.tailwind', value: 3 }]);
    fireEvent.change(screen.getByLabelText('Their Gholdengo status'), { target: { value: 'par' } });
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 1, mon: 0, field: 'status', value: 'par' }]);
    // fainted Pelipper is not offered as a swap
    expect(screen.queryByRole('button', { name: /out for Pelipper/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Switch Rotom-Wash out for Dragonite' }));
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'side', side: 1, field: 'active', value: [0, 2] }]);
    const hp = screen.getByLabelText('Their Gholdengo HP');
    fireEvent.change(hp, { target: { value: '15' } }); fireEvent.pointerUp(hp);
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 1, mon: 0, field: 'hpPercent', value: 15 }]);
  });
});

import { MoveRows, spreadSet } from '../pages/DamageCalc';
describe('Damage calc rows', () => {
  const res = { defender: { hpPercent: 60 }, results: [
    { move: 'Make It Rain', type: 'Steel', category: 'Special', rolls: [80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95], minPct: 45.2, maxPct: 53.7, minDamage: 80, maxDamage: 95, ohkoChance: { nonCrit: 0, withCrit: 0 }, koLabel: '2HKO', koText: 'guaranteed 2HKO', descText: '252+ SpA Gholdengo Make It Rain vs. Kingambit: 80-95 (45.2 - 53.7%)', crossCheck: 'match', source: 'x', effectiveness: 0.5 },
    { move: 'Nasty Plot', category: 'Status', rolls: [], minPct: 0, maxPct: 0, ohkoChance: null, koLabel: '', crossCheck: 'unavailable', source: 'x' },
    { move: 'Weird', error: 'boom', rolls: [], minPct: 0, maxPct: 0, ohkoChance: null, koLabel: '', crossCheck: 'unavailable', source: 'x' },
  ] } as any;
  it('shows range, KO text, plain fallbacks and the full line + 16 rolls on tap', () => {
    let open: string | null = null;
    const { rerender } = render(<MoveRows res={res} open={open} setOpen={m => { open = m; }} testid="t" />);
    expect(screen.getByText('45.2–53.7%')).toBeInTheDocument();
    expect(screen.getByText('guaranteed 2HKO')).toBeInTheDocument();
    expect(screen.getByText('Status move')).toBeInTheDocument();
    expect(screen.getByText('Can’t calculate this one')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Make It Rain details' }));
    rerender(<MoveRows res={res} open={open} setOpen={() => {}} testid="t" />);
    expect(screen.getByText(/252\+ SpA Gholdengo Make It Rain/)).toBeInTheDocument();
    expect(screen.getByText(/Rolls: 80, 81/)).toBeInTheDocument();
    expect(screen.getByText('✔ Matches the battle simulator')).toBeInTheDocument();
  });
  it('spread presets stay within Champions Stat Point limits', () => {
    const base = { species: 'Garchomp', item: '', ability: 'Rough Skin', nature: 'Jolly', sp: { hp: 0, atk: 32, def: 0, spa: 0, spd: 2, spe: 32 }, moves: [] } as any;
    for (const k of ['offense', 'bulk'] as const) {
      const s = spreadSet(base, k); const t = Object.values(s.sp).reduce((a: number, b: any) => a + b, 0);
      expect(t).toBeLessThanOrEqual(66); expect(Math.max(...Object.values(s.sp) as number[])).toBeLessThanOrEqual(32);
    }
    expect(spreadSet(base, 'offense').nature).toBe('Adamant');
    expect(spreadSet(base, 'common')).toBe(base);
  });
});

