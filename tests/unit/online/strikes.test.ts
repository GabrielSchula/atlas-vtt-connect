import type { DiceRollResult } from '@atlas-vtt/api-types';
import { describe, expect, it, vi } from 'vitest';
import type { SessionHandler, SessionPlayer } from '../../../src/app/online/GmSession';
import { TokenControl } from '../../../src/app/online/control/TokenControl';
import { decodeControl, encodeControl, type ControlMessage } from '../../../src/app/online/protocol';
import { SheetHost, type SheetHostOptions, type UseHook } from '../../../src/app/online/tools/SheetHost';
import { cardUse, cleanUsePlan, isUseReply, useBaseName } from '../../../packages/atlas-host/src/sheets/uses';
import { critMark } from '../../../src/app/online/page/diceLogModel';
import { isDiceLogEntry } from '../../../src/app/online/tools/toolMessages';
import { attackFormula, degreeOf, rangeCheck, strikeRange, withPart } from '../../../packages/atlas-host/src/sheets/strikes';
import type { SheetCard } from '../../../packages/atlas-host/src/sheets/sheetCards';

const decodeRaw = (value: unknown): ReturnType<typeof decodeControl> => decodeControl(JSON.stringify(value));

describe('Strikes: rules', () => {
  it('reads a Golpe\'s range from its words', () => {
    expect(strikeRange('Dano cortante. Corpo a corpo. Alcance: 5 ft. Versátil perfurante.')).toEqual({ kind: 'melee', reach: 5 });
    expect(strikeRange('Dano perfurante. À distância; arremesso 30 ft.')).toEqual({ kind: 'ranged', increment: 30 });
    expect(strikeRange('Arco curto. Incremento 60 ft.')).toEqual({ kind: 'ranged', increment: 60 });
    expect(strikeRange('Mandíbulas. Corpo a corpo. Alcance 10 ft.')).toEqual({ kind: 'melee', reach: 10 });
    expect(strikeRange('')).toEqual({ kind: 'melee', reach: 5 });
  });

  it('checks the reach and the range penalty', () => {
    expect(rangeCheck({ kind: 'melee', reach: 5 }, 5)).toEqual({ ok: true, penalty: 0 });
    expect(rangeCheck({ kind: 'melee', reach: 5 }, 10)).toEqual({ ok: false });
    expect(rangeCheck({ kind: 'ranged', increment: 30 }, 30)).toEqual({ ok: true, penalty: 0 });
    expect(rangeCheck({ kind: 'ranged', increment: 30 }, 35)).toEqual({ ok: true, penalty: 2 });
    expect(rangeCheck({ kind: 'ranged', increment: 30 }, 180)).toEqual({ ok: true, penalty: 10 });
    expect(rangeCheck({ kind: 'ranged', increment: 30 }, 185)).toEqual({ ok: false });
  });

  it('grades as PF2e does', () => {
    expect(degreeOf(28, 18, 12)).toBe(3);
    expect(degreeOf(19, 18, 20)).toBe(3);
    expect(degreeOf(9, 18, 20)).toBe(2);
    expect(degreeOf(25, 18, 1)).toBe(1);
    expect(degreeOf(8, 18, 5)).toBe(0);
    expect(attackFormula('+9')).toBe('1d20+9');
    expect(withPart(withPart('1d20+9', -2, 'Distância'), 1, 'Modificador')).toBe('1d20+9 -2[Distância] +1[Modificador]');
  });

  it('carries the messages', () => {
    const attack = encodeControl({ v: 1, type: 'sheet-attack', tokenId: 'hero', attackId: 'a1', attack: { index: 0, text: '+9' }, damage: { index: 1, text: '1d8+4' }, target: 'ogre', bonus: -5 });
    expect(decodeControl(attack)).toMatchObject({ kind: 'message', message: { type: 'sheet-attack', target: 'ogre', bonus: -5 } });
    expect(decodeControl(encodeControl({ v: 1, type: 'sheet-damage', attackId: 'a b' }))).not.toMatchObject({ kind: 'message' });
    expect(decodeControl(encodeControl({ v: 1, type: 'attack-result', result: { attackId: 'a1', tokenId: 'hero', strike: 'Espada', target: 'Ogro', degree: 2, damage: { crit: false } } }))).toMatchObject({ kind: 'message' });
  });
});

const ANA: SessionPlayer = { playerId: 'p1', name: 'Ana', status: 'admitted' };
const VIDEO = 'f'.repeat(43);
const CARD: SheetCard = {
  html: '<div></div>', css: '',
  rolls: [{ formula: '1d20+9', text: '+9', label: 'Espada longa · 1 ação' }, { formula: '1d8+4', text: '1d8+4', label: 'Espada longa · 1 ação' }],
} as unknown as SheetCard;

