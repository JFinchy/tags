import { focusTab } from '../domain/mru';
import { DEFAULT_SUGGESTION_DESCRIPTION, omniboxSuggestions, parseToken } from '../domain/omnibox';
import type { OmniboxResult } from '../domain/omnibox/suggestions';
import { getSnapshot } from '../domain/snapshots';
import { isHttpUrl, normalisedKey } from '../domain/url-key';
import type {
  ChromeApi,
  OmniboxDisposition,
  OmniboxSuggestResult,
  Tab,
} from '../platform/chrome-api';
import { isNewTabPage, type OpenDeps, openArchivePage } from './open';

/**
 * The omnibox keyword `t` (reset proposal §7.1): `createOmniboxHandlers` builds the four handlers
 * the worker registers synchronously at its top level (§7.16 rule 4). The e2e harness calls the
 * very same `query` and `enter` functions the listeners call, because Playwright cannot type into
 * the address bar.
 *
 * Rules:
 *  - Suggestions are the palette's results (one ranker): open tabs first in MRU order, then the
 *    archive, at most eight rows, `content` an opaque token, never a URL.
 *  - Only the LATEST input's rows reach `suggest`: a newer input supersedes an older one, whether
 *    the older one is still waiting out the debounce or already searching.
 *  - Enter resolves a token against LIVE state: a tab id that has since closed, a page key that is
 *    not in the archive, or anything else (a forged or stale token, or ordinary typed text) is
 *    treated as text, which runs the same query and opens its top result. With no result the Find
 *    view opens with the text (`tagged.html#search?q=...`).
 *  - `disposition` is honoured and the user's current page is never navigated away: an archived
 *    page opens in the current tab only if that tab is the new-tab page, else in a new tab. An
 *    already-open tab is jumped to (foreground) or left alone (background), never duplicated.
 *  - Reopening an archived page goes through `openArchivePage`, so it is the one place a retrieval
 *    is counted.
 */

export const OMNIBOX_DEBOUNCE_MS = 40;

export interface OmniboxDeps extends OpenDeps {
  /** The palette's ranked results for a typed input. */
  search(input: string): Promise<OmniboxResult[]>;
  /** `browser.runtime.getURL`: the extension's own page URLs. */
  runtimeUrl(path: string): string;
  /** Wait before searching a keystroke; a newer keystroke cancels it. Default 40 ms; tests pass 0. */
  debounceMs?: number;
  report?(message: string): void;
}

export type OmniboxOutcome =
  /** An open tab was brought to the front. */
  | { action: 'jumped'; tabId: number }
  /** A saved page was reopened. `counted` is whether it counted as a retrieval. */
  | { action: 'opened'; tabId: number; counted: boolean }
  /** The Find view was opened (no result, or the query is a mode such as `>`). */
  | { action: 'find'; tabId: number; url: string }
  /** Nothing to do (a background-tab request for a tab that is already open, or an empty result). */
  | { action: 'none' };

