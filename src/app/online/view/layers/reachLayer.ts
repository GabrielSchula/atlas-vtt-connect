/**
 * Fork (Era das Cinzas): while a player aims a Golpe or a spell (`strikeView`, `useView`), the cells the attacker
 * reaches, drawn as Atlas draws its Ranges rings (`rangeOutline`: the outline of the cells within reach, shaped by the
 * scene's grid and diagonal rule), each ring filled faintly in its colour and named: for a melee Strike its reach, for
 * a ranged one the first range increment (no penalty), the second (−2) and the farthest it may shoot; for a spell its
 * range. Nothing is drawn while nothing is aimed. Shared with the web page.
 */
import { outlinePointAt, rangeOutline } from '../../../../../packages/atlas-shared/src/index';
import type { ScenePoint } from '../../scene/sceneTypes';
import type { ViewSurface } from '../ViewSurface';
import { drawLabel } from '../tools/toolsLayer';
import type { OverlayLayer } from './layerTypes';
import { rangeGridOf } from './rangesLayer';

/** One ring of the attacker's reach: its distance in feet, colour and label. */
export interface ReachRing {
  feet: number;
  color: string;
  label: string;
  /** Drawn dashed and unfilled (the farthest a ranged Strike may go). */
  dashed?: boolean;
}

/** What is aimed now: the attacker's token and the rings of its reach. */
export interface ReachAim {
  from: string;
  rings: readonly ReachRing[];
}

/** The colours of a Strike's reach: within reach, with a penalty, the farthest. */
export const REACH_COLORS = { ok: '#5fd38a', penalty: '#f2b84b', far: '#e06b5f' } as const;

const FILL_ALPHA = 0.12;
const LINE_ALPHA = 0.95;
const LINE_WIDTH = 2;
const DASH = [6, 6] as const;
const LABEL_ANGLE = -Math.PI / 4;
const LABEL_STEP = (22 * Math.PI) / 180;

const asPoint = (point: unknown): ScenePoint => point as ScenePoint;

export function createReachLayer(aim: () => ReachAim | null, positionOf?: (tokenId: string) => { x: number; y: number } | null): OverlayLayer {
  return {
    animating: () => false,
    draw(surface: ViewSurface, frame): void {
      const aimed = aim();
      const { scene, zoom } = frame;
      const token = aimed ? scene.tokens[aimed.from] : undefined;
      if (!aimed || !token) return;
      const grid = rangeGridOf(scene, false);
      const unit = scene.measurement.unitDistance > 0 ? scene.measurement.unitDistance : 5;
      if (!(grid.size > 0)) return;
      const at = { ...(positionOf?.(aimed.from) ?? { x: token.x, y: token.y }), size: token.size };
      const px = 1 / (zoom > 0 ? zoom : 1);
      // Widest first, so the nearer rings' fill lies on top.
      const rings = [...aimed.rings].sort((a, b) => b.feet - a.feet);
      rings.forEach((ring, index) => {
        const outline = rangeOutline(at, ring.feet / unit, grid, scene.measurement.diagonalRule);
        if (!outline) return;
        const line = { stroke: ring.color, lineWidth: LINE_WIDTH * px, alpha: LINE_ALPHA, ...(ring.dashed ? { dash: [DASH[0] * px, DASH[1] * px] } : {}) };
        if (outline.kind === 'cells') {
          const loops = outline.loops.map((loop) => loop.map(asPoint));
          if (!ring.dashed) surface.paths(loops, true, { fill: ring.color, alpha: FILL_ALPHA });
          surface.paths(loops, true, line);
        } else {
          const centre = asPoint(outline.centre);
          if (!ring.dashed) surface.circle(centre.x, centre.y, outline.radius, { fill: ring.color, alpha: FILL_ALPHA });
          surface.circle(centre.x, centre.y, outline.radius, line);
        }
        drawLabel(surface, ring.label, asPoint(outlinePointAt(outline, LABEL_ANGLE + index * LABEL_STEP)), zoom, frame.dark ?? true);
      });
    },
  };
}
