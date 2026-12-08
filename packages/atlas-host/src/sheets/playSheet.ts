/**
 * The playing part of a player's sheet (GabrielSchula's fork): what changes at the table and the player keeps up
 * themselves — hit points, temporary hit points, the uses of their counters (spell slots, focus points), coins,
 * inventory and notes. Sent with the sheet (`TokenSheet.play`); changed only by asking the GM (`sheet-edit`), whose
 * Atlas checks the player controls the token and writes the change: hit points on the token, the rest in the
 * frontmatter of the note the token links.
 *
 * Frontmatter fields (the PF2e character template's): `usos` [{ name, max, used }], `items` [{ name, desc, qtd }],
 * `moedas` { pl, po, pp, pc }, `pv_temp`, `anotacoes`. Pure; the page bundles it too.
 */

export const PLAY_LIMITS = {
  uses: 24,
  items: 80,
  itemName: 80,
  notes: 4000,
  maxQty: 9999,
  maxCoins: 9_999_999,
  maxHp: 99_999,
  /** Edits a player may ask for per second. */
  editsPerSecond: 6,
} as const;

export const COINS = ['pl', 'po', 'pp', 'pc'] as const;
export type Coin = typeof COINS[number];

export interface PlayUse {
  name: string;
  max: number;
  used: number;
}

export interface PlayItem {
  name: string;
  qty: number;
}

export interface PlayState {
  /** The token's hit points; null when it has none. */
  hp: { current: number; max: number } | null;
  temp: number;
  uses: PlayUse[];
  coins: Record<Coin, number>;
  items: PlayItem[];
  notes: string;
}

export type SheetEdit =
  /** Damage (negative, temporary hit points go first) or healing (positive, up to the most). */
  | { op: 'hp'; delta: number }
  | { op: 'temp'; value: number }
  | { op: 'use'; index: number; name: string; used: number }
  | { op: 'coin'; coin: Coin; value: number }
  | { op: 'item-add'; name: string; qty: number }
  /** An item is named as well as placed: a list that changed meanwhile refuses the edit, never changes another item. */
  | { op: 'item-qty'; index: number; name: string; qty: number }
  | { op: 'item-remove'; index: number; name: string }
  | { op: 'notes'; text: string };

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

function count(value: unknown, max: number): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(number) ? Math.max(0, Math.min(max, Math.trunc(number))) : 0;
}

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  // Control characters out, as `text` in sheets.ts does.
  const kept = [...String(value)].filter((char) => { const code = char.charCodeAt(0); return code >= 32 && code !== 127; }).join('');
  return kept.trim().slice(0, max);
}

/** The token's hit points, as Atlas keeps them (`resources.hp`, or `hp` on a saved token). */
export function tokenHp(token: unknown): { current: number; max: number } | null {
  if (!isObject(token)) return null;
  const resources = isObject(token.resources) ? token.resources : null;
  const hp = resources && isObject(resources.hp) ? resources.hp : isObject(token.hp) ? token.hp : null;
  if (!hp || typeof hp.current !== 'number' || typeof hp.max !== 'number' || !Number.isFinite(hp.current) || !Number.isFinite(hp.max)) return null;
  return { current: hp.current, max: hp.max };
}

/** What the player is sent of the note's frontmatter and the token's hit points. */
export function readPlayState(frontmatter: unknown, hp: { current: number; max: number } | null): PlayState {
  const fm = isObject(frontmatter) ? frontmatter : {};
  const uses: PlayUse[] = [];
  if (Array.isArray(fm.usos)) {
    for (const entry of fm.usos) {
      if (!isObject(entry)) continue;
      const max = count(entry.max, 99);
      if (max < 1) continue;
      uses.push({ name: clean(entry.name, PLAY_LIMITS.itemName) || 'Usos', max, used: Math.min(max, count(entry.used, 99)) });
      if (uses.length >= PLAY_LIMITS.uses) break;
    }
  }
  const items: PlayItem[] = [];
  if (Array.isArray(fm.items)) {
    for (const entry of fm.items) {
      const name = clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName);
      if (!name) continue;
      items.push({ name, qty: isObject(entry) && entry.qtd !== undefined ? count(entry.qtd, PLAY_LIMITS.maxQty) : 1 });
      if (items.length >= PLAY_LIMITS.items) break;
    }
  }
  const money = isObject(fm.moedas) ? fm.moedas : {};
  const coins = Object.fromEntries(COINS.map((coin) => [coin, count(money[coin], PLAY_LIMITS.maxCoins)])) as Record<Coin, number>;
  return {
    hp: hp ? { current: Math.max(0, Math.round(hp.current)), max: Math.max(0, Math.round(hp.max)) } : null,
    temp: count(fm.pv_temp, PLAY_LIMITS.maxHp),
    uses, coins, items,
    notes: typeof fm.anotacoes === 'string' ? fm.anotacoes.slice(0, PLAY_LIMITS.notes) : '',
  };
}

/**
 * Applies an edit the GM took to the note's frontmatter (changed in place, as Obsidian's `processFrontMatter` hands it)
 * and returns the token's new current hit points, or null when they stay. False when the edit does not fit what the
 * note holds now (an item renamed, a counter gone): nothing is changed then.
 */
