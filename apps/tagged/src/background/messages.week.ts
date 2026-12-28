/** Your week, and the tip about a key (`tags-olsw`). Both held while presenting. */
import { LATER_KEY } from '../domain/context/news-later';
import type { TaggedDb } from '../domain/db';
import { readSection } from '../domain/settings';
import type { SiteRule } from '../domain/sites/types';
import { countClick } from '../domain/week/key-tips';
import { keptId, readWeek, type Week } from '../domain/week/week';
import type { ChromeApi } from '../platform/chrome-api';

export interface WeekMessages {
  'week.get': { args: Record<string, never>; result: Week & { onMondays: boolean } };
  'week.keepTag': { args: { id: string }; result: { done: true } };
  /** A real click on a button that shows a key, such as `S`. */
  'tips.click': { args: { key: string }; result: { tell: boolean } };
}

interface Deps {
  api: ChromeApi;
  db: TaggedDb;
  now: () => number;
  isPrivate: (url: string) => boolean;
  sites: { ready(): Promise<void>; rules(): readonly SiteRule[] };
}

export function createWeekHandlers<D extends Deps>(wire: { bad: () => Error }) {
  let clicks: Promise<unknown> = Promise.resolve();
  return {
    async 'week.get'(_raw: unknown, deps: D) {
      await deps.sites.ready();
      const { api, db, now, isPrivate } = deps;
      const week = await readWeek({ api, db, now, isPrivate, rules: () => deps.sites.rules() });
      return { ...week, onMondays: (await readSection(api, 'search')).weekLine };
    },
    async 'week.keepTag'(raw: unknown, deps: D) {
      const id = (raw as { id?: unknown } | null)?.id;
      if (typeof id !== 'string' || !(await deps.db.tags.get(id))) throw wire.bad();
      await deps.db.transaction('rw', deps.db.meta, async () => {
        const later = (await deps.db.meta.get(LATER_KEY))?.value ?? {};
        const value = { ...(later as object), [keptId(id)]: { at: deps.now() } };
        await deps.db.meta.put({ key: LATER_KEY, value });
      });
      return { done: true as const };
    },
    async 'tips.click'(raw: unknown, deps: D) {
      const key = (raw as { key?: unknown } | null)?.key;
      if (typeof key !== 'string' || !/^[A-Z]$/.test(key)) throw wire.bad();
      if (!(await readSection(deps.api, 'search')).keyTips) return { tell: false };
      // One after the other: two quick clicks are two.
      const mine = clicks.then(() => countClick(deps.api, key));
      clicks = mine.catch(() => undefined);
      return { tell: await mine };
    },
  };
}