function world(ogreAt = { x: 75, y: 25 }, d20 = 12, blocked = false, extras: Partial<SheetHostOptions> = {}) {
  const sent: Array<[string, ControlMessage]> = [];
  let handler: SessionHandler | null = null;
  const tokens: Record<string, unknown> = {
    hero: { id: 'hero', kind: 'character', x: 25, y: 25, size: 1, name: 'Durgan', statblockPath: 'Durgan.md', resources: { hp: { current: 24, max: 24 } } },
    ogre: { id: 'ogre', kind: 'character', x: ogreAt.x, y: ogreAt.y, size: 1, name: 'Ogro', statblockPath: 'Ogro.md', resources: { hp: { current: 30, max: 30 } } },
  };
  const scene = {
    sceneId: 's1', map: { cellSize: 50 },
    tokens: { hero: { name: 'Durgan', x: 25, y: 25, size: 1 }, ogre: { name: 'Ogro', x: ogreAt.x, y: ogreAt.y, size: 1 } },
    grid: { type: 'square', size: 50, offsetX: 0, offsetY: 0 },
    measurement: { mode: 'grid', unitType: 'ft', unitDistance: 5, ruleDistance: 5, diagonalRule: 'alternating', rangeBands: [], snapToGrid: true, coneAngle: 90 },
  };
  const control = new TokenControl();
  const rolls: string[] = [];
  const rollExtras: unknown[] = [];
  const rollFor = vi.fn((_player: SessionPlayer, formula: string, extra?: unknown): DiceRollResult | null => {
    rollExtras.push(extra);
    rolls.push(formula);
    const damage = !formula.startsWith('1d20');
    return { id: 'r', timestamp: 0, formula, rolls: damage ? [{ value: 6, max: 8 }] : [{ value: d20, max: 20 }], modifiers: 9, total: damage ? 10 : d20 + 9 } as DiceRollResult;
  });
  const setHp = vi.fn(() => true);
  let asked: ((choice: 'full' | 'half' | 'none') => void) | null = null;
  const host = new SheetHost({
    session: {
      use: (h: SessionHandler) => { handler = h; return () => { handler = null; }; },
      send: (playerId: string, message: ControlMessage) => { sent.push([playerId, message]); },
      getPlayers: () => [ANA],
    } as never,
    control,
    projection: {
      slotOf: () => ({ sceneId: 's1', lastSent: scene, mapPath: 'm.atlasmap', tab: { viewId: 'v1' } }),
      shownSnapshot: () => ({ objects: { tokens } }),
      audience: () => ['p1'],
      onSlotChange: () => () => undefined,
    } as never,
    resources: () => [],
    readStatblock: () => null,
    readCard: () => CARD,
    readPlay: () => ({ attacks: [{ name: 'Espada longa · 1 ação', desc: 'Corpo a corpo. Alcance: 5 ft.' }] }),
    editPlay: () => Promise.resolve(true),
    setHp,
    armorClass: () => 18,
    onStrike: () => ({ blocked }),
    askDamage: (_question, answer) => { asked = answer; return { hide: () => undefined }; },
    rollFor,
    ...extras,
  });
  host.start();
  control.set('hero', 'p1', true);
  const send = (message: ControlMessage): void => handler?.onMessage?.(ANA, message);
  const results = () => sent.filter(([, m]) => m.type === 'attack-result').map(([, m]) => (m as Extract<ControlMessage, { type: 'attack-result' }>).result);
  return { sent, tokens, control, send, results, rolls, rollExtras, setHp, asked: () => asked !== null, answer: (choice: 'full' | 'half' | 'none') => asked?.(choice) };
}

const ATTACK = { v: 1, type: 'sheet-attack', tokenId: 'hero', attackId: 'a1', attack: { index: 0, text: '+9' }, damage: { index: 1, text: '1d8+4' }, target: 'ogre' } as const;

