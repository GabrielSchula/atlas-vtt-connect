/**
 * The playing part of a player's sheet (GabrielSchula's fork): what changes at the table and the player keeps up
 * themselves — hit points, temporary hit points, the uses of their counters (spell slots, focus points), coins,
 * inventory and notes. Sent with the sheet (`TokenSheet.play`); changed only by asking the GM (`sheet-edit`), whose
 * Atlas checks the player controls the token and writes the change: hit points on the token, the rest in the
 * frontmatter of the note the token links.
 *
 * Frontmatter fields (the PF2e character template's): `usos` [{ name, max, used }], `items` [{ name, desc, qtd }],
 * `moedas` { pl, po, pp, pc }, `pv_temp`, `descanso`, `anotacoes`, `missoes`. Pure; the page bundles it too.
 */

export const PLAY_LIMITS = {
  uses: 24,
  items: 80,
  missions: 30,
  missionDesc: 1000,
  itemName: 80,
  traits: 16,
  trait: 30,
  itemDesc: 1200,
  notes: 4000,
  /** Fork (the notebook): notes a character keeps, a note's title and its id. */
  noteCount: 40,
  /** The notebook's words sent at most: the newest notes first, the older ones left out (never cut short). */
  notebookChars: 40_000,
  noteTitle: 80,
  noteId: 40,
  maxQty: 9999,
  /** Fork (the alchemist's formula book): formulas sent at most. */
  formulas: 40,
  /** Fork (the prepared caster's spellbook): spells sent at most, and how many of one rank a day may hold. */
  spells: 120,
  slotsPerRank: 20,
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

/**
 * Fork (the alchemist): a formula of the character's formula book (frontmatter `formulas` [{name, desc}] or names).
 * How many are made is the inventory's item of that name (absent: none); `desc` is what a new one is written with.
 */
export interface PlayFormula {
  name: string;
  desc: string;
}

/**
 * Fork (a prepared caster, as the magus or the wizard): a spell of the spellbook (frontmatter `grimorio`
 * [{ name, circulo, preparada, usada }]). `rank` 0 is a cantrip; a focus spell (`circulo: foco`) is always at hand and
 * spends a Focus Point. `prep` is how many of the day's slots of its rank hold it (a cantrip: 0 or 1); `used` how many
 * of them were cast. Its words are the sheet's entry of that name (`magic`).
 */
export interface PlaySpell {
  name: string;
  rank: number;
  focus?: true;
  prep: number;
  used: number;
}

export interface PlayItem {
  name: string;
  qty: number;
  /** Optional on the wire so a new player page still accepts an older GM. */
  desc?: string;
  category?: 'weapon' | 'equipment' | 'utility' | 'consumable';
  /** Fork: the item's traits, shown as tags (frontmatter `traits`: "ácido, bomba" or a list). */
  traits?: string[];
}

/** Fork (Atlas Online's Espaços): where an item of the inventory is held or worn. Frontmatter `equipado`. */
export const EQUIP_SLOTS = ['main', 'off', 'ammo', 'armor'] as const;
export type EquipSlot = typeof EQUIP_SLOTS[number];
const SLOT_KEYS: Record<EquipSlot, string> = { main: 'mao_principal', off: 'mao_secundaria', ammo: 'municao', armor: 'armadura' };

/** Fork (Atlas Online's Notas): one of the character's notes. Frontmatter `notas` [{id, titulo, texto, atualizado}]. */
export interface PlayNote {
  id: string;
  title: string;
  text: string;
  /** When it was last written (ms since 1970); absent for a note written by hand in the frontmatter. */
  updated?: number;
}
/** The id the single notepad of older sheets (`anotacoes`) has as a note, until it is written again as one. */
export const LEGACY_NOTE_ID = 'anotacoes';
const NOTE_ID = /^[a-z0-9-]{1,40}$/;

/**
 * Fork (the player's side column, as Atlas Online's): the character's numbers and lines of a PF2e sheet, read from its
 * frontmatter so the page lays them out itself (each value with its dice button). Only these fields, each capped.
 */
export interface PlayProfile {
  level?: number;
  /** Ancestry, heritage, class; background, deity, size: each line's words, as the sheet writes them. */
  lines: string[][];
  keywords: string[];
  ac?: number;
  perception?: number;
  initiative?: number;
  speed?: string;
  classDc?: number;
  heroPoints?: number;
  saves: { label: string; bonus: number }[];
  /** The six modifiers, FOR to CAR; absent where the sheet has none. */
  attributes?: number[];
  /** A skill's total, with its proficiency (U, T, E, M, L and its bonus) and the parts that make the rest of it. */
  skills: ProfileSkill[];
  spellDc?: number;
  spellAttack?: number;
  /** Proficiências, Sentidos, Idiomas, Resistências: those the sheet fills. */
  facts: { label: string; text: string }[];
}
export interface ProfileSkill {
  label: string;
  bonus: number;
  rank?: SkillRank;
  /** The proficiency bonus: 0 untrained, the level + 2, 4, 6 or 8 trained to legendary. */
  prof?: number;
  /** The attribute's modifier (FOR…CAR), the armor's check penalty, the rest (items, a class feature). */
  parts?: { label: string; value: number }[];
}
export type SkillRank = 'U' | 'T' | 'E' | 'M' | 'L';
export const SKILL_RANKS: readonly SkillRank[] = ['U', 'T', 'E', 'M', 'L'];
export const PROFILE_LIMITS = { word: 80, keywords: 12, bonuses: 40, fact: 600, parts: 4 } as const;

const ATTRIBUTE_NAMES = ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'] as const;
const plainWord = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Each PF2e skill's attribute (the sheets' Portuguese names; a Saber is Inteligência). */
const SKILL_ATTRIBUTE: Record<string, number> = {
  acrobatismo: 1, arcanismo: 3, atletismo: 0, manufatura: 3, dissimulacao: 5, diplomacia: 5, intimidacao: 5, medicina: 4,
  natureza: 4, ocultismo: 3, performance: 5, religiao: 4, sociedade: 3, furtividade: 1, sobrevivencia: 4, ladroagem: 1,
};
/** The skills an armor's check penalty falls on (FOR and DES skills with the attack-free checks). */
const ARMOR_SKILLS = new Set(['acrobatismo', 'atletismo', 'furtividade', 'ladroagem']);
const RANK_WORDS: Record<string, SkillRank> = {
  u: 'U', t: 'T', e: 'E', m: 'M', l: 'L', destreinado: 'U', treinado: 'T', especialista: 'E', mestre: 'M', lendario: 'L',
};

