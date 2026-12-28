import type { ChromeApi } from '../platform/chrome-api';

export const LIVE_CHANGE_MESSAGE = 'tagged:changed';

export type ChangeArea = 'tabs' | 'groups' | 'saved' | 'sites' | 'settings' | 'history';

export interface LiveChangeSignal {
  type: typeof LIVE_CHANGE_MESSAGE;
  rev: number;
  areas: ChangeArea[];
}

export interface LiveSignalDeps {
  api: ChromeApi;
  broadcast: (signal: LiveChangeSignal) => void;
  intervalMs?: number;
  now?: () => number;
}

export interface LiveSignalHandle {
  notify(area: ChangeArea): void;
  dispose(): void;
}

const EVERY: readonly ChangeArea[] = ['tabs', 'groups', 'saved', 'sites', 'settings', 'history'];
const DEFAULT_INTERVAL_MS = 250;

/**
 * Coalesces tab, group, bookmark, site-rule and settings changes into one small
 * `{ type: 'tagged:changed', rev, areas }` signal at most a few times per second (tags-qgz7).
 */
export function registerLiveSignal(deps: LiveSignalDeps): LiveSignalHandle {
  const intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
  const now = deps.now ?? Date.now;
  let rev = 0;
  let lastSent = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const pending = new Set<ChangeArea>();

  const flush = () => {
    timer = undefined;
    if (disposed || pending.size === 0) return;
    rev += 1;
    lastSent = now();
    const areas = [...pending];
    pending.clear();
    try {
      deps.broadcast({ type: LIVE_CHANGE_MESSAGE, rev, areas });
    } catch {
      // No open UI surface listening; ignore.
    }
  };

  const notify = (area: ChangeArea) => {
    if (disposed) return;
    pending.add(area);
    const elapsed = now() - lastSent;
    if (elapsed >= intervalMs) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      flush();
      return;
    }
    if (timer === undefined) {
      timer = setTimeout(flush, Math.max(0, intervalMs - elapsed));
    }
  };

  const unsubs = [
    deps.api.tabs.onCreated(() => notify('tabs')),
    deps.api.tabs.onUpdated(() => notify('tabs')),
    deps.api.tabs.onRemoved(() => notify('tabs')),
    deps.api.tabs.onActivated(() => notify('tabs')),
    deps.api.tabs.onMoved(() => notify('tabs')),
    deps.api.tabs.onReplaced(() => notify('tabs')),
    deps.api.tabGroups.onUpdated(() => notify('groups')),
    deps.api.bookmarks.onCreated(() => notify('saved')),
    deps.api.bookmarks.onRemoved(() => notify('saved')),
    deps.api.bookmarks.onChanged(() => notify('saved')),
    deps.api.bookmarks.onMoved(() => notify('saved')),
    deps.api.storage.onChanged((changes) => {
      for (const key of Object.keys(changes)) {
        if (key.startsWith('site:') || key === 'tagged.sites.mirror') {
          notify('sites');
        } else if (key === 'tagged.presenting') {
          // Every open list must be read again, or it goes on showing what is hidden now.
          for (const area of EVERY) notify(area);
        } else if (key === 'tagged.settings' || key === 'ui.next') {
          notify('settings');
        }
      }
    }),
  ];

  return {
    notify,
    dispose() {
      disposed = true;
      pending.clear();
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      for (const off of unsubs) off();
    },
  };
}
