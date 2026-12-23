import { describe, expect, it } from 'vitest';
import { applySheetEdit, isPlayState, isSheetEdit, readPlayState, readProfile } from '../../../packages/atlas-host/src/sheets/playSheet';
import { actionGroups } from '../../../online-client/actionPanel.mts';
import { hideCardBlocks } from '../../../online-client/cardView.mts';
import { inventoryMain, inventorySide } from '../../../online-client/inventoryPage.mts';
import { profileContent } from '../../../online-client/profileView.mts';
import { ActionsView } from '../../../online-client/actionsView.mts';
import { PF2E_ACTIONS, catalogText } from '../../../online-client/pf2eActions.mts';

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

describe('the notebook (Notas)', () => {
  it('reads the notes newest first, with the older notepad as one note', () => {
    const play = readPlayState({ anotacoes: 'Olhar a cripta.', notas: [{ id: 'n-a', titulo: 'Velha', texto: 'a', atualizado: 1 }, { id: 'n-b', titulo: 'Nova', texto: 'b', atualizado: 5 }, { id: 'BAD ID', titulo: 'x' }] }, null);
    expect(play.notebook?.map((note) => note.id)).toEqual(['n-b', 'n-a', 'anotacoes']);
    expect(isPlayState(play)).toBe(true);
  });

  it('adds, writes and throws away notes; the older notepad moves into the notebook when written', () => {
    const fm: Record<string, unknown> = { anotacoes: 'antigo' };
    expect(isSheetEdit({ op: 'note-add', id: 'n-1', title: 'Pistas', text: '' })).toBe(true);
    expect(isSheetEdit({ op: 'note-add', id: '<script>', title: '', text: '' })).toBe(false);
    expect(applySheetEdit(fm, { op: 'note-add', id: 'n-1', title: 'Pistas', text: 'O ferreiro mente.' }, null)).toBe(null);
    expect(applySheetEdit(fm, { op: 'note-add', id: 'n-1', title: 'x', text: '' }, null)).toBe(false);
    expect(applySheetEdit(fm, { op: 'note-edit', id: 'n-1', title: '', text: 'Mudou.' }, null)).toBe(null);
    expect((fm.notas as Array<Record<string, unknown>>)[0]).toMatchObject({ id: 'n-1', titulo: 'Sem título', texto: 'Mudou.' });
    expect(applySheetEdit(fm, { op: 'note-edit', id: 'anotacoes', title: 'Anotações', text: 'antigo e novo' }, null)).toBe(null);
    expect(fm.anotacoes).toBeUndefined();
    expect((fm.notas as unknown[]).length).toBe(2);
    expect(applySheetEdit(fm, { op: 'note-remove', id: 'n-1' }, null)).toBe(null);
    expect((fm.notas as Array<Record<string, unknown>>).map((note) => note.id)).toEqual(['anotacoes']);
    expect(applySheetEdit(fm, { op: 'note-remove', id: 'n-9' }, null)).toBe(false);
  });
});