/**
 * A skill's parts: its attribute's modifier, the armor's penalty and its proficiency. The rank is the sheet's
 * (`skillranks`) or the one the rest of the total fits (0, level + 2/4/6/8); `skillattrs` names another attribute where
 * a feature lets the skill use one (the Cirurgião's Medicina with INT). What is left, an item's bonus, is "Outros".
 */
function skillParts(label: string, bonus: number, fm: Rec, attributes: number[] | undefined, level: number | undefined): ProfileSkill {
  const key = plainWord(label);
  const overrides = isObject(fm.skillattrs) ? fm.skillattrs : {};
  const override = Object.entries(overrides).find(([name]) => plainWord(name) === key)?.[1];
  const named = typeof override === 'string' ? ATTRIBUTE_NAMES.indexOf(override.trim().toUpperCase() as typeof ATTRIBUTE_NAMES[number]) : -1;
  const index = named >= 0 ? named : key.startsWith('saber') ? 3 : SKILL_ATTRIBUTE[key];
  if (index === undefined || !attributes || level === undefined) return { label, bonus };
  const mod = attributes[index] ?? 0;
  const armor = ARMOR_SKILLS.has(key) && named < 0 ? Math.min(0, whole(fm.armorcheck, -10, 0) ?? 0) : 0;
  const ranks = isObject(fm.skillranks) ? fm.skillranks : {};
  const given = Object.entries(ranks).find(([name]) => plainWord(name) === key)?.[1];
  const profOf = (rank: SkillRank): number => (rank === 'U' ? 0 : level + 2 * SKILL_RANKS.indexOf(rank));
  let rank: SkillRank | undefined = typeof given === 'string' ? RANK_WORDS[plainWord(given)] : undefined;
  if (!rank) rank = SKILL_RANKS.find((candidate) => profOf(candidate) === bonus - mod - armor);
  const parts: { label: string; value: number }[] = [{ label: ATTRIBUTE_NAMES[index] ?? '', value: mod }];
  if (armor) parts.push({ label: 'Armadura', value: armor });
  const prof = rank ? profOf(rank) : 0;
  const rest = bonus - mod - armor - prof;
  if (rest !== 0) parts.push({ label: 'Outros', value: rest });
  return rank ? { label, bonus, rank, prof, parts } : { label, bonus, parts };
}

