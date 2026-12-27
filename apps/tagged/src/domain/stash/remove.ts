import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { createLockManager } from '../../platform/locks';
import { cyrb53 } from '../snapshots/capture';
import { normalisedKey } from '../url-key';

/**
 * The one place Tagged removes a tab that a person may have used.
 *
 * A page with a `beforeunload` handler makes Chrome ask "Leave site?": `tabs.remove` settles only
 * if the user picks Leave, and NEVER if they pick Cancel. No close may hold a lock or a request
 * open on that answer, so the wait is bounded.
 *
 * A SECOND `tabs.remove` while the dialog is open closes the tab at once, and unsaved work with it.
 * Chrome does not say whether a dialog is still open (Cancel is silent), so a tab that has a close
 * outstanding on a page is never removed again while it shows that page: the user answers it, or
 * closes it by hand. A reload of the same URL cannot be told apart reliably, so it counts too.
 */
export const CLOSE_WAIT = { ms: 4_000 };

export const ASKING_REASON =
  'the page is asking before it closes (answer it there, or close the tab yourself)';

const NOTE_PREFIX = 'closeAsked:';
/** Per tab, the same key in both storage areas. */
const noteKey = (tabId: number) => `${NOTE_PREFIX}${tabId}`;
const pageOf = (tab: Tab) => cyrb53(normalisedKey(tab.url ?? ''));

/** Spans every extension context; held only to look at and write a note, never across a close. */
const notes = createLockManager();
const NOTE_LOCK = 'tagged-close-note';

/**
 * The disk (`storage.local`) says only THAT this tab was asked: the page goes on asking while the
 * extension reloads or updates, which empties `storage.session`. Which page it was, as a hash, is
 * kept for the session alone, so nothing made from an address reaches the disk, whatever the site.
 * A private window's tab leaves nothing on the disk at all.
 */
const ON_DISK = true;
/** The page is not known any more: any page counts as the one that asked. */
const UNKNOWN = 'unknown';
async function read(api: ChromeApi, key: string, secret: boolean): Promise<unknown> {
  const page = (await api.storage.session.get(key))[key];
  if (page !== undefined || secret) return page;
  return (await api.storage.local.get(key))[key] === undefined ? undefined : UNKNOWN;
}

/** After a browser start the tab ids mean other tabs, and no page is still asking. */
export async function forgetCloseNotes(api: ChromeApi): Promise<void> {
  await notes.request(NOTE_LOCK, async () => {
    const keys = Object.keys(await api.storage.local.get()).filter((k) =>
      k.startsWith(NOTE_PREFIX)
    );
    if (keys.length === 0) return;
    await api.storage.local.remove(keys);
    await api.storage.session.remove(keys);
  });
}

/** Notes the close about to be made; `false` if one is already outstanding for this page. */
function claim(api: ChromeApi, tabId: number, page: string, secret: boolean): Promise<boolean> {
  return notes.request(NOTE_LOCK, async () => {
    const key = noteKey(tabId);
    const noted = await read(api, key, secret);
    if (noted === page || noted === UNKNOWN) return false;
    // The disk first: cut off between the two, the tab is left alone.
    if (!secret) await api.storage.local.set({ [key]: ON_DISK });
    await api.storage.session.set({ [key]: page });
    return true;
  });
}

/** The call settled, or was never made. A newer note (another page) stays. */
async function release(
  api: ChromeApi,
  tabId: number,
  page: string,
  secret: boolean
): Promise<void> {
  try {
    await notes.request(NOTE_LOCK, async () => {
      const key = noteKey(tabId);
      if ((await read(api, key, secret)) !== page) return;
      // The disk first here too: what is left then still names the page.
      if (!secret) await api.storage.local.remove(key);
      await api.storage.session.remove(key);
    });
  } catch {
    // A note left behind only leaves a tab open.
  }
}

/**
 * Rejects as `tabs.remove` does, and also (with nothing closed) when the note cannot be read or
 * written. `asking`: the tab is still open and is not to be removed again. `changed`: it moved to
 * another page just before the call.
 */
export async function removeTab(
  api: ChromeApi,
  tabId: number
): Promise<'closed' | 'asking' | 'changed'> {
  const tabNow = await api.tabs.get(tabId);
  const page = pageOf(tabNow);
  const secret = tabNow.incognito === true;
  if (!(await claim(api, tabId, page, secret))) return 'asking';
  // Looked at once more: the note took a moment.
  const fresh = await api.tabs.get(tabId).catch(() => undefined);
  if (fresh && pageOf(fresh) !== page) {
    await release(api, tabId, page, secret);
    return 'changed';
  }
  const removal = api.tabs
    .remove(tabId)
    .then(() => 'closed' as const)
    .finally(() => release(api, tabId, page, secret));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'asking'>((resolve) => {
    timer = setTimeout(() => resolve('asking'), CLOSE_WAIT.ms);
  });
  try {
    const outcome = await Promise.race([removal, late]);
    if (outcome === 'closed') return outcome;
  } finally {
    clearTimeout(timer);
  }
  // A late rejection has nobody left to tell.
  removal.catch(() => undefined);
  const tab = await api.tabs.get(tabId).catch(() => undefined);
  return tab ? 'asking' : 'closed';
}
