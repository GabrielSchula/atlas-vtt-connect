// online-client/panelDock.mts
/**
 * The join page's panels (Ficha, Dice log, Menu, Note) where the player wants them: docked in the left or the right
 * column, several in one column split top to bottom (drag the line between them), floating over the map (moved by
 * its header, sized by its corner), the columns as wide as dragged. The three buttons in each panel's header put it
 * left, right or floating; dragging a header to the table's left or right edge docks it there, among the panels
 * already in that column. On a narrow screen every panel is the bottom sheet it always was. Kept in the browser
 * (`panelLayout.ts`). The panels' own views keep opening and closing them by their `hidden` attribute.
 */
import {
  clampFloat, clampWidth, dockPanel, floatPanel, panelsIn, parseLayout, setDockWidth, splitPanels,
  type DockSide, type PanelLayout, type PanelPlace,
} from '../src/app/online/page/panelLayout';
import { toolIconUrl, type ToolIconName } from '../src/app/online/page/toolIcons';
import { iconElement } from './icons.mts';

export interface DockPanel {
  id: string;
  element: HTMLElement;
  /** Its header: the handle it is dragged by, where its place buttons go (before its close button). */
  header: HTMLElement;
}

export interface PanelDockOptions {
  table: HTMLElement;
  panels: readonly DockPanel[];
  /** The column each panel starts in. */
  defaults: Readonly<Record<string, DockSide>>;
  storage: () => Storage | null;
}

const STORAGE_KEY = 'atlas-connect:panels:v1';
/** How near the table's edge (px) a dragged panel docks. */
const EDGE = 64;
const DRAG_START = 5;

const PLACES: ReadonlyArray<{ place: PanelPlace; label: string; icon: ToolIconName }> = [
  { place: 'left', label: 'Encaixar à esquerda', icon: 'panel-left' },
  { place: 'float', label: 'Deixar solto na tela', icon: 'picture-in-picture' },
  { place: 'right', label: 'Encaixar à direita', icon: 'panel-right' },
];

interface Entry extends DockPanel {
  split: HTMLElement;
  buttons: Map<PanelPlace, HTMLButtonElement>;
}

export class PanelDock {
  private layout: PanelLayout;
  private readonly entries = new Map<string, Entry>();
  private readonly docks: Record<DockSide, HTMLElement>;
  private readonly drop: HTMLElement;
  private readonly narrow: MediaQueryList | null;
  private readonly listeners = new AbortController();
  private readonly observer: MutationObserver;
  private readonly resizer: ResizeObserver | null;
  private topZ = 5;
  private saveTimer = 0;

  constructor(private readonly options: PanelDockOptions) {
    const { table } = options;
    const doc = table.ownerDocument;
    this.layout = this.load();
    this.narrow = doc.defaultView?.matchMedia?.('(max-width: 720px)') ?? null;
    this.docks = { left: this.dock('left'), right: this.dock('right') };
    this.drop = doc.createElement('div');
    this.drop.className = 'dock-drop';
    this.drop.hidden = true;
    table.append(this.drop);
    this.observer = new MutationObserver(() => this.refresh());
    this.resizer = typeof ResizeObserver === 'function' ? new ResizeObserver((records) => this.floatsResized(records)) : null;
    for (const panel of options.panels) this.add(panel);
    const { signal } = this.listeners;
    this.narrow?.addEventListener('change', () => this.apply(), { signal });
    doc.defaultView?.addEventListener('resize', () => this.apply(), { signal });
    this.apply();
  }

  dispose(): void {
    this.listeners.abort();
    this.observer.disconnect();
    this.resizer?.disconnect();
  }

  private dock(side: DockSide): HTMLElement {
    const doc = this.options.table.ownerDocument;
    const dock = doc.createElement('div');
    dock.className = `dock dock-${side}`;
    dock.hidden = true;
    const handle = doc.createElement('div');
    handle.className = 'dock-resize';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', 'Largura da coluna');
    this.dragging(handle, (start) => {
      const table = this.options.table.getBoundingClientRect();
      start.preventDefault();
      return {
        move: (event) => {
          const width = side === 'left' ? event.clientX - table.left : table.right - event.clientX;
          this.layout = setDockWidth(this.layout, side, width, table.width);
          this.apply();
        },
        end: () => this.save(),
      };
    }, 0);
    dock.append(handle);
    // Before the panels' old place, so a floating panel (later in the table) stays over the columns.
    this.options.table.insertBefore(dock, this.options.table.querySelector('.dice-log, .sheet-panel, .menu'));
    return dock;
  }

