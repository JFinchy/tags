import type { FullSpot } from './full-spots';
import type { MessageOp } from './messages';

/**
 * WHICH PLACE MAY DO WHAT: the one table (tags-zq9v, approved 2026-12-24). The worker's router
 * refuses every message the table does not allow from the place it was sent from, and a message
 * with no row is refused everywhere. A new message needs a row to type-check.
 *
 * The dialog is a frame inside any website, so it gets the least. Its allowed changes are also
 * refused unless its tab is the active one of a focused window (the worker's part). Whether it is
 * covered or really visible only the page can see (`ui/change-guard.ts`).
 */
export type Place = 'dialog' | 'popup' | 'page';

/** `yes`: always. `next`: only while the new interface's switch (`ui.next`) is on. */
export type Allowed = 'yes' | 'next';

export interface Access {
  /** A spot means refused, and names where in the full page the person does it instead. */
  dialog: Allowed | FullSpot;
  popup: Allowed | FullSpot | 'never';
  page: Allowed | 'never';
  /** Changes what is saved or open: from the dialog it needs the dialog to be in front. */
  changes: boolean;
}

const READS = false;
const CHANGES = true;

const today = (changes: boolean): Access => ({ dialog: 'yes', popup: 'yes', page: 'yes', changes });
const added = (changes: boolean): Access => ({
  dialog: 'next',
  popup: 'next',
  page: 'yes',
  changes,
});
const popupToday = (spot: FullSpot, changes: boolean): Access => ({
  dialog: spot,
  popup: 'yes',
  page: 'yes',
  changes,
});
const popupOnly = (spot: FullSpot, changes: boolean): Access => ({
  dialog: spot,
  popup: 'next',
  page: 'yes',
  changes,
});
const fullOnly = (spot: FullSpot, changes: boolean): Access => ({
  dialog: spot,
  popup: spot,
  page: 'yes',
  changes,
});

