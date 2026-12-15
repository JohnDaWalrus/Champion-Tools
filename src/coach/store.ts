import { create } from 'zustand';
import type { SharedTeam } from '../shared/teamBridge';

export interface AnalysisSettings {
  budget: 'quick' | 'standard' | 'deep' | 'custom';
  perAction?: number;
  level: 1 | 2 | 3;
  opponentModels: string[];
  playerPolicy: string;
  maxTurns: number;
  timeLimitMs?: number;
  useBeliefs: boolean;
  searchMode: 'mc' | 'mcts';
  scenarios: boolean;
}

interface CoachStore {
  battleId: number | null;
  setBattleId: (id: number | null) => void;
  analysis: AnalysisSettings;
  setAnalysis: (p: Partial<AnalysisSettings>) => void;
  activeJob: string | null;
  setActiveJob: (id: string | null) => void;
  /** last finished job per battle+cursor, so the recommendation panel survives navigation */
  lastJob: Record<string, string>;
  rememberJob: (key: string, job: string) => void;
  /** a team sent from the Optimizer tab, waiting to prefill New Battle as "my team" */
  incoming: SharedTeam | null;
  setIncoming: (t: SharedTeam | null) => void;
}

export const useCoach = create<CoachStore>((set) => ({
  battleId: null,
  setBattleId: (id) => set({ battleId: id }),
  analysis: { budget: 'quick', level: 2, opponentModels: ['balanced'], playerPolicy: 'balanced', maxTurns: 40, useBeliefs: true, searchMode: 'mc', scenarios: true },
  setAnalysis: (p) => set((s) => ({ analysis: { ...s.analysis, ...p } })),
  activeJob: null,
  setActiveJob: (id) => set({ activeJob: id }),
  lastJob: {},
  rememberJob: (key, job) => set((s) => ({ lastJob: { ...s.lastJob, [key]: job } })),
  incoming: null,
  setIncoming: (t) => set({ incoming: t }),
}));
