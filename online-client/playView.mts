// online-client/playView.mts
/**
 * The playing part of a player's sheet (`playSheet.ts`, GabrielSchula's fork): hit points with damage and healing,
 * temporary hit points, the uses of each counter (spell slots, focus points) as boxes to tick, coins, the inventory
 * with quantities, and free notes. Every change is a request (`sheet-edit`): the GM's Atlas checks it and writes it,
 * and the sheet that comes back is what the page then shows. Text only, never markup.
 */
import { COINS, PLAY_LIMITS, type Coin, type PlayState, type SheetEdit } from '../packages/atlas-host/src/sheets/playSheet';

export type EditSender = (edit: SheetEdit) => boolean;

const COIN_NAMES: Record<Coin, string> = { pl: 'PL', po: 'PO', pp: 'PP', pc: 'PC' };
const COIN_TITLES: Record<Coin, string> = { pl: 'Peças de platina', po: 'Peças de ouro', pp: 'Peças de prata', pc: 'Peças de cobre' };

/** Notes typed but not yet sent, by token: a sheet that arrives meanwhile does not wipe them. */
const noteDrafts = new Map<string, string>();

export function playContent(tokenId: string, play: PlayState, doc: Document, send: EditSender): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (label: string, aria: string, run: () => void, className = 'play-button'): HTMLButtonElement => {
    const element = el('button', className, label);
    element.type = 'button';
    element.setAttribute('aria-label', aria);
    element.addEventListener('click', run);
    return element;
  };
  const number = (value: number, max: number, aria: string): HTMLInputElement => {
    const input = el('input', 'play-number');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '0';
    input.max = String(max);
    input.value = String(value);
    input.setAttribute('aria-label', aria);
    return input;
  };
  const read = (input: HTMLInputElement, max: number): number | null => {
    const value = Number.parseInt(input.value, 10);
    return Number.isInteger(value) && value >= 0 && value <= max ? value : null;
  };
  const section = (title: string): HTMLElement => {
    const box = el('section', 'play-section');
    box.append(el('h4', 'play-title', title));
    return box;
  };

  const root = el('div', 'play-sheet');

  // ── Vida ──
  if (play.hp) {
    const hp = play.hp;
    const box = section('Vida');
    const gauge = el('div', 'play-hp');
    const track = el('span', 'play-hp-track');
    track.setAttribute('role', 'meter');
    track.setAttribute('aria-label', 'Pontos de vida');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(hp.max));
    track.setAttribute('aria-valuenow', String(hp.current));
    const fill = el('span', 'play-hp-fill');
    const share = hp.max > 0 ? Math.max(0, Math.min(1, hp.current / hp.max)) : 0;
    fill.style.setProperty('--play-hp-share', String(share));
    fill.classList.toggle('is-low', share <= 0.25);
    track.append(fill);
    const value = el('span', 'play-hp-value', `${hp.current} / ${hp.max}`);
    if (play.temp > 0) value.append(el('span', 'play-hp-temp', ` +${play.temp} temp`));
    gauge.append(track, value);

    const row = el('div', 'play-row');
    const amount = number(0, PLAY_LIMITS.maxHp, 'Quantidade');
    amount.value = '';
    amount.placeholder = 'Qtd.';
    const apply = (sign: 1 | -1): void => {
      const value = read(amount, PLAY_LIMITS.maxHp);
      if (!value) return amount.focus();
      if (send({ op: 'hp', delta: sign * value })) amount.value = '';
    };
    amount.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') apply(event.shiftKey ? 1 : -1);
    });
    row.append(
      amount,
      button('Dano', 'Sofrer dano (Enter)', () => apply(-1), 'play-button is-damage'),
      button('Cura', 'Curar (Shift+Enter)', () => apply(1), 'play-button is-heal'),
    );
    const tempRow = el('label', 'play-row play-temp');
    const temp = number(play.temp, PLAY_LIMITS.maxHp, 'PV temporários');
    temp.addEventListener('change', () => {
      const value = read(temp, PLAY_LIMITS.maxHp);
      if (value === null || value === play.temp) temp.value = String(play.temp);
      else send({ op: 'temp', value });
    });
    tempRow.append(el('span', 'play-label', 'PV temporários'), temp);
    box.append(gauge, row, tempRow);
    root.append(box);
  }

  // ── Usos (magias, foco, habilidades) ──
  if (play.uses.length > 0) {
    const box = section('Usos');
    play.uses.forEach((use, index) => {
      const row = el('div', 'play-use');
      row.append(el('span', 'play-use-name', use.name));
      const pips = el('span', 'play-pips');
      for (let at = 0; at < use.max; at++) {
        const spent = at < use.used;
        // A box ticks one use: the next unspent one spends, the last spent one comes back.
        const pip = button('', `${use.name}: ${spent ? 'recuperar' : 'gastar'} um uso`, () => {
          send({ op: 'use', index, name: use.name, used: spent ? at : at + 1 });
        }, `play-pip${spent ? ' is-spent' : ''}`);
        pip.setAttribute('aria-pressed', String(spent));
        pips.append(pip);
      }
      row.append(pips, el('span', 'play-use-count', `${use.max - use.used}/${use.max}`));
      box.append(row);
    });
    root.append(box);
  }

  // ── Moedas ──
  {
    const box = section('Moedas');
    const row = el('div', 'play-coins');
    for (const coin of COINS) {
      const label = el('label', 'play-coin');
      const input = number(play.coins[coin], PLAY_LIMITS.maxCoins, COIN_TITLES[coin]);
      input.addEventListener('change', () => {
        const value = read(input, PLAY_LIMITS.maxCoins);
        if (value === null || value === play.coins[coin]) input.value = String(play.coins[coin]);
        else send({ op: 'coin', coin, value });
      });
      label.append(el('span', 'play-coin-name', COIN_NAMES[coin]), input);
      row.append(label);
    }
    box.append(row);
    root.append(box);
  }

  // ── Inventário ──
  {
    const box = section('Inventário');
    const list = el('ul', 'play-items');
    play.items.forEach((item, index) => {
      const row = el('li', 'play-item');
      row.append(el('span', 'play-item-name', item.name));
      const qty = el('span', 'play-qty');
      qty.append(
        button('−', `Um ${item.name} a menos`, () => send({ op: 'item-qty', index, name: item.name, qty: Math.max(0, item.qty - 1) }), 'play-step'),
        el('span', 'play-qty-value', String(item.qty)),
        button('+', `Um ${item.name} a mais`, () => send({ op: 'item-qty', index, name: item.name, qty: Math.min(PLAY_LIMITS.maxQty, item.qty + 1) }), 'play-step'),
      );
      const remove = button('×', `Tirar ${item.name} do inventário`, () => {
        if (remove.dataset.confirm === '1') send({ op: 'item-remove', index, name: item.name });
        else {
          remove.dataset.confirm = '1';
          remove.textContent = 'Tirar?';
          remove.classList.add('is-confirm');
        }
      }, 'play-remove');
      row.classList.toggle('is-empty', item.qty === 0);
      row.append(qty, remove);
      list.append(row);
    });
    if (play.items.length === 0) list.append(el('li', 'play-empty', 'Nada no inventário.'));
    const add = el('form', 'play-row play-add');
    const name = el('input', 'play-text');
    name.type = 'text';
    name.maxLength = PLAY_LIMITS.itemName;
    name.placeholder = 'Novo item';
    name.setAttribute('aria-label', 'Nome do novo item');
    const qty = number(1, PLAY_LIMITS.maxQty, 'Quantidade do novo item');
    const submit = el('button', 'play-button', 'Adicionar');
    submit.type = 'submit';
    add.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = name.value.trim();
      const count = read(qty, PLAY_LIMITS.maxQty);
      if (!text || !count) return name.focus();
      if (send({ op: 'item-add', name: text, qty: count })) {
        name.value = '';
        qty.value = '1';
      }
    });
    add.append(name, qty, submit);
    box.append(list, add);
    root.append(box);
  }

  // ── Anotações ──
  {
    const box = section('Anotações');
    const area = el('textarea', 'play-notes');
    area.maxLength = PLAY_LIMITS.notes;
    area.rows = 6;
    area.placeholder = 'Magias preparadas, pistas, nomes, o que quiser lembrar…';
    area.setAttribute('aria-label', 'Anotações');
    const draft = noteDrafts.get(tokenId);
    // A draft the GM has written since is no draft any more.
    if (draft !== undefined && draft === play.notes) noteDrafts.delete(tokenId);
    area.value = noteDrafts.get(tokenId) ?? play.notes;
    const status = el('span', 'play-status', '');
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
    const row = el('div', 'play-row play-notes-row');
    row.append(status, button('Salvar', 'Salvar anotações (Ctrl+Enter)', save));
    box.append(area, row);
    root.append(box);
  }
  return root;
}
