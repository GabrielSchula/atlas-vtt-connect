// online-client/strikeView.mts
/**
 * Era das Cinzas (PF2e), GabrielSchula's fork: a Golpe aimed at a token. The Ações menu hands over a Strike
 * (`actionsView.mts`); a panel over the map says to click the target, with the token under the pointer, how far it is
 * and whether the Strike reaches it (its range from the Golpe's words, measured as the GM's rules measure). A click
 * on a token in reach asks the GM (`sheet-attack`), whose Atlas checks it all again, plays the Strike's animation and
 * rolls the attack against the target's AC. The panel then goes: the dice, and the roll's name ("…: Sucesso"), tell
 * how it went. On a hit, once the dice have landed, it offers the damage roll (doubled on a critical hit), which the
 * player rolls themselves (`sheet-damage`; Ctrl: a modifier); a refusal (out of reach) says why. Escape or Cancelar
 * give up; Sem alvo rolls the attack as before. Text only, never markup.
 */
import { rangeCheck, rangeText, strikeRange, type AttackResult, type StrikeRange } from '../packages/atlas-host/src/sheets/strikes';
import type { AdvantageSide, SheetRollRef } from '../packages/atlas-host/src/sheets/sheets';
import type { StrikeAsk } from './actionsView.mts';
import type { TargetRequest } from './mapView.mts';
import { askModifier, wantsModifier } from './modifierDialog.mts';

export interface StrikeViewOptions {
  panel: HTMLElement;
  map: { pickTarget(request: TargetRequest): void; cancelTarget(): void; feetBetween(from: string, to: string): number | null };
  /** A token's name as this player's scene shows it. */
  nameOf(tokenId: string): string | null;
  sendAttack(request: { tokenId: string; attackId: string; attack: { index: number; text: string }; damage: { index: number; text: string } | null; target: string; bonus?: number; side?: AdvantageSide }): boolean;
  sendDamage(attackId: string, bonus?: number): boolean;
  /** Rolls the attack with no target, as a click on it did before. */
  rollPlain(tokenId: string, roll: SheetRollRef): boolean;
  /** Whether this page has the keyboard. */
  active?: () => boolean;
}

const REFUSALS: Record<NonNullable<AttackResult['refused']>, string> = {
  target: 'O mestre não aceitou esse alvo.',
  range: 'Fora do alcance.',
  blocked: 'Sem linha de efeito: uma parede está no caminho.',
  roll: 'O mestre não conseguiu rolar esse Golpe.',
  busy: 'Calma: um ataque de cada vez.',
};
/** How long a refusal stays. */
const REFUSAL_MS = 6000;
/** The damage button waits for the attack's dice to land (Atlas's throw takes about two seconds). */
const DICE_MS = 2600;

type Phase =
  | { kind: 'idle' }
  | { kind: 'aiming'; ask: StrikeAsk; range: StrikeRange; hover: string | null; warning: string | null }
  /** Asked for: the panel is gone, the dice tell how it went. */
  | { kind: 'rolling'; ask: StrikeAsk; attackId: string; target: string }
  | { kind: 'result'; ask: StrikeAsk; result: AttackResult };

export class StrikeView {
  private phase: Phase = { kind: 'idle' };
  private timer: number | null = null;
  private readonly listeners = new AbortController();

