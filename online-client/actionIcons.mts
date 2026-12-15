// PF2e action symbols shared by the player's ability list and Atlas card.
import { costOf } from './actionPanel.mts';

const SVG = 'http://www.w3.org/2000/svg';

export function actionIcon(doc: Document, cost: string): HTMLElement | null {
  const oneToThree = /^◆{1,3}$/.test(cost) ? cost.length : 0;
  const reaction = cost === '⟲';
  const free = cost === '◇';
  if (!oneToThree && !reaction && !free) return null;
  const label = reaction ? 'Reação' : free ? 'Ação livre' : `${oneToThree} ${oneToThree === 1 ? 'ação' : 'ações'}`;
  const icon = doc.createElement('span');
  icon.className = 'pf2e-action-icon';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  // Drawn in the books' manner: a small diamond, then one notched diamond per action (each a broad arrowhead); the
  // reaction a curling arrow; the free action the single action in outline.
  const count = oneToThree || 1;
  const svg = doc.createElementNS(SVG, 'svg');
  const width = reaction ? 26 : 8 + count * 11 + 2;
  svg.setAttribute('viewBox', `0 0 ${width} 24`);
  svg.setAttribute('aria-hidden', 'true');
  const shape = (d: string, outline = false): void => {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', outline ? 'none' : 'currentColor');
    if (outline) {
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', '1.6');
      path.setAttribute('stroke-linejoin', 'miter');
    }
    svg.append(path);
  };
  if (reaction) {
    // A swash over the top, round the right and back under, its head pointing left.
    shape('M2 7.5C6 3.5 16 2.6 21.5 6.2c4.3 2.8 3.1 8.6-1.8 10.9l1.4 3.2-9.4-1.6 5.6-7.6 1.2 2.6c2.5-1.4 3.1-4 1-5.6C15.4 5.6 8 5.6 2 7.5Z');
  } else {
    shape('M4.2 8.3 8 12l-3.8 3.7L.4 12Z', free);
    for (let index = 0; index < count; index++) {
      const c = 9 + index * 11 + 2;
      // A diamond whose left point is cut in to its middle: an arrowhead with a broad back.
      shape(`M${c} 2.5 L${c + 9.5} 12 L${c} 21.5 L${c - 4.8} 16.7 L${c} 12 L${c - 4.8} 7.3 Z`, free);
    }
  }
  icon.append(svg);
  return icon;
}

/** Replace the written cost in an Atlas card's title with the PF2e symbol. */
export function cardActionIcons(root: ParentNode, doc: Document): void {
  for (const title of root.querySelectorAll<HTMLElement>('.atlas-sb-trait-name')) {
    const original = title.textContent?.trim() ?? '';
    const parsed = costOf(original);
    const cost = parsed.cost || (title.closest('[data-prop="reactions"]') ? '⟲' : '');
    const icon = actionIcon(doc, cost);
    if (!icon) continue;
    title.replaceChildren(doc.createTextNode(parsed.name), icon);
  }
}
