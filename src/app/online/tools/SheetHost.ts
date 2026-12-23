/**
 * Sends each admitted player the sheets of the tokens they control (`token-sheets`): the exact numbers of every
 * resource the token has and its linked stat block, as `atlas-host/src/sheets/sheets.ts` whitelists it. Only to that player, only for
 * tokens they control that their own scene shows them, and never part of a scene's projection. Sent on admission,
 * when their assignments change, when they move to another scene, and after each projection of their scene when
 * something on their sheets changed (a hit lowers HP). A scene whose snapshot is not at hand (parked, loading) keeps
 * the sheets its players have.
 *
 * Rolls from a sheet (`sheet-roll`) are found again on the GM's own copy of the stat block (`sheetRollFormula`) and
 * rolled through the dice host as the player's roll, so a player rolls only what their sheet offers. A roll of a sheet
 * the player threw on Tabletop's board is named the same way (`rollLabel`).
 */
import type { Character, ConditionDefinition, DiceRollResult, ResourceDefinition, SceneSnapshot, TokenEntity } from '@atlas-vtt/api-types';
import type { TokenControl } from '../control/TokenControl';
import type { SessionHandler, SessionPlayer } from '../GmSession';
import type { ControlMessage } from '../protocol';
import { MAX_CONTROL_MESSAGE_BYTES } from '../protocol';
import type { SceneSession } from '../scene/sceneContracts';
import { admitted } from '../scene/slotAudience';
import type { SlotChange, SlotProjection } from '../scene/slotViews';
import { RateLimit } from '../rateLimit';
import { SHEET_LIMITS, sheetColor, type AdvantageSide, sheetRollFormula, sheetRollLabel, type PlayerSheet, type SheetResource, type SheetRollRef, type TokenSheet } from '../../../../packages/atlas-host/src/sheets/sheets';
import type { SheetRollExtras } from './DiceHost';
import { combinedSide, writtenSide } from '../../../../packages/atlas-shared/src/index';
import { buildPlayerSheet } from '../../../../packages/atlas-host/src/sheets/templateSheets';
import { cardRollFormula, type SheetCard } from '../../../../packages/atlas-host/src/sheets/sheetCards';
import { applySheetEdit, isSheetEdit, PLAY_LIMITS, readPlayState, tokenHp, type SheetEdit } from '../../../../packages/atlas-host/src/sheets/playSheet';
import { attackFormula, DAMAGE_WAIT_MS, DEGREE_NAMES, degreeOf, rangeCheck, strikeRange, withPart, type AttackResult, type Degree } from '../../../../packages/atlas-host/src/sheets/strikes';
import { cardUse, cleanUsePlan, isUseRefusal, type UseReply } from '../../../../packages/atlas-host/src/sheets/uses';
import {
  affects, attackRuleOf, checkRuleOf, healRuleOf, immuneTo, monsterSaveOf, damageShare, dealt, feintHolds, flanks, HAND_REACH_FT, isSnaggingStrike, offGuardByConditions, precisionApplies, precisionOf, SAVE_NAMES, saveModifier, snagHolds, type Snag,
  saveRuleOf, skillModifier, strikeDamage, strikeTraits, type AttackRule, type CheckRule, type HealRule, type Feint, type SaveRule, type StrikeTraits, type TurnMark,
} from '../../../../packages/atlas-host/src/sheets/pf2eRules';
import { distanceBetweenTokens } from '../../../../packages/atlas-shared/src/app/measure/tokenDistance';
import type { PlayerScene } from '../scene/sceneTypes';

/** A sheets message stays under this, well inside a control message, with room for the envelope. */
const SHEETS_BUDGET_BYTES = Math.floor(MAX_CONTROL_MESSAGE_BYTES * 0.75);
/** How long a stat block read stays fresh without a change heard from the statblock plugin. */
const SHEET_CACHE_MS = 30_000;

export interface SheetHostOptions {
  session: SceneSession;
  control: TokenControl;
  projection: Pick<SlotProjection, 'slotOf' | 'shownSnapshot' | 'audience' | 'onSlotChange'>;
  /** The resources of the collection holding the map at `mapPath`. */
  resources(mapPath: string | null): readonly ResourceDefinition[];
  conditions?(mapPath: string | null): readonly ConditionDefinition[];
  /** The creature a token links (Fantasy Statblocks' shape, or a templated note's `TemplatedStatblock`), or null: none linked, or it cannot be read. */
  readStatblock(token: Character): unknown;
  /** Atlas's card of the token's stat block (`sheetCards.ts`); null or undefined where there is none (yet). */
  readCard?(token: Character): SheetCard | null | undefined;
  /** Calls `listener` when stat blocks may read differently (the statblock plugin updated); returns the stop. */
  onStatblocksChanged?(listener: () => void): () => void;
  /** Rolls a formula as the player's roll, named after the ability it was rolled from and with its side; false when refused. Without it sheets offer no rolls. */
  rollFor?(player: SessionPlayer, formula: string, extras?: SheetRollExtras): DiceRollResult | null;
  /** The frontmatter of the note the token links, for the playing part of its sheet (`playSheet.ts`); null where there is none. */
  readPlay?(token: Character): Record<string, unknown> | null;
  /** Changes that frontmatter through Obsidian (`processFrontMatter`); `change` returns false to leave it as it is. */
  editPlay?(token: Character, change: (frontmatter: Record<string, unknown>) => boolean): Promise<boolean>;
  /** Sets a token's current hit points in the GM's view; false when the view or the token is gone. */
  setHp?(viewId: string, tokenId: string, current: number): boolean;
  /** A token's AC as the GM's rules read it now (its note's `ac`, adjusted by its conditions); null where it has none. Without it Strikes roll with no number to beat. */
  armorClass?(token: TokenEntity): number | null;
  /** A player's Strike the GM's Atlas took: Combat+ plays its animation on the GM's map (fork, `pf2e-combat-ajustes`). */
  onStrike?(strike: { viewId: string; mapPath: string; attackerId: string; targetId: string; name: string; text: string; ranged: boolean }): StrikeAnswer | void;
  /**
   * A Usar / Conjurar button of a player's card, checked: what Combat+ does with it (`plan`), or done on the GM's map
   * (`cast`), through the vault's own plugin (`pf2e-combat-ajustes`). Without it the buttons do nothing.
   */
  onUse?(use: UseHook): Promise<UseHookAnswer | null> | UseHookAnswer | null;
  /** Tells the GM how a player's Strike went. */
  notify?(text: string): void;
  /** Asks the GM whether to apply the damage a player rolled: in full, halved or not at all. */
  askDamage?(question: { player: string; strike: string; target: string; amount: number; crit: boolean }, answer: (choice: 'full' | 'half' | 'none') => void): { hide(): void };
  /** Fork: a roll for someone else in the player's scene (a target's save), logged under its name. */
  rollAs?(player: SessionPlayer, label: string, formula: string, extras?: SheetRollExtras): DiceRollResult | null;
  /** Fork: a GM roll on a map (a monster's damage, a save for a character no one plays), logged under a name. */
  rollGm?(mapPath: string, label: string, formula: string, extras?: SheetRollExtras): DiceRollResult | null;
  /** Fork: Combat+ cast a monster's ability ({mapPath, casterId, name, caught}); returns the unsubscribe. */
  monsterCasts?(listener: (cast: Record<string, unknown>) => void): () => void;
  /** Fork: gives a token one of Atlas's PF2e conditions ("unconscious", "enfeebled" 1) in a view. */
  addCondition?(viewId: string, tokenId: string, slug: string, value?: number): boolean;
  /** Sets an exact PF2e condition value on the GM's token; zero clears it. */
  setCondition?(viewId: string, tokenId: string, slug: string, value: number): boolean;
  /**
   * Fork: asks the GM to allow a player's rest (8 hours) or Refocus (10 minutes) from their sheet; `answer` runs once.
   * Without it neither is taken: a rest heals and gives back every use, never the player's own call.
   */
  askRest?(question: { player: string; character: string; kind: 'rest' | 'refocus' }, answer: (allow: boolean) => void): { hide(): void };
  /** Fork: asks the GM to roll the targets' saves against a player's spell or ability. */
  askSave?(question: { player: string; ability: string; save: string; targets: readonly string[]; damage: number | null }, answer: (roll: boolean) => void): { hide(): void };
  /** Fork: each target's save and its share of the damage; the GM applies it or not. */
  askSaveDamage?(ability: string, rows: ReadonlyArray<{ target: string; outcome: string; dealt: number; notes: readonly string[] }>, answer: (apply: boolean) => void, kind?: 'damage' | 'heal'): { hide(): void };
  now?: () => number;
}

type AttackMessage = Extract<ControlMessage, { type: 'sheet-attack' }>;
type UseMessage = Extract<ControlMessage, { type: 'sheet-use' }>;

/** What the vault's hook is asked for a player's Usar (fork, `uses.ts`). */
export interface UseHook {
  step: 'plan' | 'cast';
  viewId: string;
  mapPath: string;
  casterId: string;
  /** The button's name on the card ("Azagaia · 1 ação", a spell's name). */
  name: string;
  ability: boolean;
  /** An ability's words, which Combat+ reads its area from. */
  text: string;
  targets?: string[];
  point?: { x: number; y: number };
  /** Who uses it, for the GM's notice. */
  player: string;
}

export interface UseHookAnswer {
  plan?: unknown;
  done?: boolean;
  gm?: boolean;
  refused?: string;
  /** The tokens Combat+ found in its area or on its targets once done. */
  caught?: unknown;
}

