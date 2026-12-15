/**
 * Fork (Era das Cinzas, the player's Mapa page): sends a player who asks (`world-map-request`) the campaign's world map
 * and the maps its pins lead to, as Atlas Online does: a pin that leads to another map (not for the GM only) takes the
 * player there, a note pin shows only where the GM made it readable, and its note is read when it is opened
 * (`world-note-request` → `world-note`, the same reading as a scene's readable pins). The maps' images go by asset id,
 * which every player who asked may fetch (`assetsFor`). The campaign's quests go with them (the quest diary), each
 * note read when it is opened. Paths stay on the GM's side: maps, pins and quests go by alias.
 */
import type { SessionHandler, SessionPlayer } from '../GmSession';
import type { ControlMessage } from '../protocol';
import { RateLimit } from '../rateLimit';
import type { SceneSession } from '../scene/sceneContracts';
import { admitted } from '../scene/slotAudience';
import type { PinNote } from './pinNotes';
import { WORLD_MAP_LIMITS, type WorldMapView, type WorldMaps, type WorldPin, type WorldQuest } from './worldMaps';

/** A pin of a map, as the vault holds it (GM side only). */
export interface WorldTreePin {
  x: number;
  y: number;
  title: string;
  label?: string;
  icon?: string;
  /** The map file it leads to. */
  to?: string;
  /** The note it opens (a readable pin). */
  notePath?: string;
}

/** A map of the tree, as the vault holds it (GM side only). The first is the world map. */
export interface WorldTreeMap {
  path: string;
  title: string;
  background: string | null;
  pins: WorldTreePin[];
}

/** A quest of the campaign, as the vault holds it (GM side only): never a hidden one. */
export interface WorldTreeQuest {
  path: string;
  title: string;
  kind: WorldQuest['kind'];
  status: WorldQuest['status'];
  xp?: number;
  rewards: string[];
  /** Where a pin of the tree links its note: that map's file and the place. */
  place?: { map: string; x: number; y: number };
}

/** The world map and the maps its pins lead to (the world map first), and the campaign's quests. */
export interface WorldTree {
  maps: WorldTreeMap[];
  quests: WorldTreeQuest[];
}

export interface WorldMapHostOptions {
  session: SceneSession;
  /** The campaign's world maps and quests; null when it has neither. */
  read(): Promise<WorldTree | null>;
  /** The image's fingerprint, null until it is hashed (asking starts it). */
  idFor(path: string | null): string | null;
  /** Tells when fingerprints may have changed. */
  onIdsChange(listener: () => void): () => void;
  /** The note a readable pin opens, as players read it. */
  readNote(notePath: string, mapPath: string): Promise<PinNote | null>;
  now?: () => number;
}

/** What a player was last sent: the notes of its note pins, by map and pin alias. */
interface Sent {
  notes: Map<string, { notePath: string; mapPath: string }>;
  ids: string[];
  json: string;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/**
 * The tree as players get it: maps and pins by alias, images by fingerprint, map pins only to maps of the tree; the
 * quests by alias (`q0`…), unfinished first, with their place where it is on a map sent. A quest's note is `q3/q3`.
 */
export function worldMapsOf(world: WorldTree, idFor: (path: string | null) => string | null): { maps: WorldMaps; notes: Sent['notes'] } {
  const tree = world.maps;
  const kept = tree.slice(0, WORLD_MAP_LIMITS.maps);
  const alias = new Map(kept.map((map, index) => [map.path, `m${index}`]));
  const notes: Sent['notes'] = new Map();
  let total = 0;
  const maps = kept.map((map, index): WorldMapView => {
    const id = `m${index}`;
    const pins: WorldPin[] = [];
    for (const pin of map.pins) {
      if (pins.length >= WORLD_MAP_LIMITS.pinsPerMap || total >= WORLD_MAP_LIMITS.pins) break;
      const to = pin.to === undefined ? undefined : alias.get(pin.to);
      if (pin.to !== undefined && (to === undefined || to === id)) continue;
      if (pin.to === undefined && pin.notePath === undefined) continue;
      if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y)) continue;
      const pinId = `p${pins.length}`;
      const title = clip(pin.title.trim() || 'Local', WORLD_MAP_LIMITS.title);
      const label = pin.label?.trim().slice(0, WORLD_MAP_LIMITS.label);
      const icon = pin.icon?.slice(0, WORLD_MAP_LIMITS.icon);
      pins.push({
        id: pinId, x: pin.x, y: pin.y, kind: to ? 'map' : 'note', title,
        ...(label ? { label } : {}), ...(icon ? { icon } : {}), ...(to ? { to } : {}),
      });
      if (!to && pin.notePath) notes.set(`${id}/${pinId}`, { notePath: pin.notePath, mapPath: map.path });
      total++;
    }
    return { id, title: clip(map.title.trim() || 'Mapa', WORLD_MAP_LIMITS.title), asset: idFor(map.background), pins };
  });
  const finished = (quest: WorldTreeQuest): boolean => quest.status === 'done' || quest.status === 'failed';
  const order = [...world.quests.filter((quest) => !finished(quest)), ...world.quests.filter(finished)].slice(0, WORLD_MAP_LIMITS.quests);
  const quests = order.map((quest, index): WorldQuest => {
    const id = `q${index}`;
    notes.set(`${id}/${id}`, { notePath: quest.path, mapPath: '' });
    const map = quest.place ? alias.get(quest.place.map) : undefined;
    const rewards = quest.rewards.map((reward) => clip(reward.replace(/\s+/g, ' ').trim(), WORLD_MAP_LIMITS.reward)).filter(Boolean).slice(0, WORLD_MAP_LIMITS.rewards);
    return {
      id, kind: quest.kind, status: quest.status, title: clip(quest.title.trim() || 'Missão', WORLD_MAP_LIMITS.title), rewards,
      ...(quest.xp !== undefined && Number.isSafeInteger(quest.xp) && quest.xp >= 0 ? { xp: quest.xp } : {}),
      ...(map && quest.place && Number.isFinite(quest.place.x) && Number.isFinite(quest.place.y) ? { place: { map, x: quest.place.x, y: quest.place.y } } : {}),
    };
  });
  return { maps: { maps, quests }, notes };
}

