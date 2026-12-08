// online-client/modifierDialog.mts
/**
 * Era das Cinzas: the roll's modifier, asked before a roll the player Ctrl-clicks (Cmd on a Mac), as Tabletop QoL's
 * roll dialog does on the GM's Obsidian. A modifier from −50 to +50 (quick steps for PF2e's multiple attack penalty:
 * −5 and −10, −4 and −8 for agile weapons) and, for a d20 roll, normal, advantage or disadvantage. The GM adds the
 * modifier to its own formula; nothing here rolls.
 */
import type { AdvantageSide } from '../packages/atlas-host/src/sheets/sheets';

export interface ModifierChoice {
  bonus: number;
  side: AdvantageSide | null;
}

const STEPS = [-10, -8, -5, -4, -2, -1, 1, 2] as const;
const MAX = 50;

/** Whether a click asks for the dialog: Ctrl (Cmd on a Mac) held. */
export function wantsModifier(event: MouseEvent | KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey;
}

/** Opens the dialog for the roll called `title`; `done` gets the choice, or is not called when the player cancels. */
export function askModifier(doc: Document, title: string, canAdvantage: boolean, start: AdvantageSide | null, done: (choice: ModifierChoice) => void): void {
  doc.querySelector('.modifier-dialog-backdrop')?.remove();
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  let bonus = 0;
  let side: AdvantageSide | null = canAdvantage ? start : null;
  const backdrop = el('div', 'modifier-dialog-backdrop');
  const dialog = el('div', 'modifier-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', `Modificador: ${title}`);
  dialog.append(el('h3', 'modifier-dialog-title', title));

  const row = el('div', 'modifier-dialog-value');
  const minus = el('button', 'modifier-dialog-step secondary', '−');
  minus.type = 'button';
  minus.setAttribute('aria-label', 'Diminuir');
  const input = el('input', 'modifier-dialog-input');
  input.type = 'number';
  input.min = String(-MAX);
  input.max = String(MAX);
  input.step = '1';
  input.value = '0';
  input.setAttribute('aria-label', 'Modificador');
  const plus = el('button', 'modifier-dialog-step secondary', '+');
  plus.type = 'button';
  plus.setAttribute('aria-label', 'Aumentar');
  row.append(minus, input, plus);
  dialog.append(row);

  const quick = el('div', 'modifier-dialog-quick');
  const set = (value: number): void => {
    bonus = Math.max(-MAX, Math.min(MAX, Math.trunc(value) || 0));
    input.value = String(bonus);
  };
  for (const step of STEPS) {
    const button = el('button', 'modifier-dialog-chip secondary', step > 0 ? `+${step}` : `−${-step}`);
    button.type = 'button';
    button.addEventListener('click', () => set(step));
    quick.append(button);
  }
  dialog.append(quick, el('p', 'modifier-dialog-hint', 'Ataques múltiplos: 2º −5, 3º −10 (ágil: −4, −8).'));
  minus.addEventListener('click', () => set(bonus - 1));
  plus.addEventListener('click', () => set(bonus + 1));
  input.addEventListener('input', () => set(Number(input.value)));

  if (canAdvantage) {
    const sides = el('div', 'modifier-dialog-sides');
    const options: readonly (readonly [AdvantageSide | null, string])[] = [[null, 'Normal'], ['advantage', 'Vantagem'], ['disadvantage', 'Desvantagem']];
    const buttons: HTMLButtonElement[] = [];
    for (const [value, label] of options) {
      const button = el('button', 'modifier-dialog-side secondary', label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(value === side));
      button.addEventListener('click', () => {
        side = value;
        for (const [i, other] of buttons.entries()) other.setAttribute('aria-pressed', String(options[i]![0] === side));
      });
      buttons.push(button);
      sides.append(button);
    }
    dialog.append(sides);
  }

  const foot = el('div', 'modifier-dialog-foot');
  const cancel = el('button', 'secondary', 'Cancelar');
  cancel.type = 'button';
  const roll = el('button', '', 'Rolar');
  roll.type = 'button';
  foot.append(cancel, roll);
  dialog.append(foot);
  backdrop.append(dialog);

  const close = (): void => {
    backdrop.remove();
    doc.removeEventListener('keydown', key, true);
  };
  const key = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopImmediatePropagation();
      event.preventDefault();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      roll.click();
    }
  };
  cancel.addEventListener('click', close);
  backdrop.addEventListener('pointerdown', (event) => {
    if (event.target === backdrop) close();
  });
  roll.addEventListener('click', () => {
    close();
    done({ bonus, side });
  });
  doc.addEventListener('keydown', key, true);
  doc.body.append(backdrop);
  input.focus({ preventScroll: true });
  input.select();
}