describe('Strikes: the GM', () => {
  it('rolls a Strike in reach against the AC and keeps the damage for the player', () => {
    const w = world();
    w.send({ ...ATTACK, bonus: -5 });
    expect(w.rolls).toEqual(['1d20+9 -5[Modificador]']);
    expect(w.results()).toEqual([{ attackId: 'a1', tokenId: 'hero', strike: 'Espada longa', target: 'Ogro', degree: 2, distance: 5, damage: { crit: false } }]);
    w.send({ v: 1, type: 'sheet-damage', attackId: 'a1' });
    expect(w.rolls[1]).toBe('1d8+4');
    w.answer('half');
    expect(w.setHp).toHaveBeenCalledWith('v1', 'ogre', 25);
    // A damage roll is taken once.
    w.send({ v: 1, type: 'sheet-damage', attackId: 'a1' });
    expect(w.rolls).toHaveLength(2);
  });

  it('doubles the damage of a critical hit', () => {
    const w = world(undefined, 20);
    w.send(ATTACK);
    expect(w.results()[0]).toMatchObject({ degree: 3, damage: { crit: true } });
    w.send({ v: 1, type: 'sheet-damage', attackId: 'a1' });
    expect(w.rolls[1]).toBe('(1d8+4)*2');
  });

  it('refuses a target out of reach, rolling nothing', () => {
    const w = world({ x: 175, y: 25 });
    w.send(ATTACK);
    expect(w.rolls).toEqual([]);
    expect(w.results()).toEqual([expect.objectContaining({ refused: 'range', distance: 15 })]);
  });

  it('refuses a Strike a wall stops, rolling nothing', () => {
    const w = world(undefined, 12, true);
    w.send(ATTACK);
    expect(w.rolls).toEqual([]);
    expect(w.results()).toEqual([expect.objectContaining({ refused: 'blocked' })]);
  });

  it('offers no damage on a miss', () => {
    const w = world(undefined, 3);
    w.send(ATTACK);
    expect(w.results()[0]).toMatchObject({ degree: 1 });
    expect(w.results()[0]?.damage).toBeUndefined();
  });
});

describe('Strikes: the animation files', () => {
  it('lists a file once it is fingerprinted, tells every player and lets them fetch it', async () => {
    const { StrikeFiles } = await import('../../../src/app/online/tools/StrikeFiles');
    const sent: Array<[string, ControlMessage]> = [];
    let calls = 0;
    const files = new StrikeFiles({
      session: { use: () => () => undefined, send: (playerId: string, message: ControlMessage) => { sent.push([playerId, message]); }, getPlayers: () => [ANA] } as never,
      videoIdFor: () => (++calls < 2 ? null : VIDEO),
    });
    files.start();
    const changed = vi.fn();
    files.onAssetsChange(changed);
    await expect(files.idFor('jb2a/Sword_5ft.webm')).resolves.toBe(VIDEO);
    expect(files.assetsFor('p1')).toEqual(new Set([VIDEO]));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([['p1', { v: 1, type: 'fx-files', ids: [VIDEO] }]]);
    expect(decodeControl(encodeControl({ v: 1, type: 'fx-files', ids: [VIDEO] }))).toMatchObject({ kind: 'message' });
    files.stop();
  });

  it('sends each player the effects of their map that they see, as boxes, once per change', async () => {
    const { FxHost, fxEffectsOf } = await import('../../../src/app/online/tools/FxHost');
    const sent: Array<[string, ControlMessage]> = [];
    let listener: ((mapPath: string, effects: ReturnType<typeof fxEffectsOf>) => void) | null = null;
    const ids = new Map([['jb2a/Slash.webm', VIDEO]]);
    const host = new FxHost({
      session: { use: () => () => undefined, send: (playerId: string, message: ControlMessage) => { sent.push([playerId, message]); }, getPlayers: () => [ANA] } as never,
      projection: {
        slotOf: () => ({ mapPath: 'm.atlasmap', sceneId: 's1', lastSent: { sceneId: 's1', tokens: { ogre: {} } }, seesNow: (x: number) => x < 500 }) as never,
        onSlotChange: () => () => undefined,
      },
      files: { idOf: (path: string) => ids.get(path) ?? null, idFor: (path: string) => Promise.resolve(ids.get(path) ?? null) },
      subscribe: (heard) => { listener = heard; return () => undefined; },
    });
    host.start();
    const effects = fxEffectsOf([
      { id: 'bite', file: 'jb2a/Slash.webm', cx: 100, cy: 50, w: 50, h: 40, rot: 0, loop: false, age: 120 },
      { id: 'behind-wall', file: 'jb2a/Slash.webm', cx: 900, cy: 50, w: 50, h: 40, rot: 0, loop: false, age: 0 },
      { id: 'on-hidden', file: 'jb2a/Slash.webm', cx: 100, cy: 50, w: 50, h: 40, rot: 0, loop: true, age: 0, token: 'ghost' },
      { id: 'bad', file: 'x.webm', cx: Number.NaN, cy: 0, w: 1, h: 1, rot: 0 },
    ]);
    listener!('m.atlasmap', effects);
    listener!('m.atlasmap', effects);
    expect(sent).toEqual([['p1', { v: 1, type: 'fx-state', sceneId: 's1', effects: [{ id: 'bite', video: VIDEO, cx: 100, cy: 50, w: 50, h: 40, rot: 0, loop: false, age: 120 }] }]]);
    expect(decodeControl(encodeControl(sent[0]![1]))).toMatchObject({ kind: 'message' });
    host.stop();
  });
});

