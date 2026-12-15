/**
 * Fork (Era das Cinzas): reads the campaign's world map from the vault, as Atlas Online builds it for players: the
 * campaign played last (`campaign.json` with `worldMap`), the scene it names (`<collection>/scenes/<id>.json` →
 * `mapPath`), then, from map to map, each `.atlasmap` file's background and pins. A pin not for the GM only that links
 * another `.atlasmap` leads there (at most `limit` maps, the nearest first); a pin linking a note shows only when the
 * GM made it readable, and one linking a quest's note is that quest's place. The campaign's quests are its quest notes
 * not hidden. The pins' places are in the map's image pixels, as Atlas stores them for a plain map.
 */
import { TFile, type App } from 'obsidian';
import { pinNoteLink } from './pinNoteReader';
import type { WorldTree, WorldTreeMap, WorldTreePin, WorldTreeQuest } from '../tools/WorldMapHost';
import { QUEST_KINDS, QUEST_STATES } from '../tools/worldMaps';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

async function readJson(app: App, file: TFile): Promise<unknown> {
  try {
    return JSON.parse(await app.vault.cachedRead(file)) as unknown;
  } catch {
    return null;
  }
}

interface Campaign { id: string | null; name: string | null; worldMap: string | null; played: number }

/** The campaign played last (Atlas's `lastPlayed`); null when the vault has none. */
async function playedCampaign(app: App, files: readonly TFile[]): Promise<Campaign | null> {
  let best: Campaign | null = null;
  for (const file of files) {
    if (file.name !== 'campaign.json' || !file.path.includes('/campaigns/')) continue;
    const campaign = await readJson(app, file);
    if (!isRec(campaign)) continue;
    const found: Campaign = {
      id: typeof campaign.id === 'string' && campaign.id ? campaign.id : null,
      name: typeof campaign.name === 'string' && campaign.name.trim() ? campaign.name.trim() : null,
      worldMap: typeof campaign.worldMap === 'string' && campaign.worldMap ? campaign.worldMap : null,
      played: typeof campaign.lastPlayed === 'number' ? campaign.lastPlayed : 0,
    };
    if (!best || found.played > best.played) best = found;
  }
  return best;
}

const lower = (value: unknown): unknown => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/**
 * The campaign's quests, as Atlas reads its quest notes: `atlas-type: quest`, `campaign` naming the campaign (its id,
 * its name, or a link to it), `kind` main or side (side when unsaid), `status` (open when unsaid), `experience`,
 * `rewards`. A hidden quest is never one players get.
 */
