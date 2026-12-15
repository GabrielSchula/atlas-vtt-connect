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
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${reaction ? 24 : (oneToThree || 1) * 18} 24`);
  svg.setAttribute('aria-hidden', 'true');
  if (reaction) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M19 12a7 7 0 1 1-2.1-5M19 3v5h-5');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
  } else {
    for (let index = 0; index < (oneToThree || 1); index++) {
      const path = doc.createElementNS(SVG, 'path');
      const x = index * 18;
      path.setAttribute('d', `M${x + 9} 2 L${x + 17} 12 L${x + 9} 22 L${x + 1} 12 Z`);
      path.setAttribute('fill', free ? 'none' : 'currentColor');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', free ? '2.3' : '1');
      svg.append(path);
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