export interface PlayMission {
  name: string;
  desc: string;
  status: string;
}

export interface PlayState {
  /** The token's hit points; null when it has none. */
  hp: { current: number; max: number } | null;
  temp: number;
  uses: PlayUse[];
  coins: Record<Coin, number>;
  items: PlayItem[];
  missions?: PlayMission[];
  conditions?: Array<{ id: string; name: string; value: number | null }>;
  /** HP gained by the character template's eight-hour rest; absent in older templates. */
  restHp?: number;
  /** Fork: the item named in each slot (always one of `items`); absent from an older GM. */
  equipped?: Partial<Record<EquipSlot, string>>;
  /** Fork: the notebook, newest first; absent from an older GM. The older notepad comes in it as one note. */
  notebook?: PlayNote[];
  /** Fork: the numbers the side column lays out; absent from an older GM or a sheet with none of them. */
  profile?: PlayProfile;
  /** Fork (the alchemist): the formula book; absent from an older GM or a sheet with none. */
  formulas?: PlayFormula[];
  /** Fork (a prepared caster): the spellbook and the day's slots by rank (`espacos`, index 0 the cantrips). */
  spells?: PlaySpell[];
  slots?: number[];
  notes: string;
}

export type SheetEdit =
  /** Damage (negative, temporary hit points go first) or healing (positive, up to the most). */
  | { op: 'hp'; delta: number }
  | { op: 'temp'; value: number }
  | { op: 'use'; index: number; name: string; used: number }
  | { op: 'coin'; coin: Coin; value: number }
  | { op: 'item-add'; name: string; qty: number; desc?: string; category?: PlayItem['category'] }
  /** An item is named as well as placed: a list that changed meanwhile refuses the edit, never changes another item. */
  | { op: 'item-qty'; index: number; name: string; qty: number }
  | { op: 'item-remove'; index: number; name: string }
  | { op: 'rest' }
  | { op: 'refocus' }
  | { op: 'dying'; value: number }
  | { op: 'notes'; text: string }
  /** Fork: puts an item of the inventory in a slot, or empties it (`name` null). */
  | { op: 'equip'; slot: EquipSlot; name: string | null }
  /** Fork (the notebook): a new note, with an id the page made; writes it again; throws it away. */
  | { op: 'note-add'; id: string; title: string; text: string }
  | { op: 'note-edit'; id: string; title: string; text: string }
  | { op: 'note-remove'; id: string }
  /** Fork (a prepared caster): how many of the day's slots hold a spell of the book; how many of them were cast. */
  | { op: 'spell-prep'; index: number; name: string; prep: number }
  | { op: 'spell-use'; index: number; name: string; used: number };

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

function count(value: unknown, max: number): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return Number.isFinite(number) ? Math.max(0, Math.min(max, Math.trunc(number))) : 0;
}

/** `traits` as the sheets write it: "ácido, bomba" or a list of words. */
function traitList(value: unknown): string[] {
  const words = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return words.map((word) => clean(word, PLAY_LIMITS.trait)).filter(Boolean).slice(0, PLAY_LIMITS.traits);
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

/** A spellbook entry's rank: a number, `truque` (0) or `foco` (a focus spell); null when it is neither. */
function spellRank(value: unknown): { rank: number; focus?: true } | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10) return { rank: value };
  const text = clean(value, 20).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/^(truque|cantrip)/.test(text)) return { rank: 0 };
  if (/^(foco|focus)/.test(text)) return { rank: 1, focus: true };
  const number = /^(\d{1,2})/.exec(text);
  return number && Number(number[1]) <= 10 ? { rank: Number(number[1]) } : null;
}

/** The spellbook as the player is sent it, each spell with where it is in the frontmatter's list. */
function spellbookOf(fm: Rec): { at: number; spell: PlaySpell }[] {
  const found: { at: number; spell: PlaySpell }[] = [];
  const list: unknown[] = Array.isArray(fm.grimorio) ? fm.grimorio : [];
  list.forEach((entry, at) => {
    if (!isObject(entry) || found.length >= PLAY_LIMITS.spells) return;
    const name = clean(entry.name, PLAY_LIMITS.itemName);
    const rank = spellRank(entry.circulo ?? entry.rank);
    if (!name || !rank || found.some((each) => each.spell.name === name)) return;
    const written = entry.preparada === true ? 1 : count(entry.preparada, PLAY_LIMITS.slotsPerRank);
    const prep = rank.focus ? 1 : rank.rank === 0 ? Math.min(1, written) : written;
    const used = rank.focus || rank.rank === 0 ? 0 : Math.min(prep, count(entry.usada, PLAY_LIMITS.slotsPerRank));
    found.push({ at, spell: { name, rank: rank.rank, ...(rank.focus ? { focus: true as const } : {}), prep, used } });
  });
  return found;
}

