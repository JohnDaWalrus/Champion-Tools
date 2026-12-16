// @vitest-environment jsdom
// Port of battle-coach/frontend/src/test/app.test.tsx. The desktop stubbed fetch('/api/...'); the browser build has no
// HTTP backend, so the same checks stub the virtual backend (api.*) instead.
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AnalysisResult, BattleState, MonState } from '../types';
import { Results } from '../components/Analysis';
import { Battlefield } from '../components/Battlefield';
import { HpBar, Sprite, Unavailable } from '../components/ui';
import { BeliefPanel } from '../components/BeliefPanel';
import { applyOpsLocal } from '../lib/ops';
import { effectiveness, spriteId, effClass, pct } from '../lib/util';
import CoachApp, { ErrorBoundary } from '../CoachApp';
import { api, ApiError } from '../api';

const mon = (species: string, extra: Partial<MonState> = {}): MonState => ({
  set: { species, item: 'Sitrus Berry', ability: 'Intimidate', nature: 'Careful', sp: { hp: 32, atk: 0, def: 0, spa: 0, spd: 32, spe: 0 }, moves: ['Fake Out', 'Flare Blitz', 'Parting Shot', 'Protect'] },
  hp: null, hpPercent: 100, status: '', boosts: {}, volatiles: {}, pp: null, fainted: false, activeTurns: 1, isMega: false, ...extra,
});
const state = (): BattleState => ({
  version: 1, regulationId: 'champions-vgc-2026-regmd', gameType: 'doubles', turn: 3,
  field: { weather: 'rain', weatherTurns: 2, terrain: null, terrainTurns: null, trickRoomTurns: 0, gravityTurns: 0 },
  sides: [
    { id: 'p1', name: 'Me', pokemon: [mon('Incineroar', { hp: 101, maxHp: 202 }), mon('Garchomp'), mon('Sinistcha'), mon('Kingambit')], active: [0, 1], conditions: { tailwind: 2 }, megaUsed: false },
    { id: 'p2', name: 'Opp', pokemon: [mon('Gholdengo', { hpPercent: 40, status: 'brn' }), mon('Rotom-Wash'), mon('Dragonite'), mon('Pelipper', { fainted: true, hpPercent: 0 })], active: [0, 1], conditions: {}, megaUsed: false },
  ],
});

const summary = (wins: number, n: number, extra: any = {}) => ({ simulations: n, completed: n, wins, ties: 0, losses: n - wins, truncated: 0, heuristicMean: null, errors: 0, errorMessages: [], winRate: wins / n, ci95: { low: wins / n - 0.1, high: wins / n + 0.1, conf: 0.95 }, firstTurn: { samples: n, expectedFoeDamagePct: 80, koProbability: 0.5, expectedOwnHpPct: 90, ownFaintProbability: 0.1 }, likelyReplies: [], ...extra });
const result = (): AnalysisResult => ({
  jobId: 'j', status: 'completed', stopReason: null, elapsedMs: 1234, totalSimulations: 200, settings: { opponentModels: ['balanced'], playerPolicy: 'balanced', baseSeed: 42 },
  searchLevelRequested: 2, depthEvaluated: 'full battles', kind: 'monte-carlo', hypotheses: [{ label: 'h', weight: 1 }], legalActionCount: 54,
  candidates: [
    { key: 'a', label: 'Fake Out → foe A + Rock Slide', slots: [], oneTurnHeuristic: 0.7, droppedByRacingAfter: null, primary: summary(80, 100), modelSpread: null, adversarial: null, vsLeader: null, explanation: 'Won 80.0% of 100 completed simulated battles' },
    { key: 'b', label: 'Protect + Earthquake', slots: [], oneTurnHeuristic: 0.6, droppedByRacingAfter: null, primary: summary(55, 100, { truncated: 0 }), modelSpread: null, adversarial: null, vsLeader: { diff: -0.25, ci95: { low: -0.35, high: -0.15, conf: 0.95 }, n: 100, distinguishable: true }, explanation: 'x' },
  ],
  screenedOut: [{ key: 'c', label: 'Parting Shot + Dragon Claw → foe B', oneTurnHeuristic: 0.2 }],
  warnings: ['3 rollouts hit the 40-turn cap; they are scored by a heuristic and NOT counted as wins or losses.'], unsupportedState: ['Illusion disguises'], adversarial: null, engine: {},
  beliefModel: { type: 'belief' },
});

