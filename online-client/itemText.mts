// online-client/itemText.mts
/**
 * Fork (GabrielSchula): an inventory item's words as the sheets write them, in the table's description standard: one
 * field per line ("**Dano:** 1d6 de ácido<br>"), the label in bold. Drawn as text nodes only, never as markup: `<br>`
 * breaks the line, `**…**` is set in bold, anything else (other tags included) stays plain text.
 */

/** The lines of `text`: its `<br>` (or new lines) as breaks; each line split into plain and bold runs. */
export function itemLines(text: string): { bold: boolean; text: string }[][] {
  return text.split(/<br\s*\/?>|\n/i).map((line) => line.trim()).filter(Boolean).map((line) =>
    line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => /^\*\*[^*]+\*\*$/.test(part)
      ? { bold: true, text: part.slice(2, -2) }
      : { bold: false, text: part }));
}

/** The words without the marks, for searching and for one-line previews. */
export function plainItemText(text: string | undefined): string {
  return itemLines(text ?? '').map((line) => line.map((part) => part.text).join('')).join(' · ');
}

/** `text` drawn as lines in a block of class `cls`. */
export function itemDescription(doc: Document, text: string, cls: string): HTMLElement {
  const block = doc.createElement('div');
  block.className = cls;
  for (const line of itemLines(text)) {
    const row = doc.createElement('div');
    row.className = 'item-line';
    for (const part of line) {
      if (part.bold) {
        const strong = doc.createElement('strong');
        strong.textContent = part.text;
        row.append(strong);
      } else row.append(doc.createTextNode(part.text));
    }
    block.append(row);
  }
  return block;
}

/** The traits as tags, or null when there are none. */
export function itemTraits(doc: Document, traits: readonly string[] | undefined): HTMLElement | null {
  if (!traits || traits.length === 0) return null;
  const row = doc.createElement('div');
  row.className = 'item-traits';
  for (const trait of traits) {
    const tag = doc.createElement('span');
    tag.className = 'item-trait';
    tag.textContent = trait;
    row.append(tag);
  }
  return row;
}
