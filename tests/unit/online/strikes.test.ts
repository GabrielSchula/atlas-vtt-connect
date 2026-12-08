import type { DiceRollResult } from '@atlas-vtt/api-types';
import { describe, expect, it, vi } from 'vitest';
import type { SessionHandler, SessionPlayer } from '../../../src/app/online/GmSession';
import { TokenControl } from '../../../src/app/online/control/TokenControl';
import { decodeControl, encodeControl, type ControlMessage } from '../../../src/app/online/protocol';
import { SheetHost } from '../../../src/app/online/tools/SheetHost';
import { attackFormula, degreeOf, rangeCheck, strikeRange, withPart } from '../../../packages/atlas-host/src/sheets/strikes';
import type { SheetCard } from '../../../packages/atlas-host/src/sheets/sheetCards';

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

function world(ogreAt = { x: 75, y: 25 }, d20 = 12, blocked = false) {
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
  const rollFor = vi.fn((_player: SessionPlayer, formula: string): DiceRollResult | null => {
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
  });
  host.start();
  control.set('hero', 'p1', true);
  const send = (message: ControlMessage): void => handler?.onMessage?.(ANA, message);
  const results = () => sent.filter(([, m]) => m.type === 'attack-result').map(([, m]) => (m as Extract<ControlMessage, { type: 'attack-result' }>).result);
  return { send, results, rolls, setHp, answer: (choice: 'full' | 'half' | 'none') => asked?.(choice) };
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