describe('the side column (profile)', () => {
  it('reads the PF2e numbers of a sheet', async () => {
    const { readProfile } = await import('../../../packages/atlas-host/src/sheets/playSheet');
    const profile = readProfile({ level: 1, ancestry: 'Gnomo', class: 'Guerreiro', size: 'Pequeno', keywords: ['Gnomo'], ac: 18, perception: 6,
      saves: { Fortitude: 6, Reflexos: '+9' }, stats: [0, 4, 1, 1, 1, 2], skillsaves: { Atletismo: 1 }, senses: 'Visão na penumbra', speed: '20 ft' });
    expect(profile).toMatchObject({ level: 1, ac: 18, perception: 6, speed: '20 ft', attributes: [0, 4, 1, 1, 1, 2],
      saves: [{ label: 'Fortitude', bonus: 6 }, { label: 'Reflexos', bonus: 9 }], lines: [['Gnomo', 'Guerreiro'], ['Pequeno']],
      facts: [{ label: 'Sentidos', text: 'Visão na penumbra' }] });
    expect(readProfile({ name: 'x' })).toBeNull();
    const play = readPlayState({ ac: 18, saves: { Fortitude: 6 } }, null);
    expect(isPlayState(play)).toBe(true);
    expect(isPlayState({ ...play, profile: { ...play.profile, ac: 'x' } })).toBe(false);
  });

  it('rolls a value as the card\'s roll of that name, else the sheet\'s save', async () => {
    const { profileRoll } = await import('../../../online-client/profileView.mts');
    const entry = {
      tokenId: 't', name: 'J', resources: [],
      sheet: { name: 'J', subtitle: null, ac: null, hp: null, speed: null, stats: null, saves: [{ label: 'Vontade', bonus: 4 }], skills: [], lines: [], sections: [] },
      card: { html: '', css: '', variables: {}, rolls: [{ label: 'Percepção', formula: '+6', text: '+6' }, { label: 'Modificadores: FOR', formula: '+0', text: '+0' }] },
    };
    expect(profileRoll(entry, 'Percepção', 'other')).toEqual({ kind: 'card', index: 0, text: '+6' });
    expect(profileRoll(entry, 'FOR', 'other')).toEqual({ kind: 'card', index: 1, text: '+0' });
    expect(profileRoll(entry, 'Vontade', 'save')).toEqual({ kind: 'save', index: 0 });
    expect(profileRoll(entry, 'Iniciativa', 'other')).toBeNull();
  });
});

describe('the dice of a list of the sheet', () => {
  const sheet = { tokenId: 't', name: 'J', resources: [], sheet: null };
  it('finds the n-th roll named after the list, or the run of rolls showing its values', async () => {
    const { profileRoll } = await import('../../../online-client/profileView.mts');
    const rolls = (label: string, texts: string[]) => texts.map((text) => ({ label, formula: text, text }));
    const named = { ...sheet, card: { html: '', css: '', variables: {}, rolls: [{ label: 'Percepção', formula: '+6', text: '+6' }, ...rolls('Perícias', ['+2', '+1', '+1']) ] } };
    expect(profileRoll(named, 'Atletismo', 'skill', { group: 'Perícias', position: 2, value: 1, values: [2, 1, 1] })).toEqual({ kind: 'card', index: 3, text: '+1' });
    const loose = { ...sheet, card: { html: '', css: '', variables: {}, rolls: rolls('x', ['+6', '+0', '+4', '+1', '+1', '+1', '+2']) } };
    expect(profileRoll(loose, 'DES', 'other', { group: 'Modificadores', position: 1, value: 4, values: [0, 4, 1, 1, 1, 2] })).toEqual({ kind: 'card', index: 2, text: '+4' });
  });

  it('names a roll of a list after its own name (GM side)', async () => {
    const { rollLabel } = await import('../../../src/connect/statblockCards');
    const box = document.createElement('div');
    box.innerHTML = '<div class="atlas-sb-labelled"><span class="atlas-sb-label">Perícias</span> Acrobatismo <span data-formula="+2">+2</span>, Atletismo <span data-formula="+1">+1</span></div>';
    const links = box.querySelectorAll('[data-formula]');
    expect(rollLabel(links[0]!, '+2')).toBe('Acrobatismo');
    expect(rollLabel(links[1]!, '+1')).toBe('Atletismo');
  });
});

describe('an ability laid out as in the books', () => {
  it('sets the labels in bold at the head of their lines, the requirement its first sentence', async () => {
    const { bookParts, bookBlock } = await import('../../../online-client/bookBlock.mts');
    expect(bookParts('Requisitos: o alvo está ao alcance. Faça um Golpe. Sucesso crítico: desprevenido.')).toEqual([
      { label: 'Requisitos', text: 'o alvo está ao alcance. Faça um Golpe.' }, { label: 'Sucesso Crítico', text: 'desprevenido.' },
    ]);
    const block = bookBlock(document, { name: 'Fintar', cost: '◆', text: 'Requisitos: o alvo está ao alcance. Faça um teste. Sucesso: desprevenido.', rolls: [],
      extras: [{ label: 'Traços', text: 'mental, perícia' }], prop: 'actions' }, 'Ações');
    expect([...block.querySelectorAll('.bk-trait')].map((trait) => trait.textContent)).toEqual(['mental', 'perícia']);
    expect(block.querySelector('.bk-head')?.textContent).toBe('Requisitos o alvo está ao alcance.');
    expect(block.querySelector('.bk-rule')).not.toBeNull();
    expect(block.querySelector('.bk-degree strong')?.textContent).toBe('Sucesso');
    expect(block.querySelector('.bk-kind')?.textContent).toBe('Ação');
  });
});

