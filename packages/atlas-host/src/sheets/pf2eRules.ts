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
  // Teperion (magus): Pasmar, Medo e Confundir, do Livro do Jogador e do Divine Mysteries (Confundir).
  pasmar: { save: 'will', basic: true, damage: '1d6', conditions: { 0: [{ slug: 'stunned', value: 1, label: 'Atordoado 1' }] } },
  medo: {
    save: 'will', basic: false,
    conditions: {
      2: [{ slug: 'frightened', value: 1, label: 'Assustado 1' }],
      1: [{ slug: 'frightened', value: 2, label: 'Assustado 2' }],
      0: [{ slug: 'frightened', value: 3, label: 'Assustado 3' }, { slug: 'fleeing', label: 'Fugindo (1 rodada)' }],
    },
  },
  confundir: {
    save: 'will', basic: false,
    conditions: {
      2: [{ slug: 'clumsy', value: 1, label: 'Desajeitado 1 (1 rodada)' }, { slug: 'stupefied', value: 1, label: 'Estupefato 1 (1 rodada)' }],
      1: [{ slug: 'clumsy', value: 2, label: 'Desajeitado 2 (1 rodada)' }, { slug: 'stupefied', value: 2, label: 'Estupefato 2 (1 rodada)' }],
      0: [{ slug: 'clumsy', value: 3, label: 'Desajeitado 3 (1 rodada)' }, { slug: 'stupefied', value: 3, label: 'Estupefato 3 (1 rodada)' }, { slug: 'confused', label: 'Confuso (1 rodada)' }],
    },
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

// ---------- checks against a creature's DC (Fintar) ----------

/** A skill check of the user against a DC of each target (Player Core, Skills): its skill and the defense it targets. */
export interface CheckRule {
  /** The skill as the sheets name it ("Dissimulação"). */
  skill: string;
  /** Who it is rolled against: the targets picked, or every creature on the map not on the players' side (Esconder-se). */
  versus?: 'targets' | 'observers';
  /** The target's DC: 10 + its Perception, or a save's. */
  against: 'perception' | SaveKind;
  /** It needs the target within the user's melee reach (5 ft). */
  melee: boolean;
  /** What each degree does, as the GM is told. */
  notes: Partial<Record<Degree, string>>;
}

export const CHECK_RULES: Readonly<Record<string, CheckRule>> = {
  fintar: {
    skill: 'Dissimulação', against: 'perception', melee: true,
    notes: {
      3: 'Desprevenido contra os Golpes corpo a corpo do personagem até o fim do próximo turno dele.',
      2: 'Desprevenido contra o próximo Golpe corpo a corpo do personagem neste turno.',
      0: 'O personagem fica desprevenido contra os ataques corpo a corpo do alvo até o fim do próximo turno dele (aplique à mão).',
    },
  },
};

// ---------- spell attacks and healing (Usar) ----------

/** A spell attack roll against the target's AC, its damage on a hit (doubled on a critical hit). */
export interface AttackRule { damage: string; notes?: Partial<Record<Degree, string>> }

export const ATTACK_RULES: Readonly<Record<string, AttackRule>> = {
  'raio de gelo': { damage: '2d4', notes: { 3: '−10 ft de status nas Velocidades por 1 rodada.' } },
  // Teperion (magus). Ignição corpo a corpo (alvo adjacente) usa d6: a ficha avisa; aqui vale a versão à distância.
  'garra retalhadora': { damage: '2d6', notes: { 3: '2 de dano persistente de sangramento.' } },
  ignicao: { damage: '2d4', notes: { 3: '1d4 de dano persistente de fogo.' } },
  'projetil telecinetico': { damage: '2d6' },
  'esfera de trovao do horizonte': { damage: '3d6', notes: { 3: 'Ofuscado por 1 rodada.' } },
};

/** Healing: restores hit points to the living; harms the undead, with a basic save. */
export interface HealRule { heal: string; save: SaveKind; only: string[] }

export const HEAL_RULES: Readonly<Record<string, HealRule>> = {
  // Curar a 2 ações (Player Core, 30 ft): 1d8+8; um morto-vivo sofre o mesmo em dano vital, Fortitude básico.
  curar: { heal: '1d8+8', save: 'fortitude', only: ['morto-vivo', 'morto vivo', 'undead', 'cura de vazio'] },
};

const keyOf = (name: string): string => plain(name.split(' · ')[0]!).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
export const attackRuleOf = (name: string): AttackRule | null => (Object.hasOwn(ATTACK_RULES, keyOf(name)) ? ATTACK_RULES[keyOf(name)]! : null);
export const healRuleOf = (name: string): HealRule | null => (Object.hasOwn(HEAL_RULES, keyOf(name)) ? HEAL_RULES[keyOf(name)]! : null);

export function checkRuleOf(name: string): CheckRule | null {
  const key = plain(name.split(' · ')[0]!).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return Object.hasOwn(CHECK_RULES, key) ? CHECK_RULES[key]! : null;
}

/** A skill's modifier on a sheet's `skillsaves` ("Dissimulação: 5"); null when it has none. */
export function skillModifier(skills: unknown, skill: string): number | null {
  if (typeof skills !== 'object' || skills === null) return null;
  const want = plain(skill);
  for (const [key, value] of Object.entries(skills as Record<string, unknown>)) {
    if (plain(key) !== want) continue;
    const n = typeof value === 'number' ? value : Number(String(value).replace(/[^\d+-]/g, ''));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** Where a fight stands: its round and whose turn, by the order of the combatants. */
export interface TurnMark { round: number; turn: number }

/**
 * A feint's off-guard (Player Core, Feint): on a success, for the feinter's next melee Strike against the target this
 * turn; on a critical success, for every one until the end of the feinter's next turn.
 */
export interface Feint { critical: boolean; at: TurnMark | null; time: number }

/** Whether a feint still holds now; without a fight, for a minute. `mine`: the feinter's place in the order. */
export function feintHolds(feint: Feint, now: TurnMark | null, mine: number, time: number): boolean {
  // Outside a fight (or where the order can't be read): a success for 2 minutes, a critical success for 10.
  if (!feint.at || !now) return time - feint.time <= (feint.critical ? 10 : 2) * 60_000;
  if (!feint.critical) return now.round === feint.at.round && now.turn === feint.at.turn;
  if (now.round === feint.at.round) return true;
  return now.round === feint.at.round + 1 && (mine < 0 || now.turn <= mine);
}

// ---------- Snagging Strike (fighter) ----------

/** Whether an action's name is Snagging Strike (the fighter's feat), in English or Portuguese (Golpe Fisgador, as the Brazilian Player Core names it). */
export function isSnaggingStrike(name: string): boolean {
  return /\b(snagging strike|golpe (fisgador|enganchador|agarrador))\b/i.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** The reach of a free hand: a target farther than this can't be Snagging Struck, and leaving it ends the off-guard. */
export const HAND_REACH_FT = 5;

/** A Snagging Strike that hit: the fight's turn and the time it was made. */
export interface Snag { at: TurnMark | null; time: number }

/**
 * Whether a Snagging Strike's off-guard still holds: until the start of the striker's next turn, or until the target is
 * no longer within reach of the striker's hand, whichever comes first. Outside a fight (or where the order can't be
 * read) it is kept for a minute, the GM taking it off sooner if they like.
 */
export function snagHolds(snag: Snag, now: TurnMark | null, mine: number, time: number, feet: number | null): boolean {
  if (feet !== null && feet > HAND_REACH_FT) return false;
  if (!snag.at || !now) return time - snag.time <= 60_000;
  if (now.round === snag.at.round) return true;
  return mine >= 0 && now.round === snag.at.round + 1 && now.turn < mine;
}

// ---------- monsters' abilities with a save (the GM's, through Combat+) ----------

/** A monster's ability with a save: its rule and DC, and creatures it never affects (goblins and the goblin pox). */
export interface MonsterSave { rule: SaveRule; dc: number; immune?: string[] }

/**
 * This adventure's monsters, as their statblocks have them (Era das Cinzas 1). An ability not here is read from its
 * own words ("Reflexos básico CD 14", "1d4 de dano"), by `monsterSaveFromText`.
 */
export const MONSTER_SAVES: Readonly<Record<string, MonsterSave>> = {
  'sopro toxico': {
    dc: 18, rule: { save: 'fortitude', basic: false, conditions: { 1: [{ slug: 'sickened', value: 1, label: 'Enjoado 1' }], 0: [{ slug: 'sickened', value: 2, label: 'Enjoado 2' }] } },
  },
  'sopro reativo': {
    dc: 18, rule: { save: 'fortitude', basic: false, conditions: { 1: [{ slug: 'sickened', value: 1, label: 'Enjoado 1' }], 0: [{ slug: 'sickened', value: 2, label: 'Enjoado 2' }] } },
  },
  'mordidas de enxame': {
    dc: 14, rule: { save: 'reflex', basic: true, damage: '1d4', notes: { 1: 'Exposto ao Veneno de Enxame de Aranhas (Fortitude CD 14).', 0: 'Exposto ao Veneno de Enxame de Aranhas (Fortitude CD 14).' } },
  },
  // Exposição à varíola goblin (Fortitude CD 17): falha, estágio 1; falha crítica, estágio 2.
  'cocar': {
    dc: 17, immune: ['goblin'],
    rule: {
      save: 'fortitude', basic: false,
      conditions: { 1: [{ slug: 'sickened', value: 1, label: 'Varíola goblin, estágio 1: Enjoado 1 (1 rodada)' }], 0: [{ slug: 'sickened', value: 1, label: 'Varíola goblin, estágio 2: Enjoado 1' }, { slug: 'slowed', value: 1, label: 'Lento 1 (1 rodada)' }] },
    },
  },
};

/** A monster's ability's save, from this adventure's table or its own words; null when it calls for none. */
export function monsterSaveOf(name: string, text: string): MonsterSave | null {
  const key = plain(name.split(' · ')[0]!).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (Object.hasOwn(MONSTER_SAVES, key)) return MONSTER_SAVES[key]!;
  return monsterSaveFromText(text);
}

/** "Cada inimigo … sofre 1d4 de dano perfurante, com Reflexos básico CD 14": its save, DC, damage and whether basic. */
export function monsterSaveFromText(text: string): MonsterSave | null {
  const t = plain(text);
  const save = /(fortitude|reflexos?|vontade)\s*(basic[oa])?\s*(?:,\s*)?cd\s*(\d+)/.exec(t) ?? /cd\s*(\d+)\s*de\s*(fortitude|reflexos?|vontade)/.exec(t);
  if (!save) return null;
  const [kindText, basicText, dcText] = save[0].startsWith('cd') ? [save[2]!, undefined, save[1]!] : [save[1]!, save[2], save[3]!];
  const kind: SaveKind = kindText.startsWith('fort') ? 'fortitude' : kindText.startsWith('ref') ? 'reflex' : 'will';
  // A save against a monster's check (Derrubar, Engolir) is the GM's to roll: only a save the creatures attempt.
  if (/teste de atletismo|atletismo \+\d+ contra/.test(t)) return null;
  const damage = /(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*(?:de\s*)?dano/.exec(t)?.[1]?.replace(/\s+/g, '');
  return { dc: Number(dcText), rule: { save: kind, basic: !!basicText, ...(damage ? { damage } : {}) } };
}

/** Whether a creature is immune (its keywords, its name). */
export function immuneTo(save: MonsterSave, words: string): boolean {
  const said = plain(words);
  return (save.immune ?? []).some((word) => said.includes(plain(word)));
}
