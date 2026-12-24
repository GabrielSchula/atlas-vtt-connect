// online-client/useView.mts
/**
 * Era das Cinzas (PF2e), GabrielSchula's fork: the Usar / Conjurar buttons of the player's card and Ações menu
 * (Combat+'s buttons). A Golpe's goes to its Strike (`strikeView.mts`: target, range, AC). Anything else asks the GM's
 * Atlas what it does (`sheet-use`, step plan), then the player picks what it needs on the map: one or more tokens, a
 * spot (its area follows the pointer), a direction, or nothing; and the GM's Atlas does it with Combat+ (step cast),
 * after checking it again. What only the GM can place (a wall, a teleport, a summoning) goes to the GM to place.
 * Escape or Cancelar give up. Text only, never markup.
 */
import type { TokenSheet } from '../packages/atlas-host/src/sheets/sheets';
import { isSnaggingStrike } from '../packages/atlas-host/src/sheets/pf2eRules';
import { USE_REFUSALS, useBaseName, type UsePlan, type UseReply } from '../packages/atlas-host/src/sheets/uses';
import { actionGroups } from './actionPanel.mts';
import type { StrikeAsk } from './actionsView.mts';
import { sanitizeCardHtml } from './cardView.mts';
import type { PointRequest, TargetRequest } from './mapView.mts';
import { REACH_COLORS } from '../src/app/online/view/layers/reachLayer';

export interface UseViewOptions {
  panel: HTMLElement;
  map: {
    pickTarget(request: TargetRequest): void;
    cancelTarget(): void;
    pickPoint(request: PointRequest): void;
    cancelPoint(): void;
    feetBetween(from: string, to: string): number | null;
    nameOf(tokenId: string): string | null;
  } | null;
  /** The player's sheet of a token now. */
  sheetOf(tokenId: string): TokenSheet | undefined;
  /** A Golpe's Usar: its Strike, aimed as the Ações menu's. */
  strike(ask: StrikeAsk): void;
  send(request: { tokenId: string; useId: string; name: string; step: 'plan' | 'cast'; targets?: string[]; point?: { x: number; y: number }; bonus?: number }): boolean;
  active?: () => boolean;
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'asking'; tokenId: string; name: string; useId: string; bonus: number }
  | { kind: 'picking'; tokenId: string; name: string; useId: string; plan: UsePlan; targets: string[]; hover: string | null; feet: number | null; bonus: number }
  | { kind: 'casting'; tokenId: string; name: string; useId: string; plan: UsePlan }
  | { kind: 'said'; name: string; text: string; warning: boolean };

