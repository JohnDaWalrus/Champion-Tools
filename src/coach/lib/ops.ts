import type { BattleState } from '../types';

export type Op =
  | { target: 'mon'; side: number; mon: number; field: string; value: any }
  | { target: 'side'; side: number; field: string; value: any }
  | { target: 'field'; field: string; value: any }
  | { target: 'turn'; value: number };

/** Local mirror of backend state_ops.apply_op (used for What-If scenarios that are never saved).
 *  The backend/simulator still validates the state when it is analysed or simulated. */
export function applyOpsLocal(state: BattleState, ops: Op[]): BattleState {
  const st: BattleState = JSON.parse(JSON.stringify(state));
  for (const op of ops) {
    if (op.target === 'turn') st.turn = op.value;
    else if (op.target === 'field') {
      (st.field as any)[op.field] = op.value;
      if (op.field === 'weather' && !op.value) st.field.weatherTurns = null;
      if (op.field === 'terrain' && !op.value) st.field.terrainTurns = null;
    } else if (op.target === 'side') {
      const sd = st.sides[op.side];
      if (op.field === 'active') {
        const old = sd.active;
        sd.active = op.value;
        (op.value as (number | null)[]).forEach((i, slot) => {
          if (i !== null && old[slot] !== i) { const m = sd.pokemon[i]; m.activeTurns = 0; m.boosts = {}; m.volatiles = {}; }
        });
      } else if (op.field === 'megaUsed') sd.megaUsed = !!op.value;
      else if (op.field.startsWith('condition.')) sd.conditions = { ...sd.conditions, [op.field.slice(10)]: op.value };
      else if (op.field.startsWith('slot.')) {
        const [, n, k] = op.field.split('.');
        const scs: any[] = (sd as any).slotConditions || [];
        while (scs.length < sd.active.length) scs.push({});
        if (op.value === null) delete scs[Number(n)][k]; else scs[Number(n)][k] = op.value;
        (sd as any).slotConditions = scs;
      }
    } else if (op.target === 'mon') {
      const m = st.sides[op.side].pokemon[op.mon];
      const f = op.field;
      if (f === 'hpPercent') { m.hpPercent = op.value; m.hp = null; m.fainted = op.value === 0; }
      else if (f === 'hp') { m.hp = op.value; if (op.value === 0) m.fainted = true; }
      else if (f.startsWith('boost.')) m.boosts = { ...m.boosts, [f.slice(6)]: op.value };
      else if (f.startsWith('volatile.')) {
        const k = f.slice(9); const v = { ...(m.volatiles || {}) };
        if (op.value === null || op.value === false || op.value === 0 || op.value === '') delete v[k]; else v[k] = op.value;
        m.volatiles = v;
      } else if (f.startsWith('pp.')) m.pp = { ...(m.pp || {}), [f.slice(3)]: op.value };
      else if (f === 'currentItem') { m.currentItem = op.value || ''; m.itemConsumed = !op.value; }
      else if (f === 'illusion') { if (op.value === null) delete (m as any).illusion; else (m as any).illusion = op.value; }
      else if (f === 'fainted') { m.fainted = !!op.value; if (op.value) { m.hp = 0; m.hpPercent = 0; } }
      else (m as any)[f] = op.value;
    }
  }
  return st;
}
