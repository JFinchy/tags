import type { ChromeApi } from '../../platform/chrome-api';
import type { LockManager } from '../../platform/locks';
import { SETTINGS_KEY } from '../settings/shelf-settings';

/** `storage.sync`, section `github` (§7.9). Connecting and the token are not settings. */
export interface GithubSettings {
  /** Offer to shelve the tabs of a merged or closed pull request. Never done without a click. */
  offerShelve: boolean;
  reviewQueue: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export async function readGithubSettings(api: ChromeApi): Promise<GithubSettings> {
  let section: unknown;
  try {
    const stored = (await api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    section = isRecord(stored) ? stored.github : undefined;
  } catch {
    section = undefined;
  }
  const s = isRecord(section) ? section : {};
  return { offerShelve: s.offerShelve !== false, reviewQueue: s.reviewQueue !== false };
}

export function updateGithubSettings(
  deps: { api: ChromeApi; locks: LockManager },
  patch: Partial<GithubSettings>
): Promise<GithubSettings> {
  return deps.locks.request('tagged-settings', async () => {
    const next = { ...(await readGithubSettings(deps.api)), ...patch };
    const stored = (await deps.api.storage.sync.get(SETTINGS_KEY))[SETTINGS_KEY];
    const root = isRecord(stored) ? stored : {};
    await deps.api.storage.sync.set({ [SETTINGS_KEY]: { ...root, github: next } });
    return next;
  });
}