describe('Strikes: the damage from the menu', () => {
  it('rolls the damage roll of a Strike that hit as its damage, doubled on a critical hit, and asks the GM', () => {
    const w = world(undefined, 20);
    w.send(ATTACK);
    w.send({ v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } });
    expect(w.rolls[1]).toBe('(1d8+4)*2');
    expect(w.asked()).toBe(true);
    // Taken once: the next is a plain roll.
    w.send({ v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } });
    expect(w.rolls[2]).toBe('1d8+4');
  });

  it('rolls it plainly without a hit', () => {
    const w = world(undefined, 3);
    w.send(ATTACK);
    w.send({ v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } });
    expect(w.rolls[1]).toBe('1d8+4');
    expect(w.asked()).toBe(false);
  });
});

describe('Rolls: their colour', () => {
  it('goes by the degree where the GM graded it, else by the critical rule', () => {
    expect(critMark({ degree: 3, crit: 'low' })).toBe('is-crit-success');
    expect(critMark({ degree: 0 })).toBe('is-crit-fail');
    expect(critMark({ degree: 2, crit: 'high' })).toBeNull();
    expect(critMark({ crit: 'high' })).toBe('is-crit-success');
    const entry = { id: 'r1', name: 'Ana: Espada', formula: '1d20+9', dice: [], modifier: 9, total: 20, at: 0 };
    expect(isDiceLogEntry({ ...entry, degree: 3 })).toBe(true);
    expect(isDiceLogEntry({ ...entry, degree: 4 })).toBe(false);
  });
});

const USE_CARD: SheetCard = {
  ...CARD,
  html: '<div class="atlas-sb-trait"><span class="sfx-sb-cast" data-spell="Raio Elétrico"></span><span class="atlas-sb-trait-name">Raio Elétrico</span> Uma linha de 60 ft.</div>'
    + '<div class="atlas-sb-trait"><span class="sfx-sb-cast is-ability" data-spell="Sopro · 2 ações"></span><span class="atlas-sb-trait-name">Sopro</span> Cone de 15 ft.</div>',
} as SheetCard;

