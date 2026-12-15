// online-client/actionsView.mts
/**
 * Era das Cinzas (PF2e): the toolbar's Ações button and its menu. The menu lists, for the token picked (a tab per token
 * with more than one), its Golpes, ações, reações and magias (`actionPanel.mts`), from Atlas's card of its sheet; a
 * button rolls as the card's own dice link does (click; Shift advantage, Alt disadvantage), asking the GM, whose Atlas
 * reads the formula from its own copy of the sheet. An entry's name opens its words. The button shows only while a
 * sheet of the player's has a card.
 */
import type { AdvantageSide, SheetRollRef, TokenSheet } from '../packages/atlas-host/src/sheets/sheets';
import { toolIconUrl } from '../src/app/online/page/toolIcons';
import { actionGroups, type ActionEntry } from './actionPanel.mts';
import { sanitizeCardHtml } from './cardView.mts';
import { iconElement } from './icons.mts';
import { askModifier, wantsModifier } from './modifierDialog.mts';
import { useBaseName } from '../packages/atlas-host/src/sheets/uses';
import { advantageSide, mayHaveAdvantage } from './sheetView.mts';
import { actionIcon } from './actionIcons.mts';

export interface ActionsViewOptions {
  button: HTMLButtonElement;
  menu: HTMLElement;
  /** A full page stays open while its own navigation and surrounding space are used. */
  page?: boolean;
  onClose?(): void;
  onRoll(tokenId: string, roll: SheetRollRef): boolean;
  /** Fork: Combat+'s Usar / Conjurar of an entry (`useView.mts`), by its button's name on the card. */
  /** `bonus`: the modifier chosen with Ctrl (Cmd on a Mac), 0 without it. */
  onUse?(tokenId: string, name: string, bonus?: number): void;
  /** Fork: a Golpe's attack waits for its target on the map (`strikeView.mts`) instead of rolling at once. */
  onStrike?(strike: StrikeAsk): void;
}

/** A Golpe the player asked to make: its attack and damage rolls on the card, its words (the range), side and modifier. */
export interface StrikeAsk {
  tokenId: string;
  name: string;
  text: string;
  attack: { index: number; text: string };
  damage: { index: number; text: string } | null;
  side: AdvantageSide | null;
  bonus: number;
  /** Fork: a Snagging Strike made with this Golpe (target within 5 ft; off-guard on a hit). */
  snag?: true;
}

const LABEL = 'Ações';

export class ActionsView {
  private entries: readonly TokenSheet[] = [];
  private picked: string | null = null;
  /** Fork (page): what the search box holds, and the entries opened, kept across new sheets. */
  private query = '';
  private readonly opened = new Set<string>();
  private readonly listeners = new AbortController();