describe('every PF2e action on the Habilidades page', () => {
  const page = (rolls: { formula: string; text: string; label: string }[]): { menu: HTMLElement; sent: unknown[] } => {
    const button = document.createElement('button');
    const menu = document.createElement('div');
    document.body.append(button, menu);
    const sent: unknown[] = [];
    const view = new ActionsView({ button, menu, page: true, onRoll: (_id, roll) => { sent.push(roll); return true; } });
    view.receive([{ tokenId: 't1', name: 'Jorge', resources: [], sheet: null, card: { html: '<div></div>', rolls } } as never]);
    view.show(true);
    return { menu, sent };
  };
  const row = (menu: HTMLElement, name: string): HTMLElement | undefined => Array.from(menu.querySelectorAll<HTMLElement>('.ab-row'))
    .find((candidate) => candidate.querySelector('.ab-name')?.textContent === name);

  it('lists the catalog with unique ids, each laid out as in the books', () => {
    expect(new Set(PF2E_ACTIONS.map((action) => action.id)).size).toBe(PF2E_ACTIONS.length);
    expect(catalogText(PF2E_ACTIONS.find((action) => action.id === 'trip')!)).toMatch(/^Requisitos: .* Sucesso Crítico: /);
    const { menu } = page([]);
    const trip = row(menu, 'Derrubar');
    expect(trip).toBeDefined();
    trip!.querySelector<HTMLButtonElement>('.ab-head')!.click();
    expect(trip!.querySelector('.bk-traits')?.textContent).toContain('ataque');
    expect(trip!.querySelector('.ab-detail')?.textContent).toContain('Sucesso Crítico');
  });

  it('rolls the character\'s skill from a skill action', () => {
    const { menu, sent } = page([{ formula: '1d20+7', text: '+7', label: 'Atletismo' }]);
    const roll = row(menu, 'Empurrar')!.querySelector<HTMLButtonElement>('.actions-roll');
    expect(roll?.textContent).toContain('Atletismo');
    roll!.click();
    expect(sent).toHaveLength(1);
  });

  it('filters by kind, by cost and by name or words', () => {
    const { menu } = page([]);
    const visible = (name: string): boolean => !row(menu, name)!.hidden;
    const chip = (label: string): HTMLButtonElement => menu.querySelector<HTMLButtonElement>(`.ab-chip[aria-label="${label}"]`)!;
    chip('Básicas').click();
    expect(visible('Andar')).toBe(false);
    expect(visible('Derrubar')).toBe(true);
    chip('Básicas').click();
    chip('Reação').click();
    expect(visible('Auxiliar')).toBe(false);
    chip('Reação').click();
    const search = menu.querySelector<HTMLInputElement>('.pp-search')!;
    search.value = 'desprevenido';
    search.dispatchEvent(new Event('input'));
    expect(visible('Fintar')).toBe(false);
    const mode = menu.querySelector<HTMLSelectElement>('.ab-mode')!;
    mode.value = 'text';
    mode.dispatchEvent(new Event('change'));
    expect(visible('Fintar')).toBe(true);
    expect(visible('Andar')).toBe(false);
  });
});

