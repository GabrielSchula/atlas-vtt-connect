/**
 * The GM's side of players' Strikes (fork, `strikes.ts`): how an attack went, and the damage a player rolled, which the
 * GM applies in full, halved (a resistance, a basic save) or not at all. Names are text, never HTML.
 */
import { Notice } from 'obsidian';
import { showConfirmNotice } from './confirmNotice';

export type DamageChoice = 'full' | 'half' | 'none';

export interface DamageAsk {
  player: string;
  strike: string;
  target: string;
  amount: number;
  crit: boolean;
}

/** "Durgan: Espada longa → Goblin: Sucesso (23 contra CA 18)", for a few seconds. */
export function showAttackNotice(text: string): void {
  new Notice(text, 8000);
}

/** "Durgan causou 14 de dano (crítico) em Goblin", with Aplicar 14, Metade 7 and Ignorar, until answered. */
export function showDamageNotice(question: DamageAsk, answer: (choice: DamageChoice) => void): { hide(): void } {
  const half = Math.floor(question.amount / 2);
  return showConfirmNotice({
    text: (line) => {
      line.appendText(`${question.player} causou ${question.amount} de dano${question.crit ? ' (crítico)' : ''} em ${question.target} com ${question.strike}.`);
    },
    answers: [
      { label: `Aplicar ${question.amount}`, cta: true, run: () => answer('full') },
      { label: `Metade (${half})`, run: () => answer('half') },
      { label: 'Ignorar', run: () => answer('none') },
    ],
  });
}

export interface SaveAsk {
  player: string;
  ability: string;
  /** "Reflexos básico CD 17". */
  save: string;
  targets: readonly string[];
  /** The damage already rolled for the caster, when it deals any. */
  damage: number | null;
}

/** "Aelar usou Sopro de Fogo (12 de dano): Reflexos básico CD 17 de Goblin, Warg", with Rolar salvamentos and Ignorar. */
export function showSaveNotice(question: SaveAsk, answer: (roll: boolean) => void): { hide(): void } {
  return showConfirmNotice({
    text: (line) => {
      line.appendText(`${question.player} usou ${question.ability}${question.damage !== null ? ` (${question.damage} de dano)` : ''}. `);
      line.createEl('strong', { text: question.save });
      line.appendText(` de ${question.targets.join(', ')}.`);
    },
    answers: [
      { label: 'Rolar salvamentos', cta: true, run: () => answer(true) },
      { label: 'Ignorar', run: () => answer(false) },
    ],
  });
}

export interface SaveOutcome {
  target: string;
  /** "Falha crítica (8)". */
  outcome: string;
  dealt: number;
  /** Conditions given and what the GM applies by hand. */
  notes: readonly string[];
}

/** Each target's save and its share of the damage, with Aplicar (each its own) and Ignorar. */
export function showSaveDamageNotice(ability: string, rows: readonly SaveOutcome[], answer: (apply: boolean) => void, kind: 'damage' | 'heal' = 'damage'): { hide(): void } {
  const total = rows.reduce((sum, row) => sum + row.dealt, 0);
  return showConfirmNotice({
    text: (line) => {
      line.createEl('strong', { text: `${ability}:` });
      const list = line.createEl('ul', { cls: 'atlas-connect-save-rows' });
      for (const row of rows) {
        const item = list.createEl('li');
        item.appendText(`${row.target}: ${row.outcome}`);
        if (row.dealt > 0 && kind === 'damage') item.appendText(` · ${row.dealt} de dano`);
        for (const note of row.notes) item.createDiv({ cls: 'atlas-connect-save-note', text: note });
      }
    },
    answers: total > 0 ? [
      { label: kind === 'heal' ? 'Aplicar cura' : 'Aplicar dano', cta: true, run: () => answer(true) },
      { label: 'Ignorar', run: () => answer(false) },
    ] : [{ label: 'Ok', cta: true, run: () => answer(false) }],
  });
}
