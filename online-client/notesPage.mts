// online-client/notesPage.mts
/**
 * Fork (GabrielSchula): the player's notebook on the Personagem page, as Atlas Online's Notas: notes apart, each with
 * a title, a search over them, a new note, and a note opened to write it. Kept in the character's sheet (`notas`);
 * each change is a request (`sheet-edit`) the GM's Atlas checks and writes. Text only, never markup.
 */
import { PLAY_LIMITS, type PlayNote, type PlayState } from '../packages/atlas-host/src/sheets/playSheet';
import type { EditSender } from './playView.mts';

interface NotebookView {
  query: string;
  /** The note open to write, or null: the list. */
  open: string | null;
  /** A note asked for but not come back with the sheet yet. */
  pending: PlayNote | null;
  /** What the player wrote that the GM's Atlas has not sent back yet, by note. */
  drafts: Map<string, { title: string; text: string }>;
}
const views = new Map<string, NotebookView>();
const viewOf = (tokenId: string): NotebookView => {
  let view = views.get(tokenId);
  if (!view) views.set(tokenId, (view = { query: '', open: null, pending: null, drafts: new Map() }));
  return view;
};

const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const newId = (): string => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const when = (ms: number | undefined): string => {
  if (!ms) return '';
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** The notebook: the list of notes, or the one open. `rerender` draws the page again (a note opened or closed). */
export function notesMain(tokenId: string, play: PlayState, doc: Document, send: EditSender, rerender: () => void): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const view = viewOf(tokenId);
  const notes = play.notebook ?? [];
  if (view.pending && notes.some((note) => note.id === view.pending?.id)) view.pending = null;
  const root = el('div', 'nb');
  const heading = el('h3', 'pp-label');
  heading.append(el('span', '', 'Notas'));
  root.append(heading);

  const open = view.open ? notes.find((note) => note.id === view.open) ?? (view.pending?.id === view.open ? view.pending : null) : null;
  if (view.open && !open) view.open = null;
  if (open) {
    root.append(editor(open));
    return root;
  }

  const bar = el('div', 'nb-bar');
  const search = el('input', 'pp-search');
  search.type = 'search';
  search.placeholder = 'Buscar…';
  search.value = view.query;
  search.setAttribute('aria-label', 'Buscar nas notas');
  const add = el('button', 'pp-button is-primary', '+ Nova nota');
  add.type = 'button';
  bar.append(search, add);
  root.append(bar);
  const create = (): void => {
    if (notes.length >= PLAY_LIMITS.noteCount) return;
    const note: PlayNote = { id: newId(), title: '', text: '' };
    if (!send({ op: 'note-add', id: note.id, title: '', text: '' })) return;
    view.pending = note;
    view.open = note.id;
    rerender();
    doc.querySelector<HTMLInputElement>('.nb-title')?.focus();
  };
  add.addEventListener('click', create);
  add.disabled = notes.length >= PLAY_LIMITS.noteCount;

  if (notes.length === 0) {
    const empty = el('div', 'nb-empty');
    empty.append(el('p', 'player-page-empty', 'Nenhuma nota ainda. Guarde aqui nomes, pistas e planos para a próxima sessão.'));
    const write = el('button', 'pp-button', 'Escreva uma nota');
    write.type = 'button';
    write.addEventListener('click', create);
    empty.append(write);
    root.append(empty);
    return root;
  }
  const list = el('div', 'nb-list');
  const none = el('p', 'player-page-empty', 'Nenhuma nota encontrada.');
  const cards: { card: HTMLElement; words: string }[] = [];
  for (const note of notes) {
    const card = el('button', 'nb-card');
    card.type = 'button';
    card.append(el('span', 'nb-card-title', note.title || 'Sem título'));
    const preview = note.text.replace(/\s+/g, ' ').trim();
    card.append(el('span', 'nb-card-text', preview ? (preview.length > 180 ? `${preview.slice(0, 180)}…` : preview) : 'Vazia'));
    if (note.updated) card.append(el('span', 'nb-card-date', when(note.updated)));
    card.addEventListener('click', () => {
      view.open = note.id;
      rerender();
    });
    list.append(card);
    cards.push({ card, words: plain(`${note.title} ${note.text}`) });
  }
  const filter = (): void => {
    view.query = search.value;
    const words = plain(search.value).split(/\s+/).filter(Boolean);
    for (const { card, words: text } of cards) card.hidden = !words.every((word) => text.includes(word));
    none.hidden = cards.some(({ card }) => !card.hidden);
  };
  search.addEventListener('input', filter);
  filter();
  root.append(list, none);
  return root;

  function editor(note: PlayNote): HTMLElement {
    const box = el('div', 'nb-editor');
    const top = el('div', 'nb-editor-bar');
    const back = el('button', 'pp-button', '← Todas as notas');
    back.type = 'button';
    const date = el('span', 'nb-card-date', note.updated ? `Editada em ${when(note.updated)}` : '');
    const remove = el('button', 'pp-button is-danger', 'Apagar');
    remove.type = 'button';
    top.append(back, date, remove);
    const draft = view.drafts.get(note.id);
    const title = el('input', 'nb-title');
    title.type = 'text';
    title.maxLength = PLAY_LIMITS.noteTitle;
    title.placeholder = 'Título';
    title.setAttribute('aria-label', 'Título da nota');
    title.value = draft?.title ?? note.title;
    title.addEventListener('focus', () => { if (title.value === 'Sem título') title.select(); });
    const text = el('textarea', 'nb-text');
    text.maxLength = PLAY_LIMITS.notes;
    text.placeholder = 'Escreva aqui…';
    text.setAttribute('aria-label', 'Texto da nota');
    text.value = draft?.text ?? note.text;
    const hint = el('p', 'nb-hint', 'Salva ao sair do campo · Ctrl+Enter');
    const save = (): void => {
      const next = { title: title.value, text: text.value };
      if (next.title === note.title && next.text === note.text) {
        view.drafts.delete(note.id);
        return;
      }
      view.drafts.set(note.id, next);
      if (send({ op: 'note-edit', id: note.id, title: next.title.slice(0, PLAY_LIMITS.noteTitle), text: next.text.slice(0, PLAY_LIMITS.notes) })) {
        hint.textContent = 'Salvando…';
      }
    };
    for (const field of [title, text]) {
      field.addEventListener('change', save);
      field.addEventListener('keydown', (event: Event) => {
        const key = event as KeyboardEvent;
        if (key.key === 'Enter' && (key.ctrlKey || key.metaKey)) {
          event.preventDefault();
          save();
        }
      });
    }
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        text.focus();
      }
    });
    back.addEventListener('click', () => {
      save();
      view.open = null;
      rerender();
    });
    remove.addEventListener('click', () => {
      if (!remove.classList.contains('is-confirm')) {
        remove.classList.add('is-confirm');
        remove.textContent = 'Confirmar';
        window.setTimeout(() => {
          remove.classList.remove('is-confirm');
          remove.textContent = 'Apagar';
        }, 3000);
        return;
      }
      if (!send({ op: 'note-remove', id: note.id })) return;
      view.drafts.delete(note.id);
      view.open = null;
      rerender();
    });
    // What the GM's Atlas sent back: a draft it holds is no longer needed.
    if (draft && draft.title === note.title && draft.text === note.text) view.drafts.delete(note.id);
    box.append(top, title, text, hint);
    return box;
  }
}
