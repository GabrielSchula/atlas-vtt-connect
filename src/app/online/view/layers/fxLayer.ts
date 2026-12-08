/**
 * Fork (Era das Cinzas): Combat+'s animations on the players' map, the very files Combat+ plays on the GM's (JB2A's
 * videos, `fx-state`): monsters' and players' Strikes, spells, auras, lasting areas. Each effect comes as the box
 * Combat+ lays it in (centre, size, turn, in map coordinates); one that plays once starts from its beginning when it
 * first comes and is not played again, one that lasts loops while it is sent. Drawn among the tokens, under the fog
 * and the darkness, so nothing outside what the player's tokens see shows through (the GM sends only effects some
 * part of which they see now: `FxHost`). Shared with the web page.
 */
import type { FxEffect } from '../../protocol';
import type { ViewSurface } from '../ViewSurface';
import type { ImageLookup, LayerFrame, PlayerLayer } from './layerTypes';

interface Shown {
  effect: FxEffect;
  /** When it began (page clock): when it came, less its age when sent. */
  began: number;
  element: HTMLVideoElement | null;
  /** A once-only effect that has played to its end, or whose file never came. */
  done: boolean;
}

/** How long a file not yet on the page is waited for before a once-only effect is given up. */
const WAIT_MS = 12_000;

const isVideo = (value: unknown): value is HTMLVideoElement =>
  typeof value === 'object' && value !== null && 'currentTime' in value && 'play' in value && 'ended' in value;

export interface FxLayer extends PlayerLayer {
  /** The effects Combat+ draws on the scene now (`fx-state`); those gone stop. */
  setState(sceneId: string, effects: readonly FxEffect[]): void;
}

export function createFxLayer(now: () => number, invalidate: () => void): FxLayer {
  let sceneId: string | null = null;
  const shown = new Map<string, Shown>();
  const stop = (item: Shown): void => {
    if (item.element && !item.element.paused) item.element.pause();
  };
  return {
    setState(scene: string, effects: readonly FxEffect[]): void {
      if (scene !== sceneId) {
        for (const item of shown.values()) stop(item);
        shown.clear();
        sceneId = scene;
      }
      const keep = new Set(effects.map((effect) => effect.id));
      for (const [id, item] of shown) {
        if (keep.has(id)) continue;
        stop(item);
        shown.delete(id);
      }
      const at = now();
      for (const effect of effects) {
        const item = shown.get(effect.id);
        if (item) item.effect = effect;
        else shown.set(effect.id, { effect, began: at - effect.age, element: null, done: false });
      }
      invalidate();
    },
    draw(surface: ViewSurface, frame: LayerFrame): void {
      if (frame.scene.sceneId !== sceneId) return;
      const at = now();
      for (const item of shown.values()) {
        if (item.done) continue;
        if (!item.element && !start(item, frame.images, at)) {
          if (!item.effect.loop && at - item.began > WAIT_MS) item.done = true;
          continue;
        }
        const video = item.element;
        if (!video) continue;
        if (!item.effect.loop && video.ended) {
          item.done = true;
          continue;
        }
        const { cx, cy, w, h, rot, alpha } = item.effect;
        surface.push(cx, cy, rot, 1);
        surface.image(video, -w / 2, -h / 2, w, h, null, alpha !== undefined && alpha < 1 ? { alpha } : undefined);
        surface.pop();
      }
    },
    animating: () => [...shown.values()].some((item) => !item.done),
    dispose: () => {
      for (const item of shown.values()) stop(item);
      shown.clear();
    },
  };
}

/** Starts an effect whose file is on the page: a once-only one from its beginning, a lasting one looping. */
function start(item: Shown, images: ImageLookup, at: number): boolean {
  const decoded = images(item.effect.video);
  const video = decoded?.image;
  if (!decoded || !isVideo(video)) return false;
  item.element = video;
  video.loop = item.effect.loop;
  // A once-only effect plays from its start, even when it came late; a lasting one picks up where Combat+'s is.
  const offset = item.effect.loop && Number.isFinite(video.duration) && video.duration > 0 ? ((at - item.began) / 1000) % video.duration : 0;
  video.currentTime = offset;
  void video.play().catch(() => undefined);
  return true;
}
