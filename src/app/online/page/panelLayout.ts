/**
 * Where the join page's panels (Ficha, Dice log, Menu, Note) sit: docked in the left or right column, several sharing
 * one column split top to bottom, or floating over the map. Plain data, kept in the browser between visits; the page
 * (`online-client/panelDock.mts`) draws it.
 */

export type PanelPlace = 'left' | 'right' | 'float';
export type DockSide = Exclude<PanelPlace, 'float'>;

export interface FloatRect { x: number; y: number; w: number; h: number }

export interface PanelState {
  place: PanelPlace;
  /** Its place from the top among the column's panels. */
  order: number;
  /** Its share of the column's height, against the other panels shown there. */
  grow: number;
  /** Where it floats, in CSS pixels of the table. */
  float: FloatRect;
}

export interface PanelLayout {
  v: 1;
  panels: Record<string, PanelState>;
  widths: Record<DockSide, number>;
}

export const DOCK_WIDTH = { min: 240, max: 720, initial: 360 } as const;
export const FLOAT_MIN = { w: 240, h: 160 } as const;
export const GROW_MIN = 0.15;

/** The page's panels and the column each starts in. */
export function defaultLayout(defaults: Readonly<Record<string, DockSide>>): PanelLayout {
  const panels: Record<string, PanelState> = {};
  let order = 0;
  for (const [id, side] of Object.entries(defaults)) {
    panels[id] = { place: side, order: order++, grow: 1, float: { x: 80 + order * 24, y: 96 + order * 24, w: DOCK_WIDTH.initial, h: 480 } };
  }
  return { v: 1, panels, widths: { left: DOCK_WIDTH.initial, right: DOCK_WIDTH.initial } };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** A column's width within its limits, and never more than 60% of the table. */
export function clampWidth(width: number, tableWidth = Infinity): number {
  return Math.round(clamp(width, DOCK_WIDTH.min, Math.max(DOCK_WIDTH.min, Math.min(DOCK_WIDTH.max, tableWidth * 0.6))));
}

/** A floating panel kept on the table: at least its header can always be grabbed. */
export function clampFloat(rect: FloatRect, table: { width: number; height: number }): FloatRect {
  const w = Math.round(clamp(rect.w, FLOAT_MIN.w, Math.max(FLOAT_MIN.w, table.width - 16)));
  const h = Math.round(clamp(rect.h, FLOAT_MIN.h, Math.max(FLOAT_MIN.h, table.height - 16)));
  const x = Math.round(clamp(rect.x, 48 - w, Math.max(0, table.width - 48)));
  const y = Math.round(clamp(rect.y, 0, Math.max(0, table.height - 40)));
  return { x, y, w, h };
}

/** A saved layout, as far as it is well-formed, over the defaults (a panel added since keeps its default). */
export function parseLayout(raw: unknown, defaults: Readonly<Record<string, DockSide>>): PanelLayout {
  const layout = defaultLayout(defaults);
  if (typeof raw !== 'object' || raw === null || (raw as { v?: unknown }).v !== 1) return layout;
  const saved = raw as { panels?: unknown; widths?: unknown };
  if (typeof saved.widths === 'object' && saved.widths !== null) {
    for (const side of ['left', 'right'] as const) {
      const width = (saved.widths as Record<string, unknown>)[side];
      if (isNumber(width)) layout.widths[side] = clampWidth(width);
    }
  }
  if (typeof saved.panels !== 'object' || saved.panels === null) return layout;
  for (const id of Object.keys(layout.panels)) {
    const value = (saved.panels as Record<string, unknown>)[id];
    if (typeof value !== 'object' || value === null) continue;
    const state = value as Record<string, unknown>;
    const current = layout.panels[id]!;
    if (state.place === 'left' || state.place === 'right' || state.place === 'float') current.place = state.place;
    if (isNumber(state.order)) current.order = state.order;
    if (isNumber(state.grow)) current.grow = clamp(state.grow, GROW_MIN, 20);
    const float = state.float as Record<string, unknown> | undefined;
    if (float && isNumber(float.x) && isNumber(float.y) && isNumber(float.w) && isNumber(float.h)) {
      current.float = { x: float.x, y: float.y, w: Math.max(FLOAT_MIN.w, float.w), h: Math.max(FLOAT_MIN.h, float.h) };
    }
  }
  return layout;
}

/** The panels of a column, top to bottom. */
export function panelsIn(layout: PanelLayout, side: DockSide): string[] {
  return Object.entries(layout.panels).filter(([, state]) => state.place === side).sort((a, b) => a[1].order - b[1].order).map(([id]) => id);
}

/** Puts `id` in the `side` column at `index` among its panels (the end by default). */
export function dockPanel(layout: PanelLayout, id: string, side: DockSide, index?: number): PanelLayout {
  const panel = layout.panels[id];
  if (!panel) return layout;
  const others = panelsIn(layout, side).filter((other) => other !== id);
  const at = index === undefined ? others.length : clamp(Math.round(index), 0, others.length);
  others.splice(at, 0, id);
  const panels = { ...layout.panels, [id]: { ...panel, place: side } };
  others.forEach((other, order) => { panels[other] = { ...panels[other]!, order }; });
  return { ...layout, panels };
}

/** Lets `id` float at `rect`. */
export function floatPanel(layout: PanelLayout, id: string, rect: FloatRect): PanelLayout {
  const panel = layout.panels[id];
  if (!panel) return layout;
  return { ...layout, panels: { ...layout.panels, [id]: { ...panel, place: 'float', float: rect } } };
}

/** The split between `above` and `below` moved: their shares as their new heights say. */
export function splitPanels(layout: PanelLayout, above: string, below: string, heights: { above: number; below: number }): PanelLayout {
  const a = layout.panels[above];
  const b = layout.panels[below];
  if (!a || !b) return layout;
  const total = a.grow + b.grow;
  const sum = Math.max(1, heights.above + heights.below);
  const growA = clamp((heights.above / sum) * total, GROW_MIN, total - GROW_MIN);
  return { ...layout, panels: { ...layout.panels, [above]: { ...a, grow: growA }, [below]: { ...b, grow: total - growA } } };
}

export function setDockWidth(layout: PanelLayout, side: DockSide, width: number, tableWidth?: number): PanelLayout {
  return { ...layout, widths: { ...layout.widths, [side]: clampWidth(width, tableWidth) } };
}
