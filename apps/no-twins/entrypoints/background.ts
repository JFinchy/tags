import type { DedupeAction } from '@tag-manager/core';
import { BrowserStorageProvider, DedupeService } from '@tag-manager/core';
import { extractDomain, findDuplicateTab, isHttpUrl, normalizeUrlForMatch } from '@tag-manager/url';
import browser, { type Tabs } from 'webextension-polyfill';
import { answerTaggedPing } from '../services/tagged-ping';

const ALLOW_LINK_MENU_ID = 'no-twins-allow-link';
const DUPLICATE_TAB_MENU_ID = 'no-twins-duplicate-tab';

export default defineBackground(() => {
  console.log('🚫👯 No Twins background initialized');

  const provider = new BrowserStorageProvider('local');
  const dedupeService = new DedupeService(provider);
  const ready = dedupeService.initialize();

  // Tabs we just created deliberately (via the context menu escape hatches) —
  // skip prevention exactly once for these, then forget them.
  const allowedOnce = new Set<number>();

  // --------------------------------------------------------------------
  // Batch consolidation: when several related tabs get resolved in quick
  // succession (e.g. three PR links opened from Slack, two of which turn
  // out to already be open), later ones chain onto wherever the first one
  // landed instead of each computing an independent target — otherwise
  // survivors end up scattered across whatever spots their originals
  // happened to occupy, and you lose track of where the first one went.
  // --------------------------------------------------------------------

  const CONSOLIDATION_WINDOW_MS = 3000;
  // Above this many tabs in one burst, it stops looking like a deliberate
  // handful of related links and starts looking like a session restore or
  // a saved tab group being reopened — neither of which should get swept
  // into consolidation.
  const CONSOLIDATION_MAX_BATCH = 5;

  interface ConsolidationAnchor {
    windowId: number;
    index: number; // where the next consolidated tab should land
    groupId?: number; // set only when the anchor point is inside a group
    timestamp: number;
    batchSize: number;
  }
  let consolidationAnchor: ConsolidationAnchor | null = null;

  // Session restore at browser startup can create a burst of tabs (some
  // possibly "duplicates" of each other) that has nothing to do with a
  // user deliberately opening related links — never consolidate during it.
  let startupSuppressUntil = 0;
  browser.runtime.onStartup.addListener(() => {
    startupSuppressUntil = Date.now() + 8000;
  });

  function consolidationSuppressed(): boolean {
    return Date.now() < startupSuppressUntil;
  }

  function getFreshAnchor(): ConsolidationAnchor | null {
    if (!consolidationAnchor) return null;
    if (Date.now() - consolidationAnchor.timestamp > CONSOLIDATION_WINDOW_MS) {
      consolidationAnchor = null;
      return null;
    }
    if (consolidationAnchor.batchSize >= CONSOLIDATION_MAX_BATCH) {
      consolidationAnchor = null;
      return null;
    }
    return consolidationAnchor;
  }

  /** Marks `afterTabId`'s current position as where the next consolidated tab should land. */
  async function recordConsolidation(
    afterTabId: number,
    groupId: number | undefined
  ): Promise<void> {
    const t = await browser.tabs.get(afterTabId).catch(() => undefined);
    if (!t || t.windowId === undefined || t.index === undefined) return;
    consolidationAnchor = {
      windowId: t.windowId,
      index: t.index + 1,
      groupId,
      timestamp: Date.now(),
      batchSize: (consolidationAnchor?.batchSize ?? 0) + 1,
    };
  }

  /**
   * A tab that isn't a duplicate of anything still gets pulled next to a
   * very recent consolidation, so tabs opened together stay visually
   * together — but it's only ever positioned near a group, never made a
   * member of one, since it has no relationship to that group at all.
   */
  async function maybeConsolidateNonDuplicate(tab: Tabs.Tab): Promise<void> {
    if (consolidationSuppressed() || tab.id === undefined) return;
    const anchor = getFreshAnchor();
    if (!anchor) return;
    await browser.tabs.move(tab.id, { windowId: anchor.windowId, index: anchor.index });
    await recordConsolidation(tab.id, undefined);
  }

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({
      id: ALLOW_LINK_MENU_ID,
      title: 'Open in new tab (allow duplicate)',
      contexts: ['link'],
    });
    browser.contextMenus.create({
      id: DUPLICATE_TAB_MENU_ID,
      title: 'Duplicate tab (allow)',
      contexts: ['page', 'action'],
    });
  });

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId === ALLOW_LINK_MENU_ID && info.linkUrl) {
      const created = await browser.tabs.create({
        url: info.linkUrl,
        index: typeof tab?.index === 'number' ? tab.index + 1 : undefined,
        windowId: tab?.windowId,
      });
      if (created.id !== undefined) allowedOnce.add(created.id);
      return;
    }
    if (info.menuItemId === DUPLICATE_TAB_MENU_ID && tab?.id !== undefined) {
      const created = await browser.tabs.duplicate(tab.id);
      if (created?.id !== undefined) allowedOnce.add(created.id);
    }
  });

  // Fixed ID so back-to-back duplicates replace the previous toast instead of stacking.
  const NOTIFICATION_ID = 'no-twins-duplicate';

  function notifyDuplicateClosed(domain: string): void {
    browser.notifications
      .create(NOTIFICATION_ID, {
        type: 'basic',
        iconUrl: browser.runtime.getURL('icon-128.png'),
        title: 'No Twins',
        message: `Tab already open — ${domain}`,
      })
      .catch((error) => console.error('No Twins: failed to show notification', error));
  }

  /**
   * Best-effort heuristic for "this tab was created via Chrome's native
   * tab-strip 'Duplicate' command": no openerTabId, same window, lands
   * immediately after the source tab, matching pinned state. Not an
   * officially documented signal — see the plan's "Open risk" section.
   */
  function looksLikeNativeDuplicate(newTab: Tabs.Tab, sourceTab: Tabs.Tab): boolean {
    return (
      newTab.openerTabId === undefined &&
      newTab.windowId === sourceTab.windowId &&
      typeof newTab.index === 'number' &&
      typeof sourceTab.index === 'number' &&
      newTab.index === sourceTab.index + 1 &&
      newTab.pinned === sourceTab.pinned
    );
  }

  /**
   * Closes the losing tab per the configured action. When keeping the OLD
   * tab, it's moved into the spot the new tab was just sitting in — same
   * window or not — so it lands next to whatever else was just opened
   * alongside it, instead of staying wherever it happened to already be.
   * If a recent consolidation already picked a spot (another duplicate
   * from the same burst), this one chains onto that spot instead, so a
   * whole burst converges on one place rather than each duplicate finding
   * its own. Focus only follows into a different window when that's not
   * required, i.e. never: crossing windows is the disruptive jump we're
   * avoiding.
   */
  async function resolveDuplicate(
    newTab: Tabs.Tab,
    oldTab: Tabs.Tab,
    action: DedupeAction
  ): Promise<void> {
    const closeNew = action === 'close-new-stay' || action === 'close-new-switch';
    const switchFocus = action === 'close-new-switch' || action === 'close-old-switch';
    const closeId = closeNew ? newTab.id : oldTab.id;
    const keepTab = closeNew ? oldTab : newTab;

    if (closeId === undefined || keepTab.id === undefined) return;

    if (switchFocus && closeNew) {
      const anchor = consolidationSuppressed() ? null : getFreshAnchor();
      const target = anchor
        ? { windowId: anchor.windowId, index: anchor.index }
        : { windowId: newTab.windowId, index: newTab.index ?? -1 };

      await browser.tabs.move(keepTab.id, target);
      await browser.tabs.remove(closeId);
      if (!consolidationSuppressed()) {
        await recordConsolidation(keepTab.id, undefined);
      }
      if (target.windowId === newTab.windowId) {
        await browser.tabs.update(keepTab.id, { active: true });
      }
      return;
    }

    await browser.tabs.remove(closeId);

    if (switchFocus) {
      await browser.tabs.update(keepTab.id, { active: true });
      if (keepTab.windowId !== undefined) {
        await browser.windows.update(keepTab.windowId, { focused: true });
      }
      if (!consolidationSuppressed()) {
        await recordConsolidation(keepTab.id, undefined);
      }
    }
  }

  /** True when a tab belongs to a Chrome tab group. */
  function isGrouped(t: Tabs.Tab): boolean {
    return typeof t.groupId === 'number' && t.groupId !== browser.tabGroups.TAB_GROUP_ID_NONE;
  }

  async function findDuplicateFor(tab: Tabs.Tab): Promise<Tabs.Tab | undefined> {
    const settings = dedupeService.getSettings();
    const matchStrategy = dedupeService.resolveMatchStrategyFor(tab.url!);

    const candidates = await browser.tabs.query(
      settings.scope === 'current-window' ? { windowId: tab.windowId } : {}
    );

    return findDuplicateTab({ id: tab.id, url: tab.url! }, candidates, matchStrategy);
  }

  /**
   * True only when handleTab is reacting to the tab's *creation* event and
   * the tab already carried its final URL at that instant. A native
   * "Duplicate tab" copies the source tab directly, so its URL is present
   * from birth. A plain new tab (Ctrl+T, new-tab button) — even one Chrome
   * happens to insert right next to the active tab — always starts blank
   * and only gets its real URL later via onUpdated. Gating on this, not
   * just index/openerTabId, is what actually separates the two cases.
   */
  async function handleTab(tab: Tabs.Tab, options: { bornWithUrl: boolean }): Promise<void> {
    await ready;
    const settings = dedupeService.getSettings();
    if (!settings.enabled) return;
    if (tab.id === undefined || !isHttpUrl(tab.url)) return;

    if (allowedOnce.has(tab.id)) {
      allowedOnce.delete(tab.id);
      return;
    }

    if (dedupeService.isSkippedByScope(tab.url)) return;

    const duplicate = await findDuplicateFor(tab);
    if (!duplicate) {
      await maybeConsolidateNonDuplicate(tab);
      return;
    }

    const domain = extractDomain(tab.url);
    const action = dedupeService.resolveActionFor(tab.url);

    // Tab groups are a stronger, more explicit signal of intentional
    // organization than our usual rules, so we never reposition a grouped
    // tab (moving it, especially across windows, would pull it out of its
    // group) — even to chain onto a different group's anchor from earlier
    // in the same burst. But the goal is still fewer tabs open overall:
    // close the new duplicate and jump to the existing grouped one,
    // wherever it is. This group's tail becomes the anchor going forward,
    // so later arrivals in the same burst land here too (see the note
    // above maybeConsolidateNonDuplicate). Any other tabs already opened
    // alongside it stay put and findable at the end of their tab strip.
    if (isGrouped(duplicate)) {
      await browser.tabs.remove(tab.id);
      await browser.tabs.update(duplicate.id!, { active: true });
      if (duplicate.windowId !== undefined) {
        await browser.windows.update(duplicate.windowId, { focused: true });
      }
      if (!consolidationSuppressed()) {
        await recordConsolidation(duplicate.id!, duplicate.groupId);
      }
      await dedupeService.recordPrevented({ domain, url: tab.url, action });
      notifyDuplicateClosed(domain);
      return;
    }

    // Only the new tab is grouped: its group wins outright. Remove the
    // stray duplicate and leave the new tab exactly where it already is,
    // no focus change needed since it's already where the user put it.
    // This group becomes the anchor too, same reasoning as above.
    if (isGrouped(tab)) {
      await browser.tabs.remove(duplicate.id!);
      if (!consolidationSuppressed()) {
        await recordConsolidation(tab.id, tab.groupId);
      }
      await dedupeService.recordPrevented({ domain, url: tab.url, action });
      notifyDuplicateClosed(domain);
      return;
    }

    const looksNative = looksLikeNativeDuplicate(tab, duplicate);
    console.log('[No Twins] duplicate detected — diagnostic info:', {
      newTabUrl: tab.url,
      matchedTabUrl: duplicate.url,
      bornWithUrl: options.bornWithUrl,
      newTab_openerTabId: tab.openerTabId,
      newTab_index: tab.index,
      matchedTab_index: duplicate.index,
      newTab_windowId: tab.windowId,
      matchedTab_windowId: duplicate.windowId,
      newTab_pinned: tab.pinned,
      matchedTab_pinned: duplicate.pinned,
      looksLikeNativeDuplicate: looksNative,
      respectNativeDuplicateSetting: settings.respectNativeDuplicate,
      willSkipAsNativeDuplicate:
        settings.respectNativeDuplicate && options.bornWithUrl && looksNative,
    });

    if (settings.respectNativeDuplicate && options.bornWithUrl && looksNative) {
      return;
    }

    await resolveDuplicate(tab, duplicate, action);
    await dedupeService.recordPrevented({ domain, url: tab.url, action });
    notifyDuplicateClosed(domain);
  }

  browser.tabs.onCreated.addListener((tab) => {
    handleTab(tab, { bornWithUrl: isHttpUrl(tab.url) })
      .then(refreshBadge)
      .catch((error) => console.error('No Twins: failed handling created tab', error));
  });

  browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (!changeInfo.url) return;
    handleTab(tab, { bornWithUrl: false })
      .then(refreshBadge)
      .catch((error) => console.error('No Twins: failed handling updated tab', error));
  });

  browser.tabs.onRemoved.addListener(() => {
    refreshBadge().catch(() => {});
  });

  async function findAllDuplicateGroups() {
    await ready;
    const settings = dedupeService.getSettings();
    const allTabs = await browser.tabs.query({});
    const groups = new Map<string, Tabs.Tab[]>();

    for (const t of allTabs) {
      if (!isHttpUrl(t.url)) continue;
      const strategy = dedupeService.resolveMatchStrategyFor(t.url);
      const key = normalizeUrlForMatch(t.url, strategy);
      const arr = groups.get(key) ?? [];
      arr.push(t);
      groups.set(key, arr);
    }

    return Array.from(groups.entries())
      .filter(([, tabs]) => tabs.length > 1)
      .map(([key, tabs]) => ({
        key,
        tabs: tabs.map((t) => ({
          id: t.id!,
          title: t.title ?? t.url ?? '',
          url: t.url!,
          favIconUrl: t.favIconUrl,
          active: !!t.active,
          windowId: t.windowId!,
        })),
      }));
  }

  async function rescanAllTabs(): Promise<void> {
    await ready;
    if (!dedupeService.getSettings().enabled) return;
    const allTabs = await browser.tabs.query({});
    for (const t of allTabs) {
      await handleTab(t, { bornWithUrl: false });
    }
  }

  async function refreshBadge(): Promise<void> {
    const groups = await findAllDuplicateGroups();
    const extraTabCount = groups.reduce((sum, group) => sum + group.tabs.length - 1, 0);
    await browser.action.setBadgeBackgroundColor({ color: '#ef4444' });
    await browser.action.setBadgeText({ text: extraTabCount > 0 ? String(extraTabCount) : '' });
  }

  browser.runtime.onStartup.addListener(() => {
    refreshBadge().catch(() => {});
  });
  ready.then(refreshBadge).catch(() => {});

  // Another extension asking whether No Twins is handling duplicates (Tagged does, to stand down).
  // Answers only `{ type: 'tagged-ping' }`, with no side effects; anything else is not claimed.
  browser.runtime.onMessageExternal.addListener((message: unknown) =>
    answerTaggedPing(message, async () => {
      await ready;
      return {
        version: browser.runtime.getManifest().version,
        dedupeEnabled: dedupeService.getSettings().enabled,
      };
    })
  );

  browser.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
    const handle = async () => {
      await ready;
      switch (message?.type) {
        case 'GET_STATE': {
          const tabs = await browser.tabs.query({});
          return {
            success: true,
            data: {
              settings: dedupeService.getSettings(),
              stats: dedupeService.getStats(),
              activity: dedupeService.getActivity(),
              openTabCount: tabs.length,
            },
          };
        }
        case 'UPDATE_SETTINGS': {
          const updated = await dedupeService.updateSettings(message.payload);
          return { success: true, data: updated };
        }
        case 'ADD_RULE': {
          const rule = await dedupeService.addRule(message.payload);
          return { success: true, data: rule };
        }
        case 'UPDATE_RULE': {
          const rule = await dedupeService.updateRule(message.payload.id, message.payload.data);
          return { success: true, data: rule };
        }
        case 'REMOVE_RULE': {
          await dedupeService.removeRule(message.payload.id);
          return { success: true };
        }
        case 'GET_DUPLICATES': {
          return { success: true, data: await findAllDuplicateGroups() };
        }
        case 'CLOSE_TAB': {
          await browser.tabs.remove(message.payload.tabId);
          return { success: true };
        }
        case 'RESCAN': {
          await rescanAllTabs();
          return { success: true };
        }
        case 'EXPORT_SETTINGS': {
          return { success: true, data: dedupeService.exportSettings() };
        }
        case 'IMPORT_SETTINGS': {
          const settings = await dedupeService.importSettings(message.payload.json);
          return { success: true, data: settings };
        }
        case 'RESET_STATS': {
          await dedupeService.resetStats();
          return { success: true };
        }
        case 'CLEAR_ACTIVITY': {
          await dedupeService.clearActivity();
          return { success: true };
        }
        default:
          return { success: false, message: `Unknown message type: ${message?.type}` };
      }
    };

    handle()
      .then((result) => {
        sendResponse(result);
        refreshBadge().catch(() => {});
      })
      .catch((error) => {
        console.error('No Twins background error:', error);
        sendResponse({ success: false, message: error?.message ?? String(error) });
      });
    return true;
  });
});
