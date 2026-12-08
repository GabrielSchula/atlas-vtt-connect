import type { DoorAsk } from '../tools/DoorRequests';
import { showConfirmNotice } from './confirmNotice';

/** "Anna wants to open a door (locked).", with Allow and Deny, until answered or hidden. Names are text, never HTML. */
export function showDoorRequestNotice(question: DoorAsk, answer: (allow: boolean) => void): { hide(): void } {
  return showConfirmNotice({
    text: (line) => {
      line.appendText(`${question.player} quer ${question.opening ? 'abrir' : 'fechar'} uma porta.`);
    },
    warning: question.locked ? 'A porta está trancada: Permitir destranca.' : null,
    answers: [
      { label: 'Permitir', cta: true, run: () => answer(true) },
      { label: 'Negar', run: () => answer(false) },
    ],
  });
}
