// online-client/actionPanel.mts
/**
 * Era das Cinzas (PF2e): the "Ações" panel above Atlas's card of a player's sheet. It lists, grouped, the entries of
 * the card that roll something (Golpes, magias, ações, habilidades), each as a row of buttons, so a player finds what
 * their character can do without scrolling the whole stat block. Each button stands for one of the card's own dice
 * links: it is bound exactly as that link is (`bind`), and the GM's Atlas reads the formula again from its own copy
 * of the sheet, so nothing here decides a number. Nothing is drawn for a card with no such entries.
 */

/** The card's blocks that hold actions, by their field (`data-prop`), in the panel's order. */
const GROUPS: readonly (readonly [string, string])[] = [
  ['attacks', 'Golpes'],
  ['actions', 'Ações'],
  ['reactions', 'Reações'],
  ['magic', 'Magias'],
  ['spellattack', 'Magias'],
  ['features', 'Habilidades'],
  ['feats', 'Talentos'],
];

/** An entry's cost, from the end of its name ("Espada longa · 1 ação"): Pathfinder's action glyphs. */
function costOf(name: string): { name: string; cost: string } {
  const match = /\s*·\s*(.+)$/.exec(name);
  if (!match) return { name, cost: '' };
  const said = match[1]!.toLowerCase();
  const n = /(\d)\s*(?:a\s*(\d)\s*)?aç/.exec(said);
  const cost = /reaç/.test(said) ? '⟲' : /livre|free/.test(said) ? '◇' : n ? (n[2] ? `${'◆'.repeat(Number(n[1]))}–${'◆'.repeat(Number(n[2]))}` : '◆'.repeat(Number(n[1]))) : match[1]!;
  return { name: name.slice(0, match.index).trim(), cost };
}

/** A dice link's label in the panel: what its extra calls it ("Bônus" is the attack), else its own text. */
function labelOf(link: HTMLElement): { label: string; kind: string } {
  const extra = link.closest('.atlas-sb-entry-extra')?.querySelector('.atlas-sb-entry-extra-label')?.textContent?.trim() ?? '';
  const text = link.textContent?.trim() ?? '';
  if (/^b[ôo]nus$/i.test(extra) || /^ataque/i.test(extra)) return { label: `Ataque ${text}`, kind: 'attack' };
  if (/^dano$/i.test(extra)) return { label: `Dano ${text}`, kind: 'damage' };
  if (extra) return { label: `${extra} ${text}`, kind: 'other' };
  return { label: text, kind: /^[+-]?\d+$/.test(text) ? 'attack' : 'other' };
}

export type PanelBinder = (button: HTMLElement, index: number) => void;

/**
 * The panel for the card drawn in `host` (its shadow root), or null when the card has nothing to roll in those blocks.
 * `bind` wires a button as the card's dice link of that index is wired.
 */
export function actionPanel(host: HTMLElement, doc: Document, bind: PanelBinder): HTMLElement | null {
  const root = host.shadowRoot;
  if (!root) return null;
  const panel = doc.createElement('details');
  panel.className = 'sheet-actions';
  panel.open = true;
  const summary = doc.createElement('summary');
  summary.textContent = 'Ações';
  panel.append(summary);
  let any = false;
  const groups = new Map<string, HTMLElement>();
  const groupFor = (title: string): HTMLElement => {
    let group = groups.get(title);
    if (!group) {
      group = doc.createElement('div');
      group.className = 'sheet-actions-group';
      const heading = doc.createElement('div');
      heading.className = 'sheet-actions-title';
      heading.textContent = title;
      group.append(heading);
      groups.set(title, group);
    }
    return group;
  };
  for (const [prop, title] of GROUPS) {
    for (const block of Array.from(root.querySelectorAll<HTMLElement>(`[data-prop="${prop}"]`))) {
      // A list of entries (Golpes, Ações…), or a single stat (Ataque de magia).
      const items = Array.from(block.querySelectorAll<HTMLElement>('.atlas-sb-trait'));
      const rows = items.length > 0 ? items : [block];
      for (const item of rows) {
        // A roll the entry offers: its Bônus/Dano, a die in its text ("cura 1d8"), or a stat of its own (Ataque de magia).
        // A bare "+2" in a description ("+2 de bônus de circunstância") is a number Atlas made clickable, not an action.
        const links = Array.from(item.querySelectorAll<HTMLElement>('[data-connect-roll]')).filter((link) => item === block
          || !!link.closest('.atlas-sb-entry-extra') || /\d*d\d/i.test(link.dataset.formula ?? link.textContent ?? ''));
        if (links.length === 0) continue;
        const rawName = item.querySelector('.atlas-sb-trait-name')?.textContent?.trim()
          ?? item.querySelector('.atlas-sb-label, .atlas-sb-stat-label, [class*="label"]')?.textContent?.trim()
          ?? title;
        const { name, cost } = costOf(rawName);
        const row = doc.createElement('div');
        row.className = 'sheet-actions-row';
        const head = doc.createElement('span');
        head.className = 'sheet-actions-name';
        head.textContent = name;
        if (cost) {
          const glyph = doc.createElement('span');
          glyph.className = 'sheet-actions-cost';
          glyph.textContent = cost;
          head.append(' ', glyph);
        }
        const buttons = doc.createElement('span');
        buttons.className = 'sheet-actions-buttons';
        for (const link of links) {
          const index = Number.parseInt(link.dataset.connectRoll ?? '', 10);
          if (!Number.isInteger(index)) continue;
          const { label, kind } = labelOf(link);
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = `sheet-actions-button is-${kind}`;
          button.textContent = label;
          bind(button, index);
          buttons.append(button);
        }
        row.append(head, buttons);
        groupFor(title).append(row);
        any = true;
      }
    }
  }
  if (!any) return null;
  for (const group of groups.values()) panel.append(group);
  return panel;
}
