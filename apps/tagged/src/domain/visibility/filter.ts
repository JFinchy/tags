import type { ChromeApi, Tab } from '../../platform/chrome-api';
import { matchWorkspace } from '../workspaces/match';
import type { Workspace } from '../workspaces/types';

/**
 * Kept in `storage.local`, so that a restart in the middle of a call does not show everything again.
 * Never exported.
 */
export const PRESENTING_STATE_KEY = 'tagged.presenting';

export interface PresentingState {
  on: boolean;
  mode: 'only' | 'except';
  keepId?: string | null;
  hideIds: string[];
  /** When it was turned on. */
  since?: number | undefined;
  /** Hidden tabs leave Chrome's strip too (`domain/presenting/put-away.ts`). */
  away?: boolean;
}

export const DEFAULT_PRESENTING_STATE: PresentingState = {
  on: false,
  mode: 'except',
  hideIds: [],
};

function parsePresentingState(raw: unknown): PresentingState {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_PRESENTING_STATE, hideIds: [] };
  const obj = raw as Record<string, unknown>;
  const on = obj.on === true;
  const mode = obj.mode === 'only' ? 'only' : 'except';
  const keepId =
    obj.keepId === null || typeof obj.keepId === 'string'
      ? (obj.keepId as string | null)
      : undefined;
  const hideIds = Array.isArray(obj.hideIds)
    ? obj.hideIds.filter((id): id is string => typeof id === 'string')
    : [];
  const since = on && typeof obj.since === 'number' ? { since: obj.since } : {};
  const away = typeof obj.away === 'boolean' ? { away: obj.away } : {};
  return { on, mode, ...(keepId === undefined ? {} : { keepId }), hideIds, ...since, ...away };
}

export async function readPresentingState(api: ChromeApi): Promise<PresentingState> {
  const stored = await api.storage.local.get(PRESENTING_STATE_KEY);
  return parsePresentingState(stored[PRESENTING_STATE_KEY]);
}

export async function writePresentingState(api: ChromeApi, state: PresentingState): Promise<void> {
  await api.storage.local.set({ [PRESENTING_STATE_KEY]: parsePresentingState(state) });
}

/**
 * The page the person is on, which always shows. Every window has an active tab: the ones in other
 * windows are as hidden as any.
 */
export async function frontTabId(api: ChromeApi): Promise<number | undefined> {
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  return tab && !tab.incognito ? tab.id : undefined;
}

export interface VisibilityFilterOptions {
  isPrivate: (url: string) => boolean;
  presenting?: PresentingState;
  workspaces?: readonly Workspace[];
  activeTabId?: number;
}

export interface VisibilityPageInput {
  url?: string;
  incognito?: boolean;
  tabId?: number;
  tagNames?: readonly string[];
  workspaceIds?: readonly string[];
}

export interface VisibilityFilter {
  readonly isPresenting: boolean;
  isUrlAllowed(url: string | undefined, incognito?: boolean): boolean;
  isPageVisible(input: VisibilityPageInput): boolean;
  visibleNote(note: string | undefined): string | undefined;
  filterTabs<T extends Pick<Tab, 'url' | 'pendingUrl' | 'incognito' | 'id'>>(
    tabs: readonly T[]
  ): T[];
}

/**
 * The single worker-side filter enforcing private sites, private/incognito windows, and Presenting
 * mode (tags-qgz7). Private sites and incognito windows are always excluded, even on the active
 * tab. When Presenting is active, the active non-private tab stays visible and notes are hidden.
 */
export function createVisibilityFilter(opts: VisibilityFilterOptions): VisibilityFilter {
  const { isPrivate, presenting, workspaces = [], activeTabId } = opts;
  const isPresenting = presenting?.on === true;
  const hideSet = new Set(presenting?.hideIds ?? []);
  const keepId = presenting?.keepId ?? undefined;
  const visibleWorkspaceIds = new Set(
    isPresenting
      ? presenting.mode === 'only'
        ? keepId
          ? [keepId]
          : []
        : workspaces.filter((w) => !hideSet.has(w.id)).map((w) => w.id)
      : workspaces.map((w) => w.id)
  );

  const safeIsPrivate = (url: string): boolean => {
    try {
      return isPrivate(url);
    } catch {
      return true;
    }
  };

  const isUrlAllowed = (url: string | undefined, incognito?: boolean): boolean => {
    if (incognito === true) return false;
    if (!url || typeof url !== 'string') return false;
    if (safeIsPrivate(url)) return false;
    return true;
  };

  const workspaceIdsFor = (input: VisibilityPageInput): readonly string[] => {
    if (input.workspaceIds !== undefined) return input.workspaceIds;
    const tagNames = input.tagNames ?? [];
    if (tagNames.length === 0 || workspaces.length === 0) return [];
    const item = { tagNames: [...tagNames] };
    return workspaces.filter((w) => matchWorkspace(w, [item]).matched.length > 0).map((w) => w.id);
  };

  const isPageVisible = (input: VisibilityPageInput): boolean => {
    if (!isUrlAllowed(input.url, input.incognito)) return false;
    if (!isPresenting || !presenting) return true;
    if (input.tabId !== undefined && activeTabId !== undefined && input.tabId === activeTabId) {
      return true;
    }
    const wsIds = workspaceIdsFor(input);
    if (presenting.mode === 'only') {
      return wsIds.some((id) => visibleWorkspaceIds.has(id));
    }
    return wsIds.some((id) => visibleWorkspaceIds.has(id)) || !wsIds.some((id) => hideSet.has(id));
  };

  const visibleNote = (note: string | undefined): string | undefined =>
    isPresenting ? undefined : note;

  const filterTabs = <T extends Pick<Tab, 'url' | 'pendingUrl' | 'incognito' | 'id'>>(
    tabs: readonly T[]
  ): T[] => tabs.filter((t) => isUrlAllowed(t.url || t.pendingUrl, t.incognito));

  return {
    isPresenting,
    isUrlAllowed,
    isPageVisible,
    visibleNote,
    filterTabs,
  };
}
