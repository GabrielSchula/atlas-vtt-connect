// online-client/inventoryPage.mts
/**
 * Fork (GabrielSchula): the player's Inventário page, laid out as Atlas Online's. The side column holds the purse
 * (Bolsa: each coin) and the slots (Espaços: main hand, off hand, ammunition, armour), each naming an item of the
 * inventory; the page holds the items as cards with a search, a filter by kind, their quantity, Consumir, Equipar and
 * Tirar, and a form to add one. Every change is a request (`sheet-edit`) the GM's Atlas checks and writes; the sheet
 * that comes back is what is drawn. Text only, never markup.
 */
import { COINS, EQUIP_SLOTS, PLAY_LIMITS, type Coin, type EquipSlot, type PlayItem, type PlayState } from '../packages/atlas-host/src/sheets/playSheet';
import type { EditSender } from './playView.mts';
import { itemDescription, itemTraits, plainItemText } from './itemText.mts';

const COIN_TITLES: Record<Coin, string> = { pl: 'Platina', po: 'Ouro', pp: 'Prata', pc: 'Cobre' };
export const SLOT_TITLES: Record<EquipSlot, string> = { main: 'Mão principal', off: 'Mão secundária', ammo: 'Munição', armor: 'Armadura' };
const SLOT_GLYPHS: Record<EquipSlot, string> = { main: '⚔', off: '⛨', ammo: '➶', armor: '⛊' };
type Kind = NonNullable<PlayItem['category']>;
const KINDS: ReadonlyArray<{ id: Kind | 'all'; label: string }> = [
  { id: 'all', label: 'Tudo' }, { id: 'weapon', label: 'Armas' }, { id: 'equipment', label: 'Equipamento' },
  { id: 'utility', label: 'Utilidades' }, { id: 'consumable', label: 'Consumíveis' },
];
const KIND_TITLES: Record<Kind, string> = { weapon: 'Arma', equipment: 'Equipamento', utility: 'Utilidade', consumable: 'Consumível' };

/** What the player typed in the search and the kind picked, by token, while the page lives. */
const views = new Map<string, { query: string; kind: Kind | 'all'; adding: boolean }>();
const viewOf = (tokenId: string): { query: string; kind: Kind | 'all'; adding: boolean } => {
  let view = views.get(tokenId);
  if (!view) views.set(tokenId, (view = { query: '', kind: 'all', adding: false }));
  return view;
};

function maker(doc: Document) {
  return <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
}

function label(doc: Document, text: string): HTMLElement {
  const heading = maker(doc)('h3', 'pp-label');
  heading.append(maker(doc)('span', '', text));
  return heading;
}

