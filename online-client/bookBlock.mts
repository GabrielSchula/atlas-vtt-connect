// online-client/bookBlock.mts
/**
 * Fork (GabrielSchula): an ability opened on the player's Habilidades page, laid out as the rulebooks lay one out: its
 * name and action symbol over a rule, its traits each in a framed box, the Strike's numbers, then its words, with
 * Requisitos, Acionamento and the degrees of success in bold at the head of their own lines. Text only, never markup.
 */
import { actionIcon } from './actionIcons.mts';
import type { ActionEntry } from './actionPanel.mts';

const KINDS: Record<string, string> = {
  Golpes: 'Golpe', Ataques: 'Golpe', Ações: 'Ação', Reações: 'Reação', Magias: 'Magia', Talentos: 'Talento', 'Ação livre': 'Ação livre', Atividade: 'Atividade',
  Habilidades: 'Habilidade', 'Habilidades de classe e ancestralidade': 'Habilidade',
};
/** The words the books set in bold at the head of a line, as the sheets write them ("Acionamento: …"). */
const LABELS = 'Requisitos|Requerimentos|Pré-requisitos|Acionamento|Gatilho|Frequência|Custo|Efeito|Alcance|Área|Alvos?|Duração|Defesa|Salvamento|Sucesso [Cc]r[ií]tico|Sucesso|Falha [Cc]r[ií]tica|Falha';
const LABEL = new RegExp(`(^|[.;!?]\\s+|\\n)(${LABELS})\\s*:\\s*`, 'g');
const DEGREES = /^(Sucesso|Falha)/;
const HEAD = /^(Requisitos|Requerimentos|Pré-requisitos|Acionamento|Gatilho|Frequência|Custo|Alcance|Área|Alvos?|Duração|Defesa|Salvamento)$/;

const titleCase = (label: string): string => label.replace(/\b(cr[ií]tic[oa])\b/i, (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase());
const isTraits = (label: string): boolean => /^(tra[çc]os?|traits?)$/i.test(label.trim());

/** The text cut where a bold label starts: the words before the first, then each label with its words. */
export function bookParts(text: string): { label: string | null; text: string }[] {
  const parts: { label: string | null; text: string }[] = [];
  let last = 0;
  let label: string | null = null;
  for (const match of text.matchAll(LABEL)) {
    const at = (match.index ?? 0) + (match[1]?.length ?? 0);
    const before = text.slice(last, at).trim();
    if (before || label) parts.push({ label, text: before });
    label = titleCase(match[2] ?? '');
    last = (match.index ?? 0) + match[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest || label) parts.push({ label, text: rest });
  return parts;
}

export function bookBlock(doc: Document, action: ActionEntry, group: string): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const book = el('article', 'bk');
  const title = el('header', 'bk-title');
  const name = el('h4', 'bk-name', action.name);
  const icon = action.cost ? actionIcon(doc, action.cost) : null;
  if (icon) name.append(icon);
  title.append(name, el('span', 'bk-kind', KINDS[group] ?? group.replace(/s$/, '')));
  book.append(title);

  const traits = action.extras.filter((extra) => isTraits(extra.label)).flatMap((extra) => extra.text.split(/[,;]/)).map((word) => word.trim()).filter(Boolean);
  if (traits.length > 0) {
    const row = el('div', 'bk-traits');
    for (const trait of traits) row.append(el('span', 'bk-trait', trait));
    book.append(row);
  }

  // The Strike's numbers as the books write a Strike: "Corpo a corpo ◆ +9, Dano 1d8+4".
  const numbers = action.extras.filter((extra) => !isTraits(extra.label));
  if (numbers.length > 0) {
    const line = el('p', 'bk-line');
    const strike = group === 'Golpes' || group === 'Ataques';
    numbers.forEach((extra, index) => {
      if (index > 0) line.append('; ');
      const bonus = /^b[oô]nus|ataque$/i.test(extra.label.trim());
      const ranged = /à distância|arremess|incremento/i.test(action.text);
      line.append(el('strong', '', strike && bonus ? (ranged ? 'À distância' : 'Corpo a corpo') : extra.label), ' ');
      if (strike && bonus && action.cost) {
        const symbol = actionIcon(doc, action.cost);
        if (symbol) line.append(symbol, ' ');
      }
      line.append(extra.text);
    });
    book.append(line);
  }

  // A requirement or trigger is its first sentence, as the books set it; what follows is the ability's words.
  const parts = bookParts(action.text).flatMap((part) => {
    if (part.label === null || !HEAD.test(part.label)) return [part];
    const cut = /[.!?](\s+)(?=[A-ZÀ-Ý])/.exec(part.text);
    if (!cut) return [part];
    const end = cut.index + 1;
    return [{ label: part.label, text: part.text.slice(0, end).trim() }, { label: null, text: part.text.slice(end).trim() }];
  });
  let headDone = false;
  for (const part of parts) {
    const isHead = part.label !== null && HEAD.test(part.label);
    if (!isHead && !headDone && book.querySelector('.bk-head')) {
      book.append(el('hr', 'bk-rule'));
      headDone = true;
    }
    const paragraph = el('p', part.label === null ? 'bk-text' : isHead ? 'bk-head' : DEGREES.test(part.label) ? 'bk-degree' : 'bk-text');
    if (part.label) paragraph.append(el('strong', '', part.label), ' ');
    paragraph.append(part.text);
    book.append(paragraph);
  }
  if (parts.length === 0 && numbers.length === 0) book.append(el('p', 'bk-text is-muted', 'Sem descrição.'));
  return book;
}
