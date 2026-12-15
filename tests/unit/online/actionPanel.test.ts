import { expect, it } from 'vitest';
import { actionGroups } from '../../../online-client/actionPanel.mts';
import { actionIcon } from '../../../online-client/actionIcons.mts';

it('keeps PF2e action costs and lists abilities that do not roll dice', () => {
  const card = document.createElement('div');
  card.innerHTML = `
    <div data-prop="actions"><div class="atlas-sb-trait"><span class="atlas-sb-trait-name">Investida Súbita · 2 ações</span></div></div>
    <div data-prop="reactions"><div class="atlas-sb-trait"><span class="atlas-sb-trait-name">Golpe Reativo</span></div></div>
    <div data-prop="feats"><div class="atlas-sb-trait"><span class="atlas-sb-trait-name">Robustez da Montanha</span></div></div>`;
  const groups = actionGroups(card);
  expect(groups.find((group) => group.title === 'Ações')?.entries[0]).toMatchObject({ name: 'Investida Súbita', cost: '◆◆' });
  expect(groups.find((group) => group.title === 'Reações')?.entries[0]?.cost).toBe('⟲');
  expect(groups.find((group) => group.title === 'Talentos')?.entries[0]?.name).toBe('Robustez da Montanha');
  expect(actionIcon(document, '◆◆')?.getAttribute('aria-label')).toBe('2 ações');
});