describe('Usar: the GM', () => {
  const setup = (plan: Record<string, unknown>, ogreAt?: { x: number; y: number }) => {
    const calls: UseHook[] = [];
    const w = world(ogreAt, 12, false, {
      readCard: () => USE_CARD,
      onUse: (use) => {
        calls.push(use);
        return Promise.resolve(use.step === 'plan' ? { plan } : { done: true });
      },
    });
    const replies = () => w.sent.filter(([, m]) => m.type === 'use-reply').map(([, m]) => (m as Extract<ControlMessage, { type: 'use-reply' }>).reply);
    return { w, calls, replies };
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('reads a button of the card and its words', () => {
    expect(cardUse(USE_CARD.html, 'Sopro · 2 ações')).toEqual({ ability: true, text: 'Sopro Cone de 15 ft.' });
    expect(cardUse(USE_CARD.html, 'Raio Elétrico')?.ability).toBe(false);
    expect(cardUse(USE_CARD.html, 'Bola de Fogo')).toBeNull();
    expect(useBaseName('Azagaia · 1 ação')).toBe('Azagaia');
    expect(cleanUsePlan({ kind: 'point', name: 'Bola', size: 20.04, range: 500, count: 99 })).toEqual({ kind: 'point', name: 'Bola', size: 20, range: 500, count: 12 });
    expect(cleanUsePlan({ kind: 'nope', name: 'x' })).toBeNull();
    expect(isUseReply({ useId: 'u1', refused: 'range' })).toBe(true);
  });

  it('answers the plan, then does it at a target in range', async () => {
    const { w, calls, replies } = setup({ kind: 'target', name: 'Raio Elétrico', range: 30, count: 1 });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Raio Elétrico', step: 'plan' });
    await flush();
    expect(replies()).toEqual([{ useId: 'u1', plan: { kind: 'target', name: 'Raio Elétrico', range: 30, count: 1 } }]);
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Raio Elétrico', step: 'cast', targets: ['ogre'] });
    await flush();
    expect(calls.at(-1)).toMatchObject({ step: 'cast', casterId: 'hero', ability: false, targets: ['ogre'], mapPath: 'm.atlasmap', viewId: 'v1' });
    expect(replies().at(-1)).toEqual({ useId: 'u1', done: true });
  });

  it('refuses a target out of range, a name the card lacks and a token the player does not control', async () => {
    const { w, calls, replies } = setup({ kind: 'target', name: 'Raio Elétrico', range: 10 }, { x: 225, y: 25 });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Raio Elétrico', step: 'cast', targets: ['ogre'] });
    await flush();
    expect(replies().at(-1)).toEqual({ useId: 'u1', refused: 'range' });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u2', name: 'Bola de Fogo', step: 'plan' });
    await flush();
    expect(replies().at(-1)).toEqual({ useId: 'u2', refused: 'unknown' });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'ogre', useId: 'u3', name: 'Raio Elétrico', step: 'plan' });
    await flush();
    expect(replies().at(-1)).toEqual({ useId: 'u3', refused: 'failed' });
    expect(calls.every((call) => call.step === 'plan')).toBe(true);
  });

  it('carries the messages', () => {
    expect(decodeControl(encodeControl({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Sopro · 2 ações', step: 'cast', point: { x: 10, y: 20 } }))).toMatchObject({ kind: 'message' });
    expect(decodeControl(encodeControl({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u 1', name: 'x', step: 'cast' }))).not.toMatchObject({ kind: 'message' });
  });
});

describe('Strikes: the damage the rules add', () => {
  const NIX = {
    attacks: [{ name: 'Espada longa · 1 ação', desc: 'Corpo a corpo. Alcance: 5 ft. Acuidade, mortal d8.' }],
    features: [{ name: 'Ataque Furtivo 1d6', desc: '+1d6 de precisão contra desprevenido.' }],
  };
  const DAMAGE = { v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } } as const;

  it('adds Sneak Attack against an off-guard target, and deadly on a critical hit', () => {
    const w = world(undefined, 12, false, { readPlay: () => NIX });
    (w.tokens.ogre as { conditions?: string[] }).conditions = ['pathfinder2e-prone'];
    w.send(ATTACK);
    w.send(DAMAGE);
    expect(w.rolls[1]).toBe('1d8+4+1d6');
    const c = world(undefined, 20, false, { readPlay: () => NIX });
    (c.tokens.ogre as { conditions?: string[] }).conditions = ['pathfinder2e-off-guard'];
    c.send(ATTACK);
    c.send(DAMAGE);
    expect(c.rolls[1]).toBe('(1d8+4+1d6)*2+1d8');
  });

  it('counts a player character no one plays now as a flanking ally', () => {
    const f = world(undefined, 12, false, { readPlay: () => NIX });
    f.tokens.ally = { id: 'ally', kind: 'character', x: 125, y: 25, size: 1, name: 'Seraphine', resources: {}, statblockPath: 'atlas-vtt/collections/Era das Cinzas/characters/Seraphine.md' };
    f.send(ATTACK);
    f.send(DAMAGE);
    expect(f.rolls[1]).toBe('1d8+4+1d6');
  });

  it('adds it when a player\'s token flanks with the attacker, and not otherwise', () => {
    const w = world(undefined, 12, false, { readPlay: () => NIX });
    w.send(ATTACK);
    w.send(DAMAGE);
    expect(w.rolls[1]).toBe('1d8+4');
    const f = world(undefined, 12, false, { readPlay: () => NIX });
    f.tokens.ally = { id: 'ally', kind: 'character', x: 125, y: 25, size: 1, name: 'Durgan', resources: {} };
    f.control.set('ally', 'p2', true);
    f.send(ATTACK);
    f.send(DAMAGE);
    expect(f.rolls[1]).toBe('1d8+4+1d6');
  });
});

describe('Usar: the saves', () => {
  it('rolls the damage for the caster, the saves for the GM, and deals each target its share', async () => {
    const card = { ...CARD, html: '<div class="atlas-sb-trait"><span class="sfx-sb-cast" data-spell="Sopro de Fogo"></span> Cone de 15 ft.</div>' } as SheetCard;
    const saves: Array<{ label: string; formula: string; target?: number }> = [];
    let rows: Array<{ target: string; outcome: string; dealt: number }> = [];
    const conditions: string[] = [];
    const w = world(undefined, 12, false, {
      readCard: () => card,
      readPlay: (token) => (token.name === 'Ogro' ? { saves: { Fortitude: 9, Reflexos: 4, Vontade: 2 } } : { spelldc: 17 }),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'aim', name: 'Sopro de Fogo', shape: 'cone', size: 15 } } : { done: true, caught: ['ogre', 'hero'] }),
      rollAs: (_player, label, formula, extras) => {
        saves.push({ label, formula, ...(extras?.target !== undefined ? { target: extras.target } : {}) });
        return { id: 's', timestamp: 0, formula, rolls: [{ value: 9, max: 20 }], modifiers: 4, total: 13 } as DiceRollResult;
      },
      addCondition: (_view, tokenId, slug) => { conditions.push(`${tokenId}:${slug}`); return true; },
      askSave: (_question, answer) => { answer(true); return { hide: () => undefined }; },
      askSaveDamage: (_ability, given, answer) => { rows = [...given]; answer(true); return { hide: () => undefined }; },
    });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Sopro de Fogo', step: 'cast', point: { x: 100, y: 25 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The damage is the caster's roll; the caster is not among the targets.
    expect(w.rolls).toEqual(['2d6']);
    expect(saves).toEqual([{ label: 'Ogro', formula: '1d20+4', target: 17 }]);
    // 13 against DC 17: a failure, the whole 10 of a basic save.
    expect(rows).toEqual([expect.objectContaining({ target: 'Ogro', outcome: 'Falha (13)', dealt: 10 })]);
    expect(w.setHp).toHaveBeenCalledWith('v1', 'ogre', 20);
    expect(conditions).toEqual([]);
  });
});

describe('Off-guard: the AC and Fintar', () => {
  const NIX = {
    attacks: [{ name: 'Espada longa · 1 ação', desc: 'Corpo a corpo. Alcance: 5 ft. Acuidade.' }],
    features: [{ name: 'Ataque Furtivo 1d6' }],
    skillsaves: { Dissimulação: 5 },
  };

  it('lowers the AC by 2 when the target is flanked', () => {
    // 7 + 9 = 16: a miss against AC 18, a hit against 16.
    const alone = world(undefined, 7, false, { readPlay: () => NIX });
    alone.send(ATTACK);
    expect(alone.results()[0]).toMatchObject({ degree: 1 });
    const flanked = world(undefined, 7, false, { readPlay: () => NIX });
    flanked.tokens.ally = { id: 'ally', kind: 'character', x: 125, y: 25, size: 1, name: 'Durgan', resources: {} };
    flanked.control.set('ally', 'p2', true);
    flanked.send(ATTACK);
    expect(flanked.results()[0]).toMatchObject({ degree: 2 });
    // The table's log gets what the GM's notice says: flanked, and with whom.
    expect(flanked.rollExtras[0]).toMatchObject({ notes: ['desprevenido (flanqueado com Durgan)'] });
    expect(alone.rollExtras[0]).not.toHaveProperty('notes');
  });

  it('rolls Fintar against the target\'s Perception DC, and its success leaves the target off-guard to the next melee Strike', async () => {
    const card = { ...CARD, html: '<div class="atlas-sb-trait"><span class="sfx-sb-cast is-ability" data-spell="Fintar · 1 ação"></span><span class="atlas-sb-trait-name">Fintar · 1 ação</span> Dissimulação.</div>' } as SheetCard;
    const w = world(undefined, 7, false, {
      readCard: () => card,
      readPlay: (token) => (token.name === 'Ogro' ? { perception: 6 } : NIX),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'target', name: 'Fintar', count: 1 } } : { done: true, caught: ['ogre'] }),
    });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Fintar · 1 ação', step: 'cast', targets: ['ogre'] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // d20 7 + 5 = 12 against DC 16: a failure. Roll again with a better die.
    expect(w.rolls).toEqual(['1d20+5']);
    const f = world(undefined, 12, false, {
      readCard: () => card,
      readPlay: (token) => (token.name === 'Ogro' ? { perception: 6 } : NIX),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'target', name: 'Fintar', count: 1 } } : { done: true }),
    });
    f.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Fintar · 1 ação', step: 'cast', targets: ['ogre'] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 12 + 5 = 17 against DC 16: a success; the next Strike (12 + 9 = 21 against AC 16) gets Sneak Attack, once.
    f.send({ ...ATTACK, attackId: 'a2' });
    f.send({ v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } });
    expect(f.rolls.at(-1)).toBe('1d8+4+1d6');
    f.send({ ...ATTACK, attackId: 'a3' });
    f.send({ v: 1, type: 'sheet-roll', tokenId: 'hero', roll: { kind: 'card', index: 1, text: '1d8+4' } });
    expect(f.rolls.at(-1)).toBe('1d8+4');
  });
});

