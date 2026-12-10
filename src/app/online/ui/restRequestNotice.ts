import { showConfirmNotice } from './confirmNotice';

/**
 * Fork: "Ana pede um descanso de 8 horas para Nix.", with Allow and Deny, until answered or hidden. A rest heals and
 * gives back every use; a Refocus one Focus Point. Names are text, never HTML.
 */
export function showRestRequestNotice(question: { player: string; character: string; kind: 'rest' | 'refocus' }, answer: (allow: boolean) => void): { hide(): void } {
  return showConfirmNotice({
    text: (line) => {
      line.appendText(question.kind === 'rest'
        ? `${question.player} pede um descanso de 8 horas para ${question.character}.`
        : `${question.player} pede Recarregar Foco (10 minutos) para ${question.character}.`);
    },
    warning: question.kind === 'rest' ? 'Permitir recupera PV, todos os usos e reduz Drenado e Condenado em 1.' : 'Permitir devolve 1 Ponto de Foco.',
    answers: [
      { label: 'Permitir', cta: true, run: () => answer(true) },
      { label: 'Negar', run: () => answer(false) },
    ],
  });
}
