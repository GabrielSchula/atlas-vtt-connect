import { describe, expect, it } from 'vitest';
import { createReachLayer, REACH_COLORS } from '../../../src/app/online/view/layers/reachLayer';
import { strikeRings } from '../../../online-client/strikeView.mts';

describe('the reach drawn while a player aims', () => {
  it('rings a melee Strike\'s reach and a ranged one\'s increments', () => {
    expect(strikeRings({ kind: 'melee', reach: 10 })).toEqual([{ feet: 10, color: REACH_COLORS.ok, label: 'alcance 10 ft' }]);
    expect(strikeRings({ kind: 'ranged', increment: 60 }).map((ring) => [ring.feet, ring.dashed === true])).toEqual([[60, false], [120, false], [360, true]]);
  });

  it('draws the outline of the cells within reach round the attacker, and nothing while nothing is aimed', () => {
    let aimed: { from: string; rings: ReturnType<typeof strikeRings> } | null = null;
    const layer = createReachLayer(() => aimed);
    const drawn: { kind: string; style: { fill?: string; stroke?: string } }[] = [];
    const surface = {
      paths: (_loops: unknown, _closed: boolean, style: { fill?: string; stroke?: string }) => { drawn.push({ kind: 'paths', style }); },
      circle: (_x: number, _y: number, _r: number, style: { fill?: string; stroke?: string }) => { drawn.push({ kind: 'circle', style }); },
      measureText: () => ({ width: 10 }),
      rect: () => undefined, roundRect: () => undefined, text: () => undefined, push: () => undefined, pop: () => undefined,
    };
    const scene = {
      tokens: { hero: { x: 75, y: 75, size: 1 } },
      grid: { type: 'square', size: 50, offsetX: 0, offsetY: 0 },
      map: { cellSize: 50 },
      measurement: { unitDistance: 5, diagonalRule: 'alternating', snapToGrid: true },
    };
    const frame = { scene, zoom: 1, dark: true };
    layer.draw(surface as never, frame as never);
    expect(drawn).toEqual([]);
    aimed = { from: 'hero', rings: strikeRings({ kind: 'melee', reach: 5 }) };
    layer.draw(surface as never, frame as never);
    expect(drawn.map((each) => each.kind)).toEqual(['paths', 'paths']);
    expect(drawn[0]!.style.fill).toBe(REACH_COLORS.ok);
    expect(drawn[1]!.style.stroke).toBe(REACH_COLORS.ok);
  });
});
