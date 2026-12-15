// online-client/worldMapPage.mts
/**
 * Fork (Era das Cinzas): the player's Mapa page, as Atlas Online's: the campaign's world map, to move and zoom freely,
 * with the pins the GM lets players see. A pin that leads to another map (the region, the city) opens it, and the path
 * back is kept at the top; a readable note pin opens its note beside the map. Beside the map, two tabs: the places of
 * the map shown (filtered by kind of mark, and searched), and the quest diary (Atlas's quests the GM did not hide:
 * main and side, then done and failed), whose quests stand on the map where a pin links them. Only what the GM's
 * Atlas sent: maps, pins and quests by alias, images by fingerprint.
 */
import type { PinNote } from '../src/app/online/tools/pinNotes';
import type { WorldMapView, WorldMaps, WorldPin, WorldQuest } from '../src/app/online/tools/worldMaps';
import { DEFAULT_PIN_ICON, isPlacePinIcon, PIN_ICON_PATHS, PIN_ICON_TONES } from '../src/app/online/view/pinIcons';
import { renderNoteMarkdown } from './noteMarkdown.mts';

export interface WorldMapPageOptions {
  root: HTMLElement;
  /** The picture of an image, by fingerprint, once it has arrived; null until then. */
  imageUrl(assetId: string): string | null;
  /** Asks the GM for the world maps; false while there is no session. */
  request(): boolean;
  /** Asks the GM for a note pin's note (or a quest's: `q3`, `q3`); false while there is no session. */
  openNote(mapId: string, pinId: string): boolean;
}

interface Camera { x: number; y: number; zoom: number }

/** The kinds of marks the places can be filtered by, as Atlas Online's map filters them. */
export type MarkKind = 'map' | 'main' | 'side' | 'treasure' | 'danger' | 'person' | 'place' | 'note';
export const MARK_NAMES: Record<MarkKind, string> = {
  map: 'Mapas', main: 'Missões principais', side: 'Missões secundárias', treasure: 'Tesouro', danger: 'Perigo',
  person: 'Pessoas', place: 'Lugares', note: 'Notas',
};
const MARK_ORDER: MarkKind[] = ['map', 'main', 'side', 'treasure', 'danger', 'person', 'place', 'note'];
const DANGER = new Set(['combat', 'boss', 'trap']);

/** The kind of mark a pin is, by what it does and its icon. */
export function markOf(pin: WorldPin): MarkKind {
  if (pin.kind === 'map') return 'map';
  const icon = pin.icon ?? '';
  if (icon === 'treasure') return 'treasure';
  if (DANGER.has(icon)) return 'danger';
  if (icon === 'npc') return 'person';
  if (icon && isPlacePinIcon(icon)) return 'place';
  return 'note';
}

const STATUS_NAMES: Record<WorldQuest['status'], string> = { open: 'Aberta', active: 'Ativa', done: 'Concluída', failed: 'Falhou' };
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 6;
const SVG = 'http://www.w3.org/2000/svg';
const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const finished = (quest: WorldQuest): boolean => quest.status === 'done' || quest.status === 'failed';

type Opened =
  | { type: 'note'; mapId: string; pinId: string; title: string; note: PinNote | null; loading: boolean }
  | { type: 'quest'; id: string; note: PinNote | null; loading: boolean };

export class WorldMapPage {
  private maps: WorldMapView[] = [];
  private quests: WorldQuest[] = [];
  private received = false;
  /** The maps opened from the world map down to the one shown. */
  private trail: string[] = [];
  private readonly cameras = new Map<string, Camera>();
  private query = '';
  private tab: 'places' | 'quests' = 'places';
  /** The kinds of marks the player hid (kept while the page lives). */
  private readonly hidden = new Set<MarkKind>();
  private opened: Opened | null = null;
  private open = false;
  private image: HTMLImageElement | null = null;
  private layer: HTMLElement | null = null;
  private viewport: HTMLElement | null = null;
  private size: { width: number; height: number } | null = null;
  private shownUrl: string | null = null;
  private readonly doc: Document;

  constructor(private readonly options: WorldMapPageOptions) {
    this.doc = options.root.ownerDocument;
  }

