import { describe, expect, it } from 'vitest';
import { applySheetEdit, isPlayState, isSheetEdit, readPlayState, tokenHp } from '../../../packages/atlas-host/src/sheets/playSheet';
import { isTokenSheets } from '../../../packages/atlas-host/src/sheets/sheets';
import { decodeControl, encodeControl } from '../../../src/app/online/protocol';

const durgan = () => ({
  usos: [{ name: '1º patamar', max: 2, used: 0, reset: null }, { name: 'vazio', max: 0, used: 0 }],
  items: [{ name: 'Escudo de aço', desc: 'x' }, { name: 'Poção de cura menor', desc: '', qtd: 2 }],
  moedas: { po: 15, pp: '4' },
  pv_temp: 3,
  anotacoes: 'olhar a cripta',
});

describe('playing part of a sheet', () => {
  it('reads the note and the token', () => {
    const play = readPlayState(durgan(), tokenHp({ resources: { hp: { current: 20, max: 24 } } }));
    expect(play).toEqual({
      hp: { current: 20, max: 24 }, temp: 3,
      uses: [{ name: '1º patamar', max: 2, used: 0 }],
      coins: { pl: 0, po: 15, pp: 4, pc: 0 },
      items: [{ name: 'Escudo de aço', qty: 1 }, { name: 'Poção de cura menor', qty: 2 }],
      notes: 'olhar a cripta',
    });
    expect(isPlayState(play)).toBe(true);
    expect(tokenHp({ hp: { current: 5, max: 9 } })).toEqual({ current: 5, max: 9 });
  });

  it('takes damage from temporary hit points first and heals up to the most', () => {
    const fm: Record<string, unknown> = durgan();
    expect(applySheetEdit(fm, { op: 'hp', delta: -5 }, { current: 20, max: 24 })).toBe(18);
    expect(fm.pv_temp).toBe(0);
    expect(applySheetEdit(fm, { op: 'hp', delta: -50 }, { current: 18, max: 24 })).toBe(0);
    expect(applySheetEdit(fm, { op: 'hp', delta: 10 }, { current: 20, max: 24 })).toBe(24);
    expect(applySheetEdit(fm, { op: 'hp', delta: 1 }, null)).toBe(false);
  });

  it('changes uses, coins, items and notes only where they still match', () => {
    const fm: Record<string, unknown> = durgan();
    expect(applySheetEdit(fm, { op: 'use', index: 0, name: '1º patamar', used: 1 }, null)).toBeNull();
    expect((fm.usos as Array<{ used: number; reset: null }>)[0]).toMatchObject({ used: 1, reset: null });
    expect(applySheetEdit(fm, { op: 'use', index: 0, name: 'outro', used: 2 }, null)).toBe(false);
    applySheetEdit(fm, { op: 'coin', coin: 'pc', value: 7 }, null);
    expect(fm.moedas).toEqual({ pl: 0, po: 15, pp: 4, pc: 7 });
    applySheetEdit(fm, { op: 'item-add', name: 'Corda', qty: 1 }, null);
    expect(applySheetEdit(fm, { op: 'item-qty', index: 1, name: 'Poção de cura menor', qty: 1 }, null)).toBeNull();
    expect((fm.items as Array<{ qtd?: number }>)[1]?.qtd).toBe(1);
    expect(applySheetEdit(fm, { op: 'item-remove', index: 0, name: 'Poção' }, null)).toBe(false);
    expect(applySheetEdit(fm, { op: 'item-remove', index: 0, name: 'Escudo de aço' }, null)).toBeNull();
    expect((fm.items as Array<{ name: string }>).map((item) => item.name)).toEqual(['Poção de cura menor', 'Corda']);
    applySheetEdit(fm, { op: 'notes', text: 'nova' }, null);
    expect(fm.anotacoes).toBe('nova');
  });

  it('checks what crosses the wire', () => {
    expect(isSheetEdit({ op: 'hp', delta: 0 })).toBe(false);
    expect(isSheetEdit({ op: 'hp', delta: 1.5 })).toBe(false);
    expect(isSheetEdit({ op: 'coin', coin: 'gp', value: 1 })).toBe(false);
    expect(isSheetEdit({ op: 'notes', text: 'x'.repeat(4001) })).toBe(false);
    expect(isSheetEdit({ op: 'item-add', name: '  ', qty: 1 })).toBe(false);
    const wire = encodeControl({ v: 1, type: 'sheet-edit', tokenId: 'tok_1', edit: { op: 'hp', delta: -3 } });
    expect(decodeControl(wire)).toMatchObject({ kind: 'message', message: { type: 'sheet-edit', edit: { op: 'hp', delta: -3 } } });
    const play = readPlayState(durgan(), null);
    expect(isTokenSheets([{ tokenId: 't', name: null, resources: [], sheet: null, play }])).toBe(true);
    expect(isTokenSheets([{ tokenId: 't', name: null, resources: [], sheet: null, play: { ...play, temp: -1 } }])).toBe(false);
  });
});
