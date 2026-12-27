import { getOrCreateSessionId } from '../../platform/session';
import type { ShelfLogEntry, TaggedDb } from '../db';
import { splitIdOf } from '../layouts/panes';
import { readEffectiveShelfSettings } from '../performance/shelf-scale';
import {
  groupsNoticePending,
  readShelfSettings,
  type ShelfSettings,
  workCollapseOptions,
} from '../settings';
import { pageIdentityKeys } from '../url-key';
import { type LastSweep, readLastSweep } from './activity';
import { evaluateTabs } from './evaluate';
import { listShelfLog, SHELF_LOG_MAX_AGE_MS } from './log';
import { SHELF_ALARM, type ShelfDeps } from './sweep';

/** An open tab Shelf will close soon (a warning) or is about to (overdue, waiting for a sweep). */
export interface UpcomingTab {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  /** When it shelves. At or before `now` means it goes at the next sweep. */
  shelvesAt: number;
  idleMs: number;
  tagged: boolean;
  /** The page's tag names, so "Tag to keep" adds to them instead of replacing them. */
  tagNames: string[];
  /**
   * Set when the tab belongs to a group that shelves as one unit: every member of the group
   * carries the same `shelvesAt`, and the Shelf view lists the group as one row.
   */
  group?: { id: number; title: string; color: string; size: number };
  /** A pane of a split view: "Shelve now" takes the other pane with it (§7.15). */
  split?: boolean;
}

export interface ShelfPreview {
  now: number;
  settings: ShelfSettings;
  /** False when `storage.sync` could not be read (the defaults, Shelf off, are shown). */
  settingsOk: boolean;
  /** Low power is on and Shelf is on: the idle times below are 4x shorter than `settings` says. */
  lowPower?: boolean;
  /** When the next sweep fires, if an alarm is scheduled. */
  nextSweepAt?: number;
  upcoming: UpcomingTab[];
  /** Tabs the person said to keep open. */
  kept: Array<{ tabId: number; url: string; title: string }>;
  /** The last sweep's time and, if it closed nothing on purpose, why. */
  lastSweep?: LastSweep;
  /** The undo list, newest first, last 7 days. */
  recent: ShelfLogEntry[];
  /** Owed: the one-time "Shelf can now shelve idle tab groups" notice (grandfathered users). */
  groupsNotice?: boolean;
}

export const GROUPS_NOTICE_DISMISSED_KEY = 'shelfGroupsNoticeDismissed';

async function groupsNoticeDismissed(db: TaggedDb): Promise<boolean> {
  return (await db.meta.get(GROUPS_NOTICE_DISMISSED_KEY)) !== undefined;
}

export async function dismissGroupsNotice(db: TaggedDb): Promise<void> {
  await db.meta.put({ key: GROUPS_NOTICE_DISMISSED_KEY, value: true });
}