  /** The page shown or left: shown, it asks the GM for the maps afresh (the GM may have moved a pin or a quest). */
  show(open: boolean): void {
    this.open = open;
    if (!open) return;
    this.options.request();
    this.render();
  }

  receive(maps: WorldMaps): void {
    this.received = true;
    this.maps = maps.maps;
    this.quests = maps.quests ?? [];
    const known = new Set(this.maps.map((map) => map.id));
    this.trail = this.trail.filter((id) => known.has(id));
    if (this.trail.length === 0 && this.maps[0]) this.trail = [this.maps[0].id];
    if (this.opened?.type === 'note' && !this.pinOf(this.opened.mapId, this.opened.pinId)) this.opened = null;
    if (this.opened?.type === 'quest' && !this.quests.some((quest) => quest.id === (this.opened as { id: string }).id)) this.opened = null;
    if (this.open) this.render();
  }

  receiveNote(answer: { mapId: string; pinId: string; note: PinNote | null }): void {
    const opened = this.opened;
    if (!opened) return;
    const matches = opened.type === 'note'
      ? opened.mapId === answer.mapId && opened.pinId === answer.pinId
      : opened.id === answer.mapId && opened.id === answer.pinId;
    if (!matches) return;
    this.opened = { ...opened, note: answer.note, loading: false };
    if (this.open) this.renderOpened();
  }

  /** An image arrived: the map shown draws it if it was waiting for it. */
  refresh(): void {
    if (!this.open) return;
    const map = this.current();
    const url = map?.asset ? this.options.imageUrl(map.asset) : null;
    if (url !== this.shownUrl) this.render();
  }

  private current(): WorldMapView | null {
    const id = this.trail[this.trail.length - 1];
    return this.maps.find((map) => map.id === id) ?? null;
  }

