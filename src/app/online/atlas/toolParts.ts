/** Players' tokens, dice and lasers as hosted parts, over Atlas's `tokens`, `dice` and `lasers` (each exists only on an Atlas that has the capability). */
import type { AtlasExtension, Character, DiceApi, LasersApi, ResourceDefinition, SettingsApi, TokenEntity, TokensApi, ViewId } from '@atlas-vtt/api-types';
import type { OptionalParts } from '../hostedSession';
import { TokenControlHost } from '../control/TokenControlHost';
import { DiceHost, foldedRequest, SHEET_AWARE_DICE } from '../tools/DiceHost';
import { DEFAULT_DICE_RULES, offeredDiceRules } from '../tools/physicalRolls';
import type { OfferedDiceRules } from '../tools/toolMessages';
import { LaserRelay } from '../tools/LaserRelay';
import { SheetHost, type UseHookAnswer } from '../tools/SheetHost';
import { PingRelay } from '../tools/PingRelay';
import { MeasureHost } from '../tools/MeasureHost';
import { DoorRequests, type DoorToggle } from '../tools/DoorRequests';
import { showAttackNotice, showDamageNotice, showSaveDamageNotice, showSaveNotice } from '../ui/attackNotices';
import { showDoorRequestNotice } from '../ui/doorRequestNotice';
import { showRestRequestNotice } from '../ui/restRequestNotice';
import type { StockMeasures } from '../../../connect/stockMeasures';
import type { SheetCard } from '../../../../packages/atlas-host/src/sheets/sheetCards';

/** The tokens the GM assigns players, moved through Atlas's `tokens.move`; without `tokens` there is no host and no control list is sent. */
export function tokenControlPart(tokens: TokensApi, movesOnTurn?: () => boolean, resources?: (mapPath: string | null) => readonly ResourceDefinition[]): NonNullable<OptionalParts['tokenControl']> {
  return ({ session, projection, cutscene }) => new TokenControlHost({ session, projection, tokens, ...(movesOnTurn ? { movesOnTurn } : {}), ...(resources ? { resources } : {}), ...(cutscene ? { cutscene } : {}) });
}

/**
 * Whether the GM lets players move only on their turn (Atlas's `initiativeMovesOnTurn`, off by default): read at each
 * move, and false where Atlas reports no such rule, which is how moves went before it had one.
 */
export function movesOnTurn(settings: Pick<SettingsApi, 'get'>): boolean {
  try {
    return (settings.get('playerView') as { movesOnTurn?: unknown }).movesOnTurn === true;
  } catch {
    return false;
  }
}

/** The dice rules of the collection holding a map, as the GM offers them and judges players' physical rolls by; Atlas's defaults when they cannot be read. */
export function offeredRulesOf(atlas: Pick<AtlasExtension, 'rules'>): (mapPath: string | null) => OfferedDiceRules {
  return (mapPath) => {
    try {
      return offeredDiceRules(atlas.rules.forMap(mapPath).dice);
    } catch (error) {
      console.warn('[Atlas VTT Connect] Could not read the dice rules of a map; using the defaults:', error);
      return DEFAULT_DICE_RULES;
    }
  };
}

/**
 * Player rolls are rolled by Atlas with the collection's rules, and every roll Atlas logs reaches the players' log.
 * With `rules`, players' physical rolls are judged by them and published into that log.
 */
export function diceHostPart(dice: DiceApi, rules?: (mapPath: string | null) => OfferedDiceRules, gmRollsShared?: () => boolean): NonNullable<OptionalParts['dice']> {
  return ({ session, projection }) => new DiceHost({
    session, projection, ...(rules ? { rules } : {}), ...(gmRollsShared ? { gmRollsShared } : {}),
    // Connect's stock stand-in hands the ability and the side to Atlas's dice tool; an Atlas API takes neither.
    roll: (request) => dice.roll(SHEET_AWARE_DICE.has(dice) ? request : foldedRequest(request)),
    feed: { subscribe: (listener) => dice.onRolled(listener), publish: (result) => { dice.publish(result); } },
  });
}

/**
 * Whether the GM shares their own rolls with players (Atlas's `showDiceRolls`, off by default): read at each roll, and
 * true where Atlas reports no such rule, which is how rolls went before it had one.
 */