/** Read-only: what the Shelf view shows. Writes nothing, so it is safe to call on every render. */
export async function shelfPreview(deps: Omit<ShelfDeps, 'locks'>): Promise<ShelfPreview> {
  const { api, db } = deps;
  const now = deps.now();
  const { settings: configured, ok } = await readShelfSettings(api);
  // What the person configured is what the view shows; what is acted on may be scaled (low power).
  const { settings } = await readEffectiveShelfSettings(api);
  const scaled = settings.untaggedIdleMs !== configured.untaggedIdleMs;
  const alarm = settings.enabled
    ? await api.alarms.get(SHELF_ALARM).catch(() => undefined)
    : undefined;
  const log = await listShelfLog(db);
  const recent = log.filter((e) => e.shelvedAt >= now - SHELF_LOG_MAX_AGE_MS);
  const lastSweep = await readLastSweep(api);
  const base = {
    now,
    settings: configured,
    settingsOk: ok,
    ...(scaled ? { lowPower: true } : {}),
    nextSweepAt: alarm?.scheduledTime,
    recent,
    ...((await groupsNoticePending(api)) && !(await groupsNoticeDismissed(db))
      ? { groupsNotice: true }
      : {}),
    ...(lastSweep ? { lastSweep } : {}),
  };
  if (!settings.enabled) return { ...base, upcoming: [], kept: [] };
  const sessionId = await getOrCreateSessionId(api);
  const collapse = await workCollapseOptions(api);
  const evaluation = await evaluateTabs(
    api,
    db,
    deps.mru,
    sessionId,
    settings,
    now,
    deps.sites,
    collapse
  );
  const tagNameOf = new Map((await db.tags.toArray()).map((t) => [t.id, t.name]));
  const pageKeys = evaluation.tabs.flatMap((t) =>
    t.tagged && t.tab.url !== undefined ? pageIdentityKeys(t.tab.url, collapse) : []
  );
  const pages = new Map(
    (await db.pages.bulkGet([...new Set(pageKeys)])).flatMap((p) =>
      p ? [[p.key, p] as const] : []
    )
  );
  // The page that made the tab tagged: the first identity key whose record still carries a
  // live tag (its own strict key first, the work-object base's next — §7.17), so an untagged
  // sibling record never hides the tags the base page carries.
  const pageOf = (url: string) => {
    const found = pageIdentityKeys(url, collapse)
      .map((key) => pages.get(key))
      .filter((p) => p !== undefined);
    return found.find((p) => p.tagIds.some((id) => tagNameOf.has(id))) ?? found[0];
  };
  const upcoming = evaluation.tabs
    .filter((t) => t.decision.action !== 'keep' && t.decision.shelvesAt !== undefined)
    .map(
      (t): UpcomingTab => ({
        tabId: t.tab.id,
        windowId: t.tab.windowId,
        url: t.tab.url ?? '',
        title: t.tab.title || t.tab.url || '',
        shelvesAt: t.decision.shelvesAt as number,
        idleMs: t.idleMs,
        tagged: t.tagged,
        ...(t.unit
          ? {
              group: {
                id: t.unit.groupId,
                title: t.unit.title,
                color: t.unit.color,
                size: t.unit.size,
              },
            }
          : {}),
        ...(splitIdOf(t.tab) === undefined ? {} : { split: true }),
        tagNames: (t.tab.url !== undefined ? (pageOf(t.tab.url)?.tagIds ?? []) : [])
          .map((id) => tagNameOf.get(id))
          .filter((n): n is string => n !== undefined),
      })
    )
    .sort((a, b) => a.shelvesAt - b.shelvesAt);
  const marked = await deps.mru.kept?.();
  const kept = evaluation.tabs
    .filter((t) => marked?.has(t.tab.id) && !deps.sites.isPrivateUrl(t.tab.url ?? ''))
    .map(({ tab }) => ({ tabId: tab.id, url: tab.url ?? '', title: tab.title || tab.url || '' }));
  return { ...base, upcoming, kept };
}

/** tab id to `shelvesAt`, for tabs inside the warning window (palette badges). Never throws. */
export async function shelfWarnings(deps: Omit<ShelfDeps, 'locks'>): Promise<Map<number, number>> {
  try {
    const { settings } = await readEffectiveShelfSettings(deps.api);
    if (!settings.enabled) return new Map();
    const sessionId = await getOrCreateSessionId(deps.api);
    const collapse = await workCollapseOptions(deps.api);
    const evaluation = await evaluateTabs(
      deps.api,
      deps.db,
      deps.mru,
      sessionId,
      settings,
      deps.now(),
      deps.sites,
      collapse
    );
    const out = new Map<number, number>();
    for (const t of evaluation.tabs) {
      if (t.decision.action !== 'keep' && t.decision.shelvesAt !== undefined) {
        out.set(t.tab.id, t.decision.shelvesAt);
      }
    }
    return out;
  } catch {
    return new Map();
  }
}
