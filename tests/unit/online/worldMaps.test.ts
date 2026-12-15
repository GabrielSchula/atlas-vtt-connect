import { describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import type { App } from 'obsidian';
import { readWorld } from '../../../src/app/online/atlas/worldMapReader';
import { WorldMapHost, worldMapsOf, type WorldTree } from '../../../src/app/online/tools/WorldMapHost';
import { isWorldMaps } from '../../../src/app/online/tools/worldMaps';
import { decodeControl, encodeControl, type ControlMessage } from '../../../src/app/online/protocol';
import type { SessionHandler, SessionPlayer } from '../../../src/app/online/GmSession';
import { WorldMapPage } from '../../../online-client/worldMapPage.mts';

const ROOT = 'atlas-vtt/collections/Era das Cinzas/scenes/Mapas/Mundo.atlasmap';
const SEA = 'atlas-vtt/collections/Era das Cinzas/scenes/Mapas/Mar Interior.atlasmap';
const CITY = 'atlas-vtt/collections/Era das Cinzas/scenes/Cidade.atlasmap';
const BATTLE = 'atlas-vtt/collections/Era das Cinzas/scenes/Masmorra.atlasmap';

function vault(files: Record<string, unknown>): App {
  const made = new Map(Object.keys(files).map((path) => [path, new (TFile as unknown as new (path: string) => TFile)(path)]));
  return {
    vault: {
      getFiles: () => [...made.values()],
      getMarkdownFiles: () => [...made.values()].filter((file) => file.extension === 'md'),
      getAbstractFileByPath: (path: string) => made.get(path) ?? null,
      cachedRead: async (file: TFile) => JSON.stringify(files[file.path]),
    },
    metadataCache: {
      getFirstLinkpathDest: () => null,
      // A note's frontmatter is the object the test gives for it.
      getFileCache: (file: TFile) => (typeof files[file.path] === 'object' ? { frontmatter: files[file.path] } : null),
    },
  } as unknown as App;
}

const map = (background: string, pins: Record<string, unknown>): unknown => ({ state: { background, objects: { pins } } });

const FILES: Record<string, unknown> = {
  'atlas-vtt/campaigns/Era das Cinzas/campaign.json': { id: 'camp-1', name: 'Era das Cinzas', worldMap: 'scene-1', lastPlayed: 5 },
  'atlas-vtt/campaigns/Era das Cinzas/quests/Salvar a Cidadela.md': { 'atlas-type': 'quest', campaign: 'camp-1', kind: 'main', status: 'active', experience: '80', rewards: ['50 po', 'Gratidão da cidade'] },
  'atlas-vtt/campaigns/Era das Cinzas/quests/Gato perdido.md': { 'atlas-type': 'quest', campaign: '[[Era das Cinzas]]', status: 'done' },
  'atlas-vtt/campaigns/Era das Cinzas/quests/Segredo do mestre.md': { 'atlas-type': 'quest', campaign: 'camp-1', status: 'hidden' },
  'atlas-vtt/campaigns/Outra/quests/De outra campanha.md': { 'atlas-type': 'quest', campaign: 'outra' },
  'atlas-vtt/collections/Era das Cinzas/scenes/scene-1.json': { mapPath: ROOT, atlasRecord: { id: 'scene-1', name: 'Golarion — Mapa-múndi' } },
  'atlas-vtt/collections/Era das Cinzas/scenes/scene-2.json': { mapPath: SEA, atlasRecord: { id: 'scene-2', name: 'Mar Interior' } },
  [ROOT]: map('atlas-vtt/assets/mundo.png', {
    a: { x: 622, y: 286, notePath: SEA, icon: 'location' },
    b: { x: 10, y: 10, notePath: 'atlas-vtt/notas/Segredo.md', icon: 'skull' },
    c: { x: 20, y: 20, notePath: 'atlas-vtt/notas/Lenda.md', readable: true, name: 'A lenda' },
    d: { x: 30, y: 30, notePath: BATTLE, gmOnly: true },
  }),
  [SEA]: map('atlas-vtt/assets/mar.png', {
    a: { x: 848, y: 813, notePath: CITY, icon: 'location' }, b: { x: 1, y: 1, notePath: ROOT },
    c: { x: 500, y: 600, notePath: 'atlas-vtt/campaigns/Era das Cinzas/quests/Salvar a Cidadela.md', icon: 'quest' },
  }),
  [CITY]: map('atlas-vtt/assets/cidade.png', {}),
  [BATTLE]: map('atlas-vtt/assets/masmorra.png', {}),
  'atlas-vtt/notas/Segredo.md': '',
  'atlas-vtt/notas/Lenda.md': '',
};

describe('the world map, as Atlas Online builds it', () => {
  it('follows the map pins from the campaign\'s world map, and keeps only the readable notes and none for the GM only', async () => {
    const tree = (await readWorld(vault(FILES)))?.maps;
    expect(tree?.map((each) => each.title)).toEqual(['Golarion — Mapa-múndi', 'Mar Interior', 'Cidade']);
    expect(tree?.[0]?.pins).toEqual([
      { x: 622, y: 286, title: 'Mar Interior', to: SEA, icon: 'location' },
      { x: 20, y: 20, title: 'A lenda', notePath: 'atlas-vtt/notas/Lenda.md' },
    ]);
    expect(tree?.[0]?.background).toBe('atlas-vtt/assets/mundo.png');
  });

  it('is none without a world map', async () => {
    expect(await readWorld(vault({ 'atlas-vtt/campaigns/X/campaign.json': { lastPlayed: 1 } }))).toBeNull();
  });

  it('reads the campaign\'s quests: not the hidden ones nor another campaign\'s, with the place a pin gives', async () => {
    const quests = (await readWorld(vault(FILES)))?.quests;
    expect(quests?.map((quest) => [quest.title, quest.kind, quest.status])).toEqual([['Salvar a Cidadela', 'main', 'active'], ['Gato perdido', 'side', 'done']]);
    expect(quests?.[0]).toMatchObject({ xp: 80, rewards: ['50 po', 'Gratidão da cidade'], place: { map: SEA, x: 500, y: 600 } });
    // The quest's pin is no note pin of the map.
    expect((await readWorld(vault(FILES)))?.maps[1]?.pins).toHaveLength(2);
    const { maps, notes } = worldMapsOf((await readWorld(vault(FILES)))!, () => null);
    expect(maps.quests?.[0]).toMatchObject({ id: 'q0', place: { map: 'm1', x: 500, y: 600 } });
    expect(notes.get('q0/q0')?.notePath).toBe('atlas-vtt/campaigns/Era das Cinzas/quests/Salvar a Cidadela.md');
    expect(JSON.stringify(maps)).not.toContain('atlas-vtt');
    expect(isWorldMaps(maps)).toBe(true);
  });

  it('sends maps and pins by alias, never a path, and checks on the wire', async () => {
    const tree = (await readWorld(vault(FILES)))!;
    const { maps, notes } = worldMapsOf(tree, (path) => (path === 'atlas-vtt/assets/mundo.png' ? 'A'.repeat(43) : null));
    expect(JSON.stringify(maps)).not.toContain('atlas-vtt');
    expect(maps.maps[0]).toMatchObject({ id: 'm0', asset: 'A'.repeat(43), pins: [{ id: 'p0', kind: 'map', to: 'm1' }, { id: 'p1', kind: 'note', title: 'A lenda' }] });
    expect(maps.maps[1]?.pins.map((pin) => pin.to)).toEqual(['m2', 'm0']);
    expect(notes.get('m0/p1')).toEqual({ notePath: 'atlas-vtt/notas/Lenda.md', mapPath: ROOT });
    expect(isWorldMaps(maps)).toBe(true);
    const decoded = decodeControl(encodeControl({ v: 1, type: 'world-map', maps }));
    expect(decoded.kind).toBe('message');
    expect(decodeControl(encodeControl({ v: 1, type: 'world-note-request', mapId: 'm0', pinId: '../x' } as never)).kind).toBe('invalid');
  });
});

describe('the world map host', () => {
  const player = { playerId: 'p1', status: 'admitted', name: 'Ana' } as unknown as SessionPlayer;
  const make = (): { host: WorldMapHost; sent: ControlMessage[]; handler: () => SessionHandler; notes: string[] } => {
    let handler: SessionHandler | null = null;
    const sent: ControlMessage[] = [];
    const notes: string[] = [];
    const host = new WorldMapHost({
      session: { use: (h) => { handler = h; return () => undefined; }, send: (_id, message) => sent.push(message), getPlayers: () => [player] },
      read: async () => readWorld(vault(FILES)) as Promise<WorldTree | null>,
      idFor: (path) => (path ? 'B'.repeat(43) : null),
      onIdsChange: () => () => undefined,
      readNote: async (notePath) => { notes.push(notePath); return { title: 'A lenda', body: 'Texto.' }; },
    });
    host.start();
    return { host, sent, handler: () => handler!, notes };
  };

  it('answers a request, lets that player fetch the images, and opens only a note it sent', async () => {
    const { host, sent, handler, notes } = make();
    expect(host.assetsFor('p1').size).toBe(0);
    handler().onMessage?.(player, { v: 1, type: 'world-map-request' });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ type: 'world-map' });
    expect([...host.assetsFor('p1')]).toEqual(['B'.repeat(43)]);
    handler().onMessage?.(player, { v: 1, type: 'world-note-request', mapId: 'm0', pinId: 'p1' });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ type: 'world-note', note: { title: 'A lenda' } });
    expect(notes).toEqual(['atlas-vtt/notas/Lenda.md']);
    // The map pin is no note: nothing is read for it.
    handler().onMessage?.(player, { v: 1, type: 'world-note-request', mapId: 'm0', pinId: 'p0' });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toMatchObject({ type: 'world-note', note: null });
    host.onGone(player);
    expect(host.assetsFor('p1').size).toBe(0);
  });
});

