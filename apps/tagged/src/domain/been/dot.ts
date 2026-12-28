import type { ChromeApi } from '../../platform/chrome-api';

/**
 * The dot on the toolbar button while a page is in front that was saved before (`tags-cxzb`). It
 * is a badge of that one tab, which Chrome itself drops when the tab goes elsewhere: nothing about
 * it is stored. A tab's own badge hides the common one, so a shortcut's ✓ or ! takes its place for
 * as long as it shows (`background/shortcut-result.ts`).
 */
const DOT = '•';
const COLOR = '#e8743b';

export const hasDot = async (api: ChromeApi, tabId: number) =>
  (await api.action.getBadgeText({ tabId }).catch(() => '')) === DOT;

export async function setDot(api: ChromeApi, tabId: number, on: boolean): Promise<void> {
  // Only over a dot or nothing: a result showing there is put back as a dot when it ends.
  if (!on && !(await hasDot(api, tabId))) return;
  await api.action.setBadgeText({ text: on ? DOT : '', tabId });
  if (on) await api.action.setBadgeBackgroundColor({ color: COLOR, tabId });
}

/**
 * Puts a shortcut's result over the dots in front. Without text, once the common badge is empty:
 * what still shows is a tab's own, and was a dot.
 */
export async function coverDots(api: ChromeApi, text: string): Promise<void> {
  for (const { id } of await api.tabs.query({ active: true })) {
    const own = await api.action.getBadgeText({ tabId: id });
    if (text ? own === DOT : own !== '' && own !== DOT) {
      await api.action.setBadgeText({ text: text || DOT, tabId: id });
    }
  }
}
