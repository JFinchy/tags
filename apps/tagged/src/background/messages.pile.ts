/** The `pile.*` messages (`tags-teus`): what a pasted text holds, and doing something with it. */
import { syncTitlesForPages } from '../domain/bookmarks';
import { DATA_LOCK } from '../domain/data/import';
import type { TaggedDb } from '../domain/db';
import { beginHistoryStep, finishHistoryStep, recordHistoryInTx } from '../domain/history/store';
import type { PileTab } from '../domain/pile/history';
import {
  MAX_PILE_OPEN,
  MAX_PILE_TAGS,
  type PileInput,
  type PileLink,
  type PileSaved,
  readPile,
  savePile,
} from '../domain/pile/pile';
import { linkLines, MAX_PASTE_CHARS } from '../domain/reading/links';
import { workCollapseOptions } from '../domain/settings';
import type { SiteLookup } from '../domain/sites/registry';
import { discardWhenCommitted } from '../domain/snapshots/lazy';
import { suggestEmojiForName } from '../domain/tags/emoji';
import { sameTag } from '../domain/tags/match';
import { newTagName } from '../domain/tags/tags';
import { isHttpUrl } from '../domain/url-key';
import { findByName, listWorkspaces } from '../domain/workspaces/store';
import { MAX_WORKSPACES } from '../domain/workspaces/types';
import type { ChromeApi, Tab } from '../platform/chrome-api';
import type { LockManager } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import type { Place } from './access';
import { privateOnlyKeys } from './messages.reading';

export type PileAs = 'save' | 'open' | 'space';

export interface PileMessages {
  'pile.look': {
    args: { text: string };
    /** `private` counts what is left out. It is never named. */
    result: { links: PileLink[]; private: number };
  };
  'pile.do': {
    args: { text: string; as: PileAs; tags: string[] };
    /** `rest`: the links over the limit, for the next press. No `step`: nothing was changed. */
    result: { summary: string; step?: string; rest?: string };
  };
}

