// Shared API types (mirrors backend/sim-service JSON)
export type StatId = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';
export type SP = Record<StatId, number>;

export interface PokemonSet {
  species: string; name?: string; item: string; ability: string; nature: string;
  sp: SP; moves: string[]; gender?: string; shiny?: boolean; level?: number | null; teraType?: string | null; guessed?: boolean;
}

export interface Known { moves: string[]; item: boolean; ability: boolean; spread?: boolean }

export interface MonState {
  set: PokemonSet; teamIndex?: number; known?: Known;
  hp: number | null; maxHp?: number; hpPercent: number; status: string;
  boosts: Partial<Record<string, number>>; volatiles: Record<string, any>;
  pp: Record<string, number> | null; fainted: boolean; activeTurns: number; isMega: boolean;
  /** In-battle forme (e.g. "Mimikyu-Busted" = Disguise broken, "Palafin-Hero"); absent = base forme. */
  forme?: string | null;
  currentItem?: string; itemConsumed?: boolean; toxicCounter?: number; hpMode?: string;
}

export interface SideState {
  id: 'p1' | 'p2'; name: string; pokemon: MonState[]; active: (number | null)[];
  conditions: Record<string, number | boolean>; megaUsed: boolean;
}

export interface FieldState {
  weather: string | null; weatherTurns: number | null; terrain: string | null; terrainTurns: number | null;
  trickRoomTurns: number; gravityTurns: number;
}

export interface BattleState {
  version: number; regulationId: string; gameType: 'doubles' | 'singles'; turn: number;
  field: FieldState; sides: [SideState, SideState]; ended?: boolean; winner?: string | null;
}

export interface Regulation {
  id: string; name: string; gameType: 'doubles' | 'singles'; showdownFormat: string; bringSize: number; teamSize: number;
  statPoints: { perStatMax: number; totalMax: number }; mechanics: Record<string, boolean>; clauses: string[]; notes?: string;
}

export interface ActionSlot { kind: 'move' | 'switch' | 'pass'; move?: string; moveId?: string; target?: number; mega?: boolean; label: string; switchTo?: number }
export interface LegalAction { key: string; label: string; choice: string; slots: ActionSlot[] }

export interface Inspect {
  ok: boolean; p1Actions: LegalAction[]; p2Actions: LegalAction[]; state: BattleState;
  speeds: { side: string; position: number; species: string; speed: number; stat: number }[];
  unsupportedState: string[];
}

export interface CI { low: number; high: number; conf: number; note?: string }
export interface Summary {
  simulations: number; completed: number; wins: number; ties: number; losses: number; truncated: number;
  heuristicMean: number | null; errors: number; errorMessages: string[]; winRate: number | null; ci95: CI | null; ciAdjusted?: CI | null;
  avgTurns?: number | null;
  firstTurn?: { samples: number; expectedFoeDamagePct: number; koProbability: number; expectedOwnHpPct: number; ownFaintProbability: number } | null;
  likelyReplies?: { key: string; label: string; share: number; n: number; winRateGivenReply: number | null; completed: number }[];
  worstObservedReply?: { key: string; label: string; winRateGivenReply: number; completed: number } | null;
}

export interface Candidate {
  key: string; label: string; slots: ActionSlot[]; oneTurnHeuristic: number | null; droppedByRacingAfter: number | null;
  primary: Summary; byModel?: Record<string, Summary>; modelSpread: { min: number; max: number } | null;
  adversarial: { worstCase: { replyLabel: string; winRate: number; completed: number } | null; rows: any[] } | null;
  vsLeader: { diff: number; ci95: CI; n: number; distinguishable: boolean } | null; explanation: string;
  scenario?: ScenarioCard | null; treeVisits?: number; treeMeanValue?: number | null;
}

export interface AfterTurn { samples: number; expectedFoeDamagePct: number; koProbability: number; expectedOwnHpPct: number; ownFaintProbability: number }
export interface ScenarioCell {
  winRate: number | null; ci95: CI | null; completed: number; simulations: number; truncated: number; afterTurn: AfterTurn | null;
  source?: string; replyKey?: string; replyLabel?: string | null; share?: number; note?: string;
  forcedRolls?: { rollouts: number; forced: Record<string, number>; unforced: number } | null;
}
export interface ScenarioCard {
  key: string; label: string; expected: ScenarioCell | null;
  opponent: { likely: ScenarioCell | null; strongest: ScenarioCell | null; weakest: ScenarioCell | null; repliesTested: number };
  luck: { best: ScenarioCell | null; worst: ScenarioCell | null };
  combinedWorst: ScenarioCell | null; worstFound: number | null; bestFound: number | null;
}
export interface Scenarios {
  cards: ScenarioCard[]; highestWinRateKey: string | null; safestPlayKey: string | null; safestIsTop: boolean;
  repliesConsidered: { key: string; label: string; share: number }[]; rolloutsPerScenario: number; notes: string[];
}
export interface MctsInfo {
  iterations: number; completed: number; truncated: number; errors: number; errorMessages?: string[]; trees: number; iterationsPerTree: number;
  depthReached: { maxTreeDepthTurns: number; avgIterationDepthTurns: number; treeNodes: number; depthLimitTurns: number };
  root: { key: string; label: string; visits: number; meanValue: number | null }[];
  opponentRoot: { key: string; label: string; visits: number; meanValueForOpponent: number | null }[]; note: string;
}

