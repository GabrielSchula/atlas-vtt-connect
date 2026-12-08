import { afterEach, describe, expect, it, vi } from 'vitest';
import { StrikeView } from '../../../online-client/strikeView.mts';
import type { StrikeAsk } from '../../../online-client/actionsView.mts';
import type { TargetRequest } from '../../../online-client/mapView.mts';

const ask: StrikeAsk = {
  tokenId: 'hero', name: 'Espada longa', text: 'Corpo a corpo. Alcance: 5 ft.',
  attack: { index: 0, text: '+9' }, damage: { index: 1, text: '1d8+4' }, side: null, bonus: 0,
};

const views: StrikeView[] = [];
afterEach(() => { for (const view of views.splice(0)) view.dispose(); });

function setup(sendDamage = true) {
  document.body.innerHTML = '<section id="strike"></section>';
  const panel = document.getElementById('strike')!;
  let targetRequest: TargetRequest | null = null;
  const cancelTarget = vi.fn();
  const attacks: { attackId: string }[] = [];
  const sendAttack = vi.fn((request: { attackId: string }) => { attacks.push(request); return true; });
  const damage = vi.fn(() => sendDamage);
  const map = {
    pickTarget: (request: TargetRequest) => { targetRequest = request; }, cancelTarget,
    feetBetween: (_from: string, to: string) => to === 'ogre' ? 5 : 15,
    targetChoices: () => [
      { tokenId: 'ogre', name: 'Ogro', distance: 5 },
      { tokenId: 'dragon', name: 'Dragão', distance: 15 },
    ],
  };
  const view = new StrikeView({ panel, map, nameOf: (id) => id === 'ogre' ? 'Ogro' : 'Dragão',
    sendAttack, sendDamage: damage, rollPlain: () => true });
  views.push(view);
  const button = (label: string): HTMLButtonElement => [...panel.querySelectorAll('button')]
    .find((element) => element.textContent?.includes(label))!;
  return { view, panel, button, sendAttack, attacks, damage, cancelTarget, targetRequest: () => targetRequest };
}

describe('the player Strike flow', () => {
  it('offers visible targets with distances, blocks an out-of-range target, and shows the public roll', () => {
    const t = setup();
    t.view.aim(ask);
    expect(t.button('Ogro').disabled).toBe(false);
    expect(t.button('Dragão').disabled).toBe(true);
    expect(t.targetRequest()?.from).toBe('hero');
    t.button('Ogro').click();
    expect(t.cancelTarget).toHaveBeenCalled();
    expect(t.sendAttack).toHaveBeenCalledWith(expect.objectContaining({ tokenId: 'hero', target: 'ogre' }));
    const attackId = t.attacks[0]!.attackId;
    t.view.receive({ attackId, tokenId: 'hero', strike: 'Espada longa', target: 'Ogro', degree: 2, total: 21, natural: 12, distance: 5, damage: { crit: false } });
    expect(t.panel.textContent).toContain('Sucesso');
    expect(t.panel.textContent).toContain('d20: 12');
    expect(t.panel.querySelector('.strike-roll-total strong')?.textContent).toBe('21');
    t.button('Rolar dano').click();
    expect(t.damage).toHaveBeenCalledWith(attackId, undefined);
    expect(t.panel.textContent).toContain('Dano enviado ao mestre');
  });

  it('keeps the damage action available when sending fails', () => {
    const t = setup(false);
    t.view.aim(ask);
    t.button('Ogro').click();
    t.view.receive({ attackId: t.attacks[0]!.attackId, tokenId: 'hero', strike: 'Espada longa', target: 'Ogro', degree: 3, damage: { crit: true } });
    t.button('Rolar dano ×2').click();
    expect(t.panel.textContent).toContain('Tente novamente');
    expect(t.button('Rolar dano ×2')).toBeTruthy();
  });
});