export type PileHandlerDeps = {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  now: () => number;
  sites: Pick<SiteLookup, 'ready'>;
  isPrivate: (url: string) => boolean;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** Titles in History belong to rows of tabs; a pile of saved pages only says how many. */
const urlsOf = (links: ReadonlyArray<{ url: string }>) => links.map((l) => l.url);

export function createPileHandlers<Ctx, D extends PileHandlerDeps>(wire: {
  bad: () => Error;
  requirePage: (ctx: Ctx | undefined) => void;
  placeOf: (ctx: Ctx | undefined) => Place | undefined;
  /** Whether Tagged was opened in a private window: nothing from there is kept. */
  fromPrivate: (deps: D, ctx: Ctx | undefined) => Promise<boolean>;
}) {
  const { bad } = wire;
  const read = async (deps: D, ctx: Ctx | undefined, text: unknown) => {
    if (typeof text !== 'string' || text.length > MAX_PASTE_CHARS) throw bad();
    await deps.sites.ready();
    const tabs = (await deps.api.tabs.query({})).flatMap((t) => {
      const url = t.url || t.pendingUrl;
      return !t.incognito && isHttpUrl(url) ? [{ url, title: t.title ?? '' }] : [];
    });
    const work = await workCollapseOptions(deps.api);
    const secret = await wire.fromPrivate(deps, ctx);
    const pile = await readPile(
      { db: deps.db, isPrivate: (u) => secret || deps.isPrivate(u) },
      text,
      tabs,
      await privateOnlyKeys(deps.api),
      work
    );
    return { pile, work };
  };
  const tagsOf = (raw: unknown): string[] => {
    if (!Array.isArray(raw) || raw.length > MAX_PILE_TAGS) throw bad();
    try {
      return [...new Set(raw.map((t) => newTagName(typeof t === 'string' ? t : '')))];
    } catch {
      throw bad();
    }
  };

  /** Opens the pages in the background, then unloads them. Each is in History before it opens. */
  const openAll = async (deps: D, step: string, links: readonly PileLink[]) => {
    const tabs: Tab[] = [];
    const patches: Record<string, { tabId: number }> = {};
    for (const [i, link] of links.entries()) {
      const tab = await deps.api.tabs.create({ url: link.url, active: false }).catch(() => null);
      if (!tab) continue;
      tabs.push(tab);
      patches[`tab-${i}`] = { tabId: tab.id };
    }
    // Chrome may give an unloaded tab another number.
    const settled = await discardWhenCommitted(deps.api, tabs).catch(() => []);
    const renamed = new Map(settled.map((s, i) => [tabs[i]?.id, s?.tab.id]));
    for (const p of Object.values(patches)) p.tabId = renamed.get(p.tabId) ?? p.tabId;
    return { opened: tabs.length, patches, step };
  };

  return {
    async 'pile.look'(raw: { text?: unknown }, deps: D, ctx?: Ctx) {
      wire.requirePage(ctx);
      const { pile } = await read(deps, ctx, raw?.text);
      return { links: pile.links, private: pile.private };
    },

    async 'pile.do'(raw: { text?: unknown; as?: unknown; tags?: unknown }, deps: D, ctx?: Ctx) {
      wire.requirePage(ctx);
      const as = raw?.as;
      if (as !== 'save' && as !== 'open' && as !== 'space') throw bad();
      const tags = tagsOf(raw.tags);
      const { pile, work } = await read(deps, ctx, raw.text);
      if (pile.links.length === 0) return { summary: 'There is nothing in it to save or open.' };
      const [first] = tags;
      if (as === 'space' && first === undefined) throw bad();

      const fresh = as === 'open' ? pile.links.filter((l) => l.have !== 'open') : pile.links;
      const links = as === 'open' ? fresh.slice(0, MAX_PILE_OPEN) : fresh;
      const over = [...(as === 'open' ? fresh.slice(MAX_PILE_OPEN) : []), ...pile.over];
      const rest = over.length > 0 ? { rest: linkLines(over) } : {};
      const input: PileInput = { links: [...links], tags };
      if (as === 'space' && first !== undefined) {
        const name = first.charAt(0).toUpperCase() + first.slice(1);
        const same = await findByName(deps.db, name);
        if (same && !same.include.some((t) => sameTag(t, first))) {
          return {
            summary: `A workspace “${same.name}” exists without #${first}. Use another tag.`,
          };
        }
        if (!same && (await listWorkspaces(deps.db)).length >= MAX_WORKSPACES) {
          return { summary: 'There are too many workspaces to add one.' };
        }
        const [emoji] = suggestEmojiForName(name, 1);
        input.space = { name, ...(emoji ? { emoji } : {}) };
      }
      // Pages that are open already still get the tags.
      if (as === 'open' && tags.length > 0) {
        input.links = [...pile.links.filter((l) => l.have === 'open'), ...links];
      }

      const id = crypto.randomUUID();
      const withTags = tags.length > 0 ? ` with ${tags.map((t) => `#${t}`).join(' ')}` : '';
      const known = as === 'open' ? pile.links.length - fresh.length : 0;
      const wasOpen = known > 0 ? `, ${known} already open` : '';
      const left = over.length > 0 ? `. ${over.length} more are still in the box` : '';
      const say = (n: number) =>
        `${as === 'open' ? 'Opened' : 'Saved'} ${plural(n, 'page')}${withTags}${as === 'space' ? ', now a workspace' : ''}${wasOpen}`;
      const sessionId = await getOrCreateSessionId(deps.api);
      const row = (saved?: PileSaved) => ({
        id,
        kind: 'links.pile' as const,
        label: say(links.length),
        place: wire.placeOf(ctx) ?? 'dialog',
        at: deps.now(),
        urls: urlsOf(input.links),
        isPrivate: deps.isPrivate,
        parts: [
          ...(saved ? [{ id: 'saved', payload: { saved } }] : []),
          ...(as === 'open' ? links : []).map((l, i) => ({
            id: `tab-${i}`,
            payload: { url: l.url, title: l.title, sessionId } satisfies PileTab,
          })),
        ],
      });

      const saves = as !== 'open' || tags.length > 0;
      if (saves) {
        const saved = await deps.locks.request(DATA_LOCK, () =>
          savePile(deps, input, work, (s) =>
            as === 'open' ? beginHistoryStep(deps.db, row(s)) : recordHistoryInTx(deps.db, row(s))
          )
        );
        await syncTitlesForPages(
          deps,
          saved.tagged.map((t) => t.key)
        ).catch(() => undefined);
      }
      if (as !== 'open') return { summary: `${say(links.length)}${left}`, step: id, ...rest };
      if (!saves) {
        if (links.length === 0) return { summary: 'All of them are open already.' };
        await beginHistoryStep(deps.db, row());
      }
      const { opened, patches } = await openAll(deps, id, links);
      const done = [...(saves ? ['saved'] : []), ...Object.keys(patches)];
      await finishHistoryStep(deps.db, id, done, say(opened), undefined, patches);
      return { summary: `${say(opened)}${left}`, step: id, ...rest };
    },
  };
}
