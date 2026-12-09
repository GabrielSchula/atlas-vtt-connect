/**
 * Era das Cinzas (PF2e Remaster), GabrielSchula's fork: the rules the GM's Atlas applies on its own to what players do
 * from the join page, so no one has to pick a die. A Strike's damage takes what the book adds (precision damage
 * against an off-guard target, deadly and fatal on a critical hit, the doubling); an ability or spell with a save is
 * rolled by the GM against the caster's DC, its damage dealt by degree and its conditions given.
 */
import type { Degree } from './strikes';

/** What the words of a Golpe say of it ("Acuidade, desarmar, mortal d8", "À distância; incremento 60 ft"). */
export interface StrikeTraits {
  agile: boolean;
  finesse: boolean;
  ranged: boolean;
  /** A spell attack (a cantrip's), which no weapon rule touches. */
  spell: boolean;
  /** Deadly's die size ("d8"): one more die on a critical hit. */
  deadly?: number;
  /** Fatal's die size: on a critical hit the weapon's dice become it, and one more. */
  fatal?: number;
}

const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function strikeTraits(text: string): StrikeTraits {
  const t = plain(text);
  const deadly = /(?:mortal|deadly)\s*d(\d+)/.exec(t)?.[1];
  const fatal = /fatal\s*d(\d+)/.exec(t)?.[1];
  return {
    agile: /\bagil\b|\bagile\b/.test(t),
    finesse: /acuidade|finesse/.test(t),
    ranged: /a distancia|incremento|arremesso|ranged|thrown/.test(t),
    spell: /ataque de magia|spell attack|\btruque\b|cantrip/.test(t),
    ...(deadly ? { deadly: Number(deadly) } : {}),
    ...(fatal ? { fatal: Number(fatal) } : {}),
  };
}

/** Precision damage a character's features give against an off-guard target (a rogue's "Ataque Furtivo 1d6"). */
export interface Precision { dice: string; label: string }

export function precisionOf(features: unknown): Precision | null {
  if (!Array.isArray(features)) return null;
  for (const feature of features) {
    if (typeof feature !== 'object' || feature === null) continue;
    const { name, desc } = feature as { name?: unknown; desc?: unknown };
    const text = `${typeof name === 'string' ? name : ''} ${typeof desc === 'string' ? desc : ''}`;
    const sneak = /(?:ataque furtivo|sneak attack)\s*\+?\s*(\d+d\d+)/i.exec(text);
    if (sneak) return { dice: sneak[1]!.toLowerCase(), label: 'Ataque Furtivo' };
  }
  return null;
}

/** Sneak Attack's weapons: agile or finesse in melee, any ranged weapon; never a spell. */
export const precisionApplies = (traits: StrikeTraits): boolean => !traits.spell && (traits.agile || traits.finesse || traits.ranged);

/** The conditions that leave a creature off-guard to everyone (Player Core, Conditions). */
const OFF_GUARD = new Set(['off-guard', 'flat-footed', 'prone', 'unconscious', 'grabbed', 'restrained', 'paralyzed', 'confused', 'dying']);

/** Whether a token's Atlas conditions leave it off-guard ("pathfinder2e-prone" and the like). */
export function offGuardByConditions(conditions: unknown): boolean {
  if (!Array.isArray(conditions)) return false;
  return conditions.some((id) => typeof id === 'string' && OFF_GUARD.has(id.replace(/^pathfinder2e-/, '').toLowerCase()));
}

export interface Placed { x: number; y: number; size: number }

/**
 * Flanking (Player Core): a line from the middle of one flanker's space to the middle of the other's passes through
 * opposite sides or opposite corners of the target's space. Positions are the tokens' middles, sizes in squares.
 */
export function flanks(a: Placed, b: Placed, target: Placed, cell: number): boolean {
  const half = (target.size * cell) / 2;
  const box = { left: target.x - half, right: target.x + half, top: target.y - half, bottom: target.y + half };
  // Liang–Barsky: where the segment from a to b enters and leaves the box.
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  if (t0 <= 0 || t1 >= 1) return false;
  const eps = cell * 0.01;
  const sides = (t: number): Set<string> => {
    const x = a.x + dx * t;
    const y = a.y + dy * t;
    const out = new Set<string>();
    if (Math.abs(x - box.left) <= eps) out.add('left');
    if (Math.abs(x - box.right) <= eps) out.add('right');
    if (Math.abs(y - box.top) <= eps) out.add('top');
    if (Math.abs(y - box.bottom) <= eps) out.add('bottom');
    return out;
  };
  const enter = sides(t0);
  const leave = sides(t1);
  return (enter.has('left') && leave.has('right')) || (enter.has('right') && leave.has('left'))
    || (enter.has('top') && leave.has('bottom')) || (enter.has('bottom') && leave.has('top'));
}

/** A Strike's damage roll as the book has it, and what was added ("Ataque Furtivo", "mortal d8"). */
export function strikeDamage(base: string, degree: Degree, traits: StrikeTraits, precision: Precision | null): { formula: string; notes: string[] } {
  const notes: string[] = [];
  let weapon = base.replace(/\s+/g, '');
  if (degree === 3 && traits.fatal) {
    weapon = weapon.replace(/(\d*)d(\d+)/, (_all, count: string) => `${count || '1'}d${traits.fatal}`);
  }
  let hit = weapon;
  if (precision) {
    hit = `${hit}+${precision.dice}`;
    notes.push(precision.label);
  }
  if (degree < 3) return { formula: hit, notes };
  let formula = `(${hit})*2`;
  notes.unshift('crítico ×2');
  if (traits.fatal) {
    formula += `+1d${traits.fatal}`;
    notes.push(`fatal d${traits.fatal}`);
  }
  if (traits.deadly) {
    formula += `+1d${traits.deadly}`;
    notes.push(`mortal d${traits.deadly}`);
  }
  return { formula, notes };
}