const plain = (text: string): string => useBaseName(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const newId = (): string => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export class UseView {
  private phase: Phase = { kind: 'idle' };
  private timer: number | null = null;
  private readonly listeners = new AbortController();

  constructor(private readonly options: UseViewOptions) {
    options.panel.hidden = true;
    const doc = options.panel.ownerDocument;
    doc.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.phase.kind === 'idle' || this.options.active?.() === false) return;
      event.stopImmediatePropagation();
      this.close();
    }, { capture: true, signal: this.listeners.signal });
  }

  /**
   * A Usar / Conjurar button of `tokenId`'s card, by its name on the card; `bonus` the modifier the player chose with
   * Ctrl (added by the GM's Atlas to the player's own d20 roll: a spell attack, a skill check, a Strike).
   */
  use(tokenId: string, name: string, bonus = 0): void {
    this.close();
    const strike = this.strikeOf(tokenId, name) ?? this.snagOf(tokenId, name);
    if (strike) {
      this.options.strike({ ...strike, bonus });
      return;
    }
    const useId = newId();
    if (!this.options.send({ tokenId, useId, name, step: 'plan' })) return this.say(name, 'Sem conexão com o mestre.', true);
    this.phase = { kind: 'asking', tokenId, name, useId, bonus };
    this.render();
    this.closeLater(10_000);
  }

  /** The GM's answer (`use-reply`). */
  receive(reply: UseReply): void {
    const phase = this.phase;
    if ((phase.kind !== 'asking' && phase.kind !== 'casting') || phase.useId !== reply.useId) return;
    if (reply.refused) return this.say(phase.name, USE_REFUSALS[reply.refused], true);
    if (phase.kind === 'casting') {
      if (reply.gm) this.say(phase.plan.name, 'O mestre vai posicionar no mapa.', false);
      else this.close();
      return;
    }
    const plan = reply.plan;
    if (!plan) return this.close();
    if (plan.kind === 'self' || plan.kind === 'gm') return this.cast({ ...phase, plan }, {});
    if (!this.options.map) return this.say(plan.name, 'Escolha no mapa 2D.', true);
    this.phase = { kind: 'picking', tokenId: phase.tokenId, name: phase.name, useId: phase.useId, plan, targets: [], hover: null, feet: null, bonus: phase.bonus };
    this.wait();
    this.render();
  }

  dispose(): void {
    this.close();
    this.listeners.abort();
  }

  /** A Golpe of the card by that name: aimed as a Strike, the AC and the damage the GM's. */
  private strikeOf(tokenId: string, name: string): StrikeAsk | null {
    const card = this.options.sheetOf(tokenId)?.card;
    if (!card) return null;
    const holder = this.options.panel.ownerDocument.createElement('div');
    holder.append(sanitizeCardHtml(card.html, this.options.panel.ownerDocument));
    const golpes = actionGroups(holder).find((group) => group.title === 'Golpes');
    const action = golpes?.entries.find((entry) => plain(entry.name) === plain(name));
    const attack = action?.rolls.find((roll) => roll.kind === 'attack');
    const attackCard = attack ? card.rolls[attack.index] : undefined;
    if (!action || !attack || !attackCard) return null;
    const damage = action.rolls.find((roll) => roll.kind === 'damage');
    const damageCard = damage ? card.rolls[damage.index] : undefined;
    return {
      tokenId, name: action.name, text: action.text, attack: { index: attack.index, text: attackCard.text },
      damage: damage && damageCard ? { index: damage.index, text: damageCard.text } : null, side: null, bonus: 0,
    };
  }

  /**
   * Fork: Snagging Strike, a Strike with the card's first melee Golpe at a target within reach of the free hand (5 ft);
   * the GM's Atlas checks the reach and makes the target off-guard on a hit.
   */
  private snagOf(tokenId: string, name: string): StrikeAsk | null {
    if (!isSnaggingStrike(name)) return null;
    const card = this.options.sheetOf(tokenId)?.card;
    if (!card) return null;
    const holder = this.options.panel.ownerDocument.createElement('div');
    holder.append(sanitizeCardHtml(card.html, this.options.panel.ownerDocument));
    const golpes = actionGroups(holder).find((group) => group.title === 'Golpes');
    const melee = golpes?.entries.find((entry) => entry.rolls.some((roll) => roll.kind === 'attack') && !/dist[aâ]ncia|ranged|arremess/i.test(`${entry.name} ${entry.text}`));
    const weapon = melee ? this.strikeOf(tokenId, melee.name) : null;
    if (!weapon) return null;
    return { ...weapon, name: `${useBaseName(name)} (${weapon.name})`, text: 'Corpo a corpo; alcance 5 ft (o alvo precisa estar ao alcance da mão livre).', snag: true };
  }

  /** Waits on the map for what the plan needs next. */
  private wait(): void {
    const phase = this.phase;
    const map = this.options.map;
    if (phase.kind !== 'picking' || !map) return;
    if (phase.plan.kind === 'target') {
      map.pickTarget({
        // Their own token too: a spell on themselves or an ally.
        from: '',
        reachFrom: phase.tokenId,
        ...(phase.plan.range ? { reach: [{ feet: phase.plan.range, color: REACH_COLORS.ok, label: `alcance ${phase.plan.range} ft` }] } : {}),
        onHover: (tokenId) => {
          if (this.phase.kind !== 'picking') return;
          this.phase = { ...this.phase, hover: tokenId, feet: tokenId ? map.feetBetween(this.phase.tokenId, tokenId) : null };
          this.render();
        },
        onPick: (tokenId) => {
          if (this.phase.kind !== 'picking') return;
          const targets = [...this.phase.targets, tokenId];
          this.phase = { ...this.phase, targets };
          if (targets.length >= (this.phase.plan.count ?? 1)) this.cast(this.phase, { targets });
          else {
            this.wait();
            this.render();
          }
        },
      });
      return;
    }
    const burst = phase.plan.kind === 'point' && phase.plan.size && /radius|emanation|burst|cube/.test(phase.plan.shape ?? 'radius') ? phase.plan.size : undefined;
    map.pickPoint({
      from: phase.tokenId,
      ...(phase.plan.range ? { reach: [{ feet: phase.plan.range, color: REACH_COLORS.ok, label: `alcance ${phase.plan.range} ft` }] } : {}),
      ...(burst ? { radiusFeet: burst } : {}),
      onHover: (_point, feet) => {
        if (this.phase.kind !== 'picking' || this.phase.feet === feet) return;
        this.phase = { ...this.phase, feet };
        this.render();
      },
      onPick: (point) => {
        if (this.phase.kind === 'picking') this.cast(this.phase, { point });
      },
    });
  }

  private cast(phase: { tokenId: string; name: string; useId: string; plan: UsePlan; bonus: number }, picked: { targets?: string[]; point?: { x: number; y: number } }): void {
    this.options.map?.cancelTarget();
    this.options.map?.cancelPoint();
    const sent = this.options.send({ tokenId: phase.tokenId, useId: phase.useId, name: phase.name, step: 'cast', ...picked, ...(phase.bonus ? { bonus: phase.bonus } : {}) });
    if (!sent) return this.say(phase.plan.name, 'Sem conexão com o mestre.', true);
    this.phase = { kind: 'casting', tokenId: phase.tokenId, name: phase.name, useId: phase.useId, plan: phase.plan };
    this.render();
    this.closeLater(15_000);
  }

  private say(name: string, text: string, warning: boolean): void {
    this.options.map?.cancelTarget();
    this.options.map?.cancelPoint();
    this.phase = { kind: 'said', name, text, warning };
    this.render();
    this.closeLater(4000);
  }

  private close(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    if (this.phase.kind === 'picking') {
      this.options.map?.cancelTarget();
      this.options.map?.cancelPoint();
    }
    this.phase = { kind: 'idle' };
    this.render();
  }

  private closeLater(ms: number): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    const phase = this.phase;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this.phase === phase) this.close();
    }, ms);
  }

  private render(): void {
    const { panel } = this.options;
    const doc = panel.ownerDocument;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const button = (label: string, className: string, run: () => void): HTMLButtonElement => {
      const element = el('button', className, label);
      element.type = 'button';
      element.addEventListener('click', run);
      return element;
    };
    const phase = this.phase;
    panel.hidden = phase.kind === 'idle';
    panel.dataset.phase = phase.kind === 'picking' ? 'aiming' : phase.kind;
    if (phase.kind === 'idle') {
      panel.replaceChildren();
      return;
    }
    const head = el('div', 'strike-head');
    const shown = phase.kind === 'picking' || phase.kind === 'casting' ? phase.plan.name : useBaseName(phase.name);
    head.append(el('span', 'strike-name', shown));
    const parts: HTMLElement[] = [head];
    const actions = el('div', 'strike-actions');
    if (phase.kind === 'asking' || phase.kind === 'casting') {
      parts.push(el('p', 'strike-line', phase.kind === 'asking' ? 'Perguntando ao mestre…' : 'Feito no mapa do mestre…'));
    } else if (phase.kind === 'said') {
      parts.push(el('p', `strike-line${phase.warning ? ' is-warning' : ''}`, phase.text));
      actions.append(button('Fechar', 'strike-button is-quiet', () => this.close()));
    } else {
      const { plan } = phase;
      if (plan.range) head.append(el('span', 'strike-range', `alcance ${plan.range} ft`));
      if (plan.size && plan.kind !== 'target') head.append(el('span', 'strike-range', `${plan.shape ?? 'área'} ${plan.size} ft`));
      if (phase.bonus) head.append(el('span', 'strike-range', `modificador ${phase.bonus > 0 ? '+' : '−'}${Math.abs(phase.bonus)}`));
      const line = el('p', 'strike-line');
      const out = plan.range !== undefined && phase.feet !== null && phase.feet > plan.range;
      if (plan.kind === 'target') {
        const count = plan.count ?? 1;
        const left = count > 1 ? ` (${phase.targets.length + 1} de ${count})` : '';
        if (phase.hover) {
          line.append(el('strong', '', this.options.map?.nameOf(phase.hover) ?? 'Criatura'));
          if (phase.feet !== null) line.append(doc.createTextNode(` · ${phase.feet} ft`));
          if (out) line.append(doc.createTextNode(' · fora do alcance'));
          else line.classList.add('is-ok');
        } else line.textContent = `Clique no alvo no mapa${left}.`;
        if (phase.targets.length > 0) actions.append(button('Pronto', 'strike-button', () => this.cast(phase, { targets: phase.targets })));
      } else {
        line.textContent = plan.kind === 'aim' ? 'Clique para onde apontar.' : 'Clique onde vai no mapa.';
        if (phase.feet !== null) line.append(doc.createTextNode(` · ${phase.feet} ft`));
        if (out) line.append(doc.createTextNode(' · fora do alcance'));
      }
      if (out) line.classList.add('is-warning');
      parts.push(line);
      actions.append(button('Cancelar', 'strike-button is-quiet', () => this.close()));
    }
    if (actions.childElementCount > 0) parts.push(actions);
    panel.replaceChildren(...parts);
  }
}
