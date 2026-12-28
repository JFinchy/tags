import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { purgePrivateTidyUndo } from '../ai/tidy-undo';
import { purgePrivateUndo } from '../bulk/purge';
import { purgePrivateLinkHolds } from '../context/dead-links';
import { purgePrivateMergeUndo } from '../context/duplicates';
import { purgePrivateTagOffers } from '../context/group-watch';
import { purgePrivateLearned } from '../context/learned';
import { purgePrivateLeft as purgePrivateDay } from '../day/left';
import type { TaggedDb } from '../db';
import { purgePrivateAutoUsers } from '../dev/auto-user';
import { purgePrivatePresetMemory } from '../dev/presets';
import { purgePrivateClosedDuplicate } from '../duplicates/engine';
import { purgePrivateOpenings } from '../duplicates/opened';
import { purgePrivateGithub } from '../github/store';
import { purgePrivateHistory } from '../history/purge';
import { purgePrivateImport } from '../import/job';
import { purgePrivatePairs } from '../layouts/pairs';
import type { MruTracker } from '../mru';
import { purgePrivateFolderTags } from '../onboarding/folder-tags';
import { purgePrivateOpenings as purgePrivateOpeningTimes } from '../openings/store';
import { releasePrivate } from '../presenting/put-away';
import { purgePrivateSteps } from '../project/run';
import { purgePrivateReading } from '../reading/store';
import { purgePrivateRefusals } from '../refusals/store';
import { purgePrivateRecent } from '../retrieval/counter';
import { purgePrivateDerived } from '../search/store';
import { purgePrivateActivity } from '../shelf/activity';
import { purgePrivateShelfUndo } from '../shelf/purge';
import { purgePrivateSnapshots } from '../snapshots/purge';
import { purgePrivateSnoozes } from '../snooze/purge';
import { purgePrivateKept } from '../stored/kept';
import { purgePrivateLeft } from '../workspaces/left';
import { purgePrivateClaims } from './memory';
import { purgePrivateRouting } from './routing';

export interface PurgeContext {
  api: ChromeApi;
  db: TaggedDb;
  locks: LockManager;
  mru: Pick<MruTracker, 'flush'>;
  isPrivate: (url: string) => boolean;
}

export type PrivateStore = { purge: (c: PurgeContext) => unknown } | { exempt: string };

// One function per purge: several stores can share it, and it then runs once.
const mru = (c: PurgeContext) => c.mru.flush();
// One transaction for the queue and its Undo record.
const reading = (c: PurgeContext) => purgePrivateReading(c.db, c.isPrivate);
const derived = (c: PurgeContext) => purgePrivateDerived(c.db, c.isPrivate, Date.now());
const shelfUndo = (c: PurgeContext) => purgePrivateShelfUndo(c, c.isPrivate);
const imported = (c: PurgeContext) => purgePrivateImport(c, c.isPrivate);
const folderTags = (c: PurgeContext) => purgePrivateFolderTags(c, c.isPrivate);

const NO_PAGE_DATA = 'Numbers, ids, times or switches only: no URL, title or note.';
const OWN_WORDS = 'What the person typed as a rule or setting; removing it would remove the rule.';
const none = { exempt: NO_PAGE_DATA };
const own = { exempt: OWN_WORDS };

/**
 * Every place Tagged stores something (§7.16 rule 5): `db:` a table, `meta:` a row of the meta
 * table, `local:`, `session:` and `sync:` a storage key (or key prefix). A new one must be added
 * here; `private-stores.test.ts` fails until it is.
 */
