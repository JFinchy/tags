import type { ChromeApi, Tab } from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import type { MruTracker } from '../mru';
import type { ShelfSettings } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { isStashableUrl } from '../stash/stash';
import { normalisedKey } from '../url-key';
import { type ActivitySnapshot, loadActivity } from './activity';
import { idleThreshold, type ShelfContext, type ShelfDecision, shelfDecision } from './decide';

/** What the site rules say about one tab, for the Shelf: private, and its shelf override. */
export function siteContext(
  sites: SiteLookup,
  url: string | undefined
): Pick<ShelfContext, 'private' | 'shelfOverride'> {
  if (url === undefined) return {};
  return {
    private: sites.isPrivateUrl(url),
    shelfOverride: sites.resolve(url).fields.shelf,
  };
}

/** One open tab with the Shelf's verdict. */
export interface EvaluatedTab {
  tab: Tab;
  tagged: boolean;
  decision: ShelfDecision;
  /** now minus the idle baseline, for display. */
  idleMs: number;
}

export interface Evaluation {
  tabs: EvaluatedTab[];
  activity: ActivitySnapshot;
  sessionId: string;
  /** The tabs that were read, for persisting the activity state. */
  allTabs: Tab[];
}

/** Keys of pages that have at least one tag that still exists. */
async function taggedKeys(db: TaggedDb, tabs: readonly Tab[]): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const tab of tabs) {
    if (isStashableUrl(tab.url)) keys.add(normalisedKey(tab.url));
  }
  if (keys.size === 0) return new Set();
  const [pages, tags] = await Promise.all([db.pages.bulkGet([...keys]), db.tags.toArray()]);
  const live = new Set(tags.map((t) => t.id));
  const tagged = new Set<string>();
  for (const page of pages) {
    if (page?.tagIds.some((id) => live.has(id))) tagged.add(page.key);
  }
  return tagged;
}

/** Whether this one URL's page carries a tag that still exists, read now. */
export async function isTaggedUrl(db: TaggedDb, url: string | undefined): Promise<boolean> {
  if (!isStashableUrl(url)) return false;
  const page = await db.pages.get(normalisedKey(url));
  if (!page || page.tagIds.length === 0) return false;
  const live = new Set((await db.tags.bulkGet(page.tagIds)).filter(Boolean).map((t) => t?.id));
  return page.tagIds.some((id) => live.has(id));
}

/**
 * Reads the world and decides for every open tab. Reads only: nothing is written, so the
 * palette's warning and the sweep share it. A tab first seen here has first-seen = `now`.
 */
export async function evaluateTabs(
  api: ChromeApi,
  db: TaggedDb,
  mru: Pick<MruTracker, 'activations'>,
  sessionId: string,
  settings: ShelfSettings,
  now: number,
  sites: SiteLookup
): Promise<Evaluation> {
  await sites.ready();
  const allTabs = await api.tabs.query({});
  const [activations, tagged, journal, activity] = await Promise.all([
    mru.activations(),
    taggedKeys(db, allTabs),
    db.pendingClose.toArray(),
    loadActivity(api, sessionId, allTabs, now),
  ]);
  const pending = new Set(journal.map((r) => r.key));
  const tabs = allTabs.map((tab): EvaluatedTab => {
    const ctx: ShelfContext = {
      tagged: isStashableUrl(tab.url) && tagged.has(normalisedKey(tab.url)),
      hasPendingClose: pending.has(`${sessionId}|${tab.id}`),
      lastActivated: activations.get(tab.id),
      firstSeen: activity.firstSeen.get(tab.id),
      ...siteContext(sites, tab.url),
    };
    const decision = shelfDecision(tab, ctx, settings, now);
    const baseline = decision.shelvesAt;
    const threshold = idleThreshold(ctx, settings);
    const idleMs = baseline !== undefined && threshold !== null ? now - (baseline - threshold) : 0;
    return { tab, tagged: ctx.tagged, decision, idleMs };
  });
  return { tabs, activity, sessionId, allTabs };
}
