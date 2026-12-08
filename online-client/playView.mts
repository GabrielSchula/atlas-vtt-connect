// online-client/playView.mts
/**
 * The playing part of a player's sheet (`playSheet.ts`, GabrielSchula's fork): hit points with damage and healing,
 * temporary hit points, the uses of each counter (spell slots, focus points) as dots to tick, coins, the inventory
 * with quantities, and free notes. Every change is a request (`sheet-edit`): the GM's Atlas checks it and writes it,
 * and the sheet that comes back is what the page then shows. Text only, never markup.
 *
 * Laid out as a card for hit points, always in view, and one folding section per kind of thing, each saying in its
 * heading what it holds ("3 de 7", "15 po"), so the drawer reads at a glance and opens where the player needs it.
 */
import { COINS, PLAY_LIMITS, type Coin, type PlayState, type SheetEdit } from '../packages/atlas-host/src/sheets/playSheet';

export type EditSender = (edit: SheetEdit) => boolean;

const COIN_NAMES: Record<Coin, string> = { pl: 'pl', po: 'po', pp: 'pp', pc: 'pc' };
const COIN_TITLES: Record<Coin, string> = { pl: 'Platina', po: 'Ouro', pp: 'Prata', pc: 'Cobre' };

/** Notes typed but not yet sent, by token: a sheet that arrives meanwhile does not wipe them. */
const noteDrafts = new Map<string, string>();
/** Which sections the player folded or opened, kept while the page lives. */
const sectionsOpen = new Map<string, boolean>();