// ---------- abilities and spells with a save ----------

export type SaveKind = 'fortitude' | 'reflex' | 'will';

export const SAVE_NAMES: Readonly<Record<SaveKind, string>> = { fortitude: 'Fortitude', reflex: 'Reflexos', will: 'Vontade' };

/** A condition an outcome gives: its Atlas slug and value ("unconscious", "enfeebled" 1). */
export interface GivenCondition { slug: string; value?: number; label: string }

export interface SaveRule {
  save: SaveKind;
  /** A basic save: no damage on a critical success, half on a success, double on a critical failure. */
  basic: boolean;
  /** Its damage at the rank the party casts it, rolled for the caster. */
  damage?: string;
  /** What each outcome adds, by degree (0 critical failure … 3 critical success). */
  conditions?: Partial<Record<Degree, GivenCondition[]>>;
  /** What each outcome does that the GM applies by hand (an attitude, an action spent), by degree. */
  notes?: Partial<Record<Degree, string>>;
  /** Only creatures with one of these keywords are affected (Açoite Vital: undead). */
  only?: string[];
}

/**
 * The party's spells and abilities with a save, as the Player Core has them at the rank they cast them (Remaster).
 * Keyed by their name as the cards write it, without accents or case.
 */
export const SAVE_RULES: Readonly<Record<string, SaveRule>> = {
  'arco eletrico': { save: 'reflex', basic: true, damage: '2d4' },
  'acoite vital': {
    save: 'fortitude', basic: true, damage: '2d6', only: ['morto-vivo', 'morto vivo', 'undead', 'cura de vazio'],
    conditions: { 0: [{ slug: 'enfeebled', value: 1, label: 'Enfraquecido 1 (até o início do próximo turno do conjurador)' }] },
  },
  'queimadura de gelo': { save: 'fortitude', basic: true, damage: '2d4', notes: { 0: 'Fraqueza 1 a contundente até o início do próximo turno do conjurador.' } },
  'sopro de fogo': { save: 'reflex', basic: true, damage: '2d6' },
  'rajada caustica': { save: 'reflex', basic: true, damage: '1d8', notes: { 0: '1 de dano persistente de ácido.' } },
  sono: {
    save: 'will', basic: false,
    conditions: { 1: [{ slug: 'unconscious', label: 'Inconsciente (acorda sozinho após 1 minuto)' }], 0: [{ slug: 'unconscious', label: 'Inconsciente (acorda sozinho após 1 hora)' }] },
    notes: { 2: '−1 de estado em Percepção por 1 rodada.' },
  },
  graxa: {
    save: 'reflex', basic: false,
    conditions: { 1: [{ slug: 'prone', label: 'Prostrado' }], 0: [{ slug: 'prone', label: 'Prostrado' }] },
  },
  comando: {
    save: 'will', basic: false,
    notes: { 1: 'Gasta a 1ª ação do próximo turno obedecendo.', 0: 'Gasta todas as ações do próximo turno obedecendo.' },
  },
  cativar: {
    save: 'will', basic: false,
    notes: { 1: 'Atitude Amistosa com o conjurador (Prestativa se já era Amistosa) por 1 hora.', 0: 'Atitude Prestativa com o conjurador por 1 hora.' },
  },
};

export function saveRuleOf(name: string): SaveRule | null {
  const key = plain(name.split(' · ')[0]!).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return Object.hasOwn(SAVE_RULES, key) ? SAVE_RULES[key]! : null;
}

/** A save's modifier on a statblock's `saves` ("Reflexos: 9", "Fortitude: +6"); null when it has none. */
export function saveModifier(saves: unknown, kind: SaveKind): number | null {
  if (typeof saves !== 'object' || saves === null) return null;
  const names = { fortitude: /^fort/, reflex: /^ref/, will: /^(vont|will)/ }[kind];
  for (const [key, value] of Object.entries(saves as Record<string, unknown>)) {
    if (!names.test(plain(key))) continue;
    const n = typeof value === 'number' ? value : Number(String(value).replace(/[^\d+-]/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** The share of the damage a degree takes: a basic save's, or all of it but on a success or better. */
export function damageShare(rule: Pick<SaveRule, 'basic'>, degree: Degree): number {
  if (rule.basic) return [2, 1, 0.5, 0][degree]!;
  return degree <= 1 ? 1 : 0;
}

/** Damage dealt for a share of a roll's total: halves round down, and a hit deals at least 1. */
export function dealt(total: number, share: number): number {
  if (share <= 0 || total <= 0) return 0;
  return Math.max(1, Math.floor(total * share));
}

/** Whether a creature with these keywords is one the rule affects. */
export function affects(rule: Pick<SaveRule, 'only'>, keywords: unknown, text = ''): boolean {
  if (!rule.only) return true;
  const words = plain(`${Array.isArray(keywords) ? keywords.join(' ') : typeof keywords === 'string' ? keywords : ''} ${text}`);
  return rule.only.some((word) => words.includes(plain(word)));
}