describe('a skill\'s parts (proficiency and the rest)', () => {
  const jorge = { level: 1, stats: [0, 4, 1, 1, 1, 2], armorcheck: -2, skillsaves: { Acrobatismo: 2, Atletismo: 1, Diplomacia: 5, 'Saber (Mercantil)': 4 } };
  it('finds the rank the total fits, with the attribute and the armor', () => {
    const skills = readProfile(jorge)?.skills;
    expect(skills?.[0]).toEqual({ label: 'Acrobatismo', bonus: 2, rank: 'U', prof: 0, parts: [{ label: 'DES', value: 4 }, { label: 'Armadura', value: -2 }] });
    expect(skills?.[1]).toMatchObject({ rank: 'T', prof: 3, parts: [{ label: 'FOR', value: 0 }, { label: 'Armadura', value: -2 }] });
    expect(skills?.[2]).toMatchObject({ rank: 'T', prof: 3, parts: [{ label: 'CAR', value: 2 }] });
    expect(skills?.[3]).toMatchObject({ rank: 'T', parts: [{ label: 'INT', value: 1 }] });
  });

  it('takes the sheet\'s rank and attribute, and leaves the rest as Outros', () => {
    const fm = { level: 1, stats: [0, 2, 1, 4, 1, 1], skillsaves: { Medicina: 7, Natureza: 6 }, skillattrs: { Medicina: 'INT' }, skillranks: { Natureza: 'Treinado' } };
    const skills = readProfile(fm)?.skills;
    expect(skills?.[0]).toMatchObject({ rank: 'T', parts: [{ label: 'INT', value: 4 }] });
    expect(skills?.[1]).toMatchObject({ rank: 'T', prof: 3, parts: [{ label: 'SAB', value: 1 }, { label: 'Outros', value: 2 }] });
  });

  it('draws them between the name and the total', () => {
    const profile = readProfile(jorge)!;
    const entry = { tokenId: 't', name: 'Jorge', resources: [], sheet: null, card: { html: '', rolls: [] } };
    const root = profileContent(entry as never, profile, document, () => undefined, undefined);
    const row = Array.from(root.querySelectorAll('.pf-row')).find((each) => each.querySelector('.pf-row-label')?.textContent === 'Atletismo');
    expect(row?.querySelector('.pf-rank')?.textContent).toBe('T');
    expect(row?.querySelector('.pf-row-parts')?.textContent).toBe('T+2Nív+1FOR+0Arm−2');
    expect(row?.querySelector('.pf-row-value')?.textContent).toBe('+1');
  });
});

describe('the alchemist\'s Alquimia block', () => {
  const fm = {
    usos: [{ name: 'Frascos versáteis', max: 6, used: 2, descanso: 'manual' }, { name: 'Alquimia avançada', max: 8, used: 0, descanso: 'manual' }, { name: 'Ponto de foco', max: 1, used: 1 }],
    formulas: [{ name: 'Frasco de Ácido (menor)', desc: 'Bomba.' }, { name: 'Antídoto (menor)', desc: 'Elixir.' }],
    items: [{ name: 'Frasco de Ácido (menor)', qtd: 2, categoria: 'consumível' }],
    descanso: 1,
  };
  it('sends the formula book, and a rest leaves the counters kept by hand', () => {
    const play = readPlayState(fm, { current: 5, max: 15 });
    expect(play.formulas?.map((formula) => formula.name)).toEqual(['Frasco de Ácido (menor)', 'Antídoto (menor)']);
    expect(isPlayState(play)).toBe(true);
    const copy = structuredClone(fm);
    applySheetEdit(copy, { op: 'rest' }, { current: 5, max: 15 });
    expect(copy.usos.map((use) => use.used)).toEqual([2, 0, 0]);
  });

  it('makes, spends and counts the items of the book', () => {
    const play = readPlayState(fm, { current: 5, max: 15 });
    const button = document.createElement('button');
    const menu = document.createElement('div');
    document.body.append(button, menu);
    const edits: unknown[] = [];
    const view = new ActionsView({ button, menu, page: true, onRoll: () => true, onEdit: (_id, edit) => { edits.push(edit); return true; } });
    view.receive([{ tokenId: 't1', name: 'Jeferson', resources: [], sheet: null, play, card: { html: '<div></div>', rolls: [] } } as never]);
    view.show(true);
    expect([...menu.querySelectorAll('.ab-counter-value')].map((value) => value.textContent)).toEqual(['4', '8']);
    const row = (name: string): HTMLElement => [...menu.querySelectorAll<HTMLElement>('.ab-alchemy .ab-row')].find((each) => each.querySelector('.ab-name')?.textContent === name)!;
    expect(row('Frasco de Ácido (menor)').querySelector('.ab-qty-value')?.textContent).toBe('×2');
    // Rápida: one vial for one more acid flask.
    row('Frasco de Ácido (menor)').querySelector<HTMLButtonElement>('.ab-make .ab-step')!.click();
    expect(edits).toEqual([{ op: 'use', index: 0, name: 'Frascos versáteis', used: 3 }, { op: 'item-qty', index: 0, name: 'Frasco de Ácido (menor)', qty: 3 }]);
    // + on a formula with none: a new consumable item; Usar with none spends nothing.
    edits.length = 0;
    const antidote = row('Antídoto (menor)');
    antidote.querySelector<HTMLButtonElement>('.actions-roll.is-use')!.click();
    expect(edits).toEqual([]);
    [...antidote.querySelectorAll<HTMLButtonElement>('.ab-qty .ab-step')][1]!.click();
    expect(edits).toEqual([{ op: 'item-add', name: 'Antídoto (menor)', qty: 1, desc: 'Elixir.', category: 'consumable' }]);
  });
});