export interface OmniboxHandlers {
  onInputStarted(): void;
  onInputChanged(text: string, suggest: (rows: OmniboxSuggestResult[]) => void): Promise<void>;
  onInputEntered(text: string, disposition: OmniboxDisposition): Promise<OmniboxOutcome>;
  onInputCancelled(): void;
  /** What `onInputChanged` would suggest for `text`, with no debounce and no staleness check. */
  query(text: string): Promise<OmniboxSuggestResult[]>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sets the row Chrome shows while the user types. Cheap and synchronous: call it at worker start. */
export function setOmniboxDefaultSuggestion(api: ChromeApi): void {
  api.omnibox.setDefaultSuggestion({ description: DEFAULT_SUGGESTION_DESCRIPTION });
}

export function createOmniboxHandlers(deps: OmniboxDeps): OmniboxHandlers {
  const { api } = deps;
  const debounceMs = deps.debounceMs ?? OMNIBOX_DEBOUNCE_MS;
  let generation = 0;

  const query = async (text: string): Promise<OmniboxSuggestResult[]> => {
    if (!text.trim()) return [];
    return omniboxSuggestions(text, await deps.search(text));
  };

  async function openFind(text: string, disposition: OmniboxDisposition): Promise<OmniboxOutcome> {
    const trimmed = text.trim();
    const hash = trimmed ? `#search?q=${encodeURIComponent(trimmed)}` : '#search';
    const url = `${deps.runtimeUrl('/tagged.html')}${hash}`;
    const origin = new URL(deps.runtimeUrl('/')).origin;
    const tabs = await api.tabs.query({});
    const existing = tabs.find((t) => {
      try {
        const u = new URL(t.url || t.pendingUrl || '');
        return u.origin === origin && u.pathname === '/tagged.html';
      } catch {
        return false;
      }
    });
    // A Tagged tab is ours to re-aim (a hash change, no reload). Never for a background request.
    if (existing && disposition !== 'newBackgroundTab') {
      await api.tabs.update(existing.id, { url });
      await focusTab(api, existing.id);
      return { action: 'find', tabId: existing.id, url };
    }
    if (disposition === 'currentTab') {
      const [current] = await api.tabs.query({ active: true, lastFocusedWindow: true });
      if (current && isNewTabPage(current)) {
        const tab = await api.tabs.update(current.id, { url });
        return { action: 'find', tabId: tab.id, url };
      }
    }
    const tab = await api.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
    return { action: 'find', tabId: tab.id, url };
  }

  async function openTab(tabId: number, disposition: OmniboxDisposition): Promise<OmniboxOutcome> {
    // Asked for a background tab but it is already open: switching would be the opposite of that.
    if (disposition === 'newBackgroundTab') return { action: 'none' };
    await focusTab(api, tabId);
    return { action: 'jumped', tabId };
  }

  async function openArchive(key: string, disposition: OmniboxDisposition) {
    return openArchivePage(deps, key, {
      active: disposition !== 'newBackgroundTab',
      reuseNewTabPage: disposition === 'currentTab',
    });
  }

  /** A page from an earlier session. The address comes from the stored session, not the caller. */
  async function openSeen(
    at: { id: string; windowId: number; tabIndex: number },
    disposition: OmniboxDisposition
  ): Promise<OmniboxOutcome | undefined> {
    const windows = (await getSnapshot(deps.db, at.id))?.windows;
    const url = windows?.find((w) => w.windowId === at.windowId)?.tabs[at.tabIndex]?.url;
    await deps.ready?.();
    if (!url || !isHttpUrl(url) || deps.isPrivate(url)) return undefined;
    const key = normalisedKey(url);
    const tabs = await api.tabs.query({});
    const live = tabs.find((t) => {
      const open = t.url || t.pendingUrl || '';
      return !t.incognito && isHttpUrl(open) && normalisedKey(open) === key;
    });
    if (live) return openTab(live.id, disposition);
    const [current] =
      disposition === 'currentTab'
        ? await api.tabs.query({ active: true, lastFocusedWindow: true })
        : [];
    const tab =
      current && isNewTabPage(current)
        ? await api.tabs.update(current.id, { url })
        : await api.tabs.create({ url, active: disposition !== 'newBackgroundTab' });
    return { action: 'opened', tabId: tab.id, counted: false };
  }

  async function openResult(
    result: OmniboxResult,
    disposition: OmniboxDisposition
  ): Promise<OmniboxOutcome | undefined> {
    if (result.kind === 'tab') {
      const live = await api.tabs.get(result.tab.id).then(
        (t: Tab) => t,
        () => undefined
      );
      return live ? openTab(live.id, disposition) : undefined;
    }
    if (result.kind === 'archive') {
      const opened = await openArchive(result.page.key, disposition);
      if (opened.status === 'opened') {
        return { action: 'opened', tabId: opened.tabId, counted: opened.counted };
      }
      if (opened.status === 'jumped') return openTab(opened.tabId, disposition);
    }
    if (result.kind === 'seen') return openSeen(result.page, disposition);
    return undefined;
  }

  return {
    onInputStarted() {
      setOmniboxDefaultSuggestion(api);
    },

    async onInputChanged(text, suggest) {
      const mine = ++generation;
      if (debounceMs > 0) {
        await sleep(debounceMs);
        if (mine !== generation) return;
      }
      let rows: OmniboxSuggestResult[];
      try {
        rows = await query(text);
      } catch (e) {
        deps.report?.(`omnibox query failed: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      // A newer keystroke (or Enter, or Escape) arrived while this one searched: drop it.
      if (mine !== generation) return;
      suggest(rows);
    },

    async onInputEntered(text, disposition) {
      generation += 1; // anything still in flight is stale now
      const token = parseToken(text);
      if (token?.kind === 'tab') {
        const live = await api.tabs.get(token.tabId).then(
          (t: Tab) => (t.incognito ? undefined : t),
          () => undefined
        );
        if (live) return openTab(live.id, disposition);
      } else if (token?.kind === 'page') {
        const opened = await openArchive(token.key, disposition);
        if (opened.status === 'opened') {
          return { action: 'opened', tabId: opened.tabId, counted: opened.counted };
        }
        if (opened.status === 'jumped') return openTab(opened.tabId, disposition);
        // Unknown key or unsupported URL: whatever it was, it is not a page of ours. Treat it as text.
      } else if (token?.kind === 'seen') {
        const opened = await openSeen(token, disposition);
        if (opened) return opened;
      }
      // Free text, or an unresolvable token: the same query, and its top result.
      if (text.trim()) {
        for (const result of await deps.search(text)) {
          if (result.kind === 'workspace') continue;
          const outcome = await openResult(result, disposition);
          if (outcome) return outcome;
        }
      }
      return openFind(text, disposition);
    },

    onInputCancelled() {
      generation += 1;
    },

    query,
  };
}