export function gmRollsShared(settings: Pick<SettingsApi, 'get'>): boolean {
  try {
    return (settings.get('playerView') as { showDiceRolls?: unknown }).showDiceRolls !== false;
  } catch {
    return true;
  }
}

/** Lasers are heard from and shown in the view of the scene the GM's view shows; the GM's own is the colour set in Atlas. */
export function laserRelayPart(lasers: LasersApi, settings: Pick<SettingsApi, 'get'>): NonNullable<OptionalParts['laser']> {
  return ({ session, projection, board, colors }) => new LaserRelay({
    session, projection, ...(board ? { board } : {}), ...(colors ? { colorOf: (playerId: string) => colors.colorOf(playerId) } : {}),
    laser: { onLocal: (viewId, listener) => lasers.onLocal(viewId, listener), show: (viewId, laser) => { lasers.show(viewId, laser); } },
    gmColor: () => settings.get('laserPointer').color,
  });
}

/** Reads the stat block a token links: Fantasy Statblocks' creature, or the note's own frontmatter (`statblockSource.ts`). */
export interface StatblockSource {
  read(token: Character): unknown;
  /** Atlas's card of the token's stat block (`sheetCards.ts`): undefined while it is drawn, null where there is none. */
  card?(token: Character): SheetCard | null | undefined;
  /** Calls `listener` when stat blocks may read differently; returns the stop. */
  onChange(listener: () => void): () => void;
  /** The frontmatter of the note the token links; null where there is none. */
  frontmatter?(token: Character): Record<string, unknown> | null;
  /** Changes that note's frontmatter; `change` returns false to leave it. False when it could not be written. */
  editFrontmatter?(token: Character, change: (frontmatter: Record<string, unknown>) => boolean): Promise<boolean>;
  /** A token's AC by the GM's rules (fork): its note's `ac`, adjusted by its conditions where the PF2e conditions plugin is on. */
  armorClass?(token: TokenEntity): number | null;
}

/** Sets a token's current hit points in a view: a stock Atlas's scene store (`stockTokenHp.ts`). */
export interface TokenHpSetter {
  set(viewId: string, tokenId: string, current: number): boolean;
  /** Fork: gives a token a PF2e condition of Atlas's system ("unconscious", "enfeebled" 1), kept at the higher value. */
  condition?(viewId: string, tokenId: string, slug: string, value?: number): boolean;
  /** Sets or clears the exact PF2e condition value, including a zero that removes it. */
  setCondition?(viewId: string, tokenId: string, slug: string, value: number): boolean;
}

/**
 * Players' own sheets over Atlas's rules (the resources of each map's collection) and the stat blocks tokens link;
 * without a stat block source they carry numbers only.
 */
