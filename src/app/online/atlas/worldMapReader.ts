/**
 * Fork (Era das Cinzas): reads the campaign's world map from the vault, as Atlas Online builds it for players: the
 * campaign played last (`campaign.json` with `worldMap`), the scene it names (`<collection>/scenes/<id>.json` →
 * `mapPath`), then, from map to map, each `.atlasmap` file's background and pins. A pin not for the GM only that links
 * another `.atlasmap` leads there (at most `limit` maps, the nearest first); a pin linking a note shows only when the
 * GM made it readable. The pins' places are in the map's image pixels, as Atlas stores them for a plain map.
 */
import { TFile, type App } from 'obsidian';
import { pinNoteLink } from './pinNoteReader';
import type { WorldTreeMap, WorldTreePin } from '../tools/WorldMapHost';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

async function readJson(app: App, file: TFile): Promise<unknown> {
  try {
    return JSON.parse(await app.vault.cachedRead(file)) as unknown;
  } catch {
    return null;
  }
}

/** The world map's scene id of the campaign played last (or the only one with a world map); null for none. */
async function worldMapId(app: App, files: readonly TFile[]): Promise<string | null> {
  let best: { id: string; played: number } | null = null;
  for (const file of files) {
    if (file.name !== 'campaign.json' || !file.path.includes('/campaigns/')) continue;
    const campaign = await readJson(app, file);
    if (!isRec(campaign) || typeof campaign.worldMap !== 'string' || campaign.worldMap === '') continue;
    const played = typeof campaign.lastPlayed === 'number' ? campaign.lastPlayed : 0;
    if (!best || played > best.played) best = { id: campaign.worldMap, played };
  }
  return best?.id ?? null;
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

/** The campaign's world map and the maps its pins lead to, nearest first; null when there is none. */
export async function readWorldTree(app: App, limit = 32): Promise<WorldTreeMap[] | null> {
  const files = app.vault.getFiles();
  const id = await worldMapId(app, files);
  if (!id) return null;
  const { byId, names } = await sceneRecords(app, files);
  const rootPath = byId.get(id);
  if (!rootPath) return null;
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
      // A note pin: only one the GM made readable, and only a note (never another file).
      if (value.readable !== true || target?.extension !== 'md') continue;
      const { heading } = pinNoteLink(value.notePath);
      pins.push({ x, y, title: own ?? heading ?? target.basename, notePath: value.notePath, ...looks });
    }
    const background = typeof state.background === 'string' && state.background ? state.background : null;
    maps.push({ path, title: names.get(path) ?? file.basename, background, pins });
  }
  return maps.length > 0 ? maps : null;
}
