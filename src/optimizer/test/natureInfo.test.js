import { describe, expect, it } from 'vitest';
import { natureChangeText, natureEffect, natureImpact, natureWithEffect } from '../lib/natureInfo.js';

describe('nature effect text', () => {
  it('describes boosting and neutral natures', () => {
    expect(natureEffect('Timid')).toBe('+Speed, −Attack');
    expect(natureEffect('Hardy')).toBe('no stat change');
    expect(natureWithEffect('Modest')).toBe('Modest (+Sp. Atk, −Attack)');
    expect(natureWithEffect(null)).toBe('none');
  });
  it('explains a change in one line', () => {
    expect(natureChangeText('Modest', 'Timid')).toBe('Modest (+Sp. Atk, −Attack) → Timid (+Speed, −Attack) — trades Sp. Atk for Speed');
    expect(natureImpact('Jolly', 'Jolly')).toBe('same stats');
    expect(natureImpact('Serious', 'Jolly')).toBe('trades Sp. Atk for Speed');
  });
});
