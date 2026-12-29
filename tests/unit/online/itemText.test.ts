import { describe, expect, it } from 'vitest';
import { isPlayState, readPlayState } from '../../../packages/atlas-host/src/sheets/playSheet';
import { itemDescription, itemLines, itemTraits, plainItemText } from '../../../online-client/itemText.mts';

const flask = '**Categoria:** bomba alquímica · nível 1.<br>**Dano:** 1 de ácido; 1d6 de ácido persistente.<br>**Preço:** 3 po · **Volume:** L';

describe('an inventory item in the description standard', () => {
  it('reads the traits of the sheet, as words or as a list', () => {
    const play = readPlayState({ items: [
      { name: 'Frasco de ácido menor', traits: 'ácido, alquímico, , bomba', desc: flask, qtd: 2, categoria: 'consumível' },
      { name: 'Corda', traits: ['  ', 'x'.repeat(40)] },
      { name: 'Adaga' },
    ] }, null);
    expect(play.items[0]).toMatchObject({ traits: ['ácido', 'alquímico', 'bomba'], qty: 2, category: 'consumable' });
    expect(play.items[1]?.traits).toEqual(['x'.repeat(30)]);
    expect(play.items[2]).not.toHaveProperty('traits');
    expect(isPlayState(play)).toBe(true);
    expect(isPlayState({ ...play, items: [{ name: 'Corda', qty: 1, traits: ['y'.repeat(31)] }] })).toBe(false);
  });

  it('draws each field on its own line with the label in bold, and never markup', () => {
    expect(itemLines(flask)).toHaveLength(3);
    const block = itemDescription(document, `${flask}<br><img src=x onerror=alert(1)>`, 'inv-card-desc');
    const lines = Array.from(block.querySelectorAll('.item-line'));
    expect(lines.map((line) => line.querySelector('strong')?.textContent)).toEqual(['Categoria:', 'Dano:', 'Preço:', undefined]);
    expect(lines[2]?.querySelectorAll('strong')).toHaveLength(2);
    expect(block.querySelector('img')).toBeNull();
    expect(lines[3]?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(plainItemText(flask)).toBe('Categoria: bomba alquímica · nível 1. · Dano: 1 de ácido; 1d6 de ácido persistente. · Preço: 3 po · Volume: L');
    expect(plainItemText('Texto antigo, sem rótulos.')).toBe('Texto antigo, sem rótulos.');
  });

  it('shows the traits as tags', () => {
    expect(itemTraits(document, [])).toBeNull();
    const row = itemTraits(document, ['ácido', 'bomba']);
    expect(Array.from(row!.querySelectorAll('.item-trait'), (tag) => tag.textContent)).toEqual(['ácido', 'bomba']);
  });
});
