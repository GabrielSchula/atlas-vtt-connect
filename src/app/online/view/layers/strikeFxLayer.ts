/**
 * Fork (Era das Cinzas): a Strike's animation on the players' map, as Combat+ plays one on the GM's (`strike-fx`). A
 * melee Golpe sweeps three blades across the target; a ranged one flies a bolt from the attacker to the target. Both
 * end in a flash on the target. Drawn over the scene; nothing stays once it has played. Shared with the web page.
 */
import type { ScenePoint } from '../../scene/sceneTypes';
import type { ViewSurface } from '../ViewSurface';
import type { OverlayLayer } from './layerTypes';

export interface StrikeFx {
  from: ScenePoint;
  to: ScenePoint;
  kind: 'melee' | 'ranged';
  /** The target's size in world units (its diameter), so the blades fit it. */
  size: number;
}

interface Playing extends StrikeFx {
  started: number;
  /** Milliseconds the bolt flies (ranged), then the impact. */
  flight: number;
}

const SLASH_MS = 520;
const IMPACT_MS = 380;
const MAX_PLAYING = 8;
const STEEL = '#f4f1e8';
const EDGE = '#ffd27a';
const BOLT = '#ffe7b0';

const ease = (t: number): number => 1 - (1 - t) ** 3;
const clamp = (t: number): number => Math.max(0, Math.min(1, t));

export function createStrikeFxLayer(now: () => number, invalidate: () => void): OverlayLayer & { play(fx: StrikeFx): void } {
  const playing: Playing[] = [];
  const done = (fx: Playing, at: number): boolean => at - fx.started > fx.flight + (fx.kind === 'melee' ? SLASH_MS : 0) + IMPACT_MS;
  return {
    play(fx: StrikeFx): void {
      const length = Math.hypot(fx.to.x - fx.from.x, fx.to.y - fx.from.y);
      const flight = fx.kind === 'ranged' ? Math.max(220, Math.min(700, length * 0.9)) : 0;
      playing.push({ ...fx, started: now(), flight });
      if (playing.length > MAX_PLAYING) playing.shift();
      invalidate();
    },
    draw(surface: ViewSurface): void {
      const at = now();
      for (let i = playing.length - 1; i >= 0; i--) if (done(playing[i]!, at)) playing.splice(i, 1);
      for (const fx of playing) {
        const t = at - fx.started;
        if (fx.kind === 'ranged') drawBolt(surface, fx, t);
        else drawSlash(surface, fx, t);
        const impactAt = fx.flight + (fx.kind === 'melee' ? SLASH_MS * 0.55 : 0);
        if (t >= impactAt) drawImpact(surface, fx, clamp((t - impactAt) / IMPACT_MS));
      }
    },
    animating: () => playing.length > 0,
  };
}

/** Three blades slashing across the target one after another: bright curved cuts through its middle that thin as they fade. */
function drawSlash(surface: ViewSurface, fx: Playing, t: number): void {
  const reach = Math.max(fx.size * 0.75, 24);
  const facing = Math.atan2(fx.to.y - fx.from.y, fx.to.x - fx.from.x);
  const angles = [facing + Math.PI / 2 - 0.75, facing + Math.PI / 2 + 0.75, facing + Math.PI / 2 - 0.15];
  angles.forEach((angle, blade) => {
    const local = clamp((t - blade * 110) / (SLASH_MS - 220));
    if (local <= 0 || local >= 1) return;
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    // Bowed away from the attacker, as a swing is.
    const bow = { x: Math.cos(facing) * reach * 0.28, y: Math.sin(facing) * reach * 0.28 };
    const head = Math.min(1, ease(local) * 1.15);
    const tail = Math.max(0, head - 0.75);
    const points: ScenePoint[] = [];
    for (let k = 0; k <= 16; k++) {
      const u = tail + ((head - tail) * k) / 16;
      const along = (u * 2 - 1) * reach;
      const curve = 1 - (u * 2 - 1) ** 2;
      points.push({ x: fx.to.x + dir.x * along + bow.x * curve, y: fx.to.y + dir.y * along + bow.y * curve });
    }
    const fade = Math.min(1, (1 - local) * 1.6);
    surface.paths([points], false, { stroke: EDGE, lineWidth: reach * 0.2 * fade + 1, alpha: 0.4 * fade, round: true });
    surface.paths([points], false, { stroke: STEEL, lineWidth: reach * 0.07 * fade + 1, alpha: 0.95 * fade, round: true });
  });
}

/** A bolt flying from the attacker to the target with a fading trail. */
function drawBolt(surface: ViewSurface, fx: Playing, t: number): void {
  if (t > fx.flight) return;
  const p = clamp(t / fx.flight);
  const dx = fx.to.x - fx.from.x;
  const dy = fx.to.y - fx.from.y;
  const length = Math.hypot(dx, dy) || 1;
  const head = { x: fx.from.x + dx * p, y: fx.from.y + dy * p };
  const trail = Math.min(length * p, Math.max(fx.size * 1.4, 40));
  const tail = { x: head.x - (dx / length) * trail, y: head.y - (dy / length) * trail };
  const width = Math.max(fx.size * 0.05, 2);
  surface.paths([[tail, head]], false, { stroke: BOLT, lineWidth: width * 3, alpha: 0.25, round: true });
  surface.paths([[tail, head]], false, { stroke: STEEL, lineWidth: width, alpha: 0.95, round: true });
  surface.circle(head.x, head.y, width * 1.6, { fill: '#ffffff', alpha: 0.9 });
}

/** A ring and a flash on the target as the blow lands. */
function drawImpact(surface: ViewSurface, fx: Playing, p: number): void {
  const radius = Math.max(fx.size * 0.5, 16);
  const fade = 1 - p;
  surface.circle(fx.to.x, fx.to.y, radius * (0.4 + 0.8 * ease(p)), { stroke: EDGE, lineWidth: radius * 0.12 * fade + 0.5, alpha: 0.8 * fade });
  surface.circle(fx.to.x, fx.to.y, radius * 0.45 * fade, { fill: '#ffffff', alpha: 0.35 * fade });
}