/** The day's slots by rank (`espacos`: [cantrips, 1st, 2nd…]). */
function slotsOf(fm: Rec): number[] {
  return Array.isArray(fm.espacos) ? fm.espacos.slice(0, 11).map((value) => count(value, PLAY_LIMITS.slotsPerRank)) : [];
}

/** What the player is sent of the note's frontmatter and the token's hit points. */
export function readPlayState(frontmatter: unknown, hp: { current: number; max: number } | null,
  conditions: PlayState['conditions'] = []): PlayState {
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
    const attacks: unknown[] = Array.isArray(fm.attacks) ? fm.attacks : [];
    for (const entry of fm.items) {
      const name = clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName);
      if (!name) continue;
      const explicit = isObject(entry) ? clean(entry.categoria ?? entry.category, 40).toLowerCase() : '';
      const attack = attacks.find((value) => isObject(value) && clean(value.name, PLAY_LIMITS.itemName).toLowerCase().startsWith(name.toLowerCase()));
      const description = isObject(entry) ? clean(entry.desc, PLAY_LIMITS.itemDesc) : '';
      const category: PlayItem['category'] = explicit === 'arma' || explicit === 'weapon' ? 'weapon'
        : explicit === 'consumível' || explicit === 'consumivel' || explicit === 'consumable' ? 'consumable'
          : explicit === 'equipamento' || explicit === 'equipment' ? 'equipment'
            : explicit === 'utilidade' || explicit === 'utility' ? 'utility'
              : attack ? 'weapon' : /^(poção|pocao|elixir|bomba|pergaminho|ração|racao)\b/i.test(name) ? 'consumable'
                : /^(armadura|escudo|cota|cami[sç]ão)\b/i.test(`${name} ${description}`) ? 'equipment' : 'utility';
      const traits = isObject(entry) ? traitList(entry.traits) : [];
      items.push({ name, qty: isObject(entry) && entry.qtd !== undefined ? count(entry.qtd, PLAY_LIMITS.maxQty) : 1,
        desc: description || (isObject(attack) ? clean(attack.desc, PLAY_LIMITS.itemDesc) : ''), category, ...(traits.length > 0 ? { traits } : {}) });
      if (items.length >= PLAY_LIMITS.items) break;
    }
  }
  const money = isObject(fm.moedas) ? fm.moedas : {};
  const coins = Object.fromEntries(COINS.map((coin) => [coin, count(money[coin], PLAY_LIMITS.maxCoins)])) as Record<Coin, number>;
  const missions: PlayMission[] = [];
  const writtenMissions = Array.isArray(fm.missoes) ? fm.missoes : Array.isArray(fm.missions) ? fm.missions : [];
  for (const entry of writtenMissions) {
    const name = clean(isObject(entry) ? entry.name ?? entry.nome : entry, PLAY_LIMITS.itemName);
    if (!name) continue;
    missions.push({ name, desc: isObject(entry) ? clean(entry.desc ?? entry.descricao, PLAY_LIMITS.missionDesc) : '',
      status: isObject(entry) ? clean(entry.status, 40) : '' });
    if (missions.length >= PLAY_LIMITS.missions) break;
  }
  const equipped: Partial<Record<EquipSlot, string>> = {};
  const worn = isObject(fm.equipado) ? fm.equipado : {};
  for (const slot of EQUIP_SLOTS) {
    const name = clean(worn[SLOT_KEYS[slot]], PLAY_LIMITS.itemName);
    if (name && items.some((item) => item.name === name)) equipped[slot] = name;
  }
  const formulas: PlayFormula[] = [];
  for (const entry of Array.isArray(fm.formulas) ? fm.formulas : []) {
    const name = clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName);
    if (!name || formulas.some((formula) => formula.name === name)) continue;
    formulas.push({ name, desc: isObject(entry) ? clean(entry.desc, PLAY_LIMITS.itemDesc) : '' });
    if (formulas.length >= PLAY_LIMITS.formulas) break;
  }
  const spells = spellbookOf(fm).map(({ spell }) => spell);
  return {
    hp: hp ? { current: Math.max(0, Math.round(hp.current)), max: Math.max(0, Math.round(hp.max)) } : null,
    temp: count(fm.pv_temp, PLAY_LIMITS.maxHp),
    uses, coins, items, missions, conditions,
    restHp: count(fm.descanso, PLAY_LIMITS.maxHp),
    equipped,
    notebook: readNotebook(fm),
    ...profileOf(fm),
    ...(formulas.length > 0 ? { formulas } : {}),
    ...(spells.length > 0 ? { spells, slots: slotsOf(fm) } : {}),
    notes: typeof fm.anotacoes === 'string' ? fm.anotacoes.slice(0, PLAY_LIMITS.notes) : '',
  };
}