export function playContent(tokenId: string, play: PlayState, doc: Document, send: EditSender): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (label: string, aria: string, run: () => void, className: string): HTMLButtonElement => {
    const element = el('button', className, label);
    element.type = 'button';
    element.setAttribute('aria-label', aria);
    element.addEventListener('click', run);
    return element;
  };
  const number = (value: number, max: number, aria: string, className: string): HTMLInputElement => {
    const input = el('input', className);
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '0';
    input.max = String(max);
    input.value = String(value);
    input.setAttribute('aria-label', aria);
    input.addEventListener('focus', () => input.select());
    return input;
  };
  const read = (input: HTMLInputElement, max: number): number | null => {
    const value = Number.parseInt(input.value, 10);
    return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
  };
  /** A folding section: its title and, beside it, what it holds. */
  const section = (key: string, title: string, meta: string, openByDefault: boolean): { box: HTMLDetailsElement; body: HTMLElement } => {
    const box = el('details', 'play-section');
    const stateKey = `${tokenId}|${key}`;
    box.open = sectionsOpen.get(stateKey) ?? openByDefault;
    box.addEventListener('toggle', () => sectionsOpen.set(stateKey, box.open));
    const summary = el('summary', 'play-summary');
    summary.append(el('span', 'play-title', title), el('span', 'play-meta', meta));
    const body = el('div', 'play-body');
    box.append(summary, body);
    return { box, body };
  };

  const root = el('div', 'play-sheet');

  // ── Vida: always in view ──
  if (play.hp) {
    const hp = play.hp;
    const share = hp.max > 0 ? Math.max(0, Math.min(1, hp.current / hp.max)) : 0;
    const card = el('section', 'play-hp-card');
    card.dataset.state = hp.current <= 0 ? 'down' : share <= 0.25 ? 'low' : share <= 0.5 ? 'hurt' : 'ok';

    const top = el('div', 'play-hp-top');
    const numbers = el('div', 'play-hp-numbers');
    numbers.append(el('span', 'play-hp-current', String(hp.current)), el('span', 'play-hp-max', `/ ${hp.max}`));
    const left = el('div', 'play-hp-left');
    left.append(el('span', 'play-hp-label', hp.current <= 0 ? 'Caído' : 'Pontos de vida'), numbers);

    const temp = el('label', 'play-temp');
    const tempInput = number(play.temp, PLAY_LIMITS.maxHp, 'PV temporários', 'play-temp-input');
    tempInput.addEventListener('change', () => {
      const value = read(tempInput, PLAY_LIMITS.maxHp);
      if (value === null || value === play.temp) tempInput.value = String(play.temp);
      else send({ op: 'temp', value });
    });
    temp.classList.toggle('has-temp', play.temp > 0);
    temp.append(el('span', 'play-temp-label', 'Temporários'), tempInput);
    top.append(left, temp);

    const track = el('div', 'play-hp-track');
    track.setAttribute('role', 'meter');
    track.setAttribute('aria-label', 'Pontos de vida');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(hp.max));
    track.setAttribute('aria-valuenow', String(hp.current));
    const fill = el('span', 'play-hp-fill');
    fill.style.setProperty('--play-share', String(share));
    track.append(fill);
    if (play.temp > 0 && hp.max > 0) {
      const extra = el('span', 'play-hp-extra');
      extra.style.setProperty('--play-share', String(Math.min(1, play.temp / hp.max)));
      track.append(extra);
    }

    const actions = el('form', 'play-hp-actions');
    const amount = number(0, PLAY_LIMITS.maxHp, 'Quantidade', 'play-hp-amount');
    amount.value = '';
    amount.placeholder = '0';
    const apply = (sign: 1 | -1): void => {
      const value = read(amount, PLAY_LIMITS.maxHp);
      if (!value) return amount.focus();
      if (send({ op: 'hp', delta: sign * value })) amount.value = '';
    };
    actions.addEventListener('submit', (event) => {
      event.preventDefault();
      apply(-1);
    });
    amount.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        apply(1);
      }
    });
    actions.append(
      button('− Dano', 'Sofrer dano (Enter)', () => apply(-1), 'play-hp-button is-damage'),
      amount,
      button('+ Cura', 'Curar (Shift+Enter)', () => apply(1), 'play-hp-button is-heal'),
    );
    card.append(top, track, actions);
    root.append(card);
  }

  // ── Usos (magias, foco, habilidades) ──
  if (play.uses.length > 0) {
    const left = play.uses.reduce((sum, use) => sum + use.max - use.used, 0);
    const total = play.uses.reduce((sum, use) => sum + use.max, 0);
    const { box, body } = section('uses', 'Usos', `${left} de ${total} disponíveis`, true);
    play.uses.forEach((use, index) => {
      const row = el('div', 'play-use');
      row.classList.toggle('is-spent', use.used >= use.max);
      const dots = el('div', 'play-dots');
      for (let at = 0; at < use.max; at++) {
        // A dot is a use: full while it is there to spend. A click spends the next one or brings back the last spent.
        const available = at < use.max - use.used;
        const dot = button('', available ? `${use.name}: gastar um uso` : `${use.name}: recuperar um uso`, () => {
          send({ op: 'use', index, name: use.name, used: available ? use.used + 1 : use.used - 1 });
        }, `play-dot${available ? ' is-available' : ''}`);
        dot.setAttribute('aria-pressed', String(!available));
        dots.append(dot);
      }
      row.append(el('span', 'play-use-name', use.name), dots, el('span', 'play-use-count', `${use.max - use.used}/${use.max}`));
      body.append(row);
    });
    root.append(box);
  }

  // ── Moedas ──
  {
    const shown = COINS.filter((coin) => play.coins[coin] > 0).map((coin) => `${play.coins[coin]} ${COIN_NAMES[coin]}`);
    const { box, body } = section('coins', 'Moedas', shown.length > 0 ? shown.join(' · ') : 'nenhuma', false);
    const row = el('div', 'play-coins');
    for (const coin of COINS) {
      const cell = el('label', `play-coin is-${coin}`);
      const input = number(play.coins[coin], PLAY_LIMITS.maxCoins, `Peças de ${COIN_TITLES[coin].toLowerCase()}`, 'play-coin-input');
      input.addEventListener('change', () => {
        const value = read(input, PLAY_LIMITS.maxCoins);
        if (value === null || value === play.coins[coin]) input.value = String(play.coins[coin]);
        else send({ op: 'coin', coin, value });
      });
      const name = el('span', 'play-coin-name');
      name.append(el('span', 'play-coin-dot'), doc.createTextNode(COIN_TITLES[coin]));
      cell.append(name, input);
      row.append(cell);
    }
    body.append(row);
    root.append(box);
  }

  // ── Inventário ──
  {
    const count = play.items.reduce((sum, item) => sum + (item.qty > 0 ? 1 : 0), 0);
    const { box, body } = section('items', 'Inventário', count === 1 ? '1 item' : `${count} itens`, true);
    const list = el('ul', 'play-items');
    play.items.forEach((item, index) => {
      const row = el('li', 'play-item');
      row.classList.toggle('is-gone', item.qty === 0);
      const stepper = el('span', 'play-stepper');
      stepper.append(
        button('−', `Um ${item.name} a menos`, () => send({ op: 'item-qty', index, name: item.name, qty: Math.max(0, item.qty - 1) }), 'play-step'),
        el('span', 'play-qty', String(item.qty)),
        button('+', `Um ${item.name} a mais`, () => send({ op: 'item-qty', index, name: item.name, qty: Math.min(PLAY_LIMITS.maxQty, item.qty + 1) }), 'play-step'),
      );
      const remove = button('×', `Tirar ${item.name} do inventário`, () => {
        if (remove.classList.contains('is-confirm')) send({ op: 'item-remove', index, name: item.name });
        else {
          remove.classList.add('is-confirm');
          remove.textContent = 'Tirar';
          window.setTimeout(() => {
            remove.classList.remove('is-confirm');
            remove.textContent = '×';
          }, 3000);
        }
      }, 'play-remove');
      row.append(el('span', 'play-item-name', item.name), stepper, remove);
      list.append(row);
    });
    if (play.items.length === 0) list.append(el('li', 'play-empty', 'Inventário vazio.'));
    const add = el('form', 'play-add');
    const name = el('input', 'play-add-name');
    name.type = 'text';
    name.maxLength = PLAY_LIMITS.itemName;
    name.placeholder = 'Novo item…';
    name.setAttribute('aria-label', 'Nome do novo item');
    const qty = number(1, PLAY_LIMITS.maxQty, 'Quantidade do novo item', 'play-add-qty');
    const submit = el('button', 'play-add-button', 'Adicionar');
    submit.type = 'submit';
    add.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = name.value.trim();
      const amount = read(qty, PLAY_LIMITS.maxQty);
      if (!text || !amount) return name.focus();
      if (send({ op: 'item-add', name: text, qty: amount })) {
        name.value = '';
        qty.value = '1';
      }
    });
    add.append(name, qty, submit);
    body.append(list, add);
    root.append(box);
  }

  // ── Anotações ──
  {
    const { box, body } = section('notes', 'Anotações', play.notes ? '' : 'vazio', true);
    const area = el('textarea', 'play-notes');
    area.maxLength = PLAY_LIMITS.notes;
    area.rows = 5;
    area.placeholder = 'Magias preparadas, pistas, nomes, o que quiser lembrar…';
    area.setAttribute('aria-label', 'Anotações');
    const draft = noteDrafts.get(tokenId);
    // A draft the GM has written since is no draft any more.
    if (draft !== undefined && draft === play.notes) noteDrafts.delete(tokenId);
    area.value = noteDrafts.get(tokenId) ?? play.notes;
    const status = el('span', 'play-status', noteDrafts.has(tokenId) ? 'Não salvo' : 'Salva ao sair do campo · Ctrl+Enter');
    const save = (): void => {
      if (area.value === play.notes) {
        noteDrafts.delete(tokenId);
        return;
      }
      noteDrafts.set(tokenId, area.value);
      status.textContent = send({ op: 'notes', text: area.value }) ? 'Salvando…' : 'Sem conexão: não salvou';
    };
    area.addEventListener('input', () => {
      noteDrafts.set(tokenId, area.value);
      status.textContent = 'Não salvo';
    });
    area.addEventListener('blur', save);
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        save();
      }
    });
    body.append(area, status);
    root.append(box);
  }
  return root;
}
