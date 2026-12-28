import { coverDots } from '../domain/been/dot';
import type { ChromeApi } from '../platform/chrome-api';

/**
 * A keyboard shortcut has no surface of its own, and the tab it acted on may be gone. Its result
 * shows on the toolbar button: a short badge, with the sentence in the button's title.
 */
export const RESULT_MS = 6_000;

let clearTimer: ReturnType<typeof setTimeout> | undefined;

export async function showShortcutResult(api: ChromeApi, ok: boolean, message: string) {
  clearTimeout(clearTimer);
  try {
    // The one before it may still show: its dots come back first, to be covered again.
    await clearShortcutResult(api);
    await coverDots(api, ok ? '✓' : '!');
    await api.action.setBadgeText({ text: ok ? '✓' : '!' });
    await api.action.setTitle({ title: `Tagged: ${message}` });
  } catch (e) {
    console.error('[tagged] could not show the shortcut result', e);
    return;
  }
  clearTimer = setTimeout(() => void clearShortcutResult(api), RESULT_MS);
}

/** Also run at worker start: a worker that died before its timer leaves the badge behind. */
export async function clearShortcutResult(api: ChromeApi): Promise<void> {
  await api.action.setBadgeText({ text: '' }).catch(() => undefined);
  await coverDots(api, '').catch(() => undefined);
  await api.action.setTitle({ title: '' }).catch(() => undefined);
}