const whole = (value: unknown, min = -999, max = 999): number | undefined => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*[+-]?\d+\s*$/.test(value) ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(number) && number >= min && number <= max ? number : undefined;
};
function profileBonuses(value: unknown): { label: string; bonus: number }[] {
  if (!isObject(value)) return [];
  const found: { label: string; bonus: number }[] = [];
  for (const [label, raw] of Object.entries(value)) {
    const bonus = whole(raw);
    const name = clean(label, PROFILE_LIMITS.word);
    if (name && bonus !== undefined && found.length < PROFILE_LIMITS.bonuses) found.push({ label: name, bonus });
  }
  return found;
}

/** The PF2e numbers of a sheet (`pf2e-personagem` template); null where it has none of them. */
export function readProfile(fm: Rec): PlayProfile | null {
  const word = (value: unknown): string => (typeof value === 'number' ? String(value) : clean(value, PROFILE_LIMITS.word));
  const numbers = {
    ac: whole(fm.ac), perception: whole(fm.perception), initiative: whole(fm.initiative), classDc: whole(fm.classdc),
    heroPoints: whole(fm.heropoints, 0, 99), spellDc: whole(fm.spelldc), spellAttack: whole(fm.spellattack), level: whole(fm.level, -1, 30),
  };
  const saves = profileBonuses(fm.saves);
  const stats = Array.isArray(fm.stats) ? fm.stats.slice(0, 6).map((value) => whole(value)) : [];
  const attributes = stats.length === 6 && stats.every((value) => value !== undefined) ? stats : undefined;
  const skills = profileBonuses(fm.skillsaves).map(({ label, bonus }) => skillParts(label, bonus, fm, attributes, numbers.level));
  if (numbers.ac === undefined && numbers.perception === undefined && saves.length === 0 && skills.length === 0 && !attributes) return null;
  const facts: { label: string; text: string }[] = [];
  for (const [key, label] of [['proficiencies', 'Proficiências'], ['senses', 'Sentidos'], ['languages', 'Idiomas'], ['resistances', 'Resistências']] as const) {
    const text = clean(fm[key], PROFILE_LIMITS.fact);
    if (text) facts.push({ label, text });
  }
  const keywords = (Array.isArray(fm.keywords) ? fm.keywords : []).map(word).filter(Boolean).slice(0, PROFILE_LIMITS.keywords);
  const speed = word(fm.speed);
  const profile: PlayProfile = {
    lines: [[fm.ancestry, fm.heritage, fm.class], [fm.background, fm.deity, fm.size]].map((line) => line.map(word).filter(Boolean)).filter((line) => line.length > 0),
    keywords, saves, skills, facts, ...(speed ? { speed } : {}), ...(attributes ? { attributes } : {}),
  };
  for (const [key, value] of Object.entries(numbers)) if (value !== undefined) (profile as unknown as Rec)[key] = value;
  return profile;
}

function profileOf(fm: Rec): { profile?: PlayProfile } {
  const profile = readProfile(fm);
  return profile ? { profile } : {};
}

