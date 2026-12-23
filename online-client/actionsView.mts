// online-client/actionsView.mts
/**
 * Era das Cinzas (PF2e): the toolbar's Ações button and its menu. The menu lists, for the token picked (a tab per token
 * with more than one), its Golpes, ações, reações and magias (`actionPanel.mts`), from Atlas's card of its sheet; a
 * button rolls as the card's own dice link does (click; Shift advantage, Alt disadvantage), asking the GM, whose Atlas
 * reads the formula from its own copy of the sheet. An entry's name opens its words. The button shows only while a
 * sheet of the player's has a card.
 */
import type { AdvantageSide, SheetRollRef, TokenSheet } from '../packages/atlas-host/src/sheets/sheets';
import type { PlayFormula, PlaySpell, PlayState, SheetEdit } from '../packages/atlas-host/src/sheets/playSheet';
import { toolIconUrl } from '../src/app/online/page/toolIcons';
import { actionGroups, type ActionEntry } from './actionPanel.mts';
import { sanitizeCardHtml } from './cardView.mts';
import { iconElement } from './icons.mts';
import { askModifier, wantsModifier } from './modifierDialog.mts';
import { useBaseName } from '../packages/atlas-host/src/sheets/uses';
import { advantageSide, mayHaveAdvantage } from './sheetView.mts';
import { actionIcon } from './actionIcons.mts';
import { bookBlock } from './bookBlock.mts';
import { PF2E_ACTIONS, catalogKind, catalogText, type CatalogKind, type CatalogNeed } from './pf2eActions.mts';
import { profileRoll } from './profileView.mts';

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
  /** Fork (the alchemist's Alquimia block): a change to the sheet (a counter, an item's quantity), asked of the GM. */
  onEdit?(tokenId: string, edit: SheetEdit): boolean;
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
  private searchText = false;
  private readonly hiddenKinds = new Set<string>();
  private readonly hiddenCosts = new Set<string>();
  private readonly opened = new Set<string>();
  /** Fork (a prepared caster): the Magias block shows the day's spells, or the whole spellbook to prepare from. */
  private spellView: 'day' | 'book' | null = null;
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
   * Fork (the alchemist's Alquimia block, as Pathbuilder's): the versatile vials and the day's advanced alchemy, each
   * with − and + (kept by hand: a rest leaves them); then the versatile vial thrown as a bomb, and each formula of the
   * book with how many are made (the inventory's item), Rápida (Quick Alchemy: one vial for one) and Avançada (one of
   * the day's advanced alchemy for one), − and +, and its own buttons from the sheet: Ataque or Usar spends one, and
   * waits while there is none (Dano does not).
   */
  private alchemy(entry: TokenSheet, play: PlayState, formulas: readonly PlayFormula[], box: HTMLElement,
    alchemical: Map<string, { action: ActionEntry; group: string }>, base: (text: string) => string,
    addRow: (key: string, action: ActionEntry, groupTitle: string, buttons: HTMLElement) => void,
    sheetButtons: (groupTitle: string, action: ActionEntry) => HTMLElement): void {
    const doc = this.options.menu.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const send = (edit: SheetEdit): boolean => this.options.onEdit?.(entry.tokenId, edit) ?? false;
    const counter = (pattern: RegExp): { index: number; name: string; max: number; used: number } | null => {
      const index = play.uses.findIndex((use) => pattern.test(base(use.name)));
      const use = play.uses[index];
      return use ? { index, ...use } : null;
    };
    const vials = counter(/^frascos? versat/);
    const advanced = counter(/^alquimia avan/);
    const spend = (use: ReturnType<typeof counter>, by: number): boolean => {
      if (!use) return false;
      const used = Math.min(use.max, Math.max(0, use.used + by));
      return used !== use.used && send({ op: 'use', index: use.index, name: use.name, used });
    };
    const small = (label: string, aria: string, run: () => void, enabled = true): HTMLButtonElement => {
      const button = el('button', 'ab-step', label);
      button.type = 'button';
      button.setAttribute('aria-label', aria);
      if (!enabled) button.setAttribute('aria-disabled', 'true');
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (enabled) run();
      });
      return button;
    };

    // The two counters.
    const counters = el('div', 'ab-counters');
    for (const [use, label, hint] of [[vials, 'Frascos versáteis', '+2 a cada 10 min de exploração'], [advanced, 'Alquimia avançada', 'itens das preparações diárias']] as const) {
      if (!use) continue;
      const card = el('div', 'ab-counter');
      const left = use.max - use.used;
      card.append(el('span', 'ab-counter-label', label));
      const line = el('div', 'ab-counter-line');
      line.append(el('strong', 'ab-counter-value', String(left)), el('span', 'ab-counter-max', `/ ${use.max}`),
        small('−', `${label}: gastar 1`, () => spend(use, 1), left > 0), small('+', `${label}: recuperar 1`, () => spend(use, -1), use.used > 0));
      card.append(line, el('span', 'ab-counter-hint', hint));
      counters.append(card);
    }
    if (counters.childElementCount > 0) box.append(counters);

    const qtyOf = (name: string): { index: number; qty: number } => {
      const index = play.items.findIndex((item) => base(item.name) === base(name));
      return { index, qty: index >= 0 ? play.items[index]!.qty : 0 };
    };
    const setQty = (formula: PlayFormula, qty: number): boolean => {
      const { index } = qtyOf(formula.name);
      const item = play.items[index];
      if (item) return send({ op: 'item-qty', index, name: item.name, qty: Math.max(0, qty) });
      return qty > 0 && send({ op: 'item-add', name: formula.name, qty, desc: formula.desc, category: 'consumable' });
    };
    // Ataque or Usar spends one (Dano does not); with none made, they wait.
    const spending = (buttons: HTMLElement, have: () => number, take: () => void): void => {
      buttons.addEventListener('click', (event) => {
        const button = (event.target as Element).closest('.actions-roll');
        if (!button || !(button.classList.contains('is-attack') || button.classList.contains('is-use'))) return;
        if (have() <= 0) {
          event.stopPropagation();
          event.preventDefault();
          return;
        }
        take();
      }, true);
      if (have() <= 0) for (const button of buttons.querySelectorAll('.actions-roll.is-attack, .actions-roll.is-use')) button.setAttribute('aria-disabled', 'true');
    };

    // The versatile vial thrown as a bomb: its count is the vials'.
    const vialEntry = [...alchemical.entries()].find(([name]) => /^frascos? versat/.test(name))?.[1];
    if (vialEntry && vials) {
      const buttons = sheetButtons(vialEntry.group, vialEntry.action);
      spending(buttons, () => vials.max - vials.used, () => spend(vials, 1));
      const controls = el('div', 'ab-alchemy-buttons');
      // The same columns as the formulas': nothing to make, the vials left where the quantity goes, the buttons.
      const left = vials.max - vials.used;
      const count = el('div', 'ab-qty');
      count.append(el('span', `ab-qty-value${left === 0 ? ' is-none' : ''}`, `×${left}`));
      count.setAttribute('aria-label', `${left} frascos versáteis`);
      controls.append(el('div', 'ab-make'), count, buttons);
      addRow(`alquimia|${vialEntry.action.name}`, vialEntry.action, vialEntry.group, controls);
    }

    for (const formula of formulas) {
      const found = alchemical.get(base(formula.name));
      const action: ActionEntry = found?.action ?? { name: formula.name, cost: '', rolls: [], prop: 'formula', extras: [], text: formula.desc };
      const { qty } = qtyOf(formula.name);
      const controls = el('div', 'ab-alchemy-buttons');
      const make = el('div', 'ab-make');
      make.append(
        small('Rápida', `${formula.name}: Alquimia Rápida (gasta 1 frasco versátil)`, () => { if (spend(vials, 1)) setQty(formula, qty + 1); }, !!vials && vials.used < vials.max),
        small('Avançada', `${formula.name}: Alquimia Avançada (gasta 1 das preparações)`, () => { if (spend(advanced, 1)) setQty(formula, qty + 1); }, !!advanced && advanced.used < advanced.max),
      );
      const count = el('div', 'ab-qty');
      count.append(small('−', `${formula.name}: tirar 1`, () => setQty(formula, qty - 1), qty > 0), el('span', `ab-qty-value${qty === 0 ? ' is-none' : ''}`, `×${qty}`),
        small('+', `${formula.name}: pôr 1`, () => setQty(formula, qty + 1)));
      controls.append(make, count);
      const buttons = found ? sheetButtons(found.group, found.action) : el('div', 'actions-rolls');
      // An elixir or a tool with nothing to do on the map: Usar only spends one.
      if (!buttons.querySelector('.is-attack, .is-use')) {
        const use = el('button', 'actions-roll is-use', 'Usar');
        use.type = 'button';
        use.setAttribute('aria-label', `Usar ${formula.name} (gasta 1)`);
        buttons.prepend(use);
      }
      spending(buttons, () => qty, () => setQty(formula, qty - 1));
      controls.append(buttons);
      addRow(`alquimia|${formula.name}`, action, found?.group ?? 'Itens', controls);
    }
  }

  /**
   * Fork (a prepared caster's Magias block, as Pathbuilder's): the spell DC and attack, the Focus Points with − and +,
   * and two views. "Do dia": the spells the day's slots hold, each with what is left of it and its sheet buttons —
   * Conjurar spends one slot (a cantrip none, a focus spell a Focus Point) and waits while there is none. "Grimório":
   * every spell of the book by rank, a cantrip prepared or not, a spell of a rank with − ×N + up to the rank's slots.
   */
  private spellbook(entry: TokenSheet, play: PlayState, spells: readonly PlaySpell[], box: HTMLElement,
    magical: Map<string, { action: ActionEntry; group: string }>, base: (text: string) => string,
    addRow: (key: string, action: ActionEntry, groupTitle: string, buttons: HTMLElement) => void,
    sheetButtons: (groupTitle: string, action: ActionEntry) => HTMLElement): void {
    const doc = this.options.menu.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const send = (edit: SheetEdit): boolean => this.options.onEdit?.(entry.tokenId, edit) ?? false;
    const small = (label: string, aria: string, run: () => void, enabled = true, pressed?: boolean): HTMLButtonElement => {
      const button = el('button', 'ab-step', label);
      button.type = 'button';
      button.setAttribute('aria-label', aria);
      if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
      if (!enabled) button.setAttribute('aria-disabled', 'true');
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (enabled) run();
      });
      return button;
    };
    const slots = play.slots ?? [];
    const rankName = (rank: number): string => (rank === 0 ? 'Truques' : `${rank}º círculo`);
    const held = (rank: number): number => spells.filter((spell) => !spell.focus && spell.rank === rank).reduce((sum, spell) => sum + spell.prep, 0);
    const focusIndex = play.uses.findIndex((use) => /^pontos? de foco/.test(base(use.name)));
    const focus = focusIndex >= 0 ? { index: focusIndex, ...play.uses[focusIndex]! } : null;
    const view = this.spellView ?? (spells.some((spell) => !spell.focus && spell.prep > 0) ? 'day' : 'book');

    // The numbers, the Focus Points and the two views.
    const head = el('div', 'ab-counters');
    const profile = play.profile;
    if (profile?.spellDc !== undefined || profile?.spellAttack !== undefined) {
      const card = el('div', 'ab-counter');
      card.append(el('span', 'ab-counter-label', 'Magia'));
      const line = el('div', 'ab-counter-line');
      if (profile.spellDc !== undefined) line.append(el('strong', 'ab-counter-value', `CD ${profile.spellDc}`));
      if (profile.spellAttack !== undefined) line.append(el('span', 'ab-counter-max', `ataque ${profile.spellAttack >= 0 ? '+' : '−'}${Math.abs(profile.spellAttack)}`));
      card.append(line);
      head.append(card);
    }
    for (const rank of [...new Set(spells.filter((spell) => !spell.focus).map((spell) => spell.rank))].sort((a, b) => a - b)) {
      const card = el('div', 'ab-counter');
      card.append(el('span', 'ab-counter-label', rankName(rank)));
      const line = el('div', 'ab-counter-line');
      const max = slots[rank];
      if (rank === 0) line.append(el('strong', 'ab-counter-value', String(held(0))), el('span', 'ab-counter-max', max !== undefined ? `/ ${max} preparados` : 'preparados'));
      else {
        const left = spells.filter((spell) => !spell.focus && spell.rank === rank).reduce((sum, spell) => sum + spell.prep - spell.used, 0);
        line.append(el('strong', 'ab-counter-value', String(left)), el('span', 'ab-counter-max', `/ ${max ?? held(rank)} espaço${(max ?? held(rank)) === 1 ? '' : 's'}`));
      }
      card.append(line);
      if (rank > 0 && max !== undefined && held(rank) < max) card.append(el('span', 'ab-counter-hint', `${max - held(rank)} sem magia preparada`));
      head.append(card);
    }
    if (focus) {
      const card = el('div', 'ab-counter');
      const left = focus.max - focus.used;
      card.append(el('span', 'ab-counter-label', 'Pontos de foco'));
      const line = el('div', 'ab-counter-line');
      line.append(el('strong', 'ab-counter-value', String(left)), el('span', 'ab-counter-max', `/ ${focus.max}`),
        small('−', 'Pontos de foco: gastar 1', () => send({ op: 'use', index: focus.index, name: focus.name, used: focus.used + 1 }), left > 0),
        small('+', 'Pontos de foco: recuperar 1', () => send({ op: 'use', index: focus.index, name: focus.name, used: focus.used - 1 }), focus.used > 0));
      card.append(line, el('span', 'ab-counter-hint', 'Refocar: 10 min, +1'));
      head.append(card);
    }
    box.append(head);
    const tabs = el('div', 'ab-filters ab-spell-tabs');
    for (const [value, label] of [['day', 'Preparadas do dia'], ['book', 'Grimório']] as const) {
      const tab = el('button', 'ab-chip', label);
      tab.type = 'button';
      tab.setAttribute('aria-pressed', String(view === value));
      tab.addEventListener('click', (event) => {
        event.stopPropagation();
        if (this.spellView === value && view === value) return;
        this.spellView = value;
        this.render();
      });
      tabs.append(tab);
    }
    box.append(tabs);
    box.classList.toggle('is-book', view === 'book');

    const actionOf = (spell: PlaySpell): { action: ActionEntry; group: string } => magical.get(base(spell.name))
      ?? { action: { name: spell.name, cost: '', rolls: [], prop: 'magic', extras: [], text: '' }, group: 'Magias' };
    const shown = spells.map((spell, index) => ({ spell, index })).filter(({ spell }) => view === 'book' || spell.focus || spell.prep > 0);
    if (shown.length === 0) box.append(el('p', 'player-page-empty', 'Nenhuma magia preparada hoje. Abra o Grimório para preparar.'));
    const ranks = [...new Set(shown.map(({ spell }) => (spell.focus ? 99 : spell.rank)))].sort((a, b) => a - b);
    for (const rank of ranks) {
      box.append(el('h4', 'ab-spell-rank', rank === 99 ? 'Magias de foco' : rankName(rank)));
      for (const { spell, index } of shown.filter(({ spell }) => (spell.focus ? 99 : spell.rank) === rank)) {
        const { action, group } = actionOf(spell);
        const controls = el('div', 'ab-alchemy-buttons ab-spell-buttons');
        if (view === 'book') {
          const max = slots[spell.rank];
          if (spell.focus) controls.append(el('span', 'ab-spell-note', 'sempre preparada'));
          else if (spell.rank === 0) {
            const full = max !== undefined && held(0) >= max;
            controls.append(small(spell.prep > 0 ? 'Preparada ✓' : 'Preparar', spell.prep > 0 ? `${spell.name}: desfazer o preparo` : `${spell.name}: preparar`,
              () => send({ op: 'spell-prep', index, name: spell.name, prep: spell.prep > 0 ? 0 : 1 }), spell.prep > 0 || !full, spell.prep > 0));
          } else {
            const full = max !== undefined && held(spell.rank) >= max;
            const count = el('div', 'ab-qty');
            count.append(small('−', `${spell.name}: um espaço a menos`, () => send({ op: 'spell-prep', index, name: spell.name, prep: spell.prep - 1 }), spell.prep > 0),
              el('span', `ab-qty-value${spell.prep === 0 ? ' is-none' : ''}`, `×${spell.prep}`),
              small('+', `${spell.name}: preparar em mais um espaço`, () => send({ op: 'spell-prep', index, name: spell.name, prep: spell.prep + 1 }), !full));
            count.setAttribute('aria-label', `${spell.name}: preparada em ${spell.prep} espaço(s) do dia`);
            controls.append(count);
          }
          addRow(`grimorio|${spell.name}`, action, group, controls);
          continue;
        }
        // The day's view: what is left, and the sheet's buttons (or Conjurar, which only spends).
        const buttons = magical.has(base(spell.name)) ? sheetButtons(group, action) : el('div', 'actions-rolls');
        if (!buttons.querySelector('.is-use')) {
          const cast = el('button', 'actions-roll is-use', 'Conjurar');
          cast.type = 'button';
          cast.setAttribute('aria-label', `Conjurar ${spell.name}${spell.rank > 0 || spell.focus ? ' (gasta 1)' : ''}`);
          buttons.prepend(cast);
        }
        const have = (): number => (spell.focus ? (focus ? focus.max - focus.used : 1) : spell.rank === 0 ? 1 : spell.prep - spell.used);
        const take = (): void => {
          if (spell.focus) { if (focus) send({ op: 'use', index: focus.index, name: focus.name, used: focus.used + 1 }); } else if (spell.rank > 0) send({ op: 'spell-use', index, name: spell.name, used: spell.used + 1 });
        };
        buttons.addEventListener('click', (event) => {
          const button = (event.target as Element).closest('.actions-roll');
          if (!button || !button.classList.contains('is-use') && !(button.classList.contains('is-attack') && spell.rank > 0)) return;
          if (have() <= 0) {
            event.stopPropagation();
            event.preventDefault();
            return;
          }
          take();
        }, true);
        if (have() <= 0) for (const button of buttons.querySelectorAll('.actions-roll.is-use, .actions-roll.is-attack')) button.setAttribute('aria-disabled', 'true');
        if (spell.rank > 0 && !spell.focus) {
          const left = spell.prep - spell.used;
          const count = el('div', 'ab-qty');
          count.append(el('span', `ab-qty-value${left === 0 ? ' is-none' : ''}`, `×${left}`),
            small('+', `${spell.name}: recuperar 1 espaço`, () => send({ op: 'spell-use', index, name: spell.name, used: spell.used - 1 }), spell.used > 0));
          count.setAttribute('aria-label', left === 0 ? `${spell.name}: gasta hoje` : `${spell.name}: ${left} de ${spell.prep} para conjurar hoje`);
          controls.append(count);
        } else controls.append(el('div', 'ab-qty'));
        controls.append(buttons);
        addRow(`magia|${spell.name}`, action, group, controls);
      }
    }
  }

  /**
   * Fork (the player's Habilidades page, as Atlas Online's and Pathbuilder's): a search (by name or also the words), a
   * filter by kind (the sheet's own, skill, basic, exploration, downtime) and by cost; then the sheet's groups and every
   * action a PF2e character can take (`pf2eActions.mts`). A line holds the name, the cost and the buttons; a click
   * opens it as the books lay it out (`bookBlock.mts`). A skill action rolls the character's skill.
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
    const bar = el('div', 'ab-bar');
    const search = el('input', 'pp-search');
    search.type = 'search';
    search.placeholder = 'Buscar…';
    search.setAttribute('aria-label', 'Buscar habilidades');
    search.value = this.query;
    const mode = el('select', 'ab-mode');
    mode.setAttribute('aria-label', 'Buscar em');
    for (const [value, label] of [['names', 'Nomes'], ['text', 'Nomes e texto']] as const) {
      const option = el('option', '', label);
      option.value = value;
      mode.append(option);
    }
    mode.value = this.searchText ? 'text' : 'names';
    const kinds = el('div', 'ab-filters');
    const costs = el('div', 'ab-filters');
    bar.append(search, mode, kinds, costs);
    const list = el('div', 'ab-groups');
    const empty = el('p', 'player-page-empty', 'Nada encontrado.');
    const rows: { row: HTMLElement; kind: string; cost: string; name: string; words: string }[] = [];
    const titles: Record<string, string> = { Golpes: 'Ataques' };
    const costKey = (cost: string): string => (cost === '◇' || cost === '⟲' || /^◆{1,3}$/.test(cost) ? cost : '');

    const addRow = (box: HTMLElement, key: string, action: ActionEntry, groupTitle: string, buttons: HTMLElement, kind: string): void => {
      const row = el('div', 'ab-row');
      const head = el('button', 'ab-head');
      head.type = 'button';
      const title = el('span', 'ab-title');
      title.append(el('span', 'ab-name', action.name));
      const icon = action.cost ? actionIcon(doc, action.cost) ?? el('span', 'actions-cost', action.cost) : null;
      if (icon) title.append(icon);
      head.append(title);
      const detail = el('div', 'ab-detail');
      const open = this.opened.has(key);
      detail.hidden = !open;
      row.classList.toggle('is-open', open);
      head.setAttribute('aria-expanded', String(open));
      head.addEventListener('click', () => {
        const now = detail.hidden;
        if (now && !detail.hasChildNodes()) detail.append(bookBlock(doc, action, groupTitle));
        detail.hidden = !now;
        row.classList.toggle('is-open', now);
        head.setAttribute('aria-expanded', String(now));
        if (now) this.opened.add(key);
        else this.opened.delete(key);
      });
      if (open) detail.append(bookBlock(doc, action, groupTitle));
      buttons.classList.add('ab-buttons');
      buttons.classList.toggle('is-many', buttons.childElementCount > 3);
      const line = el('div', 'ab-line');
      line.append(head, buttons);
      row.append(line, detail);
      box.append(row);
      rows.push({ row, kind, cost: costKey(action.cost), name: plain(action.name),
        words: plain(`${action.name} ${action.extras.map((extra) => extra.text).join(' ')} ${action.text}`) });
    };
    const section = (title: string): HTMLElement => {
      const box = el('section', 'ab-group');
      const heading = el('h3', 'pp-label');
      heading.append(el('span', '', title));
      box.append(heading);
      list.append(box);
      return box;
    };

    // Fork (the alchemist): the formula book first, each item with how many are made; its sheet entries move there.
    const formulas = entry.play?.formulas ?? [];
    const base = (text: string): string => plain(useBaseName(text));
    const alchemical = new Map<string, { action: ActionEntry; group: string }>();
    for (const group of groups) {
      for (const action of group.entries) {
        const name = base(action.name);
        if (formulas.some((formula) => base(formula.name) === name) || /^frascos? versat/.test(name)) alchemical.set(name, { action, group: group.title });
      }
    }
    if (entry.play && formulas.length > 0 && this.options.onEdit) {
      const box = section('Alquimia');
      box.classList.add('ab-alchemy');
      this.alchemy(entry, entry.play, formulas, box, alchemical, base, (key, action, groupTitle, buttons) => addRow(box, key, action, groupTitle, buttons, 'class'),
        (groupTitle, action) => this.actionButtons(entry, card, groupTitle, action, uses));
    }

    // Fork (a prepared caster): the spellbook next, the day's spells or the whole book; their sheet entries move there.
    const spells = entry.play?.spells ?? [];
    const magical = new Map<string, { action: ActionEntry; group: string }>();
    if (spells.length > 0) {
      for (const group of groups) {
        for (const action of group.entries) if (spells.some((spell) => base(spell.name) === base(action.name))) magical.set(base(action.name), { action, group: group.title });
      }
    }
    if (entry.play && spells.length > 0 && this.options.onEdit) {
      const box = section('Magias');
      box.classList.add('ab-alchemy', 'ab-spells');
      this.spellbook(entry, entry.play, spells, box, magical, base, (key, action, groupTitle, buttons) => addRow(box, key, action, groupTitle, buttons, 'class'),
        (groupTitle, action) => this.actionButtons(entry, card, groupTitle, action, uses));
    }

    for (const group of groups) {
      const entries = group.entries.filter((action) => !(formulas.length > 0 && this.options.onEdit && alchemical.has(base(action.name)))
        && !(spells.length > 0 && this.options.onEdit && magical.has(base(action.name))));
      if (entries.length === 0) continue;
      const box = section(titles[group.title] ?? group.title);
      for (const action of entries) {
        addRow(box, `${group.title}|${action.name}`, action, group.title, this.actionButtons(entry, card, group.title, action, uses), 'class');
      }
    }

    // Every PF2e character's actions; a skill action's buttons roll the character's skill (a Saber: each Lore).
    const profile = entry.play?.profile;
    const skillsOf = (names: readonly string[]): { label: string; bonus: number | undefined }[] => names.flatMap((name) => {
      if (name !== 'Saber') return [{ label: name, bonus: profile?.skills.find((skill) => plain(skill.label) === plain(name))?.bonus }];
      return (profile?.skills ?? []).filter((skill) => /^saber\b/.test(plain(skill.label))).map((skill) => ({ label: skill.label, bonus: skill.bonus }));
    });
    const signed = (value: number): string => (value >= 0 ? `+${value}` : `−${Math.abs(value)}`);
    const boxes = new Map<CatalogKind, HTMLElement>();
    const sectionTitles: Record<CatalogKind, string> = { basic: 'Ações básicas', skill: 'Ações de perícia', exploration: 'Exploração', downtime: 'Recesso' };
    for (const kind of ['basic', 'skill', 'exploration', 'downtime'] as const) boxes.set(kind, section(sectionTitles[kind]));
    const kindTitle = (cost: string): string => (cost === '⟲' ? 'Reações' : cost === '◇' ? 'Ação livre' : cost === '' ? 'Atividade' : 'Ações');
    const sorted = [...PF2E_ACTIONS].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    // Only what the character can use, where the sheet tells (a PF2e sheet): what it needs, and for an action only for
    // the trained, the skills it is trained in. A sheet that tells nothing shows them all.
    const play = entry.play;
    const has: Record<CatalogNeed, boolean> = {
      caster: profile?.spellDc !== undefined || profile?.spellAttack !== undefined,
      // A class that learns spells (an innate spell, as the Wellspring gnome's, learns none).
      learner: (profile?.spellDc !== undefined || profile?.spellAttack !== undefined)
        && /\b(mag[oa]|wizard|clerig[oa]|cleric|druida|druid|bard[oa]?|feiticeir[oa]|sorcerer|brux[oa]|witch|oraculo|oracle|magus|invocador|summoner|psiquic[oa]|psychic|animista|animist)\b/
          .test(plain((profile?.lines ?? []).flat().join(' '))),
      focus: play?.uses.some((use) => /^pontos? de foco/.test(plain(use.name))) ?? false,
      fly: /\b(voo|voar|fly)\b/.test(plain(profile?.speed ?? '')),
      burrow: /\b(escava\w*|burrow)\b/.test(plain(profile?.speed ?? '')),
      shield: play?.items.some((item) => /\b(escudo|broquel|shield|buckler)\b/.test(plain(item.name))) ?? false,
      follower: false,
    };
    const trainedIn = (label: string): boolean => {
      const rank = profile?.skills.find((skill) => plain(skill.label) === plain(label))?.rank;
      return rank === undefined || rank !== 'U';
    };
    for (const action of sorted) {
      if (profile && action.needs && !has[action.needs]) continue;
      const kind = catalogKind(action);
      const skills = skillsOf(action.skills ?? []).filter((skill) => !(profile && action.trained && !trainedIn(skill.label)));
      if (profile && action.trained && (action.skills?.length ?? 0) > 0 && skills.length === 0) continue;
      const trained = action.trained && skills.length > 0 ? `Só para quem é treinado em ${skills.map((skill) => skill.label).join(' ou ')}. ` : '';
      const asEntry: ActionEntry = {
        name: action.name, cost: action.cost, rolls: [], prop: 'catalog',
        extras: action.traits.length > 0 ? [{ label: 'Traços', text: action.traits.join(', ') }] : [],
        text: trained + catalogText(action),
      };
      const buttons = el('div', 'actions-rolls');
      for (const skill of skills) {
        const ref = profileRoll(entry, skill.label, 'skill');
        if (!ref) continue;
        const button = el('button', 'actions-roll', skill.bonus === undefined ? skill.label : `${skill.label} ${signed(skill.bonus)}`);
        button.type = 'button';
        button.setAttribute('aria-label', `${action.name}: rolar ${skill.label}`);
        button.addEventListener('click', (event) => {
          if (wantsModifier(event)) {
            askModifier(doc, `${action.name} (${skill.label})`, true, null, ({ bonus, side }) => {
              this.options.onRoll(entry.tokenId, { ...ref, ...(side ? { side } : {}), ...(bonus ? { bonus } : {}) });
            });
            return;
          }
          this.options.onRoll(entry.tokenId, ref);
        });
        buttons.append(button);
      }
      const box = boxes.get(kind);
      if (box) addRow(box, `catalog|${action.id}`, asEntry, kindTitle(action.cost), buttons, kind);
    }

    // The filters, kept while the page lives.
    const KIND_LABELS: Array<[string, string]> = [['class', 'Classe'], ['skill', 'Perícias'], ['basic', 'Básicas'], ['exploration', 'Exploração'], ['downtime', 'Recesso']];
    const COST_LABELS: Array<[string, string]> = [['◇', 'Ação livre'], ['⟲', 'Reação'], ['◆', '1 ação'], ['◆◆', '2 ações'], ['◆◆◆', '3 ações'], ['', 'Atividade']];
    const filter = (): void => {
      this.query = search.value;
      this.searchText = mode.value === 'text';
      const words = plain(search.value).split(/\s+/).filter(Boolean);
      for (const item of rows) {
        const text = this.searchText ? item.words : item.name;
        item.row.hidden = this.hiddenKinds.has(item.kind) || this.hiddenCosts.has(item.cost) || !words.every((word) => text.includes(word));
      }
      for (const box of list.children) (box as HTMLElement).hidden = !Array.from(box.querySelectorAll('.ab-row')).some((row) => !(row as HTMLElement).hidden);
      empty.hidden = rows.some(({ row }) => !row.hidden);
    };
    const chip = (box: HTMLElement, set: Set<string>, value: string, label: string, icon: HTMLElement | null): void => {
      const button = el('button', 'ab-chip');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(!set.has(value)));
      button.setAttribute('aria-label', label);
      const tick = el('span', 'ab-chip-box');
      tick.setAttribute('aria-hidden', 'true');
      button.append(tick, icon ?? el('span', 'ab-chip-text', label));
      button.addEventListener('click', () => {
        if (set.has(value)) set.delete(value);
        else set.add(value);
        button.setAttribute('aria-pressed', String(!set.has(value)));
        filter();
      });
      box.append(button);
    };
    for (const [value, label] of KIND_LABELS) chip(kinds, this.hiddenKinds, value, label, null);
    for (const [value, label] of COST_LABELS) chip(costs, this.hiddenCosts, value, label, value ? actionIcon(doc, value) : null);
    search.addEventListener('input', filter);
    mode.addEventListener('change', filter);
    filter();
    return [bar, list, empty];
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
