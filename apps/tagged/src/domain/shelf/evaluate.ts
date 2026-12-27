import type { RecogniseOptions } from '@tag-manager/url';
import {
  type ChromeApi,
  TAB_GROUP_ID_NONE,
  type Tab,
  type TabGroup,
} from '../../platform/chrome-api';
import type { TaggedDb } from '../db';
import { partnerOf } from '../layouts/panes';
import type { MruTracker } from '../mru';
import type { ShelfSettings } from '../settings';
import type { SiteLookup } from '../sites/registry';
import { isStashableUrl } from '../stash/stash';
import { readProtection } from '../suspend';
import { pageIdentityKeys } from '../url-key';
import { type ActivitySnapshot, loadActivity } from './activity';
import {
  type GroupMember,
  groupDecision,
  idleThreshold,
  type ShelfContext,
  type ShelfDecision,
  shelfDecision,
} from './decide';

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
  /**
   * Set when the tab belongs to a group Shelf decides as one unit (`shelf.groups: 'unit'`): every
   * member carries the group's decision, and the sweep shelves them together or not at all.
   */
  unit?: { groupId: number; title: string; color: TabGroup['color']; size: number };
}

export interface Evaluation {
  tabs: EvaluatedTab[];
  activity: ActivitySnapshot;
  sessionId: string;
  /** The tabs that were read, for persisting the activity state. */
  allTabs: Tab[];
}

/**
 * Keys of pages that have at least one tag that still exists. A tab's identity keys are its
 * strict key plus, under "one PR = one page" (§7.17), the work-object base's key — so a page
 * stashed from the PR base counts for an open `/files` tab, and the Shelf puts it on the
 * tagged tier instead of the untagged one (review #1).
 */
