/**
 * Fork (Era das Cinzas): the animation files of players' Strikes, as Combat+ plays them on the GM's map (JB2A's videos
 * in the vault). A file Combat+ played for a Strike joins the session's list; every admitted player is told the list
 * (`fx-files`), may fetch those files (the asset server asks `assetsFor`) and keeps them while the session lasts, so a
 * Strike with that weapon plays at once on their page next time. They are animations from a public pack, the same
 * for every player: nothing of the GM's scene is in them. A `GmSession` handler.
 */
import type { SessionHandler, SessionPlayer } from '../GmSession';
import type { SceneSession } from '../scene/sceneContracts';
import type { ControlMessage } from '../protocol';
import { admitted } from '../scene/slotAudience';

/** At most this many files in a session: older ones leave the list. */
export const MAX_STRIKE_FILES = 40;
/** How long a new file may take to be fingerprinted before it is given up. */
const ID_WAIT_MS = 15_000;
const ID_POLL_MS = 150;

export interface StrikeFilesOptions {
  session: SceneSession;
  /** The registry's fingerprint of a video file: null until it has hashed it (it starts on the first ask). */
  videoIdFor(path: string): string | null;
}

export class StrikeFiles implements SessionHandler {
  /** Fingerprints by file, oldest first. */
  private readonly ids = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private unuse: (() => void) | null = null;
  private stopped = false;
  private readonly logged = new Map<string, number[]>();

  constructor(private readonly options: StrikeFilesOptions) {}

  start(): void {
    this.stopped = false;
    this.unuse ??= this.options.session.use(this);
  }

  stop(): void {
    this.stopped = true;
    this.unuse?.();
    this.unuse = null;
    this.ids.clear();
    this.listeners.clear();
  }

  /** Diagnostics: what a player's page says it did with an animation, in the GM's log (at most a few lines a second). */
  onMessage(player: SessionPlayer, message: ControlMessage): void {
    if (message.type !== 'client-log') return;
    const now = Date.now();
    const recent = (this.logged.get(player.playerId) ?? []).filter((at) => now - at < 1000);
    if (recent.length >= 5) return;
    this.logged.set(player.playerId, [...recent, now]);
    console.info(`[Atlas VTT Connect] Page of ${player.name}: ${message.text.replace(/[\u0000-\u001f]/g, ' ')}`);
  }

  onAdmitted(player: SessionPlayer): void {
    this.tell([player.playerId]);
  }

  /** The files any player may fetch: every Strike animation of the session. */
  assetsFor(_playerId: string): ReadonlySet<string> {
    return new Set(this.ids.values());
  }

  onAssetsChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** The fingerprint of an animation file, once it is hashed (then in the list); null when it cannot be served. */
  async idFor(path: string): Promise<string | null> {
    const known = this.ids.get(path);
    if (known) return known;
    const until = Date.now() + ID_WAIT_MS;
    while (!this.stopped && Date.now() < until) {
      const id = this.options.videoIdFor(path);
      if (id) {
        this.add(path, id);
        return id;
      }
      await new Promise((resolve) => window.setTimeout(resolve, ID_POLL_MS));
    }
    return null;
  }

  private add(path: string, id: string): void {
    this.ids.delete(path);
    this.ids.set(path, id);
    while (this.ids.size > MAX_STRIKE_FILES) this.ids.delete(this.ids.keys().next().value!);
    for (const listener of [...this.listeners]) listener();
    this.tell(admitted(this.options.session.getPlayers()));
  }

  private tell(playerIds: readonly string[]): void {
    const ids = [...new Set(this.ids.values())];
    for (const playerId of playerIds) this.options.session.send(playerId, { v: 1, type: 'fx-files', ids });
  }
}
