/**
 * Fork (Era das Cinzas): Combat+'s animations on the players' maps, every one of them: monsters' and players' Strikes,
 * spells, auras, lasting areas. The vault's Combat+ hook (`pf2e-combat-ajustes`) tells, for each Atlas map, the
 * animated effects Combat+ is drawing now, each with its file and the box Combat+ lays it in (`boxFor`: centre, size,
 * turn, in the map's own coordinates) and whether it loops. Each player whose scene is that map gets the effects
 * (`fx-state`) as files they may fetch (`StrikeFiles`); an effect on a token they are not shown is left out, and the
 * page draws them under the fog, so nothing they cannot see shows through. A `GmSession` handler.
 */
import type { SessionHandler, SessionPlayer } from '../GmSession';
import type { FxEffect } from '../protocol';
import type { SceneSession } from '../scene/sceneContracts';
import { admitted } from '../scene/slotAudience';
import type { SlotChange, SlotView } from '../scene/slotViews';
import type { StrikeFiles } from './StrikeFiles';

/** An animated effect as the vault's Combat+ hook tells it. */
export interface FxSourceEffect {
  id: string;
  /** The animation file, a path of the vault. */
  file: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
  /** Loops while it lasts (an aura, an area); else plays once. */
  loop: boolean;
  /** How long ago it began, in milliseconds. */
  age: number;
  alpha?: number;
  /** The token it is on, if it follows one. */
  token?: string;
}

export type FxListener = (mapPath: string, effects: readonly FxSourceEffect[]) => void;

export const MAX_FX = 40;

export interface FxHostOptions {
  session: SceneSession;
  projection: { slotOf(playerId: string): SlotView | null; onSlotChange(listener: (change: SlotChange) => void): () => void };
  files: Pick<StrikeFiles, 'idFor' | 'idOf'>;
  /** Hears the vault's Combat+ hook; returns the stop. */
  subscribe(listener: FxListener): () => void;
}

export class FxHost implements SessionHandler {
  private readonly latest = new Map<string, readonly FxSourceEffect[]>();
  /** What each player was last sent, so an unchanged list is not sent again. */
  private readonly sent = new Map<string, string>();
  private readonly asked = new Set<string>();
  private stops: Array<() => void> = [];

  constructor(private readonly options: FxHostOptions) {}

  start(): void {
    if (this.stops.length > 0) return;
    this.stops = [
      this.options.session.use(this),
      this.options.subscribe((mapPath, effects) => this.update(mapPath, effects)),
      this.options.projection.onSlotChange(() => this.sendAll()),
    ];
  }

  stop(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.latest.clear();
    this.sent.clear();
  }

  onAdmitted(player: SessionPlayer): void {
    this.sent.delete(player.playerId);
    this.sendTo(player.playerId);
  }

  playersChanged(players: readonly SessionPlayer[]): void {
    const known = new Set(players.map((player) => player.playerId));
    for (const id of [...this.sent.keys()]) if (!known.has(id)) this.sent.delete(id);
  }

  private update(mapPath: string, effects: readonly FxSourceEffect[]): void {
    this.latest.set(mapPath, effects.slice(0, MAX_FX));
    // A file not yet fingerprinted is asked for once; the list goes again when it is.
    for (const effect of effects) {
      if (this.options.files.idOf(effect.file) || this.asked.has(effect.file)) continue;
      this.asked.add(effect.file);
      void this.options.files.idFor(effect.file).then((id) => {
        this.asked.delete(effect.file);
        if (id) this.sendAll();
      });
    }
    this.sendAll();
  }

  private sendAll(): void {
    for (const playerId of admitted(this.options.session.getPlayers())) this.sendTo(playerId);
  }

  private sendTo(playerId: string): void {
    const slot = this.options.projection.slotOf(playerId);
    const scene = slot?.lastSent;
    if (!slot || !scene) return;
    const effects: FxEffect[] = [];
    for (const effect of this.latest.get(slot.mapPath) ?? []) {
      const video = this.options.files.idOf(effect.file);
      if (!video) continue;
      if (effect.token !== undefined && !Object.hasOwn(scene.tokens, effect.token)) continue;
      // Only what their tokens see now: an effect behind a wall or out of sight is not sent at all.
      if (slot.seesNow && !pointsOf(effect).some((point) => slot.seesNow?.(point.x, point.y) === true)) continue;
      effects.push({
        id: effect.id, video, cx: effect.cx, cy: effect.cy, w: effect.w, h: effect.h, rot: effect.rot, loop: effect.loop,
        age: Math.max(0, Math.round(effect.age)), ...(effect.alpha !== undefined ? { alpha: effect.alpha } : {}),
      });
    }
    const key = `${scene.sceneId}|${JSON.stringify(effects.map((each) => ({ ...each, age: 0 })))}`;
    if (this.sent.get(playerId) === key) return;
    this.sent.set(playerId, key);
    this.options.session.send(playerId, { v: 1, type: 'fx-state', sceneId: scene.sceneId, effects });
  }
}

/** Where an effect is looked for: its middle, the middles of its ends along its turn (a bolt's start and end) and its corners. */
function pointsOf(effect: FxSourceEffect): Array<{ x: number; y: number }> {
  const cos = Math.cos(effect.rot);
  const sin = Math.sin(effect.rot);
  const at = (u: number, v: number): { x: number; y: number } => ({ x: effect.cx + u * cos - v * sin, y: effect.cy + u * sin + v * cos });
  const hw = effect.w / 2;
  const hh = effect.h / 2;
  return [at(0, 0), at(-hw, 0), at(hw, 0), at(-hw * 0.5, 0), at(hw * 0.5, 0), at(-hw, -hh), at(hw, -hh), at(-hw, hh), at(hw, hh)];
}

/** The vault hook's word, checked: what is not a plain effect with a file and a finite box is left out. */
export function fxEffectsOf(value: unknown): FxSourceEffect[] {
  if (!Array.isArray(value)) return [];
  const out: FxSourceEffect[] = [];
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  for (const each of value as unknown[]) {
    if (typeof each !== 'object' || each === null) continue;
    const e = each as Record<string, unknown>;
    if (typeof e.id !== 'string' || !e.id || e.id.length > 64 || typeof e.file !== 'string' || !e.file) continue;
    if (!finite(e.cx) || !finite(e.cy) || !finite(e.w) || !finite(e.h) || !finite(e.rot) || !(e.w > 0) || !(e.h > 0)) continue;
    out.push({
      id: e.id, file: e.file, cx: e.cx, cy: e.cy, w: e.w, h: e.h, rot: e.rot, loop: e.loop === true, age: finite(e.age) ? e.age : 0,
      ...(finite(e.alpha) && e.alpha > 0 && e.alpha <= 1 ? { alpha: e.alpha } : {}),
      ...(typeof e.token === 'string' && e.token ? { token: e.token } : {}),
    });
    if (out.length >= MAX_FX) break;
  }
  return out;
}