export const PRIVATE_STORES: Record<string, PrivateStore> = {
  'db:pendingClose': {
    exempt: 'The write-ahead close journal (§7.16 rule 1): dropping a row could lose a tab.',
  },
  'db:meta': { exempt: 'Listed row by row below as `meta:` entries.' },
  'db:tags': { exempt: 'Tag names the person keeps: no URL, title or note.' },
  'db:pages': {
    exempt: 'Saved pages: hidden while the site is private, back when the rule is removed.',
  },
  // The list of saved pages stays; the tabs held for the Shelf's Undo go.
  'db:stashedGroups': { purge: shelfUndo },
  'db:shelfLog': { purge: shelfUndo },
  'db:snapshots': { purge: (c) => purgePrivateSnapshots(c, c.isPrivate) },
  'db:siteNotes': own,
  'db:savedPaths': own,
  'db:refusals': { purge: (c) => purgePrivateRefusals(c.db, c.isPrivate) },
  'db:history': { purge: (c) => purgePrivateHistory(c.db, c.isPrivate, c.locks) },
  'db:openings': { purge: (c) => purgePrivateOpeningTimes(c.db, c.isPrivate) },
  // Finished ones only: a pending wake must still reopen its tab.
  'db:snoozes': { purge: (c) => purgePrivateSnoozes(c.db, c.isPrivate) },
  'db:devEnvironments': own,
  'db:queryPresets': own,
  'db:authProfiles': own,
  // The steps of a routine, each about a page, and the ticks of the one that is going.
  'db:workspaces': { purge: (c) => purgePrivateSteps(c.db, c.isPrivate) },
  'db:workspaceLeft': { purge: (c) => purgePrivateLeft(c.db, c.isPrivate) },
  // The tab opens again, out of view: an address may not stay, and a tab may not be lost.
  'db:putAway': { purge: (c) => releasePrivate(c) },
  'db:learned': { purge: (c) => purgePrivateLearned(c.db, c.isPrivate) },
  'db:embeddings': { purge: derived },
  'db:excerpts': { purge: derived },
  'db:summaries': { purge: derived },

  'db:reading': { purge: reading },
  'meta:reading.undo': { purge: reading },
  'local:tagged.reading': none,
  'local:tagged.keyTips': none,

  'db:splitPairs': { purge: (c) => purgePrivatePairs(c.db, c.isPrivate) },

  'meta:importers.job': { exempt: NO_PAGE_DATA },
  'meta:importers.items': { purge: imported },
  'meta:importers.batch.': { purge: imported },
  'meta:importers.made': { exempt: NO_PAGE_DATA },
  'meta:importers.next': { exempt: NO_PAGE_DATA },
  'meta:importers.undone': { exempt: NO_PAGE_DATA },
  'meta:folderTags.job': { exempt: 'Counts, and the names of the tags it made.' },
  'meta:folderTags.items': { purge: folderTags },
  'meta:folderTags.batch.': { purge: folderTags },
  'meta:setup.state': none,
  'meta:bulkUndo': { purge: (c) => purgePrivateUndo(c, c.isPrivate) },
  'meta:tagged.tidy.undo': { purge: (c) => purgePrivateTidyUndo(c, c.isPrivate) },
  'meta:archive.mergeUndo': { purge: (c) => purgePrivateMergeUndo(c.db, c.isPrivate) },
  'meta:retrievals.weekly': { purge: (c) => purgePrivateRecent(c.db, c.isPrivate) },
  'meta:tagged.meaning.failed': { purge: derived },
  'meta:tagged.meaning.generation': none,
  'meta:groupUndo': none,
  'meta:tags.undo': {
    exempt: 'Tag names, ids and hashes of page keys and rule ids: no URL, title or note.',
  },
  'meta:tags.pending': { exempt: 'Tag names, site-rule ids and hashes of page keys.' },
  'meta:tags.nestedNote': none,
  'meta:news.later': { exempt: 'Ids and hashes of what was put off: no URL, title or note.' },
  'meta:workspaces.run': { purge: (c) => purgePrivateSteps(c.db, c.isPrivate) },
  'meta:day.left': { purge: (c) => purgePrivateDay(c.db, c.isPrivate) },
  'meta:bookmarks.kept': { exempt: 'Ids of bookmarks and when they were kept: no URL or title.' },
  'meta:notice': { exempt: 'Fixed sentences with counts: no URL, title or note.' },
  'meta:taggedFolderId': none,
  'meta:shelfFolderId': none,
  'meta:shelfGroupTrim|': none,
  'meta:shelfGroupsNoticeDismissed': none,
  'meta:snoozeBackBadge': none,
  'meta:snoozeBackWhy': { exempt: 'Ids of snoozes, which are purged themselves.' },

  'session:tagged.autoUsers': { purge: (c) => purgePrivateAutoUsers(c, c.isPrivate) },
  'local:tagged.mru.local': { purge: mru },
  'local:tagged.shelf.seen': { purge: (c) => purgePrivateActivity(c.api, c.isPrivate) },
  'local:tagged.memory.claims': { purge: (c) => purgePrivateClaims(c.api, c.isPrivate) },
  'local:tagged.shelf.lastSweep': none,
  'local:tagged.crash': none,
  'local:tagged.ai': { exempt: 'The address, model and key of the local AI server only.' },
  'local:tagged.meaning': none,
  'local:tagged.calm.switches': none,
  'local:tagged.github.token': { exempt: 'The access token only; no page data.' },
  'local:tagged.github.state': { exempt: 'The account name, request times and error codes only.' },
  'local:tagged.meaning.model': none,
  'local:tagged.adopted': none,
  'local:tagged.lowpower.log': none,
  // Written by the pages, not the worker.
  'local:ui.moved': none,
  'local:ui.next': none,
  'local:tagged.sites.mirror': own,
  'local:tagged.sites.localOnly': own,
  'local:taggedWorkspaceLinkRecords': {
    exempt: 'Titles and colours of workspace and thread groups, named by the person.',
  },
  'local:workspace.switchWarned': none,
  'session:tagged.activeWorkspace': {
    exempt: 'Active workspace id, name, colour, emoji and window id only: no page data.',
  },

  'session:tagged.openedWorkspace': { exempt: 'A workspace id and a time: no page data.' },
  'session:tagged.storedUndo.': { purge: (c) => purgePrivateKept(c.api, c.isPrivate) },
  'session:tagged.pickup': none,
  'session:tagged:small-windows': { exempt: 'Ids of windows: no page data.' },
  'session:tagged.putBack': { exempt: 'Ids of tabs and when they came back, and nothing else.' },
  'session:tagged.putAside': {
    exempt: 'Ids and places of tabs, and the names the person gave their groups.',
  },

  'session:tagged.tagOffers': { purge: (c) => purgePrivateTagOffers(c.api, c.isPrivate) },
  'session:tagged.dup.closed': { purge: (c) => purgePrivateClosedDuplicate(c.api, c.isPrivate) },
  'session:tagged.dup.opening': { purge: (c) => purgePrivateOpenings(c.api, c.isPrivate) },
  'session:tagged.linkHosts': { purge: (c) => purgePrivateLinkHolds(c.api, c.isPrivate) },
  'session:devPreset:': { purge: (c) => purgePrivatePresetMemory(c.api, c.isPrivate) },
  'session:tagged.layout.undo': {
    exempt: 'Window places, tab ids and the titles the person gave their tab groups.',
  },
  'local:tagged.calm.lightened': none,
  'local:tagged.calm.picked': none,
  'local:tagged.calm.paused': none,
  'session:tagged.calm.spell': none,
  'session:tagged.calm.active': none,
  'session:tagged.route.seen': { purge: purgePrivateRouting },
  'session:tagged.route.started': none,
  'session:tagged.mru.session': none,
  'session:tagged.setup.pressed': none,
  'session:tagged.been.restored': none,
  'session:tagged.popoverCap.v1.': {
    exempt:
      'A token hash and origin for an open popover, gone with the tab; none for a private window.',
  },
  'session:tagged.shelf.firstSeen': none,
  'session:taggedSessionId': none,
  // Per tab id, a hash of the URL: which tabs asked "Leave site?".
  'session:closeAsked:': none,
  // For a normal window, only that the tab was asked: it outlives a reload of the extension.
  'local:closeAsked:': none,
  'session:tagged.popupTagAt': none,
  'session:tagged.crash.session': none,
  'session:tagged.lastGroup': none,
  'session:tagged.groups.collapsed': none,
  'session:taggedWorkspaceLinks': none,
  'session:taggedWorkspaceRenames': {
    exempt: 'New names the person typed for workspace and thread groups.',
  },
  'session:taggedWorkspaceUngrouped': none,
  'session:taggedWorkspaceRelinked': none,
  'session:tagged.dup.of': none,
  'session:tagged.dup.sessionSeen': none,
  'session:tagged.noTwins': none,
  'session:tagged.memory.kept': none,
  'session:tagged.perf.primed': none,
  'session:tagged.perf.steps': none,
  // Tab ids and the times they made sound or changed; nothing for a private window.
  'session:tagged.tabs.activity': none,
  'session:tagged.perf.cpu': none,
  'session:tagged.flagged': none,
  'session:tagged.lowpower.state': none,
  'session:tagged.lowpower.battery': none,
  'session:tagged.lowpower.muted': none,
  'session:tagged.offscreen.reasons': none,
  'session:tagged.e2e.toolbarPopupReply': {
    exempt: 'Written only by the e2e build; the production build drops it.',
  },
  'local:tagged.presenting': {
    exempt: 'Presenting mode toggle and workspace id filter only; no URLs, titles or notes.',
  },

  'sync:tagged.settings': own,
  'sync:site:': own,

  // Last, so a cache does not hold up the purge of what was copied from the person's tabs.
  'db:githubItems': { purge: (c) => purgePrivateGithub(c.db, c.isPrivate) },
};

