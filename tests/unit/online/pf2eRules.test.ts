import { describe, expect, it } from 'vitest';
import {
  affects, damageShare, dealt, flanks, offGuardByConditions, precisionApplies, precisionOf, saveModifier, saveRuleOf, strikeDamage, strikeTraits, isSnaggingStrike, snagHolds,
} from '../../../packages/atlas-host/src/sheets/pf2eRules';

describe('PF2e: a Strike\'s damage', () => {
  const rapier = strikeTraits('Dano perfurante. Corpo a corpo. Alcance: 5 ft. Acuidade, desarmar, mortal d8. Rapieira · 1 ação');
  it('reads the traits of a Golpe', () => {
    expect(rapier).toMatchObject({ finesse: true, agile: false, ranged: false, spell: false, deadly: 8 });
    expect(strikeTraits('À distância; incremento de distância 60 ft, mortal d10.')).toMatchObject({ ranged: true, deadly: 10 });
    expect(strikeTraits('Truque. À distância. Ataque de magia.')).toMatchObject({ spell: true });
    expect(precisionApplies(strikeTraits('Corpo a corpo. Enérgica, amplitude.'))).toBe(false);
    expect(precisionApplies(strikeTraits('Truque. À distância. Ataque de magia.'))).toBe(false);
  });

  it('adds Sneak Attack, doubles a critical hit and adds deadly after it', () => {
    const sneak = precisionOf([{ name: 'Ataque Furtivo 1d6', desc: '+1d6 de precisão' }]);
    expect(sneak).toEqual({ dice: '1d6', label: 'Ataque Furtivo' });
    expect(strikeDamage('1d6+4', 2, rapier, sneak)).toEqual({ formula: '1d6+4+1d6', notes: ['Ataque Furtivo'] });
    expect(strikeDamage('1d6+4', 3, rapier, sneak)).toEqual({ formula: '(1d6+4+1d6)*2+1d8', notes: ['crítico ×2', 'Ataque Furtivo', 'mortal d8'] });
    expect(strikeDamage('1d6+4', 3, rapier, null).formula).toBe('(1d6+4)*2+1d8');
    expect(strikeDamage('1d8+4', 3, strikeTraits('fatal d12'), null).formula).toBe('(1d12+4)*2+1d12');
  });

  it('knows who is off-guard: by condition, or flanked', () => {
    expect(offGuardByConditions(['pathfinder2e-prone'])).toBe(true);
    expect(offGuardByConditions(['pathfinder2e-frightened'])).toBe(false);
    const target = { x: 75, y: 75, size: 1 };
    expect(flanks({ x: 25, y: 75, size: 1 }, { x: 125, y: 75, size: 1 }, target, 50)).toBe(true);
    expect(flanks({ x: 25, y: 25, size: 1 }, { x: 125, y: 125, size: 1 }, target, 50)).toBe(true);
    expect(flanks({ x: 25, y: 75, size: 1 }, { x: 75, y: 125, size: 1 }, target, 50)).toBe(false);
    // West and south-east: the line crosses the west and south sides, not opposite ones.
    expect(flanks({ x: 25, y: 75, size: 1 }, { x: 125, y: 125, size: 1 }, target, 50)).toBe(false);
    expect(flanks({ x: 25, y: 75, size: 1 }, { x: 175, y: 75, size: 1 }, { x: 100, y: 100, size: 2 }, 50)).toBe(true);
  });
});

describe('PF2e: saves', () => {
  it('reads the rules, the saves and the shares', () => {
    expect(saveRuleOf('Arco Elétrico · 2 ações')).toMatchObject({ save: 'reflex', basic: true, damage: '2d4' });
    expect(saveRuleOf('Sono')?.conditions?.[1]?.[0]?.slug).toBe('unconscious');
    expect(saveRuleOf('Espada longa')).toBeNull();
    expect(saveModifier({ Fortitude: 11, Reflexos: 9, Vontade: 6 }, 'reflex')).toBe(9);
    expect(saveModifier({ Fortitude: '+2' }, 'fortitude')).toBe(2);
    expect(saveModifier({}, 'will')).toBeNull();
    expect([0, 1, 2, 3].map((d) => damageShare({ basic: true }, d as 0))).toEqual([2, 1, 0.5, 0]);
    expect([0, 1, 2, 3].map((d) => damageShare({ basic: false }, d as 0))).toEqual([1, 1, 0, 0]);
    expect(dealt(7, 0.5)).toBe(3);
    expect(dealt(1, 0.5)).toBe(1);
    expect(dealt(7, 0)).toBe(0);
    expect(affects({ only: ['morto-vivo'] }, ['Morto-vivo', 'Esqueleto'])).toBe(true);
    expect(affects({ only: ['morto-vivo'] }, ['Besta'])).toBe(false);
  });
});

describe('Snagging Strike (fork)', () => {
  it('knows the feat by name and holds until the striker\'s next turn or 5 ft away', () => {
    expect(isSnaggingStrike('Snagging Strike · 1 ação')).toBe(true);
    expect(isSnaggingStrike('Golpe Enganchador')).toBe(true);
    expect(isSnaggingStrike('Golpe Fisgador · 1 ação')).toBe(true);
    expect(isSnaggingStrike('Golpe Reativo')).toBe(false);
    const snag = { at: { round: 1, turn: 0 }, time: 0 };
    expect(snagHolds(snag, { round: 1, turn: 1 }, 0, 0, 5)).toBe(true);
    expect(snagHolds(snag, { round: 2, turn: 0 }, 0, 0, 5)).toBe(false);
    expect(snagHolds({ at: { round: 1, turn: 2 }, time: 0 }, { round: 2, turn: 1 }, 2, 0, 5)).toBe(true);
    expect(snagHolds(snag, { round: 1, turn: 1 }, 0, 0, 10)).toBe(false);
    expect(snagHolds({ at: null, time: 0 }, null, -1, 59_000, null)).toBe(true);
    expect(snagHolds({ at: null, time: 0 }, null, -1, 61_000, null)).toBe(false);
  });
});
