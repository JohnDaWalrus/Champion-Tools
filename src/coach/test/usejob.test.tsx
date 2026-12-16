// @vitest-environment jsdom
// Regression (Dec 2026): after "Save → next turn" the guided Coach kept showing the previous turn's "Do this" card,
// relabelled with the new turn number, because useJob(null) kept the last result.
import { describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../api', () => ({
  api: { job: vi.fn(async () => ({ result: null })) },
  subscribeJob: (_id: string, on: (ev: any) => void) => { setTimeout(() => { on({ type: 'result', result: { turn: 1 } }); on({ type: 'done' }); }, 0); return () => {}; },
}));

describe('useJob', () => {
  it('drops the old answer when the new turn has no analysis yet', async () => {
    const { useJob } = await import('../components/Analysis');
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => useJob(id), { initialProps: { id: 'job-turn-1' as string | null } });
    await act(async () => { await new Promise(r => setTimeout(r, 10)); });
    expect(result.current.result).toEqual({ turn: 1 });
    rerender({ id: null });
    await act(async () => {});
    expect(result.current.result).toBeNull();
    expect(result.current.running).toBe(false);
  });
});
