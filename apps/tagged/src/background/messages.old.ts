/** Saved pages and bookmarks nobody opened for a long time (`tags-1k0r`). Held while presenting. */
import {
  changeBookmarks,
  listOldBookmarks,
  listOldPages,
  MAX_OLD,
  markPages,
  type OldAction,
  type OldBookmark,
  type OldChange,
  type OldDeps,
  type OldPage,
  removePages,
} from '../domain/old/old';
import type { Place } from './access';
import { recordHistorySafe } from './history-wire';

type None = Record<string, never>;
export interface OldMessages {
  'old.pages': { args: None; result: { pages: OldPage[]; total: number } };
  'old.do': {
    args: { keys: string[]; action: OldAction };
    result: { summary: string; step?: string };
  };
  'old.bookmarks': {
    args: None;
    result: {
      never: OldBookmark[];
      year: OldBookmark[];
      total: { never: number; year: number };
    };
  };
  'old.doBookmarks': {
    args: { ids: string[]; action: 'keep' | 'archive' | 'remove' };
    result: { summary: string; step?: string };
  };
}

const DID: Record<OldAction, string> = {
  keep: 'Kept',
  archive: 'Archived',
  remove: 'Removed',
  back: 'Brought back',
};
const GONE = 'That is no longer there. Nothing was changed.';

export function createOldHandlers<
  D extends OldDeps & { sites: { ready(): Promise<void> } },
  C extends { place?: Place },
>(wire: { bad: () => Error }) {
  const fields = (raw: unknown, name: 'keys' | 'ids', actions: readonly string[]) => {
    const a = raw as Record<string, unknown> | null;
    const list = a?.[name];
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      list.length > MAX_OLD ||
      !list.every((k): k is string => typeof k === 'string' && k !== '' && k.length <= 8192) ||
      typeof a?.action !== 'string' ||
      !actions.includes(a.action)
    ) {
      throw wire.bad();
    }
    return { list: [...new Set(list)], action: a.action };
  };
  /** Notes the step in the transaction of the change, and remembers its id for the answer. */
  const recorder = (deps: D, ctx: C | undefined, action: string, label: (n: number) => string) => {
    const done: { step?: string } = {};
    const record = async (changes: readonly OldChange[]) => {
      if (changes.length === 0) return;
      const row = await recordHistorySafe(deps.db, {
        kind: 'pages.old',
        label: label(changes.length),
        place: ctx?.place ?? 'dialog',
        at: deps.now(),
        urls: changes.map((c) => c.url),
        isPrivate: deps.isPrivate,
        parts: changes.map((payload, i) => ({ id: `p-${i}`, payload })),
      });
      if (row) done.step = row.id;
      // Undo is promised for these, so without it nothing goes.
      else if (action === 'remove') throw new Error('the step could not be saved');
    };
    return { done, record };
  };
  /** “One page”, or how many. */
  const named = (n: number, title: string | undefined, word: string) =>
    n === 1 && title ? `“${title}”` : `${n} ${word}${n === 1 ? '' : 's'}`;

  return {
    async 'old.pages'(_raw: unknown, deps: D) {
      await deps.sites.ready();
      return listOldPages(deps);
    },
    async 'old.do'(raw: unknown, deps: D, ctx?: C) {
      const { list, action } = fields(raw, 'keys', Object.keys(DID));
      // Taking pages away for good is only offered where the whole list is.
      if (action === 'remove' && ctx?.place !== 'page') throw wire.bad();
      await deps.sites.ready();
      const titles = new Map(
        (await deps.db.pages.bulkGet(list)).flatMap((p) => (p ? [[p.key, p.name || p.title]] : []))
      );
      const only = titles.size === 1 ? [...titles.values()][0] : undefined;
      const label = (n: number) => `${DID[action as OldAction]} ${named(n, only, 'page')}`;
      const { done, record } = recorder(deps, ctx, action, label);
      const { changes, stuck } =
        action === 'remove'
          ? await removePages(deps, list, record)
          : { changes: await markPages(deps, list, action as 'keep', record), stuck: 0 };
      if (changes.length === 0) return { summary: GONE };
      const more = stuck
        ? '. A bookmark could not be removed, so it may come back.'
        : action === 'keep'
          ? '. Tagged asks again in half a year.'
          : '';
      return { summary: `${label(changes.length)}${more}`, ...done };
    },
    async 'old.bookmarks'(_raw: unknown, deps: D) {
      await deps.sites.ready();
      return listOldBookmarks(deps);
    },
    async 'old.doBookmarks'(raw: unknown, deps: D, ctx?: C) {
      const { list, action } = fields(raw, 'ids', ['keep', 'archive', 'remove']);
      await deps.sites.ready();
      const [first] = list;
      const title =
        list.length === 1 && first
          ? (await deps.api.bookmarks.get(first).catch(() => undefined))?.title
          : undefined;
      const word = action === 'remove' ? 'Deleted' : 'Archived';
      const label = (n: number) => `${word} ${named(n, title, 'bookmark')}`;
      const { done, record } = recorder(deps, ctx, action, label);
      const changes = await changeBookmarks(deps, list, action as 'keep', record);
      if (action === 'keep') return { summary: `Kept ${named(list.length, title, 'bookmark')}` };
      if (changes.length === 0) return { summary: GONE };
      return { summary: label(changes.length), ...done };
    },
  };
}
