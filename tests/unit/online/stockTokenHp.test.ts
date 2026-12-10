import { describe, expect, it } from 'vitest';
import { stockTokenHpApi } from '../../../src/connect/stockTokenHp';

describe('stock Atlas token conditions', () => {
  it('sets a valued condition and clears it without disturbing another one', () => {
    const hero = {
      id: 'hero', conditions: ['pathfinder2e-drained', 'pathfinder2e-dying'],
      conditionValues: { 'pathfinder2e-drained': 2, 'pathfinder2e-dying': 1 },
    };
    const state = {
      mapLoaded: true, isMapLoading: false, objects: { tokens: { hero } },
      updateToken: (_id: string, changes: Record<string, unknown>) => Object.assign(hero, changes),
    };
    const api = stockTokenHpApi(() => ({ atlasStore: { getState: () => state } }));
    expect(api.setCondition?.('v1', 'hero', 'dying', 3)).toBe(true);
    expect(hero.conditionValues['pathfinder2e-dying']).toBe(3);
    expect(hero.conditions.filter((id) => id === 'pathfinder2e-dying')).toHaveLength(1);
    expect(api.setCondition?.('v1', 'hero', 'drained', 0)).toBe(true);
    expect(hero.conditions).toEqual(['pathfinder2e-dying']);
    expect(hero.conditionValues).not.toHaveProperty('pathfinder2e-drained');
    expect(api.setCondition?.('v1', 'hero', 'dying', 100)).toBe(false);
  });
});
