import { describe, expect, it } from 'vitest';
import { applySheetEdit, isPlayState, isSheetEdit, readPlayState } from '../../../packages/atlas-host/src/sheets/playSheet';
import { actionGroups } from '../../../online-client/actionPanel.mts';
import { hideCardBlocks } from '../../../online-client/cardView.mts';
import { inventoryMain, inventorySide } from '../../../online-client/inventoryPage.mts';

describe('equipped slots (Espaços)', () => {
  it('reads only slots naming an item the character has', () => {
    const play = readPlayState({ items: [{ name: 'Espada longa', qtd: 1 }], equipado: { mao_principal: 'Espada longa', armadura: 'Cota' } }, null);
    expect(play.equipped).toEqual({ main: 'Espada longa' });
    expect(isPlayState(play)).toBe(true);
  });

  it('equips an item, refuses one not in the inventory, and empties a slot', () => {
    const fm: Record<string, unknown> = { items: [{ name: 'Funda', qtd: 1 }] };
    expect(isSheetEdit({ op: 'equip', slot: 'main', name: 'Funda' })).toBe(true);
    expect(isSheetEdit({ op: 'equip', slot: 'hat', name: 'Funda' })).toBe(false);
    expect(applySheetEdit(fm, { op: 'equip', slot: 'main', name: 'Funda' }, null)).toBe(null);
    expect(fm.equipado).toEqual({ mao_principal: 'Funda' });
    expect(applySheetEdit(fm, { op: 'equip', slot: 'off', name: 'Escudo' }, null)).toBe(false);
    expect(applySheetEdit(fm, { op: 'equip', slot: 'main', name: null }, null)).toBe(null);
    expect(fm.equipado).toEqual({});
  });

  it('empties the slot of an item taken out of the inventory', () => {
    const fm: Record<string, unknown> = { items: [{ name: 'Funda', qtd: 1 }], equipado: { mao_principal: 'Funda' } };
    applySheetEdit(fm, { op: 'item-remove', index: 0, name: 'Funda' }, null);
    expect(fm.equipado).toEqual({});
  });
});

describe('the Habilidades page', () => {
  it('reads each entry\'s extras apart from its words', () => {
    const card = document.createElement('div');
    card.innerHTML = `<div data-prop="attacks"><div class="atlas-sb-trait"><span class="atlas-sb-trait-name">Espada longa · 1 ação</span>
      <span class="atlas-sb-entry-extras"><span class="atlas-sb-entry-extra"><span class="atlas-sb-entry-extra-label">Bônus</span> <a data-connect-roll="0">+9</a></span>
      <span class="atlas-sb-entry-extra"><span class="atlas-sb-entry-extra-label">Traços</span> ataque, versátil P</span></span>
      <div class="atlas-sb-markdown">Dano cortante.</div></div></div>`;
    const entry = actionGroups(card)[0]?.entries[0];
    expect(entry?.extras).toEqual([{ label: 'Bônus', text: '+9' }, { label: 'Traços', text: 'ataque, versátil P' }]);
    expect(entry?.text).toBe('Dano cortante.');
    expect(entry?.prop).toBe('attacks');
  });

  it('leaves the hidden fields out of the side card, their heading with them', () => {
    const root = document.createElement('div');
    root.innerHTML = `<div class="atlas-statblock-body"><div data-prop="ac">CA 18</div>
      <div class="atlas-sb-section-heading">Ataques</div><div class="block"><div data-prop="attacks">Espada</div></div></div>`;
    hideCardBlocks(root, ['attacks']);
    expect(root.querySelector('[data-prop="ac"]')?.classList.contains('connect-hidden')).toBe(false);
    expect(root.querySelector('.block')?.classList.contains('connect-hidden')).toBe(true);
    expect(root.querySelector('.atlas-sb-section-heading')?.classList.contains('connect-hidden')).toBe(true);
  });
});

describe('the Inventário page', () => {
  const play = readPlayState({
    items: [{ name: 'Espada longa', qtd: 1, categoria: 'arma' }, { name: 'Poção de cura', qtd: 2, categoria: 'consumível' }],
    moedas: { po: 5 }, equipado: { mao_principal: 'Espada longa' },
  }, null);

  it('shows the purse and the slots, and asks to equip', () => {
    const sent: unknown[] = [];
    const side = inventorySide(play, document, (edit) => { sent.push(edit); return true; });
    expect(side.querySelectorAll('.inv-coin')).toHaveLength(4);
    const selects = side.querySelectorAll<HTMLSelectElement>('.inv-slot-select');
    expect(selects[0]?.value).toBe('Espada longa');
    selects[1]!.value = 'Poção de cura';
    selects[1]!.dispatchEvent(new Event('change'));
    expect(sent).toEqual([{ op: 'equip', slot: 'off', name: 'Poção de cura' }]);
  });

  it('lists the items as cards, filtered by kind', () => {
    const main = inventoryMain('t1', play, document, () => true);
    expect(main.querySelectorAll('.inv-card')).toHaveLength(2);
    expect(main.querySelector('.inv-card-worn')?.textContent).toBe('Mão principal');
    main.querySelector<HTMLButtonElement>('[data-kind="consumable"]')!.click();
    const shown = Array.from(main.querySelectorAll<HTMLElement>('.inv-card')).filter((card) => !card.hidden);
    expect(shown.map((card) => card.querySelector('.inv-card-name')?.textContent)).toEqual(['Poção de cura']);
  });
});