function isProfile(value: unknown): value is PlayProfile {
  if (!isObject(value)) return false;
  const optionalInt = (key: string): boolean => value[key] === undefined || isInt(value[key], -999, 999);
  const words = (list: unknown, max: number): boolean => Array.isArray(list) && list.length <= max && list.every((item) => isText(item, PROFILE_LIMITS.word));
  const bonusList = (list: unknown): boolean => Array.isArray(list) && list.length <= PROFILE_LIMITS.bonuses
    && list.every((item) => isObject(item) && isText(item.label, PROFILE_LIMITS.word) && isInt(item.bonus, -999, 999));
  return ['level', 'ac', 'perception', 'initiative', 'classDc', 'heroPoints', 'spellDc', 'spellAttack'].every(optionalInt)
    && Array.isArray(value.lines) && value.lines.length <= 2 && value.lines.every((line) => words(line, 3))
    && words(value.keywords, PROFILE_LIMITS.keywords)
    && (value.speed === undefined || isText(value.speed, PROFILE_LIMITS.word))
    && bonusList(value.saves) && bonusList(value.skills)
    && (value.skills as Rec[]).every((skill) => (skill.rank === undefined || SKILL_RANKS.includes(skill.rank as SkillRank))
      && (skill.prof === undefined || isInt(skill.prof, 0, 99))
      && (skill.parts === undefined || (Array.isArray(skill.parts) && skill.parts.length <= PROFILE_LIMITS.parts
        && skill.parts.every((part) => isObject(part) && isText(part.label, PROFILE_LIMITS.word) && isInt(part.value, -999, 999)))))
    && (value.attributes === undefined || (Array.isArray(value.attributes) && value.attributes.length === 6 && value.attributes.every((mod) => isInt(mod, -999, 999))))
    && Array.isArray(value.facts) && value.facts.length <= 4
    && value.facts.every((fact) => isObject(fact) && isText(fact.label, PROFILE_LIMITS.word) && isText(fact.text, PROFILE_LIMITS.fact));
}

function readNotebook(fm: Rec): PlayNote[] {
  const notes: PlayNote[] = [];
  const list: unknown[] = Array.isArray(fm.notas) ? fm.notas : [];
  for (const entry of list) {
    if (!isObject(entry) || notes.length >= PLAY_LIMITS.noteCount) continue;
    const id = typeof entry.id === 'string' && NOTE_ID.test(entry.id) ? entry.id : null;
    if (!id || notes.some((note) => note.id === id)) continue;
    const updated = typeof entry.atualizado === 'number' && Number.isFinite(entry.atualizado) && entry.atualizado > 0 ? Math.floor(entry.atualizado) : undefined;
    notes.push({
      id, title: clean(entry.titulo ?? entry.title, PLAY_LIMITS.noteTitle) || 'Sem título',
      text: typeof (entry.texto ?? entry.text) === 'string' ? String(entry.texto ?? entry.text).slice(0, PLAY_LIMITS.notes) : '',
      ...(updated === undefined ? {} : { updated }),
    });
  }
  const legacy = typeof fm.anotacoes === 'string' ? fm.anotacoes.trim() : '';
  if (legacy && !notes.some((note) => note.id === LEGACY_NOTE_ID) && notes.length < PLAY_LIMITS.noteCount) {
    notes.push({ id: LEGACY_NOTE_ID, title: 'Anotações', text: legacy.slice(0, PLAY_LIMITS.notes) });
  }
  notes.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  let chars = 0;
  return notes.filter((note) => (chars += note.text.length + note.title.length) <= PLAY_LIMITS.notebookChars);
}

