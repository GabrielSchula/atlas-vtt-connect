import { expect, it } from 'vitest';
import { actionGroups } from '../../../online-client/actionPanel.mts';
import { bookBlock, bookParts } from '../../../online-client/bookBlock.mts';

it('keeps every labelled field of a player spell on its own bold line', () => {
  const card = document.createElement('div');
  card.innerHTML = `
    <div data-prop="magic"><div class="atlas-sb-trait">
      <span class="atlas-sb-trait-name">Garra Retalhadora · truque · 2 ações</span>
      <span class="atlas-sb-entry-extra"><span class="atlas-sb-entry-extra-label">Traços</span> ataque, truque</span>
      <span class="atlas-sb-markdown"><strong>Círculo:</strong> truque arcano.<br><strong>Alvo:</strong> 1 criatura.<br><strong>Alcance:</strong> toque.<br><strong>Teste:</strong> ataque corpo a corpo com magia +6 contra a CA.<br><strong>Dano:</strong> 2d6 cortante, mais 2 de sangramento persistente.<br><strong>Acerto crítico:</strong> dobra o dano.<br><strong>Interação:</strong> pode ser usada no Golpe de Magia.</span>
    </div></div>`;
  const entry = actionGroups(card)[0]?.entries[0];
  expect(entry?.displayText).toContain('CA.\nDano:');
  expect(entry).toBeDefined();
  const block = bookBlock(document, entry!, 'Magias');
  const fields = Array.from(block.querySelectorAll('p.bk-head, p.bk-text')).map((line) => ({
    label: line.querySelector('strong')?.textContent,
    text: line.textContent,
  }));
  expect(fields.map((field) => field.label)).toEqual([
    'Círculo', 'Alvo', 'Alcance', 'Teste', 'Dano', 'Acerto crítico', 'Interação',
  ]);
  expect(fields.find((field) => field.label === 'Dano')?.text).toContain('2d6 cortante');
  expect(block.querySelectorAll('hr.bk-rule')).toHaveLength(1);
});

it('recognizes qualified damage and save labels from a multi-round spell', () => {
  const parts = bookParts('Área adicional (2 rodadas): emanação de 10 ft. CD de salvamento (2 rodadas): 16 (Reflexos básico). Dano adicional (2 rodadas): 2d6 de eletricidade.');
  expect(parts.map((part) => part.label)).toEqual([
    'Área adicional (2 rodadas)', 'CD de salvamento (2 rodadas)', 'Dano adicional (2 rodadas)',
  ]);
});
