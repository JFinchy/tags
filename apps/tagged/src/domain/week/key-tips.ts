import type { ChromeApi } from '../../platform/chrome-api';

/** How often a button with a key was clicked, by key: letters and numbers only (`tags-olsw`). */
export const KEY_TIPS_KEY = 'tagged.keyTips';
const TELL_AT = 3;

/** Counts a click. True for the third with this key, once ever. */
export async function countClick(api: ChromeApi, key: string): Promise<boolean> {
  const raw = (await api.storage.local.get(KEY_TIPS_KEY))[KEY_TIPS_KEY];
  const counts = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const was = Object.hasOwn(counts, key) && typeof counts[key] === 'number' ? counts[key] : 0;
  if (was >= TELL_AT) return false;
  await api.storage.local.set({ [KEY_TIPS_KEY]: { ...counts, [key]: was + 1 } });
  return was + 1 === TELL_AT;
}