describe('utilities', () => {
  it('computes type effectiveness incl. immunities and dual types', () => {
    expect(effectiveness('Fire', ['Dark', 'Steel'])).toBe(2);
    expect(effectiveness('Ground', ['Steel', 'Ghost'])).toBe(2);
    expect(effectiveness('Electric', ['Ground'])).toBe(0);
    expect(effectiveness('Ice', ['Dragon', 'Ground'])).toBe(4);
    expect(effectiveness('Fighting', ['Ghost'])).toBe(0);
    expect(effectiveness('Water', ['Water', 'Grass'])).toBe(0.25);
    expect(effClass(4)).toContain('fuchsia'); expect(effClass(0.5)).toContain('orange');
  });
  it('builds Showdown sprite ids', () => {
    expect(spriteId('Rotom-Wash')).toBe('rotom-wash');
    expect(spriteId('Charizard-Mega-Y')).toBe('charizard-megay');
    expect(spriteId('Incineroar')).toBe('incineroar');
    expect(pct(0.1234)).toBe('12.3%'); expect(pct(null)).toBe('n/a');
  });
  it('applies What-If ops to a copy, never mutating the original', () => {
    const s = state();
    const next = applyOpsLocal(s, [{ target: 'field', field: 'weather', value: null }, { target: 'mon', side: 1, mon: 0, field: 'hpPercent', value: 0 }, { target: 'side', side: 0, field: 'active', value: [2, 1] }]);
    expect(s.field.weather).toBe('rain');
    expect(next.field.weather).toBeNull(); expect(next.field.weatherTurns).toBeNull();
    expect(next.sides[1].pokemon[0].fainted).toBe(true);
    expect(next.sides[0].pokemon[2].activeTurns).toBe(0);
  });
});

