/**
 * Fork (Era das Cinzas, the player's Mapa page, as Atlas Online's): the campaign's world map and the maps its pins lead
 * to, as a player is sent them (`world-map`). Each map: its title, its image (an asset id) and its pins, by alias: a
 * pin that leads to another map (Atlas's map in a map) or a readable note pin (opened with `world-note-request`).
 * And the campaign's quests (Atlas's quest notes not hidden), with where a pin of the maps links each. Never a vault
 * path. Shared with the web page, so this file imports nothing.
 */

export const WORLD_MAP_LIMITS = {
  maps: 32,
  pinsPerMap: 150,
  pins: 600,
  title: 120,
  label: 8,
  icon: 40,
  id: 16,
  quests: 60,
  rewards: 8,
  reward: 80,
  /** World map requests and notes a player may ask for each second. */
  requestsPerSecond: 3,
} as const;

export interface WorldPin {
  /** An alias (`p0`, `p1`…), never Atlas's pin id. */
  id: string;
  /** Where on the map's image, in its pixels. */
  x: number;
  y: number;
  /** `map`: leads to the map `to`; `note`: a readable note pin. */
  kind: 'map' | 'note';
  title: string;
  /** The pin's number or letter, for pins that show one. */
  label?: string;
  /** Atlas's pin icon (`resolvePinIcon`), or `number` / `letter`. */
  icon?: string;
  /** The map this pin leads to (its alias), for a `map` pin. */
  to?: string;
}

export interface WorldMapView {
  /** An alias (`m0` is the world map). */
  id: string;
  title: string;
  /** The map's image, by fingerprint; null until the GM's Atlas has read it (or it cannot be sent). */
  asset: string | null;
  pins: WorldPin[];
}

/** Atlas's quest kinds and the states players see (a hidden quest is never sent). */
export const QUEST_KINDS = ['main', 'side'] as const;
export const QUEST_STATES = ['open', 'active', 'done', 'failed'] as const;

/** A quest of the campaign, as Atlas Online's quest diary shows it; its note is opened with `world-note-request` (`q3`, `q3`). */
export interface WorldQuest {
  /** An alias (`q0`, `q1`…). */
  id: string;
  kind: typeof QUEST_KINDS[number];
  status: typeof QUEST_STATES[number];
  title: string;
  /** Experience the quest gives, where its note says. */
  xp?: number;
  rewards: string[];
  /** Where a pin of the world maps links its note: that map's alias and the place on its image. */
  place?: { map: string; x: number; y: number };
}

/** The world map first, then the maps its pins lead to; none when the campaign has no world map. And its quests. */
export interface WorldMaps {
  maps: WorldMapView[];
  /** Absent from a GM before the quest diary. */
  quests?: WorldQuest[];
}

const ALIAS = /^[mpq][0-9]{1,4}$/;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const isCoordinate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e6;
const ASSET_ID = /^[A-Za-z0-9_-]{43}$/;

export function isWorldAlias(value: unknown): value is string {
  return typeof value === 'string' && ALIAS.test(value);
}

function isWorldPin(value: unknown): value is WorldPin {
  if (typeof value !== 'object' || value === null) return false;
  const pin = value as Record<string, unknown>;
  return isWorldAlias(pin.id) && isCoordinate(pin.x) && isCoordinate(pin.y)
    && (pin.kind === 'map' || pin.kind === 'note') && isText(pin.title, WORLD_MAP_LIMITS.title)
    && (pin.label === undefined || isText(pin.label, WORLD_MAP_LIMITS.label))
    && (pin.icon === undefined || isText(pin.icon, WORLD_MAP_LIMITS.icon))
    && (pin.kind === 'map' ? isWorldAlias(pin.to) : pin.to === undefined);
}

function isWorldQuest(value: unknown): value is WorldQuest {
  if (typeof value !== 'object' || value === null) return false;
  const quest = value as Record<string, unknown>;
  const place = quest.place as Record<string, unknown> | undefined;
  return isWorldAlias(quest.id) && (QUEST_KINDS as readonly unknown[]).includes(quest.kind) && (QUEST_STATES as readonly unknown[]).includes(quest.status)
    && isText(quest.title, WORLD_MAP_LIMITS.title)
    && (quest.xp === undefined || (Number.isSafeInteger(quest.xp) && (quest.xp as number) >= 0))
    && Array.isArray(quest.rewards) && quest.rewards.length <= WORLD_MAP_LIMITS.rewards && quest.rewards.every((reward) => isText(reward, WORLD_MAP_LIMITS.reward))
    && (place === undefined || (typeof place === 'object' && place !== null && isWorldAlias(place.map) && isCoordinate(place.x) && isCoordinate(place.y)));
}

export function isWorldMaps(value: unknown): value is WorldMaps {
  if (typeof value !== 'object' || value === null) return false;
  const { maps, quests } = value as { maps?: unknown; quests?: unknown };
  if (!Array.isArray(maps) || maps.length > WORLD_MAP_LIMITS.maps) return false;
  if (quests !== undefined && (!Array.isArray(quests) || quests.length > WORLD_MAP_LIMITS.quests || !quests.every(isWorldQuest))) return false;
  let pins = 0;
  return maps.every((map: unknown) => {
    if (typeof map !== 'object' || map === null) return false;
    const view = map as Record<string, unknown>;
    if (!Array.isArray(view.pins) || view.pins.length > WORLD_MAP_LIMITS.pinsPerMap) return false;
    pins += view.pins.length;
    return pins <= WORLD_MAP_LIMITS.pins && isWorldAlias(view.id) && isText(view.title, WORLD_MAP_LIMITS.title)
      && (view.asset === null || (typeof view.asset === 'string' && ASSET_ID.test(view.asset))) && view.pins.every(isWorldPin);
  });
}
