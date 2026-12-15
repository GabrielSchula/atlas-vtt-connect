// online-client/actionPanel.mts
/**
 * Era das Cinzas (PF2e): what a character can do, read from Atlas's card of their sheet, for the Ações menu of the
 * toolbar (`actionsView.mts`). Golpes, ações, reações and magias are all listed, each with its PF2e action cost; the
 * entries' rolls (their Bônus and Dano, a die in their text, the spell attack) become buttons; an entry's words open
 * under it. Habilidades and talentos also appear when they have no roll. A button stands for one of the card's own
 * dice links (its index): the GM's Atlas reads the formula again from its own copy of the sheet, so nothing here
 * decides a number. Text only: the card's markup is read, never shown.
 */

/** The card's blocks that hold actions, by their field (`data-prop`), in the menu's order; `all`: list entries that roll nothing too. */
const GROUPS: readonly { prop: string; title: string; all: boolean }[] = [
  { prop: 'attacks', title: 'Golpes', all: true },
  { prop: 'actions', title: 'Ações', all: true },
  { prop: 'reactions', title: 'Reações', all: true },
  { prop: 'spellattack', title: 'Magias', all: false },
  { prop: 'magic', title: 'Magias', all: true },
  { prop: 'features', title: 'Habilidades', all: true },
  { prop: 'feats', title: 'Talentos', all: true },
];

export interface ActionRoll {
  /** The card's roll index. */
  index: number;
  label: string;
  kind: 'attack' | 'damage' | 'other';
}

export interface ActionEntry {
  name: string;
  /** PF2e's action glyphs: ◆ ◆◆ ◆◆◆, ◆–◆◆◆, ⟲ (reaction), ◇ (free); '' when its name says none. */
  cost: string;
  text: string;
  rolls: ActionRoll[];
  /** The entry's extras as the card shows them (Bônus, Dano, Traços…), label and value, in order. */
  extras: { label: string; text: string }[];
  /** The card's field it came from (`attacks`, `actions`…). */
  prop: string;
}

export interface ActionGroup {
  title: string;
  entries: ActionEntry[];
}

/** An entry's cost, from the end of its name ("Espada longa · 1 ação"). */
export function costOf(name: string): { name: string; cost: string } {
  const match = /\s*·\s*(.+)$/.exec(name);
  if (!match) return { name, cost: '' };
  const said = match[1]!.toLowerCase();
  const n = /(\d)\s*(?:a\s*(\d)\s*)?aç/.exec(said);
  const cost = /reaç/.test(said) ? '⟲' : /livre|free/.test(said) ? '◇'
    : n ? (n[2] ? `${'◆'.repeat(Number(n[1]))}–${'◆'.repeat(Number(n[2]))}` : '◆'.repeat(Number(n[1]))) : match[1]!;
  return { name: name.slice(0, match.index).trim(), cost };
}

function rollOf(link: Element): ActionRoll | null {
  const index = Number.parseInt((link as HTMLElement).dataset.connectRoll ?? '', 10);
  if (!Number.isInteger(index)) return null;
  const extra = link.closest('.atlas-sb-entry-extra')?.querySelector('.atlas-sb-entry-extra-label')?.textContent?.trim() ?? '';
  const text = link.textContent?.trim() ?? '';
  if (/^b[ôo]nus$/i.test(extra) || /^ataque/i.test(extra)) return { index, label: `Ataque ${text}`, kind: 'attack' };
  if (/^dano$/i.test(extra)) return { index, label: `Dano ${text}`, kind: 'damage' };
  if (extra) return { index, label: `${extra} ${text}`, kind: 'other' };
  return { index, label: text, kind: /^[+-]?\d+$/.test(text) ? 'attack' : 'other' };
}

/** The groups of the card whose markup is in `root` (sanitized, its dice links carrying `data-connect-roll`). */
export function actionGroups(root: ParentNode): ActionGroup[] {
  const groups = new Map<string, ActionGroup>();
  for (const { prop, title, all } of GROUPS) {
    for (const block of Array.from(root.querySelectorAll(`[data-prop="${prop}"]`))) {
      const items = Array.from(block.querySelectorAll('.atlas-sb-trait'));
      for (const item of items.length > 0 ? items : [block]) {
        // A roll the entry offers: its Bônus/Dano, a die in its text ("cura 1d8"), or the stat itself (Ataque de magia).
        // A bare "+2" in a description ("+2 de bônus de circunstância") is a number Atlas made clickable, not an action.
        const rolls = Array.from(item.querySelectorAll('[data-connect-roll]'))
          .filter((link) => item === block || !!link.closest('.atlas-sb-entry-extra')
            || /\d*d\d/i.test((link as HTMLElement).dataset.formula ?? link.textContent ?? ''))
          .map(rollOf).filter((roll): roll is ActionRoll => roll !== null);
        if (!all && rolls.length === 0) continue;
        const rawName = item.querySelector('.atlas-sb-trait-name')?.textContent?.trim()
          || item.querySelector('[class*="label"]')?.textContent?.trim() || title;
        const parsed = costOf(rawName);
        const name = parsed.name;
        // A reaction says so by its block: its glyph even where its name carries no cost.
        const cost = parsed.cost || (prop === 'reactions' ? '⟲' : '');
        const extras = Array.from(item.querySelectorAll('.atlas-sb-entry-extra')).flatMap((extra) => {
          const label = extra.querySelector('.atlas-sb-entry-extra-label')?.textContent?.trim() ?? '';
          const value = (extra.textContent ?? '').trim().slice(label.length).trim();
          return value ? [{ label, text: value }] : [];
        });
        const text = Array.from(item.querySelectorAll('.atlas-sb-markdown'))
          .filter((part) => !part.closest('.atlas-sb-entry-extra'))
          .map((part) => part.textContent?.trim() ?? '').filter(Boolean).join(' ');
        let group = groups.get(title);
        if (!group) groups.set(title, (group = { title, entries: [] }));
        group.entries.push({ name, cost, text, rolls, extras, prop });
      }
    }
  }
  return [...groups.values()].filter((group) => group.entries.length > 0);
}
