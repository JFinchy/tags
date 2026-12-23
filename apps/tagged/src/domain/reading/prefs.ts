import type { ChromeApi } from '../../platform/chrome-api';

export const READING_PREFS_KEY = 'tagged.reading';
export const READING_SORTS = ['added', 'length', 'opened'] as const;

export interface ReadingPrefs {
  layout: 'tiles' | 'list';
  sort: (typeof READING_SORTS)[number];
  /** "Apply clear matches automatically". Off until the person turns it on. */
  autoApply: boolean;
}

export async function readReadingPrefs(api: ChromeApi): Promise<ReadingPrefs> {
  const stored = (await api.storage.local.get(READING_PREFS_KEY))[READING_PREFS_KEY] as
    | Partial<ReadingPrefs>
    | undefined;
  return {
    layout: stored?.layout === 'list' ? 'list' : 'tiles',
    sort: READING_SORTS.find((s) => s === stored?.sort) ?? 'added',
    autoApply: stored?.autoApply === true,
  };
}

export async function writeReadingPrefs(
  api: ChromeApi,
  patch: Partial<ReadingPrefs>
): Promise<ReadingPrefs> {
  const next = { ...(await readReadingPrefs(api)), ...patch };
  await api.storage.local.set({ [READING_PREFS_KEY]: next });
  return next;
}
