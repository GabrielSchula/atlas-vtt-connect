// online-client/rollArea.mts
/**
 * Fork: where the rolls show (the thrown dice, the result cards, the notices over the map). At the top of the map by
 * default; dragged by a roll's header or card, they show where they were left, kept in the browser. A double-click on
 * one puts them back at the top.
 */
const STORAGE_KEY = 'atlas-connect:roll-area:v1';
const HANDLES = '.dice-throw-header, .dice-card';
const DRAG_START = 5;

interface Spot { x: number; y: number }

const isSpot = (value: unknown): value is Spot => typeof value === 'object' && value !== null
  && Number.isFinite((value as Spot).x) && Number.isFinite((value as Spot).y);
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export class RollArea {
  private spot: Spot | null = null;
  private readonly listeners = new AbortController();

  constructor(private readonly stack: HTMLElement, private readonly table: HTMLElement, private readonly storage: () => Storage | null) {
    try {
      const raw: unknown = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? 'null');
      if (isSpot(raw)) this.spot = { x: clamp01(raw.x), y: clamp01(raw.y) };
    } catch {
      this.spot = null;
    }
    this.apply();
    const { signal } = this.listeners;
    stack.addEventListener('pointerdown', (event) => this.press(event), { signal });
    stack.addEventListener('dblclick', (event) => {
      if (!(event.target instanceof Element) || !event.target.closest(HANDLES)) return;
      event.preventDefault();
      event.stopPropagation();
      this.spot = null;
      this.apply();
      this.save();
    }, { capture: true, signal });
  }

  dispose(): void {
    this.listeners.abort();
  }

  private press(down: PointerEvent): void {
    if (down.button !== 0 || !(down.target instanceof Element)) return;
    const handle = down.target.closest(HANDLES);
    if (!handle || down.target.closest('button')) return;
    const view = this.stack.ownerDocument.defaultView ?? window;
    const box = this.stack.getBoundingClientRect();
    const table = this.table.getBoundingClientRect();
    // The stack is placed by its top middle.
    const grab = { x: down.clientX - (box.left + box.width / 2), y: down.clientY - box.top };
    let moved = false;
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      if (!moved && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_START) return;
      moved = true;
      event.preventDefault();
      this.stack.classList.add('is-moving');
      // Kept whole on the table: its middle at least half its width from either side.
      const half = Math.min(0.5, box.width / 2 / Math.max(1, table.width));
      const x = (event.clientX - grab.x - table.left) / Math.max(1, table.width);
      const y = (event.clientY - grab.y - table.top) / Math.max(1, table.height);
      this.spot = { x: Math.min(1 - half, Math.max(half, x)), y: Math.min(Math.max(0, 1 - box.height / Math.max(1, table.height)), clamp01(y)) };
      this.apply();
    };
    const up = (event: PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return;
      view.removeEventListener('pointermove', move, true);
      view.removeEventListener('pointerup', up, true);
      view.removeEventListener('pointercancel', up, true);
      this.stack.classList.remove('is-moving');
      if (!moved) return;
      this.save();
      // The click this drag ends in must not skip or close the roll under it.
      const swallow = (click: MouseEvent): void => { click.stopPropagation(); click.preventDefault(); };
      view.addEventListener('click', swallow, { capture: true, once: true });
      view.setTimeout(() => view.removeEventListener('click', swallow, true), 0);
    };
    view.addEventListener('pointermove', move, true);
    view.addEventListener('pointerup', up, true);
    view.addEventListener('pointercancel', up, true);
  }

  private apply(): void {
    this.stack.classList.toggle('is-placed', this.spot !== null);
    if (this.spot) {
      this.stack.style.setProperty('--roll-x', String(this.spot.x));
      this.stack.style.setProperty('--roll-y', String(this.spot.y));
    } else {
      this.stack.style.removeProperty('--roll-x');
      this.stack.style.removeProperty('--roll-y');
    }
  }

  private save(): void {
    try {
      if (this.spot) this.storage()?.setItem(STORAGE_KEY, JSON.stringify(this.spot));
      else this.storage()?.removeItem(STORAGE_KEY);
    } catch {
      // Private browsing: kept for this visit.
    }
  }
}