/** Empties the slots holding `name` once no item of that name is left. */
function unequipGone(fm: Rec): void {
  if (!isObject(fm.equipado)) return;
  const list: unknown[] = Array.isArray(fm.items) ? fm.items : [];
  const names = new Set(list.map((entry) => clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName)));
  const worn = fm.equipado;
  for (const slot of EQUIP_SLOTS) if (worn[SLOT_KEYS[slot]] !== undefined && !names.has(clean(worn[SLOT_KEYS[slot]], PLAY_LIMITS.itemName))) delete worn[SLOT_KEYS[slot]];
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
      // Written in Portuguese, as the sheets and the item browser write it (the reader takes both).
      const categoria = edit.category ? ({ weapon: 'arma', equipment: 'equipamento', utility: 'utilidade', consumable: 'consumível' } as const)[edit.category] : undefined;
      list.push({ name: edit.name, desc: edit.desc ?? '', qtd: edit.qty, ...(categoria ? { categoria } : {}) });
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
      if (edit.op === 'item-remove') unequipGone(fm);
      return null;
    }
    case 'rest': {
      if (!hp) return false;
      const gain = count(fm.descanso, PLAY_LIMITS.maxHp);
      if (gain < 1) return false;
      if (Array.isArray(fm.usos)) {
        // A counter the sheet keeps by hand (`descanso: manual`, the alchemist's vials) is left as it is.
        for (const entry of fm.usos) if (isObject(entry) && count(entry.max, 99) >= 1 && clean(entry.descanso, 20).toLowerCase() !== 'manual') entry.used = 0;
      }
      // The day's spell slots come back; which spells they hold stays, for the player to change at their preparations.
      if (Array.isArray(fm.grimorio)) for (const entry of fm.grimorio) if (isObject(entry) && entry.usada !== undefined) entry.usada = 0;
      return Math.min(hp.max, hp.current + gain);
    }
    case 'refocus': {
      // Refocus (Player Core): 10 minutes give back one Focus Point, not all of them.
      if (!Array.isArray(fm.usos)) return false;
      const entry: unknown = (fm.usos as unknown[]).find((each) => isObject(each) && clean(each.name, PLAY_LIMITS.itemName) === 'Ponto de foco' && count(each.used, 99) > 0);
      if (!isObject(entry)) return false;
      entry.used = count(entry.used, 99) - 1;
      return null;
    }
    case 'dying': return null;
    case 'notes':
      fm.anotacoes = edit.text;
      return null;
    case 'note-add':
    case 'note-edit':
    case 'note-remove': {
      const list: unknown[] = Array.isArray(fm.notas) ? fm.notas : [];
      const at = list.findIndex((entry) => isObject(entry) && entry.id === edit.id);
      if (edit.op === 'note-remove') {
        if (at >= 0) list.splice(at, 1);
        else if (edit.id === LEGACY_NOTE_ID && typeof fm.anotacoes === 'string') delete fm.anotacoes;
        else return false;
        fm.notas = list;
        return null;
      }
      const note = { id: edit.id, titulo: edit.title.trim() || 'Sem título', texto: edit.text, atualizado: Date.now() };
      if (edit.op === 'note-add') {
        if (at >= 0 || list.length >= PLAY_LIMITS.noteCount) return false;
        list.push(note);
      } else if (at >= 0) list[at] = { ...(list[at] as Rec), ...note };
      else if (edit.id === LEGACY_NOTE_ID && typeof fm.anotacoes === 'string') {
        // The older notepad, written for the first time as a note: it moves into the notebook.
        list.push(note);
        delete fm.anotacoes;
      } else return false;
      fm.notas = list;
      return null;
    }
    case 'spell-prep':
    case 'spell-use': {
      const book = spellbookOf(fm);
      const found = book[edit.index];
      if (!found || found.spell.name !== edit.name || found.spell.focus) return false;
      const entry = (fm.grimorio as unknown[])[found.at] as Rec;
      const { spell } = found;
      if (edit.op === 'spell-use') {
        if (spell.rank === 0 || edit.used > spell.prep) return false;
        entry.usada = edit.used;
        return null;
      }
      if (spell.rank === 0 && edit.prep > 1) return false;
      // The slots of its rank the other spells hold, and this one's: no more than the day has (when the sheet says).
      const slots = slotsOf(fm)[spell.rank];
      const others = book.filter((each) => each !== found && !each.spell.focus && each.spell.rank === spell.rank).reduce((sum, each) => sum + each.spell.prep, 0);
      if (slots !== undefined && edit.prep > spell.prep && others + edit.prep > slots) return false;
      entry.preparada = edit.prep;
      if (spell.rank > 0) entry.usada = Math.min(spell.used, edit.prep);
      return null;
    }
    case 'equip': {
      const worn = isObject(fm.equipado) ? fm.equipado : {};
      if (edit.name === null) delete worn[SLOT_KEYS[edit.slot]];
      else {
        const list: unknown[] = Array.isArray(fm.items) ? fm.items : [];
        if (!list.some((entry) => clean(isObject(entry) ? entry.name : entry, PLAY_LIMITS.itemName) === edit.name)) return false;
        worn[SLOT_KEYS[edit.slot]] = edit.name;
      }
      fm.equipado = worn;
      return null;
    }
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
    case 'item-add': return name(value.name) && isInt(value.qty, 1, PLAY_LIMITS.maxQty)
      && (value.desc === undefined || isText(value.desc, PLAY_LIMITS.itemDesc))
      && (value.category === undefined || (typeof value.category === 'string' && ['weapon', 'equipment', 'utility', 'consumable'].includes(value.category)));
    case 'item-qty': return isInt(value.index, 0, PLAY_LIMITS.items - 1) && name(value.name) && isInt(value.qty, 0, PLAY_LIMITS.maxQty);
    case 'item-remove': return isInt(value.index, 0, PLAY_LIMITS.items - 1) && name(value.name);
    case 'rest':
    case 'refocus': return true;
    case 'dying': return isInt(value.value, 0, 4);
    case 'notes': return isText(value.text, PLAY_LIMITS.notes);
    case 'note-add':
    case 'note-edit': return typeof value.id === 'string' && NOTE_ID.test(value.id) && isText(value.title, PLAY_LIMITS.noteTitle) && isText(value.text, PLAY_LIMITS.notes);
    case 'note-remove': return typeof value.id === 'string' && NOTE_ID.test(value.id);
    case 'equip': return (EQUIP_SLOTS as readonly unknown[]).includes(value.slot) && (value.name === null || name(value.name));
    case 'spell-prep': return isInt(value.index, 0, PLAY_LIMITS.spells - 1) && name(value.name) && isInt(value.prep, 0, PLAY_LIMITS.slotsPerRank);
    case 'spell-use': return isInt(value.index, 0, PLAY_LIMITS.spells - 1) && name(value.name) && isInt(value.used, 0, PLAY_LIMITS.slotsPerRank);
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
    && value.items.every((item) => isObject(item) && isText(item.name, PLAY_LIMITS.itemName) && isInt(item.qty, 0, PLAY_LIMITS.maxQty)
      && (item.desc === undefined || isText(item.desc, PLAY_LIMITS.itemDesc))
      && (item.category === undefined || (typeof item.category === 'string' && ['weapon', 'equipment', 'utility', 'consumable'].includes(item.category)))
      && (item.traits === undefined || (Array.isArray(item.traits) && item.traits.length <= PLAY_LIMITS.traits && item.traits.every((trait) => isText(trait, PLAY_LIMITS.trait)))))
    && (value.missions === undefined || (Array.isArray(value.missions) && value.missions.length <= PLAY_LIMITS.missions
      && value.missions.every((mission) => isObject(mission) && isText(mission.name, PLAY_LIMITS.itemName)
      && isText(mission.desc, PLAY_LIMITS.missionDesc) && isText(mission.status, 40))
    ))
    && (value.conditions === undefined || (Array.isArray(value.conditions) && value.conditions.length <= 64
      && value.conditions.every((condition) => isObject(condition) && isText(condition.id, 100) && isText(condition.name, 100)
        && (condition.value === null || isInt(condition.value, 0, 99)))))
    && (value.restHp === undefined || isInt(value.restHp, 0, PLAY_LIMITS.maxHp))
    && (value.formulas === undefined || (Array.isArray(value.formulas) && value.formulas.length <= PLAY_LIMITS.formulas
      && value.formulas.every((formula) => isObject(formula) && isText(formula.name, PLAY_LIMITS.itemName) && typeof formula.desc === 'string' && formula.desc.length <= PLAY_LIMITS.itemDesc)))
    && (value.spells === undefined || (Array.isArray(value.spells) && value.spells.length <= PLAY_LIMITS.spells
      && value.spells.every((spell) => isObject(spell) && isText(spell.name, PLAY_LIMITS.itemName) && isInt(spell.rank, 0, 10)
        && (spell.focus === undefined || spell.focus === true) && isInt(spell.prep, 0, PLAY_LIMITS.slotsPerRank) && isInt(spell.used, 0, spell.prep))))
    && (value.slots === undefined || (Array.isArray(value.slots) && value.slots.length <= 11 && value.slots.every((slot) => isInt(slot, 0, PLAY_LIMITS.slotsPerRank))))
    && (value.equipped === undefined || (isObject(value.equipped) && Object.entries(value.equipped)
      .every(([slot, item]) => (EQUIP_SLOTS as readonly string[]).includes(slot) && isText(item, PLAY_LIMITS.itemName))))
    && (value.notebook === undefined || (Array.isArray(value.notebook) && value.notebook.length <= PLAY_LIMITS.noteCount
      && value.notebook.every((note) => isObject(note) && typeof note.id === 'string' && NOTE_ID.test(note.id)
        && isText(note.title, PLAY_LIMITS.noteTitle) && isText(note.text, PLAY_LIMITS.notes)
        && (note.updated === undefined || (typeof note.updated === 'number' && Number.isFinite(note.updated))))))
    && (value.profile === undefined || isProfile(value.profile))
    && isText(value.notes, PLAY_LIMITS.notes);
}