/** Writes whose key is not a `*_KEY` constant: `file#expression` to the store it is. */
export const SOURCE_ALIASES: Record<string, string> = {
  'domain/stash/remove.ts#key': 'local:closeAsked:',
  'background/messages.ts#storageKey': 'session:devPreset:',
  'background/popover.ts#popoverCapabilityKey(tabId)': 'session:tagged.popoverCap.v1.',
  // Each of these puts back a row the same file read a moment before.
  'domain/ai/tidy.ts#previous': 'meta:bulkUndo',
  'domain/bulk/close.ts#previous': 'meta:bulkUndo',
  'domain/import/job.ts#key': 'meta:importers.batch.',
  'domain/import/job.ts#IMPORT_MADE_KEY': 'meta:importers.made',
  'domain/import/job.ts#IMPORT_NEXT_KEY': 'meta:importers.next',
  'domain/import/job.ts#IMPORT_UNDONE_KEY': 'meta:importers.undone',
  'domain/groups/arrange.ts#previous': 'meta:groupUndo',
  'domain/onboarding/folder-tags.ts#JOB_KEY': 'meta:folderTags.job',
  'domain/onboarding/folder-tags.ts#ITEMS_KEY': 'meta:folderTags.items',
  'domain/onboarding/folder-tags.ts#batchKey(job.batches)': 'meta:folderTags.batch.',
  'domain/onboarding/folder-tags.ts#batchKey(i)': 'meta:folderTags.batch.',
  'domain/onboarding/folder-tags.ts#found.key': 'meta:folderTags.batch.',
  'domain/stored/kept.ts#keyOf(id)': 'session:tagged.storedUndo.',
  'domain/dev/presets.ts#key': 'session:devPreset:',
  'domain/sites/store.ts#key': 'sync:site:',
  'domain/sites/store.ts#`${SITE_KEY_PREFIX}${id}`': 'sync:site:',
  '../entrypoints/popup/main.tsx#key': 'session:tagged.e2e.toolbarPopupReply',
};