export function applySheetEdit(fm: Rec, edit: SheetEdit, hp: { current: number; max: number } | null): number | null | false {
  switch (edit.op) {
    case 'hp': {
      if (!hp) return false;
      if (edit.delta >= 0) return Math.min(hp.max, Math.max(hp.current, hp.current + edit.delta));
      const temp = count(fm.pv_temp, PLAY_LIMITS.maxHp);
      const fromTemp = Math.min(temp, -edit.delta);
      if (fromTemp > 0) fm.pv_temp = temp - fromTemp;
      return Math.max(0, hp.current - (-edit.delta - fromTemp));
    }
    case 'temp':
      fm.pv_temp = edit.value;
      return null;
    case 'use': {
      const list: unknown[] = Array.isArray(fm.usos) ? fm.usos : [];
      const kept = list.filter((entry): entry is Rec => isObject(entry) && count(entry.max, 99) >= 1);
      const entry = kept[edit.index];
      if (!isObject(entry) || (clean(entry.name, PLAY_LIMITS.itemName) || 'Usos') !== edit.name) return false;
      entry.used = Math.min(count(entry.max, 99), edit.used);
      return null;
    }
    case 'coin': {
      const money = isObject(fm.moedas) ? fm.moedas : {};
      money[edit.coin] = edit.value;
      fm.moedas = Object.fromEntries(COINS.map((coin) => [coin, count(money[coin], PLAY_LIMITS.maxCoins)]));
      return null;
    }
    case 'item-add': {
      const list: unknown[] = Array.isArray(fm.items) ? fm.items : [];
      if (list.length >= PLAY_LIMITS.items) return false;
      list.push({ name: edit.name, desc: '', qtd: edit.qty });
      fm.items = list;
      return null;
    }
    case 'item-qty':
    case 'item-remove': {
      const list: unknown[] | null = Array.isArray(fm.items) ? fm.items : null;
      // The index counts the items the player was sent: named ones only.
      const named = list ? list.flatMap((entry, at) => (clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName) ? [at] : [])) : [];
      const at = named[edit.index];
      if (!list || at === undefined) return false;
      const entry = list[at];
      if (clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName) !== edit.name) return false;
      if (edit.op === 'item-remove') list.splice(at, 1);
      else list[at] = isObject(entry) ? { ...entry, qtd: edit.qty } : { name: edit.name, desc: '', qtd: edit.qty };
      fm.items = list;
      return null;
    }
    case 'notes':
      fm.anotacoes = edit.text;
      return null;
  }
}

// ── Validation (both sides check what they receive) ─────────────────────

export function isSheetEdit(value: unknown): value is SheetEdit {
  if (!isObject(value)) return false;
  const name = (v: unknown): boolean => isText(v, PLAY_LIMITS.itemName) && v.trim().length > 0;
  switch (value.op) {
    case 'hp': return isInt(value.delta, -PLAY_LIMITS.maxHp, PLAY_LIMITS.maxHp) && value.delta !== 0;
    case 'temp': return isInt(value.value, 0, PLAY_LIMITS.maxHp);
    case 'use': return isInt(value.index, 0, PLAY_LIMITS.uses - 1) && name(value.name) && isInt(value.used, 0, 99);
    case 'coin': return (COINS as readonly unknown[]).includes(value.coin) && isInt(value.value, 0, PLAY_LIMITS.maxCoins);
    case 'item-add': return name(value.name) && isInt(value.qty, 1, PLAY_LIMITS.maxQty);
    case 'item-qty': return isInt(value.index, 0, PLAY_LIMITS.items - 1) && name(value.name) && isInt(value.qty, 0, PLAY_LIMITS.maxQty);
    case 'item-remove': return isInt(value.index, 0, PLAY_LIMITS.items - 1) && name(value.name);
    case 'notes': return isText(value.text, PLAY_LIMITS.notes);
    default: return false;
  }
}

export function isPlayState(value: unknown): value is PlayState {
  if (!isObject(value)) return false;
  const { hp, coins } = value;
  return (hp === null || (isObject(hp) && isInt(hp.current, 0, PLAY_LIMITS.maxHp) && isInt(hp.max, 0, PLAY_LIMITS.maxHp)))
    && isInt(value.temp, 0, PLAY_LIMITS.maxHp)
    && Array.isArray(value.uses) && value.uses.length <= PLAY_LIMITS.uses
    && value.uses.every((use) => isObject(use) && isText(use.name, PLAY_LIMITS.itemName) && isInt(use.max, 1, 99) && isInt(use.used, 0, use.max))
    && isObject(coins) && COINS.every((coin) => isInt(coins[coin], 0, PLAY_LIMITS.maxCoins))
    && Array.isArray(value.items) && value.items.length <= PLAY_LIMITS.items
    && value.items.every((item) => isObject(item) && isText(item.name, PLAY_LIMITS.itemName) && isInt(item.qty, 0, PLAY_LIMITS.maxQty))
    && isText(value.notes, PLAY_LIMITS.notes);
}