/** What the vault's Combat+ hook answers for a Strike: a wall in the way. Its animation reaches players as every Combat+ effect does (`FxHost`). */
export interface StrikeAnswer {
  blocked?: boolean;
}

/** A Strike that hit, whose damage waits for its player (`sheet-damage`). */
interface PendingDamage {
  playerId: string;
  tokenId: string;
  targetId: string;
  sceneId: string;
  viewId: string;
  formula: string;
  /** The damage roll of the player's card: rolled from the Ações menu, it is this Strike's. */
  damageIndex: number;
  strike: string;
  /** What the rules added to it ("crítico ×2", "Ataque Furtivo", "mortal d8"). */
  notes: string[];
  /** The target as the player sees it, and as the GM's map names it. */
  targetShown: string;
  targetName: string;
  crit: boolean;
  at: number;
}

/** Where the player's scene's fight stands (its round and whose turn), or null outside a fight. */
function turnMark(sent: PlayerScene): TurnMark | null {
  const initiative = sent.initiative;
  if (!initiative?.active) return null;
  return { round: initiative.round, turn: initiative.entries.findIndex((entry) => entry.isActive) };
}

/** A combatant's place in the order of the player's scene's fight; -1 when it has none. */
function turnOf(sent: PlayerScene, tokenId: string): number {
  return sent.initiative?.entries.findIndex((entry) => entry.tokenId === tokenId) ?? -1;
}

/** Natural d20 of a roll: the one d20 that counted, if there is exactly one. */
function naturalD20(roll: DiceRollResult): number | null {
  const dice = roll.rolls.filter((die) => die.max === 20 && !(die as { dropped?: unknown }).dropped && !(die as { discarded?: unknown }).discarded);
  return dice.length === 1 ? dice[0]!.value : null;
}

/** Text of a frontmatter value, or ''. */
const textOf = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** A token's own name on the GM's map, or ''. */
const tokenName = (token: TokenEntity): string => {
  const name = (token as { name?: unknown }).name;
  return typeof name === 'string' ? name.trim() : '';
};

