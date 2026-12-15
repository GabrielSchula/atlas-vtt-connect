// online-client/profileView.mts
/**
 * Fork (GabrielSchula): the player's side column laid out as Atlas Online's, from the numbers of a PF2e sheet
 * (`PlayProfile`): who the character is, CA, Percepção and Iniciativa, then the saves, the attributes and the skills,
 * each value in its own column and rolled by a dice button beside it. A roll is asked for as the card's own roll of
 * that name (what clicking the value on the card asked for), or the sheet's save or skill; the GM rolls only what its
 * own sheet holds. Text only, never markup.
 */
import type { PlayProfile, ProfileSkill } from '../packages/atlas-host/src/sheets/playSheet';
import type { SheetRollRef, TokenSheet } from '../packages/atlas-host/src/sheets/sheets';

/** Wires a dice button to ask the GM for `ref` (the side column's `wireRoll`). */
export type ProfileRollBinder = (button: HTMLElement, ref: SheetRollRef, title: string, advantage: boolean) => void;

const SVG = 'http://www.w3.org/2000/svg';
const ATTRIBUTES = ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'] as const;
const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const signed = (value: number): string => (value >= 0 ? `+${value}` : `−${Math.abs(value)}`);

/** A d20, drawn as Atlas Online draws its dice buttons. */
function diceIcon(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of ['M12 2 21 7v10l-9 5-9-5V7z', 'M12 2 7.5 9.5h9zM7.5 9.5 3 17M16.5 9.5 21 17M7.5 9.5 12 17l4.5-7.5M3 17h18M12 17v5']) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** Where a value stands in a list of the sheet: the list's name, its place in it, it and the list's values. */
export interface ProfilePlace { group: string; position: number; value: number; values: number[] }
const valueOf = (text: string): number => (/^\s*[+−–-]?\s*\d+\s*$/.test(text) ? Number.parseInt(text.replace(/[−–]/g, '-').replace(/\s/g, ''), 10) : NaN);

/** The roll of the card (or the sheet) a value of the profile stands for; null where there is none to ask for. */
export function profileRoll(entry: TokenSheet, label: string, kind: 'save' | 'skill' | 'other',
  place?: ProfilePlace): SheetRollRef | null {
  const wanted = plain(label);
  const rolls = entry.card?.rolls ?? [];
  // A list of the card (Salvamentos, Perícias, Modificadores) names each of its rolls after the list: the n-th roll so
  // named is the n-th value, when it shows that value.
  if (place) {
    const group = plain(place.group);
    const named = rolls.map((roll, index) => ({ roll, index })).filter(({ roll }) => plain(roll.label) === group);
    const found = named[place.position];
    const shown = found ? valueOf(found.roll.text) : NaN;
    if (found && (Number.isNaN(shown) || shown === place.value)) return { kind: 'card', index: found.index, text: found.roll.text };
    // Else the run of the card's rolls that shows the whole list's values, one after another.
    const values = rolls.map((roll) => valueOf(roll.text));
    for (let start = 0; start + place.values.length <= values.length; start += 1) {
      if (place.values.every((value, at) => values[start + at] === value)) {
        const roll = rolls[start + place.position];
        if (roll) return { kind: 'card', index: start + place.position, text: roll.text };
      }
    }
  }
  // The card's roll of that name; else one whose name ends with it ("Modificadores: FOR").
  let card = rolls.findIndex((roll) => plain(roll.label) === wanted);
  if (card < 0) card = rolls.findIndex((roll) => new RegExp(`(^|[\\s:(·-])${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)?$`).test(plain(roll.label)));
  if (card >= 0 && entry.card) return { kind: 'card', index: card, text: entry.card.rolls[card]?.text ?? '' };
  const list = kind === 'save' ? entry.sheet?.saves : kind === 'skill' ? entry.sheet?.skills : undefined;
  const index = list?.findIndex((bonus) => plain(bonus.label) === wanted) ?? -1;
  return index >= 0 && kind !== 'other' ? { kind, index } : null;
}

