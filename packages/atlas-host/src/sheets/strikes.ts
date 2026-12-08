/**
 * Era das Cinzas (PF2e), GabrielSchula's fork: a player's Strike at a target. The player picks a Golpe of their sheet
 * and a token on the map (`sheet-attack`); the GM's Atlas checks the token is theirs, the target is one they see and
 * within the Strike's range, rolls the attack against the target's AC (with the range penalty and the player's own
 * modifier) and tells the player the degree of success (`attack-result`). On a hit the player rolls the damage
 * themselves (`sheet-damage`), doubled on a critical hit, and the GM's Atlas asks the GM before it applies it.
 *
 * Ranges as the PF2e character template writes them in a Golpe's text ("Corpo a corpo. Alcance: 5 ft.",
 * "À distância; arremesso 30 ft", "incremento 60 ft"): the rules of `pf2e-combat-ajustes`. Pure; the page bundles it too.
 */

/** How far a Strike reaches: a melee reach, or a ranged increment (out to six increments, −2 for each past the first). */
export type StrikeRange =
  | { kind: 'melee'; reach: number }
  | { kind: 'ranged'; increment: number };

export const MAX_INCREMENTS = 6;
export const RANGE_PENALTY_PER_INCREMENT = 2;
/** A pending damage roll waits this long for the player. */
export const DAMAGE_WAIT_MS = 5 * 60_000;

export const DEGREE_NAMES = ['Falha crítica', 'Falha', 'Sucesso', 'Sucesso crítico'] as const;
export type Degree = 0 | 1 | 2 | 3;

const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** The range a Golpe's text gives; a melee Strike of 5 ft where it says nothing. */
export function strikeRange(text: string): StrikeRange {
  const words = plain(text);
  const feet = (pattern: RegExp): number | null => {
    const match = pattern.exec(words);
    const value = match ? Number.parseInt(match[1] ?? '', 10) : NaN;
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const increment = feet(/(?:incremento|arremesso|thrown|range increment)[^\d]{0,20}(\d+)\s*(?:ft|pes|pés)/);
  if (increment !== null) return { kind: 'ranged', increment };
  const reach = feet(/(?:alcance|reach)[^\d]{0,12}(\d+)\s*(?:ft|pes|pés)/);
  if (/a distancia|ranged/.test(words) && reach !== null) return { kind: 'ranged', increment: reach };
  return { kind: 'melee', reach: reach ?? 5 };
}

/** What the Strike can reach at `distance` feet: refused, or the range penalty it takes. */
export function rangeCheck(range: StrikeRange, distance: number): { ok: false } | { ok: true; penalty: number } {
  if (!Number.isFinite(distance) || distance < 0) return { ok: false };
  if (range.kind === 'melee') return distance <= range.reach + 1e-6 ? { ok: true, penalty: 0 } : { ok: false };
  if (distance > range.increment * MAX_INCREMENTS + 1e-6) return { ok: false };
  const increments = Math.max(1, Math.ceil((distance - 1e-6) / range.increment));
  return { ok: true, penalty: (increments - 1) * RANGE_PENALTY_PER_INCREMENT };
}

/** What a Strike's range reads as ("alcance 5 ft", "incremento 30 ft"). */
export function rangeText(range: StrikeRange): string {
  return range.kind === 'melee' ? `alcance ${range.reach} ft` : `incremento ${range.increment} ft`;
}

/** PF2e's degree of success: ≥ DC+10 critical success, ≥ DC success, ≤ DC−10 critical failure; a natural 20 or 1 steps it. */
export function degreeOf(total: number, dc: number, d20: number | null): Degree {
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (d20 === 20) degree = Math.min(3, degree + 1);
  else if (d20 === 1) degree = Math.max(0, degree - 1);
  return degree as Degree;
}

/** An attack roll as Atlas rolls it: a bare bonus ("+9") rolls with a d20. */
export function attackFormula(written: string): string {
  const trimmed = written.trim();
  return /^[+-]\s*\d+$/.test(trimmed) ? `1d20${trimmed.replace(/\s+/g, '')}` : trimmed;
}

/** A labelled number added to a formula ("+2[Modificador]", "-2[Distância]"); nothing for 0. */
export function withPart(formula: string, value: number, label: string): string {
  return value === 0 ? formula : `${formula} ${value < 0 ? '-' : '+'}${Math.abs(value)}[${label}]`;
}

// ── Messages ────────────────────────────────────────────────────────────

export const STRIKE_LIMITS = { attackId: 40, name: 120, text: 200 } as const;

/** A roll of the card (`SheetRollRef` of kind `card`): its index and the text the player clicked. */
export interface CardRollRef {
  index: number;
  text: string;
}

export type AttackRefusal = 'target' | 'range' | 'roll' | 'busy';

export interface AttackResult {
  attackId: string;
  tokenId: string;
  /** The Strike's name, as the card names it. */
  strike: string;
  /** The target's name as this player sees it. */
  target: string;
  /** Set when the GM did not roll: the target is not one they see, it is out of range, or the roll could not be made. */
  refused?: AttackRefusal;
  degree?: Degree;
  /** The player's public attack total and kept d20; the target's AC stays with the GM. */
  total?: number;
  natural?: number;
  /** Feet between the tokens, as the GM measured. */
  distance?: number;
  /** The range penalty taken. */
  penalty?: number;
  /** A damage roll waits for the player (`sheet-damage`), doubled when `crit`. */
  damage?: { crit: boolean };
}

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isId = (value: unknown): value is string => isText(value, STRIKE_LIMITS.attackId) && /^[A-Za-z0-9_-]+$/.test(value);

export function isCardRollRef(value: unknown): value is CardRollRef {
  return isObject(value) && isInt(value.index, 0, 199) && isText(value.text, STRIKE_LIMITS.text);
}

export function isAttackResult(value: unknown): value is AttackResult {
  if (!isObject(value) || !isId(value.attackId) || !isText(value.tokenId, 128) || !isText(value.strike, STRIKE_LIMITS.name) || !isText(value.target, STRIKE_LIMITS.name)) return false;
  if (value.refused !== undefined && !['target', 'range', 'roll', 'busy'].includes(value.refused as string)) return false;
  if (value.degree !== undefined && !isInt(value.degree, 0, 3)) return false;
  if (value.total !== undefined && !(typeof value.total === 'number' && Number.isFinite(value.total) && Math.abs(value.total) <= 1_000_000)) return false;
  if (value.natural !== undefined && !isInt(value.natural, 1, 20)) return false;
  if (value.distance !== undefined && !(typeof value.distance === 'number' && Number.isFinite(value.distance) && value.distance >= 0)) return false;
  if (value.penalty !== undefined && !isInt(value.penalty, 0, 20)) return false;
  return value.damage === undefined || (isObject(value.damage) && typeof value.damage.crit === 'boolean');
}

export { isId as isAttackId };
