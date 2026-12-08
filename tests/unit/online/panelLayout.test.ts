import { describe, expect, it } from 'vitest';
import { clampFloat, dockPanel, floatPanel, panelsIn, parseLayout, splitPanels } from '../../../src/app/online/page/panelLayout';

const DEFAULTS = { sheet: 'left', log: 'right', menu: 'right' } as const;

describe('the panels\' layout', () => {
  it('starts with each panel in its column and keeps a saved one over the defaults', () => {
    const start = parseLayout(null, DEFAULTS);
    expect(panelsIn(start, 'left')).toEqual(['sheet']);
    expect(panelsIn(start, 'right')).toEqual(['log', 'menu']);
    const saved = parseLayout(JSON.parse(JSON.stringify(dockPanel(start, 'log', 'left', 0))), DEFAULTS);
    expect(panelsIn(saved, 'left')).toEqual(['log', 'sheet']);
    expect(parseLayout({ v: 1, panels: { sheet: { place: 'nowhere' } }, widths: { left: 5000 } }, DEFAULTS).widths.left).toBe(720);
  });

  it('floats a panel, docks it back among the column\'s and splits a column', () => {
    let layout = floatPanel(parseLayout(null, DEFAULTS), 'sheet', { x: 100, y: 100, w: 300, h: 400 });
    expect(panelsIn(layout, 'left')).toEqual([]);
    layout = dockPanel(layout, 'sheet', 'right', 1);
    expect(panelsIn(layout, 'right')).toEqual(['log', 'sheet', 'menu']);
    layout = splitPanels(layout, 'log', 'sheet', { above: 300, below: 100 });
    expect(layout.panels.log!.grow).toBeCloseTo(1.5);
    expect(layout.panels.sheet!.grow).toBeCloseTo(0.5);
  });

  it('keeps a floating panel on the table', () => {
    expect(clampFloat({ x: 5000, y: -50, w: 100, h: 9000 }, { width: 1200, height: 800 })).toEqual({ x: 1152, y: 0, w: 240, h: 784 });
  });
});