/** A Golpe's name as the card writes it, without its cost ("Espada longa · 1 ação"). */
const strikeName = (label: string): string => label.replace(/\s*·.*$/, '').trim() || label;
const plainName = (text: string): string => strikeName(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const isCharacter = (token: TokenEntity | undefined): token is Character => token?.kind === 'character';

/** A roll's formula without the side written last (`1d20+5 adv`), and that side (Atlas 0.18's `writtenSide`). */
function withoutWrittenSide(written: string): { formula: string; written: AdvantageSide | null } {
  const { formula, side } = writtenSide(written);
  return { formula, written: side };
}

function displayName(token: Character): string | null {
  const name = typeof token.name === 'string' ? token.name.trim() : '';
  if (name) return name.slice(0, SHEET_LIMITS.name);
  const statblockName = typeof token.statblockName === 'string' ? token.statblockName.trim() : '';
  return statblockName ? statblockName.slice(0, SHEET_LIMITS.name) : null;
}

/** The token's numbers for every resource of the collection it has a value for. */
function resourcesOf(token: Character, definitions: readonly ResourceDefinition[]): SheetResource[] {
  const values = typeof token.resources === 'object' && token.resources !== null ? token.resources as Record<string, unknown> : {};
  const found: SheetResource[] = [];
  for (const definition of definitions) {
    const value = values[definition.key] as { current?: unknown; max?: unknown } | undefined;
    const max = typeof value?.max === 'number' && Number.isFinite(value.max) ? value.max : null;
    const current = definition.direction === 'static' ? max : typeof value?.current === 'number' && Number.isFinite(value.current) ? value.current : null;
    if (max === null || current === null) continue;
    const color = sheetColor(definition.color);
    found.push({ name: definition.name.slice(0, 60), current, max, ...(color ? { color } : {}) });
    if (found.length >= SHEET_LIMITS.resources) break;
  }
  return found;
}

/**
 * Keeps a list of sheets inside the budget: the largest cards go first (their text sheet stays), then the longest
 * stat blocks lose their sections, then their stat block.
 */
function fitSheets(entries: TokenSheet[]): TokenSheet[] {
  const size = (list: TokenSheet[]): number => new TextEncoder().encode(JSON.stringify(list)).length;
  let fitted = entries;
  while (size(fitted) > SHEETS_BUDGET_BYTES && fitted.some((entry) => entry.card)) {
    const cardBytes = fitted.map((entry) => (entry.card ? JSON.stringify(entry.card).length : -1));
    const largest = cardBytes.indexOf(Math.max(...cardBytes));
    fitted = fitted.map((entry, index) => {
      if (index !== largest) return entry;
      const { card: _card, ...rest } = entry;
      return rest;
    });
  }
  while (size(fitted) > SHEETS_BUDGET_BYTES) {
    const largest = fitted.reduce<{ index: number; bytes: number }>((best, entry, index) => {
      const bytes = entry.sheet ? JSON.stringify(entry.sheet).length : 0;
      return bytes > best.bytes ? { index, bytes } : best;
    }, { index: -1, bytes: 0 });
    if (largest.index < 0) return fitted.slice(0, Math.max(0, fitted.length - 1));
    fitted = fitted.map((entry, index) => {
      if (index !== largest.index || !entry.sheet) return entry;
      return entry.sheet.sections.length > 0 ? { ...entry, sheet: { ...entry.sheet, sections: entry.sheet.sections.slice(0, -1) } } : { ...entry, sheet: null };
    });
  }
  return fitted;
}

export class SheetHost implements SessionHandler {
  private readonly stops: Array<() => void> = [];
  /** What each player was sent last (its JSON), so a projection that changes nothing for them sends nothing. */
  private readonly sent = new Map<string, string>();
  private readonly cache = new Map<string, { at: number; sheet: PlayerSheet | null }>();
  private readonly limit = new RateLimit(SHEET_LIMITS.rollsPerSecond);
  private readonly editLimit = new RateLimit(PLAY_LIMITS.editsPerSecond);
  private readonly attackLimit = new RateLimit(SHEET_LIMITS.rollsPerSecond);
  private readonly useLimit = new RateLimit(SHEET_LIMITS.rollsPerSecond);
  private readonly pending = new Map<string, PendingDamage>();
  /** Feints that hold (fork, `pf2eRules.ts`), by "feinter>target". */
  private readonly feints = new Map<string, Feint>();
  /**
   * Fork: Snagging Strikes that hit, by target: who struck, where, and whether this host gave the target its off-guard
   * condition (taken off again when the snag ends: the striker's next turn, or the target out of the hand's reach).
   */
  private readonly snags = new Map<string, Snag & { attackerId: string; sceneId: string; viewId: string; gave: boolean }>();
  /** Who a player's token is hidden from (Esconder-se), by "hider>observer", and since when. */
  private readonly hidden = new Map<string, number>();
  /** Saves asked of players against a monster's ability (fork), by ask id. */
  private readonly saveAsks = new Map<string, { tokenId: string; playerIds: string[]; resolve(player: SessionPlayer | null): void }>();
  private saveCount = 0;
  /** Edits are written one after another, so two quick clicks never read the same note. */
  private editing: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: SheetHostOptions) {}

  start(): void {
    if (this.stops.length > 0) return;
    const { session, control, projection } = this.options;
    this.stops.push(
      session.use(this),
      control.onChange((playerIds) => playerIds.forEach((playerId) => this.sendIfChanged(playerId))),
      projection.onSlotChange((change) => this.slotChanged(change)),
    );
    const stopStatblocks = this.options.onStatblocksChanged?.(() => {
      this.cache.clear();
      for (const playerId of admitted(session.getPlayers())) this.sendIfChanged(playerId);
    });
    if (stopStatblocks) this.stops.push(stopStatblocks);
    const stopCasts = this.options.monsterCasts?.((cast) => {
      try {
        this.monsterCast(cast);
      } catch (error) {
        console.warn("[Atlas VTT Connect] A monster's save was not asked:", error);
      }
    });
    if (stopCasts) this.stops.push(stopCasts);
  }

  stop(): void {
    this.stops.splice(0).forEach((stop) => stop());
    this.sent.clear();
    this.cache.clear();
  }

  onAdmitted(player: SessionPlayer): void {
    // A reconnect or a new tab has none of what was sent before.
    this.sent.delete(player.playerId);
    this.sendIfChanged(player.playerId);
  }

  onGone(player: SessionPlayer): void {
    this.sent.delete(player.playerId);
  }

  onMessage(player: SessionPlayer, message: ControlMessage): void {
    if (message.type === 'sheet-edit') {
      this.sheetEdit(player, message.tokenId, message.edit);
      return;
    }
    if (message.type === 'sheet-attack') {
      this.sheetAttack(player, message);
      return;
    }
    if (message.type === 'save-roll') {
      const ask = this.saveAsks.get(message.askId);
      if (ask && ask.playerIds.includes(player.playerId) && this.options.control.controls(player.playerId, ask.tokenId)) ask.resolve(player);
      return;
    }
    if (message.type === 'sheet-use') {
      void this.sheetUse(player, message);
      return;
    }
    if (message.type === 'sheet-damage') {
      this.sheetDamage(player, message.attackId, message.bonus);
      return;
    }
    if (message.type !== 'sheet-roll' || !this.options.rollFor) return;
    if (!this.options.control.controls(player.playerId, message.tokenId) || !this.limit.allow(player.playerId, this.now())) return;
    // The damage of a Strike of theirs that hit, rolled from the menu: rolled as that Strike's, and the GM asked.
    const hit = message.roll.kind === 'card' ? this.pendingFor(player.playerId, message.tokenId, message.roll.index) : null;
    if (hit) {
      this.sheetDamage(player, hit, message.roll.bonus);
      return;
    }
    const found = this.sheetRoll(player, message.tokenId, message.roll);
    if (!found) return;
    // A side written into the text (`+5 adv`, Atlas 0.18) and the one the player asked for with Shift or Alt: opposite sides cancel.
    // The word goes with the roll as its side, not in the formula, so an Atlas before 0.18 (which does not read it) rolls it too.
    const side = combinedSide(found.written, message.roll.side ?? null);
    // A modifier the player asked for (Ctrl-click on their page): added to the GM's own formula, named in the roll.
    const bonus = message.roll.bonus;
    const formula = bonus ? `${found.formula} ${bonus < 0 ? '-' : '+'}${Math.abs(bonus)}[Modificador]` : found.formula;
    const label = bonus ? `${found.label} (${bonus < 0 ? '−' : '+'}${Math.abs(bonus)})`.slice(0, SHEET_LIMITS.name) : found.label;
    this.options.rollFor(player, formula, { abilityName: label, ...(side ? { advantage: side } : {}), ...this.rollerOf(message.tokenId, player.playerId) });
  }

  /** The token a roll is from and its stat block, so the GM's PF2e plugins read the roller's conditions. */
  private rollerOf(tokenId: string, playerId: string): { tokenId: string; statblockPath?: string } {
    const token = this.sceneOf(playerId)?.snapshot.objects.tokens[tokenId];
    const path = isCharacter(token) && typeof token.statblockPath === 'string' ? token.statblockPath : '';
    return { tokenId, ...(path ? { statblockPath: path } : {}) };
  }

  /**
   * A player's Strike (fork, `strikes.ts`): only from a token they control and their scene shows, at another token they
   * were sent, with a Golpe of the card they were sent. The range is measured on the GM's map, the attack rolled against
   * the target's AC as the GM's rules read it; the player is told the degree, never the AC. A hit keeps its damage
   * waiting for the player.
   */
  private sheetAttack(player: SessionPlayer, message: AttackMessage): void {
    const { control, session } = this.options;
    const rollFor = this.options.rollFor?.bind(this.options);
    if (!rollFor || !control.controls(player.playerId, message.tokenId)) return;
    const reply = (result: Omit<AttackResult, 'attackId' | 'tokenId'>): void => {
      session.send(player.playerId, { v: 1, type: 'attack-result', result: { attackId: message.attackId, tokenId: message.tokenId, ...result } });
    };
    const slot = this.options.projection.slotOf(player.playerId);
    const scene = this.sceneOf(player.playerId);
    const sent = slot?.lastSent ?? null;
    const token = scene?.snapshot.objects.tokens[message.tokenId];
    if (!slot || !scene || !sent || !isCharacter(token) || !Object.hasOwn(scene.shown, message.tokenId)) return;
    const card = this.cardOf(token);
    const attackRoll = card?.rolls[message.attack.index];
    const attackWritten = card ? cardRollFormula(card, message.attack.index, message.attack.text) : null;
    const weaponName = strikeName(attackRoll?.label || 'Golpe').slice(0, 120);
    const strike = (message.snag ? `Golpe Fisgador (${weaponName})` : weaponName).slice(0, 120);
    const shownTarget = Object.hasOwn(sent.tokens, message.target) ? sent.tokens[message.target] : undefined;
    const targetShown = (shownTarget?.name ?? 'Criatura').slice(0, 120);
    if (!this.attackLimit.allow(player.playerId, this.now())) return reply({ strike, target: targetShown, refused: 'busy' });
    const target = scene.snapshot.objects.tokens[message.target];
    if (!shownTarget || !target || message.target === message.tokenId) return reply({ strike, target: targetShown, refused: 'target' });
    if (!card || !attackRoll || !attackWritten) return reply({ strike, target: targetShown, refused: 'roll' });

    // The range as the Golpe's text in the note says it, measured on the GM's map by the rules players measure with.
    const frontmatter = this.options.readPlay?.(token) ?? null;
    const attacks = Array.isArray(frontmatter?.attacks) ? frontmatter.attacks as unknown[] : [];
    const entry = attacks.find((each) => typeof each === 'object' && each !== null && plainName(textOf((each as { name?: unknown }).name)) === plainName(attackRoll.label)) as { name?: unknown; desc?: unknown } | undefined;
    const range = strikeRange(`${textOf(entry?.desc)} ${textOf(entry?.name)}`);
    const distance = this.feetBetween(token, target, sent);
    const check = distance === null ? { ok: true as const, penalty: 0 } : rangeCheck(range, distance);
    if (!check.ok) return reply({ strike, target: targetShown, refused: 'range', ...(distance !== null ? { distance } : {}) });
    if (message.snag) {
      // Fork: only a character whose sheet has Snagging Strike, with a melee Golpe, at a target within reach of the hand.
      const actions = Array.isArray(frontmatter?.actions) ? frontmatter.actions as unknown[] : [];
      const knows = actions.some((each) => typeof each === 'object' && each !== null && isSnaggingStrike(textOf((each as { name?: unknown }).name)));
      if (!knows || range.kind === 'ranged') return reply({ strike, target: targetShown, refused: 'roll' });
      if (distance !== null && distance > HAND_REACH_FT) return reply({ strike, target: targetShown, refused: 'range', distance });
    }

    // The blow is seen as it is struck: Combat+'s animation on the GM's map (whose PF2e plugin says when a wall is in
    // the way: no line of effect, no attack), which reaches the players' maps as every Combat+ effect does (`FxHost`).
    let answer: StrikeAnswer | void = undefined;
    try {
      answer = this.options.onStrike?.({
        viewId: slot.tab.viewId, mapPath: slot.mapPath, attackerId: message.tokenId, targetId: message.target,
        name: strike, text: textOf(entry?.desc), ranged: range.kind === 'ranged',
      });
    } catch (error) {
      console.warn("[Atlas VTT Connect] Could not animate a player's Strike:", error);
    }
    if (answer?.blocked === true) return reply({ strike, target: targetShown, refused: 'blocked', ...(distance !== null ? { distance } : {}) });
    const traitsNow = strikeTraits(`${textOf(entry?.desc)} ${textOf(entry?.name)} ${attackRoll.label}`);
    const offGuardNow = this.offGuardTo(message.tokenId, token, message.target, target, traitsNow, scene.snapshot.objects.tokens, sent);
    const baseAc = this.armorClassOf(target);
    // Off-guard (−2 circumstance) from a flank or a feint; one from a condition is in the AC already, and they don't stack.
    const ac = baseAc !== null && offGuardNow && offGuardNow !== 'condição' ? baseAc - 2 : baseAc;
    const side = combinedSide(withoutWrittenSide(attackWritten).written, message.side ?? null);
    let formula = withPart(attackFormula(withoutWrittenSide(attackWritten).formula), -check.penalty, 'Distância');
    formula = withPart(formula, message.bonus ?? 0, 'Modificador');
    const label = `${strike} → ${targetShown}`.slice(0, SHEET_LIMITS.name);
    const strikerName = displayName(token) ?? player.name;
    // What the GM's notice says, for the table's log too: off-guard and why (flanked by whom), a range penalty, a snag.
    const notes = [
      ...(offGuardNow && offGuardNow !== 'condição' ? [`desprevenido (${offGuardNow})`] : []),
      ...(check.penalty ? [`−${check.penalty} distância`] : []),
    ];
    const hitNotes = message.snag ? [`${tokenName(target) || targetShown} desprevenido até o próximo turno de ${strikerName} ou até sair de 5 ft`] : [];
    const rolled = rollFor(player, formula, {
      abilityName: label, ...(side ? { advantage: side } : {}), ...this.rollerOf(message.tokenId, player.playerId), ...(ac !== null ? { target: ac } : {}),
      ...(notes.length > 0 ? { notes } : {}), ...(hitNotes.length > 0 ? { hitNotes } : {}),
    });
    if (!rolled) return reply({ strike, target: targetShown, refused: 'roll' });
    const degree: Degree | undefined = ac !== null ? degreeOf(rolled.total, ac, naturalD20(rolled)) : undefined;
    const hit = degree === undefined || degree >= 2;
    const damageWritten = message.damage && card ? cardRollFormula(card, message.damage.index, message.damage.text) : null;
    const crit = degree === 3;
    if (hit && damageWritten) {
      // The damage as the book has it: precision against an off-guard target, deadly and fatal on a critical hit.
      const traits = traitsNow;
      const precision = precisionApplies(traits) ? precisionOf(frontmatter?.features) : null;
      const offGuard = precision ? offGuardNow : null;
      const built = strikeDamage(withoutWrittenSide(damageWritten).formula, crit ? 3 : 2, traits, offGuard ? precision : null);
      if (offGuard && offGuard !== 'condição') built.notes.push(offGuard);
      this.prunePending();
      // A new Strike of the token replaces the damage its last one was waiting for.
      for (const [id, pending] of this.pending) if (pending.playerId === player.playerId && pending.tokenId === message.tokenId) this.pending.delete(id);
      this.pending.set(message.attackId, {
        playerId: player.playerId, tokenId: message.tokenId, targetId: message.target, sceneId: slot.sceneId, viewId: slot.tab.viewId,
        formula: built.formula, notes: built.notes, damageIndex: message.damage!.index, strike, targetShown,
        targetName: tokenName(target) || targetShown, crit, at: this.now(),
      });
    }
    const targetName = tokenName(target) || targetShown;
    // Fork: a Snagging Strike that hit leaves the target off-guard (to everyone) as a condition on its token.
    if (message.snag && hit) this.snagged(message.tokenId, message.target, target, slot.sceneId, slot.tab.viewId, sent);
    // Striking gives the hider away; a feint's off-guard on a success is spent on this melee Strike.
    this.hidden.delete(`${message.tokenId}>${message.target}`);
    if (!traitsNow.ranged) {
      const feint = this.feints.get(`${message.tokenId}>${message.target}`);
      if (feint && !feint.critical) this.feints.delete(`${message.tokenId}>${message.target}`);
    }
    this.options.notify?.(`${displayName(token) ?? player.name}: ${strike} → ${targetName}: ${degree !== undefined ? `${DEGREE_NAMES[degree]} (${rolled.total} contra CA ${ac})` : `${rolled.total} (alvo sem CA)`}${check.penalty ? ` · −${check.penalty} distância` : ''}${offGuardNow && offGuardNow !== 'condição' ? ` · desprevenido (${offGuardNow})` : ''}${message.snag && hit ? ` · ${targetName} desprevenido até o próximo turno de ${displayName(token) ?? player.name} ou até sair de 5 ft` : ''}`);
    reply({
      strike, target: targetShown, ...(degree !== undefined ? { degree } : {}), ...(distance !== null ? { distance } : {}),
      ...(check.penalty ? { penalty: check.penalty } : {}), ...(hit && damageWritten ? { damage: { crit } } : {}),
    });
  }

  /** The damage of a Strike that hit, rolled for its player (doubled on a critical hit); the GM decides what it does. */
  private sheetDamage(player: SessionPlayer, attackId: string, bonus: number | undefined): void {
    const rollFor = this.options.rollFor?.bind(this.options);
    this.prunePending();
    const pending = this.pending.get(attackId);
    if (!rollFor || !pending || pending.playerId !== player.playerId) return;
    this.pending.delete(attackId);
    const formula = withPart(pending.formula, bonus ?? 0, 'Modificador');
    const label = `${pending.strike} → ${pending.targetShown}: dano${pending.notes.length ? ` (${pending.notes.join(', ')})` : ''}`.slice(0, SHEET_LIMITS.name);
    const rolled = rollFor(player, formula, { abilityName: label, ...this.rollerOf(pending.tokenId, player.playerId) });
    if (!rolled) return;
    const amount = Math.max(0, Math.round(rolled.total));
    const answer = (choice: 'full' | 'half' | 'none'): void => {
      if (choice === 'none') return;
      const token = this.options.projection.shownSnapshot(pending.sceneId)?.objects.tokens[pending.targetId];
      const hp = tokenHp(token);
      if (!hp) return;
      const dealt = choice === 'half' ? Math.floor(amount / 2) : amount;
      this.options.setHp?.(pending.viewId, pending.targetId, Math.max(0, hp.current - dealt));
    };
    if (this.options.askDamage) this.options.askDamage({ player: player.name, strike: pending.strike, target: pending.targetName, amount, crit: pending.crit }, answer);
  }

  /**
   * A Usar / Conjurar of a player's card (fork, `uses.ts`): only from a token they control and their scene shows, a
   * button their card has; its targets tokens they were sent, within its range, measured on the GM's map. Combat+ then
   * does it on the GM's map, whose animation reaches the players who see it (`FxHost`).
   */
  private async sheetUse(player: SessionPlayer, message: UseMessage): Promise<void> {
    const reply = (answer: Omit<UseReply, 'useId'>): void => {
      this.options.session.send(player.playerId, { v: 1, type: 'use-reply', reply: { useId: message.useId, ...answer } });
    };
    const onUse = this.options.onUse?.bind(this.options);
    if (!onUse || !this.options.control.controls(player.playerId, message.tokenId)) return reply({ refused: 'failed' });
    if (!this.useLimit.allow(player.playerId, this.now())) return reply({ refused: 'busy' });
    const slot = this.options.projection.slotOf(player.playerId);
    const scene = this.sceneOf(player.playerId);
    const sent = slot?.lastSent ?? null;
    const token = scene?.snapshot.objects.tokens[message.tokenId];
    if (!slot || !scene || !sent || !isCharacter(token) || !Object.hasOwn(scene.shown, message.tokenId)) return reply({ refused: 'map' });
    const card = this.cardOf(token);
    const found = card ? cardUse(card.html, message.name) : null;
    if (!found) return reply({ refused: 'unknown' });
    const hook: UseHook = {
      step: 'plan', viewId: slot.tab.viewId, mapPath: slot.mapPath, casterId: message.tokenId, name: message.name,
      ability: found.ability, text: found.text, player: displayName(token) ?? player.name,
    };
    const ask = async (use: UseHook): Promise<UseHookAnswer | null> => {
      try {
        return await onUse(use);
      } catch (error) {
        console.warn("[Atlas VTT Connect] Combat+ could not do a player's Usar:", error);
        return null;
      }
    };
    const planned = await ask(hook);
    const plan = planned ? cleanUsePlan(planned.plan) : null;
    if (!planned || !plan) return reply({ refused: isUseRefusal(planned?.refused) ? planned.refused : 'unknown' });
    if (message.step === 'plan') return reply({ plan });

    // The targets: tokens they were sent, in reach; a spot within the range (Combat+ keeps it there too).
    const targets = (message.targets ?? []).filter((id, index, all) => all.indexOf(id) === index);
    if (plan.kind === 'target') {
      if (targets.length === 0 || targets.some((id) => !Object.hasOwn(sent.tokens, id) || !scene.snapshot.objects.tokens[id])) return reply({ refused: 'target' });
      if (plan.range) {
        for (const id of targets) {
          const feet = this.feetBetween(token, scene.snapshot.objects.tokens[id]!, sent);
          if (feet !== null && feet > plan.range + 0.01) return reply({ refused: 'range' });
        }
      }
    }
    const checkRule = checkRuleOf(message.name);
    if (checkRule?.melee && plan.kind === 'target') {
      for (const id of targets) {
        const feet = this.feetBetween(token, scene.snapshot.objects.tokens[id]!, sent);
        if (feet !== null && feet > 5) return reply({ refused: 'range' });
      }
    }
    if ((plan.kind === 'point' || plan.kind === 'aim') && !message.point) return reply({ refused: 'target' });
    if (plan.kind === 'point' && plan.range && message.point) {
      const feet = this.feetTo(token, message.point, sent);
      if (feet !== null && feet > plan.range + this.cellFeet(sent)) return reply({ refused: 'range' });
    }
    const done = await ask({
      ...hook, step: 'cast',
      ...(plan.kind === 'target' ? { targets: targets.slice(0, plan.count ?? 1) } : {}),
      ...((plan.kind === 'point' || plan.kind === 'aim') && message.point ? { point: { x: message.point.x, y: message.point.y } } : {}),
    });
    if (!done?.done) return reply({ refused: isUseRefusal(done?.refused) ? done.refused : 'failed' });
    reply({ done: true, ...(done.gm ? { gm: true } : {}) });
    if (checkRule && !done.gm) {
      const versus = checkRule.versus === 'observers'
        ? Object.entries(scene.snapshot.objects.tokens).filter(([id, each]) => id !== message.tokenId && isCharacter(each) && this.options.control.playersOf(id).length === 0).map(([id]) => id)
        : targets.slice(0, plan.count ?? 1);
      this.checkFlow(player, token, hook.player, plan.name, checkRule, versus, sent, message.bonus ?? 0);
      return;
    }
    const attackRule = done.gm ? null : attackRuleOf(message.name);
    if (attackRule && plan.kind === 'target') {
      this.spellAttackFlow(player, token, hook.player, plan.name, attackRule, targets.slice(0, plan.count ?? 1), slot.tab.viewId, slot.sceneId, sent, message.bonus ?? 0);
      return;
    }
    const healRule = done.gm ? null : healRuleOf(message.name);
    if (healRule && plan.kind === 'target') {
      this.healFlow(player, token, hook.player, plan.name, healRule, targets.slice(0, plan.count ?? 1), slot.tab.viewId, slot.sceneId);
      return;
    }
    const rule = done.gm ? null : saveRuleOf(message.name);
    if (!rule) {
      this.options.notify?.(`${hook.player}: ${plan.name}${done.gm ? ' (aguardando você posicionar)' : ''}`);
      return;
    }
    // Who it reached: the targets picked, or those Combat+ found in its area.
    const caught = Array.isArray(done.caught) ? done.caught.filter((id): id is string => typeof id === 'string') : [];
    const reached = (plan.kind === 'target' ? targets.slice(0, plan.count ?? 1) : caught)
      .filter((id, index, all) => all.indexOf(id) === index && id !== message.tokenId && isCharacter(scene.snapshot.objects.tokens[id]));
    this.saveFlow(player, token, hook.player, plan.name, rule, reached, slot.tab.viewId, slot.sceneId);
  }

  /**
   * A player's spell or ability with a save (fork, `pf2eRules.ts`): its damage rolled for the caster, then the GM asked
   * to roll each target's save against the caster's DC; each target's conditions given by its degree and its share of
   * the damage offered to the GM to apply.
   */
  private saveFlow(player: SessionPlayer, caster: Character, casterName: string, ability: string, rule: SaveRule, targetIds: readonly string[], viewId: string, sceneId: string): void {
    const snapshot = (): Record<string, TokenEntity> => this.options.projection.shownSnapshot(sceneId)?.objects.tokens ?? {};
    const casterSheet = this.options.readPlay?.(caster) ?? null;
    const dc = Number(casterSheet?.spelldc ?? casterSheet?.classdc);
    const targets = targetIds.flatMap((id) => {
      const target = snapshot()[id];
      if (!isCharacter(target)) return [];
      const sheet = this.options.readPlay?.(target) ?? null;
      const features = JSON.stringify([sheet?.features ?? [], sheet?.actions ?? [], sheet?.reactions ?? []]);
      return affects(rule, sheet?.keywords, features) ? [{ id, token: target, sheet, name: tokenName(target) || 'Criatura' }] : [];
    });
    const saveText = `${SAVE_NAMES[rule.save]}${rule.basic ? ' básico' : ''} CD ${Number.isFinite(dc) ? dc : '?'}`;
    if (targets.length === 0 || !Number.isFinite(dc)) {
      this.options.notify?.(`${casterName}: ${ability}${targets.length === 0 ? ' (nenhum alvo afetado)' : ' (a ficha não tem CD de magia)'}`);
      return;
    }
    const damage = rule.damage ? this.options.rollFor?.(player, rule.damage, { abilityName: `${ability}: dano`.slice(0, SHEET_LIMITS.name), ...this.rollerOf(caster.id, player.playerId) }) ?? null : null;
    const total = damage ? Math.max(0, Math.round(damage.total)) : null;
    const rollSaves = (): void => {
      const rows = targets.map(({ id, token, sheet, name }) => {
        const mod = saveModifier(sheet?.saves, rule.save);
        if (mod === null) return { id, target: name, outcome: `sem ${SAVE_NAMES[rule.save]} na ficha`, degree: null, dealt: 0, notes: [] as string[] };
        const rolled = this.options.rollAs?.(player, name, `1d20${mod < 0 ? '-' : '+'}${Math.abs(mod)}`, {
          abilityName: `${SAVE_NAMES[rule.save]} (${ability})`.slice(0, SHEET_LIMITS.name), tokenId: id,
          ...(typeof token.statblockPath === 'string' && token.statblockPath ? { statblockPath: token.statblockPath } : {}), target: dc,
        }) ?? null;
        if (!rolled) return { id, target: name, outcome: 'não rolou', degree: null, dealt: 0, notes: [] as string[] };
        const degree = degreeOf(rolled.total, dc, naturalD20(rolled));
        const notes: string[] = [];
        for (const condition of rule.conditions?.[degree] ?? []) {
          const given = this.options.addCondition?.(viewId, id, condition.slug, condition.value) ?? false;
          notes.push(given ? condition.label : `${condition.label} (aplique à mão)`);
        }
        const note = rule.notes?.[degree];
        if (note) notes.push(note);
        return { id, target: name, outcome: `${DEGREE_NAMES[degree]} (${rolled.total})`, degree, dealt: total !== null ? dealt(total, damageShare(rule, degree)) : 0, notes };
      });
      this.options.askSaveDamage?.(ability, rows, (apply) => {
        if (!apply) return;
        for (const row of rows) {
          if (row.dealt <= 0) continue;
          const hp = tokenHp(snapshot()[row.id]);
          if (hp) this.options.setHp?.(viewId, row.id, Math.max(0, hp.current - row.dealt));
        }
      });
    };
    if (this.options.askSave) {
      this.options.askSave({ player: casterName, ability, save: saveText, targets: targets.map((each) => each.name), damage: total }, (roll) => {
        if (roll) rollSaves();
      });
    } else rollSaves();
  }

  /**
   * A skill check of a player's against each target's DC (fork, `CHECK_RULES`: Fintar against Perception), rolled as
   * theirs with the DC as its number to beat; the degree is the GM's to read, and a feint's off-guard is kept for the
   * player's Strikes.
   */
  private checkFlow(player: SessionPlayer, user: Character, userName: string, ability: string, rule: CheckRule, targetIds: readonly string[], sent: PlayerScene, extra = 0): void {
    const sheet = this.options.readPlay?.(user) ?? null;
    const mod = skillModifier(sheet?.skillsaves, rule.skill) ?? 0;
    const tokens = this.sceneOf(player.playerId)?.snapshot.objects.tokens ?? {};
    // Each target's DC: 10 + its Perception (or the save's modifier).
    const against = targetIds.flatMap((id) => {
      const target = tokens[id];
      if (!isCharacter(target)) return [];
      const targetSheet = this.options.readPlay?.(target) ?? null;
      const perception = targetSheet?.perception;
      const defense = rule.against === 'perception'
        ? (typeof perception === 'number' || (typeof perception === 'string' && /\d/.test(perception)) ? Number(String(perception).replace(/[^\d+-]/g, '')) : null)
        : saveModifier(targetSheet?.saves, rule.against);
      return defense === null || !Number.isFinite(defense) ? [] : [{ id, name: tokenName(target) || 'Criatura', dc: 10 + defense }];
    });
    if (against.length === 0) {
      this.options.notify?.(`${userName}: ${ability}: nenhum alvo com ${rule.against === 'perception' ? 'Percepção' : SAVE_NAMES[rule.against]} na ficha.`);
      return;
    }
    // One check, read against each DC (Player Core: Hide against every creature's Perception DC).
    const single = against.length === 1 ? against[0]! : null;
    // Fork: the modifier the player chose with Ctrl on Usar (a circumstance bonus, a penalty…).
    const rolled = this.options.rollFor?.(player, withPart(`1d20${mod < 0 ? '-' : '+'}${Math.abs(mod)}`, extra, 'Modificador'), {
      abilityName: `${rule.skill} (${ability}${single ? ` → ${single.name}` : ''})${extra ? ` (${extra < 0 ? '−' : '+'}${Math.abs(extra)})` : ''}`.slice(0, SHEET_LIMITS.name), ...this.rollerOf(user.id, player.playerId),
      ...(single ? { target: single.dc } : {}),
    }) ?? null;
    if (!rolled) return;
    const lines: string[] = [];
    for (const { id, name, dc } of against) {
      const degree = degreeOf(rolled.total, dc, naturalD20(rolled));
      if (/fintar/i.test(ability) && degree >= 2) this.feints.set(`${user.id}>${id}`, { critical: degree === 3, at: turnMark(sent), time: this.now() });
      if (rule.versus === 'observers') {
        if (degree >= 2) this.hidden.set(`${user.id}>${id}`, this.now());
        else this.hidden.delete(`${user.id}>${id}`);
      }
      const note = rule.notes[degree];
      lines.push(`${name}: ${DEGREE_NAMES[degree]} (CD ${dc})${note ? ` · ${note}` : ''}`);
    }
    this.options.notify?.(`${userName}: ${ability} (${rolled.total}) → ${lines.join(' | ')}`);
  }

  /**
   * A spell attack of a player's (fork, `ATTACK_RULES`): rolled as theirs against each target's AC (lowered when it is
   * off-guard to them), its damage rolled on a hit (doubled on a critical hit) and offered to the GM to apply.
   */
  private spellAttackFlow(player: SessionPlayer, user: Character, userName: string, ability: string, rule: AttackRule, targetIds: readonly string[], viewId: string, sceneId: string, sent: PlayerScene, extra = 0): void {
    const sheet = this.options.readPlay?.(user) ?? null;
    const written = sheet?.spellattack;
    const bonus = typeof written === 'number' ? written : typeof written === 'string' ? Number(written.replace(/[^\d+-]/g, '')) : NaN;
    const tokens = this.sceneOf(player.playerId)?.snapshot.objects.tokens ?? {};
    const traits = strikeTraits('Ataque de magia. À distância.');
    for (const id of targetIds) {
      const target = tokens[id];
      if (!isCharacter(target)) continue;
      const name = tokenName(target) || 'Criatura';
      const offGuard = this.offGuardTo(user.id, user, id, target, traits, tokens, sent);
      const baseAc = this.armorClassOf(target);
      const ac = baseAc !== null && offGuard && offGuard !== 'condição' ? baseAc - 2 : baseAc;
      const label = `${ability} → ${name}`.slice(0, SHEET_LIMITS.name);
      // Fork: the modifier the player chose with Ctrl on Usar (multiple attack penalty, a circumstance bonus…).
      const notes = offGuard && offGuard !== 'condição' ? [`desprevenido (${offGuard})`] : [];
      const rolled = this.options.rollFor?.(player, withPart(`1d20${Number.isFinite(bonus) && bonus < 0 ? '-' : '+'}${Number.isFinite(bonus) ? Math.abs(bonus) : 0}`, extra, 'Modificador'), {
        abilityName: label, ...this.rollerOf(user.id, player.playerId), ...(ac !== null ? { target: ac } : {}), ...(notes.length > 0 ? { notes } : {}),
      }) ?? null;
      this.hidden.delete(`${user.id}>${id}`);
      if (!rolled) continue;
      const degree: Degree = ac !== null ? degreeOf(rolled.total, ac, naturalD20(rolled)) : 2;
      const note = rule.notes?.[degree];
      this.options.notify?.(`${userName}: ${label}: ${DEGREE_NAMES[degree]} (${rolled.total}${ac !== null ? ` contra CA ${ac}` : ''})${notes.length > 0 ? ` · ${notes.join(' · ')}` : ''}${note ? ` · ${note}` : ''}`);
      if (degree < 2) continue;
      const damage = this.options.rollFor?.(player, degree === 3 ? `(${rule.damage})*2` : rule.damage, {
        abilityName: `${label}: dano${degree === 3 ? ' (crítico ×2)' : ''}`.slice(0, SHEET_LIMITS.name), ...this.rollerOf(user.id, player.playerId),
      }) ?? null;
      if (!damage) continue;
      const amount = Math.max(0, Math.round(damage.total));
      this.options.askDamage?.({ player: player.name, strike: ability, target: name, amount, crit: degree === 3 }, (choice) => {
        if (choice === 'none') return;
        const hp = tokenHp(this.options.projection.shownSnapshot(sceneId)?.objects.tokens[id]);
        if (hp) this.options.setHp?.(viewId, id, Math.max(0, hp.current - (choice === 'half' ? Math.floor(amount / 2) : amount)));
      });
    }
  }

  /**
   * Healing (fork, `HEAL_RULES`): rolled for the caster; the living get it back, up to their maximum, when the GM
   * applies it; the undead take it as damage with a basic save, as a save spell's.
   */
  private healFlow(player: SessionPlayer, user: Character, userName: string, ability: string, rule: HealRule, targetIds: readonly string[], viewId: string, sceneId: string): void {
    const tokens = this.options.projection.shownSnapshot(sceneId)?.objects.tokens ?? {};
    const undead = targetIds.filter((id) => {
      const target = tokens[id];
      if (!isCharacter(target)) return false;
      const sheet = this.options.readPlay?.(target) ?? null;
      return affects({ only: rule.only }, sheet?.keywords, JSON.stringify([sheet?.features ?? [], sheet?.actions ?? []]));
    });
    const living = targetIds.filter((id) => !undead.includes(id) && isCharacter(tokens[id]));
    if (undead.length > 0) this.saveFlow(player, user, userName, ability, { save: rule.save, basic: true, damage: rule.heal }, undead, viewId, sceneId);
    if (living.length === 0) return;
    const rolled = this.options.rollFor?.(player, rule.heal, { abilityName: `${ability}: cura`.slice(0, SHEET_LIMITS.name), ...this.rollerOf(user.id, player.playerId) }) ?? null;
    if (!rolled) return;
    const amount = Math.max(0, Math.round(rolled.total));
    const rows = living.map((id) => {
      const target = tokens[id];
      const hp = tokenHp(target);
      const gain = hp ? Math.max(0, Math.min(amount, hp.max - hp.current)) : amount;
      return { id, target: isCharacter(target) ? tokenName(target) || 'Criatura' : 'Criatura', outcome: `recupera ${gain} PV`, dealt: gain, notes: [] as string[] };
    });
    this.options.askSaveDamage?.(`${ability} (cura de ${amount})`, rows, (apply) => {
      if (!apply) return;
      for (const row of rows) {
        const hp = tokenHp(this.options.projection.shownSnapshot(sceneId)?.objects.tokens[row.id]);
        if (hp) this.options.setHp?.(viewId, row.id, Math.min(hp.max, hp.current + row.dealt));
      }
    }, 'heal');
  }

  /**
   * A monster's ability cast by Combat+ (fork): when it calls for a save (this adventure's table, or its own words),
   * each creature it caught rolls it: a character a connected player controls is asked on their page and rolls it
   * themselves (90 s, then the GM's Atlas rolls it), every other creature's is rolled by the GM's Atlas. The damage is
   * rolled once; each one's conditions are given by its degree, and the GM is shown each one's share to apply.
   */
  private monsterCast(cast: Record<string, unknown>): void {
    const mapPath = typeof cast.mapPath === 'string' ? cast.mapPath : '';
    const casterId = typeof cast.casterId === 'string' ? cast.casterId : '';
    const name = typeof cast.name === 'string' ? cast.name.slice(0, 120) : '';
    const caught = Array.isArray(cast.caught) ? cast.caught.filter((id): id is string => typeof id === 'string') : [];
    if (!mapPath || !casterId || !name || caught.length === 0) return;
    // The map as a player's scene shows it: the GM plays it online.
    const players = admitted(this.options.session.getPlayers());
    const slot = players.map((id) => this.options.projection.slotOf(id)).find((each) => each?.mapPath === mapPath) ?? null;
    if (!slot) return;
    const tokens = (): Record<string, TokenEntity> => this.options.projection.shownSnapshot(slot.sceneId)?.objects.tokens ?? {};
    const caster = tokens()[casterId];
    if (!isCharacter(caster) || this.isPartyMember(casterId, caster)) return;
    const casterSheet = this.options.readPlay?.(caster) ?? null;
    const entries = ['attacks', 'actions', 'reactions', 'abilities', 'features'].flatMap((key) => (Array.isArray(casterSheet?.[key]) ? casterSheet[key] as unknown[] : []));
    const base = (text: string): string => text.split(' · ')[0]!.trim().toLowerCase();
    const entry = entries.find((each): each is { name?: unknown; desc?: unknown } => typeof each === 'object' && each !== null && typeof (each as { name?: unknown }).name === 'string' && base((each as { name: string }).name) === base(name));
    const save = monsterSaveOf(name, `${textOf(entry?.desc)} ${textOf((entry as { damage?: unknown } | undefined)?.damage)}`);
    if (!save) return;
    const casterName = tokenName(caster) || 'Monstro';
    const ability = `${casterName}: ${name.split(' · ')[0]}`.slice(0, 120);
    const targets = caught.filter((id, index, all) => all.indexOf(id) === index && id !== casterId).flatMap((id) => {
      const token = tokens()[id];
      if (!isCharacter(token)) return [];
      const sheet = this.options.readPlay?.(token) ?? null;
      if (immuneTo(save, `${tokenName(token)} ${JSON.stringify(sheet?.keywords ?? '')} ${textOf(sheet?.ancestry)}`)) return [];
      return [{ id, token, sheet, name: tokenName(token) || 'Criatura' }];
    });
    if (targets.length === 0) return;
    const damage = save.rule.damage ? this.options.rollGm?.(mapPath, casterName, save.rule.damage, { abilityName: `${name.split(' · ')[0]}: dano`.slice(0, SHEET_LIMITS.name) }) ?? null : null;
    const total = damage ? Math.max(0, Math.round(damage.total)) : null;
    const saveName = SAVE_NAMES[save.rule.save];
    type Row = { id: string; target: string; outcome: string; dealt: number; notes: string[] };
    const rows: Row[] = [];
    let open = targets.length;
    const finished = (): void => {
      if (--open > 0) return;
      this.options.askSaveDamage?.(`${ability} (${saveName}${save.rule.basic ? ' básico' : ''} CD ${save.dc}${total !== null ? `, ${total} de dano` : ''})`, rows, (apply) => {
        if (!apply) return;
        for (const row of rows) {
          if (row.dealt <= 0) continue;
          const hp = tokenHp(tokens()[row.id]);
          if (hp) this.options.setHp?.(slot.tab.viewId, row.id, Math.max(0, hp.current - row.dealt));
        }
      });
    };
    for (const target of targets) {
      const mod = saveModifier(target.sheet?.saves, save.rule.save);
      const settle = (player: SessionPlayer | null): void => {
        const extras = {
          abilityName: `${saveName} (${name.split(' · ')[0]})`.slice(0, SHEET_LIMITS.name), tokenId: target.id,
          ...(typeof target.token.statblockPath === 'string' && target.token.statblockPath ? { statblockPath: target.token.statblockPath } : {}), target: save.dc,
        };
        const formula = `1d20${(mod ?? 0) < 0 ? '-' : '+'}${Math.abs(mod ?? 0)}`;
        const rolled = mod === null ? null : player
          ? this.options.rollFor?.(player, formula, { ...extras, ...this.rollerOf(target.id, player.playerId) }) ?? null
          : this.options.rollGm?.(mapPath, target.name, formula, extras) ?? null;
        if (!rolled) {
          rows.push({ id: target.id, target: target.name, outcome: mod === null ? `sem ${saveName} na ficha` : 'não rolou', dealt: 0, notes: [] });
          return finished();
        }
        const degree = degreeOf(rolled.total, save.dc, naturalD20(rolled));
        const notes: string[] = [];
        for (const condition of save.rule.conditions?.[degree] ?? []) {
          const given = this.options.addCondition?.(slot.tab.viewId, target.id, condition.slug, condition.value) ?? false;
          notes.push(given ? condition.label : `${condition.label} (aplique à mão)`);
        }
        const note = save.rule.notes?.[degree];
        if (note) notes.push(note);
        rows.push({ id: target.id, target: target.name, outcome: `${DEGREE_NAMES[degree]} (${rolled.total})`, dealt: total !== null ? dealt(total, damageShare(save.rule, degree)) : 0, notes });
        finished();
      };
      // Who plays it now: they roll it themselves.
      const playing = this.options.control.playersOf(target.id).filter((playerId) => players.includes(playerId));
      if (playing.length === 0 || mod === null) {
        settle(null);
        continue;
      }
      const askId = `s${Date.now().toString(36)}${(++this.saveCount).toString(36)}`;
      const message = { v: 1, type: 'save-ask', askId, tokenId: target.id, ability, save: save.rule.save } as const;
      let done = false;
      const timer = window.setTimeout(() => answer(null), 90_000);
      const answer = (player: SessionPlayer | null): void => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        this.saveAsks.delete(askId);
        for (const playerId of playing) this.options.session.send(playerId, { ...message, closed: true });
        settle(player);
      };
      this.saveAsks.set(askId, { tokenId: target.id, playerIds: playing, resolve: answer });
      for (const playerId of playing) this.options.session.send(playerId, message);
    }
  }

  /**
   * A token of the party (an ally who flanks with a player's): one a player controls, or a player character's though no
   * one plays it now (its sheet among the collection's characters, or marked so in Atlas).
   */
  private isPartyMember(id: string, token: TokenEntity): boolean {
    if (this.options.control.playersOf(id).length > 0) return true;
    if ((token as { playerCharacter?: unknown }).playerCharacter === true) return true;
    const path = (token as { statblockPath?: unknown }).statblockPath;
    if (typeof path === 'string' && /(^|\/)characters\//i.test(path)) return true;
    const template = isCharacter(token) ? this.options.readPlay?.(token)?.['atlas-template'] : undefined;
    return typeof template === 'string' && /personagem|character|pc\b/i.test(template);
  }

  /**
   * Why `target` is off-guard to the attacker, or null: a condition of its own (prone, grabbed, off-guard marked by the
   * GM), or, in melee, flanked by the attacker and a player's token that can act within 5 ft of it.
   */
  private offGuardTo(attackerId: string, attacker: TokenEntity, targetId: string, target: TokenEntity, traits: StrikeTraits, tokens: Readonly<Record<string, TokenEntity>>, sent: PlayerScene): string | null {
    if (offGuardByConditions((target as { conditions?: unknown }).conditions)) return 'condição';
    const hiddenSince = this.hidden.get(`${attackerId}>${targetId}`);
    if (hiddenSince !== undefined && this.now() - hiddenSince <= 10 * 60_000) return 'escondido';
    if (traits.ranged) return null;
    const feint = this.feints.get(`${attackerId}>${targetId}`);
    if (feint) {
      if (feintHolds(feint, turnMark(sent), turnOf(sent, attackerId), this.now())) return 'finta';
      this.feints.delete(`${attackerId}>${targetId}`);
    }
    const grid = sent.measurement.snapGrid ?? sent.grid;
    if (!grid || !(grid.size > 0)) return null;
    const placed = (token: TokenEntity): { x: number; y: number; size: number } => ({ x: token.x, y: token.y, size: Number((token as { size?: unknown }).size) || 1 });
    for (const [id, ally] of Object.entries(tokens)) {
      if (id === attackerId || ally === target || !isCharacter(ally) || !this.isPartyMember(id, ally)) continue;
      if (offGuardByConditions((ally as { conditions?: unknown }).conditions) && /unconscious|dying|paralyzed|restrained/.test(JSON.stringify((ally as { conditions?: unknown }).conditions))) continue;
      const feet = this.feetBetween(ally, target, sent);
      if (feet === null || feet > 5) continue;
      if (flanks(placed(attacker), placed(ally), placed(target), grid.size)) return `flanqueado com ${tokenName(ally) || 'aliado'}`;
    }
    return null;
  }

  /** Feet from a token to a spot of the GM's map, by the grid the player's scene was sent with; null without a grid. */
  private feetTo(token: TokenEntity, point: { x: number; y: number }, sent: PlayerScene): number | null {
    const grid = sent.measurement.snapGrid ?? sent.grid;
    if (!grid || !(grid.size > 0)) return null;
    return Math.round((Math.hypot(point.x - token.x, point.y - token.y) / grid.size) * sent.measurement.unitDistance * 100) / 100;
  }

  private cellFeet(sent: PlayerScene): number {
    return sent.measurement.unitDistance || 5;
  }

  /** The latest Strike of `tokenId` by `playerId` that hit and waits for the damage roll at `index` of its card. */
  private pendingFor(playerId: string, tokenId: string, index: number): string | null {
    this.prunePending();
    let found: { id: string; at: number } | null = null;
    for (const [id, pending] of this.pending) {
      if (pending.playerId === playerId && pending.tokenId === tokenId && pending.damageIndex === index && (!found || pending.at > found.at)) found = { id, at: pending.at };
    }
    return found?.id ?? null;
  }

  private prunePending(): void {
    const now = this.now();
    for (const [id, pending] of this.pending) if (now - pending.at > DAMAGE_WAIT_MS) this.pending.delete(id);
  }

  /** Feet between two tokens of the GM's map, by the grid and rules the player's scene was sent with; null where it has no grid. */
  private feetBetween(a: TokenEntity, b: TokenEntity, sent: PlayerScene): number | null {
    const grid = sent.measurement.snapGrid ?? sent.grid;
    if (!grid || !(grid.size > 0)) return null;
    const cells = distanceBetweenTokens(a, b, { type: grid.type, size: grid.size, offsetX: grid.offsetX, offsetY: grid.offsetY, snapToGrid: sent.measurement.snapToGrid }, sent.measurement);
    return Number.isFinite(cells) ? Math.round(cells * sent.measurement.unitDistance * 100) / 100 : null;
  }

  private armorClassOf(token: TokenEntity): number | null {
    try {
      return this.options.armorClass?.(token) ?? null;
    } catch (error) {
      console.warn("[Atlas VTT Connect] Could not read a target's AC:", error);
      return null;
    }
  }

  /** The ability a roll of `player`'s sheet is named after, from the GM's own copy of it; null when they have no such roll. */
  rollLabel(player: SessionPlayer, tokenId: string, roll: SheetRollRef): string | null {
    return this.sheetRoll(player, tokenId, roll)?.label ?? null;
  }

  /** The formula of a roll of `player`'s sheet, from the GM's own copy of it (the rerolls it throws are judged by this, never by the message); null when they have no such roll. */
  rollFormula(player: SessionPlayer, tokenId: string, roll: SheetRollRef): string | null {
    return this.sheetRoll(player, tokenId, roll)?.formula ?? null;
  }

  /**
   * A roll of the sheet of a token `player` controls and their scene shows, found again on the GM's own copy: its
   * formula and the ability it is named after. Null when the player has no such roll.
   */
  private sheetRoll(player: SessionPlayer, tokenId: string, ref: SheetRollRef): { formula: string; written: AdvantageSide | null; label: string } | null {
    if (!this.options.control.controls(player.playerId, tokenId)) return null;
    const scene = this.sceneOf(player.playerId);
    const token = scene?.snapshot.objects.tokens[tokenId];
    if (!scene || !isCharacter(token) || !Object.hasOwn(scene.shown, tokenId)) return null;
    if (ref.kind === 'card') {
      // The card the player was sent last, as the GM's Atlas drew it: a roll is its formula, never the player's.
      const card = this.cardOf(token);
      const roll = card ? card.rolls[ref.index] : undefined;
      const formula = card ? cardRollFormula(card, ref.index, ref.text) : null;
      if (!roll || !formula) return null;
      return { ...withoutWrittenSide(formula), label: (roll.label || displayName(token) || 'Roll').slice(0, SHEET_LIMITS.name) };
    }
    // Read afresh: the roll is what the stat block says now.
    const sheet = buildPlayerSheet(this.read(token), displayName(token));
    const formula = sheet ? sheetRollFormula(sheet, ref) : null;
    if (!sheet || !formula) return null;
    return { ...withoutWrittenSide(formula), label: sheetRollLabel(sheet, ref).slice(0, SHEET_LIMITS.name) };
  }

  playersChanged(players: readonly SessionPlayer[]): void {
    const known = new Set(players.map((player) => player.playerId));
    this.limit.retain(known);
    this.editLimit.retain(known);
    this.attackLimit.retain(known);
    this.useLimit.retain(known);
    for (const [id, pending] of this.pending) if (!known.has(pending.playerId)) this.pending.delete(id);
    for (const [key, ask] of this.restAsks) {
      if (known.has(ask.playerId)) continue;
      ask.hide();
      this.restAsks.delete(key);
    }
  }

  /**
   * A change to the playing part of a sheet: only of a token the player controls and their scene shows, checked against
   * what the note and the token hold now. Hit points go to the token, the rest to the note.
   */
  private sheetEdit(player: SessionPlayer, tokenId: string, edit: SheetEdit): void {
    const { control } = this.options;
    const editPlay = this.options.editPlay ? this.options.editPlay.bind(this.options) : null;
    const setHp = this.options.setHp ? this.options.setHp.bind(this.options) : null;
    if (!editPlay || !control.controls(player.playerId, tokenId) || !this.editLimit.allow(player.playerId, this.now())) return;
    const refresh = (): void => {
      this.sent.delete(player.playerId);
      this.sendIfChanged(player.playerId);
    };
    const run = async (): Promise<void> => {
      const scene = this.sceneOf(player.playerId);
      const slot = this.options.projection.slotOf(player.playerId);
      const token = scene?.snapshot.objects.tokens[tokenId];
      if (!scene || !slot || !isCharacter(token) || !Object.hasOwn(scene.shown, tokenId) || !control.controls(player.playerId, tokenId)) return;
      if (edit.op === 'dying') {
        // Fork: a step of a recovery check (one up or down), and only while the character is down or dying already.
        const id = 'pathfinder2e-dying';
        const now = token.conditions?.includes(id) ? (token.conditionValues?.[id] ?? 1) : 0;
        const down = tokenHp(token)?.current === 0;
        if ((now === 0 && !down) || Math.abs(edit.value - now) > 1 || this.options.setCondition?.(slot.tab.viewId, tokenId, 'dying', edit.value) !== true) refresh();
        return;
      }
      const hp = tokenHp(token);
      if ((edit.op === 'hp' || edit.op === 'rest') && (!hp || !setHp)) return;
      let nextHp: number | null = null;
      const written = await editPlay(token, (frontmatter) => {
        const result = applySheetEdit(frontmatter, edit, hp);
        if (result === false) return false;
        nextHp = result;
        return true;
      });
      const hpChanged = written && nextHp !== null && hp !== null && nextHp !== hp.current && setHp?.(slot.tab.viewId, tokenId, nextHp) === true;
      if (written && edit.op === 'rest' && this.options.setCondition) {
        for (const slug of ['drained', 'doomed'] as const) {
          const id = `pathfinder2e-${slug}`;
          if (!token.conditions?.includes(id)) continue;
          const value = token.conditionValues?.[id] ?? 1;
          this.options.setCondition(slot.tab.viewId, tokenId, slug, Math.max(0, value - 1));
        }
      }
      // A written note reaches the player when Obsidian has read it again (`onStatblocksChanged`), a token's hit points
      // with the next projection; a refused edit puts their page back as it was now.
      if (!written && !hpChanged) refresh();
    };
    const queue = (): void => {
      this.editing = this.editing.then(run).catch((error: unknown) => {
        console.warn('[Atlas VTT Connect] Could not change a sheet for a player:', error);
      });
    };
    // Fork: a rest or a Refocus only with the GM's Allow (one question per character at a time).
    if (edit.op === 'rest' || edit.op === 'refocus') {
      const ask = this.options.askRest?.bind(this.options);
      const key = `${player.playerId}|${tokenId}`;
      const token = this.sceneOf(player.playerId)?.snapshot.objects.tokens[tokenId];
      if (!ask || this.restAsks.has(key) || !isCharacter(token)) return refresh();
      const question = ask({ player: player.name, character: displayName(token) ?? 'personagem', kind: edit.op }, (allow) => {
        this.restAsks.delete(key);
        if (allow) queue();
        else refresh();
      });
      this.restAsks.set(key, { playerId: player.playerId, hide: () => question.hide() });
      return;
    }
    queue();
  }

  /** Fork: the rests and Refocus waiting for the GM's answer, by player and character. */
  private readonly restAsks = new Map<string, { playerId: string; hide(): void }>();

  /** Gives an item from the GM's session panel to one assigned character, through the same note writer as sheet edits. */
  grantItem(playerId: string, tokenId: string, item: Extract<SheetEdit, { op: 'item-add' }>): Promise<boolean> {
    if (!isSheetEdit(item)) return Promise.resolve(false);
    const run = async (): Promise<boolean> => {
      if (!this.options.control.controls(playerId, tokenId)) return false;
      const scene = this.sceneOf(playerId);
      const token = scene?.snapshot.objects.tokens[tokenId];
      if (!scene || !isCharacter(token) || !Object.hasOwn(scene.shown, tokenId) || !this.options.editPlay) return false;
      const written = await this.options.editPlay(token, (frontmatter) => applySheetEdit(frontmatter, item, tokenHp(token)) !== false);
      if (written) {
        this.sent.delete(playerId);
        this.sendIfChanged(playerId);
      }
      return written;
    };
    const result = this.editing.then(run).catch((error: unknown) => {
      console.warn('[Atlas VTT Connect] Could not give an item to a player:', error);
      return false;
    });
    this.editing = result;
    return result;
  }

  private playOf(token: Character, mapPath: string): TokenSheet['play'] | undefined {
    if (!this.options.readPlay || !this.options.editPlay) return undefined;
    try {
      const frontmatter = this.options.readPlay(token);
      const definitions = this.options.conditions?.(mapPath || null) ?? [];
      const ids = Array.isArray(token.conditions) ? token.conditions : [];
      const values = token.conditionValues ?? {};
      const conditions = ids.filter((id): id is string => typeof id === 'string').slice(0, 64).map((id) => ({
        id: id.slice(0, 100),
        name: (definitions.find((definition) => definition.id === id)?.name ?? id).slice(0, 100),
        value: typeof values[id] === 'number' && Number.isInteger(values[id]) ? Math.max(0, Math.min(99, values[id])) : null,
      }));
      return frontmatter ? readPlayState(frontmatter, tokenHp(token), conditions) : undefined;
    } catch (error) {
      console.warn('[Atlas VTT Connect] Could not read the playing part of a sheet:', error);
      return undefined;
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private slotChanged(change: SlotChange): void {
    if (change.kind === 'moved') this.sendIfChanged(change.playerId);
    else if (change.kind === 'projected') {
      // The hub tells its listeners just before it sends the projection: the sheets go right after it.
      const { sceneId } = change.slot;
      void Promise.resolve().then(() => {
        // what was just sent (the slot the hub told of is the one from before the send)
        const watcher = [...this.options.projection.audience(sceneId)][0];
        this.endSnags(sceneId, (watcher ? this.options.projection.slotOf(watcher)?.lastSent : null) ?? change.slot.lastSent ?? null);
        for (const playerId of this.options.projection.audience(sceneId)) this.sendIfChanged(playerId);
      });
    }
  }

  /** Fork: a Snagging Strike hit: the target off-guard on its token (if it wasn't), kept until the snag ends. */
  private snagged(attackerId: string, targetId: string, target: TokenEntity, sceneId: string, viewId: string, sent: PlayerScene): void {
    const had = offGuardByConditions((target as { conditions?: unknown }).conditions) && JSON.stringify((target as { conditions?: unknown }).conditions).includes('off-guard');
    const prior = this.snags.get(targetId);
    const gave = had ? prior?.gave === true : this.options.setCondition?.(viewId, targetId, 'off-guard', 1) === true;
    this.snags.set(targetId, { attackerId, sceneId, viewId, gave, at: turnMark(sent), time: this.now() });
  }

  /** Fork: ends the Snagging Strikes of a scene that no longer hold, taking off the off-guard this host gave. */
  private endSnags(sceneId: string, sent: PlayerScene | null): void {
    if (!this.snags.size) return;
    const tokens = this.options.projection.shownSnapshot(sceneId)?.objects.tokens;
    for (const [targetId, snag] of this.snags) {
      if (snag.sceneId !== sceneId) continue;
      const target = tokens?.[targetId];
      const attacker = tokens?.[snag.attackerId];
      if (!target) {
        this.snags.delete(targetId);
        continue;
      }
      const feet = attacker && sent ? this.feetBetween(attacker, target, sent) : null;
      const holds = attacker !== undefined && snagHolds(snag, sent ? turnMark(sent) : null, sent ? turnOf(sent, snag.attackerId) : -1, this.now(), feet);
      if (holds) continue;
      this.snags.delete(targetId);
      if (snag.gave) this.options.setCondition?.(snag.viewId, targetId, 'off-guard', 0);
    }
  }

  /** The player's scene as the GM has it now, with the tokens their projection shows; null while it is not at hand. */
  private sceneOf(playerId: string): { snapshot: SceneSnapshot; shown: Record<string, unknown>; mapPath: string } | null {
    const slot = this.options.projection.slotOf(playerId);
    if (!slot?.lastSent) return null;
    const snapshot = this.options.projection.shownSnapshot(slot.sceneId);
    return snapshot ? { snapshot, shown: slot.lastSent.tokens, mapPath: slot.mapPath } : null;
  }

  private read(token: Character): unknown {
    try {
      return this.options.readStatblock(token);
    } catch (error) {
      console.warn('[Atlas VTT Connect] Could not read a stat block for a player:', error);
      return null;
    }
  }

  private sheetOf(token: Character): PlayerSheet | null {
    const path = typeof token.statblockPath === 'string' ? token.statblockPath : '';
    const key = path || (typeof token.statblockName === 'string' ? `name:${token.statblockName}` : '');
    if (!key) return null;
    const cached = this.cache.get(key);
    if (cached && this.now() - cached.at < SHEET_CACHE_MS) return cached.sheet;
    const sheet = buildPlayerSheet(this.read(token), displayName(token));
    this.cache.set(key, { at: this.now(), sheet });
    return sheet;
  }

  private cardOf(token: Character): SheetCard | null {
    try {
      return this.options.readCard?.(token) ?? null;
    } catch (error) {
      console.warn('[Atlas VTT Connect] Could not read a stat block card for a player:', error);
      return null;
    }
  }

  /** The player's sheets now; null while their scene is not at hand (they keep what they have). */
  private sheetsOf(playerId: string): TokenSheet[] | null {
    const controlled = this.options.control.tokensOf(playerId);
    if (controlled.length === 0) return [];
    const scene = this.sceneOf(playerId);
    if (!scene) return null;
    const definitions = this.options.resources(scene.mapPath || null);
    const entries: TokenSheet[] = [];
    for (const tokenId of controlled) {
      const token = scene.snapshot.objects.tokens[tokenId];
      if (!Object.hasOwn(scene.shown, tokenId) || !isCharacter(token)) continue;
      const card = this.cardOf(token);
      const play = this.playOf(token, scene.mapPath);
      entries.push({ tokenId, name: displayName(token), resources: resourcesOf(token, definitions), sheet: this.sheetOf(token), ...(card ? { card } : {}), ...(play ? { play } : {}) });
      if (entries.length >= SHEET_LIMITS.tokens) break;
    }
    return fitSheets(entries);
  }

  private sendIfChanged(playerId: string): void {
    const entries = this.sheetsOf(playerId);
    if (entries === null) return;
    const json = JSON.stringify(entries);
    if (this.sent.get(playerId) === json) return;
    this.sent.set(playerId, json);
    this.options.session.send(playerId, { v: 1, type: 'token-sheets', entries });
  }
}
