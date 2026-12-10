import type { DiceRollResult } from '@atlas-vtt/api-types';
import { describe, expect, it, vi } from 'vitest';
import type { SessionHandler, SessionPlayer } from '../../../src/app/online/GmSession';
import { TokenControl } from '../../../src/app/online/control/TokenControl';
import type { ControlMessage } from '../../../src/app/online/protocol';
import { SheetHost } from '../../../src/app/online/tools/SheetHost';
import type { SheetCard } from '../../../packages/atlas-host/src/sheets/sheetCards';

const ANA: SessionPlayer = { playerId: 'p1', name: 'Ana', status: 'admitted' };
const BEN: SessionPlayer = { playerId: 'p2', name: 'Ben', status: 'admitted' };
const HP = { key: 'hp', name: 'HP', field: 'hp', direction: 'drains' as const, color: '#22c55e', visibleToPlayers: false };

function world(readCard?: (token: { name?: unknown }) => SheetCard | null | undefined, actionText = '+5 to hit. Hit: 1d8 + 3.', withPlay = false) {
  const sent: Array<[string, ControlMessage]> = [];
  let handler: SessionHandler | null = null;
  const tokens: Record<string, unknown> = {
    hero: { id: 'hero', kind: 'character', x: 0, y: 0, imagePath: 'a.png', name: 'Anna', statblockPath: 'Anna.md', resources: { hp: { current: 7, max: 12 } } },
    ogre: { id: 'ogre', kind: 'character', x: 0, y: 0, imagePath: 'b.png', name: 'Ogre', statblockPath: 'Ogre.md', resources: { hp: { current: 50, max: 59 } } },
  };
  const shown: Record<string, unknown> = { hero: {}, ogre: {} };
  const slotListeners: Array<(change: never) => void> = [];
  const control = new TokenControl();
  const rollFor = vi.fn((): DiceRollResult | null => ({ id: 'r', timestamp: 0, formula: '', rolls: [], modifiers: 0, total: 0 }) as DiceRollResult);
  const frontmatter: Record<string, unknown> = { items: [] };
  const setHp = vi.fn((_viewId: string, tokenId: string, current: number) => {
    const token = tokens[tokenId] as { resources: { hp: { current: number } } } | undefined;
    if (!token) return false;
    token.resources.hp.current = current;
    return true;
  });
  const setCondition = vi.fn((_viewId: string, tokenId: string, slug: string, value: number) => {
    const token = tokens[tokenId] as { conditions?: string[]; conditionValues?: Record<string, number> } | undefined;
    if (!token) return false;
    const id = `pathfinder2e-${slug}`;
    token.conditions = value > 0 ? [...new Set([...(token.conditions ?? []), id])] : (token.conditions ?? []).filter((condition) => condition !== id);
    token.conditionValues = { ...token.conditionValues, [id]: value };
    return true;
  });
  const restAnswers: Array<(allow: boolean) => void> = [];
  const askRest = vi.fn((_question: unknown, answer: (allow: boolean) => void) => {
    restAnswers.push(answer);
    return { hide: () => undefined };
  });
  const host = new SheetHost({
    session: {
      use: (h: SessionHandler) => { handler = h; return () => { handler = null; }; },
      send: (playerId: string, message: ControlMessage) => { sent.push([playerId, message]); },
      getPlayers: () => [ANA, BEN],
    } as never,
    control,
    projection: {
      slotOf: () => ({ sceneId: 's1', tab: { viewId: 'v1' }, lastSent: { tokens: shown }, mapPath: 'm.atlasmap' }),
      shownSnapshot: () => ({ objects: { tokens } }),
      audience: () => ['p1', 'p2'],
      onSlotChange: (listener: (change: never) => void) => { slotListeners.push(listener); return () => undefined; },
    } as never,
    resources: () => [HP],
    conditions: () => [{ id: 'pathfinder2e-dying', name: 'Morrendo', color: '#ff0000' }] as never,
    readStatblock: (token) => ({ name: token.name, ac: 16, stats: [10, 14, 10, 10, 10, 10], actions: [{ name: 'Sword', desc: actionText }] }),
    ...(readCard ? { readCard } : {}),
    rollFor,
    ...(withPlay ? {
      readPlay: () => frontmatter,
      editPlay: async (_token: unknown, change: (fm: Record<string, unknown>) => boolean) => change(frontmatter),
      setHp,
      setCondition,
      askRest,
    } : {}),
  });
  host.start();
  const sheetsFor = (playerId: string) => sent.filter(([to, message]) => to === playerId && message.type === 'token-sheets')
    .map(([, message]) => (message as Extract<ControlMessage, { type: 'token-sheets' }>).entries);
  const project = async (): Promise<void> => {
    for (const listener of slotListeners) listener({ kind: 'projected', slot: { sceneId: 's1' } } as never);
    await Promise.resolve();
  };
  return { host, control, sent, tokens, shown, sheetsFor, project, rollFor, setHp, setCondition, askRest, restAnswers, frontmatter, handler: () => handler! };
}