  constructor(private readonly options: StrikeViewOptions) {
    options.panel.hidden = true;
    options.panel.ownerDocument.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.phase.kind === 'idle' || this.options.active?.() === false) return;
      if (options.panel.ownerDocument.querySelector('.modifier-dialog-backdrop')) return;
      event.stopImmediatePropagation();
      this.close();
    }, { capture: true, signal: this.listeners.signal });
  }

  /** A Golpe to aim (`ActionsView.onStrike`). */
  aim(ask: StrikeAsk): void {
    this.close();
    const range = strikeRange(`${ask.text} ${ask.name}`);
    this.phase = { kind: 'aiming', ask, range, hover: null, warning: null };
    this.options.map.pickTarget({
      from: ask.tokenId,
      onHover: (tokenId) => {
        if (this.phase.kind !== 'aiming') return;
        this.phase = { ...this.phase, hover: tokenId, warning: null };
        this.render();
      },
      onPick: (tokenId) => this.pick(tokenId),
    });
    this.render();
  }

  /** How a Strike of this page went (`attack-result`). */
  receive(result: AttackResult): void {
    if (this.phase.kind !== 'rolling' || this.phase.attackId !== result.attackId) return;
    const { ask } = this.phase;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    // A miss needs nothing here: the dice and the roll's name ("…: Falha") tell it.
    if (!result.refused && !result.damage) {
      this.close();
      return;
    }
    const show = (): void => {
      this.phase = { kind: 'result', ask, result };
      this.render();
      if (result.refused) this.closeLater(REFUSAL_MS);
    };
    // A refusal rolled nothing: at once. A hit: once its dice have landed.
    if (result.refused) show();
    else this.timer = window.setTimeout(() => {
      this.timer = null;
      show();
    }, DICE_MS);
  }

  dispose(): void {
    this.close();
    this.listeners.abort();
  }

  private pick(tokenId: string): void {
    if (this.phase.kind !== 'aiming') return;
    const { ask, range } = this.phase;
    const feet = this.options.map.feetBetween(ask.tokenId, tokenId);
    // The GM measures again; a target plainly out of reach is not even asked for.
    if (feet !== null && !rangeCheck(range, feet).ok) {
      this.phase = { ...this.phase, warning: `${this.options.nameOf(tokenId) ?? 'Alvo'} está a ${feet} ft: fora do alcance.` };
      this.render();
      // The click ended the wait: wait again.
      this.options.map.pickTarget({
        from: ask.tokenId,
        onHover: (hovered) => {
          if (this.phase.kind !== 'aiming') return;
          this.phase = { ...this.phase, hover: hovered };
          this.render();
        },
        onPick: (picked) => this.pick(picked),
      });
      return;
    }
    const attackId = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const sent = this.options.sendAttack({
      tokenId: ask.tokenId, attackId, attack: ask.attack, damage: ask.damage, target: tokenId,
      ...(ask.bonus ? { bonus: ask.bonus } : {}), ...(ask.side ? { side: ask.side } : {}),
    });
    if (!sent) {
      this.phase = { ...this.phase, warning: 'Sem conexão com o mestre.' };
      this.render();
      return;
    }
    this.phase = { kind: 'rolling', ask, attackId, target: this.options.nameOf(tokenId) ?? 'alvo' };
    this.options.map.cancelTarget();
    this.render();
    // An answer that never comes leaves nothing waiting.
    this.closeLater(15_000);
  }

  private close(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.options.map.cancelTarget();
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
    const button = (label: string, className: string, run: (event: MouseEvent) => void): HTMLButtonElement => {
      const element = el('button', className, label);
      element.type = 'button';
      element.addEventListener('click', run);
      return element;
    };
    const phase = this.phase;
    panel.hidden = phase.kind === 'idle' || phase.kind === 'rolling';
    panel.dataset.phase = phase.kind;
    if (phase.kind === 'idle' || phase.kind === 'rolling') {
      panel.replaceChildren();
      return;
    }
    const head = el('div', 'strike-head');
    head.append(el('span', 'strike-name', phase.ask.name));
    const extras = [phase.ask.bonus ? `${phase.ask.bonus > 0 ? '+' : '−'}${Math.abs(phase.ask.bonus)}` : '', phase.ask.side === 'advantage' ? 'vantagem' : phase.ask.side === 'disadvantage' ? 'desvantagem' : ''].filter(Boolean);
    if (extras.length > 0) head.append(el('span', 'strike-tag', extras.join(' · ')));
    const parts: HTMLElement[] = [head];

    if (phase.kind === 'aiming') {
      head.append(el('span', 'strike-range', rangeText(phase.range)));
      const line = el('p', 'strike-line');
      if (phase.warning) {
        line.textContent = phase.warning;
        line.classList.add('is-warning');
      } else if (phase.hover) {
        const feet = this.options.map.feetBetween(phase.ask.tokenId, phase.hover);
        const name = this.options.nameOf(phase.hover) ?? 'Criatura';
        const check = feet === null ? null : rangeCheck(phase.range, feet);
        line.append(el('strong', '', name));
        if (feet !== null) line.append(doc.createTextNode(` · ${feet} ft`));
        if (check && !check.ok) {
          line.append(doc.createTextNode(' · fora do alcance'));
          line.classList.add('is-warning');
        } else if (check?.ok && check.penalty > 0) line.append(doc.createTextNode(` · −${check.penalty} distância`));
        else if (check?.ok) line.classList.add('is-ok');
      } else line.textContent = 'Clique no alvo no mapa.';
      const actions = el('div', 'strike-actions');
      actions.append(
        button('Sem alvo', 'strike-button is-quiet', () => {
          const { ask } = phase;
          this.close();
          this.options.rollPlain(ask.tokenId, { kind: 'card', index: ask.attack.index, text: ask.attack.text, ...(ask.side ? { side: ask.side } : {}), ...(ask.bonus ? { bonus: ask.bonus } : {}) });
        }),
        button('Cancelar', 'strike-button is-quiet', () => this.close()),
      );
      parts.push(line, actions);
    } else {
      const { result } = phase;
      head.append(el('span', 'strike-target', `→ ${result.target}`));
      if (result.refused) {
        const text = result.refused === 'range' && result.distance !== undefined ? `Fora do alcance (${result.distance} ft).` : REFUSALS[result.refused];
        parts.push(el('p', 'strike-line is-warning', text));
      } else parts.push(el('p', 'strike-line', result.damage?.crit ? 'Crítico! Role o dano dobrado.' : 'Acertou! Role o dano.'));
      const actions = el('div', 'strike-actions');
      const damage = result.damage;
      if (damage) {
        const roll = button(damage.crit ? 'Rolar dano ×2' : 'Rolar dano', 'strike-button is-damage', (event) => {
          const send = (bonus: number): void => {
            this.options.sendDamage(result.attackId, bonus || undefined);
            this.close();
          };
          if (wantsModifier(event)) askModifier(doc, `${phase.ask.name}: dano`, false, null, (choice) => send(choice.bonus ?? 0));
          else send(0);
        });
        roll.setAttribute('aria-label', `${damage.crit ? 'Rolar dano dobrado' : 'Rolar dano'} (Ctrl: modificador)`);
        actions.append(roll);
      }
      actions.append(button(damage ? 'Descartar' : 'Fechar', 'strike-button is-quiet', () => this.close()));
      parts.push(actions);
    }
    panel.replaceChildren(...parts);
  }
}
