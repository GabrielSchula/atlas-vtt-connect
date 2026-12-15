// online-client/worldMapPage.mts
/**
 * Fork (Era das Cinzas): the player's Mapa page, as Atlas Online's: the campaign's world map, to move and zoom freely,
 * with the pins the GM lets players see. A pin that leads to another map (the region, the city) opens it, and the path
 * back is kept at the top; a readable note pin opens its note beside the map. Beside the map, the list of the places of
 * the map shown, with a search. Only what the GM's Atlas sent: maps and pins by alias, images by fingerprint.
 */
import type { PinNote } from '../src/app/online/tools/pinNotes';
import type { WorldMapView, WorldMaps, WorldPin } from '../src/app/online/tools/worldMaps';
import { DEFAULT_PIN_ICON, PIN_ICON_PATHS, PIN_ICON_TONES } from '../src/app/online/view/pinIcons';
import { renderNoteMarkdown } from './noteMarkdown.mts';

export interface WorldMapPageOptions {
  root: HTMLElement;
  /** The picture of an image, by fingerprint, once it has arrived; null until then. */
  imageUrl(assetId: string): string | null;
  /** Asks the GM for the world maps; false while there is no session. */
  request(): boolean;
  /** Asks the GM for a note pin's note; false while there is no session. */
  openNote(mapId: string, pinId: string): boolean;
}

