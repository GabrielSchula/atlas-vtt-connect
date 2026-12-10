import React from 'react';
import { Gem, X } from 'lucide-react';
import { Button } from '../../ui/primitives/Button';
import { LabelTooltip } from '../../ui/primitives/LabelTooltip';
import type { TokenControl } from '../control/TokenControl';
import type { SessionPlayer } from '../GmSession';
import type { OnlineSessionService } from '../OnlineSessionService';
import { PLAY_LIMITS, type PlayItem } from '../../../../packages/atlas-host/src/sheets/playSheet';
import type { JoinIdentity } from '../sharing/people/IdentityDesk';
import {
  KNOWN_PERSON_MARK, NEW_PERSON_MARK, OBSIDIAN_PLAYER_LABEL, REMOVE_PLAYER_LABEL, linkToLabel, otherClientWarning, sameNameWarning,
} from '../ui/onlineCopy';
import type { PresentedSceneSummaries } from '../ui/presentedSceneSummary';
import { usePresentedSceneSummary, useTokenControlVersion } from './useOnlineState';

export type PlayerListService = Pick<OnlineSessionService, 'allow' | 'deny' | 'kick' | 'link' | 'linkPlaceholder'>
  & Partial<Pick<OnlineSessionService, 'giveItem'>>;

interface OnlinePlayerListProps {
  players: readonly SessionPlayer[];
  /** Who each waiting Obsidian player is, by player id. */
  requests: Readonly<Record<string, JoinIdentity>>;
  control: TokenControl | null;
  service: PlayerListService;
  summaries: PresentedSceneSummaries;
  /** "On {scene}" for each player assigned to another scene, by player id; followers have none. */
  sceneChips?: Readonly<Record<string, string>>;
}

type SameName = { personId: string | null; name: string; placeholder?: string };

/** Links a waiting player to the known person or the placeholder their name matches. */
function linkTo(service: PlayerListService, playerId: string, same: SameName): void {
  if (same.personId) service.link(playerId, same.personId);
  else if (same.placeholder) service.linkPlaceholder(playerId, same.placeholder);
}

/** Marks a player who joined from Atlas in Obsidian. */
function ObsidianMark(): React.ReactElement {
  return (
    <LabelTooltip label={OBSIDIAN_PLAYER_LABEL}>
      <span className="atlas-connect-panel__client" role="img" aria-label={OBSIDIAN_PLAYER_LABEL}><Gem aria-hidden="true" /></span>
    </LabelTooltip>
  );
}

/** `(known)` or `(new)` for an Obsidian player whose device checked; nothing for web players. */
function IdentityMark({ identity }: { identity: JoinIdentity | null }): React.ReactElement | null {
  if (!identity) return null;
  return <span className="atlas-connect-panel__identity">{identity.kind === 'known' ? KNOWN_PERSON_MARK : NEW_PERSON_MARK}</span>;
}

/** The warning for a new device using a known name, with Link to that person. */
function SameNameRow({ identity, onLink }: { identity: JoinIdentity | null; onLink: (sameName: SameName) => void }): React.ReactElement | null {
  const sameName = identity?.kind === 'new' ? identity.sameName : null;
  if (!sameName) return null;
  return (
    <div className="atlas-connect-panel__player-row atlas-connect-panel__same-name">
      <span className="atlas-connect-panel__warning" role="note">{sameNameWarning(sameName.name, sameName.personId === null)}</span>
      <Button size="sm" onClick={() => onLink(sameName)}>{linkToLabel(sameName.name)}</Button>
    </div>
  );
}

function GiveItem({ service, playerId, token }: { service: PlayerListService; playerId: string; token: { id: string; name: string } }): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const submit = (event: React.SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string): string => typeof data.get(key) === 'string' ? data.get(key) as string : '';
    const name = value('name').trim().slice(0, PLAY_LIMITS.itemName);
    const qty = Number(value('qty'));
    const desc = value('desc').slice(0, PLAY_LIMITS.itemDesc);
    const category = value('category') as PlayItem['category'];
    if (!name || !Number.isInteger(qty) || qty < 1 || qty > PLAY_LIMITS.maxQty) return;
    setBusy(true);
    void service.giveItem?.(playerId, token.id, { op: 'item-add', name, qty, desc, category }).then((ok) => {
      setMessage(ok ? `${name} entregue a ${token.name}.` : 'Não foi possível entregar o item. Confira a ficha vinculada.');
      if (ok) form.reset();
    }).finally(() => setBusy(false));
  };
  return (
    <div className="atlas-connect-panel__gift">
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>Dar item a {token.name}</Button>
      {open && <form onSubmit={submit}>
        <input name="name" aria-label="Nome do item" placeholder="Nome do item" maxLength={PLAY_LIMITS.itemName} required />
        <input name="qty" aria-label="Quantidade" type="number" min="1" max={PLAY_LIMITS.maxQty} defaultValue="1" required />
        <select name="category" aria-label="Categoria do item" defaultValue="utility">
          <option value="weapon">Arma</option><option value="equipment">Equipamento</option>
          <option value="utility">Utilidade</option><option value="consumable">Consumível</option>
        </select>
        <textarea name="desc" aria-label="Descrição do item" placeholder="Descrição para o jogador" maxLength={PLAY_LIMITS.itemDesc} rows={2} />
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Entregando…' : 'Entregar'}</Button>
      </form>}
      {message && <span role="status" className="atlas-connect-panel__note">{message}</span>}
    </div>
  );
}

