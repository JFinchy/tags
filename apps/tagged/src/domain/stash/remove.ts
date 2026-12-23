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

/** Per tab: a hash of the page's URL (never the URL itself), for this browser session. */
const noteKey = (tabId: number) => `closeAsked:${tabId}`;
const pageOf = (tab: Tab) => cyrb53(normalisedKey(tab.url ?? ''));

/** Spans every extension context; held only to look at and write a note, never across a close. */
const notes = createLockManager();
const NOTE_LOCK = 'tagged-close-note';

/** Notes the close about to be made; `false` if one is already outstanding for this page. */
function claim(api: ChromeApi, tabId: number, page: string): Promise<boolean> {
  return notes.request(NOTE_LOCK, async () => {
    const key = noteKey(tabId);
    if ((await api.storage.session.get(key))[key] === page) return false;
    await api.storage.session.set({ [key]: page });
    return true;
  });
}

/** The call settled, or was never made. A newer note (another page) stays. */
async function release(api: ChromeApi, tabId: number, page: string): Promise<void> {
  try {
    await notes.request(NOTE_LOCK, async () => {
      const key = noteKey(tabId);
      if ((await api.storage.session.get(key))[key] === page) {
        await api.storage.session.remove(key);
      }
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
  const page = pageOf(await api.tabs.get(tabId));
  if (!(await claim(api, tabId, page))) return 'asking';
  // Looked at once more: the note took a moment.
  const fresh = await api.tabs.get(tabId).catch(() => undefined);
  if (fresh && pageOf(fresh) !== page) {
    await release(api, tabId, page);
    return 'changed';
  }
  const removal = api.tabs
    .remove(tabId)
    .then(() => 'closed' as const)
    .finally(() => release(api, tabId, page));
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
