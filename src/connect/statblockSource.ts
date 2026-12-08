/**
 * The stat block a token links, read as Atlas reads it (`linkedCreatures` in `packages/atlas-host/src/sheets`, shared
 * with Tabletop), and each note's card as Atlas draws it (`statblockCards.ts`): what players see where their page can
 * show it, unless its template hides fields from players.
 */
import { TFile, type App, type EventRef } from 'obsidian';
import type { Character, TokenEntity } from '@atlas-vtt/api-types';
import type { StatblockSource } from '../app/online/atlas/toolParts';
import { linkedCreatures, notePath } from '../../packages/atlas-host/src/sheets/linkedCreature';
import { templateHidesFields } from '../../packages/atlas-host/src/sheets/templateSheets';
import { captureCard, cardKey, cardKeyParts, StatblockCards } from './statblockCards';

export function obsidianStatblocks(app: App): StatblockSource {
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((listener) => listener());
  const cards = new StatblockCards((key) => {
    const { notePath: path, art } = cardKeyParts(key);
    return captureCard(app, path, art);
  }, notify);
  const linked = linkedCreatures(app, {
    label: 'Atlas VTT Connect',
    onTemplatesRead: () => {
      cards.forget();
      notify();
    },
  });
  return {
    read(token: Character): unknown {
      return linked.read(token);
    },
    card(token: Character) {
      const path = typeof token.statblockPath === 'string' ? notePath(token.statblockPath) : '';
      const imagePath = typeof token.imagePath === 'string' ? token.imagePath : '';
      const art = imagePath ? { imagePath, ringColor: typeof token.ringColor === 'string' ? token.ringColor : undefined, showRing: token.showRing } : null;
      if (!path) return null;
      // Atlas's card shows every field: none where the template hides some from players (Atlas 0.9's `players`), nor
      // while its template is not read; the player gets the text sheet, which leaves them out.
      const templated = linked.templated(path);
      if (templated && (templated.template === undefined || templateHidesFields(templated.template))) return null;
      return cards.get(cardKey(path, art));
    },
    frontmatter(token: Character): Record<string, unknown> | null {
      const file = noteOf(app, token);
      const frontmatter = file ? app.metadataCache.getFileCache(file)?.frontmatter : undefined;
      return frontmatter ? { ...frontmatter } : null;
    },
    armorClass(token: TokenEntity): number | null {
      const path = typeof (token as { statblockPath?: unknown }).statblockPath === 'string' ? notePath((token as { statblockPath: string }).statblockPath) : '';
      const file = path ? app.vault.getAbstractFileByPath(path) : null;
      const frontmatter = file instanceof TFile ? app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined : undefined;
      const resources = (token as { resources?: Record<string, { current?: unknown } | undefined> }).resources;
      const raw = frontmatter?.ac ?? frontmatter?.ca ?? frontmatter?.AC ?? frontmatter?.CA ?? resources?.ac?.current ?? resources?.ca?.current;
      const base = Number(/-?\d+/.exec(typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '')?.[0]);
      if (!Number.isFinite(base)) return null;
      // The PF2e conditions plugin of this vault (off-guard, frightened…) adjusts it, where it is on.
      const conditions = (app as unknown as { plugins?: { plugins?: Record<string, { api?: { acOf?: (token: unknown, base: number) => unknown } } | undefined> } }).plugins?.plugins?.['pf2e-condicoes']?.api;
      const adjusted = typeof conditions?.acOf === 'function' ? conditions.acOf(token, base) : base;
      return typeof adjusted === 'number' && Number.isFinite(adjusted) ? adjusted : base;
    },
    async editFrontmatter(token: Character, change: (frontmatter: Record<string, unknown>) => boolean): Promise<boolean> {
      const file = noteOf(app, token);
      if (!file) return false;
      let changed = false;
      await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
        changed = change(frontmatter);
      });
      return changed;
    },
    onChange(listener: () => void): () => void {
      // Once a second at most: a note being typed in changes the cache on every keystroke.
      let timer: number | null = null;
      const changed = (): void => {
        if (timer !== null) return;
        timer = window.setTimeout(() => {
          timer = null;
          listener();
        }, 1000);
      };
      listeners.add(changed);
      const stopTemplates = linked.watchTemplates();
      const refs: EventRef[] = [
        app.metadataCache.on('changed', (file) => {
          cards.forget(file.path);
          changed();
        }),
        ...['fantasy-statblocks:bestiary:resolved', 'fantasy-statblocks:bestiary:updated'].map((name) => app.workspace.on(name as never, (() => {
          cards.forget();
          changed();
        }) as never)),
      ];
      return () => {
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
        listeners.delete(changed);
        stopTemplates();
        app.metadataCache.offref(refs[0]!);
        for (const ref of refs.slice(1)) app.workspace.offref(ref);
      };
    },
  };
}

/** The markdown note a token links, as a file of the vault; null where it links none or the note is gone. */
function noteOf(app: App, token: Character): TFile | null {
  const path = typeof token.statblockPath === 'string' ? notePath(token.statblockPath) : '';
  const file = path ? app.vault.getAbstractFileByPath(path) : null;
  return file instanceof TFile && file.extension === 'md' ? file : null;
}
