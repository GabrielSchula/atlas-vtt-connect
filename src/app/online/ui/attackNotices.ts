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