describe('the Mapa page', () => {
  it('shows the places, opens a map pin\'s map and a note pin\'s note', async () => {
    const root = document.createElement('section');
    document.body.append(root);
    const asked: string[] = [];
    const page = new WorldMapPage({ root, imageUrl: () => null, request: () => true, openNote: (mapId, pinId) => { asked.push(`${mapId}/${pinId}`); return true; } });
    page.show(true);
    const tree = (await readWorld(vault(FILES)))!;
    page.receive(worldMapsOf(tree, () => null).maps);
    expect(root.querySelector('.wm-crumb.is-current')?.textContent).toBe('Golarion — Mapa-múndi');
    expect([...root.querySelectorAll('.wm-item-title')].map((item) => item.textContent)).toEqual(['Mar Interior', 'A lenda']);
    root.querySelector<HTMLButtonElement>('.wm-pin.is-note')!.click();
    expect(asked).toEqual(['m0/p1']);
    page.receiveNote({ mapId: 'm0', pinId: 'p1', note: { title: 'A lenda', body: 'Um **dragão** dorme.' } });
    expect(root.querySelector('.wm-note-body strong')?.textContent).toBe('dragão');
    root.querySelector<HTMLButtonElement>('.wm-pin.is-map')!.click();
    expect([...root.querySelectorAll('.wm-crumb')].map((crumb) => crumb.textContent)).toEqual(['Golarion — Mapa-múndi', 'Mar Interior']);
    root.querySelector<HTMLButtonElement>('.wm-back')!.click();
    expect(root.querySelector('.wm-crumb.is-current')?.textContent).toBe('Golarion — Mapa-múndi');
    // The quest diary: the active quest first; opening it asks for its note, and "Ver no mapa" opens its map.
    root.querySelectorAll<HTMLButtonElement>('.wm-tab')[1]!.click();
    expect([...root.querySelectorAll('.wm-quest-title')].map((title) => title.textContent)).toEqual(['Salvar a Cidadela', 'Gato perdido']);
    root.querySelector<HTMLButtonElement>('.wm-quest')!.click();
    expect(asked).toContain('q0/q0');
    page.receiveNote({ mapId: 'q0', pinId: 'q0', note: { title: 'Salvar a Cidadela', body: 'Os goblins atacam.' } });
    expect(root.querySelector('.wm-rewards')?.textContent).toContain('50 po');
    root.querySelector<HTMLButtonElement>('.wm-show')!.click();
    expect(root.querySelector('.wm-crumb.is-current')?.textContent).toBe('Mar Interior');
    expect(root.querySelector('.wm-pin.is-quest')).not.toBeNull();
    expect(root.querySelector('.wm-note-body')?.textContent).toContain('goblins');
    // Hiding the main quests hides its mark.
    root.querySelector<HTMLButtonElement>('.wm-chip.is-main')!.click();
    expect(root.querySelector<HTMLElement>('.wm-pin.is-quest')!.hidden).toBe(true);
  });
});