async function taggedKeys(
  db: TaggedDb,
  tabs: readonly Tab[],
  options: RecogniseOptions | undefined
): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const tab of tabs) {
    if (isStashableUrl(tab.url)) {
      for (const key of pageIdentityKeys(tab.url, options)) keys.add(key);
    }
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

/**
 * Whether this one URL's page carries a tag that still exists, read now (identity keys, §7.17).
 * `collapse` is the pre-read `workCollapseOptions`: callers read it once per sweep/loop rather
 * than per tab (review R2), so this stays a pure read against `db`.
 */
export async function isTaggedUrl(
  db: TaggedDb,
  url: string | undefined,
  collapse: RecogniseOptions | undefined
): Promise<boolean> {
  if (!isStashableUrl(url)) return false;
  for (const key of pageIdentityKeys(url, collapse)) {
    const page = await db.pages.get(key);
    if (!page || page.tagIds.length === 0) continue;
    const live = new Set((await db.tags.bulkGet(page.tagIds)).filter(Boolean).map((t) => t?.id));
    if (page.tagIds.some((id) => live.has(id))) return true;
  }
  return false;
}

/**
 * A split is one unit (§7.15): a pane that is due waits until its partner is due too, and takes the
 * partner's reason for waiting. Panes of a group Shelf decides as one are already decided together.
 */
function keepSplitsWhole(tabs: EvaluatedTab[]): void {
  for (const t of tabs) {
    if (t.unit || t.decision.action !== 'shelve') continue;
    const partner = partnerOf(
      tabs.map((x) => x.tab),
      t.tab
    );
    const other = partner && tabs.find((x) => x.tab.id === partner.id);
    if (!other || other.decision.action === 'shelve') continue;
    t.decision = { ...other.decision, action: other.decision.action };
  }
}

/**
 * Reads the world and decides for every open tab. Reads only: nothing is written, so the
 * palette's warning and the sweep share it. A tab first seen here has first-seen = `now`.
 * `collapse` is the pre-read Developer identity options (§7.17), read once by the caller.
 */
export async function evaluateTabs(
  api: ChromeApi,
  db: TaggedDb,
  mru: Pick<MruTracker, 'activations'> & Partial<Pick<MruTracker, 'kept'>>,
  sessionId: string,
  settings: ShelfSettings,
  now: number,
  sites: SiteLookup,
  collapse: RecogniseOptions | undefined
): Promise<Evaluation> {
  await sites.ready();
  const allTabs = await api.tabs.query({});
  const kept = await mru.kept?.();
  const [activations, tagged, journal, activity] = await Promise.all([
    mru.activations(),
    taggedKeys(db, allTabs, collapse),
    db.pendingClose.toArray(),
    loadActivity(api, sessionId, allTabs, now),
  ]);
  const pending = new Set(journal.map((r) => r.key));
  // Group facts (shared or not, title, colour) are read only when some tab is grouped.
  const grouped = allTabs.some((t) => t.groupId !== undefined && t.groupId !== TAB_GROUP_ID_NONE);
  const groups = new Map<number, TabGroup>();
  if (grouped && settings.groups !== 'never') {
    for (const g of await api.tabGroups.query({}).catch(() => [] as TabGroup[]))
      groups.set(g.id, g);
  }
  const protect = await readProtection(api, () => now);
  const contextOf = (tab: Tab): ShelfContext => ({
    busy: protect(tab) !== undefined,
    kept: kept?.has(tab.id) === true,
    tagged:
      isStashableUrl(tab.url) && pageIdentityKeys(tab.url, collapse).some((key) => tagged.has(key)),
    hasPendingClose: pending.has(`${sessionId}|${tab.id}`),
    lastActivated: activations.get(tab.id),
    firstSeen: activity.firstSeen.get(tab.id),
    ...siteContext(sites, tab.url),
  });
  const evaluate = (tab: Tab, ctx: ShelfContext): EvaluatedTab => {
    const decision = shelfDecision(tab, ctx, settings, now);
    const baseline = decision.shelvesAt;
    const threshold = idleThreshold(ctx, settings);
    const idleMs = baseline !== undefined && threshold !== null ? now - (baseline - threshold) : 0;
    return { tab, tagged: ctx.tagged, decision, idleMs };
  };

  const unitMembers = new Map<number, Tab[]>();
  const tabs: EvaluatedTab[] = [];
  for (const tab of allTabs) {
    const gid = tab.groupId;
    const inGroup = gid !== undefined && gid !== TAB_GROUP_ID_NONE;
    const ctx = contextOf(tab);
    if (!inGroup || settings.groups === 'never') {
      tabs.push(evaluate(tab, ctx));
    } else if (settings.groups === 'tab') {
      // Like any other tab, except that a shared group's tabs never shelve.
      tabs.push(
        evaluate(tab, {
          ...ctx,
          groupPolicy: 'tab',
          sharedGroup: groups.get(gid)?.shared === true || !groups.has(gid),
        })
      );
    } else {
      const list = unitMembers.get(gid) ?? [];
      list.push(tab);
      unitMembers.set(gid, list);
    }
  }
  for (const [gid, members] of unitMembers) {
    const group = groups.get(gid);
    // A group the browser would not describe is treated as shared: fail toward leaving it alone.
    const shared = group?.shared === true || group === undefined;
    const verdict = groupDecision(
      members.map((tab): GroupMember => ({ tab, ctx: { ...contextOf(tab), sharedGroup: shared } })),
      settings,
      now
    );
    for (const tab of members) {
      tabs.push({
        tab,
        tagged: members.some((m) => contextOf(m).tagged),
        decision: verdict.decision,
        idleMs: verdict.decision.shelvesAt === undefined ? 0 : Math.max(0, now - verdict.baseline),
        unit: {
          groupId: gid,
          title: group?.title ?? '',
          color: group?.color ?? 'grey',
          size: members.length,
        },
      });
    }
  }
  keepSplitsWhole(tabs);
  const position = new Map(allTabs.map((t, i) => [t.id, i]));
  tabs.sort((a, b) => (position.get(a.tab.id) ?? 0) - (position.get(b.tab.id) ?? 0));
  return { tabs, activity, sessionId, allTabs };
}