describe('Usar: checks, spell attacks and healing', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cardWith = (name: string, ability = true) => ({ ...CARD, html: `<div class="atlas-sb-trait"><span class="sfx-sb-cast${ability ? ' is-ability' : ''}" data-spell="${name}"></span> x</div>` } as SheetCard);

  it('rolls nothing for Esconder-se: the GM rules who sees the character', async () => {
    const w = world(undefined, 12, false, {
      readCard: () => cardWith('Esconder-se / Esgueirar · 1 ação'),
      readPlay: () => ({ skillsaves: { Furtividade: 7 } }),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'self', name: 'Esconder-se' } } : { done: true }),
    });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Esconder-se / Esgueirar · 1 ação', step: 'cast' });
    await flush();
    expect(w.rolls).toEqual([]);
  });

  it('adds the modifier the player chose with Ctrl on Usar to their own d20 roll, and checks it is a small whole number', async () => {
    const w = world(undefined, 12, false, {
      readCard: () => cardWith('Raio de Gelo', false),
      readPlay: (token) => (token.name === 'Ogro' ? {} : { spellattack: 7 }),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'target', name: 'Raio de Gelo', count: 1 } } : { done: true }),
    });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Raio de Gelo', step: 'cast', targets: ['ogre'], bonus: -5 });
    await flush();
    expect(w.rolls[0]).toBe('1d20+7 -5[Modificador]');
    expect(decodeRaw({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'X', step: 'cast', bonus: 2 }).kind).toBe('message');
    expect(decodeRaw({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'X', step: 'cast', bonus: 99 }).kind).toBe('invalid');
    expect(decodeRaw({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'X', step: 'cast', bonus: 1.5 }).kind).toBe('invalid');
  });

  it('rolls a spell attack against the AC and its damage on a hit', async () => {
    const w = world(undefined, 12, false, {
      readCard: () => cardWith('Raio de Gelo', false),
      readPlay: (token) => (token.name === 'Ogro' ? {} : { spellattack: 7 }),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'target', name: 'Raio de Gelo', count: 1 } } : { done: true }),
    });
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Raio de Gelo', step: 'cast', targets: ['ogre'] });
    await flush();
    // 12 + 7 = 19 against AC 18: a hit.
    expect(w.rolls).toEqual(['1d20+7', '2d4']);
    expect(w.asked()).toBe(true);
  });

  it('heals the living up to their maximum', async () => {
    let applied = false;
    const w = world(undefined, 12, false, {
      readCard: () => cardWith('Curar · 1 a 3 ações'),
      readPlay: (token) => (token.name === 'Ogro' ? { keywords: ['Gigante'] } : { spelldc: 17 }),
      onUse: (use) => Promise.resolve(use.step === 'plan' ? { plan: { kind: 'target', name: 'Curar', count: 1 } } : { done: true }),
      askSaveDamage: (_ability, _rows, answer, kind) => { applied = kind === 'heal'; answer(true); return { hide: () => undefined }; },
    });
    (w.tokens.ogre as { resources: { hp: { current: number } } }).resources.hp.current = 25;
    w.send({ v: 1, type: 'sheet-use', tokenId: 'hero', useId: 'u1', name: 'Curar · 1 a 3 ações', step: 'cast', targets: ['ogre'] });
    await flush();
    expect(w.rolls).toEqual(['1d8+8']);
    expect(applied).toBe(true);
    expect(w.setHp).toHaveBeenCalledWith('v1', 'ogre', 30);
  });
});