  constructor(private readonly options: ActionsViewOptions) {
    const { button, menu } = options;
    const { signal } = this.listeners;
    button.replaceChildren(iconElement(toolIconUrl('swords')));
    button.setAttribute('aria-label', LABEL);
    button.dataset.label = LABEL;
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.hidden = true;
    menu.hidden = true;
    button.addEventListener('click', () => this.setOpen(menu.hidden), { signal });
    const doc = button.ownerDocument;
    doc.addEventListener('pointerdown', (event) => {
      const target = event.target as Node | null;
      if (!options.page && !menu.hidden && target && !menu.contains(target) && !button.contains(target)) this.setOpen(false);
    }, { capture: true, signal });
    doc.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        event.stopImmediatePropagation();
        this.setOpen(false);
        button.focus({ preventScroll: true });
      }
    }, { capture: true, signal });
  }

  /** The player's sheets now (`token-sheets`). */
  receive(entries: readonly TokenSheet[]): void {
    this.entries = entries.filter((entry) => entry.card);
    if (!this.entries.some((entry) => entry.tokenId === this.picked)) this.picked = this.entries[0]?.tokenId ?? null;
    this.options.button.hidden = this.entries.length === 0;
    if (this.entries.length === 0) this.setOpen(false);
    else if (!this.options.menu.hidden) this.render();
  }

  dispose(): void {
    this.listeners.abort();
  }

  /** Fork (the player's pages): picks the token whose abilities are listed. */
  pick(tokenId: string | null): void {
    if (!tokenId || tokenId === this.picked || !this.entries.some((entry) => entry.tokenId === tokenId)) return;
    this.picked = tokenId;
    if (!this.options.menu.hidden) this.render();
  }

  show(open: boolean): void {
    this.setOpen(open);
  }

  private setOpen(open: boolean): void {
    const { button, menu } = this.options;
    if (open && this.entries.length === 0) open = false;
    if (menu.hidden === !open) return;
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.classList.toggle('is-active', open);
    if (open) this.render();
    else this.options.onClose?.();
  }


  /** An entry's buttons: its attack (aimed on the map for a Golpe) and damage, its other rolls, its Usar / Conjurar. */
  private actionButtons(entry: TokenSheet, card: NonNullable<TokenSheet['card']>, groupTitle: string, action: ActionEntry,
    uses: Map<string, { name: string; ability: boolean }>): HTMLElement {
    const doc = this.options.menu.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const plain = (text: string): string => useBaseName(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const group = { title: groupTitle };
        const rolls = el('div', 'actions-rolls');
    // Fork: a Golpe shows its attack and its damage only: what the rules add (precision, deadly, fatal) the GM's
    // Atlas adds itself. One with no attack (a save spell, as Arco Elétrico) is used on the map, its damage rolled then.
    const golpe = group.title === 'Golpes';
    const hasAttack = action.rolls.some((each) => each.kind === 'attack');
    const golpeUse = golpe && !hasAttack && this.options.onUse ? uses.get(plain(action.name)) : undefined;
    const shown = golpe
      ? golpeUse ? [] : [action.rolls.find((each) => each.kind === 'attack'), action.rolls.find((each) => each.kind === 'damage')].filter((each): each is NonNullable<typeof each> => each !== undefined)
      : action.rolls;
    for (const roll of shown) {
      const cardRoll = card.rolls[roll.index];
      if (!cardRoll) continue;
      const button = el('button', `actions-roll is-${roll.kind}`, roll.label);
      button.type = 'button';
      button.setAttribute('aria-label', `${roll.label} — ${cardRoll.label}: ${cardRoll.formula}${mayHaveAdvantage(cardRoll.formula) ? ' (Shift: vantagem, Alt: desvantagem)' : ''}; Ctrl: modificador`);
      const ref: SheetRollRef = { kind: 'card', index: roll.index, text: cardRoll.text };
      const tokenId = entry.tokenId;
      const may = mayHaveAdvantage(cardRoll.formula);
      // A Golpe's attack: aimed at a token on the map (fork).
      const damageRoll = action.rolls.find((each) => each.kind === 'damage');
      const damageCard = damageRoll ? card.rolls[damageRoll.index] : undefined;
      const strike = group.title === 'Golpes' && roll.kind === 'attack' && this.options.onStrike
        ? (side: AdvantageSide | null, bonus: number): void => this.options.onStrike?.({
          tokenId, name: action.name, text: action.text, attack: { index: roll.index, text: cardRoll.text },
          damage: damageRoll && damageCard ? { index: damageRoll.index, text: damageCard.text } : null, side, bonus,
        })
        : null;
      if (strike) button.setAttribute('aria-label', `${roll.label} — escolha o alvo no mapa (Shift: vantagem, Alt: desvantagem; Ctrl: modificador)`);
      button.addEventListener('click', (event) => {
        const side = may ? advantageSide(event.shiftKey, event.altKey) : null;
        if (strike) {
          this.setOpen(false);
          if (wantsModifier(event)) {
            event.preventDefault();
            askModifier(doc, `${action.name}: ${roll.label}`, may, side, (choice) => strike(choice.side ?? null, choice.bonus ?? 0));
          } else strike(side, 0);
          return;
        }
        // Ctrl-click (Cmd on a Mac): the modifier dialog first (a multiple attack penalty, a circumstance bonus…).
        if (wantsModifier(event)) {
          event.preventDefault();
          this.setOpen(false);
          askModifier(doc, `${action.name}: ${roll.label}`, may, side, (choice) => {
            this.options.onRoll(tokenId, { ...ref, ...(choice.side ? { side: choice.side } : {}), ...(choice.bonus ? { bonus: choice.bonus } : {}) });
          });
          return;
        }
        this.options.onRoll(tokenId, side ? { ...ref, side } : ref);
      });
      rolls.append(button);
    }
    const use = golpeUse ?? (!golpe && this.options.onUse ? uses.get(plain(action.name)) : undefined);
    if (use) {
      const button = el('button', 'actions-roll is-use', use.ability ? 'Usar' : 'Conjurar');
      button.type = 'button';
      button.setAttribute('aria-label', `${use.ability ? 'Usar' : 'Conjurar'} ${action.name} no mapa (Ctrl: modificador)`);
      const tokenId = entry.tokenId;
      button.addEventListener('click', (event) => {
        this.setOpen(false);
        // Ctrl-click (Cmd on a Mac): the modifier first, added to the player's own d20 roll (attack or check).
        if (wantsModifier(event)) {
          event.preventDefault();
          askModifier(doc, `${action.name}: ${use.ability ? 'Usar' : 'Conjurar'}`, false, null, (choice) => this.options.onUse?.(tokenId, use.name, choice.bonus ?? 0));
          return;
        }
        this.options.onUse?.(tokenId, use.name);
      });
      rolls.prepend(button);
    }
    return rolls;
  }

  /**
   * Fork (the player's Habilidades page, as Atlas Online's): a search box, then each group under its heading; an entry
   * is a line with its cost, and under its name what its extras say (bonus · damage · traits); a click opens its card
   * (each extra labelled, its words), its buttons always at hand.
   */
  private renderPage(entry: TokenSheet, card: NonNullable<TokenSheet['card']>, groups: ReturnType<typeof actionGroups>,
    uses: Map<string, { name: string; ability: boolean }>): HTMLElement[] {
    const doc = this.options.menu.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const plain = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const search = el('input', 'pp-search');
    search.type = 'search';
    search.placeholder = 'Buscar…';
    search.setAttribute('aria-label', 'Buscar habilidades');
    search.value = this.query;
    const list = el('div', 'ab-groups');
    const empty = el('p', 'player-page-empty', 'Nada encontrado.');
    const rows: { row: HTMLElement; words: string; box: HTMLElement }[] = [];
    const titles: Record<string, string> = { Golpes: 'Ataques' };
    for (const group of groups) {
      const box = el('section', 'ab-group');
      const heading = el('h3', 'pp-label');
      heading.append(el('span', '', titles[group.title] ?? group.title));
      box.append(heading);
      for (const action of group.entries) {
        const key = `${group.title}|${action.name}`;
        const row = el('div', 'ab-row');
        const head = el('button', 'ab-head');
        head.type = 'button';
        const title = el('span', 'ab-title');
        title.append(el('span', 'ab-name', action.name));
        const icon = action.cost ? actionIcon(doc, action.cost) ?? el('span', 'actions-cost', action.cost) : null;
        if (icon) title.append(icon);
        head.append(title);
        const sub = action.extras.map((extra) => extra.text).filter(Boolean).join(' · ');
        if (sub) head.append(el('span', 'ab-sub', sub));
        const detail = el('div', 'ab-detail');
        const open = this.opened.has(key);
        detail.hidden = !open;
        row.classList.toggle('is-open', open);
        head.setAttribute('aria-expanded', String(open));
        if (action.extras.length > 0) {
          const facts = el('dl', 'ab-facts');
          for (const extra of action.extras) facts.append(el('dt', '', extra.label), el('dd', '', extra.text));
          detail.append(facts);
        }
        if (action.text) detail.append(el('p', 'ab-text', action.text));
        if (!detail.hasChildNodes()) detail.append(el('p', 'ab-text is-muted', 'Sem descrição.'));
        head.addEventListener('click', () => {
          const now = detail.hidden;
          detail.hidden = !now;
          row.classList.toggle('is-open', now);
          head.setAttribute('aria-expanded', String(now));
          if (now) this.opened.add(key);
          else this.opened.delete(key);
        });
        const buttons = this.actionButtons(entry, card, group.title, action, uses);
        buttons.classList.add('ab-buttons');
        const line = el('div', 'ab-line');
        line.append(head, buttons);
        row.append(line, detail);
        box.append(row);
        rows.push({ row, box, words: plain(`${action.name} ${sub} ${action.text}`) });
      }
      list.append(box);
    }
    const filter = (): void => {
      this.query = search.value;
      const words = plain(search.value).split(/\s+/).filter(Boolean);
      for (const { row, words: text } of rows) row.hidden = !words.every((word) => text.includes(word));
      for (const box of list.children) (box as HTMLElement).hidden = !Array.from(box.querySelectorAll('.ab-row')).some((row) => !(row as HTMLElement).hidden);
      empty.hidden = rows.length > 0 && rows.some(({ row }) => !row.hidden);
    };
    search.addEventListener('input', filter);
    filter();
    if (groups.length === 0) empty.textContent = 'Nenhuma habilidade na ficha.';
    return [search, list, empty];
  }

  private render(): void {
    const { menu } = this.options;
    const doc = menu.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const parts: HTMLElement[] = [];
    if (this.entries.length > 1 && !this.options.page) {
      const tabs = el('div', 'actions-tabs');
      for (const entry of this.entries) {
        const tab = el('button', 'actions-tab', entry.name ?? 'Token');
        tab.type = 'button';
        tab.setAttribute('aria-pressed', String(entry.tokenId === this.picked));
        tab.addEventListener('click', () => {
          this.picked = entry.tokenId;
          this.render();
        });
        tabs.append(tab);
      }
      parts.push(tabs);
    }
    const entry = this.entries.find((candidate) => candidate.tokenId === this.picked);
    const card = entry?.card;
    if (!entry || !card) {
      menu.replaceChildren(...parts);
      return;
    }
    if (this.entries.length === 1 && !this.options.page) parts.push(el('div', 'actions-who', entry.name ?? 'Token'));
    const holder = doc.createElement('div');
    holder.append(sanitizeCardHtml(card.html, doc));
    const groups = actionGroups(holder);
    // Combat+'s Usar / Conjurar buttons on the card, by the name of the entry they stand before.
    const plain = (text: string): string => useBaseName(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const uses = new Map<string, { name: string; ability: boolean }>();
    for (const button of holder.querySelectorAll<HTMLElement>('.sfx-sb-cast[data-spell]')) {
      const name = button.getAttribute('data-spell') ?? '';
      if (name && !uses.has(plain(name))) uses.set(plain(name), { name, ability: button.classList.contains('is-ability') });
    }
    if (this.options.page) {
      const typing = doc.activeElement instanceof HTMLInputElement && menu.contains(doc.activeElement);
      menu.replaceChildren(...this.renderPage(entry, card, groups, uses));
      if (typing) menu.querySelector<HTMLInputElement>('.pp-search')?.focus({ preventScroll: true });
      return;
    }
    if (groups.length === 0) parts.push(el('p', 'actions-empty', 'Nenhuma ação na ficha.'));
    for (const group of groups) {
      const box = el('section', 'actions-group');
      box.append(el('h3', 'actions-title', group.title));
      for (const action of group.entries) {
        const row = el('div', 'actions-row');
        const head = el('div', 'actions-head');
        const name = el('button', 'actions-name');
        name.type = 'button';
        name.append(doc.createTextNode(action.name));
        if (action.cost) name.append(' ', actionIcon(doc, action.cost) ?? el('span', 'actions-cost', action.cost));
        const words = action.text ? el('p', 'actions-text', action.text) : null;
        if (words) {
          words.hidden = true;
          name.setAttribute('aria-expanded', 'false');
          name.addEventListener('click', () => {
            words.hidden = !words.hidden;
            name.setAttribute('aria-expanded', String(!words.hidden));
          });
        } else name.disabled = true;
        const rolls = this.actionButtons(entry, card, group.title, action, uses);
        head.append(name, rolls);
        row.append(head);
        if (words) row.append(words);
        box.append(row);
      }
      parts.push(box);
    }
    menu.replaceChildren(...parts);
  }
}
