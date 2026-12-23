/**
 * Pausing extensions the person picked while low power is on (§7.14). What is paused is written to
 * `storage.local` BEFORE it is disabled, and stays there until it is seen enabled again, so no
 * crash or worker death can leave one off without Tagged knowing to turn it back on.
 */

import type { ChromeApi, ExtensionInfo } from '../../platform/chrome-api';

export const PICKED_KEY = 'tagged.calm.picked';
export const PAUSED_KEY = 'tagged.calm.paused';
/** Already dealt with in this low power spell: one turned back on by hand stays on. */
export const SPELL_KEY = 'tagged.calm.spell';
export const MANAGEMENT = { permissions: ['management'] };

const ids = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];

export const readPicked = async (api: ChromeApi) =>
  ids((await api.storage.local.get(PICKED_KEY))[PICKED_KEY]);
export const readPaused = async (api: ChromeApi) =>
  ids((await api.storage.local.get(PAUSED_KEY))[PAUSED_KEY]);
const writePaused = (api: ChromeApi, list: string[]) =>
  list.length === 0
    ? api.storage.local.remove(PAUSED_KEY)
    : api.storage.local.set({ [PAUSED_KEY]: list });
export async function dropPaused(api: ChromeApi, id: string): Promise<void> {
  const list = await readPaused(api);
  if (list.includes(id)) {
    await writePaused(
      api,
      list.filter((x) => x !== id)
    );
  }
}

/** An extension (not a theme or app) that is not Tagged and is the person's to switch off. */
export const pausable = (e: ExtensionInfo, selfId: string) =>
  e.id !== selfId && e.type === 'extension' && e.mayDisable && e.installType !== 'admin';

const gone = (e: unknown) => /failed to find|no extension/i.test(String(e));

/** Turns one back on, unless the person already did or removed it. Kept on any other failure. */
async function resume(api: ChromeApi, id: string): Promise<void> {
  try {
    const info = await api.management.get(id);
    if (!info.enabled) await api.management.setEnabled(id, true);
  } catch (e) {
    if (!gone(e)) {
      console.error('[tagged] could not turn an extension back on', e);
      return;
    }
  }
  await dropPaused(api, id);
}

/**
 * Turns back on everything Tagged paused, except `keep`. Without the `management` grant nothing
 * can be done, so the list is kept for when it is back.
 */
export async function resumeExtensions(
  api: ChromeApi,
  keep: ReadonlySet<string> = new Set()
): Promise<void> {
  const paused = (await readPaused(api)).filter((id) => !keep.has(id));
  if (paused.length === 0) return;
  if (!(await api.permissions.contains(MANAGEMENT))) return;
  for (const id of paused) await resume(api, id);
}

export async function endSpell(api: ChromeApi): Promise<void> {
  await api.storage.session.remove(SPELL_KEY);
}

export async function pauseExtensions(api: ChromeApi): Promise<void> {
  const picked = await readPicked(api);
  await resumeExtensions(api, new Set(picked));
  const self = (await api.management.getSelf()).id;
  const spell = new Set(ids((await api.storage.session.get(SPELL_KEY))[SPELL_KEY]));
  for (const id of picked) {
    const info = await api.management.get(id).catch(() => undefined);
    if (!info) continue;
    if (spell.has(id)) {
      // Turned back on by hand since we paused it: theirs now.
      if (info.enabled) await dropPaused(api, id);
      continue;
    }
    if (!info.enabled || !pausable(info, self)) continue;
    spell.add(id);
    await api.storage.session.set({ [SPELL_KEY]: [...spell] });
    await writePaused(api, [...new Set([...(await readPaused(api)), id])]);
    try {
      await api.management.setEnabled(id, false);
    } catch (e) {
      console.error('[tagged] could not pause an extension', e);
      await dropPaused(api, id);
    }
  }
}