describe('Monsters: their saves', () => {
  it('asks the player who plays a caught character to roll the save, rolls the others for the GM, and offers the damage', () => {
    let cast: ((detail: Record<string, unknown>) => void) | null = null;
    let rows: Array<{ target: string; outcome: string; dealt: number }> = [];
    const gmRolls: Array<{ label: string; formula: string }> = [];
    const w = world(undefined, 12, false, {
      readPlay: (token) => (token.name === 'Ogro'
        ? { actions: [{ name: 'Mordidas de Enxame · 1 ação', desc: 'Cada inimigo no espaço do enxame sofre 1d4 de dano perfurante, com Reflexos básico CD 14.' }] }
        : { saves: { Fortitude: 7, Reflexos: 5, Vontade: 4 } }),
      monsterCasts: (listener) => { cast = listener; return () => undefined; },
      rollGm: (_map, label, formula) => {
        gmRolls.push({ label, formula });
        return { id: 'g', timestamp: 0, formula, rolls: [{ value: 3, max: formula.startsWith('1d20') ? 20 : 4 }], modifiers: 0, total: formula.startsWith('1d20') ? 20 : 3 } as DiceRollResult;
      },
      askSaveDamage: (_ability, given) => { rows = [...given]; return { hide: () => undefined }; },
    });
    w.tokens.ally = { id: 'ally', kind: 'character', x: 125, y: 25, size: 1, name: 'Seraphine', resources: {}, statblockPath: 'characters/Seraphine.md' };
    cast!({ mapPath: 'm.atlasmap', casterId: 'ogre', name: 'Mordidas de Enxame', caught: ['hero', 'ally', 'ogre'] });
    // The damage, and Seraphine's save (no one plays her), rolled for the GM.
    expect(gmRolls).toEqual([{ label: 'Ogro', formula: '1d4' }, { label: 'Seraphine', formula: '1d20+5' }]);
    // Hero's player is asked.
    const ask = w.sent.map(([, m]) => m).find((m) => m.type === 'save-ask') as Extract<ControlMessage, { type: 'save-ask' }>;
    expect(ask).toMatchObject({ tokenId: 'hero', save: 'reflex' });
    expect(rows).toEqual([]);
    w.send({ v: 1, type: 'save-roll', askId: ask.askId });
    // The test world's roll totals 21 against DC 14: a success, half of 3.
    expect(w.rolls.at(-1)).toBe('1d20+5');
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: 'Seraphine', outcome: 'Sucesso (20)', dealt: 1 }),
      expect.objectContaining({ target: 'Durgan', outcome: 'Sucesso (21)', dealt: 1 }),
    ]));
  });
});