describe('components', () => {
  it('HpBar exposes an accessible meter', () => {
    render(<HpBar percent={42.5} hp={85} maxHp={200} />);
    const m = screen.getByRole('meter');
    expect(m).toHaveAttribute('aria-valuenow', '42.5');
    expect(screen.getByText('85/200')).toBeInTheDocument();
  });
  it('Sprite falls back through sources then to a placeholder', () => {
    render(<Sprite species="Wiglett" />);
    const img = screen.getByRole('img');
    expect(img.getAttribute('src')).toContain('/sprites/gen5/wiglett.png');
    fireEvent.error(img); fireEvent.error(screen.getByRole('img')); fireEvent.error(screen.getByRole('img'));
    expect(screen.getByRole('img', { name: /sprite unavailable/ })).toBeInTheDocument();
  });
  it('Unavailable marks missing features explicitly', () => {
    render(<Unavailable feature="MCTS" reason="not implemented" />);
    expect(screen.getByRole('note')).toHaveTextContent('Unavailable');
  });
  it('Battlefield renders actives, field and side conditions; editing emits ops', async () => {
    const onOps = vi.fn();
    render(<Battlefield state={state()} onOps={onOps} />);
    expect(screen.getByText('TURN 3')).toBeInTheDocument();
    expect(screen.getByText('rain (2)')).toBeInTheDocument();
    expect(screen.getByText('Mine: Tailwind 2')).toBeInTheDocument();
    expect(screen.getByText('BRN')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Foe A.*Gholdengo/ }));
    const editor = screen.getByLabelText('Edit Gholdengo');
    await userEvent.selectOptions(within(editor).getByLabelText('atk stage'), '2');
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'mon', side: 1, mon: 0, field: 'boost.atk', value: 2 }]);
    await userEvent.click(screen.getByRole('button', { name: 'Edit field' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Trick Room turns' }), '4');
    expect(onOps).toHaveBeenLastCalledWith([{ target: 'field', field: 'trickRoomTurns', value: 4 }]);
  });
  it('Results show ranking with sims, CIs, model, warnings and screened-out actions', async () => {
    const onPick = vi.fn();
    render(<Results result={result()} onPick={onPick} />);
    const rows = screen.getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Fake Out → foe A + Rock Slide');
    expect(rows[1]).toHaveTextContent('80.0%');
    expect(rows[1]).toHaveTextContent('100/100 completed');
    expect(rows[2]).toHaveTextContent('significantly worse than #1');
    expect(screen.getByText('200 sims run')).toBeInTheDocument();
    expect(screen.getByText(/belief model · 1 opponent hypotheses/)).toBeInTheDocument();
    expect(screen.getByText(/NOT counted as wins/)).toBeInTheDocument();
    expect(screen.getByText(/1 actions screened out/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Use' })[0]);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: 'a' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Why' })[0]);
    expect(screen.getByText(/Won 80.0% of 100 completed/)).toBeInTheDocument();
  });
  it('Level 1 results are labelled as heuristic, not win probability', () => {
    const r = result(); r.kind = 'one-turn-heuristic';
    render(<Results result={r} />);
    expect(screen.getByText(/NOT win probabilities/)).toBeInTheDocument();
  });
  it('BeliefPanel shows CONFIRMED / INFERRED / UNKNOWN and the usage source', () => {
    render(<BeliefPanel beliefs={{
      usage: { available: true, file: 'gen9championsvgc2026regmc-1500.json', month: '2026-11', isFallback: true, fallbackNote: 'using previous regulation', sourceUrl: 'https://x' },
      metaMoves: {},
      pokemon: [{ index: 0, species: 'Gholdengo', source: 'smogon-usage', notes: ['independence'], usage: 30, candidateCount: 2, marginals: {}, candidates: [],
        panel: [{ field: 'Item', status: 'INFERRED', value: 'Life Orb', p: 0.6 }, { field: 'Move', status: 'CONFIRMED', value: 'Make It Rain' }, { field: 'Ability', status: 'UNKNOWN', value: null }] }],
    }} />);
    expect(screen.getByText('CONFIRMED')).toBeInTheDocument();
    expect(screen.getByText('INFERRED')).toBeInTheDocument();
    expect(screen.getByText('UNKNOWN')).toBeInTheDocument();
    expect(screen.getByText(/using previous regulation/)).toBeInTheDocument();
  });
});

describe('app shell', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(api, 'health').mockResolvedValue({ ok: true, simService: { ok: true } } as any);
    vi.spyOn(api, 'battles').mockResolvedValue([]);
    vi.spyOn(api, 'regulations').mockResolvedValue({ default: 'r', regulations: [] } as any);
    window.location.hash = '#/coach';
  });
  it('renders navigation and the battle list under #/coach, nothing for other tabs', async () => {
    const { unmount } = render(<CoachApp active />);
    expect(screen.getByRole('navigation', { name: 'Battle Coach' })).toBeInTheDocument();
    for (const l of ['Battle', 'Live']) expect(screen.getByRole('link', { name: l })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /More tools/ }));
    for (const l of ['Import Replay', 'Damage Calc', 'Team Builder', 'What-If', 'History', 'Settings']) expect(screen.getByRole('link', { name: l })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/No battles yet/)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('simulator ready (in browser)')).toBeInTheDocument());
    unmount();
    window.location.hash = '#/optimizer';
    const r2 = render(<CoachApp active={false} />);
    expect(r2.container.textContent).toBe('');
    r2.unmount();
  });
});

describe('api client', () => {
  it('turns backend error details into readable errors', async () => {
    vi.restoreAllMocks();
    await expect(api.battle(424242)).rejects.toThrow('Battle not found');
    await expect(api.battle(424242)).rejects.toBeInstanceOf(ApiError);
  });
});

describe('error boundary', () => {
  it('contains a page crash instead of blanking the app', async () => {
    const Boom = () => { throw new Error('kaboom'); };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('kaboom');
    spy.mockRestore();
  });
});
