/**
 * Era das Cinzas (PF2e), GabrielSchula's fork: the Usar / Conjurar buttons of a player's card (Combat+'s buttons on
 * abilities and spells). The page asks what one does (`plan`), the player picks on the map what it needs (a target,
 * a point, a direction, nothing), and the GM's Atlas does it with Combat+ (`cast`) after checking it all again.
 */

/**
 * What the player picks for it: `self` nothing (it starts from them, an aura, a spell on themselves); `target` one
 * token or more (`count`); `point` a spot (a burst); `aim` a direction from them (a cone, a line); `gm` the GM places
 * it (a wall, a teleport, a summoning).
 */
export type UseKind = 'self' | 'target' | 'point' | 'aim' | 'gm';

export interface UsePlan {
  kind: UseKind;
  name: string;
  /** Combat+'s shape: radius, emanation, cone, line, cube. */
  shape?: string;
  /** Its size in feet (a radius, a cone's length). */
  size?: number;
  /** Its range in feet. */
  range?: number;
  /** How many targets, or spots. */
  count?: number;
}

export type UseRefusal = 'unknown' | 'map' | 'busy' | 'target' | 'range' | 'failed';

export const USE_REFUSALS: Readonly<Record<UseRefusal, string>> = {
  unknown: 'O mestre não achou o que isso faz no mapa.',
  map: 'O mestre não está com esse mapa aberto.',
  busy: 'O mestre está posicionando outra coisa; tente de novo.',
  target: 'O mestre não aceitou esse alvo.',
  range: 'Fora do alcance.',
  failed: 'Não deu certo do lado do mestre.',
};

export interface UseReply {
  useId: string;
  plan?: UsePlan;
  /** Done on the GM's map; `gm`: the GM was asked to place it. */
  done?: boolean;
  gm?: boolean;
  refused?: UseRefusal;
}

export interface ScenePointLike { x: number; y: number }

export const USE_LIMITS = { name: 120, targets: 12, useId: 64 } as const;

type Rec = Record<string, unknown>;
const isObject = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const isFeet = (value: unknown): boolean => value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000);

export const isUseId = (value: unknown): value is string => isText(value, USE_LIMITS.useId) && /^[A-Za-z0-9_-]+$/.test(value);
export const isUseName = (value: unknown): value is string => isText(value, USE_LIMITS.name);

export function isUsePoint(value: unknown): value is ScenePointLike {
  return isObject(value) && typeof value.x === 'number' && typeof value.y === 'number' && Number.isFinite(value.x) && Number.isFinite(value.y)
    && Math.abs(value.x) <= 1e7 && Math.abs(value.y) <= 1e7;
}

export function isUsePlan(value: unknown): value is UsePlan {
  return isObject(value) && ['self', 'target', 'point', 'aim', 'gm'].includes(value.kind as string) && isText(value.name, USE_LIMITS.name)
    && (value.shape === undefined || isText(value.shape, 16)) && isFeet(value.size) && isFeet(value.range)
    && (value.count === undefined || (typeof value.count === 'number' && Number.isInteger(value.count) && value.count >= 1 && value.count <= USE_LIMITS.targets));
}

export function isUseReply(value: unknown): value is UseReply {
  return isObject(value) && isUseId(value.useId) && (value.plan === undefined || isUsePlan(value.plan))
    && (value.done === undefined || typeof value.done === 'boolean') && (value.gm === undefined || typeof value.gm === 'boolean')
    && (value.refused === undefined || Object.hasOwn(USE_REFUSALS, value.refused as string));
}

/** The plan the vault's hook answers, clipped to what a page takes; null when it is not one. */
export function cleanUsePlan(value: unknown): UsePlan | null {
  if (!isObject(value)) return null;
  const plan: UsePlan = {
    kind: value.kind as UseKind,
    name: typeof value.name === 'string' ? value.name.slice(0, USE_LIMITS.name) : '',
    ...(typeof value.shape === 'string' ? { shape: value.shape.slice(0, 16) } : {}),
    ...(typeof value.size === 'number' ? { size: Math.round(value.size * 10) / 10 } : {}),
    ...(typeof value.range === 'number' ? { range: Math.round(value.range * 10) / 10 } : {}),
    ...(typeof value.count === 'number' ? { count: Math.max(1, Math.min(USE_LIMITS.targets, Math.round(value.count))) } : {}),
  };
  return isUsePlan(plan) ? plan : null;
}

/** Combat+'s name of a button ("Azagaia · 1 ação"): its name alone, as the card's Golpes name it. */
export function useBaseName(name: string): string {
  return name.split(' · ')[0]!.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The Usar / Conjurar button named `name` on a card the GM's Atlas drew (`html`): whether it is an ability's (Combat+
 * reads an ability from its words) and those words. Null when the card has no such button.
 */
export function cardUse(html: string, name: string, parser: DOMParser | null = typeof DOMParser === 'function' ? new DOMParser() : null): { ability: boolean; text: string } | null {
  if (!parser) return null;
  const doc = parser.parseFromString(html, 'text/html');
  const button = Array.from(doc.querySelectorAll<HTMLElement>('.sfx-sb-cast[data-spell]')).find((each) => each.getAttribute('data-spell') === name);
  if (!button) return null;
  const ability = button.classList.contains('is-ability');
  const block = button.closest('li, .atlas-sb-trait, p') ?? button.parentElement;
  const text = (block?.textContent ?? name).replace(/\s+/g, ' ').trim().slice(0, 4000);
  return { ability, text: text || name };
}

export const isUseRefusal = (value: unknown): value is UseRefusal => typeof value === 'string' && Object.hasOwn(USE_REFUSALS, value);
