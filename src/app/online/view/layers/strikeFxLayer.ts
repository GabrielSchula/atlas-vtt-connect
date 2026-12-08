/**
 * Fork (Era das Cinzas): a Strike's animation on the players' map: the very file Combat+ plays on the GM's map (a
 * JB2A video, `strike-fx`), laid as Combat+ lays a bolt (`boxOf`, shape "line"): from the attacker's centre towards
 * the target, as long as the distance between them, and as tall as the file was made for (its length in feet over its
 * picture's width-to-height ratio). It plays once from its start; a file not yet on the page is waited for a moment and
 * else left out. Shared with the web page.
 */
import type { ScenePoint } from '../../scene/sceneTypes';
import type { ViewSurface } from '../ViewSurface';
import type { ImageLookup, LayerFrame, OverlayLayer } from './layerTypes';

export interface StrikeFx {
  from: ScenePoint;
  to: ScenePoint;
  /** The animation file's fingerprint (one of the session's `fx-files`). */
  video: string;
  /** The length in feet the file was made for ("…_30ft_…"); null: the distance itself. */
  feet: number | null;
}

interface Playing extends StrikeFx {
  /** When it was asked for; it starts once its file is on the page. */
  asked: number;
  started: boolean;
  reported?: boolean;
  element: HTMLVideoElement | null;
}

/** How long a file not yet on the page is waited for. */
const WAIT_MS = 12_000;
/** The longest an animation plays, whatever the file says. */
const MAX_PLAY_MS = 8000;
const MAX_PLAYING = 6;

/** Diagnostics: told what happened to each animation (the page sends it to the GM's log). */
let reporter: ((text: string) => void) | null = null;
export function setStrikeFxReporter(report: ((text: string) => void) | null): void {
  reporter = report;
}

const isVideo = (value: unknown): value is HTMLVideoElement =>
  typeof value === 'object' && value !== null && 'currentTime' in value && 'play' in value && 'ended' in value;

export function createStrikeFxLayer(now: () => number, invalidate: () => void): OverlayLayer & { play(fx: StrikeFx): void } {
  const playing: Playing[] = [];
  const finish = (fx: Playing): void => {
    fx.element?.pause();
    const index = playing.indexOf(fx);
    if (index >= 0) playing.splice(index, 1);
  };
  return {
    play(fx: StrikeFx): void {
      reporter?.(`strike-fx ${fx.video.slice(0, 8)} received`);
      playing.push({ ...fx, asked: now(), started: false, element: null });
      while (playing.length > MAX_PLAYING) finish(playing[0]!);
      invalidate();
    },
    draw(surface: ViewSurface, frame: LayerFrame): void {
      const at = now();
      for (const fx of [...playing]) {
        if (!fx.started && !start(fx, frame.images)) {
          if (at - fx.asked > WAIT_MS) {
            const decoded = frame.images(fx.video);
            reporter?.(`strike-fx ${fx.video.slice(0, 8)} gave up: ${decoded ? `not a video (${Object.prototype.toString.call(decoded.image)})` : 'file not on the page'}`);
            finish(fx);
          }
          continue;
        }
        if (fx.started && !fx.reported) {
          fx.reported = true;
          reporter?.(`strike-fx ${fx.video.slice(0, 8)} playing after ${Math.round(at - fx.asked)} ms (${fx.element?.videoWidth}x${fx.element?.videoHeight})`);
        }
        const video = fx.element;
        if (!video || video.ended || at - fx.asked > MAX_PLAY_MS + WAIT_MS) {
          finish(fx);
          continue;
        }
        drawBolt(surface, frame, fx, video);
      }
    },
    animating: () => playing.length > 0,
  };
}

/** Starts an animation whose file is on the page: from its first frame, once. False while it is not there. */
function start(fx: Playing, images: ImageLookup): boolean {
  const decoded = images(fx.video);
  const video = decoded?.image;
  if (!decoded || !isVideo(video)) return false;
  fx.started = true;
  fx.element = video;
  video.loop = false;
  video.currentTime = 0;
  void video.play().catch(() => undefined);
  return true;
}

/** As Combat+'s `boxOf` lays a line: centred halfway along it, the distance long, the file's own length tall. */
function drawBolt(surface: ViewSurface, frame: LayerFrame, fx: Playing, video: HTMLVideoElement): void {
  const dx = fx.to.x - fx.from.x;
  const dy = fx.to.y - fx.from.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 1) || !(video.videoWidth > 0) || !(video.videoHeight > 0)) return;
  const unit = frame.scene.measurement.unitDistance > 0 ? frame.scene.measurement.unitDistance : 5;
  const pxPerFoot = frame.scene.map.cellSize / unit;
  const aspect = video.videoWidth / video.videoHeight;
  const madeFor = fx.feet ?? length / pxPerFoot;
  const height = (madeFor / aspect) * pxPerFoot;
  surface.push(fx.from.x + dx / 2, fx.from.y + dy / 2, Math.atan2(dy, dx), 1);
  surface.image(video, -length / 2, -height / 2, length, height, null);
  surface.pop();
}
