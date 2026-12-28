import type { ChromeApi } from '../../platform/chrome-api';

/** Windows opened to look at a page. Kept for this browser session only. */
const SMALL_WINDOWS_KEY = 'tagged:small-windows';
const WIDTH = 520;
const HEIGHT = 640;

export async function smallWindowIds(api: ChromeApi): Promise<number[]> {
  const stored = await api.storage.session
    .get(SMALL_WINDOWS_KEY)
    .catch(() => ({}) as Record<string, unknown>);
  const ids = stored[SMALL_WINDOWS_KEY];
  return Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [];
}

/**
 * Shows a page in a small window of its own. Earlier ones stay open: something may have been typed
 * there, and closing a window is up to the person.
 */
export async function openSmallWindow(api: ChromeApi, url: string): Promise<number> {
  const still: number[] = [];
  for (const id of await smallWindowIds(api)) {
    // A number can come back for another window, which is no popup.
    const type = await api.windows.get(id).then(
      (w) => w.type,
      () => undefined
    );
    if (type === 'popup') still.push(id);
  }
  const win = await api.windows.create({
    url,
    type: 'popup',
    width: WIDTH,
    height: HEIGHT,
    focused: true,
  });
  await api.storage.session.set({ [SMALL_WINDOWS_KEY]: [...still, win.id] });
  return win.id;
}
