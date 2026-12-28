/** What I did today (`tags-73st`) and End of day (`tags-lf75`). */
import { type DayDeps as EndDeps, planWrapUp, wrapUp } from '../domain/day/end';
import { MAX_DAY_NOTE } from '../domain/day/limits';
import { pagesToday, type TodayDeps, todayText } from '../domain/day/today';
import {
  type DaySettings,
  type RemindAt,
  readDaySettings,
  updateDaySettings,
  validateDayPatch,
} from '../domain/settings/day-settings';
import type { Place } from './access';

type None = Record<string, never>;

/** The day as text, plain and with links: the same lines in the same order. */
interface Today {
  text: string;
  withLinks: string;
  pages: number;
}

export interface DayMessages {
  'day.today': { args: None; result: Today };
  /** What End of day would do now. `stays`: how many tabs stay open and why, or nothing. */
  'day.plan': {
    args: None;
    result: { tabs: number; stays: string; text: string; pages: number; remindAt: RemindAt };
  };
  /**
   * `copied`: how copying the day went, said again where the person ends up. When the tab under
   * the dialog closes that is the full page, at `#day?step=…`.
   */
  'day.end': {
    args: { note: string; close: boolean; copied?: boolean };
    result: { summary: string; step?: string };
  };
  'day.settings': { args: None; result: DaySettings };
  'day.remind': { args: { at: RemindAt }; result: DaySettings };
}

type DayDeps = TodayDeps & EndDeps;

export function createDayHandlers<D extends DayDeps, C extends { place?: Place }>(wire: {
  bad: () => Error;
  /** Throws when a private window asks: nothing typed there is kept. */
  notPrivately: (deps: D, ctx: C | undefined) => Promise<void>;
  /** The page the person is on. */
  front: (deps: D, ctx: C | undefined) => Promise<number | undefined>;
  openTagged: (deps: D, ctx: C | undefined, hash: string) => Promise<unknown>;
}) {
  const only = (raw: unknown, allowed: readonly string[]): Record<string, unknown> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wire.bad();
    if (Object.keys(raw).some((k) => !allowed.includes(k))) throw wire.bad();
    return raw as Record<string, unknown>;
  };
  const today = async (deps: D): Promise<Today> => {
    await deps.sites.ready();
    const pages = await pagesToday(deps);
    return {
      text: todayText(pages, { links: false }),
      withLinks: todayText(pages, { links: true }),
      pages: pages.length,
    };
  };

  return {
    async 'day.today'(raw: unknown, deps: D): Promise<Today> {
      only(raw, []);
      return today(deps);
    },

    async 'day.plan'(raw: unknown, deps: D): Promise<DayMessages['day.plan']['result']> {
      only(raw, []);
      const [plan, { text, pages }, { remindAt }] = await Promise.all([
        planWrapUp(deps),
        today(deps),
        readDaySettings(deps.api),
      ]);
      return { tabs: plan.close.length, stays: plan.stays, text, pages, remindAt };
    },

    async 'day.end'(raw: unknown, deps: D, ctx?: C): Promise<DayMessages['day.end']['result']> {
      const { note, close, copied } = only(raw, ['note', 'close', 'copied']);
      if (typeof note !== 'string' || typeof close !== 'boolean') throw wire.bad();
      if (copied !== undefined && typeof copied !== 'boolean') throw wire.bad();
      if (note.length > MAX_DAY_NOTE) throw wire.bad();
      await wire.notPrivately(deps, ctx);
      const place = ctx?.place ?? 'page';
      const id = crypto.randomUUID();
      const said = copied === undefined ? '' : `&copied=${copied ? 'yes' : 'no'}`;
      const { summary, step } = await wrapUp(deps, {
        id,
        note: note.replace(/\s+/g, ' ').trim(),
        close,
        place,
        hostTabId: await wire.front(deps, ctx),
        ...(place === 'page'
          ? {}
          : { land: () => wire.openTagged(deps, ctx, `#day?step=${id}${said}`) }),
      });
      return { summary, ...(step ? { step } : {}) };
    },

    async 'day.settings'(raw: unknown, deps: D): Promise<DaySettings> {
      only(raw, []);
      return readDaySettings(deps.api);
    },

    async 'day.remind'(raw: unknown, deps: D): Promise<DaySettings> {
      let patch: Partial<DaySettings>;
      try {
        patch = validateDayPatch({ remindAt: only(raw, ['at']).at });
      } catch {
        throw wire.bad();
      }
      return deps.locks.request('tagged-settings', () => updateDaySettings(deps.api, patch));
    },
  };
}