describe('players\' own sheets', () => {
  it('shows token conditions and applies the template rest through the GM token setter', async () => {
    const w = world(undefined, '+5 to hit.', true);
    w.frontmatter.descanso = 4;
    w.frontmatter.usos = [{ name: 'Ponto de foco', max: 1, used: 1 }];
    const hero = w.tokens.hero as { conditions: string[]; conditionValues: Record<string, number> };
    hero.conditions = ['pathfinder2e-dying', 'pathfinder2e-drained', 'pathfinder2e-doomed'];
    hero.conditionValues = { 'pathfinder2e-dying': 2, 'pathfinder2e-drained': 2, 'pathfinder2e-doomed': 1 };
    w.control.set('hero', 'p1', true);
    expect(w.sheetsFor('p1').at(-1)?.[0]?.play?.conditions).toContainEqual({ id: 'pathfinder2e-dying', name: 'Morrendo', value: 2 });
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'rest' } });
    // A rest waits for the GM's Allow.
    expect(w.askRest).toHaveBeenCalledWith({ player: 'Ana', character: expect.any(String), kind: 'rest' }, expect.any(Function));
    await Promise.resolve();
    expect(w.setHp).not.toHaveBeenCalled();
    w.restAnswers[0]!(true);
    await vi.waitFor(() => expect(w.setHp).toHaveBeenCalledWith(expect.any(String), 'hero', 11));
    expect((w.frontmatter.usos as Array<{ used: number }>)[0]?.used).toBe(0);
    expect(w.setCondition).toHaveBeenCalledWith('v1', 'hero', 'drained', 1);
    expect(w.setCondition).toHaveBeenCalledWith('v1', 'hero', 'doomed', 0);
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'dying', value: 3 } });
    await vi.waitFor(() => expect(w.setCondition).toHaveBeenCalledWith('v1', 'hero', 'dying', 3));
  });

  it('takes a step of Dying only one at a time, and a denied rest changes nothing', async () => {
    vi.useFakeTimers();
    const w = world(undefined, '+5 to hit.', true);
    w.frontmatter.descanso = 4;
    const hero = w.tokens.hero as { conditions: string[]; conditionValues: Record<string, number> };
    hero.conditions = ['pathfinder2e-dying'];
    hero.conditionValues = { 'pathfinder2e-dying': 1 };
    w.control.set('hero', 'p1', true);
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'dying', value: 4 } });
    await vi.advanceTimersByTimeAsync(1_000);
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'dying', value: 0 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.setCondition).toHaveBeenCalledTimes(1);
    expect(w.setCondition).toHaveBeenCalledWith('v1', 'hero', 'dying', 0);
    // Not dying and not down: no Dying at all.
    hero.conditions = [];
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'dying', value: 1 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.setCondition).toHaveBeenCalledTimes(1);
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-edit', tokenId: 'hero', edit: { op: 'rest' } });
    w.restAnswers[0]!(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.setHp).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it('lets the GM give a described item only to an assigned character', async () => {
    const w = world(undefined, '+5 to hit. Hit: 1d8 + 3.', true);
    const item = { op: 'item-add' as const, name: 'Poção de cura', qty: 2, desc: 'Restaura PV.', category: 'consumable' as const };
    expect(await w.host.grantItem('p1', 'hero', item)).toBe(false);
    w.control.set('hero', 'p1', true);
    expect(await w.host.grantItem('p2', 'hero', item)).toBe(false);
    expect(await w.host.grantItem('p1', 'hero', item)).toBe(true);
    expect(w.frontmatter.items).toEqual([{ name: 'Poção de cura', desc: 'Restaura PV.', qtd: 2, categoria: 'consumable' }]);
    expect(w.sheetsFor('p1').at(-1)?.[0]?.play?.items).toEqual([
      { name: 'Poção de cura', qty: 2, desc: 'Restaura PV.', category: 'consumable' },
    ]);
    expect(w.sheetsFor('p2')).toEqual([]);
  });

  it('sends a player only the sheets of the tokens they control, with exact numbers', () => {
    const w = world();
    w.control.set('hero', 'p1', true);
    const [ana] = w.sheetsFor('p1');
    expect(ana).toEqual([expect.objectContaining({ tokenId: 'hero', name: 'Anna', resources: [{ name: 'HP', current: 7, max: 12, color: '#22c55e' }] })]);
    expect(ana?.[0]?.sheet).toMatchObject({ name: 'Anna', ac: '16' });
    expect(w.sheetsFor('p2')).toEqual([]);
    expect(JSON.stringify(w.sent)).not.toContain('Ogre');
  });

  it('sends again only when something on them changed, and an empty list once control is taken', async () => {
    const w = world();
    w.control.set('hero', 'p1', true);
    await w.project();
    expect(w.sheetsFor('p1')).toHaveLength(1);
    (w.tokens.hero as { resources: unknown }).resources = { hp: { current: 3, max: 12 } };
    await w.project();
    expect(w.sheetsFor('p1').at(-1)?.[0]?.resources[0]?.current).toBe(3);
    w.control.set('hero', 'p1', false);
    expect(w.sheetsFor('p1').at(-1)).toEqual([]);
  });

  it('leaves out a controlled token the player\'s scene does not show', () => {
    const w = world();
    delete w.shown.hero;
    w.control.set('hero', 'p1', true);
    expect(w.sheetsFor('p1')).toEqual([[]]);
  });

  it('rolls what the sheet offers, as the player, and nothing for a token they do not control or a roll not there', () => {
    const w = world();
    w.control.set('hero', 'p1', true);
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'text', section: 0, item: 0, index: 1, text: '1d8 + 3' } });
    expect(w.rollFor).toHaveBeenCalledWith(ANA, '1d8+3', { abilityName: 'Sword', tokenId: 'hero', statblockPath: 'Anna.md' });
    // A bare bonus, which Atlas adds to the dice set's default roll, with the side asked for.
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'check', index: 1, side: 'advantage' } });
    expect(w.rollFor).toHaveBeenLastCalledWith(ANA, '+2', { abilityName: 'DEX check', advantage: 'advantage', tokenId: 'hero', statblockPath: 'Anna.md' });
    w.rollFor.mockClear();
    // Other text at that place (an older page cuts the text another way) rolls nothing.
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'text', section: 0, item: 0, index: 1 } });
    expect(w.rollFor).not.toHaveBeenCalled();
    w.rollFor.mockClear();
    w.handler().onMessage?.(BEN, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'check', index: 0 } });
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'ogre', roll: { kind: 'check', index: 0 } });
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'save', index: 0 } });
    expect(w.rollFor).not.toHaveBeenCalled();
  });

  it("rolls a side written into the text (Atlas 0.18 `adv`, `dis`) as the roll's side, not in the formula, and lets a side the player asks for cancel it", () => {
    // A fresh world per roll: a player's rolls are rate limited.
    const rolled = (index: number, text: string, side?: 'advantage' | 'disadvantage') => {
      const w = world(undefined, 'Stealth +5 adv. Hit: 1d8 + 3 dis.');
      w.control.set('hero', 'p1', true);
      w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'text', section: 0, item: 0, index, text, ...(side ? { side } : {}) } });
      return w;
    };
    expect(rolled(0, '+5 adv').rollFor).toHaveBeenCalledWith(ANA, '+5', { abilityName: 'Sword', advantage: 'advantage', tokenId: 'hero', statblockPath: 'Anna.md' });
    expect(rolled(1, '1d8 + 3 dis').rollFor).toHaveBeenCalledWith(ANA, '1d8+3', { abilityName: 'Sword', advantage: 'disadvantage', tokenId: 'hero', statblockPath: 'Anna.md' });
    // The same side asked for changes nothing; the opposite one cancels the written one.
    expect(rolled(0, '+5 adv', 'advantage').rollFor).toHaveBeenCalledWith(ANA, '+5', { abilityName: 'Sword', advantage: 'advantage', tokenId: 'hero', statblockPath: 'Anna.md' });
    expect(rolled(0, '+5 adv', 'disadvantage').rollFor).toHaveBeenCalledWith(ANA, '+5', { abilityName: 'Sword', tokenId: 'hero', statblockPath: 'Anna.md' });
    // The GM finds the formula again without the word, for the rerolls a thrown roll may hold.
    const w = world(undefined, 'Stealth +5 adv. Hit: 1d8 + 3 dis.');
    w.control.set('hero', 'p1', true);
    expect(w.host.rollFormula(ANA, 'hero', { kind: 'text', section: 0, item: 0, index: 1, text: '1d8 + 3 dis' })).toBe('1d8+3');
  });

  it("names a roll of the player's sheet from the GM's own copy, and nothing for a token they do not control or a roll not there", () => {
    const w = world();
    w.control.set('hero', 'p1', true);
    expect(w.host.rollLabel(ANA, 'hero', { kind: 'text', section: 0, item: 0, index: 1, text: '1d8 + 3' })).toBe('Sword');
    expect(w.host.rollLabel(ANA, 'hero', { kind: 'check', index: 1 })).toBe('DEX check');
    expect(w.host.rollLabel(BEN, 'hero', { kind: 'check', index: 1 })).toBeNull();
    expect(w.host.rollLabel(ANA, 'ogre', { kind: 'check', index: 1 })).toBeNull();
    expect(w.host.rollLabel(ANA, 'hero', { kind: 'save', index: 0 })).toBeNull();
    expect(w.rollFor).not.toHaveBeenCalled();
  });

  it("sends Atlas's card beside the text sheet, and rolls only what the card it drew holds", () => {
    const card: SheetCard = {
      html: '<div class="atlas-statblock"><span data-connect-roll="0">Claws</span></div>', css: '', variables: {},
      rolls: [{ formula: '1d6+2', text: 'Claws', label: 'Attack' }],
    };
    const w = world((token) => (token.name === 'Anna' ? card : undefined));
    w.control.set('hero', 'p1', true);
    expect(w.sheetsFor('p1')[0]?.[0]).toMatchObject({ card, sheet: { name: 'Anna' } });
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 0, text: 'Claws', side: 'advantage' } });
    expect(w.rollFor).toHaveBeenCalledWith(ANA, '1d6+2', { abilityName: 'Attack', advantage: 'advantage', tokenId: 'hero', statblockPath: 'Anna.md' });
    w.rollFor.mockClear();
    // Other text at that place, or a place the card has no roll at, rolls nothing.
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 0, text: '99d100' } });
    w.handler().onMessage?.(ANA, { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: 'Claws' } });
    expect(w.rollFor).not.toHaveBeenCalled();
  });

  it('leaves out a card too large to send, and keeps the text sheet', () => {
    const big: SheetCard = { html: 'x'.repeat(150_000), css: 'y'.repeat(60_000), variables: {}, rolls: [] };
    const w = world(() => big);
    w.control.set('hero', 'p1', true);
    w.control.set('ogre', 'p1', true);
    const entries = w.sheetsFor('p1').at(-1);
    expect(entries?.some((entry) => entry.card)).toBe(false);
    expect(entries?.map((entry) => entry.sheet?.name)).toEqual(['Anna', 'Ogre']);
  });
});