  private add(panel: DockPanel): void {
    const doc = this.options.table.ownerDocument;
    panel.element.classList.add('dock-panel');
    const group = doc.createElement('div');
    group.className = 'panel-place';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Posição do painel');
    const buttons = new Map<PanelPlace, HTMLButtonElement>();
    for (const { place, label, icon } of PLACES) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'icon-button panel-place-button';
      button.setAttribute('aria-label', label);
      button.dataset.label = label;
      button.append(iconElement(toolIconUrl(icon)));
      button.addEventListener('click', () => this.place(panel.id, place));
      buttons.set(place, button);
      group.append(button);
    }
    const close = panel.header.querySelector(':scope > button:last-child');
    panel.header.insertBefore(group, close);
    const split = doc.createElement('div');
    split.className = 'dock-split';
    split.setAttribute('role', 'separator');
    split.setAttribute('aria-label', 'Dividir a coluna');
    const entry: Entry = { ...panel, split, buttons };
    this.entries.set(panel.id, entry);
    this.observer.observe(panel.element, { attributes: true, attributeFilter: ['hidden'] });
    this.resizer?.observe(panel.element);
    panel.element.addEventListener('pointerdown', () => this.raise(entry), { capture: true, signal: this.listeners.signal });
    this.dragging(panel.header, (start) => this.headerDrag(entry, start));
    this.dragging(split, (start) => this.splitDrag(entry, start), 0);
  }

  /** Calls `begin` once a press on `handle` has moved `threshold` px; its `move` and `end` then follow the pointer. */
  private dragging(handle: HTMLElement, begin: (start: PointerEvent) => { move(event: PointerEvent): void; end(event: PointerEvent): void } | null, threshold = DRAG_START): void {
    const { signal } = this.listeners;
    handle.addEventListener('pointerdown', (down) => {
      if (down.button !== 0 || this.isNarrow()) return;
      const control = down.target instanceof Element ? down.target.closest('button, input, select, textarea, a') : null;
      if (control && handle.contains(control)) return;
      let drag: ReturnType<typeof begin> | undefined;
      const view = handle.ownerDocument.defaultView ?? window;
      const move = (event: PointerEvent): void => {
        if (event.pointerId !== down.pointerId) return;
        if (drag === undefined) {
          if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < threshold) return;
          drag = begin(down);
          if (!drag) return stop();
        }
        event.preventDefault();
        drag?.move(event);
      };
      const up = (event: PointerEvent): void => {
        if (event.pointerId !== down.pointerId) return;
        stop();
        if (drag) {
          drag.end(event);
          // The click this press ends in must not press a button under it.
          const swallow = (click: MouseEvent): void => { click.stopPropagation(); click.preventDefault(); };
          view.addEventListener('click', swallow, { capture: true, once: true });
          view.setTimeout(() => view.removeEventListener('click', swallow, true), 0);
        }
      };
      const stop = (): void => {
        view.removeEventListener('pointermove', move, true);
        view.removeEventListener('pointerup', up, true);
        view.removeEventListener('pointercancel', up, true);
      };
      view.addEventListener('pointermove', move, true);
      view.addEventListener('pointerup', up, true);
      view.addEventListener('pointercancel', up, true);
    }, { signal });
  }

  private headerDrag(entry: Entry, start: PointerEvent): { move(event: PointerEvent): void; end(event: PointerEvent): void } {
    const table = this.options.table.getBoundingClientRect();
    const rect = entry.element.getBoundingClientRect();
    const state = this.layout.panels[entry.id]!;
    // A docked panel comes out as wide as it was, at most as tall as its last floating height.
    const height = state.place === 'float' ? rect.height : Math.min(rect.height, Math.max(220, state.float.h));
    const grab = { x: start.clientX - rect.left, y: Math.min(start.clientY - rect.top, 24) };
    let rectNow = { x: rect.left - table.left, y: rect.top - table.top, w: rect.width, h: height };
    this.layout = floatPanel(this.layout, entry.id, rectNow);
    this.apply();
    entry.element.classList.add('is-dragging');
    let zone: DockSide | null = null;
    return {
      move: (event) => {
        rectNow = { ...rectNow, x: event.clientX - table.left - grab.x, y: event.clientY - table.top - grab.y };
        const at = clampFloat(rectNow, table);
        entry.element.style.left = `${at.x}px`;
        entry.element.style.top = `${at.y}px`;
        const x = event.clientX - table.left;
        zone = x < EDGE ? 'left' : x > table.width - EDGE ? 'right' : null;
        this.drop.hidden = zone === null;
        if (zone) {
          this.drop.dataset.side = zone;
          this.drop.style.width = `${this.layout.widths[zone]}px`;
        }
      },
      end: (event) => {
        entry.element.classList.remove('is-dragging');
        this.drop.hidden = true;
        if (zone) {
          // Among the column's shown panels, above the first whose middle is under the pointer.
          const shown = panelsIn(this.layout, zone).filter((id) => id !== entry.id && !this.entries.get(id)?.element.hidden);
          const index = shown.filter((id) => {
            const r = this.entries.get(id)!.element.getBoundingClientRect();
            return r.top + r.height / 2 < event.clientY;
          }).length;
          const all = panelsIn(this.layout, zone).filter((id) => id !== entry.id);
          const before = shown[index];
          this.layout = dockPanel(this.layout, entry.id, zone, before === undefined ? all.length : all.indexOf(before));
        } else {
          this.layout = floatPanel(this.layout, entry.id, clampFloat(rectNow, table));
        }
        this.apply();
        this.save();
      },
    };
  }

  private splitDrag(entry: Entry, start: PointerEvent): { move(event: PointerEvent): void; end(event: PointerEvent): void } | null {
    const state = this.layout.panels[entry.id]!;
    if (state.place === 'float') return null;
    const shown = panelsIn(this.layout, state.place).filter((id) => !this.entries.get(id)?.element.hidden);
    const above = shown[shown.indexOf(entry.id) - 1];
    if (!above) return null;
    const a = this.entries.get(above)!.element.getBoundingClientRect();
    const b = entry.element.getBoundingClientRect();
    start.preventDefault();
    return {
      move: (event) => {
        const delta = event.clientY - start.clientY;
        const heights = { above: Math.max(60, a.height + delta), below: Math.max(60, b.height - delta) };
        this.layout = splitPanels(this.layout, above, entry.id, heights);
        this.apply();
      },
      end: () => this.save(),
    };
  }

  private place(id: string, place: PanelPlace): void {
    const state = this.layout.panels[id];
    if (!state) return;
    if (place === 'float') {
      const table = this.options.table.getBoundingClientRect();
      this.layout = floatPanel(this.layout, id, clampFloat(state.float, table));
    } else if (state.place !== place) {
      this.layout = dockPanel(this.layout, id, place);
    }
    this.apply();
    this.save();
    const entry = this.entries.get(id);
    if (entry) this.raise(entry);
  }

  private raise(entry: Entry): void {
    if (this.layout.panels[entry.id]?.place !== 'float') return;
    entry.element.style.zIndex = String(++this.topZ);
  }

  private isNarrow(): boolean {
    return this.narrow?.matches === true;
  }

  /** Puts every panel where the layout says (moving one only when it is not there already: a move takes its focus). */
  private apply(): void {
    const { table } = this.options;
    if (this.isNarrow()) {
      for (const entry of this.entries.values()) {
        if (entry.element.parentElement !== table) table.append(entry.element);
        entry.split.remove();
        entry.element.classList.remove('is-docked', 'is-floating');
        entry.element.removeAttribute('style');
      }
      this.docks.left.hidden = true;
      this.docks.right.hidden = true;
      table.style.removeProperty('--dock-left');
      table.style.removeProperty('--dock-right');
      return;
    }
    const bar = table.querySelector<HTMLElement>('.top-bar');
    const tableRect = table.getBoundingClientRect();
    if (bar) table.style.setProperty('--dock-top', `${Math.max(0, Math.round(bar.getBoundingClientRect().bottom - tableRect.top + 8))}px`);
    for (const side of ['left', 'right'] as const) {
      const dock = this.docks[side];
      const ids = panelsIn(this.layout, side);
      const wanted = ids.flatMap((id) => {
        const entry = this.entries.get(id)!;
        return [entry.split, entry.element];
      });
      const now = Array.from(dock.children).filter((child) => !child.classList.contains('dock-resize'));
      if (now.length !== wanted.length || now.some((child, index) => child !== wanted[index])) dock.append(...wanted);
      const width = clampWidth(this.layout.widths[side], tableRect.width || Infinity);
      dock.style.setProperty('--dock-width', `${width}px`);
      for (const id of ids) {
        const entry = this.entries.get(id)!;
        entry.element.classList.add('is-docked');
        entry.element.classList.remove('is-floating');
        entry.element.removeAttribute('style');
        entry.element.style.flexGrow = String(this.layout.panels[id]!.grow);
      }
    }
    for (const [id, state] of Object.entries(this.layout.panels)) {
      if (state.place !== 'float') continue;
      const entry = this.entries.get(id);
      if (!entry) continue;
      entry.split.remove();
      if (entry.element.parentElement !== table) table.append(entry.element);
      entry.element.classList.add('is-floating');
      entry.element.classList.remove('is-docked');
      const rect = clampFloat(state.float, tableRect.width ? tableRect : { width: 1280, height: 800 });
      const z = entry.element.style.zIndex;
      entry.element.style.cssText = `left: ${rect.x}px; top: ${rect.y}px; width: ${rect.w}px; height: ${rect.h}px;${z ? ` z-index: ${z};` : ''}`;
    }
    this.refresh();
  }

  /** What shows: a column while a panel in it is open, a split above each open panel under another open one. */
  private refresh(): void {
    if (this.isNarrow()) return;
    const { table } = this.options;
    for (const side of ['left', 'right'] as const) {
      let open = 0;
      for (const id of panelsIn(this.layout, side)) {
        const entry = this.entries.get(id)!;
        entry.split.hidden = entry.element.hidden || open === 0;
        if (!entry.element.hidden) open += 1;
      }
      const dock = this.docks[side];
      dock.hidden = open === 0;
      table.style.setProperty(`--dock-${side}`, open === 0 ? '0px' : dock.style.getPropertyValue('--dock-width'));
    }
    for (const entry of this.entries.values()) {
      const place = this.layout.panels[entry.id]?.place;
      for (const [option, button] of entry.buttons) button.setAttribute('aria-pressed', String(option === place));
    }
  }

  private floatsResized(records: readonly ResizeObserverEntry[]): void {
    let changed = false;
    for (const record of records) {
      const entry = [...this.entries.values()].find((candidate) => candidate.element === record.target);
      const state = entry ? this.layout.panels[entry.id] : undefined;
      if (!entry || state?.place !== 'float' || entry.element.classList.contains('is-dragging')) continue;
      const w = entry.element.offsetWidth;
      const h = entry.element.offsetHeight;
      if (w === 0 || h === 0 || (Math.abs(w - state.float.w) < 2 && Math.abs(h - state.float.h) < 2)) continue;
      this.layout = floatPanel(this.layout, entry.id, { ...state.float, w, h });
      changed = true;
    }
    if (changed) {
      const view = this.options.table.ownerDocument.defaultView ?? window;
      view.clearTimeout(this.saveTimer);
      this.saveTimer = view.setTimeout(() => this.save(), 400);
    }
  }

  private load(): PanelLayout {
    let raw: unknown = null;
    try {
      const text = this.options.storage()?.getItem(STORAGE_KEY);
      raw = text ? JSON.parse(text) : null;
    } catch {
      raw = null;
    }
    return parseLayout(raw, this.options.defaults);
  }

  private save(): void {
    try {
      this.options.storage()?.setItem(STORAGE_KEY, JSON.stringify(this.layout));
    } catch {
      // Private browsing: the layout lasts this visit.
    }
  }
}