const kindOf = (item: PlayItem): Kind => item.category ?? 'utility';
const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The side column: Bolsa and Espaços. */
export function inventorySide(play: PlayState, doc: Document, send: EditSender): HTMLElement {
  const el = maker(doc);
  const root = el('div', 'inv-side');
  root.append(label(doc, 'Bolsa'));
  const purse = el('div', 'inv-purse');
  for (const coin of COINS) {
    const row = el('label', `inv-coin is-${coin}`);
    const input = el('input', 'inv-coin-input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '0';
    input.max = String(PLAY_LIMITS.maxCoins);
    input.value = String(play.coins[coin]);
    input.setAttribute('aria-label', `Peças de ${COIN_TITLES[coin].toLowerCase()}`);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('change', () => {
      const value = Number.parseInt(input.value, 10);
      if (!Number.isInteger(value) || value < 0 || value > PLAY_LIMITS.maxCoins || value === play.coins[coin]) input.value = String(play.coins[coin]);
      else send({ op: 'coin', coin, value });
    });
    const name = el('span', 'inv-coin-name');
    name.append(el('span', 'inv-coin-dot'), doc.createTextNode(COIN_TITLES[coin]));
    row.append(name, input);
    purse.append(row);
  }
  root.append(purse, label(doc, 'Espaços'));
  const slots = el('div', 'inv-slots');
  const equipped = play.equipped ?? {};
  const names = [...new Set(play.items.filter((item) => item.qty > 0).map((item) => item.name))];
  for (const slot of EQUIP_SLOTS) {
    const row = el('label', 'inv-slot');
    row.classList.toggle('is-filled', !!equipped[slot]);
    const glyph = el('span', 'inv-slot-glyph', SLOT_GLYPHS[slot]);
    glyph.setAttribute('aria-hidden', 'true');
    const text = el('span', 'inv-slot-text');
    text.append(el('span', 'inv-slot-name', SLOT_TITLES[slot]));
    const select = el('select', 'inv-slot-select');
    select.setAttribute('aria-label', SLOT_TITLES[slot]);
    const none = el('option', '', 'Vazio');
    none.value = '';
    select.append(none);
    for (const name of names) {
      const option = el('option', '', name);
      option.value = name;
      select.append(option);
    }
    select.value = equipped[slot] ?? '';
    select.disabled = !play.equipped;
    if (!play.equipped) select.setAttribute('aria-label', `${SLOT_TITLES[slot]}: o Connect do mestre ainda não guarda os espaços`);
    select.addEventListener('change', () => {
      const name = select.value || null;
      if ((name ?? undefined) === equipped[slot]) return;
      if (!send({ op: 'equip', slot, name })) select.value = equipped[slot] ?? '';
    });
    text.append(select);
    row.append(glyph, text);
    slots.append(row);
  }
  root.append(slots);
  return root;
}

/** The page: the items as cards, searched and filtered, and the form to add one. */
export function inventoryMain(tokenId: string, play: PlayState, doc: Document, send: EditSender): HTMLElement {
  const el = maker(doc);
  const view = viewOf(tokenId);
  const root = el('div', 'inv-main');
  const bar = el('div', 'inv-bar');
  const search = el('input', 'pp-search');
  search.type = 'search';
  search.placeholder = 'Buscar…';
  search.value = view.query;
  search.setAttribute('aria-label', 'Buscar itens');
  const kinds = el('div', 'inv-kinds');
  kinds.setAttribute('role', 'tablist');
  const add = el('button', 'pp-button', '+ Novo item');
  add.type = 'button';
  bar.append(search, kinds, add);
  root.append(bar);

  const form = el('form', 'inv-add');
  form.hidden = !view.adding;
  const name = el('input', 'inv-add-name');
  name.type = 'text';
  name.maxLength = PLAY_LIMITS.itemName;
  name.placeholder = 'Nome do item';
  name.setAttribute('aria-label', 'Nome do novo item');
  const qty = el('input', 'inv-add-qty');
  qty.type = 'number';
  qty.min = '1';
  qty.max = String(PLAY_LIMITS.maxQty);
  qty.value = '1';
  qty.setAttribute('aria-label', 'Quantidade');
  const category = el('select', 'inv-add-kind');
  category.setAttribute('aria-label', 'Categoria');
  for (const kind of KINDS.slice(1)) {
    const option = el('option', '', KIND_TITLES[kind.id as Kind]);
    option.value = kind.id;
    category.append(option);
  }
  category.value = view.kind === 'all' ? 'utility' : view.kind;
  const desc = el('textarea', 'inv-add-desc');
  desc.maxLength = PLAY_LIMITS.itemDesc;
  desc.rows = 2;
  desc.placeholder = 'Descrição (opcional)';
  desc.setAttribute('aria-label', 'Descrição');
  const submit = el('button', 'pp-button is-primary', 'Adicionar');
  submit.type = 'submit';
  form.append(name, qty, category, desc, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amount = Number.parseInt(qty.value, 10);
    if (!name.value.trim() || !Number.isInteger(amount) || amount < 1) return name.focus();
    if (send({ op: 'item-add', name: name.value.trim(), qty: Math.min(amount, PLAY_LIMITS.maxQty), desc: desc.value, category: category.value as Kind })) {
      view.adding = false;
      form.hidden = true;
    }
  });
  add.addEventListener('click', () => {
    view.adding = form.hidden;
    form.hidden = !form.hidden;
    if (!form.hidden) name.focus();
  });
  root.append(form);

  const grid = el('div', 'inv-grid');
  const empty = el('p', 'player-page-empty', play.items.length === 0
    ? 'Nada na sua mochila ainda. Os itens que o Mestre entregar aparecem aqui.' : 'Nenhum item encontrado.');
  const equippedIn = (item: PlayItem): EquipSlot[] => EQUIP_SLOTS.filter((slot) => play.equipped?.[slot] === item.name);
  const cards: { card: HTMLElement; item: PlayItem; words: string }[] = [];
  play.items.forEach((item, index) => {
    const card = el('article', `inv-card is-${kindOf(item)}`);
    card.classList.toggle('is-gone', item.qty === 0);
    const head = el('div', 'inv-card-head');
    head.append(el('span', 'inv-card-name', item.name), el('span', 'inv-card-qty', `×${item.qty}`));
    const meta = el('div', 'inv-card-meta');
    meta.append(el('span', 'inv-card-kind', KIND_TITLES[kindOf(item)]));
    for (const slot of equippedIn(item)) meta.append(el('span', 'inv-card-worn', SLOT_TITLES[slot]));
    card.append(head, meta);
    const traits = itemTraits(document, item.traits);
    if (traits) card.append(traits);
    if (item.desc) card.append(itemDescription(document, item.desc, 'inv-card-desc'));
    const controls = el('div', 'inv-card-controls');
    const step = (delta: number, aria: string): HTMLButtonElement => {
      const button = el('button', 'pp-step', delta < 0 ? '−' : '+');
      button.type = 'button';
      button.setAttribute('aria-label', aria);
      button.addEventListener('click', () => send({ op: 'item-qty', index, name: item.name, qty: Math.max(0, Math.min(PLAY_LIMITS.maxQty, item.qty + delta)) }));
      return button;
    };
    controls.append(step(-1, `Um ${item.name} a menos`), step(1, `Um ${item.name} a mais`));
    if (item.category === 'consumable' && item.qty > 0) {
      const consume = el('button', 'pp-button', 'Consumir');
      consume.type = 'button';
      consume.addEventListener('click', () => send({ op: 'item-qty', index, name: item.name, qty: item.qty - 1 }));
      controls.append(consume);
    }
    const remove = el('button', 'pp-button is-danger', 'Tirar');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Tirar ${item.name} do inventário`);
    remove.addEventListener('click', () => {
      if (remove.classList.contains('is-confirm')) send({ op: 'item-remove', index, name: item.name });
      else {
        remove.classList.add('is-confirm');
        remove.textContent = 'Confirmar';
        window.setTimeout(() => {
          remove.classList.remove('is-confirm');
          remove.textContent = 'Tirar';
        }, 3000);
      }
    });
    controls.append(remove);
    card.append(controls);
    grid.append(card);
    cards.push({ card, item, words: plain(`${item.name} ${(item.traits ?? []).join(' ')} ${plainItemText(item.desc)}`) });
  });

  const filter = (): void => {
    view.query = search.value;
    const words = plain(search.value).split(/\s+/).filter(Boolean);
    for (const { card, item, words: text } of cards) {
      card.hidden = !(view.kind === 'all' || kindOf(item) === view.kind) || !words.every((word) => text.includes(word));
    }
    empty.hidden = cards.some(({ card }) => !card.hidden);
    for (const tab of kinds.children) tab.setAttribute('aria-selected', String((tab as HTMLElement).dataset.kind === view.kind));
  };
  for (const kind of KINDS) {
    const count = kind.id === 'all' ? play.items.length : play.items.filter((item) => kindOf(item) === kind.id).length;
    const tab = el('button', 'inv-kind', count > 0 ? `${kind.label} ${count}` : kind.label);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.dataset.kind = kind.id;
    tab.addEventListener('click', () => {
      view.kind = kind.id;
      filter();
    });
    kinds.append(tab);
  }
  search.addEventListener('input', filter);
  filter();
  root.append(grid, empty);
  return root;
}