  private pinOf(mapId: string, pinId: string): WorldPin | null {
    return this.maps.find((map) => map.id === mapId)?.pins.find((pin) => pin.id === pinId) ?? null;
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
    const element = this.doc.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  private go(mapId: string): void {
    const at = this.trail.indexOf(mapId);
    if (at >= 0) this.trail = this.trail.slice(0, at + 1);
    else if (this.trail.length > 0 && this.maps.find((map) => map.id === this.trail[this.trail.length - 1])?.pins.some((pin) => pin.to === mapId)) this.trail = [...this.trail, mapId];
    // A map reached from elsewhere (a quest's place): its path from the world map, through the maps' pins.
    else this.trail = this.pathTo(mapId);
    if (this.opened?.type === 'note') this.opened = null;
    this.query = '';
    this.render();
  }

  /** The maps from the world map to `mapId`, by the pins that lead there (the first way found). */
  private pathTo(mapId: string): string[] {
    const root = this.maps[0]?.id;
    if (!root) return [];
    const before = new Map<string, string | null>([[root, null]]);
    const queue = [root];
    for (let index = 0; index < queue.length; index++) {
      const id = queue[index]!;
      if (id === mapId) break;
      for (const pin of this.maps.find((map) => map.id === id)?.pins ?? []) {
        if (pin.to && !before.has(pin.to)) {
          before.set(pin.to, id);
          queue.push(pin.to);
        }
      }
    }
    if (!before.has(mapId)) return [root];
    const path: string[] = [];
    for (let at: string | null | undefined = mapId; at; at = before.get(at)) path.unshift(at);
    return path;
  }

  private render(): void {
    const { root } = this.options;
    const map = this.current();
    if (!map && this.quests.length === 0) {
      root.replaceChildren(this.el('p', 'player-page-empty', this.received
        ? 'O mestre ainda não escolheu um mapa-múndi para a campanha.'
        : 'Carregando o mapa…'));
      this.image = this.layer = this.viewport = null;
      return;
    }
    const typing = this.doc.activeElement instanceof HTMLInputElement && root.contains(this.doc.activeElement);

    // The path from the world map down to this one.
    const head = this.el('div', 'wm-head');
    const crumbs = this.el('nav', 'wm-crumbs');
    crumbs.setAttribute('aria-label', 'Caminho dos mapas');
    this.trail.forEach((id, index) => {
      const each = this.maps.find((candidate) => candidate.id === id);
      if (!each) return;
      if (index > 0) crumbs.append(this.el('span', 'wm-crumb-sep', '›'));
      const last = index === this.trail.length - 1;
      const crumb = this.el('button', `wm-crumb${last ? ' is-current' : ''}`, each.title);
      crumb.type = 'button';
      if (last) crumb.setAttribute('aria-current', 'page');
      else crumb.addEventListener('click', () => this.go(id));
      crumbs.append(crumb);
    });
    head.append(crumbs);
    if (this.trail.length > 1) {
      const back = this.el('button', 'pp-button wm-back', '← Voltar');
      back.type = 'button';
      back.addEventListener('click', () => this.go(this.trail[this.trail.length - 2]!));
      head.append(back);
    }

    const viewport = map ? this.mapView(map) : this.el('div', 'wm-view is-empty');
    if (!map) viewport.append(this.el('p', 'wm-waiting', 'O mestre ainda não escolheu um mapa-múndi para a campanha.'));

    // Beside the map: the places of this map, or the quest diary.
    const side = this.el('aside', 'wm-side');
    const tabs = this.el('div', 'wm-tabs');
    tabs.setAttribute('role', 'tablist');
    const open = this.quests.filter((quest) => !finished(quest)).length;
    for (const [id, label] of [['places', 'Locais'], ['quests', open > 0 ? `Missões (${open})` : 'Missões']] as const) {
      const tab = this.el('button', 'wm-tab', label);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(this.tab === id));
      tab.addEventListener('click', () => {
        this.tab = id;
        this.render();
      });
      tabs.append(tab);
    }
    side.append(tabs);
    if (this.tab === 'places') side.append(...this.placesTab(map));
    else side.append(this.questsTab());
    const openedBox = this.el('div', 'wm-note');
    openedBox.hidden = true;
    side.append(openedBox);

    const body = this.el('div', 'wm-body');
    body.append(viewport, side);
    root.replaceChildren(head, body);
    this.renderOpened();
    this.applyFilters();
    if (this.image?.complete && this.image.naturalWidth > 0) this.image.dispatchEvent(new Event('load'));
    if (typing) root.querySelector<HTMLInputElement>('.wm-search')?.focus({ preventScroll: true });
  }