describe('only the actions the character can use', () => {
  it('leaves out what the sheet shows the character lacks, and the skills it is not trained in', () => {
    const fm = { level: 1, class: 'Alquimista (Cirurgião)', speed: '25 ft', stats: [0, 2, 1, 4, 1, 1], skillsaves: { Atletismo: 3, Arcanismo: 4, Natureza: 4, Ladroagem: 2, Acrobatismo: 5 } };
    const play = readPlayState(fm, { current: 15, max: 15 });
    const button = document.createElement('button');
    const menu = document.createElement('div');
    document.body.append(button, menu);
    const view = new ActionsView({ button, menu, page: true, onRoll: () => true });
    const rolls = ['Arcanismo', 'Natureza'].map((label) => ({ formula: '1d20+4', text: '+4', label }));
    view.receive([{ tokenId: 't1', name: 'Jeferson', resources: [], sheet: null, play, card: { html: '<div></div>', rolls } } as never]);
    view.show(true);
    const names = new Set([...menu.querySelectorAll('.ab-name')].map((name) => name.textContent));
    for (const gone of ['Aprender Magia', 'Conjurar uma Magia', 'Voar', 'Escavar', 'Erguer Escudo', 'Dirigir Seguidor', 'Refocar', 'Abrir Fechadura', 'Manobrar em Voo', 'Sustentar', 'Dispensar', 'Sustentar Efeito']) expect(names.has(gone)).toBe(false);
    for (const kept of ['Andar', 'Desarmar', 'Recordar Conhecimento', 'Montar', 'Identificar Magia']) expect(names.has(kept)).toBe(true);
    // Identificar Magia: only the skills trained (Natureza), not Arcanismo (untrained).
    const identify = [...menu.querySelectorAll<HTMLElement>('.ab-row')].find((row) => row.querySelector('.ab-name')?.textContent === 'Identificar Magia')!;
    expect([...identify.querySelectorAll('.actions-roll')].map((roll) => roll.textContent?.split(' ')[0])).toEqual(['Natureza']);
  });
});