export interface AnalysisResult {
  jobId: string; status: 'completed' | 'partial' | 'cancelled'; stopReason: string | null; elapsedMs: number; totalSimulations: number;
  settings: Record<string, any>; searchLevelRequested: number; depthEvaluated: string; kind: string;
  hypotheses: { label: string; weight: number }[]; legalActionCount: number; candidates: Candidate[];
  screenedOut: { key: string; label: string; oneTurnHeuristic: number | null; treeVisits?: number }[]; warnings: string[]; unsupportedState: string[];
  adversarial: any; engine: Record<string, string>; beliefModel?: any; workerErrors?: number;
  scenarios?: Scenarios | null; mcts?: MctsInfo | null; searchMode?: 'mc' | 'mcts';
  positionScore?: { kind: 'learned' | 'heuristic'; label: string; usedFor: string; validation?: any };
}

export interface Session {
  id: number; name: string; regulationId: string; cursor: number; turnCount: number; status: string; outcome: string | null;
  createdAt: string; updatedAt: string | null; state: BattleState; canUndo: boolean; canRedo: boolean;
  turns: { index: number; chosenActionKey: string | null; chosenActionLabel: string | null; analysisJobId: string | null; note: string; applied: boolean; events: any[] }[];
  turnInfo?: any[]; warnings?: string[]; myTeamId?: number | null; opponentTeamId?: number | null;
}

export interface PanelRow { field: string; status: 'CONFIRMED' | 'INFERRED' | 'UNKNOWN'; value: any; p?: number; alternatives?: { value: string; p: number }[] }
export interface BeliefMon {
  index: number; species: string; source: string; notes: string[]; usage: number | null;
  candidates: { set: PokemonSet; weight: number; label: string }[]; candidateCount: number;
  marginals: Record<string, { value: string; p: number }[]>; panel: PanelRow[];
}
export interface Beliefs { usage: UsageSummary; pokemon: BeliefMon[]; metaMoves: Record<string, Record<string, number>> }
export interface UsageSummary { available: boolean; reason?: string; sourceUrl?: string; month?: string; file?: string; battles?: number; isFallback?: boolean; fallbackNote?: string | null; fetchedAt?: string; bundledSnapshot?: boolean; speciesCount?: number;
  kind?: string; source?: string; replays?: number; teamSheets?: number; dateRange?: any; ratingCutoff?: any; spreadNote?: string }

export interface DamageEntry {
  move: string; type?: string; category?: string; error?: string; rolls: number[]; calcRolls?: number[]; showdownRolls?: number[];
  minPct: number; maxPct: number; minDamage?: number; maxDamage?: number; expectedPct?: number; defenderHp?: number;
  ohkoChance: { nonCrit: number; withCrit: number } | null; twoHitChance?: number | null; koLabel: string; calcKO?: string;
  crossCheck: 'match' | 'mismatch' | 'unavailable'; source: string; itemsAppliedByCoach?: string[]; warning?: string | null; effectiveness?: number; critRolls?: number[];
  // only with detail: true
  koText?: string; descText?: string; hpRange?: [number, number]; pctRange?: [string, string]; crit?: boolean; hits?: number;
}

export interface TeamRow { id: number; name: string; kind: string; regulationId: string; notes: string; sets: PokemonSet[]; updatedAt: string | null }
export interface ParseResponse { sets: PokemonSet[]; parseErrors: string[]; warnings: string[]; validation: { valid: boolean; perSet: { errors: string[]; stats?: any; species?: string }[]; teamErrors: string[] } | null; valid: boolean; regulationId: string; guessed?: boolean; guesses?: { species: string; pct: number; source: string }[] }
export interface SpeciesInfo { id: string; name: string; types: string[]; baseStats: SP; abilities: string[]; spriteId: string; megaFormes: any[] }
export interface MoveInfo { id: string; name: string; type: string; category: string; basePower: number; accuracy: number | null; priority: number; pp: number; target: string; shortDesc: string }

export interface ReplayPreview {
  format: string; regulationId: string | null; regulationError: string | null; gametype: string;
  players: { p1: string; p2: string }; ratings?: Record<string, number | null>; teams: { p1: string[]; p2: string[] };
  teamSheets: { p1: boolean; p2: boolean }; turns: number; winner: string | null; replayId?: string; url?: string;
}

export interface ReplacementOption {
  switchIn: number[]; slots: number[]; winRate: number | null; ci95: CI | null; completed: number; simulations: number; truncated: number; errors: number; error: string | null;
}