  /** The map: moved by dragging, zoomed with the wheel, two fingers or the buttons; its pins and its quests on it. */
  private mapView(map: WorldMapView): HTMLElement {
    const viewport = this.el('div', 'wm-view');
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'application');
    viewport.setAttribute('aria-label', `Mapa: ${map.title}`);
    const layer = this.el('div', 'wm-layer');
    const url = map.asset ? this.options.imageUrl(map.asset) : null;
    this.shownUrl = url;
    this.size = null;
    if (url) {
      const image = this.el('img', 'wm-image');
      image.alt = map.title;
      image.draggable = false;
      image.decoding = 'async';
      image.addEventListener('load', () => {
        this.size = { width: image.naturalWidth, height: image.naturalHeight };
        layer.style.width = `${image.naturalWidth}px`;
        layer.style.height = `${image.naturalHeight}px`;
        if (!this.cameras.has(map.id)) this.fit(map.id);
        this.apply();
      });
      image.src = url;
      layer.append(image);
      this.image = image;
    } else {
      this.image = null;
      viewport.append(this.el('p', 'wm-waiting', map.asset ? 'A imagem do mapa está chegando…' : 'Este mapa não tem imagem que possa ser enviada.'));
    }
    const pins = this.el('div', 'wm-pins');
    for (const pin of map.pins) pins.append(this.pinElement(map, pin));
    for (const quest of this.quests) if (quest.place?.map === map.id) pins.append(this.questElement(quest));
    layer.append(pins);
    viewport.append(layer);
    const zoom = this.el('div', 'wm-zoom');
    for (const [label, name, act] of [['+', 'Aproximar', () => this.zoomBy(1.4)], ['−', 'Afastar', () => this.zoomBy(1 / 1.4)], ['⤢', 'Ver o mapa todo', () => { this.fit(map.id); this.apply(); }]] as const) {
      const button = this.el('button', 'wm-zoom-button', label);
      button.type = 'button';
      button.setAttribute('aria-label', name);
      button.addEventListener('click', act);
      zoom.append(button);
    }
    viewport.append(zoom);
    this.viewport = viewport;
    this.layer = layer;
    this.wire(viewport);
    return viewport;
  }

  /** The places of the map: a chip for each kind of mark on it (hide or show), a search, the list. */
  private placesTab(map: WorldMapView | null): HTMLElement[] {
    if (!map) return [this.el('p', 'wm-empty', 'Sem mapa.')];
    const here = this.quests.filter((quest) => quest.place?.map === map.id);
    const kinds = new Set<MarkKind>([...map.pins.map(markOf), ...here.map((quest) => quest.kind)]);
    const chips = this.el('div', 'wm-filters');
    chips.setAttribute('aria-label', 'Marcas no mapa');
    for (const kind of MARK_ORDER.filter((each) => kinds.has(each))) {
      const chip = this.el('button', `wm-chip is-${kind}`);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(!this.hidden.has(kind)));
      chip.append(this.el('span', 'wm-chip-dot'), this.el('span', '', MARK_NAMES[kind]));
      chip.addEventListener('click', () => {
        if (this.hidden.has(kind)) this.hidden.delete(kind);
        else this.hidden.add(kind);
        chip.setAttribute('aria-pressed', String(!this.hidden.has(kind)));
        this.applyFilters();
      });
      chips.append(chip);
    }
    const search = this.el('input', 'pp-search wm-search');
    search.type = 'search';
    search.placeholder = 'Buscar local…';
    search.setAttribute('aria-label', 'Buscar local');
    search.value = this.query;
    const list = this.el('div', 'wm-list');
    const fill = (): void => {
      this.query = search.value;
      const words = plain(search.value).split(/\s+/).filter(Boolean);
      const found = (title: string): boolean => words.every((word) => plain(title).includes(word));
      const pins = map.pins.filter((pin) => found(pin.title))
        .sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title, 'pt-BR') : a.kind === 'map' ? -1 : 1));
      const items: HTMLElement[] = [];
      for (const quest of here.filter((each) => found(each.title))) {
        const item = this.el('button', 'wm-item is-quest');
        item.type = 'button';
        item.dataset.mark = quest.kind;
        item.append(this.questMarker(quest), this.el('span', 'wm-item-title', quest.title), this.el('span', 'wm-item-kind', 'Missão'));
        item.addEventListener('click', () => this.openQuest(quest, true));
        items.push(item);
      }
      for (const pin of pins) {
        const item = this.el('button', `wm-item is-${pin.kind}`);
        item.type = 'button';
        item.dataset.mark = markOf(pin);
        item.append(this.marker(pin), this.el('span', 'wm-item-title', pin.title), this.el('span', 'wm-item-kind', pin.kind === 'map' ? 'Abrir mapa ›' : 'Nota'));
        item.addEventListener('click', () => this.activate(map, pin, true));
        items.push(item);
      }
      list.replaceChildren(...items);
      if (items.length === 0) list.append(this.el('p', 'wm-empty', map.pins.length + here.length === 0 ? 'Nenhum local marcado para os jogadores.' : 'Nenhum local encontrado.'));
      this.applyFilters();
    };
    search.addEventListener('input', fill);
    fill();
    return chips.childElementCount > 1 ? [chips, search, list] : [search, list];
  }

  /** The quest diary: the main quests, the side quests, then those done or failed (folded). */
  private questsTab(): HTMLElement {
    const box = this.el('div', 'wm-quests');
    if (this.quests.length === 0) {
      box.append(this.el('p', 'wm-empty', 'Nenhuma missão por enquanto.'));
      return box;
    }
    const group = (title: string, quests: WorldQuest[], into: HTMLElement): void => {
      if (quests.length === 0) return;
      const heading = this.el('h3', 'pp-label');
      heading.append(this.el('span', '', title));
      into.append(heading);
      for (const quest of quests) {
        const item = this.el('button', `wm-quest is-${quest.status}`);
        item.type = 'button';
        item.dataset.quest = quest.id;
        item.classList.toggle('is-open', this.opened?.type === 'quest' && this.opened.id === quest.id);
        const words = this.el('span', 'wm-quest-words');
        words.append(this.el('span', 'wm-quest-title', quest.title));
        const line = [STATUS_NAMES[quest.status], quest.place ? 'no mapa' : null, quest.xp ? `${quest.xp} XP` : null].filter(Boolean).join(' · ');
        words.append(this.el('span', 'wm-quest-line', line));
        item.append(this.questMarker(quest), words);
        item.addEventListener('click', () => this.openQuest(quest, false));
        into.append(item);
      }
    };
    group('Principais', this.quests.filter((quest) => !finished(quest) && quest.kind === 'main'), box);
    group('Secundárias', this.quests.filter((quest) => !finished(quest) && quest.kind === 'side'), box);
    const over = this.quests.filter(finished);
    if (over.length > 0) {
      const fold = this.el('details', 'wm-quests-over');
      fold.append(this.el('summary', '', `Concluídas e falhas (${over.length})`));
      group('Encerradas', over, fold);
      box.append(fold);
    }
    return box;
  }

  /** Hides the pins and list lines of the kinds of marks the player hid. */
  private applyFilters(): void {
    for (const element of this.options.root.querySelectorAll<HTMLElement>('[data-mark]')) {
      element.hidden = this.hidden.has(element.dataset.mark as MarkKind);
    }
  }

  /** A pin's marker: Atlas's icon on a coloured drop, or its number or letter; a map's pin wears a gold ring. */
  private marker(pin: WorldPin): HTMLElement {
    const box = this.el('span', `wm-marker is-${pin.kind}`);
    const icon = pin.icon && pin.icon in PIN_ICON_PATHS ? pin.icon as keyof typeof PIN_ICON_PATHS : null;
    if (!icon && pin.label) {
      box.append(this.el('span', 'wm-marker-label', pin.label));
      return box;
    }
    this.drawIcon(box, icon ?? DEFAULT_PIN_ICON);
    return box;
  }

  /** A quest's marker: Atlas's quest icon, gold for a main quest, silver for a side one, faded once it is over. */
  private questMarker(quest: WorldQuest): HTMLElement {
    const box = this.el('span', `wm-marker is-quest is-${quest.kind} is-${quest.status}`);
    this.drawIcon(box, ('quest' in PIN_ICON_PATHS ? 'quest' : DEFAULT_PIN_ICON), false);
    return box;
  }

  private drawIcon(box: HTMLElement, id: keyof typeof PIN_ICON_PATHS, tone = true): void {
    if (tone) box.style.setProperty('--wm-tone', PIN_ICON_TONES[id]?.dark ?? '#c9a45c');
    const svg = this.doc.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 512 512');
    svg.setAttribute('aria-hidden', 'true');
    const path = this.doc.createElementNS(SVG, 'path');
    path.setAttribute('d', PIN_ICON_PATHS[id]);
    svg.append(path);
    box.append(svg);
  }

  private pinElement(map: WorldMapView, pin: WorldPin): HTMLElement {
    const button = this.el('button', `wm-pin is-${pin.kind}`);
    button.type = 'button';
    button.style.left = `${pin.x}px`;
    button.style.top = `${pin.y}px`;
    button.dataset.pin = pin.id;
    button.dataset.mark = markOf(pin);
    button.setAttribute('aria-label', pin.kind === 'map' ? `${pin.title}: abrir mapa` : `${pin.title}: abrir nota`);
    button.append(this.marker(pin), this.el('span', 'wm-pin-name', pin.title));
    button.addEventListener('click', (event) => {
      // A click, not the end of a drag.
      if (this.dragged) {
        event.preventDefault();
        return;
      }
      this.activate(map, pin, false);
    });
    return button;
  }

  private questElement(quest: WorldQuest): HTMLElement {
    const button = this.el('button', `wm-pin is-quest is-${quest.status}`);
    button.type = 'button';
    button.style.left = `${quest.place!.x}px`;
    button.style.top = `${quest.place!.y}px`;
    button.dataset.quest = quest.id;
    button.dataset.mark = quest.kind;
    button.setAttribute('aria-label', `Missão: ${quest.title}`);
    button.append(this.questMarker(quest), this.el('span', 'wm-pin-name', quest.title));
    button.addEventListener('click', (event) => {
      if (this.dragged) {
        event.preventDefault();
        return;
      }
      this.openQuest(quest, false);
    });
    return button;
  }

  private activate(map: WorldMapView, pin: WorldPin, center: boolean): void {
    if (pin.kind === 'map' && pin.to) {
      this.go(pin.to);
      return;
    }
    if (center) this.centerOn(pin.x, pin.y);
    this.opened = { type: 'note', mapId: map.id, pinId: pin.id, title: pin.title, note: null, loading: true };
    if (!this.options.openNote(map.id, pin.id)) this.opened.loading = false;
    this.renderOpened();
  }

  /** Opens a quest beside the map; from the list, its map is shown and centred on it. */
  private openQuest(quest: WorldQuest, center: boolean): void {
    this.opened = { type: 'quest', id: quest.id, note: null, loading: true };
    if (!this.options.openNote(quest.id, quest.id)) this.opened.loading = false;
    this.renderOpened();
    if (center && quest.place) this.centerOn(quest.place.x, quest.place.y);
  }

  private showOnMap(quest: WorldQuest): void {
    if (!quest.place) return;
    const place = quest.place;
    const opened = this.opened;
    this.tab = 'places';
    if (this.current()?.id !== place.map) this.go(place.map);
    else this.render();
    this.opened = opened;
    this.renderOpened();
    const camera = this.camera();
    camera.zoom = Math.max(camera.zoom, 1);
    this.centerOn(place.x, place.y);
  }

  private renderOpened(): void {
    const box = this.options.root.querySelector<HTMLElement>('.wm-note');
    const opened = this.opened;
    for (const element of this.options.root.querySelectorAll<HTMLElement>('.wm-pin, .wm-quest')) {
      const open = opened?.type === 'note'
        ? opened.mapId === this.current()?.id && element.dataset.pin === opened.pinId
        : opened?.type === 'quest' && element.dataset.quest === opened.id;
      element.classList.toggle('is-open', open === true);
    }
    if (!box) return;
    if (!opened) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    const quest = opened.type === 'quest' ? this.quests.find((each) => each.id === opened.id) ?? null : null;
    box.hidden = false;
    box.classList.toggle('is-quest', quest !== null);
    const head = this.el('div', 'wm-note-head');
    head.append(this.el('h3', 'wm-note-title', quest?.title ?? (opened.type === 'note' ? opened.note?.title ?? opened.title : '')));
    const close = this.el('button', 'wm-note-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar');
    close.addEventListener('click', () => { this.opened = null; this.renderOpened(); });
    head.append(close);
    const parts: HTMLElement[] = [head];
    if (quest) {
      const tags = this.el('div', 'wm-quest-tags');
      tags.append(this.el('span', `wm-tag is-${quest.kind}`, quest.kind === 'main' ? 'Principal' : 'Secundária'), this.el('span', `wm-tag is-${quest.status}`, STATUS_NAMES[quest.status]));
      if (quest.xp) tags.append(this.el('span', 'wm-tag', `${quest.xp} XP`));
      parts.push(tags);
      if (quest.rewards.length > 0) {
        const rewards = this.el('div', 'wm-rewards');
        rewards.append(this.el('strong', '', 'Recompensas: '), this.el('span', '', quest.rewards.join(' · ')));
        parts.push(rewards);
      }
      if (quest.place) {
        const where = this.el('button', 'pp-button wm-show', 'Ver no mapa');
        where.type = 'button';
        where.addEventListener('click', () => this.showOnMap(quest));
        parts.push(where);
      }
    }
    const body = this.el('div', 'wm-note-body');
    if (opened.loading) body.append(this.el('p', 'note-status', 'Abrindo…'));
    else if (!opened.note) body.append(this.el('p', 'note-status', 'O texto não pôde ser aberto.'));
    else {
      renderNoteMarkdown(opened.note.body, body);
      if (opened.note.cut) body.append(this.el('p', 'note-status', 'O resto é longo demais para mostrar aqui.'));
    }
    parts.push(body);
    box.replaceChildren(...parts);
  }

  // ── Moving and zooming ─────────────────────────────────────────────
  private dragged = false;

  private camera(): Camera {
    const id = this.current()?.id ?? '';
    let camera = this.cameras.get(id);
    if (!camera) {
      camera = { x: 0, y: 0, zoom: 1 };
      this.cameras.set(id, camera);
    }
    return camera;
  }

  private fit(mapId: string): void {
    const view = this.viewport?.getBoundingClientRect();
    if (!view || !this.size || view.width === 0) return;
    const zoom = Math.min(view.width / this.size.width, view.height / this.size.height) * 0.96;
    this.cameras.set(mapId, { zoom, x: (view.width - this.size.width * zoom) / 2, y: (view.height - this.size.height * zoom) / 2 });
  }

  private apply(): void {
    if (!this.layer) return;
    const { x, y, zoom } = this.camera();
    this.layer.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    this.layer.style.setProperty('--wm-inverse', String(1 / zoom));
  }

  private zoomAt(factor: number, px: number, py: number): void {
    const camera = this.camera();
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * factor));
    const ratio = zoom / camera.zoom;
    camera.x = px - (px - camera.x) * ratio;
    camera.y = py - (py - camera.y) * ratio;
    camera.zoom = zoom;
    this.apply();
  }

  private zoomBy(factor: number): void {
    const view = this.viewport?.getBoundingClientRect();
    if (view) this.zoomAt(factor, view.width / 2, view.height / 2);
  }

  private centerOn(x: number, y: number): void {
    const view = this.viewport?.getBoundingClientRect();
    if (!view) return;
    const camera = this.camera();
    camera.x = view.width / 2 - x * camera.zoom;
    camera.y = view.height / 2 - y * camera.zoom;
    this.cameras.set(this.current()?.id ?? '', camera);
    this.apply();
  }

  private wire(viewport: HTMLElement): void {
    const pointers = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number } | null = null;
    let pinch: number | null = null;
    viewport.addEventListener('wheel', (event) => {
      event.preventDefault();
      const box = viewport.getBoundingClientRect();
      this.zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - box.left, event.clientY - box.top);
    }, { passive: false });
    viewport.addEventListener('pointerdown', (event) => {
      if ((event.target as Element).closest('.wm-zoom')) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      start = { x: event.clientX, y: event.clientY };
      this.dragged = false;
      pinch = null;
    });
    viewport.addEventListener('pointermove', (event) => {
      const last = pointers.get(event.pointerId);
      if (!last) return;
      const camera = this.camera();
      if (pointers.size === 1) {
        if (!this.dragged && start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) {
          this.dragged = true;
          viewport.setPointerCapture(event.pointerId);
          viewport.classList.add('is-dragging');
        }
        if (this.dragged) {
          camera.x += event.clientX - last.x;
          camera.y += event.clientY - last.y;
          this.apply();
        }
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const box = viewport.getBoundingClientRect();
        if (pinch !== null && pinch > 0) this.zoomAt(distance / pinch, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
        pinch = distance;
        this.dragged = true;
      }
    });
    const up = (event: PointerEvent): void => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) {
        viewport.classList.remove('is-dragging');
        // The click that ends a drag comes after this: it must still see the drag.
        window.setTimeout(() => { this.dragged = false; }, 0);
      }
    };
    viewport.addEventListener('pointerup', up);
    viewport.addEventListener('pointercancel', up);
    viewport.addEventListener('keydown', (event) => {
      const step = 60;
      const camera = this.camera();
      const moves: Record<string, () => void> = {
        ArrowLeft: () => { camera.x += step; }, ArrowRight: () => { camera.x -= step; },
        ArrowUp: () => { camera.y += step; }, ArrowDown: () => { camera.y -= step; },
        '+': () => this.zoomBy(1.25), '=': () => this.zoomBy(1.25), '-': () => this.zoomBy(0.8),
      };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      move();
      this.apply();
    });
  }
}
