/**
 * A token's current hit points on a stock Atlas VTT, which has no extension API for them: written through the scene
 * store's own `updateToken`, as the GM's edit of a token's bar does. Only ever called for a player's own token after
 * their GM's Atlas checked the edit (`SheetHost`). Whatever cannot be found refuses, never guesses.
 */
import type { TokenHpSetter } from '../app/online/atlas/toolParts';

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

interface HpScene {
  mapLoaded: boolean;
  isMapLoading: boolean;
  objects: { tokens: Readonly<Record<string, unknown>> };
  updateToken?: (tokenId: string, changes: Rec) => void;
}

export interface HpView {
  readonly atlasStore: { getState(): HpScene };
}

export function stockTokenHpApi(view: (viewId: string) => HpView | null): TokenHpSetter {
  return {
    set(viewId, tokenId, current): boolean {
      const state = view(viewId)?.atlasStore.getState();
      if (!state?.mapLoaded || state.isMapLoading || typeof state.updateToken !== 'function') return false;
      const token = Object.hasOwn(state.objects.tokens, tokenId) ? state.objects.tokens[tokenId] : undefined;
      if (!isObject(token)) return false;
      try {
        const resources = isObject(token.resources) ? token.resources : null;
        if (resources && isObject(resources.hp)) {
          state.updateToken(tokenId, { resources: { ...resources, hp: { ...resources.hp, current } } });
        } else if (isObject(token.hp)) {
          state.updateToken(tokenId, { hp: { ...token.hp, current } });
        } else return false;
        return true;
      } catch (error) {
        console.warn("[Atlas VTT Connect] Could not change a token's hit points:", error);
        return false;
      }
    },
  };
}