/** The side column's character part, below the hit points. */
export function profileContent(entry: TokenSheet, profile: PlayProfile, doc: Document, bind: ProfileRollBinder, restHp?: number): HTMLElement {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const dice = (label: string, kind: 'save' | 'skill' | 'other', place?: ProfilePlace): HTMLElement => {
    const ref = profileRoll(entry, label, kind, place);
    if (!ref) return el('span', 'pf-dice is-none');
    const button = el('button', 'pf-dice');
    button.type = 'button';
    button.append(diceIcon(doc));
    bind(button, ref, label, true);
    button.setAttribute('aria-label', `Rolar ${label}`);
    return button;
  };
  const section = (title: string): HTMLElement => {
    const box = el('section', 'pf-section');
    box.append(el('h4', 'pf-heading', title));
    return box;
  };
  const root = el('div', 'pf-profile');

  if (profile.lines.length > 0 || profile.keywords.length > 0) {
    const who = el('div', 'pf-who');
    for (const line of profile.lines) who.append(el('p', 'pf-line', line.join(' · ')));
    if (profile.keywords.length > 0) {
      const chips = el('div', 'pf-chips');
      for (const word of profile.keywords) chips.append(el('span', 'pf-chip', word));
      who.append(chips);
    }
    root.append(who);
  }

  // The numbers at a glance: CA, Percepção, Iniciativa; then speed, class DC, hero points, the rest's hit points.
  const stat = (label: string, value: string, roll?: HTMLElement): HTMLElement => {
    const box = el('div', 'pf-stat');
    box.append(el('span', 'pf-stat-label', label));
    const line = el('span', 'pf-stat-line');
    line.append(el('span', 'pf-stat-value', value));
    if (roll) line.append(roll);
    box.append(line);
    return box;
  };
  const top = el('div', 'pf-stats');
  if (profile.ac !== undefined) top.append(stat('CA', String(profile.ac)));
  if (profile.perception !== undefined) top.append(stat('Percepção', signed(profile.perception), dice('Percepção', 'other')));
  if (profile.initiative !== undefined) top.append(stat('Iniciativa', signed(profile.initiative), dice('Iniciativa', 'other')));
  if (top.hasChildNodes()) root.append(top);
  const more = el('div', 'pf-stats is-small');
  if (profile.speed) more.append(stat('Velocidade', profile.speed));
  if (profile.classDc !== undefined) more.append(stat('CD de classe', String(profile.classDc)));
  if (profile.heroPoints !== undefined) more.append(stat('Heroísmo', String(profile.heroPoints)));
  if (restHp !== undefined) more.append(stat('PV no descanso', String(restHp)));
  if (more.hasChildNodes()) root.append(more);

  const RANK_NAMES: Record<string, string> = { U: 'Destreinado', T: 'Treinado', E: 'Especialista', M: 'Mestre', L: 'Lendário' };
  const SHORT: Record<string, string> = { Armadura: 'Arm', Outros: 'Outros' };
  // Between a skill's name and its total: its proficiency (T +3) and the other parts of the total (DES +4, Arm −2).
  const parts = (item: ProfileSkill): HTMLElement => {
    const cell = el('span', 'pf-row-parts');
    const said: string[] = [];
    if (item.rank) {
      // The proficiency bonus is the rank's (+2, +4, +6, +8) plus the level, each shown: T +2 · Nível +1.
      const level = item.rank !== 'U' && profile.level !== undefined ? profile.level : 0;
      const rank = el('span', `pf-rank is-${item.rank.toLowerCase()}`, item.rank);
      const prof = el('span', 'pf-part');
      prof.append(rank, el('span', 'pf-part-value', signed((item.prof ?? 0) - level)));
      cell.append(prof);
      said.push(`${RANK_NAMES[item.rank] ?? item.rank} ${signed((item.prof ?? 0) - level)}`);
      if (level) {
        const piece = el('span', 'pf-part');
        piece.append(el('span', 'pf-part-label', 'Nív'), el('span', 'pf-part-value', signed(level)));
        cell.append(piece);
        said.push(`Nível ${signed(level)}`);
      }
    }
    for (const part of item.parts ?? []) {
      const piece = el('span', 'pf-part');
      piece.append(el('span', 'pf-part-label', SHORT[part.label] ?? part.label), el('span', 'pf-part-value', signed(part.value)));
      cell.append(piece);
      said.push(`${part.label} ${signed(part.value)}`);
    }
    if (said.length > 0) cell.setAttribute('aria-label', said.join(', '));
    return cell;
  };
  const rows = (title: string, list: (ProfileSkill | { label: string; bonus: number })[], kind: 'save' | 'skill'): void => {
    if (list.length === 0) return;
    const box = section(title);
    const table = el('div', 'pf-rows');
    const detailed = list.some((item) => 'parts' in item && item.parts);
    if (detailed) table.classList.add('has-parts');
    for (const [position, item] of list.entries()) {
      const row = el('div', 'pf-row');
      row.append(el('span', 'pf-row-label', item.label));
      if (detailed) row.append(parts(item));
      row.append(el('span', 'pf-row-value', signed(item.bonus)), dice(item.label, kind, { group: title, position, value: item.bonus, values: list.map((each) => each.bonus) }));
      table.append(row);
    }
    box.append(table);
    root.append(box);
  };
  rows('Salvamentos', profile.saves, 'save');

  if (profile.attributes) {
    const box = section('Atributos');
    const grid = el('div', 'pf-attributes');
    profile.attributes.forEach((mod, index) => {
      const name = ATTRIBUTES[index] ?? '';
      const cell = el('div', 'pf-attribute');
      cell.append(el('span', 'pf-attribute-name', name), el('span', 'pf-attribute-value', signed(mod)), dice(name, 'other', { group: 'Modificadores', position: index, value: mod, values: profile.attributes ?? [] }));
      grid.append(cell);
    });
    box.append(grid);
    root.append(box);
  }

  rows('Perícias', profile.skills, 'skill');

  if (profile.spellDc !== undefined || profile.spellAttack !== undefined) {
    const box = section('Magia');
    const table = el('div', 'pf-rows');
    if (profile.spellDc !== undefined) {
      const row = el('div', 'pf-row');
      row.append(el('span', 'pf-row-label', 'CD de magia'), el('span', 'pf-row-value', String(profile.spellDc)), el('span', 'pf-dice is-none'));
      table.append(row);
    }
    if (profile.spellAttack !== undefined) {
      const row = el('div', 'pf-row');
      row.append(el('span', 'pf-row-label', 'Ataque de magia'), el('span', 'pf-row-value', signed(profile.spellAttack)), dice('Ataque de magia', 'other'));
      table.append(row);
    }
    box.append(table);
    root.append(box);
  }

  for (const fact of profile.facts) {
    const box = section(fact.label);
    box.append(el('p', 'pf-fact', fact.text));
    root.append(box);
  }
  return root;
}