function campaignQuests(app: App, campaign: Campaign): Map<string, WorldTreeQuest> {
  const quests = new Map<string, WorldTreeQuest>();
  for (const file of app.vault.getMarkdownFiles()) {
    const front = app.metadataCache.getFileCache(file)?.frontmatter as Rec | undefined;
    if (!front || lower(front['atlas-type']) !== 'quest') continue;
    const named = typeof front.campaign === 'string' ? (/^\[\[([^\]|#]+)/.exec(front.campaign.trim())?.[1] ?? front.campaign).trim() : '';
    if (!named || !(named === campaign.id || (campaign.name !== null && named.toLowerCase() === campaign.name.toLowerCase()))) continue;
    const status = lower(front.status);
    if (status === 'hidden') continue;
    const kind = lower(front.kind);
    const xpText = typeof front.experience === 'string' ? front.experience.trim() : front.experience;
    const xp = typeof xpText === 'number' ? xpText : typeof xpText === 'string' && /^\d{1,10}$/.test(xpText) ? Number(xpText) : undefined;
    const rawRewards: unknown[] = Array.isArray(front.rewards) ? front.rewards : front.rewards === undefined ? [] : [front.rewards];
    const rewards = rawRewards.flatMap((reward) => (typeof reward === 'string' || typeof reward === 'number' ? [String(reward)] : [])).filter((reward) => reward.trim());
    quests.set(file.path, {
      path: file.path, title: file.basename,
      kind: (QUEST_KINDS as readonly unknown[]).includes(kind) ? kind as WorldTreeQuest['kind'] : 'side',
      status: (QUEST_STATES as readonly unknown[]).includes(status) ? status as WorldTreeQuest['status'] : 'open',
      rewards, ...(xp !== undefined && Number.isSafeInteger(xp) && xp >= 0 ? { xp } : {}),
    });
  }
  return quests;
}

/** Every scene record's map file and name, by scene id and by map path. */
async function sceneRecords(app: App, files: readonly TFile[]): Promise<{ byId: Map<string, string>; names: Map<string, string> }> {
  const byId = new Map<string, string>();
  const names = new Map<string, string>();
  for (const file of files) {
    if (file.extension !== 'json' || !/\/scenes\/scene-[^/]+\.json$/.test(file.path)) continue;
    const record = await readJson(app, file);
    if (!isRec(record) || typeof record.mapPath !== 'string') continue;
    const atlas = isRec(record.atlasRecord) ? record.atlasRecord : {};
    if (typeof atlas.id === 'string') byId.set(atlas.id, record.mapPath);
    if (typeof atlas.name === 'string' && atlas.name.trim()) names.set(record.mapPath, atlas.name.trim());
  }
  return { byId, names };
}

/** The file a pin's link names: by path, else as Obsidian resolves the link from the map it is on. */
function linked(app: App, notePath: string, from: string): TFile | null {
  const { linkpath } = pinNoteLink(notePath);
  if (!linkpath) return null;
  const found = app.vault.getAbstractFileByPath(linkpath) ?? app.metadataCache.getFirstLinkpathDest(linkpath, from);
  return found instanceof TFile ? found : null;
}

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/**
 * The campaign's world map and the maps its pins lead to, nearest first, and its quests (a pin of those maps linking a
 * quest's note is its place, as Atlas Online shows it); null when the campaign has neither.
 */
export async function readWorld(app: App, limit = 32): Promise<WorldTree | null> {
  const files = app.vault.getFiles();
  const campaign = await playedCampaign(app, files);
  if (!campaign) return null;
  const questsByPath = campaignQuests(app, campaign);
  const maps = campaign.worldMap ? await readMaps(app, files, campaign.worldMap, questsByPath, limit) : [];
  const quests = [...questsByPath.values()].sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title) || a.path.localeCompare(b.path) : a.kind === 'main' ? -1 : 1));
  return maps.length > 0 || quests.length > 0 ? { maps, quests } : null;
}

async function readMaps(app: App, files: readonly TFile[], id: string, quests: Map<string, WorldTreeQuest>, limit: number): Promise<WorldTreeMap[]> {
  const { byId, names } = await sceneRecords(app, files);
  const rootPath = byId.get(id);
  if (!rootPath) return [];
  const maps: WorldTreeMap[] = [];
  const queue = [rootPath];
  const seen = new Set(queue);
  for (let index = 0; index < queue.length && maps.length < limit; index++) {
    const path = queue[index]!;
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) continue;
    const data = await readJson(app, file);
    const state = isRec(data) && isRec(data.state) ? data.state : null;
    if (!state) continue;
    const objects = isRec(state.objects) ? state.objects : {};
    const record = isRec(objects.pins) ? objects.pins : {};
    const pins: WorldTreePin[] = [];
    for (const [, value] of Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!isRec(value) || value.gmOnly === true || typeof value.notePath !== 'string') continue;
      const x = finite(value.x);
      const y = finite(value.y);
      if (x === null || y === null) continue;
      const own = typeof value.name === 'string' && value.name.trim() ? value.name.trim() : null;
      const looks = {
        ...(typeof value.label === 'string' && value.label.trim() ? { label: value.label.trim() } : {}),
        ...(typeof value.icon === 'string' ? { icon: value.icon } : {}),
      };
      const target = linked(app, value.notePath, path);
      if (target?.extension === 'atlasmap') {
        if (target.path === path) continue;
        pins.push({ x, y, title: own ?? names.get(target.path) ?? target.basename, to: target.path, ...looks });
        if (!seen.has(target.path)) {
          seen.add(target.path);
          queue.push(target.path);
        }
        continue;
      }
      // A quest's note: the quest's place (the first pin found), whether or not the pin is readable.
      const quest = target ? quests.get(target.path) : undefined;
      if (quest) {
        quest.place ??= { map: path, x, y };
        continue;
      }
      // A note pin: only one the GM made readable, and only a note (never another file).
      if (value.readable !== true || target?.extension !== 'md') continue;
      const { heading } = pinNoteLink(value.notePath);
      pins.push({ x, y, title: own ?? heading ?? target.basename, notePath: value.notePath, ...looks });
    }
    const background = typeof state.background === 'string' && state.background ? state.background : null;
    maps.push({ path, title: names.get(path) ?? file.basename, background, pins });
  }
  return maps;
}