export const ACCESS: Readonly<Record<MessageOp, Access>> = {
  // Allowed in every place before this table existed: unchanged.
  'meaning.query': today(READS),
  'palette.query': today(READS),
  'results.open': today(READS),
  'stash.tabs': today(CHANGES),
  'tags.tagPage': today(CHANGES),
  'tags.suggest': today(READS),
  'tags.suggestForPage': today(READS),
  'tags.defaultsForPage': today(READS),
  'sites.markPrivate': today(CHANGES),
  'tabs.suspend': today(CHANGES),
  'tabs.bulkUndo': today(CHANGES),
  'commands.list': today(READS),
  'commands.run': today(CHANGES),
  'dev.list': today(READS),
  'dev.run': today(CHANGES),
  'dev.compare': today(CHANGES),
  'snooze.presets': today(READS),
  'snooze.create': today(CHANGES),
  'performance.status': today(READS),
  'learned.tagCorrection': today(CHANGES),
  'ai.suggestTags': today(READS),
  'ai.summary': today(READS),
  'ai.summarise': today(READS),
  'ai.cancel': today(READS),
  'workspaces.open': today(CHANGES),
  'reading.add': today(CHANGES),
  'reading.undo': today(CHANGES),
  'layouts.state': today(READS),
  'layouts.openBeside': today(CHANGES),
  'request.plan': today(READS),
  'request.run': today(CHANGES),
  // What the approved rules give the dialog and popup (tags, workspaces, site rules, reading, snooze,
  // sessions, everyday settings). Only while `ui.next` is on.
  'tags.tree': added(READS),
  'tags.preview': added(READS),
  'tags.apply': added(CHANGES),
  'tags.undo': added(CHANGES),
  'tags.setColor': added(CHANGES),
  'tags.saveMeta': added(CHANGES),
  'tags.suggestions': added(READS),
  'tags.refuseSuggestion': added(CHANGES),
  'workspaces.list': added(READS),
  'workspaces.preview': added(READS),
  'workspaces.save': added(CHANGES),
  'workspaces.delete': added(CHANGES),
  'workspaces.link': added(CHANGES),
  'workspaces.renameResolve': added(CHANGES),
  'workspaces.switch': added(CHANGES),
  'workspaces.active': added(READS),
  'workspaces.leave': added(CHANGES),
  'sites.list': added(READS),
  'sites.save': added(CHANGES),
  'sites.delete': added(CHANGES),
  'sites.resolve': added(READS),
  'sites.matchCount': added(READS),
  'reading.addLinks': added(CHANGES),
  'reading.list': added(READS),
  'reading.measure': added(READS),
  'reading.open': added(CHANGES),
  'reading.status': added(CHANGES),
  'reading.keep': added(CHANGES),
  'reading.remove': added(CHANGES),
  'reading.tag': added(CHANGES),
  'reading.prefs': added(CHANGES),
  'snooze.list': added(READS),
  'snooze.cancel': added(CHANGES),
  'snooze.wakeNow': added(CHANGES),
  'snapshots.list': added(READS),
  'snapshots.get': added(READS),
  'snapshots.restore': added(CHANGES),
  'snapshots.restoreTab': added(CHANGES),
  'snapshots.delete': added(CHANGES),
  'shelf.state': added(READS),
  'shelf.groupsNotice.dismiss': added(CHANGES),
  'shelf.sweep': added(CHANGES),
  'shelf.shelve': added(CHANGES),
  'shelf.keep': added(CHANGES),
  'shelf.undo': added(CHANGES),
  'shelf.settings.set': added(CHANGES),
  'settings.get': added(READS),
  'settings.set': added(CHANGES),
  'groups.settings.get': added(READS),
  'groups.settings.set': added(CHANGES),
  'duplicates.get': added(READS),
  'duplicates.set': added(CHANGES),
  'duplicates.refresh': added(READS),
  'performance.get': added(READS),
  'performance.set': added(CHANGES),
  'performance.flagged': added(CHANGES),
  'performance.lowPower': added(CHANGES),
  'retrieval.stats': added(READS),
  'meaning.status': added(READS),
  'full.open': added(READS),
  'history.list': added(READS),
  'history.undo': added(CHANGES),
  'history.clear': added(CHANGES),
  'history.redo': added(CHANGES),
  'tabs.list': added(READS),
  'tabs.close': added(CHANGES),
  'tabs.group': added(CHANGES),
  'tabs.moveToWindow': added(CHANGES),
  'tabs.reorder': added(CHANGES),
  'tabs.pin': added(CHANGES),
  'tabs.mute': added(CHANGES),
  'tabs.updateMeta': added(CHANGES),
  'tabs.toggleTag': added(CHANGES),
  'tabs.peek': added(READS),
  'tabs.devices': added(READS),
  'tabs.openDevice': added(CHANGES),
  'paths.list': added(READS),
  'paths.save': added(CHANGES),
  'paths.delete': added(CHANGES),
  'paths.open': added(CHANGES),
  'paths.compare': added(CHANGES),
  // The popup has had these; the dialog never.
  // The one line for news (tags-c1qp). From the dialog `news.do` does only what the dialog may do
  // anyway (a workspace's new name) and refuses the rest, which the full page has.
  'news.get': added(READS),
  'news.do': added(CHANGES),
  'news.later': added(CHANGES),
  'tags.dismissNote': popupToday('news', CHANGES),
  'offers.get': popupToday('news', READS),
  'offers.tag': popupToday('news', CHANGES),
  'crash.answer': popupToday('news', CHANGES),
  'learned.answer': popupToday('news', CHANGES),
  // The popup too (`ui.next`), the dialog never: the rules bar it, or do not clearly cover it.
  'meaning.set': popupOnly('search-model', CHANGES),
  'meaning.model': popupOnly('search-model', CHANGES),
  'dev.environments.save': popupOnly('addresses', CHANGES),
  'dev.environments.delete': popupOnly('addresses', CHANGES),
  'dev.presets.save': popupOnly('addresses', CHANGES),
  'dev.presets.delete': popupOnly('addresses', CHANGES),
  'users.list': popupOnly('test-users', READS),
  'users.use': popupOnly('test-users', CHANGES),
  'dev.profiles.get': popupOnly('test-users', READS),
  'dev.profiles.save': popupOnly('test-users', CHANGES),
  'dev.profiles.delete': popupOnly('test-users', CHANGES),
  'developer.get': popupOnly('developer', READS),
  'developer.set': popupOnly('developer', CHANGES),
  'retrieval.clear': popupOnly('counts', CHANGES),
  'adopt.get': popupOnly('bookmarks', READS),
  'adopt.tree': popupOnly('bookmarks', READS),
  'adopt.set': popupOnly('bookmarks', CHANGES),
  'adopt.status': popupOnly('bookmarks', READS),
  'data.notice': popupOnly('news', READS),
  'data.notice.dismiss': popupOnly('news', CHANGES),
  'setup.counts': popupOnly('setup', READS),
  'setup.state': popupOnly('setup', READS),
  'setup.save': popupOnly('setup', CHANGES),
  'setup.shortcut': popupOnly('setup', READS),
  'setup.openShortcuts': popupOnly('setup', READS),
  'folderTags.preview': popupOnly('setup', READS),
  'folderTags.status': popupOnly('setup', READS),
  'folderTags.start': popupOnly('setup', CHANGES),
  'folderTags.step': popupOnly('setup', CHANGES),
  'folderTags.stop': popupOnly('setup', CHANGES),
  'folderTags.continue': popupOnly('setup', CHANGES),
  'folderTags.undo': popupOnly('setup', CHANGES),
  'calm.extensions': popupOnly('extensions', READS),
  'calm.pick': popupOnly('extensions', CHANGES),
  'calm.resume': popupOnly('extensions', CHANGES),
  'access.removeAllSites': popupOnly('extensions', CHANGES),
  'learned.list': popupOnly('learned', READS),
  'learned.edit': popupOnly('learned', CHANGES),
  'learned.delete': popupOnly('learned', CHANGES),
  'health.duplicates': popupOnly('saved-pages', READS),
  'health.merge': popupOnly('saved-pages', CHANGES),
  'health.mergeUndo': popupOnly('saved-pages', CHANGES),
  'health.checkLinks': popupOnly('saved-pages', CHANGES),
  'health.cancelLinks': popupOnly('saved-pages', READS),
  'ai.status': popupOnly('ai', READS),
  'ai.set': popupOnly('ai', CHANGES),
  'ai.models': popupOnly('ai', READS),
  'tidy.plan': popupOnly('tidy', READS),
  'tidy.apply': popupOnly('tidy', CHANGES),
  'tidy.undo': popupOnly('tidy', CHANGES),
  'tidy.planAll': popupOnly('tidy', READS),
  'tidy.windows': popupOnly('tidy', READS),
  'tidy.applyAll': popupOnly('tidy', CHANGES),
  'github.status': popupOnly('github', READS),
  'github.connect': popupOnly('github', CHANGES),
  'github.disconnect': popupOnly('github', CHANGES),
  'github.reconnect': popupOnly('github', CHANGES),
  'github.settings': popupOnly('github', CHANGES),
  'github.finished': popupOnly('github', READS),
  'github.shelve': popupOnly('github', CHANGES),
  // The full page only: files, reset and stored data.
  'users.readNow': fullOnly('test-users', READS),
  'dev.profiles.reveal': fullOnly('test-users', READS),
  'dev.clearSiteData': fullOnly('stored-data', CHANGES),
  'sites.clearData': fullOnly('stored-data', CHANGES),
  'data.export': fullOnly('export', READS),
  'data.import': fullOnly('import', CHANGES),
  'importers.status': fullOnly('import', READS),
  'importers.preview': fullOnly('import', READS),
  'importers.start': fullOnly('import', CHANGES),
  'importers.step': fullOnly('import', CHANGES),
  'importers.stop': fullOnly('import', CHANGES),
  'importers.undo': fullOnly('import', CHANGES),
  'data.reset': fullOnly('reset', CHANGES),
  // The dialog closing itself. Nothing else has a frame to remove.
  'popover.close': { dialog: 'yes', popup: 'never', page: 'never', changes: READS },
};

export const accessOf = (op: string): Access | undefined =>
  Object.hasOwn(ACCESS, op) ? ACCESS[op as MessageOp] : undefined;

export const isAllowed = (grade: Access[Place], uiNext: boolean): boolean =>
  grade === 'yes' || (grade === 'next' && uiNext);