describe('a prepared caster\'s spellbook', () => {
  const fm = () => ({
    spelldc: 16, spellattack: 6, level: 1,
    usos: [{ name: 'Ponto de foco', max: 1, used: 0 }],
    grimorio: [
      { name: 'Pasmar', circulo: 'truque', preparada: 1 },
      { name: 'Ficção', circulo: 'truque', preparada: 0 },
      { name: 'Medo', circulo: 1, preparada: 0, usada: 0 },
      { name: 'Esfera de Trovão do Horizonte', circulo: 1, preparada: 1, usada: 1 },
      { name: 'Golpe Trovejante', circulo: 'foco' },
    ],
    espacos: [1, 1],
    descanso: 1,
  });

  it('sends the book and the slots, and a rest gives back the slots but keeps what is prepared', () => {
    const play = readPlayState(fm(), { current: 5, max: 16 });
    expect(play.spells).toEqual([
      { name: 'Pasmar', rank: 0, prep: 1, used: 0 }, { name: 'Ficção', rank: 0, prep: 0, used: 0 },
      { name: 'Medo', rank: 1, prep: 0, used: 0 }, { name: 'Esfera de Trovão do Horizonte', rank: 1, prep: 1, used: 1 },
      { name: 'Golpe Trovejante', rank: 1, focus: true, prep: 1, used: 0 },
    ]);
    expect(play.slots).toEqual([1, 1]);
    expect(isPlayState(play)).toBe(true);
    const copy = fm();
    applySheetEdit(copy, { op: 'rest' }, { current: 5, max: 16 });
    expect(copy.grimorio[3]).toMatchObject({ preparada: 1, usada: 0 });
  });

  it('prepares no more than the day\'s slots of a rank, and casts no more than were prepared', () => {
    const copy = fm();
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 2, name: 'Medo', prep: 1 }, null)).toBe(false);
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 1, name: 'Ficção', prep: 1 }, null)).toBe(false);
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 3, name: 'Esfera de Trovão do Horizonte', prep: 0 }, null)).toBeNull();
    expect(copy.grimorio[3]).toMatchObject({ preparada: 0, usada: 0 });
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 2, name: 'Medo', prep: 1 }, null)).toBeNull();
    expect(applySheetEdit(copy, { op: 'spell-use', index: 2, name: 'Medo', used: 2 }, null)).toBe(false);
    expect(applySheetEdit(copy, { op: 'spell-use', index: 2, name: 'Medo', used: 1 }, null)).toBeNull();
    expect(applySheetEdit(copy, { op: 'spell-use', index: 0, name: 'Pasmar', used: 1 }, null)).toBe(false);
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 4, name: 'Golpe Trovejante', prep: 0 }, null)).toBe(false);
    expect(applySheetEdit(copy, { op: 'spell-prep', index: 2, name: 'Comando', prep: 0 }, null)).toBe(false);
    expect(isSheetEdit({ op: 'spell-prep', index: 0, name: 'Pasmar', prep: 21 })).toBe(false);
    expect(isSheetEdit({ op: 'spell-use', index: 3, name: 'Medo', used: 1 })).toBe(true);
  });

  it('shows the day\'s spells, Conjurar spending a slot or a Focus Point, and the book to prepare from', () => {
    const play = readPlayState(fm(), { current: 5, max: 16 });
    const button = document.createElement('button');
    const menu = document.createElement('div');
    document.body.append(button, menu);
    const edits: unknown[] = [];
    const view = new ActionsView({ button, menu, page: true, onRoll: () => true, onEdit: (_id, edit) => { edits.push(edit); return true; } });
    view.receive([{ tokenId: 't1', name: 'Teperion', resources: [], sheet: null, play, card: { html: '<div></div>', rolls: [] } } as never]);
    view.show(true);
    const names = (): string[] => [...menu.querySelectorAll('.ab-spells .ab-name')].map((name) => name.textContent ?? '');
    expect(names()).toEqual(['Pasmar', 'Esfera de Trovão do Horizonte', 'Golpe Trovejante']);
    const row = (name: string): HTMLElement => [...menu.querySelectorAll<HTMLElement>('.ab-spells .ab-row')].find((each) => each.querySelector('.ab-name')?.textContent === name)!;
    // The sphere's one slot is spent: Conjurar waits; the focus spell spends the Focus Point.
    row('Esfera de Trovão do Horizonte').querySelector<HTMLButtonElement>('.actions-roll.is-use')!.click();
    expect(edits).toEqual([]);
    row('Golpe Trovejante').querySelector<HTMLButtonElement>('.actions-roll.is-use')!.click();
    expect(edits).toEqual([{ op: 'use', index: 0, name: 'Ponto de foco', used: 1 }]);
    // The book: every spell; the cantrips' one slot is full, so Ficção waits; Medo has no slot left either.
    edits.length = 0;
    [...menu.querySelectorAll<HTMLButtonElement>('.ab-spell-tabs .ab-chip')][1]!.click();
    expect(names()).toEqual(['Pasmar', 'Ficção', 'Medo', 'Esfera de Trovão do Horizonte', 'Golpe Trovejante']);
    row('Ficção').querySelector<HTMLButtonElement>('.ab-step')!.click();
    row('Pasmar').querySelector<HTMLButtonElement>('.ab-step')!.click();
    expect(edits).toEqual([{ op: 'spell-prep', index: 0, name: 'Pasmar', prep: 0 }]);
  });
});