export class WorldMapHost implements SessionHandler {
  private unuse: (() => void) | null = null;
  private unwatch: (() => void) | null = null;
  private readonly limit = new RateLimit(WORLD_MAP_LIMITS.requestsPerSecond);
  /** The players who asked, and what each was last sent. */
  private readonly sent = new Map<string, Sent>();
  private readonly listeners = new Set<() => void>();
  private building: Promise<void> | null = null;
  private later: number | null = null;

  constructor(private readonly options: WorldMapHostOptions) {}

  start(): void {
    this.unuse ??= this.options.session.use(this);
    // An image hashed meanwhile: the players who asked are sent its fingerprint.
    // At most twice a second: the registry tells of every file it hashes.
    this.unwatch ??= this.options.onIdsChange(() => {
      if (this.sent.size === 0 || this.later !== null) return;
      this.later = window.setTimeout(() => {
        this.later = null;
        if (this.sent.size > 0) void this.send([...this.sent.keys()], false);
      }, 500);
    });
  }

  stop(): void {
    this.unuse?.();
    this.unuse = null;
    this.unwatch?.();
    this.unwatch = null;
    if (this.later !== null) window.clearTimeout(this.later);
    this.later = null;
    this.sent.clear();
    this.listeners.clear();
  }

  playersChanged(players: readonly SessionPlayer[]): void {
    const known = new Set(admitted(players));
    this.limit.retain(new Set(players.map((player) => player.playerId)));
    let changed = false;
    for (const playerId of [...this.sent.keys()]) {
      if (!known.has(playerId)) {
        this.sent.delete(playerId);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  onGone(player: SessionPlayer): void {
    if (this.sent.delete(player.playerId)) this.emit();
  }

  /** The world maps' images: any player who was sent them may fetch them. */
  assetsFor(playerId: string): ReadonlySet<string> {
    return new Set(this.sent.get(playerId)?.ids ?? []);
  }

  onAssetsChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  onMessage(player: SessionPlayer, message: ControlMessage): void {
    if (message.type !== 'world-map-request' && message.type !== 'world-note-request') return;
    if (!this.limit.allow(player.playerId, this.options.now?.() ?? Date.now())) return;
    if (message.type === 'world-map-request') {
      void this.send([player.playerId], true);
      return;
    }
    const { mapId, pinId } = message;
    const answer = (note: PinNote | null): void => this.options.session.send(player.playerId, { v: 1, type: 'world-note', mapId, pinId, note });
    const found = this.sent.get(player.playerId)?.notes.get(`${mapId}/${pinId}`);
    if (!found) {
      answer(null);
      return;
    }
    void this.options.readNote(found.notePath, found.mapPath).catch(() => null).then((note) => answer(note));
  }

  /** Reads the tree afresh and sends it to `playerIds`; unless `always`, only to those it changed for. */
  private async send(playerIds: readonly string[], always: boolean): Promise<void> {
    // One read at a time: a request meanwhile waits for it, then reads again (the GM may have changed a pin).
    while (this.building) await this.building;
    let done: () => void = () => undefined;
    this.building = new Promise((resolve) => { done = resolve; });
    try {
      const tree = await this.options.read().catch(() => null);
      const { maps, notes } = worldMapsOf(tree ?? { maps: [], quests: [] }, (path) => this.options.idFor(path));
      const ids = maps.maps.flatMap((map) => (map.asset ? [map.asset] : []));
      const json = JSON.stringify(maps);
      const live = new Set(admitted(this.options.session.getPlayers()));
      for (const playerId of playerIds) {
        if (!live.has(playerId) || !this.unuse) continue;
        const before = this.sent.get(playerId);
        if (!always && before?.json === json) continue;
        const grants = before === undefined || before.ids.join() !== ids.join();
        this.sent.set(playerId, { notes, ids, json });
        // Before the message: the page asks for the images as soon as it has it.
        if (grants) this.emit();
        this.options.session.send(playerId, { v: 1, type: 'world-map', maps });
      }
    } finally {
      this.building = null;
      done();
    }
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
