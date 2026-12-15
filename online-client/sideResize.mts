// online-client/sideResize.mts
/**
 * Fork (GabrielSchula): the player's pages' side column, made as wide as the player drags its edge (or moves it with
 * the arrow keys on it; a double click puts it back). Its width is kept on this device (browser storage, if any).
 */
export function resizableSide(page: HTMLElement, side: HTMLElement, handle: HTMLElement,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null, key: string): void {
  const KEY = key;
  const clampWidth = (px: number): number => Math.round(Math.max(260, Math.min(px, Math.max(320, window.innerWidth * 0.6))));
  const apply = (px: number): void => {
    const width = clampWidth(px);
    page.style.setProperty('--pp-side-w', `${width}px`);
    handle.setAttribute('aria-valuenow', String(width));
  };
  const save = (): void => {
    try { storage?.setItem(KEY, String(Math.round(side.getBoundingClientRect().width))); } catch { /* storage off */ }
  };
  try {
    const kept = Number(storage?.getItem(KEY) ?? '');
    if (Number.isFinite(kept) && kept > 0) apply(kept);
  } catch { /* storage off */ }
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    page.classList.add('is-resizing');
    const left = page.getBoundingClientRect().left;
    const move = (moved: PointerEvent): void => apply(moved.clientX - left);
    const end = (): void => {
      handle.removeEventListener('pointermove', move);
      page.classList.remove('is-resizing');
      save();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end, { once: true });
    handle.addEventListener('pointercancel', end, { once: true });
  });
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    apply(side.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 24 : -24));
    save();
  });
  handle.addEventListener('dblclick', () => {
    page.style.removeProperty('--pp-side-w');
    try { storage?.removeItem(KEY); } catch { /* storage off */ }
  });
}