/**
 * Players waiting to join, and the players in the session with the tokens they control.
 * Tokens are given on the map, with a token's "Controlled by" menu.
 */
export function OnlinePlayerList({ players, requests, control, service, summaries, sceneChips = {} }: OnlinePlayerListProps): React.ReactElement {
  const scene = usePresentedSceneSummary(summaries);
  useTokenControlVersion(control);

  const waiting = players.filter((player) => player.status === 'pending');
  const joined = players.filter((player) => player.status !== 'pending');
  const names = new Map(scene.characters.map((character) => [character.id, character.name]));

  return (
    <>
      {waiting.length > 0 && (
        <section className="atlas-connect-panel__section" aria-label="Waiting to join">
          <h3 className="atlas-connect-panel__heading">Waiting to join</h3>
          <ul className="atlas-connect-panel__players">
            {waiting.map((player) => (
              <li key={player.playerId} className="atlas-connect-panel__player" aria-label={player.name}>
                <div className="atlas-connect-panel__player-row">
                  <span className="atlas-connect-panel__name">{player.name}</span>
                  {player.client === 'obsidian' && <ObsidianMark />}
                  <IdentityMark identity={requests[player.playerId] ?? null} />
                  <Button variant="cta" size="sm" onClick={() => service.allow(player.playerId)}>Allow</Button>
                  <Button size="sm" onClick={() => service.deny(player.playerId)}>Deny</Button>
                </div>
                {player.sameNameAs && (
                  <div className="atlas-connect-panel__player-row atlas-connect-panel__same-name">
                    <span className="atlas-connect-panel__warning" role="note">{otherClientWarning(player.name, player.sameNameAs === 'connected')}</span>
                  </div>
                )}
                <SameNameRow identity={requests[player.playerId] ?? null} onLink={(same) => linkTo(service, player.playerId, same)} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="atlas-connect-panel__section" aria-label="Players">
        <h3 className="atlas-connect-panel__heading">Players</h3>
        {joined.length === 0 ? (
          <p className="atlas-connect-panel__help">No players yet. Share the link to invite them.</p>
        ) : (
          <ul className="atlas-connect-panel__players">
            {joined.map((player) => {
              const tokens = control
                ? control.tokensOf(player.playerId).flatMap((id) => {
                  const name = names.get(id);
                  return name ? [{ id, name }] : [];
                })
                : [];
              return (
                <li key={player.playerId} className="atlas-connect-panel__player" aria-label={player.name}>
                  <div className="atlas-connect-panel__player-row">
                    <span className="atlas-connect-panel__name">{player.name}</span>
                    {player.client === 'obsidian' && <ObsidianMark />}
                    {player.status === 'gone' && <span className="atlas-connect-panel__note">Disconnected</span>}
                    {sceneChips[player.playerId] && <span className="atlas-connect-panel__chip atlas-connect-panel__scene-chip">{sceneChips[player.playerId]}</span>}
                    <LabelTooltip label={`${REMOVE_PLAYER_LABEL} ${player.name}`}>
                      <Button variant="ghost" size="sm" aria-label={`${REMOVE_PLAYER_LABEL} ${player.name}`} onClick={() => service.kick(player.playerId)}>
                        <X />
                      </Button>
                    </LabelTooltip>
                  </div>
                  {tokens.length > 0 && (
                    <ul className="atlas-connect-panel__chips" aria-label={`Tokens of ${player.name}`}>
                      {tokens.map((token) => <li key={token.id} className="atlas-connect-panel__chip">{token.name}</li>)}
                    </ul>
                  )}
                  {service.giveItem && tokens.map((token) => <GiveItem key={token.id} service={service} playerId={player.playerId} token={token} />)}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