describe('Strikes: Snagging Strike (fork)', () => {
  const SNAG = { ...ATTACK, snag: true } as const;
  const knows = { readPlay: () => ({ attacks: [{ name: 'Espada longa · 1 ação', desc: 'Corpo a corpo. Alcance: 10 ft.' }], actions: [{ name: 'Snagging Strike · 1 ação', desc: '' }] }) };

  function snagWorld(ogreAt = { x: 75, y: 25 }, d20 = 12) {
    const setCondition = vi.fn(() => true);
    let changed: ((change: unknown) => void) | null = null;
    const scene: Record<string, unknown> = {
      sceneId: 's1', map: { cellSize: 50 }, tokens: { hero: { name: 'Durgan' }, ogre: { name: 'Ogro' } },
      grid: { type: 'square', size: 50, offsetX: 0, offsetY: 0 },
      measurement: { mode: 'grid', unitType: 'ft', unitDistance: 5, ruleDistance: 5, diagonalRule: 'alternating', rangeBands: [], snapToGrid: true, coneAngle: 90 },
      initiative: { active: true, round: 1, entries: [{ tokenId: 'hero', isActive: true }, { tokenId: 'ogre', isActive: false }] },
    };
    let tokens: Record<string, unknown> = {};
    const w = world(ogreAt, d20, false, {
      ...knows,
      setCondition,
      projection: {
        slotOf: () => ({ sceneId: 's1', lastSent: scene, mapPath: 'm.atlasmap', tab: { viewId: 'v1' } }),
        shownSnapshot: () => ({ objects: { tokens } }),
        audience: () => ['p1'],
        onSlotChange: (listener: (change: unknown) => void) => { changed = listener; return () => undefined; },
      } as never,
    });
    tokens = w.tokens;
    const project = async (): Promise<void> => {
      changed?.({ kind: 'projected', slot: { sceneId: 's1', lastSent: scene } });
      await Promise.resolve();
      await Promise.resolve();
    };
    return { ...w, setCondition, scene, project };
  }

  it('needs the feat, a target within 5 ft of the hand, and leaves the target off-guard on a hit', () => {
    const nofeat = world();
    nofeat.send(SNAG);
    expect(nofeat.rolls).toEqual([]);
    expect(nofeat.results()[0]).toMatchObject({ refused: 'roll' });

    const far = snagWorld({ x: 125, y: 25 });
    far.send(SNAG);
    expect(far.rolls).toEqual([]);
    expect(far.results()[0]).toMatchObject({ refused: 'range', distance: 10 });

    const w = snagWorld();
    w.send(SNAG);
    expect(w.results()[0]).toMatchObject({ strike: 'Golpe Fisgador (Espada longa)', degree: 2 });
    expect(w.setCondition).toHaveBeenCalledWith('v1', 'ogre', 'off-guard', 1);

    const miss = snagWorld(undefined, 2);
    miss.send(SNAG);
    expect(miss.setCondition).not.toHaveBeenCalled();
  });

  it('ends at the start of the striker\'s next turn, or when the target leaves the hand\'s reach', async () => {
    const w = snagWorld();
    w.send(SNAG);
    // the ogre's turn: still off-guard
    w.scene.initiative = { active: true, round: 1, entries: [{ tokenId: 'hero', isActive: false }, { tokenId: 'ogre', isActive: true }] };
    await w.project();
    expect(w.setCondition).toHaveBeenCalledTimes(1);
    // the striker's next turn: it ends, and the condition the host gave goes
    w.scene.initiative = { active: true, round: 2, entries: [{ tokenId: 'hero', isActive: true }, { tokenId: 'ogre', isActive: false }] };
    await w.project();
    expect(w.setCondition).toHaveBeenLastCalledWith('v1', 'ogre', 'off-guard', 0);

    const away = snagWorld();
    away.send(SNAG);
    (away.tokens.ogre as { x: number }).x = 175;
    await away.project();
    expect(away.setCondition).toHaveBeenLastCalledWith('v1', 'ogre', 'off-guard', 0);
  });

  it('carries the flag, and reads the feat by its name', () => {
    expect(decodeRaw({ ...SNAG }).kind).toBe('message');
    expect(decodeRaw({ ...ATTACK, snag: false }).kind).toBe('invalid');
  });
});