interface Camera { x: number; y: number; zoom: number }

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 6;
const SVG = 'http://www.w3.org/2000/svg';
const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export class WorldMapPage {
  private maps: WorldMapView[] = [];
  private received = false;
  /** The maps opened from the world map down to the one shown. */
  private trail: string[] = [];
  private readonly cameras = new Map<string, Camera>();
  private query = '';
  private note: { mapId: string; pinId: string; title: string; note: PinNote | null; loading: boolean } | null = null;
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

  /** The page shown or left: shown, it asks the GM for the maps afresh (the GM may have moved a pin). */
  show(open: boolean): void {
    this.open = open;
    if (!open) return;
    this.options.request();
    this.render();
  }

  receive(maps: WorldMaps): void {
    this.received = true;
    this.maps = maps.maps;
    const known = new Set(this.maps.map((map) => map.id));
    this.trail = this.trail.filter((id) => known.has(id));
    if (this.trail.length === 0 && this.maps[0]) this.trail = [this.maps[0].id];
    if (this.note && !this.pinOf(this.note.mapId, this.note.pinId)) this.note = null;
    if (this.open) this.render();
  }

  receiveNote(answer: { mapId: string; pinId: string; note: PinNote | null }): void {
    if (!this.note || this.note.mapId !== answer.mapId || this.note.pinId !== answer.pinId) return;
    this.note = { ...this.note, note: answer.note, loading: false };
    if (this.open) this.renderNote();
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
    this.trail = at >= 0 ? this.trail.slice(0, at + 1) : [...this.trail, mapId];
    this.note = null;
    this.query = '';
    this.render();
  }

  private render(): void {
    const { root } = this.options;
    const map = this.current();
    if (!map) {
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

    // The map: moved by dragging, zoomed with the wheel, two fingers or the buttons.
    const viewport = this.el('div', 'wm-view');
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'application');
    viewport.setAttribute('aria-label', `Mapa: ${map.title}`);
    const layer = this.el('div', 'wm-layer');
    const url = map.asset ? this.options.imageUrl(map.asset) : null;
    this.shownUrl = url;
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
    this.size = null;
    this.wire(viewport);

    // The places of this map, with a search.
    const side = this.el('aside', 'wm-side');
    const search = this.el('input', 'pp-search wm-search');
    search.type = 'search';
    search.placeholder = 'Buscar local…';
    search.setAttribute('aria-label', 'Buscar local');
    search.value = this.query;
    const list = this.el('div', 'wm-list');
    const fill = (): void => {
      this.query = search.value;
      const words = plain(search.value).split(/\s+/).filter(Boolean);
      const shown = map.pins.filter((pin) => words.every((word) => plain(pin.title).includes(word)));
      const sorted = [...shown].sort((a, b) => (a.kind === b.kind ? a.title.localeCompare(b.title, 'pt-BR') : a.kind === 'map' ? -1 : 1));
      list.replaceChildren(...sorted.map((pin) => {
        const item = this.el('button', `wm-item is-${pin.kind}`);
        item.type = 'button';
        item.append(this.marker(pin), this.el('span', 'wm-item-title', pin.title), this.el('span', 'wm-item-kind', pin.kind === 'map' ? 'Abrir mapa ›' : 'Nota'));
        item.addEventListener('click', () => this.activate(map, pin, true));
        return item;
      }));
      if (sorted.length === 0) list.append(this.el('p', 'wm-empty', map.pins.length === 0 ? 'Nenhum local marcado para os jogadores.' : 'Nenhum local encontrado.'));
    };
    search.addEventListener('input', fill);
    fill();
    const noteBox = this.el('div', 'wm-note');
    noteBox.hidden = true;
    side.append(this.el('h3', 'pp-label'), search, list, noteBox);
    side.firstElementChild!.append(this.el('span', '', 'Locais'));

    const body = this.el('div', 'wm-body');
    body.append(viewport, side);
    root.replaceChildren(head, body);
    this.renderNote();
    if (this.image?.complete && this.image.naturalWidth > 0) this.image.dispatchEvent(new Event('load'));
    if (typing) search.focus({ preventScroll: true });
  }

  /** A pin's marker: Atlas's icon on a coloured drop, or its number or letter; a map's pin wears a gold ring. */
  private marker(pin: WorldPin): HTMLElement {
    const box = this.el('span', `wm-marker is-${pin.kind}`);
    const icon = pin.icon && pin.icon in PIN_ICON_PATHS ? pin.icon as keyof typeof PIN_ICON_PATHS : null;
    if (!icon && pin.label) {
      box.append(this.el('span', 'wm-marker-label', pin.label));
      return box;
    }
    const id = icon ?? DEFAULT_PIN_ICON;
    box.style.setProperty('--wm-tone', PIN_ICON_TONES[id]?.dark ?? '#c9a45c');
    const svg = this.doc.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 512 512');
    svg.setAttribute('aria-hidden', 'true');
    const path = this.doc.createElementNS(SVG, 'path');
    path.setAttribute('d', PIN_ICON_PATHS[id]);
    svg.append(path);
    box.append(svg);
    return box;
  }

  private pinElement(map: WorldMapView, pin: WorldPin): HTMLElement {
    const button = this.el('button', `wm-pin is-${pin.kind}`);
    button.type = 'button';
    button.style.left = `${pin.x}px`;
    button.style.top = `${pin.y}px`;
    button.dataset.pin = pin.id;
    button.setAttribute('aria-label', pin.kind === 'map' ? `${pin.title}: abrir mapa` : `${pin.title}: abrir nota`);
    button.append(this.marker(pin), this.el('span', 'wm-pin-name', pin.title));
    // A click, not the end of a drag.
    button.addEventListener('click', (event) => {
      if (this.dragged) {
        event.preventDefault();
        return;
      }
      this.activate(map, pin, false);
    });
    return button;
  }

  private activate(map: WorldMapView, pin: WorldPin, center: boolean): void {
    if (pin.kind === 'map' && pin.to) {
      this.go(pin.to);
      return;
    }
    if (center) this.centerOn(pin);
    this.note = { mapId: map.id, pinId: pin.id, title: pin.title, note: null, loading: true };
    if (!this.options.openNote(map.id, pin.id)) this.note.loading = false;
    this.renderNote();
  }

  private renderNote(): void {
    const box = this.options.root.querySelector<HTMLElement>('.wm-note');
    if (!box) return;
    for (const pinButton of this.options.root.querySelectorAll<HTMLElement>('.wm-pin')) {
      pinButton.classList.toggle('is-open', this.note?.mapId === this.current()?.id && pinButton.dataset.pin === this.note?.pinId);
    }
    if (!this.note) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.hidden = false;
    const head = this.el('div', 'wm-note-head');
    head.append(this.el('h3', 'wm-note-title', this.note.note?.title ?? this.note.title));
    const close = this.el('button', 'wm-note-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fechar nota');
    close.addEventListener('click', () => { this.note = null; this.renderNote(); });
    head.append(close);
    const body = this.el('div', 'wm-note-body');
    if (this.note.loading) body.append(this.el('p', 'note-status', 'Abrindo…'));
    else if (!this.note.note) body.append(this.el('p', 'note-status', 'Esta nota não pôde ser aberta.'));
    else {
      renderNoteMarkdown(this.note.note.body, body);
      if (this.note.note.cut) body.append(this.el('p', 'note-status', 'O resto desta nota é longo demais para mostrar aqui.'));
    }
    box.replaceChildren(head, body);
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

  private centerOn(pin: WorldPin): void {
    const view = this.viewport?.getBoundingClientRect();
    if (!view) return;
    const camera = this.camera();
    camera.x = view.width / 2 - pin.x * camera.zoom;
    camera.y = view.height / 2 - pin.y * camera.zoom;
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