export function sheetHostPart(atlas: Pick<AtlasExtension, 'rules'>, statblocks: StatblockSource | null, hp: TokenHpSetter | null = null): NonNullable<OptionalParts['sheets']> {
  return ({ session, projection, control, rollFor, rollAs, rollGm }) => new SheetHost({
    session, projection, control,
    resources: (mapPath) => atlas.rules.forMap(mapPath).resources,
    conditions: (mapPath) => atlas.rules.forMap(mapPath).conditions,
    readStatblock: (token) => statblocks?.read(token) ?? null,
    ...(statblocks?.card ? { readCard: (token: Character) => statblocks.card?.(token) ?? null } : {}),
    ...(statblocks ? { onStatblocksChanged: (listener: () => void) => statblocks.onChange(listener) } : {}),
    ...(rollFor ? { rollFor } : {}),
    ...(rollAs ? { rollAs } : {}),
    ...(rollGm ? { rollGm } : {}),
    // Fork: Combat+ cast a monster's ability (the vault's plugin tells, `atlas-connect:monster-cast`).
    monsterCasts: (listener) => {
      const heard = (event: Event): void => {
        const detail = (event as CustomEvent<unknown>).detail;
        if (typeof detail === 'object' && detail !== null) listener(detail as Record<string, unknown>);
      };
      window.addEventListener('atlas-connect:monster-cast', heard);
      return () => window.removeEventListener('atlas-connect:monster-cast', heard);
    },
    ...(statblocks?.frontmatter && statblocks.editFrontmatter ? {
      readPlay: (token: Character) => statblocks.frontmatter?.(token) ?? null,
      editPlay: (token: Character, change: (frontmatter: Record<string, unknown>) => boolean) => statblocks.editFrontmatter?.(token, change) ?? Promise.resolve(false),
    } : {}),
    ...(hp ? { setHp: (viewId: string, tokenId: string, current: number) => hp.set(viewId, tokenId, current) } : {}),
    ...(hp?.condition ? { addCondition: (viewId: string, tokenId: string, slug: string, value?: number) => hp.condition?.(viewId, tokenId, slug, value) ?? false } : {}),
    ...(hp?.setCondition ? { setCondition: (viewId: string, tokenId: string, slug: string, value: number) => hp.setCondition?.(viewId, tokenId, slug, value) ?? false } : {}),
    ...(statblocks?.armorClass ? { armorClass: (token: TokenEntity) => statblocks.armorClass?.(token) ?? null } : {}),
    notify: showAttackNotice,
    // Fork: Combat+ animates the Strike on the GM's map, through the vault's own plugin (`pf2e-combat-ajustes`) that listens for it.
    // The listener answers in the event's own detail: `blocked` (a wall stands between them).
    onStrike: (strike) => {
      const detail: typeof strike & { blocked?: unknown } = { ...strike };
      window.dispatchEvent(new CustomEvent('atlas-connect:strike', { detail }));
      return { blocked: detail.blocked === true };
    },
    askDamage: showDamageNotice,
    askSave: showSaveNotice,
    askRest: showRestRequestNotice,
    askSaveDamage: showSaveDamageNotice,
    // Fork: a player's Usar / Conjurar, done by Combat+ through the same vault plugin; it answers a promise in `answer`.
    onUse: (use) => {
      const detail: typeof use & { answer?: unknown } = { ...use };
      window.dispatchEvent(new CustomEvent('atlas-connect:use', { detail }));
      const answer = detail.answer;
      return answer instanceof Promise ? answer as Promise<UseHookAnswer | null> : null;
    },
  });
}

/** Shows a ping on a view's map: Connect's stock Atlas stand-in adds it to `lasers` (an Atlas API has none). */
type PingShowing = { showPing?: (viewId: ViewId, ping: { x: number; y: number; color: string }) => void };

/** Players' pings, relayed to the other players of their scene and shown in the GM's view where the lasers can draw. */
export function pingRelayPart(lasers: LasersApi | null): NonNullable<OptionalParts['pings']> {
  // The stand-in's lasers may carry it; an Atlas API's never do.
  const showPing = lasers ? (lasers as unknown as PingShowing).showPing : undefined;
  return ({ session, projection, board, colors }) => new PingRelay({
    session, projection, ...(board ? { board } : {}), ...(colors ? { colorOf: (playerId: string) => colors.colorOf(playerId) } : {}),
    ...(typeof showPing === 'function' ? { show: (viewId: ViewId, ping: { x: number; y: number; color: string }) => showPing.call(lasers, viewId, ping) } : {}),
  });
}

/** Players' door requests, which the GM allows in a notice; `doors` null where this Atlas cannot turn one (none is taken). */
export function doorRequestsPart(doors: DoorToggle | null): NonNullable<OptionalParts['doors']> {
  return ({ session, projection, cutscene, control }) => new DoorRequests({
    session, projection, doors, ask: showDoorRequestNotice, ...(cutscene ? { cutscene } : {}),
    ...(control ? { tokensOf: (playerId: string) => control.tokensOf(playerId) } : {}),
  });
}

/**
 * Players' templates and spells, written to Atlas's own measures (`measures`: a stock Atlas 0.15's store; null where
 * this Atlas has none, and every request is then refused). Atlas draws them in the GM's view, as its own.
 */
export function measureHostPart(measures: StockMeasures | null): NonNullable<OptionalParts['templates']> {
  return ({ session, projection, board, colors, cutscene }) => new MeasureHost({
    session, projection, measures, ...(board ? { board } : {}), ...(colors ? { colors } : {}), ...(cutscene ? { cutscene } : {}),
  });
}
